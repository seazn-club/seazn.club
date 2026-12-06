// End-of-over queue item (design 2026-09-12 Feature B). Pure / client-safe.
import type { OverlayClosedOver } from "@/lib/overlay-cricket";
import { doubleBeat, type OverlayMoment } from "@/lib/overlay-moments";
import type { OverlayMsg } from "@/lib/overlay-model";

/** Per-beat hold of a TWO-beat end-of-over card (2026-09-14) — longer than the
 *  slab default (`OVERLAY_MOMENT_HOLD_MS` = 2000ms) because this card carries
 *  more to read (batter/bowler lines, this-over glyphs) than a one-line slab.
 *  `doubleBeat` below fires it twice, same mechanism as SIX/FOUR/OUT/GOAL. No shipped
 *  design declares two beats any more (the legacy bug that did was deleted in group 3
 *  H8); `SportDesign.overCard` still allows `beats: 2`, and the tests' two-beat design
 *  (`components/overlay/__tests__/_two-beat-over-design.ts`) holds it at this value. */
export const END_OF_OVER_HOLD_MS = 3_000;

/** Per-sport overlay T3 (spec §6.4, R7): every shipped design's over card holds ONE beat of this. A design declares
 *  its beat count and hold (`SportDesign.overCard`; a two-beat one holds `END_OF_OVER_HOLD_MS` per beat); the core passes it here. */
export const OVER_CARD_HOLD_MS = 5_000;
/** Per-sport overlay T3 (R9 calls): the innings card's hold. Its producer lands with T5's wire. */
export const INNINGS_CARD_HOLD_MS = 10_000;
/** Per-sport overlay T3 (I20 calls): the batter card's hold. Its producer lands with T5's wire. */
export const BATTER_CARD_HOLD_MS = 6_000;

/**
 * Full split card when fine facts exist: a ball row PLUS at least one named
 * batter or bowler. Glyphs alone (consent-masked names) fall back to compact
 * — design §4.3 "if too little remains… fall back to compact".
 */
export function isFullEndOfOver(closed: OverlayClosedOver): boolean {
  if (closed.glyphs.length === 0) return false;
  const namedBatter = closed.batters.some((b) => Boolean(b.name));
  const namedBowler = Boolean(closed.bowler?.name) || (closed.bowlers ?? []).some((b) => Boolean(b.name));
  return namedBatter || namedBowler;
}

/** Mount baseline when the page has never seen a closed over. */
export const CLOSED_OVER_BASELINE_NONE = { inningsIndex: -1, over: 0 } as const;

export type ClosedOverBaseline = {
  readonly inningsIndex: number;
  readonly over: number;
};

export function closedOverBaselineOf(
  closed: OverlayClosedOver | null | undefined,
): ClosedOverBaseline {
  if (!closed) return CLOSED_OVER_BASELINE_NONE;
  return { inningsIndex: closed.inningsIndex, over: closed.over };
}

/** True when `closed` is strictly after the mount baseline (innings, then over). */
/**
 * Per-sport overlay T3 (R40 rule 7, r7-m1): the mount baseline follows a FALL. A known read whose `endOfOver` position
 * (`endOfOverSeq` of its last closed over) is below the baseline's own seq means an over that closed before the page
 * mounted was undone; the baseline drops to that position, so the redo of the over airs its card once. `null` — no
 * evidence (the source fell back, no over closed, the innings break) — and any position at or above it leave the
 * baseline as it is, the same object.
 */
export function lowerClosedOverBaseline(b: ClosedOverBaseline, position: number | null): ClosedOverBaseline {
  if (position === null) return b;
  const own = (b.inningsIndex + 1) * 1_000 + b.over;
  if (position >= own) return b;
  return { inningsIndex: Math.floor(position / 1_000) - 1, over: position % 1_000 };
}

export function isClosedOverAfter(
  closed: OverlayClosedOver,
  since: ClosedOverBaseline,
): boolean {
  if (closed.inningsIndex > since.inningsIndex) return true;
  if (closed.inningsIndex < since.inningsIndex) return false;
  return closed.over > since.over;
}

/**
 * Queue identity for one closed over. Encodes innings so over 12 in innings 1
 * and over 1 in innings 2 cannot share a `seen` slot (`seq:kind`).
 */
export function endOfOverSeq(closed: OverlayClosedOver): number {
  return (closed.inningsIndex + 1) * 1_000 + closed.over;
}

/**
 * The over card's queue item(s) when `closed` is newer than the mount baseline. `seq` encodes innings+over so identity
 * is unique across the break.
 *
 * Per-sport overlay T3: the design declares the beat (`SportDesign.overCard`) — every shipped design ONE beat of
 * `OVER_CARD_HOLD_MS`; a design declaring two gets two of its hold through `doubleBeat` (SIX/FOUR/OUT/GOAL's own
 * mechanism: the second beat's kind carries `.bis`, the render keys off `graphic === "endOfOver"`, which both carry).
 *
 * R40: the card is POSITION-keyed (`retractBy: "endOfOver"`) — a redo of the over re-derives the same seq — and reads
 * the cricket source (`source: "cricket"`), so the queue pulls it only on a read whose cricket bundle is known.
 */
export function endOfOverMoment(args: {
  closed: OverlayClosedOver | null | undefined;
  since: ClosedOverBaseline;
  msg: OverlayMsg;
  holdMs: number;
  beats: 1 | 2;
}): OverlayMoment[] | null {
  const closed = args.closed;
  if (!closed) return null;
  if (!isClosedOverAfter(closed, args.since)) return null;
  const card: OverlayMoment = {
    seq: endOfOverSeq(closed),
    kind: "endOfOver",
    graphic: "endOfOver",
    tone: "led",
    headline: args.msg("overlay.endOfOver.title", { over: closed.over }),
    line: args.msg("overlay.endOfOver.runsScore", {
      runs: closed.runs,
      score: closed.score,
    }),
    endOfOver: closed,
    holdMs: args.holdMs,
    retractBy: "endOfOver",
    source: "cricket",
  };
  return args.beats === 2 ? [...doubleBeat(card)] : [card];
}
