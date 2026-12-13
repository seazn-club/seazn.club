// Owner defect (2026-12-07): a long side name was cut with an ellipsis on the court screens ("Rosenthal-Whitcombe / Fea…" on a plate,
// "Rosent…" on the wall). The rule, in the owner's order: keep today's size when the name fits; shrink to a floor still readable across a
// hall (not below 60% of today's); then a pair "A / B" takes two lines, one player each; an ellipsis only as the last resort. The two
// sides of a row are always one size, and a name uses a row's free width before it shrinks.
//
// `apps/web` vitest has no layout, so what is held here is what the markup gives the sheet (a name's width in em, a pair's two players)
// and what the sheet does with it (the clamp, the wrap). What Chrome then draws is `e2e/tv`'s.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DESIGN_BY_SPORT, GENERIC_DESIGN } from "../index";
import { HALF_ROW_EM, nameEm, playerLines, twoLineEm, versusFit } from "../shared/names";
import type { TvDesign, TvFrame } from "../types";
import { cssRules, designSheetPaths } from "./_design-sheets";
import { STANDINGS, countOf, frameOf, keyLabels, matchOf, partOf, partsOf, standingsFrame, textOf } from "./_frame";

const DESIGNS: readonly TvDesign[] = [...new Set([...Object.values(DESIGN_BY_SPORT), GENERIC_DESIGN])];
const board = (d: TvDesign, frame: TvFrame): string => renderToStaticMarkup(createElement(d.Board, { frame }));
const cell = (d: TvDesign, frame: TvFrame): string => renderToStaticMarkup(createElement(d.WallCell, { frame }));

const LONG = "Rosenthal-Whitcombe / Featherstonehaugh";
const SHORT = "Moro / Rossi";
const sidesOf = (a: string, b: string) => [{ name: a, colour: null }, { name: b, colour: null }] as [{ name: string; colour: null }, { name: string; colour: null }];
const live = (a: string, b: string) => frameOf({ match: matchOf({ sides: sidesOf(a, b) }) });
const upNext = (a: string, b: string) => frameOf({ state: "upnext", match: matchOf({ status: "scheduled", elapsed: null, sides: sidesOf(a, b) }) });

/** Every `--tv-name-em` a markup string carries, in document order. */
const emsOf = (markup: string): number[] => [...markup.matchAll(/--tv-name-em:\s*([\d.]+)/g)].map((m) => Number(m[1]));
/** The player lines a part draws as elements of their own: each line's words, the separator with the first. */
const LINE = /<span class="tv-name-line"><span class="tv-name-part">([^<]*)<\/span>(?:<span class="tv-name-sep">([^<]*)<\/span>)?<\/span>/g;
const playersIn = (markup: string): string[] => [...markup.matchAll(LINE)].map((m) => `${m[1]!}${m[2] ?? ""}`.replace(/&amp;/g, "&"));

describe("playerLines: a pair is two players, each a line of its own", () => {
  it("splits on a spaced '/' or '&' and keeps the separator with the first; anything else is one line (counted)", () => {
    const table: [string, string[]][] = [
      [LONG, ["Rosenthal-Whitcombe /", "Featherstonehaugh"]],
      ["Alice & Bob", ["Alice &", "Bob"]],
      ["A / B / C", ["A /", "B /", "C"]],
      ["Jo Al", ["Jo Al"]],
      ["AC/DC Smashers", ["AC/DC Smashers"]],
      ["/ nobody", ["/ nobody"]],
      ["nobody /", ["nobody /"]],
      [" / nobody", [" / nobody"]],
      ["nobody / ", ["nobody / "]],
      ["", [""]],
    ];
    let checked = 0;
    for (const [name, lines] of table) {
      expect(playerLines(name), JSON.stringify(name)).toEqual(lines);
      checked++;
    }
    expect(checked).toBe(10);
  });
});

