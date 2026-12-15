// /pricing, rendered — the wave's headline buyer-facing surface.
//
// R14 (entitlements v18 W3) redesigned this page around a box-office ticket
// composition: a sport rail, an Event Pass TICKET with a two-slot stub (Size
// M + the pass/Pro crossover — the M/L ladder this file used to pin is gone,
// L is off sale), and a 320 per-plan ACCORDION beside the unchanged ≥768
// table. What was missing before still applies here: nothing renders these
// pieces except a real render — `pricing-rail.test.ts` and
// `pricing-crossover.test.ts` prove the DATA is correct, but only this file
// proves the PAGE actually paints it.
//
// Rendered through react-dom/server — vitest runs `environment: "node"` and
// this workspace has no jsdom (same pattern as upgrade-page.test.tsx). The
// dictionary and every pure pricing module are REAL, because the assertions
// are about the figures and copy a buyer actually reads.
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";

const h = vi.hoisted(() => ({
  currency: "usd" as "usd" | "eur" | "gbp" | "inr",
  rows: [] as {
    plan_key: string;
    feature_key: string;
    bool_value: boolean | null;
    int_value: number | null;
  }[],
  // The discount switch (spec 2026-12-13): what `activeDiscounts()` answers. Every switch off unless a test turns one on (and puts it back).
  discounts: { stream_credit_packs: null, pro: null, event_pass: null } as Record<
    "stream_credit_packs" | "pro" | "event_pass",
    { percent: number; couponId: string; months?: number } | null
  >,
  /** When set, `activeDiscounts()` rejects, as a database that is down would. */
  discountsFail: false,
  /** The props the page handed the Pro card on each render (the card opens on its yearly state, so its monthly arm is read from here). */
  proCards: [] as Parameters<typeof import("@/components/pro-price-card").ProPriceCard>[0][],
}));

// The READ of the sale switches, at the seam the page imports it from. The real `readDiscounts` and its strict decode are proven by
// lib/__tests__/discount-settings.test.ts; here the page is driven with each answer the read can give.
vi.mock("@/lib/discount-read", () => ({
  activeDiscounts: async () => {
    if (h.discountsFail) throw new Error("the database is down");
    return h.discounts;
  },
}));

// The page's own props to the Pro card, recorded; the real card still renders (a wrapper, not a stand-in), so the markup is unchanged.
vi.mock("@/components/pro-price-card", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/components/pro-price-card")>();
  return {
    ...real,
    ProPriceCard: (props: Parameters<typeof real.ProPriceCard>[0]) => {
      h.proCards.push(props);
      return <real.ProPriceCard {...props} />;
    },
  };
});

// The on-sale registry (config/on-sale.json), mutable so a test can take the Event Pass off sale. The REAL `onSale` reads it, so the switch is
// exercised through the reader the page calls, not a stand-in for it. Every sellable stays on unless a test turns it off (and puts it back).
const sale = vi.hoisted(() => ({ event_pass: true, stream_pack_1: true, stream_pack_5: true, stream_pack_20: true, credits_10: true, credits_25: true, credits_50: true, credits_100: true, seazn_hosted: true }));
vi.mock("@/config/on-sale.json", () => ({ default: sale }));

vi.mock("@/lib/db", () => ({ sql: () => Promise.resolve(h.rows) }));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => h.currency, orgSubscriptionCurrency: async () => null }));
vi.mock("@/lib/auth", () => ({
  getCurrentUser: async () => null,
  getUserOrgs: async () => [],
  getActiveOrgId: async () => null,
}));
// The shell pulls in next/font and the nav/footer trees; none of that is what
// this test is about.
vi.mock("@/components/marketing/marketing-shell", () => ({
  MarketingShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/analytics-track-mount", () => ({ TrackOnMount: () => null }));
// The match length a credit covers is the relay's own cap. The whole file runs with it moved off today's 3 hours (4 here), so a
// note that kept a typed "3 hours" fails where a render against the real constant would agree with it by luck.
const MOCK_MATCH_MINUTES = 240;
vi.mock("@/server/relay/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/relay/config")>()),
  MAX_DURATION_MINUTES: 240,
}));
// CurrencySwitcher is a client component and calls useRouter on render.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
  usePathname: () => "/en/pricing",
  useSearchParams: () => new URLSearchParams(),
}));

import PricingPage from "../page";
import {
  PASS_KEYS,
  RETIRED_PASS_KEYS,
  SUPPORTED_CURRENCIES,
  formatMinor,
  passPrice,
} from "@/lib/currency";
import { STREAM_CREDIT_PACKS, streamPackAmountMinor } from "@/lib/stream-credit-packs";
import { streamCost } from "@/server/relay/domain/stream-cost";
import { PRICING_RAIL_SPORTS, pricingRailKey, PRICING_RAIL_FOOTER_KEY } from "@/lib/pricing-rail";
import { PRICING_PLAN_KEYS, buildPricingSections, type PricingRow } from "@/lib/pricing-matrix";
import { ENTITLEMENT_DOMAINS } from "@/lib/entitlement-domains";
import { featurePlan } from "@/lib/feature-copy";
import { v577Row } from "@/lib/__tests__/_v577-plan-rows";
import { PASS_WINDOW_DAYS } from "@/lib/event-pass-window";
import { OWNER_PASS_PRICES } from "@/lib/__tests__/_owner-prices";
import { PRO_FIRST_PAYMENT_AT_50, PRO_WAS_NOW_AT_50 } from "@/lib/__tests__/_pro-sale-literals";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import enMarketing from "@/dictionaries/en/marketing.json";
import esMarketing from "@/dictionaries/es/marketing.json";
import frMarketing from "@/dictionaries/fr/marketing.json";
import nlMarketing from "@/dictionaries/nl/marketing.json";
import {
  FREE_CARD_BULLETS,
  PASS_CARD_BULLETS,
  PRO_CARD_BULLETS,
  cardBullets,
} from "@/lib/pricing-cards";
import type { MatrixData } from "@/lib/pricing-matrix";
import type { Dict, Locale } from "@/lib/i18n-constants";

/** The pass's usd price AS THE PAGE RENDERS IT — derived, never typed. W3
 *  repriced onto charm points ("$15" became "$11.99"), and a typed
 *  string would have turned a legitimate reprice into a page regression. */
const M_PRICE = formatMinor(passPrice("usd", "event_pass"), "usd");

/** What `n` Seazn credits are worth in `currency` as the page prints it: `n` times the cheapest per-credit pack price, rounded half up (down to a
 *  whole rupee in INR, owner 2026-12-14), worked here from the pack table (floats) and not through the function the page calls. */
/** What one paid own-channel match costs, in the dictionary's English: the number is the engine's, the singular or plural the dictionary's. */
const PER_MATCH_EN = (() => {
  const n = streamCost("own_channel", { ownChannelFree: false }).credits;
  return enMarketing[`pricing.matrix.streaming.own_channel_free.perMatch.${new Intl.PluralRules("en").select(n) === "one" ? "one" : "other"}` as keyof typeof enMarketing].replace("{count}", String(n));
})();
const WORTH = (n: number, currency: "usd" | "eur" | "gbp" | "inr" = "usd"): string => {
  const exact = n * Math.min(...STREAM_CREDIT_PACKS.map((p) => streamPackAmountMinor(p, currency)! / p.credits));
  return formatMinor(currency === "inr" ? Math.floor(exact / 100) * 100 : Math.round(exact), currency);
};

/**
 * The keys this page's Event Pass ticket renders from: the two V341 makes the
 * rungs differ on, plus `registration.fee_bps` for the fee pills and the
 * pass/Pro comparator.
 *
 * NOT a mirror of the live matrix. The figures are the SHAPE of the owner's decision of 2026-12-13: every sold plan states a
 * teams-or-players figure (Community 16, Pro 64, the pass 128), the pass beats Pro on divisions (15 against 10) and on places per
 * division, and `event_pass_l`'s rows (still in the database until the contract migration) differ from the pass's on purpose so a
 * stub that quoted the retired rung would show. The live figures are pinned against `plan_entitlements` by
 * lib/__tests__/pricing-cards.test.ts and lib/__tests__/pricing-crossover.test.ts, which is where that job belongs. Every
 * assertion in this file that quotes a figure reads it back out of THIS table (`cellOf`), so a number lives in one place.
 */
const LIVE = [
  { plan_key: "community", feature_key: "divisions.per_competition.max", bool_value: null, int_value: 4 },
  { plan_key: "event_pass", feature_key: "divisions.per_competition.max", bool_value: null, int_value: 15 },
  { plan_key: "event_pass_l", feature_key: "divisions.per_competition.max", bool_value: null, int_value: 20 },
  { plan_key: "community", feature_key: "entrants.per_division.max", bool_value: null, int_value: 16 },
  // Owner decision 2026-12-13: the pass 128, Pro 64, Community 16. (A null int_value on a PRESENT row would be no plan ceiling: the format's
  // own maximum applies - the cases below that move a cell to null drive that wording.)
  { plan_key: "event_pass", feature_key: "entrants.per_division.max", bool_value: null, int_value: 128 },
  { plan_key: "event_pass_l", feature_key: "entrants.per_division.max", bool_value: null, int_value: 512 },
  // The fee ladder the fee pills and the comparator are derived from, in BASIS POINTS (the key a charge reads): community 5%,
  // pass 2.5%, pro 3%. The pass's decimal is the case an integer-percent column could not say.
  { plan_key: "community", feature_key: "registration.fee_bps", bool_value: null, int_value: 500 },
  { plan_key: "event_pass", feature_key: "registration.fee_bps", bool_value: null, int_value: 250 },
  { plan_key: "event_pass_l", feature_key: "registration.fee_bps", bool_value: null, int_value: 250 },
  { plan_key: "pro", feature_key: "registration.fee_bps", bool_value: null, int_value: 300 },
  { plan_key: "community", feature_key: "competitions.max_active", bool_value: null, int_value: 2 },
  { plan_key: "pro", feature_key: "competitions.max_active", bool_value: null, int_value: null },
  { plan_key: "pro", feature_key: "divisions.per_competition.max", bool_value: null, int_value: 10 },
  { plan_key: "pro", feature_key: "entrants.per_division.max", bool_value: null, int_value: 64 },
  // The streaming-credit chips. The L rung's figure differs from M's on purpose: the stub must quote M's.
  { plan_key: "community", feature_key: "streaming.credits.monthly", bool_value: null, int_value: 5 },
  { plan_key: "event_pass", feature_key: "streaming.credits.monthly", bool_value: null, int_value: 10 },
  { plan_key: "event_pass_l", feature_key: "streaming.credits.monthly", bool_value: null, int_value: 8 },
  { plan_key: "pro", feature_key: "streaming.credits.monthly", bool_value: null, int_value: 20 },
  // The AI credits: a monthly count on a subscription, and the pass's own row, the one-off amount its purchase grants (the Event Pass
  // answer in the FAQ quotes it). 10 is the V577 figure; the cases below move it to one nobody else on the page uses.
  { plan_key: "community", feature_key: "ai.credits.monthly", bool_value: null, int_value: 3 },
  { plan_key: "event_pass", feature_key: "ai.credits.monthly", bool_value: null, int_value: 10 },
  { plan_key: "pro", feature_key: "ai.credits.monthly", bool_value: null, int_value: 8 },
];

/** A cell of the fixture table (or of `rows`), by plan and feature. Throws on a missing or NULL cell: an expectation read from
 *  a cell that is not a number must say so, never print "undefined divisions" into a passing assertion. */
const cellOf = (plan: string, feature: string, rows: typeof LIVE = LIVE): number => {
  const row = rows.find((r) => r.plan_key === plan && r.feature_key === feature);
  if (row?.int_value == null) throw new Error(`fixture has no numeric ${plan}/${feature} cell`);
  return row.int_value;
};
/** The same table with one cell replaced (added when it is not there). */
const withCell = (plan: string, feature: string, int_value: number | null): typeof LIVE => [
  ...LIVE.filter((r) => !(r.plan_key === plan && r.feature_key === feature)),
  { plan_key: plan, feature_key: feature, bool_value: null, int_value },
];

/** The table with the pass's places per division NULL (no plan ceiling: the format's own maximum applies), and with Pro's NULL as well. The
 *  fixture itself holds figures for every plan (the owner's decision of 2026-12-13); the NULL wording is a state a cell can still be in, and
 *  the cases that drive it start from these. */
const NULL_PASS = withCell("event_pass", "entrants.per_division.max", null);
const NULL_BOTH: typeof LIVE = [...NULL_PASS.filter((r) => !(r.plan_key === "pro" && r.feature_key === "entrants.per_division.max")), { plan_key: "pro", feature_key: "entrants.per_division.max", bool_value: null, int_value: null }];

/** The markup of ONE element, found by an attribute on its opening tag and closed by counting nested `<div>`s. Scoping a copy
 *  assertion to the element it is about stops a sentence the page prints ELSEWHERE (the card bullet says the same words as the
 *  stub's caps line) from satisfying it. Throws when the element is absent, never returns the whole page. */
const elementOf = (markup: string, attribute: string): string => {
  const at = markup.indexOf(attribute);
  if (at < 0) throw new Error(`no element carries ${attribute}`);
  const open = markup.lastIndexOf("<div", at);
  const tag = /<(\/?)div\b/g;
  tag.lastIndex = open;
  let depth = 0;
  for (let m = tag.exec(markup); m; m = tag.exec(markup)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return markup.slice(open, tag.lastIndex + "</div>".length);
  }
  throw new Error(`element ${attribute} is never closed`);
};
const textOfMarkup = (html: string): string =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ");

const render = async (rows: typeof h.rows = LIVE, lang = "en") => {
  h.rows = rows;
  const markup = renderToStaticMarkup(await PricingPage({ params: Promise.resolve({ lang }) }));
  // Tailwind ships class names like `text-2xl` and `basis-full` in every class
  // list, so copy guards must run on stripped text, not on HTML.
  const text = markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  // React escapes `& < > " '` in a text node, so a bullet reading "Online
  // registration & entry fees" arrives as "&amp;" and every `toContain` on a
  // dictionary value silently misses. `plain` is the text a reader sees.
  const plain = text
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
  return { markup, text, plain };
};

describe("/pricing's box office board (R14)", () => {
  /** Every sport the rail actually rendered, read out of the markup rather
   *  than inferred — `data-rail-sport` is written per slot by the page. */
  const railed = (markup: string): string[] =>
    [...markup.matchAll(/data-rail-sport="([^"]+)"/g)].map((m) => m[1]!);

  it("enumerates the rail and finds exactly the mockup's ten sports, in order", async () => {
    const { markup, plain } = await render();
    expect(markup, "the rail itself").toContain("data-pricing-rail");
    // ENUMERATED, not asserted one at a time — a slot lost from the rail
    // fails this the same way an extra one does.
    expect(railed(markup)).toEqual([...PRICING_RAIL_SPORTS]);
    for (const sport of PRICING_RAIL_SPORTS) {
      expect(plain, sport).toContain((enMarketing as Record<string, string>)[pricingRailKey(sport)]);
    }
  });

  it("prints the foot line, and never a raw generic label", async () => {
    const { markup, plain } = await render();
    expect(markup).toContain("data-rail-footer");
    expect(plain).toContain((enMarketing as Record<string, string>)[PRICING_RAIL_FOOTER_KEY]);
    // `generic` is the board's foot line, never an eleventh rail SLOT.
    expect(railed(markup)).not.toContain("generic");
  });
});

