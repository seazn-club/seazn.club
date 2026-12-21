// POST /api/billing/extra-orgs — staff-only: extra organisation places
// are arranged by our team, so the customer's self-serve purchase is gone and this route is a SUPERADMIN's change of the places on
// the bill the ACTIVE organisation bills through, with a reason, through the same usecase as /admin (`staffSetExtraOrgPlaces`).
//
// A refused caller is 401, not 403: `handler` maps every AuthError (requireStaff's and requireSuperadmin's) to 401, as for every
// /api/admin route. The payer of the bill is refused exactly like any other non-staff caller, BEFORE the body is read and before
// any Stripe call.
//
// v17 gap #334 still holds for the org the route acts on: it is the one the REQUEST names (`x-seazn-org`), not the one the
// `seazn_org` cookie happens to still hold. Those tests assert the money — which bill Stripe now holds places on — not a status code.
//
// DB-backed: only `requireUser`, the cookie and the request headers are doubled, so the REAL requireSuperadmin reads a REAL users row
// and the REAL usecase writes through a miniature Stripe. Real Postgres required; skipped without DATABASE_URL.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { User } from "@/lib/types";

// The entitlement/slug caches would otherwise answer a stale org row between
// tests in this file; every read here must see the row it just wrote.
vi.mock("@/lib/cache", () => ({
  cacheEnabled: () => false,
  cacheGet: async () => null,
  cacheSet: async () => {},
  cacheDel: async () => {},
  cacheDelPattern: async () => {},
  incrWindow: async () => ({ count: 1, ttlMs: 60_000 }),
}));

/** The plan item's billing period start (unix seconds): a staff raise records what it charged against it. */
const PERIOD = 1_798_761_600; // 2027-01-01T00:00:00Z

/** A miniature Stripe: one item list per subscription id, mutated in place, so "what is group A billed for now" is a real
 *  observation rather than a spy argument. `calls` counts every request, so "Stripe is never called" is one number. */
const stripeState = vi.hoisted(() => {
  const subs = new Map<
    string,
    {
      id: string;
      items: { id: string; quantity: number; price: { id: string; lookup_key: string | null }; metadata: Record<string, string> }[];
    }
  >();
  return { subs, calls: 0 };
});
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({
    subscriptions: {
      retrieve: async (id: string) => {
        stripeState.calls += 1;
        const sub = stripeState.subs.get(id);
        if (!sub) throw new Error(`test stripe: no subscription ${id}`);
        // Every live subscription carries its PLAN item, whose cadence picks the rider SKU and whose period a
        // charge is recorded against. Served on read, not stored, so the item list below stays "what extra-org places it bills".
        const planItem = {
          id: `si_plan_${sub.id}`,
          quantity: 1,
          metadata: {},
          current_period_start: PERIOD,
          price: {
            id: "price_plan_monthly",
            lookup_key: "seazn_pro_monthly",
            billing_scheme: "tiered",
            recurring: { interval: "month", interval_count: 1 },
          },
        };
        return { id: sub.id, currency: "usd", status: "active", items: { data: [planItem, ...sub.items] } };
      },
      update: async () => {
        stripeState.calls += 1;
        throw new Error("test stripe: no plan item move is expected here");
      },
    },
    subscriptionItems: {
      update: async (itemId: string, params: { quantity?: number }) => {
        stripeState.calls += 1;
        for (const sub of stripeState.subs.values()) {
          const item = sub.items.find((i) => i.id === itemId);
          if (item && params.quantity !== undefined) item.quantity = params.quantity;
        }
        return { id: itemId };
      },
      create: async (params: { subscription: string; quantity: number; metadata?: Record<string, string> }) => {
        stripeState.calls += 1;
        const sub = stripeState.subs.get(params.subscription);
        if (!sub) throw new Error(`test stripe: no subscription ${params.subscription}`);
        const id = `si_${randomUUID().slice(0, 8)}`;
        sub.items.push({
          id,
          quantity: params.quantity,
          price: { id: "price_org_addon_test", lookup_key: ORG_ADDON_LOOKUP_KEY },
          metadata: params.metadata ?? {},
        });
        return { id };
      },
      del: async (itemId: string) => {
        stripeState.calls += 1;
        for (const sub of stripeState.subs.values()) {
          const at = sub.items.findIndex((i) => i.id === itemId);
          if (at >= 0) sub.items.splice(at, 1);
        }
        return { id: itemId, deleted: true };
      },
    },
    prices: {
      list: async () => {
        stripeState.calls += 1;
        return { data: [{ id: "price_org_addon_test" }] };
      },
    },
  }),
}));

/** The session. `cookieOrgId` IS the `seazn_org` cookie — the value that lags the URL — and `userId` the signed-in caller ("" is
 *  nobody signed in). */
