// The sale switch at the doors (discount switch, Task 2): while a product's switch is ON, the Checkout Session its door opens carries
// `discounts: [{ coupon }]` and has NO `allow_promotion_codes` key; off, it is today's session. DB-backed, so the producer and the consumer
// are one chain: the switch is turned on with the REAL `setDiscount` (which mints the coupon through a fake Stripe that answers
// `co_test_<product>` and drops the real cache entry), and the door is the production route (pass-checkout, relay-checkout,
// credit-pack-checkout), read with the REAL `activeDiscounts` (uncached at checkout, billing redesign PR 6 Task 4). Only the identity seams (who is signed in)
// and Stripe are doubled; Stripe is `_fake-stripe-checkout.ts` plus a coupon create and a dead-coupon refusal in the measured shape.
//
// Claims, each over the whole catalogue it covers (`checked` is printed and compared with the registry, zero fails):
//   1. off: every door opens today's session (code box, no `discounts`);
//   2. on: the pass door and every Seazn pack size carry the coupon and no code box; off again puts the code box back;
//   3. the other products do not leak: with ONE switch on, the other doors are untouched, and with all three on the AI packs keep their box;
//   4. the buyer cannot name a coupon: a body carrying `coupon` or `discounts` is a 400 that reaches no Stripe call;
//   5. the setting is read at the click, and NOT from the cache: a switch flipped is seen by the very next checkout, and a stale ON entry
//      planted in the cache after a switch-off (the cache-aside race a write's invalidation cannot close) is ignored;
//   6. a coupon deleted in Stripe while its switch stays on does not break the sale: one retry without it, logged and reported
//      once, and the next checkout for that coupon makes one Stripe call;
//   7. a setting read that FAILS never blocks a sale: the door answers 200 at the full price with the code box, logged and reported.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";

type Sent = { params: Stripe.Checkout.SessionCreateParams; key: string | undefined };

const h = vi.hoisted(() => ({
  activeOrgId: null as string | null,
  billingOrgId: null as string | null,
  user: { id: "", email: "buyer@test.local", display_name: "Buyer", avatar_url: null, timezone: null, locale: null } as {
    id: string; email: string; display_name: string; avatar_url: null; timezone: null; locale: null;
  },
  /** Every Checkout Session create the doors made, in order (a replayed idempotency key included). */
  sent: [] as { params: Stripe.Checkout.SessionCreateParams; key: string | undefined }[],
  /** Coupon ids Stripe no longer has: a session naming one is refused as "No such coupon". */
  dead: new Set<string>(),
  /** While set, the setting read checkout makes throws (a database fault under `readDiscountsFresh`). */
  failRead: false,
  capture: vi.fn(),
}));

