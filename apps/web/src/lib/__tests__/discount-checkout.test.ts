// The checkout half of the sale switch (discount switch, Task 2): `withSaleDiscount` swaps the code box for the sale coupon, and
// `openWithSaleCoupon` keeps a dead coupon from breaking a sale. Pure; no database. The two builders it is wired into
// (buildPassCheckoutParams, buildRelayCheckoutParams) are swept here so a builder that forgot the argument is a red.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import { canonicalJson } from "@/lib/canonical-json";
import { buildPassCheckoutParams, passCheckoutIdempotencyKey } from "@/lib/billing";
import { buildRelayCheckoutParams, relayCheckoutIdempotencyKey } from "@/lib/relay-checkout";
import { STREAM_CREDIT_PACKS } from "@/lib/stream-credit-packs";
import { isMissingCouponError, openWithSaleCoupon, withSaleDiscount } from "@/lib/discount-checkout";

const sentry = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock("@/lib/sentry", () => ({ captureError: sentry.capture }));
const logged = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@/server/logger", () => ({ log: { error: logged.error, warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

type Params = Stripe.Checkout.SessionCreateParams;

/** A recursive freeze, so a function that writes through to its input throws (ESM is strict) instead of passing quietly. */
function deepFreeze<T>(x: T): T {
  if (x && typeof x === "object" && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x)) deepFreeze(v);
  }
  return x;
}

const base = (): Params => ({
  ui_mode: "embedded_page",
  mode: "payment",
  currency: "usd",
  line_items: [{ price: "price_x", quantity: 1 }],
  return_url: "https://example.test/back",
  allow_promotion_codes: true,
  automatic_tax: { enabled: true },
  metadata: { org_id: "o1" },
});

describe("withSaleDiscount", () => {
  it.each([null, undefined, ""] as const)("a falsy coupon (%j) returns today's params: the code box stays, no discounts key", (off) => {
    const input = deepFreeze(base());
    const out = withSaleDiscount(input, off);
    expect(out).toEqual(base());
    expect(out.allow_promotion_codes).toBe(true);
    expect("discounts" in out).toBe(false);
  });

  it("a coupon swaps the code box for discounts: the coupon, and NO allow_promotion_codes key at all", () => {
    const input = deepFreeze(base());
    const out = withSaleDiscount(input, "co_x");
    expect(out.discounts).toEqual([{ coupon: "co_x" }]);
    // The KEY is absent, not undefined: canonicalJson (the idempotency digest) counts a key, and Stripe reads the presence.
    expect("allow_promotion_codes" in out).toBe(false);
    expect(Object.keys(out)).not.toContain("allow_promotion_codes");
    // Every other key is exactly the input's.
    const { allow_promotion_codes: _dropped, ...rest } = base();
    expect(_dropped).toBe(true);
    expect(out).toEqual({ ...rest, discounts: [{ coupon: "co_x" }] });
    // And the input object was not touched (it is frozen, so a write would have thrown; assert the value too).
    expect(input).toEqual(base());
  });

  it("params that never carried a code box still come out without one when a coupon is set", () => {
    const { allow_promotion_codes: _gone, ...noBox } = base();
    expect(_gone).toBe(true);
    const out = withSaleDiscount(noBox as Params, "co_y");
    expect("allow_promotion_codes" in out).toBe(false);
    expect(out.discounts).toEqual([{ coupon: "co_y" }]);
  });
});

// ---- the two builders, on and off ---------------------------------------------------------------------------------

const PACK = STREAM_CREDIT_PACKS[0]!;
const passArgs = {
  priceId: "price_pass",
  orgId: "org-1",
  competitionId: "comp-1",
  passKey: "event_pass" as const,
  competitionName: "Spring Open",
  returnUrl: "https://example.test/upgrade?checkout=success&session_id={CHECKOUT_SESSION_ID}",
  customerEmail: "owner@example.test",
};
const relayArgs = { priceId: "price_pack", orgId: "org-1", pack: PACK, returnUrl: "https://example.test/credits", customerEmail: "owner@example.test" };

