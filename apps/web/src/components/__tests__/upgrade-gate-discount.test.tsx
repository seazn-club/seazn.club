// <UpgradeGate>'s Event Pass "from" price under the Event Pass sale (discount switch spec 2026-12-13, Task 3c).
//
// The pass checkout applies the sale coupon (Task 2), so a gate that quotes the pass at its LIST price tells the buyer a number the
// checkout will not charge. The gate quotes the pass in two places, both plain text (a string template cannot hold a struck-through price):
// the offer card's button ("Upgrade this event - from {price} one-time") and, for a Pro viewer the pass beats, the pill ("Event Pass - from
// {price} one-time"). With the percent from the layout (`CompetitionPassProvider.discountPercent`) both print the buyer's price and the
// dictionary's "N% off"; with no percent they print exactly what they printed before the switch existed.
//
// Every figure is a literal from `_pass-sale-literals.ts` (Stripe's measured rule applied by hand), never computed from the code under test.
// The layout's own feed of the percent, from the REAL layout and the REAL setting, is proven in competition-pass-layout-pass-sale.test.tsx.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { CompetitionPassProvider } from "@/components/competition-pass-provider";
import { UpgradeGate } from "@/components/upgrade-gate";
import { DictProvider } from "@/components/i18n/dict-provider";
import type { Currency, PassKey } from "@/lib/currency";
import type { PassLockReason } from "@/lib/entitlements";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { PASS_FLOOR_SALE, PASS_FLOOR_SALE_AT_50 } from "@/lib/__tests__/_pass-sale-literals";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";

let pathname: string | null = "/o/riverside/c/summer-league/d/new";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

const LIFTABLE = "divisions.per_competition.max";
/** A key the pass lifts that Pro's own ceiling sits below (a Pro viewer meets it, and the pass beats the plan). */
const ENTRANTS = "entrants.per_division.max";
const EN = uiEn as unknown as Dict;
const norm = (html: string) => html.replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&").replace(/<!-- -->/g, "");

interface Opts {
  passKey?: PassKey | null;
  paidPlan?: boolean;
  currency?: Currency;
  lockReason?: PassLockReason | null;
  sellableRungs?: readonly PassKey[];
  discountPercent?: number | null;
  proSale?: { percent: number; months: number } | null;
  dict?: Dict;
  lang?: "en" | "es" | "fr" | "nl";
}

/** The gate under the competition provider, as the layout mounts it. `discountPercent` left out means the layout did not pass it. */
function render(node: ReactNode, opts: Opts = {}) {
  const { passKey = null, paidPlan = false, currency = "usd", lockReason = null, sellableRungs, discountPercent, proSale, dict, lang = "en" } = opts;
  const provider = (
    <CompetitionPassProvider
      passKey={passKey}
      paidPlan={paidPlan}
      currency={currency}
      lockReason={lockReason}
      {...(sellableRungs === undefined ? {} : { sellableRungs })}
      {...(discountPercent === undefined ? {} : { discountPercent })}
      {...(proSale === undefined ? {} : { proSale })}
    >
      {node}
    </CompetitionPassProvider>
  );
  return renderToStaticMarkup(dict ? <DictProvider dict={dict} locale={lang}>{provider}</DictProvider> : provider);
}

const offerText = (price: string, dict: Dict = EN) => t(dict, "pass.gate.buy", { price });
const pillText = (price: string, dict: Dict = EN) => t(dict, "pass.entry.buy", { price });
const AT_50_USD = PASS_FLOOR_SALE_AT_50.usd;
const SALE_USD = `${AT_50_USD.pay} (50% off)`;