vi.mock("@/lib/stripe", async (importOriginal) => {
  const { fakeCheckoutStripe } = await import("./_fake-stripe-checkout");
  const { fakeProductFor } = await import("@/lib/__tests__/_discount-test-kit");
  const inner = fakeCheckoutStripe().stripe;
  const stripe = {
    ...inner,
    prices: {
      ...inner.prices,
      // One answer per requested key, each with its lookup key and product, so the coupon mint (every key of a product) and the
      // pack/pass drift guards (one key) both read what they need.
      list: async (q: { lookup_keys: string[] }) => {
        const data: object[] = [];
        for (const key of q.lookup_keys) {
          const one = await inner.prices.list({ lookup_keys: [key] });
          for (const p of one.data) data.push({ ...p, lookup_key: key, product: fakeProductFor(key) });
        }
        return { data };
      },
    },
    coupons: {
      create: async (params: Stripe.CouponCreateParams) => ({ id: `co_test_${(params.metadata as Record<string, string>).seazn_discount}`, ...params }),
    },
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams, opts?: { idempotencyKey?: string }) => {
          h.sent.push({ params, key: opts?.idempotencyKey });
          const coupon = params.discounts?.map((d) => d.coupon).find((c): c is string => !!c && h.dead.has(c));
          if (coupon) {
            // Measured against the sandbox on 2026-12-14.
            throw Object.assign(new Error(`No such coupon: '${coupon}'`), {
              type: "StripeInvalidRequestError", code: "resource_missing", param: "discounts[0][coupon]", statusCode: 400,
            });
          }
          return inner.checkout.sessions.create(params, opts);
        },
      },
    },
  };
  return { ...(await importOriginal<typeof import("@/lib/stripe")>()), getStripe: () => stripe };
});
// The setting read, with the one fault this suite injects: checkout reads the database, so the fault is in the read itself, at the module's
// own boundary (`discount-checkout` calls this export). Everything else is the real module.
vi.mock("@/lib/discount-read", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/discount-read")>();
  return {
    ...actual,
    activeDiscounts: (...args: Parameters<typeof actual.activeDiscounts>) => {
      if (h.failRead) throw new Error("the sale setting store is down");
      return actual.activeDiscounts(...args);
    },
  };
});
// The setting's own cache entry (and only that) in memory: the test env has no Redis, so against the real module every read would hit
// Postgres and "the write drops the cache" would prove nothing. Every other key goes to the real module.
vi.mock("@/lib/cache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/cache")>();
  const { fakeDiscountCache } = await import("@/lib/__tests__/_discount-test-kit");
  const fake = fakeDiscountCache.module();
  const mine = (key: string) => key.startsWith("platform:discounts:");
  return {
    ...actual,
    cacheGet: async <T>(key: string): Promise<T | null> => (mine(key) ? fake.cacheGet<T>(key) : actual.cacheGet<T>(key)),
    cacheSet: async (key: string, value: unknown, ttl: number): Promise<void> => (mine(key) ? fake.cacheSet(key, value) : actual.cacheSet(key, value, ttl)),
    cacheDel: async (...keys: string[]): Promise<void> => {
      await fake.cacheDel(...keys.filter(mine));
      await actual.cacheDel(...keys.filter((k) => !mine(k)));
    },
  };
});
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  requireUser: vi.fn(async () => h.user),
  getActiveOrgId: vi.fn(async () => h.activeOrgId),
  requireOrgRole: vi.fn(async () => ({ user: h.user, role: "owner" as const })),
}));
vi.mock("@/server/usecases/billing-manage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/usecases/billing-manage")>()),
  requireBillingOwner: vi.fn(async () => ({ orgId: h.billingOrgId, subscriptionId: randomUUID() })),
}));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: vi.fn(async () => "usd") }));
vi.mock("@/lib/sentry", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/sentry")>()), captureError: h.capture }));

import { sql } from "@/lib/db";
import { CREDIT_PACKS } from "@/lib/credit-packs";
import { STREAM_CREDIT_PACKS } from "@/lib/stream-credit-packs";
import { DISCOUNT_PRODUCTS, type DiscountProduct } from "@/lib/discount-products";
import { __discountsCacheKeyForTests, setDiscount } from "@/lib/discount-settings";
import { forgetDeadSaleCouponsForTests } from "@/lib/discount-checkout";
import { lockDiscountRows, fakeDiscountCache } from "@/lib/__tests__/_discount-test-kit";
import { seedOrg } from "@/server/usecases/__tests__/_rig";
import { streamRig } from "@/server/relay/__tests__/_session-rig";
import { POST as passCheckout } from "../pass-checkout/route";
import { POST as relayCheckout } from "../relay-checkout/route";
import { POST as creditPackCheckout } from "../credit-pack-checkout/route";

const HAS_DB = !!process.env.DATABASE_URL;
const PERCENT = 50;
const AI_PACK_KEYS = Object.keys(CREDIT_PACKS);

// ---- fixtures ---------------------------------------------------------------------------------------------------

let releaseLock: () => Promise<void>;
let passOrg: { orgId: string; compId: string };
let relayOrgId: string;
let aiOrgId: string;

/**
 * The pass door 503s without a one-time price id, and `plans.stripe_price_id_onetime` is a GLOBAL row that several suites (on-sale-doors
 * among them) set and then restore. This suite ENSURES a value and never restores one: a restore to null from here would 503 a sibling
 * suite still running in parallel, and a sibling's restore can null it under this one, so every pass call re-ensures it first.
 */
const ensurePassPrice = () =>
  sql`update plans set stripe_price_id_onetime = coalesce(stripe_price_id_onetime, 'price_test_pass') where key = 'event_pass'`;

async function communityOrgWithComp(): Promise<{ orgId: string; compId: string }> {
  const suffix = randomUUID().slice(0, 8);
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${"Sale Door Org " + suffix}, ${"sale-door-org-" + suffix}) returning id`;
  const [{ id: compId }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug) values (${orgId}, ${"Sale Door Cup " + suffix}, ${"sale-door-cup-" + suffix}) returning id`;
  await sql`with _seed_sub as (
      insert into subscriptions (owner_user_id, plan_key, status, currency)
      values (${h.user.id}, 'community', 'active', 'usd') returning id)
    update organizations set subscription_id = (select id from _seed_sub) where id = ${orgId}`;
  return { orgId, compId };
}