const BUILDERS: { name: string; build: (coupon?: string | null) => Params; key: (p: Params) => string }[] = [
  {
    name: "buildPassCheckoutParams",
    build: (c) => buildPassCheckoutParams({ ...passArgs, discountCouponId: c }),
    key: (p) => passCheckoutIdempotencyKey(p, { orgId: "org-1", competitionId: "comp-1", userId: "u-1", passKey: "event_pass" }),
  },
  {
    name: "buildRelayCheckoutParams",
    build: (c) => buildRelayCheckoutParams({ ...relayArgs, discountCouponId: c }),
    key: (p) => relayCheckoutIdempotencyKey(p, 1),
  },
];

describe("the pass and relay builders carry the sale coupon", () => {
  it("sweep: both builders x {off, on} (4 cells), and the off params are byte-for-byte what the builder made before the argument existed", () => {
    let checked = 0;
    for (const b of BUILDERS) {
      const off = b.build();
      // "Before the argument existed": the arg omitted, which is every pre-existing caller.
      expect(off.allow_promotion_codes, `${b.name} off`).toBe(true);
      expect("discounts" in off, `${b.name} off`).toBe(false);
      expect(canonicalJson(b.build(null)), `${b.name}: null is the same as omitted`).toBe(canonicalJson(off));
      expect(canonicalJson(b.build("")), `${b.name}: empty is the same as omitted`).toBe(canonicalJson(off));
      checked++;

      const on = b.build("co_sale");
      expect(on.discounts, `${b.name} on`).toEqual([{ coupon: "co_sale" }]);
      expect("allow_promotion_codes" in on, `${b.name} on`).toBe(false);
      // Nothing else moved: swapping the two keys back gives the off params exactly.
      const { discounts: _d, ...onRest } = on;
      expect(_d).toBeDefined();
      expect({ ...onRest, allow_promotion_codes: true }, `${b.name}: only the code box and the coupon differ`).toEqual(off);
      checked++;
    }
    console.info(`discount checkout builders: ${checked} cells checked`);
    expect(checked).toBe(BUILDERS.length * 2);
    expect(checked).toBe(4);
  });

  it("flipping the switch between two taps is a NEW idempotency key (the digest hashes the full params), never a replay of the other session", () => {
    let checked = 0;
    for (const b of BUILDERS) {
      expect(b.key(b.build("co_sale")), b.name).not.toBe(b.key(b.build()));
      // And the same state twice is the same key: a double tap still dedupes.
      expect(b.key(b.build("co_sale")), b.name).toBe(b.key(b.build("co_sale")));
      // A different coupon (a new percent) is a different request too.
      expect(b.key(b.build("co_a")), b.name).not.toBe(b.key(b.build("co_b")));
      checked++;
    }
    expect(checked).toBe(BUILDERS.length);
  });
});

// ---- a dead coupon -------------------------------------------------------------------------------------------------

/** The error Stripe answered for a Checkout Session naming a coupon that does not exist: measured against the sandbox on 2026-12-14. */
function noSuchCoupon(id = "co_gone"): Error {
  return Object.assign(new Error(`No such coupon: '${id}'`), {
    type: "StripeInvalidRequestError",
    code: "resource_missing",
    param: "discounts[0][coupon]",
    statusCode: 400,
  });
}

describe("isMissingCouponError", () => {
  it("is true for Stripe's measured 'No such coupon' answer", () => {
    expect(isMissingCouponError(noSuchCoupon())).toBe(true);
  });

  it.each([
    ["a missing PRICE (same code, other param)", Object.assign(new Error("No such price: 'price_x'"), { type: "StripeInvalidRequestError", code: "resource_missing", param: "line_items[0][price]" })],
    ["a missing customer", Object.assign(new Error("No such customer: 'cus_x'"), { type: "StripeInvalidRequestError", code: "resource_missing", param: "customer" })],
    ["another invalid request", Object.assign(new Error("Invalid currency"), { type: "StripeInvalidRequestError", code: "parameter_invalid_empty", param: "currency" })],
    ["a connection error", Object.assign(new Error("socket hang up"), { type: "StripeConnectionError" })],
    ["a plain Error", new Error("No such coupon: 'co_x'")],
    ["a string", "No such coupon"],
    ["null", null],
    ["undefined", undefined],
  ])("is false for %s", (_name, err) => {
    expect(isMissingCouponError(err)).toBe(false);
  });
});

