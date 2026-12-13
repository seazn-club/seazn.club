// The scoreboard on the channel (hall TV slideshow, Task 8): a score is drawn as a TV scoreboard, one line per side, the match
// figure, then a column per set or game aligned between the two lines, never a score string. Ported from the old board's
// `slideshow-scoreboard` suite: the cells are the SAME shared component (`v2/slideshow-score.tsx`) and the two scenes that draw
// them are `ResultsScene` (a headline and the four before it) and `BracketScene` (a node a match). `apps/web` vitest has no
// layout, so this holds what the markup gives the browser: which cell sits in which grid column, what is bold, how a name is sized
// and where a bracket spends its width. What Chrome then draws is the renders'. 1920x1080 only (owner, 2026-12-12).
// Applies to another sport: the cells are sport-free (a sport only decides which columns a score has); the shapes below are a set
// sport's, a sport with no sets (football's shoot-out figure) and a cricket super over.
import { openFace, textWidth } from "@/components/public-site/__tests__/font-advance";
import { nameEm } from "@/components/kiosk/name-width";
import type { SlideColumn, SlideScore } from "@/lib/slide-score";
import { channelWords } from "@/server/slideshow-labels";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BracketScene } from "../bracket-scene";
import { bracketTurns } from "../bracket-turns";
import { ResultsScene } from "../results-scene";
import type { BracketSlide, FixtureSlideItem, FixturesSlide } from "../types";
import { bracketSlide } from "./_bracket";
import { attr, elements, pct, styleOf, text } from "./_markup";

const WORDS = channelWords("en");
const results = (...items: FixtureSlideItem[]): string =>
  renderToStaticMarkup(createElement(ResultsScene, { slide: { kind: "fixtures", key: "results", scene: "results", division: "Open", title: "Latest results", items } satisfies FixturesSlide, words: WORDS }));

const col = (home: string, away: string, won: 0 | 1 | null, kind: SlideColumn["kind"] = "set", tb?: [0 | 1, string]): SlideColumn => {
  const cells: SlideColumn["cells"] = [{ value: home }, { value: away }];
  if (tb !== undefined) cells[tb[0]].tiebreak = tb[1];
  return { kind, cells, won };
};
/** Five sets: 6-3 4-6 7-6(5) 2-6 7-6(9). */
const FIVE: SlideScore = {
  kind: "board",
  figures: [{ main: "3" }, { main: "2" }],
  columns: [col("6", "3", 0), col("4", "6", 1), col("7", "6", 0, "set", [1, "5"]), col("2", "6", 1), col("7", "6", 0, "set", [1, "9"])],
};
const LIVE: SlideScore = { kind: "board", figures: [{ main: "0" }, { main: "0" }], columns: [col("5", "2", null, "current"), col("15", "0", null, "points")] };
const FOOTBALL: SlideScore = { kind: "board", figures: [{ main: "2", note: "(4p)" }, { main: "2", note: "(3p)" }], columns: [] };
const SUPER_OVER: SlideScore = { kind: "board", figures: [{ main: "49/3", note: "(5)" }, { main: "49/4", note: "(5)" }], columns: [{ ...col("6", "4", 0, "decider"), label: "SO" }] };
const OVERTIME: SlideScore = { kind: "board", figures: [{ main: "3" }, { main: "2" }], columns: [], tag: "OT" };

const item = (home: string, away: string, score: SlideScore | null, over: Partial<FixtureSlideItem> = {}): FixtureSlideItem => ({
  home,
  away,
  homeLogo: null,
  awayLogo: null,
  score,
  status: "decided",
  round: 1,
  ...over,
});

// ---- reading the markup ------------------------------------------------------------------------------------------------------

