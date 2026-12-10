// POST /api/billing/checkout: the Pro checkout is the same for an organisation that holds an Event Pass and for one that does not.
//
// Owner ruling 2026-12-10: a pass holder starts the Pro trial like anyone else. The rule that made a holder add a card up front (v3/07,
// D13) existed because a pass used to be credited toward Pro, and that credit went with task C5. So nothing about a pass reaches the
// session any more: not the price (a pass does not count toward Pro: design 2026-12-06, Q1), not a discount, not the card collection.
//
// Real Postgres, the PRODUCTION route. Only who is signed in, the currency choice and Stripe are doubled; Stripe is the fake the other
// checkout doors use (`../../__tests__/_fake-stripe-checkout.ts`), which records every session the route opens. The holder is a real
// organisation with a real `competition_passes` row, so the test does not depend on how a build of the route would ask for it. What
// `buildEmbeddedCheckoutParams` does with a given trial is lib/__tests__/billing-checkout.test.ts.
//
// Skipped without DATABASE_URL. Sport: not applicable. Billing does not vary by sport.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { fakeCheckoutStripe } from "../../__tests__/_fake-stripe-checkout";

const h = vi.hoisted(() => ({
  billing: { orgId: "", subscriptionId: "" },
  user: { id: "", email: "buyer@test.local", display_name: "Buyer", avatar_url: null, timezone: null, locale: null } as {
    id: string; email: string; display_name: string; avatar_url: null; timezone: null; locale: null;
  },
  stripe: {} as unknown,
}));

vi.mock("@/lib/stripe", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/stripe")>()), getStripe: () => h.stripe }));
vi.mock("@/lib/auth", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/auth")>()), requireUser: vi.fn(async () => h.user) }));
vi.mock("@/server/usecases/billing-manage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/usecases/billing-manage")>()),
  requireBillingOwner: vi.fn(async () => ({ orgId: h.billing.orgId, subscriptionId: h.billing.subscriptionId })),
}));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: vi.fn(async () => "gbp") }));

import { sql } from "@/lib/db";
import { POST } from "../route";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);
const PRICES = { monthly: `price_test_pro_monthly_${uniq()}`, annual: `price_test_pro_annual_${uniq()}` } as const;
const COLUMN = { monthly: "stripe_price_id_monthly", annual: "stripe_price_id_annual" } as const;

type Org = { orgId: string; subscriptionId: string };
let holder: Org;
let plain: Org;
let userId = "";
const priorPrices: { col: (typeof COLUMN)[keyof typeof COLUMN]; prior: string | null }[] = [];

