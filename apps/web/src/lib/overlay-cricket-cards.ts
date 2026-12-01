// Per-sport overlay T5 — the producers of cricket's innings card and batter card, and the batter card's R40 position and
// mount baseline. Pure and client-safe. The cards are DRAWN by the cricket design (T6b) from the stage's sticky cricket
// face; a design that does not draw them never stages them (`SportDesign.draws`, lib/overlay-incoming.ts).
//
// NO PERSON ID AND NO CRICKET ARITHMETIC: every number here is the wire's, and the wire's are the engine's
// (`lib/overlay-cricket.ts`). The batter card keys on batting ORDER (P3) — the engine's `BattingLine.order`, an arrival
// position — never on who the batter is.
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { OverlayCricketLive } from "@/lib/overlay-cricket";
import { BATTER_CARD_HOLD_MS, INNINGS_CARD_HOLD_MS } from "@/lib/overlay-end-of-over";
import type { OverlayMoment } from "@/lib/overlay-moments";
import type { OverlayMsg } from "@/lib/overlay-model";

/** The over card's number space (`endOfOverSeq`): an innings is a block of 1 000, so over 3 and batter 3 share a seq and
 *  differ by kind (`${seq}:${kind}`). */
const INNINGS_STRIDE = 1_000;
/** I20: the openers arrive with the innings, not as news — no card at orders 1 and 2. */
const OPENERS_MAX_ORDER = 2;

/** The batter card's mount baseline: the crease the page mounted with, per innings (P3). */
export type BatterCardBaseline = { readonly inningsIndex: number; readonly maxOrder: number };

/** r4-m4: the baseline with no live innings at the mount — pre-match, or the innings break — as
 *  `CLOSED_OVER_BASELINE_NONE` is for the over card. */
export const BATTER_CARD_BASELINE_NONE = { inningsIndex: -1, maxOrder: 0 } as const;

/** The highest batting order at the crease; 0 with nobody in (before the innings' first ball). */
function maxOrderOf(live: OverlayCricketLive): number {
  return live.batters.reduce((m, b) => Math.max(m, b.order), 0);
}

/** A batter card's synthetic seq — and the `batterCard` position: the live innings' block plus the order. */
function batterSeq(inningsIndex: number, order: number): number {
  return (inningsIndex + 1) * INNINGS_STRIDE + order;
}

/** R40 (rounds 10–11): the live pair's `batterCard` position, null with no live innings (`POSITION_OF` then asks
 *  `nextInningsFloor`). */
export function batterCardPosition(live: OverlayCricketLive | null | undefined): number | null {
  return live ? batterSeq(live.inningsIndex, maxOrderOf(live)) : null;
}

/** The page's sport key for cricket — the key `overlayCricketBundleIds` gates on. */
const CRICKET_SPORT_KEY = "cricket";

/**
 * T5 review I2 (orchestrator decision 2026-12-01; it amends BP1, whose pair was "null at the innings break"): with NO
 * live innings, the NEXT innings' floor — its block's 0, below every card that innings can raise and above every card a
 * closed innings raised. So an undo whose first observed read lands before an innings' first ball (a Take back of its
 * first-ball wicket, Void back to here, coalesced Take backs, innings 2 back to the break, over 1 voided before the match)
 * proves that innings' cards undone, and the re-recorded arrival or over airs once more instead of staying seen.
 *  - At a break the wire names (`cricketInningsBreak`): the innings after the closed one — a super-over break included
 *    (3000, below the super over's 3003).
 *  - Before the first ball (`scoringStarted === false` on a cricket page): innings 1's block.
 *  - Null otherwise: a break the wire does not name (an incomplete break list), a decided match, an absent
 *    `scoringStarted` (a row seed) or another sport's page prove nothing.
 * Asked only with no live innings (`POSITION_OF`): a live innings answers for itself.
 */
export function nextInningsFloor(d: Pick<OverlayLiveData, "cricketInningsBreak" | "scoringStarted">, sportKey: string): number | null {
  if (d.cricketInningsBreak) return (d.cricketInningsBreak.inningsIndex + 2) * INNINGS_STRIDE;
  return sportKey === CRICKET_SPORT_KEY && d.scoringStarted === false ? INNINGS_STRIDE : null;
}

/** R40: the `endOfOver` position of a live innings with no complete over yet — its block's floor, below every over card
 *  the innings can raise (so an undo of its FIRST over's closing ball proves that card undone). Null with no live innings. */