// Owner-approved 2026-12-13: one line beside the Event Pass ticket says what the pass is for. Its "for 30 days" is the window the ticket's own
// note prints (one source, `passSpanFor`), and the line is shown only while the plan table backs "more divisions and bigger draws than Pro".
describe("/pricing's line on what the Event Pass is for (owner-approved 12-13)", () => {
  const lineOf = (markup: string): string | null => {
    const m = /<p[^>]*data-pass-vs-pro[^>]*>[\s\S]*?<\/p>/.exec(markup);
    return m === null ? null : textOfMarkup(m[0]).trim();
  };
  const DICTS: Record<string, Record<string, string>> = { en: enMarketing, es: esMarketing, fr: frMarketing, nl: nlMarketing };

  it("says the owner's sentence in English, with the window the ticket's note prints", async () => {
    const { markup, plain } = await render();
    expect(lineOf(markup)).toBe(`An Event Pass is built for one big event: more divisions and bigger draws than Pro, for ${PASS_WINDOW_DAYS} days.`);
    expect(plain, "the note on the same ticket names the same window").toContain(`${PASS_WINDOW_DAYS} days from your first match`);
  });

  it("is there in all four locales, the window filled in from the same constant and no placeholder left", async () => {
    let checked = 0;
    for (const [lang, dict] of Object.entries(DICTS)) {
      const [before, after] = dict["pricing.pass.vsPro"]!.split("{window}") as [string, string];
      expect(after, `${lang}: the sentence has exactly one window slot`).toBeDefined();
      const line = lineOf((await render(LIVE, lang)).markup);
      expect(line, `${lang}: the line is on the ticket`).not.toBeNull();
      expect(line!.startsWith(before), `${lang}: the sentence before the window`).toBe(true);
      expect(line!.endsWith(after), `${lang}: the sentence after the window`).toBe(true);
      const window = line!.slice(before.length, line!.length - after.length);
      expect(window, `${lang}: the window is the pass's own number of days`).toContain(String(PASS_WINDOW_DAYS));
      expect(line, `${lang}: no placeholder left`).not.toMatch(/[{}]/);
      checked++;
    }
    expect(checked, "anti-vacuity: four locales").toBe(4);
    expect(new Set(Object.values(DICTS).map((d) => d["pricing.pass.vsPro"])).size, "four different sentences, not one copied").toBe(4);
  });

  it("is shown only while the pass is bigger than Pro on both sizes: a tie, a NULL cell or a Pro with no cap each take it off", async () => {
    expect(lineOf((await render()).markup), "the positive pair: the fixture's pass is bigger on both").not.toBeNull();
    const cases: [string, typeof LIVE][] = [
      ["divisions tied", withCell("event_pass", "divisions.per_competition.max", cellOf("pro", "divisions.per_competition.max"))],
      ["places per division tied", withCell("event_pass", "entrants.per_division.max", cellOf("pro", "entrants.per_division.max"))],
      ["the pass's places NULL (the format's own maximum)", withCell("event_pass", "entrants.per_division.max", null)],
      ["Pro's places NULL (no plan cap)", withCell("pro", "entrants.per_division.max", null)],
    ];
    let checked = 0;
    for (const [name, rows] of cases) {
      expect(lineOf((await render(rows)).markup), name).toBeNull();
      checked++;
    }
    expect(checked, "anti-vacuity: every way to lose the claim was driven").toBe(4);
  });
});

describe("/pricing's band of what every plan includes, above the comparison table (owner pick 2026-12-14, layout A; wording ruled 2026-12-14)", () => {
  const DICTS: Record<string, Record<string, string>> = { en: enMarketing, es: esMarketing, fr: frMarketing, nl: nlMarketing };
  // The owner's order is Match Day, remote scoring, live scores on the public pages (added 2026-12-14, beside remote scoring), streaming. These
  // are KEY names, not copy: every word the assertions compare is read out of each locale's dictionary.
  const ITEM_KEYS = [
    "pricing.includedBand.matchDay",
    "pricing.includedBand.remoteScoring",
    "pricing.includedBand.liveScores",
    "pricing.includedBand.streaming",
  ] as const;
  const EYEBROW_KEY = "pricing.includedBand.eyebrow" as const;
  const NOTE_KEY = "pricing.includedBand.note" as const;

  const bandOf = (markup: string): string => elementOf(markup, "data-pricing-every-plan");
  /** The text of each list item with its tick (aria-hidden) taken out: the words a reader, and a screen reader, gets. */
  const itemsOf = (band: string): string[] =>
    [...band.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((m) => textOfMarkup(m[1]!.replace(/<span[^>]*aria-hidden[^>]*>[\s\S]*?<\/span>/g, "")).trim());
  const paragraphsOf = (band: string): string[] => [...band.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map((m) => textOfMarkup(m[1]!).trim());

  it("reads the eyebrow, the four items in the owner's order and the small line, every word from the dictionary", async () => {
    const { markup } = await render();
    const band = bandOf(markup);
    for (const key of [EYEBROW_KEY, ...ITEM_KEYS, NOTE_KEY]) {
      expect(typeof enMarketing[key], `${key} is a string in the dictionary`).toBe("string");
    }
    expect(paragraphsOf(band), "the eyebrow above the items, the small line under them").toEqual([enMarketing[EYEBROW_KEY], enMarketing[NOTE_KEY]]);
    expect(itemsOf(band)).toEqual(ITEM_KEYS.map((key) => enMarketing[key]));
    expect(ITEM_KEYS.length, "anti-vacuity: four items").toBe(4);
  });

  it("is a real list: one <ul> of four <li>, each tick aria-hidden, the list named by the eyebrow", async () => {
    const band = bandOf((await render()).markup);
    expect(band.match(/<ul[\s>]/g), "one list").toHaveLength(1);
    expect(band.match(/<li[\s>]/g), "four items").toHaveLength(4);
    const ticks = [...band.matchAll(/<li[^>]*>\s*<span[^>]*>([^<]*)<\/span>/g)];
    expect(ticks, "a tick in front of every item").toHaveLength(4);
    for (const m of ticks) {
      expect(m[0], "the tick is hidden from assistive tech").toMatch(/aria-hidden="true"/);
      expect(m[1]).toBe("✓");
    }
    const labelledBy = /<ul[^>]*aria-labelledby="([^"]+)"/.exec(band)?.[1];
    expect(labelledBy, "the list carries a name").toBeTruthy();
    expect(new RegExp(`<p[^>]*id="${labelledBy}"[^>]*>\\s*${enMarketing[EYEBROW_KEY]}\\s*</p>`).test(band), "the name is the eyebrow").toBe(true);
  });

  it("sits above the comparison table, which keeps its own markup", async () => {
    const { markup } = await render();
    const band = markup.indexOf("data-pricing-every-plan");
    const table = markup.indexOf("data-pricing-matrix");
    expect(band, "the band is on the page").toBeGreaterThan(-1);
    expect(table, "the table is on the page").toBeGreaterThan(-1);
    expect(band, "the band comes before the table").toBeLessThan(table);
    expect(markup.match(/data-pricing-every-plan/g), "one band").toHaveLength(1);
  });

  it("is in all four locales, each with its own words", async () => {
    let checked = 0;
    for (const [lang, dict] of Object.entries(DICTS)) {
      const band = bandOf((await render(LIVE, lang)).markup);
      expect(paragraphsOf(band), `${lang}: eyebrow and small line`).toEqual([dict[EYEBROW_KEY], dict[NOTE_KEY]]);
      expect(itemsOf(band), `${lang}: the four items`).toEqual(ITEM_KEYS.map((key) => dict[key]));
      expect(band, `${lang}: no key printed in place of a missing string`).not.toContain("pricing.includedBand");
      checked++;
    }
    expect(checked, "anti-vacuity: four locales").toBe(4);
    for (const key of [EYEBROW_KEY, NOTE_KEY, "pricing.includedBand.remoteScoring", "pricing.includedBand.liveScores", "pricing.includedBand.streaming"] as const) {
      expect(new Set(Object.values(DICTS).map((d) => d[key])).size, `${key}: four different sentences, not one copied`).toBe(4);
    }
  });
});

// Owner 2026-12-14 ("add both"): the Scoring section of the comparison table carries "Match audit trail: a signed download of every point".
// Its three marks are the plan table's own cells for `scoring.audit_export` (Community denied, the pass and Pro granted), so the fixture below is
// the shape of that table and every mark the page prints is read back out of it.
describe("/pricing's match audit trail row (owner 12-14)", () => {
  const AUDIT_ROWS: typeof h.rows = [
    { plan_key: "community", feature_key: "scoring.audit_export", bool_value: false, int_value: null },
    { plan_key: "event_pass", feature_key: "scoring.audit_export", bool_value: true, int_value: null },
    { plan_key: "pro", feature_key: "scoring.audit_export", bool_value: true, int_value: null },
  ];
  const DICTS: Record<string, Record<string, string>> = { en: enMarketing, es: esMarketing, fr: frMarketing, nl: nlMarketing };
  const LABEL = "pricing.matrix.scoring.audit_export";
  /** The cells of every row under one section heading of the table, as text: `[label, ...one cell per plan column]`. */
  const rowsUnder = (markup: string, heading: string): string[][] => {
    const table = markup.slice(markup.indexOf("data-pricing-matrix"), markup.indexOf("</table>"));
    const trs = [...table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1]!);
    const isHeading = (tr: string) => /colSpan|colspan/.test(tr);
    const at = trs.findIndex((tr) => isHeading(tr) && textOfMarkup(tr).trim() === heading);
    if (at < 0) throw new Error(`no section headed "${heading}"`);
    const rows: string[][] = [];
    for (const tr of trs.slice(at + 1)) {
      if (isHeading(tr)) break;
      rows.push([...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => textOfMarkup(m[1]!).trim()));
    }
    return rows;
  };

  it("sits in the Scoring section with the plan table's marks: not on Community, on the Event Pass and on Pro", async () => {
    const { markup } = await render([...LIVE, ...AUDIT_ROWS]);
    const rows = rowsUnder(markup, enMarketing["pricing.matrix.section.scoring"]);
    expect(rows.length, "the Scoring section has rows").toBeGreaterThan(0);
    const audit = rows.find((r) => r[0] === enMarketing[LABEL]);
    expect(audit, "the audit trail row is under Scoring").toBeDefined();
    // One cell per column, in the table's own column order, each read from the fixture's cell for that plan.
    const mark = (plan: string) => (AUDIT_ROWS.find((r) => r.plan_key === plan)?.bool_value === true ? "\u2713" : "\u2014");
    expect(audit!.slice(1)).toEqual(PRICING_PLAN_KEYS.map(mark));
    expect(new Set(audit!.slice(1)).size, "the row says two different things (a tick and a dash)").toBe(2);
  });

  it("is worded in all four locales", async () => {
    let checked = 0;
    for (const [lang, dict] of Object.entries(DICTS)) {
      const { markup } = await render([...LIVE, ...AUDIT_ROWS], lang);
      const rows = rowsUnder(markup, dict["pricing.matrix.section.scoring"]!);
      expect(rows.some((r) => r[0] === dict[LABEL]), `${lang}: the row is there in its own words`).toBe(true);
      checked++;
    }
    expect(checked, "anti-vacuity: four locales").toBe(4);
    expect(new Set(Object.values(DICTS).map((d) => d[LABEL])).size, "four different labels, not one copied").toBe(4);
  });
});

/** The Event Pass answer's words about its AI credits, worked by hand: the count in its own plural, and when they expire. */
const AI_TOP_UP: Record<string, (n: number) => string> = {
  en: (n) => `a one-time AI credit top-up (+${n} AI credit${n === 1 ? "" : "s"}) that expires when the pass ends`,
  es: (n) => `una recarga de créditos de IA de una sola vez (+${n} crédito${n === 1 ? "" : "s"} de IA) que caduca cuando termina el pase`,
  fr: (n) => `une recharge ponctuelle de crédits IA (+${n} crédit${n === 1 ? "" : "s"} IA) qui expire à la fin du pass`,
  nl: (n) => `een eenmalige AI-creditbijboeking (+${n} AI-credit${n === 1 ? "" : "s"}) die vervalt als de pass afloopt`,
};

describe("/pricing's Event Pass ticket sells only the rung that is on sale", () => {
  it("the stub quotes the pass's price, caps and one-time credits — never the retired rung's", async () => {
    const { markup, text, plain } = await render(NULL_PASS);
    const stub = textOfMarkup(elementOf(markup, 'data-pass-stub="true"'));
    expect(markup, "the stub itself").toContain("data-pass-stub");
    expect(markup, 'the M slot').toContain('data-pass-stub-slot="m"');
    expect(text).toContain(M_PRICE);
    // The pass's entrants cell is NULL: each format has its own maximum, so the stub says that, never "unlimited" and never a
    // number borrowed from another plan's cell.
    // Read from the STUB element: the pass card's bullet prints the same words, so a page-wide match would be satisfied by the
    // bullet while the stub line was broken or dropped.
    expect(stub, "the stub's own caps line").toContain(
      enMarketing["pricing.pass.stub.capsFormatMax"].replace("{divisions}", String(cellOf("event_pass", "divisions.per_competition.max"))),
    );
    expect(plain, "and the card bullet says it too").toContain(
      enMarketing["pricing.pass.f2.formatMax"].replace("{divisions}", String(cellOf("event_pass", "divisions.per_competition.max"))),
    );
    expect(text).not.toMatch(/unlimited entrants/i);
    // The chip names the stream credits — Seazn credits (owner 2026-11-16, renamed 2026-11-23), at the pass's own one-off figure from the matrix.
    const passCredits = cellOf("event_pass", "streaming.credits.monthly");
    const communityCredits = cellOf("community", "streaming.credits.monthly");
    const proCredits = cellOf("pro", "streaming.credits.monthly");
    const hiddenCredits = cellOf("event_pass_l", "streaming.credits.monthly");
    expect(stub).toContain(`+${passCredits} Seazn credits, worth ${WORTH(passCredits)}, one-time. They expire when the pass ends.`);
    expect(text).not.toMatch(/AI credits, one-time|AI credits \/ month/);
    // Each plan's own monthly figure, singular or plural by its count.
    expect(text).toContain(`${communityCredits} Seazn credits / month, worth ${WORTH(communityCredits)}`);
    expect(text).toContain(`${proCredits} Seazn credits / month, worth ${WORTH(proCredits)}`);
    expect(text).not.toContain(`+${hiddenCredits} Seazn credits`);

    // The negative half, about the CAPS, not just the ladder markup: the
    // retired rung's rows are still in the table above and must not reach the page.
    for (const hidden of RETIRED_PASS_KEYS) expect(markup, hidden).not.toContain(`"${hidden}"`);
    expect(text, "the retired rung's caps are not quoted").not.toContain(
      `${cellOf("event_pass_l", "divisions.per_competition.max")} divisions × ${cellOf("event_pass_l", "entrants.per_division.max")}`,
    );
    // Anti-vacuity: a retired rung exists to be kept out, and its figures really DIFFER from the pass's.
    expect(RETIRED_PASS_KEYS.length).toBeGreaterThan(0);
    expect(passCredits, "the differential: the pass's one-off credits are not the retired rung's").not.toBe(hiddenCredits);
  });

  it("says 'the format's maximum' for a NULL entrants cell, and prints the number once the cell has one", async () => {
    // Both directions: a NULL cell must not drop the caps line (it is the line that sells the pass), and a finite cell must
    // not keep the words (the data change that has to move the page).
    const divisions = cellOf("event_pass", "divisions.per_competition.max");
    const stubOf = async (rows: typeof LIVE) => textOfMarkup(elementOf((await render(rows)).markup, 'data-pass-stub="true"'));
    const nullCell = await stubOf(withCell("event_pass", "entrants.per_division.max", null));
    expect(nullCell, "the stub's own line").toContain(
      enMarketing["pricing.pass.stub.capsFormatMax"].replace("{divisions}", String(divisions)),
    );
    const finite = await stubOf(withCell("event_pass", "entrants.per_division.max", 99));
    expect(finite, "the stub's own line").toContain(`${divisions} divisions × 99 teams or players`);
    expect(finite).not.toContain(enMarketing["pricing.pass.stub.capsFormatMax"].replace("{divisions}", String(divisions)));
  });

  it("drops the caps line rather than quoting a figure it does not have, but keeps selling", async () => {
    // A DB unreachable at build makes `loadMatrix` fail soft to `{}`; a
    // missing row read through `?? null` would advertise an UNLIMITED pass
    // for M's price. Absence must suppress, never embellish — and it must
    // not take the whole offer down with it.
    const { markup, plain } = await render(LIVE.filter((r) => r.plan_key !== "event_pass"));
    const stub = textOfMarkup(elementOf(markup, 'data-pass-stub="true"'));
    const divisions = cellOf("event_pass", "divisions.per_competition.max");
    expect(stub, "no cap may be quoted from a row that isn't there").not.toContain(`${divisions} divisions`);
    expect(stub, "no cap may be quoted from a row that isn't there").not.toContain(
      enMarketing["pricing.pass.stub.capsFormatMax"].replace("{divisions}", String(divisions)),
    );
    expect(plain, "the stub still sells").toContain(M_PRICE);
    expect(stub, "the stub still sells").toContain(M_PRICE);
  });

  it("keeps selling when the HIDDEN rung's matrix rows are missing entirely", async () => {
    // The dormancy half: the stub must not consult a rung it does not
    // render. It reads `event_pass` alone, so `event_pass_l`'s rows going
    // missing must be invisible to it.
    const { markup, plain } = await render(NULL_PASS.filter((r) => r.plan_key !== "event_pass_l"));
    expect(plain).toContain(M_PRICE);
    expect(textOfMarkup(elementOf(markup, 'data-pass-stub="true"'))).toContain(
      enMarketing["pricing.pass.stub.capsFormatMax"].replace("{divisions}", String(cellOf("event_pass", "divisions.per_competition.max"))),
    );
  });

  it("never claims a multiplier anywhere on the page", async () => {
    // 2.03x in USD but 1.96x in GBP and 2.25x in INR, so any "double" framing
    // is false in some currency (ledger copy constraint, T2). "double
    // elimination" is a BRACKET FORMAT and reaches this page in the matrix row
    // label (`pricing.matrix.formats.double_elim`), so it is stripped first.
    // W3 fix round 1 removed it from the pass bullet (`pricing.pass.f3`)
    // separately — that example oversold community's own double-elim grant —
    // but the strip stays regardless of which surface names the format.
    const { text } = await render();
    const priceCopy = text.toLowerCase().replace(/double elim(ination)?/g, "");
    expect(priceCopy).not.toMatch(/\bdouble\b|\btwice\b|\b2×\b|\b2x\b/);
    expect(priceCopy).not.toContain("best value");
  });
});

