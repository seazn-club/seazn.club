// The five checkouts pass what a reused customer already has on file to Stripe, and their idempotency keys follow what they send.
//
// Review of b7eaca0a1e: no test drove the five call sites, so deleting `customerFacts: await customerForCheckout(...)` from every route
// left 294 tests green while paying wiped a saved street address again; and the pass and size-pack keys did not follow the parameters,
// which now vary with the customer, so a payer whose name changed between two taps got a raw 500 (`StripeIdempotencyError`).
//
// Every door below is the PRODUCTION route (or its usecase), against real Postgres. Only the identity seams (who is signed in) and Stripe
// are doubled. Stripe is a stateful fake at the SDK boundary (`_fake-stripe-checkout.ts`) that models what the sandbox answered: a reused
// idempotency key with the same parameters returns the first session, with different parameters it is refused. The expected `customer_update`
// and tax-ID setting come from the table of what Stripe was MEASURED to accept (`_measured-customer-update.ts`), never from the code under test.
// Skipped without DATABASE_URL. Sport: not applicable. Billing does not vary by sport.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { fakeCheckoutStripe } from "./_fake-stripe-checkout";
import { MEASURED_CUSTOMER_UPDATE } from "@/lib/__tests__/_measured-customer-update";

const h = vi.hoisted(() => ({
  activeOrgId: null as string | null,
  billing: { orgId: "", subscriptionId: "" },
  user: { id: "", email: "buyer@test.local", display_name: "Buyer", avatar_url: null, timezone: null, locale: null } as {
    id: string; email: string; display_name: string; avatar_url: null; timezone: null; locale: null;
  },
  stripe: {} as unknown,
}));

vi.mock("@/lib/stripe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/stripe")>()),
  getStripe: () => h.stripe,
}));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  requireUser: vi.fn(async () => h.user),
  getActiveOrgId: vi.fn(async () => h.activeOrgId),
  requireOrgRole: vi.fn(async () => ({ user: h.user, role: "owner" as const })),
}));
vi.mock("@/server/usecases/billing-manage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/usecases/billing-manage")>()),
  requireBillingOwner: vi.fn(async () => ({ orgId: h.billing.orgId, subscriptionId: h.billing.subscriptionId })),
}));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: vi.fn(async () => "usd") }));
vi.mock("@/lib/sentry", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/sentry")>()), captureError: vi.fn() }));

import { sql } from "@/lib/db";
import { CREDIT_PACKS } from "@/lib/credit-packs";
import { STREAM_CREDIT_PACKS } from "@/lib/stream-credit-packs";
import { listSizePacks } from "@/lib/size-packs";
import { SAVED_CARD_REDISPLAY } from "@/lib/checkout-customer";
import { POST as subscriptionCheckout } from "../checkout/route";
import { POST as passCheckout } from "../pass-checkout/route";
import { POST as creditPackCheckout } from "../credit-pack-checkout/route";
import { POST as relayCheckout } from "../relay-checkout/route";
import { POST as sizePackCheckout } from "../size-pack-checkout/route";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);
const json = (url: string, body: unknown) =>
  new Request(`http://test${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

let fake: ReturnType<typeof fakeCheckoutStripe>;
let orgId = "";
let customerId = "";
const compIds: string[] = [];
let sizePackKey = "";
const priorPrices: { key: string; col: "stripe_price_id_monthly" | "stripe_price_id_onetime"; prior: string | null }[] = [];

/** One comp per call: the pass door refuses a competition that already holds a pass, and these tests never pay. */
async function freshComp(): Promise<string> {
  const [{ id }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug) values (${orgId}, ${"Wire Cup " + uniq()}, ${"wire-cup-" + uniq()}) returning id`;
  compIds.push(id);
  return id;
}

