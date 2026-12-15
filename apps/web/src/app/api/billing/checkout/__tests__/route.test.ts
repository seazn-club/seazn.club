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
// The Pro sale (discount switch, Task 4) is the second describe: while the `pro` switch is ON a group that has never had Pro (no
// `trial_used_at`, no Stripe subscription) gets a session carrying the stored coupon and no code box; every other group gets today's
// session. The switch is turned on with the REAL `setDiscount` (a fake Stripe mints `co_pro_<n>`), the group is a real row the PRODUCTION
// route reads, and `discount.pro` is read through the real `activeDiscounts`: eligibility is never handed to the route by the test.
//
// Skipped without DATABASE_URL. Sport: not applicable. Billing does not vary by sport.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { fakeCheckoutStripe } from "../../__tests__/_fake-stripe-checkout";
import { fakeProductFor, lockDiscountRows } from "@/lib/__tests__/_discount-test-kit";

const h = vi.hoisted(() => ({
  billing: { orgId: "", subscriptionId: "" },
  user: { id: "", email: "buyer@test.local", display_name: "Buyer", avatar_url: null, timezone: null, locale: null } as {
    id: string; email: string; display_name: string; avatar_url: null; timezone: null; locale: null;
  },
  stripe: {} as unknown,
  /** Every Checkout Session create the route made, refused ones included, in order. */
  sent: [] as { params: Stripe.Checkout.SessionCreateParams }[],
  /** Coupon ids Stripe no longer has: a session naming one is refused as "No such coupon". */
  dead: new Set<string>(),
  /** While set, the sale setting read throws (a database or cache fault under `activeDiscounts`). */
  failRead: false,
  capture: vi.fn(),
}));

vi.mock("@/lib/stripe", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/stripe")>()), getStripe: () => h.stripe }));
vi.mock("@/lib/auth", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/auth")>()), requireUser: vi.fn(async () => h.user) }));
vi.mock("@/server/usecases/billing-manage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/usecases/billing-manage")>()),
  requireBillingOwner: vi.fn(async () => ({ orgId: h.billing.orgId, subscriptionId: h.billing.subscriptionId })),
}));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: vi.fn(async () => "gbp") }));
vi.mock("@/lib/sentry", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/sentry")>()), captureError: h.capture }));
// Only the READ the route makes is made to fail on demand; the writer (`setDiscount`) and the rest of the module are the real ones.
vi.mock("@/lib/discount-read", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/discount-read")>();
  return {
    ...actual,
    activeDiscounts: async (...args: Parameters<typeof actual.activeDiscounts>) => {
      if (h.failRead) throw new Error("the sale setting store is down");
      return actual.activeDiscounts(...args);
    },
  };
});

import { sql } from "@/lib/db";
import { canonicalJson } from "@/lib/canonical-json";
import { setDiscount } from "@/lib/discount-settings";
import { forgetDeadSaleCouponsForTests } from "@/lib/discount-checkout";
import { POST } from "../route";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);
const PRICES = { monthly: `price_test_pro_monthly_${uniq()}`, annual: `price_test_pro_annual_${uniq()}` } as const;
const COLUMN = { monthly: "stripe_price_id_monthly", annual: "stripe_price_id_annual" } as const;

type Org = { orgId: string; subscriptionId: string };
let holder: Org;
let plain: Org;
let userId = "";
let releaseLock: () => Promise<void>;
/** Groups the Pro sale tests seeded (each test builds its own, so one test's stamp never reaches the next). */
const extraOrgs: Org[] = [];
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
  // `discount.pro` is a GLOBAL row that other suites turn on and off in parallel; this file reads it (the existing tests need it OFF).
  releaseLock = await lockDiscountRows();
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
  await sql`delete from platform_settings where key like 'discount.%'`;
  for (const o of [holder, plain, ...extraOrgs]) {
    await sql`delete from competition_passes where org_id = ${o.orgId}`;
    await sql`delete from competitions where org_id = ${o.orgId}`;
    await sql`update organizations set subscription_id = null where id = ${o.orgId}`;
    await sql`delete from subscriptions where id = ${o.subscriptionId}`;
    await sql`delete from organizations where id = ${o.orgId}`;
  }
  // The user is not deleted: `setDiscount` stamps it as the staff actor on a staff_audit_log row, which is an insert-only hash chain.
  await releaseLock();
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

