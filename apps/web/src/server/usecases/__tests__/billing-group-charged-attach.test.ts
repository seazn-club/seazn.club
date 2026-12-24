// The CHARGED attach, end to end through the REAL Stripe SDK.
//
// Every other billing-group test mocks `@/lib/stripe` — the SDK is replaced, so
// the wire format and the retrieve→update round trip are never exercised. This
// one does NOT mock it: it points the real client at e2e/stripe-fixture-server
// (via STRIPE_MOCK_HOST, set below before anything calls getStripe) and drives
// `attachOrgToGroup` against a LIVE group, so syncGroupQuantity actually
// retrieves the subscription item, sees the seat count rise past what is paid
// for, and issues the prorated quantity update — the path that is `charged:
// false` for every non-live group and so never ran in a browser or here.
//
// What it proves: the charge branch fires (charged: true), sends the right
// quantity and proration_behavior over HTTP, and a re-add into a freed slot does
// NOT charge again. What it can't: whether Stripe bills that seat at half rate —
// the fixture returns what it is told to. That needs a real test-mode account.

// BEFORE any import pulls in @/lib/stripe: a fake key (the fixture ignores it)
// and the host override, so getStripe() builds a client aimed at the fixture.
process.env.STRIPE_SECRET_KEY ??= "sk_test_fixture_never_real";
process.env.STRIPE_MOCK_HOST = "127.0.0.1";
process.env.STRIPE_MOCK_PORT = "12111";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { ddlOnSharedTable } from "@/lib/__tests__/_shared-table-ddl";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { log } from "@/server/logger";

// The Sentry sink a charged-but-unrecorded raise reports through. Mocked so a
// test can read what was reported; nothing else in this file reports.
const sentry = vi.hoisted(() => ({ captureError: vi.fn() }));
vi.mock("@/lib/sentry", () => sentry);
import {
  ATTACH_PREVIEW_MAX_AGE_S,
  BILLED_NOT_ADDED,
  CHARGED_NOT_ADDED,
  attachOrgToGroup,
  detachOrgFromGroup,
  previewAttachCharge,
  syncGroupQuantity,
} from "@/server/usecases/billing-groups";
import {
  startStripeFixtureServer,
  type StripeFixtureServer,
} from "../../../../e2e/stripe-fixture-server";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);

let fixture: StripeFixtureServer;