beforeAll(async () => {
  if (!HAS_DB) return;
  const [{ id: userId }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`wire-${uniq()}@test.local`}, 'Wire Buyer', true) returning id`;
  h.user.id = userId;
  customerId = `cus_wire_${uniq()}`;
  const s = uniq();
  const [{ id: org }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${"Wire Org " + s}, ${"wire-org-" + s}) returning id`;
  orgId = org;
  const [{ id: subId }] = await sql<{ id: string }[]>`
    with _seed_sub as (
      insert into subscriptions (owner_user_id, plan_key, status, currency, stripe_customer_id)
      values (${userId}, 'community', 'active', 'usd', ${customerId}) returning id)
    update organizations set subscription_id = (select id from _seed_sub) where id = ${org}
    returning subscription_id as id`;
  h.billing = { orgId: org, subscriptionId: subId };
  // The global `plans` price ids the pass and subscription doors read: set only when missing, and put back.
  for (const [key, col, value] of [
    ["event_pass", "stripe_price_id_onetime", "price_test_pass"],
    ["pro", "stripe_price_id_monthly", "price_test_pro_monthly"],
  ] as const) {
    const [row] = await sql<{ v: string | null }[]>`select ${sql(col)} as v from plans where key = ${key}`;
    if (!row?.v) {
      priorPrices.push({ key, col, prior: row?.v ?? null });
      await sql`update plans set ${sql(col)} = ${value} where key = ${key}`;
    }
  }
  const packs = await listSizePacks({ activeOnly: true });
  sizePackKey = packs[0]?.key ?? "";
});
afterAll(async () => {
  if (!HAS_DB) return;
  for (const p of priorPrices) await sql`update plans set ${sql(p.col)} = ${p.prior} where key = ${p.key}`;
  if (compIds.length) await sql`delete from competitions where id in ${sql(compIds)}`;
  await sql`update organizations set subscription_id = null where id = ${orgId}`;
  await sql`delete from subscriptions where id = ${h.billing.subscriptionId}`;
  await sql`delete from organizations where id = ${orgId}`;
  await sql`delete from users where id = ${h.user.id}`;
});

beforeEach(() => {
  fake = fakeCheckoutStripe();
  h.stripe = fake.stripe;
  h.activeOrgId = orgId;
});
afterEach(() => {
  vi.useRealTimers();
});

type Door = { name: string; open: () => Promise<Response> };
const DOORS = (): Door[] => [
  { name: "subscription", open: async () => subscriptionCheckout(json("/api/billing/checkout", { plan_key: "pro", interval: "monthly" })) },
  { name: "eventPass", open: async () => passCheckout(json("/api/billing/pass-checkout", { competition_id: await freshComp(), pass_key: "event_pass" })) },
  { name: "aiCreditPack", open: async () => creditPackCheckout(json("/api/billing/credit-pack-checkout", { pack_key: Object.keys(CREDIT_PACKS)[0] })) },
  { name: "streamCreditPack", open: async () => relayCheckout(json("/api/billing/relay-checkout", { orgId, pack: STREAM_CREDIT_PACKS[0]!.size, returnTo: "settings" })) },
  { name: "sizePack", open: async () => sizePackCheckout(json("/api/billing/size-pack-checkout", { competitionId: await freshComp(), sizePackKey })) },
];
const customerWith = (facts: { hasStreetAddress: boolean; hasName: boolean }) => ({
  name: facts.hasName ? "Acme Ltd" : null,
  email: "billing@acme.example",
  address: facts.hasStreetAddress ? { line1: "1 High St", country: "GB" } : { line1: null, country: "GB" },
});

describe.skipIf(!HAS_DB)("the five checkouts pass what the customer already has to Stripe", () => {
  it("premise: five doors, and the fixtures can open a session at each (a door that cannot opens nothing and proves nothing)", async () => {
    expect(DOORS().map((d) => d.name)).toEqual(["subscription", "eventPass", "aiCreditPack", "streamCreditPack", "sizePack"]);
    expect(sizePackKey, "an active size pack exists to buy").not.toBe("");
    for (const d of DOORS()) {
      fake.state.customer = customerWith({ hasStreetAddress: true, hasName: true });
      const before = fake.state.opened.length;
      const res = await d.open();
      expect([d.name, res.status], d.name).toEqual([d.name, 200]);
      expect(fake.state.opened.length, d.name).toBe(before + 1);
    }
  });

  it("each door sends exactly what Stripe was measured to accept for what the customer has (street, name), and offers its saved cards", async () => {
    let checked = 0;
    for (const m of MEASURED_CUSTOMER_UPDATE) {
      for (const d of DOORS()) {
        fake.state.customer = customerWith(m.facts);
        const before = fake.state.opened.length;
        const res = await d.open();
        const label = `${d.name} / ${m.after}`;
        expect(res.status, label).toBe(200);
        expect(fake.state.opened.length, `${label}: one session`).toBe(before + 1);
        const p = fake.state.opened.at(-1)!.params;
        expect(p.customer, label).toBe(customerId);
        expect(p.customer_update, label).toEqual(m.update);
        expect(p.tax_id_collection, label).toEqual(m.taxId ? { enabled: true } : undefined);
        expect(p.saved_payment_method_options?.allow_redisplay_filters, label).toEqual([...SAVED_CARD_REDISPLAY]);
        checked++;
      }
    }
    console.info(`checkout wiring: ${checked} checked (${MEASURED_CUSTOMER_UPDATE.length} customers x 5 doors)`);
    expect(checked).toBe(MEASURED_CUSTOMER_UPDATE.length * 5);
  });

  it("a customer that cannot be read for a moment refuses every door with the try-again answer and opens NO session", async () => {
    let checked = 0;
    for (const d of DOORS()) {
      fake.state.customer = customerWith({ hasStreetAddress: true, hasName: true });
      fake.state.customerReadFails = true;
      const before = fake.state.opened.length;
      const res = await d.open();
      const body = (await res.json()) as { code?: string; error?: string };
      expect([d.name, res.status, body.code], d.name).toEqual([d.name, 502, "checkout_unavailable"]);
      expect(fake.state.opened.length, `${d.name}: no session`).toBe(before);
      checked++;
    }
    console.info(`checkout wiring: ${checked} checked (doors refused with the try-again answer when the customer cannot be read)`);
    expect(checked, "anti-vacuity: all five doors").toBe(5);
  });
});

