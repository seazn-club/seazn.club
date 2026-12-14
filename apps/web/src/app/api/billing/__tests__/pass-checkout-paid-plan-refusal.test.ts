// A paid organisation is refused a pass that would lift NOTHING for it (pass-checkout/route.ts: `isPaidPlan(planKey) && !passExceedsPlan`).
//
// The refusal is a composition of two answers: "is the org's RESOLVED plan paid" (`orgPlanKey` -> `isPaidPlan`) and "does the rung add
// anything over that plan" (`passExceedsPlan`, the catalogue's own comparison). Since the Enterprise tier left (plan limits PR 5, E3a) no
// plan the product holds is both paid and a superset of the pass, so no organisation reaches the refusal with the catalogue as it is: the
// test that used to reach it through Enterprise was deleted, and nothing else was left standing on the branch. This pins the composition
// itself, with the comparison forced to each answer through the REAL route (real organisations, real resolver, real competitions):
//
//   paid plan,      the pass adds nothing -> refused, with the status and sentence the buyer is shown, no Stripe session
//   paid plan,      the pass adds something -> proceeds (the live catalogue's own answer, read as the premise, not typed)
//   Community plan, the pass adds nothing -> proceeds: the refusal is for a PAID plan, never for "nothing added" alone
//
// Only the identity seams (who is signed in) and Stripe are doubled, as in on-sale-doors.test.ts; Stripe is a fake shaped like the SDK so
// a sale that opens a session is counted, never guessed at.
//
// single-sport: the refusal reads the plan and the rung, never a sport.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";

const h = vi.hoisted(() => ({
  activeOrgId: null as string | null,
  user: { id: "", email: "buyer@test.local", display_name: "Buyer", avatar_url: null, timezone: null, locale: null } as {
    id: string; email: string; display_name: string; avatar_url: null; timezone: null; locale: null;
  },
  create: vi.fn(),
  priceRetrieve: vi.fn(),
}));

vi.mock("@/lib/stripe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/stripe")>()),
  getStripe: () => ({
    checkout: { sessions: { create: h.create } },
    prices: { retrieve: h.priceRetrieve },
    paymentMethods: { list: vi.fn().mockResolvedValue({ data: [] }) },
  }),
}));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  requireUser: vi.fn(async () => h.user),
  getActiveOrgId: vi.fn(async () => h.activeOrgId),
  requireOrgRole: vi.fn(async () => ({ user: h.user, role: "owner" as const })),
}));
// The pass's one-time price id is a GLOBAL row (`plans`), which sibling suites (on-sale-doors, checkout-customer-wiring) write and restore
// while they run beside this file: writing it here would race them (a 503 "Billing is not yet configured" for whichever restored last). So
// that ONE read is answered here, and every other query is the real database's. The refusal under test never reads it; the cases that
// proceed only need the sale to get past it.
vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  const sql = new Proxy(actual.sql, {
    apply(target, thisArg, args: unknown[]) {
      const strings = args[0];
      if (Array.isArray(strings) && strings.join("?").includes("stripe_price_id_onetime as price_id")) {
        return Promise.resolve([{ price_id: "price_test_pass" }]);
      }
      return Reflect.apply(target, thisArg, args);
    },
  });
  return { ...actual, sql };
});
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: vi.fn(async () => "usd") }));
// The comparison, forced per case and the REAL one otherwise (the wrapper delegates), so "proceeds" can be the catalogue's own answer.
vi.mock("@/lib/pass-vs-plan", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pass-vs-plan")>();
  return { ...actual, passExceedsPlan: vi.fn(actual.passExceedsPlan) };
});

import { sql } from "@/lib/db";
import { passExceedsPlan } from "@/lib/pass-vs-plan";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { retrieveInSyncPassPrice } from "@/lib/__tests__/_pass-price-fixture";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { POST as passCheckout } from "../pass-checkout/route";

const HAS_DB = !!process.env.DATABASE_URL;
const REFUSAL = "Your plan already includes everything this Event Pass adds.";

