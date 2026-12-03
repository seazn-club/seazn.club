// Shared inputs for the design tests: one OverlayFrame and one on-air item per kind. INPUTS only — every expected value
// in the tests that use these comes from the design's own declarations or the components it draws, never from here.
import { nameLadder, type OverlayModel, type OverlayMsg } from "@/lib/overlay-model";
import { SPONSOR_STYLE_BY_TIER, type SponsorStyle } from "@/lib/sponsor-plan";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { GALLERY_SPONSOR_CARDS } from "../../gallery-matrix";
import type { OnAirItem, OverlayFrame } from "../types";

/** Returns the key itself, so a hardcoded English string shows up as prose among keys. */
export const keyMsg: OverlayMsg = (key) => key;

export const BASE_MODEL: OverlayModel = {
  live: true,
  decided: false,
  voided: false,
  header: { context: "overlay.header.live", clock: "12:41" },
  sides: [
    { short: "MIL", name: "Milton Keynes Rovers", ladder: nameLadder({ id: "x", name: "Milton Keynes Rovers" }, "MIL"), big: "2", led: false, serving: false },
    { short: "NOR", name: "Northbridge Athletic", ladder: nameLadder({ id: "y", name: "Northbridge Athletic" }, "NOR"), big: "1", led: true, serving: false },
  ],
  cellsKind: "none",
  cells: [],
  detail: [],
};

export function frameOf(over: Partial<OverlayFrame> = {}): OverlayFrame {
  return {
    sportKey: "football",
    live: { status: "in_play", summary: null, outcome: null, lastSeq: 1, venueTz: "UTC" },
    model: BASE_MODEL,
    tick: [false, false],
    scene: { scene: null, card: null },
    onAir: null,
    phase: "hold",
    matchTag: { text: "", visible: false },
    titleSponsor: null,
    faces: { plan: null, cricket: null },
    matchElapsed: null,
    clock: { label: null, reading: null },
    reducedMotion: false,
    msg: keyMsg,
    reconnectingFeed: "camera",
    ...over,
  };
}

const slab: OverlayMoment = { seq: 41, kind: "football.goal", headline: "GOAL", tone: "led" };
const toss: OverlayMoment = { seq: 0, kind: "toss", graphic: "toss", holdMs: 8000, tone: "led", headline: "Rovers won the toss", tossSide: 0 };
const overCard: OverlayMoment = {
  seq: 1001,
  kind: "endOfOver",
  graphic: "endOfOver",
  holdMs: 1,
  tone: "led",
  headline: "End of over 12",
  endOfOver: {
    inningsIndex: 0,
    over: 12,
    runs: 8,
    wickets: 1,
    score: "142/6",
    glyphs: [{ kind: "runs", runs: 1 }],
    bowler: { name: "Bumrah", overs: "4.0", maidens: 0, runs: 28, wickets: 2 },
    batters: [
      { name: "Iyer", runs: 40, balls: 24, onStrike: true },
      { name: "Pant", runs: 12, balls: 8, onStrike: false },
    ],
  } as OverlayMoment["endOfOver"],
};

/** One sample per non-sponsor kind a design can declare. A kind a design draws with no sample here REDS the contract
 *  sweep by name (a guard, not a skip): T3/T5 add `batter-card` and `innings-card` samples with their cards. */
export const ON_AIR_SAMPLES: Partial<Record<Exclude<OnAirItem["kind"], "sponsor">, OnAirItem>> = {
  moment: { kind: "moment", moment: slab },
  toss: { kind: "toss", moment: toss },
  "over-card": { kind: "over-card", moment: overCard },
};

/** Every SponsorStyle the plan can air, read off the planner's own tier table (per-sport overlay T4) — never a typed list. */
export const SPONSOR_STYLES: readonly SponsorStyle[] = [...new Set(Object.values(SPONSOR_STYLE_BY_TIER))];

export function sponsorOnAir(style: SponsorStyle): OnAirItem {
  return { kind: "sponsor", momentId: `41:sponsor.break`, card: GALLERY_SPONSOR_CARDS[0]!, style };
}
