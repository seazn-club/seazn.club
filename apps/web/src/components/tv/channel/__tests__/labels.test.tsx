// Every word the channel draws comes from the screen's own words, in the screen's language (hall TV slideshow, Task 8). Ported
// from the old board's `slideshow-labels` suite (R10e u1): the board hardcoded its chrome in English, so an es organisation's
// kiosk showed es slides inside an English board. The channel resolves every string on the server in ONE locale (`channelWords`)
// and hands it down; here each scene is drawn from those words and the words are read back out of the markup.
//
// Expectations are DERIVED from the dictionaries (`getDictionary` + `t`), never typed in. The positive half reads the es catalog
// and asserts every key a scene draws is on the screen; the negative half reads the en catalog and asserts none of its values
// render, skipping any en value es spells identically ("vs", "Final", "Pts"): those cannot witness a leak. Each negative has its
// positive pair: the same screens in English DO show the en values, so the probe can see English when it is there.
// The page-level halves (the org's locale reaching these words through the two Present pages) are `present-pages.test.tsx`'s.
// 1920x1080 only (owner, 2026-12-12). Sport-free: these are words; the sports are the tables' and the brackets' own.
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "font-tv-sentinel", className: "" }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { getDictionary } from "@/lib/i18n";
import { t } from "@/lib/i18n-runtime";
import { LOCALES, type Locale } from "@/lib/i18n-constants";
import { channelWords, slideshowLabels } from "@/server/slideshow-labels";
import { keyLabels } from "../../designs/__tests__/_frame";
import { BracketScene } from "../bracket-scene";
import { bracketTurns } from "../bracket-turns";
import { ChannelShell } from "../channel-screen";
import { ResultsScene } from "../results-scene";
import { TableScene } from "../table-scene";
import { UpNextScene } from "../up-next-scene";
import type { BracketSlide, ChannelWords, FixtureSlideItem, FixturesSlide, StandingsSlide } from "../types";
import { channel, deck, table } from "./_data";
import { slideFrom, storedRows, type StageKind } from "./_bracket";
import { attr, elements, text } from "./_markup";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
/** Rendered as a whole text node, or as a whole value of an attribute a person reads or hears. Not any attribute: the bracket's
 *  `data-*` are geometry, and would read as the English "L" (lost) column. */
const shows = (html: string, word: string) => html.includes(`>${esc(word)}<`) || ["aria-label", "title", "alt"].some((a) => html.includes(`${a}="${esc(word)}"`));

/** Every plain `ui` key a scene draws, by the scene that draws it (so a key no scene draws fails the premise, not silently). */
const KEYS = {
  table: ["slideshow.col.entrant", "slideshow.col.played", "slideshow.col.won", "slideshow.col.drawn", "slideshow.col.lost", "slideshow.col.otw", "slideshow.col.otl", "slideshow.col.points", "slideshow.col.pointRatio"],
  results: ["slideshow.status.scheduled", "slideshow.status.ended", "slideshow.status.forfeit", "slideshow.status.abandoned", "slideshow.status.cancelled"],
  upnext: ["schedule.vs", "slideshow.tbc"],
  bracket: ["bracket.round.final", "bracket.winners", "bracket.losers", "bracket.grandFinal", "bracket.reset", "bracket.round.qualifier1", "bracket.round.eliminator", "bracket.round.qualifier2", "bracket.tbd"],
  shell: ["slideshow.exit"],
} as const;
const ALL_KEYS = Object.values(KEYS).flat();
/** Keys with a number in them, and the numbers the screens below draw. */
const NUMBERED: [string, Record<string, number>][] = [
  ["slideshow.round", { round: 1 }],
  ["slideshow.round", { round: 2 }],
  ["slideshow.rung", { n: 1 }],
  ["slideshow.rung", { n: 2 }],
];

async function catalogs(local: Locale) {
  const en = await getDictionary("en", "ui");
  const dict = await getDictionary(local, "ui");
  const pairs: [string, string][] = [
    ...ALL_KEYS.map((k): [string, string] => [t(en, k), t(dict, k)]),
    ...NUMBERED.map(([k, vars]): [string, string] => [t(en, k, vars), t(dict, k, vars)]),
  ];
  // A missing key renders as its dotted key: refuse that before trusting a value.
  for (const [e, l] of pairs) for (const v of [e, l]) expect(/^(slideshow|bracket|schedule)\./.test(v), `"${v}" resolves`).toBe(false);
  const localValues = new Set(pairs.map(([, l]) => l));
  return { local: pairs.map(([, l]) => l), englishOnly: pairs.map(([e]) => e).filter((e) => !localValues.has(e)) };
}

