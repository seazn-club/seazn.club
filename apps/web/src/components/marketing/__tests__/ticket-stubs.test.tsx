// The home page's three ticket stubs under the discount switch (spec 2026-12-13, Task 3, option A).
//
// `ticketTiers` keeps returning LIST prices (it is not touched by the switch); the stub component draws the sale over the Event Pass
// stub alone. With the switch OFF every stub is what it was before the switch existed, byte for byte: the pass price line is
// pinned below as the literal markup the page printed before this wave, captured from the tree before the change.
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// The on-sale registry (config/on-sale.json), mutable so a test can take the Event Pass off sale. The REAL `onSale` reads it.
const sale = vi.hoisted(() => ({ event_pass: true, stream_pack_1: true, stream_pack_5: true, stream_pack_20: true, credits_10: true, credits_25: true, credits_50: true, credits_100: true, seazn_hosted: true }));
vi.mock("@/config/on-sale.json", () => ({ default: sale }));

import { TicketStubs } from "../ticket-stubs";
import { formatMinor, SUPPORTED_CURRENCIES, type Currency } from "@/lib/currency";
import { OWNER_PASS_PRICES } from "@/lib/__tests__/_owner-prices";
import enMarketing from "@/dictionaries/en/marketing.json";
import esMarketing from "@/dictionaries/es/marketing.json";
import frMarketing from "@/dictionaries/fr/marketing.json";
import nlMarketing from "@/dictionaries/nl/marketing.json";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";

const LOCALES = ["en", "es", "fr", "nl"] as const;
const MARKETING = { en: enMarketing, es: esMarketing, fr: frMarketing, nl: nlMarketing } as Record<string, Dict>;
const UI = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as Record<string, Dict>;
/** What Stripe took off the pass at 50% in each currency (Task 0's 48-row table: usd 2999, eur 2799, gbp 2499, inr 149900). */
const STRIPE_OFF_AT_50: Record<Currency, number> = { usd: 1500, eur: 1400, gbp: 1250, inr: 74950 };

const str = (dict: Dict, key: string): string => dict[key] as string;

function stubs(opts: { currency?: Currency; lang?: string; percent?: number | null } = {}): string {
  const { currency = "usd", lang = "en", percent = null } = opts;
  return renderToStaticMarkup(
    <TicketStubs
      currency={currency}
      dict={MARKETING[lang]!}
      matrix={{}}
      locale={lang}
      discount={percent === null ? null : { percent, dict: UI[lang]! }}
    />,
  );
}

/** The three stubs' price paragraphs, in order (community, pass, pro). */
const priceLines = (markup: string): string[] =>
  [...markup.matchAll(/<p class="mk-display my-1 text-4xl[^>]*>[\s\S]*?<\/p>/g)].map((m) => m[0]);

const textIn = (html: string, id: string): string => {
  const m = new RegExp(`data-testid="${id}"[^>]*>([^<]*)<`).exec(html);
  if (!m) throw new Error(`no ${id} in ${html}`);
  return m[1]!;
};

afterEach(() => {
  sale.event_pass = true;
});

describe("home ticket stubs, switch OFF", () => {
  it("the pass stub's price line is the literal markup printed before the switch existed", () => {
    const [, pass] = priceLines(stubs());
    expect(pass).toBe(
      `<p class="mk-display my-1 text-4xl font-bold tabular-nums text-[var(--mk-cream)]"><span class="mr-1 align-middle text-xs font-semibold uppercase tracking-[0.12em] text-[#b7aede]">${str(enMarketing, "pricing.pass.from")}</span>${formatMinor(OWNER_PASS_PRICES.usd, "usd")}<span class="text-base font-medium text-[#b7aede]">${str(enMarketing, "home.stub.once")}</span></p>`,
    );
  });

  it("is the same markup whether the discount prop is absent or null, with no chip or strike anywhere (every currency and language)", () => {
    let checked = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      for (const lang of LOCALES) {
        const absent = renderToStaticMarkup(<TicketStubs currency={currency} dict={MARKETING[lang]!} matrix={{}} locale={lang} />);
        const nulled = stubs({ currency, lang });
        expect(nulled, `${currency} ${lang}`).toBe(absent);
        for (const probe of ["discount-chip", "price-was", "price-now", "<s "]) expect(nulled, `${currency} ${lang} ${probe}`).not.toContain(probe);
        expect(priceLines(nulled)[1], `${currency} ${lang}: the pass price`).toContain(formatMinor(OWNER_PASS_PRICES[currency], currency));
        checked++;
      }
    }
    expect(checked).toBe(SUPPORTED_CURRENCIES.length * LOCALES.length);
  });
});

describe("home ticket stubs, Event Pass on sale", () => {
  it("strikes the pass's list price, shows the sale price and chip, and keeps 'from' and 'once' around them", () => {
    const [community, pass, pro] = priceLines(stubs({ percent: 50 }));
    expect(textIn(pass!, "price-was")).toBe(formatMinor(OWNER_PASS_PRICES.usd, "usd"));
    expect(textIn(pass!, "price-now")).toBe(formatMinor(OWNER_PASS_PRICES.usd - STRIPE_OFF_AT_50.usd, "usd"));
    expect(textIn(pass!, "discount-chip")).toBe("50% off");
    expect(pass).toContain(`>${str(enMarketing, "pricing.pass.from")}</span>`);
    expect(pass).toContain(`${str(enMarketing, "home.stub.once")}</span>`);
    // The other two stubs are exactly what they were.
    const [offCommunity, , offPro] = priceLines(stubs());
    expect(community).toBe(offCommunity);
    expect(pro).toBe(offPro);
  });

  it("changes nothing on the page but the pass stub's price line", () => {
    const off = stubs();
    const on = stubs({ percent: 50 });
    expect(on).not.toBe(off);
    expect(on.replace(priceLines(on)[1]!, priceLines(off)[1]!)).toBe(off);
  });

  it("shows each currency's Stripe-charged amount and each locale's own chip wording", () => {
    let checked = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      for (const lang of LOCALES) {
        const pass = priceLines(stubs({ currency, lang, percent: 50 }))[1]!;
        expect(textIn(pass, "price-was"), `${currency} ${lang}`).toBe(formatMinor(OWNER_PASS_PRICES[currency], currency));
        expect(textIn(pass, "price-now"), `${currency} ${lang}`).toBe(formatMinor(OWNER_PASS_PRICES[currency] - STRIPE_OFF_AT_50[currency], currency));
        expect(textIn(pass, "discount-chip"), `${currency} ${lang}`).toBe(str(UI[lang]!, "discount.chip").replace("{percent}", "50"));
        checked++;
      }
    }
    expect(checked).toBe(SUPPORTED_CURRENCIES.length * LOCALES.length);
    expect(new Set(LOCALES.map((l) => str(UI[l]!, "discount.chip"))).size, "four locales, four wordings").toBe(4);
  });

  it("follows the percent", () => {
    expect(textIn(priceLines(stubs({ percent: 5 }))[1]!, "price-now")).toBe(formatMinor(OWNER_PASS_PRICES.usd - 150, "usd"));
    expect(textIn(priceLines(stubs({ percent: 90 }))[1]!, "price-now")).toBe(formatMinor(OWNER_PASS_PRICES.usd - 2699, "usd"));
  });

  it("the Event Pass off sale: no pass stub, so a sale has nothing to draw on", () => {
    sale.event_pass = false;
    const markup = stubs({ percent: 50 });
    expect(priceLines(markup)).toHaveLength(2);
    expect(markup).not.toContain("discount-chip");
  });
});