// ── W3 fix round 2, item 1: the crossover paragraph is unreadable at 84px
// (two-up phone columns). Owner-specified shape: the stub's two slots stack
// as full-width row cards on every width the stub grid ever renders at
// (phone AND the narrow desktop stub column) — never a 2-up phone
// comparison. `crossoverStubLine` is truthy against the default LIVE fixture
// (community/pro fee rows both present), so this render exercises the
// two-slot case the bug lived in.
describe("/pricing's Event Pass stub: row cards, not a 2-up phone comparison (W3 fix round 2)", () => {
  it("never renders the stub's two slots as a 2-up grid — always one column", async () => {
    const { markup } = await render();
    const gridClass = /class="([^"]*)"[^>]*>\s*<div[^>]*data-pass-stub-slot="m"/.exec(
      markup,
    )?.[1];
    expect(gridClass, "the stub's grid wrapper").toBeTruthy();
    expect(gridClass).toContain("grid-cols-1");
    expect(gridClass).not.toContain("grid-cols-2");
  });

  it("keeps the price and its per-event suffix on one line", async () => {
    const { markup } = await render();
    const priceMatch = /<p[^>]*data-pass-price[^>]*>([\s\S]*?)<\/p>/.exec(markup);
    expect(priceMatch, "the price line").not.toBeNull();
    expect(priceMatch![0]).toMatch(/class="[^"]*\bwhitespace-nowrap\b[^"]*"/);
    // Positive pair: the price AND its suffix are both actually inside it.
    const inner = priceMatch![1]!.replace(/<[^>]*>/g, "").trim();
    expect(inner).toContain(M_PRICE);
    expect(inner).toContain((enMarketing as Record<string, string>)["pricing.pass.per"]!.trim());
  });
});

// ── W3 fix round 2, item 2: "Size M" / "Event Pass M" name a distinction no
// customer can act on with one sellable rung. Both surfaces read "Event
// Pass" now. UPDATE 2026-09-05: the crossover sentence's own naming of the
// rung (M_RUNG) is NOT untouched by this any more — the owner extended the
// same "no rung suffix on a selling surface" ruling to it, so it dropped
// `{rung}` too; see "names no rung — one is on sale…" further down this file
// and `pricing-crossover.test.ts`'s `rungFaults`.
describe("/pricing names the pass plainly — no rung suffix on a selling surface (W3 fix round 2)", () => {
  it("the ticket stub's price card reads \"Event Pass\", never \"Size M\"", async () => {
    const { markup } = await render();
    const label = /data-pass-stub-slot="m"[^>]*>\s*<p[^>]*>([\s\S]*?)<\/p>/
      .exec(markup)?.[1]
      ?.replace(/<[^>]*>/g, "")
      .trim();
    expect(label).toBe("Event Pass");
  });

  it("the comparison table's Event Pass column header carries no rung suffix", async () => {
    const label = (enMarketing as Record<string, string>)["pricing.table.pass"]!;
    expect(label).toBe("Event Pass");
  });

  it("never prints \"Size\" or a bare rung letter beside the pass name anywhere on the page", async () => {
    const { plain } = await render();
    expect(plain).not.toMatch(/\bSize M\b/);
    expect(plain).not.toContain("Event Pass M");
  });
});

describe("/pricing's comparison table has no column for a rung nobody can buy", () => {
  const columns = (markup: string): string[] =>
    [...markup.matchAll(/data-pricing-column="([^"]+)"/g)].map((m) => m[1]!);

  it("enumerates the column set and finds no hidden rung in it", async () => {
    const { markup, text } = await render();
    const rendered = columns(markup);
    // The positive: the table is really there, with the free plan, the rung on
    // sale, and Pro. A negative-only assertion passes on a table that lost its
    // <thead> altogether.
    expect(markup).toContain("data-pricing-matrix");
    expect(rendered).toContain("community");
    expect(rendered).toContain("pro");
    for (const sellable of PASS_KEYS) expect(rendered).toContain(sellable);
    // …and the negative.
    for (const hidden of RETIRED_PASS_KEYS) {
      expect(rendered, `${hidden} has no column`).not.toContain(hidden);
      const label = (enMarketing as Record<string, string>)["pricing.table.pass"]!;
      expect(text, "no heading names the hidden rung").not.toContain(
        `${label} L`,
      );
    }
  });

  it("is a REAL table at desktop — visible with no click needed", async () => {
    const { markup } = await render();
    // `hidden md:block`: at ≥768 the table renders unconditionally.
    expect(markup).toMatch(/class="[^"]*\bhidden\b[^"]*\bmd:block\b[^"]*"[^>]*tabindex="0"/);
  });
});

// ── The fee pills (R14): Free and Pro both print `{fee}% platform fee`,
// derived from the SAME `registration.fee_bps` row the comparison table
// renders from — never a typed number.
describe("/pricing's fee pills are derived, never typed", () => {
  /** The pill's OWN text, scoped by its data attribute — never a bare
   *  substring search on the whole page. The crossover sentence in the stub
   *  also contains the phrase "…% platform fee against …%", so a page-wide
   *  `toContain("2% platform fee")` is satisfied by that sentence even when
   *  Pro's own pill is broken — measured: a mutant that hardcoded both pills
   *  to 5% survived a page-wide substring check and only reddened once the
   *  assertion was scoped to the pill element itself. */
  const pillText = (markup: string, attr: string): string | null => {
    const re = new RegExp(`${attr}[^>]*>([\\s\\S]*?)<\\/p>`);
    const m = re.exec(markup);
    return m ? m[1]!.trim() : null;
  };

  it("prints Free's and Pro's own rate, and they differ", async () => {
    const { markup } = await render();
    expect(pillText(markup, "data-community-fee-pill")).toBe("5% fee on card entry fees");
    expect(pillText(markup, "data-pro-fee-pill")).toBe("3% fee on card entry fees");
  });

  it("suppresses a pill it cannot read rather than printing a hole", async () => {
    const { markup } = await render(LIVE.filter((r) => r.feature_key !== "registration.fee_bps"));
    expect(pillText(markup, "data-community-fee-pill")).toBeNull();
    expect(pillText(markup, "data-pro-fee-pill")).toBeNull();
  });
});

// ── W3 fix round 2, item 6: a dedicated Platform fee FAQ entry, naming
// per-plan rates DERIVED from the live matrix (never typed) and stating the
// fee is ADDITIVE to Stripe's own processing — something no copy on the page
// stated before this. Names no specific Stripe rate (that is Stripe's to
// change).
describe("/pricing's FAQ has a dedicated Platform fee entry (W3 fix round 2, item 6)", () => {
  it("names all three live rates and states the fee is additive to Stripe's own", async () => {
    const { plain } = await render();
    const question = (enMarketing as Record<string, string>)["pricing.faq.platformFee.q"]!;
    const answerTemplate = (enMarketing as Record<string, string>)["pricing.faq.platformFee.a"]!;
    expect(plain, "the question").toContain(question);
    // The three LIVE rates (5, 2.5 and 3, per the LIVE fixture's bps rows) actually reach the
    // page, in the order the answer names them — not typed here.
    expect(plain).toMatch(/5%.{0,60}2\.5%.{0,60}3%/s);
    // Additive, not instead of — the finding item 6 exists for.
    expect(answerTemplate.toLowerCase()).toMatch(/on top of|in addition|additive/);
    // Never pins a Stripe rate — checked on the SOURCE dictionary string, not
    // the rendered page, so a coincidental nearby "%" from an unrelated FAQ
    // answer can't produce a false pass or a false fail. The only digits this
    // answer may contain are the three {…Fee} placeholders, which are OUR
    // rates; Stripe's own rate is never named.
    expect(answerTemplate.replace(/\{[a-zA-Z]+\}/g, ""), "a bare digit outside a placeholder").not.toMatch(
      /\d/,
    );
  });

  it("suppresses the entry rather than printing an unfilled placeholder if a rate cannot be read", async () => {
    const { plain } = await render(LIVE.filter((r) => r.feature_key !== "registration.fee_bps"));
    expect(plain, "an unfilled placeholder must never reach the page").not.toMatch(/\{[a-z]\w*Fee\}/i);
    expect(plain).not.toContain(
      (enMarketing as Record<string, string>)["pricing.faq.platformFee.q"],
    );
    // The "Can I charge entry fees?" answer quotes the same three rates (A2b made them placeholders), so it goes too.
    expect(plain).not.toContain((enMarketing as Record<string, string>)["pricing.faq.fees.q"]);
  });

  it("the 'Can I charge entry fees?' answer quotes the live rates in every locale, the decimal in the locale's own mark", async () => {
    // 5, 2.5 and 3 from the LIVE fixture's bps rows. The comma is the French/Spanish/Dutch mark; a typed "3%" could not say it.
    const MARK: Record<string, string> = { en: "2.5", es: "2,5", fr: "2,5", nl: "2,5" };
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"]) {
      const { plain } = await render(LIVE, locale);
      const question = ({ en: enMarketing, es: esMarketing, fr: frMarketing, nl: nlMarketing } as Record<string, Record<string, string>>)[
        locale
      ]!["pricing.faq.fees.q"]!;
      expect(plain, `${locale}: the question is on the page`).toContain(question);
      const at = plain.indexOf(question);
      const answer = plain.slice(at, at + 700);
      expect(answer, `${locale}: Community, the pass and Pro, in the order the answer names them`).toMatch(
        new RegExp(`5\\s?%.{0,80}${MARK[locale]!.replace(".", "\\.")}\\s?%.{0,120}3\\s?%`, "s"),
      );
      expect(answer, `${locale}: no unfilled placeholder`).not.toMatch(/\{[a-z]\w*Fee\}/i);
      checked += 1;
    }
    expect(checked, "anti-vacuity: four locales").toBe(4);
  });

  /** The other two FAQ answers that name a card rate: "How does an Event Pass work?" (the pass's rate against Community's) and the
   *  billing-groups answer (Community's rate to Pro's). Both were typed ("3% ... 5%", "5% to 2%") and stale against the rows until
   *  A2b. Each figure below is worked from the LIVE fixture's `fee_bps` row by `bps / 100`, never from `feeNumber`. */
  it("the Event Pass and billing-group answers quote the live rates in every locale, the decimal in the locale's own mark", async () => {
    const pct = (plan: string, locale: string): string => {
      const bps = LIVE.find((r) => r.plan_key === plan && r.feature_key === "registration.fee_bps")!.int_value!;
      const n = String(bps / 100);
      return locale === "en" ? n : n.replace(".", ",");
    };
    const DICT = { en: enMarketing, es: esMarketing, fr: frMarketing, nl: nlMarketing } as Record<string, Record<string, string>>;
    const ANSWERS: { key: string; first: string; second: string }[] = [
      { key: "eventPass", first: "event_pass", second: "community" },
      { key: "groups", first: "community", second: "pro" },
    ];
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"]) {
      const { plain } = await render(LIVE, locale);
      for (const { key, first, second } of ANSWERS) {
        const question = DICT[locale]![`pricing.faq.${key}.q`]!;
        const at = plain.indexOf(question);
        expect(at, `${locale}/${key}: the question is on the page`).toBeGreaterThanOrEqual(0);
        const answer = plain.slice(at + question.length, at + question.length + 1200);
        expect(answer, `${locale}/${key}: no unfilled placeholder`).not.toMatch(/\{[a-z]\w*Fee\}/i);
        expect(answer, `${locale}/${key}: ${first} then ${second}, each from its own row`).toMatch(
          new RegExp(`${pct(first, locale).replace(".", "\\.")}\\s?%.{1,90}?${pct(second, locale).replace(".", "\\.")}\\s?%`, "s"),
        );
        checked += 1;
      }
    }
    expect(checked, "anti-vacuity: two answers in four locales").toBe(8);
    // The differential: the pass answer used to say a typed "3%"; it now says the row's 2.5, which no integer could.
    expect((await render(LIVE, "en")).plain).not.toMatch(/a 3% platform fee on its entry fees/);
  });

  it("hides the Event Pass and billing-group answers, not just the fee ones, when a rate cannot be read", async () => {
    const { plain } = await render(LIVE.filter((r) => r.feature_key !== "registration.fee_bps"));
    expect(plain, "an unfilled placeholder must never reach the page").not.toMatch(/\{[a-z]\w*Fee\}/i);
    for (const key of ["eventPass", "groups"]) {
      expect(plain, `${key}: hidden`).not.toContain((enMarketing as Record<string, string>)[`pricing.faq.${key}.q`]);
    }
    // The positive pair: an answer with no rate in it stays.
    expect(plain, "a rate-free answer still renders").toContain((enMarketing as Record<string, string>)["pricing.faq.card.q"]);
  });

  it("is registered in FAQ_KEYS — a dictionary key nothing renders is an inert seam", async () => {
    const { plain } = await render();
    // A run of the answer's own static prose that carries no placeholder —
    // proves the KEY is wired into FAQ_KEYS and actually rendered, not just
    // present in the dictionary.
    expect(plain).toContain("Connect your club's Stripe account and payouts go straight to the club");
  });
});

// ── The comparison surfaces: a table at ≥768, a per-plan accordion at 320 —
// same `sections` data, two renderers.
describe("/pricing's table and its 320 accordion agree, row for row", () => {
  it("the accordion lists exactly PRICING_PLAN_KEYS, and no more", async () => {
    const { markup } = await render();
    expect(markup).toContain("data-pricing-accordion");
    const plans = [...markup.matchAll(/data-pricing-accordion-plan="([^"]+)"/g)].map((m) => m[1]!);
    expect(plans).toEqual([...PRICING_PLAN_KEYS]);
  });

  it("every accordion row's value matches the table's for the same plan", async () => {
    const { markup } = await render();
    // Pull the table's own cell text, keyed by (row label key, plan), out of
    // the SAME markup the accordion renders from — one source of truth
    // compared against itself through two renderers.
    const tableMatch = /<table[^>]*data-pricing-matrix[^>]*>([\s\S]*?)<\/table>/.exec(markup);
    expect(tableMatch, "the table itself").not.toBeNull();
    const tableHtml = tableMatch![1]!;
    const headerCols = [...tableHtml.matchAll(/data-pricing-column="([^"]+)"/g)].map((m) => m[1]!);

    const rowRe = /<tr>\s*<td class="font-medium[^"]*">([\s\S]*?)<\/tr>/g;
    const tableCells: Record<string, string[]> = {};
    for (const rowHtml of tableHtml.match(/<tr>[\s\S]*?<\/tr>/g) ?? []) {
      const cells = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) =>
        m[1]!.replace(/<[^>]*>/g, "").trim(),
      );
      if (cells.length !== headerCols.length + 1) continue; // section header row
      tableCells[cells[0]!] = cells.slice(1);
    }
    void rowRe; // documents the row shape considered above; matched via match() instead

    // Now walk the accordion and compare each `dd` to the table's cell for
    // the same plan and the same row label text.
    for (const plan of headerCols) {
      const detailsRe = new RegExp(
        `data-pricing-accordion-plan="${plan}"[\\s\\S]*?<\\/details>`,
      );
      const detailsHtml = detailsRe.exec(markup)?.[0];
      expect(detailsHtml, `${plan} accordion section`).toBeTruthy();
      const rows = [...(detailsHtml ?? "").matchAll(
        /data-pricing-accordion-row="[^"]*"[^>]*>\s*<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/g,
      )];
      expect(rows.length, `${plan} has rows`).toBeGreaterThan(0);
      const planIndex = headerCols.indexOf(plan);
      let checked = 0;
      for (const [, dtHtml, ddHtml] of rows) {
        const label = dtHtml!.replace(/<[^>]*>/g, "").trim();
        const value = ddHtml!.replace(/<[^>]*>/g, "").trim();
        const tableRow = tableCells[label];
        if (!tableRow) continue; // a row whose label carries a note line — matched loosely below
        expect(value, `${plan}/${label}`).toBe(tableRow[planIndex]);
        checked += 1;
      }
      expect(checked, `${plan}: nothing was actually compared`).toBeGreaterThan(3);
    }
  });

  // W3 fix round 2 (items 3 + 6): a row's noteKey used to render only in the
  // ≥768 table — the 320 accordion built its own `<dt>` with no note at all,
  // which would have made the fees row's additive-fee disclosure and the
  // staff-granted routing note both INVISIBLE on a phone. `rule 22`-shaped:
  // a class-scan cannot see this, only a render can.
  it("renders a row's note on the phone accordion too, not just the ≥768 table", async () => {
    const { markup } = await render();
    // React escapes `'` as `&#x27;` in raw markup — unescape before comparing,
    // same as `render()`'s own `plain` field does for the whole page.
    const unescape = (s: string) => s.replace(/&#x27;|&#39;/g, "'");
    const noteText = (enMarketing as Record<string, string>)["pricing.matrix.fees.note"]!;

    const tableMatch = /<table[^>]*data-pricing-matrix[^>]*>([\s\S]*?)<\/table>/.exec(markup);
    expect(tableMatch, "the table itself").not.toBeNull();
    expect(unescape(tableMatch![1]!), "the table already carries the note").toContain(noteText);

    const accordionMatch = /data-pricing-accordion[\s\S]*$/.exec(markup)?.[0];
    expect(accordionMatch, "the accordion itself").toBeTruthy();
    expect(unescape(accordionMatch!), "the accordion must carry the same note").toContain(
      noteText,
    );
  });
});