// ---- every screen the channel draws, in one language ------------------------------------------------------------------------------

const item = (status: string, round: number, over: Partial<FixtureSlideItem> = {}): FixtureSlideItem => ({
  home: "Mexico",
  away: "Canada",
  homeLogo: null,
  awayLogo: null,
  score: null,
  status,
  round,
  ...over,
});
const standings = (columns: StandingsSlide["columns"], row: StandingsSlide["rows"][number]): StandingsSlide => ({ kind: "standings", key: "table:s1:-:1", division: "Open", caption: "Groups", columns, rows: [row], level: false });
const TABLES: StandingsSlide[] = [
  standings((["played", "won", "drawn", "lost"] as const).map((key) => ({ key, compact: true })), { rank: "1", name: "Mexico", results: ["3", "3", "0", "0"], points: "9", pointRatio: "1.50" }),
  // An IIHF table: its split columns, as the builder marks them.
  standings((["played", "won", "otw", "otl", "drawn", "lost"] as const).map((key) => ({ key, compact: key === "played" })), { rank: "1", name: "Canada", results: ["5", "1", "2", "2", "0", "0"], points: "9" }),
];
const LISTS = {
  results: { kind: "fixtures", key: "results", scene: "results", division: "Open", title: "Board", items: (["scheduled", "decided", "finalized", "forfeited", "abandoned", "cancelled"] as const).map((s, i) => item(s, 1 + (i % 2))) } satisfies FixturesSlide,
  upnext: { kind: "fixtures", key: "upnext", scene: "upnext", division: "Open", title: "Next", items: [item("scheduled", 1), item("scheduled", 2, { at: "2026-12-12T10:00:00Z" })] } satisfies FixturesSlide,
};
const BRACKETS: { kind: StageKind; n: number; cfg?: Record<string, unknown> }[] = [
  { kind: "knockout", n: 8 },
  { kind: "double_elim", n: 8, cfg: { bracketReset: true } },
  { kind: "stepladder", n: 4 },
  { kind: "page_playoff", n: 4 },
];
async function bracketSlides(locale: Locale): Promise<BracketSlide[]> {
  const out: BracketSlide[] = [];
  for (const b of BRACKETS) out.push(await slideFrom(b.kind, storedRows(b.kind, b.n, b.cfg), b.n, undefined, locale));
  // A side with no name and no feeder reads the TBD word.
  const [first] = out;
  out[0] = { ...first!, fixtures: first!.fixtures.map((f, i) => (i === 0 ? { ...f, home: null, home_slot_label: null } : f)) };
  return out;
}

/** One markup per screen: the three list scenes, the tables, every bracket turn, and the shell's chrome. */
async function everyScreen(locale: Locale, words: ChannelWords = channelWords(locale)): Promise<string[]> {
  const draw = (el: ReactElement) => renderToStaticMarkup(el);
  const out: string[] = [];
  for (const slide of TABLES) out.push(draw(createElement(TableScene, { slide, words })));
  // A results screen holds a headline and four beside it: a status a screen cannot hold is drawn on the next one.
  for (let from = 0; from < LISTS.results.items.length; from += 5) out.push(draw(createElement(ResultsScene, { slide: { ...LISTS.results, items: LISTS.results.items.slice(from, from + 5) }, words })));
  out.push(draw(createElement(UpNextScene, { slide: LISTS.upnext, words, locale, timeZone: "UTC" })));
  for (const slide of await bracketSlides(locale)) for (const turn of bracketTurns(slide)) out.push(draw(createElement(BracketScene, { turn, words })));
  out.push(draw(createElement(ChannelShell, { data: channel([deck("a", [table("s1")])], [], { locale }), health: "live", words, tvLabels: keyLabels, clockLocale: words.clockLocale, chrome: words.kiosk, backHref: "/back", matchTime: false })));
  return out;
}

