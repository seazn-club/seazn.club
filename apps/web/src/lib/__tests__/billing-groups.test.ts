// Billing groups (V314) with MORE THAN ONE ORG IN THE GROUP.
//
// Every other suite seeds a group of one, which is the one shape that cannot
// fail: a group of one resolves like the old org-keyed subscription did, its cap
// is never counted past one, and a cache invalidation that reaches only the org
// it was handed looks identical to one that reaches the whole group. This file
// exists to hold the multi-org case that the feature is actually for.
//
// The cache is mocked with an in-memory store rather than skipped, because the
// fan-out failure this feature can ship — a sibling org serving the old plan for
// up to the 300s TTL — is invisible without a cache that actually remembers.
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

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
  cacheDelPattern: async (pattern: string) => {
    const re = new RegExp(
      "^" + pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\*/g, ".*") + "$",
    );
    for (const key of [...store.keys()]) if (re.test(key)) store.delete(key);
  },
  incrWindow: async () => ({ count: 1, ttlMs: 60_000 }),
}));

import { sql } from "@/lib/db";
import {
  getLimit,
  hasFeature,
  invalidateGroupEntitlements,
  invalidateOrgEntitlements,
} from "@/lib/entitlements";
import {
  activeOrgCount,
  assertGroupMayHoldAnotherOrg,
  assertWithinGroupCap,
  billablePlanQuantity,
  capacityBasis,
  groupCapResolvingOrg,
  groupIdsOwnedBy,
  groupOrgLimit,
  nextAttachOnPaidPlace,
  paidRiderPlaces,
  paidRiderPlacesInUse,
  type CapacityBasis,
} from "@/lib/billing-group";
import { PaymentRequiredError } from "@/lib/errors";
import { featureReason } from "@/lib/feature-copy";
import { grantStaffInt } from "./_staff-grant";
import { groupAcceptsOrgs } from "@/lib/subscription-status";

const HAS_DB = !!process.env.DATABASE_URL;

/** `members.max` per plan, READ from the live matrix. It has moved twice
 *  (V319 community 5 / pro 15, V393 community 3 / pro 10); a typed number here
 *  stops the degrade assertions distinguishing the two matrices at all. */
let COMMUNITY_MEMBERS: number | null = null;
let PRO_MEMBERS: number | null = null;

beforeAll(async () => {
  if (!HAS_DB) return;
  const rows = await sql<{ plan_key: string; int_value: number | null }[]>`
    select plan_key, int_value from plan_entitlements
     where feature_key = 'members.max' and plan_key in ('community', 'pro')`;
  COMMUNITY_MEMBERS = rows.find((r) => r.plan_key === "community")?.int_value ?? null;
  PRO_MEMBERS = rows.find((r) => r.plan_key === "pro")?.int_value ?? null;
  // Anti-vacuity: every "degrades to community" assertion here turns on the two
  // caps DIFFERING, so equal (or absent) values would satisfy them either way.
  expect(COMMUNITY_MEMBERS, "no community members.max row").toBeTypeOf("number");
  expect(PRO_MEMBERS, "no pro members.max row").toBeTypeOf("number");
  expect(PRO_MEMBERS).toBeGreaterThan(COMMUNITY_MEMBERS!);
});
const uniq = () => randomUUID().slice(0, 8);

interface Group {
  payerId: string;
  subId: string;
  orgIds: string[];
}

/**
 * A real group: one subscription, `orgCount` orgs pointing at it, one payer who
 * is a genuine owner member of every org.
 *
 * Deliberately NOT setOrgPlan — that helper mints a group of ONE by design, and
 * a group of one is exactly what this file must not test with.
 */
