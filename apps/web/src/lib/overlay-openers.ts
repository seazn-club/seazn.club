// Match openers — toss center card eligibility (design 2026-09-12 Feature A2).
// Pure / client-safe. Hold ms is the single source; moment-timing re-exports it.
import type { OverlayMoment } from "@/lib/overlay-moments";
import type { OverlayMsg } from "@/lib/overlay-model";
import { declaresToss, tossSourceOf, type OverlayToss } from "@/lib/overlay-toss";

/** Toss opener card — denser copy than a SIX slab (design 2026-09-12). */
export const OVERLAY_TOSS_HOLD_MS = 8_000;

/**
 * A2: toss decided, no scoring yet. Identity is stable (`toss:0`) so reconnect
 * while still pre-scoring shows once; after scoringStarted the builder returns
 * null and the queue never sees it again.
 *
 * Groups 1-2 (G1, P21): one arm per `OverlayToss` member — cricket's won-and-elected (byte-identical to before), tennis's
 * serves-first and carrom's breaks-first (the copy the warming line already uses). Every arm sets `tossSide`, the side
 * the toss names, so a design names that side from `frame.model.sides` (R37), never from the headline string; and stamps
 * `source` with where the sport's wire toss is produced (`tossSourceOf`, R40 rule 4). The headline keeps the side's name
 * as handed (nothing upstream initials it).
 */
export function tossMoment(args: {
  toss: OverlayToss | null | undefined;
  sideNames: readonly [string, string];
  scoringStarted: boolean;
  msg: OverlayMsg;
  seq?: number;
}): OverlayMoment | null {
  if (args.scoringStarted) return null;
  const toss = args.toss;
  if (!toss) return null;
  let side: 0 | 1;
  let headline: (team: string) => string;
  switch (toss.sport) {
    case "cricket": {
      side = toss.toss.wonBySide;
      const choice = args.msg(toss.toss.elected === "bat" ? "overlay.toss.bat" : "overlay.toss.bowl");
      headline = (team) => args.msg("overlay.toss.wonAndElected", { team, choice });
      break;
    }
    case "tennis":
      side = toss.toss.servesFirstSide;
      headline = (team) => args.msg("overlay.toss.servesFirst", { team });
      break;
    case "carrom":
      side = toss.toss.firstBreakSide;
      headline = (team) => args.msg("overlay.toss.breaksFirst", { team });
      break;
    default: {
      const unreachable: never = toss;
      return unreachable;
    }
  }
  const team = args.sideNames[side] ?? "";
  if (team === "") return null;
  return {
    seq: args.seq ?? 0,
    kind: "toss",
    graphic: "toss",
    // R40 rule 8: position-keyed at 0 while the toss stands; its source is where the sport's wire toss is produced.
    retractBy: "toss",
    source: tossSourceOf(toss.sport),
    holdMs: OVERLAY_TOSS_HOLD_MS,
    tone: "led",
    headline: headline(team),
    tossSide: side,
  };
}

export { declaresToss };

/** The warming card's line: the toss (pending, or that sport's own result once known — A1 enrichment while the match
 *  card owns the canvas) for a sport that has one; the start alone for every other sport. R2005 change 11: the toss is
 *  a PER-SPORT union — cricket's won-and-elected, carrom's breaks-first — so each sport says what its toss recorded. */
export function warmingLine(args: {
  sportKey: string;
  toss: OverlayToss | null | undefined;
  sideNames: readonly [string, string];
  startContext: string;
  msg: OverlayMsg;
}): string {
  if (!declaresToss(args.sportKey)) return args.startContext;
  const pending = () => args.msg("overlay.slate.warmingLineTossPending", { start: args.startContext });
  const toss = args.toss;
  if (!toss) return pending();
  if (toss.sport === "carrom") {
    const team = args.sideNames[toss.toss.firstBreakSide] ?? "";
    return team === "" ? pending() : args.msg("overlay.toss.breaksFirst", { team });
  }
  if (toss.sport === "tennis") {
    const team = args.sideNames[toss.toss.servesFirstSide] ?? "";
    return team === "" ? pending() : args.msg("overlay.toss.servesFirst", { team });
  }
  const team = args.sideNames[toss.toss.wonBySide] ?? "";
  if (team === "") return pending();
  const choice = args.msg(
    toss.toss.elected === "bat" ? "overlay.toss.bat" : "overlay.toss.bowl",
  );
  return args.msg("overlay.toss.wonAndElected", { team, choice });
}
