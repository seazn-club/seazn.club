// Per-sport overlay T6b, slice 1: the cricket design's CARDS — the over card, the batter card, the innings card, the toss
// card and the match tag (spec §6.3, mock v4 option A frames 5-6 and v5 §5's 2 x 2 over card; plan Task 6b Step 1).
//
// Every frame is a REAL ledger through the loader's own steps (`_cricket-frame.ts`), and every card on air is the one the
// REAL producer raises on it (`endOfOverMoment`, `batterCardMoment`, `inningsCardMoment`, `tossMoment`), mapped to an
// on-air item by the core's own `onAirOf` — so the seam is driven through its producer and its consumer, not a fixture on
// both ends. Every expected number is the ENGINE's: the scorecard of the same ledger (`ledger.scorecard()`), never the
// design's output (TEST-STRATEGY rule 2). Words come from the dictionary, notation from the spec (`1 4 wd · W 6`).
// Single sport: these are cricket's own cards (R22: initial + surname is cricket's player rule here).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseCss, declaredValue, type CssRule } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import { momentIdOf, type Phase } from "../../../moment-queue";
import { fellBackSnapshot } from "../../../__tests__/_reads";
import { fullCard, sponsorOn } from "./_sponsor-frames";
import type { OnAirItem, OverlayFrame } from "../../types";

type OnAirMoment = Extract<OnAirItem, { moment: unknown }>["moment"];
import { CRICKET_DESIGN } from "../cricket-design";
import { arrival, batterMoment, batterOn, breakLedger, chaseOver, firstOver, inningsOn, onAir, overMoment, overOn, tossCard, tossOn } from "./_card-frames";
import {
  CricketLedger,
  NAMES,
  SIDES,
  STRESS_NAMES,
  STRESS_SIDES,
  T4,
  cricketFrame,
  dictOf,
  momentsAt,
  msgOf,
} from "./_cricket-frame";
import { attrOf, byTestId, classesOf, oneByTestId, textOf } from "./_markup";

const HERE = dirname(fileURLToPath(import.meta.url));
const CSS: CssRule[] = parseCss(readFileSync(join(HERE, "../cricket.css"), "utf8"));
const EN = dictOf("en");
const en = msgOf("en");

