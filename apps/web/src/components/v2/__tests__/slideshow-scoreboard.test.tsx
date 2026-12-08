// Owner layout A (2026-12-08): the noticeboard draws a score as a TV scoreboard — one line per side, the match figure, then one
// column per set or game, aligned between the two lines — on the fixtures slides and on every bracket shape. Never a score string.
//
// `apps/web` vitest has no layout, so this holds what the markup gives the browser: which cell sits in which grid column, what is
// bold, how a long name is sized, and that a slide which could be taller or wider than the screen is sized to it. What Chrome
// then draws is the screenshots' and the e2e's. The scores are the builder's own shapes over the engine's fold.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { Slideshow } from "@/components/v2/slideshow";
import { nameEm } from "@/components/kiosk/name-width";
import { openFace, textWidth } from "@/components/public-site/__tests__/font-advance";
import type { SlideColumn, SlideScore } from "@/lib/slide-score";
import { slideshowLabels } from "@/server/slideshow-labels";
import type { BracketSlideFixture, FixtureSlideItem, Slide } from "@/server/slideshow-data";

const board = (slide: Slide) =>
  renderToStaticMarkup(createElement(Slideshow, { competitionId: "c1", title: "Cup", slides: [slide], backHref: "/", liveHref: "/live/o/c", labels: slideshowLabels("en") }));

const col = (home: string, away: string, won: 0 | 1 | null, kind: SlideColumn["kind"] = "set", tb?: [0 | 1, string]): SlideColumn => {
  const cells: SlideColumn["cells"] = [{ value: home }, { value: away }];
  if (tb !== undefined) cells[tb[0]].tiebreak = tb[1];
  return { kind, cells, won };
};
/** The owner's five sets: 6-3 4-6 7-6(5) 2-6 7-6(9). */
const FIVE: SlideScore = {
  kind: "board",
  figures: [{ main: "3" }, { main: "2" }],
  columns: [col("6", "3", 0), col("4", "6", 1), col("7", "6", 0, "set", [1, "5"]), col("2", "6", 1), col("7", "6", 0, "set", [1, "9"])],
};
const LIVE: SlideScore = { kind: "board", figures: [{ main: "0" }, { main: "0" }], columns: [col("5", "2", null, "current"), col("15", "0", null, "points")] };
const FOOTBALL: SlideScore = { kind: "board", figures: [{ main: "2", note: "(4p)" }, { main: "2", note: "(3p)" }], columns: [] };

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
const fixtures = (...items: FixtureSlideItem[]): Slide => ({ kind: "fixtures", division: "Open", title: "Latest results", items });

// ---- reading the markup -----------------------------------------------------

type Cell = { testid: string; side: number; column: number; row: number; kind: string; cls: string; text: string; html: string };
/** Every figure and set cell, with the grid column and row its own style places it in. */
function cellsOf(html: string): Cell[] {
  const out: Cell[] = [];
  for (const m of html.matchAll(/<span ([^>]*data-testid="slide-(figure|set)"[^>]*)>((?:(?!<span [^>]*data-testid=).)*?)<\/span>(?=<span|<\/div>|<\/li>)/g)) {
    const attrs = m[1]!;
    const attr = (name: string) => new RegExp(`${name}="([^"]*)"`).exec(attrs)?.[1] ?? "";
    const style = attr("style");
    out.push({
      testid: `slide-${m[2]}`,
      side: Number(attr("data-line")),
      column: Number(/grid-column:(\d+)/.exec(style)?.[1]),
      row: Number(/grid-row:(\d+)/.exec(style)?.[1]),
      kind: attr("data-kind"),
      cls: attr("class"),
      html: m[3]!,
      text: m[3]!.replace(/<sup[^>]*>([^<]*)<\/sup>/g, "^$1").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    });
  }
  return out;
}
const line = (cells: Cell[], side: number) => cells.filter((c) => c.side === side).sort((a, b) => a.column - b.column);
const texts = (cells: Cell[]) => cells.map((c) => c.text);
/** The element wrapping exactly `name`. */
const nameSpan = (html: string, name: string): { cls: string; style: string } => {
  const m = new RegExp(`<span class="([^"]*)"([^>]*)>${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</span>`).exec(html);
  if (!m) throw new Error(`no element wrapping "${name}"`);
  return { cls: m[1]!, style: /style="([^"]*)"/.exec(m[2]!)?.[1] ?? "" };
};