describe("UpgradeGate - the pass's 'from' price under the Event Pass sale", () => {
  it("OFF: today's text, and an explicit null percent is byte-identical to a layout that never passed one (offer card and pill)", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const cases: [string, React.ReactElement, string][] = [
      ["the offer card", <UpgradeGate key="o" feature={LIFTABLE} viewerPlan="community" />, offerText(AT_50_USD.list)],
      ["the pass beats a Pro viewer: the card", <UpgradeGate key="b" feature={ENTRANTS} viewerPlan="pro" />, offerText(AT_50_USD.list)],
      ["the pass beats a Pro viewer: the pill", <UpgradeGate key="p" feature={ENTRANTS} viewerPlan="pro" compact />, pillText(AT_50_USD.list)],
    ];
    let checked = 0;
    for (const [name, node, text] of cases) {
      const absent = render(node);
      expect(render(node, { discountPercent: null }), `${name}: explicit null`).toBe(absent);
      expect(norm(absent), `${name}: today's words`).toContain(text);
      expect(norm(absent), `${name}: no sale wording`).not.toContain("% off");
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("ON at 50 percent: the offer card and the pill both quote the buyer's price with the chip words, and never the list price", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const card = norm(render(<UpgradeGate feature={LIFTABLE} viewerPlan="community" />, { discountPercent: 50 }));
    expect(card, "the offer card's button").toContain(offerText(SALE_USD));
    expect(card, "the card quotes no list price for the pass").not.toContain(AT_50_USD.list);
    const beaten = norm(render(<UpgradeGate feature={ENTRANTS} viewerPlan="pro" />, { discountPercent: 50 }));
    expect(beaten, "a Pro viewer's card").toContain(offerText(SALE_USD));
    expect(beaten).not.toContain(AT_50_USD.list);
    const pill = norm(render(<UpgradeGate feature={ENTRANTS} viewerPlan="pro" compact />, { discountPercent: 50 }));
    expect(pill, "the pill").toContain(pillText(SALE_USD));
    expect(pill).not.toContain(AT_50_USD.list);
  });

  it("the sale changes ONLY the quoted price: the rest of each card is byte-identical to the OFF markup", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const nodes: [string, React.ReactElement][] = [
      ["offer card", <UpgradeGate key="o" feature={LIFTABLE} viewerPlan="community" />],
      ["pass beats Pro: card", <UpgradeGate key="b" feature={ENTRANTS} viewerPlan="pro" />],
      ["pass beats Pro: pill", <UpgradeGate key="p" feature={ENTRANTS} viewerPlan="pro" compact />],
    ];
    let checked = 0;
    for (const [name, node] of nodes) {
      const off = norm(render(node));
      const on = norm(render(node, { discountPercent: 50 }));
      expect(on, name).not.toBe(off);
      expect(on.replace(SALE_USD, AT_50_USD.list), name).toBe(off);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("the percent is the stored one, end to end through the gate (5, 33, 50 and 90 percent each print their own price)", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    let checked = 0;
    for (const row of PASS_FLOOR_SALE.filter((r) => r.currency === "usd")) {
      const html = norm(render(<UpgradeGate feature={LIFTABLE} viewerPlan="community" />, { discountPercent: row.percent }));
      expect(html, `${row.percent}%: ${row.why}`).toContain(offerText(`${row.pay} (${row.percent}% off)`));
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("every currency: the price is Stripe's rule applied to THAT currency's list price (usd, eur, gbp, inr)", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    let checked = 0;
    for (const currency of ["usd", "eur", "gbp", "inr"] as const) {
      const row = PASS_FLOOR_SALE_AT_50[currency];
      const html = norm(render(<UpgradeGate feature={LIFTABLE} viewerPlan="community" />, { currency, discountPercent: 50 }));
      expect(html, `${currency}: ${row.why}`).toContain(offerText(`${row.pay} (50% off)`));
      expect(html, `${currency}: not the list price`).not.toContain(row.list);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("every language: the chip words are that language's own, around the same figure (four distinct buttons)", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const seen = new Set<string>();
    for (const [lang, dict] of [["en", uiEn], ["es", uiEs], ["fr", uiFr], ["nl", uiNl]] as const) {
      const d = dict as unknown as Dict;
      const chip = t(d, "discount.chip", { percent: 50 });
      const html = norm(render(<UpgradeGate feature={LIFTABLE} viewerPlan="community" />, { discountPercent: 50, dict: d, lang }));
      const button = offerText(`${AT_50_USD.pay} (${chip})`, d);
      expect(html, lang).toContain(button);
      expect(html, `${lang}: no raw key`).not.toMatch(/discount\.[a-zA-Z]+/);
      seen.add(button);
    }
    expect(seen.size).toBe(4);
  });

  it("the price is the floor of what is FOR SALE to this organisation: an empty list falls back to the ladder's floor, and either way it is the sale price", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    for (const sellableRungs of [["event_pass"], []] as const) {
      const html = norm(render(<UpgradeGate feature={LIFTABLE} viewerPlan="community" />, { discountPercent: 50, sellableRungs }));
      expect(html, `sellable ${JSON.stringify(sellableRungs)}`).toContain(offerText(SALE_USD));
    }
  });

  it("the two sales are separate facts: the pass sale leaves the Go Pro line alone, and the Pro sale leaves the pass price alone", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const passOnly = norm(render(<UpgradeGate feature={LIFTABLE} viewerPlan="community" />, { discountPercent: 50 }));
    expect(passOnly).toContain(offerText(SALE_USD));
    expect(passOnly, "Pro's line is its list price").toContain("Go Pro — $14.99/mo");
    const proOnly = norm(render(<UpgradeGate feature={LIFTABLE} viewerPlan="community" />, { proSale: { percent: 50, months: 1 } }));
    expect(proOnly, "the pass price is its list price").toContain(offerText(AT_50_USD.list));
    expect(proOnly).not.toContain("(50% off)");
    const both = norm(render(<UpgradeGate feature={LIFTABLE} viewerPlan="community" />, { discountPercent: 40, proSale: { percent: 50, months: 1 } }));
    expect(both).toContain(offerText("$17.99 (40% off)"));
    expect(both).toContain("Go Pro — $7.49 for your first month, then $14.99/mo");
  });

  // The Pro sale's length (Task 3): the gate's Go Pro button and its trial note name the months the layout carried. The provider takes
  // percent and months as ONE value, and one that arrives with no valid months is no sale (never a guessed one-month sale).
  it("a three-month Pro sale: the Go Pro line names the count and the note under it names the yearly and the monthly case", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = norm(render(<UpgradeGate feature={LIFTABLE} viewerPlan="community" />, { proSale: { percent: 50, months: 3 } }));
    expect(html).toContain("Go Pro — $7.49 for your first 3 monthly payments, then $14.99/mo");
    expect(html).toContain("The discount applies after your trial: to your first year if you pay yearly, or to your first 3 monthly payments.");
    const noMonths = norm(render(<UpgradeGate feature={LIFTABLE} viewerPlan="community" />, { proSale: { percent: 50 } as unknown as { percent: number; months: number } }));
    expect(noMonths, "a percent with no months quotes the list price, never 'first month'").toContain("Go Pro — $14.99/mo");
    expect(noMonths).not.toContain("data-pro-sale-trial");
  });

  it("a card that offers no pass shows nothing new: a held, ended or closed pass and a paid plan are byte-identical with and without the sale", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const cards: [string, Opts][] = [
      ["a held pass", { passKey: "event_pass" }],
      ["an ended pass", { passKey: "event_pass", lockReason: "expired" as PassLockReason }],
      ["a closed competition", { lockReason: "expired" as PassLockReason }],
      ["a paid plan", { paidPlan: true }],
    ];
    let checked = 0;
    for (const [name, opts] of cards) {
      const off = render(<UpgradeGate feature={LIFTABLE} viewerPlan="community" />, opts);
      const on = render(<UpgradeGate feature={LIFTABLE} viewerPlan="community" />, { ...opts, discountPercent: 50 });
      expect(on, name).toBe(off);
      expect(norm(on), name).not.toContain("(50% off)");
      checked++;
    }
    expect(checked).toBe(4);
    // The positive pair: the same provider options but with no pass held DOES change, so the byte-identity above is not a gate that never reads it.
    expect(render(<UpgradeGate feature={LIFTABLE} viewerPlan="community" />, { discountPercent: 50 })).not.toBe(
      render(<UpgradeGate feature={LIFTABLE} viewerPlan="community" />),
    );
  });

  it("the plain 'See plans' card and the Contact card quote no pass, so the sale does not reach them", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    for (const node of [<UpgradeGate key="a" feature="api.access" viewerPlan="community" />, <UpgradeGate key="b" feature="api.write" viewerPlan="pro" />]) {
      expect(render(node, { discountPercent: 50 })).toBe(render(node));
    }
  });
});