beforeAll(async () => {
  if (!HAS_DB) return;
  releaseLock = await lockDiscountRows();
  // The buyer is also the staff actor on every `setDiscount`: staff_audit_log.actor_id references users. Neither the user nor the log rows
  // are deleted afterwards (the log is a hash chain; a delete breaks it).
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`discount-doors-${randomUUID()}@test.local`}, 'Discount Doors Buyer', true) returning id`;
  h.user.id = id;
  passOrg = await communityOrgWithComp();
  relayOrgId = (await streamRig()).orgId;
  aiOrgId = (await seedOrg()).auth.orgId;
  await ensurePassPrice();
});

afterAll(async () => {
  if (!HAS_DB) return;
  await sql`delete from platform_settings where key like 'discount.%'`;
  await releaseLock();
  // The suite's own pool, as the sibling DB suites close theirs: the module-level client would otherwise hold the process open.
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

beforeEach(async () => {
  if (!HAS_DB) return;
  h.sent.length = 0;
  h.dead.clear();
  h.failRead = false;
  h.capture.mockReset();
  forgetDeadSaleCouponsForTests();
  fakeDiscountCache.reset();
  await sql`delete from platform_settings where key like 'discount.%'`;
  // One pass per competition, forever: nothing here fulfils one, but a leftover from another suite would make the pass door refuse.
  await sql`delete from competition_passes where competition_id = ${passOrg.compId}`;
});

// ---- the doors ----------------------------------------------------------------------------------------------------

const json = (url: string, body: unknown) =>
  new Request(`http://test${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

type Opened = { status: number; sent: Sent[] };

async function call(run: () => Promise<Response>): Promise<Opened> {
  const before = h.sent.length;
  const res = await run();
  return { status: res.status, sent: h.sent.slice(before) };
}

const passDoor = (extra: Record<string, unknown> = {}) => async () => {
  h.activeOrgId = passOrg.orgId;
  await ensurePassPrice();
  return call(() => passCheckout(json("/api/billing/pass-checkout", { competition_id: passOrg.compId, pass_key: "event_pass", ...extra })));
};
const relayDoor = (size: number, extra: Record<string, unknown> = {}) => () => {
  h.billingOrgId = relayOrgId;
  return call(() => relayCheckout(json("/api/billing/relay-checkout", { orgId: relayOrgId, pack: size, returnTo: "settings", ...extra })));
};
const aiDoor = (packKey: string) => () => {
  h.billingOrgId = aiOrgId;
  return call(() => creditPackCheckout(json("/api/billing/credit-pack-checkout", { pack_key: packKey })));
};

/** The session the door finally opened: its last create request. */
const last = (o: Opened) => o.sent.at(-1)!.params;
const couponOf = (p: Stripe.Checkout.SessionCreateParams) => p.discounts?.map((d) => d.coupon);

const hasCodeBox = (p: Stripe.Checkout.SessionCreateParams) => p.allow_promotion_codes === true && !("discounts" in p);
const hasSaleCoupon = (p: Stripe.Checkout.SessionCreateParams, product: DiscountProduct) =>
  JSON.stringify(p.discounts) === JSON.stringify([{ coupon: `co_test_${product}` }]) && !("allow_promotion_codes" in p);

const turn = (product: DiscountProduct, on: boolean) => setDiscount({ product, on, percent: PERCENT, actorId: h.user.id });