// The old FORMATS section is two sections (owner, 2026-12-14, "formats layout"): the competition formats, then the standings and rules. The
// builder's rules are lib/__tests__/pricing-matrix-format-rows.test.ts's; this proves the PAGE paints them, in order, in every language, the note of
// the first row in the table AND the phone accordion, and a tick under exactly the plans whose entitlements say so.
describe("/pricing's Competition formats and Standings and rules sections", () => {
  const DICTS: Record<string, Record<string, string>> = { en: enMarketing, es: esMarketing, fr: frMarketing, nl: nlMarketing };
  const SECTION_KEYS = ["pricing.matrix.section.formats", "pricing.matrix.section.standings"] as const;
  const ROW_KEYS = [
    "pricing.matrix.formats.core",
    "pricing.matrix.formats.double_elim",
    "pricing.matrix.formats.advanced",
    "pricing.matrix.standings.own_rules",
    "pricing.matrix.standings.carry_over",
    "pricing.matrix.discipline.enforced",
  ] as const;
  /** The six entitlements, per plan. They differ across plans on purpose, and row 4's two keys differ from one another on pro. */
  const FLAGS: Record<string, Record<string, boolean>> = {
    "formats.double_elim": { community: true, event_pass: true, pro: true },
    "formats.advanced": { community: false, event_pass: true, pro: true },
    "standings.custom_points": { community: true, pro: true },
    "tiebreakers.custom": { community: true, pro: false },
    "standings.carry_over": { community: false, pro: true },
    "discipline.enforced": { community: false, event_pass: true, pro: true },
  };
  const ROWS = [
    ...LIVE,
    ...Object.entries(FLAGS).flatMap(([feature_key, plans]) =>
      Object.entries(plans).map(([plan_key, value]) => ({ plan_key, feature_key, bool_value: value, int_value: null })),
    ),
  ];
  const flag = (feature: string, plan: string): boolean => FLAGS[feature]![plan] ?? (plan === "event_pass" ? FLAGS[feature]!.community : undefined) ?? false;
  /** What the table says under each plan: the pass has no row of its own in some of these and reads community's, like the resolver. */
  const EXPECTED_TICKS = (plan: string): string[] =>
    [
      true,
      flag("formats.double_elim", plan),
      flag("formats.advanced", plan),
      flag("standings.custom_points", plan) && flag("tiebreakers.custom", plan),
      flag("standings.carry_over", plan),
      flag("discipline.enforced", plan),
    ].map((on) => (on ? "✓" : "—"));
  const decode = (html: string) => textOfMarkup(html).trim();
  /** The table's lines in order: a section's heading is one cell, a row is its label plus one cell per column. */
  const linesOf = (markup: string): string[][] => {
    const table = /<table[^>]*data-pricing-matrix[^>]*>([\s\S]*?)<\/table>/.exec(markup)![1]!;
    return (table.match(/<tr>[\s\S]*?<\/tr>/g) ?? []).map((tr) => [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => decode(m[1]!)));
  };
  const OWNER_EN = {
    sections: ["Competition formats", "Standings and rules"],
    rows: [
      "League, groups, knockout and Swiss",
      "Double elimination and playoffs (IPL-style, Swiss playoff)",
      "Americano, Mexicano and ladders",
      "Your own points and tiebreakers",
      "Carry standings from one phase to the next",
      "Cards turn into suspensions automatically",
    ],
  };

  it("prints the two headings and the six rows in the owner's order, each in the visitor's language", async () => {
    let checked = 0;
    for (const [lang, dict] of Object.entries(DICTS)) {
      const lines = linesOf((await render(ROWS, lang)).markup);
      const heading = (key: string) => lines.findIndex((cells) => cells.length === 1 && cells[0] === dict[key]);
      const rowAt = (key: string) => lines.findIndex((cells) => cells.length > 1 && cells[0]!.startsWith(dict[key]!));
      const at = [heading(SECTION_KEYS[0]), ...ROW_KEYS.slice(0, 3).map(rowAt), heading(SECTION_KEYS[1]), ...ROW_KEYS.slice(3).map(rowAt)];
      expect(at.every((i) => i >= 0), `${lang}: every heading and row is in the table (${at.join(",")})`).toBe(true);
      expect(at, `${lang}: in the owner's order, one directly after the other`).toEqual(Array.from({ length: 8 }, (_, i) => at[0]! + i));
      checked += at.length;
    }
    expect(checked, "anti-vacuity: eight lines in four languages").toBe(8 * 4);
    // English is the owner's own wording, typed from the approval.
    const en = DICTS.en!;
    expect(SECTION_KEYS.map((k) => en[k])).toEqual(OWNER_EN.sections);
    expect(ROW_KEYS.map((k) => en[k])).toEqual(OWNER_EN.rows);
  });

  it("ticks each plan's column from the entitlements: all three plans on row 1, row 4 only where both of its keys hold", async () => {
    const lines = linesOf((await render(ROWS)).markup);
    const rows = ROW_KEYS.map((key) => lines.find((cells) => cells.length > 1 && cells[0]!.startsWith(enMarketing[key])));
    expect(rows.every((r) => r !== undefined), "all six rows rendered").toBe(true);
    const printed = PRICING_PLAN_KEYS.map((plan) => rows.map((r) => r![1 + PRICING_PLAN_KEYS.indexOf(plan)]));
    expect(printed).toEqual(PRICING_PLAN_KEYS.map((plan) => EXPECTED_TICKS(plan)));
    expect(new Set(printed.flat()).size, "anti-vacuity: both ticks and dashes were painted").toBe(2);
  });

  it("carries the first row's note in the table AND the phone accordion, in every language, and no other row of the two sections has one", async () => {
    let checked = 0;
    for (const [lang, dict] of Object.entries(DICTS)) {
      const { markup } = await render(ROWS, lang);
      const note = dict["pricing.matrix.formats.core.note"]!;
      const table = textOfMarkup(/<table[^>]*data-pricing-matrix[^>]*>([\s\S]*?)<\/table>/.exec(markup)![1]!);
      const accordion = textOfMarkup(/data-pricing-accordion[\s\S]*$/.exec(markup)![0]);
      expect(table, `${lang}: the table carries the note`).toContain(note);
      expect(accordion, `${lang}: the accordion carries it too`).toContain(note);
      const rowOf = (key: string) => elementOf(markup, `data-pricing-accordion-row="${key}"`);
      expect(rowOf(ROW_KEYS[0]), `${lang}: it hangs on the first row's label`).toContain("data-hint-trigger");
      for (const key of ROW_KEYS.slice(1)) expect(rowOf(key), `${lang}: ${key} has no note`).not.toContain("data-hint-trigger");
      checked += 2;
    }
    expect(checked, "anti-vacuity: table and accordion in four languages").toBe(8);
  });
});

/**
 * ── THE SECONDARY, WEAKER GUARD: what a Spanish visitor actually reads ──────
 *
 * The PRIMARY guard for the plan-card bullets is the source scan in
 * `lib/__tests__/pricing-card-i18n.test.ts`. It has to be, because this test
 * CANNOT tell a dictionary lookup from a hardcoded Spanish literal — both
 * render the same bytes, so it would go on passing the moment someone pastes
 * translated prose back into the component and lets the other three locales
 * rot. Say that out loud rather than leave the next reader to assume the
 * rendered assertion is the one doing the work.
 *
 * What it DOES add, and the source scan cannot: it drives the real page
 * component, in the real locale, through `getDictionary`'s en-merge — so a key
 * that exists in `en` and is simply MISSING from `es` (parity-green if the key
 * were absent everywhere, and invisible to a per-file read) shows up here as
 * English on a Spanish page. That is the leak this catches. This also covers
 * every key R14 added (the rail, the stub, the fee pills, the Contact-us
 * heading) — nothing about that set is special-cased below.
 */
describe("the plan cards speak the visitor's language", () => {
  const DICTS: Record<string, Dict> = {
    en: enMarketing as Dict,
    es: esMarketing as Dict,
    fr: frMarketing as Dict,
    nl: nlMarketing as Dict,
  };

  /** The fixture rows, in the shape `cardBullets` reads — so the expectations
   *  are what the page's own resolver produces for that locale, never a table
   *  of sentences typed into this file. */
  const FIXTURE: MatrixData = LIVE.reduce<MatrixData>((acc, r) => {
    (acc[r.feature_key] ??= {})[r.plan_key] = {
      bool_value: r.bool_value,
      int_value: r.int_value,
    };
    return acc;
  }, {});

  const bulletsIn = (locale: string): string[] => [
    ...cardBullets(DICTS[locale]!, FREE_CARD_BULLETS, FIXTURE, locale),
    ...cardBullets(DICTS[locale]!, PASS_CARD_BULLETS, FIXTURE, locale),
    ...cardBullets(DICTS[locale]!, PRO_CARD_BULLETS, FIXTURE, locale),
  ];

  /**
   * ── THE RAW KEY, WHICH ONLY A RENDER CAN SEE ─────────────────────────────
   *
   * `t(dict, key)` RETURNS THE KEY when the key is missing. Not an empty
   * string, not a throw — the dotted key itself, painted onto the page. This
   * is the guard that would have caught the `pricing.pro.name` defect
   * (see git history), and it is what proves every R14 key actually resolves
   * in all four locales — including a locale simply missing a NEW key, which
   * `i18n:check`'s parity comparison would also catch, but a render is the
   * more direct proof for a page test.
   */
  it.each(["en", "es", "fr", "nl"])(
    "paints no raw dictionary key on /%s/pricing",
    async (locale) => {
      const { plain } = await render(LIVE, locale);
      const raw = [...plain.matchAll(/\b[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9]+){2,}\b/g)]
        .map((m) => m[0])
        .filter((tok) => !/^\d|\.(?:tsx?|json|com|club|io)$/.test(tok));
      expect(raw, `${locale}: a dictionary lookup missed and rendered its key`).toEqual([]);
    },
  );

  /** The FAQ answers quote the three card rates through `{communityFee}`/`{passFee}`/`{proFee}`, each read from the fee_bps row of
   *  the fixture and printed in the visitor's locale (A2b): the pass's 250 bps is 2.5, which French writes "2,5". Every expected
   *  figure is worked from the row by `bps / 100`, never read back from `feeNumber`. */
  it("the FAQ prints the pass's 2.5 as 2,5 in French and keeps the point in English", async () => {
    const bpsOf = (plan: string): number =>
      LIVE.find((r) => r.plan_key === plan && r.feature_key === "registration.fee_bps")!.int_value!;
    const pass = String(bpsOf("event_pass") / 100);
    const pro = String(bpsOf("pro") / 100);
    expect(pass, "premise: the pass rate is a decimal an integer column could not carry").toBe("2.5");
    const fr = (await render(LIVE, "fr")).plain;
    expect(fr, "fr FAQ: pass rate with the decimal comma").toContain(`${pass.replace(".", ",")} % sur une compétition dotée d'un Pass Événement`);
    expect(fr, "fr FAQ: Pro's whole rate").toContain(`${pro} % en Pro`);
    expect(fr, "fr FAQ: no English point left in the quoted rate").not.toContain(`${pass} %`);
    const en = (await render(LIVE, "en")).plain;
    expect(en, "en FAQ keeps the point").toContain(`${pass}%`);
    expect(en, "en FAQ: no comma").not.toContain(`${pass.replace(".", ",")}%`);
  });

  it("would have caught the key that shipped", () => {
    const probe = /\b[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9]+){2,}\b/g;
    for (const key of ["pricing.pro.name", "pricing.faq.annual.a", "billing.intervalChange.toYearly"]) {
      expect([...`Pro ${key} $10.75`.matchAll(probe)].map((m) => m[0]), key).toEqual([key]);
    }
    for (const notAKey of ["$128.99 billed yearly", "more than two months free", "2%", "u.s. only"]) {
      expect([...notAKey.matchAll(probe)].map((m) => m[0]), notAKey).toEqual([]);
    }
  });

  it("renders every card bullet in English on /en/pricing", async () => {
    const { plain } = await render(LIVE, "en");
    const expected = bulletsIn("en");
    expect(expected.length, "no bullets to check — the cards render nothing").toBe(24);
    for (const bullet of expected) expect(plain, bullet).toContain(bullet);
  });

  it.each(["es", "fr", "nl"])(
    "renders every card bullet in %s, and no English one, on that locale's page",
    async (locale) => {
      const { plain } = await render(LIVE, locale);
      const translated = bulletsIn(locale);
      const english = bulletsIn("en");
      expect(translated.length).toBe(24);

      for (const bullet of translated) {
        expect(plain, `${locale}: missing "${bullet}"`).toContain(bullet);
      }
      for (const bullet of english) {
        expect(plain, `${locale}: English leaked — "${bullet}"`).not.toContain(bullet);
      }
      expect(translated.filter((b) => english.includes(b)), `${locale} is not translated`).toEqual([]);
    },
  );

  it("still quotes the live caps and fee rates in a non-English locale", async () => {
    const { plain } = await render(LIVE, "es");
    // The pass's 2.5% reads with a decimal comma on the Spanish page ("2,5%"), the one a point would get wrong.
    const figures = [
      cellOf("community", "competitions.max_active"),
      cellOf("community", "divisions.per_competition.max"),
      cellOf("community", "entrants.per_division.max"),
      cellOf("event_pass", "divisions.per_competition.max"),
      cellOf("pro", "divisions.per_competition.max"),
    ].map(String);
    for (const figure of [...figures, "5%", "3%", "2,5%"]) {
      expect(plain, `es: the ${figure} figure`).toContain(figure);
    }
    expect(plain, "an unfilled placeholder reached the page").not.toMatch(/\{[a-z]\w*\}/i);
  });

  it("renders the rail's sport names translated, on a non-English locale", async () => {
    const { plain } = await render(LIVE, "fr");
    for (const sport of PRICING_RAIL_SPORTS) {
      const frValue = (frMarketing as Record<string, string>)[pricingRailKey(sport)]!;
      expect(plain, `fr: ${sport}`).toContain(frValue);
    }
  });
});