const draw = (frame: OverlayFrame): string => renderToStaticMarkup(createElement(CRICKET_DESIGN.Component, { frame }));
/** R22's form, from the ruling's own definition (the first token's first letter, a full stop, every other token). */
const ruled = (name: string): string => {
  const [first, ...rest] = name.trim().split(/\s+/);
  return `${first![0]}. ${rest.join(" ")}`;
};
/** The spec's run-rate form: two decimals ("RRR 9.27", "CRR 7.40"). */
const rate = (n: number): string => n.toFixed(2);
const cssValue = (selector: string, prop: string): string | undefined => {
  let found: string | undefined;
  for (const r of CSS.filter((x) => x.selector === selector)) found = declaredValue(r, prop) ?? found;
  return found;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-12-01T10:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

// ---------------------------------------------------------------------------------------------------------------------
// Reading the markup.

/** One cell of a card's grid by its `data-cell` id (a guard: two of one id is a failure), or null when it is not drawn. */
function maybeCell(html: string, id: string): string | null {
  const all = byTestId(html, "cricket-card-cell").filter((c) => attrOf(c, "data-cell") === id);
  if (all.length > 1) throw new Error(`two cells "${id}"`);
  return all[0] ?? null;
}
const cellIds = (html: string): string[] => byTestId(html, "cricket-card-cell").map((c) => attrOf(c, "data-cell")!);
/** The same, but a cell that is not drawn is an error naming the cells that are (so a red reads as the absence it is). */
function cellOf(html: string, id: string): string {
  const c = maybeCell(html, id);
  if (c === null) throw new Error(`expected a "${id}" cell; the card draws [${cellIds(html).join(", ")}]`);
  return c;
}
const part = (cell: string, id: "label" | "value" | "sub" | "team" | "overs"): string | null => {
  const found = byTestId(cell, `cricket-cell-${id}`);
  return found.length === 0 ? null : textOf(found[0]!);
};
/** The engine's bowling figures in the order the over card draws them: overs-maidens-runs-wickets. */
const figures = (b: { overs: string; maidens: number | null; runs: number; wickets: number }): string =>
  [b.overs, ...(b.maidens === null ? [] : [b.maidens]), b.runs, b.wickets].join("-");

// =====================================================================================================================
describe("the over card (spec §6.3, mock v4 frame 6 as v5 §5 lays it out: 2 x 2)", () => {
  it("OVER n · runs, the chips of the over, and the card's four figures, in the pinned order", () => {
    const l = firstOver();
    const sc = l.scorecard();
    const over = sc.innings.at(-1)!.overs.at(-1)!;
    expect(over.balls.length, "premise: the engine logged seven deliveries (six legal and a wide)").toBe(7);
    const frame = overOn(l);
    const html = draw(frame);
    const card = oneByTestId(html, "cricket-over-card");
    expect(attrOf(card, "data-moment"), "keyed by the moment's id").toBe(momentIdOf(overMoment(frame)));
    expect(textOf(oneByTestId(card, "cricket-card-kicker"))).toBe(EN["overlay.cricket.endOfOver"]);
    expect(textOf(oneByTestId(card, "cricket-over-title")), "OVER n, n the engine's over number").toBe(en("overlay.cricket.over", { over: over.number }));
    expect(textOf(oneByTestId(card, "cricket-over-runs-n"))).toBe(String(over.runs));
    expect(over.runs, "premise: more than one run, so the plural word").toBeGreaterThan(1);
    expect(textOf(oneByTestId(card, "cricket-over-runs-word"))).toBe(EN["overlay.cricket.runs.other"]);
    // The chips: the spec's notation (§6.3 "1 4 wd • W 6"), one per delivery, wide and all, in the over's order.
    expect(byTestId(card, "cricket-over-chip").map(textOf)).toEqual(["1", "wd", "4", "·", "W", "6", "1"]);
    expect(byTestId(card, "cricket-over-chip").map((c) => attrOf(c, "data-kind"))).toEqual(over.balls.map((g) => g.kind));
    expect(cellIds(card), "BOWLER, SCORE (row one), then the batting-first run rate and the partnership (row two)").toEqual([
      "bowler",
      "score",
      "runRate",
      "partnership",
    ]);
  });

  it("one run reads RUN, no runs reads RUNS (a maiden): the singular and the plural words, both from the dictionary", () => {
    let checked = 0;
    for (const [balls, word] of [
      [[1, 0, 0, 0, 0, 0], "overlay.cricket.runs.one"],
      [[0, 0, 0, 0, 0, 0], "overlay.cricket.runs.other"],
    ] as const) {
      const l = new CricketLedger(T4);
      for (const bat of balls) l.ball({ bat });
      const over = l.scorecard().innings.at(-1)!.overs.at(-1)!;
      expect(over.runs, "premise: the engine's runs for the over").toBe(balls[0]);
      const card = oneByTestId(draw(overOn(l)), "cricket-over-card");
      expect(textOf(oneByTestId(card, "cricket-over-runs-n"))).toBe(String(over.runs));
      expect(textOf(oneByTestId(card, "cricket-over-runs-word")), `${over.runs} runs`).toBe(EN[word]);
      checked++;
    }
    expect(checked, "anti-vacuity: the singular and the plural").toBe(2);
  });

  it("BOWLER: the over's bowler, initial + surname, and his figures overs-maidens-runs-wickets as the engine states them", () => {
    const l = firstOver();
    const sc = l.scorecard();
    const inn = sc.innings.at(-1)!;
    const over = inn.overs.at(-1)!;
    const line = inn.bowling.find((b) => b.person === over.bowler)!;
    const cell = cellOf(draw(overOn(l)), "bowler");
    expect(part(cell, "label")).toBe(EN["overlay.cricket.bowler"]);
    expect(part(cell, "value")).toBe(ruled(NAMES[line.person]!));
    expect(part(cell, "sub")).toBe(figures(line));
    expect(line.maidens, "premise: the engine states maidens at this fidelity").not.toBeNull();
  });

  it("a SPLIT over (Law 17.8): the bowler is the one who FINISHED it, with his own figures — never the first", () => {
    const l = new CricketLedger(T4);
    l.ball({ bat: 1 });
    l.ball({ bat: 2 });
    l.ball();
    const away = [...l.lineups.away.slots].sort((a, b) => (a.orderNo ?? 0) - (b.orderNo ?? 0)).map((x) => x.personId);
    const relief = away.at(-3)!;
    l.push("cricket.bowler.change", { bowler: relief, reason: "incapacitated" });
    l.ball({ bat: 4, boundary: 4 });
    l.ball();
    l.ball({ bat: 1 });
    const inn = l.scorecard().innings.at(-1)!;
    const over = inn.overs.at(-1)!;
    expect(over.bowlers, "premise: the engine logged the split").toHaveLength(2);
    expect(over.bowlers!.at(-1), "premise: the relief finished it").toBe(relief);
    expect(over.bowler, "premise: `bowler` stays the over's first").not.toBe(relief);
    const finisher = inn.bowling.find((b) => b.person === relief)!;
    const starter = inn.bowling.find((b) => b.person === over.bowler)!;
    expect(figures(finisher), "premise: the two bowlers' figures differ").not.toBe(figures(starter));
    const cell = cellOf(draw(overOn(l)), "bowler");
    expect(part(cell, "value")).toBe(ruled(NAMES[relief]!));
    expect(part(cell, "sub")).toBe(figures(finisher));
  });

  it("SCORE: the closed over's score drawn 158-5, the batting side's FULL name, and the overs of that over", () => {
    const l = firstOver();
    const inn = l.scorecard().innings.at(-1)!;
    const over = inn.overs.at(-1)!;
    const row = SIDES.findIndex((s) => s.id === inn.side);
    const cell = cellOf(draw(overOn(l)), "score");
    expect(part(cell, "label")).toBe(EN["overlay.cricket.score"]);
    expect(part(cell, "value"), "the engine's score after the over, in the spec's `146-4` form").toBe(`${over.scoreAfter.runs}-${over.scoreAfter.wickets}`);
    expect(part(cell, "team"), "R22: the team is the FULL name, never its code").toBe(SIDES[row]!.name);
    expect(part(cell, "overs"), "the overs the engine states for the innings at that boundary").toContain(inn.total.overs);
    expect(part(cell, "overs")).toContain(EN["overlay.cricket.ov"]);
  });

  it("TO WIN chasing: NEED n FROM b and the RRR the engine states; the chasing side's name; never the run rate", () => {
    const l = chaseOver();
    const sc = l.scorecard();
    const live = sc.live!;
    const inn = sc.innings.at(-1)!;
    expect(live.needRuns, "premise: a chase").not.toBeNull();
    expect(live.ballsLeft).not.toBeNull();
    expect(live.rrr).not.toBeNull();
    const html = draw(overOn(l));
    expect(cellIds(html), "TO WIN replaces the run rate").toEqual(["bowler", "score", "toWin", "partnership"]);
    const cell = cellOf(html, "toWin");
    expect(part(cell, "label")).toBe(EN["overlay.cricket.toWin"]);
    expect(part(cell, "value")).toBe(en("overlay.cricket.needFrom", { runs: live.needRuns!, balls: live.ballsLeft! }));
    expect(part(cell, "sub")).toBe(`${EN["overlay.cricket.rrr"]} ${rate(live.rrr!)}`);
    const score = cellOf(html, "score");
    expect(part(score, "team"), "the CHASING side's name").toBe(SIDES.find((s) => s.id === inn.side)!.name);
    expect(inn.side, "premise: the chase is the away side's").toBe("A");
  });

  it("RUN RATE batting first: the CRR the engine states, under the RUN RATE label; no TO WIN", () => {
    const l = firstOver();
    const live = l.scorecard().live!;
    expect(live.needRuns, "premise: batting first").toBeNull();
    expect(live.crr, "premise: the engine states a run rate").not.toBeNull();
    const cell = cellOf(draw(overOn(l)), "runRate");
    expect(part(cell, "label")).toBe(EN["overlay.cricket.runRate"]);
    expect(part(cell, "value")).toBe(rate(live.crr!));
    expect(part(cell, "sub")).toBeNull();
  });

  it("a revised chase says how it was set in the TO WIN line (owner ruling 2026-09-10): DLS, Revised, or nothing", () => {
    const base = overOn(chaseOver());
    const detail = (base.live.summary as { detail: Record<string, unknown> }).detail;
    let checked = 0;
    for (const [source, word] of [["dls", EN["overlay.chase.dls"]!], ["manual", EN["overlay.chase.revised"]!], [null, null]] as const) {
      const summary = { ...(base.live.summary as object), detail: { ...detail, targetSource: source } };
      const face = { ...base.faces.cricket!, summary: summary as never };
      const sub = part(cellOf(draw({ ...base, faces: { ...base.faces, cricket: face } }), "toWin"), "sub")!;
      if (word === null) {
        expect(sub, "no marker").not.toContain(EN["overlay.chase.dls"]);
        expect(sub).not.toContain(EN["overlay.chase.revised"]);
      } else {
        expect(sub.endsWith(` · ${word}`), `${String(source)}: ${sub}`).toBe(true);
      }
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("P'SHIP: the partnership's runs (balls) as the engine states them, and the two batters at the crease, initial + surname", () => {
    const l = firstOver();
    const sc = l.scorecard();
    const live = sc.live!;
    expect(live.partnership, "premise: the engine states a partnership").not.toBeNull();
    const cell = cellOf(draw(overOn(l)), "partnership");
    expect(part(cell, "label")).toBe(EN["overlay.cricket.partnership"]);
    expect(part(cell, "value")).toBe(`${live.partnership!.runs} (${live.partnership!.balls})`);
    expect(part(cell, "sub")).toBe([live.striker!, live.nonStriker!].map((p) => ruled(NAMES[p]!)).join(", "));
  });

  it("the innings' LAST over (the innings closes with it): no live innings, so no TO WIN and no P'SHIP — SCORE and BOWLER still draw", () => {
    const l = new CricketLedger({ ballsPerInnings: 6, minOversForResult: 1 });
    // The sixth legal ball ends a six-ball innings by itself (the ledger's own `closeInnings` would bowl a second innings).
    for (const bat of [1, 0, 2, 0, 4, 1]) l.ball({ bat, ...(bat === 4 ? { boundary: 4 as const } : {}) });
    const sc = l.scorecard();
    expect(sc.innings.length, "premise: one innings, closed by its quota").toBe(1);
    expect(sc.live, "premise: the engine states no live innings").toBeNull();
    const frame = overOn(l);
    expect(frame.faces.cricket!.cricketLive ?? null, "premise: the face carries no crease").toBeNull();
    const html = draw(frame);
    const over = sc.innings[0]!.overs.at(-1)!;
    expect(cellIds(html)).toEqual(["bowler", "score"]);
    expect(part(cellOf(html, "score"), "value")).toBe(`${over.scoreAfter.runs}-${over.scoreAfter.wickets}`);
    expect(part(cellOf(html, "score"), "team"), "the closed innings' side, named by the break").toBe(SIDES.find((s) => s.id === sc.innings[0]!.side)!.name);
  });

  it("a crease of ANOTHER innings is not this over's: the face's chase and partnership are dropped (the guard's own row)", () => {
    const frame = overOn(chaseOver());
    const crease = frame.faces.cricket!.cricketLive!;
    expect(crease.inningsIndex, "premise: the crease is the over's innings").toBe(frame.faces.cricket!.lastClosedOver!.inningsIndex);
    expect(cellIds(draw(frame)), "premise: the same innings keeps them").toContain("toWin");
    const moved = { ...frame.faces.cricket!, cricketLive: { ...crease, inningsIndex: crease.inningsIndex + 1 } };
    expect(cellIds(draw({ ...frame, faces: { ...frame.faces, cricket: moved } }))).toEqual(["bowler", "score"]);
    // The same guard on the break: a break of another innings does not name this over's side.
    const oneOver = new CricketLedger({ ballsPerInnings: 6, minOversForResult: 1 });
    for (const bat of [1, 0, 2, 0, 4, 1]) oneOver.ball({ bat });
    const closedFrame = overOn(oneOver);
    const brk = closedFrame.faces.cricket!.cricketInningsBreak!;
    expect(part(cellOf(draw(closedFrame), "score"), "team"), "premise: the break of the over's own innings names its side").not.toBeNull();
    const other = { ...closedFrame.faces.cricket!, cricketInningsBreak: { ...brk, inningsIndex: brk.inningsIndex + 1 } };
    expect(part(cellOf(draw({ ...closedFrame, faces: { ...closedFrame.faces, cricket: other } }), "score"), "team")).toBeNull();
  });

  it("a second over carries ITS numbers, not the first's (second call; keyed by the moment)", () => {
    const l = firstOver();
    const first = overOn(l);
    const second = (() => {
      for (const bat of [2, 0, 1, 0, 0, 4]) l.ball({ bat, ...(bat === 4 ? { boundary: 4 as const } : {}) });
      return overOn(l);
    })();
    const overs = l.scorecard().innings.at(-1)!.overs;
    expect(overs.length, "premise: two overs").toBe(2);
    expect(attrOf(oneByTestId(draw(first), "cricket-over-card"), "data-moment")).not.toBe(attrOf(oneByTestId(draw(second), "cricket-over-card"), "data-moment"));
    expect(textOf(oneByTestId(draw(second), "cricket-over-title"))).toBe(en("overlay.cricket.over", { over: overs[1]!.number }));
    expect(textOf(oneByTestId(draw(second), "cricket-over-runs-n"))).toBe(String(overs[1]!.runs));
    expect(overs[1]!.runs, "premise: the two overs differ").not.toBe(overs[0]!.runs);
    expect(textOf(oneByTestId(draw(first), "cricket-over-title"))).toBe(en("overlay.cricket.over", { over: overs[0]!.number }));
  });

  it("R22: the bowler and the partnership names read initial + surname, a masked name is drawn as it came, the team is whole", () => {
    const l = firstOver();
    const sc = l.scorecard();
    const live = sc.live!;
    const closed = sc.innings.at(-1)!.overs.at(-1)!;
    const stress = draw(overOn(l, { names: STRESS_NAMES, sides: STRESS_SIDES }));
    expect(textOf(oneByTestId(cellOf(stress, "score"), "cricket-cell-team")), "the 43-character team, unshortened").toBe(STRESS_SIDES[0].name);
    const bowler = ruled(STRESS_NAMES[closed.bowler!]!);
    expect(part(cellOf(stress, "bowler"), "value")).toBe(bowler);
    expect(part(cellOf(stress, "partnership"), "sub")).toBe([live.striker!, live.nonStriker!].map((p) => ruled(STRESS_NAMES[p]!)).join(", "));
    const masked = draw(overOn(l, { masked: new Set([closed.bowler!]) }));
    expect(part(cellOf(masked, "bowler"), "value"), "a masked name is drawn as the consent layer sent it").toBe(NAMES[closed.bowler!]);
  });

  it("a bowler the line-up never named: a sole bowler's cell is not built (the loader drops him), a split over's keeps his figures and loses his name", () => {
    const l = firstOver();
    const bowler = l.scorecard().innings.at(-1)!.overs.at(-1)!.bowler!;
    const rest = (without: string) => Object.fromEntries(Object.entries(NAMES).filter(([id]) => id !== without));
    const sole = draw(overOn(l, { names: rest(bowler) }));
    expect(cellIds(sole), "the sole bowler has no name: no BOWLER cell, the rest still draw").toEqual(["score", "runRate", "partnership"]);
    // A split over: the finisher is unnamed, the starter is named — his figures ride the wire in `bowlers`, without a name.
    const split = new CricketLedger(T4);
    split.ball({ bat: 1 });
    split.ball();
    const away = [...split.lineups.away.slots].sort((a, b) => (a.orderNo ?? 0) - (b.orderNo ?? 0)).map((x) => x.personId);
    const relief = away.at(-3)!;
    split.push("cricket.bowler.change", { bowler: relief, reason: "incapacitated" });
    for (const bat of [2, 0, 1, 0]) split.ball({ bat });
    const inn = split.scorecard().innings.at(-1)!;
    expect(inn.overs.at(-1)!.bowlers?.at(-1), "premise: the relief finished the split over").toBe(relief);
    const cell = cellOf(draw(overOn(split, { names: rest(relief) })), "bowler");
    expect(part(cell, "value"), "no name on the wire, no name drawn").toBeNull();
    expect(part(cell, "sub"), "his own figures").toBe(figures(inn.bowling.find((b) => b.person === relief)!));
  });

  it("R40: a read on which the cricket source fell back keeps the over card whole — the chase and the partnership are the FACE's", () => {
    const good = overOn(chaseOver());
    const stale: OverlayFrame = { ...good, live: fellBackSnapshot(good.live, ["cricket"]), faces: { plan: null, cricket: good.live } };
    expect(stale.live.cricketLive ?? null, "premise: the stale read carries no crease").toBeNull();
    expect(stale.live.lastClosedOver ?? null, "premise: nor a closed over").toBeNull();
    const html = draw(stale);
    expect(cellIds(html), "the face's cells, all four").toEqual(["bowler", "score", "toWin", "partnership"]);
    expect(oneByTestId(html, "cricket-over-card"), "the same card the good read draws").toBe(oneByTestId(draw(good), "cricket-over-card"));
  });

  it("no cricket face (a mount whose cricket read fell back) with the card on air: the over's own payload still draws — its chips, its score — and nothing is guessed", () => {
    const good = overOn(chaseOver());
    const bare = draw({ ...good, faces: { plan: null, cricket: null } });
    const card = oneByTestId(bare, "cricket-over-card");
    expect(byTestId(card, "cricket-over-chip").length, "the chips").toBeGreaterThan(0);
    expect(cellIds(card), "no crease, no chase, no partnership, no side to name").toEqual(["bowler", "score"]);
    expect(byTestId(card, "cricket-cell-team"), "no team is guessed").toEqual([]);
  });
});

// =====================================================================================================================
describe("the batter card (P3: the line whose ORDER is the moment's batterOrder)", () => {
  it("AT THE CREASE: the arrival's name, runs (balls), FOURS, SIXES, STRIKE RATE and P'SHIP — the engine's own line", () => {
    const { l } = arrival();
    l.ball({ bat: 4, boundary: 4 });
    l.ball({ bat: 6, boundary: 6 });
    const frame = batterOn(l);
    const sc = l.scorecard();
    const order = batterMoment(frame).batterOrder!;
    expect(order, "premise: the third batter").toBe(3);
    const line = sc.innings.at(-1)!.batting.find((b) => b.order === order)!;
    expect([line.fours, line.sixes], "premise: the arrival hit a four and a six").toEqual([1, 1]);
    const html = draw(frame);
    const card = oneByTestId(html, "cricket-batter-card");
    expect(textOf(oneByTestId(card, "cricket-card-kicker"))).toBe(EN["overlay.cricket.atTheCrease"]);
    expect(textOf(oneByTestId(card, "cricket-card-name"))).toBe(ruled(NAMES[line.person]!));
    expect(textOf(oneByTestId(card, "cricket-card-runs"))).toBe(String(line.runs));
    expect(textOf(oneByTestId(card, "cricket-card-balls"))).toBe(`(${line.balls})`);
    expect(cellIds(card), "FOURS, SIXES, STRIKE RATE, P'SHIP").toEqual(["fours", "sixes", "strikeRate", "partnership"]);
    expect(part(cellOf(card, "fours"), "label")).toBe(EN["overlay.cricket.fours"]);
    expect(part(cellOf(card, "fours"), "value")).toBe(String(line.fours));
    expect(part(cellOf(card, "sixes"), "label")).toBe(EN["overlay.cricket.sixes"]);
    expect(part(cellOf(card, "sixes"), "value")).toBe(String(line.sixes));
    expect(part(cellOf(card, "strikeRate"), "label")).toBe(EN["overlay.cricket.strikeRate"]);
    expect(line.strikeRate, "premise: the engine states a strike rate").not.toBeNull();
    expect(part(cellOf(card, "strikeRate"), "value"), "one decimal").toBe(line.strikeRate!.toFixed(1));
    const p = sc.live!.partnership!;
    expect(part(cellOf(card, "partnership"), "label")).toBe(EN["overlay.cricket.partnership"]);
    expect(part(cellOf(card, "partnership"), "value")).toBe(`${p.runs} (${p.balls})`);
  });

  it("P3: the card's line is found by ORDER — the arrival, once he has crossed to the non-striker's end, is still the card's batter", () => {
    const { l } = arrival();
    const raised = batterMoment(cricketFrame(l));
    l.ball({ bat: 1 });
    const later = cricketFrame(l);
    const live = later.faces.cricket!.cricketLive!;
    const sc = l.scorecard();
    const line = sc.innings.at(-1)!.batting.find((b) => b.order === raised.batterOrder)!;
    expect(live.batters.findIndex((b) => b.order === raised.batterOrder), "premise: the arrival is the SECOND of the pair now").toBe(1);
    const card = oneByTestId(draw(onAir(later, raised)), "cricket-batter-card");
    expect(textOf(oneByTestId(card, "cricket-card-name")), "by order, not by position").toBe(ruled(NAMES[line.person]!));
    expect(textOf(oneByTestId(card, "cricket-card-runs"))).toBe(String(line.runs));
    expect(line.person, "premise: not the striker's name").not.toBe(sc.live!.striker);
  });

  it("no line for that order at the crease → nothing drawn (not a blank box)", () => {
    const { l } = arrival();
    const frame = cricketFrame(l);
    const raised = batterMoment(frame);
    expect(byTestId(draw(onAir(frame, raised)), "cricket-batter-card").length, "premise: his own order draws").toBe(1);
    const html = draw(onAir(frame, { ...raised, batterOrder: 9 }));
    expect(byTestId(html, "cricket-batter-card")).toEqual([]);
    expect(html, "no card element at all").not.toContain("cx-card");
  });

  it("a stat the engine cannot state is not drawn: FOURS, SIXES, STRIKE RATE and P'SHIP each leave their own cell, never a dash", () => {
    const { l } = arrival();
    l.ball({ bat: 2 });
    const frame = batterOn(l);
    const face = frame.faces.cricket!;
    const crease = face.cricketLive!;
    const order = batterMoment(frame).batterOrder!;
    const edit = (c: typeof crease) => draw({ ...frame, faces: { ...frame.faces, cricket: { ...face, cricketLive: c } } });
    const all = ["fours", "sixes", "strikeRate", "partnership"];
    expect(cellIds(edit(crease))).toEqual(all);
    let checked = 0;
    for (const drop of all) {
      const c =
        drop === "partnership"
          ? { ...crease, partnership: null }
          : { ...crease, batters: crease.batters.map((b) => (b.order === order ? { ...b, [drop]: null } : b)) };
      expect(cellIds(edit(c)), `without ${drop}`).toEqual(all.filter((x) => x !== drop));
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("a batter the line-up never named is no card: nothing is drawn, not a card with no name", () => {
    const { l } = arrival();
    const frame = batterOn(l);
    const line = l.scorecard().innings.at(-1)!.batting.find((b) => b.order === 3)!;
    expect(byTestId(draw(frame), "cricket-batter-card").length, "premise: named, it draws").toBe(1);
    const face = frame.faces.cricket!;
    const nameless = { ...face, cricketLive: { ...face.cricketLive!, batters: face.cricketLive!.batters.map((b) => (b.order === 3 ? { ...b, name: undefined } : b)) } };
    const html = draw({ ...frame, faces: { ...frame.faces, cricket: nameless } });
    expect(byTestId(html, "cricket-batter-card")).toEqual([]);
    expect(html).not.toContain("cx-card");
    expect(line.person, "premise: the engine knows him").toBeTruthy();
  });

  it("another innings: the chase's first wicket cards its own arrival, with that innings' line", () => {
    const l = new CricketLedger(T4);
    l.ball({ bat: 6, boundary: 6 });
    l.closeInnings();
    l.ball({ bat: 1 });
    l.ball({ out: true });
    const frame = batterOn(l);
    const sc = l.scorecard();
    expect(frame.faces.cricket!.cricketLive!.inningsIndex, "premise: the second innings").toBe(1);
    const order = batterMoment(frame).batterOrder!;
    const line = sc.innings[1]!.batting.find((b) => b.order === order)!;
    const card = oneByTestId(draw(frame), "cricket-batter-card");
    expect(textOf(oneByTestId(card, "cricket-card-name"))).toBe(ruled(NAMES[line.person]!));
    expect(line.person.startsWith("A-"), "premise: an AWAY batter").toBe(true);
  });

  it("R22: the name is initial + surname (a 30-character name whole inside its FIT box), a masked name as it came", () => {
    const { l } = arrival();
    const line = l.scorecard().innings.at(-1)!.batting.find((b) => b.order === 3)!;
    const named = { ...STRESS_NAMES, [line.person]: "Alexandra Kowalczyk-Fitzgerald" };
    const name = oneByTestId(draw(batterOn(l, { names: named })), "cricket-card-name");
    expect(textOf(name)).toBe("A. Kowalczyk-Fitzgerald");
    expect(classesOf(name), "inside a FIT box").toContain("cx-fit");
    const masked = draw(batterOn(l, { masked: new Set([line.person]) }));
    expect(textOf(oneByTestId(masked, "cricket-card-name")), "a masked name is not shortened again").toBe(NAMES[line.person]);
  });

  // R40 (round 12, r9-I1): the card is drawn from the sticky cricket FACE, never from `live`.
  it("R40: a read on which the cricket source fell back keeps the card's line (the last good face), and the next good read moves it", () => {
    const { l } = arrival();
    const good = batterOn(l);
    const order = batterMoment(good).batterOrder!;
    const goodLine = l.scorecard().innings.at(-1)!.batting.find((b) => b.order === order)!;
    l.ball({ bat: 4, boundary: 4 });
    const next = cricketFrame(l);
    const nextLine = l.scorecard().innings.at(-1)!.batting.find((b) => b.order === order)!;
    expect(nextLine.runs, "premise: the line moved").not.toBe(goodLine.runs);
    const stale: OverlayFrame = { ...next, live: fellBackSnapshot(next.live, ["cricket"]), faces: { plan: null, cricket: good.live }, onAir: good.onAir, phase: "hold" };
    expect(stale.live.cricketLive, "premise: the stale read carries no crease").toBeNull();
    const runs = (f: OverlayFrame) => textOf(oneByTestId(draw(f), "cricket-card-runs"));
    expect(runs(stale), "the last good face's line").toBe(String(goodLine.runs));
    expect(runs({ ...stale, faces: { plan: null, cricket: next.live } }), "the fresh face moves it").toBe(String(nextLine.runs));
  });

  it("R40 pair: no cricket face (a mount on a fallback) with the card on air → nothing drawn, not a blank box", () => {
    const { l } = arrival();
    const frame = batterOn(l);
    expect(byTestId(draw(frame), "cricket-batter-card").length, "premise: with the face it draws").toBe(1);
    const bare = draw({ ...frame, faces: { plan: null, cricket: null } });
    expect(byTestId(bare, "cricket-batter-card")).toEqual([]);
    expect(bare).not.toContain("cx-card");
  });
});

// =====================================================================================================================
describe("the innings card", () => {
  it("INNINGS BREAK: the side that batted (FULL name), its total, its overs, and the TARGET the engine states for the chase", () => {
    const l = breakLedger();
    const frame = inningsOn(l);
    const sc = l.scorecard();
    const brk = frame.faces.cricket!.cricketInningsBreak!;
    const inn = sc.innings[brk.inningsIndex]!;
    const row = SIDES.findIndex((s) => s.id === inn.side);
    const opened = l.fork();
    opened.ball();
    const target = opened.scorecard().live!.target!;
    expect(target, "premise: the engine states the chase's target").toEqual(expect.any(Number));
    const card = oneByTestId(draw(frame), "cricket-innings-card");
    expect(textOf(oneByTestId(card, "cricket-card-kicker"))).toBe(EN["overlay.cricket.inningsBreak"]);
    expect(textOf(oneByTestId(card, "cricket-card-name")), "R22: the FULL team name").toBe(SIDES[row]!.name);
    expect(textOf(oneByTestId(card, "cricket-innings-score"))).toBe(`${inn.total.runs}-${inn.total.wickets}`);
    // The overs are the engine's scorecard's for that innings, "4.0" for a closed four-over innings - the strip pill's own rule
    // (T9: a whole over reads N.0, as mock v4/v5 draw it; the model's summary line writes it bare, "(4)"), so one screen never
    // says "4.0 OV" in the pill and "4 OV" on the card.
    const sub = frame.model.sides[row]!.sub!;
    expect(sub, "premise: the closed innings' line").toMatch(/^\(\d/);
    expect(inn.total.overs, "premise: a closed four-over innings is a whole number of overs, written N.0 by the scorecard").toMatch(/^\d+\.0$/);
    expect(textOf(oneByTestId(card, "cricket-innings-overs"))).toBe(`${inn.total.overs} ${EN["overlay.cricket.ov"]}`);
    expect(textOf(oneByTestId(card, "cricket-innings-target"))).toBe(en("overlay.cricket.target", { target }));
  });

  it("no TARGET line when the engine states none (the next innings is not the chase, a DLS or revised break): the card draws cleanly without it", () => {
    const l = new CricketLedger({ inningsPerSide: 2, ballsPerInnings: null });
    l.ball({ bat: 2 });
    l.push("cricket.innings.declare", {});
    l.ball({ bat: 3 });
    l.push("cricket.innings.declare", {});
    const frame = inningsOn(l);
    const brk = frame.faces.cricket!.cricketInningsBreak!;
    expect(brk.target, "premise: innings 2's break states no target").toBeNull();
    const inn = l.scorecard().innings[brk.inningsIndex]!;
    const html = draw(frame);
    const card = oneByTestId(html, "cricket-innings-card");
    expect(byTestId(card, "cricket-innings-target")).toEqual([]);
    expect(card, "no stray target word or number").not.toContain(EN["overlay.cricket.target"]!.replace("{target}", ""));
    expect(textOf(oneByTestId(card, "cricket-card-name")), "the side still named").toBe(SIDES[1]!.name);
    expect(textOf(oneByTestId(card, "cricket-innings-score"))).toBe(`${inn.total.runs}-${inn.total.wickets}`);
    expect(textOf(card), "no null, NaN or undefined leaks into the card").not.toMatch(/null|NaN|undefined/);
  });

  it("a break that names no side keeps the card clean: the score and INNINGS BREAK, no name and no overs", () => {
    const frame = inningsOn(breakLedger());
    const face = frame.faces.cricket!;
    const { side: _side, ...rest } = face.cricketInningsBreak!;
    void _side;
    const card = oneByTestId(draw({ ...frame, faces: { ...frame.faces, cricket: { ...face, cricketInningsBreak: rest } } }), "cricket-innings-card");
    expect(byTestId(card, "cricket-card-name")).toEqual([]);
    expect(byTestId(card, "cricket-innings-overs")).toEqual([]);
    expect(byTestId(card, "cricket-innings-score").length).toBe(1);
  });

  it("a break with neither a side nor an innings to total is no card: nothing is drawn", () => {
    const frame = inningsOn(breakLedger());
    const face = frame.faces.cricket!;
    const { side: _side, ...rest } = face.cricketInningsBreak!;
    void _side;
    const empty = { ...face, cricketInningsBreak: { ...rest, inningsIndex: 7 } };
    expect(byTestId(draw({ ...frame, faces: { ...frame.faces, cricket: empty } }), "cricket-innings-card")).toEqual([]);
  });

  it("R40: a read on which the cricket source fell back keeps the card's break and its target (the face's, never `live`'s)", () => {
    const l = breakLedger();
    const good = inningsOn(l);
    const target = good.faces.cricket!.cricketInningsBreak!.target!;
    const opened = l.fork();
    opened.ball();
    expect(opened.scorecard().live!.target, "premise: the engine's target").toBe(target);
    const stale: OverlayFrame = { ...good, live: fellBackSnapshot(good.live, ["cricket"]), faces: { plan: null, cricket: good.live } };
    expect(stale.live.cricketInningsBreak, "premise: the stale read names no break").toBeNull();
    const card = oneByTestId(draw(stale), "cricket-innings-card");
    expect(textOf(oneByTestId(card, "cricket-innings-target"))).toBe(en("overlay.cricket.target", { target }));
    expect(textOf(oneByTestId(card, "cricket-innings-score")), "the score is the face's too").toBe(
      `${good.live.cricket!.innings[0]!.runs}-${good.live.cricket!.innings[0]!.wickets}`,
    );
  });

  it("R40 pair: no cricket face, or a face with no break, with the card on air → nothing drawn", () => {
    const frame = inningsOn(breakLedger());
    expect(byTestId(draw(frame), "cricket-innings-card").length, "premise: with the face it draws").toBe(1);
    const noFace = draw({ ...frame, faces: { plan: null, cricket: null } });
    expect(byTestId(noFace, "cricket-innings-card")).toEqual([]);
    expect(noFace).not.toContain("cx-card");
    const face = frame.faces.cricket!;
    expect(draw({ ...frame, faces: { plan: null, cricket: { ...face, cricketInningsBreak: null } } })).not.toContain("cx-card");
  });

  it("R22: a 43-character team name is drawn whole, inside a FIT box", () => {
    const name = oneByTestId(draw(inningsOn(breakLedger(), { sides: STRESS_SIDES })), "cricket-card-name");
    expect(textOf(name)).toBe(STRESS_SIDES[0].name);
    expect(classesOf(name)).toContain("cx-fit");
  });
});

// =====================================================================================================================
describe("the match tag (R9; R22: full team names)", () => {
  const SLATE = { competition: "Summer T20 Cup", stage: "Semi-final" };

  it("drawn iff frame.matchTag.visible — the label and the two FULL team names, `v` lower case (the mock's form)", () => {
    const l = new CricketLedger(T4);
    l.ball({ bat: 1 });
    const frame = cricketFrame(l, { slateMeta: SLATE });
    const text = (visible: boolean) => byTestId(draw({ ...frame, matchTag: { text: "", visible } }), "cricket-match-tag");
    expect(text(false), "hidden by default").toEqual([]);
    const tags = text(true);
    expect(tags.length).toBe(1);
    expect(textOf(tags[0]!), "the stage over the competition, upper-cased, then the full names").toBe(
      `SEMI-FINAL · ${SIDES[0].name.toUpperCase()} v ${SIDES[1].name.toUpperCase()}`,
    );
  });

  it("the competition stands in for a missing stage; with neither, the names alone", () => {
    const l = new CricketLedger(T4);
    const draws = (slateMeta?: { competition?: string; stage?: string }) =>
      textOf(oneByTestId(draw({ ...cricketFrame(l, slateMeta === undefined ? {} : { slateMeta }), matchTag: { text: "", visible: true } }), "cricket-match-tag"));
    const names = `${SIDES[0].name.toUpperCase()} v ${SIDES[1].name.toUpperCase()}`;
    expect(draws({ competition: SLATE.competition })).toBe(`${SLATE.competition.toUpperCase()} · ${names}`);
    expect(draws()).toBe(names);
    expect(draws({})).toBe(names);
  });

  it("R22 / v5 L4: the 43-character team and its opponent are drawn whole in one FIT box (never the code)", () => {
    const l = new CricketLedger(T4);
    const frame = cricketFrame(l, { sides: STRESS_SIDES, slateMeta: SLATE });
    const tag = oneByTestId(draw({ ...frame, matchTag: { text: "", visible: true } }), "cricket-match-tag");
    expect(textOf(tag)).toBe(`SEMI-FINAL · ${STRESS_SIDES[0].name.toUpperCase()} v ${STRESS_SIDES[1].name.toUpperCase()}`);
    expect(byTestId(tag, "cricket-match-tag-text").length, "one FIT line").toBe(1);
    expect(classesOf(oneByTestId(tag, "cricket-match-tag-text"))).toContain("cx-fit");
  });

  it("sits with the over card and the innings card, as the core's visibility rule hands it (the frame's flag, read — not decided here)", () => {
    const over = overOn(firstOver(), { slateMeta: SLATE });
    expect(byTestId(draw({ ...over, matchTag: { text: "", visible: true } }), "cricket-match-tag").length).toBe(1);
    expect(byTestId(draw({ ...over, matchTag: { text: "", visible: false } }), "cricket-match-tag").length).toBe(0);
    expect(byTestId(draw({ ...over, matchTag: { text: "", visible: false } }), "cricket-over-card").length, "the flag never removes the card").toBe(1);
  });
});

// =====================================================================================================================
describe("the toss card (Toss B: a card from the strip — plan Step 2, mock match-screens v2 option B)", () => {
  it("TOSS, the winner's coin and the moment's own headline", () => {
    const l = new CricketLedger(T4);
    const base = cricketFrame(l);
    const moment = tossCard(base);
    const toss = l.scorecard().toss!;
    const winner = SIDES.findIndex((s) => s.id === toss.wonBy);
    expect(winner, "premise: the home side won").toBe(0);
    const frame = onAir(base, moment);
    expect(frame.onAir!.kind, "premise: the core maps it to the toss").toBe("toss");
    const card = oneByTestId(draw(frame), "cricket-toss-card");
    expect(textOf(oneByTestId(card, "cricket-card-kicker"))).toBe(EN["overlay.toss.kicker"]);
    expect(textOf(oneByTestId(card, "cricket-toss-coin")), "the winner's initial").toBe(SIDES[winner]!.name[0]!.toUpperCase());
    expect(textOf(oneByTestId(card, "cricket-toss-headline"))).toBe(
      en("overlay.toss.wonAndElected", { team: SIDES[winner]!.name, choice: en(toss.elected === "bat" ? "overlay.toss.bat" : "overlay.toss.bowl") }),
    );
    expect(textOf(oneByTestId(card, "cricket-toss-headline")), "the headline is the producer's, verbatim").toBe(moment.headline);
  });

  it("the coin is the toss WINNER's initial, whichever side it is (a wire edit: the ledger helper's toss is always the home side's)", () => {
    const l = new CricketLedger(T4);
    const base = cricketFrame(l);
    const face = base.faces.cricket!;
    let checked = 0;
    for (const side of [0, 1] as const) {
      const edited = { ...face, cricketToss: { wonBySide: side, elected: "bowl" as const } };
      const frame = onAir({ ...base, faces: { ...base.faces, cricket: edited } }, tossCard({ ...base, faces: { ...base.faces, cricket: edited } }));
      expect(textOf(oneByTestId(draw(frame), "cricket-toss-coin")), `side ${side}`).toBe(SIDES[side]!.name[0]!.toUpperCase());
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("no toss on the cricket face: the card still airs on its headline, with no coin (never a coin for nobody)", () => {
    const l = new CricketLedger(T4);
    const base = cricketFrame(l);
    const frame = onAir(base, tossCard(base));
    const bare = draw({ ...frame, faces: { plan: null, cricket: null } });
    expect(textOf(oneByTestId(bare, "cricket-toss-headline"))).toBe(tossCard(base).headline);
    expect(byTestId(bare, "cricket-toss-coin")).toEqual([]);
  });

  it("a winner whose name is blank has no initial: no coin (never an empty disc), the headline still airs", () => {
    const l = new CricketLedger(T4);
    const blank = tossOn(l, { sides: [{ id: SIDES[0].id, name: "   " }, SIDES[1]] });
    expect(byTestId(draw(tossOn(l)), "cricket-toss-coin").length, "premise: a named winner has a coin").toBe(1);
    const html = draw(blank);
    expect(byTestId(html, "cricket-toss-coin")).toEqual([]);
    expect(byTestId(html, "cricket-toss-headline").length).toBe(1);
  });

  it("R40: a read on which the cricket source fell back keeps the coin (the face's toss; `live.cricketToss` is gone on that read)", () => {
    const good = tossOn(new CricketLedger(T4));
    const stale: OverlayFrame = { ...good, live: fellBackSnapshot(good.live, ["cricket"]), faces: { plan: null, cricket: good.live } };
    expect(stale.live.cricketToss ?? null, "premise: the stale read states no toss").toBeNull();
    expect(textOf(oneByTestId(draw(good), "cricket-toss-coin")), "premise: the good read draws the winner's coin").toBe(SIDES[0].name[0]!.toUpperCase());
    expect(textOf(oneByTestId(draw(stale), "cricket-toss-coin"))).toBe(SIDES[0].name[0]!.toUpperCase());
  });

  it("a long headline (the 43-character team) wraps inside the card — it is not a FIT line, and nothing is dropped from the DOM", () => {
    const l = new CricketLedger(T4);
    const base = cricketFrame(l, { sides: STRESS_SIDES });
    const moment = { ...tossCard(base), headline: en("overlay.toss.wonAndElected", { team: STRESS_SIDES[0].name, choice: en("overlay.toss.bowl") }) };
    const html = draw(onAir(base, moment));
    expect(textOf(oneByTestId(html, "cricket-toss-headline"))).toBe(moment.headline);
  });
});

// =====================================================================================================================
describe("every card, every phase: one card layer at a time, and never the over card beside a sponsor", () => {
  const LAYERS = ["cricket-moment", "cricket-over-card", "cricket-batter-card", "cricket-innings-card", "cricket-toss-card"];
  const PHASES: readonly Phase[] = ["in", "hold", "out"];
  const OVER_AND_SPONSOR = /data-testid="cricket-over-card"[\s\S]*data-testid="[^"]*sponsor|data-testid="[^"]*sponsor[^"]*"[\s\S]*data-testid="cricket-over-card"/;

  /** A frame per declared on-air kind, built where its data exists (the over card needs a closed over; the innings card, a
   *  break; the toss, a recorded toss before the first ball; the sponsor, the planner's own airing over the same over). */
  function frameFor(kind: OnAirItem["kind"]): OverlayFrame {
    switch (kind) {
      case "over-card":
        return overOn(firstOver());
      case "batter-card":
        return batterOn(arrival().l);
      case "innings-card": {
        const l = new CricketLedger(T4);
        l.ball({ bat: 1 });
        l.closeInnings();
        return inningsOn(l);
      }
      case "toss": {
        const base = cricketFrame(new CricketLedger(T4));
        return onAir(base, tossCard(base));
      }
      case "moment": {
        const l = new CricketLedger(T4);
        const four = l.ball({ bat: 4, boundary: 4 });
        const base = cricketFrame(l);
        const raised = momentsAt(base, four);
        expect(raised.length, "premise: the real cricket rule raises the FOUR").toBeGreaterThan(0);
        return { ...base, onAir: { kind: "moment", moment: raised[0]! } };
      }
      case "sponsor":
        return sponsorOn(firstOver(), fullCard("gold"));
      case "break-card":
        // Groups 1-2 (G1) added the kind to `OnAirItem`; cricket's design declares no break card (`draws` below is the loop's
        // source, so a design that started drawing one is refused here by name instead of being skipped).
        throw new Error("cricket's design draws a break card: build its frame here");
    }
  }

  it("draws at most one layer for every kind the design declares × every phase (counted), the declared card exactly once", () => {
    let checked = 0;
    let withCard = 0;
    let withSponsor = 0;
    for (const kind of CRICKET_DESIGN.draws) {
      for (const phase of PHASES) {
        const html = draw({ ...frameFor(kind), phase });
        const present = LAYERS.filter((id) => byTestId(html, id).length > 0);
        const counted = LAYERS.reduce((n, id) => n + byTestId(html, id).length, 0);
        expect(counted, `${kind} × ${phase}: layers drawn [${present.join(", ")}]`).toBeLessThanOrEqual(1);
        expect(html, `${kind} × ${phase}: the over card and a sponsor never both`).not.toMatch(OVER_AND_SPONSOR);
        if (kind !== "sponsor" && kind !== "moment") {
          expect(counted, `${kind} × ${phase}: its own card is drawn`).toBe(1);
          withCard++;
        }
        // The positive pair of "never both": the sponsor frame DOES draw the sponsor (a real planner airing, through the core's
        // mapper), so the over card's absence beside it is a fact about two drawn things, not about nothing drawn.
        if (kind === "sponsor") {
          expect(byTestId(html, "ovl-sponsor-card").length, `${kind} × ${phase}: the sponsor is drawn`).toBe(1);
          expect(byTestId(html, "cricket-over-card"), `${kind} × ${phase}: and the over card is not`).toEqual([]);
          withSponsor++;
        }
        checked++;
      }
    }
    console.log(`[T6b s1 never-both] frames checked: ${checked}, with their card drawn: ${withCard}, with a sponsor drawn: ${withSponsor}`);
    expect(checked, "kinds x phases, read from the design's own draws").toBe(CRICKET_DESIGN.draws.length * PHASES.length);
    expect(withCard, "anti-vacuity: the four cards").toBe(4 * PHASES.length);
    expect(withSponsor, "anti-vacuity: the sponsor, once per phase").toBe(PHASES.length);
  });

  it("the never-both detector sees what it is for: a markup with the over card AND a sponsor matches it, either order", () => {
    expect('<div data-testid="cricket-over-card"></div><div data-testid="ovl-sponsor-slot"></div>').toMatch(OVER_AND_SPONSOR);
    expect('<div data-testid="ovl-sponsor-slot"></div><div data-testid="cricket-over-card"></div>').toMatch(OVER_AND_SPONSOR);
    expect('<div data-testid="ovl-sponsor-slot"></div>').not.toMatch(OVER_AND_SPONSOR);
  });

  it("a card draws only for ITS on-air kind: the same moment under any other kind draws none of that card (counted)", () => {
    const frames = {
      "cricket-over-card": overOn(firstOver()),
      "cricket-batter-card": batterOn(arrival().l),
      "cricket-innings-card": inningsOn(breakLedger()),
      "cricket-toss-card": tossOn(new CricketLedger(T4)),
    } as const;
    const ownKind = { "cricket-over-card": "over-card", "cricket-batter-card": "batter-card", "cricket-innings-card": "innings-card", "cricket-toss-card": "toss" } as const;
    const kinds = ["moment", "toss", "batter-card", "over-card", "innings-card"] as const;
    let checked = 0;
    for (const [card, frame] of Object.entries(frames)) {
      const moment = (frame.onAir as { moment: OnAirMoment }).moment;
      for (const kind of kinds) {
        const html = draw({ ...frame, onAir: { kind, moment } });
        const own = kind === ownKind[card as keyof typeof ownKind];
        expect(byTestId(html, card).length, `${card} under ${kind}`).toBe(own ? 1 : 0);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: four cards × five kinds").toBe(20);
  });

  it("the card follows its phase: the same DOM with the phase class (the CSS folds it), never removed content", () => {
    const html = (phase: Phase) => draw(overOn(firstOver(), {}, phase));
    const hold = oneByTestId(html("hold"), "cricket-over-card");
    let checked = 0;
    for (const phase of PHASES) {
      const card = oneByTestId(html(phase), "cricket-over-card");
      expect(classesOf(card), phase).toContain(`cx-phase-${phase}`);
      expect(card.replace(`cx-phase-${phase}`, "cx-phase-hold"), `${phase}: same content`).toBe(hold);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("nothing is on air → no card, no tag, nothing of this slice in the markup (the empty case)", () => {
    expect(byTestId(draw(overOn(firstOver())), "cricket-over-card").length, "premise: with an over on air, it draws").toBe(1);
    const html = draw(cricketFrame(firstOver()));
    expect(byTestId(html, "cricket-over-card").length + byTestId(html, "cricket-batter-card").length + byTestId(html, "cricket-innings-card").length + byTestId(html, "cricket-toss-card").length + byTestId(html, "cricket-match-tag").length).toBe(0);
    expect(html).not.toContain("cx-card");
  });
});

// =====================================================================================================================
describe("placement and size (the CSS reader: vitest has no layout, so the browser rows prove the boxes themselves)", () => {
  it("every card is pinned left 48 / bottom 192 (canvas px) at its width: over 1008, batter and innings 912, toss 1080 (mock v4 × 1.2)", () => {
    expect(cssValue(".cx-card", "position")).toBe("absolute");
    expect(cssValue(".cx-card", "left")).toBe("48px");
    expect(cssValue(".cx-card", "bottom")).toBe("192px");
    expect(cssValue(".cx-card--over", "width")).toBe("1008px");
    expect(cssValue(".cx-card--batter", "width")).toBe("912px");
    expect(cssValue(".cx-card--innings", "width")).toBe("912px");
    expect(cssValue(".cx-card--toss", "width")).toBe("1080px");
    // The design's own declared break-card slot is the same corner (spec §6.3 / plan Batch 3): the card sits where the
    // sponsor banner would, which is why the two are never on air together.
    expect(CRICKET_DESIGN.sponsorSlots.banner.x).toBe(48);
    expect(1080 - (CRICKET_DESIGN.sponsorSlots.banner.y + CRICKET_DESIGN.sponsorSlots.banner.height)).toBe(192);
  });

  it("the match tag is pinned top-left 48 / 36, content-sized up to the mock's 1100 × 1.2 = 1320", () => {
    expect(cssValue(".cx-tag", "left")).toBe("48px");
    expect(cssValue(".cx-tag", "top")).toBe("36px");
    expect(cssValue(".cx-tag", "max-width")).toBe("1320px");
  });

  it("D9: every font-size a card, a cell or the tag declares is ≥ 30 px (a FIT box's base too: its floor is 75 % of it) — counted", () => {
    const cardRules = CSS.filter((r) => /^\.cx-(card|cell|ochips|ch|hd|kick|bigs|runsb|coin|toss|target|tag)(?![a-z0-9])/.test(r.selector));
    let checked = 0;
    const small: string[] = [];
    for (const r of cardRules) {
      const size = declaredValue(r, "font-size");
      if (size === undefined) continue;
      const px = Number(/^(?:calc\()?(\d+(?:\.\d+)?)px/.exec(size)?.[1]);
      expect(Number.isFinite(px), `${r.selector}: ${size} is a px size`).toBe(true);
      if (px < 30) small.push(`${r.selector} ${size}`);
      checked++;
    }
    console.log(`[T6b s1 D9] card font-size declarations checked: ${checked}`);
    expect(checked, "anti-vacuity: the card rules declare sizes").toBeGreaterThanOrEqual(15);
    expect(small, "no card text under the 30 px floor (no named exemption is claimed for the cards)").toEqual([]);
  });
});

// =====================================================================================================================
describe("the cards read a dictionary, not literals (the words a card draws, in a non-English locale)", () => {
  it("every label of the four cards is the locale's own (es: LANZADOR, MARCADOR, PARA GANAR ...) — counted", () => {
    const es = msgOf("es");
    const ES = dictOf("es");
    const html = [draw(overOn(chaseOver(), { msg: es })), draw(batterOn(arrival().l, { msg: es })), draw(inningsOn((() => {
      const l = new CricketLedger(T4);
      l.ball({ bat: 1 });
      l.closeInnings();
      return l;
    })(), { msg: es })), draw(onAir(cricketFrame(new CricketLedger(T4), { msg: es }), tossCard(cricketFrame(new CricketLedger(T4), { msg: es }))))].join(" ");
    const text = textOf(html);
    let checked = 0;
    for (const key of ["endOfOver", "bowler", "score", "toWin", "partnership", "atTheCrease", "inningsBreak"]) {
      const word = ES[`overlay.cricket.${key}`]!;
      expect(text, `es ${key}`).toContain(word);
      if (EN[`overlay.cricket.${key}`] !== word) expect(text, `es ${key} is not the English word`).not.toContain(EN[`overlay.cricket.${key}`]);
      checked++;
    }
    expect(text).toContain(ES["overlay.toss.kicker"]);
    expect(checked, "anti-vacuity").toBe(7);
  });
});
