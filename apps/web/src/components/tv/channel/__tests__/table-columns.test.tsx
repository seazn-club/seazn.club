// The table scene's columns: which are drawn, in what order, whether each fits its track, and whether a page fits the screen (hall
// TV slideshow, Task 8). Ported from the old board's `slideshow-tv-rows` and `slideshow-standings-pages` suites: the builder decides
// WHICH columns a table has and what each cell says (`server/__tests__/slideshow-*columns*.test.ts`); what is pinned here is what
// the scene does with them. Every track is in `cqw` of the 16:9 stage (`channel.css`), so a fit is the same at every screen size
// and is priced here at 1920x1080, the only size the channel is verified at (owner, 2026-12-12); nothing below it is measured.
//
// THE FACE. The TV's face (Archivo) is a webfont no test can open, so a width is priced in committed faces that stand in for it,
// each chosen so the model errs on the wide side: the headers (400, normal width) in Inter Regular, the names (700, normal width)
// in Inter Medium, the numerals (600, wdth 75) in Barlow Condensed SemiBold. A header or a number that fits there fits the TV.
// Every geometry number is read OUT of `channel.css` and the markup, never typed here.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DERIVED_METRICS, pointsText, ratioText } from "@seazn/engine/competition";
import { builtinModules } from "@seazn/engine/sports";
import { declaredCfgs } from "@seazn/engine/testkit";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { nameEm } from "@/components/kiosk/name-width";
import { openFace, textWidth } from "@/components/public-site/__tests__/font-advance";
import { getDictionary } from "@/lib/i18n";
import { t } from "@/lib/i18n-runtime";
import { iihfLeague } from "@/server/engine-db/__tests__/helpers/stored-table-rows";
import { unpinnedRulesDoc } from "@/server/engine-db/__tests__/helpers/table-rules-doc";
import { columnHeader } from "@/server/public-site/standings-view";
import { buildPublicDivisionSlides, type StandingsSlideColumn } from "@/server/slideshow-data";
import { channelWords } from "@/server/slideshow-labels";
import { TableScene } from "../table-scene";
import type { ChannelWords, StandingsSlide } from "../types";
import { elements, text } from "./_markup";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FONTS = path.resolve(HERE, "../../../../../assets/fonts");
const HEADER_FACE = openFace(path.join(FONTS, "Inter-Regular.otf"), "Inter Regular");
const NAME_FACE = openFace(path.join(FONTS, "Inter-Medium.otf"), "Inter Medium");
const NUMBER_FACE = openFace(path.join(FONTS, "BarlowCondensed-SemiBold.ttf"), "Barlow Condensed SemiBold");

