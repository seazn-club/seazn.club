// #329: `items.data[0]` is not "the single item" any more. A group with an
// extra-organisation rider or extra seats carries TWO items, Stripe does not
// promise which comes first, and the two report DIFFERENT `current_period_end`
// — measured at 2027-07-27 (annual plan) against 2026-08-27 (monthly rider) on
// one live test-mode subscription. Pure unit test: no DB, no Stripe.
import { describe, expect, it } from "vitest";
import Stripe from "stripe";
import {
  AUTHENTICATION_REQUIRED,
  CARD_DECLINED,
  authenticationRequiredError,
  cardDeclinedError,
  isAuthenticationRequired,
  isPaymentDecline,
  isPlanLine,
  isProrationLine,
  changeProrationLines,
  changeProrationMinor,
  itemCadence,
  planItem,
  raiseParams,
  isStripeRefusal,
  type InvoiceLine,
} from "@/lib/subscription-items";
import { HttpError } from "@/lib/errors";
import { ORG_ADDONS, ORG_ADDON_FEATURE_KEY } from "@/lib/org-addons";
import { SEAT_ADDON } from "@/lib/seat-addons";
import captured from "@/server/usecases/__tests__/fixtures/stripe-billing-lifecycle-events.json";

const item = (
  id: string,
  periodEnd: number,
  metadata: Record<string, string> = {},
): Stripe.SubscriptionItem =>
  ({
    id,
    current_period_end: periodEnd,
    metadata,
    // No `lookup_key`: the unexpanded-price shape, which is what forces both
    // isSeatAddonItem and isOrgAddonItem onto their metadata fallbacks — the
    // weaker of the two identifications, so the one worth pinning.
    price: { id: `price_${id}` },
  }) as unknown as Stripe.SubscriptionItem;

const sub = (items: Stripe.SubscriptionItem[]): Stripe.Subscription =>
  ({ items: { data: items } }) as unknown as Stripe.Subscription;