describe("openWithSaleCoupon", () => {
  beforeEach(() => {
    sentry.capture.mockReset();
    logged.error.mockReset();
  });

  const build = (c: string | null) => withSaleDiscount(base(), c);
  const session = (id: string) => ({ id, client_secret: `secret_${id}` }) as Stripe.Checkout.Session;

  it("no coupon: one session request, with the code box, and no log", async () => {
    const open = vi.fn<(p: Params) => Promise<Stripe.Checkout.Session>>(async () => session("cs_1"));
    expect((await openWithSaleCoupon("event_pass", null, build, open)).id).toBe("cs_1");
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]![0].allow_promotion_codes).toBe(true);
    expect(logged.error).not.toHaveBeenCalled();
  });

  it("a live coupon: one request carrying the coupon", async () => {
    const open = vi.fn<(p: Params) => Promise<Stripe.Checkout.Session>>(async () => session("cs_2"));
    await openWithSaleCoupon("event_pass", "co_live", build, open);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]![0].discounts).toEqual([{ coupon: "co_live" }]);
    expect("allow_promotion_codes" in open.mock.calls[0]![0]).toBe(false);
  });

  it("a DEAD coupon: the first request is refused, the second opens WITHOUT the discount (code box back), and it is logged and reported loudly", async () => {
    const open = vi.fn(async (p: Params) => {
      if (p.discounts) throw noSuchCoupon("co_dead");
      return session("cs_retry");
    });
    const out = await openWithSaleCoupon("event_pass", "co_dead", build, open);
    expect(out.id).toBe("cs_retry");
    expect(open).toHaveBeenCalledTimes(2);
    expect(open.mock.calls[0]![0].discounts).toEqual([{ coupon: "co_dead" }]);
    expect("discounts" in open.mock.calls[1]![0]).toBe(false);
    expect(open.mock.calls[1]![0].allow_promotion_codes).toBe(true);
    expect(logged.error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logged.error.mock.calls[0])).toContain("co_dead");
    expect(sentry.capture).toHaveBeenCalledTimes(1);
  });

  it("the retry is a fresh params object: the idempotency digest of the retry differs from the first's, so the dead request's key is never reused with other params", async () => {
    const seen: string[] = [];
    const open = vi.fn(async (p: Params) => {
      seen.push(canonicalJson(p));
      if (p.discounts) throw noSuchCoupon();
      return session("cs_3");
    });
    await openWithSaleCoupon("event_pass", "co_gone", build, open);
    expect(seen).toHaveLength(2);
    expect(seen[0]).not.toBe(seen[1]);
  });

  it("a dead coupon is not retried when the SECOND request fails too: that error is the buyer's to see", async () => {
    const boom = Object.assign(new Error("Stripe is down"), { type: "StripeAPIError" });
    const open = vi.fn(async (p: Params) => {
      if (p.discounts) throw noSuchCoupon();
      throw boom;
    });
    await expect(openWithSaleCoupon("event_pass", "co_gone", build, open)).rejects.toBe(boom);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("any OTHER Stripe error with the coupon on is rethrown untouched and not retried (a retry would hide a real fault)", async () => {
    const other = Object.assign(new Error("No such price: 'price_x'"), { type: "StripeInvalidRequestError", code: "resource_missing", param: "line_items[0][price]" });
    const open = vi.fn(async () => {
      throw other;
    });
    await expect(openWithSaleCoupon("event_pass", "co_live", build, open)).rejects.toBe(other);
    expect(open).toHaveBeenCalledTimes(1);
    expect(logged.error).not.toHaveBeenCalled();
  });

  it("with NO coupon, a 'No such coupon' error is not ours to retry (nothing was attached): rethrown after one request", async () => {
    const err = noSuchCoupon();
    const open = vi.fn(async () => {
      throw err;
    });
    await expect(openWithSaleCoupon("event_pass", null, build, open)).rejects.toBe(err);
    expect(open).toHaveBeenCalledTimes(1);
  });
});