// ── F1 (plan-limits and streaming credits): marketing reads every figure. Each case changes ONE source and watches the page
// follow it, because a render against today's values cannot tell a figure that is READ from one that is typed and happens to
// agree. Every sweep prints what it checked, and zero checked is a failure.
describe("/pricing reads every figure from its source", () => {
  afterEach(() => {
    h.currency = "usd";
  });

  const decode = (s: string) => s.replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"');

  it("the hero ticket price is the pass's price in every supported currency", async () => {
    const seen = new Set<string>();
    for (const currency of SUPPORTED_CURRENCIES) {
      h.currency = currency;
      const { markup } = await render();
      const hero = /data-pass-price[^>]*>([\s\S]*?)<span/.exec(markup)?.[1];
      expect(hero, `${currency}: the hero price element`).toBeTruthy();
      const want = formatMinor(passPrice(currency, "event_pass"), currency);
      expect(decode(hero!).trim(), `${currency}: the hero price`).toBe(want);
      seen.add(want);
    }
    expect(seen.size, "anti-vacuity: four currencies, four different prices — a typed USD price would collapse this").toBe(
      SUPPORTED_CURRENCIES.length,
    );
  });

  it("every plan-card figure, the stub line and the FAQ follow their catalogue cell, and no old figure survives", async () => {
    // Cells moved to values nobody else on the page uses. The Community card quotes competitions, divisions and entrants; the
    // pass card, the stub and the FAQ quote the pass's divisions and entrants; Pro's card quotes its divisions and entrants.
    const moved = [
      ["community", "competitions.max_active", 9],
      ["community", "divisions.per_competition.max", 6],
      ["community", "entrants.per_division.max", 41],
      ["event_pass", "divisions.per_competition.max", 7],
      ["event_pass", "entrants.per_division.max", 99],
      ["pro", "divisions.per_competition.max", 8],
      ["pro", "entrants.per_division.max", 111],
    ] as const;

    const rows = moved.reduce<typeof LIVE>(
      (acc, [plan, feature, value]) => [
        ...acc.filter((r) => !(r.plan_key === plan && r.feature_key === feature)),
        { plan_key: plan, feature_key: feature, bool_value: null, int_value: value },
      ],
      LIVE,
    );
    const { plain } = await render(rows);
    const claims: [string, string][] = [
      ["Community competitions", "9 active competitions"],
      ["Community divisions", "6 divisions"],
      ["Community entrants", "41 teams or players per division"],
      ["pass card", "7 divisions, 99 teams or players each"],
      ["pass stub", "7 divisions × 99 teams or players"],
      ["pass FAQ", "7 divisions and 99 teams or players per division"],
      ["Pro divisions", "8 divisions each"],
      ["Pro entrants", "111 teams or players per division"],
    ];
    for (const [where, phrase] of claims) expect(plain, where).toContain(phrase);
    // The old figures are gone from the sentences that carried them (the fixture's own numbers, read from LIVE).
    const stale: [string, string][] = [
      ["pass card", `${cellOf("event_pass", "divisions.per_competition.max")} divisions, `],
      ["Pro divisions", `${cellOf("pro", "divisions.per_competition.max")} divisions each`],
      ["Community entrants", `${cellOf("community", "entrants.per_division.max")} teams or players per division`],
      ["Community competitions", `${cellOf("community", "competitions.max_active")} active competitions`],
    ];
    for (const [where, phrase] of stale) expect(plain, `${where}: ${phrase}`).not.toContain(phrase);
    expect(claims.length + stale.length, "anti-vacuity: twelve statements checked").toBe(12);
  });

  it("a NULL entrants cell reads 'Format maximum' in the comparison table, twice, and never as an infinity", async () => {
    const { markup } = await render(NULL_BOTH);
    const table = /<table[^>]*data-pricing-matrix[^>]*>([\s\S]*?)<\/table>/.exec(markup)?.[1];
    expect(table, "the table itself").toBeTruthy();
    const label = decode(enMarketing["pricing.matrix.entrants.per_division.max"]);
    const row = table!.split("<tr").find((r) => decode(r).includes(label));
    expect(row, "the entrants row").toBeTruthy();
    const words = enMarketing["pricing.matrix.formatMax"];
    expect(decode(row!).split(words).length - 1, "the pass and Pro cells").toBe(2);
    expect(row, "no infinity on a NULL entrants cell").not.toContain("∞");
    // The competitions row keeps its infinity: only entrants is reworded.
    const comps = table!.split("<tr").find((r) => decode(r).includes(decode(enMarketing["pricing.matrix.competitions.max_active"])));
    expect(comps, "the competitions row").toBeTruthy();
    expect(comps).toContain("∞");
    expect(comps).not.toContain(words);
  });

  it("a MISSING entrants row is a dash in the table and no bullet on the card, never 'Format maximum'", async () => {
    // The other half of the NULL special case: only a PRESENT NULL cell is the format's own maximum. A row that is not there (a
    // table that failed to load for Pro) says nothing about a ceiling, so the table prints a dash and the Pro card drops its bullet.
    const rows = NULL_PASS.filter((r) => !(r.plan_key === "pro" && r.feature_key === "entrants.per_division.max"));
    expect(rows.length, "premise: exactly one row was dropped").toBe(NULL_PASS.length - 1);
    const { markup, plain } = await render(rows);
    const table = /<table[^>]*data-pricing-matrix[^>]*>([\s\S]*?)<\/table>/.exec(markup)![1]!;
    const label = decode(enMarketing["pricing.matrix.entrants.per_division.max"]);
    const row = table.split("<tr").find((r) => decode(r).includes(label));
    expect(row, "the entrants row").toBeTruthy();
    const cells = row!
      .split("<td")
      .slice(1)
      .map((td) => decode(/^[^>]*>([\s\S]*?)<\/td>/.exec(td)![1]!.replace(/<[^>]*>/g, " ")).trim());
    const columns = ["label", ...PRICING_PLAN_KEYS];
    expect(cells.length, "one cell per column").toBe(columns.length);
    const at = (plan: string) => cells[columns.indexOf(plan)]!;
    expect(at("pro"), "Pro has no row").toBe("—");
    expect(at("event_pass"), "the pass still has a present NULL cell").toBe(enMarketing["pricing.matrix.formatMax"]);
    expect(at("community"), "Community's number is untouched").toBe(String(cellOf("community", "entrants.per_division.max")));
    // The Pro card: no entrants bullet at all (neither the number nor the words), and the pass card still says them.
    expect(plain, "no Pro entrants bullet").not.toContain(decode(enMarketing["pricing.pro.f2.formatMax"]));
    expect(plain, "the pass card keeps its own").toContain(
      decode(enMarketing["pricing.pass.f2.formatMax"]).replace("{divisions}", String(cellOf("event_pass", "divisions.per_competition.max"))),
    );
  });

  it("the Event Pass FAQ names the pass's caps in every locale, the format-maximum wording for a NULL entrants cell", async () => {
    const DICT = { en: enMarketing, es: esMarketing, fr: frMarketing, nl: nlMarketing } as Record<string, Record<string, string>>;
    const divisions = String(cellOf("event_pass", "divisions.per_competition.max"));
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"]) {
      const d = DICT[locale]!;
      const { plain } = await render(NULL_PASS, locale);
      const question = decode(d["pricing.faq.eventPass.q"]!);
      const at = plain.indexOf(question);
      expect(at, `${locale}: the question is on the page`).toBeGreaterThanOrEqual(0);
      const answer = plain.slice(at + question.length, at + question.length + 1200);
      expect(answer, `${locale}: format-maximum wording`).toContain(decode(d["pricing.faq.eventPass.capsFormatMax"]!.replace("{divisions}", divisions)));
      expect(answer, `${locale}: no placeholder`).not.toMatch(/\{[a-z]\w*\}/i);
      checked += 1;
    }
    expect(checked, "anti-vacuity: four locales").toBe(4);
    // And the numbers wording once the cell has a number.
    const numeric = (await render(withCell("event_pass", "entrants.per_division.max", 99))).plain;
    expect(numeric).toContain(
      enMarketing["pricing.faq.eventPass.caps"].replace("{divisions}", divisions).replace("{entrants}", "99"),
    );
  });

  it("hides the Event Pass FAQ entry, not a half-written sentence, when the pass's caps cannot be read", async () => {
    const rows = LIVE.filter(
      (r) => !(r.plan_key === "event_pass" && (r.feature_key === "divisions.per_competition.max" || r.feature_key === "entrants.per_division.max")),
    );
    const { plain } = await render(rows);
    expect(plain, "the question goes with the answer").not.toContain(decode(enMarketing["pricing.faq.eventPass.q"]));
    expect(plain, "no unfilled {caps} on the page").not.toMatch(/\{caps\}/);
    expect(plain, "a caps-free answer stays").toContain(decode(enMarketing["pricing.faq.card.q"]));
  });

  it("the Event Pass FAQ names the AI credits the pass's own row grants, in every locale, and follows the row", async () => {
    const DICT = { en: enMarketing, es: esMarketing, fr: frMarketing, nl: nlMarketing } as Record<string, Record<string, string>>;
    const moved = 13;
    const old = cellOf("event_pass", "ai.credits.monthly");
    expect(moved, "the differential: the moved figure is not the live one").not.toBe(old);
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"]) {
      for (const [rows, want, gone] of [
        [LIVE, old, moved],
        [withCell("event_pass", "ai.credits.monthly", moved), moved, old],
      ] as const) {
        const { plain } = await render(rows, locale);
        const question = decode(DICT[locale]!["pricing.faq.eventPass.q"]!);
        const at = plain.indexOf(question);
        expect(at, `${locale}: the question is on the page`).toBeGreaterThanOrEqual(0);
        const answer = plain.slice(at + question.length, at + question.length + 1200);
        expect(answer, `${locale}: the answer names +${want}`).toMatch(new RegExp(`\\(\\+${want} `));
        expect(answer, `${locale}: no other pass figure`).not.toMatch(new RegExp(`\\+${gone}\\b`));
        expect(answer, `${locale}: and that they expire with the pass`).toContain(AI_TOP_UP[locale]!(want));
        expect(answer, `${locale}: no placeholder`).not.toMatch(/\{[a-z]\w*\}/i);
        checked += 1;
      }
    }
    expect(checked, "anti-vacuity: four locales, the live figure and a moved one").toBe(8);
  });

  it("one credit of a pass is named in the singular, on the ticket and in the Event Pass answer, in every locale", async () => {
    const W = WORTH(1);
    const TICKET: Record<string, string> = {
      en: `+1 Seazn credit, worth ${W}, one-time. It expires when the pass ends.`,
      es: `+1 crédito Seazn, con un valor de ${W}, una sola vez. Caduca cuando termina el pase.`,
      fr: `+1 crédit Seazn, d'une valeur de ${W}, une seule fois. Il expire à la fin du pass.`,
      nl: `+1 Seazn-credit, ter waarde van ${W}, eenmalig. Hij vervalt als de pass afloopt.`,
    };
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"]) {
      const ai = (await render(withCell("event_pass", "ai.credits.monthly", 1), locale)).plain;
      expect(ai, `${locale}: the answer`).toContain(AI_TOP_UP[locale]!(1));
      const seazn = await render(withCell("event_pass", "streaming.credits.monthly", 1), locale);
      expect(decode(textOfMarkup(elementOf(seazn.markup, 'data-pass-stub="true"'))), `${locale}: the ticket`).toContain(TICKET[locale]!);
      checked += 1;
    }
    expect(checked, "anti-vacuity: four locales").toBe(4);
  });

  it("the comparison's notes on both credits say a pass's expire when the pass ends, in the table and on the phone accordion", async () => {
    const SAYS: Record<string, string> = {
      en: "once with an Event Pass, and those expire when the pass ends",
      es: "una sola vez con un Event Pass, y esos caducan cuando termina el pase",
      fr: "une seule fois avec un Event Pass, et ceux-ci expirent à la fin du pass",
      nl: "eenmalig bij een Event Pass, en die vervallen als de pass afloopt",
    };
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"]) {
      const { markup } = await render(LIVE, locale);
      const table = decode(/<table[^>]*data-pricing-matrix[^>]*>([\s\S]*?)<\/table>/.exec(markup)![1]!);
      const accordion = decode(/data-pricing-accordion[\s\S]*$/.exec(markup)![0]);
      // The table has one row for each credit; the phone layout repeats both rows under Community, Event Pass and Pro.
      for (const [name, where, rows] of [["table", table, 2], ["accordion", accordion, 2 * 3]] as const) {
        expect(where.split(SAYS[locale]!).length - 1, `${locale}: the AI row and the Seazn row in the ${name}`).toBe(rows);
        checked += 1;
      }
    }
    expect(checked, "anti-vacuity: four locales, two layouts").toBe(8);
  });

  it("hides the Event Pass FAQ entry, not a half-written sentence, when the pass's AI-credit row cannot be read", async () => {
    let checked = 0;
    for (const [why, rows] of [
      ["no row", LIVE.filter((r) => !(r.plan_key === "event_pass" && r.feature_key === "ai.credits.monthly"))],
      ["a NULL row", withCell("event_pass", "ai.credits.monthly", null)],
      ["a row of 0", withCell("event_pass", "ai.credits.monthly", 0)],
    ] as const) {
      const { plain } = await render(rows);
      expect(plain, `${why}: the question goes with the answer`).not.toContain(decode(enMarketing["pricing.faq.eventPass.q"]));
      expect(plain, `${why}: no unfilled {credits} on the page`).not.toMatch(/\{credits\}/);
      expect(plain, `${why}: an answer with no pass figure stays`).toContain(decode(enMarketing["pricing.faq.card.q"]));
      checked += 1;
    }
    expect(checked, "anti-vacuity: three unreadable shapes").toBe(3);
  });

  it("the streams note reads the match length from the relay's cap, in the table and on the phone accordion", async () => {
    const real = await vi.importActual<{ MAX_DURATION_MINUTES: number }>("@/server/relay/config");
    expect(real.MAX_DURATION_MINUTES, "premise: the mocked cap is not the shipped one").not.toBe(MOCK_MATCH_MINUTES);
    const DICT = { en: enMarketing, es: esMarketing, fr: frMarketing, nl: nlMarketing } as Record<string, Record<string, string>>;
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"]) {
      const d = DICT[locale]!;
      const { markup } = await render(LIVE, locale);
      // 240 minutes is 4 hours, "other" in every locale: the unit word is the dictionary's plural, worked here by hand.
      const length = d["pricing.streams.matchHours.other"]!.replace("{count}", String(MOCK_MATCH_MINUTES / 60));
      const note = decode(d["pricing.matrix.streaming.credits.monthly.note"]!).replace("{length}", length);
      expect(note, `${locale}: the expected note carries the number`).toContain("4");
      const table = decode(/<table[^>]*data-pricing-matrix[^>]*>([\s\S]*?)<\/table>/.exec(markup)![1]!);
      const accordion = decode(/data-pricing-accordion[\s\S]*$/.exec(markup)![0]);
      expect(table, `${locale}: table note`).toContain(note);
      expect(accordion, `${locale}: accordion note`).toContain(note);
      expect(decode(markup), `${locale}: no placeholder reaches the page`).not.toMatch(/\{(hours|length)\}/);
      checked += 1;
    }
    expect(checked, "anti-vacuity: four locales").toBe(4);
  });
});

// ── Retired copy must never resurface — the two things W2/W3 explicitly
// removed from every purchasable surface.
describe("retired plans and rungs never reach the rendered page", () => {
  it("says nothing about Pro Plus, on any locale", async () => {
    for (const locale of ["en", "es", "fr", "nl"]) {
      const { plain } = await render(LIVE, locale);
      expect(plain.toLowerCase(), locale).not.toContain("pro plus");
    }
  });

  it("never renders the retired event_pass_l key as a rendered attribute", async () => {
    const { markup } = await render();
    expect(markup).not.toMatch(/data-pricing-column="event_pass_l"/);
    expect(markup).not.toMatch(/data-pricing-accordion-plan="event_pass_l"/);
    expect(markup).not.toMatch(/data-pass-stub-slot="event_pass_l"/);
  });
});