describe.skipIf(!HAS_DB)("the sale switch at the checkout doors", () => {
  it("premise: the catalogues the doors sweep are not empty, and every product with a switch except Pro has a door here", () => {
    expect(STREAM_CREDIT_PACKS.length).toBeGreaterThan(0);
    expect(AI_PACK_KEYS.length).toBeGreaterThan(0);
    // The products the doors below cover: the pass and the Seazn packs. Pro has its own door (Task 4).
    expect(DISCOUNT_PRODUCTS.filter((p) => p !== "pro").sort()).toEqual(["event_pass", "stream_credit_packs"]);
  });

  it("OFF (no row at all): every door opens today's session, with the code box and no discounts", async () => {
    let checked = 0;
    const doors: [string, () => Promise<Opened>][] = [
      ["pass", passDoor()],
      ...STREAM_CREDIT_PACKS.map((p): [string, () => Promise<Opened>] => [`pack ${p.size}`, relayDoor(p.size)]),
      ...AI_PACK_KEYS.map((k): [string, () => Promise<Opened>] => [`ai ${k}`, aiDoor(k)]),
    ];
    for (const [name, door] of doors) {
      const out = await door();
      expect([name, out.status], name).toEqual([name, 200]);
      expect(hasCodeBox(last(out)), name).toBe(true);
      checked++;
    }
    console.info(`discount doors off: ${checked} doors checked`);
    expect(checked).toBe(1 + STREAM_CREDIT_PACKS.length + AI_PACK_KEYS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("the Event Pass ON: the session carries the stored coupon and no code box; OFF again: the box is back and no discounts; ON again: the coupon again", async () => {
    await turn("event_pass", true);
    const on = await passDoor()();
    expect(on.status).toBe(200);
    expect(couponOf(last(on))).toEqual(["co_test_event_pass"]);
    expect(hasSaleCoupon(last(on), "event_pass")).toBe(true);
    // The rest of today's session is intact: same line item, same metadata (plus the environment tag), and automatic tax.
    const [{ id: storedPrice }] = await sql<{ id: string }[]>`select stripe_price_id_onetime as id from plans where key = 'event_pass'`;
    expect(last(on).line_items).toEqual([{ price: storedPrice, quantity: 1 }]);
    expect(last(on).metadata).toMatchObject({ org_id: passOrg.orgId, competition_id: passOrg.compId, pass_key: "event_pass" });
    expect(last(on).automatic_tax).toEqual({ enabled: true });

    await turn("event_pass", false);
    const off = await passDoor()();
    expect(off.status).toBe(200);
    expect(hasCodeBox(last(off))).toBe(true);

    await turn("event_pass", true);
    const again = await passDoor()();
    expect(hasSaleCoupon(last(again), "event_pass")).toBe(true);
    // The digest of the params moves with the switch, so the on and off sessions never share an idempotency key.
    expect(on.sent[0]!.key).not.toBe(off.sent[0]!.key);
  });

  it("the Seazn packs ON: EVERY size carries the coupon and no code box; OFF again: the box is back (sizes x states swept)", async () => {
    let checked = 0;
    await turn("stream_credit_packs", true);
    for (const pack of STREAM_CREDIT_PACKS) {
      const out = await relayDoor(pack.size)();
      expect([pack.size, out.status]).toEqual([pack.size, 200]);
      expect(hasSaleCoupon(last(out), "stream_credit_packs"), `pack ${pack.size} on`).toBe(true);
      // One pack per session: a quantity above 1 would discount the LINE TOTAL, not each unit, so "every session is quantity 1" is a guard here.
      expect(last(out).line_items?.map((l) => l.quantity), `pack ${pack.size} on: quantity`).toEqual([1]);
      // The grant snapshot is untouched by the sale: what is bought is the same pack.
      expect(last(out).metadata).toMatchObject({ kind: "stream_credits", pack: String(pack.size), credits: String(pack.credits) });
      checked++;
    }
    await turn("stream_credit_packs", false);
    for (const pack of STREAM_CREDIT_PACKS) {
      const out = await relayDoor(pack.size)();
      expect(out.status).toBe(200);
      expect(hasCodeBox(last(out)), `pack ${pack.size} off`).toBe(true);
      expect(last(out).line_items?.map((l) => l.quantity), `pack ${pack.size} off: quantity`).toEqual([1]);
      checked++;
    }
    console.info(`discount doors packs: ${checked} cells checked`);
    expect(checked).toBe(STREAM_CREDIT_PACKS.length * 2);
    expect(checked).toBeGreaterThan(0);
  });

  it("another product: ONE switch on touches only its own door, and with all three on the AI packs keep their code box", async () => {
    let checked = 0;
    const doors = {
      event_pass: passDoor(),
      stream_credit_packs: relayDoor(STREAM_CREDIT_PACKS[0]!.size),
    };
    // Pro has no door in this task, and it is in the loop below: with ONLY Pro on, neither of these doors may carry a coupon.
    for (const on of DISCOUNT_PRODUCTS) {
      await sql`delete from platform_settings where key like 'discount.%'`;
      fakeDiscountCache.reset();
      await turn(on, true);
      for (const door of ["event_pass", "stream_credit_packs"] as const) {
        const out = await doors[door]();
        expect(out.status, `${door} with only ${on} on`).toBe(200);
        // It carries a sale coupon exactly when ITS switch is the one that is on.
        expect(hasSaleCoupon(last(out), door), `${door} with only ${on} on`).toBe(door === on);
        expect(hasCodeBox(last(out)), `${door} with only ${on} on`).toBe(door !== on);
        checked++;
      }
    }
    // All three on: the AI packs still show the box and carry no coupon.
    await sql`delete from platform_settings where key like 'discount.%'`;
    fakeDiscountCache.reset();
    for (const p of DISCOUNT_PRODUCTS) await turn(p, true);
    for (const key of AI_PACK_KEYS) {
      const out = await aiDoor(key)();
      expect(out.status, `ai ${key}`).toBe(200);
      expect(last(out).allow_promotion_codes, `ai ${key}`).toBe(true);
      expect("discounts" in last(out), `ai ${key}`).toBe(false);
      checked++;
    }
    console.info(`discount doors isolation: ${checked} cells checked`);
    expect(checked).toBe(DISCOUNT_PRODUCTS.length * 2 + AI_PACK_KEYS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("the buyer cannot name a coupon: a body with `coupon` or `discounts` is a 400 that reaches no Stripe call, switch on or off", async () => {
    let checked = 0;
    for (const on of [false, true]) {
      await sql`delete from platform_settings where key like 'discount.%'`;
      fakeDiscountCache.reset();
      if (on) {
        await turn("event_pass", true);
        await turn("stream_credit_packs", true);
      }
      const bodies = [{ coupon: "co_evil" }, { discounts: [{ coupon: "co_evil" }] }, { discounts: [{ promotion_code: "promo_evil" }] }, { allow_promotion_codes: false }];
      for (const extra of bodies) {
        for (const [name, door] of [
          ["pass", passDoor(extra)],
          ["relay", relayDoor(STREAM_CREDIT_PACKS[0]!.size, extra)],
        ] as const) {
          const out = await door();
          expect([name, on, JSON.stringify(extra), out.status]).toEqual([name, on, JSON.stringify(extra), 400]);
          expect(out.sent, `${name} ${JSON.stringify(extra)} reached Stripe`).toEqual([]);
          checked++;
        }
      }
    }
    expect(checked).toBe(2 * 4 * 2);
    // And an accepted request never carries a coupon other than the stored one.
    const ok = await passDoor()();
    expect(couponOf(last(ok))).toEqual(["co_test_event_pass"]);
  });

  it("the setting is read at the click, not from the cache: a switch flipped is seen by the very next checkout, and a stale ON entry planted after a switch-off is ignored", async () => {
    await turn("event_pass", true);
    const first = await passDoor()();
    expect(hasSaleCoupon(last(first), "event_pass")).toBe(true);
    // Checkout never touches the cache entry: no get, no set (a `del` is the writer's drop, not a read).
    expect(fakeDiscountCache.log.filter((e) => e.op !== "del"), "checkout does not read or write the setting's cache entry").toEqual([]);
    // Staff turn it off; no wait, no TTL: the next click is charged what the setting says now.
    await turn("event_pass", false);
    expect(hasCodeBox(last(await passDoor()())), "off is seen at once").toBe(true);

    // The race a write's invalidation cannot close: a read that began before the switch-off stores its stale ON value AFTER the write
    // dropped the entry. Planted here as that stale entry, with the row OFF behind it.
    fakeDiscountCache.seed(__discountsCacheKeyForTests(), {
      event_pass: { percent: PERCENT, on: true, couponId: "co_test_event_pass", changedAt: "2026-12-14T10:00:00.000Z", changedBy: h.user.id },
    });
    const poisoned = await passDoor()();
    expect(poisoned.status).toBe(200);
    expect(hasCodeBox(last(poisoned)), "the stale ON entry does not put the sale on the checkout").toBe(true);
    expect(last(poisoned).discounts).toBeUndefined();

    // And back on.
    fakeDiscountCache.reset();
    await turn("event_pass", true);
    expect(hasSaleCoupon(last(await passDoor()()), "event_pass")).toBe(true);
  });

  it("a coupon deleted in Stripe while its switch stays ON does not break the sale: one retry WITHOUT it, the code box back, reported once; the next checkout is ONE call", async () => {
    let checked = 0;
    const cases: { product: DiscountProduct; door: () => Promise<Opened> }[] = [
      { product: "event_pass", door: passDoor() },
      ...STREAM_CREDIT_PACKS.map((p) => ({ product: "stream_credit_packs" as const, door: relayDoor(p.size) })),
    ];
    for (const { product, door } of cases) {
      h.capture.mockReset();
      // Every cell is the FIRST time this process meets its coupon dead (the pack sizes share one coupon).
      forgetDeadSaleCouponsForTests();
      await turn(product, true);
      h.dead.add(`co_test_${product}`);
      const out = await door();
      expect(out.status, product).toBe(200);
      // Two requests: the one naming the dead coupon, then the retry without it, each keyed by its own params.
      expect(out.sent, product).toHaveLength(2);
      expect(couponOf(out.sent[0]!.params), product).toEqual([`co_test_${product}`]);
      expect(hasCodeBox(out.sent[1]!.params), product).toBe(true);
      expect(out.sent[0]!.key, product).not.toBe(out.sent[1]!.key);
      expect(h.capture, `${product}: reported`).toHaveBeenCalledTimes(1);
      // The row now carries the durable mark (what stops every later instance alerting, and every page quoting the sale).
      const [{ marked }] = await sql<{ marked: string | null }[]>`select value->>'couponMissingAt' as marked from platform_settings where key = ${`discount.${product}`}`;
      expect(marked, `${product}: the row is marked couponMissingAt`).not.toBeNull();
      // The NEXT checkout: the id is known dead, so one Stripe call, already at the full price, and nothing reported again.
      const next = await door();
      expect(next.status, `${product} next`).toBe(200);
      expect(next.sent, `${product} next: one Stripe call, not two`).toHaveLength(1);
      expect(hasCodeBox(last(next)), `${product} next`).toBe(true);
      expect(h.capture, `${product}: not reported again`).toHaveBeenCalledTimes(1);
      h.dead.clear();
      checked++;
    }
    expect(checked).toBe(1 + STREAM_CREDIT_PACKS.length);
    expect(checked).toBeGreaterThan(1);
  });

  it("a setting read that FAILS never blocks a sale: both doors answer 200 at the full price with the code box, logged and reported; the sale is back when the fault clears", async () => {
    let checked = 0;
    await turn("event_pass", true);
    await turn("stream_credit_packs", true);
    const doors: [string, () => Promise<Opened>][] = [
      ["pass", passDoor()],
      ...STREAM_CREDIT_PACKS.map((p): [string, () => Promise<Opened>] => [`pack ${p.size}`, relayDoor(p.size)]),
    ];
    // Premise: with the read healthy, every one of these doors is ON SALE (otherwise "full price" below proves nothing).
    for (const [name, door] of doors) {
      const out = await door();
      expect(out.status, `${name} healthy`).toBe(200);
      expect(last(out).discounts, `${name} healthy: on sale`).toBeDefined();
    }
    fakeDiscountCache.reset();
    h.failRead = true;
    for (const [name, door] of doors) {
      h.capture.mockReset();
      const out = await door();
      expect(out.status, `${name} with the read failing`).toBe(200);
      expect(out.sent, name).toHaveLength(1);
      expect(hasCodeBox(last(out)), `${name}: full price, code box`).toBe(true);
      expect(h.capture, `${name}: reported`).toHaveBeenCalledTimes(1);
      checked++;
    }
    expect(checked).toBe(1 + STREAM_CREDIT_PACKS.length);
    expect(checked).toBeGreaterThan(1);
    // The fault clears: nothing was remembered, the sale is on again.
    h.failRead = false;
    expect(hasSaleCoupon(last(await passDoor()()), "event_pass")).toBe(true);
    expect(hasSaleCoupon(last(await relayDoor(STREAM_CREDIT_PACKS[0]!.size)()), "stream_credit_packs")).toBe(true);
  });
});
