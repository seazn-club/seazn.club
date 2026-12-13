// A dispute on an AI credit pack (plan-limits PR 4, Task D6). A LOST dispute is the customer taking the money back, so the credits it bought go
// back too, on the terms a full refund already takes them (`recordPackRefund`): at most what THIS payment granted and has not been spent since
// (a later pack is never what goes back), only from the `pack` bucket and only what is still there, from the wallet that was credited, once per
// payment however the money came back. A dispute that is won, or still open, takes nothing.
//
// Driven through the webhook's own entry (`processStripeEvent`) with real event shapes: the pack is BOUGHT by a `checkout.session.completed` (the
// one writer of the grant), and the dispute is a `charge.dispute.*` whose `charge` is an id string, as Stripe sends it. A Stripe key is set, as
// in production, and the Stripe client throws on any call: a dispute that fell through to the subscription's arm would retrieve its charge, so a
// dispute settled from the ledger is the one that asks Stripe nothing. What a pack grants comes from the catalogue file
// (`config/stripe-plans.json`), never from a number the code under test produced.
//
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import stripePlans from "@/config/stripe-plans.json";

vi.mock("@/lib/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email")>();
  return { ...actual, staffDisputeAlertEmail: vi.fn(actual.staffDisputeAlertEmail) };
});

// Nothing in this suite may reach Stripe: the pack is recognised by its payment, which the ledger holds.
const stripeMock = vi.hoisted(() => {
  const calls: string[] = [];
  const fail = (name: string) => async () => { calls.push(name); throw new Error(`Stripe was asked: ${name}`); };
  return {
    calls,
    stripe: {
      charges: { retrieve: fail("charges.retrieve") },
      checkout: { sessions: { list: fail("checkout.sessions.list"), retrieve: fail("checkout.sessions.retrieve") } },
      invoicePayments: { list: fail("invoicePayments.list") },
      paymentIntents: { retrieve: fail("paymentIntents.retrieve") },
    },
  };
});
vi.mock("@/lib/stripe", () => ({ getStripe: () => stripeMock.stripe }));

import { sql } from "@/lib/db";
import { staffDisputeAlertEmail } from "@/lib/email";
import { grantBalance, packBalance, release, reserve, walletIdFor } from "@/lib/credits";
import { seedPassBuyer } from "@/lib/__tests__/_pass-buyer";
import { processStripeEvent } from "@/server/usecases/billing-events";
import { dictionarySubject } from "@/server/email-outbox/__tests__/_kind-harness";
import { aiGrant, aiRows, buyPass, closeDb, held, seaznPack, seaznRawTotal, uniq } from "./_event-pass-credits-rig";
import { staffRows } from "./_money-fixtures";

const HAS_DB = !!process.env.DATABASE_URL;
const RUN = `dap-${randomUUID().slice(0, 8)}`;
const STAFF = `staff-${RUN}@x.test`;

/** What a catalogue pack grants, read from the catalogue file itself. Two packs of different sizes, so a wrong amount cannot pass as the right one. */
const pack = (key: string): number => {
  const entry = (stripePlans.packs ?? []).find((p) => p.key === key);
  if (!entry || !(entry.credits > 0)) throw new Error(`premise: the catalogue has no pack ${key}`);
  return entry.credits;
};
const BIG = { key: "credits_25", credits: pack("credits_25") };
const SMALL = { key: "credits_10", credits: pack("credits_10") };

/** A pack bought by `orgId`, through the webhook: returns the payment it was made with. */
async function buy(orgId: string, p: { key: string; credits: number }, customer: string | null = null): Promise<string> {
  const intent = `pi_${uniq()}`;
  await processStripeEvent({
    id: `evt_${uniq()}`, type: "checkout.session.completed",
    data: { object: {
      id: `cs_${uniq()}`, payment_status: "paid", payment_intent: intent, customer, currency: "gbp",
      metadata: { kind: "credit_pack", org_id: orgId, pack_key: p.key, credits: String(p.credits) },
    } },
  } as unknown as Stripe.Event);
  return intent;
}