// ── plan-limits C7 (point 3): the right-hand end of Pro's longest cell read pale. The comparison table's wrapper carries `scroll-x-fade`, a
// PERMANENT gradient over its last 24px; at 1280 the table does not overflow, so nothing was scrolling and the gradient simply sat on
// the last column's text ("Format maximum" in the Pro column). The last column now keeps clear of the fade. Measured in a browser: before the
// padding the text's right edge was inside the gradient's box; the test below reads the gradient's width OUT OF globals.css and the cells'
// padding out of the rendered markup, so moving either moves the test.
describe("/pricing's comparison table keeps its last column clear of the scroll fade (plan-limits C7)", () => {
  /** A Tailwind spacing step is 0.25rem = 4px at the 16px root; `w-6` is 24px. */
  const px = (step: string): number => Number(step) * 4;

  const fadeWidthPx = (): number => {
    const css = readFileSync(`${process.cwd()}/src/app/globals.css`, "utf8");
    const rule = /\.scroll-x-fade::after\s*\{([^}]*)\}/.exec(css)?.[1];
    expect(rule, "globals.css still declares the fade's ::after rule").toBeTruthy();
    const w = /\bw-(\d+)\b/.exec(rule!)?.[1];
    expect(w, "the fade rule names its width as a w-N step").toBeTruthy();
    return px(w!);
  };

  const classOf = (tag: string): string => /class="([^"]*)"/.exec(tag)?.[1] ?? "";
  const padRightPx = (cls: string): number => {
    const m = /(?:^|\s)pr-(\d+)(?:\s|$)/.exec(cls)?.[1];
    return m === undefined ? 0 : px(m);
  };

  it.each(["en", "es", "fr", "nl"])("%s: every cell of the last column clears the fade, header and body", async (locale) => {
    const { markup } = await render(LIVE, locale);
    const wrapper = /<div[^>]*class="([^"]*)"[^>]*>\s*<table[^>]*data-pricing-matrix/.exec(markup)?.[1];
    expect(wrapper, "the table's wrapper").toBeTruthy();
    // The premise: the wrapper still has the fade. If it is ever dropped the padding is harmless and this test has nothing to say.
    expect(wrapper).toContain("scroll-x-fade");
    const fade = fadeWidthPx();

    const table = /<table[^>]*data-pricing-matrix[^>]*>([\s\S]*?)<\/table>/.exec(markup)![1]!;
    const columns = [...table.matchAll(/data-pricing-column="/g)].length;
    expect(columns, `${locale}: the header names its plan columns`).toBeGreaterThan(1);
    let checked = 0;
    for (const row of table.split("<tr").slice(1)) {
      const cells = [...row.matchAll(/<(th|td)\b([^>]*)>/g)].map((m) => m[0]);
      // A section heading row is ONE cell spanning the table; it has no last column of its own.
      if (cells.length !== columns + 1) continue;
      const last = cells[cells.length - 1]!;
      expect(padRightPx(classOf(last)), `${locale}: ${last}`).toBeGreaterThan(fade);
      // …and only the last column is padded: the others keep the table's own 12px, so the columns stay even.
      for (const other of cells.slice(0, -1)) expect(padRightPx(classOf(other)), `${locale}: ${other}`).toBe(0);
      checked += 1;
    }
    // Anti-vacuity: the header row plus every data row, on a table of more than twenty rows. Zero checked would pass every line above.
    expect(checked, `${locale}: rows checked`).toBeGreaterThan(20);
  });
});

// ── Plan limits D7 (owner, 2026-12-13): a row that has a note is a dotted-underline label, and the note is a bubble behind it. The
// text stays in the markup (a visually hidden node a crawler and a screen reader both read), and the label names it with
// `aria-describedby`. Two rows are new: "Streaming to your own channel" (first a tick, "Free on an Event Pass"; since 2026-12-14 a sentence in each column) and "Courts streaming at once", both read from V577's rows.
//
// What a server render can prove is the markup; the opening (hover, focus, tap, Escape) is `e2e/pricing-v18.spec.ts`'s, and the placement
// rules are `components/ui/__tests__/hint-state.test.ts`'s. Every sweep prints what it checked, and zero checked is a failure.
describe("/pricing's rows that explain themselves: a dotted label and a bubble (D7)", () => {
  const OWN = "streaming.own_channel_free";
  const COURTS = "streaming.courts_at_once.max";
  const decode = (s: string) => s.replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"');
  const strip = (html: string) => decode(html.replace(/<[^>]*>/g, ""));

  /** V577's own rows for the two new keys, as the table loads them. Nothing here is typed: a figure is the migration's, so a change to
   *  the plan table moves the page's expectation with it. */
  const D7_ROWS: typeof h.rows = [
    ...LIVE,
    ...PRICING_PLAN_KEYS.flatMap((plan) =>
      [OWN, COURTS].map((feature) => {
        const row = v577Row(plan, feature);
        return { plan_key: plan, feature_key: feature, bool_value: row.bool_value, int_value: row.int_value };
      }),
    ),
  ];
  const matrixOf = (rows: typeof h.rows) => {
    const data: import("@/lib/pricing-matrix").MatrixData = {};
    for (const r of rows) (data[r.feature_key] ??= {})[r.plan_key] = { bool_value: r.bool_value, int_value: r.int_value };
    return data;
  };
  const DICT = { en: enMarketing, es: esMarketing, fr: frMarketing, nl: nlMarketing } as Record<string, Record<string, string>>;
  /** The note a row's bubble must say in `locale`: the dictionary's text, with the one placeholder a note carries filled as the page fills it. */
  const noteText = (locale: string, noteKey: string): string => {
    const length = DICT[locale]!["pricing.streams.matchHours.other"]!.replace("{count}", String(MOCK_MATCH_MINUTES / 60));
    return decode(DICT[locale]![noteKey]!).replace("{length}", length);
  };
  const rowsWithNote = (rows: typeof h.rows, locale = "en"): (PricingRow & { noteKey: string })[] =>
    buildPricingSections(matrixOf(rows), { locale: locale as Locale, dict: DICT[locale] as Dict, currency: "usd" })
      .flatMap((sec) => sec.rows)
      .filter((r): r is PricingRow & { noteKey: string } => r.noteKey !== undefined);

  const tableOf = (markup: string) => /<table[^>]*data-pricing-matrix[^>]*>([\s\S]*?)<\/table>/.exec(markup)![1]!;
  const dataRowsOf = (table: string) => (table.match(/<tr>[\s\S]*?<\/tr>/g) ?? []).filter((tr) => (tr.match(/<td/g) ?? []).length > 1);
  const planDetails = (markup: string, plan: string) =>
    new RegExp(`data-pricing-accordion-plan="${plan}"[\\s\\S]*?<\\/details>`).exec(markup)![0];
  const accordionRows = (details: string): Map<string, string> => {
    const out = new Map<string, string>();
    for (const chunk of details.split('data-pricing-accordion-row="').slice(1)) out.set(chunk.slice(0, chunk.indexOf('"')), chunk);
    return out;
  };
  const attr = (tag: string, name: string): string | null => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
  /** Every label button in `html` with the bubble its `aria-describedby` names: the label, the bubble's id, and the bubble's text ("" when the id names nothing). */
  const hintsIn = (html: string) =>
    [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => {
      const id = attr(`<button ${m[1]}>`, "aria-describedby");
      const bubble = id === null ? null : new RegExp(`<span\\b[^>]*\\sid="${id.replace(/[^\w-]/g, (c) => `\\${c}`)}"[^>]*>([^<]*)`).exec(html);
      const described = id === null ? 0 : html.split(`id="${id}"`).length - 1;
      return { label: strip(m[2]!), id, text: bubble ? decode(bubble[1]!) : "", described };
    });

  it("the notes are the dictionary's: every `pricing.matrix.*.note` key is one row's note, and every row's note is a key (checked is printed)", async () => {
    const keys = Object.keys(enMarketing).filter((k) => /^pricing\.matrix\..+\.note$/.test(k)).sort();
    const rows = rowsWithNote(D7_ROWS);
    console.log(`note keys=${keys.length} noted rows=${rows.length}`);
    expect(keys.length, "anti-vacuity: a table of notes, not an empty one").toBeGreaterThanOrEqual(10);
    expect(rows.map((r) => r.noteKey).sort(), "the rows' notes ARE the dictionary's note keys").toEqual(keys);
    for (const locale of ["es", "fr", "nl"]) {
      const own = Object.keys(DICT[locale]!).filter((k) => /^pricing\.matrix\..+\.note$/.test(k)).sort();
      expect(own, `${locale} says every note`).toEqual(keys);
    }
  });

  it("every row with a note is a button in the table and in each plan of the phone accordion, wired to a bubble that holds the note", async () => {
    const { markup } = await render(D7_ROWS);
    const noted = rowsWithNote(D7_ROWS);
    const labelOf = (r: PricingRow) => decode(enMarketing[r.labelKey as keyof typeof enMarketing]);
    const expected = noted.map((r) => ({ label: labelOf(r), text: noteText("en", r.noteKey) }));
    let checked = 0;

    // The table: exactly the noted rows carry a button, each with its bubble. A plain row carrying one would add a label nobody expected.
    const table = tableOf(markup);
    const found = hintsIn(table);
    expect(found.map((h) => ({ label: h.label, text: h.text })).sort((a, b) => a.label.localeCompare(b.label))).toEqual(
      [...expected].sort((a, b) => a.label.localeCompare(b.label)),
    );
    for (const h of found) {
      expect(h.id, `${h.label}: aria-describedby`).toBeTruthy();
      expect(h.described, `${h.label}: the id names exactly one element`).toBe(1);
      checked++;
    }
    // Plain rows render no button at all.
    const rows = dataRowsOf(table);
    const plain = rows.filter((tr) => !/<button/.test(tr));
    expect(rows.length - plain.length, "buttons live in noted rows only, one each").toBe(noted.length);
    expect(plain.length, "anti-vacuity: most of the table is plain rows").toBeGreaterThan(20);
    checked += plain.length;

    // The phone accordion: every plan lists the same rows, so each noted row is a button under each plan, and no other row is.
    const plans = [...markup.matchAll(/data-pricing-accordion-plan="([^"]+)"/g)].map((m) => m[1]!);
    expect(plans, "the accordion's plans").toEqual([...PRICING_PLAN_KEYS]);
    const sections = buildPricingSections(matrixOf(D7_ROWS), { locale: "en", dict: enMarketing as unknown as Dict, currency: "usd" }).flatMap((s) => s.rows);
    for (const plan of plans) {
      const byRow = accordionRows(planDetails(markup, plan));
      expect(byRow.size, `${plan}: every row is listed`).toBe(sections.length);
      for (const r of sections) {
        const html = byRow.get(r.labelKey)!;
        expect(html, `${plan}/${r.labelKey} is in the accordion`).toBeDefined();
        const hints = hintsIn(html.slice(0, html.indexOf("</dd>")));
        if (r.noteKey === undefined) {
          expect(hints, `${plan}/${r.labelKey}: a plain row has no button`).toHaveLength(0);
        } else {
          expect(hints, `${plan}/${r.labelKey}: one button`).toHaveLength(1);
          expect(hints[0]!.text, `${plan}/${r.labelKey}: its bubble holds the note`).toBe(noteText("en", r.noteKey));
          expect(hints[0]!.described, `${plan}/${r.labelKey}: the id names exactly one element`).toBe(1);
        }
        checked++;
      }
    }
    console.log(`hint markup checked=${checked} (noted rows ${noted.length}, plain table rows ${plain.length}, plans ${plans.length})`);
    expect(checked, "anti-vacuity: the table's rows and every plan's rows").toBe(found.length + plain.length + plans.length * sections.length);
    expect(noted.length, "premise: the existing notes plus the two new ones").toBeGreaterThanOrEqual(10);
  });

  it("no two bubbles on the page share an id: the table and the three plans each carry their own", async () => {
    const { markup } = await render(D7_ROWS);
    const ids = [...markup.matchAll(/aria-describedby="([^"]+)"/g)].map((m) => m[1]!);
    const noted = rowsWithNote(D7_ROWS).length;
    expect(ids.length, "one description per noted row in the table and in each plan").toBe(noted * (1 + PRICING_PLAN_KEYS.length));
    expect(new Set(ids).size, "all different").toBe(ids.length);
  });

  describe("the two new rows", () => {
    const labelOf = (locale: string, feature: string) => decode(DICT[locale]![`pricing.matrix.${feature}`]!);
    const cellsOfRow = (table: string, label: string): string[] => {
      const tr = dataRowsOf(table).find((row) => strip(/<td[^>]*>([\s\S]*?)<\/td>/.exec(row)![1]!).startsWith(label));
      if (!tr) throw new Error(`no table row starts with "${label}"`);
      return [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].slice(1).map((m) => strip(m[1]!).trim());
    };

    /** The two parts of a data cell: its value, and the second line (`data-pricing-cell-detail`) when it has one. */
    const partsOf = (html: string): { value: string; detail: string | null } => ({
      value: strip(html.replace(/<span[^>]*data-pricing-cell-detail[^>]*>[\s\S]*?<\/span>/, "")).trim(),
      detail: ((d) => (d === undefined ? null : decode(d)))(/data-pricing-cell-detail[^>]*>([^<]*)</.exec(html)?.[1]),
    });
    const tableCellsOfRow = (table: string, label: string) => {
      const tr = dataRowsOf(table).find((row) => strip(/<td[^>]*>([\s\S]*?)<\/td>/.exec(row)![1]!).startsWith(label));
      if (!tr) throw new Error(`no table row starts with "${label}"`);
      return [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].slice(1).map((m) => partsOf(m[1]!));
    };
    /** What a plan's column must say for the own-channel row, from V577's rows and the engine's cost table: the owner's sentence and the courts
     *  under it on a plan that holds the flag, the cost of a match (the engine's own number) on the rest. */
    const ownExpected = (plan: string) =>
      v577Row(plan, OWN).bool_value === true
        ? { value: enMarketing["pricing.matrix.streaming.own_channel_free.unlimited"], detail: `up to ${v577Row(plan, COURTS).int_value} courts at once` }
        : { value: PER_MATCH_EN, detail: null };

    it("'Streaming to your own channel' says the owner's sentence and the pass's courts on the pass and the cost of a match on the others; 'Courts streaming at once' prints V577's figure for each plan", async () => {
      const { markup } = await render(D7_ROWS);
      const table = tableOf(markup);
      const columns = [...table.matchAll(/data-pricing-column="([^"]+)"/g)].map((m) => m[1]!);
      expect(columns, "premise: the columns are the plans").toEqual([...PRICING_PLAN_KEYS]);
      const own = columns.map(ownExpected);
      const courts = columns.map((plan) => String(v577Row(plan, COURTS).int_value));
      expect(tableCellsOfRow(table, labelOf("en", OWN))).toEqual(own);
      expect(cellsOfRow(table, labelOf("en", COURTS))).toEqual(courts);
      // Differentials: the three columns differ in each row, so a row that said one thing everywhere cannot pass.
      expect(own.filter((c) => c.detail !== null), "only one column is free").toHaveLength(1);
      expect(new Set(own.map((c) => c.value)).size, "two different sentences").toBe(2);
      expect(new Set(courts).size, "three different figures").toBe(columns.length);
      // The phone accordion says the same under each plan.
      for (const [i, plan] of columns.entries()) {
        const rows = accordionRows(planDetails(markup, plan));
        const ddOf = (feature: string) => /<dd[^>]*>([\s\S]*?)<\/dd>/.exec(rows.get(`pricing.matrix.${feature}`)!)![1]!;
        expect(partsOf(ddOf(OWN)), `${plan}: own channel`).toEqual(own[i]);
        expect(strip(ddOf(COURTS)).trim(), `${plan}: courts`).toBe(courts[i]);
      }
    });

    it("lays the sentence row out as sentences: the table's cells wrap and the phone accordion stacks the value under its label (and no other row does)", async () => {
      const { markup } = await render(D7_ROWS);
      const cellClass = (html: string) => /<td class="([^"]*)"/.exec(html)![1]!;
      const own = dataRowsOf(tableOf(markup)).find((tr) => strip(/<td[^>]*>([\s\S]*?)<\/td>/.exec(tr)![1]!).startsWith(labelOf("en", OWN)))!;
      const ownCells = [...own.matchAll(/<td[^>]*>[\s\S]*?<\/td>/g)].slice(1).map((m) => cellClass(m[0]));
      expect(ownCells, "a cell per plan").toHaveLength(PRICING_PLAN_KEYS.length);
      for (const c of ownCells) {
        expect(c).toContain("whitespace-normal");
        expect(c).not.toContain("whitespace-nowrap");
      }
      // Every OTHER row keeps its cells on one line, as before: the wrap is the sentence row's alone.
      const others = dataRowsOf(tableOf(markup)).filter((tr) => tr !== own);
      expect(others.length, "anti-vacuity: a table of other rows").toBeGreaterThan(40);
      for (const tr of others) for (const m of tr.matchAll(/<td class="([^"]*)"/g)) if (m[1]!.includes("text-center")) expect(m[1]).toContain("whitespace-nowrap");
      for (const plan of PRICING_PLAN_KEYS) {
        const classOf = (key: string) => new RegExp(`class="([^"]*)"[^>]*data-pricing-accordion-row="${key.replace(/[.]/g, "\\.")}"`).exec(planDetails(markup, plan))![1]!;
        expect(classOf(`pricing.matrix.${OWN}`), `${plan}: stacked`).toContain("flex-col");
        expect(classOf(`pricing.matrix.${COURTS}`), `${plan}: a plain row stays side by side`).toContain("justify-between");
      }
    });

    it("says what the owner approved, in English, and the OBS sentence is the help paragraph's own", () => {
      expect(enMarketing[`pricing.matrix.${OWN}` as keyof typeof enMarketing]).toBe("Streaming to your own channel");
      expect(enMarketing[`pricing.matrix.${OWN}.note` as keyof typeof enMarketing]).toBe("Your own channel (YouTube).");
      expect(enMarketing[`pricing.matrix.${COURTS}` as keyof typeof enMarketing]).toBe("Courts streaming at once");
      const courtsNote = enMarketing[`pricing.matrix.${COURTS}.note` as keyof typeof enMarketing];
      expect(courtsNote).toBe(
        "How many courts your organisation can stream at the same time. A stream sent from OBS does not count.",
      );
      const help = readFileSync(`${process.cwd()}/content/help/billing/plans.md`, "utf8");
      const sentence = "A stream sent from OBS does not count.";
      expect(help, "premise: the approved help paragraph says it").toContain(sentence);
      expect(courtsNote.endsWith(sentence), "the bubble ends with that sentence").toBe(true);
    });

    it("is in all four languages, each rendered on the page: the label as the button, the note as its bubble", async () => {
      let checked = 0;
      for (const locale of ["en", "es", "fr", "nl"]) {
        const { markup } = await render(D7_ROWS, locale);
        const found = hintsIn(tableOf(markup));
        for (const feature of [OWN, COURTS]) {
          const label = labelOf(locale, feature);
          const text = decode(DICT[locale]![`pricing.matrix.${feature}.note`]!);
          expect(text.length, `${locale}/${feature}: a note`).toBeGreaterThan(20);
          expect(found, `${locale}/${feature}: the label is a button over its note`).toContainEqual(
            expect.objectContaining({ label, text }),
          );
          if (locale !== "en") {
            expect(label, `${locale}/${feature}: translated`).not.toBe(labelOf("en", feature));
            expect(text, `${locale}/${feature}: translated`).not.toBe(decode(DICT.en![`pricing.matrix.${feature}.note`]!));
          }
          checked++;
        }
      }
      expect(checked, "anti-vacuity: four locales, two rows").toBe(8);
    });
  });

  // Plan limits PR 5 (design §5): a feature no self-serve plan sells, that our team switches on for one organisation, prints "Contact us" under
  // every plan, in the table and in each plan of the phone accordion, in every language. Which rows those are is `featurePlan`'s declaration
  // (the same list the upgrade gate and the plan badge read), asked of every feature the table renders; the wording is the rulebook below.
  describe("the staff-granted rows say Contact us, in every language", () => {
    // Design §5 ("help says contact us"): the one phrase each language says it with. Typed once, here, as the rulebook; the page's own
    // dictionary is what is compared against it.
    const CONTACT_US: Record<string, RegExp> = {
      en: /^Contact us$/,
      es: /^Cont[aá]ctanos$/,
      fr: /^Contactez-nous$/,
      nl: /^Neem contact op$/,
    };
    const staffFeatures = ENTITLEMENT_DOMAINS.flatMap((d) => d.features).filter((f) => featurePlan(f) === "staff");

    it("every staff-granted row prints Contact us under every plan, never a tick (checked is printed)", async () => {
      expect(staffFeatures.length, "anti-vacuity: the table renders at least one staff-granted feature").toBeGreaterThan(0);
      let checked = 0;
      for (const locale of Object.keys(CONTACT_US)) {
        const word = decode(DICT[locale]!["pricing.matrix.contactUs"]!);
        expect(word, `${locale}: the dictionary says Contact us in its own language`).toMatch(CONTACT_US[locale]!);
        if (locale !== "en") expect(word, `${locale}: translated`).not.toBe(decode(DICT.en!["pricing.matrix.contactUs"]!));
        const { markup } = await render(LIVE, locale);
        for (const feature of staffFeatures) {
          const label = decode(DICT[locale]![`pricing.matrix.${feature}`]!);
          // The table: the row starting with the feature's label, one cell per plan column.
          const tr = dataRowsOf(tableOf(markup)).find((row) => strip(/<td[^>]*>([\s\S]*?)<\/td>/.exec(row)![1]!).trim().startsWith(label));
          expect(tr, `${locale}/${feature}: a row in the table`).toBeDefined();
          const cells = [...tr!.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].slice(1).map((m) => strip(m[1]!).trim());
          expect(cells, `${locale}/${feature}: Contact us under every plan`).toEqual(PRICING_PLAN_KEYS.map(() => word));
          checked++;
          // The phone accordion: the same words under each plan's disclosure.
          for (const plan of PRICING_PLAN_KEYS) {
            const row = accordionRows(planDetails(markup, plan)).get(`pricing.matrix.${feature}`);
            expect(row, `${locale}/${feature}/${plan}: a row in the accordion`).toBeDefined();
            expect(strip(/<dd[^>]*>([\s\S]*?)<\/dd>/.exec(row!)![1]!).trim(), `${locale}/${feature}/${plan}`).toBe(word);
          }
          checked++;
        }
      }
      console.log(`staff-granted rows checked=${checked} (features ${staffFeatures.length}, locales ${Object.keys(CONTACT_US).length}, renders 2)`);
      expect(checked, "four languages, the table and the accordion, per feature").toBe(staffFeatures.length * Object.keys(CONTACT_US).length * 2);
    });

    // Plan limits PR 5, final fix wave (review m3): "Contact us" there is a way in, not a dead word. The target is the one billing/plans.md
    // gives for this very request ("[contact us](/contact?topic=other)"), and the one the upgrade gate uses for a staff-granted feature:
    // read out of the help page below, never typed beside the code under test.
    const helpPlans = readFileSync(path.join(process.cwd(), "content/help/billing/plans.md"), "utf8");
    const TOPIC_OTHER = /\(\/contact\?topic=other\)/.exec(helpPlans) ? "/contact?topic=other" : null;
    const anchorsTo = (fragment: string, href: string): string[] =>
      [...fragment.matchAll(/<a\b[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].filter((m) => m[1] === href).map((m) => strip(m[2]!).trim());

    it("every staff-granted row's Contact us is a link to the contact page's 'other' topic, in the table and in each plan's accordion", async () => {
      expect(TOPIC_OTHER, "premise: the help page names the 'other' topic for this request").not.toBeNull();
      let checked = 0;
      for (const locale of Object.keys(CONTACT_US)) {
        const word = decode(DICT[locale]!["pricing.matrix.contactUs"]!);
        const { markup } = await render(LIVE, locale);
        for (const feature of staffFeatures) {
          const label = decode(DICT[locale]![`pricing.matrix.${feature}`]!);
          const tr = dataRowsOf(tableOf(markup)).find((row) => strip(/<td[^>]*>([\s\S]*?)<\/td>/.exec(row)![1]!).trim().startsWith(label))!;
          const cells = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].slice(1).map((m) => m[1]!);
          expect(cells.length, `${locale}/${feature}: a cell per plan`).toBe(PRICING_PLAN_KEYS.length);
          for (const cell of cells) {
            expect(anchorsTo(cell, TOPIC_OTHER!), `${locale}/${feature}: the cell is one link, to the 'other' topic, saying Contact us`).toEqual([word]);
            checked++;
          }
          for (const plan of PRICING_PLAN_KEYS) {
            const row = accordionRows(planDetails(markup, plan)).get(`pricing.matrix.${feature}`)!;
            expect(anchorsTo(/<dd[^>]*>([\s\S]*?)<\/dd>/.exec(row)![1]!, TOPIC_OTHER!), `${locale}/${feature}/${plan}: accordion`).toEqual([word]);
            checked++;
          }
        }
      }
      console.log(`staff-granted Contact us links checked=${checked}`);
      expect(checked, "four languages x features x (a cell per plan in the table + a row per plan in the accordion)").toBe(
        Object.keys(CONTACT_US).length * staffFeatures.length * PRICING_PLAN_KEYS.length * 2,
      );
    });

    it("the 'Bigger than a season?' band opens the same 'other' topic (billing/plans.md says the band is for the write API and the badge), in every language", async () => {
      expect(TOPIC_OTHER, "premise: the help page names the 'other' topic for this request").not.toBeNull();
      let checked = 0;
      for (const locale of Object.keys(CONTACT_US)) {
        const { markup } = await render(LIVE, locale);
        const link = decode(DICT[locale]!["pricing.contact.link"]!);
        expect(anchorsTo(markup, TOPIC_OTHER!), `${locale}: the band's link, among the page's links to the 'other' topic`).toContain(link);
        // And not the "more organisations" card, which is about a different request.
        expect(anchorsTo(markup, "/contact?topic=more-orgs"), `${locale}: no link on the page opens 'more-orgs'`).toEqual([]);
        checked++;
      }
      expect(checked).toBe(Object.keys(CONTACT_US).length);
    });
  });

  // D7 review (owner, 2026-12-13): while the pass is off sale its column leaves the table. The row used to leave with it ("Free on an Event Pass"
  // would have been two dashes, which reads as "not free"); Task 7b made it a sentence in every column, so what is left under Community and Pro
  // is the cost of a match, which is still true and still useful. What must NOT survive is the word "Unlimited": the offer behind it is not on sale.
  describe("while the Event Pass is off sale", () => {
    afterEach(() => {
      sale.event_pass = true;
    });
    const OWN_KEY = `pricing.matrix.${OWN}`;
    /** The first cell of each data row, i.e. the label plus (for a noted row) its bubble's text: stable between two renders of the same row. */
    const labelCells = (table: string) => dataRowsOf(table).map((tr) => strip(/<td[^>]*>([\s\S]*?)<\/td>/.exec(tr)![1]!).trim());
    const columnsOf = (table: string) => [...table.matchAll(/data-pricing-column="([^"]+)"/g)].map((m) => m[1]!);
    const countOf = (markup: string, needle: string) => markup.split(needle).length - 1;
    const UNLIMITED = "Unlimited streams to your own channel";

    it("takes the pass's column and its 'Unlimited' off the page, keeps the own-channel row for the plans left, and drops no other row (the on-sale page is the baseline)", async () => {
      const on = await render(D7_ROWS);
      sale.event_pass = false;
      const off = await render(D7_ROWS);
      const onTable = tableOf(on.markup);
      const offTable = tableOf(off.markup);

      // The two states differ the way the premise says: the column is there on sale, gone off sale.
      expect(columnsOf(onTable), "on sale: the pass is a column").toContain("event_pass");
      expect(columnsOf(offTable), "off sale: it is not").not.toContain("event_pass");

      // The word is on the page while the pass is sold and nowhere (table, accordion, ticket, FAQ) once it is not: no promise of an unsold offer.
      expect(on.plain, "on sale: the sentence is on the page").toContain(UNLIMITED);
      expect(off.plain, "off sale: no 'Unlimited streams'").not.toContain(UNLIMITED);
      expect(off.plain, "...nor the courts line that rode with it").not.toMatch(/up to \d+ courts at once/);

      // The table: the same rows, the own-channel one included, and none appeared.
      const onRows = labelCells(onTable);
      const offRows = labelCells(offTable);
      console.log(`rows on sale=${onRows.length} off sale=${offRows.length}`);
      expect(onRows.length, "anti-vacuity: a real table").toBeGreaterThan(40);
      expect(offRows, "the same rows").toEqual(onRows);
      const own = dataRowsOf(offTable).find((tr) => strip(/<td[^>]*>([\s\S]*?)<\/td>/.exec(tr)![1]!).trim().startsWith(decode(DICT.en![OWN_KEY]!)))!;
      expect([...own.matchAll(/<td/g)].length, "label + the two plans left").toBe(3);
      expect(strip(own), "what is left says what a match costs").toContain(PER_MATCH_EN);
      // Its neighbour, the courts row, stays, with one figure per plan still shown (Community and Pro).
      const courtsLabel = decode(DICT.en![`pricing.matrix.${COURTS}`]!);
      const courtsRow = dataRowsOf(offTable).find((tr) => strip(/<td[^>]*>([\s\S]*?)<\/td>/.exec(tr)![1]!).trim().startsWith(courtsLabel));
      expect(courtsRow, "the courts row is still there").toBeDefined();
      expect([...courtsRow!.matchAll(/<td/g)].length, "label + the two plans left").toBe(3);

      // The phone accordion: no pass details, and the row is listed under the two plans that remain.
      expect(countOf(on.markup, `data-pricing-accordion-row="${OWN_KEY}"`), "on sale: listed under every plan").toBe(PRICING_PLAN_KEYS.length);
      expect(countOf(off.markup, `data-pricing-accordion-row="${OWN_KEY}"`), "off sale: listed under the two left").toBe(PRICING_PLAN_KEYS.length - 1);
      expect(countOf(off.markup, 'data-pricing-accordion-plan="event_pass"')).toBe(0);
      for (const plan of PRICING_PLAN_KEYS.filter((p) => p !== "event_pass")) {
        expect(accordionRows(planDetails(off.markup, plan)).size, `${plan}: the same rows as before`).toBe(accordionRows(planDetails(on.markup, plan)).size);
      }
    });

    it("puts the pass's column and sentence back when the pass is on sale again (the switch, not a stale module state)", async () => {
      sale.event_pass = false;
      await render(D7_ROWS);
      sale.event_pass = true;
      const { markup, plain } = await render(D7_ROWS);
      expect(tableOf(markup)).toContain(decode(DICT.en![OWN_KEY]!));
      expect(columnsOf(tableOf(markup))).toContain("event_pass");
      expect(plain).toContain(UNLIMITED);
    });
  });
});