async function seedGroup(
  plan: string,
  orgCount: number,
  over: { status?: string; statusChangedDaysAgo?: number } = {},
): Promise<Group> {
  const s = uniq();
  const [{ id: payerId }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`grp-payer-${s}@test.local`}, 'Group Payer', true) returning id`;
  const [{ id: subId }] = await sql<{ id: string }[]>`
    insert into subscriptions (owner_user_id, plan_key, status, quantity_paid, status_changed_at)
    values (${payerId}, ${plan}, ${over.status ?? "active"}, ${orgCount},
            ${
              over.statusChangedDaysAgo === undefined
                ? null
                : sql`now() - (${over.statusChangedDaysAgo} * interval '1 day')`
            })
    returning id`;
  const orgIds: string[] = [];
  for (let i = 0; i < orgCount; i++) {
    const [{ id }] = await sql<{ id: string }[]>`
      insert into organizations (name, slug, created_by, subscription_id)
      values (${`Grp ${s} ${i}`}, ${`grp-${s}-${i}`}, ${payerId}, ${subId}) returning id`;
    await sql`insert into org_members (org_id, user_id, role)
              values (${id}, ${payerId}, 'owner')`;
    orgIds.push(id);
  }
  return { payerId, subId, orgIds };
}

beforeEach(() => {
  store.clear();
});

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

// Pure — no DB, deliberately NOT skipIf(!HAS_DB), so CI's no-database unit job
// runs it too. Extra organisation places are staff-only: a full group's refusal offers no purchase.
describe("assertWithinGroupCap — a full group is refused with no purchase offer", () => {
  const refusal = (count: number, limit: number | null): unknown => {
    try {
      assertWithinGroupCap(count, limit);
    } catch (err) {
      return err;
    }
    return null;
  };

  it("a full group's refusal is the orgs.max_owned 402 and carries no offer", () => {
    const caught = refusal(5, 5);
    // The absence is only meaningful next to the positive: the refusal itself
    // must still be the SAME 402 on the SAME key, or "no offer" could just as
    // well mean "no refusal happened at all".
    expect(caught).toBeInstanceOf(PaymentRequiredError);
    expect((caught as InstanceType<typeof PaymentRequiredError>).featureKey).toBe("orgs.max_owned");
    expect((caught as InstanceType<typeof PaymentRequiredError>).extra).toBeUndefined();
  });

  it("the reason shipped beside it sends the payer to contact us, not to Add-ons", () => {
    const err = refusal(5, 5) as InstanceType<typeof PaymentRequiredError>;
    expect(err).toBeInstanceOf(PaymentRequiredError);
    expect(featureReason(err.featureKey)).toMatch(/contact us/i);
    expect(featureReason(err.featureKey)).not.toMatch(/Add-ons/);
  });

  it("still admits a count under the cap, and any count on an unlimited plan", () => {
    expect(refusal(4, 5)).toBeNull();
    expect(refusal(99, null)).toBeNull();
    // The boundary: one past the last admitted count is refused.
    expect(refusal(5, 5)).toBeInstanceOf(PaymentRequiredError);
  });
});

// Pure — no DB, so CI's no-database unit job runs it.
// A bill takes another organisation only if it is Community or has a LIVE Stripe
// subscription. A paid plan with no Stripe subscription — a ride-out a detach
// minted, a staff comp, a staff trial grant — is closed (owner, 2026-11-22). past_due, cancelling and inactive are NOT this rule's
// business: their own gates run first in attachOrgToGroup, which is why a
// past_due or `incomplete` row answers `true` here.
//
// No exceptions, and deliberately no override input: an `orgs.max_owned` override does not reopen a closed bill,
// because a ride-out and a comp are the same columns. The regression pair that
// pins it lives where the override can exist: billing-group-move.test.ts (the
// gate) and app/api/billing/groups/route.test.ts (the flag).
describe("groupAcceptsOrgs — ride-out and comp bills take no new organisations", () => {
  // One row per DISTINCT input (preflight R8). A ride-out and a staff comp write
  // the same three columns (BG detachOrgFromGroup; admin-plan.ts compToPro), so
  // they are ONE case here, named for both; a win-back comp on a departed org
  // keeps its dead id and its cancelled status, which is the "cancelled Pro" row.
  const cases = [
    // The degenerate row first: no status at all (a legacy or hand-edited row —
    // the column has no CHECK) degrades closed, never open.
    ["no status, id present (legacy row)", { plan_key: "pro", stripe_subscription_id: "sub_1", status: null }, false],
    ["community, no subscription", { plan_key: "community", stripe_subscription_id: null, status: "active" }, true],
    ["community, dead id kept (its inactive gate refuses it first)", { plan_key: "community", stripe_subscription_id: "sub_old", status: "canceled" }, true],
    ["live Pro", { plan_key: "pro", stripe_subscription_id: "sub_1", status: "active" }, true],
    ["trialing Pro on Stripe", { plan_key: "pro", stripe_subscription_id: "sub_1", status: "trialing" }, true],
    ["past_due Pro (live; refused by its own gate)", { plan_key: "pro", stripe_subscription_id: "sub_1", status: "past_due" }, true],
    ["incomplete Pro (live; refused by the inactive gate)", { plan_key: "pro", stripe_subscription_id: "sub_1", status: "incomplete" }, true],
    ["ride-out or staff comp: paid plan, no Stripe", { plan_key: "pro", stripe_subscription_id: null, status: "active" }, false],
    ["staff trial grant: paid plan trialing, no Stripe", { plan_key: "pro", stripe_subscription_id: null, status: "trialing" }, false],
    ["cancelled Pro (dead id kept; also a win-back comp)", { plan_key: "pro", stripe_subscription_id: "sub_1", status: "canceled" }, false],
  ] as const;

  it.each(cases)("%s", (_n, g, want) => expect(groupAcceptsOrgs(g)).toBe(want));

  it("checked every case, and every case is a DISTINCT input", () => {
    // Anti-vacuity, counted over unique inputs: two rows with the same columns
    // would inflate this count without testing anything more.
    const distinct = new Set(cases.map(([, g]) => JSON.stringify(g)));
    expect(distinct.size).toBe(cases.length);
    expect(cases.length).toBe(10);
    // Both answers are represented, so neither a `return true` nor a
    // `return false` mutant can pass the table.
    expect(cases.filter(([, , w]) => w).length).toBeGreaterThan(0);
    expect(cases.filter(([, , w]) => !w).length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// One charge per extra organisation
// ---------------------------------------------------------------------------
//
// The plan item bills min(live orgs, the group's limit WITHOUT its paid rider
// places). An organisation standing on a PAID extra-organisation place is paid
// for by the rider item only; one on a staff override or a free `granted` place
// stays on the plan item at the tier-2 rate.
//
// P is Pro's `orgs.max_owned`, READ from plan_entitlements, never typed: it has
// moved before (V393), and a typed 5 would keep every row green on a matrix that
// no longer says 5. Every expected value below is written per row from P and
// the row's own numbers, never as `Math.min(orgs, P)`, which would restate the
// formula under test.

/** A capacity basis built by hand. `base` is required: every row must say what
 *  the plan (or a staff override) allows before any add-on. */
function basisFor(over: Partial<CapacityBasis> & { base: number | null }): CapacityBasis {
  return {
    repOrgId: "00000000-0000-0000-0000-00000000b11d",
    baseUnknown: false,
    grantedBonus: 0,
    totalBonus: 0,
    liveOrgs: 1,
    ...over,
  };
}

// Pure — no DB, so CI's no-database unit job runs it too.
describe("paidRiderPlaces — the places Stripe bills on the rider item", () => {
  const rows = [
    ["no add-on at all", { total: 0, granted: 0 }, 0],
    ["3 places, 1 of them granted", { total: 3, granted: 1 }, 2],
    ["2 granted places, nothing paid", { total: 2, granted: 2 }, 0],
    // Incoherent (granted is a subset of total), so clamped: a negative count
    // of paid places would RAISE the plan item above the limit.
    ["granted reported above total", { total: 1, granted: 2 }, 0],
  ] as const;
  // `base` plays no part in this count; null keeps a typed plan cap out of it.
  it.each(rows)("%s", (_n, r, want) =>
    expect(
      paidRiderPlaces(basisFor({ base: null, totalBonus: r.total, grantedBonus: r.granted })),
    ).toBe(want),
  );
});

// Pure. The attach dialog's "no extra charge" body: the NEXT organisation to join stands on a PAID extra place
// exactly when the places in use would rise by one — the place the payer
// already pays for on the rider item, so the plan item does not move. Expected
// values follow from the place counts in each row's name, not the formula: a
// granted place is billed on the plan item (SPEC-3), a paid one on the rider.
// `base` is a literal here because the function takes it as an argument; no
// plan constant is being asserted.
describe("nextAttachOnPaidPlace — would the next organisation stand on a paid place", () => {
  const rows: { name: string; orgs: number; base: number | null; granted: number; paid: number; want: boolean; repOrgId?: null }[] = [
    { name: "3 of 3 on the plan, 1 paid place unused: the next stands on it", orgs: 3, base: 3, granted: 0, paid: 1, want: true },
    { name: "2 of 3, 1 paid place: the next fits the plan", orgs: 2, base: 3, granted: 0, paid: 1, want: false },
    { name: "4 orgs, the 1 paid place in use: none left", orgs: 4, base: 3, granted: 0, paid: 1, want: false },
    { name: "4 orgs, 2 paid places, 1 in use: the next takes the second", orgs: 4, base: 3, granted: 0, paid: 2, want: true },
    { name: "3 orgs, 1 GRANTED place: the next is billed on the plan item", orgs: 3, base: 3, granted: 1, paid: 0, want: false },
    { name: "4 orgs, 1 granted (in use) + 1 paid: the next takes the paid one", orgs: 4, base: 3, granted: 1, paid: 1, want: true },
    { name: "3 of 3, nothing bought", orgs: 3, base: 3, granted: 0, paid: 0, want: false },
    { name: "unlimited base: every org is on the plan", orgs: 3, base: null, granted: 0, paid: 1, want: false },
    { name: "no organisation to resolve the cap through", orgs: 0, base: 3, granted: 0, paid: 1, want: false, repOrgId: null },
  ];
  let checked = 0;
  it.each(rows)("$name", (r) => {
    const basis = basisFor({
      base: r.base,
      grantedBonus: r.granted,
      totalBonus: r.granted + r.paid,
      liveOrgs: r.orgs,
      ...(r.repOrgId === null ? { repOrgId: null } : {}),
    });
    expect(nextAttachOnPaidPlace(r.orgs, basis)).toBe(r.want);
    checked++;
  });
  it("checked every row, with both answers", () => {
    expect(checked).toBe(rows.length);
    expect(rows.filter((r) => r.want).length).toBeGreaterThanOrEqual(3);
    expect(rows.filter((r) => !r.want).length).toBeGreaterThanOrEqual(3);
  });
});

describe.skipIf(!HAS_DB)("billablePlanQuantity — the plan item leaves orgs on paid rider places out", () => {
  let P = 0;
  let checked = 0;

  beforeAll(async () => {
    const [row] = await sql<{ int_value: number | null }[]>`
      select int_value from plan_entitlements
       where plan_key = 'pro' and feature_key = 'orgs.max_owned'`;
    expect(row?.int_value, "no pro orgs.max_owned row").toBeTypeOf("number");
    P = row!.int_value!;
    // Premise: the P + 1 rows are a witness only if min() can tell P + 1 orgs
    // from P, and the 1-org row is distinct from "at the cap" only when P > 1.
    expect(P).toBeGreaterThan(1);
  });

  // orgs, base and want are functions of P because P is only known once the
  // table above has been read. `granted` and `paid` are place counts; the
  // basis's totalBonus is their sum, as capacityBasis computes it. `inUse` is
  // how many orgs stand on a PAID place — the count the AI-credit grant adds
  // back (`paidRiderPlacesInUse`), written per row like `want`.
  interface Row {
    name: string;
    orgs: (p: number) => number;
    base: (p: number) => number | null;
    granted: number;
    paid: number;
    inUse: number;
    want: (p: number) => number;
  }
  const rows: Row[] = [
    { name: "1 org, nothing bought", orgs: () => 1, base: (p) => p, granted: 0, paid: 0, inUse: 0, want: () => 1 },
    { name: "P orgs, at the plan's own cap", orgs: (p) => p, base: (p) => p, granted: 0, paid: 0, inUse: 0, want: (p) => p },
    { name: "P + 1 orgs, 1 PAID rider place", orgs: (p) => p + 1, base: (p) => p, granted: 0, paid: 1, inUse: 1, want: (p) => p },
    { name: "P + 2 orgs, 1 PAID rider place (one org over the cap stays on the plan item)", orgs: (p) => p + 2, base: (p) => p, granted: 0, paid: 1, inUse: 1, want: (p) => p + 1 },
    { name: "P + 3 orgs, 3 PAID rider places", orgs: (p) => p + 3, base: (p) => p, granted: 0, paid: 3, inUse: 3, want: (p) => p },
    { name: "P orgs, 1 PAID place bought and unused", orgs: (p) => p, base: (p) => p, granted: 0, paid: 1, inUse: 0, want: (p) => p },
    { name: "2 orgs, 1 paid place bought and unused", orgs: () => 2, base: (p) => p, granted: 0, paid: 1, inUse: 0, want: () => 2 },
    { name: "P + 2 orgs over the cap with NO rider places (an expired override) bills every org", orgs: (p) => p + 2, base: (p) => p, granted: 0, paid: 0, inUse: 0, want: (p) => p + 2 },
    { name: "P + 1 orgs, 1 GRANTED place (stays on the plan item)", orgs: (p) => p + 1, base: (p) => p, granted: 1, paid: 0, inUse: 0, want: (p) => p + 1 },
    { name: "P + 2 orgs, 1 granted + 1 paid place", orgs: (p) => p + 2, base: (p) => p, granted: 1, paid: 1, inUse: 1, want: (p) => p + 1 },
    { name: "P + 3 orgs on a staff override of P + 3", orgs: (p) => p + 3, base: (p) => p + 3, granted: 0, paid: 0, inUse: 0, want: (p) => p + 3 },
    { name: "P + 4 orgs, override P + 3 plus 1 paid place", orgs: (p) => p + 4, base: (p) => p + 3, granted: 0, paid: 1, inUse: 1, want: (p) => p + 3 },
    { name: "unlimited base bills every org", orgs: () => 12, base: () => null, granted: 0, paid: 2, inUse: 0, want: () => 12 },
    { name: "a base of 0 still bills 1, never 0", orgs: () => 1, base: () => 0, granted: 0, paid: 0, inUse: 0, want: () => 1 },
  ];

  it.each(rows)("$name", (r) => {
    const orgs = r.orgs(P);
    const basis = basisFor({
      base: r.base(P),
      grantedBonus: r.granted,
      totalBonus: r.granted + r.paid,
      liveOrgs: orgs,
    });
    expect(billablePlanQuantity(orgs, basis)).toBe(r.want(P));
    expect(paidRiderPlacesInUse(orgs, basis)).toBe(r.inUse);
    checked++;
  });

  it("checked every row, and the table can tell the formula from the org count", () => {
    expect(checked).toBe(rows.length);
    expect(rows.length).toBe(14);
    // Over the cap with no paid place: the org count is the answer, and a
    // `min(orgs, limit − paid)` cap would wrongly drop those orgs from the bill.
    expect(rows.filter((r) => r.paid === 0 && r.base(P) !== null && r.orgs(P) > r.base(P)! + r.granted).length).toBeGreaterThanOrEqual(1);
    // A paid place held but not (fully) used: nobody stands on it.
    expect(rows.filter((r) => r.paid > r.inUse).length).toBeGreaterThanOrEqual(3);
    // Rows where the right answer is NOT the org count, today's wrong constant.
    // Without them an identity mutant (`return activeOrgs`) passes the table.
    expect(rows.filter((r) => r.want(P) !== r.orgs(P)).length).toBeGreaterThanOrEqual(3);
    // Rows where a granted place must still be billed: without them, counting
    // granted places as paid passes the table.
    expect(rows.filter((r) => r.granted > 0).length).toBeGreaterThanOrEqual(2);
  });

  it("an unreadable base (no plan row, no override) bills every org", () => {
    const basis = basisFor({ base: null, baseUnknown: true, totalBonus: 2 });
    expect(billablePlanQuantity(7, basis)).toBe(7);
    expect(paidRiderPlacesInUse(7, basis)).toBe(0);
  });

  it("a group with no organisation to resolve through bills its count", () => {
    const basis = basisFor({ base: P, repOrgId: null, totalBonus: 1 });
    expect(billablePlanQuantity(3, basis)).toBe(3);
    expect(paidRiderPlacesInUse(3, basis)).toBe(0);
  });

  it("reads a REAL basis: an active rider row leaves the plan count, a granted row stays on it", async () => {
    // The seam: capacityBasis (the producer) over real org_addons rows, folded
    // through the formula. The rows are fixtures standing in for the webhook,
    // the single writer of org_addons in production (extra-orgs.ts).
    const paid = await seedGroup("pro", P + 1);
    await sql`
      insert into org_addons (wallet_id, target_org_id, feature_key, delta_each, qty, status)
      values (${paid.subId}, null, 'orgs.max_owned', 1, 1, 'active')`;
    const paidBasis = await capacityBasis(paid.subId, "pro", "orgs.max_owned");
    expect(paidBasis.liveOrgs).toBe(P + 1);
    expect(paidRiderPlaces(paidBasis)).toBe(1);
    expect(billablePlanQuantity(P + 1, paidBasis)).toBe(P);

    const granted = await seedGroup("pro", P + 1);
    await sql`
      insert into org_addons (wallet_id, target_org_id, feature_key, delta_each, qty, status)
      values (${granted.subId}, null, 'orgs.max_owned', 1, 1, 'granted')`;
    const grantedBasis = await capacityBasis(granted.subId, "pro", "orgs.max_owned");
    expect(grantedBasis.grantedBonus).toBe(1);
    expect(paidRiderPlaces(grantedBasis)).toBe(0);
    expect(billablePlanQuantity(P + 1, grantedBasis)).toBe(P + 1);
  });
});

describe.skipIf(!HAS_DB)("a billing group of three orgs", () => {
  it("resolves the group's plan for EVERY org, and follows a plan change", async () => {
    const { subId, orgIds } = await seedGroup("pro", 3);

    for (const orgId of orgIds) {
      expect(await hasFeature(orgId, "api.access")).toBe(true);
      expect(await getLimit(orgId, "members.max")).toBe(PRO_MEMBERS);
    }

    await sql`update subscriptions set plan_key = 'community' where id = ${subId}`;
    await invalidateGroupEntitlements(subId);

    for (const orgId of orgIds) {
      expect(await hasFeature(orgId, "api.access")).toBe(false);
      expect(await getLimit(orgId, "members.max")).toBe(COMMUNITY_MEMBERS);
    }
  });

  it("degrades ALL THREE together when the group lapses, and deletes nothing", async () => {
    // past_due past the 14-day dunning grace: the plan_key on the row is still
    // 'pro' — the degradation happens at read time, for the whole group.
    const { subId, orgIds } = await seedGroup("pro", 3, {
      status: "past_due",
      statusChangedDaysAgo: 15,
    });

    for (const orgId of orgIds) {
      expect(await hasFeature(orgId, "api.access")).toBe(false);
      expect(await getLimit(orgId, "members.max")).toBe(COMMUNITY_MEMBERS);
    }

    // The blast radius is reads only. This is the cost the design accepted:
    // one lapsed payer degrades every org in the group — but nothing is removed,
    // so paying up restores all three.
    const [{ n }] = await sql<{ n: string }[]>`
      select count(*)::text as n from organizations
       where subscription_id = ${subId} and deleted_at is null`;
    expect(Number(n)).toBe(3);
    const [row] = await sql<{ plan_key: string }[]>`
      select plan_key from subscriptions where id = ${subId}`;
    expect(row.plan_key).toBe("pro");
  });
});

describe.skipIf(!HAS_DB)("entitlement cache fan-out across a group", () => {
  it("leaves SIBLINGS STALE when only one org is invalidated, and clears them all when the group is", async () => {
    const { subId, orgIds } = await seedGroup("pro", 3);
    const [first, ...siblings] = orgIds;

    // Warm every org's cache at the group's real plan.
    for (const orgId of orgIds) expect(await hasFeature(orgId, "api.access")).toBe(true);
    expect(orgIds.every((id) => store.has(`ent:${id}:api.access`))).toBe(true);

    await sql`update subscriptions set plan_key = 'community' where id = ${subId}`;

    // The bug this feature can ship: an org-scoped invalidation after a GROUP
    // write. It throws nothing and logs nothing — the siblings simply keep
    // serving the old plan until the 300s TTL runs out.
    await invalidateOrgEntitlements(first!);
    expect(await hasFeature(first!, "api.access")).toBe(false);
    for (const orgId of siblings) {
      expect(await hasFeature(orgId, "api.access")).toBe(true); // stale, silently
    }

    // The group-wide invalidation is what the siblings need.
    await invalidateGroupEntitlements(subId);
    for (const orgId of orgIds) expect(await hasFeature(orgId, "api.access")).toBe(false);
  });
});

describe.skipIf(!HAS_DB)("the group cap counts orgs in the GROUP", () => {
  it("refuses a 6th org in a Pro group of 5 and accepts one in a group of 4", async () => {
    const full = await seedGroup("pro", 5); // orgs.max_owned = 5 on pro
    await expect(assertGroupMayHoldAnotherOrg(full.subId)).rejects.toBeInstanceOf(
      PaymentRequiredError,
    );

    const room = await seedGroup("pro", 4);
    await expect(assertGroupMayHoldAnotherOrg(room.subId)).resolves.toBeUndefined();
  });

  it("refuses a 2nd org in a community group", async () => {
    const { subId } = await seedGroup("community", 1); // orgs.max_owned = 1
    await expect(assertGroupMayHoldAnotherOrg(subId)).rejects.toBeInstanceOf(
      PaymentRequiredError,
    );
  });

  it("never refuses a group whose cap-resolving org carries a staff grant of unlimited orgs: the guard reads null as no ceiling, not as zero", async () => {
    // A NULL cap is a property worth its own case: the guard must read null as "no ceiling" rather than as zero, which is what a
    // missing row would resolve to. Reached through the staff grant (`int_value` NULL = unlimited) on the one org that speaks for the group.
    const big = await seedGroup("pro", 12);
    await expect(assertGroupMayHoldAnotherOrg(big.subId), "premise: without the grant a Pro group of 12 is full").rejects.toBeInstanceOf(
      PaymentRequiredError,
    );
    const resolving = await groupCapResolvingOrg(big.subId);
    expect(resolving, "premise: the group has an org to speak for it").not.toBeNull();
    await grantStaffInt(resolving!.id, "orgs.max_owned", null);
    await expect(assertGroupMayHoldAnotherOrg(big.subId)).resolves.toBeUndefined();
  });
});

describe.skipIf(!HAS_DB)("the per-user cap and the per-group cap are different guards", () => {
  it("stops a user who spreads free orgs across SEPARATE groups, which no group check can see", async () => {
    // Two community groups of one org each — the shape that satisfies every
    // group-level check while the user sits on two free orgs.
    const s = uniq();
    const [{ id: userId }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified)
      values (${`spread-${s}@test.local`}, 'Spreader', true) returning id`;
    for (let i = 0; i < 2; i++) {
      const [{ id: subId }] = await sql<{ id: string }[]>`
        insert into subscriptions (owner_user_id, plan_key, status)
        values (${userId}, 'community', 'active') returning id`;
      const [{ id: orgId }] = await sql<{ id: string }[]>`
        insert into organizations (name, slug, created_by, subscription_id)
        values (${`Spread ${s} ${i}`}, ${`spread-${s}-${i}`}, ${userId}, ${subId}) returning id`;
      await sql`insert into org_members (org_id, user_id, role)
                values (${orgId}, ${userId}, 'owner')`;
    }
    expect((await groupIdsOwnedBy(userId)).length).toBe(2);

    // createOrgForUser is individual-by-default (#212): every new org mints its
    // OWN community group, so no group cap is ever consulted on this path — a
    // fresh group has nothing to exceed. The per-USER cap is the only guard.
    const [{ id: emptyGroup }] = await sql<{ id: string }[]>`
      insert into subscriptions (owner_user_id, plan_key, status)
      values (${userId}, 'community', 'active') returning id`;
    await expect(assertGroupMayHoldAnotherOrg(emptyGroup)).resolves.toBeUndefined();

    // The per-USER cap is the only thing standing there.
    const { assertMayOwnAnotherOrg, createOrgForUser } = await import("@/lib/auth");
    await expect(assertMayOwnAnotherOrg(userId)).rejects.toBeInstanceOf(PaymentRequiredError);
    await expect(createOrgForUser(userId, `Third ${s}`, { source: "manual" })).rejects.toBeInstanceOf(
      PaymentRequiredError,
    );
  });

  it("a Pro payer at the person cap is refused orgs.max_owned with no purchase offer", async () => {
    const s = uniq();
    const [{ id: userId }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified)
      values (${`personcap-${s}@test.local`}, 'Person Cap', true) returning id`;
    const [{ id: subId }] = await sql<{ id: string }[]>`
      insert into subscriptions (owner_user_id, plan_key, status, quantity_paid)
      values (${userId}, 'pro', 'active', 5) returning id`;
    for (let i = 0; i < 5; i++) {
      const [{ id: orgId }] = await sql<{ id: string }[]>`
        insert into organizations (name, slug, created_by, subscription_id)
        values (${`Cap ${s} ${i}`}, ${`cap-${s}-${i}`}, ${userId}, ${subId}) returning id`;
      await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${userId}, 'owner')`;
    }

    const { assertMayOwnAnotherOrg } = await import("@/lib/auth");
    const err = await assertMayOwnAnotherOrg(userId).then(() => null, (e) => e);
    expect(err).toBeInstanceOf(PaymentRequiredError);
    // A plan that HAS a rider, held by its payer: before places became staff-only this was the one
    // shape that carried `{ offer: "extra_org" }`. Places are staff-only now.
    expect((err as InstanceType<typeof PaymentRequiredError>).featureKey).toBe("orgs.max_owned");
    expect((err as InstanceType<typeof PaymentRequiredError>).extra).toBeUndefined();
  });

  it("carries no offer for a community-only spread (nothing to buy)", async () => {
    const s = uniq();
    const [{ id: userId }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified)
      values (${`personcap-comm-${s}@test.local`}, 'Person Cap Comm', true) returning id`;
    const [{ id: subId }] = await sql<{ id: string }[]>`
      insert into subscriptions (owner_user_id, plan_key, status)
      values (${userId}, 'community', 'active') returning id`;
    const [{ id: orgId }] = await sql<{ id: string }[]>`
      insert into organizations (name, slug, created_by, subscription_id)
      values (${`CommCap ${s}`}, ${`comm-cap-${s}`}, ${userId}, ${subId}) returning id`;
    await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${userId}, 'owner')`;

    const { assertMayOwnAnotherOrg } = await import("@/lib/auth");
    const err = await assertMayOwnAnotherOrg(userId).then(() => null, (e) => e);
    expect(err).toBeInstanceOf(PaymentRequiredError);
    // Same discriminator rule as the pure tests: the refusal must still be the
    // orgs.max_owned 402, so "no offer" cannot be satisfied by "no refusal".
    expect((err as InstanceType<typeof PaymentRequiredError>).featureKey).toBe("orgs.max_owned");
    expect((err as InstanceType<typeof PaymentRequiredError>).extra).toBeUndefined();
  });

  it("carries no offer to an org owner who is not the group's PAYER, nor to the payer (v17 gap #293)", async () => {
    // Reachable via transferGroup, which moves subscriptions.owner_user_id and
    // leaves org_members alone: A owns five organisations on a Pro group that B
    // now pays for. The cap still bites A (it bounds a PERSON). The plan here
    // has a rider, so before places became staff-only the payer half below
    // WAS offered one; places are staff-only now, so neither is.
    const s = uniq();
    const [{ id: ownerId }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified)
      values (${`orgowner-${s}@test.local`}, 'Org Owner', true) returning id`;
    const [{ id: payerId }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified)
      values (${`grouppayer-${s}@test.local`}, 'Group Payer', true) returning id`;
    const [{ id: subId }] = await sql<{ id: string }[]>`
      insert into subscriptions (owner_user_id, plan_key, status, quantity_paid)
      values (${payerId}, 'pro', 'active', 5) returning id`;
    for (let i = 0; i < 5; i++) {
      const [{ id: orgId }] = await sql<{ id: string }[]>`
        insert into organizations (name, slug, created_by, subscription_id)
        values (${`Xfer ${s} ${i}`}, ${`xfer-${s}-${i}`}, ${ownerId}, ${subId}) returning id`;
      await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${ownerId}, 'owner')`;
    }

    const { assertMayOwnAnotherOrg } = await import("@/lib/auth");
    const err = await assertMayOwnAnotherOrg(ownerId).then(() => null, (e) => e);
    expect(err).toBeInstanceOf(PaymentRequiredError);
    expect((err as InstanceType<typeof PaymentRequiredError>).featureKey).toBe("orgs.max_owned");
    expect((err as InstanceType<typeof PaymentRequiredError>).extra).toBeUndefined();

    // The payer, on the SAME group, is refused the same way: no
    // one is offered a purchase, whoever pays.
    await sql`insert into org_members (org_id, user_id, role)
              select id, ${payerId}, 'owner' from organizations
               where subscription_id = ${subId}`;
    const payerErr = await assertMayOwnAnotherOrg(payerId).then(() => null, (e) => e);
    expect(payerErr).toBeInstanceOf(PaymentRequiredError);
    expect((payerErr as InstanceType<typeof PaymentRequiredError>).featureKey).toBe("orgs.max_owned");
    expect((payerErr as InstanceType<typeof PaymentRequiredError>).extra).toBeUndefined();
  });

  it("carries no offer on a plan that has DEGRADED past its grace (v17 gap #293)", async () => {
    // The payer of a Pro group whose dunning ran out 20 days ago. plan_key is
    // still the literal 'pro', so a raw plan_key read would offer a rider the
    // subscription cannot carry; orgPlanKey applies the 14-day past_due grace
    // and answers 'community'. This is what pins the choice of resolver — the
    // rest of the suite never exercises a degraded plan at the cap.
    const s = uniq();
    const [{ id: userId }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified)
      values (${`lapsed-${s}@test.local`}, 'Lapsed Payer', true) returning id`;
    const [{ id: subId }] = await sql<{ id: string }[]>`
      insert into subscriptions
        (owner_user_id, plan_key, status, quantity_paid, status_changed_at)
      values (${userId}, 'pro', 'past_due', 5, now() - interval '20 days') returning id`;
    for (let i = 0; i < 5; i++) {
      const [{ id: orgId }] = await sql<{ id: string }[]>`
        insert into organizations (name, slug, created_by, subscription_id)
        values (${`Lapsed ${s} ${i}`}, ${`lapsed-${s}-${i}`}, ${userId}, ${subId}) returning id`;
      await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${userId}, 'owner')`;
    }
    // Sanity: the plan row still SAYS pro. Without this the test could pass
    // against a fixture that was never Pro in the first place.
    const [row] = await sql<{ plan_key: string }[]>`
      select plan_key from subscriptions where id = ${subId}`;
    expect(row.plan_key).toBe("pro");

    const { assertMayOwnAnotherOrg } = await import("@/lib/auth");
    const err = await assertMayOwnAnotherOrg(userId).then(() => null, (e) => e);
    expect(err).toBeInstanceOf(PaymentRequiredError);
    expect((err as InstanceType<typeof PaymentRequiredError>).featureKey).toBe("orgs.max_owned");
    expect((err as InstanceType<typeof PaymentRequiredError>).extra).toBeUndefined();
  });
});

describe.skipIf(!HAS_DB)("individual-per-org is the default (#212)", () => {
  it("a second org does NOT join the first — each gets its own group", async () => {
    const { createOrgForUser } = await import("@/lib/auth");
    const s = uniq();
    // Seed a user who owns exactly one PRO group with one org, so the OLD code
    // would auto-join the second org onto it.
    const [{ id: userId }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified)
      values (${`indiv-${s}@test.local`}, 'Indiv', true) returning id`;
    const first = await createOrgForUser(userId, `First ${s}`, { source: "manual" });
    // Lift the per-user cap so creation is allowed (community caps at 1 org).
    await sql`update subscriptions set plan_key = 'pro'
               where id = (select subscription_id from organizations where id = ${first.id})`;

    const second = await createOrgForUser(userId, `Second ${s}`, { source: "manual" });

    const [f] = await sql<{ subscription_id: string }[]>`
      select subscription_id from organizations where id = ${first.id}`;
    const [g] = await sql<{ subscription_id: string }[]>`
      select subscription_id from organizations where id = ${second.id}`;
    expect(g.subscription_id).not.toBe(f.subscription_id); // its OWN group
    const [cnt] = await sql<{ n: string }[]>`
      select count(*)::text as n from organizations
       where subscription_id = ${f.subscription_id} and deleted_at is null`;
    expect(cnt.n).toBe("1"); // first group unchanged
  });
});