interface Cell {
  testid: string;
  side: number;
  column: number;
  row: number;
  kind: string | undefined;
  cls: string;
  text: string;
  html: string;
}
/** Every figure and set cell, with the grid column and row its own style places it in. */
function cellsOf(html: string): Cell[] {
  return ["slide-figure", "slide-set"].flatMap((testid) =>
    elements(html, testid).map((el) => ({
      testid,
      side: Number(attr(el, "data-line")),
      column: Number(/^(\d+)/.exec(styleOf(el, "grid-column") ?? "")?.[1]),
      row: Number(/^(\d+)/.exec(styleOf(el, "grid-row") ?? "")?.[1]),
      kind: attr(el, "data-kind"),
      cls: attr(el, "class") ?? "",
      html: el.replace(/^<[^>]*>/, "").replace(/<\/span>$/, ""),
      text: text(el.replace(/<sup[^>]*>([^<]*)<\/sup>/g, "^$1")),
    })),
  );
}
const line = (cells: Cell[], side: number) => cells.filter((c) => c.side === side).sort((a, b) => a.column - b.column);
const bold = (c: Cell) => /\bfont-bold\b/.test(c.cls);
/** The score grid's template of every result drawn, headline first. */
const templatesOf = (html: string) => [...html.matchAll(/class="tvc-score" style="[^"]*?grid-template-columns:([^;"]*)/g)].map((m) => m[1]!);

describe("the results scene draws a TV scoreboard", () => {
  it("one line per side: the figure, then a column per set, aligned between the two lines, the tie-break a superscript", () => {
    const html = results(item("Kai Brandt", "Noor Haddad", FIVE, { winner: 0 }));
    const cells = cellsOf(html);
    expect(cells.length, "anti-vacuity: 2 figures + 2 x 5 sets").toBe(12);
    const [home, away] = [line(cells, 0), line(cells, 1)];
    expect(home.map((c) => c.text)).toEqual(["3", "6", "4", "7", "2", "7"]);
    expect(away.map((c) => c.text)).toEqual(["2", "3", "6", "6^5", "6", "6^9"]);
    expect(home.map((c) => c.column)).toEqual(away.map((c) => c.column));
    expect(new Set(home.map((c) => c.column)).size, "each in its own column").toBe(6);
    expect(home.every((c) => c.row === 1) && away.every((c) => c.row === 2), "home above away").toBe(true);
    expect(html, "never the headline string").not.toContain("6-3");
    expect(html).not.toContain("—");
  });

  it("the winner is bold: the match's winner by name and figure, each set's winner by its games", () => {
    const html = results(item("Kai Brandt", "Noor Haddad", FIVE, { winner: 0 }));
    expect(elements(html, "tvc-side-name").map((e) => attr(e, "data-won"))).toEqual(["true", undefined]);
    const cells = cellsOf(html);
    expect(line(cells, 0).map(bold)).toEqual([true, true, false, true, false, true]);
    expect(line(cells, 1).map(bold)).toEqual([false, false, true, false, true, false]);
  });

  it("a live match: the set in play and the game's points are marked apart from finished sets, and from each other", () => {
    const html = results(item("Kalb / Ruiz", "Vandenberghe", LIVE, { status: "in_play" }));
    const [games, points] = line(cellsOf(html), 0).slice(1);
    expect([games!.kind, games!.text, points!.kind, points!.text]).toEqual(["current", "5", "points", "15"]);
    expect(games!.cls).toMatch(/text-emerald-300/);
    expect(points!.cls).toMatch(/bg-emerald-400\/15/);
    expect(games!.cls).not.toMatch(/bg-emerald/);
  });

  it("a sport with no sets draws its figures alone, the bracket of the line small", () => {
    const cells = cellsOf(results(item("Ajax", "Boca", FOOTBALL, { winner: 0 })));
    expect(cells.map((c) => c.testid)).toEqual(["slide-figure", "slide-figure"]);
    expect(line(cells, 0).map((c) => c.text)).toEqual(["2 (4p)"]);
    expect(cells[0]!.html).toMatch(/<span class="[^"]*text-\[0\.55em\][^"]*">\(4p\)<\/span>/);
  });

  // Seen on the 1920 board: a walkover's figure, with no sets and so no rule, stood a third of a figure right of the others.
  it("a figure with no sets beside it takes the same inset as one with a rule, and draws no rule", () => {
    const html = results(item("A", "B", FIVE), item("C", "D", FOOTBALL));
    const figures = cellsOf(html).filter((c) => c.testid === "slide-figure");
    expect(figures.length, "premise: two figures a row").toBe(4);
    for (const c of figures) expect(c.cls.split(" "), "inset").toEqual(expect.arrayContaining(["border-r", "pr-[0.3em]"]));
    expect(figures.map((c) => c.cls.includes("border-transparent"))).toEqual([false, false, true, true]);
  });

  it("columns line up down the list: every row has as many set tracks as the longest match beside the headline", () => {
    const html = results(item("N", "M", FIVE), item("A", "B", FIVE), item("C", "D", LIVE, { status: "in_play" }), item("E", "F", FOOTBALL));
    const [, ...listed] = templatesOf(html);
    expect(listed.length, "anti-vacuity: three listed rows").toBe(3);
    expect(new Set(listed).size, "one template for the list").toBe(1);
    expect(listed[0]).toContain("repeat(5,");
    // Positive pair: a list with no set sport has no set tracks (and never an invalid repeat(0, ...)).
    expect(results(item("N", "M", FOOTBALL), item("E", "F", FOOTBALL))).not.toContain("repeat(");
  });

  it("empty case: a match with no score says how it stands in words once, a double walkover its tag, and neither draws a figure", () => {
    const html = results(item("A", "B", null, { status: "scheduled" }), item("C", "D", null, { status: "forfeited", tag: "2× w/o" }), item("E", "F", null, { status: "decided" }));
    expect(cellsOf(html)).toEqual([]);
    expect(html.split(`>${WORDS.status.scheduled}<`).length - 1).toBe(1);
    expect(html.split(">2× w/o<").length - 1).toBe(1);
    expect(html.split(`>${WORDS.status.decided}<`).length - 1).toBe(1);
  });

  it("a score with nothing structured is kept as text that wraps inside its own box, never a single running line", () => {
    const summary = "1 - 0 · a long summary the engine never structured for this board";
    const html = results(item("A", "B", { kind: "text", text: summary }));
    const found = new RegExp(`<span class="([^"]*)"[^>]*>${summary}</span>`).exec(html);
    expect(found, "the summary is drawn").not.toBeNull();
    expect(found![1]).toMatch(/\bline-clamp-2\b/);
    expect(found![1]).toMatch(/\bbreak-words\b/);
  });
});

describe("what decides a match outside its figures is drawn beside them", () => {
  it("a super over is a column of its own, labelled in each side's cell, and its column is wider than the same figure without a label", () => {
    const html = results(item("A", "B", SUPER_OVER, { winner: 0 }));
    const cells = cellsOf(html).filter((c) => c.testid === "slide-set");
    expect(cells.map((c) => [c.side, c.kind, c.text])).toEqual([[0, "decider", "SO 6"], [1, "decider", "SO 4"]]);
    const width = (markup: string) => Number(/repeat\(1,([\d.]+)em\)/.exec(templatesOf(markup)[0]!)![1]);
    const bare = results(item("A", "B", { ...SUPER_OVER, columns: [col("6", "4", 0, "decider")] }, { winner: 0 }));
    expect(width(html), "the label takes room of its own").toBeGreaterThan(width(bare));
  });

  it("a row's tag stands with its status, once; a row with none draws none", () => {
    const html = results(item("A", "B", FOOTBALL), item("C", "D", OVERTIME, { winner: 0 }), item("E", "F", FOOTBALL));
    expect(elements(html, "slide-tag").map(text)).toEqual(["OT"]);
    expect(results(item("A", "B", FOOTBALL), item("E", "F", FIVE)), "no tag, none drawn").not.toContain("slide-tag");
  });

  it("every bracket shape draws the tag on its node (4 shapes), and none without one", async () => {
    const SHAPES: { kind: "knockout" | "double_elim" | "stepladder" | "page_playoff"; n: number }[] = [
      { kind: "knockout", n: 4 },
      { kind: "double_elim", n: 4 },
      { kind: "page_playoff", n: 4 },
      { kind: "stepladder", n: 4 },
    ];
    const drawn = (slide: BracketSlide) => bracketTurns(slide).map((turn) => renderToStaticMarkup(createElement(BracketScene, { turn, words: WORDS }))).join("");
    let checked = 0;
    for (const { kind, n } of SHAPES) {
      const slide = await bracketSlide(kind, n);
      const open = slide.fixtures.find((f) => f.home !== null && f.away !== null);
      expect(open, `${kind}: premise: a match with both sides`).toBeDefined();
      const tagged: BracketSlide = { ...slide, fixtures: slide.fixtures.map((f) => (f.id === open!.id ? { ...f, status: "decided", score: OVERTIME } : f)) };
      expect(elements(drawn(tagged), "slide-tag").map(text), kind).toEqual(["OT"]);
      expect(drawn(slide), `${kind}: none without one`).not.toContain("slide-tag");
      checked++;
    }
    expect(checked, "4 shapes").toBe(4);
  });
});

// ---- a name shrinks to its room before it is cut (the estimate it shrinks by) --------------------------------------------------
// The sheet divides the room a name has by `nameEm(name)` and clamps the result between a floor and the design's own size, so an
// estimate that is a little over draws a little small and one that is UNDER cuts the name. The TV's face (Archivo) is a webfont no
// test can open, so the estimate is held above a plain grotesque's own width, committed in this repo (Inter Medium): a face no wider
// than the TV's at weight 700, which `nameEm` was calibrated to (`components/kiosk/name-width.ts`).
const FONTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../../assets/fonts");
const INTER = openFace(path.join(FONTS, "Inter-Medium.otf"), "Inter Medium");

describe("a long name shrinks to fit before it is cut", () => {
  const NAMES = ["Ng", "Kai Brandt", "Vandenberghe-Okonkwo / Charalambous-Whitfield", "Ananya Venkataraman / Priyanka Chattopadhyay", "Wolfeschlegelsteinhausenbergerdorff Sr.", "MMMMMMMMMMMMMMMMMMMM"];

  it("the width a name is sized from is never under a plain grotesque's own, so a name sized to it is not cut early", () => {
    let checked = 0;
    for (const name of NAMES) {
      const real = textWidth(INTER, name, 1);
      expect(nameEm(name), name).toBeGreaterThanOrEqual(real);
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(NAMES.length);
    // The estimate can say no: a name twice as long is estimated at least as wide, and the longest is the widest.
    expect(nameEm(NAMES[2]!)).toBeGreaterThan(nameEm(NAMES[0]!));
  });

  it("a headline's names carry that width, so the longer pair of two is the size both are drawn at", () => {
    const html = results(item("Ng", "Wu", FIVE), item("Vandenberghe-Okonkwo / Charalambous-Whitfield", "Ng / Wu", FIVE));
    const ems = [...html.matchAll(/--tv-name-em:([\d.]+)/g)].map((m) => Number(m[1]));
    expect(ems.length, "a width per side drawn: the headline's two and the row's two").toBe(4);
    const wider = Math.max(nameEm("Ng"), nameEm("Wu"));
    expect(ems.slice(0, 2), "the headline: one size for its two sides, from its longer name").toEqual([wider, wider]);
    const longer = nameEm("Vandenberghe-Okonkwo / Charalambous-Whitfield");
    expect(ems.slice(2, 4), "the row: its two sides, from its longer name").toEqual([longer, longer]);
    expect(longer, "premise: the two rows are sized differently").toBeGreaterThan(wider);
  });
});

// ---- a bracket spends its width where the scores and the names are -------------------------------------------------------------
// The old board widened a node for its set columns. The channel's plot is a fixed share of the stage, so the same claims read:
// a column's tiles take the room its scores and its names ask for, from what the other columns can spare, and nothing overlaps.
describe("a bracket's plot is spent where its scores and names are", () => {
  const widthsByColumn = (html: string) => {
    const byLeft = new Map<number, number[]>();
    for (const t of [...elements(html, "slide-node")]) {
      const left = pct(t, "left");
      byLeft.set(left, [...(byLeft.get(left) ?? []), pct(t, "width")]);
    }
    return [...byLeft.entries()].sort((a, b) => a[0] - b[0]).map(([left, widths]) => ({ left, width: widths[0]!, same: new Set(widths).size === 1 }));
  };
  const draw = (slide: BracketSlide) => renderToStaticMarkup(createElement(BracketScene, { turn: bracketTurns(slide)[0]!, words: WORDS }));
  const withSets = (slide: BracketSlide): BracketSlide => ({
    ...slide,
    fixtures: slide.fixtures.map((f) => (f.round_no === 1 ? { ...f, status: "decided", winner: 0 as const, score: FIVE } : f)),
  });

  it("a node with set columns is wider than the same node without them, while its names are short", async () => {
    const plain = widthsByColumn(draw(await bracketSlide("knockout", 8, {}, (i) => `Lim ${i}`)));
    const played = widthsByColumn(draw(withSets(await bracketSlide("knockout", 8, {}, (i) => `Lim ${i}`))));
    expect(plain.length, "anti-vacuity: columns drawn").toBeGreaterThan(2);
    expect(played[0]!.width, "the first round has games to draw").toBeGreaterThan(plain[0]!.width);
    expect(plain.every((c) => c.same) && played.every((c) => c.same), "a column's tiles share one width").toBe(true);
  });

  it("only the columns with scores widen: an unplayed round stays narrow, and no column overlaps the next", async () => {
    const played = widthsByColumn(draw(withSets(await bracketSlide("knockout", 8, {}, (i) => `Lim ${i}`))));
    expect(played[0]!.width, "round one holds the scores").toBeGreaterThan(played[Math.floor(played.length / 2)]!.width);
    let checked = 0;
    for (let i = 1; i < played.length; i++) {
      expect(played[i]!.left, `column ${i} starts after column ${i - 1} ends`).toBeGreaterThanOrEqual(played[i - 1]!.left + played[i - 1]!.width);
      checked++;
    }
    expect(checked).toBeGreaterThan(1);
  });

  it("a column with a long name gains the room to draw it, and the columns whose names are short give it up", async () => {
    const short = widthsByColumn(draw(await bracketSlide("knockout", 8, {}, (i) => `Lim ${i}`)));
    const long = widthsByColumn(draw(await bracketSlide("knockout", 8, {}, (i) => `Venkataraman-Chattopadhyay ${i} / Priyanka Chattopadhyay-Venkataraman`)));
    expect(long[0]!.width, "round one's names are long").toBeGreaterThan(short[0]!.width);
    // A knockout is mirrored (R1 R2 Final R2 R1): the Final's column holds no long name, so it is the one that gives the room up.
    const middle = Math.floor(short.length / 2);
    expect(long.length, "premise: the same columns").toBe(short.length);
    expect(long[middle]!.width, "the column that was not asked for more does not grow").toBeLessThan(short[middle]!.width);
    expect(long.at(-1)!.width, "the mirrored round one asks for the same room as the first").toBe(long[0]!.width);
    const total = (cols: typeof short) => cols.reduce((sum, c) => sum + c.width, 0);
    expect(total(long), "the plot is shared, never exceeded").toBeLessThanOrEqual(100);
  });
});