/** A dispute event as Stripe sends it: `charge` is an id string. */
function dispute(phase: "created" | "closed", intent: string, id: string, status: Stripe.Dispute["status"] = "needs_response"): Stripe.Event {
  return {
    id: `evt_${uniq()}`, type: phase === "created" ? "charge.dispute.created" : "charge.dispute.closed",
    data: { object: { id, status, amount: 2500, currency: "gbp", payment_intent: intent, charge: `ch_${uniq()}` } },
  } as unknown as Stripe.Event;
}
const lost = (intent: string, id: string) => dispute("closed", intent, id, "lost");
/** Delivers one event and returns what Stripe was asked while it ran: a dispute settled from the ledger asks nothing. */
async function deliver(event: Stripe.Event): Promise<string[]> {
  const before = stripeMock.calls.length;
  await processStripeEvent(event);
  return stripeMock.calls.slice(before);
}
/** The refund of the same payment, as the webhook sends it. */
const refunded = (intent: string): Stripe.Event =>
  ({ id: `evt_${uniq()}`, type: "charge.refunded",
     data: { object: { id: `ch_${uniq()}`, refunded: true, amount_refunded: 2500, payment_intent: intent, metadata: {} } } }) as unknown as Stripe.Event;

const takenBack = (walletId: string) =>
  sql<{ delta: number; bucket: string; ref: string | null; idempotency_key: string | null }[]>`
    select delta, bucket, ref, idempotency_key from ai_credit_ledger
     where wallet_id = ${walletId} and source = 'refund' and idempotency_key like 'pack_refund:%' order by created_at`;
/** The dispute's staff alert (kind `staff_dispute_alert`, once per phase). */
const alertRows = async (disputeId: string, phase: "created" | "closed") =>
  (await staffRows("staff_dispute_alert", "dispute", disputeId)).filter((r) => r.ref_id === `${disputeId}:${phase}`);
const breadcrumbs = async (disputeId: string) =>
  (await sql<{ kind: string; phase: string }[]>`
    select detail->>'kind' as kind, detail->>'phase' as phase from staff_audit_log
     where action = 'platform_dispute' and detail->>'dispute_id' = ${disputeId} order by created_at`);
/** The subject a staffer reads for an AI-credits dispute, from the English dictionary: never from the template under test. */
const aiSubject = (orgName: string) =>
  dictionarySubject("en", "staffDisputeAlert.subject", { orgName, kind: dictionarySubject("en", "staffDisputeAlert.kind.aiCredits", {}) });

/** What the staff alert of this dispute was built with: the credits taken and the credits the pack granted (the last build for the dispute). */
function alertCredits(disputeId: string): { taken: number; purchased: number } | undefined {
  const calls = vi.mocked(staffDisputeAlertEmail).mock.calls.filter(([args]) => args.disputeId === disputeId && args.phase === "closed");
  const args = calls.at(-1)?.[0];
  return args && args.kind === "ai_credits" ? args.credits : undefined;
}

