// Per-sport overlay T3 (Calls, R40 rule 2) — THE REGISTRATION SWEEP over every position producer (`POSITION_OF`), and
// beside it the moment-source sweep (rule 4). A producer the groups plans add joins both sweeps with no new test code.
//
// Each expected value comes from the PRODUCER's own output over the same snapshot (its moment's seq, `retractBy`,
// `source`), never typed. The sweep calls `stageRead(d, "cricket")`: T3's over and batter arms are cricket's, and read
// `sportKey` only for the pre-match floor (T5 review I2; `overlay-cricket-cards.test.ts` BP1 proves it).
//
// Groups 1-2, G1 (P21/P26): the `toss` member is GENERIC, so it runs once per toss sport — every registry module whose
// `eventSchemas` holds `<key>.toss` (cricket, tennis, carrom today), each on its own sport's snapshot and page key. The
// expected number of checks is derived from `POSITION_OF`'s members and the toss sports, never typed.
//
// Group 3 (H5, R52, C14): the `carromBoard` member is CARROM's, so it runs on a carrom snapshot built from a real ledger through the loader's
// own pure body (`wireOf`), under the page key "carrom" — `SNAPSHOT_OF` names each member's snapshot and page key, and a member added with no
// entry is a tsc error. R2b (the position right after a game-closing board) and `carromBoardPositionOf`'s null rows sit beside it.
import { describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { snapshot } from "@/components/overlay/__tests__/_reads";
import { POSITION_OF, carromBoardPositionOf, momentSource, stageRead } from "../overlay-incoming";
import { CLOSED_OVER_BASELINE_NONE, END_OF_OVER_HOLD_MS, endOfOverMoment } from "../overlay-end-of-over";
import { tossMoment } from "../overlay-openers";
import { overlayTossOf, tossSourceOf } from "../overlay-toss";
import { CARROM_BOARD_KEY_STRIDE, carromBoardKey, momentsFor, sponsorMoments, type OverlayMoment, type PositionProducer } from "../overlay-moments";
import { SPONSOR_HOLD_MS_BY_SIZE, SPONSOR_STYLE_BY_TIER, sponsorMomentId } from "../sponsor-plan";
import type { OverlayClosedOver, OverlayCricketLive } from "../overlay-cricket";
import { BATTER_CARD_BASELINE_NONE, batterCardMoment, inningsCardMoment } from "../overlay-cricket-cards";
import { breakCardMoment } from "../overlay-break-card";
import { matchWonMoment } from "../overlay-match-won";
import { matchDrawnMoment } from "../overlay-match-drawn";
import { CLOCK_GOAL_BREAK_CARDS } from "@/components/overlay/designs/clock-goal/break-cards";
import { walkToDecision } from "@/server/overlay/gallery-snapshots";
import { AWAY, HOME, newLedger } from "@/server/overlay/__tests__/_ledgers";
import { bankBoard, carromRig, detailThrough } from "@/server/overlay/__tests__/_carrom-rig";
import { wireOf } from "@/server/overlay/__tests__/_wire";

const msg = (key: string) => key;
const SIDES: [string, string] = ["Hawks", "Royals"];
const CLOSED: OverlayClosedOver = { inningsIndex: 0, over: 3, runs: 7, wickets: 1, score: "21/1", glyphs: [], batters: [] };
/** T5: the crease after two wickets — batter 4 has walked in beside opener 2. */
const BAT = (order: number, onStrike: boolean) => ({ order, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: null, onStrike });
const LIVE: OverlayCricketLive = {
  inningsIndex: 0,
  batters: [BAT(4, true), BAT(2, false)],
  thisOver: [],
  partnership: { runs: 0, balls: 0 },
  crr: 7,
  rrr: null,
  needRuns: null,
  ballsLeft: 102,
  target: null,
};

/** A cricket snapshot on which every T3 producer has something to raise. */
const D: OverlayLiveData = snapshot({
  lastSeq: 30,
  lastClosedOver: CLOSED,
  cricketToss: { wonBySide: 0, elected: "bat" },
  scoringStarted: false,
  cricketLive: LIVE,
  cricketInningsBreak: { seq: 30, inningsIndex: 0, target: null },
});

/** G1: one snapshot per toss sport — the page's own sport key and a wire that carries ITS toss (and no other sport's). */
const TOSS_SNAPSHOT: Readonly<Record<string, OverlayLiveData>> = {
  cricket: D,
  tennis: snapshot({ lastSeq: 30, tennisToss: { servesFirstSide: 1 }, scoringStarted: false }),
  carrom: snapshot({ lastSeq: 30, carromToss: { firstBreakSide: 1 }, scoringStarted: false }),
};
const TOSS_SPORTS = builtinModules.filter((m) => Object.hasOwn(m.eventSchemas ?? {}, `${m.key}.toss`)).map((m) => m.key);

/** Group 3 (H5): a carrom wire off a REAL ledger whose newest board leaves its game open (game 1, board 1) — `carromBoard`'s snapshot. */
const CARROM_RIG = (() => {
  const rig = carromRig();
  bankBoard(rig, HOME, 5);
  return rig;
})();
const CARROM_D: OverlayLiveData = wireOf(CARROM_RIG);

/** The snapshot and the page's sport key each member is swept on: cricket's three arms read the cricket snapshot `D`; carrom's reads a carrom wire. */
const SNAPSHOT_OF: { readonly [P in PositionProducer]: { d: OverlayLiveData; sportKey: string } } = {
  endOfOver: { d: D, sportKey: "cricket" },
  batterCard: { d: D, sportKey: "cricket" },
  toss: { d: D, sportKey: "cricket" },
  carromBoard: { d: CARROM_D, sportKey: "carrom" },
};

/** Each member's OWN producer over a snapshot, or the task that brings it (skipped by name). */
const PRODUCER: { readonly [P in PositionProducer]: ((d: OverlayLiveData) => OverlayMoment | null) | { owedTo: string } } = {
  endOfOver: (d) =>
    endOfOverMoment({ closed: d.lastClosedOver, since: CLOSED_OVER_BASELINE_NONE, msg, holdMs: END_OF_OVER_HOLD_MS, beats: 1 })?.[0] ?? null,
  batterCard: (d) => batterCardMoment({ live: d.cricketLive ?? null, baseline: BATTER_CARD_BASELINE_NONE, msg }),
  toss: (d) => tossMoment({ toss: overlayTossOf(d), sideNames: SIDES, scoringStarted: d.scoringStarted === true, msg }),
  // Group 3 (H5): the BOARD n slab `momentsFor` raises from the snapshot's own window (the position-keyed one, never a typed key).
  carromBoard: (d) => momentsFor("carrom", d.recent ?? [], 0, msg, SIDES).find((m) => m.retractBy === "carromBoard") ?? null,
};

describe("the registration sweep (POSITION_OF)", () => {
  const members = Object.keys(POSITION_OF) as PositionProducer[];

  it("R1–R3 per member: the gate nulls a fallen-back source; the position is its producer's seq; the moment names both", () => {
    let checked = 0;
    const skipped: string[] = [];
    for (const member of members) {
      const arm = POSITION_OF[member];
      const { d: snap, sportKey } = SNAPSHOT_OF[member];
      const source = arm.sourceOf(snap, sportKey);
      // R1 — the source named in `fellBack`, its fields KEPT, so `of` would still answer: only the gate can null it.
      const fell: OverlayLiveData = { ...snap, fellBack: [source] };
      expect(stageRead(fell, sportKey).positions[member], `R1 ${member}`).toBeNull();
      checked++;
      const producer = PRODUCER[member];
      if (typeof producer !== "function") {
        skipped.push(`${member} R2/R3: ${producer.owedTo}`);
        continue;
      }
      const moment = producer(snap);
      expect(moment, `premise: ${member}'s producer raises a moment from its snapshot`).not.toBeNull();
      // R2 — known source: the position is the seq of the moment its own producer raises from the same snapshot.
      expect(stageRead(snap, sportKey).positions[member], `R2 ${member}`).toBe(moment!.seq);
      checked++;
      // R3 — the moment says which producer may retract it, and which source it reads.
      expect({ retractBy: moment!.retractBy, source: moment!.source }, `R3 ${member}`).toEqual({ retractBy: member, source });
      checked++;
    }
    expect(members.length, "cricket's three arms and carrom's BOARD n (H5)").toBeGreaterThanOrEqual(4);
    expect(Object.keys(SNAPSHOT_OF).sort(), "every member has a snapshot").toEqual([...members].sort());
    expect(skipped, "every member has its producer since T5").toEqual([]);
    expect(checked).toBe(members.length * 3);
  });

  it("the toss member, once per toss sport: R1 its source falls back → null; R2 known → the moment's seq; R3 the moment names both (counted)", () => {
    expect(TOSS_SPORTS.filter((k) => !(k in TOSS_SNAPSHOT)), "toss sports with no snapshot here (a new one fails by name)").toEqual([]);
    expect(TOSS_SPORTS.length, "cricket, tennis and carrom").toBeGreaterThanOrEqual(3);
    let checked = 0;
    for (const sportKey of TOSS_SPORTS) {
      const d = TOSS_SNAPSHOT[sportKey]!;
      const arm = POSITION_OF.toss;
      const source = arm.sourceOf(d, sportKey);
      // R1 — the sport's source named in `fellBack`, its fields KEPT: only the gate can null it.
      expect(stageRead({ ...d, fellBack: [source] }, sportKey).positions.toss, `R1 ${sportKey}`).toBeNull();
      checked++;
      const moment = (PRODUCER.toss as (d: OverlayLiveData) => OverlayMoment | null)(d);
      expect(moment, `premise: ${sportKey}'s toss producer raises a moment`).not.toBeNull();
      // R2 — known: the position IS the moment's seq (the card's own id).
      expect(stageRead(d, sportKey).positions.toss, `R2 ${sportKey}`).toBe(moment!.seq);
      checked++;
      // R3 — the moment names its retracting producer and the source the ARM reads.
      expect({ retractBy: moment!.retractBy, source: moment!.source }, `R3 ${sportKey}`).toEqual({ retractBy: "toss", source });
      checked++;
    }
    // 3 checks per toss sport; cricket's is the third member's row above, so the sweep as a whole is derived from both.
    expect(checked).toBe(TOSS_SPORTS.length * 3);
  });

  it("the tennis and carrom arms read the FOLD (a fold fallback nulls them, a cricket-bundle fallback does not) — and cricket the opposite", () => {
    const rows: [string, "fold" | "cricket", "fold" | "cricket"][] = [
      ["tennis", "fold", "cricket"],
      ["carrom", "fold", "cricket"],
      ["cricket", "cricket", "fold"],
    ];
    let checked = 0;
    for (const [sportKey, nulling, keeping] of rows) {
      const d = TOSS_SNAPSHOT[sportKey]!;
      expect(POSITION_OF.toss.sourceOf(d, sportKey), `${sportKey}: the arm's source`).toBe(nulling);
      expect(stageRead({ ...d, fellBack: [nulling] }, sportKey).positions.toss, `${sportKey}: ${nulling} fell back`).toBeNull();
      // A cricket fallback leaves the fold known, so a fold-sourced toss still reads; and a fold fallback makes the
      // cricket bundle unknown too (`fold` falling back makes all four sources unknown), so cricket's nulls on either.
      const other = stageRead({ ...d, fellBack: [keeping] }, sportKey).positions.toss;
      if (sportKey === "cricket") expect(other, `${sportKey}: a fold fallback leaves nothing known`).toBeNull();
      else expect(other, `${sportKey}: a cricket-bundle fallback leaves the fold's toss readable`).toBe(0);
      checked++;
    }
    expect(checked).toBe(rows.length);
  });

  it("R1's pair: the same snapshot with nothing fallen back gives each producing member a number", () => {
    const read = stageRead(D, "cricket");
    expect(read.positions.endOfOver).not.toBeNull();
    expect(read.positions.toss).not.toBeNull();
    expect(read.positions.batterCard).not.toBeNull();
    expect(stageRead(CARROM_D, "carrom").positions.carromBoard).not.toBeNull();
  });

  it("carromBoard R2b (C14): right after a board that CLOSED game 1 with the match open, the position is game 2's open key - above every game 1 key, below game 2's first board", () => {
    const rig = carromRig();
    // Three maximum boards close game 1 (the default gameTo is 25): the match is open, so `bankGame` has opened game 2 already.
    const coinsMax = 9;
    for (let i = 0; i < 3; i++) bankBoard(rig, HOME, coinsMax);
    const folded = detailThrough(rig, rig.events.length);
    expect(folded.length, "premise: the engine opened game 2").toBe(2);
    expect(folded[0]!.winner, "premise: game 1 is won").not.toBeNull();
    expect(folded[1]!.boards.length, "premise: game 2 holds no board yet").toBe(0);
    const d = wireOf(rig);
    const position = stageRead(d, "carrom").positions.carromBoard;
    const game1Keys = folded[0]!.boards.map((_, i) => carromBoardKey(1, i + 1)!);
    expect(game1Keys.length, "anti-vacuity: game 1 banked boards").toBeGreaterThan(0);
    expect(position, "derived from the engine's own game count").toBe(folded.length * CARROM_BOARD_KEY_STRIDE);
    expect(position!, "above every game 1 key").toBeGreaterThan(Math.max(...game1Keys));
    expect(position!, "below game 2's first board").toBeLessThan(carromBoardKey(2, 1)!);
    // ...and the pair: game 2's first board moves it to that board's own key.
    bankBoard(rig, AWAY, 4);
    expect(stageRead(wireOf(rig), "carrom").positions.carromBoard).toBe(carromBoardKey(2, 1));
  });

  it("carromBoardPositionOf: null for every other registry sport, a null summary and a detail with no readable games - never 0 (counted)", () => {
    const carromSummary = CARROM_D.summary;
    expect(carromBoardPositionOf("carrom", carromSummary), "premise: carrom's own summary answers a number").not.toBeNull();
    let checked = 0;
    for (const mod of builtinModules) {
      if (mod.key === "carrom") continue;
      expect(carromBoardPositionOf(mod.key, carromSummary), `${mod.key} (carrom's summary under another page key)`).toBeNull();
      checked++;
    }
    expect(checked, "anti-vacuity: the registry's other sports").toBe(builtinModules.length - 1);
    expect(checked).toBeGreaterThan(5);
    const bad: [string, OverlayLiveData["summary"]][] = [
      ["a null summary", null],
      ["no detail", { headline: "x" }],
      ["a detail that is no object", { detail: 4 }],
      ["a detail with no games", { detail: {} }],
      ["an empty games list", { detail: { games: [] } }],
      ["a last game with no boards list", { detail: { games: [{ score: {}, winner: null }] } }],
      ["a last game that is no object", { detail: { games: [3] } }],
    ];
    for (const [why, summary] of bad) expect(carromBoardPositionOf("carrom", summary), why).toBeNull();
    expect(bad.length).toBeGreaterThan(0);
    // The stride: a game holding the stride's worth of boards has no key (carromBoardKey's guard), so the position is no evidence either.
    const tooMany = { detail: { games: [{ boards: new Array<unknown>(CARROM_BOARD_KEY_STRIDE).fill({}) }] } };
    expect(carromBoardPositionOf("carrom", tooMany)).toBeNull();
    expect(carromBoardPositionOf("carrom", { detail: { games: [{ boards: new Array<unknown>(CARROM_BOARD_KEY_STRIDE - 1).fill({}) }] } })).toBe(
      CARROM_BOARD_KEY_STRIDE + CARROM_BOARD_KEY_STRIDE - 1,
    );
  });
});

describe("the moment-source sweep (rule 4): each producer stamps its carrier's source", () => {
  it("momentsFor, breakCardMoment, matchWonMoment and matchDrawnMoment → window (absent); endOfOverMoment, inningsCardMoment and batterCardMoment → cricket; tossMoment → its sport's toss source (cricket cricket; tennis and carrom fold); sponsorMoments → plan", () => {
    const four = momentsFor("cricket", [{ seq: 9, type: "cricket.ball", at: "2026-11-30T10:00:00.000Z", payload: { boundary: 4, runs: 4 } }], 0, msg, SIDES)[0]!;
    // T4: the look is the card's tier's (gold), the hold the break's size's (over_end is a minor).
    const look = { style: SPONSOR_STYLE_BY_TIER.gold, holdMs: SPONSOR_HOLD_MS_BY_SIZE.minor };
    const card = sponsorMoments({
      cards: [{ id: "c", sponsorId: "s", name: "S", logoUrl: null, tier: "gold", onStream: true }],
      airings: [{ momentId: sponsorMomentId(30, "over_end"), seq: 30, cardId: "c", style: look.style, holdMs: look.holdMs, breakKind: "over_end" }],
    })[0]!;
    // Groups 1-2 (G3): the break card and MATCH WON, off the REAL wire — a half-time whistle's window, and a football match the
    // walk decided (a win: a draw raises none). Both are ledger-keyed and read the window.
    const ht = newLedger("football");
    ht.add("core.start", {});
    ht.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    ht.add("football.period", { phase: "HT" });
    const breakCard = breakCardMoment({ recent: wireOf(ht).recent, baselineSeq: 0, breakCards: CLOCK_GOAL_BREAK_CARDS.football!, msg })[0]!;
    const decided = (() => {
      for (let seed = 1; seed <= 24; seed++) {
        const probe = newLedger("football");
        const rig = newLedger("football");
        for (const ev of walkToDecision("football", probe.module, probe.cfg, probe.lineups, seed)) rig.add(ev.type, ev.payload);
        if ((rig.fold().outcome as { kind?: string } | null)?.kind === "win") return wireOf(rig);
      }
      throw new Error("premise: no football walk in 24 seeds decided a win");
    })();
    const matchWon = matchWonMoment({ live: decided, baselineSeq: 0, departed: false, msg })!;
    // Group 3 (H1): DRAW off a level full-time whistle's wire (a sport event decides it).
    const level = newLedger("football");
    level.add("core.start", {});
    level.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    level.add("football.period", { phase: "HT" });
    level.add("football.period", { phase: "FT" });
    const matchDrawn = matchDrawnMoment({ live: wireOf(level), baselineSeq: 0, departed: false, msg })!;
    const producerRows: [string, OverlayMoment | null, string][] = [
      ["momentsFor", four, "window"],
      ["breakCardMoment", breakCard ?? null, "window"],
      ["matchWonMoment", matchWon ?? null, "window"],
      ["matchDrawnMoment", matchDrawn ?? null, "window"],
      ["endOfOverMoment", (PRODUCER.endOfOver as (d: OverlayLiveData) => OverlayMoment | null)(D), "cricket"],
      ["tossMoment", (PRODUCER.toss as (d: OverlayLiveData) => OverlayMoment | null)(D), "cricket"],
      ["inningsCardMoment", inningsCardMoment({ brk: D.cricketInningsBreak, baselineSeq: 0, atMount: new Set(), msg }), "cricket"],
      ["batterCardMoment", (PRODUCER.batterCard as (d: OverlayLiveData) => OverlayMoment | null)(D), "cricket"],
      ["sponsorMoments", card, "plan"],
    ];
    // Group 3 (H5): the one group 3 `momentsFor` rule that stamps a position key stamps its arm's own source, EXPLICITLY (an absent source
    // also reads as "window", so the stamp itself is asserted below, not just `momentSource`).
    const board = (PRODUCER.carromBoard as (d: OverlayLiveData) => OverlayMoment | null)(CARROM_D);
    expect(board, "premise: the carrom wire raises a BOARD n slab").not.toBeNull();
    expect(board!.source, "stamped, not defaulted").toBe("window");
    expect(board!.source).toBe(POSITION_OF.carromBoard.sourceOf(CARROM_D, "carrom"));
    producerRows.push(["momentsFor (carrom BOARD n)", board, "window"]);
    // G1 (M7): the toss rows beyond cricket's — one per toss sport the registry declares, each stamped `tossSourceOf`.
    const tossRows: [string, OverlayMoment | null, string][] = TOSS_SPORTS.filter((k) => k !== "cricket").map(
      (k) => [`tossMoment (${k})`, (PRODUCER.toss as (d: OverlayLiveData) => OverlayMoment | null)(TOSS_SNAPSHOT[k]!), "fold"] as [string, OverlayMoment | null, string],
    );
    const rows = [...producerRows, ...tossRows];
    let checked = 0;
    for (const [producer, moment, source] of rows) {
      expect(moment, `premise: ${producer} raised a moment`).not.toBeNull();
      expect(momentSource(moment!), producer).toBe(source);
      checked++;
    }
    expect(four.source, "a slab leaves its source absent (the `priority` precedent)").toBeUndefined();
    // Guard v3 rule 1: the three ledger-keyed producers carry NO `retractBy` (a position-keyed stamp would let a redo's re-derived
    // id be forgotten without proof) and an ABSENT source (a "plan" or "cricket" stamp would pull them on the wrong fallback).
    for (const [name, m] of [["breakCardMoment", breakCard], ["matchWonMoment", matchWon], ["matchDrawnMoment", matchDrawn]] as const) {
      expect(m, `premise: ${name} raised a moment`).toBeDefined();
      expect(m, name).not.toHaveProperty("retractBy");
      expect(m, name).not.toHaveProperty("source");
    }
    // Every row was checked (none skipped), the producer rows are the list above (not a typed count), and the toss rows are one
    // per toss sport beyond cricket — derived from the registry, never typed. An empty sweep is a failure.
    expect(checked, "every row checked").toBe(rows.length);
    expect(tossRows.length, "one toss row per registry toss sport beyond cricket").toBe(TOSS_SPORTS.length - 1);
    expect(producerRows.length, "anti-vacuity: the producer list is not empty").toBeGreaterThan(0);
    expect(checked).toBe(producerRows.length + (TOSS_SPORTS.length - 1));
    // …and the rows' source IS what the page's source reader says for that sport (the arm and the stamp cannot drift apart).
    for (const k of TOSS_SPORTS) expect(tossSourceOf(k), k).toBe(k === "cricket" ? "cricket" : "fold");
  });
});
