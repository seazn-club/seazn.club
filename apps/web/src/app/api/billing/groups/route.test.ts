// GET /api/billing/groups — the listing that makes attach callable at all.
//
// Real Postgres, because the two things worth testing here are both about rows:
// who the payer gate lets through, and whether seats and organisations are
// reported as separate numbers. `requireUser` is mocked to choose the caller;
// everything else is genuine.
//
// Skipped without DATABASE_URL. If you see this file skip, the payer gate below
// is not being tested — see vitest.globalSetup.ts.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

const caller = vi.hoisted(() => ({ id: "" }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: caller.id }) }));

// The entitlement resolver is cache-aside; an in-memory store keeps the cap
// honest per group instead of leaking one group's answer into the next.
const store = vi.hoisted(() => new Map<string, string>());
vi.mock("@/lib/cache", () => ({
  cacheEnabled: () => true,
  cacheGet: async (key: string) => {
    const raw = store.get(key);
    return raw === undefined ? null : JSON.parse(raw);
  },
  cacheSet: async (key: string, value: unknown) => {
    store.set(key, JSON.stringify(value));
  },
  cacheDelPattern: async () => {},
  incrWindow: async () => ({ count: 1, ttlMs: 60_000 }),
}));

import { sql } from "@/lib/db";
import { listPayerGroups } from "@/server/usecases/billing-groups-list";
import { GET } from "./route";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);

interface Seeded {
  payerId: string;
  subId: string;
  orgIds: string[];
}