let staffId = "";
beforeAll(async () => {
  if (!HAS_DB) return;
  // The staff breadcrumb is written under a superadmin; a database that has none writes none.
  const [u] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified, is_staff, staff_role)
    values (${`${RUN}@test.local`}, 'Dispute Staff', true, true, 'superadmin') returning id`;
  staffId = u!.id;
});
beforeEach(() => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_not_a_key");
  vi.stubEnv("STAFF_ALERT_EMAIL", STAFF);
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(async () => {
  if (!HAS_DB) return;
  await sql`update users set is_staff = false, staff_role = null where id = ${staffId}`;
  await sql`delete from email_outbox where kind = 'staff_dispute_alert' and lower(recipient) = ${STAFF}`;
  await closeDb();
});

describe.skipIf(!HAS_DB)("a lost dispute on an AI credit pack", () => {
  it("takes back exactly what the pack granted, once, from the wallet that was credited, and tells staff", async () => {
    const { orgId } = await seedPassBuyer("Ai Pack Lost");
    const wallet = await walletIdFor(orgId);
    // Credits that expire at month end sit beside the pack: a dispute on the pack must not touch them.
    await aiGrant(wallet, 7);
    const intent = await buy(orgId, BIG);
    expect(await packBalance(wallet), "premise: the pack was granted what the catalogue says").toBe(BIG.credits);
    const did = `dp_${uniq()}`;

    const asked = await deliver(lost(intent, did));

    expect(await takenBack(wallet), "one reversal row, for the whole pack, in the pack bucket, under the payment").toEqual([
      { delta: -BIG.credits, bucket: "pack", ref: intent, idempotency_key: `pack_refund:${intent}` },
    ]);
    expect(await packBalance(wallet)).toBe(0);
    expect(await grantBalance(wallet), "the monthly allowance is not what was bought").toBe(7);
    expect(asked, "a payment the ledger knows is settled from the ledger: its charge is never retrieved to find a customer").toEqual([]);

    const [org] = await sql<{ name: string }[]>`select name from organizations where id = ${orgId}`;
    expect(await alertRows(did, "closed"), "staff are told, naming the product").toMatchObject([{ status: "queued", recipient: STAFF, subject: aiSubject(org!.name) }]);
    expect(await breadcrumbs(did)).toEqual([{ kind: "ai_credits", phase: "closed" }]);
    expect(alertCredits(did), "the alert states the figure actually taken, and what the pack granted").toEqual({ taken: BIG.credits, purchased: BIG.credits });
  });

  it("the same event delivered again takes nothing more, even when the organisation has bought another pack since", async () => {
    const { orgId } = await seedPassBuyer("Ai Pack Replay");
    const wallet = await walletIdFor(orgId);
    const intent = await buy(orgId, BIG);
    const did = `dp_${uniq()}`;
    const event = lost(intent, did);
    await processStripeEvent(event);
    expect(await packBalance(wallet), "premise: taken back").toBe(0);

    await buy(orgId, SMALL);
    expect(await packBalance(wallet), "premise: a later pack is held").toBe(SMALL.credits);
    await processStripeEvent(event); // verbatim redelivery of the event
    expect(await packBalance(wallet)).toBe(SMALL.credits);

    // A second event for the same dispute (Stripe sends a new event id for a new delivery) reaches the handler itself: the later pack stays.
    await processStripeEvent(lost(intent, did));
    expect(await packBalance(wallet), "the handler's own key holds where the balance cap could not").toBe(SMALL.credits);
    expect(await takenBack(wallet)).toHaveLength(1);
  });

  it("a delivery that finds the credits already taken (the ACK failed after the take-back) still tells staff the figure that was taken", async () => {
    const { orgId } = await seedPassBuyer("Ai Pack Redelivered After Take Back");
    const wallet = await walletIdFor(orgId);
    const intent = await buy(orgId, BIG);
    const did = `dp_${uniq()}`;
    await processStripeEvent(lost(intent, did));
    expect(alertCredits(did), "premise").toEqual({ taken: BIG.credits, purchased: BIG.credits });
    // The first delivery's alert never reached the outbox (its queue write failed): the retry must say what the first call took, not 0.
    await sql`delete from email_outbox where kind = 'staff_dispute_alert' and ref_id = ${`${did}:closed`}`;
    vi.mocked(staffDisputeAlertEmail).mockClear();

    await processStripeEvent(lost(intent, did));

    expect(alertCredits(did)).toEqual({ taken: BIG.credits, purchased: BIG.credits });
    expect(await takenBack(wallet), "and the retry took nothing more").toHaveLength(1);
  });

  it("a dispute lost after the same payment was refunded takes nothing more, and a refund after the dispute takes nothing more", async () => {
    const { orgId } = await seedPassBuyer("Ai Pack Refund Then Dispute");
    const wallet = await walletIdFor(orgId);
    const refundedFirst = await buy(orgId, BIG);
    await processStripeEvent(refunded(refundedFirst));
    expect(await takenBack(wallet), "premise: the refund took the pack back").toHaveLength(1);
    await buy(orgId, SMALL); // credits bought after the refund must survive the dispute
    await processStripeEvent(lost(refundedFirst, `dp_${uniq()}`));
    expect(await packBalance(wallet), "the dispute on a payment already given back takes nothing from the later pack").toBe(SMALL.credits);
    expect(await takenBack(wallet)).toHaveLength(1);

    const disputedFirst = await buy(orgId, BIG);
    expect(await packBalance(wallet)).toBe(SMALL.credits + BIG.credits);
    await processStripeEvent(lost(disputedFirst, `dp_${uniq()}`));
    expect(await packBalance(wallet)).toBe(SMALL.credits);
    await processStripeEvent(refunded(disputedFirst));
    expect(await packBalance(wallet), "the refund of a payment the dispute took back takes nothing more").toBe(SMALL.credits);
    expect(await takenBack(wallet)).toHaveLength(2);
  });

  it("credits spent before the loss are gone: the dispute takes what is left of the pack, never more, never below zero", async () => {
    const { orgId } = await seedPassBuyer("Ai Pack Part Spent");
    const wallet = await walletIdFor(orgId);
    const intent = await buy(orgId, BIG);
    const spent = 12;
    await reserve(wallet, orgId, spent); // no monthly credits, so the run is paid from the pack
    expect(await packBalance(wallet), "premise: the run spent from the pack").toBe(BIG.credits - spent);

    await processStripeEvent(lost(intent, `dp_${uniq()}`));

    expect((await takenBack(wallet)).map((r) => r.delta), "what the refund rule takes: what is left of the pack").toEqual([-(BIG.credits - spent)]);
    expect(await packBalance(wallet)).toBe(0);
    expect((await aiRows(wallet)).filter((r) => r.source === "run_spend"), "the spend itself is not undone").toHaveLength(1);
  });

  it("a pack that was spent in full has nothing to take back: no row, no error, and the dispute is still settled and reported", async () => {
    const { orgId } = await seedPassBuyer("Ai Pack All Spent");
    const wallet = await walletIdFor(orgId);
    const intent = await buy(orgId, SMALL);
    await reserve(wallet, orgId, SMALL.credits);
    expect(await packBalance(wallet), "premise: all spent").toBe(0);
    const did = `dp_${uniq()}`;

    const asked = await deliver(lost(intent, did));

    expect(await takenBack(wallet), "nothing is taken, and the payment is marked as taken back so no later event can take anything").toEqual([
      { delta: 0, bucket: "pack", ref: intent, idempotency_key: `pack_refund:${intent}` },
    ]);
    expect(alertCredits(did), "the alert says nothing was taken").toEqual({ taken: 0, purchased: SMALL.credits });
    expect(await alertRows(did, "closed"), "staff still hear of the lost dispute").toHaveLength(1);
    expect(asked, "and it never fell through to the subscription's arm, which would retrieve the charge").toEqual([]);
  });

  it("an organisation in a billing group is taken from the group's wallet, the one the pack was credited to, and nobody else's", async () => {
    const payer = await seedPassBuyer("Ai Pack Group Payer");
    const [{ id: groupId }] = await sql<{ id: string }[]>`select subscription_id as id from organizations where id = ${payer.orgId}`;
    // A second organisation in the same group buys the pack: the credits belong to the group.
    const member = await seedPassBuyer("Ai Pack Group Member");
    await sql`update organizations set subscription_id = ${groupId} where id = ${member.orgId}`;
    expect(await walletIdFor(member.orgId), "premise: the member spends from the group's wallet").toBe(groupId);
    // Another group, holding its own pack: untouched.
    const other = await seedPassBuyer("Ai Pack Other Group");
    const otherWallet = await walletIdFor(other.orgId);
    await buy(other.orgId, BIG);

    const intent = await buy(member.orgId, BIG);
    expect(await packBalance(groupId), "premise: the group holds the pack").toBe(BIG.credits);
    const did = `dp_${uniq()}`;
    await processStripeEvent(lost(intent, did));

    expect(await packBalance(groupId)).toBe(0);
    expect((await takenBack(groupId)).map((r) => r.delta)).toEqual([-BIG.credits]);
    expect(await packBalance(otherWallet), "another group's pack is not this payment's").toBe(BIG.credits);
    expect(await takenBack(otherWallet)).toEqual([]);
    // The staff alert names an organisation of the group that was credited.
    const names = (await sql<{ name: string }[]>`select name from organizations where subscription_id = ${groupId}`).map((o) => o.name);
    const [row] = await alertRows(did, "closed");
    expect(names.some((n) => row?.subject === aiSubject(n)), `the alert names an org of the group (${row?.subject})`).toBe(true);
  });

  it("an organisation with no subscription row spends from its own id: that wallet is the one taken from", async () => {
    const [{ id: orgId }] = await sql<{ id: string }[]>`
      insert into organizations (name, slug) values (${`Ai Pack Solo ${uniq()}`}, ${`ai-pack-solo-${uniq()}`}) returning id`;
    expect(await walletIdFor(orgId), "premise: a group of one resolves to its own id").toBe(orgId);
    const intent = await buy(orgId, SMALL);
    const did = `dp_${uniq()}`;
    await processStripeEvent(lost(intent, did));
    expect(await packBalance(orgId)).toBe(0);
    expect((await takenBack(orgId)).map((r) => r.delta)).toEqual([-SMALL.credits]);
    const [org] = await sql<{ name: string }[]>`select name from organizations where id = ${orgId}`;
    expect(await alertRows(did, "closed")).toMatchObject([{ subject: aiSubject(org!.name) }]);
  });
});

/** The two ways the money of a pack goes back: both end in the one writer, so they take the same credits on the same terms. */
const ARMS: { name: string; event: (intent: string) => Stripe.Event }[] = [
  { name: "a lost dispute", event: (intent) => lost(intent, `dp_${uniq()}`) },
  { name: "a full refund", event: (intent) => refunded(intent) },
];

describe.skipIf(!HAS_DB)("the money of a pack goes back: a later pack is never what is taken", () => {
  describe.each(ARMS)("$name", ({ event }) => {
    it("a pack spent in full, then another pack: nothing is taken, the later pack stays whole, and the payment is marked so a second event takes nothing either", async () => {
      const { orgId } = await seedPassBuyer("Ai Pack Later Pack Spent");
      const wallet = await walletIdFor(orgId);
      const a = await buy(orgId, SMALL);
      await reserve(wallet, orgId, SMALL.credits);
      await buy(orgId, BIG);
      expect(await packBalance(wallet), "premise: only the later pack is left").toBe(BIG.credits);

      await processStripeEvent(event(a));
      expect(await packBalance(wallet), "the later pack is not the first payment's").toBe(BIG.credits);
      expect(await takenBack(wallet)).toEqual([{ delta: 0, bucket: "pack", ref: a, idempotency_key: `pack_refund:${a}` }]);

      // The same money coming back by the other route, or this one again as a new event, still takes nothing.
      for (const again of ARMS) await processStripeEvent(again.event(a));
      expect(await packBalance(wallet)).toBe(BIG.credits);
      expect(await takenBack(wallet), "no second row").toHaveLength(1);
    });

    it("a pack with some left, then another pack: only what is left of the first goes, the later pack stays whole", async () => {
      const { orgId } = await seedPassBuyer("Ai Pack Later Pack Part Spent");
      const wallet = await walletIdFor(orgId);
      const a = await buy(orgId, SMALL);
      const left = 12;
      await reserve(wallet, orgId, SMALL.credits - left);
      await buy(orgId, BIG);
      expect(await packBalance(wallet), "premise").toBe(left + BIG.credits);

      await processStripeEvent(event(a));
      expect((await takenBack(wallet)).map((r) => r.delta), "what the first pack still held, no more").toEqual([-left]);
      expect(await packBalance(wallet), "the later pack is whole").toBe(BIG.credits);
    });

    it("more was spent since the pack than the pack granted (credits of an earlier pack went too): the take-back is 0, never negative, so it mints nothing", async () => {
      const { orgId } = await seedPassBuyer("Ai Pack Spent More Than Granted");
      const wallet = await walletIdFor(orgId);
      const earlier = pack("credits_25");
      await buy(orgId, { key: "credits_25", credits: earlier });
      const a = await buy(orgId, SMALL);
      const spent = SMALL.credits + 60; // more than A granted: the oldest credits, the earlier pack's, went first
      expect(spent, "premise: the spend fits in what the wallet holds").toBeLessThan(earlier + SMALL.credits);
      await reserve(wallet, orgId, spent);
      const held = earlier + SMALL.credits - spent;
      expect(await packBalance(wallet), "premise").toBe(held);

      await processStripeEvent(event(a));

      expect(await packBalance(wallet), "a take-back that reads a negative figure would ADD credits here").toBe(held);
      expect(await takenBack(wallet), "nothing taken, and the payment is marked").toEqual([{ delta: 0, bucket: "pack", ref: a, idempotency_key: `pack_refund:${a}` }]);
      const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from ai_credit_ledger where wallet_id = ${wallet} and source = 'refund' and delta > 0`;
      expect(n, "no row of the take-back adds credits").toBe(0);
    });

    it("a run that was released after the pack was spent is not spent: those credits are the pack's again", async () => {
      const { orgId } = await seedPassBuyer("Ai Pack Released Run");
      const wallet = await walletIdFor(orgId);
      const a = await buy(orgId, SMALL);
      const holdId = await reserve(wallet, orgId, SMALL.credits);
      await release(holdId);
      expect(await packBalance(wallet), "premise: the released run gave the credits back").toBe(SMALL.credits);

      await processStripeEvent(event(a));
      expect(await packBalance(wallet)).toBe(0);
      expect((await takenBack(wallet)).map((r) => r.delta)).toEqual([-SMALL.credits]);
    });
  });
});

