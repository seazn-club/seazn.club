// Per-sport overlay T6a: the cricket design's strip, its FOUR / SIX / WICKET moments and the title lockup (spec §6.3,
// mock v4 option A).
//
// Every frame is a REAL ledger through the loader's own steps (`_cricket-frame.ts`), and every expected number is the
// ENGINE's: the scorecard of the same ledger (`ledger.scorecard()`), never the design's output (TEST-STRATEGY rule 2).
// Words come from the dictionary; colours from the plan's Batch 3 table; boxes from T6b's pinned placements. Single
// sport: this is cricket's own design (R22, the strip and the cricket moments are cricket's alone).
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ballGlyphText } from "@/lib/overlay-cricket";
import { OVER_CARD_HOLD_MS } from "@/lib/overlay-end-of-over";
import type { BallGlyph } from "@seazn/engine/sports/cricket";
import { CARD_CLEARANCE_PX, cardRegionBeside, cardRegionFor, type CanvasBox } from "../../../canvas-geometry";
import { TitleLockup } from "../../../sponsor-card";
import { GALLERY_SPONSOR_CARDS } from "../../../gallery-matrix";
import { WATERMARK_BOX } from "../../../core/watermark";
import { OverlayStage, type OverlayStageProps } from "../../../overlay-stage";
import { fellBackSnapshot } from "../../../__tests__/_reads";
import { parseCss, declaredValue, type CssRule } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { BREAK_ITEM_KINDS, type OnAirItem, type OverlayFrame } from "../../types";
import { ON_AIR_SAMPLES, sponsorOnAir } from "../../__tests__/_frame";
import { CRICKET_DESIGN } from "../cricket-design";
import { HOW_KEY } from "../moments";
import { CricketWicket } from "@seazn/engine/sports/cricket";
import { FIT_FLOOR, FIT_PASSES, fitScale, fitTo } from "../fit";
import { floorViolation } from "../../../__tests__/_text-floor";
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
import { arrival, batterOn, breakLedger, chaseOver, firstOver, inningsOn, overOn, tossOn } from "./_card-frames";
import { CountdownFace } from "../countdown";
import { countdownOf } from "../countdown-math";
import { endedFrame, inPlay, reconnectingFrame, resultFrame, sceneFrame, startingFrame, voidFrame } from "./_scene-frames";
import { cricketBreakOf, fullCard, sponsorLedger, sponsorOn } from "./_sponsor-frames";

// The real core resolves a sport's design through `designFor`. Cricket is not in the table until T6b's switch
// (Sequencing 8), so this file alone routes cricket to CRICKET_DESIGN — the seam proof that the design draws inside the
// REAL stage (its watermark, its canvas), not only when called by hand.
vi.mock("@/components/overlay/designs", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/components/overlay/designs")>();
  const { CRICKET_DESIGN: cricket } = await import("../cricket-design");
  return { ...real, designFor: (key: string) => (key === "cricket" ? cricket : real.designFor(key as never)) };
});

const HERE = dirname(fileURLToPath(import.meta.url));
const CSS_TEXT = readFileSync(join(HERE, "../cricket.css"), "utf8");
const CSS: CssRule[] = parseCss(CSS_TEXT);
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
const rulesFor = (selector: string): CssRule[] => CSS.filter((r) => r.selector === selector);
const cssValue = (selector: string, prop: string): string | undefined => {
  let found: string | undefined;
  for (const r of rulesFor(selector)) found = declaredValue(r, prop) ?? found;
  return found;
};