describe("nameEm: the width the sheet divides the room by", () => {
  // MEASURED in headless Chrome with the TV's face (Archivo 700, the plate's weight), in em of the font size, 2026-12-07.
  const MEASURED: [string, number][] = [
    [LONG, 20.633],
    [SHORT, 5.869],
    ["R. Kumar / S. Lee", 7.983],
    ["L. de Vries / J. Smit", 8.921],
    ["Aleksandra Wisniewska-Kowalczyk", 16.807],
    ["MMMMWWWW", 7.343],
    ["illijiil", 2.13],
  ];
  it("is never under what Chrome draws (an under-estimate cuts the name) and not far over it (counted)", () => {
    let checked = 0;
    for (const [name, measured] of MEASURED) {
      expect(nameEm(name), `${name}: not under`).toBeGreaterThanOrEqual(measured);
      expect(nameEm(name), `${name}: not far over`).toBeLessThanOrEqual(measured * 1.18);
      checked++;
    }
    expect(checked).toBe(7);
  });

  it("is never zero (the sheet divides by it), and a wider character is wider", () => {
    expect(nameEm("")).toBeGreaterThan(0);
    expect(nameEm("WWWWWW")).toBeGreaterThan(nameEm("iiiiii"));
    expect(nameEm("🏸🏸🏸🏸"), "a pictograph is at least as wide as an em").toBeGreaterThanOrEqual(4);
    expect(nameEm("王王王王")).toBeGreaterThanOrEqual(4);
  });

  it("where a name may take two lines, a pair needs its longer player's width and a single name its longest word's", () => {
    expect(twoLineEm(LONG)).toBe(Math.max(nameEm("Rosenthal-Whitcombe /"), nameEm("Featherstonehaugh")));
    expect(twoLineEm("Jo Featherstonehaugh")).toBe(nameEm("Featherstonehaugh"));
    const manyWords = "the quick brown fox jumps over the lazy dog";
    expect(twoLineEm(manyWords), "never so small a share that two lines cannot hold it").toBeGreaterThanOrEqual(nameEm(manyWords) / 2);
  });
});

describe("versusFit: the up-next row's two sides share one width, so a long name uses what a short one leaves", () => {
  const long = twoLineEm(LONG);
  it("both fit their halves: even halves at the screen's own size", () => {
    for (const [a, b] of [["Li / Wu", SHORT], ["", ""]] as const) {
      expect(versusFit(a, b).share).toBeNull();
      expect(versusFit(a, b).em).toBeLessThanOrEqual(HALF_ROW_EM);
    }
  });
  it("one side needs more than half: it takes the larger share, and the text is bigger than even halves would give", () => {
    const fit = versusFit(LONG, "Li / Wu");
    expect(fit.share).toBeGreaterThan(0.5);
    expect(fit.em, "even halves would size the row for the long side's own width").toBeLessThan(long);
    expect(fit.em).toBeCloseTo((long + nameEm("Li / Wu")) / 2, 2);
    expect(versusFit("Li / Wu", LONG).share, "mirrored").toBeCloseTo(1 - fit.share!, 2);
  });
  it("both long: even halves again, sized for their longest lines", () => {
    expect(versusFit(LONG, LONG)).toEqual({ em: long, share: 0.5 });
  });
});