let fake: ReturnType<typeof fakeCheckoutStripe>;
let couponSeq = 0;
beforeEach(async () => {
  fake = fakeCheckoutStripe();
  h.sent.length = 0;
  h.dead.clear();
  h.failRead = false;
  h.capture.mockReset();
  forgetDeadSaleCouponsForTests();
  h.stripe = {
    ...fake.stripe,
    // What `setDiscount("pro")` asks of Stripe: the two Pro prices by lookup key (one product), and a coupon create.
    prices: {
      ...fake.stripe.prices,
      list: async (q: { lookup_keys: string[] }) => ({
        data: q.lookup_keys.map((k) => ({ id: `price_${k}`, lookup_key: k, product: fakeProductFor(k) })),
      }),
    },
    coupons: { create: async () => ({ id: `co_pro_${++couponSeq}_${uniq()}` }) },
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams, opts?: { idempotencyKey?: string }) => {
          h.sent.push({ params });
          const dead = params.discounts?.map((d) => d.coupon).find((c): c is string => !!c && h.dead.has(c));
          if (dead) {
            // The shape measured against the sandbox on 2026-12-14 (lib/discount-checkout.ts isMissingCouponError).
            throw Object.assign(new Error(`No such coupon: '${dead}'`), {
              type: "StripeInvalidRequestError", code: "resource_missing", param: "discounts[0][coupon]", statusCode: 400,
            });
          }
          return fake.stripe.checkout.sessions.create(params, opts);
        },
      },
    },
  };
  // The existing describe below reads the checkout with no sale; a row left by another suite (or by the previous test) must not reach it.
  if (HAS_DB) await sql`delete from platform_settings where key like 'discount.%'`;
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
  const copy = structuredClone(params) as Record<string, unknown> & { subscription_data: Record<string, unknown> };
  delete copy.metadata;
  delete copy.return_url;
  delete copy.subscription_data.metadata;
  return copy;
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

// ---- the Pro sale ------------------------------------------------------------------------------------------------

const PERCENT = 50;
const turn = (on: boolean, percent = PERCENT) => setDiscount({ product: "pro", on, percent, actorId: userId });

/** A billing group with the given history, as its own real row (its own org, so one test's stamp never reaches the next). */
async function groupWith(history: { trialled?: boolean; subscribed?: boolean; status?: string }): Promise<Org> {
  const org = await seedOrg("Sale", false);
  extraOrgs.push(org);
  await sql`
    update subscriptions set
      trial_used_at = ${history.trialled ? sql`now()` : null},
      stripe_subscription_id = ${history.subscribed ? `sub_test_${uniq()}` : null},
      status = ${history.status ?? "active"}
    where id = ${org.subscriptionId}`;
  return org;
}

/** One checkout request, whatever the answer: its status, every create the route sent Stripe (a refused one included), and what opened. */
async function call(org: Org, interval: "monthly" | "annual", extra: Record<string, unknown> = {}) {
  h.billing = org;
  const before = h.sent.length;
  fake.state.opened.length = 0;
  const res = await POST(
    new Request("http://test/api/billing/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ plan_key: "pro", interval, ...extra }),
    }),
  );
  return { status: res.status, sent: h.sent.slice(before).map((x) => x.params), opened: fake.state.opened.map((o) => o.params) };
}

const isToday = (p: Stripe.Checkout.SessionCreateParams) => p.allow_promotion_codes === true && !("discounts" in p);
const carries = (p: Stripe.Checkout.SessionCreateParams, coupon: string) =>
  JSON.stringify(p.discounts) === JSON.stringify([{ coupon }]) && !("allow_promotion_codes" in p) && !("discounts" in (p.subscription_data ?? {}));