describe.skipIf(!HAS_DB)("a lost dispute on an AI credit pack never takes the monthly allowance", () => {
  // Two reasons the pack can hold less than the grant minus the spend: nothing, and a staff revoke of bought credits (a deduction in the pack
  // bucket that is not a run). In the second the pack alone is the cap, and the monthly credits beside it must be untouched.
  it.each([
    { name: "pack spent a little, monthly credits beside it", revoked: 0 },
    { name: "pack spent a little and revoked by staff, monthly credits beside it", revoked: 50 },
  ])("$name", async ({ revoked }) => {
    const { orgId } = await seedPassBuyer("Ai Pack Monthly Beside");
    const wallet = await walletIdFor(orgId);
    const intent = await buy(orgId, BIG);
    const spent = 12;
    await reserve(wallet, orgId, spent); // paid from the pack: no monthly credits yet
    if (revoked > 0) {
      await sql`
        insert into ai_credit_ledger (wallet_id, delta, source, bucket, balance_after, created_by, reason)
        select ${wallet}, ${-revoked}::int, 'admin_adjust', 'pack', coalesce(sum(delta), 0) - ${revoked}::int, 'staff-test', 'bug_fix'
          from ai_credit_ledger where wallet_id = ${wallet}`;
    }
    const monthly = 50;
    await aiGrant(wallet, monthly);
    expect(await grantBalance(wallet), "premise: the monthly credits are held").toBe(monthly);

    await processStripeEvent(lost(intent, `dp_${uniq()}`));

    const expected = BIG.credits - spent - revoked;
    expect((await takenBack(wallet)).map((r) => r.delta), "exactly what the pack still held of this payment's grant").toEqual([-expected]);
    expect(await packBalance(wallet), "the pack bucket is empty, never below").toBe(0);
    expect(await grantBalance(wallet), "the monthly allowance is not what was bought").toBe(monthly);
  });
});