describe("planItem", () => {
  it("picks the plan item even when an add-on is FIRST in items.data (#329)", () => {
    const addon = item("si_addon", 1_787_000_000, { feature_key: ORG_ADDON_FEATURE_KEY });
    const plan = item("si_plan", 1_816_000_000);
    // Stripe does not guarantee order; the add-on landing first is what stamped
    // an annual group with the monthly rider's period end, eleven months early.
    expect(planItem(sub([addon, plan]))?.id).toBe("si_plan");
    expect(planItem(sub([addon, plan]))?.current_period_end).toBe(1_816_000_000);
  });

  it("ignores a seat add-on item (target_org_id + members.max, as extra-seats.ts stamps it)", () => {
    const seat = item("si_seat", 1_787_000_000, {
      target_org_id: "11111111-1111-1111-1111-111111111111",
      feature_key: SEAT_ADDON.featureKey,
    });
    const plan = item("si_plan", 1_816_000_000);
    expect(planItem(sub([seat, plan]))?.id).toBe("si_plan");
  });

  it("returns null rather than guessing when every item is an add-on", () => {
    const seat = item("si_seat", 1, {
      target_org_id: "11111111-1111-1111-1111-111111111111",
      feature_key: SEAT_ADDON.featureKey,
    });
    expect(planItem(sub([seat]))).toBeNull();
  });

  it("returns null on an empty subscription", () => {
    expect(planItem(sub([]))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// isPlanLine: the same identity for an INVOICE LINE
// ---------------------------------------------------------------------------
//
// The renewal true-up reads the plan's seat count off the invoice that was cut.
// It used to read `lines.data[0]`, which is the extra-organisation rider as
// often as not, so a renewal could record the rider's quantity as the plan's
// paid seats. A line carries no item metadata (Stripe puts the SUBSCRIPTION's
// metadata there), so the identity goes through the line's price lookup key,
// which the captured webhook payloads carry.

/** A subscription-item line in the shape the captured webhook payloads use:
 *  the legacy `price` object beside the current `parent` block. */
const line = (
  quantity: number,
  lookupKey: string | null,
  over: { proration?: boolean; parentType?: string; legacyProration?: boolean } = {},
): InvoiceLine =>
  ({
    object: "line_item",
    quantity,
    ...(lookupKey === null ? {} : { price: { id: `price_${lookupKey}`, lookup_key: lookupKey } }),
    ...(over.legacyProration === undefined ? {} : { proration: over.legacyProration }),
    parent: {
      type: over.parentType ?? "subscription_item_details",
      subscription_item_details: {
        proration: over.proration ?? false,
        subscription_item: "si_x",
      },
    },
  }) as unknown as InvoiceLine;

const riderKey = ORG_ADDONS.find((e) => e.planKey === "pro")!.lookupKey;

describe("isPlanLine", () => {
  const rows: [string, InvoiceLine, boolean][] = [
    ["the plan's own line", line(3, "seazn_pro_monthly"), true],
    ["the extra-organisation rider", line(2, riderKey), false],
    ["a seat add-on", line(1, SEAT_ADDON.lookupKey), false],
    ["a proration of the plan (last period's adjustment)", line(3, "seazn_pro_monthly", { proration: true }), false],
    ["a proration flagged the legacy way", line(3, "seazn_pro_monthly", { legacyProration: true }), false],
    ["a one-off invoice item", line(1, "seazn_pro_monthly", { parentType: "invoice_item_details" }), false],
    // By elimination, like planItem: a line with no add-on marker is the plan.
    ["a bare line with no price on it", { quantity: 4 } as unknown as InvoiceLine, true],
  ];
  it.each(rows)("%s", (_n, l, want) => expect(isPlanLine(l)).toBe(want));

  it("the rider key it eliminates is the catalog's, and both answers are in the table", () => {
    expect(riderKey).toMatch(/extra_org/);
    expect(rows.filter(([, , w]) => w).length).toBeGreaterThan(0);
    expect(rows.filter(([, , w]) => !w).length).toBeGreaterThan(0);
    expect(rows.length).toBe(7);
  });

  it("calls every line of every captured paid invoice a plan line (real Stripe payloads)", () => {
    // Every captured group had no add-on, so every line there IS the plan's.
    // Proves the predicate reads the shape Stripe actually sends, not just the
    // one built above.
    let checked = 0;
    for (const ev of Object.values(captured.events) as {
      type: string;
      data: { object: { lines?: { data: unknown[] } } };
    }[]) {
      if (ev.type !== "invoice.payment_succeeded") continue;
      for (const l of ev.data.object.lines?.data ?? []) {
        expect(isPlanLine(l as InvoiceLine)).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(5);
  });
});

// isProrationLine / changeProrationMinor: what one change adds to the next
// invoice (defect D9-1, 2026-11-23)
// ---------------------------------------------------------------------------
//
// At the pinned API version (lib/stripe.ts, 2026-06-24.dahlia) an invoice line
// has NO top-level `proration`: the flag is `parent.subscription_item_details
// .proration` (measured against the sandbox). A reader of the top-level field
// summed 0 for every monthly attach, so the create-org button said "free"
// while Stripe booked the proration onto the next invoice. And a preview of a
// change lists every proration ALREADY pending on the subscription beside the
// change's own (measured: after a raise to 2, a preview of a raise to 3 lists
// the four lines of both), each naming its invoice item.

/** A preview line exactly as the sandbox sends it at dahlia: the flag ONLY on
 *  the parent, the invoice item named there too. */
const dahlia = (amount: number, invoiceItem: string, proration = true): InvoiceLine =>
  ({
    object: "line_item",
    amount,
    parent: {
      type: "subscription_item_details",
      subscription_item_details: { proration, invoice_item: proration ? invoiceItem : null, subscription_item: "si_x" },
    },
  }) as unknown as InvoiceLine;

describe("isProrationLine", () => {
  const rows: [string, InvoiceLine, boolean][] = [
    ["a dahlia proration line (flag only under parent)", dahlia(-1499, "ii_1"), true],
    ["a dahlia period line", dahlia(1499, "ii_2", false), false],
    ["a legacy line flagged only at the top level", { amount: 699, proration: true } as unknown as InvoiceLine, true],
    ["a captured-webhook line with both, both true", line(2, "seazn_pro_monthly", { proration: true, legacyProration: true }), true],
    ["a line with neither flag", { amount: 699 } as unknown as InvoiceLine, false],
  ];
  it("answers every row, and the table holds both answers", () => {
    let checked = 0;
    for (const [label, l, want] of rows) {
      expect(isProrationLine(l), label).toBe(want);
      checked++;
    }
    expect(checked).toBe(rows.length);
    expect(rows.filter((r) => r[2]).length).toBeGreaterThan(0);
    expect(rows.filter((r) => !r[2]).length).toBeGreaterThan(0);
  });
});

describe("changeProrationMinor", () => {
  // The sandbox's own preview of a monthly raise 2 -> 3 on Pro (tiers 1499 /
  // 699), taken after a raise 1 -> 2 left its two lines pending: the change's
  // own pair nets one tier-2 seat; the earlier pair is another.
  const earlier = [dahlia(-1499, "ii_old_a"), dahlia(2198, "ii_old_b")];
  const own = [dahlia(-2198, "ii_new_a"), dahlia(2897, "ii_new_b")];
  const period = [dahlia(1499, "", false), dahlia(1398, "", false)];

  it("a first change: its own proration lines, not the period lines", () => {
    expect(changeProrationMinor([...own, ...period], new Set())).toBe(699);
  });
  it("a later change in the same period: its own lines only, not what is already pending", () => {
    const lines = [...own, ...earlier, ...period];
    expect(changeProrationMinor(lines, new Set(["ii_old_a", "ii_old_b"]))).toBe(699);
    // The positive pair: unaware of what is pending, it prices the change twice.
    expect(changeProrationMinor(lines, new Set())).toBe(1398);
  });
  it("an empty preview, and one with nothing prorated, cost nothing", () => {
    expect(changeProrationMinor([], new Set())).toBe(0);
    expect(changeProrationMinor(period, new Set())).toBe(0);
  });

  // The count is what tells "nothing to pay" (own lines that sum to nothing) from "nothing readable" (no own line at all): both sum 0.
  it("changeProrationLines: counts the change's own lines, which the sum alone cannot tell from none", () => {
    expect(changeProrationLines([...own, ...earlier, ...period], new Set(["ii_old_a", "ii_old_b"]))).toHaveLength(2);
    const netsToNothing = [dahlia(-699, "ii_z_a"), dahlia(699, "ii_z_b")];
    expect(changeProrationLines(netsToNothing, new Set())).toHaveLength(2);
    expect(changeProrationMinor(netsToNothing, new Set())).toBe(0);
    // Nothing of its own: only the period lines, or only what an earlier change left pending, or no line at all.
    expect(changeProrationLines(period, new Set())).toHaveLength(0);
    expect(changeProrationLines(earlier, new Set(["ii_old_a", "ii_old_b"]))).toHaveLength(0);
    expect(changeProrationLines([], new Set())).toHaveLength(0);
  });
});

// The extra-organisation rider bills on the plan item's
// cycle, so the plan item's cadence picks the rider price. Read from the price
// Stripe sends (`price.recurring`); anything that is not a plain month or year
// is a bill we do not price, and refusing beats guessing a cadence.
describe("itemCadence", () => {
  type CapturedEvent = {
    type: string;
    data: {
      object: { items?: { data: Stripe.SubscriptionItem[] } };
      previous_attributes?: { items?: { data: Stripe.SubscriptionItem[] } };
    };
  };
  const switchToAnnual = (captured.events as unknown as Record<string, CapturedEvent>)[
    "subscription.updated.interval_switch_to_annual"
  ]!;

  it("reads month and year off the plan item Stripe actually sends", () => {
    // The real interval switch: the item is yearly now, monthly before.
    const now = switchToAnnual.data.object.items!.data[0]!;
    const before = switchToAnnual.data.previous_attributes!.items!.data[0]!;
    expect(itemCadence(now)).toBe("year");
    expect(itemCadence(before)).toBe("month");
  });

  it("answers for EVERY plan item in the captured payloads", () => {
    let checked = 0;
    for (const ev of Object.values(captured.events) as unknown as CapturedEvent[]) {
      for (const it of ev.data.object.items?.data ?? []) {
        const interval = (it.price as Stripe.Price).recurring!.interval;
        expect(itemCadence(it)).toBe(interval);
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(5);
  });

  it("refuses a cadence it does not price instead of guessing one", () => {
    const real = switchToAnnual.data.object.items!.data[0]!;
    const withRecurring = (recurring: unknown) =>
      ({ ...real, price: { ...real.price, recurring } }) as unknown as Stripe.SubscriptionItem;
    // A daily plan: not a cadence any rider is sold on.
    expect(() => itemCadence(withRecurring({ interval: "day", interval_count: 1 }))).toThrow(
      expect.objectContaining({ status: 500, message: "Plan item has no month/year interval." }),
    );
    expect(() => itemCadence(withRecurring({ interval: "week", interval_count: 1 }))).toThrow(HttpError);
    // Every three months is "month" by name and not a monthly bill.
    expect(() => itemCadence(withRecurring({ interval: "month", interval_count: 3 }))).toThrow(HttpError);
    // A one-time price, and an item whose price never arrived.
    expect(() => itemCadence(withRecurring(null))).toThrow(HttpError);
    expect(() =>
      itemCadence({ id: "si_bare", metadata: {} } as unknown as Stripe.SubscriptionItem),
    ).toThrow(HttpError);
  });
});

// On a YEARLY bill every raise is invoiced and charged at
// once (`always_invoice`), and a payment Stripe cannot collect rejects the
// update (`error_if_incomplete`) so the caller can refuse and undo. A monthly
// bill keeps `create_prorations`: the raise lands on the next invoice, at most
// a month away. The expected values are the spec's own words.
describe("raiseParams", () => {
  it("a yearly raise is invoiced now and refused when it cannot be paid", () => {
    expect(raiseParams("year")).toStrictEqual({
      proration_behavior: "always_invoice",
      payment_behavior: "error_if_incomplete",
    });
  });

  it("a monthly raise is prorated onto the next invoice and nothing else", () => {
    // toStrictEqual: a stray `payment_behavior` on the monthly path would make
    // Stripe refuse a raise that charges nothing today.
    expect(raiseParams("month")).toStrictEqual({ proration_behavior: "create_prorations" });
  });
});

// A declined yearly raise must read as a DECLINE (refuse 409, undo), never as a
// generic Stripe failure (502) or a crash (500). The rows are real SDK error
// objects, built the way the SDK builds them from a response (`generate`), so
// a field the SDK renames breaks this table rather than production.
describe("isPaymentDecline", () => {
  const v1 = (raw: Record<string, unknown>) =>
    Stripe.errors.StripeError.generate(raw as Parameters<typeof Stripe.errors.StripeError.generate>[0]);
  const rows: [label: string, err: unknown, decline: boolean][] = [
    ["a 402 card error (the SDK's StripeCardError)", v1({ statusCode: 402, type: "card_error", code: "card_declined", message: "declined" }), true],
    ["a 402 with no code at all", v1({ statusCode: 402, type: "card_error", message: "declined" }), true],
    // Review Focus 3: 3-D Secure under error_if_incomplete is refused like a decline.
    ["authentication_required on a non-card error class", v1({ statusCode: 400, type: "invalid_request_error", code: "authentication_required", message: "auth" }), true],
    ["insufficient_funds", v1({ statusCode: 400, type: "invalid_request_error", code: "insufficient_funds", message: "funds" }), true],
    ["expired_card", v1({ statusCode: 400, type: "invalid_request_error", code: "expired_card", message: "expired" }), true],
    // The code an invoice payment needing 3-D Secure carries, on the class it
    // arrives as: the CODE branch, not the card-error class, decides this row.
    ["invoice_payment_intent_requires_action", v1({ statusCode: 400, type: "invalid_request_error", code: "invoice_payment_intent_requires_action", message: "pi" }), true],
    // Not in the SDK's error-code list, so no Stripe answer carries it.
    ["a code the SDK does not declare", v1({ statusCode: 400, type: "invalid_request_error", code: "subscription_payment_intent_invalid_parameter", message: "pi" }), false],
    ["a payment intent that needs action", v1({ statusCode: 400, type: "invalid_request_error", message: "pi", payment_intent: { id: "pi_1", status: "requires_action" } }), true],
    ["a payment intent with no usable method", v1({ statusCode: 400, type: "invalid_request_error", message: "pi", payment_intent: { id: "pi_2", status: "requires_payment_method" } }), true],
    ["a Stripe 500 (StripeAPIError)", v1({ statusCode: 500, type: "api_error", message: "boom" }), false],
    ["a Stripe 400 with an unrelated code", v1({ statusCode: 400, type: "invalid_request_error", code: "resource_missing", message: "gone" }), false],
    ["a payment intent that succeeded", v1({ statusCode: 400, type: "invalid_request_error", message: "pi", payment_intent: { id: "pi_3", status: "succeeded" } }), false],
    ["a plain Error", new Error("boom"), false],
    // Not a Stripe error, whatever its code says: a decline is Stripe's verdict.
    ["a plain object carrying a decline code", { code: "card_declined" }, false],
    ["null", null, false],
    ["a string", "card_declined", false],
  ];

  it("answers every row, and the table holds both answers", () => {
    let checked = 0;
    for (const [label, err, decline] of rows) {
      expect(isPaymentDecline(err), label).toBe(decline);
      checked++;
    }
    // Anti-vacuity: every row ran, and neither answer is missing from the table.
    expect(checked).toBe(rows.length);
    expect(rows.filter((r) => r[2]).length).toBeGreaterThan(0);
    expect(rows.filter((r) => !r[2]).length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => r[0])).size).toBe(rows.length);
  });

  it("the refusal a decline becomes is a 409 carrying the machine code", () => {
    const err = cardDeclinedError();
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(409);
    expect(err.code).toBe(CARD_DECLINED);
    expect(CARD_DECLINED).toBe("card_declined");
    expect(err.message).toBe("Your card was declined. Update your payment method and try again.");
  });
});

// A raise the payer's BANK wants confirmed (3-D Secure) is refused and undone
// exactly like a decline — money behaviour unchanged — but told apart, so the
// payer is not told their card was declined (defect D9-3, 2026-11-23).
describe("isAuthenticationRequired", () => {
  const v1 = (raw: Record<string, unknown>) =>
    Stripe.errors.StripeError.generate(raw as Parameters<typeof Stripe.errors.StripeError.generate>[0]);
  const rows: [label: string, err: unknown, sca: boolean][] = [
    // The sandbox's own answer for pm_card_authenticationRequired on a yearly raise (2026-11-23): not in the SDK's code list.
    ["the sandbox's answer: subscription_payment_intent_requires_action", v1({ statusCode: 402, type: "card_error", code: "subscription_payment_intent_requires_action", message: "action" }), true],
    ["authentication_required", v1({ statusCode: 402, type: "card_error", code: "authentication_required", message: "auth" }), true],
    ["a decline whose decline_code is authentication_required", v1({ statusCode: 402, type: "card_error", code: "card_declined", decline_code: "authentication_required", message: "auth" }), true],
    ["invoice_payment_intent_requires_action", v1({ statusCode: 400, type: "invalid_request_error", code: "invoice_payment_intent_requires_action", message: "pi" }), true],
    ["a payment intent that needs action", v1({ statusCode: 400, type: "invalid_request_error", message: "pi", payment_intent: { id: "pi_1", status: "requires_action" } }), true],
    // The sandbox's answer for pm_card_chargeCustomerFail: a decline, not a confirmation.
    ["a plain decline (generic_decline)", v1({ statusCode: 402, type: "card_error", code: "card_declined", decline_code: "generic_decline", message: "declined" }), false],
    ["insufficient_funds", v1({ statusCode: 402, type: "card_error", code: "insufficient_funds", message: "funds" }), false],
    ["a payment intent with no usable method", v1({ statusCode: 400, type: "invalid_request_error", message: "pi", payment_intent: { id: "pi_2", status: "requires_payment_method" } }), false],
    ["a Stripe 500", v1({ statusCode: 500, type: "api_error", message: "boom" }), false],
    ["a plain object carrying the code", { code: "authentication_required" }, false],
    ["null", null, false],
  ];

  it("answers every row; every confirmation is also a payment refusal (refused and undone like a decline)", () => {
    let checked = 0;
    for (const [label, err, sca] of rows) {
      expect(isAuthenticationRequired(err), label).toBe(sca);
      if (sca) expect(isPaymentDecline(err), `${label} is refused and undone`).toBe(true);
      checked++;
    }
    expect(checked).toBe(rows.length);
    expect(rows.filter((r) => r[2]).length).toBeGreaterThan(0);
    expect(rows.filter((r) => !r[2]).length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => r[0])).size).toBe(rows.length);
  });

  it("the refusal is a 409 carrying its own code, with the copy for the path that refused", () => {
    const payer = authenticationRequiredError("organisation");
    expect(payer).toBeInstanceOf(HttpError);
    expect(payer.status).toBe(409);
    expect(payer.code).toBe(AUTHENTICATION_REQUIRED);
    expect(AUTHENTICATION_REQUIRED).toBe("authentication_required");
    expect(payer.message).toBe(
      "Your bank asked to confirm this payment. Nothing was charged and the organisation was not added. Confirm payments are possible from this device, or use another card, then try again.",
    );
    const staff = authenticationRequiredError("places");
    expect(staff.status).toBe(409);
    expect(staff.code).toBe(AUTHENTICATION_REQUIRED);
    expect(staff.message).toMatch(/^The payer's bank asked to confirm this payment\. Nothing was charged and the places were not changed\./);
  });
});

// After a Stripe write was SENT and threw: did Stripe refuse it (nothing
// applied), or is its result unknown? The attach treats a refusal as nothing
// applied, and puts the item back and reports otherwise, so a misread here is
// either a missed phantom charge or a needless report. Real SDK error objects.
describe("isStripeRefusal", () => {
  const v1 = (raw: Record<string, unknown>) =>
    Stripe.errors.StripeError.generate(raw as Parameters<typeof Stripe.errors.StripeError.generate>[0]);
  const rows: [label: string, err: unknown, refused: boolean][] = [
    ["a 402 decline", v1({ statusCode: 402, type: "card_error", code: "card_declined", message: "declined" }), true],
    ["a 400 invalid request", v1({ statusCode: 400, type: "invalid_request_error", message: "bad" }), true],
    ["a 400 idempotency-key mismatch", v1({ statusCode: 400, type: "idempotency_error", message: "keys" }), true],
    ["a 404", v1({ statusCode: 404, type: "invalid_request_error", code: "resource_missing", message: "gone" }), true],
    // A 409 or a 429 may answer the SDK's automatic RE-SEND (same idempotency
    // key) while the FIRST send is still running at Stripe, so it says nothing
    // about whether that first send applied.
    ["a 409 idempotency conflict (a re-send while the first still runs)", v1({ statusCode: 409, type: "idempotency_error", message: "in progress" }), false],
    ["a 409 with any other type", v1({ statusCode: 409, type: "invalid_request_error", code: "lock_timeout", message: "conflict" }), false],
    ["a 429 rate limit", v1({ statusCode: 429, type: "rate_limit_error", code: "rate_limit", message: "slow" }), false],
    ["a 429 lock timeout", v1({ statusCode: 429, type: "invalid_request_error", code: "lock_timeout", message: "locked" }), false],
    ["a 403", v1({ statusCode: 403, type: "invalid_request_error", message: "forbidden" }), true],
    // Stripe documents a 500's result as indeterminate.
    ["a 500 api_error", v1({ statusCode: 500, type: "api_error", message: "boom" }), false],
    ["a 503", v1({ statusCode: 503, type: "api_error", message: "busy" }), false],
    ["an api_error with no status", v1({ type: "api_error", message: "boom" }), false],
    ["a dropped connection", new Stripe.errors.StripeConnectionError({ message: "socket hang up" }), false],
    ["a plain Error", new Error("socket hang up"), false],
    ["a non-Stripe object with a 4xx status", { statusCode: 400 }, false],
  ];

  it("answers every row, and the table holds both answers", () => {
    let checked = 0;
    for (const [label, err, refused] of rows) {
      expect(isStripeRefusal(err), label).toBe(refused);
      checked++;
    }
    expect(checked).toBe(rows.length);
    expect(rows.filter((r) => r[2]).length).toBeGreaterThan(0);
    expect(rows.filter((r) => !r[2]).length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => r[0])).size).toBe(rows.length);
  });
});