describe.skipIf(!HAS_DB)("POST /api/billing/checkout: the Pro sale (the `pro` switch)", () => {
  it("premise: the group shapes below really are different rows (the route reads them, the test does not hand them over)", async () => {
    const never = await groupWith({});
    const trialled = await groupWith({ trialled: true });
    const lapsed = await groupWith({ subscribed: true, status: "canceled" });
    const rows = await sql<{ id: string; trial_used_at: Date | null; stripe_subscription_id: string | null }[]>`
      select id, trial_used_at, stripe_subscription_id from subscriptions where id in ${sql([never.subscriptionId, trialled.subscriptionId, lapsed.subscriptionId])}`;
    const by = (o: Org) => rows.find((r) => r.id === o.subscriptionId)!;
    expect([by(never).trial_used_at, by(never).stripe_subscription_id]).toEqual([null, null]);
    expect(by(trialled).trial_used_at).not.toBeNull();
    expect(by(trialled).stripe_subscription_id).toBeNull();
    expect(by(lapsed).trial_used_at).toBeNull();
    expect(by(lapsed).stripe_subscription_id).not.toBeNull();
  });

  for (const interval of ["monthly", "annual"] as const) {
    it(`${interval}: a group that has never had Pro gets the stored coupon, no code box, nothing in subscription_data, and the same 14-day trial`, async () => {
      const { after } = await turn(true);
      const org = await groupWith({});
      const on = await call(org, interval);
      expect(on.status).toBe(200);
      expect(on.sent, "one create, no retry").toHaveLength(1);
      const p = on.opened[0]!;
      // The expected coupon is what the PRODUCER stored (setDiscount's own return), not a literal the route could share.
      expect(after.couponId).toMatch(/^co_pro_/);
      expect(carries(p, after.couponId), "discounts is [{coupon}], the code box key is absent, subscription_data is clean").toBe(true);
      expect(p.subscription_data?.trial_period_days).toBe(14);
      expect(p.payment_method_collection).toBe("if_required");
      expect(p.line_items).toEqual([{ price: PRICES[interval], quantity: 1 }]);
      // Against the very same group with the switch OFF: only the two keys moved.
      await turn(false);
      const off = await call(org, interval);
      expect(isToday(off.opened[0]!), "off is today's session").toBe(true);
      const { discounts, ...onRest } = p;
      expect(discounts).toEqual([{ coupon: after.couponId }]);
      expect({ ...onRest, allow_promotion_codes: true }).toEqual(off.opened[0]);
    });
  }

  // The returning customers. Each shape is its own cell, for both intervals, and the answer is "today's params exactly", compared with
  // the SAME group's session while the switch is off. A predicate that read one field only would pass the other shape's cells.
  const RETURNING: { name: string; history: { trialled?: boolean; subscribed?: boolean; status?: string } }[] = [
    { name: "trialled and never subscribed (trial_used_at set)", history: { trialled: true } },
    { name: "the lapsed customer: a canceled subscription, trial_used_at null", history: { subscribed: true, status: "canceled" } },
    { name: "trialled, subscribed, canceled", history: { trialled: true, subscribed: true, status: "canceled" } },
  ];
  it("a group that has had Pro pays today's price: every returning shape x both intervals gets today's session, sale ON", async () => {
    await turn(true);
    let checked = 0;
    for (const shape of RETURNING) {
      const org = await groupWith(shape.history);
      for (const interval of ["monthly", "annual"] as const) {
        const withSale = await call(org, interval);
        expect(withSale.status, `${shape.name}, ${interval}`).toBe(200);
        expect(isToday(withSale.opened[0]!), `${shape.name}, ${interval}: no coupon, code box on`).toBe(true);
        // The sale was on for that call, so "today's session" is the one this group gets with it OFF too.
        await turn(false);
        const without = await call(org, interval);
        expect(canonicalJson(withSale.opened[0]), `${shape.name}, ${interval}`).toBe(canonicalJson(without.opened[0]));
        await turn(true);
        checked++;
      }
    }
    expect(checked, "shapes x intervals checked").toBe(RETURNING.length * 2);
    expect(checked).toBeGreaterThan(0);
  });

  it("a second checkout by the same group after the first subscribed does not carry the sale (refused while live, full price once it lapses)", async () => {
    await turn(true);
    const org = await groupWith({});
    const first = await call(org, "monthly");
    expect(first.status).toBe(200);
    expect(first.opened[0]!.discounts).toHaveLength(1);
    // The webhook has now stamped the group: it trialled, and holds a subscription.
    await sql`update subscriptions set plan_key = 'pro', status = 'trialing', trial_used_at = now(), stripe_subscription_id = ${`sub_test_${uniq()}`} where id = ${org.subscriptionId}`;
    const during = await call(org, "monthly");
    expect(during.status, "a live subscription changes plan in-app, never through a second checkout").toBe(409);
    expect(during.sent, "no session was created at all").toHaveLength(0);
    // It cancels. The row keeps its stamp and its subscription id, and a re-subscription pays today's price.
    await sql`update subscriptions set plan_key = 'community', status = 'canceled' where id = ${org.subscriptionId}`;
    const after = await call(org, "monthly");
    expect(after.status).toBe(200);
    expect(isToday(after.opened[0]!)).toBe(true);
    expect("payment_method_collection" in after.opened[0]!, "and the one trial is gone too").toBe(false);
  });

  it("the switch off, never on, or turned off again: today's session for a group that WOULD be eligible", async () => {
    const org = await groupWith({});
    const never = await call(org, "monthly");
    expect(isToday(never.opened[0]!), "no row at all").toBe(true);
    const { after } = await turn(true);
    expect(carries((await call(org, "monthly")).opened[0]!, after.couponId), "on").toBe(true);
    await turn(false);
    expect(isToday((await call(org, "monthly")).opened[0]!), "off again").toBe(true);
  });

  it("another product's switch does not reach the Pro checkout", async () => {
    await setDiscount({ product: "event_pass", on: true, percent: PERCENT, actorId: userId });
    await setDiscount({ product: "stream_credit_packs", on: true, percent: PERCENT, actorId: userId });
    const out = await call(await groupWith({}), "monthly");
    expect(isToday(out.opened[0]!)).toBe(true);
  });

  it("the buyer cannot name a coupon: a body carrying `discounts` or `coupon` is refused and nothing reaches Stripe", async () => {
    await turn(true);
    const org = await groupWith({});
    for (const extra of [{ discounts: [{ coupon: "co_evil" }] }, { coupon: "co_evil" }, { allow_promotion_codes: false }]) {
      const out = await call(org, "monthly", extra);
      expect(out.status, JSON.stringify(extra)).toBe(400);
      expect(out.sent, JSON.stringify(extra)).toHaveLength(0);
    }
  });

  it("a sale read that FAILS never blocks the sale: the group still checks out, at today's price, and the fault is reported", async () => {
    await turn(true);
    h.failRead = true;
    const out = await call(await groupWith({}), "monthly");
    expect(out.status).toBe(200);
    expect(isToday(out.opened[0]!)).toBe(true);
    expect(h.capture).toHaveBeenCalledTimes(1);
    expect(h.capture.mock.calls[0]![1]).toMatchObject({ route: "billing/sale-coupon.read" });
  });

  it("a coupon deleted in Stripe does not break the sale: one retry without it, reported once, and the next checkout skips the dead id", async () => {
    const { after } = await turn(true);
    h.dead.add(after.couponId);
    const org = await groupWith({});
    const first = await call(org, "monthly");
    expect(first.status).toBe(200);
    expect(first.sent, "the refused request, then the retry").toHaveLength(2);
    expect(carries(first.sent[0]!, after.couponId), "the first request named the coupon").toBe(true);
    expect(isToday(first.opened[0]!), "the session that opened is at today's price").toBe(true);
    expect(h.capture).toHaveBeenCalledTimes(1);
    expect(h.capture.mock.calls[0]![1]).toMatchObject({ route: "billing/sale-coupon.dangling" });
    const second = await call(org, "monthly");
    expect(second.status).toBe(200);
    expect(second.sent, "one Stripe call: the dead id is remembered").toHaveLength(1);
    expect(h.capture, "reported once per id").toHaveBeenCalledTimes(1);
  });
});