describe("the staff alert of an AI credit pack's dispute", () => {
  it("is refused by name when it is asked for without the credits it must state", async () => {
    const { notifyStaffDispute } = await import("@/server/usecases/billing-events/staff-alerts");
    const call = notifyStaffDispute as unknown as (kind: string, org: string, d: unknown, phase: string) => Promise<void>;
    await expect(call("ai_credits", randomUUID(), { id: `dp_${uniq()}`, status: "lost", amount: 1, currency: "gbp" }, "closed")).rejects.toThrow(/needs the credits taken/);
  });
});

describe.skipIf(!HAS_DB)("a dispute on an AI credit pack that is not lost", () => {
  it("one still open is recorded and reported, and takes nothing; a dispute that is won takes nothing either", async () => {
    const { orgId } = await seedPassBuyer("Ai Pack Not Lost");
    const wallet = await walletIdFor(orgId);
    const intent = await buy(orgId, BIG);
    const did = `dp_${uniq()}`;

    // `created` used to match nothing and fail for the sweeper to retry for ever: the payment is the ledger's, so it is matched now.
    expect(await deliver(dispute("created", intent, did)), "and asks Stripe nothing").toEqual([]);
    expect(await alertRows(did, "created"), "staff hear of the open dispute").toHaveLength(1);
    expect(await packBalance(wallet)).toBe(BIG.credits);

    await processStripeEvent(dispute("closed", intent, did, "won"));
    expect(await packBalance(wallet)).toBe(BIG.credits);
    expect(await takenBack(wallet)).toEqual([]);
    expect(await alertRows(did, "closed"), "the close is a second alert, not the open's").toHaveLength(1);
    expect(await breadcrumbs(did)).toEqual([{ kind: "ai_credits", phase: "created" }, { kind: "ai_credits", phase: "closed" }]);

    // A won dispute does not stop a later, different dispute on the same payment from being lost: the sequence is open, won, then lost.
    await processStripeEvent(lost(intent, `dp_${uniq()}`));
    expect(await packBalance(wallet)).toBe(0);
  });

  it("a warning that closed without a chargeback (an inquiry the bank dropped) takes nothing", async () => {
    const { orgId } = await seedPassBuyer("Ai Pack Warning Closed");
    const wallet = await walletIdFor(orgId);
    const intent = await buy(orgId, BIG);
    await processStripeEvent(dispute("closed", intent, `dp_${uniq()}`, "warning_closed"));
    expect(await packBalance(wallet)).toBe(BIG.credits);
    expect(await takenBack(wallet)).toEqual([]);
  });
});