describe("every string the channel draws comes from its words", () => {
  it("es: every screen shows the es dictionary value of every key it draws, and no English", async () => {
    const { local, englishOnly } = await catalogs("es");
    const all = await everyScreen("es");
    expect(all.length, "anti-vacuity: tables, lists, brackets and the shell").toBeGreaterThan(8);
    expect(englishOnly.length, "anti-vacuity: es spells most of these differently").toBeGreaterThan(10);
    const missing = local.filter((word) => !all.some((h) => shows(h, word)));
    expect(missing, "a key no screen draws is a dead word").toEqual([]);
    expect(englishOnly.filter((word) => all.some((h) => shows(h, word)))).toEqual([]);
  });

  it("en (the positive pair): the same probes DO see English, on the same screens", async () => {
    const { englishOnly } = await catalogs("es");
    const all = await everyScreen("en");
    const seen = englishOnly.filter((word) => all.some((h) => shows(h, word)));
    expect(seen.length, `English words the probes can see: ${seen.length} of ${englishOnly.length}`).toBe(englishOnly.length);
  });

  it("the status of a row with no score maps each status to its own word (decided and finalized both read 'ended')", async () => {
    const es = await getDictionary("es", "ui");
    const row = (status: string) => renderToStaticMarkup(createElement(ResultsScene, { slide: { ...LISTS.results, items: [item(status, 1)] }, words: channelWords("es") }));
    const byStatus: Record<string, string> = {
      scheduled: "slideshow.status.scheduled",
      decided: "slideshow.status.ended",
      finalized: "slideshow.status.ended",
      forfeited: "slideshow.status.forfeit",
      abandoned: "slideshow.status.abandoned",
      cancelled: "slideshow.status.cancelled",
    };
    let checked = 0;
    for (const [status, key] of Object.entries(byStatus)) {
      const html = row(status);
      expect({ status, shown: shows(html, t(es, key)) }).toEqual({ status, shown: true });
      // No other status's word on this row.
      for (const other of Object.values(byStatus).filter((k) => k !== key && t(es, k) !== t(es, key))) {
        expect({ status, other, shown: shows(html, t(es, other)) }).toEqual({ status, other, shown: false });
        checked++;
      }
    }
    expect(checked, "anti-vacuity: statuses compared").toBeGreaterThan(20);
  });

  // review-r10e m3 - es spells four of the moved strings exactly as en does, so hardcoding "R{round}", "vs", "Pts" or "Final" back
  // into a scene would still render the es value. Each is checked in a locale that spells it DIFFERENTLY from en, picked per key
  // out of the fr and nl dictionaries rather than named here.
  it("R{round}, vs, Pts and Final each render from the words, in a locale whose value differs from en", async () => {
    const en = await getDictionary("en", "ui");
    const others = { fr: await getDictionary("fr", "ui"), nl: await getDictionary("nl", "ui") };
    const cases: { key: string; vars?: Record<string, number> }[] = [
      { key: "slideshow.round", vars: { round: 1 } },
      { key: "schedule.vs" },
      { key: "slideshow.col.points" },
      { key: "bracket.round.final" },
    ];
    for (const { key, vars } of cases) {
      const english = t(en, key, vars);
      const locale = (["fr", "nl"] as const).find((l) => t(others[l], key, vars) !== english);
      expect(locale, `${key}: fr or nl must spell "${english}" differently`).toBeDefined();
      const local = t(others[locale!], key, vars);
      const all = await everyScreen(locale!);
      expect({ key, locale, local, shown: all.some((h) => shows(h, local)) }).toEqual({ key, locale, local, shown: true });
      expect({ key, locale, english, shown: all.some((h) => shows(h, english)) }).toEqual({ key, locale, english, shown: false });
    }
  });

  it("the table's OTW/OTL letters are the public table's in every locale", async () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const pub = await getDictionary(locale, "public");
      const words = channelWords(locale);
      expect([words.otw, words.otl], locale).toEqual([t(pub, "table.abbr.otw"), t(pub, "table.abbr.otl")]);
      expect(words.otw.startsWith("slideshow."), `${locale} resolves the key`).toBe(false);
      expect(slideshowLabels(locale).otw, "the board's labels are the same words").toBe(words.otw);
      checked++;
    }
    expect(checked, "every locale").toBe(LOCALES.length);
    // Positive pair: a locale that spells them differently from English, so the comparison can see a wrong catalog.
    expect(channelWords("es").otw).not.toBe(channelWords("en").otw);
  });
});

