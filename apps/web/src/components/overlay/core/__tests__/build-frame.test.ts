// T1 (per-sport overlay plan, Batch 1): the core's ONE hand-off to a design. `onAirOf` names the item on air by the
// moment's graphic (spec 2026-11-29 §1: "the core decides … the one item on air"), and `buildFrame` folds the region
// check into `scene.card` so a design never decides whether the match card fits (the design draws it iff
// `scene.card !== null`). Expected values are the seam's own rules, stated per row; a sponsor's id is the queue's
// declared moment id (`momentIdOf`), the key the proof-of-play lines are written under.
import { describe, expect, it } from "vitest";
import type { OverlayMoment } from "@/lib/overlay-moments";
import type { SponsorPlan } from "@/lib/sponsor-plan";
import { GALLERY_SPONSOR_CARDS } from "../../gallery-matrix";
import { momentIdOf } from "../../moment-queue";
import { MATCH_TAG_ON_LOAD_MS } from "../match-tag";
import { buildFrame, onAirOf, type FrameInputs } from "../build-frame";
import { BASE_MODEL, keyMsg } from "../../designs/__tests__/_frame";

const CARD = GALLERY_SPONSOR_CARDS[0]!;
const PLAN: SponsorPlan = { cards: [CARD], airings: [] };

const goal: OverlayMoment = { seq: 41, kind: "football.goal", headline: "GOAL", tone: "led" };
const toss: OverlayMoment = { seq: 0, kind: "toss", graphic: "toss", holdMs: 8000, tone: "led", headline: "Rovers won the toss" };
const breakCard: OverlayMoment = {
  seq: 88,
  kind: "breakCard",
  graphic: "breakCard",
  tone: "led",
  headline: "HALF TIME",
  breakCard: { kind: "half_time", size: "major" },
};
const sponsor = (cardId: string | null): OverlayMoment => ({
  seq: 77,
  kind: "sponsor.over_end",
  graphic: "sponsor",
  tone: "led",
  headline: "",
  ...(cardId === null ? {} : { sponsor: { cardId, style: "lower_third", breakKind: "over_end" } }),
});
const over = (withPayload: boolean): OverlayMoment => ({
  seq: 1001,
  kind: "endOfOver",
  graphic: "endOfOver",
  tone: "led",
  headline: "End of over 12",
  ...(withPayload
    ? {
        endOfOver: {
          inningsIndex: 0,
          over: 12,
          runs: 8,
          wickets: 1,
          score: "142/6",
          glyphs: [],
          bowler: { name: "Bumrah", overs: "4.0", maidens: 0, runs: 28, wickets: 2 },
          batters: [],
        } as unknown as OverlayMoment["endOfOver"],
      }
    : {}),
});

describe("onAirOf — the one item on air, by the moment's graphic", () => {
  it("every row of the mapping (count reported, 0 ⇒ fail)", () => {
    const rows: [string, OverlayMoment | null, SponsorPlan, ReturnType<typeof onAirOf>][] = [
      ["nothing queued → nothing on air", null, PLAN, null],
      ["a slab moment (no graphic) → moment", goal, PLAN, { kind: "moment", moment: goal }],
      ["toss → the toss card", toss, PLAN, { kind: "toss", moment: toss }],
      [
        "a sponsor whose card the plan holds → that card, in its look, under the queue's id",
        sponsor(CARD.id),
        PLAN,
        { kind: "sponsor", momentId: momentIdOf(sponsor(CARD.id)), card: CARD, style: "lower_third" },
      ],
      ["a sponsor whose card the plan dropped → NOTHING (never a blank box)", sponsor("gone"), PLAN, null],
      ["a sponsor with no plan at all → nothing", sponsor(CARD.id), null, null],
      ["a sponsor moment without its look → nothing", sponsor(null), PLAN, null],
      ["an end-of-over with its payload → the over card", over(true), PLAN, { kind: "over-card", moment: over(true) }],
      ["an end-of-over WITHOUT its payload → the slab, as the stage always drew it", over(false), PLAN, { kind: "moment", moment: over(false) }],
      ["a break card (G1) → the break card, whatever its break", breakCard, PLAN, { kind: "break-card", moment: breakCard }],
    ];
    let checked = 0;
    for (const [why, moment, plan, want] of rows) {
      expect(onAirOf(moment, plan), why).toEqual(want);
      checked++;
    }
    expect(checked).toBe(rows.length);
    expect(checked).toBeGreaterThan(0);
  });
});