describe("the fixtures slide draws a TV scoreboard", () => {
  it("one line per side: the figure, then a column per set, aligned between the two lines, the tie-break a superscript", () => {
    const html = board(fixtures(item("Kai Brandt", "Noor Haddad", FIVE, { winner: 0 })));
    const cells = cellsOf(html);
    expect(cells.length, "anti-vacuity: 2 figures + 2 × 5 sets").toBe(12);
    const [home, away] = [line(cells, 0), line(cells, 1)];
    expect(texts(home)).toEqual(["3", "6", "4", "7", "2", "7"]);
    expect(texts(away)).toEqual(["2", "3", "6", "6^5", "6", "6^9"]);
    expect(home.map((c) => c.column)).toEqual(away.map((c) => c.column));
    expect(new Set(home.map((c) => c.column)).size, "each in its own column").toBe(6);
    expect(home.every((c) => c.row === 1) && away.every((c) => c.row === 2), "home above away").toBe(true);
    expect(html, "never the headline string").not.toContain("6–3");
    expect(html).not.toContain("—");
  });

  it("the winner is bold: the match's winner by name and figure, each set's winner by its games", () => {
    const html = board(fixtures(item("Kai Brandt", "Noor Haddad", FIVE, { winner: 0 })));
    expect(nameSpan(html, "Kai Brandt").cls).toMatch(/\bfont-bold\b/);
    expect(nameSpan(html, "Noor Haddad").cls).not.toMatch(/\bfont-bold\b/);
    const cells = cellsOf(html);
    expect(line(cells, 0).map((c) => /\bfont-bold\b/.test(c.cls))).toEqual([true, true, false, true, false, true]);
    expect(line(cells, 1).map((c) => /\bfont-bold\b/.test(c.cls))).toEqual([false, false, true, false, true, false]);
  });

  it("a live match: the set in play and the game's points are marked apart from finished sets, and from each other", () => {
    const html = board(fixtures(item("Kalb / Ruiz", "Vandenberghe", LIVE, { status: "in_play" })));
    const [games, points] = line(cellsOf(html), 0).slice(1);
    expect([games!.kind, games!.text, points!.kind, points!.text]).toEqual(["current", "5", "points", "15"]);
    expect(games!.cls).toMatch(/text-emerald-300/);
    expect(points!.cls).toMatch(/bg-emerald-400\/15/);
    expect(games!.cls).not.toMatch(/bg-emerald/);
    expect(html).toContain(slideshowLabels("en").live);
  });

  it("a sport with no sets draws its figures alone, the bracket of the line small", () => {
    const cells = cellsOf(board(fixtures(item("Ajax", "Boca", FOOTBALL, { winner: 0 }))));
    expect(cells.map((c) => c.testid)).toEqual(["slide-figure", "slide-figure"]);
    expect(texts(line(cells, 0))).toEqual(["2 (4p)"]);
    expect(cells[0]!.html).toMatch(/<span class="[^"]*text-\[0\.55em\][^"]*">\(4p\)<\/span>/);
  });

  // Seen on the 1920 board: a walkover's figure, with no sets and so no rule, stood a third of a figure right of the others.
  it("a figure with no sets beside it takes the same inset as one with a rule, and draws no rule", () => {
    const html = board(fixtures(item("A", "B", FIVE), item("C", "D", FOOTBALL)));
    const figures = [...html.matchAll(/data-testid="slide-figure"[^>]*class="([^"]*)"/g)].map((m) => m[1]!.split(" "));
    expect(figures.length, "premise: two figures a row").toBe(4);
    for (const cls of figures) expect(cls, "inset").toEqual(expect.arrayContaining(["border-r", "pr-[0.3em]"]));
    expect(figures.map((cls) => cls.includes("border-transparent"))).toEqual([false, false, true, true]);
  });

  it("columns line up down the slide: every row has as many set tracks as the longest match on it", () => {
    const html = board(fixtures(item("A", "B", FIVE), item("C", "D", LIVE, { status: "in_play" }), item("E", "F", FOOTBALL)));
    const templates = [...html.matchAll(/<li[^>]*style="[^"]*grid-template-columns:([^;"]*)/g)].map((m) => m[1]!);
    expect(templates.length).toBe(3);
    expect(new Set(templates).size, "one template for the slide").toBe(1);
    expect(templates[0]).toContain("repeat(5,");
    // Positive pair: a slide with no set sport has no set tracks (and never an invalid repeat(0, …)).
    const plain = board(fixtures(item("E", "F", FOOTBALL)));
    expect(plain).not.toContain("repeat(");
  });

  it("empty case: an unplayed match says vs once, a double walkover its tag, and neither draws a figure", () => {
    const html = board(fixtures(item("A", "B", null, { status: "scheduled" }), item("C", "D", null, { status: "forfeited", tag: "2× w/o" })));
    expect(cellsOf(html)).toEqual([]);
    expect(html.split(`>${slideshowLabels("en").vs}<`).length - 1).toBe(1);
    expect(html.split(">2× w/o<").length - 1).toBe(1);
  });

  it("a score with nothing structured is kept as text that wraps inside its own box, never a single running line", () => {
    const text = "1 — 0 · a long summary the engine never structured for this board";
    const html = board(fixtures(item("A", "B", { kind: "text", text })));
    const found = nameSpan(html, text);
    expect(found.cls).toMatch(/\bline-clamp-2\b/);
    expect(found.cls).toMatch(/\bbreak-words\b/);
    const template = /<li[^>]*style="[^"]*grid-template-columns:([^;"]*)/.exec(html)![1]!;
    expect(Number(/minmax\(0,1fr\) ([\d.]+)em/.exec(template)![1]), "the score box is capped").toBeLessThanOrEqual(10);
  });
});

const bf = (id: string, round_no: number, seq_in_round: number, over: Partial<BracketSlideFixture> = {}): BracketSlideFixture => ({
  id,
  round_no,
  seq_in_round,
  home: "Kai Brandt",
  away: "Noor Haddad",
  home_slot_label: null,
  away_slot_label: null,
  score: null,
  status: "scheduled",
  ...over,
});
const done = { status: "decided", score: FIVE, winner: 0 as const };
const SHAPES: [string, BracketSlideFixture[]][] = [
  ["knockout", [bf("s1", 0, 1, done), bf("s2", 0, 2), bf("f", 1, 1), bf("tp", 1, 2)]],
  ["double_elim", [bf("w1", 0, 1, done), bf("w2", 0, 2), bf("wf", 1, 1), bf("l1", 4, 1), bf("l2", 5, 1), bf("gf", 8, 1), bf("gr", 9, 1)]],
  ["page_playoff", [bf("q1", 0, 1, done), bf("el", 0, 2), bf("q2", 1, 1), bf("fin", 2, 1)]],
  ["stepladder", [bf("r1", 0, 1, done), bf("r2", 1, 1), bf("r3", 2, 1)]],
];

// ---- what decides a match outside its figures -------------------------------

const SUPER_OVER: SlideScore = { kind: "board", figures: [{ main: "49/3", note: "(5)" }, { main: "49/4", note: "(5)" }], columns: [{ ...col("6", "4", 0, "decider"), label: "SO" }] };
const OVERTIME: SlideScore = { kind: "board", figures: [{ main: "3" }, { main: "2" }], columns: [], tag: "OT" };

describe("what decides a match outside its figures is drawn beside them", () => {
  it("a super over is a column of its own, labelled in each side's cell", () => {
    const html = board(fixtures(item("A", "B", SUPER_OVER, { winner: 0 })));
    const cells = cellsOf(html).filter((c) => c.testid === "slide-set");
    expect(cells.map((c) => [c.side, c.kind, c.text])).toEqual([[0, "decider", "SO 6"], [1, "decider", "SO 4"]]);
    const template = /<li[^>]*style="[^"]*grid-template-columns:([^;"]*)/.exec(html)![1]!;
    const width = Number(/repeat\(1,([\d.]+)em\)/.exec(template)![1]);
    // The label takes room of its own: wider than the same figure without one.
    const bare = /repeat\(1,([\d.]+)em\)/.exec(board(fixtures(item("A", "B", { ...SUPER_OVER, columns: [col("6", "4", 0, "decider")] }))))![1];
    expect(width).toBeGreaterThan(Number(bare));
  });

  it("a row's tag stands with its status, once; a row with none draws none", () => {
    const html = board(fixtures(item("A", "B", OVERTIME, { winner: 0 }), item("C", "D", FOOTBALL)));
    expect([...html.matchAll(/data-testid="slide-tag"[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual(["OT"]);
  });

  it("every bracket shape draws the tag on its node (4 shapes), and none without one", () => {
    let checked = 0;
    for (const [stageKind, list] of SHAPES) {
      const tagged = list.map((f) => (f.score === null ? f : { ...f, score: OVERTIME }));
      const html = board({ kind: "bracket", division: "Open", title: "Cup", stageKind: stageKind as "knockout", fixtures: tagged });
      expect([...html.matchAll(/data-testid="slide-tag"[^>]*>([^<]*)</g)].map((m) => m[1]), stageKind).toEqual(["OT"]);
      expect(board({ kind: "bracket", division: "Open", title: "Cup", stageKind: stageKind as "knockout", fixtures: list }), stageKind).not.toContain("slide-tag");
      checked++;
    }
    expect(checked).toBe(4);
  });
});

describe("a long name shrinks to fit before it is cut", () => {
  const NAMES = [
    "Kai Brandt",
    "Vandenberghe-Okonkwo / Featherstonehaugh",
    "Northern Harbour Rovers Football Club U18 A",
    "Winner of Semi-finals, match 1",
    "WWWWWWWWWWWW",
    "RIVER PLATE ATHLETIC",
    "José Ångström & Łukasz Wójcik",
  ];

  it("the name is sized from its width in em, down to a floor, and only then cut", () => {
    const long = NAMES[1]!;
    const found = nameSpan(board(fixtures(item(long, "B", FIVE))), long);
    expect(found.cls).toMatch(/\btruncate\b/);
    expect(found.style).toMatch(/font-size:clamp\(0\.\d+em, ?calc\(100cqi \/ var\(--ss-name-em\)\), ?1em\)/);
    const em = Number(/--ss-name-em:([\d.]+)/.exec(found.style)![1]);
    expect(em).toBeGreaterThan(nameEm(long) * 0.6);
    expect(em).toBeLessThan(nameEm(long));
  });

  it("the width it is sized from is never under the display face's own (a name sized too big would be cut early)", () => {
    const face = openFace(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../../assets/fonts/BarlowCondensed-Bold.ttf"), "Barlow Condensed Bold");
    let checked = 0;
    for (const name of NAMES) {
      const found = nameSpan(board(fixtures(item(name, "B", FIVE))), name.replace(/&/g, "&amp;"));
      const em = Number(/--ss-name-em:([\d.]+)/.exec(found.style)![1]);
      expect(em, name).toBeGreaterThanOrEqual(textWidth(face, name, 100) / 100);
      checked++;
    }
    expect(checked).toBe(NAMES.length);
  });
});

describe("nothing runs off the screen", () => {
  it("a page of a split list says which page it is; a list on one slide says nothing", () => {
    const items = [item("A", "B", FIVE)];
    const paged = board({ kind: "fixtures", division: "Open", title: "In play", items, pinned: true, page: { n: 2, of: 3 } });
    expect(/data-testid="slide-page"[^>]*>([^<]*)</.exec(paged)?.[1]).toBe("2/3");
    expect(board(fixtures(...items))).not.toContain("slide-page");
  });

  it("a fixtures slide is held to the screen's height and its rows are sized to share it", () => {
    const html = board(fixtures(...Array.from({ length: 8 }, (_, i) => item(`H${i}`, `A${i}`, FIVE))));
    const rootClass = (h: string) => /<div class="(relative flex [^"]*bg-court[^"]*)"/.exec(h)![1]!.split(" ");
    // From lg (a TV) exactly the screen; below it, behind the phone card, the page may still scroll.
    expect(rootClass(html)).toEqual(expect.arrayContaining(["lg:h-screen", "lg:min-h-0", "min-h-screen"]));
    expect(html).toMatch(/\[container-type:size\]/);
    const list = /<ul[^>]*style="([^"]*)"/.exec(html)![1]!;
    expect(list).toMatch(/--ss-rows:8/);
    expect(list).toMatch(/--ss-font:clamp\([^;]*calc\(100cqh \/ \(var\(--ss-rows\) \* [\d.]+\)\)/);
    // The standings slide keeps its own height rule (it is not a score surface).
    const table = board({ kind: "standings", division: "Open", caption: "Table", columns: [{ key: "played", compact: true }, { key: "won", compact: true }, { key: "drawn", compact: true }, { key: "lost", compact: true }], rows: [], level: true });
    expect(rootClass(table)).toContain("min-h-screen");
    expect(rootClass(table)).not.toContain("lg:h-screen");
  });

  it("every bracket shape draws the node as two scoreboard lines and is scaled into the screen, never scrolled (4 shapes)", () => {
    let checked = 0;
    for (const [stageKind, list] of SHAPES) {
      const html = board({ kind: "bracket", division: "Open", title: "Cup", stageKind: stageKind as "knockout", fixtures: list });
      const cells = cellsOf(html);
      expect(cells.length, `${stageKind}: the played node's figures and sets`).toBe(12);
      expect(texts(line(cells, 0)), stageKind).toEqual(["3", "6", "4", "7", "2", "7"]);
      expect(texts(line(cells, 1)), stageKind).toEqual(["2", "3", "6", "6^5", "6", "6^9"]);
      expect(line(cells, 0).map((c) => c.column), `${stageKind}: aligned`).toEqual(line(cells, 1).map((c) => c.column));
      expect(html, `${stageKind}: scaled to fit`).toContain('data-testid="fit-to-width"');
      expect(html, `${stageKind}: no scroller on a kiosk`).not.toMatch(/[\s"]overflow-x-auto/);
      expect(html, `${stageKind}: held to the screen`).toMatch(/[\s"]lg:h-screen[\s"]/);
      checked++;
    }
    expect(checked).toBe(4);
  });

  // Below lg the board is a page a viewer asked for on a phone or tablet: each shape behaves as it did before the scoreboard.
  it("below lg a knockout and a page playoff scroll in a rail, a double elimination fits the width, a ladder lays itself out (4 shapes)", () => {
    const WANT: Record<string, "scroll" | "width" | "fluid"> = { knockout: "scroll", page_playoff: "scroll", double_elim: "width", stepladder: "fluid" };
    let checked = 0;
    for (const [stageKind, list] of SHAPES) {
      const html = board({ kind: "bracket", division: "Open", title: "Cup", stageKind: stageKind as "knockout", fixtures: list });
      const host = /class="([^"]*)"/.exec(/<div [^>]*data-testid="fit-to-width"[^>]*>/.exec(html)![0])![1]!.split(" ");
      expect(host.includes("max-lg:overflow-x-auto"), `${stageKind}: rail`).toBe(WANT[stageKind] === "scroll");
      expect(host.includes("max-lg:overflow-hidden"), `${stageKind}: width fit`).toBe(WANT[stageKind] === "width");
      const canvas = /<div [^>]*data-testid="slide-bracket"[^>]*>/.exec(html)![0];
      expect(/style="[^"]*width:\d/.test(canvas), `${stageKind}: a fixed canvas`).toBe(WANT[stageKind] !== "fluid");
      if (WANT[stageKind] === "fluid") expect(/class="([^"]*)"/.exec(canvas)![1]!.split(" ")).toEqual(expect.arrayContaining(["w-full", "max-w-3xl"]));
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("more than eight matches take a second column from lg only; below it the list is one column at its own size", () => {
    const list = (n: number) => {
      const html = board(fixtures(...Array.from({ length: n }, (_, i) => item(`H${i}`, `A${i}`, FIVE))));
      const tag = /<ul [^>]*>/.exec(html)![0];
      return { cls: /class="([^"]*)"/.exec(tag)![1]!.split(" "), style: /style="([^"]*)"/.exec(tag)![1]! };
    };
    const long = list(12);
    expect(long.cls).toEqual(expect.arrayContaining(["grid-cols-1", "lg:grid-cols-2", "lg:grid-flow-col"]));
    expect(long.cls).not.toContain("grid-cols-2");
    expect(long.cls).not.toContain("grid-flow-col");
    expect(list(8).cls).not.toContain("lg:grid-cols-2");
    // The size below lg is measured on one column's width: it does not halve for a column that is not there.
    const narrow = (s: string) => /--ss-font-narrow:([^;]*)/.exec(s)![1]!;
    expect(narrow(long.style)).toBe(narrow(list(8).style));
    expect(long.cls).toEqual(expect.arrayContaining(["text-[length:var(--ss-font-narrow)]", "lg:text-[length:var(--ss-font)]"]));
  });

  it("a node widens for its set columns, so the names keep their room; a bracket with none keeps its width", () => {
    const widthOf = (html: string) => Number(/data-testid="slide-node"[^>]*style="[^"]*width:(\d+)px/.exec(html)![1]);
    const sets = board({ kind: "bracket", division: "Open", title: "Cup", stageKind: "knockout", fixtures: SHAPES[0]![1] });
    const goals = board({
      kind: "bracket",
      division: "Open",
      title: "Cup",
      stageKind: "knockout",
      fixtures: SHAPES[0]![1].map((f) => (f.score === null ? f : { ...f, score: FOOTBALL })),
    });
    expect(widthOf(goals)).toBe(210);
    expect(widthOf(sets)).toBeGreaterThan(widthOf(goals) + 5 * 20);
  });

  // The 1280x720 drive (2026-12-08): every round took the five-set width, so a tree of eight was drawn at 0.6 and its names at 7px.
  it("in a tree only the columns with scores widen: an unplayed round stays narrow, nothing overlaps, and the lines still meet the nodes (2 shapes)", () => {
    const px = (v: string) => Number(v.replace("px", ""));
    let checked = 0;
    for (const [stageKind, list] of SHAPES.slice(0, 2)) {
      const html = board({ kind: "bracket", division: "Open", title: "Cup", stageKind: stageKind as "knockout", fixtures: list });
      const nodes = [...html.matchAll(/data-testid="slide-(?:node|reset-if-needed)"[^>]*style="left:([\d.]+(?:px)?);top:[\d.]+(?:px)?;width:([\d.]+px)/g)].map((m) => ({
        left: px(m[1]!),
        right: px(m[1]!) + px(m[2]!),
        width: px(m[2]!),
      }));
      expect(nodes.length, `${stageKind}: premise: nodes read`).toBeGreaterThan(3);
      const columns = [...new Map(nodes.map((n) => [n.left, n])).values()].sort((a, b) => a.left - b.left);
      expect(columns[0]!.width, `${stageKind}: the played round holds its five sets`).toBeGreaterThan(300);
      for (const n of nodes) if (n.left === 0) expect(n.width, `${stageKind}: one width to a column`).toBe(columns[0]!.width);
      for (const c of columns.slice(1)) expect(c.width, `${stageKind}: an unplayed round at ${c.left}`).toBe(210);
      columns.slice(1).forEach((c, i) => expect(c.left, `${stageKind}: columns apart`).toBeGreaterThan(columns[i]!.right));
      const canvas = px(/style="width:([\d.]+px);height:[\d.]+px" data-testid="slide-bracket"/.exec(html)![1]!);
      expect(canvas, `${stageKind}: the canvas ends at its last column`).toBe(columns.at(-1)!.right);
      const edges = new Set(nodes.flatMap((n) => [n.left, n.right]));
      const lines = [...html.matchAll(/<path d="M ([\d.]+) [\d.]+ H [\d.]+ V [\d.]+ H ([\d.]+)"/g)];
      expect(lines.length, `${stageKind}: premise: connectors read`).toBeGreaterThan(1);
      // Edge to facing edge, across the 22px between two columns (in these small draws every line joins neighbours).
      for (const [, from, to] of lines)
        expect([edges.has(Number(from)), edges.has(Number(to)), Math.abs(Number(to) - Number(from))], `${stageKind}: line ${from} to ${to}`).toEqual([true, true, 22]);
      checked++;
    }
    expect(checked).toBe(2);
  });

  // The same drive: "Alexander Vandenberghe-Okonkwo", live, was cut 14px short of whole.
  it("a column with a long name gains the room to draw it whole at its smallest size, up to a limit, and no other column does", () => {
    const widths = (home: string) => {
      const list = [bf("s1", 0, 1, { ...done, status: "in_play", winner: undefined, home }), bf("s2", 0, 2), bf("f", 1, 1)];
      const html = board({ kind: "bracket", division: "Open", title: "Cup", stageKind: "knockout", fixtures: list });
      const nodes = [...html.matchAll(/data-testid="slide-node"[^>]*style="left:([\d.]+)(?:px)?;top:[\d.]+(?:px)?;width:([\d.]+)px/g)];
      return nodes.map((m) => ({ left: Number(m[1]), width: Number(m[2]) })).sort((a, b) => a.left - b.left).map((n) => n.width);
    };
    const short = widths("Kai Brandt");
    expect(short.length, "premise: three columns").toBe(3);
    const long = "Alexander Vandenberghe-Okonkwo";
    const gained = widths(long);
    const extra = gained[0]! - short[0]!;
    expect(gained.slice(1), "no other column moves").toEqual(short.slice(1));
    // The floor is 0.6 of the node's 20px type, the face 0.75 of the estimate, the live dot 16px, and a node's own name room 142px.
    expect(142 + extra, "whole at the floor").toBeGreaterThanOrEqual(nameEm(long) * 0.75 * 12 + 16);
    expect(widths("Maximiliana ".repeat(8))[0]! - short[0]!, "the limit").toBe(80);
  });
});
