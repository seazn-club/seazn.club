// <DiscountedPrice> — option A of the discount switch (spec 2026-12-13): the list price struck through, the sale price beside it,
// a lime "N% off" chip.
//
// Rendered through react-dom/server (vitest is `environment: "node"`, no jsdom); the component is hook-free by design, so it needs
// no provider harness and renders the same in a server page and in a client island. The dictionaries and the money formatter are
// REAL: the assertions are about the words and figures a buyer reads. The list prices come from the owner's ruling
// (`_owner-prices.ts`), and the sale figure is the one Stripe measured for it (Task 0: 2999 at 50% is 1500 off), never a number
// worked out by the code under test.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DiscountedPrice } from "@/components/discount-price";
import { SUPPORTED_CURRENCIES, formatMinor } from "@/lib/currency";
import { OWNER_PASS_PRICES } from "@/lib/__tests__/_owner-prices";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";

const FULL = OWNER_PASS_PRICES.usd;
/** What Stripe took off 2999 at 50% (Task 0's table), so the buyer pays FULL - this. */
const STRIPE_OFF_AT_50 = 1500;

const DICTS: Record<string, Dict> = { en: enUi as Dict, es: esUi as Dict, fr: frUi as Dict, nl: nlUi as Dict };

const render = (props: Partial<Parameters<typeof DiscountedPrice>[0]> = {}) =>
  renderToStaticMarkup(
    <DiscountedPrice fullMinor={FULL} percent={50} currency="usd" dict={DICTS.en!} {...props} />,
  );

