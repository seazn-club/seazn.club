// A billing API error never shows the server's own text (Task 15, local-walk finding F6: a raw Stripe "No such coupon: 'x'" reached
// the promo box). The screen shows a sentence CHOSEN from the status and the machine code, in the reader's language; the server's
// sentence is only logged. Pure and happy path: the click-and-fetch states a user reaches are Task 16's e2e, because vitest here has no DOM.
import { afterEach, describe, expect, it, vi } from "vitest";
import { billingErrorKey, readBillingRefusal } from "../billing-error";
import { passCheckoutErrorKey } from "../pass-ladder";
import { CARD_DECLINED } from "../subscription-items";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";

const RAW = "No such coupon: 'x'";

afterEach(() => vi.restoreAllMocks());

describe("billingErrorKey", () => {
  it("a 409 not_on_sale gives the on-sale sentence the Event Pass door already uses", () => {
    // Expected from the pass ladder's own declaration, not typed here.
    expect(billingErrorKey({ status: 409, code: "not_on_sale" }, "billing.error.generic")).toBe(
      passCheckoutErrorKey(409, "not_on_sale"),
    );
  });

  it("a raw Stripe-shaped 502 gives the caller's own fallback, never the body's text (F6)", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const refusal = readBillingRefusal("/api/billing/promo", { status: 502 }, { ok: false, error: RAW });
    const key = billingErrorKey(refusal, "billing.promo.error");
    expect(key).toBe("billing.promo.error");
    // The sentence the screen renders is the dictionary's, in every locale, and none of them carries the raw text.
    for (const dict of [uiEn, uiEs, uiFr, uiNl] as Record<string, string>[]) {
      expect(dict[key]).toBeTypeOf("string");
      expect(dict[key]).not.toContain(RAW);
    }
  });

  it("401 and 403 give the signed-out and forbidden sentences", () => {
    expect(billingErrorKey({ status: 401 }, "billing.error.generic")).toBe("billing.error.signedOut");
    expect(billingErrorKey({ status: 403 }, "billing.error.generic")).toBe("billing.error.forbidden");
  });

  it("a forwarded card-decline code keeps the decline sentence", () => {
    expect(billingErrorKey({ status: 409, code: CARD_DECLINED }, "billing.group.error")).toBe("billing.cardDeclined");
  });

  it("every key it can return exists in all four dictionaries", () => {
    const fallback = "billing.error.generic";
    const keys = [
      billingErrorKey({ status: 409, code: "not_on_sale" }, fallback),
      billingErrorKey({ status: 409, code: CARD_DECLINED }, fallback),
      billingErrorKey({ status: 401 }, fallback),
      billingErrorKey({ status: 403 }, fallback),
      billingErrorKey({ status: 502 }, fallback),
      billingErrorKey({ status: null }, fallback),
    ];
    expect(keys).toHaveLength(6);
    for (const key of keys) {
      for (const [locale, dict] of Object.entries({ en: uiEn, es: uiEs, fr: uiFr, nl: uiNl }) as [string, Record<string, string>][]) {
        expect(dict[key], `${locale} ${key}`).toBeTypeOf("string");
      }
    }
  });
});

describe("readBillingRefusal", () => {
  it("reads the status and machine code, and sends the server's sentence to the console only", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const refusal = readBillingRefusal("/api/billing/promo", { status: 400 }, { ok: false, error: RAW, code: "x_code" });
    expect(refusal).toMatchObject({ status: 400, code: "x_code" });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls[0])).toContain(RAW);
    // The text is not on the object a site passes on to a renderer, so it cannot be rendered by accident.
    expect(Object.values(refusal)).not.toContain(RAW);
  });

  it("a response with no readable status (a hand-rolled double) is null, not undefined", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(readBillingRefusal("/api/billing/promo", {}, {}).status).toBeNull();
  });
});