describe("a long name is given its width, and both sides of a row are one size", () => {
  it("board plates: one width for both, the wider side's; a pair is its two players; the name still reads as written (every design, counted)", () => {
    let checked = 0;
    for (const d of DESIGNS) {
      const long = board(d, live(SHORT, LONG));
      const plates = [partOf(long, "tv-plate-0")!, partOf(long, "tv-plate-1")!];
      const ems = plates.map((p) => emsOf(p)[0]);
      expect(ems[0], "the short side is sized as the long one").toBe(ems[1]);
      expect(ems[0]).toBeGreaterThanOrEqual(20.633);
      expect(emsOf(board(d, live(SHORT, SHORT)))[0], "two short names: a small width, so today's size").toBeLessThan(9);
      expect(playersIn(plates[1]!)).toEqual(["Rosenthal-Whitcombe /", "Featherstonehaugh"]);
      expect(textOf(plates[1]!)).toBe(LONG);
      expect(playersIn(board(d, live("Jo Al", "Aleksandra Wisniewska-Kowalczyk"))), "a single name is not broken up").toEqual([]);
      checked++;
    }
    expect(checked, "anti-vacuity: both designs").toBeGreaterThanOrEqual(2);
  });

  it("wall cell, in play: the names row carries ONE width, the wider side's, and each pair its players (every design, counted)", () => {
    let checked = 0;
    for (const d of DESIGNS) {
      const c = cell(d, live(LONG, SHORT));
      expect(emsOf(c)).toHaveLength(1);
      expect(emsOf(c)[0]).toBeGreaterThanOrEqual(20.633);
      expect(emsOf(cell(d, live(SHORT, LONG)))[0], "the away side counts as much as the home one").toBe(emsOf(c)[0]);
      expect(emsOf(cell(d, live(SHORT, SHORT)))[0]).toBeLessThan(9);
      expect(playersIn(c)).toEqual(["Rosenthal-Whitcombe /", "Featherstonehaugh", "Moro /", "Rossi"]);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(2);
  });

  it("wall cell, next: both lines carry one width, the 'v' counted with the side it leads (every design, counted)", () => {
    let checked = 0;
    for (const d of DESIGNS) {
      const next = partOf(cell(d, upNext(SHORT, LONG)), "tv-cell-next")!;
      expect(emsOf(next)).toHaveLength(1);
      expect(emsOf(next)[0]).toBeGreaterThan(20.633);
      expect(emsOf(partOf(cell(d, upNext(LONG, SHORT)), "tv-cell-next")!)[0], "the home line counts too").toBeGreaterThanOrEqual(20.633);
      expect(playersIn(next)).toEqual(["Moro /", "Rossi", `${keyLabels.versus} Rosenthal-Whitcombe /`, "Featherstonehaugh"]);
      expect(textOf(next)).toContain(`${keyLabels.versus} ${LONG}`);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(2);
  });

  it("up next board: one size for both sides; a long name takes the room a short one leaves, and two short names keep today's even halves (every design, counted)", () => {
    let checked = 0;
    for (const d of DESIGNS) {
      const b = board(d, upNext(SHORT, LONG));
      expect(emsOf(b)).toHaveLength(1);
      expect(emsOf(b)[0]).toBe(versusFit(SHORT, LONG).em);
      expect(Number(/--tv-vs-share:\s*([\d.]+)/.exec(b)![1]), "the left (short) side takes less than half").toBe(versusFit(SHORT, LONG).share);
      expect(b).toContain('data-share="true"');
      expect(playersIn(b)).toEqual(["Moro /", "Rossi", "Rosenthal-Whitcombe /", "Featherstonehaugh"]);
      const even = board(d, upNext("Li / Wu", SHORT));
      expect(even, "two names that fit their halves: today's layout").not.toContain("data-share");
      expect(even).not.toContain("--tv-vs-share");
      expect(emsOf(even)[0]).toBeLessThanOrEqual(HALF_ROW_EM);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(2);
  });

  it("the day-over table: one width for every row, the widest row's (every design, counted); an empty table draws none", () => {
    let checked = 0;
    const rows = [...STANDINGS.rows.slice(0, 2), { rank: "3", name: LONG, played: "3", points: "1" }];
    for (const d of DESIGNS) {
      const b = board(d, standingsFrame({ ...STANDINGS, rows }));
      expect(emsOf(b)).toHaveLength(1);
      expect(emsOf(b)[0]).toBeGreaterThanOrEqual(20.633);
      expect(partsOf(b, "tv-table-row").map(textOf)[2]).toContain(LONG);
      const empty = board(d, standingsFrame({ ...STANDINGS, rows: [] }));
      expect(countOf(empty, "tv-table"), "premise: a table with no rows is still drawn").toBe(1);
      expect(emsOf(empty)[0], "no rows: still a number the sheet can divide by").toBeGreaterThan(0);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(2);
  });
});

describe("what the sheet does with the width", () => {
  const CSS = designSheetPaths()
    .map((p) => readFileSync(p, "utf8"))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const RULES = cssRules(CSS);
  /** The declarations of the rules whose selector list holds exactly `selector`. */
  const decls = (selector: string): Record<string, string> =>
    Object.assign(
      {},
      ...RULES.filter((r) => r.selector.split(",").map((s) => s.trim()).includes(selector)).map((r) =>
        Object.fromEntries([...r.body.matchAll(/([\w-]+)\s*:\s*([^;]+)/g)].map((m) => [m[1]!.trim(), m[2]!.trim()])),
      ),
    );

  it("today's size when it fits, down to a floor not below 60% of it, in every place a side is named (counted)", () => {
    // Today's sizes are the signed design's (before this change), one per place.
    const places: [string, string, number, string][] = [
      ["board plate", ".tv-board .tv-plate-name", 2.7, "cqw"],
      ["wall cell names", ".tv-cell .tv-cell-names", 8.4, "cqmin"],
      ["wall next line", ".tv-cell .tv-cell-vs", 12, "cqh"],
      ["up next", ".tv-board .tv-vs-side b", 5.6, "cqw"],
    ];
    let checked = 0;
    for (const [what, selector, today, unit] of places) {
      const size = decls(selector)["font-size"] ?? "";
      const m = new RegExp(`^clamp\\(\\s*([\\d.]+)${unit}\\s*,\\s*calc\\((.*var\\(--tv-name-em, 1\\).*)\\)\\s*,\\s*([\\d.]+)${unit}\\s*\\)$`).exec(size);
      expect(m, `${what}: ${size}`).not.toBeNull();
      expect(Number(m![3]), `${what}: today's size is the ceiling`).toBe(today);
      expect(Number(m![1]) / today, `${what}: the floor`).toBeGreaterThanOrEqual(0.6 - 1e-9);
      expect(Number(m![1]) / today, `${what}: and the floor is a real step down`).toBeLessThanOrEqual(0.75);
      checked++;
    }
    const table = decls(".tv-board .tv-table-name")["font-size"] ?? "";
    expect(table).toMatch(/^clamp\(\s*calc\(var\(--tv-row-text\) \* 0\.6\)\s*,\s*calc\(.*var\(--tv-name-em, 1\).*\)\s*,\s*var\(--tv-row-text\)\s*\)$/);
    checked++;
    expect(checked).toBe(5);
  });

  it("a pair wraps between its players; a player's own name is cut only if no line can hold it (counted)", () => {
    let checked = 0;
    for (const selector of [".tv-board .tv-plate-name.tv-name-pair", ".tv-cell .tv-cell-names .tv-name-pair", ".tv-cell .tv-cell-vs.tv-name-pair", ".tv-board .tv-table-name.tv-name-pair"]) {
      expect(decls(selector)["white-space"], selector).toBe("normal");
      checked++;
    }
    for (const selector of [".tv-board .tv-name-part", ".tv-cell .tv-name-part"]) {
      const part = decls(selector);
      expect([part.display, part["max-width"], part["white-space"], part.overflow, part["text-overflow"]], selector).toEqual(["inline-block", "100%", "nowrap", "hidden", "ellipsis"]);
      checked++;
    }
    expect(checked).toBe(6);
  });

  it("the up-next half-row is the sheet's own numbers, and a shared row gives the left side its share of the words' room", () => {
    const room = Number(/^([\d.]+)cqw$/.exec(decls(".tv-board .tv-vs")["--tv-vs-room"] ?? "")![1]);
    const size = /,\s*([\d.]+)cqw\s*\)$/.exec(decls(".tv-board .tv-vs-side b")["font-size"] ?? "")![1];
    const half = (room * 1.15) / Number(size);
    expect(HALF_ROW_EM).toBeLessThanOrEqual(half);
    expect(HALF_ROW_EM).toBeGreaterThan(half - 0.2);
    const side = decls(".tv-board .tv-vs-side");
    const bar = Number(/^([\d.]+)cqw/.exec(side["border-left"]!)![1]);
    const pad = Number(/([\d.]+)cqw$/.exec(side.padding!)![1]);
    const columns = decls('.tv-board .tv-vs[data-share="true"]')["grid-template-columns"] ?? "";
    const m = /^calc\(var\(--tv-vs-room\) \* 2 \* var\(--tv-vs-share\) \+ ([\d.]+)cqw\) auto minmax\(0, 1fr\)$/.exec(columns);
    expect(m, columns).not.toBeNull();
    expect(Number(m![1]), "the bar and its padding are not the words' room").toBeCloseTo(bar + pad, 5);
  });

  // Review, 2026-12-07: a very long opponent pinned the size at its floor while the columns stayed in proportion to the NEEDS, so a
  // short name's column was narrower than the name and Chrome broke it mid-word ("Le/e"). The numbers here are the sheet's own.
  it("a short name is never given less room than it needs, however long the opponent, in either seat, with and without the QR (counted)", () => {
    const num = (v: string | undefined) => Number(/^([\d.]+)cqw$/.exec(v ?? "")![1]);
    const [, floor, today] = /^clamp\(\s*([\d.]+)cqw\s*,.*,\s*([\d.]+)cqw\s*\)$/.exec(decls(".tv-board .tv-vs-side b")["font-size"]!)!.map(Number);
    const rooms = { off: num(decls(".tv-board .tv-vs")["--tv-vs-room"]), on: num(decls('.tv-board[data-qr="on"] .tv-vs')["--tv-vs-room"]) };
    const SHORTS = ["Bo", "Kim", "Lee", "Li / Wu", "Moro / Rossi"];
    const LONGS = [
      "Aleksandra Wisniewska-Kowalczyk / Bartholomew Vandenberghe-Featherstonehaugh",
      "Maximiliana Oberlechner Huber Papadimitriou Vanderschoot Wunderlich Hollander",
      "W".repeat(74),
    ];
    let checked = 0;
    for (const long of LONGS) expect(long.length, "premise: 70 characters and more").toBeGreaterThanOrEqual(70);
    for (const qr of ["off", "on"] as const) {
      for (const short of SHORTS) {
        for (const long of LONGS) {
          for (const seat of [0, 1] as const) {
            const [a, b] = seat === 0 ? [short, long] : [long, short];
            const fit = versusFit(a, b, qr === "on");
            const size = Math.min(today!, Math.max(floor!, (rooms[qr] * 1.15) / fit.em));
            const share = seat === 0 ? fit.share! : 1 - fit.share!;
            const roomForShort = share * 2 * rooms[qr];
            expect(roomForShort, `${short} v ${long.slice(0, 12)}… seat ${seat} qr ${qr}`).toBeGreaterThanOrEqual((nameEm(short) * size) / 1.15 - 0.05);
            checked++;
          }
        }
      }
    }
    expect(checked).toBe(2 * SHORTS.length * LONGS.length * 2);
  });

  it("two long names beside the QR still split the row evenly, and neither is sized past the floor's row", () => {
    const long = "W".repeat(74);
    for (const qr of [false, true]) expect(versusFit(long, long, qr).share).toBe(0.5);
    expect(versusFit(long, long, true).em, "beside the QR the row holds less").toBeLessThan(versusFit(long, long, false).em);
  });

  it("the board beside a QR is fitted for the narrower row (every design, counted)", () => {
    const long = "Aleksandra Wisniewska-Kowalczyk / Bartholomew Vandenberghe-Featherstonehaugh";
    let checked = 0;
    for (const d of DESIGNS) {
      const withQr = board(d, frameOf({ state: "upnext", match: matchOf({ status: "scheduled", elapsed: null, sides: sidesOf("Lee", long) }), qr: { scoring: "https://seazn.club/score/x" } }));
      expect(countOf(withQr, "tv-qr"), "premise: the QR is drawn").toBe(1);
      expect(emsOf(withQr)[0]).toBe(versusFit("Lee", long, true).em);
      expect(emsOf(board(d, upNext("Lee", long)))[0]).toBe(versusFit("Lee", long, false).em);
      expect(versusFit("Lee", long, true).em, "premise: the two differ").not.toBe(versusFit("Lee", long, false).em);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(2);
  });

  it("the wall's two names use the row's free width first: side by side when both fit, else a row each at its own side", () => {
    const row = decls(".tv-cell .tv-cell-names");
    expect([row.display, row["flex-wrap"], row["justify-content"]]).toEqual(["flex", "wrap", "space-between"]);
    expect(decls(".tv-cell .tv-cell-na")["max-width"]).toBe("100%");
    expect(decls(".tv-cell .tv-cell-nb")["max-width"]).toBe("100%");
    expect(decls(".tv-cell .tv-cell-nb")["margin-left"], "the away side stays at the right on a row of its own").toBe("auto");
  });
});

// A player's name too long for its line is cut with an ellipsis. The "/" was inside the box that was cut, so a cut pair read as one
// person ("Rosenthal-Whit… Featherstonehaugh"). It stands outside now, in every place a pair is named.
describe("the separator of a pair is never what gets cut", () => {
  it("it stands outside the box that takes the ellipsis, on the first player's line (every design and place, counted)", () => {
    let parts = 0;
    let separators = 0;
    for (const d of DESIGNS) {
      const places = [
        board(d, live(LONG, "Ann & Bo")),
        cell(d, live(LONG, "Ann & Bo")),
        board(d, upNext(LONG, "Ann & Bo")),
        cell(d, upNext(LONG, "Ann & Bo")),
        board(d, standingsFrame()),
      ];
      for (const markup of places) {
        const names = [...markup.matchAll(/<span class="tv-name-part">([^<]*)<\/span>/g)].map((m) => m[1]!);
        const marks = [...markup.matchAll(/<span class="tv-name-sep">([^<]*)<\/span>/g)].map((m) => m[1]!);
        expect(names.length).toBeGreaterThan(0);
        for (const name of names) expect(name).not.toMatch(/ (\/|&amp;)/);
        for (const mark of marks) expect([" /", " &amp;"]).toContain(mark);
        // two players, one separator
        expect(marks.length * 2).toBe(names.length);
        parts += names.length;
        separators += marks.length;
      }
    }
    expect(parts).toBeGreaterThan(20);
    expect(separators).toBeGreaterThan(10);
  });

  it("the sheet lets the name shrink and never the separator (counted)", () => {
    const css = cssRules(designSheetPaths().map((path) => readFileSync(path, "utf8")).join("\n").replace(/\/\*[\s\S]*?\*\//g, ""));
    const decls = (selector: string): Record<string, string> =>
      Object.assign(
        {},
        ...css.filter((r) => r.selector.split(",").map((x) => x.trim()).includes(selector)).map((r) => Object.fromEntries([...r.body.matchAll(/([\w-]+)\s*:\s*([^;]+)/g)].map((m) => [m[1]!.trim(), m[2]!.trim()]))),
      );
    let checked = 0;
    for (const root of [".tv-board", ".tv-cell"]) {
      const line = decls(`${root} .tv-name-line`);
      expect([line.display, line["max-width"], line["min-width"]], root).toEqual(["inline-flex", "100%", "0"]);
      expect(decls(`${root} .tv-name-part`)["min-width"], root).toBe("0");
      const sep = decls(`${root} .tv-name-sep`);
      expect([sep.flex, sep["white-space"]], root).toEqual(["none", "pre"]);
      checked++;
    }
    expect(checked).toBe(2);
  });
});
