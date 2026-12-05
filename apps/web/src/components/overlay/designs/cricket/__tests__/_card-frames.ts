// Per-sport overlay T6b (slice 1): the cricket cards' REAL frames, shared by the card suites (the cards test, the strip's
// dictionary probe, the R62 locale sweep).
//
// Every ledger is INPUTS only — what a card shows is read back off the engine's scorecard of it (TEST-STRATEGY rule 2) —
// and every card on air is the one the REAL producer raises on that ledger (`endOfOverMoment`, `batterCardMoment`,
// `inningsCardMoment`, `tossMoment`), mapped to an on-air item by the core's own `onAirOf`: the seam is driven through its
// producer and its consumer, not a fixture on both ends.
//
// No vitest import: the browser spec (`e2e/overlay-cricket-design.spec.ts`) loads this module through its vite harness, where
// vitest's `expect` has no runner behind it. A premise that fails is a thrown error — a red in either runner.
//
// Leading underscore = helper, not a suite.
import { BATTER_CARD_BASELINE_NONE, batterCardMoment, inningsCardMoment } from "@/lib/overlay-cricket-cards";
import { CLOSED_OVER_BASELINE_NONE, OVER_CARD_HOLD_MS, endOfOverMoment } from "@/lib/overlay-end-of-over";
import { tossMoment } from "@/lib/overlay-openers";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { onAirOf } from "../../../core/on-air";
import type { Phase } from "../../../moment-queue";
import type { OverlayFrame } from "../../types";
import { CricketLedger, T4, cricketFrame, type CricketFrameOpts } from "./_cricket-frame";

// ---------------------------------------------------------------------------------------------------------------------
// Ledgers.

/** Batting first, over 1: 1, a wide, FOUR, dot, bowled, SIX, 1 — six legal balls and a wide (seven chips), a wicket in it. */
export function firstOver(): CricketLedger {
  const l = new CricketLedger(T4);
  l.ball({ bat: 1 });
  l.ball({ wide: true });
  l.ball({ bat: 4, boundary: 4 });
  l.ball();
  l.ball({ out: true });
  l.ball({ bat: 6, boundary: 6 });
  l.ball({ bat: 1 });
  return l;
}
/** The chase's first over: the first innings is two SIXES and a FOUR to its quota (16), the second's six balls 1, 0, 2, 0, 1, 0. */
export function chaseOver(): CricketLedger {
  const l = new CricketLedger(T4);
  l.ball({ bat: 6, boundary: 6 });
  l.ball({ bat: 6, boundary: 6 });
  l.ball({ bat: 4, boundary: 4 });
  l.closeInnings();
  for (const bat of [1, 0, 2, 0, 1, 0]) l.ball({ bat });
  return l;
}
/** Batter 3's arrival: one single, then a wicket — order 3 walks in on 0 (0) and takes strike. Answers the wicket's seq. */
export function arrival(): { l: CricketLedger; wicket: number } {
  const l = new CricketLedger(T4);
  l.ball({ bat: 1 });
  const wicket = l.ball({ out: true });
  return { l, wicket };
}

// ---------------------------------------------------------------------------------------------------------------------
// The REAL producers → the core's own mapper → a frame with the card on air.

/** A premise of a frame's construction: false is a thrown, named error (never a silently different frame). */
function premise(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`premise: ${what}`);
}

export const onAir = (frame: OverlayFrame, moment: OverlayMoment, phase: Phase = "hold"): OverlayFrame => {
  const item = onAirOf(moment, frame.faces.plan);
  premise(item !== null, "the core maps the moment to an on-air item");
  return { ...frame, onAir: item, phase };
};

export function overMoment(frame: OverlayFrame): OverlayMoment {
  const closed = frame.faces.cricket?.lastClosedOver ?? null;
  premise(closed !== null, "an over has closed");
  const moments = endOfOverMoment({ closed, since: CLOSED_OVER_BASELINE_NONE, msg: frame.msg, holdMs: OVER_CARD_HOLD_MS, beats: 1 });
  premise(moments !== null, "the producer raises the over's card");
  premise(moments.length === 1, "this design's over card is ONE beat");
  return moments[0]!;
}
export function batterMoment(frame: OverlayFrame): OverlayMoment {
  const m = batterCardMoment({ live: frame.faces.cricket?.cricketLive, baseline: BATTER_CARD_BASELINE_NONE, msg: frame.msg });
  premise(m !== null, "the producer raises the arrival's card");
  return m;
}
export function inningsMoment(frame: OverlayFrame): OverlayMoment {
  const m = inningsCardMoment({ brk: frame.faces.cricket?.cricketInningsBreak, baselineSeq: 0, atMount: null, msg: frame.msg });
  premise(m !== null, "the producer raises the break's card");
  return m;
}
export function tossCard(frame: OverlayFrame): OverlayMoment {
  const toss = frame.faces.cricket?.cricketToss;
  const m = tossMoment({ toss: toss ? { sport: "cricket", toss } : null, sideNames: [frame.model.sides[0].name, frame.model.sides[1].name], scoringStarted: false, msg: frame.msg });
  premise(m !== null, "the producer raises the toss");
  return m;
}

export const overOn = (l: CricketLedger, opts: CricketFrameOpts = {}, phase: Phase = "hold"): OverlayFrame => {
  const base = cricketFrame(l, opts);
  return onAir(base, overMoment(base), phase);
};
export const batterOn = (l: CricketLedger, opts: CricketFrameOpts = {}): OverlayFrame => {
  const base = cricketFrame(l, opts);
  return onAir(base, batterMoment(base));
};
export const inningsOn = (l: CricketLedger, opts: CricketFrameOpts = {}): OverlayFrame => {
  const base = cricketFrame(l, opts);
  return onAir(base, inningsMoment(base));
};
export const tossOn = (l: CricketLedger, opts: CricketFrameOpts = {}): OverlayFrame => {
  const base = cricketFrame(l, opts);
  return onAir(base, tossCard(base));
};

/** One ball, a wicket, then the innings closed: the interval the innings card airs in (the engine states the chase's target). */
export function breakLedger(): CricketLedger {
  const l = new CricketLedger(T4);
  l.ball({ bat: 1 });
  l.ball({ out: true });
  l.closeInnings();
  return l;
}