describe.skipIf(!HAS_DB)("a dispute on another product leaves the AI credit pack alone, and the other way round", () => {
  it("a lost dispute on a Seazn credit pack takes Seazn credits back and no AI credits; one on an AI pack takes no Seazn credits", async () => {
    const { orgId } = await seedPassBuyer("Ai Pack Beside Seazn");
    const wallet = await walletIdFor(orgId);
    const aiIntent = await buy(orgId, BIG);
    const seaznCredits = 5;
    const seaznIntent = await seaznPack(orgId, seaznCredits);
    expect(await seaznRawTotal(orgId), "premise: the Seazn pack was granted").toBe(seaznCredits);

    await processStripeEvent(lost(seaznIntent, `dp_${uniq()}`));
    expect(await seaznRawTotal(orgId), "the Seazn pack went back, as it did before this change").toBe(0);
    expect(await packBalance(wallet), "no AI credit is a Seazn pack's").toBe(BIG.credits);
    expect(await takenBack(wallet)).toEqual([]);

    await seaznPack(orgId, seaznCredits);
    await processStripeEvent(lost(aiIntent, `dp_${uniq()}`));
    expect(await packBalance(wallet)).toBe(0);
    expect(await seaznRawTotal(orgId), "no Seazn credit is an AI pack's").toBe(seaznCredits);
  });

  it("a lost dispute on an Event Pass revokes the pass and leaves the AI credits the organisation bought in a pack", async () => {
    const { orgId, compId } = await seedPassBuyer("Ai Pack Beside Pass");
    const wallet = await walletIdFor(orgId);
    await buy(orgId, BIG);
    const passIntent = await buyPass(orgId, compId);
    expect(await sql`select 1 from competition_passes where competition_id = ${compId}`, "premise: the pass is held").toHaveLength(1);
    const did = `dp_${uniq()}`;

    await processStripeEvent(lost(passIntent, did));

    expect(await sql`select 1 from competition_passes where competition_id = ${compId}`, "the pass went").toHaveLength(0);
    expect((await held("ai", wallet))["pack"], "the pack the organisation bought is not the pass's").toBe(BIG.credits);
    expect((await takenBack(wallet)).filter((r) => r.bucket === "pack"), "nothing was taken from the pack").toEqual([]);
    expect(await breadcrumbs(did)).toEqual([{ kind: "event_pass", phase: "closed" }]);
  });
});
