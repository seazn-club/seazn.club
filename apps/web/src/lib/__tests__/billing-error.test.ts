// A billing API error never shows the server's own text (Task 15, local-walk finding F6: a raw Stripe "No such coupon: 'x'" reached
// the promo box). The screen shows a sentence CHOSEN from the status and the machine code, in the reader's language; the server's
// sentence is only logged. Pure and happy path: the click-and-fetch states a user reaches are Task 16's e2e, because vitest here has no DOM.
import { afterEach, describe, expect, it, vi } from "vitest";
import { billingErrorKey, postBilling, readBillingRefusal } from "../billing-error";
import { passCheckoutErrorKey } from "../pass-ladder";
import { CARD_DECLINED } from "../subscription-items";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";

const RAW = "No such coupon: 'x'";

afterEach(() => vi.restoreAllMocks());

describe("billingErrorKey", () => {
  it("a 409 not_on_sale gives the sentence the caller opted in to, and never borrows the Event Pass wording for another sellable", () => {
    const refused = { status: 409, code: "not_on_sale" };
    // A pass site opts in with the pass ladder's own key; this proves the key IS the ladder's, so the opt-in cannot drift from it.
    const passKey = "upgrade.buyError.notOnSale" as const;
    expect(passKey).toBe(passCheckoutErrorKey(409, "not_on_sale"));
    expect(billingErrorKey(refused, "billing.error.generic", passKey)).toBe(passKey);
    // A surface that did not opt in (the credit-pack top-up) gets its own fallback.
    expect(billingErrorKey(refused, "upgrade.buyError.generic")).toBe("upgrade.buyError.generic");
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

  it("an invalid promo code and an expired interval preview each read their own sentence, whatever the status", () => {
    // The wire codes are the contract with the usecases (server/usecases/billing-manage.ts), pinned there by literal as well.
    expect(billingErrorKey({ status: 400, code: "promo_invalid" }, "billing.promo.error")).toBe("billing.promo.invalid");
    expect(billingErrorKey({ status: 400, code: "interval_preview_expired" }, "billing.error.change")).toBe("billing.error.previewExpired");
    // The attach flow's own expiry code keeps the attach sentence: the two expiries are different truths.
    expect(billingErrorKey({ status: 409, code: "preview_expired" }, "billing.group.error")).toBe("billing.group.attach.previewExpired");
  });

  it("every key it can return exists in all four dictionaries", () => {
    const fallback = "billing.error.generic";
    const keys = [
      billingErrorKey({ status: 400, code: "promo_invalid" }, fallback),
      billingErrorKey({ status: 400, code: "interval_preview_expired" }, fallback),
      billingErrorKey({ status: 409, code: "not_on_sale" }, fallback, "upgrade.buyError.notOnSale"),
      billingErrorKey({ status: 409, code: CARD_DECLINED }, fallback),
      billingErrorKey({ status: 401 }, fallback),
      billingErrorKey({ status: 403 }, fallback),
      billingErrorKey({ status: 502 }, fallback),
      billingErrorKey({ status: null }, fallback),
    ];
    expect(keys).toHaveLength(8);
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

describe("postBilling", () => {
  const json = (body: unknown, status: number) => ({ status, ok: status < 400, json: () => Promise.resolve(body) }) as unknown as Response;

  it("a rejected fetch (offline) is a refusal with no status, not a throw out of the click handler", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const out = await postBilling("/api/billing/promo", { code: "X" }, () => Promise.reject(new TypeError("Failed to fetch")));
    expect(out).toEqual({ ok: false, status: null });
    expect(billingErrorKey(out as { status: null }, "billing.promo.error")).toBe("billing.promo.error");
  });

  it("a gateway page that is not JSON is a refusal with its status", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const html = { status: 502, ok: false, json: () => Promise.reject(new SyntaxError("Unexpected token <")) } as unknown as Response;
    expect(await postBilling("/api/billing/promo", {}, () => Promise.resolve(html))).toEqual({ ok: false, status: 502 });
  });

  it("an answered { ok: true } body comes back as it was, with the status; a refusal keeps only its status and code", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const ok = await postBilling("/api/billing/interval", {}, () => Promise.resolve(json({ ok: true, data: { requires_action: true, client_secret: "cs_1" } }, 200)));
    expect(ok).toEqual({ ok: true, status: 200, data: { requires_action: true, client_secret: "cs_1" } });
    const refused = await postBilling("/api/billing/promo", {}, () =>
      Promise.resolve(json({ ok: false, error: RAW, code: "promo_invalid" }, 400)),
    );
    expect(refused).toEqual({ ok: false, status: 400, code: "promo_invalid" });
  });
});