const authState = vi.hoisted(() => ({ userId: "", cookieOrgId: null as string | null }));
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  const { AuthError } = await import("@/lib/errors");
  const me = async () => {
    if (!authState.userId) throw new AuthError("Not signed in");
    return { id: authState.userId } as unknown as User;
  };
  return { ...actual, requireUser: me, getCurrentUser: me, getActiveOrgId: async () => authState.cookieOrgId };
});

/** The request's own headers. `orgScope` is what the page the caller is looking at puts on the request. */
const headerState = vi.hoisted(() => ({ orgScope: null as string | null }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(headerState.orgScope ? { "x-seazn-org": headerState.orgScope } : {}),
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
}));

/** The usecase, observed but REAL: every call passes straight through, so a test can say both "it was reached, with these
 *  arguments" and "the money landed on this bill". */
vi.mock("@/server/usecases/extra-orgs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/usecases/extra-orgs")>();
  return { ...actual, staffSetExtraOrgPlaces: vi.fn(actual.staffSetExtraOrgPlaces) };
});

import { sql } from "@/lib/db";
import { createOrgForUser } from "@/lib/auth";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { orgAddonForPlan } from "@/lib/org-addons";
import { staffSetExtraOrgPlaces } from "@/server/usecases/extra-orgs";
import { POST } from "@/app/api/billing/extra-orgs/route";

const ORG_ADDON_LOOKUP_KEY = orgAddonForPlan("pro", "month")?.lookupKey ?? "extra_org_pro";
const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);
const REASON = "Agreed on a call: one more club this season";
const reached = () => vi.mocked(staffSetExtraOrgPlaces);

