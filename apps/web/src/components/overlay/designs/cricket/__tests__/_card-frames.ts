// Per-sport overlay T6b (slice 1): the cricket cards' REAL frames, shared by the card suites (the cards test, the strip's
// dictionary probe, the R62 locale sweep).
//
// Every ledger is INPUTS only — what a card shows is read back off the engine's scorecard of it (TEST-STRATEGY rule 2) —
// and every card on air is the one the REAL producer raises on that ledger (`endOfOverMoment`, `batterCardMoment`,
// `inningsCardMoment`, `tossMoment`), mapped to an on-air item by the core's own `onAirOf`: the seam is driven through its
// producer and its consumer, not a fixture on both ends.
//
// Leading underscore = helper, not a suite.
import { expect } from "vitest";
import { BATTER_CARD_BASELINE_NONE, batterCardMoment, inningsCardMoment } from "@/lib/overlay-cricket-cards";
import { CLOSED_OVER_BASELINE_NONE, OVER_CARD_HOLD_MS, endOfOverMoment } from "@/lib/overlay-end-of-over";
import { tossMoment } from "@/lib/overlay-openers";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { onAirOf } from "../../../core/on-air";
import type { Phase } from "../../../moment-queue";
import type { OverlayFrame } from "../../types";
import { CricketLedger, SIDES, T4, cricketFrame, type CricketFrameOpts } from "./_cricket-frame";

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

export const onAir = (frame: OverlayFrame, moment: OverlayMoment, phase: Phase = "hold"): OverlayFrame => {
  const item = onAirOf(moment, frame.faces.plan);
  expect(item, "premise: the core maps the moment to an on-air item").not.toBeNull();
  return { ...frame, onAir: item, phase };
};

export function overMoment(frame: OverlayFrame): OverlayMoment {
  const closed = frame.faces.cricket?.lastClosedOver ?? null;
  expect(closed, "premise: an over has closed").not.toBeNull();
  const moments = endOfOverMoment({ closed, since: CLOSED_OVER_BASELINE_NONE, msg: frame.msg, holdMs: OVER_CARD_HOLD_MS, beats: 1 });
  expect(moments, "premise: the producer raises the over's card").not.toBeNull();
  expect(moments!.length, "premise: this design's over card is ONE beat").toBe(1);
  return moments![0]!;
}
export function batterMoment(frame: OverlayFrame): OverlayMoment {
  const m = batterCardMoment({ live: frame.faces.cricket?.cricketLive, baseline: BATTER_CARD_BASELINE_NONE, msg: frame.msg });
  expect(m, "premise: the producer raises the arrival's card").not.toBeNull();
  return m!;
}
export function inningsMoment(frame: OverlayFrame): OverlayMoment {
  const m = inningsCardMoment({ brk: frame.faces.cricket?.cricketInningsBreak, baselineSeq: 0, atMount: null, msg: frame.msg });
  expect(m, "premise: the producer raises the break's card").not.toBeNull();
  return m!;
}
export function tossCard(frame: OverlayFrame): OverlayMoment {
  const toss = frame.faces.cricket?.cricketToss;
  const m = tossMoment({ toss, sideNames: [SIDES[0].name, SIDES[1].name], scoringStarted: false, msg: frame.msg });
  expect(m, "premise: the producer raises the toss").not.toBeNull();
  return m!;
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