// ---- a double walkover's tag, and a credited result's reason -------------------------------------------------------------------------
// Design review I-1 (audit 3.1 on the venue TV): a double walkover reaches the slides with no `score` and its `tag`. Each place a
// score is drawn shows the tag where the score would be, never "vs" (an unplayed match) and never nothing; a credited score keeps
// its figures. Five render sites, counted: the results scene and every bracket kind's node.
describe("a double walkover's tag stands where the score would", () => {
  const TAG = "2× w/o";
  const scored = (home: string, away: string): FixtureSlideItem["score"] => ({ kind: "board", figures: [{ main: home }, { main: away }], columns: [] });

  it("the results scene and every bracket kind: the tag once, no figure beside it; the credited pair keeps its figures", async () => {
    const words = channelWords("en");
    const sites: string[] = [];
    const results = renderToStaticMarkup(
      createElement(ResultsScene, {
        slide: { ...LISTS.results, items: [item("forfeited", 1, { tag: TAG }), item("forfeited", 1, { score: scored("3", "0"), home: "Japan", away: "Ghana" })] },
        words,
      }),
    );
    expect(results.split(`>${TAG}<`).length - 1, "results: once").toBe(1);
    expect(elements(results, "slide-figure").map(text), "results: the credited pair's figures, and the walkover's none").toEqual(["3", "0"]);
    sites.push("results");
    for (const b of BRACKETS) {
      const slide = await slideFrom(b.kind, storedRows(b.kind, b.n, b.cfg), b.n);
      const [first, second] = slide.fixtures.filter((f) => f.home !== null && f.away !== null);
      expect(second, `${b.kind}: premise: two matches with both sides`).toBeDefined();
      const forfeited: BracketSlide = {
        ...slide,
        fixtures: slide.fixtures.map((f) => (f.id === first!.id ? { ...f, status: "forfeited", score: null, tag: TAG } : f.id === second!.id ? { ...f, status: "forfeited", score: scored("3", "0") } : f)),
      };
      const html = bracketTurns(forfeited).map((turn) => renderToStaticMarkup(createElement(BracketScene, { turn, words }))).join("");
      expect(html.split(`>${TAG}<`).length - 1, `${b.kind}: the double walkover's node draws the tag once`).toBe(1);
      expect(elements(html, "slide-figure").map(text), `${b.kind}: the credited pair keeps its figures`).toEqual(["3", "0"]);
      sites.push(b.kind);
    }
    expect(sites, "every render site").toEqual(["results", "knockout", "double_elim", "stepladder", "page_playoff"]);
  });
});

// Loop R M-11 - the status cell names a credited result's reason (the builder's `statusTag`) in place of the status word, which said
// "Forfeit" for every reason and "Ended" for an abandon decided by DLS or the award policy. The tag keeps its case, and is a symbol
// named by its expansion, the pattern the organiser's result line uses (`outcome-tag-text.tsx`).
describe("a credited result's reason is named, not the status word", () => {
  const words = channelWords("en");
  const render = (items: FixtureSlideItem[]) => renderToStaticMarkup(createElement(ResultsScene, { slide: { ...LISTS.results, items }, words }));
  const scored = (home: string, away: string): FixtureSlideItem["score"] => ({ kind: "board", figures: [{ main: home }, { main: away }], columns: [] });
  const CASES = [
    { status: "forfeited", word: "ret.", full: "retired", replaced: words.status.forfeited },
    { status: "decided", word: "Aband. · DLS", full: "abandoned — decided by DLS", replaced: words.status.decided },
  ] as const;

  it("empty case first: a row with no tag keeps its status word and draws no symbol", () => {
    const html = render([item("forfeited", 1)]);
    expect(shows(html, words.status.forfeited)).toBe(true);
    expect(html).not.toContain('role="img"');
  });

  it("on a row with a score, the reason is a symbol named by its expansion beside the score; the word does not repeat it", () => {
    let checked = 0;
    for (const c of CASES) {
      const html = render([item(c.status, 1, { score: scored("3", "0"), statusTag: { word: c.word, full: c.full } })]);
      const tags = elements(html, "tvc-headline").flatMap((h) => [...h.matchAll(/<span role="img"[^>]*>[^<]*<\/span>/g)].map((m) => m[0]));
      expect(tags, c.status).toHaveLength(1);
      expect(attr(tags[0]!, "aria-label"), c.status).toBe(c.full);
      expect(attr(tags[0]!, "title"), c.status).toBe(c.full);
      expect(text(tags[0]!), c.status).toBe(c.word);
      expect(shows(html, c.replaced), `${c.status}: the status word gives way`).toBe(false);
      checked++;
    }
    expect(checked).toBe(CASES.length);
  });

  it("on a row with no score, the reason's word stands in the status word's place", () => {
    for (const c of CASES) {
      const html = render([item(c.status, 1, { statusTag: { word: c.word, full: c.full } })]);
      expect(elements(html, "tvc-score-words").map(text), c.status).toEqual([c.word]);
      expect(shows(html, c.replaced), `${c.status}: the status word gives way`).toBe(false);
    }
  });
});
