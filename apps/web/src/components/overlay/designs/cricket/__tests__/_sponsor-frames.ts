// Per-sport overlay T6b (slice 3): the cricket sponsor looks' REAL frames, shared by the looks suite, the strip's probes, the
// R62 locale sweep and the browser harness.
//
// A sponsor on air is the one the REAL producers hand a page: the planner (`planSponsors`) assigns a break its card in the
// look its tier sets, `sponsorMoments` turns the airing into a moment, and the core's own `onAirOf` maps that moment to the
// on-air item — so the seam is driven through its producers and its consumer, not a fixture on both ends. The break kinds
// and their sizes are the ENGINE's own declaration (`cricket.naturalBreaks`), never typed here.
//
// No vitest import: the browser spec (`e2e/overlay-cricket-design.spec.ts`) loads this module through its vite harness, where
// vitest's `expect` has no runner behind it. A premise that fails is a thrown error — a red in either runner.
//
// Leading underscore = helper, not a suite.
import { cricket } from "@seazn/engine/sports/cricket";
import { sponsorMoments } from "@/lib/overlay-moments";
import { planSponsors, type BreakSize, type SponsorCard, type SponsorPlan } from "@/lib/sponsor-plan";
import type { SponsorTier } from "@/lib/sponsor-tiers";
import { GALLERY_SPONSOR_CARDS } from "../../../gallery-matrix";
import { onAirOf } from "../../../core/on-air";
import type { Phase } from "../../../moment-queue";
import type { OverlayFrame } from "../../types";
import { CricketLedger, T4, cricketFrame, type CricketFrameOpts } from "./_cricket-frame";

/** A premise of a frame's construction: false is a thrown, named error (never a silently different frame). */
function premise(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`premise: ${what}`);
}

/** The break kinds cricket declares, with their sizes: the engine's own (`naturalBreaks.kinds`). */
export const CRICKET_BREAKS: readonly { kind: string; size: BreakSize }[] = (() => {
  const kinds = cricket.naturalBreaks?.kinds;
  if (kinds === undefined) throw new Error("premise: the cricket module declares its natural breaks");
  return kinds.map((k) => ({ kind: k.kind, size: k.size as BreakSize }));
})();
/** The kind of the declared break of that size (a guard: exactly one, so a later engine kind makes this fail by name). */
export function cricketBreakOf(size: BreakSize): string {
  const of = CRICKET_BREAKS.filter((b) => b.size === size);
  premise(of.length === 1, `cricket declares exactly one ${size} break kind (it declares ${of.length})`);
  return of[0]!.kind;
}

/** Batch 3's stress sponsor (plan Step 6): the 33-character name that overflows the gold banner's text column at full size. */
export const KESTREL = "KESTREL TYRES & AUTO SERVICES LTD";
/** The gallery's longest name (the organiser's 80-character maximum): too wide for any box this design draws, at any scale. */
export const WITNESS_NAME = GALLERY_SPONSOR_CARDS.find((c) => c.name.length >= 80)?.name ?? "";

const FULL = GALLERY_SPONSOR_CARDS.find((c) => c.tier === "title") ?? GALLERY_SPONSOR_CARDS[0]!;
/** A card with a logo and a short code (every part of the face), whatever its tier. */
export const fullCard = (tier: SponsorTier, over: Partial<SponsorCard> = {}): SponsorCard => ({ ...FULL, id: `t-${tier}`, sponsorId: `s-${tier}`, tier, ...over });
/** A card with neither a logo nor a short code: the first-letter plate and no link. */
export const plainCard = (tier: SponsorTier, over: Partial<SponsorCard> = {}): SponsorCard => {
  const card: SponsorCard = { ...fullCard(tier), logoUrl: null, name: "Harbourside Building Supplies", ...over };
  delete card.shortCode;
  return card;
};

const AT = "2026-12-01T10:00:00.000Z";
const SEQ = 41;

/** The plan the REAL planner makes for one break of `kind` (size from the engine) with `card` the only ticked sponsor. */
export function planFor(card: SponsorCard, kind: string, size: BreakSize): NonNullable<SponsorPlan> {
  const { plan } = planSponsors({
    breaks: [{ seq: SEQ, at: AT, kind, size }],
    windowSeqs: [SEQ],
    settings: { enabled: true, frequency: "busy" },
    cards: [card],
    assignedCards: [],
    assigned: [],
    operatorLog: [],
    nextPosition: 0,
    titleCursor: 0,
    now: Date.parse(AT) + 1_000,
    complete: true,
  });
  premise(plan !== null && plan.airings.length === 1, "the planner airs the one break");
  return plan;
}

export interface SponsorOpts extends CricketFrameOpts {
  /** The break the card airs at (default: the engine's minor break, an end of over). */
  breakKind?: string;
  phase?: Phase;
}

/**
 * A cricket frame with `card` ON AIR at `breakKind`: the planner's airing, the moments' mapper and the core's `onAirOf`, over
 * the real ledger's frame. The frame carries the plan as its sticky face (`faces.plan`), as the core hands it.
 */
export function sponsorOn(l: CricketLedger, card: SponsorCard, opts: SponsorOpts = {}): OverlayFrame {
  const { breakKind, phase = "hold", ...frameOpts } = opts;
  const kind = breakKind ?? cricketBreakOf("minor");
  const size = CRICKET_BREAKS.find((b) => b.kind === kind)?.size;
  premise(size !== undefined, `cricket declares a "${kind}" break`);
  const base = cricketFrame(l, frameOpts);
  const plan = planFor(card, kind, size);
  const moments = sponsorMoments(plan);
  premise(moments.length === 1, "the airing becomes one sponsor moment");
  const item = onAirOf(moments[0]!, plan);
  premise(item !== null && item.kind === "sponsor", "the core maps the moment to a sponsor on-air item");
  return { ...base, onAir: item, phase, faces: { ...base.faces, plan } };
}

/** A ledger to put a sponsor over: an over's worth of play (the card airs after an end of over). */
export function sponsorLedger(): CricketLedger {
  const l = new CricketLedger(T4);
  for (let i = 0; i < 6; i++) l.ball({ bat: i === 2 ? 4 : 0, ...(i === 2 ? { boundary: 4 as const } : {}) });
  return l;
}
