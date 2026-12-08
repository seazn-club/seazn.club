// A figure stays inside its half of the court. A cricket line ("187/4 (18.3)") is far longer than a set point or a goal count, and at
// a flat size per length bucket the two sides ran together across the centre line, on the court board and the wall's cell alike.
//
// There is no layout engine here, so the size is worked out from the SHEET'S OWN declarations (a small evaluator of min/calc/var/cqw)
// and multiplied by the line's width as Chrome measured it in the product's face: neither number comes from the code under test.
// The lines are the engine's own (a real T20 fold), never typed from the screen.
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { foldMatchWithStoppage, summaryOf, type EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { resolvePositions } from "@seazn/engine/sport";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { designFor } from "..";
import { figureEm } from "../shared/figures";
import { cssRules, designSheetsText } from "./_design-sheets";
import { SCORING_URL, frameOf, matchOf, partOf } from "./_frame";

/** Widths in em of the product's face at the figures' cut (Archivo 900, 68% width, tabular numerals), as Chrome measured them. */
const MEASURED_EM: Record<string, number> = {
  "187/4 (18.3)": 4.632,
  "212/9 (20)": 3.937,
  "450/8d & 220/3": 5.567,
  "1052/7d & 999/9d": 6.498,
  "10 (12p)": 3.198,
  "2 (4p)": 2.267,
  "1 (12)": 2.267,
  "142/10": 2.602,
  "W/O": 1.622,
  "40": 0.932,
};

const css = designSheetsText().replace(/\/\*[\s\S]*?\*\//g, "");
const rules = cssRules(css);

/** Every declaration the sheet gives a selector, in cascade order (a later one wins). */
function decls(...selectors: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rule of rules) {
    const own = rule.selector.split(",").map((s) => s.trim());
    if (!own.some((s) => selectors.includes(s))) continue;
    for (const line of rule.body.split(";")) {
      const at = line.indexOf(":");
      if (at > 0) out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
  }
  return out;
}

/** A CSS length expression of min/max/calc/var and container units, in px. Anything else is a thrown error, never a quiet zero. */
function px(expr: string, vars: Record<string, string>, units: { cqw: number; cqh: number }): number {
  let s = expr;
  for (let guard = 0; /var\(/.test(s); guard++) {
    if (guard > 20) throw new Error(`var loop in ${expr}`);
    s = s.replace(/var\((--[\w-]+)(?:,\s*([^()]+))?\)/g, (_, name: string, fallback: string | undefined) => {
      const v = vars[name] ?? fallback;
      if (v === undefined) throw new Error(`${name} is not set (in ${expr})`);
      return `(${v})`;
    });
  }
  s = s.replace(/([\d.]+)(cqw|cqh)/g, (_, n: string, unit: "cqw" | "cqh") => String(Number(n) * units[unit]));
  s = s.replace(/\bcalc\(/g, "(").replace(/\bmin\(/g, "Math.min(").replace(/\bmax\(/g, "Math.max(");
  if (!/^(?:Math\.min|Math\.max|[\d.\s()+\-*/,])+$/.test(s)) throw new Error(`cannot evaluate ${expr} -> ${s}`);
  return Number(new Function(`return ${s};`)());
}

interface Figure {
  size: string;
  em: string | null;
}
function figuresIn(markup: string): [Figure, Figure] {
  const one = (i: 0 | 1): Figure => {
    const part = partOf(markup, `tv-figure-${i}`);
    if (part === null) throw new Error(`no figure ${i}`);
    return { size: /data-size="(\w+)"/.exec(part)![1]!, em: /--tv-figure-em:([\d.]+)/.exec(part)?.[1] ?? null };
  };
  return [one(0), one(1)];
}

/** The board at 1280 by 720: its own units are cqw of 1280. */
function boardPx(figure: Figure, qr: boolean, em = figure.em): { font: number; half: number } {
  const root = decls(".tv-board", ...(qr ? ['.tv-board[data-qr="on"]'] : []));
  const own = decls(".tv-board .tv-figure", ...(figure.size === "xl" ? [] : [`.tv-board .tv-figure[data-size="${figure.size}"]`]));
  const vars = { ...root, ...own, ...(em === null ? {} : { "--tv-figure-em": em }) };
  const units = { cqw: 12.8, cqh: 7.2 };
  return { font: px(own["font-size"]!, vars, units), half: px("calc(var(--tv-court-w) / 2)", vars, units) };
}

/** A wall cell's stage: the figures are sized by ITS box, and the pitch is the largest 134 by 61 box that fits it. */
const STAGES = [
  { name: "a wide stage", w: 400, h: 150 },
  { name: "a tall stage", w: 300, h: 230 },
];
function cellPx(figure: Figure, stage: { w: number; h: number }, em = figure.em): { font: number; half: number } {
  const own = decls(".tv-cell .tv-figure", ...(figure.size === "xl" ? [] : [`.tv-cell .tv-figure[data-size="${figure.size}"]`]));
  const vars = { ...own, ...(em === null ? {} : { "--tv-figure-em": em }) };
  return { font: px(own["font-size"]!, vars, { cqw: stage.w / 100, cqh: stage.h / 100 }), half: Math.min(stage.w, (stage.h * 134) / 61) / 2 };
}

const board = (sportKey: string, lines: [string, string], qr: boolean): string =>
  renderToStaticMarkup(createElement(designFor(sportKey).Board, { frame: frameOf({ sportKey, match: matchOf({ levels: null, lines }), qr: { scoring: qr ? SCORING_URL : null } }) }));
const cell = (sportKey: string, lines: [string, string]): string =>
  renderToStaticMarkup(createElement(designFor(sportKey).WallCell, { frame: frameOf({ sportKey, match: matchOf({ levels: null, lines }) }) }));

/** The lines the engine publishes for a T20 chase in play. */
function engineCricketLines(): [string, string] {
  const mod = builtinModules.find((m) => m.key === "cricket")!;
  const cfg = mod.configSchema.parse({ ...(mod.variants.t20 as object) });
  const lineups = defaultLineupPair(resolvePositions(mod as never, cfg as never));
  const { entrantId: home } = lineups.home;
  const events = [
    { type: "cricket.toss", payload: { wonBy: home, elected: "bat" } },
    { type: "core.start", payload: {} },
    { type: "cricket.innings.summary", payload: { runs: 212, wickets: 9, legalBalls: 120 } },
    { type: "cricket.innings.summary", payload: { runs: 187, wickets: 4, legalBalls: 111, partial: true } },
  ];
  const folded = foldMatchWithStoppage(mod as never, cfg as never, lineups, events.map((e, i): EventEnvelope => makeEnvelope(i + 1, e)));
  const summary = summaryOf(mod as never, folded) as { perSide: { line: string }[] };
  return [summary.perSide[0]!.line, summary.perSide[1]!.line];
}

/** Room a figure leaves at each side of its half, so two of them never meet at the centre line. */
const SIDE_ROOM = 6;

describe("a long score line stays inside its half", () => {
  const engine = engineCricketLines();

  it("premise: the engine's cricket line carries the overs, and is longer than any bucket was drawn for", () => {
    expect(engine).toEqual(["212/9 (20)", "187/4 (18.3)"]);
  });

  const cricket: [string, [string, string]][] = [
    ["the engine's T20 chase", engine],
    ["two innings a side", ["450/8d & 220/3", "450/8d & 220/3"]],
    ["the longest first-class pair", ["1052/7d & 999/9d", "1052/7d & 999/9d"]],
  ];

  it("on the court board, with and without the scoring code", () => {
    let checked = 0;
    for (const [name, lines] of cricket)
      for (const qr of [false, true]) {
        const figures = figuresIn(board("cricket", lines, qr));
        figures.forEach((figure, i) => {
          const { font, half } = boardPx(figure, qr);
          const wide = font * MEASURED_EM[lines[i]!]!;
          expect(wide, `${name}, qr ${qr}, side ${i}: ${wide}px in a half of ${half}px`).toBeLessThanOrEqual(half - 2 * SIDE_ROOM);
          checked++;
        });
      }
    expect(checked).toBe(12);
  });

  it("on the wall's cell, whichever way its stage is bound", () => {
    let checked = 0;
    for (const [name, lines] of cricket)
      for (const stage of STAGES) {
        const figures = figuresIn(cell("cricket", lines));
        figures.forEach((figure, i) => {
          const { font, half } = cellPx(figure, stage);
          const wide = font * MEASURED_EM[lines[i]!]!;
          expect(wide, `${name}, ${stage.name}, side ${i}: ${wide}px in a half of ${half}px`).toBeLessThanOrEqual(half - 2 * SIDE_ROOM);
          checked++;
        });
      }
    expect(checked).toBe(12);
  });

  it("two long lines are set at one size: the pair reads as a pair", () => {
    const figures = figuresIn(board("cricket", engine, false));
    expect(boardPx(figures[0], false).font).toBe(boardPx(figures[1], false).font);
  });

  it("a line is not shrunk further than it needs to be: the wider one fills most of its half", () => {
    const [, wider] = figuresIn(board("cricket", engine, false));
    const { font, half } = boardPx(wider, false);
    expect(font * MEASURED_EM[engine[1]]!).toBeGreaterThan(half * 0.8);
  });

  it("the width the size is worked from is never under what the face draws", () => {
    const entries = Object.entries(MEASURED_EM);
    for (const [text, em] of entries) {
      expect(figureEm(text), text).toBeGreaterThanOrEqual(em);
      expect(figureEm(text), `${text}: not wildly over`).toBeLessThanOrEqual(em * 1.12);
    }
    expect(entries.length).toBeGreaterThan(5);
  });
});

describe("every other sport's figures keep the size their length gives them", () => {
  const shapes: [string, [string, string]][] = [
    ["badminton", ["21", "19"]],
    ["tennis", ["40", "AV"]],
    ["tabletennis", ["11", "9"]],
    ["volleyball", ["25", "23"]],
    ["football", ["2", "1"]],
    ["football", ["2 (4p)", "2 (3p)"]],
    ["football", ["10 (12p)", "9 (11p)"]],
    ["hockey", ["10 (12)", "2 (3)"]],
    ["icehockey", ["3", "3"]],
    ["carrom", ["1 (12)", "2 (0)"]],
    ["boardgame", ["½", "½"]],
    ["generic", ["142", "98"]],
    ["generic", ["W/O", "0"]],
  ];

  /** The size with the fit given all the room in the world: the bucket alone. */
  const NO_FIT = "0.0001";

  it("on the board and the wall's cell alike, the fit never binds", () => {
    let checked = 0;
    for (const [sport, lines] of shapes) {
      for (const qr of [false, true])
        for (const figure of figuresIn(board(sport, lines, qr))) {
          expect(boardPx(figure, qr).font, `${sport} ${lines.join(" v ")} board, qr ${qr}`).toBe(boardPx(figure, qr, NO_FIT).font);
          checked++;
        }
      for (const stage of STAGES)
        for (const figure of figuresIn(cell(sport, lines))) {
          expect(cellPx(figure, stage).font, `${sport} ${lines.join(" v ")} cell, ${stage.name}`).toBe(cellPx(figure, stage, NO_FIT).font);
          checked++;
        }
    }
    expect(checked).toBe(shapes.length * 8);
  });
});
