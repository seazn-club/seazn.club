// What must still be true when the words are long and the list is full: nothing is dropped, nothing is read as something else,
// nothing is covered. `apps/web` vitest has no layout, so this holds the decisions the markup carries and the sheet rules they
// rely on; where Chrome puts the boxes is the renders' and the e2e's.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { StandingsRow } from "@seazn/engine/competition";
import { builtinModules } from "@seazn/engine/sports";
import { declaredCfgs } from "@seazn/engine/testkit";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { nameEm } from "@/components/kiosk/name-width";
import { unpinnedRulesDoc } from "@/server/engine-db/__tests__/helpers/table-rules-doc";
import { buildPublicDivisionSlides, tableKey, withCutLines } from "@/server/slideshow-data";
import { channelWords } from "@/server/slideshow-labels";
import { ChannelFrame } from "../frame";
import { playlistOf, railOf } from "../playlist";
import { ResultsScene } from "../results-scene";
import { TableScene } from "../table-scene";
import type { ChannelData, FixtureSlideItem, FixturesSlide, ResolvedSponsor, StandingsSlide, TvHealth } from "../types";
import { UpNextScene } from "../up-next-scene";
import { channel, deck, list } from "./_data";

const WORDS = channelWords("en");
const CSS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../channel.css"), "utf8");
const html = (el: ReactElement) => renderToStaticMarkup(el);
const text = (markup: string) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/** The markup of every element whose opening tag matches `attr`, to its matching close. */
function matching(markup: string, attr: string): string[] {
  const out: string[] = [];
  const open = new RegExp(`<([a-z0-9]+)[^>]*${attr}[^>]*>`, "g");
  for (let m = open.exec(markup); m !== null; m = open.exec(markup)) {
    const tag = m[1]!;
    if (m[0].endsWith("/>")) {
      out.push(m[0]);
      continue;
    }
    const step = new RegExp(`<${tag}[\\s>/]|</${tag}>`, "g");
    step.lastIndex = m.index + 1;
    let depth = 1;
    let end = markup.length;
    for (let s = step.exec(markup); s !== null; s = step.exec(markup)) {
      depth += s[0].startsWith("</") ? -1 : 1;
      if (depth === 0) {
        end = s.index + s[0].length;
        break;
      }
    }
    out.push(markup.slice(m.index, end));
  }
  return out;
}
const byId = (markup: string, id: string) => matching(markup, `data-testid="${id}"`);
const byClass = (markup: string, name: string) => matching(markup, `class="(?:[^"]* )?${name}(?: [^"]*)?"`);
const attrOf = (element: string, name: string) => new RegExp(`^<[^>]*\\s${name}="([^"]*)"`).exec(element)?.[1];
/** The declarations of the sheet's rule for exactly this selector. */
const rule = (selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|\\n|,\\s*)\\s*${escaped}\\s*(?:,[^{]*)?\\{([^}]*)\\}`).exec(CSS)?.[1] ?? "";
};

const LONG_A = "Alexandra Konstantinopoulou / Bartholomew Featherstonehaugh";
const LONG_B = "Wilhelmina Oosterwijk-Vandenberg / Maximiliaan Schwarzenegger";

// ───────────── up next ─────────────

const item = (over: Partial<FixtureSlideItem> = {}): FixtureSlideItem => ({
  home: "Rao / Iyer",
  away: "Bos / Mak",
  homeLogo: null,
  awayLogo: null,
  score: null,
  status: "scheduled",
  round: 2,
  at: "2026-12-08T13:50:00.000Z",
  ...over,
});
const fixtures = (scene: "upnext" | "results", items: FixtureSlideItem[]): FixturesSlide => ({
  kind: "fixtures",
  key: scene,
  scene,
  division: "Open",
  title: scene === "upnext" ? "Coming up" : "Latest results",
  items,
});
const upNext = (items: FixtureSlideItem[], words = WORDS) =>
  html(createElement(UpNextScene, { slide: fixtures("upnext", items), words, locale: "en", timeZone: "UTC" }));

describe("up next holds two lines a row, whatever the names", () => {
  it("two names too long to share a line are stacked, one line each; short ones share a line", () => {
    const rows = byId(upNext([item({ home: LONG_A, away: LONG_B }), item()]), "tvc-up-row");
    expect(rows.map((r) => attrOf(byClass(r, "tvc-up-sides")[0]!, "data-stacked"))).toEqual(["true", undefined]);
    // The sheet keeps a side on one line: a pair's two players share it, each cut with an ellipsis of its own.
    expect(rule(".tvc .tvc-up-sides .tvc-name")).toMatch(/white-space:\s*nowrap/);
    expect(rule(".tvc .tvc-up-sides .tvc-name.tv-name-pair")).toMatch(/display:\s*flex/);
    expect(rule(".tvc .tvc-up-sides .tv-name-line")).toMatch(/min-width:\s*0/);
    expect(rule(".tvc .tvc-up-sides[data-stacked]")).toMatch(/flex-direction:\s*column/);
  });

  it.each([
    ["Court 4", "Court", "4"],
    ["4", null, "4"],
    ["Pitch 12A", "Pitch", "12A"],
    ["Sporthal Noord Baan 3", "Sporthal Noord Baan", "3"],
    ["A1", null, "A1"],
    ["T20", null, "T20"],
    ["Wimbledonplatz", null, null],
    ["Court A", null, null],
  ] as const)("court %s: the figure is a number set apart from its word, or a short code whole", (court, word, figure) => {
    const cell = byId(upNext([item({ court })]), "tvc-up-court")[0]!;
    expect(text(cell)).toBe(court);
    expect((cell.match(/<b[\s>]/g) ?? []).length).toBe(figure === null ? 0 : 1);
    expect(figure === null ? null : text(/<b[^>]*>(.*?)<\/b>/.exec(cell)![1]!)).toBe(figure);
    if (word !== null) expect(cell).toContain(`>${word}</span>`);
  });

  it("a court named by a word is sized by its longest word, and breaks rather than being clipped to another word", () => {
    const cell = byId(upNext([item({ court: "Wimbledonplatz" })]), "tvc-up-court")[0]!;
    expect(cell).toContain(`--tv-name-em:${nameEm("Wimbledonplatz")}`);
    expect(rule(".tvc .tvc-up-court[data-plain] > span")).toMatch(/var\(--tv-name-em/);
    expect(rule(".tvc .tvc-up-court > span")).toMatch(/overflow-wrap:\s*break-word/);
  });

  it("a feeder's label has three lines, which the row's height holds, and a word too wide for the column breaks", () => {
    expect(rule(".tvc .tvc-up-round")).toMatch(/-webkit-line-clamp:\s*3/);
    expect(rule(".tvc .tvc-up-round")).toMatch(/overflow-wrap:\s*break-word/);
  });

  it("its heading is the name the rail gives it, in every language", () => {
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const words = channelWords(locale);
      expect(words.scene.upnext, locale).not.toBe("");
      expect(text(byClass(upNext([item()], words), "tvc-title")[0]!), locale).toBe(words.scene.upnext);
      checked++;
    }
    expect(checked).toBe(4);
  });
});

// ───────────── results ─────────────

describe("a result's names are sized by the room the score leaves them", () => {
  const out = html(createElement(ResultsScene, { slide: fixtures("results", [item({ home: LONG_A, away: "Bos / Mak", status: "decided" }), item({ status: "decided" })]), words: WORDS }));

  it("each side measures its own cell, so its bounds are written in the score's em and never in the screen's cqw", () => {
    const scores = byClass(out, "tvc-score");
    expect(scores.length).toBe(2);
    for (const score of scores) {
      const style = attrOf(score, "style")!;
      for (const bound of ["--tvc-name-min", "--tvc-name-wrap", "--tvc-name-max"]) expect(style).toMatch(new RegExp(`${bound}:[\\d.]+em`));
    }
    expect(rule(".tvc .tvc-side")).toMatch(/container-type:\s*inline-size/);
    expect(rule(".tvc .tvc-side .tvc-name")).toMatch(/100cqi/);
  });

  it("a pair carries both widths, whole and as two lines, and a long team may take a second line", () => {
    const style = attrOf(byClass(out, "tvc-name")[0]!, "style")!;
    const whole = Number(/--tv-name-em:([\d.]+)/.exec(style)![1]);
    const line = Number(/--tvc-line-em:([\d.]+)/.exec(style)![1]);
    expect(whole).toBe(nameEm(LONG_A));
    expect(line).toBe(nameEm("Bartholomew Featherstonehaugh"));
    expect(rule(".tvc .tvc-side .tvc-name:not(.tv-name-pair)")).toMatch(/-webkit-line-clamp:\s*2/);
  });
});

describe("a result's how-it-ended tag is never pushed off by its court and round", () => {
  it("the court and the round give way; the tag does not", () => {
    const out = html(
      createElement(ResultsScene, {
        slide: fixtures("results", [
          // A retirement: there is a score, so its word stands on the line with the court and the round.
          item({
            status: "decided",
            court: "Sporthal De Vliegende Hollander Baan 3",
            roundName: "Winners' bracket semi-final",
            statusTag: { word: "ret.", full: "retired" },
            score: { kind: "board", figures: [{ main: "1" }, { main: "0" }], columns: [{ kind: "set", won: 0, cells: [{ value: "21" }, { value: "12" }] }] },
          }),
        ]),
        words: WORDS,
      }),
    );
    const meta = byClass(out, "tvc-result-meta")[0]!;
    expect(byClass(meta, "tvc-place").map(text)).toEqual(["Sporthal De Vliegende Hollander Baan 3", "Winners' bracket semi-final"]);
    expect(text(meta)).toContain("ret.");
    expect(rule(".tvc .tvc-result-meta > *")).toMatch(/flex:\s*none/);
    expect(rule(".tvc .tvc-result-meta > .tvc-place")).toMatch(/text-overflow:\s*ellipsis/);
    expect(rule(".tvc .tvc-result-meta > .tvc-place")).toMatch(/flex:\s*0 1 auto/);
  });
});

// ───────────── the cut line across pages ─────────────

const badminton = builtinModules.find((m) => m.key === "badminton")!;

async function pagedTable(count: number): Promise<StandingsSlide[]> {
  const ids = Array.from({ length: count }, (_, i) => `e${i}`);
  const rows: StandingsRow[] = ids.map((entrantId, i) => ({ entrantId, played: 3, won: 3, drawn: 0, lost: 0, points: count - i, rank: i + 1, metrics: {} }));
  const slides = await buildPublicDivisionSlides({
    division: { id: "d1", name: "Open", sport_key: badminton.key, module_version: badminton.version },
    stages: [{ id: "s1", kind: "league", name: "League", table_rules: unpinnedRulesDoc({ module: badminton, kind: "league", divisionConfig: declaredCfgs(badminton)[0]!.cfg }) as never }],
    pools: [],
    fixtures: [],
    standings: [{ stage_id: "s1", pool_id: null, rows: rows as never }],
    entrants: ids.map((id, i) => ({ id, display_name: `Entrant ${i + 1}` })),
  });
  return slides.filter((s): s is StandingsSlide => s.kind === "standings");
}

describe("every place under the line reads as under it, whichever page it is on", () => {
  it("20 places in three pages, the line after 4, 8, 9, 16 and 19: below it is lighter on every page, the line is drawn once", async () => {
    const pages = await pagedTable(20);
    expect(pages.length, "premise: three pages").toBe(3);
    let checked = 0;
    for (const through of [4, 8, 9, 16, 19]) {
      const drawn = (withCutLines(pages, new Map([[tableKey("s1", null), through]])) as StandingsSlide[]).map((slide) =>
        html(createElement(TableScene, { slide, words: WORDS })),
      );
      let place = 0;
      for (const out of drawn) {
        for (const row of byId(out, "tvc-row")) {
          place++;
          expect(attrOf(row, "data-out"), `${through} through: place ${place}`).toBe(place > through ? "true" : undefined);
          checked++;
        }
      }
      expect(place).toBe(20);
      const lines = drawn.flatMap((out) => byId(out, "tvc-row").filter((r) => attrOf(r, "data-cut") !== undefined));
      expect(lines.length, `${through} through: one line`).toBe(1);
      // The legend explains the line, so it is on the line's page alone.
      expect(drawn.filter((out) => out.includes(WORDS.cut)).length, `${through} through: one legend`).toBe(1);
    }
    expect(checked, "anti-vacuity").toBe(100);
  });

  it("a table with no line stays without one on every page", async () => {
    const pages = await pagedTable(20);
    expect(withCutLines(pages, new Map()).map((s) => (s as StandingsSlide).cut)).toEqual([undefined, undefined, undefined]);
    expect(withCutLines(pages, new Map([[tableKey("s1", "p9"), 4]])).map((s) => (s as StandingsSlide).cut)).toEqual([undefined, undefined, undefined]);
  });
});

// ───────────── the frame ─────────────

const sponsor = (name: string, i: number, logo: string | null = null): ResolvedSponsor => ({ id: `s${i}`, name, url: null, logo, poster: null, tier: "partner" });
const SIX_LONG = ["Northfield Sports Centre", "Brightline Energy Group", "Corner Cafe and Bakery", "Van der Berg Makelaars", "Rabobank Haarlem Zuid", "Decathlon Amsterdam"];

function frame(over: Partial<ChannelData> = {}, health: TvHealth = "live"): string {
  const data = channel([deck("d1", [list("upnext")])], [], over);
  const playlist = playlistOf(data);
  const turn = playlist.main[0]!;
  return html(
    <ChannelFrame data={data} turn={turn} rail={railOf(turn, playlist)} words={WORDS} clock="14:32" health={health} reducedMotion={false}>
      SCENE
    </ChannelFrame>,
  );
}
const namesOn = (page: string) => byClass(page, "tvc-sponsor-cell").map((cell) => text(cell) || (/alt="([^"]*)"/.exec(cell)?.[1] ?? ""));

describe("every sponsor reaches the screen whole", () => {
  it.each([
    ["one", ["Acme"]],
    ["six short", ["Acme", "Bolt", "Cole", "Dunn", "Etna", "Fynn"]],
    ["six long", SIX_LONG],
    ["thirteen", Array.from({ length: 13 }, (_, i) => `Sponsor ${i + 1}`)],
    ["the longest a sponsor may be", ["Koninklijke Nederlandse Maatschappij tot Bevordering der Lichamelijke Opvoeding", "Acme"]],
  ])("%s: each once, in order, on pages of at most six", (_label, names) => {
    const out = frame({ sponsors: names.map((n, i) => sponsor(n, i)) });
    const pages = byId(out, "tvc-strip-page");
    expect(pages.flatMap(namesOn)).toEqual(names);
    for (const page of pages) expect(namesOn(page).length).toBeLessThanOrEqual(6);
    for (const page of pages) expect(namesOn(page).length).toBeGreaterThan(0);
  });

  it("short names stand side by side and do not turn; six long ones turn a page at a time", () => {
    const short = frame({ sponsors: ["Acme", "Bolt", "Cole", "Dunn", "Etna", "Fynn"].map((n, i) => sponsor(n, i)) });
    const stack = (out: string) => byClass(out, "tvc-strip-pages")[0]!;
    expect(byId(short, "tvc-strip-page").length).toBe(1);
    expect(attrOf(stack(short), "data-turning")).toBeUndefined();
    expect(attrOf(stack(short), "style")).toBeUndefined();
    const long = frame({ sponsors: SIX_LONG.map((n, i) => sponsor(n, i)) });
    const pages = byId(long, "tvc-strip-page").length;
    expect(pages).toBeGreaterThan(1);
    expect(attrOf(stack(long), "data-turning")).toBe("true");
    // One step a page, nine seconds each.
    expect(attrOf(stack(long), "style")).toBe(`animation-duration:${pages * 9000}ms;animation-timing-function:steps(${pages})`);
    expect(rule(".tvc .tvc-strip-pages[data-turning]")).toMatch(/animation-iteration-count:\s*infinite/);
  });

  it("a logo takes its own place and keeps its name for a reader", () => {
    const out = frame({ sponsors: [sponsor("Logo Co", 0, "https://example.test/a.png"), sponsor("Plain Co", 1)] });
    expect(byId(out, "tvc-strip-page").flatMap(namesOn)).toEqual(["Logo Co", "Plain Co"]);
  });

  it("the feed marker takes room in the strip, so it covers no name; with no strip it stands alone", () => {
    const withStrip = frame({ sponsors: SIX_LONG.map((n, i) => sponsor(n, i)) }, "stale");
    expect(byId(byId(withStrip, "tvc-strip")[0]!, "tv-health").length).toBe(1);
    expect(byId(withStrip, "tv-health").length).toBe(1);
    const bare = frame({}, "stale");
    expect(byId(bare, "tvc-strip")).toEqual([]);
    expect(byId(bare, "tv-health").length).toBe(1);
    expect(rule(".tvc .tvc-strip .tv-health")).toMatch(/position:\s*static/);
  });
});

describe("the rail's labels are never cut", () => {
  // Found by eye: a rail allowed to shrink by one pixel ends every label in an ellipsis.
  it("the rail does not shrink; the competition's name does", () => {
    expect(rule(".tvc .tvc-rail")).toMatch(/flex:\s*1 0 auto/);
    expect(rule(".tvc .tvc-bug")).toMatch(/flex:\s*0 100 /);
    expect(CSS).toMatch(/\.tvc \.tvc-competition,\s*\.tvc \.tvc-division\s*\{[^}]*text-overflow:\s*ellipsis/);
  });
});

describe("a paid organisation's colour stays on the frame, crest or no crest", () => {
  const brand = { "--ps-accent": "#0f766e", "--ps-accent-ink": "#ffffff" };

  it("is marked with and without a crest, and not at all for an organisation with no colour", () => {
    expect(frame({ themeStyle: brand, crestUrl: "https://example.test/crest.png" })).toContain('data-brand="on"');
    expect(frame({ themeStyle: brand, crestUrl: null })).toContain('data-brand="on"');
    expect(frame({ themeStyle: null, crestUrl: "https://example.test/crest.png" })).toContain('data-brand="off"');
    expect(frame({ themeStyle: null })).toContain('data-brand="off"');
    expect(rule('.tvc[data-brand="on"] .tvc-bar')).toMatch(/var\(--ps-accent\)/);
  });
});

describe("a pair cut short still reads as a pair", () => {
  it("the separator is outside the cut box on up next, results and the bracket's full columns (counted)", () => {
    const rows = upNext([item({ home: LONG_A, away: LONG_B })]);
    const parts = [...rows.matchAll(/<span class="tv-name-part">([^<]*)<\/span>/g)].map((m) => m[1]!);
    expect(parts).toHaveLength(4);
    for (const part of parts) expect(part).not.toContain("/");
    expect(rows.match(/<span class="tv-name-sep"> \/<\/span>/g)).toHaveLength(2);
    let checked = 0;
    for (const selector of [".tvc .tvc-name .tv-name-line", ".tvc .tvc-up-sides .tv-name-line", ".tvc .tvc-node[data-dense] .tvc-name .tv-name-line"]) {
      expect(rule(selector), selector).toMatch(/min-width:\s*0/);
      checked++;
    }
    expect(rule(".tvc .tvc-name .tv-name-part")).toMatch(/min-width:\s*0/);
    expect(rule(".tvc .tvc-name .tv-name-sep")).toMatch(/flex:\s*none/);
    expect(rule(".tvc .tvc-name .tv-name-sep")).toMatch(/white-space:\s*pre/);
    expect(checked).toBe(3);
  });
});