describe("buildFrame — the region check is folded into scene.card, once", () => {
  const inputs = (over: Partial<FrameInputs> = {}): FrameInputs => ({
    sportKey: "football",
    host: "phone",
    live: { status: "scheduled", summary: null, outcome: null, lastSeq: null, venueTz: "UTC" },
    model: BASE_MODEL,
    tick: [true, false],
    decision: { scene: "starting", card: "upcoming" },
    showMatchCard: true,
    moment: null,
    phase: "hold",
    faces: { plan: PLAN, cricket: null },
    slateMeta: null,
    sinceMountMs: 0,
    matchElapsed: "47:13",
    clock: { label: null, reading: null },
    reducedMotion: false,
    msg: keyMsg,
    ...over,
  });

  it("a card with a region → the decision verbatim; no region → the same scene with NO card", () => {
    expect(buildFrame(inputs()).scene).toEqual({ scene: "starting", card: "upcoming" });
    expect(buildFrame(inputs({ showMatchCard: false })).scene, "the scene survives; only the card goes").toEqual({
      scene: "starting",
      card: null,
    });
  });

  it("the empty case: no scene and no card stays exactly that, whichever way the region check went", () => {
    for (const showMatchCard of [true, false]) {
      expect(buildFrame(inputs({ decision: { scene: null, card: null }, showMatchCard })).scene, String(showMatchCard)).toEqual({
        scene: null,
        card: null,
      });
    }
  });

  it("the rest of the frame is the inputs', and the on-air item is onAirOf's", () => {
    const i = inputs({ moment: toss, phase: "out", reducedMotion: true });
    const f = buildFrame(i);
    expect(f).toMatchObject({
      sportKey: i.sportKey,
      live: i.live,
      model: i.model,
      tick: i.tick,
      phase: "out",
      matchElapsed: "47:13",
      reducedMotion: true,
      onAir: { kind: "toss", moment: toss },
    });
    expect(f.msg).toBe(keyMsg);
  });

  it("G1: the clock rides the frame exactly as the core's one timer handed it (the reading and the design's label)", () => {
    const clock = { label: "12:41", reading: { period: "P1", elapsed: 761 } };
    expect(buildFrame(inputs({ clock })).clock).toEqual(clock);
    // The empty case: no clock yet is a null label AND a null reading, never a made-up zero.
    expect(buildFrame(inputs()).clock).toEqual({ label: null, reading: null });
  });

  it("T3 fills the match tag (R9: the stage label, then the side codes; shown on load) and T4 the title sponsor (R10: the plan's ticked title card)", () => {
    // BASE_MODEL's sides are MIL and NOR; the words and the separators are R9's ("T20 SEMI-FINAL · HAWKS v ROYALS").
    const f = buildFrame(inputs({ slateMeta: { competition: "Summer League", stage: "Semi-final" } }));
    expect(f.matchTag).toEqual({ text: "SEMI-FINAL · MIL v NOR", visible: true });
    expect(buildFrame(inputs({ sinceMountMs: MATCH_TAG_ON_LOAD_MS })).matchTag.visible, "past the on-load showing, nothing on air").toBe(false);
    // T4 filled what T3 left empty: the lockup's card is the faces' plan's ticked TITLE-tier card (here the one card).
    expect(CARD.tier === "title" && CARD.onStream, "premise: the plan's card is a ticked title card").toBe(true);
    expect(f.titleSponsor).toEqual(CARD);
    // Round 12 (r9-I1): the frame carries the faces it was handed, for a card to read its face from.
    expect(f.faces).toEqual({ plan: PLAN, cricket: null });
  });
});
