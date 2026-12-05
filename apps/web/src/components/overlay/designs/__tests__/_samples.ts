// The contract sweep's sample FRAMES (per-sport overlay T6b Step 5, the switch). INPUTS only — what a design draws for
// them is read back off its own markup.
//
// `_frame.ts`'s on-air ITEMS are enough for a design that draws from the moment alone (the legacy bug). Since the switch,
// cricket's design is in the table, and two of its cards draw from the CRICKET FACE (R40: `frame.faces.cricket`, never
// `frame.live`), and its sponsor looks draw only a card the plan holds (Calls R40 rule 3: `frame.faces.plan`). A sample
// for those is a whole frame: the batter and innings cards come from the REAL producers over a real ledger
// (`cricket/__tests__/_card-frames.ts`), the sponsor card carries a plan face holding it, in a tier that airs in the
// style under test. Its own module, not `_frame.ts`: the cricket frames import `_frame.ts`, so the reverse import would be
// a cycle.
//
// Leading underscore = helper, not a suite.
import { SPONSOR_STYLE_BY_TIER, type SponsorCard, type SponsorStyle } from "@/lib/sponsor-plan";
import { SPONSOR_TIERS } from "@/lib/sponsor-tiers";
import { GALLERY_SPONSOR_CARDS } from "../../gallery-matrix";
import type { OnAirItem, OverlayFrame } from "../types";
import { arrival, batterOn, breakLedger, inningsOn } from "../cricket/__tests__/_card-frames";
import { onAirBreakCard, started } from "../clock-goal/__tests__/_break-frames";
import { group1Frame } from "../clock-goal/__tests__/_group1-frames";
import { ON_AIR_SAMPLES, frameOf } from "./_frame";

type CardKind = Exclude<OnAirItem["kind"], "sponsor">;

/** The kinds whose card draws from a sport's face: the whole frame, built by the real producer. */
const FACE_SAMPLES: Partial<Record<CardKind, () => OverlayFrame>> = {
  "batter-card": () => batterOn(arrival().l),
  "innings-card": () => inningsOn(breakLedger()),
  // Groups 1-2 G4b: the clock-and-goal break card draws from the moment's payload and the row's fields — a real football
  // ledger's half-time, the card the real producer raises (`_break-frames.ts`).
  "break-card": () => {
    const rig = started("football");
    rig.add("football.period", { phase: "HT" });
    return onAirBreakCard(group1Frame(rig));
  },
};

/** The sample frame with `kind` on air, or undefined when there is none — the contract sweep reds on that BY NAME. */
export function sampleFrameFor(kind: CardKind): OverlayFrame | undefined {
  const face = FACE_SAMPLES[kind];
  if (face !== undefined) {
    const frame = face();
    if (frame.onAir?.kind !== kind) throw new Error(`premise: the ${kind} sample has a ${frame.onAir?.kind ?? "null"} item on air`);
    return frame;
  }
  const item = ON_AIR_SAMPLES[kind];
  return item === undefined ? undefined : frameOf({ onAir: item });
}

/** A card of a tier that airs in `style` (the planner's own tier table), held by the frame's plan face. */
export function sponsorFrameFor(style: SponsorStyle): OverlayFrame {
  const tier = SPONSOR_TIERS.find((t) => SPONSOR_STYLE_BY_TIER[t] === style);
  if (tier === undefined) throw new Error(`premise: no tier airs in ${style}`);
  const card: SponsorCard = { ...GALLERY_SPONSOR_CARDS[0]!, id: `contract-${style}`, sponsorId: `contract-sponsor-${style}`, tier };
  return frameOf({
    onAir: { kind: "sponsor", momentId: "41:sponsor.over_end", card, style },
    faces: { plan: { cards: [card], airings: [] }, cricket: null },
  });
}

/** The same frame with nothing on air: what a sample's markup is compared against. */
export const idleOf = (frame: OverlayFrame): OverlayFrame => ({ ...frame, onAir: null });