describe.skipIf(!HAS_DB)("idempotency keys follow the parameters (the Event Pass and the size pack)", () => {
  const passTap = (compId: string) => passCheckout(json("/api/billing/pass-checkout", { competition_id: compId, pass_key: "event_pass" }));
  const sizeTap = (compId: string) => sizePackCheckout(json("/api/billing/size-pack-checkout", { competitionId: compId, sizePackKey }));
  const secretOf = async (res: Response) => ((await res.json()) as { data?: { client_secret?: string } }).data?.client_secret;
  // The size pack's key carries a 30-second bucket: pin the clock so two taps can never straddle a boundary.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T10:00:00Z"));
  });

  for (const [name, tap] of [["Event Pass", passTap], ["size pack", sizeTap]] as const) {
    it(`${name}: two quick taps open ONE session (a double tap is never two payments)`, async () => {
      fake.state.customer = customerWith({ hasStreetAddress: true, hasName: true });
      const comp = await freshComp();
      const a = await tap(comp);
      const b = await tap(comp);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(fake.state.requests, "premise: both taps reached Stripe").toBe(2);
      expect(fake.state.opened, "one session opened").toHaveLength(1);
      expect(await secretOf(b), "the second tap got the first session back").toBe(await secretOf(a));
    });

    it(`${name}: a payer whose name or address changed between two taps is NOT turned away with a 500 (the key follows the parameters)`, async () => {
      fake.state.customer = customerWith({ hasStreetAddress: false, hasName: false });
      const comp = await freshComp();
      const a = await tap(comp);
      // Between the taps the payer saved a street and a name on the billing page: the parameters differ, so the key must too.
      fake.state.customer = customerWith({ hasStreetAddress: true, hasName: true });
      const b = await tap(comp);
      expect([a.status, b.status], "neither tap is a StripeIdempotencyError").toEqual([200, 200]);
      expect(fake.state.opened, "the changed request is a new session").toHaveLength(2);
    });
  }

  it("Event Pass: once the pass is bought, a further tap is refused before Stripe and opens nothing (one pass per competition)", async () => {
    fake.state.customer = customerWith({ hasStreetAddress: true, hasName: true });
    const comp = await freshComp();
    expect((await passTap(comp)).status).toBe(200);
    // What the webhook writes when the session is paid.
    await sql`insert into competition_passes (competition_id, org_id, pass_key) values (${comp}, ${orgId}, 'event_pass')`;
    const before = fake.state.requests;
    const again = await passTap(comp);
    expect(again.status).toBe(400);
    expect(fake.state.requests, "nothing reached Stripe").toBe(before);
  });

  it("size pack: a genuine second purchase 30 seconds later is a new session, never blocked by the first", async () => {
    fake.state.customer = customerWith({ hasStreetAddress: true, hasName: true });
    const comp = await freshComp();
    expect((await sizeTap(comp)).status).toBe(200);
    vi.setSystemTime(new Date("2026-12-07T10:00:31Z"));
    expect((await sizeTap(comp)).status).toBe(200);
    expect(fake.state.opened, "two purchases, two sessions").toHaveLength(2);
  });

  it("the Event Pass and the size pack of different competitions never share a key", async () => {
    fake.state.customer = customerWith({ hasStreetAddress: true, hasName: true });
    const [c1, c2] = [await freshComp(), await freshComp()];
    await passTap(c1);
    await passTap(c2);
    await sizeTap(c1);
    await sizeTap(c2);
    const keys = fake.state.opened.map((s) => s.key);
    expect(keys).toHaveLength(4);
    expect(new Set(keys).size, "four distinct keys").toBe(4);
  });
});
