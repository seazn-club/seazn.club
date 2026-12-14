// GET /api/billing/sale-percents?org=<slug> (billing redesign PR 6, Task 5): the sale terms the competition paywalls quote, read PER REQUEST.
//
// The organisation comes from the URL slug with the viewer's membership checked, NEVER from the active-organisation cookie: `/o/[orgSlug]`
// does not set that cookie, so a member of two organisations would be quoted the OTHER one's terms. The seam is driven end to end, never a
// fixture on both ends: the switches are turned on with the REAL `setDiscount` (a fake Stripe mints the coupons), the two organisations are
// real rows with real memberships and real billing groups, `getOrgRole` is the real one, and the route is the PRODUCTION handler.
//
// Real Postgres required; skipped without DATABASE_URL. Sport: not applicable. A plan price has no sport input.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { fakeProductFor, lockDiscountRows } from "@/lib/__tests__/_discount-test-kit";

const h = vi.hoisted(() => ({
  /** The signed-in viewer, or null for a signed-out request. */
  user: null as { id: string } | null,
  /** The organisation the active-organisation cookie names (the OTHER one in the R9 case). */
  cookieOrgId: null as string | null,
  /** How many times anything asked for the cookie: the route must never. */
  cookieReads: 0,
  stripe: {} as unknown,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => ({ get: () => null }),
}));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getCurrentUser: async () => h.user,
  getActiveOrgId: async () => {
    h.cookieReads++;
    return h.cookieOrgId;
  },
}));
vi.mock("@/lib/stripe", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/stripe")>()), getStripe: () => h.stripe }));

import { sql } from "@/lib/db";
import { setDiscount } from "@/lib/discount-settings";
import { invalidateSlugCache } from "@/server/slug-resolve";
import { GET } from "../route";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);
let staffId = "";
let releaseLock: () => Promise<void>;
const orgs: { orgId: string; subscriptionId: string }[] = [];
const users: string[] = [];

const newUser = async () => {
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified) values (${`salepct-${uniq()}@test.local`}, 'Sale Pct', true) returning id`;
  users.push(id);
  return id;
};

/** An organisation with its own billing group. `hadPro` stamps the column the checkout's predicate reads, so the group is NOT eligible. */
async function seedOrg(opts: { hadPro?: boolean; plan?: string; memberId?: string } = {}) {
  const s = uniq();
  const slug = `sale-pct-org-${s}`;
  const [{ id: orgId }] = await sql<{ id: string }[]>`insert into organizations (name, slug) values (${`Sale Pct ${s}`}, ${slug}) returning id`;
  const [{ id: subscriptionId }] = await sql<{ id: string }[]>`
    with _sub as (
      insert into subscriptions (owner_user_id, plan_key, status, currency, trial_used_at)
      values (${staffId}, ${opts.plan ?? "community"}, 'active', 'usd', ${opts.hadPro ? "2026-11-02T10:00:00Z" : null}) returning id)
    update organizations set subscription_id = (select id from _sub) where id = ${orgId}
    returning subscription_id as id`;
  if (opts.memberId) await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${opts.memberId}, 'owner')`;
  await invalidateSlugCache("org", null, slug);
  orgs.push({ orgId, subscriptionId });
  return { orgId, slug };
}

const ask = async (org?: string) => {
  const res = await GET(new Request(`http://localhost/api/billing/sale-percents${org === undefined ? "" : `?org=${encodeURIComponent(org)}`}`));
  return { status: res.status, body: (await res.json()) as { ok: boolean; data?: Record<string, number | null>; error?: string }, headers: res.headers };
};
const turn = (product: "pro" | "event_pass", on: boolean, percent: number, months?: number) =>
  setDiscount({ product, on, percent, ...(months === undefined ? {} : { months }), actorId: staffId });

