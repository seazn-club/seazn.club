// <ProPriceCard> — the pricing page's Pro card, with and without the Pro sale (discount switch spec 2026-12-13, Task 4).
//
// Rendered through react-dom/server (vitest is `environment: "node"`): the card opens on its yearly state, so the static markup is the
// yearly arm and the monthly arm is proven by the page test, which hands the card BOTH arms through `sale` and reads them back. Here: the
// card prints only what it is given (it carries no copy), no sale is today's card exactly, and a sale replaces the headline and the
// billing note and adds the audience pill. Sport: not applicable.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ProPriceCard } from "@/components/pro-price-card";

const LABELS = {
  tier: "Pro",
  perMonth: "/month",
  annualBilled: "$128.99 billed yearly",
  annualSaving: "more than two months free",
  monthlyNote: "Billed monthly",
  annualToggle: "Yearly",
  cta: "Start 14-day trial",
};
const BASE = { monthly: "$14.99", annualPerMonth: "$10.75", features: ["Unlimited competitions"], labels: LABELS };
const SALE = {
  monthlyPrice: <span data-sale-monthly>MONTHLY-SALE</span>,
  annualPrice: <span data-sale-annual>ANNUAL-SALE</span>,
  monthlyLine: "MONTHLY-LINE",
  annualLine: "ANNUAL-LINE",
  qualifier: "AUDIENCE",
  afterTrial: "AFTER-TRIAL",
};

const render = (props: Partial<Parameters<typeof ProPriceCard>[0]> = {}) => renderToStaticMarkup(<ProPriceCard {...BASE} {...props} />);

describe("<ProPriceCard> with no sale", () => {
  it("absent, undefined and null `sale` are the same card, and it prints the list headline and the saving note", () => {
    const off = render();
    expect(render({ sale: null })).toBe(off);
    expect(render({ sale: undefined })).toBe(off);
    expect(off).toContain("$10.75");
    expect(off).toContain('data-pro-annual-saving="true"');
    for (const probe of ["data-pro-sale", "data-pro-sale-line", "data-pro-sale-audience", "[&amp;_s]", "[&_s]"]) {
      expect(off, probe).not.toContain(probe);
    }
  });

  it("the headline paragraph is the literal markup the card printed before the switch existed", () => {
    expect(render()).toContain(
      '<p class="mb-1 text-4xl font-bold text-purple-900">$10.75<span class="text-lg font-normal text-slate-600">/month</span></p>',
    );
  });
});

describe("<ProPriceCard> on sale", () => {
  it("the headline is the sale price node, in place of the per-month list figure (the card opens yearly)", () => {
    const on = render({ sale: SALE });
    expect(on).toContain("ANNUAL-SALE");
    expect(on).not.toContain("MONTHLY-SALE");
    expect(on, "the list per-month figure is gone from the headline").not.toContain("$10.75");
  });

  it("the yearly billing note is the first-payment sentence AND, beside it, the 'billed yearly, more than two months free' line", () => {
    const on = render({ sale: SALE });
    const note = /<p[^>]*data-pro-billing-note[^>]*>([\s\S]*?)<\/p>/.exec(on)![1]!;
    const textOf = (attr: string) => new RegExp(`<span[^>]*${attr}[^>]*>([\\s\\S]*?)</span>`).exec(note)![1]!.replace(/<[^>]*>/g, "");
    expect(textOf("data-pro-sale-line")).toBe("ANNUAL-LINE");
    expect(textOf("data-pro-annual-saving")).toBe(LABELS.annualSaving);
    expect(note.replace(/<[^>]*>/g, ""), "the line reads: the total billed yearly, a dash, the saving").toContain(
      `${LABELS.annualBilled} — ${LABELS.annualSaving}`,
    );
    expect(note.indexOf("data-pro-sale-line"), "the sale line leads").toBeLessThan(note.indexOf("data-pro-annual-saving"));
  });

  it("says WHO the sale is for and when it lands: the audience pill and the after-trial line, both from `sale`", () => {
    const on = render({ sale: SALE });
    expect(/data-pro-sale-audience[^>]*>AUDIENCE</.test(on)).toBe(true);
    expect(/data-pro-sale-trial[^>]*>AFTER-TRIAL</.test(on)).toBe(true);
  });

  it("the headline paragraph darkens the struck price on this tinted card (slate-500 is 4.42:1 on purple-50, under the 4.5 floor)", () => {
    const on = render({ sale: SALE });
    expect(on).toContain('<p class="mb-1 text-4xl font-bold text-purple-900 [&amp;_s]:text-slate-600">');
  });

  it("everything else on the card is untouched by the sale: the tier, the toggle, the features and the CTA", () => {
    const strip = (html: string) =>
      html
        .replace(/<p[^>]*data-pro-billing-note[\s\S]*?<\/p>/, "")
        .replace(/<p class="mb-1 text-4xl[\s\S]*?<\/p>/, "")
        .replace(/<div[^>]*data-pro-sale[^>]*>[\s\S]*?<\/div>/, "");
    expect(strip(render({ sale: SALE }))).toBe(strip(render()));
  });
});