describe.skipIf(!HAS_DB)("suspension is org-scoped, billing is group-scoped", () => {
  it("degrades ONLY the suspended org, leaving its siblings on the paid plan", async () => {
    const { orgIds } = await seedGroup("pro", 3);
    const [suspended, ...siblings] = orgIds;

    await sql`update organizations set status = 'suspended' where id = ${suspended}`;
    await invalidateOrgEntitlements(suspended!); // moderation is an org-scoped write

    expect(await hasFeature(suspended!, "api.access")).toBe(false);
    expect(await getLimit(suspended!, "members.max")).toBe(COMMUNITY_MEMBERS);
    for (const orgId of siblings) {
      expect(await hasFeature(orgId, "api.access")).toBe(true);
      expect(await getLimit(orgId, "members.max")).toBe(PRO_MEMBERS);
    }
  });

  it("does not let a suspended org shrink the GROUP cap it resolves through", async () => {
    // groupOrgLimit answered the cap through the OLDEST org, and the entitlement
    // resolver maps a suspended org to community — so suspending the eldest of a
    // Pro group made its cap read as 1 (community's orgs.max_owned), the panel
    // showed "Room for 1", and every attach was refused. The group still pays
    // for Pro, so its capacity must not move.
    const { subId, orgIds } = await seedGroup("pro", 3);
    expect(await groupOrgLimit(subId)).toBe(5); // pro

    await sql`update organizations set status = 'suspended' where id = ${orgIds[0]}`;
    await invalidateOrgEntitlements(orgIds[0]!);
    expect(await groupOrgLimit(subId)).toBe(5);

    // Even with EVERY org suspended, the cap is the plan's, not community's —
    // moderation state cannot set a billing limit.
    for (const id of orgIds) {
      await sql`update organizations set status = 'suspended' where id = ${id}`;
      await invalidateOrgEntitlements(id);
    }
    expect(await groupOrgLimit(subId)).toBe(5);
  });

  it("the degenerate (every-org-suspended) branch also honours a purchased add-on (v17 gap #293)", async () => {
    // The NORMAL branch resolves through getLimit, which sums org_addons on top
    // of the plan base. The every-org-suspended branch read plan_entitlements
    // straight and never asked the add-on table at all, so a group that had
    // bought extra organisations reported the bare plan cap the moment its last
    // un-suspended org was suspended. Moderation state must not hide capacity
    // the group is already paying for.
    const { subId, orgIds } = await seedGroup("pro", 2);
    for (const id of orgIds) {
      await sql`update organizations set status = 'suspended' where id = ${id}`;
      await invalidateOrgEntitlements(id);
    }
    expect(await groupOrgLimit(subId)).toBe(5); // pro base, no add-on yet

    await sql`
      insert into org_addons (wallet_id, target_org_id, feature_key, delta_each, qty, status)
      values (${subId}, null, 'orgs.max_owned', 1, 2, 'active')`;

    expect(await groupOrgLimit(subId)).toBe(7);

    // Frozen-not-deleted: a canceled row lifts nothing, exactly as the resolver
    // treats it on the normal branch.
    await sql`update org_addons set status = 'canceled' where wallet_id = ${subId}`;
    expect(await groupOrgLimit(subId)).toBe(5);
  });

  it("keeps counting a suspended org toward the bill, and stops counting a deleted one", async () => {
    const { subId, orgIds } = await seedGroup("pro", 3);
    expect(await activeOrgCount(subId)).toBe(3);

    // Moderation must not move money: the customer keeps paying for the slot,
    // so a moderator cannot cut the bill (or hand out a refund) by suspending.
    await sql`update organizations set status = 'suspended' where id = ${orgIds[0]}`;
    expect(await activeOrgCount(subId)).toBe(3);

    // Leaving is the only thing that frees a slot.
    await sql`update organizations set deleted_at = now() where id = ${orgIds[1]}`;
    expect(await activeOrgCount(subId)).toBe(2);
  });
});
