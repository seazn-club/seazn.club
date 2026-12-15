// <BillingPassOffer> — the Event Pass on the billing page (task 19, spec D3).
//
// Billing is where an org reads "5 / 5 active competitions" and goes looking
// for the next tier. Before this, the only thing on that page was Pro at
// $19/mo; the $29 one-time pass — which buys a competition OUT of that very
// meter — was not mentioned, and could not have been linked to anyway without
// naming a competition.
//
// So the section is a list of competitions, each linking to its own
// `routes.competitionUpgrade`. That is the contract these tests pin: real
// per-competition hrefs, and an empty render when there is nothing to sell.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BillingPassOffer } from "@/components/billing-pass-offer";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { PASS_WINDOW_DAYS } from "@/lib/event-pass-window";
import { inlineSalePrice } from "@/lib/discount-inline-price";

const ROWS = [
  { id: "c1", name: "Summer League", slug: "summer-league" },
  { id: "c2", name: "Winter Cup", slug: "winter-cup" },
];

const render = (rows: typeof ROWS) =>
  renderToStaticMarkup(
    <BillingPassOffer rows={rows} orgSlug="riverside" price="$29" activeCapped dict={enUi} locale="en" />,
  );

describe("BillingPassOffer", () => {
  it("links each competition to its own upgrade page", () => {
    const html = render(ROWS);
    expect(html).toContain('href="/o/riverside/c/summer-league/upgrade"');
    expect(html).toContain('href="/o/riverside/c/winter-cup/upgrade"');
  });

  it("names the competition the pass would be bought for", () => {
    // A bare "buy a pass" button cannot work: the pass is bought FOR a
    // competition, so the choice has to be on the page.
    const html = render(ROWS);
    expect(html).toContain("Summer League");
    expect(html).toContain("Winter Cup");
  });

  it("states the one-time price", () => {
    expect(render(ROWS)).toContain("$29");
  });

  it("renders nothing when the org has no competition to pass", () => {
    // An org with no competitions has nothing to buy a pass for; an empty card
    // on every such billing page would be noise.
    expect(render([])).toBe("");
  });

  it("carries a stable hook for the surface", () => {
    expect(render(ROWS)).toContain("data-pass-offer");
  });
});

describe("BillingPassOffer: the lead and the button label (PR 6 Task 11)", () => {
  const withLead = renderToStaticMarkup(
    <BillingPassOffer rows={ROWS} orgSlug="riverside" price="$29" activeCapped dict={enUi} locale="en" lead={<p data-test-lead>the ticket or the pitch</p>} />,
  );

  it("draws the lead after the price sentence and before the competitions", () => {
    const at = (needle: string) => withLead.indexOf(needle);
    expect(at("data-test-lead")).toBeGreaterThan(at("From $29 once"));
    expect(at("data-test-lead")).toBeLessThan(at("Summer League"));
  });

  it("labels each competition's link with the pitch button, 'Add a pass · {price}'", () => {
    const labels = [...withLead.replace(/<!-- -->/g, "").matchAll(/<a [^>]*href="\/o\/riverside\/c\/[^"]*\/upgrade"[^>]*>([^<]*)<\/a>/g)].map((m) => m[1]);
    expect(labels).toEqual(["Add a pass · $29", "Add a pass · $29"]);
  });
});

describe("BillingPassOffer: the sentence says how long the pass lasts (plan C2b)", () => {
  // The owner's approved sentence (2026-12-08, section 4), figure from lib/event-pass-window.ts: nothing in the dictionary is a number.
  const text = (html: string) => html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  it("reads the approved English sentence with the window from the constants", () => {
    expect(text(render(ROWS))).toContain(
      `From $29 once, upgrade a single competition for ${PASS_WINDOW_DAYS} days from its first match — and a competition with a pass stops counting against your active-competition limit until the pass ends.`,
    );
  });

  it("writes the window in each language's own plural and leaves no token behind", () => {
    let checked = 0;
    const words = { en: "days", es: "días", fr: "jours", nl: "dagen" } as const;
    const dicts = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as const;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const dict = { ...enUi, ...dicts[locale] } as unknown as Dict;
      const html = text(renderToStaticMarkup(<BillingPassOffer rows={ROWS} orgSlug="riverside" price="$29" activeCapped dict={dict} locale={locale} />));
      expect(html, locale).toContain(`${PASS_WINDOW_DAYS} ${words[locale]}`);
      expect(html, locale).not.toMatch(/[{}]/);
      checked++;
    }
    expect(checked).toBe(4);
  });
});

// With the Event Pass sale on, the link's label carries the price AND the chip words ("Améliorer — à partir de 14,99 $ (50 % de réduction) →",
// about 50 characters in fr and es) inside a ~248px card at 320. A `shrink-0` link stays as wide as its text and pushes past the card; the link must
// be free to shrink to the row and wrap. vitest runs `environment: "node"`, so the computed layout is not measurable here: this pins the classes that
// make the wrap possible, with the browser check left to the sale-on 320 pass. Another sport: N/A.
describe("BillingPassOffer: a sale-length link label wraps inside the card instead of overflowing it", () => {
  const dicts = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as const;
  const linkOf = (html: string) => /<a [^>]*href="\/o\/riverside\/c\/summer-league\/upgrade"[^>]*>/.exec(html)![0];
  const classesOf = (tag: string) => (/class="([^"]*)"/.exec(tag)?.[1] ?? "").split(/\s+/).filter(Boolean);

  it("in every language the link can shrink and wrap: no shrink-0, no nowrap or truncation, bounded by its row", () => {
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const dict = { ...enUi, ...dicts[locale] } as unknown as Dict;
      const price = inlineSalePrice({ fullMinor: 2999, percent: 50, currency: "usd", dict });
      const html = renderToStaticMarkup(<BillingPassOffer rows={ROWS} orgSlug="riverside" price={price} activeCapped dict={dict} locale={locale} />);
      const cls = classesOf(linkOf(html));
      expect(cls, `${locale}: the link carries its classes (the pattern found the link)`).toContain("text-xs");
      expect(cls, `${locale}: shrink-0 holds the link at its full text width`).not.toContain("shrink-0");
      expect(cls, `${locale}: a wrap-blocking class`).not.toContain("whitespace-nowrap");
      expect(cls, `${locale}: a truncating class`).not.toContain("truncate");
      expect(cls, `${locale}: bounded by the row, so a long label wraps instead of overflowing`).toContain("max-w-full");
      expect(cls, `${locale}: still pushed to the row's end when short`).toContain("ml-auto");
      expect(html.replace(/<!-- -->/g, ""), `${locale}: the label is whole, price and chip words`).toContain(price);
      checked++;
    }
    expect(checked).toBe(4);
  });
});