async function seedGroup(
  plan: string,
  orgCount: number,
  over: { quantityPaid?: number; status?: string; stripeSubId?: string } = {},
): Promise<Seeded> {
  const s = uniq();
  const [{ id: payerId }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`groups-route-${s}@test.local`}, 'Payer', true) returning id`;
  const [{ id: subId }] = await sql<{ id: string }[]>`
    insert into subscriptions (owner_user_id, plan_key, status, quantity_paid,
                               stripe_subscription_id)
    values (${payerId}, ${plan}, ${over.status ?? "active"}, ${over.quantityPaid ?? orgCount},
            ${over.stripeSubId ?? null}) returning id`;
  const orgIds: string[] = [];
  for (let i = 0; i < orgCount; i++) {
    const [{ id }] = await sql<{ id: string }[]>`
      insert into organizations (name, slug, created_by, subscription_id)
      values (${`Groups Route ${s} ${i}`}, ${`groups-route-${s}-${i}`}, ${payerId}, ${subId})
      returning id`;
    await sql`insert into org_members (org_id, user_id, role) values (${id}, ${payerId}, 'owner')`;
    orgIds.push(id);
  }
  return { payerId, subId, orgIds };
}

type Body = {
  ok: boolean;
  data: {
    id: string;
    plan_key: string;
    quantity_paid: number;
    max_orgs: number | null;
    has_live_subscription: boolean;
    accepts_orgs: boolean;
    ride_out_available: boolean;
    next_attach_on_paid_place: boolean;
    cap_reduced: boolean;
    orgs: {
      id: string;
      name: string;
      slug: string;
      status: string;
      owner_user_id: string | null;
      owner_name: string | null;
      owners: { id: string; name: string | null }[];
    }[];
  }[];
};

const call = async (): Promise<Body> => (await GET()).json() as Promise<Body>;

beforeEach(() => {
  store.clear();
});

afterAll(async () => {
  await sql.end({ timeout: 5 });
});

describe.skipIf(!HAS_DB)("GET /api/billing/groups", () => {
  it("returns the caller's group with every organisation in it", async () => {
    // LIVE: a Pro row with no Stripe subscription is closed to attach and
    // reports its own org count as its cap (tested below).
    const g = await seedGroup("pro", 3, { stripeSubId: `sub_listing_${uniq()}` });
    caller.id = g.payerId;

    const body = await call();
    expect(body.ok).toBe(true);
    const mine = body.data.find((x) => x.id === g.subId);
    expect(mine).toBeDefined();
    expect(mine!.plan_key).toBe("pro");
    expect(mine!.orgs.map((o) => o.id).sort()).toEqual([...g.orgIds].sort());
    // Pro holds 5 (V314). The cap is what the UI needs to say "2 slots left"
    // without inventing the number itself.
    expect(mine!.max_orgs).toBe(5);
  });

  // The billing page's server-rendered organisation numbers (Who's on this bill, plan-billing-redesign PR 6 Task 10) read `listPayerGroups`
  // directly, and this route answers with it: one listing, so the summary's count and the panel's cannot be two queries.
  it("answers with exactly what the billing page's own listing reads", async () => {
    const g = await seedGroup("pro", 2, { stripeSubId: `sub_listing_${uniq()}` });
    caller.id = g.payerId;

    const fromRoute = (await call()).data;
    expect(fromRoute.length, "anti-vacuity: the payer has a group to list").toBeGreaterThan(0);
    expect(JSON.parse(JSON.stringify(await listPayerGroups(g.payerId)))).toEqual(fromRoute);
  });

  // The Add-ons tab's `capReduced`, folded into the listing (plan-billing-redesign PR 6 Task 10): the resolver admits fewer organisations than
  // the bill bought. Dunning past the 14-day grace degrades a Pro bill's reads to Community (a cap of one) while it still holds the plan's
  // five, which is the reduction; the same bill inside its grace, and a healthy one, are not.
  it("cap_reduced: true once dunning is past its grace, false on a healthy bill and inside the grace", async () => {
    const healthy = await seedGroup("pro", 2, { stripeSubId: `sub_cr_ok_${uniq()}` });
    const inGrace = await seedGroup("pro", 2, { stripeSubId: `sub_cr_gr_${uniq()}`, status: "past_due" });
    const pastGrace = await seedGroup("pro", 2, { stripeSubId: `sub_cr_pg_${uniq()}`, status: "past_due" });
    await sql`update subscriptions set status_changed_at = now() - interval '2 days' where id = ${inGrace.subId}`;
    await sql`update subscriptions set status_changed_at = now() - interval '20 days' where id = ${pastGrace.subId}`;
    const reduced = async (g: Seeded) => {
      caller.id = g.payerId;
      const row = (await call()).data.find((r) => r.id === g.subId);
      expect(row, "the payer's own group is listed").toBeDefined();
      return row!.cap_reduced;
    };
    expect(await reduced(pastGrace), "past the 14-day grace").toBe(true);
    expect(await reduced(inGrace), "inside the grace").toBe(false);
    expect(await reduced(healthy), "a healthy bill").toBe(false);
  });

  it("names each organisation's owner, which is the transfer picker's candidate list", async () => {
    // A payer can only hand the bill to someone who owns an organisation in it,
    // so this field IS the picker. Without it the transfer flow has no way to
    // name a recipient — the use case takes a user id a browser cannot obtain.
    const g = await seedGroup("pro", 2);
    caller.id = g.payerId;

    const mine = (await call()).data.find((x) => x.id === g.subId)!;
    for (const o of mine.orgs) expect(o.owner_user_id).toBe(g.payerId);
    expect(mine.orgs[0]!.owner_name).toBe("Payer");
  });

  // Naive walk N9: the payer made a teammate an Owner from the Team tab (a second owner member, written by the role route) and "Hand this
  // bill" offered nobody, because the listing named only the OLDEST owner of each organisation, who is the payer. Every owner member is a
  // candidate, oldest first; a member who is not an owner, and a deleted user, are not.
  it("lists EVERY owner member of an organisation, not only the oldest", async () => {
    const g = await seedGroup("pro", 2);
    const s = uniq();
    const mk = async (name: string) =>
      (await sql<{ id: string }[]>`
        insert into users (email, display_name, email_verified)
        values (${`groups-route-${name}-${s}@test.local`}, ${name}, true) returning id`)[0]!.id;
    const alex = await mk("Alex");
    const viewer = await mk("Vic");
    const gone = await mk("Gone");
    await sql`insert into org_members (org_id, user_id, role) values (${g.orgIds[0]}, ${alex}, 'owner')`;
    await sql`insert into org_members (org_id, user_id, role) values (${g.orgIds[0]}, ${viewer}, 'viewer')`;
    await sql`insert into org_members (org_id, user_id, role) values (${g.orgIds[0]}, ${gone}, 'owner')`;
    await sql`update users set deleted_at = now() where id = ${gone}`;
    caller.id = g.payerId;

    const mine = (await call()).data.find((x) => x.id === g.subId)!;
    const first = mine.orgs.find((o) => o.id === g.orgIds[0])!;
    // The payer made the club, so they are the oldest owner and still the one the single-owner pair names.
    expect(first.owner_user_id).toBe(g.payerId);
    expect(first.owners).toEqual([
      { id: g.payerId, name: "Payer" },
      { id: alex, name: "Alex" },
    ]);
    // The other organisation has only its creator: the second owner is per organisation, not per bill.
    expect(mine.orgs.find((o) => o.id === g.orgIds[1])!.owners).toEqual([{ id: g.payerId, name: "Payer" }]);
  });

  it("leaves the owner null when an organisation has none, rather than dropping it", async () => {
    // An org whose owner member is gone still bills and still occupies a seat,
    // so it must stay in the list — it just cannot be a transfer candidate. An
    // inner join here would have hidden a billed organisation from its payer.
    const g = await seedGroup("pro", 2);
    await sql`delete from org_members where org_id = ${g.orgIds[1]} and role = 'owner'`;
    caller.id = g.payerId;

    const mine = (await call()).data.find((x) => x.id === g.subId)!;
    expect(mine.orgs).toHaveLength(2);
    expect(mine.orgs.find((o) => o.id === g.orgIds[1])!.owner_user_id).toBeNull();
    expect(mine.orgs.find((o) => o.id === g.orgIds[1])!.owners).toEqual([]);
  });

  it("does NOT list a group the caller merely belongs to", async () => {
    // The gate that matters. This response names every organisation in the
    // group, so member-gating it would let anyone inside one club enumerate the
    // other clubs their federation pays for.
    const g = await seedGroup("pro", 2);
    const [{ id: memberId }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified)
      values (${`groups-route-member-${uniq()}@test.local`}, 'Member', true) returning id`;
    await sql`insert into org_members (org_id, user_id, role)
              values (${g.orgIds[0]}, ${memberId}, 'owner')`;

    caller.id = memberId;
    const body = await call();
    expect(body.data.find((x) => x.id === g.subId)).toBeUndefined();
  });

  it("reports paid seats and organisations as separate numbers", async () => {
    // A freed slot stays paid for until renewal, so quantity_paid legitimately
    // runs ahead of the org count — that is what makes re-adding an org free.
    // Collapsing them into one "3 of 3" would make a free re-add look like a
    // purchase, which is the opposite of what the customer was promised.
    const g = await seedGroup("pro", 2, { quantityPaid: 3 });
    caller.id = g.payerId;

    const mine = (await call()).data.find((x) => x.id === g.subId)!;
    expect(mine.quantity_paid).toBe(3);
    expect(mine.orgs).toHaveLength(2);
  });

  it("omits soft-deleted organisations, matching what is billed", async () => {
    const g = await seedGroup("pro", 2);
    await sql`update organizations set deleted_at = now() where id = ${g.orgIds[1]}`;
    caller.id = g.payerId;

    const mine = (await call()).data.find((x) => x.id === g.subId)!;
    expect(mine.orgs.map((o) => o.id)).toEqual([g.orgIds[0]]);
  });

  it("returns an empty group as a group, not as nothing", async () => {
    // A payer whose last org detached still owns the row, and the UI has to be
    // able to show it — a group that vanishes from the listing is one nobody
    // can cancel. `max_orgs` is null because there is no member org to resolve
    // a plan through, NOT because the plan is unlimited. LIVE, so the cap is
    // resolved at all — a closed row reports its own (zero) count instead.
    const g = await seedGroup("pro", 0, { stripeSubId: `sub_empty_${uniq()}` });
    caller.id = g.payerId;

    const mine = (await call()).data.find((x) => x.id === g.subId);
    expect(mine).toBeDefined();
    expect(mine!.orgs).toEqual([]);
    expect(mine!.max_orgs).toBeNull();
  });

  it("calls an 'incomplete' subscription LIVE, the same as hasLiveSubscription does", async () => {
    // `has_live_subscription` is named after hasLiveSubscription(), which
    // billing-groups.ts uses to answer this question for the SAME UI — but this
    // route spelled the status list out by hand and left 'incomplete' out of
    // it. A never-paid first invoice still owns a real Stripe subscription: it
    // blocks a second checkout, and a transfer of it is the two-phase card
    // handover, not a one-step move. Two answers for one group meant the
    // confirm copy promised something the use case would not do.
    const g = await seedGroup("pro", 1, { status: "incomplete", stripeSubId: `sub_incomplete_${uniq()}` });
    caller.id = g.payerId;

    const mine = (await call()).data.find((x) => x.id === g.subId)!;
    expect(mine.has_live_subscription).toBe(true);
  });

  it("still calls a cancelled subscription dead, id or no id", async () => {
    // The other half: interpolating the constant must not turn the column into
    // "has an id". A departed customer keeps their stripe_subscription_id for
    // ever, and 'canceled' is deliberately outside LIVE_SUBSCRIPTION_STATUSES
    // so they can come back.
    const g = await seedGroup("pro", 1, { status: "canceled", stripeSubId: `sub_gone_${uniq()}` });
    caller.id = g.payerId;

    const mine = (await call()).data.find((x) => x.id === g.subId)!;
    expect(mine.has_live_subscription).toBe(false);
  });

  // The form reads this flag instead of re-deriving the
  // rule, so the flag is the seam — and the cap a closed row reports is its own
  // org count, so a ride-out reads "1/1", never "1/5".
  it("ride-out row reports accepts_orgs false and max_orgs 1; live Pro row reports accepts_orgs true and max_orgs equal to plan_entitlements pro orgs.max_owned", async () => {
    const [{ int_value: proCap }] = await sql<{ int_value: number | null }[]>`
      select int_value from plan_entitlements
       where plan_key = 'pro' and feature_key = 'orgs.max_owned'`;
    // Anti-vacuity: the two caps must DIFFER, or "1" could be the plan's cap.
    expect(proCap, "premise: Pro has a finite org cap").toBeTypeOf("number");
    expect(proCap).toBeGreaterThan(1);

    const live = await seedGroup("pro", 1, { stripeSubId: `sub_open_${uniq()}` });
    // The ride-out, in the exact shape detachOrgFromGroup writes (its insert):
    // the old plan, active, quantity 1, a comped_until, and NO Stripe
    // subscription or customer. Owned by the same payer here so one listing
    // returns both rows side by side.
    const [{ id: rideOut }] = await sql<{ id: string }[]>`
      insert into subscriptions (owner_user_id, plan_key, status, quantity_paid, comped_until,
                                 status_changed_at)
      values (${live.payerId}, 'pro', 'active', 1, now() + interval '20 days', now())
      returning id`;
    const [{ id: rideOrg }] = await sql<{ id: string }[]>`
      insert into organizations (name, slug, created_by, subscription_id)
      values ('Ride Out', ${`ride-out-${uniq()}`}, ${live.payerId}, ${rideOut}) returning id`;
    await sql`insert into org_members (org_id, user_id, role)
              values (${rideOrg}, ${live.payerId}, 'owner')`;
    caller.id = live.payerId;

    const body = await call();
    const open = body.data.find((x) => x.id === live.subId)!;
    const closed = body.data.find((x) => x.id === rideOut)!;

    expect(open.accepts_orgs).toBe(true);
    expect(open.max_orgs).toBe(proCap);
    expect(closed.accepts_orgs).toBe(false);
    expect(closed.max_orgs).toBe(1);
    // The Stripe id is read to compute the flag and is NOT published: this
    // payload names other people's organisations, it does not need billing ids.
    expect(body.data.length).toBeGreaterThanOrEqual(2);
    for (const row of body.data) expect(row).not.toHaveProperty("stripe_subscription_id");
  });

  it("a closed row with no organisations left reports a cap of 0, and Community stays open", async () => {
    // The empty case: a closed row whose org was deleted still lists, closed, at
    // 0/0. And a Community bill is OPEN (free, no subscription to bill) — its
    // own one-org cap, not this rule, is what keeps it to one.
    const closed = await seedGroup("pro", 0);
    const [{ id: community }] = await sql<{ id: string }[]>`
      insert into subscriptions (owner_user_id, plan_key, status, quantity_paid)
      values (${closed.payerId}, 'community', 'active', 1) returning id`;
    const [{ id: commOrg }] = await sql<{ id: string }[]>`
      insert into organizations (name, slug, created_by, subscription_id)
      values ('Community Club', ${`comm-${uniq()}`}, ${closed.payerId}, ${community}) returning id`;
    await sql`insert into org_members (org_id, user_id, role)
              values (${commOrg}, ${closed.payerId}, 'owner')`;
    caller.id = closed.payerId;

    const body = await call();
    const shut = body.data.find((x) => x.id === closed.subId)!;
    expect(shut.accepts_orgs).toBe(false);
    expect(shut.max_orgs).toBe(0);
    const comm = body.data.find((x) => x.id === community)!;
    expect(comm.accepts_orgs).toBe(true);
    const [{ int_value: communityCap }] = await sql<{ int_value: number | null }[]>`
      select int_value from plan_entitlements
       where plan_key = 'community' and feature_key = 'orgs.max_owned'`;
    expect(comm.max_orgs).toBe(communityCap);
  });

  // Regression: staff put
  // `orgs.max_owned` overrides on customers' orgs for the PERSON cap
  // (lib/auth.ts), and a detach leaves them on the org it moves into a ride-out.
  // The flag must stay false there: a ride-out bill takes no organisations, with
  // or without an override on its org.
  it("a ride-out whose org carries an orgs.max_owned override still reports accepts_orgs false, like one without", async () => {
    const OVERRIDE = 3;
    const payer = await seedGroup("community", 0);
    // Two ride-outs in the exact shape detachOrgFromGroup writes, for one payer.
    const rideOut = async (name: string) => {
      const [{ id: sub }] = await sql<{ id: string }[]>`
        insert into subscriptions (owner_user_id, plan_key, status, quantity_paid, comped_until,
                                   status_changed_at)
        values (${payer.payerId}, 'pro', 'active', 1, now() + interval '20 days', now())
        returning id`;
      const [{ id: org }] = await sql<{ id: string }[]>`
        insert into organizations (name, slug, created_by, subscription_id)
        values (${name}, ${`ride-${uniq()}`}, ${payer.payerId}, ${sub}) returning id`;
      await sql`insert into org_members (org_id, user_id, role) values (${org}, ${payer.payerId}, 'owner')`;
      return { sub, org };
    };
    const withOverride = await rideOut("Ride Out With Override");
    const without = await rideOut("Ride Out Without");
    // The row the staff override route writes (api/admin/orgs/[id]/entitlement-override).
    await sql`insert into org_entitlement_overrides (org_id, feature_key, int_value, reason)
              values (${withOverride.org}, 'orgs.max_owned', ${OVERRIDE}, 'person cap lift')`;

    // Anti-vacuity: the route DOES see an override of this kind. The same
    // override on an open Community bill of the same payer sets its cap.
    const [{ id: commSub }] = await sql<{ id: string }[]>`
      insert into subscriptions (owner_user_id, plan_key, status, quantity_paid)
      values (${payer.payerId}, 'community', 'active', 1) returning id`;
    const [{ id: commOrg }] = await sql<{ id: string }[]>`
      insert into organizations (name, slug, created_by, subscription_id)
      values ('Community With Override', ${`comm-ov-${uniq()}`}, ${payer.payerId}, ${commSub}) returning id`;
    await sql`insert into org_members (org_id, user_id, role) values (${commOrg}, ${payer.payerId}, 'owner')`;
    await sql`insert into org_entitlement_overrides (org_id, feature_key, int_value, reason)
              values (${commOrg}, 'orgs.max_owned', ${OVERRIDE}, 'person cap lift')`;

    caller.id = payer.payerId;
    const body = await call();
    const row = (id: string) => body.data.find((x) => x.id === id)!;
    expect(row(commSub).accepts_orgs).toBe(true);
    expect(row(commSub).max_orgs).toBe(OVERRIDE);

    // (a) the override changes nothing on a ride-out: closed, at its own count.
    expect(row(withOverride.sub).has_live_subscription).toBe(false);
    expect(row(withOverride.sub).accepts_orgs).toBe(false);
    expect(row(withOverride.sub).max_orgs).toBe(1);
    // (b) the same ride-out without the override: closed too.
    expect(row(without.sub).accepts_orgs).toBe(false);
    expect(row(without.sub).max_orgs).toBe(1);
  });

  // `ride_out_available` is rideOutAvailable — the rule detachOrgFromGroup
  // applies. Expected values come from that rule's two
  // refusals: a bill that is not paying, and organisations on PAID
  // extra-organisation places. P is Pro's orgs.max_owned, READ from the matrix.
  it("ride_out_available: false on past_due and while an org stands on a paid extra-org place", async () => {
    const [row] = await sql<{ int_value: number | null }[]>`
      select int_value from plan_entitlements
       where plan_key = 'pro' and feature_key = 'orgs.max_owned'`;
    expect(row?.int_value, "no pro orgs.max_owned row").toBeTypeOf("number");
    const P = row!.int_value!;
    const place = (subId: string, status: "active" | "granted") => sql`
      insert into org_addons (wallet_id, target_org_id, feature_key, delta_each, qty, status)
      values (${subId}, null, 'orgs.max_owned', 1, 1, ${status})`;

    const cases: { name: string; seed: () => Promise<string>; want: boolean }[] = [
      {
        name: "paying, no extra place",
        seed: async () => (await seedGroup("pro", 2, { stripeSubId: `sub_ro_${uniq()}` })).subId,
        want: true,
      },
      {
        name: "paying, P + 1 orgs, one on a PAID place",
        seed: async () => {
          const g = await seedGroup("pro", P + 1, { stripeSubId: `sub_ro_${uniq()}`, quantityPaid: P });
          await place(g.subId, "active");
          return g.subId;
        },
        want: false,
      },
      {
        name: "paying, P orgs, the paid place unused",
        seed: async () => {
          const g = await seedGroup("pro", P, { stripeSubId: `sub_ro_${uniq()}` });
          await place(g.subId, "active");
          return g.subId;
        },
        want: true,
      },
      {
        name: "paying, P + 1 orgs, one on a GRANTED place",
        seed: async () => {
          const g = await seedGroup("pro", P + 1, { stripeSubId: `sub_ro_${uniq()}` });
          await place(g.subId, "granted");
          return g.subId;
        },
        want: true,
      },
      {
        name: "past_due",
        seed: async () =>
          (await seedGroup("pro", 2, { stripeSubId: `sub_ro_${uniq()}`, status: "past_due" })).subId,
        want: false,
      },
    ];
    let checked = 0;
    for (const c of cases) {
      const subId = await c.seed();
      const [{ owner_user_id }] = await sql<{ owner_user_id: string }[]>`
        select owner_user_id from subscriptions where id = ${subId}`;
      caller.id = owner_user_id;
      const mine = (await call()).data.find((x) => x.id === subId);
      expect(mine, c.name).toBeDefined();
      expect(mine!.ride_out_available, c.name).toBe(c.want);
      checked++;
    }
    expect(checked).toBe(cases.length);
    expect(cases.filter((c) => !c.want).length).toBeGreaterThanOrEqual(2);
  });

  // `next_attach_on_paid_place` is nextAttachOnPaidPlace on an open bill: the
  // attach dialog's "no extra charge" body. Expected values from the place counts: the (n+1)th organisation
  // stands on a PAID place exactly when one is bought and unused. P is Pro's
  // orgs.max_owned, READ from the matrix.
  it("next_attach_on_paid_place: true only while a paid place is bought and unused — and again once a removal frees it", async () => {
    const [row] = await sql<{ int_value: number | null }[]>`
      select int_value from plan_entitlements
       where plan_key = 'pro' and feature_key = 'orgs.max_owned'`;
    expect(row?.int_value, "no pro orgs.max_owned row").toBeTypeOf("number");
    const P = row!.int_value!;
    const place = (subId: string, status: "active" | "granted") => sql`
      insert into org_addons (wallet_id, target_org_id, feature_key, delta_each, qty, status)
      values (${subId}, null, 'orgs.max_owned', 1, 1, ${status})`;
    const flagOf = async (subId: string) => {
      const [{ owner_user_id }] = await sql<{ owner_user_id: string }[]>`
        select owner_user_id from subscriptions where id = ${subId}`;
      caller.id = owner_user_id;
      store.clear();
      const mine = (await call()).data.find((x) => x.id === subId);
      expect(mine, subId).toBeDefined();
      return mine!.next_attach_on_paid_place;
    };

    const cases: { name: string; seed: () => Promise<string>; want: boolean }[] = [
      {
        name: "P orgs, a PAID place bought and unused",
        seed: async () => {
          const g = await seedGroup("pro", P, { stripeSubId: `sub_np_${uniq()}` });
          await place(g.subId, "active");
          return g.subId;
        },
        want: true,
      },
      {
        name: "P orgs, a GRANTED place (billed on the plan item)",
        seed: async () => {
          const g = await seedGroup("pro", P, { stripeSubId: `sub_np_${uniq()}` });
          await place(g.subId, "granted");
          return g.subId;
        },
        want: false,
      },
      {
        name: "below the cap, a paid place bought",
        seed: async () => {
          const g = await seedGroup("pro", P - 1, { stripeSubId: `sub_np_${uniq()}` });
          await place(g.subId, "active");
          return g.subId;
        },
        want: false,
      },
      {
        name: "no extra place at all",
        seed: async () => (await seedGroup("pro", 2, { stripeSubId: `sub_np_${uniq()}` })).subId,
        want: false,
      },
    ];
    let checked = 0;
    for (const c of cases) {
      expect(await flagOf(await c.seed()), c.name).toBe(c.want);
      checked++;
    }
    expect(checked).toBe(cases.length);

    // SEQUENCE: the paid place in use, then a removal frees it. The remove
    // dialog says "add another onto it at no extra charge"; this is the flag
    // that lets the attach dialog then say the same.
    const g = await seedGroup("pro", P + 1, { stripeSubId: `sub_np_${uniq()}`, quantityPaid: P });
    await place(g.subId, "active");
    expect(await flagOf(g.subId), "the paid place is in use").toBe(false);
    await sql`update organizations set deleted_at = now() where id = ${g.orgIds[P]!}`;
    expect(await flagOf(g.subId), "the removal freed the paid place").toBe(true);
  });

  it("lists several groups for a payer who has detached one", async () => {
    const a = await seedGroup("pro", 2);
    const b = await sql<{ id: string }[]>`
      insert into subscriptions (owner_user_id, plan_key, status, quantity_paid)
      values (${a.payerId}, 'community', 'active', 1) returning id`;
    caller.id = a.payerId;

    const ids = (await call()).data.map((x) => x.id);
    expect(ids).toContain(a.subId);
    expect(ids).toContain(b[0]!.id);
  });
});