beforeAll(async () => {
  if (!HAS_DB) return;
  releaseLock = await lockDiscountRows();
  staffId = await newUser();
});
afterAll(async () => {
  if (!HAS_DB) return;
  await sql`delete from platform_settings where key like 'discount.%'`;
  for (const o of orgs) {
    await sql`delete from org_members where org_id = ${o.orgId}`;
    await sql`update organizations set subscription_id = null where id = ${o.orgId}`;
    await sql`delete from subscriptions where id = ${o.subscriptionId}`;
    await sql`delete from organizations where id = ${o.orgId}`;
  }
  // Users are not deleted: `setDiscount` stamps the staff user on a staff_audit_log row, an insert-only hash chain.
  await releaseLock();
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});
beforeEach(async () => {
  h.user = null;
  h.cookieOrgId = null;
  h.cookieReads = 0;
  h.stripe = {
    prices: {
      list: async (q: { lookup_keys: string[] }) => ({
        data: q.lookup_keys.map((k) => ({ id: `price_${k}`, lookup_key: k, product: fakeProductFor(k) })),
      }),
    },
    coupons: { create: async () => ({ id: `co_${uniq()}` }), update: async () => ({}), del: async () => ({}) },
  };
  // A clean slate: no `discount.*` row (an OFF switch is the absence of one; `setDiscount` refuses to turn off what is already off).
  if (HAS_DB) await sql`delete from platform_settings where key like 'discount.%'`;
});

describe.skipIf(!HAS_DB)("GET /api/billing/sale-percents", () => {
  it("a member of two organisations whose cookie names the OTHER one gets THIS slug's terms: the cookie is never read", async () => {
    await turn("pro", true, 50, 3);
    await turn("event_pass", true, 35);
    const viewer = await newUser();
    // This organisation's group never had Pro (eligible); the other one's has (not eligible), so a route that read the cookie answers null.
    const here = await seedOrg({ memberId: viewer });
    const other = await seedOrg({ memberId: viewer, hadPro: true });
    h.user = { id: viewer };
    h.cookieOrgId = other.orgId;
    const r = await ask(here.slug);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, data: { pro_percent: 50, pro_months: 3, pass_percent: 35 } });
    // The control, in the same session: the other slug really is an organisation with no Pro sale, so the two answers differ.
    expect((await ask(other.slug)).body.data).toEqual({ pro_percent: null, pro_months: null, pass_percent: 35 });
    expect(h.cookieReads, "nothing asked for the active-organisation cookie").toBe(0);
  });

  it("signed out is 401, no org is 400, an unknown slug is 404", async () => {
    const viewer = await newUser();
    const org = await seedOrg({ memberId: viewer });
    expect((await ask(org.slug)).status, "signed out").toBe(401);
    h.user = { id: viewer };
    expect((await ask()).status, "no org").toBe(400);
    expect((await ask(`nope-${uniq()}`)).status, "unknown slug").toBe(404);
    expect((await ask(org.slug)).status, "the control: the same viewer and slug are fine").toBe(200);
  });

  it("a signed-in viewer who is not a member gets no Pro terms (the pass percent is public)", async () => {
    await turn("pro", true, 50, 3);
    await turn("event_pass", true, 35);
    const org = await seedOrg();
    h.user = { id: await newUser() };
    expect((await ask(org.slug)).body.data).toEqual({ pro_percent: null, pro_months: null, pass_percent: 35 });
  });

  it("an organisation on a paid plan is shown no Pro sale: the Go Pro button is not drawn for it", async () => {
    await turn("pro", true, 50, 3);
    const viewer = await newUser();
    const org = await seedOrg({ memberId: viewer, plan: "pro" });
    h.user = { id: viewer };
    expect((await ask(org.slug)).body.data).toEqual({ pro_percent: null, pro_months: null, pass_percent: null });
  });

  it("the sequence: the answer follows the switches each time it is asked, and is never kept between requests", async () => {
    const viewer = await newUser();
    const org = await seedOrg({ memberId: viewer });
    h.user = { id: viewer };
    expect((await ask(org.slug)).body.data, "both off").toEqual({ pro_percent: null, pro_months: null, pass_percent: null });
    await turn("pro", true, 50, 3);
    await turn("event_pass", true, 35);
    expect((await ask(org.slug)).body.data, "both on").toEqual({ pro_percent: 50, pro_months: 3, pass_percent: 35 });
    await turn("pro", false, 50);
    expect((await ask(org.slug)).body.data, "Pro off again").toEqual({ pro_percent: null, pro_months: null, pass_percent: 35 });
  });

  it("is never stored by a shared cache: the terms are per viewer", async () => {
    const viewer = await newUser();
    const org = await seedOrg({ memberId: viewer });
    h.user = { id: viewer };
    expect((await ask(org.slug)).headers.get("cache-control")).toMatch(/no-store/);
  });
});