beforeAll(async () => {
  if (!HAS_DB) return;
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`pass-paid-${randomUUID().slice(0, 8)}@test.local`}, 'Pass Paid Buyer', true) returning id`;
  h.user.id = id;
});
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

beforeEach(() => {
  h.create.mockReset().mockImplementation(async (params: Stripe.Checkout.SessionCreateParams) => ({
    id: `cs_${randomUUID().slice(0, 12)}`, client_secret: "cs_secret", metadata: params.metadata,
  }));
  h.priceRetrieve.mockReset().mockImplementation(retrieveInSyncPassPrice);
  vi.mocked(passExceedsPlan).mockClear();
});
afterEach(async () => {
  // Back to the real comparison for whatever runs next in this file.
  const real = (await vi.importActual<typeof import("@/lib/pass-vs-plan")>("@/lib/pass-vs-plan")).passExceedsPlan;
  vi.mocked(passExceedsPlan).mockImplementation(real);
});

/** An organisation on `plan` with one fresh competition (one pass per competition for ever, so each case gets its own). */
async function orgOn(plan: "community" | "pro"): Promise<{ orgId: string; compId: string }> {
  const { auth } = await seedOrg(plan);
  if (plan === "pro") await setOrgPlan(auth.orgId, "pro");
  await invalidateOrgEntitlements(auth.orgId);
  const s = randomUUID().slice(0, 8);
  const [{ id: compId }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug) values (${auth.orgId}, ${"Pass Paid " + s}, ${"pass-paid-" + s}) returning id`;
  return { orgId: auth.orgId, compId };
}

async function buy(org: { orgId: string; compId: string }): Promise<{ status: number; error: string | null; opened: number }> {
  h.activeOrgId = org.orgId;
  const before = h.create.mock.calls.length;
  const res = await passCheckout(
    new Request("http://test/api/billing/pass-checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ competition_id: org.compId, pass_key: "event_pass" }),
    }),
  );
  const body = (await res.json()) as { error?: string };
  return { status: res.status, error: body.error ?? null, opened: h.create.mock.calls.length - before };
}

describe.skipIf(!HAS_DB)("the pass door refuses a paid plan a pass that adds nothing, and only that", () => {
  it("paid plan + the pass adds nothing: 400 with the buyer's sentence and no session; adds something: proceeds; Community + adds nothing: proceeds", async () => {
    const pro = await orgOn("pro");
    const community = await orgOn("community");
    const real = (await vi.importActual<typeof import("@/lib/pass-vs-plan")>("@/lib/pass-vs-plan")).passExceedsPlan;
    let checked = 0;

    // 1. A paid plan and a pass that adds nothing: refused before any Stripe call.
    vi.mocked(passExceedsPlan).mockImplementation(async () => false);
    const refused = await buy(pro);
    expect(refused, "Pro, the pass adds nothing").toEqual({ status: 400, error: REFUSAL, opened: 0 });
    expect(passExceedsPlan, "the comparison was asked, for the pass rung and the RESOLVED plan").toHaveBeenCalledWith("event_pass", "pro");
    checked++;

    // 2. The same org once the comparison is the catalogue's own: the live pass beats Pro (premise, read from the real comparison),
    //    so the sale proceeds and opens exactly one session.
    vi.mocked(passExceedsPlan).mockImplementation(real);
    expect(await real("event_pass", "pro"), "premise: the live pass adds something over Pro").toBe(true);
    const sold = await buy(pro);
    expect(sold, "Pro, the pass adds something").toEqual({ status: 200, error: null, opened: 1 });
    checked++;

    // 3. A Community org is not a paid plan: "adds nothing" alone refuses nothing. (The comparison is forced false again, so the only
    //    thing standing between this call and the refusal is the plan being paid.)
    vi.mocked(passExceedsPlan).mockImplementation(async () => false);
    const free = await buy(community);
    expect(free, "Community, the pass adds nothing").toEqual({ status: 200, error: null, opened: 1 });
    checked++;

    console.info(`pass door, paid plan x adds nothing: ${checked} cases checked`);
    expect(checked).toBe(3);
  }, 60_000);
});
