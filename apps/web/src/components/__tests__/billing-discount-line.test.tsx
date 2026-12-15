// The discount line under Your plan's price (plan-billing-redesign PR 6, Task 9; addendum 2026-12-14 section 2.3): "35% off your first
// payment, applied to your Dec 28, 2026 invoice", only while the discount is unspent. Server-rendered (hook-free), so it is asserted as markup.
//
// The Stripe objects are the ones lib/__tests__/billing-manage.test.ts measured: a 35 percent sale on a 128.99 list invoice reads 83.84, with
// 45.15 off. Expected sentences come from the dictionary's own templates, filled with the date and figures spelled out here.
// Another sport: N/A, a billing line has no sport input.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BillingDiscountLine } from "../billing-discount-line";
import { discountSummary, upcomingFrom, type DiscountSummary } from "@/lib/billing-manage";
import { t } from "@/lib/i18n-runtime";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";

const coupon = (c: Record<string, unknown>): DiscountSummary =>
  discountSummary([{ id: "di_1", source: { type: "coupon", coupon: { id: "co_1", name: "Pro sale", ...c } }, promotion_code: null }])!;

const carries = upcomingFrom({ total: 8384, subtotal: 12899, currency: "usd", total_discount_amounts: [{ amount: 4515 }] });
const spent = upcomingFrom({ total: 12899, subtotal: 12899, currency: "usd", total_discount_amounts: [] });
const DATE_ISO = "2026-12-28T10:00:00.000Z";

const render = (p: { discount: DiscountSummary | null; upcoming: typeof carries | null; dateIso?: string | null; dict?: typeof enUi; locale?: "en" | "es" }) =>
  renderToStaticMarkup(
    <BillingDiscountLine
      discount={p.discount}
      upcoming={p.upcoming}
      dateIso={p.dateIso === undefined ? DATE_ISO : p.dateIso}
      dict={(p.dict ?? enUi) as never}
      locale={p.locale ?? "en"}
    />,
  );

describe("BillingDiscountLine", () => {
  it("a one-payment percent sale reads 'off your first payment', with the invoice's date", () => {
    const html = render({ discount: coupon({ percent_off: 35, duration: "once" }), upcoming: carries });
    expect(html).toContain('data-testid="discount-line"');
    expect(html).toContain(t(enUi, "billing.discount.lineFirst", { percent: 35, date: "Dec 28, 2026" }));
  });

  it("a one-month repeating coupon is the same first-payment sentence; a longer one drops 'first payment'", () => {
    expect(render({ discount: coupon({ percent_off: 35, duration: "repeating", duration_in_months: 1 }), upcoming: carries })).toContain(
      t(enUi, "billing.discount.lineFirst", { percent: 35, date: "Dec 28, 2026" }),
    );
    const three = render({ discount: coupon({ percent_off: 35, duration: "repeating", duration_in_months: 3 }), upcoming: carries });
    expect(three).toContain(t(enUi, "billing.discount.line", { percent: 35, date: "Dec 28, 2026" }));
    expect(three, "the first-payment sentence is for a coupon that covers one payment").not.toContain(t(enUi, "billing.discount.lineFirst", { percent: 35, date: "Dec 28, 2026" }));
  });

  it("an amount coupon names the amount the next invoice takes off", () => {
    const amount = coupon({ amount_off: 4515, currency: "usd", duration: "once" });
    expect(render({ discount: amount, upcoming: carries })).toContain(t(enUi, "billing.discount.lineAmount", { amount: "$45.15", date: "Dec 28, 2026" }));
  });

  it("is in the active language", () => {
    const html = render({ discount: coupon({ percent_off: 35, duration: "once" }), upcoming: carries, dict: esUi as never, locale: "es" });
    const date = new Intl.DateTimeFormat("es", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(DATE_ISO));
    expect(html).toContain(t(esUi, "billing.discount.lineFirst", { percent: 35, date }));
    expect(esUi["billing.discount.lineFirst"]).not.toBe(enUi["billing.discount.lineFirst"]);
  });

  it("draws nothing once the next invoice no longer carries the discount, or when Stripe could not be asked, or with no discount", () => {
    const once = coupon({ percent_off: 35, duration: "once" });
    // The positive pair, so an empty answer cannot come from a blank render.
    expect(render({ discount: once, upcoming: carries })).not.toBe("");
    expect(render({ discount: once, upcoming: spent })).toBe("");
    expect(render({ discount: once, upcoming: null })).toBe("");
    expect(render({ discount: null, upcoming: carries })).toBe("");
  });
});