// ── The discount switch, option A (spec 2026-12-13, Task 3): the Event Pass ticket's price under a sale. ──────────────────────────
//
// With the switch OFF the ticket is what it was before the switch existed, BYTE FOR BYTE: the price paragraph is pinned below as the
// literal markup the page printed before this wave (captured from the tree before the change, not rebuilt from the component). ON, the
// list price is struck, the sale price sits beside it and a chip says how much is off, in the visitor's language. The Pro card is
// Task 4's, and is asserted untouched either way here.
describe("/pricing's Event Pass ticket under the discount switch (option A)", () => {
  const UI: Record<string, Record<string, string>> = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as Record<string, Record<string, string>>;
  const MKT = { en: enMarketing, es: esMarketing, fr: frMarketing, nl: nlMarketing } as Record<string, Record<string, string>>;
  /** What Stripe took off the pass at 50% in each currency (Task 0's 48-row table: usd 2999, eur 2799, gbp 2499, inr 149900). */
  const STRIPE_OFF_AT_50: Record<"usd" | "eur" | "gbp" | "inr", number> = { usd: 1500, eur: 1400, gbp: 1250, inr: 74950 };
  const PRO_CARD = 'class="card relative flex flex-col border-purple-400 bg-purple-50 p-8"';

  const passOn = (percent: number) => {
    h.discounts = { stream_credit_packs: null, pro: null, event_pass: { percent, couponId: "coupon_test" } };
  };
  const priceLineOf = (markup: string): string => {
    const m = /<p data-pass-price[^>]*>[\s\S]*?<\/p>/.exec(markup);
    if (!m) throw new Error("the ticket has no price line");
    return m[0];
  };

  afterEach(() => {
    h.currency = "usd";
    h.discounts = { stream_credit_packs: null, pro: null, event_pass: null };
    h.discountsFail = false;
  });

  it("OFF: the price line is the literal markup the page printed before the switch existed, with no chip and no strike anywhere", async () => {
    const { markup } = await render();
    expect(priceLineOf(markup)).toBe(
      `<p data-pass-price="true" class="mk-cond mt-0.5 whitespace-nowrap text-[2.25rem] font-bold leading-[0.95] text-cream">${M_PRICE}<span class="text-sm font-normal text-[#bdb4e2]">${enMarketing["pricing.pass.per"]}</span></p>`,
    );
    for (const probe of ['data-testid="discount-chip"', 'data-testid="price-was"', 'data-testid="price-now"', "<s ", "<s>"]) {
      expect(markup, probe).not.toContain(probe);
    }
  });

  it("OFF in every currency and language: the price line is the list price and its qualifier, nothing more", async () => {
    let checked = 0;
    for (const currency of ["usd", "eur", "gbp", "inr"] as const) {
      for (const lang of ["en", "es", "fr", "nl"]) {
        h.currency = currency;
        const { markup } = await render(LIVE, lang);
        const per = MKT[lang]!["pricing.pass.per"]!;
        expect(priceLineOf(markup), `${currency} ${lang}`).toBe(
          `<p data-pass-price="true" class="mk-cond mt-0.5 whitespace-nowrap text-[2.25rem] font-bold leading-[0.95] text-cream">${formatMinor(OWNER_PASS_PRICES[currency], currency)}<span class="text-sm font-normal text-[#bdb4e2]">${per}</span></p>`,
        );
        checked++;
      }
    }
    expect(checked).toBe(16);
  });

  it("ON at 50%: strikes the list price, shows the sale price and the chip, and keeps '/ event' beside the sale price", async () => {
    passOn(50);
    const { markup } = await render();
    const line = priceLineOf(markup);
    expect(line).toMatch(/<s data-testid="price-was"[^>]*>/);
    // The paragraph itself stays `whitespace-nowrap` (that is its OFF markup, pinned above); the sale group resets it, so a
    // narrow ticket wraps the struck price, the sale price and the chip instead of clipping them.
    expect(line).toMatch(/<span class="inline-flex flex-wrap [^"]*\bwhitespace-normal\b/);
    const now = /data-testid="price-now"[^>]*>([^<]*)<\/span>(<span[^>]*>[^<]*<\/span>)/.exec(line);
    expect(now, "the sale price, with the qualifier right after it").not.toBeNull();
    expect(now![1]).toBe(formatMinor(OWNER_PASS_PRICES.usd - STRIPE_OFF_AT_50.usd, "usd"));
    expect(now![2]).toContain(enMarketing["pricing.pass.per"].trim());
    expect(/data-testid="price-was"[^>]*>([^<]*)</.exec(line)![1]).toBe(M_PRICE);
    expect(/data-testid="discount-chip"[^>]*>([^<]*)</.exec(line)![1]).toBe(enUi["discount.chip"].replace("{percent}", "50"));
    expect(enUi["discount.chip"].replace("{percent}", "50")).toBe("50% off");
    // The chip and both prices live inside the ticket's stub, not elsewhere on the page.
    const stub = elementOf(markup, 'data-pass-stub="true"');
    for (const id of ["price-was", "price-now", "discount-chip"]) expect(stub, id).toContain(`data-testid="${id}"`);
  });

  it("ON: each currency shows the amount Stripe charges (Task 0), and each locale the chip in its own words", async () => {
    passOn(50);
    let checked = 0;
    for (const currency of ["usd", "eur", "gbp", "inr"] as const) {
      for (const lang of ["en", "es", "fr", "nl"]) {
        h.currency = currency;
        const { markup } = await render(LIVE, lang);
        const line = priceLineOf(markup);
        expect(/data-testid="price-was"[^>]*>([^<]*)</.exec(line)![1], `${currency} ${lang}: was`).toBe(formatMinor(OWNER_PASS_PRICES[currency], currency));
        expect(/data-testid="price-now"[^>]*>([^<]*)</.exec(line)![1], `${currency} ${lang}: now`).toBe(
          formatMinor(OWNER_PASS_PRICES[currency] - STRIPE_OFF_AT_50[currency], currency),
        );
        expect(/data-testid="discount-chip"[^>]*>([^<]*)</.exec(line)![1], `${currency} ${lang}: chip`).toBe(UI[lang]!["discount.chip"]!.replace("{percent}", "50"));
        checked++;
      }
    }
    expect(checked).toBe(16);
    expect(new Set(["en", "es", "fr", "nl"].map((l) => UI[l]!["discount.chip"])).size, "four locales, four wordings").toBe(4);
  });

  it("ON: a different percent is a different price (the band's ends)", async () => {
    passOn(5);
    expect(/data-testid="price-now"[^>]*>([^<]*)</.exec(priceLineOf((await render()).markup))![1]).toBe(formatMinor(OWNER_PASS_PRICES.usd - 150, "usd"));
    passOn(90);
    const line = priceLineOf((await render()).markup);
    expect(/data-testid="price-now"[^>]*>([^<]*)</.exec(line)![1]).toBe(formatMinor(OWNER_PASS_PRICES.usd - 2699, "usd"));
    expect(/data-testid="discount-chip"[^>]*>([^<]*)</.exec(line)![1]).toBe("90% off");
  });

  it("another product's switch does not put the pass on sale (Pro and the Seazn packs on, the pass off)", async () => {
    h.discounts = {
      stream_credit_packs: { percent: 50, couponId: "coupon_packs" },
      pro: { percent: 50, couponId: "coupon_pro", months: 1 },
      event_pass: null,
    };
    const { markup } = await render();
    // Pro's own switch is on, so ITS card carries a chip (Task 4); the pass's ticket and everything outside the Pro card do not.
    const outsideProCard = markup.replace(elementOf(markup, PRO_CARD), "<PRO-CARD/>");
    expect(outsideProCard).not.toContain('data-testid="discount-chip"');
    expect(elementOf(markup, PRO_CARD), "positive: the Pro card does carry one").toContain('data-testid="discount-chip"');
    expect(priceLineOf(markup)).toContain(`>${M_PRICE}<`);
  });

  it("the Pro card is the same markup with the pass on sale (or the packs) as with neither: only Pro's own switch moves it (Task 4)", async () => {
    const off = elementOf((await render()).markup, PRO_CARD);
    passOn(50);
    const passSale = elementOf((await render()).markup, PRO_CARD);
    h.discounts = { stream_credit_packs: { percent: 50, couponId: "coupon_packs" }, pro: null, event_pass: null };
    const packSale = elementOf((await render()).markup, PRO_CARD);
    expect(off.length, "the Pro card was found, and is not empty").toBeGreaterThan(200);
    expect(passSale).toBe(off);
    expect(packSale).toBe(off);
    h.discounts = { stream_credit_packs: null, pro: { percent: 50, couponId: "coupon_pro", months: 1 }, event_pass: null };
    expect(elementOf((await render()).markup, PRO_CARD), "and Pro's switch does move it").not.toBe(off);
  });

  it("the sequence: on, then off again, leaves exactly the OFF markup (no state carried between renders)", async () => {
    const before = (await render()).markup;
    passOn(50);
    const during = (await render()).markup;
    h.discounts = { stream_credit_packs: null, pro: null, event_pass: null };
    const after = (await render()).markup;
    expect(during).not.toBe(before);
    expect(after).toBe(before);
  });

  it("a read that fails leaves the ticket at its list price and the page standing", async () => {
    h.discountsFail = true;
    const { markup, plain } = await render();
    expect(priceLineOf(markup)).toContain(`>${M_PRICE}<`);
    expect(markup).not.toContain('data-testid="discount-chip"');
    expect(plain, "the rest of the page still rendered").toContain(enMarketing["pricing.contact.heading"]);
  });

  it("the Event Pass off sale: no ticket at all, sale or not", async () => {
    passOn(50);
    sale.event_pass = false;
    try {
      const { markup } = await render();
      expect(markup).not.toContain("data-pass-price");
      expect(markup).not.toContain('data-testid="discount-chip"');
    } finally {
      sale.event_pass = true;
    }
  });
});