// ---- the sheet's own numbers ----------------------------------------------------------------------------------------------------
const CSS = readFileSync(path.join(HERE, "../channel.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** The declarations of the first top-level rule whose selector list is exactly `selector`. */
function rule(selector: string): Record<string, string> {
  const re = new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`);
  const body = re.exec(CSS)?.[1];
  if (body === undefined) throw new Error(`channel.css has no rule "${selector}"`);
  return Object.fromEntries(body.split(";").flatMap((d) => (d.includes(":") ? [[d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]] : [])));
}
/** The first top-level rule for `selector` that DECLARES `property` (a selector can have a grid block and a size block). */
function ruleWith(selector: string, property: string): Record<string, string> {
  const re = new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`, "g");
  for (const m of CSS.matchAll(re)) {
    const decls = Object.fromEntries(m[1]!.split(";").flatMap((d) => (d.includes(":") ? [[d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]] : [])));
    if (property in decls) return decls;
  }
  throw new Error(`channel.css has no rule "${selector}" declaring ${property}`);
}
const cqw = (value: string | undefined, what: string): number => {
  const m = /^(-?[\d.]+)cqw$/.exec(value ?? "");
  if (!m) throw new Error(`${what}: "${value}" is not a cqw length`);
  return Number(m[1]);
};
const STAGE_PX = 1920;
const px = (cqwLength: number) => (cqwLength * STAGE_PX) / 100;
const HEAD_FONT = cqw(rule(".tvc .tvc-colhead")["font-size"], "colhead font-size");
const NUM_FONT = cqw(rule(".tvc .tvc-row .tvc-num")["font-size"], "number font-size");
const NAME_FLOOR = Number(/clamp\(([\d.]+)cqw/.exec(rule(".tvc .tvc-who .tvc-name")["font-size"] ?? "")?.[1]);
const BODY_PAD_X = cqw(rule(".tvc .tvc-body").padding?.split(/\s+/)[1], "body padding");
const BODY_PAD_TOP = cqw(rule(".tvc .tvc-body").padding?.split(/\s+/)[0], "body padding top");
const COLUMN_GAP = cqw(/(?:^|\n)\.tvc \.tvc-colhead,\s*\.tvc \.tvc-row \{([^}]*)\}/.exec(CSS)?.[1]?.match(/column-gap:\s*([^;]+)/)?.[1], "column gap");

// ---- reading the markup ---------------------------------------------------------------------------------------------------------
const WORDS = channelWords("en");
const draw = (slide: StandingsSlide, words: ChannelWords = WORDS) => renderToStaticMarkup(createElement(TableScene, { slide, words }));
const styleOfTable = (html: string) => /<div role="table"[^>]*style="([^"]*)"/.exec(html)?.[1] ?? "";
const varOf = (html: string, name: string): string => new RegExp(`${name}:([^;]+)`).exec(styleOfTable(html))?.[1] ?? "";
/** A grid template's tracks, in order, as `{ cqw, grows }`. */
const tracks = (template: string) => template.split(/\s+(?![^(]*\))/).map((tr) => (tr.startsWith("minmax(") ? { cqw: NaN, grows: true } : { cqw: cqw(tr, `track "${tr}"`), grows: false }));
const headerOf = (html: string) => [...elements(html, "tvc-colhead")[0]!.matchAll(/<span role="columnheader"([^>]*)>([^<]*)<\/span>/g)].map((m) => ({ cls: /class="([^"]*)"/.exec(m[1]!)?.[1] ?? "", text: m[2]! }));
const rowsOf = (html: string) => elements(html, "tvc-row").map((row) => row.split('<span role="cell"').slice(1).map((c) => ({ cls: /class="([^"]*)"/.exec(c)?.[1] ?? "", text: text(`<span role="cell"${c}`) })));
const shownBelow96rem = (cells: { cls: string }[]) => cells.filter((c) => !c.cls.split(" ").includes("tvc-tb"));

const PLAIN_COLUMNS: StandingsSlideColumn[] = (["played", "won", "drawn", "lost"] as const).map((key) => ({ key, compact: true }));
const slide = (rows: StandingsSlide["rows"], over: Partial<StandingsSlide> = {}): StandingsSlide => ({ kind: "standings", key: "table:s1:-:1", division: "Cup", caption: "League", columns: PLAIN_COLUMNS, level: false, rows, ...over });
const played = { results: ["3", "3", "0", "0"], points: "9" };
const entrants = (from: number, count: number): StandingsSlide["rows"] => Array.from({ length: count }, (_, i) => ({ rank: `${from + i}`, name: `Entrant ${from + i}`, ...played }));

// ---- standings pages: the whole page is drawn, the leader only on the first ------------------------------------------------------
describe("the table scene draws its whole page", () => {
  it("every row it is handed is drawn: nothing is dropped at a number", () => {
    let checked = 0;
    for (const n of [1, 4, 8, 12]) {
      expect(rowsOf(draw(slide(entrants(1, n)))).length, `${n} rows`).toBe(n);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("only the table's real leader is marked: page 2's first row is ninth, not first; a level table marks nobody", () => {
    const first = draw(slide(entrants(1, 8), { page: { n: 1, of: 2 } }));
    expect(elements(first, "tvc-row")[0]).toContain('data-leads="true"');
    const second = draw(slide(entrants(9, 2), { page: { n: 2, of: 2 } }));
    expect(text(elements(second, "tvc-row")[0]!)).toContain("9");
    expect(second).not.toContain("data-leads");
    const level = draw(slide(entrants(1, 2).map((r) => ({ ...r, rank: "–", points: "0" })), { level: true }));
    expect(level).not.toContain("data-leads");
    expect(level.match(/>–</g)?.length, "every rank prints the level dash").toBe(2);
  });

  it("says which page it is beside the title, and leaves the title itself the table's caption", () => {
    const html = draw(slide(entrants(9, 2), { page: { n: 2, of: 3 } }));
    expect(text(elements(html, "slide-page")[0]!)).toBe("2/3");
    expect(/<h2[^>]*>(.*?)<\/h2>/.exec(html)![1], "readers of the screen find a table by its title").toBe("League");
    expect(draw(slide(entrants(1, 8)))).not.toContain("slide-page");
  });

  it("a full page of rows is held to the screen: the bar, the title, the heading and the tallest rows fit the 16:9 stage", async () => {
    // A page is as long as the builder cuts it: read it from a table too long for one.
    const doc = unpinnedRulesDoc({ module: builtinModules.find((m) => m.key === "badminton")!, kind: "group", divisionConfig: {} });
    const rows = Array.from({ length: 20 }, (_, i) => ({ entrantId: `e${i}`, played: 3, won: 3 - (i % 4), drawn: 0, lost: i % 4, points: 9 - (i % 4), rank: i + 1, metrics: {} }));
    const slides = await buildPublicDivisionSlides({
      division: { id: "d1", name: "Open", sport_key: "badminton" },
      stages: [{ id: "sg", kind: "group", name: "Groups", table_rules: doc }],
      pools: [],
      fixtures: [],
      standings: [{ stage_id: "sg", pool_id: null, rows }],
      entrants: rows.map((r) => ({ id: r.entrantId, display_name: `Team ${r.entrantId}` })),
    });
    const pages = slides.filter((s): s is StandingsSlide => s.kind === "standings");
    expect(pages.length, "anti-vacuity: 20 places are more than one page").toBeGreaterThan(1);
    const tallest = Math.max(...pages.map((p) => p.rows.length));
    const title = rule(".tvc .tvc-title");
    const rowHeight = Math.max(cqw(ruleWith(".tvc .tvc-row", "height")["height"], "row"), cqw(rule(".tvc .tvc-row[data-cut]").height, "row under the line"));
    const used =
      cqw(rule(".tvc .tvc-bar").height, "bar") +
      BODY_PAD_TOP +
      cqw(title["font-size"], "title") * Number(title["line-height"]) +
      cqw(rule(".tvc .tvc-head").margin?.split(/\s+/)[2], "head margin") +
      cqw(rule(".tvc .tvc-colhead")["min-height"], "colhead") +
      tallest * rowHeight;
    const stageHeight = (100 * 9) / 16;
    expect(used, `${tallest} rows take ${used.toFixed(1)}cqw of ${stageHeight}cqw`).toBeLessThanOrEqual(stageHeight);
    // The probe can say no: one more row than a page holds would not fit.
    expect(used + rowHeight * 5).toBeGreaterThan(stageHeight);
  });
});

// ---- the columns, the template and the name's track --------------------------------------------------------------------------------
describe("the header and every row share one template, whose only growing track is the entrant's name", () => {
  it("for every shape of table: one track per cell, in the header and in every row, with and without the tie-breaks", () => {
    let checked = 0;
    for (const results of [0, 3, 4, 5, 6]) {
      for (const ratio of [false, true]) {
        for (const tb of [0, 1, 2, 3]) {
          const columns = (["played", "won", "otw", "otl", "drawn", "lost"] as const).slice(0, results).map((key) => ({ key, compact: true }));
          const rows: StandingsSlide["rows"] = ["North Harbour Rovers", "West"].map((name, i) => ({
            rank: `${i + 1}`,
            name,
            results: columns.map(() => "3"),
            points: "9",
            ...(ratio ? { pointRatio: "1.50" } : {}),
            ...(tb > 0 ? { tiebreaks: ["7.5", "6", "3"].slice(0, tb) } : {}),
          }));
          const html = draw(slide(rows, { columns, ...(tb > 0 ? { tiebreakColumns: [{ key: "a", header: "Buchholz" }, { key: "b", header: "Buchholz Cut-1" }, { key: "c", header: "Opp diff" }].slice(0, tb) } : {}) }));
          const label = `${results} results, ratio ${ratio}, ${tb} tie-breaks`;
          const header = headerOf(html);
          const narrow = tracks(varOf(html, "--tvc-cols"));
          const wide = tracks(varOf(html, "--tvc-cols-wide"));
          expect(header.length, label).toBe(2 + results + 1 + (ratio ? 1 : 0) + tb);
          expect(wide.length, `${label}: a track a header, wide`).toBe(header.length);
          expect(narrow.length, `${label}: a track a header, narrow`).toBe(shownBelow96rem(header).length);
          for (const [i, tr] of wide.entries()) expect(tr.grows, `${label}: track ${i}`).toBe(i === 1);
          for (const cells of rowsOf(html)) {
            expect(cells.length, `${label}: a cell under every header`).toBe(header.length);
            expect(cells.map((c) => c.cls.includes("tvc-tb")), `${label}: tie-breaks last`).toEqual(header.map((h) => h.cls.includes("tvc-tb")));
          }
          checked++;
        }
      }
    }
    expect(checked, "5 shapes x ratio x 4 tie-break counts").toBe(40);
  });

  it("the name takes what the other tracks leave, and the `--tvc-room` the sheet sizes a name by is exactly that track", () => {
    let checked = 0;
    for (const tb of [0, 2]) {
      const rows: StandingsSlide["rows"] = [{ rank: "1", name: "West", ...played, pointRatio: "1.50", ...(tb ? { tiebreaks: ["7.5", "6"] } : {}) }];
      const html = draw(slide(rows, tb ? { tiebreakColumns: [{ key: "a", header: "Buchholz" }, { key: "b", header: "Buchholz Cut-1" }] } : {}));
      for (const [vars, room] of [["--tvc-cols", "--tvc-room"], ["--tvc-cols-wide", "--tvc-room-wide"]] as const) {
        const grid = tracks(varOf(html, vars));
        const fixed = grid.reduce((sum, tr) => sum + (tr.grows ? 0 : tr.cqw), 0);
        const track = 100 - 2 * BODY_PAD_X - fixed - COLUMN_GAP * (grid.length - 1);
        expect(cqw(varOf(html, room), room), `${vars}`).toBeCloseTo(track, 1);
        checked++;
      }
    }
    expect(checked).toBe(4);
  });
});

// ---- the Pts ratio column (layout half) --------------------------------------------------------------------------------------------
describe("the table scene's Pts ratio column", () => {
  const withRatio = slide([
    { rank: "1", name: "North Harbour Rovers", ...played, pointRatio: "1.50" },
    { rank: "2", name: "West", results: ["3", "1", "0", "2"], points: "3", pointRatio: "∞" },
  ]);
  const plain = slide(withRatio.rows.map((row) => ({ ...row, pointRatio: undefined })));

  it("a slide with no ratio has none: seven cells a row, no ratio label; with one it adds ONE fixed track after Pts", () => {
    const without = draw(plain);
    expect(headerOf(without).map((h) => h.text)).toEqual(["#", WORDS.entrant, WORDS.played, WORDS.won, WORDS.drawn, WORDS.lost, WORDS.points]);
    const withIt = draw(withRatio);
    const [a, b] = [tracks(varOf(without, "--tvc-cols")), tracks(varOf(withIt, "--tvc-cols"))];
    expect(b.length).toBe(a.length + 1);
    expect(b.filter((tr) => tr.grows).length, "the name is still the only growing track").toBe(1);
    expect(headerOf(withIt).at(-1)!.text, "after Pts").toBe(WORDS.pointRatio);
    expect(rowsOf(withIt).map((cells) => cells.at(-1)!.text), "each row prints its own").toEqual(["1.50", "∞"]);
  });

  it("the column is the slide's, not a row's: a row with no ratio still has a cell under the header", () => {
    const mixed = draw(slide([withRatio.rows[0]!, { ...plain.rows[1]! }]));
    expect(rowsOf(mixed).map((cells) => cells.length)).toEqual([8, 8]);
  });

  it("the header names the column in the screen's own language, and it differs from English so the probe can see a leak", async () => {
    const es = await getDictionary("es", "ui");
    expect(headerOf(draw(withRatio, channelWords("es"))).at(-1)!.text).toBe(t(es, "slideshow.col.pointRatio"));
    expect(channelWords("es").pointRatio).not.toBe(WORDS.pointRatio);
  });
});

// ---- the headers and the cells fit their tracks (1920x1080) ----------------------------------------------------------------------
describe("a header fits its track on one line, in every locale (a header is `nowrap`: a wide one runs into its neighbour)", () => {
  const headPx = HEAD_FONT * (STAGE_PX / 100);
  const fitsAt = (label: string, trackCqw: number) => textWidth(HEADER_FACE, label, headPx) <= px(trackCqw);

  it("the ratio header fits the ratio track, the OTW and OTL letters fit a count's, in each of the four languages", () => {
    const withRatio = draw(slide([{ rank: "1", name: "West", ...played, pointRatio: "1.50" }]));
    const ratioTrack = tracks(varOf(withRatio, "--tvc-cols")).at(-1)!.cqw;
    const countTrack = tracks(varOf(withRatio, "--tvc-cols"))[2]!.cqw;
    const wider: string[] = [];
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const words = channelWords(locale);
      if (!fitsAt(words.pointRatio, ratioTrack)) wider.push(`${locale} "${words.pointRatio}"`);
      for (const word of [words.otw, words.otl, words.played, words.won, words.drawn, words.lost]) {
        if (!fitsAt(word, countTrack)) wider.push(`${locale} "${word}"`);
        checked++;
      }
      checked++;
    }
    expect(checked, "(label x locale) checks: 7 words x 4 locales").toBe(28);
    expect(wider, "a label wider than its track runs into the column beside it").toEqual([]);
  });

  it("the probe can see a wrap: the long es/fr forms (the public table's own words) do NOT fit the same track", async () => {
    const withRatio = draw(slide([{ rank: "1", name: "West", ...played, pointRatio: "1.50" }]));
    const ratioTrack = tracks(varOf(withRatio, "--tvc-cols")).at(-1)!.cqw;
    for (const locale of ["es", "fr"] as const) {
      const long = t(await getDictionary(locale, "public"), "table.abbr.pointRatio");
      expect(long.startsWith("table."), `${locale} resolves the key`).toBe(false);
      expect(long, "the screen's label is the shorter one").not.toBe(channelWords(locale).pointRatio);
      expect(fitsAt(long, ratioTrack), `${locale} "${long}" needs more than the track`).toBe(false);
    }
  });

  it("the header of each tie-break column fits its track in every locale (the engine's keys, the public dictionary's words)", async () => {
    const trackCqw = tracks(
      varOf(draw(slide([{ rank: "1", name: "West", ...played, tiebreaks: ["7.5"] }], { tiebreakColumns: [{ key: "a", header: "Buchholz" }] })), "--tvc-cols-wide"),
    ).at(-1)!.cqw;
    const words: { locale: string; key: string; abbr: string }[] = [];
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const dict = await getDictionary(locale, "public");
      for (const d of DERIVED_METRICS.filter((x) => ["buchholz_cut1", "buchholz", "opp_diff"].includes(x.key))) {
        const { abbr } = columnHeader({ key: d.key, label: d.label }, (k) => t(dict, k));
        expect(abbr.startsWith("table."), `${locale} ${d.key} resolves`).toBe(false);
        words.push({ locale, key: d.key, abbr });
      }
    }
    expect(words, "3 keys x 4 locales").toHaveLength(12);
    const wider = words.filter((w) => !fitsAt(w.abbr, trackCqw)).map((w) => `${w.locale} ${w.key} "${w.abbr}"`);
    expect(wider).toEqual([]);
    // The probe can say no: the widest label takes most of its track, so the track is not slack for nothing.
    const widest = Math.max(...words.map((w) => textWidth(HEADER_FACE, w.abbr, headPx)));
    expect(widest, "the widest header").toBeGreaterThan(px(trackCqw) * 0.5);
  });

  it("the ratio's track holds the widest realistic cell with air to spare; a count's track could not", () => {
    const html = draw(slide([{ rank: "1", name: "West", ...played, pointRatio: "1.50" }]));
    const grid = tracks(varOf(html, "--tvc-cols"));
    const numberPx = NUM_FONT * (STAGE_PX / 100);
    // "1000.00" is a thousand points won to one lost, formatted by the engine's own ratio text.
    const widest = textWidth(NUMBER_FACE, ratioText(1000, 1, 2), numberPx);
    const air = px(COLUMN_GAP / 2);
    expect(px(grid.at(-1)!.cqw), `track for a ${widest.toFixed(1)}px cell + ${air}px`).toBeGreaterThanOrEqual(widest + air);
    expect(px(grid[2]!.cqw), "a P/W/D/L track").toBeLessThan(widest + air);
  });

  it("the tie-break track holds the widest realistic cell with air to spare: 1000.5 (a thousand-point Buchholz), a four-digit negative Opp diff, and the half spelling", () => {
    const html = draw(slide([{ rank: "1", name: "West", ...played, tiebreaks: ["7.5", "6"] }], { tiebreakColumns: [{ key: "a", header: "Buchholz" }, { key: "b", header: "Opp diff" }] }));
    const [first, second] = tracks(varOf(html, "--tvc-cols-wide")).slice(-2);
    const numberPx = NUM_FONT * (STAGE_PX / 100);
    const air = px(COLUMN_GAP / 2);
    let checked = 0;
    for (const value of [pointsText(1000.5, "whole"), pointsText(-1000, "whole"), pointsText(1000.5, "half")]) {
      for (const tr of [first!, second!]) {
        expect(px(tr.cqw), value).toBeGreaterThanOrEqual(textWidth(NUMBER_FACE, value, numberPx) + air);
        checked++;
      }
    }
    expect(checked).toBe(6);
  });
});

// ---- a 43-character name on every realistic shape, at 1920 ---------------------------------------------------------------------------
describe("at 1920 the 43-character name: whole on one line with no tie-breaks; with the two tie-breaks, on the smaller shapes, and cut (never wrapped) on the widest", () => {
  const LONG43 = "Northern Harbour Rovers Football Club U18 A";

  it("the estimate the sheet sizes a name by is never under the real width, so a name sized to its room is not cut", () => {
    expect(LONG43.length).toBe(43);
    expect(nameEm(LONG43)).toBeGreaterThanOrEqual(textWidth(NAME_FACE, LONG43, 1));
  });

  /** One table shape's room for the entrant at 1920, read off the markup: `--tvc-room` below 96rem, `--tvc-room-wide` from it (1920 is wide). */
  function roomAt1920(columns: StandingsSlideColumn[], ratio: boolean, tiebreaks: boolean): number {
    const html = draw(
      slide(
        [{ rank: "1", name: LONG43, results: columns.map(() => "3"), points: "9", ...(ratio ? { pointRatio: "1.50" } : {}), ...(tiebreaks ? { tiebreaks: ["7.5", "6"] } : {}) }],
        { columns, ...(tiebreaks ? { tiebreakColumns: [{ key: "a", header: "Buchholz Cut-1" }, { key: "b", header: "Buchholz" }] } : {}) },
      ),
    );
    return px(cqw(varOf(html, "--tvc-room-wide"), "room"));
  }
  const SHAPES = [3, 4, 5, 6].flatMap((results) =>
    [false, true].map((ratio) => ({ columns: (["played", "won", "otw", "otl", "drawn", "lost"] as const).slice(0, results).map((key) => ({ key, compact: true })) as StandingsSlideColumn[], ratio })),
  );
  const needAtFloor = () => textWidth(NAME_FACE, LONG43, NAME_FLOOR * (STAGE_PX / 100));

  it("a table with no tie-break columns holds the name at its smallest size on one line, on every shape the builder makes (3 to 6 counts, with and without the ratio)", () => {
    let checked = 0;
    for (const { columns, ratio } of SHAPES) {
      expect(roomAt1920(columns, ratio, false), `${columns.length} counts${ratio ? " + ratio" : ""}: ${LONG43} needs ${needAtFloor().toFixed(0)}px`).toBeGreaterThanOrEqual(needAtFloor());
      checked++;
    }
    expect(checked, "(counts x ratio) shapes").toBe(8);
  });

  it("with the two tie-breaks the table is wider than the name's room; the smallest shape still holds it, and where it does not the name is CUT on its one line, never wrapped", () => {
    // Positive half: three counts and no ratio keeps the room for the whole name, tie-breaks and all.
    const small = SHAPES[0]!;
    expect(roomAt1920(small.columns, small.ratio, true), "3 counts, two tie-breaks").toBeGreaterThanOrEqual(needAtFloor());
    // The probe can see a short room: the widest shape leaves less than the name needs, so it is a real comparison.
    const widest = SHAPES.at(-1)!;
    expect(roomAt1920(widest.columns, widest.ratio, true), "6 counts + ratio, two tie-breaks").toBeLessThan(needAtFloor());
    // Where the room is short the sheet cuts the name on its own line: the part is nowrap, clipped and ellipsised.
    const part = rule(".tvc .tvc-name .tv-name-part");
    expect({ whiteSpace: part["white-space"], overflow: part.overflow, textOverflow: part["text-overflow"] }).toEqual({ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" });
    // And the scene hands the sheet the name's own width estimate, so the size it picks is the one the room allows down to the floor.
    const html = draw(slide([{ rank: "1", name: LONG43, ...played }]));
    expect(/--tv-name-em:([\d.]+)/.exec(html)?.[1], "the name's estimate rides on the name").toBe(String(nameEm(LONG43)));
  });
});

// ---- which columns the builder's tables carry, drawn by the scene --------------------------------------------------------------------
describe("the scene prints the builder's columns in the public table's own order", () => {
  const NAMES = ["Ash", "Birch", "Cedar"];
  const decided = NAMES.map((n, i) => ({ entrantId: n, played: 2, won: 2 - i, drawn: 0, lost: i, points: 6 - 3 * i, rank: i + 1, metrics: {} }));
  /** Birch drew Cedar: the state a football league stores once a match ends level. */
  const withDraw = [
    { entrantId: "Ash", played: 2, won: 2, drawn: 0, lost: 0, points: 6, rank: 1, metrics: {} },
    { entrantId: "Birch", played: 2, won: 0, drawn: 1, lost: 1, points: 1, rank: 2, metrics: {} },
    { entrantId: "Cedar", played: 2, won: 0, drawn: 1, lost: 1, points: 1, rank: 3, metrics: {} },
  ];
  async function slideFor(sport: string, variant: string, rows: readonly (typeof decided)[number][] = decided, kind = "league"): Promise<StandingsSlide> {
    const m = builtinModules.find((x) => x.key === sport);
    if (m === undefined) throw new Error(`premise: ${sport} ships`);
    const slides = await buildPublicDivisionSlides({
      division: { id: "d1", name: "Open", sport_key: m.key, module_version: m.version },
      stages: [{ id: "sl", kind, name: "League", table_rules: unpinnedRulesDoc({ module: m, kind: kind as "league", divisionConfig: m.variants[variant] }) }],
      pools: [],
      fixtures: [],
      standings: [{ stage_id: "sl", pool_id: null, rows: [...rows] }],
      entrants: NAMES.map((n) => ({ id: n, display_name: n })),
    });
    const found = slides.find((x): x is StandingsSlide => x.kind === "standings");
    if (found === undefined) throw new Error(`premise: ${sport}: the builder made a standings slide`);
    return found;
  }

  it("an IIHF table prints P, W, OTW, OTL, L and Pts (RBG 3.4: no D), each row the builder's cells in that order", async () => {
    const ids = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;
    const names: Record<string, string> = { h1: "Ash", h2: "Birch", h3: "Cedar", h4: "Dogwood", h5: "Elm", h6: "Fir" };
    const table = iihfLeague(ids);
    const slides = await buildPublicDivisionSlides({
      division: { id: "d1", name: "Open" },
      stages: [{ id: "sl", kind: "league", name: "League", table_rules: table.doc }],
      pools: [],
      fixtures: [],
      standings: [{ stage_id: "sl", pool_id: null, rows: table.rows }],
      entrants: table.rows.map((r) => ({ id: r.entrantId, display_name: names[r.entrantId]! })),
    });
    const built = slides.find((x): x is StandingsSlide => x.kind === "standings")!;
    const html = draw(built);
    expect(headerOf(html).map((h) => h.text)).toEqual(["#", WORDS.entrant, WORDS.played, WORDS.won, WORDS.otw, WORDS.otl, WORDS.lost, WORDS.points]);
    const rows = rowsOf(html);
    expect(rows).toHaveLength(6);
    // RBG 3.4: Ash 5 played, 1 regulation win, 2 OT/GWS wins, 2 OT/GWS losses, no regulation loss, 9 points.
    expect(rows.find((r) => r[1]!.text === "Ash")!.map((c) => c.text)).toEqual(["1", "Ash", "5", "1", "2", "2", "0", "9"]);
    for (const row of rows) {
      const r = built.rows.find((x) => x.name === row[1]!.text)!;
      expect(row.slice(2).map((c) => c.text), r.name).toEqual([...r.results, r.points]);
    }
  });

  it("D is printed exactly as the public table prints it: never for set sports and IIHF, for football once a draw is on the table", async () => {
    const labels = WORDS;
    const cases = [
      { sport: "badminton", variant: "bwf", rows: decided, want: [labels.played, labels.won, labels.lost] },
      { sport: "volleyball", variant: Object.keys(builtinModules.find((m) => m.key === "volleyball")!.variants)[0]!, rows: decided, want: [labels.played, labels.won, labels.lost] },
      { sport: "icehockey", variant: "iihf", rows: decided, want: [labels.played, labels.won, labels.otw, labels.otl, labels.lost] },
      { sport: "football", variant: "11-a-side", rows: decided, want: [labels.played, labels.won, labels.lost] },
      { sport: "football", variant: "11-a-side", rows: withDraw, want: [labels.played, labels.won, labels.drawn, labels.lost] },
    ];
    let checked = 0;
    for (const c of cases) {
      const built = await slideFor(c.sport, c.variant, c.rows);
      const html = draw(built);
      // A division whose order ranks on point_ratio (FIVB's volleyball) carries the ratio track after Pts.
      const ratio = built.rows.some((r) => r.pointRatio !== undefined);
      if (c.sport === "volleyball") expect(ratio, "premise: volleyball's table carries its Pts ratio").toBe(true);
      expect(headerOf(html).map((h) => h.text), `${c.sport}: the header`).toEqual(["#", labels.entrant, ...c.want, labels.points, ...(ratio ? [labels.pointRatio] : [])]);
      const rows = rowsOf(html);
      expect(rows, `${c.sport}: a row per entrant`).toHaveLength(NAMES.length);
      for (const r of rows) expect(r.length, `${c.sport}: a cell under every header`).toBe(headerOf(html).length);
      expect(headerOf(html).some((h) => h.text === labels.drawn), `${c.sport}: D exactly when a row holds a draw`).toBe(c.rows.some((r) => r.drawn > 0));
      checked++;
    }
    expect(checked).toBe(5);
  });

  it("through the real builder: every sport's and declared cfg's Swiss table is drawn with its tie-break headers and cells, in order (registry sweep, counted)", async () => {
    let drawn = 0;
    let withTiebreaks = 0;
    const shapes = new Set<string>();
    for (const m of builtinModules) {
      for (const { cfg } of declaredCfgs(m)) {
        const rows = ["a", "b", "c"].map((id, i) => ({
          entrantId: id,
          played: 3,
          won: 3 - i,
          drawn: 0,
          lost: i,
          points: 9 - 3 * i,
          rank: i + 1,
          metrics: { points_won: 63 - 7 * i, points_lost: 42, sets_won: 6 - i, sets_lost: 1 + i, buchholz: 7.5 - 1.5 * i, buchholz_cut1: 6 - i, opp_diff: 3 - 2 * i },
        }));
        const slides = await buildPublicDivisionSlides({
          division: { id: "d1", name: "Open", sport_key: m.key, module_version: m.version },
          stages: [{ id: "sw", kind: "swiss", name: "Swiss", table_rules: unpinnedRulesDoc({ module: m, kind: "swiss", divisionConfig: cfg }) }],
          pools: [],
          fixtures: [],
          standings: [{ stage_id: "sw", pool_id: null, rows }],
          entrants: rows.map((r) => ({ id: r.entrantId, display_name: `Team ${r.entrantId}` })),
        });
        const built = slides.find((x): x is StandingsSlide => x.kind === "standings");
        if (built === undefined) throw new Error(`premise: ${m.key}: the builder made a standings slide`);
        const html = draw(built);
        const columns = built.tiebreakColumns ?? [];
        expect(columns.length, `${m.key}: a Swiss slide carries its two`).toBe(2);
        expect(headerOf(html).slice(-columns.length).map((h) => h.text), `${m.key}: the header`).toEqual(columns.map((c) => c.header));
        const bodies = rowsOf(html);
        bodies.forEach((cells, i) => expect(cells.slice(-columns.length).map((c) => c.text), `${m.key}: row ${i}`).toEqual(built.rows[i]!.tiebreaks));
        expect(bodies, `${m.key}: a row per entrant`).toHaveLength(rows.length);
        shapes.add(`${built.columns.length}/${built.columns.filter((c) => c.compact).length}${built.rows.some((r) => r.pointRatio !== undefined) ? "+ratio" : ""}`);
        drawn++;
        withTiebreaks += columns.length;
      }
    }
    const sports = builtinModules.length;
    expect(sports, "sports in the registry").toBe(11);
    expect(drawn, "(sport, cfg) Swiss slides drawn").toBeGreaterThan(sports);
    expect(withTiebreaks, "tie-break columns drawn").toBe(drawn * 2);
    expect(shapes.size, `anti-vacuity: the registry makes more than one table shape (${[...shapes].sort().join(", ")})`).toBeGreaterThan(2);
  });
});