export function firstOverPosition(live: OverlayCricketLive | null | undefined): number | null {
  return live ? (live.inningsIndex + 1) * INNINGS_STRIDE : null;
}

/** The baseline a snapshot gives: its live crease, or `BATTER_CARD_BASELINE_NONE` with no live innings. */
export function batterCardBaselineOf(live: OverlayCricketLive | null | undefined): BatterCardBaseline {
  return live ? { inningsIndex: live.inningsIndex, maxOrder: maxOrderOf(live) } : BATTER_CARD_BASELINE_NONE;
}

/**
 * R40 rule 7 (r7-m1): the baseline follows a FALL. A known read whose `batterCard` position is below the baseline's own
 * (an arrival before the mount was undone) lowers it to that position, so the re-recorded wicket's card airs once. No
 * evidence (`null`) or a position at or above it leaves the baseline — the same object.
 */
export function lowerBatterCardBaseline(b: BatterCardBaseline, position: number | null): BatterCardBaseline {
  if (position === null) return b;
  if (position >= batterSeq(b.inningsIndex, b.maxOrder)) return b;
  return { inningsIndex: Math.floor(position / INNINGS_STRIDE) - 1, maxOrder: position % INNINGS_STRIDE };
}

/**
 * The batter card (P3, I20, N7): the newest arrival at the crease, once per arrival.
 *
 * Stateless after the mount. `m` = the highest order at the crease; the floor is the baseline's own for the innings it
 * was taken in, and nothing for any other (a new innings starts from nothing); a card iff `m` beats both the floor and
 * the openers. The id is synthetic and stable — `(inningsIndex + 1) * 1_000 + m`, kind `batterCard` — so the next ball
 * or a re-sent state yields the same id and never re-queues it, and an undo back to an earlier arrival re-derives THAT
 * arrival's id, which the queue's retract guard keeps seen. Position-keyed (`retractBy: "batterCard"`) and read off the
 * cricket source, so the queue forgets it only when the live position falls below it on a read whose cricket is known.
 */
export function batterCardMoment(a: {
  live: OverlayCricketLive | null | undefined;
  baseline: BatterCardBaseline;
  msg: OverlayMsg;
}): OverlayMoment | null {
  const live = a.live;
  if (!live) return null;
  const m = maxOrderOf(live);
  const floor = live.inningsIndex === a.baseline.inningsIndex ? a.baseline.maxOrder : 0;
  if (m <= Math.max(floor, OPENERS_MAX_ORDER)) return null;
  return {
    seq: batterSeq(live.inningsIndex, m),
    kind: "batterCard",
    graphic: "batterCard",
    tone: "led",
    headline: a.msg("overlay.cricket.atTheCrease"),
    holdMs: BATTER_CARD_HOLD_MS,
    batterOrder: m,
    retractBy: "batterCard",
    source: "cricket",
  };
}

/**
 * The innings card (I6): once per innings break the page did not mount into. LEDGER-keyed — its seq is the break's own
 * ledger seq (`cricketInningsBreak.seq`, shared with that break's sponsor), which a void never returns and a redo never
 * reuses — so it carries no `retractBy` and is never forgotten; read off the cricket source, so an undo of the closing
 * ball pulls it on a read whose cricket is known.
 *
 * T5 review m1 (the T3 I1 shape, `sponsorAfterMount`'s rule): a break an atomic Correct OPENED (R60) is root-keyed at the
 * original ball's seq, which a page mounted between that ball and its Correct holds at or below its tip. Such a break is
 * new iff the replacement's own seq (`openedSeq`) is past the tip and the mount did not show that break seq (`atMount`,
 * the mount snapshot's break seqs) — so a same-size Correct of a break the mount showed never airs twice (R56). `atMount`
 * null (the mount's cricket fell back) proves nothing: the opener is not consulted.
 */
export function inningsCardMoment(a: {
  brk: OverlayLiveData["cricketInningsBreak"];
  baselineSeq: number;
  atMount: ReadonlySet<number> | null;
  msg: OverlayMsg;
}): OverlayMoment | null {
  const brk = a.brk;
  if (!brk) return null;
  if (brk.seq <= a.baselineSeq) {
    const opened = brk.openedSeq;
    if (opened === undefined || opened <= a.baselineSeq || a.atMount === null || a.atMount.has(brk.seq)) return null;
  }
  return {
    seq: brk.seq,
    kind: "inningsCard",
    graphic: "inningsCard",
    tone: "led",
    headline: a.msg("overlay.cricket.inningsBreak"),
    holdMs: INNINGS_CARD_HOLD_MS,
    source: "cricket",
  };
}
