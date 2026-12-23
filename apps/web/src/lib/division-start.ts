// Whether the division header shows "Start division" (v2/launch-actions.tsx). ONE rule, read by the header and by the schedule board:
// a division has one Start, the header's, so the board hides its own exactly when the header shows one (owner, 2026-12-15).
import { divisionScoringClosed } from "@/lib/division-phase";

/** P1 G3 (#169): before the first match the stage's own Generate is the one primary button, so Start waits for a match. A ladder
 *  writes none (challenges add them), so Start stays its way in. */
export function startShownInHeader(i: {
  /** Role and not billing-frozen. */
  canEdit: boolean;
  status: string;
  fixturesExist: boolean;
  stages: readonly { kind: string; seq?: number | null }[];
}): boolean {
  const first = [...i.stages].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))[0];
  return i.canEdit && divisionScoringClosed(i.status) && (i.fixturesExist || first?.kind === "ladder");
}

/** Whether a match's status says play has it under way: in play, or a level result of play held for the organiser. Not
 *  `decided` / `forfeited` / `abandoned`: a bye is written decided at the draw, and a withdrawal writes the other two before
 *  anyone plays, so they say nothing about whether the division's play has begun. */
export function matchUnderWay(status: string): boolean {
  return status === "in_play" || status === "needs_decision";
}

/** Owner ruling 2026-12-22: Start match on a match page (and on Match Day's court card) asks the division's own Start
 *  confirmation first when no match in the division has started, and on confirm starts the division and then the match. The
 *  division's status says it first: the scoring door refuses every event while `divisionScoringClosed` (usecases/scoring.ts,
 *  WRONG_PHASE division_not_started), so a division in setup or scheduled should hold no started match. Owner clarification
 *  the same day: if ANY match there is in progress, no popup, whatever the status says - `anyMatchUnderWay` is the guard for a
 *  status that has not caught up (`matchUnderWay` over the division's matches). Asked only of someone who can start the division
 *  (role and not billing-frozen, the header's `canEdit` above); anyone else keeps today's refusal. */
export function startMatchStartsDivision(i: {
  divisionStatus: string;
  /** Role and not billing-frozen: what the division header's Start asks. */
  canStartDivision: boolean;
  /** Some match of the division is under way (`matchUnderWay`). */
  anyMatchUnderWay: boolean;
}): boolean {
  return i.canStartDivision && divisionScoringClosed(i.divisionStatus) && !i.anyMatchUnderWay;
}

/** The part of Match Day's polled day `divisionStartsAsked` reads: who is playing, on a court or on none. */
export interface DayInPlay {
  courts: readonly { state: string; current: { division_id: string } | null }[];
  playing_no_court: readonly { division_id: string }[];
}

/** Match Day's Start match on a called court (owner, 2026-12-22): the division-start offers the page read at load, less every
 *  division with a match in play on the day as polled NOW - a playing court's match (`state` "playing" is THIS competition's match
 *  `in_play` on it, types.ts) and every match in play on no court. The owner's clarification the same day: another match live in
 *  the division means no popup, the press just starts the match; the page's own read cannot see a match that went live after it. */
export function divisionStartsAsked<T>(offers: Readonly<Record<string, T>> | undefined, day: DayInPlay): Readonly<Record<string, T>> {
  if (offers === undefined) return {};
  const playing = new Set<string>();
  for (const c of day.courts) if (c.state === "playing" && c.current !== null) playing.add(c.current.division_id);
  for (const f of day.playing_no_court) playing.add(f.division_id);
  return Object.fromEntries(Object.entries(offers).filter(([divisionId]) => !playing.has(divisionId)));
}
