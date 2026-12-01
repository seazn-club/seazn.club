// Per-sport overlay T3 (Calls, R40 rule 2) — THE REGISTRATION SWEEP over every position producer (`POSITION_OF`), and
// beside it the moment-source sweep (rule 4). A producer the groups plans add joins both sweeps with no new test code.
//
// Each expected value comes from the PRODUCER's own output over the same snapshot (its moment's seq, `retractBy`,
// `source`), never typed. The sweep calls `stageRead(d, "cricket")`: T3's three arms are cricket's and ignore `sportKey`
// (round 12; the groups plan's G1 owns the mutant that proves the parameter).
import { describe, expect, it } from "vitest";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { snapshot } from "@/components/overlay/__tests__/_reads";
import { POSITION_OF, momentSource, stageRead } from "../overlay-incoming";
import { CLOSED_OVER_BASELINE_NONE, END_OF_OVER_HOLD_MS, endOfOverMoment } from "../overlay-end-of-over";
import { tossMoment } from "../overlay-openers";
import { momentsFor, sponsorMoments, type OverlayMoment, type PositionProducer } from "../overlay-moments";
import { SPONSOR_HOLD_MS_BY_SIZE, SPONSOR_STYLE_BY_TIER, sponsorMomentId } from "../sponsor-plan";
import type { OverlayClosedOver } from "../overlay-cricket";

const msg = (key: string) => key;
const SIDES: [string, string] = ["Hawks", "Royals"];
const CLOSED: OverlayClosedOver = { inningsIndex: 0, over: 3, runs: 7, wickets: 1, score: "21/1", glyphs: [], batters: [] };

/** A cricket snapshot on which every T3 producer has something to raise. */
const D: OverlayLiveData = snapshot({
  lastSeq: 30,
  lastClosedOver: CLOSED,
  cricketToss: { wonBySide: 0, elected: "bat" },
  scoringStarted: false,
});

/** Each member's OWN producer over a snapshot, or the task that brings it (skipped by name). */
const PRODUCER: { readonly [P in PositionProducer]: ((d: OverlayLiveData) => OverlayMoment | null) | { owedTo: string } } = {
  endOfOver: (d) =>
    endOfOverMoment({ closed: d.lastClosedOver, since: CLOSED_OVER_BASELINE_NONE, msg, holdMs: END_OF_OVER_HOLD_MS, beats: 1 })?.[0] ?? null,
  batterCard: { owedTo: "T5 (the batter card's producer lands with T5's wire)" },
  toss: (d) => tossMoment({ toss: d.cricketToss, sideNames: SIDES, scoringStarted: d.scoringStarted === true, msg }),
};

describe("the registration sweep (POSITION_OF)", () => {
  const members = Object.keys(POSITION_OF) as PositionProducer[];

  it("R1–R3 per member: the gate nulls a fallen-back source; the position is its producer's seq; the moment names both", () => {
    let checked = 0;
    const skipped: string[] = [];
    for (const member of members) {
      const arm = POSITION_OF[member];
      const source = arm.sourceOf(D, "cricket");
      // R1 — the source named in `fellBack`, its fields KEPT, so `of` would still answer: only the gate can null it.
      const fell: OverlayLiveData = { ...D, fellBack: [source] };
      expect(stageRead(fell, "cricket").positions[member], `R1 ${member}`).toBeNull();
      checked++;
      const producer = PRODUCER[member];
      if (typeof producer !== "function") {
        skipped.push(`${member} R2/R3: ${producer.owedTo}`);
        continue;
      }
      const moment = producer(D);
      expect(moment, `premise: ${member}'s producer raises a moment from D`).not.toBeNull();
      // R2 — known source: the position is the seq of the moment its own producer raises from the same snapshot.
      expect(stageRead(D, "cricket").positions[member], `R2 ${member}`).toBe(moment!.seq);
      checked++;
      // R3 — the moment says which producer may retract it, and which source it reads.
      expect({ retractBy: moment!.retractBy, source: moment!.source }, `R3 ${member}`).toEqual({ retractBy: member, source });
      checked++;
    }
    expect(members.length, "3 members at T3").toBe(3);
    expect(skipped, "batterCard's R2/R3 skipped by name until T5").toEqual(["batterCard R2/R3: T5 (the batter card's producer lands with T5's wire)"]);
    expect(checked).toBe(7);
  });

  it("R1's pair: the same snapshot with nothing fallen back gives each producing member a number", () => {
    const read = stageRead(D, "cricket");
    expect(read.positions.endOfOver).not.toBeNull();
    expect(read.positions.toss).not.toBeNull();
  });
});

describe("the moment-source sweep (rule 4): each producer stamps its carrier's source", () => {
  it("momentsFor → window (absent), endOfOverMoment and tossMoment → cricket, sponsorMoments → plan", () => {
    const four = momentsFor("cricket", [{ seq: 9, type: "cricket.ball", at: "2026-11-30T10:00:00.000Z", payload: { boundary: 4, runs: 4 } }], 0, msg, SIDES)[0]!;
    // T4: the look is the card's tier's (gold), the hold the break's size's (over_end is a minor).
    const look = { style: SPONSOR_STYLE_BY_TIER.gold, holdMs: SPONSOR_HOLD_MS_BY_SIZE.minor };
    const card = sponsorMoments({
      cards: [{ id: "c", sponsorId: "s", name: "S", logoUrl: null, tier: "gold", onStream: true }],
      airings: [{ momentId: sponsorMomentId(30, "over_end"), seq: 30, cardId: "c", style: look.style, holdMs: look.holdMs, breakKind: "over_end" }],
    })[0]!;
    const rows: [string, OverlayMoment | null, string][] = [
      ["momentsFor", four, "window"],
      ["endOfOverMoment", (PRODUCER.endOfOver as (d: OverlayLiveData) => OverlayMoment | null)(D), "cricket"],
      ["tossMoment", (PRODUCER.toss as (d: OverlayLiveData) => OverlayMoment | null)(D), "cricket"],
      ["sponsorMoments", card, "plan"],
    ];
    let checked = 0;
    for (const [producer, moment, source] of rows) {
      expect(moment, `premise: ${producer} raised a moment`).not.toBeNull();
      expect(momentSource(moment!), producer).toBe(source);
      checked++;
    }
    expect(four.source, "a slab leaves its source absent (the `priority` precedent)").toBeUndefined();
    expect(checked).toBe(4);
  });
});