// ── The discount switch, option A (Task 4): the Pro card's price under the Pro sale. ───────────────────────────────────────────────
//
// /pricing is public, so the sale is shown to every visitor and says who it is for ("for new subscribers"); the signed-in surfaces show it
// only to a group the checkout would give it to. The card opens on its yearly state, so the monthly arm is read from the props the page
// handed it (`h.proCards`). Every figure is a literal from `_pro-sale-literals.ts`, worked out from Stripe's measured rule, never from
// the code under test. OFF is the card exactly as it was, pinned against a capture of the unmodified tree (see the card's own test).
describe("/pricing's Pro card under the Pro discount switch (option A)", () => {
  const UI: Record<string, Record<string, string>> = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as Record<string, Record<string, string>>;
  const PRO_CARD = 'class="card relative flex flex-col border-purple-400 bg-purple-50 p-8"';
  const proOn = (percent: number, months = 1) => {
    h.discounts = { stream_credit_packs: null, pro: { percent, couponId: "coupon_pro", months }, event_pass: null };
  };
  const textOfFirst = (markup: string, attr: string): string => {
    const m = new RegExp(`<(\\w+)[^>]*${attr}[^>]*>([\\s\\S]*?)</\\1>`).exec(markup);
    if (!m) throw new Error(`nothing carries ${attr}`);
    // React escapes an apostrophe in a text node ("s'applique" arrives as "s&#x27;applique").
    return m[2]!.replace(/<[^>]*>/g, "").replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&");
  };
  const lastCard = () => h.proCards[h.proCards.length - 1]!;

  afterEach(() => {
    h.currency = "usd";
    h.discounts = { stream_credit_packs: null, pro: null, event_pass: null };
    h.discountsFail = false;
    h.proCards.length = 0;
  });

  it("OFF: no sale prop, no chip, no strike and no audience pill anywhere in the card", async () => {
    const { markup } = await render();
    const card = elementOf(markup, PRO_CARD);
    expect(lastCard().sale ?? null, "the page hands the card no sale").toBeNull();
    for (const probe of ['data-testid="discount-chip"', 'data-testid="price-was"', "<s ", "data-pro-sale", "for new subscribers"]) {
      expect(card, probe).not.toContain(probe);
    }
    expect(card, "the list headline and the saving note are what they were").toContain("data-pro-annual-saving");
  });

  it("ON at 50 percent, yearly (the card's default): the struck year, the first-year price, the chip, and the sentence the owner asked for", async () => {
    proOn(50);
    const { markup } = await render();
    const card = elementOf(markup, PRO_CARD);
    expect(textOfFirst(card, 'data-testid="price-was"')).toBe("$128.99");
    expect(textOfFirst(card, 'data-testid="price-now"')).toBe("$64.49");
    expect(textOfFirst(card, 'data-testid="discount-chip"')).toBe("50% off");
    expect(textOfFirst(card, "data-pro-sale-line")).toBe("$64.49 for your first year, then $128.99/yr");
    // Every price carries its period: the yearly headline says /yr (the dictionary's own word), the monthly one /month (the monthly test below).
    const headline = textOfMarkup(/<p class="mb-1 text-4xl[\s\S]*?<\/p>/.exec(card)![0]).replace(/ /g, "");
    expect(headline, "the sale price is followed by its /yr").toContain(`$64.49${enUi["billing.perYr"]}`);
    // The yearly sale does not replace the saving claim: "$128.99 billed yearly, more than two months free" stays beside the sale line.
    expect(textOfFirst(card, "data-pro-annual-saving")).toBe(enMarketing["pricing.pro.annualSaving"]);
    expect(textOfMarkup(card)).toContain(`${enMarketing["pricing.pro.annualBilled"].replace("{total}", "$128.99")} \u2014 ${enMarketing["pricing.pro.annualSaving"]}`);
    expect(textOfFirst(card, "data-pro-sale-audience")).toBe("for new subscribers");
    expect(textOfFirst(card, "data-pro-sale-trial")).toBe("The discount applies to your first payment, after your trial.");
  });

  it("ON, monthly arm (what the toggle shows when it is switched off): $7.49 for your first month, then $14.99/mo", async () => {
    proOn(50);
    await render();
    const sale = lastCard().sale!;
    expect(sale.monthlyLine).toBe("$7.49 for your first month, then $14.99/mo");
    const monthly = renderToStaticMarkup(<>{sale.monthlyPrice}</>);
    expect(textOfFirst(monthly, 'data-testid="price-was"')).toBe("$14.99");
    expect(textOfFirst(monthly, 'data-testid="price-now"')).toBe("$7.49");
    expect(textOfFirst(monthly, 'data-testid="discount-chip"')).toBe("50% off");
    expect(monthly, "the per-month qualifier stays beside the sale price").toContain(enMarketing["pricing.pro.per"]);
  });

  it("a three-month sale: the monthly line names the count, the yearly line stays the first year, and the trial line names both cases", async () => {
    proOn(50, 3);
    const { markup } = await render();
    const sale = lastCard().sale!;
    expect(sale.monthlyLine).toBe("$7.49 for your first 3 monthly payments, then $14.99/mo");
    expect(sale.annualLine).toBe("$64.49 for your first year, then $128.99/yr");
    expect(textOfFirst(elementOf(markup, PRO_CARD), "data-pro-sale-trial")).toBe(
      "The discount applies after your trial: to your first year if you pay yearly, or to your first 3 monthly payments.",
    );
  });

  it("every currency x both intervals: the sentence and the was/now figures are the ones Stripe's rule gives (8 sentences, 16 figures)", async () => {
    let checked = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      h.currency = currency;
      proOn(50);
      h.proCards.length = 0;
      await render();
      const sale = lastCard().sale!;
      for (const [c, interval, sentence] of PRO_FIRST_PAYMENT_AT_50.filter(([c]) => c === currency)) {
        expect(interval === "monthly" ? sale.monthlyLine : sale.annualLine, `${c} ${interval}`).toBe(sentence);
        const node = renderToStaticMarkup(<>{interval === "monthly" ? sale.monthlyPrice : sale.annualPrice}</>);
        const [was, now] = PRO_WAS_NOW_AT_50[c][interval];
        expect(textOfFirst(node, 'data-testid="price-was"'), `${c} ${interval} was`).toBe(was);
        expect(textOfFirst(node, 'data-testid="price-now"'), `${c} ${interval} now`).toBe(now);
        // Every price carries its period: a monthly headline says /month, a yearly one /yr.
        expect(textOfMarkup(node).replace(/ /g, ""), `${c} ${interval} period`).toContain(`${now}${interval === "monthly" ? enMarketing["pricing.pro.per"] : enUi["billing.perYr"]}`);
        checked++;
      }
    }
    expect(checked, "currency x interval cells checked").toBe(SUPPORTED_CURRENCIES.length * 2);
    expect(checked).toBe(8);
  });

  it("every language: the chip, the audience pill and the after-trial line are read from that language's dictionary (four distinct wordings)", async () => {
    const seen = new Set<string>();
    for (const lang of ["en", "es", "fr", "nl"]) {
      proOn(50);
      const { markup } = await render(LIVE, lang);
      const card = elementOf(markup, PRO_CARD);
      expect(textOfFirst(card, 'data-testid="discount-chip"'), `${lang} chip`).toBe(UI[lang]!["discount.chip"]!.replace("{percent}", "50"));
      const pill = textOfFirst(card, "data-pro-sale-audience");
      expect(pill, `${lang} pill`).toBe(UI[lang]!["discount.newSubscribers"]);
      expect(textOfFirst(card, "data-pro-sale-trial"), `${lang} trial line`).toBe(UI[lang]!["discount.afterTrial"]);
      expect(card, `${lang}: no raw key`).not.toMatch(/discount\.[a-zA-Z]+/);
      seen.add(pill);
    }
    expect(seen.size, "four locales, four wordings").toBe(4);
  });

  it("ON changes the page ONLY inside the Pro card: the FAQ, the table and the meta still quote list prices", async () => {
    const off = (await render()).markup;
    proOn(50);
    const on = (await render()).markup;
    expect(on).not.toBe(off);
    const strip = (m: string) => m.replace(elementOf(m, PRO_CARD), "<PRO-CARD/>");
    expect(strip(on)).toBe(strip(off));
  });

  it("the sequence: on, then off again, is exactly the OFF markup; and a second ON after it is the first ON again", async () => {
    const before = (await render()).markup;
    proOn(50);
    const first = (await render()).markup;
    h.discounts = { stream_credit_packs: null, pro: null, event_pass: null };
    expect((await render()).markup).toBe(before);
    proOn(50);
    expect((await render()).markup).toBe(first);
  });

  it("a read that fails leaves the Pro card at its list price and the page standing", async () => {
    proOn(50);
    h.discountsFail = true;
    const { markup } = await render();
    expect(elementOf(markup, PRO_CARD)).not.toContain('data-testid="discount-chip"');
    expect(lastCard().sale ?? null).toBeNull();
  });

  it("the percent comes from the stored setting: 5 and 90 draw their own figures (usd monthly 1499: 5 percent pays 1424, 90 percent pays 150)", async () => {
    proOn(5);
    await render();
    expect(lastCard().sale!.monthlyLine).toBe("$14.24 for your first month, then $14.99/mo");
    proOn(90);
    await render();
    expect(lastCard().sale!.monthlyLine).toBe("$1.50 for your first month, then $14.99/mo");
  });
});