/** The text content of the first element carrying `data-testid="id"`. */
const textOf = (markup: string, id: string): string => {
  const m = markup.match(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`));
  if (!m) throw new Error(`no element carries data-testid="${id}"`);
  return m[2]!.replace(/<[^>]*>/g, "");
};

describe("<DiscountedPrice> with no sale (the empty case)", () => {
  it("renders exactly the plain formatted price: no chip, no strike, no wrapper", () => {
    const markup = render({ percent: null });
    expect(markup).toBe(formatMinor(FULL, "usd"));
    expect(markup).not.toContain("discount-chip");
    expect(markup).not.toContain("price-was");
    expect(markup).not.toContain("<s");
  });

  it("puts the qualifier straight after the price, as the surface printed it before", () => {
    const suffix = <span className="per">/ event</span>;
    expect(render({ percent: null, suffix })).toBe(`${formatMinor(FULL, "usd")}<span class="per">/ event</span>`);
  });

  it("follows the caller's locale in the formatter, as formatMinor does", () => {
    expect(render({ percent: null, currency: "eur", fullMinor: 2799, locale: "fr" })).toBe(formatMinor(2799, "eur", "fr"));
  });

  it("holds for every currency (zero rendered would be a vacuous pass)", () => {
    let checked = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      const full = OWNER_PASS_PRICES[currency];
      expect(render({ percent: null, currency, fullMinor: full })).toBe(formatMinor(full, currency));
      checked++;
    }
    expect(checked).toBe(SUPPORTED_CURRENCIES.length);
  });
});

describe("<DiscountedPrice> on sale", () => {
  it("strikes the list price, shows the sale price, and says N% off from the dictionary", () => {
    const markup = render();
    expect(markup).toMatch(/<s [^>]*data-testid="price-was"/);
    expect(textOf(markup, "price-was")).toBe(formatMinor(FULL, "usd"));
    expect(textOf(markup, "price-now")).toBe(formatMinor(FULL - STRIPE_OFF_AT_50, "usd"));
    // The English copy, as the buyer reads it, and the very key it comes from.
    expect(textOf(markup, "discount-chip")).toBe("50% off");
    expect(textOf(markup, "discount-chip")).toBe((enUi as Record<string, string>)["discount.chip"]!.replace("{percent}", "50"));
  });

  it("reads the chip in each locale's own words (the percent is the only shared part)", () => {
    const seen = new Set<string>();
    for (const [locale, dict] of Object.entries(DICTS)) {
      const chip = textOf(render({ dict }), "discount-chip");
      expect(chip, locale).toBe((dict["discount.chip"] as string).replace("{percent}", "50"));
      expect(chip, locale).toContain("50");
      seen.add(chip);
    }
    // Four locales, four spellings: a locale that fell back to English would collapse this set.
    expect(seen.size).toBe(4);
  });

  it("names the old price for a screen reader, once, without reading the struck price a second time", () => {
    const markup = render();
    expect(markup).toContain(`<s data-testid="price-was" aria-hidden="true"`);
    expect(markup).toMatch(new RegExp(`<span class="sr-only">Was ${formatMinor(FULL, "usd").replace("$", "\\$")}</span>`));
  });

  it("keeps the figure whole and lets the qualifier wrap: nowrap sits on price-now alone, the group resets it to normal", () => {
    const markup = render({ suffix: <span data-per="x">/ event</span> });
    // The sale price, then the qualifier directly after it, inside one wrapper that is NOT nowrap...
    expect(markup).toMatch(/<span><span data-testid="price-now" class="whitespace-nowrap">[^<]*<\/span><span data-per="x">\/ event<\/span><\/span>/);
    // ...under a group that resets an inherited `white-space: nowrap` (the pricing ticket's price paragraph carries one) and wraps.
    expect(markup).toMatch(/^<span class="inline-flex flex-wrap [^"]*\bwhitespace-normal\b[^"]*">/);
    // Nothing else in the sale markup is nowrap but the figure and the chip.
    const nowrap = [...markup.matchAll(/<(\w+)([^>]*)class="[^"]*\bwhitespace-nowrap\b/g)].map((m) => `${m[1]}${m[2]}`.trim());
    expect(nowrap).toEqual(['span data-testid="price-now"', 'span data-testid="discount-chip"']);
  });

  it("follows the percent: 5% and 90% show their own figures (the band's ends)", () => {
    // Task 0 / hand-worked: 2999 at 5% is 150 off (149.95), at 90% is 2699 off (2699.1).
    expect(textOf(render({ percent: 5 }), "price-now")).toBe(formatMinor(FULL - 150, "usd"));
    expect(textOf(render({ percent: 90 }), "price-now")).toBe(formatMinor(FULL - 2699, "usd"));
    expect(textOf(render({ percent: 90 }), "discount-chip")).toBe("90% off");
  });

  it("takes a light or a dark surface's tone, and only the tone changes", () => {
    const dark = render({ tone: "dark" });
    const light = render({ tone: "light" });
    expect(dark).not.toBe(light);
    expect(dark.replace(/text-\[#bdb4e2\]/g, "T")).toBe(light.replace(/text-slate-500/g, "T"));
  });

  it("draws the struck price at the host's size: 'md' (the default, every marketing surface) is the 17px it always was; 'sm' (a console tile's body text) is text-xs, and nothing else differs", () => {
    const md = render();
    expect(md, "the default is the medium size, byte for byte").toBe(render({ size: "md" }));
    expect(md).toMatch(/<s [^>]*class="[^"]*\btext-\[17px\]/);
    const sm = render({ size: "sm" });
    expect(sm).toMatch(/<s [^>]*class="[^"]*\btext-xs\b/);
    expect(sm, "the small strike is not 17px").not.toContain("text-[17px]");
    expect(sm.replace("text-xs", "text-[17px]"), "only the strike's size changes").toBe(md);
    // The no-sale branch has no strike, so no size: it is the plain price either way.
    expect(render({ percent: null, size: "sm" })).toBe(render({ percent: null }));
  });

  it("works in every currency (each prints its own symbol, and the sale is below the list)", () => {
    let checked = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      const full = OWNER_PASS_PRICES[currency];
      const markup = render({ currency, fullMinor: full });
      expect(textOf(markup, "price-was")).toBe(formatMinor(full, currency));
      expect(textOf(markup, "price-now")).not.toBe(formatMinor(full, currency));
      checked++;
    }
    expect(checked).toBe(SUPPORTED_CURRENCIES.length);
  });

  it("refuses a percent the switch can never store, rather than drawing a guessed sale", () => {
    expect(() => render({ percent: 4 })).toThrow(RangeError);
    expect(() => render({ percent: 100 })).toThrow(RangeError);
  });
});