async function makeUser(): Promise<string> {
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`charged-${uniq()}@test.local`}, 'Charged', true) returning id`;
  return id;
}

/** A group + one org in it, owned by `ownerId`. */
async function makeGroupWithOrg(
  ownerId: string,
  opts: { stripeSubId?: string; stripeCustomerId?: string; quantityPaid?: number } = {},
): Promise<{ groupId: string; orgId: string }> {
  const [{ id: groupId }] = await sql<{ id: string }[]>`
    insert into subscriptions
      (owner_user_id, plan_key, status, quantity_paid, stripe_subscription_id,
       stripe_customer_id, current_period_end, status_changed_at)
    values (${ownerId}, 'pro', 'active', ${opts.quantityPaid ?? 1},
            ${opts.stripeSubId ?? null}, ${opts.stripeCustomerId ?? null},
            now() + interval '20 days', now())
    returning id`;
  const s = uniq();
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by, subscription_id)
    values (${`Charged ${s}`}, ${`charged-${s}`}, ${ownerId}, ${groupId}) returning id`;
  await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${ownerId}, 'owner')`;
  return { groupId, orgId };
}

/** A community group of its own for the org that will be attached. */
async function makeCommunityOrg(ownerId: string): Promise<string> {
  const [{ id: subId }] = await sql<{ id: string }[]>`
    insert into subscriptions (owner_user_id, plan_key, status, quantity_paid)
    values (${ownerId}, 'community', 'active', 1) returning id`;
  const s = uniq();
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by, subscription_id)
    values (${`Joiner ${s}`}, ${`joiner-${s}`}, ${ownerId}, ${subId}) returning id`;
  await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${ownerId}, 'owner')`;
  return orgId;
}

beforeAll(async () => {
  if (!HAS_DB) return;
  fixture = await startStripeFixtureServer(12111);
});
beforeEach(() => fixture?.reset());
afterEach(() => vi.unstubAllEnvs());

/** The staff mailbox a raise left for a human is alerted at: set per test that reads the alert. */
const STAFF_INBOX = "staff-alerts@test.local";

/** The `staff_billing_raise_unrecorded` alerts queued for an attach of `orgId` into `groupId` (reportUnrecordedRaise's once-key is
 *  `<group>:attach:<org>:<priced moment>`), with the address each was queued to. */
async function unrecordedRaiseAlerts(groupId: string, orgId: string): Promise<{ recipient: string; subject: string }[]> {
  return sql<{ recipient: string; subject: string }[]>`
    select recipient, subject from email_outbox
     where kind = 'staff_billing_raise_unrecorded' and dedupe_key like ${`${groupId}:attach:${orgId}:%`}`;
}
afterAll(async () => {
  await fixture?.close();
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("charged attach against the real SDK + Stripe fixture", () => {
  it("charges a prorated seat when an org joins a live, fully-paid group", async () => {
    const payer = await makeUser();
    const subId = "sub_" + uniq();
    const { groupId } = await makeGroupWithOrg(payer, {
      stripeSubId: subId,
      stripeCustomerId: "cus_" + uniq(),
      quantityPaid: 1, // the one org already there is paid for
    });
    fixture.seedSubscription({ id: subId, customer: "cus_seed", quantity: 1, scheme: "tiered" });
    const joiner = await makeCommunityOrg(payer);

    const res = await attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId });

    // The second seat is genuinely new (2 > 1 held AND 2 > 1 paid), so it charges.
    expect(res.charged).toBe(true);
    expect(res.quantity).toBe(2);

    // And it reached Stripe over HTTP with the right shape.
    const update = fixture.calls.find(
      (c) => c.method === "POST" && c.path === `/v1/subscriptions/${subId}`,
    );
    expect(update).toBeDefined();
    expect(update!.body["items[0][quantity]"]).toBe("2");
    expect(update!.body["proration_behavior"]).toBe("create_prorations");
  });

  it("does NOT charge when re-adding into a slot already paid for", async () => {
    const payer = await makeUser();
    const subId = "sub_" + uniq();
    // Two seats already PAID for, one org present: a freed, still-paid slot.
    const { groupId } = await makeGroupWithOrg(payer, {
      stripeSubId: subId,
      stripeCustomerId: "cus_" + uniq(),
      quantityPaid: 2,
    });
    fixture.seedSubscription({ id: subId, customer: "cus_seed", quantity: 2, scheme: "tiered" });
    const joiner = await makeCommunityOrg(payer);

    const res = await attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId });

    // active becomes 2, which is NOT past the 2 already paid — free.
    expect(res.charged).toBe(false);
    // The item was already at 2, so no quantity update is sent at all.
    const update = fixture.calls.find(
      (c) => c.method === "POST" && c.path === `/v1/subscriptions/${subId}`,
    );
    expect(update).toBeUndefined();
  });

  it("previews the exact prorated amount on a live, fully-paid group", async () => {
    const payer = await makeUser();
    const subId = "sub_" + uniq();
    const { groupId } = await makeGroupWithOrg(payer, {
      stripeSubId: subId,
      stripeCustomerId: "cus_" + uniq(),
      quantityPaid: 1,
    });
    fixture.seedSubscription({ id: subId, customer: "cus_seed", quantity: 1 });
    fixture.setUpcomingProration(900, "gbp"); // £9.00 prorated

    const at = Date.UTC(2026, 10, 23, 9, 30, 0);
    const preview = await previewAttachCharge(groupId, at);
    // A monthly bill (the fixture's default cadence): the raise lands on the
    // next invoice.
    expect(preview).toEqual({
      amount_minor: 900,
      currency: "gbp",
      timing: "next_invoice",
      proration_date: at / 1000,
    });
  });

  it("SEQUENCE: a later monthly attach in the period previews only its OWN proration, not what an earlier change left pending (D9-1)", async () => {
    // A preview lists every proration already pending on the subscription beside the change's own (the sandbox's shape, 2026-11-23):
    // priced as their sum, the second attach in a month would read 900 + 699.
    const payer = await makeUser();
    const subId = "sub_" + uniq();
    const customer = "cus_" + uniq();
    const { groupId } = await makeGroupWithOrg(payer, { stripeSubId: subId, stripeCustomerId: customer, quantityPaid: 1 });
    fixture.seedSubscription({ id: subId, customer, quantity: 1 });
    fixture.setUpcomingProration(900, "gbp");
    fixture.addPendingProration(subId, 699);
    const at = Date.UTC(2026, 10, 23, 9, 30, 0);
    expect(await previewAttachCharge(groupId, at)).toEqual({
      amount_minor: 900,
      currency: "gbp",
      timing: "next_invoice",
      proration_date: at / 1000,
    });
    // Told apart by the customer's pending invoice items, asked for once.
    const asked = fixture.calls.filter((c) => c.method === "GET" && c.path === "/v1/invoiceitems");
    expect(asked).toHaveLength(1);
  });

  it("a monthly preview that names no Stripe customer is refused, never priced as if nothing were pending", async () => {
    const payer = await makeUser();
    const subId = "sub_" + uniq();
    const { groupId } = await makeGroupWithOrg(payer, { stripeSubId: subId, quantityPaid: 1 });
    fixture.seedSubscription({ id: subId, customer: "", quantity: 1 });
    fixture.setUpcomingProration(900);
    await expect(previewAttachCharge(groupId)).rejects.toThrow(/no Stripe customer/);
  });

  // A monthly raise books proration lines onto the next invoice, and the preview's figure is the sum of the lines of THIS change.
  // A raise that previews no such line at all is unreadable, not free: quoting "no charge" would be told to the payer before a click
  // that does bill the seat. A sum of nothing or below WITH lines present is a legitimate zero.
  async function monthlyRaiseGroup(interval: "month" | "year" = "month") {
    const payer = await makeUser();
    const subId = "sub_" + uniq();
    const { groupId } = await makeGroupWithOrg(payer, { stripeSubId: subId, stripeCustomerId: "cus_" + uniq(), quantityPaid: 1 });
    fixture.seedSubscription({ id: subId, customer: "cus_seed", quantity: 1, scheme: "tiered", interval });
    return { subId, groupId };
  }

  it.each([
    ["one line of nothing", 0],
    ["one line that is a credit", -300],
  ])("a monthly raise whose preview carries %s is a legitimate no-charge: null, not a refusal", async (_, amount) => {
    const { groupId } = await monthlyRaiseGroup();
    fixture.setUpcomingProration(amount);
    expect(await previewAttachCharge(groupId)).toBeNull();
    // PREMISE: the preview did list the change's own proration line (the case that is NOT the unreadable one).
    const listed = fixture.calls.filter((c) => c.path === "/v1/invoices/create_preview");
    expect(listed).toHaveLength(1);
  });

  it.each([
    ["lists no line of its own", "none"],
    ["lists a line no reader recognises as a proration", "unflagged"],
  ] as const)("a monthly raise whose preview %s is refused, never quoted as free", async (_, shape) => {
    const { groupId } = await monthlyRaiseGroup();
    fixture.setUpcomingProration(900);
    fixture.setUpcomingOwnLines(shape);
    await expect(previewAttachCharge(groupId)).rejects.toThrow(/lists no proration line of its own/);
  });

  it("SEQUENCE: a proration an earlier change left pending does not stand in for the raise's own line — still refused", async () => {
    const { subId, groupId } = await monthlyRaiseGroup();
    fixture.setUpcomingProration(900);
    fixture.setUpcomingOwnLines("none");
    fixture.addPendingProration(subId, 699);
    await expect(previewAttachCharge(groupId)).rejects.toThrow(/lists no proration line of its own/);
  });

  it("the refusal is the monthly bill's alone: a yearly raise is priced off the invoice's total, whatever lines it lists", async () => {
    const { groupId } = await monthlyRaiseGroup("year");
    fixture.setUpcomingProration(6399);
    fixture.setUpcomingOwnLines("none");
    expect(await previewAttachCharge(groupId)).toMatchObject({ amount_minor: 6399, timing: "now" });
  });

  it("previews null (free) for a non-live group and for a paid freed slot", async () => {
    const payer = await makeUser();
    // Non-live (community, no Stripe subscription).
    const [{ id: community }] = await sql<{ id: string }[]>`
      insert into subscriptions (owner_user_id, plan_key, status, quantity_paid)
      values (${payer}, 'community', 'active', 1) returning id`;
    const c = uniq();
    await sql`insert into organizations (name, slug, created_by, subscription_id)
              values (${`NL ${c}`}, ${`nl-${c}`}, ${payer}, ${community})`;
    expect(await previewAttachCharge(community)).toBeNull();

    // Live but with a freed, still-paid slot (quantity_paid 2, one org).
    const subId = "sub_" + uniq();
    const { groupId } = await makeGroupWithOrg(payer, {
      stripeSubId: subId,
      stripeCustomerId: "cus_" + uniq(),
      quantityPaid: 2,
    });
    fixture.seedSubscription({ id: subId, customer: "cus_seed2", quantity: 2 });
    expect(await previewAttachCharge(groupId)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// One charge per extra organisation
// ---------------------------------------------------------------------------
//
// An organisation standing on a PAID extra-organisation place is billed by the
// rider item only, so the plan item stops at P. One standing on a GRANTED place
// (free, staff-given) stays on the plan item at the tier-2 rate (owner ruling
// Q2 = B). The org_addons rows are fixtures: the webhook is their single writer
// in production (extra-orgs.ts), and this file has no webhook to run.

/** A live group holding `n` orgs, all owned by `ownerId`. */
async function makeGroupWithOrgs(
  ownerId: string,
  n: number,
  opts: {
    stripeSubId: string;
    quantityPaid: number;
    status?: "active" | "past_due" | "trialing";
    statusChangedDaysAgo?: number;
  },
): Promise<{ groupId: string; orgIds: string[] }> {
  const [{ id: groupId }] = await sql<{ id: string }[]>`
    insert into subscriptions
      (owner_user_id, plan_key, status, quantity_paid, stripe_subscription_id,
       stripe_customer_id, current_period_end, status_changed_at)
    values (${ownerId}, 'pro', ${opts.status ?? "active"}, ${opts.quantityPaid},
            ${opts.stripeSubId}, ${"cus_" + uniq()}, now() + interval '20 days',
            now() - (${opts.statusChangedDaysAgo ?? 0} * interval '1 day'))
    returning id`;
  const orgIds: string[] = [];
  for (let i = 0; i < n; i++) {
    const s = uniq();
    const [{ id }] = await sql<{ id: string }[]>`
      insert into organizations (name, slug, created_by, subscription_id)
      values (${`Rider ${s}`}, ${`rider-${s}`}, ${ownerId}, ${groupId}) returning id`;
    await sql`insert into org_members (org_id, user_id, role) values (${id}, ${ownerId}, 'owner')`;
    orgIds.push(id);
  }
  return { groupId, orgIds };
}

/** An extra-organisation place on the group: `active` is paid on the Stripe
 *  rider item, `granted` is a free staff place with no Stripe item. */
async function addPlaces(groupId: string, qty: number, status: "active" | "granted") {
  await sql`
    insert into org_addons (wallet_id, target_org_id, feature_key, delta_each, qty, status)
    values (${groupId}, null, 'orgs.max_owned', 1, ${qty}, ${status})`;
}

async function readPaid(groupId: string): Promise<number> {
  const [{ quantity_paid }] = await sql<{ quantity_paid: number }[]>`
    select quantity_paid from subscriptions where id = ${groupId}`;
  return quantity_paid;
}

async function liveCount(groupId: string): Promise<number> {
  const [{ n }] = await sql<{ n: number }[]>`
    select count(*)::int as n from organizations
     where subscription_id = ${groupId} and deleted_at is null`;
  return n;
}

const subUpdates = (subId: string) =>
  fixture.calls.filter((c) => c.method === "POST" && c.path === `/v1/subscriptions/${subId}`);

describe.skipIf(!HAS_DB)("one charge per extra organisation", () => {
  // Pro's orgs.max_owned, READ from the matrix, never typed.
  let P = 0;
  beforeAll(async () => {
    const [row] = await sql<{ int_value: number | null }[]>`
      select int_value from plan_entitlements
       where plan_key = 'pro' and feature_key = 'orgs.max_owned'`;
    expect(row?.int_value, "no pro orgs.max_owned row").toBeTypeOf("number");
    P = row!.int_value!;
    // The degraded (community) cap must differ from P, or the past_due case
    // below cannot tell a resolver-read limit from the plan's own.
    expect(P).toBeGreaterThan(1);
  });

  it("with one PAID rider place, attaching the (P+1)th org writes no plan-item update and charges nothing", async () => {
    const payer = await makeUser();
    const subId = "sub_" + uniq();
    const { groupId } = await makeGroupWithOrgs(payer, P, { stripeSubId: subId, quantityPaid: P });
    await addPlaces(groupId, 1, "active");
    fixture.seedSubscription({ id: subId, customer: "cus_seed", quantity: P, scheme: "tiered" });
    const joiner = await makeCommunityOrg(payer);

    const res = await attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId });

    // The org IS on the bill (the rider's place admitted it) …
    expect(await liveCount(groupId)).toBe(P + 1);
    // … and the plan item still bills P: the rider item pays for the new one.
    expect(res.charged).toBe(false);
    expect(res.quantity).toBe(P);
    expect(subUpdates(subId)).toHaveLength(0);
    expect(await readPaid(groupId)).toBe(P);
  });

  it("with a GRANTED place, attaching the (P+1)th org raises the plan item to P+1 and charges", async () => {
    const payer = await makeUser();
    const subId = "sub_" + uniq();
    const { groupId } = await makeGroupWithOrgs(payer, P, { stripeSubId: subId, quantityPaid: P });
    await addPlaces(groupId, 1, "granted");
    fixture.seedSubscription({ id: subId, customer: "cus_seed", quantity: P, scheme: "tiered" });
    const joiner = await makeCommunityOrg(payer);

    const res = await attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId });

    expect(res.charged).toBe(true);
    expect(res.quantity).toBe(P + 1);
    const updates = subUpdates(subId);
    expect(updates).toHaveLength(1);
    expect(updates[0].body["items[0][quantity]"]).toBe(String(P + 1));
    expect(updates[0].body["proration_behavior"]).toBe("create_prorations");
    expect(await readPaid(groupId)).toBe(P + 1);
  });

  it("previews an attach onto a paid rider place as free, and onto a granted place as a charge", async () => {
    fixture.setUpcomingProration(900, "gbp");
    const payer = await makeUser();

    const paidSub = "sub_" + uniq();
    const paid = await makeGroupWithOrgs(payer, P, { stripeSubId: paidSub, quantityPaid: P });
    await addPlaces(paid.groupId, 1, "active");
    fixture.seedSubscription({ id: paidSub, customer: "cus_seed", quantity: P });
    expect(await previewAttachCharge(paid.groupId)).toBeNull();

    // Positive pair: the same group shape with a granted place previews the
    // charge, so the null above is the paid-rider rule and not a dead preview.
    const grantedSub = "sub_" + uniq();
    const granted = await makeGroupWithOrgs(payer, P, { stripeSubId: grantedSub, quantityPaid: P });
    await addPlaces(granted.groupId, 1, "granted");
    fixture.seedSubscription({ id: grantedSub, customer: "cus_seed", quantity: P });
    expect(await previewAttachCharge(granted.groupId)).toMatchObject({
      amount_minor: 900,
      currency: "gbp",
      timing: "next_invoice",
    });
  });

  it("previews free when the plan item already holds the raised quantity, as the attach then charges nothing", async () => {
    // The paid mark can sit below what the item holds (a renewal records the
    // invoice's count while the item had already moved on). The sync's charge
    // test weighs BOTH, so the preview must too, or it quotes an amount for an
    // attach that writes nothing.
    fixture.setUpcomingProration(900, "gbp");
    const payer = await makeUser();
    const subId = "sub_" + uniq();
    const { groupId } = await makeGroupWithOrgs(payer, 1, { stripeSubId: subId, quantityPaid: 1 });
    fixture.seedSubscription({ id: subId, customer: "cus_seed", quantity: 2, scheme: "tiered" });

    expect(await previewAttachCharge(groupId)).toBeNull();

    const joiner = await makeCommunityOrg(payer);
    const res = await attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId });
    expect(res.charged).toBe(false);
    expect(subUpdates(subId)).toHaveLength(0);
  });

  it("a past_due Pro group past its grace keeps its plan item at its org count, never the degraded cap", async () => {
    // 20 days past_due: the entitlement resolver now reads this group as
    // community. The plan-item quantity must come from what the group BOUGHT,
    // not from that degraded read, or a sync would cut the item.
    //
    // The witness is one PAID extra-organisation place that nobody stands on.
    // On the purchased base (P) it is unused, so the plan item bills all P
    // orgs. On a degraded base below P the same place would count as IN USE,
    // and the item would drop to P − 1. Without the place, no base could
    // change the answer (paid places 0 ⇒ in-use 0), which is how this test
    // went vacuous once (review m1).
    const [community] = await sql<{ int_value: number | null }[]>`
      select int_value from plan_entitlements
       where plan_key = 'community' and feature_key = 'orgs.max_owned'`;
    expect(community?.int_value, "no community orgs.max_owned row").toBeTypeOf("number");
    expect(community!.int_value!).toBeLessThan(P);

    const payer = await makeUser();
    const subId = "sub_" + uniq();
    const { groupId } = await makeGroupWithOrgs(payer, P, {
      stripeSubId: subId,
      quantityPaid: P + 1,
      status: "past_due",
      statusChangedDaysAgo: 20,
    });
    await addPlaces(groupId, 1, "active");
    // The item drifted one high (a decrement that never landed), so the sync
    // has to write, and the quantity it writes is the assertion.
    fixture.seedSubscription({ id: subId, customer: "cus_seed", quantity: P + 1, scheme: "tiered" });

    const res = await syncGroupQuantity(groupId);

    expect(res.quantity).toBe(P);
    const updates = subUpdates(subId);
    expect(updates).toHaveLength(1);
    expect(updates[0].body["items[0][quantity]"]).toBe(String(P));
    expect(updates[0].body["proration_behavior"]).toBe("none");
  });

  /** Where `orgId` landed after a detach: its new group's plan and comp. */
  async function landing(orgId: string): Promise<{ plan_key: string; comped: boolean }> {
    const [row] = await sql<{ plan_key: string; comped_until: Date | null }[]>`
      select s.plan_key, s.comped_until from organizations o
        join subscriptions s on s.id = o.subscription_id
       where o.id = ${orgId}`;
    return { plan_key: row!.plan_key, comped: row!.comped_until !== null };
  }

  async function compAudits(orgId: string): Promise<number> {
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from staff_audit_log
       where action = 'billing_group.detach_comp_granted' and target_id = ${orgId}`;
    return n;
  }

  it("SEQUENCE: a ride-out while a paid place is in use lands on Community with no comp, then another org takes the freed place free", async () => {
    // P + 2 orgs on 2 paid places: the plan item bills P, the rider bills 2.
    const payer = await makeUser();
    const subId = "sub_" + uniq();
    const { groupId, orgIds } = await makeGroupWithOrgs(payer, P + 2, {
      stripeSubId: subId,
      quantityPaid: P,
    });
    await addPlaces(groupId, 2, "active");
    fixture.seedSubscription({ id: subId, customer: "cus_seed", quantity: P, scheme: "tiered" });

    // 1. Ride out (the default mode). Orgs stand on paid places, so the server
    //    degrades it to release: the leaver lands on
    //    Community now with no comp and no comp audit, and the plan item and its
    //    paid mark hold at P.
    const leaver = orgIds[P + 1]!;
    await detachOrgFromGroup({ actorUserId: payer, orgId: leaver });
    expect(await landing(leaver)).toEqual({ plan_key: "community", comped: false });
    expect(await compAudits(leaver)).toBe(0);
    expect(await liveCount(groupId)).toBe(P + 1);
    expect(subUpdates(subId)).toHaveLength(0);
    expect(await readPaid(groupId)).toBe(P);

    // 2. Another org attaches onto the paid place the leaver freed: the plan
    //    item stays at P and nothing is charged.
    const joiner = await makeCommunityOrg(payer);
    const res = await attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId });
    expect(await liveCount(groupId)).toBe(P + 2);
    expect(res.charged).toBe(false);
    expect(res.quantity).toBe(P);
    expect(subUpdates(subId)).toHaveLength(0);
    expect(await readPaid(groupId)).toBe(P);
  });

  it("a ride-out with the paid place UNUSED still keeps the leaver's plan to the period end", async () => {
    // The positive pair: P orgs and one paid place nobody stands on, so no
    // paid place is in use and the ride-out is honoured.
    const payer = await makeUser();
    const subId = "sub_" + uniq();
    const { groupId, orgIds } = await makeGroupWithOrgs(payer, P, { stripeSubId: subId, quantityPaid: P });
    await addPlaces(groupId, 1, "active");
    fixture.seedSubscription({ id: subId, customer: "cus_seed", quantity: P, scheme: "tiered" });

    const leaver = orgIds[P - 1]!;
    await detachOrgFromGroup({ actorUserId: payer, orgId: leaver });
    expect(await landing(leaver)).toEqual({ plan_key: "pro", comped: true });
    expect(await compAudits(leaver)).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Yearly raises are charged now; a decline refuses and undoes
// ---------------------------------------------------------------------------
//
// On a yearly bill the prorated rest of the year is invoiced and charged at the
// click (`always_invoice`), and a payment Stripe cannot collect rejects the
// update (`error_if_incomplete`). The attach calls Stripe INSIDE its own
// transaction, after every database write and before the commit, so a refusal
// rolls the whole move back: no org attached, no paid mark, no wallet merge, no
// audit row — and a retry cannot charge twice, because nothing was applied.
// Monthly attaches take the same path: a Stripe failure
// refuses the attach instead of leaving it attached and under-billed.

describe.skipIf(!HAS_DB)("yearly raises are charged now; a decline refuses and undoes", () => {
  beforeEach(() => {
    sentry.captureError.mockClear();
  });

  const updates = (subId: string) =>
    fixture.calls.filter((c) => c.method === "POST" && c.path === `/v1/subscriptions/${subId}`);
  /** Updates Stripe ran (answered 200, not replayed from its idempotency store). */
  const applied = (subId: string) => updates(subId).filter((c) => c.status === 200 && !c.replayed);
  /** Applied updates that billed a raise. */
  const raises = (subId: string) =>
    applied(subId).filter((c) => c.body["proration_behavior"] !== "none");
  const nowS = () => Math.floor(Date.now() / 1000);

  /** A deferred trigger that fails the COMMIT of any transaction that updates
   *  `table` (rows matching `when`), so the failure lands after every
   *  statement — and after Stripe — has run. Returns its remover. */
  async function failCommitOn(table: string, when: string): Promise<() => Promise<void>> {
    const fn = `t5_boom_${uniq()}`;
    await sql.unsafe(`create function ${fn}() returns trigger language plpgsql as $$ begin raise exception 'refused at commit'; end $$`);
    const remove = async () => {
      await ddlOnSharedTable(`drop trigger if exists ${fn} on ${table}`);
      await sql.unsafe(`drop function if exists ${fn}()`);
    };
    try {
      await ddlOnSharedTable(
        `create constraint trigger ${fn} after update on ${table} deferrable initially deferred for each row when (${when}) execute function ${fn}()`,
      );
    } catch (e) {
      await remove();
      throw e;
    }
    return remove;
  }

  async function groupOf(orgId: string): Promise<string | null> {
    const [row] = await sql<{ subscription_id: string | null }[]>`
      select subscription_id from organizations where id = ${orgId}`;
    return row?.subscription_id ?? null;
  }

  async function paidOf(groupId: string): Promise<number> {
    const [row] = await sql<{ quantity_paid: number }[]>`
      select quantity_paid from subscriptions where id = ${groupId}`;
    return row!.quantity_paid;
  }

  /** Ledger rows a wallet merge writes, on either side of the move. */
  async function mergeRows(...walletIds: string[]): Promise<number> {
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from ai_credit_ledger
       where source = 'group_merge' and wallet_id in ${sql(walletIds)}`;
    return n;
  }

  /** Audit rows the attach writes when the org leaves a wallet it shares. */
  async function forfeitAudits(orgId: string): Promise<number> {
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from staff_audit_log where target_id = ${orgId}`;
    return n;
  }

  /** A live Pro group of one org on `interval`, paid for one seat, and a
   *  joiner in a community group of its own. */
  async function liveGroupAndJoiner(interval: "month" | "year") {
    const payer = await makeUser();
    const subId = "sub_" + uniq();
    const { groupId } = await makeGroupWithOrg(payer, {
      stripeSubId: subId,
      stripeCustomerId: "cus_" + uniq(),
      quantityPaid: 1,
    });
    fixture.seedSubscription({ id: subId, customer: "cus_seed", quantity: 1, scheme: "tiered", interval });
    const joiner = await makeCommunityOrg(payer);
    const joinerGroup = (await groupOf(joiner))!;
    return { payer, subId, groupId, joiner, joinerGroup };
  }

  /** The refusal an attach rejects with, or null if it resolved. */
  async function refusalOf(p: Promise<unknown>): Promise<HttpError | null> {
    try {
      await p;
      return null;
    } catch (err) {
      expect(err).toBeInstanceOf(HttpError);
      return err as HttpError;
    }
  }

  it("yearly attach updates the plan item with always_invoice + error_if_incomplete, inside the transaction", async () => {
    const { payer, subId, groupId, joiner, joinerGroup } = await liveGroupAndJoiner("year");
    // Read from ANOTHER connection while Stripe is being called: the move must
    // not be committed yet, or a refusal could not undo it.
    let duringStripe: string | null = "unread";
    fixture.onUpdate(async () => {
      duringStripe = await groupOf(joiner);
    });

    const pinned = nowS() - 30;
    const res = await attachOrgToGroup({
      actorUserId: payer,
      orgId: joiner,
      subscriptionId: groupId,
      prorationDate: pinned,
    });

    expect(duringStripe).toBe(joinerGroup);
    expect(res.charged).toBe(true);
    expect(res.timing).toBe("now");
    const sent = updates(subId);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body["items[0][quantity]"]).toBe("2");
    expect(sent[0]!.body["proration_behavior"]).toBe("always_invoice");
    expect(sent[0]!.body["payment_behavior"]).toBe("error_if_incomplete");
    // Prorated at the moment the preview priced, and named for Stripe's
    // idempotency layer by bill, org, the group the org came FROM (its
    // membership at the attach), quantity and that moment.
    expect(sent[0]!.body["proration_date"]).toBe(String(pinned));
    expect(sent[0]!.idempotencyKey).toBe(`attach-raise:${groupId}:${joiner}:${joinerGroup}:2:${pinned}`);
    // And the move committed after it.
    expect(await groupOf(joiner)).toBe(groupId);
    expect(await paidOf(groupId)).toBe(2);
  });

  it("yearly attach with a declining card is refused 409 card_declined and the org is NOT attached", async () => {
    const { payer, subId, groupId, joiner, joinerGroup } = await liveGroupAndJoiner("year");
    // Credits on the joiner's own wallet: an attach that got as far as the
    // merge would move them, so their staying put is a witness.
    await sql`
      insert into ai_credit_ledger (wallet_id, delta, source, bucket, balance_after)
      values (${joinerGroup}, 40, 'admin_adjust', 'pack', 40)`;
    fixture.refuseUpdates({ status: 402, type: "card_error", code: "card_declined", message: "Your card was declined." });

    const err = await refusalOf(attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId }));

    expect(err?.status).toBe(409);
    expect(err?.code).toBe("card_declined");
    expect(err?.message).toBe("Your card was declined. Update your payment method and try again.");
    // The refused update WAS the yearly raise…
    expect(updates(subId)).toHaveLength(1);
    expect(updates(subId)[0]!.body["proration_behavior"]).toBe("always_invoice");
    // …and nothing moved anywhere.
    expect(await groupOf(joiner)).toBe(joinerGroup);
    expect(await paidOf(groupId)).toBe(1);
    expect(await mergeRows(joinerGroup, groupId)).toBe(0);
    expect(await forfeitAudits(joiner)).toBe(0);
    // Not a charged-but-unrecorded case: nothing reached Stripe's books.
    expect(sentry.captureError).not.toHaveBeenCalled();
  });

  it.each([
    // What the sandbox answered for pm_card_authenticationRequired on a yearly raise (2026-11-23): a 402 card error whose code is
    // not in the SDK's declared list.
    ["the sandbox's own answer", { code: "subscription_payment_intent_requires_action" }],
    ["authentication_required with its payment intent waiting", { code: "authentication_required", payment_intent: { id: "pi_x", status: "requires_action" } }],
  ])("a bank that asks to confirm the payment (%s) is refused 409 authentication_required, nothing charged, the org NOT attached (D9-3)", async (_label, refusal) => {
    const { payer, subId, groupId, joiner, joinerGroup } = await liveGroupAndJoiner("year");
    // A sibling on the joiner's old bill: an attach that got as far as the
    // wallet step would write a forfeit audit row for it.
    const s = uniq();
    const [{ ownerId }] = await sql<{ ownerId: string }[]>`
      select owner_user_id as "ownerId" from subscriptions where id = ${joinerGroup}`;
    const [{ id: sibling }] = await sql<{ id: string }[]>`
      insert into organizations (name, slug, created_by, subscription_id)
      values (${`Sibling ${s}`}, ${`sibling-${s}`}, ${ownerId}, ${joinerGroup}) returning id`;
    expect(sibling).toBeTruthy();
    fixture.refuseUpdates({ status: 402, type: "card_error", message: "Payment for this subscription requires additional user action.", ...refusal });

    const err = await refusalOf(attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId }));

    // Money as for a decline (refused, nothing applied, nothing moved); the payer told what actually happened.
    expect(err?.status).toBe(409);
    expect(err?.code).toBe("authentication_required");
    expect(err?.message).toBe(
      "Your bank asked to confirm this payment. Nothing was charged and the organisation was not added. Confirm payments are possible from this device, or use another card, then try again.",
    );
    expect(updates(subId)).toHaveLength(1);
    expect(await groupOf(joiner)).toBe(joinerGroup);
    expect(await paidOf(groupId)).toBe(1);
    expect(await forfeitAudits(joiner)).toBe(0);
  });

  it("a commit failure after a yearly raise puts the plan item back, keeps the paid seat, tells the payer their card was charged, reports it, and a retry charges nothing more", async () => {
    const { payer, subId, groupId, joiner, joinerGroup } = await liveGroupAndJoiner("year");
    vi.stubEnv("STAFF_ALERT_EMAIL", STAFF_INBOX);
    const logged = vi.spyOn(log, "error");
    // Refused AT COMMIT, so the Stripe update has already gone through when the
    // transaction fails — the one order in which money moves and the database
    // does not record it.
    const restore = await failCommitOn("organizations", `new.id = '${joiner}'`);
    let err: HttpError | null;
    try {
      err = await refusalOf(attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId }));
    } finally {
      await restore();
    }

    // Stripe took the raise…
    expect(raises(subId)).toHaveLength(1);
    expect(raises(subId)[0]!.body["proration_behavior"]).toBe("always_invoice");
    // …the database rolled back, and the payer is told what happened: charged,
    // not added, and a re-add costs nothing…
    expect(err?.status).toBe(502);
    expect(err?.code).toBe(CHARGED_NOT_ADDED);
    expect(err?.code).toBe("charged_not_added");
    expect(err?.message).toBe(
      "Your card was charged, but the organisation was not added. Add it again: there is no further charge.",
    );
    expect(await groupOf(joiner)).toBe(joinerGroup);
    // …and the plan item was put back, with no credit, while the seat Stripe
    // was paid for is recorded as a paid slot.
    const undo = applied(subId).at(-1)!;
    expect(undo.body["items[0][quantity]"]).toBe("1");
    expect(undo.body["proration_behavior"]).toBe("none");
    expect(fixture.itemQuantity(subId)).toBe(1);
    expect(await paidOf(groupId)).toBe(2);
    // Put right, and still reported: a card was charged for an organisation
    // that is not on the bill until the payer re-adds it.
    expect(sentry.captureError).toHaveBeenCalledTimes(1);
    expect(sentry.captureError.mock.calls[0]![1]).toMatchObject({
      extra: expect.objectContaining({ stripeSubscriptionId: subId, outcome: "accepted", restored: true }),
    });
    // …and, since D1, the staff alert too: one, for this incident.
    expect(await unrecordedRaiseAlerts(groupId, joiner)).toHaveLength(1);
    expect(
      logged.mock.calls.filter(([, m]) => typeof m === "string" && m.includes("may have billed a raise")),
    ).toHaveLength(1);
    logged.mockRestore();

    // The retry re-adds into the paid slot: the item goes back up with no
    // proration, and the payer was charged once in all.
    const res = await attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId });
    expect(res.charged).toBe(false);
    expect(raises(subId)).toHaveLength(1);
    expect(applied(subId).at(-1)!.body["proration_behavior"]).toBe("none");
    expect(fixture.itemQuantity(subId)).toBe(2);
    expect(await groupOf(joiner)).toBe(groupId);
    expect(await paidOf(groupId)).toBe(2);
  });

  it("a commit failure after a MONTHLY raise says the cost went on the next invoice, not that a card was charged; the retry is free", async () => {
    const { payer, subId, groupId, joiner, joinerGroup } = await liveGroupAndJoiner("month");
    const restore = await failCommitOn("organizations", `new.id = '${joiner}'`);
    let err: HttpError | null;
    try {
      err = await refusalOf(attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId }));
    } finally {
      await restore();
    }
    expect(raises(subId)).toHaveLength(1);
    expect(raises(subId)[0]!.body["proration_behavior"]).toBe("create_prorations");
    expect(err?.status).toBe(502);
    expect(err?.code).toBe(BILLED_NOT_ADDED);
    expect(err?.code).toBe("billed_not_added");
    expect(err?.message).toBe(
      "The cost was added to your next invoice, but the organisation was not added. Add it again: there is no further charge.",
    );
    expect(err?.message).not.toMatch(/card/i);
    expect(await groupOf(joiner)).toBe(joinerGroup);
    expect(fixture.itemQuantity(subId)).toBe(1);
    expect(await paidOf(groupId)).toBe(2);
    expect(sentry.captureError).toHaveBeenCalledTimes(1);

    const res = await attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId });
    expect(res.charged).toBe(false);
    expect(raises(subId)).toHaveLength(1);
    expect(await groupOf(joiner)).toBe(groupId);
  });

  it("an SDK re-send answered 409 or 429 while the first send still runs is an UNKNOWN outcome, never 'nothing applied': put back and reported (re-review I5)", async () => {
    // The first send applies (the card is charged) and its connection drops;
    // the SDK re-sends it with the same key while Stripe is still running the
    // first, and the re-send is answered 409 (or 429). That answer is about
    // the re-send only.
    const rows = [
      { status: 409, type: "idempotency_error" },
      { status: 429, type: "rate_limit_error", code: "rate_limit" },
    ];
    let checked = 0;
    for (const resend of rows) {
      sentry.captureError.mockClear();
      const { payer, subId, groupId, joiner, joinerGroup } = await liveGroupAndJoiner("year");
      const before = fixture.invoices.length;
      fixture.refuseUpdates({ hangup: true, applied: true, resend });

      const err = await refusalOf(
        attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId, prorationDate: nowS() - 5 }),
      );

      // PREMISE: the re-send really went out under the same key and was
      // answered with this status.
      const sent = updates(subId);
      expect(sent.length, `${resend.status}: two sends then the undo`).toBe(3);
      expect(sent[1]!.idempotencyKey).toBe(sent[0]!.idempotencyKey);
      expect(sent[1]!.status, `${resend.status}: the re-send's answer`).toBe(resend.status);
      // The first send applied: one invoice, the card charged.
      expect(fixture.invoices.length - before).toBe(1);
      // Not attached, the item put back, the paid seat kept…
      expect(err?.status).toBe(502);
      expect(await groupOf(joiner)).toBe(joinerGroup);
      expect(fixture.itemQuantity(subId)).toBe(1);
      expect(await paidOf(groupId)).toBe(2);
      // …and a human is told, because whether it was charged was not known here.
      expect(sentry.captureError, `${resend.status}: reported once`).toHaveBeenCalledTimes(1);
      expect(sentry.captureError.mock.calls[0]![1]).toMatchObject({
        extra: expect.objectContaining({ stripeSubscriptionId: subId, outcome: "unknown", restored: true }),
      });
      // The retry re-adds into the paid seat: no second charge.
      const res = await attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId });
      expect(res.charged).toBe(false);
      expect(fixture.invoices.length - before).toBe(1);
      expect(await groupOf(joiner)).toBe(groupId);
      checked++;
    }
    expect(checked).toBe(rows.length);
  });

  it("SEQUENCE: a re-send answered 409 BEFORE the first send lands (the real order): nothing is claimed put back, staff are told to check Stripe, and once it lands the retry under the same priced moment charges nothing more", async () => {
    const { payer, subId, groupId, joiner, joinerGroup } = await liveGroupAndJoiner("year");
    vi.stubEnv("STAFF_ALERT_EMAIL", STAFF_INBOX);
    const before = fixture.invoices.length;
    const at = nowS() - 5;
    fixture.refuseUpdates({ hangup: true, applied: true, resend: { status: 409, type: "idempotency_error" }, late: true });

    const err = await refusalOf(attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId, prorationDate: at }));

    // PREMISE: the SDK re-sent under the same key and was answered 409, and the first send has not run.
    const sent = updates(subId);
    expect(sent[1]!.idempotencyKey).toBe(sent[0]!.idempotencyKey);
    expect(sent[1]!.status).toBe(409);
    expect(fixture.invoices.length - before).toBe(0);
    expect(fixture.itemQuantity(subId)).toBe(1);
    // The undo read the item before the raise landed: nothing to lower, so nothing is claimed put back…
    expect(err?.status).toBe(502);
    expect(err?.code).toBeUndefined();
    expect(await groupOf(joiner)).toBe(joinerGroup);
    expect(sentry.captureError).toHaveBeenCalledTimes(1);
    expect(sentry.captureError.mock.calls[0]![1]).toMatchObject({
      extra: expect.objectContaining({ stripeSubscriptionId: subId, outcome: "unknown", restored: false }),
    });
    // …and staff are emailed (the body, `unrecordedRaiseAlertEmail`, tells them Stripe may still apply it: check Stripe).
    expect(await unrecordedRaiseAlerts(groupId, joiner)).toHaveLength(1);

    // The first send lands: the card is charged once.
    fixture.landInFlight();
    expect(fixture.invoices.length - before).toBe(1);
    expect(fixture.itemQuantity(subId)).toBe(2);

    // The retry at the same priced moment: the item already holds the seat, so nothing more is charged, and the org is added.
    const res = await attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId, prorationDate: at });
    expect(res.charged).toBe(false);
    expect(fixture.invoices.length - before).toBe(1);
    expect(await groupOf(joiner)).toBe(groupId);
    expect(await paidOf(groupId)).toBe(2);
  });

  it("SEQUENCE: attach, ride-out, re-attach with the same quantity and the same priced moment gets a NEW key, and is charged (re-review m-a)", async () => {
    const { payer, subId, groupId, joiner, joinerGroup } = await liveGroupAndJoiner("year");
    const pinned = nowS() - 60;
    const attach = () =>
      attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId, prorationDate: pinned });

    const first = await attach();
    expect(first.charged).toBe(true);
    expect(fixture.invoices).toHaveLength(1);

    // The ride-out spends the leaver's seat: the item goes back to 1 and the
    // next re-add is charged again.
    await detachOrgFromGroup({ actorUserId: payer, orgId: joiner, mode: "ride_out" });
    const rideOutGroup = (await groupOf(joiner))!;
    expect(rideOutGroup).not.toBe(groupId);
    expect(rideOutGroup).not.toBe(joinerGroup);
    expect(fixture.itemQuantity(subId)).toBe(1);
    expect(await paidOf(groupId)).toBe(1);

    // The same quantity (2) and the same moment, sent again by hand.
    const second = await attach();

    const sentRaises = updates(subId).filter((c) => c.body["proration_behavior"] === "always_invoice");
    expect(sentRaises).toHaveLength(2);
    expect(sentRaises[0]!.body["items[0][quantity]"]).toBe(sentRaises[1]!.body["items[0][quantity]"]);
    expect(sentRaises[0]!.body["proration_date"]).toBe(sentRaises[1]!.body["proration_date"]);
    expect(sentRaises[1]!.idempotencyKey).not.toBe(sentRaises[0]!.idempotencyKey);
    expect(sentRaises[1]!.idempotencyKey).toBe(`attach-raise:${groupId}:${joiner}:${rideOutGroup}:2:${pinned}`);
    // Stripe ran it — not a replay of the first attach's success — so the seat
    // the ride-out spent is billed again.
    expect(sentRaises[1]!.replayed).toBeUndefined();
    expect(fixture.invoices).toHaveLength(2);
    expect(second.charged).toBe(true);
    expect(fixture.itemQuantity(subId)).toBe(2);
    expect(await groupOf(joiner)).toBe(groupId);
    expect(await paidOf(groupId)).toBe(2);
  });

  it("a commit failure whose undo also fails is reported for a human, by the Stripe subscription id", async () => {
    const { payer, subId, groupId, joiner, joinerGroup } = await liveGroupAndJoiner("year");
    vi.stubEnv("STAFF_ALERT_EMAIL", STAFF_INBOX);
    const logged = vi.spyOn(log, "error");
    const restore = await failCommitOn("organizations", `new.id = '${joiner}'`);
    // The raise goes through; the update that would put the item back is
    // refused.
    let n = 0;
    fixture.onUpdate(() => {
      n++;
      if (n === 2) fixture.refuseUpdates({ status: 400, type: "invalid_request_error", message: "nope" });
    });
    let err: HttpError | null;
    try {
      err = await refusalOf(attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId }));
    } finally {
      await restore();
      fixture.onUpdate(null);
    }

    expect(err?.status).toBe(502);
    expect(n).toBe(2);
    expect(raises(subId)).toHaveLength(1);
    // Stripe still bills the seat; the database never recorded it.
    expect(fixture.itemQuantity(subId)).toBe(2);
    expect(await groupOf(joiner)).toBe(joinerGroup);
    expect(await paidOf(groupId)).toBe(1);
    const report = logged.mock.calls.find(
      ([fields]) => (fields as { stripeSubscriptionId?: string }).stripeSubscriptionId === subId,
    );
    expect(report, "log.error names the Stripe subscription").toBeDefined();
    expect(sentry.captureError).toHaveBeenCalledTimes(1);
    expect(sentry.captureError.mock.calls[0]![1]).toMatchObject({
      extra: expect.objectContaining({
        stripeSubscriptionId: subId,
        subscriptionId: groupId,
        orgId: joiner,
        outcome: "accepted",
        restored: false,
      }),
    });
    // And a staff email, on the outbox (D1): one row, to the staff inbox, naming the group.
    const alerts = await unrecordedRaiseAlerts(groupId, joiner);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.recipient).toBe(STAFF_INBOX);
    expect(alerts[0]!.subject).toBe(`Unrecorded Stripe raise: an organisation attach (group ${groupId})`);
    logged.mockRestore();

    // A retry finds Stripe already holding the seat: no second raise.
    const res = await attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId });
    expect(res.charged).toBe(false);
    expect(raises(subId)).toHaveLength(1);
    expect(await groupOf(joiner)).toBe(groupId);
    expect(await paidOf(groupId)).toBe(2);
  });

  it("a yearly raise whose answer never arrives is an unknown outcome: the item is put back, a human is told, and a retry charges nothing more", async () => {
    // The connection drops after Stripe applied the update: the card may have
    // been charged and nothing here heard back.
    const { payer, subId, groupId, joiner, joinerGroup } = await liveGroupAndJoiner("year");
    // Twice: the SDK re-sends a request whose connection was reset once of its
    // own accord, whatever maxNetworkRetries says (RequestSender._shouldRetry),
    // so a single hang-up is answered by its retry. The re-send carries the same
    // idempotency key, so Stripe would answer it from its store, applying
    // nothing new.
    fixture.refuseUpdates({ hangup: true, applied: true, times: 2 });
    vi.stubEnv("STAFF_ALERT_EMAIL", STAFF_INBOX);

    const err = await refusalOf(attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId }));

    expect(err?.status).toBe(502);
    expect(await groupOf(joiner)).toBe(joinerGroup);
    // Applied once at Stripe (one invoice), then put back.
    expect(fixture.invoices).toHaveLength(1);
    expect(fixture.itemQuantity(subId)).toBe(1);
    expect(await paidOf(groupId)).toBe(2);
    // Whether the card was charged is not known here: reported.
    expect(sentry.captureError).toHaveBeenCalledTimes(1);
    expect(sentry.captureError.mock.calls[0]![1]).toMatchObject({
      extra: expect.objectContaining({ stripeSubscriptionId: subId, outcome: "unknown", restored: true }),
    });
    // Even though the item was put back: whether the card was charged is unknown, so staff are emailed too (D1).
    expect(await unrecordedRaiseAlerts(groupId, joiner)).toHaveLength(1);

    const res = await attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId });
    expect(res.charged).toBe(false);
    expect(fixture.invoices).toHaveLength(1);
    expect(applied(subId).at(-1)!.body["proration_behavior"]).toBe("none");
    expect(await groupOf(joiner)).toBe(groupId);
    expect(await paidOf(groupId)).toBe(2);
  });

  it("a Stripe 5xx on a yearly raise is an unknown outcome, never 'nothing applied': reported, and the payer is told to retry", async () => {
    const { payer, subId, groupId, joiner, joinerGroup } = await liveGroupAndJoiner("year");
    fixture.refuseUpdates({ status: 500, type: "api_error", message: "Stripe is having a bad day." });

    const err = await refusalOf(attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId }));

    expect(err?.status).toBe(502);
    expect(err?.message).toBe("We could not finish adding the organisation. Please try again from the billing page.");
    expect(await groupOf(joiner)).toBe(joinerGroup);
    expect(sentry.captureError).toHaveBeenCalledTimes(1);
    expect(sentry.captureError.mock.calls[0]![1]).toMatchObject({
      extra: expect.objectContaining({ stripeSubscriptionId: subId, outcome: "unknown" }),
    });
  });

  it("SEQUENCE: two attempts with the same key raise once — Stripe answers the second from its store", async () => {
    // The double failure the key is for: the raise lands, the commit fails, and
    // the undo's own write fails after it lowered the item, so Stripe and the
    // database both say one seat again. A retry of the SAME priced attach must
    // not bill the seat a second time.
    const { payer, subId, groupId, joiner, joinerGroup } = await liveGroupAndJoiner("year");
    const pinned = nowS() - 60;
    const attempt = () =>
      attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId, prorationDate: pinned });
    const restoreOrg = await failCommitOn("organizations", `new.id = '${joiner}'`);
    const restoreSub = await failCommitOn("subscriptions", `new.id = '${groupId}'`);
    let first: HttpError | null;
    try {
      first = await refusalOf(attempt());
    } finally {
      await restoreOrg();
      await restoreSub();
    }
    expect(first?.status).toBe(502);
    expect(fixture.invoices).toHaveLength(1);
    expect(fixture.itemQuantity(subId)).toBe(1);
    expect(await paidOf(groupId)).toBe(1);
    expect(await groupOf(joiner)).toBe(joinerGroup);
    expect(sentry.captureError).toHaveBeenCalledTimes(1);

    const res = await attempt();

    // Two raises on the wire under one key; the second was answered from
    // Stripe's store and billed nothing.
    const sentRaises = updates(subId).filter((c) => c.body["proration_behavior"] === "always_invoice");
    expect(sentRaises).toHaveLength(2);
    expect(new Set(sentRaises.map((c) => c.idempotencyKey)).size).toBe(1);
    expect(sentRaises[1]!.replayed).toBe(true);
    expect(fixture.invoices).toHaveLength(1);
    expect(res.charged).toBe(true);
    expect(await groupOf(joiner)).toBe(groupId);
  });

  it("the SDK's own re-send of a raise carries the same key, so Stripe answers it from its store", async () => {
    const { payer, subId, groupId, joiner } = await liveGroupAndJoiner("year");
    // One hang-up after Stripe applied the raise: the SDK re-sends it once.
    fixture.refuseUpdates({ hangup: true, applied: true, times: 1 });

    const res = await attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId });

    expect(res.charged).toBe(true);
    const sent = updates(subId);
    expect(sent).toHaveLength(2);
    expect(sent[0]!.idempotencyKey).toBeTruthy();
    expect(sent[1]!.idempotencyKey).toBe(sent[0]!.idempotencyKey);
    expect(sent[1]!.replayed).toBe(true);
    expect(fixture.invoices).toHaveLength(1);
    expect(await groupOf(joiner)).toBe(groupId);
    expect(sentry.captureError).not.toHaveBeenCalled();
  });

  it("the yearly figure the payer is shown is what the card is charged: tax included, at the previewed moment", async () => {
    const { payer, subId, groupId, joiner } = await liveGroupAndJoiner("year");
    const start = nowS() - 100 * 86400;
    // A taxed bill: 20% on a 12000-a-year seat.
    fixture.setProrationPricing({ seatMinor: 12000, taxBps: 2000, periodStart: start, periodEnd: start + 365 * 86400 });

    const preview = await previewAttachCharge(groupId);
    expect(preview?.timing).toBe("now");
    // The payer then takes five hours to click; a raise priced at THAT moment
    // would bill a different figure.
    fixture.setClock(nowS() + 5 * 3600);
    const res = await attachOrgToGroup({
      actorUserId: payer,
      orgId: joiner,
      subscriptionId: groupId,
      prorationDate: preview!.proration_date,
    });

    expect(res.charged).toBe(true);
    expect(fixture.invoices).toHaveLength(1);
    const charged = fixture.invoices[0]!;
    expect(charged.subscription).toBe(subId);
    expect(charged.tax).toBeGreaterThan(0);
    // The figure shown is the invoice the card paid — its total, tax and all…
    expect(preview!.amount_minor).toBe(charged.total);
    // …not the pre-tax proration lines.
    expect(preview!.amount_minor).not.toBe(charged.subtotal);
    expect(charged.prorationDate).toBe(preview!.proration_date);
  });

  it("an attach priced at a moment later than now, or older than the limit, is refused before anything moves", async () => {
    const { payer, subId, groupId, joiner, joinerGroup } = await liveGroupAndJoiner("year");
    let checked = 0;
    for (const moment of [nowS() + 3600, nowS() - ATTACH_PREVIEW_MAX_AGE_S - 60]) {
      const err = await refusalOf(
        attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId, prorationDate: moment }),
      );
      expect(err?.status).toBe(409);
      expect(err?.code).toBe("preview_expired");
      checked++;
    }
    expect(checked).toBe(2);
    expect(updates(subId)).toHaveLength(0);
    expect(await groupOf(joiner)).toBe(joinerGroup);
    expect(await paidOf(groupId)).toBe(1);

    // The positive pair: a moment from a minute ago is taken.
    const res = await attachOrgToGroup({
      actorUserId: payer,
      orgId: joiner,
      subscriptionId: groupId,
      prorationDate: nowS() - 60,
    });
    expect(res.charged).toBe(true);
  });

  it("monthly attach keeps create_prorations (the positive pair)", async () => {
    const { payer, subId, groupId, joiner } = await liveGroupAndJoiner("month");

    const res = await attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId });

    expect(res.charged).toBe(true);
    expect(res.timing).toBe("next_invoice");
    const sent = updates(subId);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body["proration_behavior"]).toBe("create_prorations");
    // Nothing is charged at the click, so there is no payment to refuse.
    expect(sent[0]!.body).not.toHaveProperty("payment_behavior");
    expect(await groupOf(joiner)).toBe(groupId);
  });

  it("a monthly attach whose Stripe update is refused (not a decline) is refused 502 and attaches nothing", async () => {
    const { payer, subId, groupId, joiner, joinerGroup } = await liveGroupAndJoiner("month");
    fixture.refuseUpdates({ status: 400, type: "invalid_request_error", message: "This subscription cannot be updated." });

    const err = await refusalOf(attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId }));

    expect(err?.status).toBe(502);
    expect(err?.code).toBeUndefined();
    expect(err?.message).toBe("We could not update your subscription quantity. Please try again from the billing page.");
    expect(updates(subId)).toHaveLength(1);
    expect(await groupOf(joiner)).toBe(joinerGroup);
    expect(await paidOf(groupId)).toBe(1);
    // Stripe refused it, so nothing was booked: not a case for a human.
    expect(sentry.captureError).not.toHaveBeenCalled();
  });

  it("SEQUENCE: a retry after a decline, with a working card, charges once", async () => {
    const { payer, subId, groupId, joiner, joinerGroup } = await liveGroupAndJoiner("year");
    fixture.refuseUpdates({ status: 402, type: "card_error", code: "card_declined" });

    // Each attempt priced afresh, as the panel does on every open.
    const first = await refusalOf(
      attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId, prorationDate: nowS() - 20 }),
    );
    expect(first?.code).toBe("card_declined");
    expect(await groupOf(joiner)).toBe(joinerGroup);

    const res = await attachOrgToGroup({
      actorUserId: payer,
      orgId: joiner,
      subscriptionId: groupId,
      prorationDate: nowS() - 10,
    });

    expect(res.charged).toBe(true);
    // Two attempts reached Stripe; exactly one raise was applied.
    expect(updates(subId)).toHaveLength(2);
    expect(applied(subId)).toHaveLength(1);
    expect(applied(subId)[0]!.body["items[0][quantity]"]).toBe("2");
    expect(await groupOf(joiner)).toBe(groupId);
    expect(await paidOf(groupId)).toBe(2);
  });

  it("SEQUENCE: previewAttachCharge on yearly returns timing now, on monthly next_invoice, each priced the way its attach will charge", async () => {
    fixture.setUpcomingProration(6399, "usd");
    const yearly = await liveGroupAndJoiner("year");
    const monthly = await liveGroupAndJoiner("month");

    const at = Date.UTC(2026, 10, 23, 12, 0, 0);
    expect(await previewAttachCharge(yearly.groupId, at)).toEqual({
      amount_minor: 6399,
      currency: "usd",
      timing: "now",
      proration_date: at / 1000,
    });
    expect(await previewAttachCharge(monthly.groupId, at)).toEqual({
      amount_minor: 6399,
      currency: "usd",
      timing: "next_invoice",
      proration_date: at / 1000,
    });
    // The preview asks Stripe to price the SAME proration its attach sends.
    const previews = fixture.calls.filter((c) => c.path === "/v1/invoices/create_preview");
    expect(previews.map((c) => c.body["subscription_details[proration_behavior]"])).toEqual([
      "always_invoice",
      "create_prorations",
    ]);
    // Priced at the pinned moment the attach will send back.
    expect(previews.map((c) => c.body["subscription_details[proration_date]"])).toEqual([
      String(at / 1000),
      String(at / 1000),
    ]);
    // Previewing charged nobody.
    expect(updates(yearly.subId)).toHaveLength(0);
    expect(updates(monthly.subId)).toHaveLength(0);
  });
});