/** A first innings in progress: a single, a wide, a FOUR, a dot — the striker H-2 on 4 (2), H-1 on 1 (1). */
function firstInnings(): { l: CricketLedger; four: number } {
  const l = new CricketLedger(T4);
  l.ball({ bat: 1 });
  l.ball({ wide: true });
  const four = l.ball({ bat: 4, boundary: 4 });
  l.ball();
  return { l, four };
}
/** The same match into the chase: the first innings closed, two balls of the second. */
function chase(): CricketLedger {
  const { l } = firstInnings();
  l.closeInnings();
  l.ball({ bat: 2 });
  l.ball({ bat: 1 });
  return l;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-12-01T10:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

// ---------------------------------------------------------------------------------------------------------------------
describe("the strip — batters", () => {
  it("striker first with the pointer, runs (balls)", () => {
    const { l } = firstInnings();
    const sc = l.scorecard();
    const live = sc.live!;
    const lines = sc.innings.at(-1)!.batting;
    const rows = byTestId(draw(cricketFrame(l)), "cricket-batter");
    expect(rows.length, "one row per batter at the crease").toBe(2);
    let checked = 0;
    for (const [row, person, onStrike] of [
      [rows[0]!, live.striker!, true],
      [rows[1]!, live.nonStriker!, false],
    ] as const) {
      const line = lines.find((b) => b.person === person)!;
      expect(attrOf(row, "data-on-strike"), person).toBe(onStrike ? "1" : "0");
      const pointer = byTestId(row, "cricket-pointer");
      expect(pointer.length, `${person}: one pointer slot`).toBe(1);
      expect(classesOf(pointer[0]!), person).toContain(onStrike ? "cx-mk--on" : "cx-mk--off");
      expect(textOf(oneByTestId(row, "cricket-batter-name")), person).toBe(ruled(NAMES[person]!));
      expect(textOf(oneByTestId(row, "cricket-runs")), person).toBe(String(line.runs));
      expect(textOf(oneByTestId(row, "cricket-balls")), person).toBe(`(${line.balls})`);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a batter the line-up never named keeps their figures, with no name drawn", () => {
    const { l } = firstInnings();
    const striker = l.scorecard().live!.striker!;
    const rest = Object.fromEntries(Object.entries(NAMES).filter(([id]) => id !== striker));
    const rows = byTestId(draw(cricketFrame(l, { names: rest })), "cricket-batter");
    expect(rows.length, "the nameless batter still rides the wire").toBe(2);
    const line = l.scorecard().innings.at(-1)!.batting.find((b) => b.person === striker)!;
    expect(byTestId(rows[0]!, "cricket-batter-name")).toEqual([]);
    expect(textOf(oneByTestId(rows[0]!, "cricket-runs"))).toBe(String(line.runs));
    expect(textOf(oneByTestId(rows[0]!, "cricket-balls"))).toBe(`(${line.balls})`);
  });

  it("before the first ball (the empty case): no batter rows, no bowler name, no chips, no plate numbers", () => {
    const l = new CricketLedger(T4);
    expect(l.scorecard().live, "premise: the engine states no live innings yet").toBeNull();
    const html = draw(cricketFrame(l));
    expect(byTestId(html, "cricket-strip").length, "the strip is still drawn").toBe(1);
    for (const id of ["cricket-batter", "cricket-bowler-name", "cricket-chip", "cricket-team", "cricket-score", "cricket-overs", "cricket-note"]) {
      expect(byTestId(html, id), id).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the strip — the plate", () => {
  it("plate: team, score, overs pill, CRR x batting first", () => {
    const { l } = firstInnings();
    const sc = l.scorecard();
    const frame = cricketFrame(l);
    const inn = sc.innings.at(-1)!;
    const plate = oneByTestId(draw(frame), "cricket-plate");
    const hero = frame.model.focus!.hero;
    expect(SIDES[hero]!.id, "premise: the side batting first is the hero").toBe(inn.side);
    expect(textOf(oneByTestId(plate, "cricket-team"))).toBe(frame.model.sides[hero].short);
    expect(textOf(oneByTestId(plate, "cricket-score")), "spec §6.3's `146-4`").toBe(`${inn.total.runs}-${inn.total.wickets}`);
    expect(textOf(oneByTestId(plate, "cricket-overs"))).toBe(`${inn.total.overs} ${EN["overlay.cricket.ov"]}`);
    expect(sc.live!.crr, "premise: the engine states a run rate").not.toBeNull();
    expect(textOf(oneByTestId(plate, "cricket-note"))).toBe(`${EN["overlay.cricket.crr"]} ${rate(sc.live!.crr!)}`);
  });

  it("plate: NEED n FROM b · RRR x chasing", () => {
    const l = chase();
    const sc = l.scorecard();
    const live = sc.live!;
    const frame = cricketFrame(l);
    const inn = sc.innings.at(-1)!;
    expect(live.needRuns, "premise: a chase").not.toBeNull();
    expect(live.ballsLeft).not.toBeNull();
    expect(live.rrr).not.toBeNull();
    const plate = oneByTestId(draw(frame), "cricket-plate");
    expect(textOf(oneByTestId(plate, "cricket-team"))).toBe(frame.model.sides[frame.model.focus!.hero].short);
    expect(SIDES[frame.model.focus!.hero]!.id, "the chasing side is the hero").toBe(inn.side);
    expect(textOf(oneByTestId(plate, "cricket-score"))).toBe(`${inn.total.runs}-${inn.total.wickets}`);
    expect(textOf(oneByTestId(plate, "cricket-overs"))).toBe(`${inn.total.overs} ${EN["overlay.cricket.ov"]}`);
    const need = en("overlay.cricket.needFrom", { runs: live.needRuns!, balls: live.ballsLeft! });
    expect(textOf(oneByTestId(plate, "cricket-note"))).toBe(`${need} · ${EN["overlay.cricket.rrr"]} ${rate(live.rrr!)}`);
    expect(textOf(plate), "never the first innings' CRR line in a chase").not.toContain(EN["overlay.cricket.crr"]);
  });

  // T6a review I1: the strip was blank for the whole innings break (mock v4 `#s`: "HAWKS 179-6 20.0 ov / INNINGS BREAK ·
  // TARGET 180", the last batters, bowler and over chips). Every expected value is the engine's scorecard of the ledger.
  it("the innings break: the plate names the side that batted, its total and overs; INNINGS BREAK · TARGET n; the last crease stays", () => {
    const { l } = firstInnings();
    l.ball({ out: true });
    l.closeInnings();
    const sc = l.scorecard();
    expect(sc.live, "premise: the engine states no live innings at the break").toBeNull();
    const frame = cricketFrame(l);
    expect(frame.model.focus, "premise: the model names no hero at the break").toBeUndefined();
    const brk = frame.faces.cricket!.cricketInningsBreak!;
    expect(brk, "premise: the loader names the break").toBeTruthy();
    const inn = sc.innings[brk.inningsIndex]!;
    const row = SIDES.findIndex((s) => s.id === inn.side);
    const opened = l.fork();
    opened.ball();
    const target = opened.scorecard().live!.target!;
    expect(target, "premise: the engine states the chase's target").toEqual(expect.any(Number));
    const html = draw(frame);
    const plate = oneByTestId(html, "cricket-plate");
    expect(textOf(oneByTestId(plate, "cricket-team"))).toBe(frame.model.sides[row]!.short);
    expect(textOf(oneByTestId(plate, "cricket-score"))).toBe(`${inn.total.runs}-${inn.total.wickets}`);
    // The overs are THAT side's, as the engine's scorecard writes them: "4.0" for a closed four-over innings (mock v4's innings
    // break reads "20.0 ov"). The model's line for the side is the summary's "(4)" - a whole over bare - and the pill writes it
    // N.0 (`pillOversOf`, T9: found by the seam walkthrough); never the other side's.
    const sub = frame.model.sides[row]!.sub!;
    expect(sub, "premise: the closed innings' line").toMatch(/^\(\d/);
    expect(frame.model.sides[1 - row]!.sub, "premise: the other side's line differs").not.toBe(sub);
    expect(inn.total.overs, "premise: a closed four-over innings is a whole number of overs, written N.0 by the scorecard").toMatch(/^\d+\.0$/);
    expect(textOf(oneByTestId(plate, "cricket-overs"))).toBe(`${inn.total.overs} ${EN["overlay.cricket.ov"]}`);
    expect(textOf(oneByTestId(plate, "cricket-note"))).toBe(
      `${EN["overlay.cricket.inningsBreak"]} · ${en("overlay.cricket.target", { target })}`,
    );
    // The last crease: the engine's not-out batters, nobody on strike; the last over's bowler, his figures, its balls.
    const notOut = inn.batting.filter((b) => b.dismissal.kind === "not_out").sort((a, b) => a.order - b.order);
    expect(notOut.length, "premise: two not out").toBe(2);
    expect(byTestId(html, "cricket-batter-name").map(textOf)).toEqual(notOut.map((b) => ruled(NAMES[b.person]!)));
    expect(byTestId(html, "cricket-runs").map(textOf)).toEqual(notOut.map((b) => String(b.runs)));
    expect(byTestId(html, "cricket-batter").map((r) => attrOf(r, "data-on-strike"))).toEqual(["0", "0"]);
    const last = inn.overs.at(-1)!;
    const bowlerId = last.bowlers?.at(-1) ?? last.bowler!;
    const figures = inn.bowling.find((b) => b.person === bowlerId)!;
    expect(textOf(oneByTestId(html, "cricket-bowler-name"))).toBe(ruled(NAMES[bowlerId]!));
    expect(textOf(oneByTestId(html, "cricket-figures"))).toBe(`${figures.wickets}-${figures.runs} (${figures.overs})`);
    expect(byTestId(html, "cricket-chip").map(textOf)).toEqual(last.balls.map(ballGlyphText));
  });

  it("the innings break with no target to state (the next innings is not the chase): INNINGS BREAK alone, the side still named", () => {
    const l = new CricketLedger({ inningsPerSide: 2, ballsPerInnings: null });
    l.ball({ bat: 2 });
    l.push("cricket.innings.declare", {});
    l.ball({ bat: 3 });
    l.push("cricket.innings.declare", {});
    const frame = cricketFrame(l);
    const brk = frame.faces.cricket!.cricketInningsBreak!;
    expect(brk.target, "premise: innings 2's break states no target").toBeNull();
    const inn = l.scorecard().innings[brk.inningsIndex]!;
    const row = SIDES.findIndex((s) => s.id === inn.side);
    expect(row, "premise: the AWAY side batted innings 2").toBe(1);
    const plate = oneByTestId(draw(frame), "cricket-plate");
    expect(textOf(oneByTestId(plate, "cricket-team"))).toBe(frame.model.sides[1]!.short);
    expect(textOf(oneByTestId(plate, "cricket-score"))).toBe(`${inn.total.runs}-${inn.total.wickets}`);
    expect(textOf(oneByTestId(plate, "cricket-note"))).toBe(EN["overlay.cricket.inningsBreak"]);
  });

  it("the break comes from the cricket FACE (R40): a read that fell back keeps the break's plate and crease", () => {
    const { l } = firstInnings();
    l.closeInnings();
    const frame = cricketFrame(l);
    const fell = draw({ ...frame, live: { ...frame.live, cricketInningsBreak: null, cricketLive: null } });
    expect(textOf(oneByTestId(fell, "cricket-note"))).toContain(EN["overlay.cricket.inningsBreak"]);
    expect(byTestId(fell, "cricket-batter").length).toBe(2);
    // And the face that moved on (the chase opened) draws no break.
    const next = l.fork();
    next.ball();
    const moved = cricketFrame(next);
    expect(textOf(oneByTestId(draw(moved), "cricket-note"))).not.toContain(EN["overlay.cricket.inningsBreak"]);
  });

  it("a revised chase target says how it was set (owner ruling 2026-09-10): DLS, Revised, or nothing", () => {
    const l = chase();
    const base = cricketFrame(l);
    const detail = (base.live.summary as { detail: Record<string, unknown> }).detail;
    const cases: readonly [unknown, string | null][] = [
      ["dls", EN["overlay.chase.dls"]!],
      ["manual", EN["overlay.chase.revised"]!],
      [null, null],
    ];
    let checked = 0;
    for (const [source, word] of cases) {
      const summary = { ...(base.live.summary as object), detail: { ...detail, targetSource: source } };
      const frame = { ...base, live: { ...base.live, summary: summary as never } };
      const note = textOf(oneByTestId(draw(frame), "cricket-note"));
      if (word === null) {
        expect(note, "no marker").not.toContain(EN["overlay.chase.dls"]);
        expect(note).not.toContain(EN["overlay.chase.revised"]);
      } else {
        expect(note.endsWith(` · ${word}`), `${String(source)}: ${note}`).toBe(true);
      }
      checked++;
    }
    expect(checked).toBe(cases.length);
  });

  it("the team chip draws OverlaySide.short verbatim — a 3-letter code and an 8-character name (R51 is G2b's)", () => {
    const { l } = firstInnings();
    const base = cricketFrame(l);
    const hero = base.model.focus!.hero;
    let checked = 0;
    for (const short of ["HAW", "STROLLER"]) {
      const sides = base.model.sides.map((s, i) => (i === hero ? { ...s, short } : s)) as typeof base.model.sides;
      const frame = { ...base, model: { ...base.model, sides } };
      expect(textOf(oneByTestId(draw(frame), "cricket-team")), short).toBe(short);
      checked++;
    }
    expect(checked).toBe(2);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the strip — the bowler and this over's chips", () => {
  /** Every BallGlyph kind the engine declares (`scorecard-types.d.ts`), the runs kind at a dot, a run, a FOUR and a SIX,
   *  with the look spec §6.3 gives each: dot neutral, 4 lime, 6 orange, W red, wd/nb (every extra) an outlined chip. */
  const EVERY: readonly [BallGlyph, string][] = [
    [{ kind: "runs", runs: 0 }, "dot"],
    [{ kind: "runs", runs: 1 }, "run"],
    [{ kind: "runs", runs: 4 }, "four"],
    [{ kind: "runs", runs: 6 }, "six"],
    [{ kind: "wide", runs: 1 }, "extra"],
    [{ kind: "noball", runs: 2 }, "extra"],
    [{ kind: "bye", runs: 1 }, "extra"],
    [{ kind: "legbye", runs: 2 }, "extra"],
    [{ kind: "penalty", runs: 5 }, "extra"],
    [{ kind: "wicket", dismissal: "bowled" }, "wicket"],
  ];

  it("one chip per glyph incl. extras, colour per kind (every BallGlyph kind, counted)", () => {
    const kinds = new Set(EVERY.map(([g]) => g.kind));
    expect([...kinds].sort(), "premise: every kind the engine declares").toEqual(["bye", "legbye", "noball", "penalty", "runs", "wicket", "wide"]);
    const { l } = firstInnings();
    const base = cricketFrame(l);
    const crease = { ...base.live.cricketLive!, thisOver: EVERY.map(([g]) => g) };
    const live = { ...base.live, cricketLive: crease };
    const chips = byTestId(draw({ ...base, live, faces: { ...base.faces, cricket: live } }), "cricket-chip");
    expect(chips.length, "one chip per glyph").toBe(EVERY.length);
    let checked = 0;
    EVERY.forEach(([glyph, tone], i) => {
      expect(textOf(chips[i]!), `${glyph.kind}: the notation's one authority`).toBe(ballGlyphText(glyph));
      expect(classesOf(chips[i]!), `${glyph.kind}`).toContain(`cx-chip--${tone}`);
      expect(attrOf(chips[i]!, "data-kind"), `${glyph.kind}`).toBe(glyph.kind);
      checked++;
    });
    console.log(`[T6a] chips checked: ${checked}`);
    expect(checked, "anti-vacuity").toBe(EVERY.length);
  });

  it("each chip look paints the Batch 3 colour (FOUR lime, SIX orange, W red, extras outlined)", () => {
    const COLOURS: readonly [string, string, string][] = [
      [".cx-chip--four", "background", "#9ae600"],
      [".cx-chip--six", "background", "#fb923c"],
      [".cx-chip--wicket", "background", "#ef4444"],
      [".cx-chip--extra", "background", "transparent"],
      [".cx-chip--extra", "border-color", "#b7aede"],
    ];
    let checked = 0;
    for (const [selector, prop, colour] of COLOURS) {
      expect(cssValue(selector, prop), `${selector} ${prop}`).toBe(colour);
      checked++;
    }
    expect(checked).toBe(COLOURS.length);
    // Each look is distinct from the others: a map that paints two kinds alike draws no difference on air.
    const looks = ["dot", "run", "four", "six", "wicket", "extra"].map((t) => `${cssValue(`.cx-chip--${t}`, "background")}|${cssValue(`.cx-chip--${t}`, "border-color") ?? ""}`);
    expect(new Set(looks).size, looks.join(" ")).toBe(6);
  });

  it("11 chips: an over of six wides and five legal balls draws every delivery", () => {
    const l = new CricketLedger(T4);
    l.dots(6);
    for (let i = 0; i < 6; i++) l.ball({ wide: true });
    l.dots(5);
    const thisOver = l.scorecard().live!.thisOver;
    expect(thisOver.length, "premise: the engine's over holds eleven").toBe(11);
    const chips = byTestId(draw(cricketFrame(l)), "cricket-chip");
    expect(chips.length).toBe(11);
    expect(chips.filter((c) => attrOf(c, "data-kind") === "wide").length).toBe(thisOver.filter((g) => g.kind === "wide").length);
  });

  // T6b (T6a carry, orchestrator decision 2026-12-01): between overs the panel keeps the LAST bowler's figures until the
  // next ball names one — never a blank panel while the over card airs beside it.
  it("0 chips: the over just ended — no chip, and the last bowler's name and figures stay until the next ball", () => {
    const l = new CricketLedger(T4);
    l.dots(6);
    const sc = l.scorecard();
    expect(sc.live!.thisOver, "premise: the engine's next over is empty").toEqual([]);
    expect(sc.live!.bowler ?? null, "premise: the engine names no bowler between overs").toBeNull();
    const bowling = sc.innings.at(-1)!.bowling;
    expect(bowling.length, "premise: one bowler has bowled").toBe(1);
    const line = bowling[0]!;
    const html = draw(cricketFrame(l));
    // The completed over's chips stay too (review T6a gap hunt): the over's last ball never vanishes before it is seen.
    const over = sc.innings.at(-1)!.overs.at(-1)!;
    expect(over.balls.length, "premise: the engine logged the over's six balls").toBe(6);
    expect(byTestId(html, "cricket-chip").map(textOf)).toEqual(over.balls.map(ballGlyphText));
    expect(textOf(oneByTestId(html, "cricket-bowler-name"))).toBe(ruled(NAMES[line.person]!));
    expect(textOf(oneByTestId(html, "cricket-figures"))).toBe(`${line.wickets}-${line.runs} (${line.overs})`);
    // The next ball names the next over's bowler — a different person (Law 17.8): his figures and his one chip replace
    // the last over's.
    l.ball({ bat: 1 });
    const next = l.scorecard();
    const nowId = next.live!.bowler!;
    const now = next.innings.at(-1)!.bowling.find((b) => b.person === nowId)!;
    expect(now.person, "premise: a new bowler").not.toBe(line.person);
    const after = draw(cricketFrame(l));
    expect(textOf(oneByTestId(after, "cricket-bowler-name"))).toBe(ruled(NAMES[now.person]!));
    expect(byTestId(after, "cricket-chip").map(textOf)).toEqual(next.live!.thisOver.map(ballGlyphText));
  });

  it("the empty case: before the first ball no bowler is named, and an innings break never carries the last innings' bowler", () => {
    const fresh = new CricketLedger(T4);
    expect(byTestId(draw(cricketFrame(fresh)), "cricket-bowler-name")).toEqual([]);
    // The guard's other side: an empty over of a NEW innings (the crease's index past the closed over's) keeps no bowler.
    // The engine reaches it between innings; the frame is the real one with the innings index moved past the closed over.
    const l = new CricketLedger(T4);
    l.dots(6);
    const frame = cricketFrame(l);
    const crease = frame.faces.cricket!.cricketLive!;
    const closed = frame.faces.cricket!.lastClosedOver!;
    expect(closed.inningsIndex, "premise: the over closed in this innings").toBe(crease.inningsIndex);
    expect(byTestId(draw(frame), "cricket-bowler-name").length, "premise: same innings keeps him").toBe(1);
    const next = { ...frame.faces.cricket!, cricketLive: { ...crease, inningsIndex: crease.inningsIndex + 1 } };
    const moved = draw({ ...frame, faces: { ...frame.faces, cricket: next } });
    expect(byTestId(moved, "cricket-bowler-name")).toEqual([]);
    expect(byTestId(moved, "cricket-chip")).toEqual([]);
  });

  it("the bowler: name, then wickets-runs (overs) as the engine states them", () => {
    const { l } = firstInnings();
    const sc = l.scorecard();
    const bowler = sc.live!.bowler!;
    const line = sc.innings.at(-1)!.bowling.find((b) => b.person === bowler)!;
    const panel = oneByTestId(draw(cricketFrame(l)), "cricket-bowler");
    expect(textOf(oneByTestId(panel, "cricket-bowler-name"))).toBe(ruled(NAMES[bowler]!));
    expect(textOf(oneByTestId(panel, "cricket-figures"))).toBe(`${line.wickets}-${line.runs} (${line.overs})`);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("R22 — names", () => {
  it("striker, non-striker and bowler read initial + surname (the long-name stress data)", () => {
    const { l } = firstInnings();
    const sc = l.scorecard();
    const html = draw(cricketFrame(l, { names: STRESS_NAMES, sides: STRESS_SIDES }));
    const expected: Record<string, string> = {
      "Alexandra Kowalczyk-Fitzgerald": "A. Kowalczyk-Fitzgerald",
      "Muhammad Abdurrahman Siddiqui": "M. Abdurrahman Siddiqui",
      "Christopher Montgomery-Whitfield": "C. Montgomery-Whitfield",
    };
    const drawn = [...byTestId(html, "cricket-batter-name"), ...byTestId(html, "cricket-bowler-name")].map(textOf);
    const people = [sc.live!.striker!, sc.live!.nonStriker!, sc.live!.bowler!];
    expect(drawn).toEqual(people.map((p) => expected[STRESS_NAMES[p]!]));
    expect(drawn.length, "anti-vacuity").toBe(3);
    for (const p of people) expect(html, "never the full name").not.toContain(STRESS_NAMES[p]!);
  });

  // T6a review I2: a youth division (`first_initial`) or an opted-out player arrives ALREADY masked by the consent layer
  // ("Kit M."). R22 shortens a full name; it never touches a masked one — "K. M." would make two batters indistinguishable.
  // The marker is the consent layer's own (`masked` on the wire), never a guess from the name's shape.
  it("a name the consent layer masked is drawn as it came, on the crease, the bowler and the out panel; a full name still reads R22", () => {
    const { l } = firstInnings();
    l.ball({ bat: 6, boundary: 6 });
    const wicket = l.ball({ out: true });
    const sc = l.scorecard();
    const outId = sc.innings.at(-1)!.batting.find((b) => b.dismissal?.kind === "bowled")!.person;
    const bowlerId = sc.innings.at(-1)!.bowling[0]!.person;
    const nonStriker = sc.live!.nonStriker!;
    const names = { ...NAMES, [outId]: "Kit M.", [bowlerId]: "Wil B.", [nonStriker]: "Ana T." };
    const frame = cricketFrame(l, { names, masked: new Set([outId, bowlerId, nonStriker]) });
    const html = draw(frame);
    const drawn = [...byTestId(html, "cricket-batter-name"), ...byTestId(html, "cricket-bowler-name")].map(textOf);
    expect(drawn, "the masked non-striker and bowler as they came").toEqual(
      expect.arrayContaining(["Ana T.", "Wil B."]),
    );
    expect(html).not.toContain("W. B.");
    expect(html).not.toContain("A. T.");
    expect(drawn, "the unmasked striker still reads R22").toContain(ruled(names[sc.live!.striker!]!));
    const out = oneByTestId(draw({ ...frame, onAir: { kind: "moment", moment: momentsAt(frame, wicket)[0]! } }), "cricket-out");
    expect(textOf(oneByTestId(out, "cricket-out-batter"))).toBe("Kit M.");
    expect(textOf(oneByTestId(out, "cricket-out-how"))).toBe(
      en("overlay.cricket.dismissal.withBowler", { how: EN["overlay.cricket.how.bowled"]!, bowler: "Wil B." }),
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("FIT — every name in a fixed box", () => {
  it("fitScale: no overflow keeps the size; overflow shrinks to fit; never below the 75 % floor", () => {
    expect(FIT_FLOOR).toBe(0.75);
    expect(fitScale(300, 300)).toBe(1);
    expect(fitScale(300, 200), "room to spare never grows the type").toBe(1);
    expect(fitScale(300, 360)).toBeCloseTo(300 / 360, 10);
    expect(fitScale(300, 900), "then one line with an ellipsis").toBe(FIT_FLOOR);
    expect(fitScale(0, 0), "an unlaid box (no width yet) keeps the size").toBe(1);
  });

  // T6a review I3: one ratio is not enough when part of the line does not scale with the font (spacing, rounding), so a
  // single measure left the es chase note at 0.934 and cut its Revised marker before the floor. `fitTo` re-measures after
  // each scale it applies. The layout below is a simulated box (no DOM here): a text whose width is `glyphs * scale + fixed`
  // px, read back as the browser does (`scrollWidth` rounds up). The numbers are the review's measured es note (505 / 499).
  it("fitTo: re-measures after each applied scale — a line with a part that does not scale still fits before the floor (counted)", () => {
    const layout = (glyphs: number, fixed: number, client: number) => {
      const seen: number[] = [];
      const measureAt = (scale: number) => {
        seen.push(scale);
        return { client, scroll: Math.ceil(glyphs * scale + fixed) };
      };
      return { measureAt, seen };
    };
    const rows: { name: string; glyphs: number; fixed: number; client: number; want: "fits" | "floor" | "one" }[] = [
      { name: "es note, the review's 505 / 499", glyphs: 460, fixed: 45, client: 499 },
      { name: "en note 504 / 499", glyphs: 470, fixed: 34, client: 499 },
      { name: "a long batter 464 / 463", glyphs: 452, fixed: 12, client: 463 },
      { name: "heavy fixed share", glyphs: 300, fixed: 150, client: 400 },
      { name: "fits already", glyphs: 300, fixed: 10, client: 400 },
      { name: "past the floor: ellipsis", glyphs: 900, fixed: 40, client: 400 },
      // The first ratio (0.84) is above the floor; the line only fits at 0.733, so a later pass must stop AT the floor.
      { name: "past the floor on a later pass", glyphs: 300, fixed: 200, client: 420 },
    ].map((r) => ({ ...r, want: r.name === "fits already" ? "one" : r.name.startsWith("past") ? "floor" : "fits" }) as const);
    let checked = 0;
    for (const r of rows) {
      const { measureAt, seen } = layout(r.glyphs, r.fixed, r.client);
      // The premise each row exists for: one ratio leaves the line overflowing (or there is nothing to do).
      const once = fitScale(r.client, Math.ceil(r.glyphs + r.fixed));
      if (r.want === "fits") {
        expect(Math.ceil(r.glyphs * once + r.fixed), `${r.name}: premise — one ratio still overflows`).toBeGreaterThan(r.client);
      }
      const scale = fitTo(measureAt);
      expect(seen.length, `${r.name}: bounded measures`).toBeLessThanOrEqual(FIT_PASSES);
      expect(scale, `${r.name}: never below the floor`).toBeGreaterThanOrEqual(FIT_FLOOR);
      if (r.want === "one") expect(scale, r.name).toBe(1);
      if (r.want === "floor") expect(scale, r.name).toBe(FIT_FLOOR);
      if (r.want === "fits") {
        expect(Math.ceil(r.glyphs * scale + r.fixed), `${r.name}: fits at ${scale}`).toBeLessThanOrEqual(r.client);
        expect(scale, `${r.name}: above the floor`).toBeGreaterThan(FIT_FLOOR);
      }
      checked++;
    }
    console.log(`[T6b I3] fitTo rows checked: ${checked}`);
    expect(checked).toBe(rows.length);
  });

  // T6a review t1 + I3: every fitted class scales its font through `--cx-fit` (the mutant that dropped the var survived),
  // and nothing inside a fitted line is sized in fixed px — letter-spacing and the separator's margins ride in `em`, so
  // they shrink with the text. Read off the rendered states' own FIT boxes, never a list typed here.
  it("every FIT box's class: font-size calc(<base>px * var(--cx-fit, 1)), spacing in em (counted)", () => {
    const { l } = firstInnings();
    const card = { ...GALLERY_SPONSOR_CARDS[0]!, name: "KESTREL TYRES & AUTO SERVICES LTD" };
    const base = cricketFrame(l, { names: STRESS_NAMES, sides: STRESS_SIDES, over: { titleSponsor: card } });
    const wicket = l.ball({ out: true });
    const after = cricketFrame(l);
    // T6b slice 1: the cards' and the match tag's FIT boxes are read off their own renders too (stress names, the tag shown).
    const slateMeta = { competition: "Summer T20 Cup", stage: "Semi-final" };
    const tagged = (f: OverlayFrame): OverlayFrame => ({ ...f, matchTag: { text: "", visible: true } });
    const stress = { names: STRESS_NAMES, sides: STRESS_SIDES, slateMeta };
    const cards = [
      draw(tagged(overOn(chaseOver(), stress))),
      draw(batterOn((() => { const b = arrival().l; b.ball({ bat: 4, boundary: 4 }); return b; })(), stress)),
      draw(inningsOn(breakLedger(), stress)),
    ].join("");
    // T6b slice 2: the scene cards' FIT boxes (the context line, the team names, the totals' figures, the Scheduled line).
    const scenes = [
      draw(startingFrame(Date.parse("2026-12-01T19:30:00.000Z"), { ...stress })),
      draw(resultFrame({ ...stress })),
      draw(reconnectingFrame({ ...stress })),
    ].join("");
    // T6b slice 3: the four sponsor looks' name boxes (the title banner at the major break, the three others at the minor one).
    const looks = (["title", "gold", "silver", "partner"] as const)
      .map((tier) => draw(sponsorOn(sponsorLedger(), fullCard(tier, { name: "KESTREL TYRES & AUTO SERVICES LTD" }), { ...stress, breakKind: cricketBreakOf(tier === "title" ? "major" : "minor") })))
      .join("");
    const html = [draw(base), draw({ ...after, onAir: { kind: "moment", moment: momentsAt(after, wicket)[0]! } }), cards, scenes, looks].join("");
    const fitted = new Map<string, string>();
    for (const m of html.matchAll(/<span class="cx-fit ([^"]+)"([^>]*)>/g)) {
      const target = /data-fit-target="([^"]+)"/.exec(m[2]!)?.[1];
      // A FIT box that carries a second class (the score cell's team: `cx-cell-s cx-cell-team`) is the first one's rule.
      const cls = m[1]!.trim().split(/\s+/)[0]!;
      fitted.set(target === undefined ? `.${cls}` : `.${cls} ${target}`, cls);
    }
    // T6a review I6: the plate's total row is a CONTAINER fit — the box is the row, and each part it holds (the team chip,
    // the score, the overs pill) scales its own font and spacing with the inherited `--cx-fit`.
    const containers = new Map<string, string[]>();
    const plate = oneByTestId(draw(base), "cricket-plate");
    const row = /<span class="cx-fit cx-total"[^>]*>/.exec(plate);
    expect(row, "the plate's total row is a FIT box").not.toBeNull();
    const parts = ["cricket-team", "cricket-score", "cricket-overs"].map((id) => classesOf(oneByTestId(plate, id)));
    containers.set(".cx-total", parts.map((c) => `.${c.find((x) => x.startsWith("cx-"))!}`));
    fitted.delete(".cx-total");
    expect([...fitted.keys()].sort()).toEqual(
      [".cx-lockup .ovl-lockup-name", ".cx-nm", ".cx-note-text", ".cx-out-how", ".cx-out-line", ".cx-card-name", ".cx-cell-l", ".cx-cell-s", ".cx-cell-v", ".cx-tag-text", ".cx-sn-ctx", ".cx-sn-name", ".cx-sn-fig", ".cx-sn-sched", ".cx-sp-name-title", ".cx-sp-name-gold", ".cx-sp-name-silver", ".cx-sp-name-partner"].sort(),
    );
    for (const [box, children] of containers) {
      expect(children, `${box}: its parts`).toEqual([".cx-team", ".cx-score", ".cx-overs"]);
      for (const child of children) fitted.set(child, child);
      const gap = cssValue(box, "gap");
      expect(gap, `${box}: the gap scales`).toMatch(/var\(--cx-fit, 1\)/);
    }
    expect(cssValue(".cx-overs small", "letter-spacing"), "the OV suffix's spacing scales").not.toMatch(/\dpx/);
    // T6a review m1: the lockup's PRESENTED BY label is a plain px size, never a FIT size - it never shrinks with the sponsor name it sits beside (it fell to
    // 16.4px at the stress sponsor). Its size is the owner's ruling 2026-12-04: exactly 20 px, in every design (it was the mock's 21.6), the one named
    // exception to the 30 px floor (`overlay/__tests__/_text-floor.ts`); the FIT list above holds only the NAME of the lockup, so the label cannot be pressed below 20.
    expect(cssValue(".cx-lockup .ovl-lockup-label", "font-size"), "the label: the owner's 20, a plain px").toBe("20px");
    expect(floorViolation(".cx-lockup .ovl-lockup-label", Number.parseFloat(cssValue(".cx-lockup .ovl-lockup-label", "font-size")!))).toBeUndefined();
    let checked = 0;
    for (const selector of fitted.keys()) {
      const size = cssValue(selector, "font-size");
      expect(size, `${selector}: font-size`).toMatch(/^calc\(\d+(\.\d+)?px \* var\(--cx-fit, 1\)\)$/);
      const spacing = cssValue(selector, "letter-spacing");
      // A declaration the reader cannot see (a comment inside the rule) must not pass as "no spacing".
      const declares = rulesFor(selector).some((r) => r.declarations.includes("letter-spacing"));
      if (declares) expect(spacing, `${selector}: letter-spacing is readable`).toBeDefined();
      if (spacing !== undefined) expect(spacing, `${selector}: letter-spacing scales`).not.toMatch(/\dpx/);
      checked++;
    }
    const sepMargin = cssValue(".cx-sep", "margin");
    expect(sepMargin, "the note's separator: margins scale").toBeDefined();
    expect(sepMargin!, "the note's separator: margins scale").not.toMatch(/\dpx/);
    checked++;
    console.log(`[T6b t1] fitted selectors checked: ${checked}`);
    expect(checked).toBe(fitted.size + 1);
    expect(fitted.size, "eighteen text fits (five the strip's and the moments', five the cards', four the scenes', four the sponsor looks') and the plate's three parts").toBe(21);
  });

  it("every stress string in a fixed box is drawn through FIT (counted)", () => {
    const { l } = firstInnings();
    const sc = l.scorecard();
    const card = { ...GALLERY_SPONSOR_CARDS[0]!, name: "KESTREL TYRES & AUTO SERVICES LTD" };
    const html = draw(cricketFrame(l, { names: STRESS_NAMES, sides: STRESS_SIDES, over: { titleSponsor: card } }));
    const fits = [...html.matchAll(/class="[^"]*\bcx-fit\b[^"]*"/g)].length;
    const want = [ruled(STRESS_NAMES[sc.live!.striker!]!), ruled(STRESS_NAMES[sc.live!.nonStriker!]!), ruled(STRESS_NAMES[sc.live!.bowler!]!)];
    let checked = 0;
    // The lockup is T4's component, drawn whole: FIT measures its name (`target`) and scales it through the inherited
    // `--cx-fit`; the name keeps the lockup's own ellipsis.
    const lockup = oneByTestId(html, "ovl-lockup-slot");
    const fit = lockup.slice(lockup.indexOf(">") + 1);
    expect(classesOf(fit), "the lockup sits in a FIT box").toContain("cx-fit");
    expect(attrOf(fit, "data-fit-target")).toBe(".ovl-lockup-name");
    expect(fit).toContain(`class="ovl-lockup-name">${card.name.replace(/&/g, "&amp;")}<`);
    checked++;
    for (const text of want) {
      const at = html.indexOf(text.replace(/&/g, "&amp;"));
      expect(at, `${text} is drawn`).toBeGreaterThan(0);
      const open = html.slice(html.lastIndexOf("<", at), at);
      expect(open, `${text}: inside a FIT box`).toMatch(/\bcx-fit\b/);
      checked++;
    }
    console.log(`[T6a] FIT boxes: ${fits}, stress strings checked: ${checked}`);
    expect(checked, "anti-vacuity").toBe(want.length + 1);
  });

  it("FIT holds no timer, fetch or log", () => {
    const src = readFileSync(join(HERE, "../fit.tsx"), "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
    for (const banned of ["setTimeout", "setInterval", "requestAnimationFrame", "fetch(", "console."]) {
      expect(src.includes(banned), banned).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("moments — FOUR, SIX, WICKET", () => {
  /** A ledger with a FOUR, a SIX and a wicket, and the REAL rules' moments for each (both beats). */
  function momentLedger() {
    const { l, four } = firstInnings();
    const six = l.ball({ bat: 6, boundary: 6 });
    const wicket = l.ball({ out: true });
    const frame = cricketFrame(l);
    return { l, frame, moments: { four: momentsAt(frame, four), six: momentsAt(frame, six), wicket: momentsAt(frame, wicket) } };
  }
  const WORD_KEY = { four: "overlay.moment.four", six: "overlay.moment.six", wicket: "overlay.moment.wicket" } as const;

  // T6a review m2: the mock's `.event` is band, word, fx — the effect paints OVER the band (the knocked stump, the SIX
  // ball), never behind it.
  it("the effect is drawn after the band and the word, so it paints over them (counted)", () => {
    const { frame, moments } = momentLedger();
    let checked = 0;
    for (const kind of ["four", "six", "wicket"] as const) {
      const banner = oneByTestId(draw({ ...frame, onAir: { kind: "moment", moment: moments[kind][0]! } }), "cricket-moment");
      const band = banner.indexOf('class="cx-ev-band"');
      const word = banner.indexOf('data-testid="cricket-moment-word"');
      const fx = banner.indexOf('class="cx-fx"');
      expect(Math.min(band, word, fx), `${kind}: premise — all three drawn`).toBeGreaterThan(0);
      expect([band < word, word < fx], `${kind}: band, word, fx`).toEqual([true, true]);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it('FOUR/SIX/WICKET banner only for onAir.kind "moment" of that kind', () => {
    const { frame, moments } = momentLedger();
    let checked = 0;
    for (const [kind, both] of Object.entries(moments) as [keyof typeof WORD_KEY, ReturnType<typeof momentsAt>][]) {
      expect(both.length, `premise: the ${kind} rule raises two beats`).toBe(2);
      for (const moment of both) {
        const html = draw({ ...frame, onAir: { kind: "moment", moment } });
        const banner = oneByTestId(html, "cricket-moment");
        expect(attrOf(banner, "data-kind"), moment.kind).toBe(kind);
        expect(textOf(oneByTestId(banner, "cricket-moment-word")), moment.kind).toBe(EN[WORD_KEY[kind]]);
        for (const other of Object.keys(WORD_KEY).filter((k) => k !== kind)) {
          expect(classesOf(banner), `${moment.kind} is not ${other}`).not.toContain(`cx-event--${other}`);
        }
        checked++;
      }
    }
    // Every other item on air draws no banner: the break cards and the sponsor are T6b's, the toss is a card.
    const others: OnAirItem[] = [
      ...Object.values(ON_AIR_SAMPLES).filter((s): s is OnAirItem => s !== undefined && s.kind !== "moment"),
      { kind: "batter-card", moment: { ...moments.four[0]!, kind: "batterCard", graphic: "batterCard", batterOrder: 3 } },
      { kind: "innings-card", moment: { ...moments.four[0]!, kind: "inningsCard", graphic: "inningsCard" } },
      sponsorOnAir("banner"),
    ];
    for (const onAir of others) {
      expect(byTestId(draw({ ...frame, onAir }), "cricket-moment"), onAir.kind).toEqual([]);
      checked++;
    }
    expect(byTestId(draw(frame), "cricket-moment"), "nothing on air").toEqual([]);
    console.log(`[T6a] moment rows checked: ${checked}`);
    expect(checked, "anti-vacuity").toBe(6 + others.length);
  });

  // T6b (T6a carry): the out panel is the mock's two lines — the batter (R22) and his figures, then the dismissal in words
  // with the bowler the ENGINE credits, and the OUT tag. Every expected value is the engine's scorecard of the same ledger.
  it("the WICKET's out panel: line 1 the batter (initial + surname) and runs (balls); line 2 the dismissal and its credited bowler, and OUT", () => {
    const { l, frame, moments } = momentLedger();
    const sc = l.scorecard();
    const outLine = sc.innings.at(-1)!.batting.find((b) => b.dismissal?.kind === "bowled")!;
    const dismissal = outLine.dismissal!;
    if (dismissal.kind !== "bowled") throw new Error(`premise: the ledger's wicket is bowled, got ${dismissal.kind}`);
    expect(dismissal.bowler, "premise: the engine credits the bowler").not.toBeNull();
    let checked = 0;
    for (const moment of moments.wicket) {
      const out = oneByTestId(draw({ ...frame, onAir: { kind: "moment", moment } }), "cricket-out");
      expect(textOf(oneByTestId(out, "cricket-out-batter"))).toBe(ruled(NAMES[outLine.person]!));
      expect(textOf(oneByTestId(out, "cricket-out-figures"))).toBe(`${outLine.runs} (${outLine.balls})`);
      expect(textOf(oneByTestId(out, "cricket-out-how"))).toBe(
        en("overlay.cricket.dismissal.withBowler", {
          how: EN["overlay.cricket.how.bowled"]!,
          bowler: ruled(NAMES[dismissal.bowler!]!),
        }),
      );
      expect(textOf(oneByTestId(out, "cricket-out-tag"))).toBe(EN["overlay.moment.out"]);
      checked++;
    }
    // A FOUR or SIX that carries an `out` (a corrupt moment) still draws no panel: only a wicket has one.
    for (const moment of [...moments.four, ...moments.six].map((m) => ({ ...m, out: moments.wicket[0]!.out }))) {
      expect(byTestId(draw({ ...frame, onAir: { kind: "moment", moment } }), "cricket-out"), moment.kind).toEqual([]);
      checked++;
    }
    expect(checked).toBe(6);
  });

  it("line 2 by what the wire carries: caught names the fielder then the bowler; a run out names neither; a coarse wicket keeps the tag", () => {
    const { frame, moments } = momentLedger();
    const base = moments.wicket[0]!;
    const how = (out: NonNullable<typeof base.out>) => {
      const html = draw({ ...frame, onAir: { kind: "moment", moment: { ...base, out } } });
      const hows = byTestId(html, "cricket-out-how");
      return { how: hows.length === 0 ? null : textOf(hows[0]!), tag: textOf(oneByTestId(html, "cricket-out-tag")), html };
    };
    const caught = how({ how: "caught", batter: { name: "Ravi Okafor", masked: false }, bowler: { name: "Jonah Cole", masked: false }, fielder: { name: "Max Ross", masked: false } });
    expect(caught.how).toBe(
      en("overlay.cricket.dismissal.withFielder", { how: EN["overlay.cricket.how.caught"]!, fielder: "M. Ross", bowler: "J. Cole" }),
    );
    // The engine credits no bowler on a run out, so the wire carries none: the fielder it names does not ride alone.
    expect(how({ how: "runout", batter: { name: "Ravi Okafor", masked: false }, fielder: { name: "Max Ross", masked: false } }).how).toBe(EN["overlay.cricket.how.runout"]);
    // A kind the engine grows that this table does not name: no words, the OUT tag still airs.
    const future = how({ how: "future_mode", batter: { name: "Ravi Okafor", masked: false }, bowler: { name: "Jonah Cole", masked: false } });
    expect(future.how).toBeNull();
    expect(future.tag).toBe(EN["overlay.moment.out"]);
    // No figures on the wire (a coarse innings): line 1 is the name alone.
    expect(byTestId(caught.html, "cricket-out-figures")).toEqual([]);
  });

  it("every dismissal kind the ENGINE declares has its words, in every locale (counted)", () => {
    const kinds = CricketWicket.shape.kind.options;
    expect(kinds.length, "anti-vacuity: the engine's kinds").toBeGreaterThan(5);
    expect(Object.keys(HOW_KEY).sort(), "the table is the engine's enum, no more, no less").toEqual([...kinds].sort());
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"]) {
      const dict = dictOf(locale);
      for (const kind of kinds) {
        expect(dict[HOW_KEY[kind]!], `${locale} ${kind}`).toBeTruthy();
        checked++;
      }
    }
    console.log(`[T6b] dismissal words checked: ${checked}`);
    expect(checked).toBe(4 * kinds.length);
  });

  it("the beat and the phase reach the banner (the first beat carries the effect; the .bis beat re-enters without it)", () => {
    const { frame, moments } = momentLedger();
    let checked = 0;
    for (const phase of ["in", "hold", "out"] as const) {
      moments.six.forEach((moment, i) => {
        const banner = oneByTestId(draw({ ...frame, onAir: { kind: "moment", moment }, phase }), "cricket-moment");
        expect(classesOf(banner), `${moment.kind} ${phase}`).toContain(`cx-phase-${phase}`);
        expect(attrOf(banner, "data-beat"), moment.kind).toBe(String(i + 1));
        expect(banner.includes('class="cx-fx"'), `${moment.kind}: the effect plays on the first beat only`).toBe(i === 0);
        checked++;
      });
    }
    expect(checked).toBe(6);
  });

  // T6b review nit (a red remnant on the out panel): the wicket band waits for the stumps' effect, which only the first beat
  // plays. A second beat that inherits the wait stands its word and out panel on bare video for 450 ms. The browser row
  // (`overlay-cricket-design.spec.ts` T6b-14) measures the band's width over time; this is the declaration it reads.
  it("the wicket band waits for the effect on beat 1 and not on beat 2 (the two rules, and the two keyframes they name)", () => {
    const first = cssValue(".cx-event--wicket .cx-ev-band", "animation-name");
    const second = cssValue('.cx-event--wicket[data-beat="2"] .cx-ev-band', "animation-name");
    const base = cssValue(".cx-ev-band", "animation");
    expect(first, "beat 1 waits (the 45 keyframes)").toBe("cx-wipe45");
    expect(second, "beat 2 does not wait: it names the wait-free keyframes the other kinds' bands run").toBe("cx-wipe0");
    expect(base, "the base band runs the wait-free keyframes").toMatch(/^cx-wipe0\b/);
    for (const name of [first, second]) expect(CSS_TEXT, `@keyframes ${name} is declared`).toMatch(new RegExp(`@keyframes ${name}\\s*\\{`));
  });

  it("an unknown cricket moment kind still airs, on its own headline (never a dropped moment)", () => {
    const { frame, moments } = momentLedger();
    const moment = { ...moments.four[0]!, kind: "fifty", headline: "PROBE-HEADLINE" };
    const banner = oneByTestId(draw({ ...frame, onAir: { kind: "moment", moment } }), "cricket-moment");
    expect(attrOf(banner, "data-kind")).toBe("other");
    expect(textOf(oneByTestId(banner, "cricket-moment-word"))).toBe("PROBE-HEADLINE");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("R14 / R25 — no SEAZN LIVE, no timer", () => {
  it("no SEAZN LIVE, no timer; the core watermark is the only Seazn mark (counted 1)", () => {
    const { l } = firstInnings();
    // The design alone: no mark, no badge, no clock — even with an elapsed clock in the frame.
    const alone = draw(cricketFrame(l, { over: { matchElapsed: "12:41" as never } }));
    expect(alone).not.toMatch(/seazn/i);
    expect(textOf(alone)).not.toMatch(/\bLIVE\b/);
    expect(alone).not.toContain("12:41");
    expect(alone).not.toContain("ovl-watermark");
    // Through the REAL stage: the core's one watermark, and the cricket strip beside it.
    const frame = cricketFrame(l);
    const props: OverlayStageProps = {
      fixtureId: "f-t6a",
      initial: frame.live,
      realtime: false,
      sportKey: "cricket",
      sides: SIDES,
      startLabel: null,
      dict: EN,
      decidedTemplates: decidedOutcomeTemplates(en),
    };
    const page = renderToStaticMarkup(<OverlayStage {...props} />);
    expect(byTestId(page, "cricket-strip").length, "the stage drew the cricket design").toBe(1);
    expect(byTestId(page, "ovl-watermark").length).toBe(1);
    // A mark is something drawn: an image or a word. (React hoists the watermark's own image as a preload hint.)
    const marks = [...page.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]).filter((img) => /seazn/i.test(img));
    expect(marks.length, "one Seazn mark").toBe(1);
    expect(marks[0], "and it is the core's watermark").toContain('data-testid="ovl-watermark"');
    expect(textOf(page), "no Seazn word drawn").not.toMatch(/seazn/i);
    expect(textOf(page)).not.toMatch(/\bLIVE\b/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the title lockup (R10, §6.5: always on)", () => {
  const card = GALLERY_SPONSOR_CARDS.find((c) => c.tier === "title") ?? GALLERY_SPONSOR_CARDS[0]!;

  it("title lockup iff frame.titleSponsor — and it stays up under a match card and beside a break card", () => {
    const { l, four } = firstInnings();
    const base = cricketFrame(l);
    expect(byTestId(draw(base), "ovl-lockup-slot"), "no title sponsor").toEqual([]);
    const lockup = renderToStaticMarkup(<TitleLockup card={card} msg={en} />);
    const box = CRICKET_DESIGN.lockupBox;
    const frames: [string, OverlayFrame][] = [
      ["steady", { ...base, titleSponsor: card }],
      ["under a match card", { ...base, titleSponsor: card, scene: { scene: "reconnecting", card: "reconnecting" } }],
      ["beside a sponsor break card", { ...base, titleSponsor: card, onAir: sponsorOnAir("banner") }],
      ["beside a moment", { ...base, titleSponsor: card, onAir: { kind: "moment", moment: momentsAt(base, four)[0]! } }],
    ];
    let checked = 0;
    for (const [why, frame] of frames) {
      const slot = oneByTestId(draw(frame), "ovl-lockup-slot");
      expect(slot, why).toContain(lockup);
      expect(attrOf(slot, "style"), why).toBe(`right:${1920 - box.x - box.width}px;bottom:${1080 - box.y - box.height}px;max-width:${box.width}px`);
      checked++;
    }
    expect(checked).toBe(frames.length);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// T6a review t2: a key whose value is the same in every locale ("RRR", "OV", "FOUR", "WICKET", the dismissal words) has
// no teeth in a per-locale sweep — "RRR" typed as a literal, or the banner word taken from the moment kind, passed. Every
// key the design's source reads is given a PROBE value (its `{vars}` kept), and each probe must be drawn somewhere across
// the states below. The key list is read off the design's own source, never typed here.
describe("every dictionary key the design reads is drawn from the dictionary (probe)", () => {
  it("each key the source names draws its probe value in some state (counted)", () => {
    const src = readdirSync(join(HERE, ".."))
      .filter((f) => /\.tsx?$/.test(f))
      .map((f) => readFileSync(join(HERE, "..", f), "utf8"))
      .join("\n");
    const keys = [...new Set([...src.matchAll(/"(overlay\.[A-Za-z0-9_.]+)"/g)].map((m) => m[1]!))].sort();
    // Pinned: a key that leaves the source (a literal replaced its `msg` call) must not silently leave this list too.
    // A card that adds keys raises it in the same commit.
    // 56: G10 F2 dropped `overlay.scene.reconnecting.scoreLine` from the cricket source (a stale score draws the core's marker, not a card).
    expect(keys.length, "the keys the design reads (raise with a new key; a drop is a literal)").toBe(56);
    const probe: Record<string, string> = { ...EN };
    keys.forEach((k, i) => {
      expect(EN[k], `${k} exists in en`).toBeDefined();
      const vars = [...EN[k]!.matchAll(/\{\w+\}/g)].map((m) => m[0]).join(" ");
      probe[k] = `PRB${i}X ${vars}`.trim();
    });
    const msg: typeof en = (key, vars) => {
      let out = probe[key] ?? key;
      for (const [name, value] of Object.entries(vars ?? {})) out = out.replaceAll(`{${name}}`, String(value));
      return out;
    };
    const html: string[] = [];
    // Batting first (CRR, OV); the chase (NEED n FROM b, RRR); a revised and a DLS chase; a chase with no balls left to
    // state (NEED n); the innings break with a target.
    const { l, four } = firstInnings();
    const six = l.ball({ bat: 6, boundary: 6 });
    const wicket = l.ball({ out: true });
    const first = cricketFrame(l, { msg });
    html.push(draw(first));
    for (const [seq, n] of [[four, 0], [six, 0], [wicket, 0]] as const) {
      html.push(draw({ ...first, onAir: { kind: "moment", moment: momentsAt(first, seq)[n]! } }));
    }
    // Every dismissal kind the engine declares, through the out panel; and a caught with a fielder.
    const out = momentsAt(first, wicket)[0]!;
    const person = { name: "Ravi Okafor", masked: false };
    for (const how of CricketWicket.shape.kind.options) {
      const moment = { ...out, out: { how, batter: person, bowler: { name: "Jonah Cole", masked: false } } };
      html.push(draw({ ...first, onAir: { kind: "moment", moment } }));
    }
    html.push(draw({ ...first, onAir: { kind: "moment", moment: { ...out, out: { how: "caught", batter: person, bowler: person, fielder: person } } } }));
    const brk = chase();
    const brkL = new CricketLedger(T4);
    brkL.ball({ bat: 1 });
    brkL.closeInnings();
    html.push(draw(cricketFrame(brkL, { msg })));
    const chasing = cricketFrame(brk, { msg });
    html.push(draw(chasing));
    const detail = (chasing.live.summary as { detail: Record<string, unknown> }).detail;
    for (const source of ["dls", "manual"]) {
      const summary = { ...(chasing.live.summary as object), detail: { ...detail, targetSource: source } };
      html.push(draw({ ...chasing, live: { ...chasing.live, summary: summary as never } }));
    }
    const face = chasing.faces.cricket!;
    html.push(draw({ ...chasing, faces: { ...chasing.faces, cricket: { ...face, cricketLive: { ...face.cricketLive!, ballsLeft: null } } } }));
    // T6b slice 1, the cards: the over card chasing (TO WIN, RRR, BOWLER, SCORE, P'SHIP, OVER n, RUNS), batting first (RUN
    // RATE), an over of exactly one run (RUN); the batter card (AT THE CREASE, FOURS, SIXES, STRIKE RATE); the innings card
    // (INNINGS BREAK, its target); the toss card (TOSS).
    const single = new CricketLedger(T4);
    for (const bat of [1, 0, 0, 0, 0, 0]) single.ball({ bat });
    const arrived = arrival().l;
    arrived.ball({ bat: 4, boundary: 4 });
    html.push(
      draw(overOn(chaseOver(), { msg })),
      draw(overOn(firstOver(), { msg })),
      draw(overOn(single, { msg })),
      draw(batterOn(arrived, { msg })),
      draw(inningsOn(breakLedger(), { msg })),
      draw(tossOn(new CricketLedger(T4), { msg })),
    );
    // T6b slice 2, the scene cards: Starting soon with and without a start (STARTS IN, the unit labels, Scheduled, STARTING
    // SOON) and cancelled; the countdown's faces (STARTING SHORTLY when due, counting); Result with its highlights, the
    // abandoned / cancelled / held words and the verdict-less "decided" (MATCH ENDED); Stream ended (its title, Match not
    // finished); Reconnecting on a feed each way.
    const start = Date.parse("2026-12-01T19:30:00.000Z");
    const startingBase = startingFrame(start, { msg });
    html.push(
      draw(startingBase),
      draw(startingFrame(null, { msg })),
      draw({ ...startingBase, live: { ...startingBase.live, status: "cancelled" } }),
      renderToStaticMarkup(createElement(CountdownFace, { state: countdownOf(-1), msg })),
      renderToStaticMarkup(createElement(CountdownFace, { state: countdownOf(65_500), msg })),
      draw(resultFrame({ msg, slateMeta: { competition: "Cup", stage: "Final" } })),
      draw(voidFrame("abandoned", { kind: "no_result" }, { msg })),
      draw(voidFrame("cancelled", null, { msg })),
      draw(voidFrame("needs_decision", null, { msg })),
      draw(sceneFrame(inPlay(), "final", { msg, row: { status: "decided", outcome: null } })),
      draw(endedFrame({ msg })),
      draw(reconnectingFrame({ msg })),
    );
    // T6b slice 3, the sponsor looks: the title banner's kicker (TITLE SPONSOR), drawn at the engine's major break.
    html.push(draw(sponsorOn(sponsorLedger(), fullCard("title"), { msg, breakKind: cricketBreakOf("major") })));
    const all = html.join("");
    // `overlay.header.notStarted` is READ to tell the model's own "no label" fallback from a real start label
    // (`scenes.tsx` `startLabelOf`) and is never drawn: its two directions are proven by `cricket-scenes.test.tsx`.
    const COMPARED_ONLY = new Set(["overlay.header.notStarted"]);
    const missing = keys.filter((k, i) => !COMPARED_ONLY.has(k) && !all.includes(`PRB${i}X`));
    expect(COMPARED_ONLY.size, "every key exempted is one the source names").toBe(keys.filter((k) => COMPARED_ONLY.has(k)).length);
    console.log(`[T6b t2] keys the design reads: ${keys.length}, drawn as probes: ${keys.length - missing.length}`);
    expect(missing, "every key the source names is drawn from the dictionary").toEqual([]);
    // And no word is drawn from anywhere else: the English value of a probed all-caps key is no whole word of any probe
    // render's text.
    const text = all.replace(/<[^>]+>/g, " ");
    let words = 0;
    for (const k of keys.filter((k) => /^[A-Z][A-Z ]+$/.test(EN[k]!))) {
      expect(new RegExp(`\\b${EN[k]}\\b`).test(text), `${k}: "${EN[k]}" drawn as a literal`).toBe(false);
      words++;
    }
    expect(words, "anti-vacuity: all-caps words checked").toBeGreaterThanOrEqual(10);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("reduced motion", () => {
  it("reduced motion: same DOM, frozen class (both flag values)", () => {
    const { l, four } = firstInnings();
    const base = cricketFrame(l);
    const onAir: OnAirItem = { kind: "moment", moment: momentsAt(base, four)[0]! };
    const moving = draw({ ...base, onAir, reducedMotion: false });
    const frozen = draw({ ...base, onAir, reducedMotion: true });
    expect(classesOf(oneByTestId(moving, "cricket-design"))).not.toContain("cx-frozen");
    expect(classesOf(oneByTestId(frozen, "cricket-design"))).toContain("cx-frozen");
    expect(frozen.replace(" cx-frozen", ""), "the same content, frozen — never removed").toBe(moving);
    // The freeze is CSS's, and it draws every animation at its END (spec §6.3 "freezes to the hold state"; T6a review I7:
    // `animation: none` froze it at REST, stumps upright). The browser row I7 reads the frozen transforms themselves.
    expect(cssValue(".cx-frozen *", "animation"), "never `animation: none` (that is the rest state)").toBeUndefined();
    expect(cssValue(".cx-frozen *", "animation-duration")).toBe("0s !important");
    expect(cssValue(".cx-frozen *", "animation-fill-mode")).toBe("both !important");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("sequences", () => {
  it("a moment while another airs: the queue's next item replaces the banner, never stacks on it", () => {
    const { l, four } = firstInnings();
    const six = l.ball({ bat: 6, boundary: 6 });
    const frame = cricketFrame(l);
    const [f4] = momentsAt(frame, four);
    const [f6] = momentsAt(frame, six);
    const a = draw({ ...frame, onAir: { kind: "moment", moment: f4! }, phase: "out" });
    const b = draw({ ...frame, onAir: { kind: "moment", moment: f6! }, phase: "in" });
    expect(byTestId(a, "cricket-moment").map((x) => attrOf(x, "data-kind"))).toEqual(["four"]);
    expect(byTestId(b, "cricket-moment").map((x) => attrOf(x, "data-kind"))).toEqual(["six"]);
    // The moment's id keys the banner, so React remounts it and the next effect plays from its start.
    expect(attrOf(oneByTestId(a, "cricket-moment"), "data-moment")).not.toBe(attrOf(oneByTestId(b, "cricket-moment"), "data-moment"));
  });

  it("an undo mid-moment: the FOUR keeps airing as the rule wrote it, while the strip shows the undone crease", () => {
    const { l, four } = firstInnings();
    const before = cricketFrame(l);
    const [moment] = momentsAt(before, four);
    l.undo(four);
    const sc = l.scorecard();
    const after = cricketFrame(l, { over: { onAir: { kind: "moment", moment: moment! } } });
    const html = draw(after);
    expect(attrOf(oneByTestId(html, "cricket-moment"), "data-kind")).toBe("four");
    const striker = sc.innings.at(-1)!.batting.find((b) => b.person === sc.live!.striker)!;
    expect(textOf(oneByTestId(byTestId(html, "cricket-batter")[0]!, "cricket-runs")), "the engine's crease after the undo").toBe(String(striker.runs));
    expect(textOf(oneByTestId(html, "cricket-score"))).toBe(`${sc.innings.at(-1)!.total.runs}-${sc.innings.at(-1)!.total.wickets}`);
  });

  it("stale → fresh: a read on which the cricket source fell back keeps the last good crease; the next good read moves it", () => {
    const { l } = firstInnings();
    const good = cricketFrame(l);
    const goodRows = byTestId(draw(good), "cricket-batter").map(textOf);
    l.ball({ bat: 2 });
    const next = cricketFrame(l);
    const stale: OverlayFrame = { ...next, live: fellBackSnapshot(next.live, ["cricket"]), faces: { plan: null, cricket: good.live } };
    expect(stale.live.cricketLive, "premise: the stale read carries no crease").toBeNull();
    expect(byTestId(draw(stale), "cricket-batter").map(textOf), "the last good face").toEqual(goodRows);
    // T6a review t3: the chips and the bowler panel are the face's too (R40 round 12), never `live`'s — the mutant that
    // read the chips off `frame.live` survived a row that pinned the batter rows only.
    const panel = (html: string) => ({
      chips: byTestId(html, "cricket-chip").map(textOf),
      bowler: byTestId(html, "cricket-bowler-name").map(textOf),
      figures: byTestId(html, "cricket-figures").map(textOf),
    });
    const goodPanel = panel(draw(good));
    expect(goodPanel.chips.length, "premise: the good read has chips").toBeGreaterThan(0);
    expect(goodPanel.bowler.length, "premise: and a bowler").toBe(1);
    expect(panel(draw(stale)), "the stale read keeps the good face's chips, bowler and figures").toEqual(goodPanel);
    expect(panel(draw(next)), "the fresh read moved them").not.toEqual(goodPanel);
    expect(panel(draw(next)).chips).toEqual(l.scorecard().live!.thisOver.map(ballGlyphText));
    const freshRows = byTestId(draw(next), "cricket-batter").map(textOf);
    expect(freshRows, "the fresh read moved the crease").not.toEqual(goodRows);
    const sc = l.scorecard();
    const runs = sc.innings.at(-1)!.batting.find((b) => b.person === sc.live!.nonStriker)!.runs;
    expect(textOf(oneByTestId(byTestId(draw(next), "cricket-batter")[1]!, "cricket-runs"))).toBe(String(runs));
  });

  it("a second innings after a first: the plate moves to the chasing side and the CRR line gives way to the chase", () => {
    const { l } = firstInnings();
    const first = oneByTestId(draw(cricketFrame(l)), "cricket-plate");
    const l2 = chase();
    const second = oneByTestId(draw(cricketFrame(l2)), "cricket-plate");
    expect(textOf(oneByTestId(first, "cricket-team"))).not.toBe(textOf(oneByTestId(second, "cricket-team")));
    expect(textOf(oneByTestId(first, "cricket-note")).startsWith(EN["overlay.cricket.crr"]!)).toBe(true);
    expect(textOf(oneByTestId(second, "cricket-note")).startsWith(EN["overlay.cricket.crr"]!)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("CRICKET_DESIGN's declarations", () => {
  const right = (b: CanvasBox) => b.x + b.width;
  const bottom = (b: CanvasBox) => b.y + b.height;
  const apart = (a: CanvasBox, b: CanvasBox, gap = 0) =>
    right(a) + gap <= b.x || right(b) + gap <= a.x || bottom(a) + gap <= b.y || bottom(b) + gap <= a.y;

  it("declares cricket alone, draws all six kinds, the plan's break order and ONE over-card beat of OVER_CARD_HOLD_MS", () => {
    expect(CRICKET_DESIGN.id).toBe("default");
    expect(CRICKET_DESIGN.sports).toEqual(["cricket"]);
    expect([...CRICKET_DESIGN.draws].sort()).toEqual(["batter-card", "innings-card", "moment", "over-card", "sponsor", "toss"]);
    expect(CRICKET_DESIGN.breakOrder).toEqual(["over-card", "innings-card", "break-card", "sponsor"]);
    expect([...CRICKET_DESIGN.breakOrder].sort(), "a permutation of BREAK_ITEM_KINDS").toEqual([...BREAK_ITEM_KINDS].sort());
    expect(CRICKET_DESIGN.overCard).toEqual({ holdMs: OVER_CARD_HOLD_MS, beats: 1 });
  });

  it("the boxes are T6b's pinned placements: gold banner, silver lower third and partner chip 48 in / 192 up; the lockup right 48 / bottom 144", () => {
    const s = CRICKET_DESIGN.sponsorSlots;
    const PINNED: readonly [string, CanvasBox, number, number | null][] = [
      ["banner", s.banner, 1008, null],
      ["lower_third", s.lower_third, 648, 101],
      ["chip", s.chip, 516, 77],
    ];
    let checked = 0;
    for (const [name, box, width, height] of PINNED) {
      expect(box.x, name).toBe(48);
      expect(1080 - bottom(box), name).toBe(192);
      expect(box.width, name).toBe(width);
      if (height !== null) expect(box.height, name).toBe(height);
      checked++;
    }
    expect(checked).toBe(3);
    const lockup = CRICKET_DESIGN.lockupBox;
    expect(1920 - right(lockup)).toBe(48);
    expect(1080 - bottom(lockup)).toBe(144);
    // The strip is the scene cards' keep-clear box: full width, flush on the floor, 144 tall (spec §6.3).
    expect(CRICKET_DESIGN.sceneCardSafeArea).toEqual({ x: 0, y: 1080 - 144, width: 1920, height: 144 });
    expect(cssValue(".cx-strip", "height"), "the CSS draws the declared strip").toBe("144px");
  });

  it("the boxes keep the core's invariants (as sponsor-slots.test.ts sweeps every registered design; counted)", () => {
    const d = CRICKET_DESIGN;
    let checked = 0;
    const bad: string[] = [];
    for (const [style, slot] of Object.entries(d.sponsorSlots)) {
      if (!apart(slot, d.sceneCardSafeArea, CARD_CLEARANCE_PX)) bad.push(`${style} meets the strip`);
      if (slot.x < 0 || slot.y < 0 || right(slot) > 1920 || bottom(slot) > 1080) bad.push(`${style} leaves the canvas`);
      if (1080 - bottom(slot) < 150) bad.push(`${style} under the floor lift`);
      if (!apart(slot, WATERMARK_BOX, CARD_CLEARANCE_PX)) bad.push(`${style} meets the watermark`);
      checked++;
    }
    const area = (b: CanvasBox) => b.width * b.height;
    expect(area(d.sponsorSlots.banner)).toBeGreaterThan(area(d.sponsorSlots.lower_third));
    expect(area(d.sponsorSlots.chip)).toBeLessThan(area(d.sponsorSlots.lower_third));
    const region = cardRegionFor(d.sceneCardSafeArea);
    expect(region, "the strip leaves a card region").not.toBeNull();
    expect(cardRegionBeside(region!, d.sponsorSlots.banner), "the carousel leaves the card a region").not.toBeNull();
    if (!apart(d.lockupBox, WATERMARK_BOX, CARD_CLEARANCE_PX)) bad.push("the lockup meets the watermark");
    expect(checked, "anti-vacuity").toBe(3);
    expect(bad).toEqual([]);
  });

  it("the top Component is hookless: called as a plain function, outside React, for every state here", () => {
    const { l, four } = firstInnings();
    const base = cricketFrame(l);
    const states: OverlayFrame[] = [
      base,
      { ...base, onAir: { kind: "moment", moment: momentsAt(base, four)[0]! } },
      { ...base, titleSponsor: GALLERY_SPONSOR_CARDS[0]! },
      { ...base, reducedMotion: true },
    ];
    for (const frame of states) expect(() => CRICKET_DESIGN.Component({ frame })).not.toThrow();
    expect(states.length).toBe(4);
  });
});