async function seedOrg(label: string, withPass: boolean): Promise<Org> {
  const s = uniq();
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${`${label} ${s}`}, ${`${label.toLowerCase()}-${s}`}) returning id`;
  const [{ id: subscriptionId }] = await sql<{ id: string }[]>`
    with _sub as (
      insert into subscriptions (owner_user_id, plan_key, status, currency)
      values (${userId}, 'community', 'active', 'gbp') returning id)
    update organizations set subscription_id = (select id from _sub) where id = ${orgId}
    returning subscription_id as id`;
  if (withPass) {
    const [{ id: compId }] = await sql<{ id: string }[]>`
      insert into competitions (org_id, name, slug) values (${orgId}, ${`Pass Cup ${s}`}, ${`pass-cup-${s}`}) returning id`;
    await sql`insert into competition_passes (competition_id, org_id) values (${compId}, ${orgId})`;
  }
  return { orgId, subscriptionId };
}

beforeAll(async () => {
  if (!HAS_DB) return;
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified) values (${`route-${uniq()}@test.local`}, 'Route Buyer', true) returning id`;
  userId = id;
  h.user.id = id;
  // The Pro price ids the route reads are the database's; a test database has none, so set them for this run and put them back.
  for (const interval of ["monthly", "annual"] as const) {
    const col = COLUMN[interval];
    const [row] = await sql<{ v: string | null }[]>`select ${sql(col)} as v from plans where key = 'pro'`;
    priorPrices.push({ col, prior: row?.v ?? null });
    await sql`update plans set ${sql(col)} = ${PRICES[interval]} where key = 'pro'`;
  }
  holder = await seedOrg("Holder", true);
  plain = await seedOrg("Plain", false);
});
afterAll(async () => {
  if (!HAS_DB) return;
  for (const p of priorPrices) await sql`update plans set ${sql(p.col)} = ${p.prior} where key = 'pro'`;
  for (const o of [holder, plain]) {
    await sql`delete from competition_passes where org_id = ${o.orgId}`;
    await sql`delete from competitions where org_id = ${o.orgId}`;
    await sql`update organizations set subscription_id = null where id = ${o.orgId}`;
    await sql`delete from subscriptions where id = ${o.subscriptionId}`;
    await sql`delete from organizations where id = ${o.orgId}`;
  }
  await sql`delete from users where id = ${userId}`;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

let fake: ReturnType<typeof fakeCheckoutStripe>;
beforeEach(() => {
  fake = fakeCheckoutStripe();
  h.stripe = fake.stripe;
});

/** What the route handed Stripe for `org` and `interval`: the one session it opened. */
async function sessionFor(org: Org, interval: "monthly" | "annual") {
  h.billing = org;
  fake.state.opened.length = 0;
  const res = await POST(
    new Request("http://test/api/billing/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ plan_key: "pro", interval }),
    }),
  );
  expect(res.status, `premise: the route opened a session for ${interval}`).toBe(200);
  expect(fake.state.opened, "exactly one session").toHaveLength(1);
  return fake.state.opened[0]!.params;
}

/** The parts of a session that belong to the organisation it was opened for (its id, its group, where it returns to). */
function withoutTheOrg(params: object) {
  const { metadata: _m, return_url: _r, subscription_data, ...rest } = params as Record<string, unknown> & {
    subscription_data: Record<string, unknown>;
  };
  const { metadata: _sm, ...sub } = subscription_data;
  return { ...rest, subscription_data: sub };
}

describe.skipIf(!HAS_DB)("POST /api/billing/checkout: a pass holder starts the Pro trial like anyone else", () => {
  it("anti-vacuity: the two organisations really differ in the one way that matters (one holds a pass, one does not)", async () => {
    const rows = await sql<{ org_id: string }[]>`
      select org_id from competition_passes where org_id in ${sql([holder.orgId, plain.orgId])}`;
    expect(rows.map((r) => r.org_id)).toEqual([holder.orgId]);
  });

  for (const interval of ["monthly", "annual"] as const) {
    it(`${interval}: the holder's session is the same session an organisation without a pass gets`, async () => {
      const forHolder = await sessionFor(holder, interval);
      const forPlain = await sessionFor(plain, interval);
      expect(withoutTheOrg(forHolder)).toEqual(withoutTheOrg(forPlain));
    });

    it(`${interval}: it is the no-card 14-day trial at Pro's own price, with no discount`, async () => {
      for (const [label, org] of [["holder", holder], ["no pass", plain]] as const) {
        const params = await sessionFor(org, interval);
        expect(params.payment_method_collection, `${label}: no card asked for during the trial`).toBe("if_required");
        expect(params.subscription_data?.trial_period_days, label).toBe(14);
        expect(params.subscription_data?.trial_settings, label).toEqual({ end_behavior: { missing_payment_method: "cancel" } });
        expect(params.line_items, label).toEqual([{ price: PRICES[interval], quantity: 1 }]);
        expect(params.discounts, label).toBeUndefined();
        expect(params.subscription_data?.discounts, label).toBeUndefined();
        expect(params.allow_promotion_codes, label).toBe(true);
      }
    });
  }

  it("every other card rule is as it was: an organisation that has already had its trial pays from day one, holder or not", async () => {
    for (const [label, org] of [["holder", holder], ["no pass", plain]] as const) {
      await sql`update subscriptions set trial_used_at = now() where id = ${org.subscriptionId}`;
      try {
        const params = await sessionFor(org, "monthly");
        expect("payment_method_collection" in params, `${label}: a card is collected`).toBe(false);
        expect(params.subscription_data?.trial_period_days, `${label}: and there is no trial`).toBeUndefined();
      } finally {
        await sql`update subscriptions set trial_used_at = null where id = ${org.subscriptionId}`;
      }
    }
  });
});