/** A users row: `role` null is a customer (the payer here), otherwise a staff member of that role. */
async function makeUser(role: "support" | "superadmin" | null = null): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified, is_staff, staff_role)
    values (${`group-scope-${uniq()}@test.local`}, 'Group Scope User', true, ${role !== null}, ${role}) returning id`;
  return row!.id;
}

/** A billed Pro group of one org, paid for by `payerId`, holding `riders` extra-organisation places in Stripe. Returns everything a
 *  caller needs to point a request at it. */
async function makeBilledGroup(
  payerId: string,
  riders: number,
): Promise<{ orgId: string; orgSlug: string; groupId: string; stripeSubId: string }> {
  const org = await createOrgForUser(payerId, `Group Scope ${uniq()}`, { source: "manual" });
  const groupId = await setOrgPlan(org.id, "pro");
  const stripeSubId = `sub_${uniq()}`;
  await sql`
    update subscriptions
       set stripe_subscription_id = ${stripeSubId}, owner_user_id = ${payerId}, status = 'active'
     where id = ${groupId}`;
  stripeState.subs.set(stripeSubId, {
    id: stripeSubId,
    items:
      riders > 0
        ? [
            {
              id: `si_${uniq()}`,
              quantity: riders,
              price: { id: "price_org_addon_test", lookup_key: ORG_ADDON_LOOKUP_KEY },
              metadata: { feature_key: "orgs.max_owned" },
            },
          ]
        : [],
  });
  const [row] = await sql<{ slug: string }[]>`select slug from organizations where id = ${org.id}`;
  return { orgId: org.id, orgSlug: row!.slug, groupId, stripeSubId };
}

/** Extra-org places Stripe is billing this subscription for. */
function ridersOn(stripeSubId: string): number {
  const sub = stripeState.subs.get(stripeSubId);
  return (sub?.items ?? []).reduce((n, i) => n + i.quantity, 0);
}

function rawPost(body: string): Promise<Response> {
  return POST(
    new Request("http://test.local/api/billing/extra-orgs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    }),
  );
}
const postPlaces = (body: unknown) => rawPost(JSON.stringify(body));

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

// Fixtures are left in place, as every other DB-backed suite here does: the rows are unique per run and the test database is
// throwaway.
describe.skipIf(!HAS_DB)("POST /api/billing/extra-orgs — staff only", () => {
  beforeEach(() => {
    stripeState.subs.clear();
    stripeState.calls = 0;
    authState.userId = "";
    authState.cookieOrgId = null;
    headerState.orgScope = null;
    reached().mockClear();
  });

  it("a payer (not staff) gets 401 and Stripe is never called", async () => {
    const payer = await makeUser();
    const a = await makeBilledGroup(payer, 0);
    authState.userId = payer;
    authState.cookieOrgId = a.orgId;
    headerState.orgScope = a.orgSlug;

    const res = await postPlaces({ count: 1, reason: REASON });

    expect(res.status).toBe(401);
    expect(reached()).not.toHaveBeenCalled();
    expect(stripeState.calls).toBe(0);
    expect(ridersOn(a.stripeSubId)).toBe(0);
  });

  it("superadmin with a reason reaches staffSetExtraOrgPlaces for the active organisation, and the places land on its bill", async () => {
    const payer = await makeUser();
    const staff = await makeUser("superadmin");
    const a = await makeBilledGroup(payer, 0);
    authState.userId = staff;
    authState.cookieOrgId = a.orgId;

    const res = await postPlaces({ count: 1, reason: `  ${REASON}  ` });

    expect(res.status).toBe(200);
    expect(reached()).toHaveBeenCalledTimes(1);
    expect(reached()).toHaveBeenCalledWith({ staffUserId: staff, orgId: a.orgId, count: 1, reason: REASON });
    expect(ridersOn(a.stripeSubId)).toBe(1);
    const body = (await res.json()) as { ok: boolean; data: { previous: number; extraOrgs: number } };
    expect(body).toMatchObject({ ok: true, data: { previous: 0, extraOrgs: 1 } });
    // The staff path's record: one audit row, by this staff member.
    const audits = await sql<{ actor_id: string }[]>`
      select actor_id from staff_audit_log where action = 'extra_org_places_set' and target_id = ${a.orgId}`;
    expect(audits.map((r) => r.actor_id)).toEqual([staff]);
  });

  it("a support staff member (not superadmin) gets 401, and so does nobody signed in — Stripe never called", async () => {
    const payer = await makeUser();
    const a = await makeBilledGroup(payer, 0);
    authState.cookieOrgId = a.orgId;

    authState.userId = await makeUser("support");
    expect((await postPlaces({ count: 1, reason: REASON })).status).toBe(401);
    authState.userId = "";
    expect((await postPlaces({ count: 1, reason: REASON })).status).toBe(401);

    expect(reached()).not.toHaveBeenCalled();
    expect(stripeState.calls).toBe(0);
  });

  it("a payer's junk body is still 401: the gate runs before the body is read", async () => {
    authState.userId = await makeUser();
    expect((await rawPost('{"count": 1')).status).toBe(401);
    expect(reached()).not.toHaveBeenCalled();
  });

  it("answers 422, never 400 or 500, for a body it cannot take — the usecase is never reached", async () => {
    const payer = await makeUser();
    const a = await makeBilledGroup(payer, 0);
    authState.userId = await makeUser("superadmin");
    authState.cookieOrgId = a.orgId;

    const bodies = [
      '{"count": 1', // truncated JSON
      "not json",
      "",
      JSON.stringify({ count: 1 }), // no reason
      JSON.stringify({ count: 1, reason: "no" }), // a reason too short to say anything
      JSON.stringify({ count: "three", reason: REASON }),
      JSON.stringify({ count: 1, reason: REASON, orgId: "sneaky" }), // unknown field (strict)
    ];
    const statuses: number[] = [];
    for (const b of bodies) statuses.push((await rawPost(b)).status);

    expect(statuses).toEqual(bodies.map(() => 422));
    expect(reached()).not.toHaveBeenCalled();
    expect(stripeState.calls).toBe(0);
  });

  it("acts on the organisation the REQUEST names while the cookie still names another (v17 gap #334)", async () => {
    const payer = await makeUser();
    // The bill the cookie still names: three places it is standing on and paying for.
    const a = await makeBilledGroup(payer, 3);
    // The organisation the page is about. No places yet.
    const b = await makeBilledGroup(payer, 0);
    authState.userId = await makeUser("superadmin");
    authState.cookieOrgId = a.orgId;
    headerState.orgScope = b.orgSlug;

    const res = await postPlaces({ count: 1, reason: REASON });

    expect(res.status).toBe(200);
    // THE MONEY, asserted FIRST: A never asked for anything.
    expect(ridersOn(a.stripeSubId)).toBe(3);
    expect(ridersOn(b.stripeSubId)).toBe(1);
    expect(reached()).toHaveBeenCalledWith(expect.objectContaining({ orgId: b.orgId }));
  });

  it("still uses the cookie when the request names no organisation", async () => {
    const payer = await makeUser();
    const a = await makeBilledGroup(payer, 0);
    authState.userId = await makeUser("superadmin");
    authState.cookieOrgId = a.orgId;

    const res = await postPlaces({ count: 2, reason: REASON });

    expect(res.status).toBe(200);
    expect(ridersOn(a.stripeSubId)).toBe(2);
  });

  it("answers 400 for a request naming an organisation that does not exist, or naming none with no cookie", async () => {
    const payer = await makeUser();
    const a = await makeBilledGroup(payer, 3);
    authState.userId = await makeUser("superadmin");

    authState.cookieOrgId = a.orgId;
    headerState.orgScope = "no-such-organisation-slug";
    // Never a silent fall back to the cookie: that is the bug #334 closed.
    expect((await postPlaces({ count: 1, reason: REASON })).status).toBe(400);

    authState.cookieOrgId = null;
    headerState.orgScope = null;
    expect((await postPlaces({ count: 1, reason: REASON })).status).toBe(400);

    expect(reached()).not.toHaveBeenCalled();
    expect(ridersOn(a.stripeSubId)).toBe(3);
  });
});
