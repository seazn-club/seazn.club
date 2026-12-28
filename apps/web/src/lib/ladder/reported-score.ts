// A match whose score stands as a player reported it (W7b PR 2). The player typed a final score, and `final-score.ts` made the engine's events of
// it. Three sports have no event for a whole score, so theirs hold what nobody said: every goal of football and hockey stands in the first period, a
// carrom game is split into boards, and a cricket toss may be there only to say who batted first. A screen shows the score, and none of that.
//
// Pure and client-safe. Which match it is: `reportedSpanSql` (server/usecases/ladder/reported-span.ts). Once the organiser takes an event back or
// adds one, the match is theirs and shows as any other.

/** The reported events on the match's ledger: the first and the last of their numbers. */
export interface ReportedSpan {
  from: number;
  to: number;
}

/** Events that leave the score as it is: a match with one of these after the report still stands as it was reported. A `core.void` is judged by what
 *  it takes back. */
export const SCORE_NEUTRAL = ["core.void", "core.finalize", "core.note", "core.award"] as const;

const GOAL_SPORTS: ReadonlySet<string> = new Set(["football", "hockey", "icehockey"]);

/** The event was made up to carry the score, on a match that stands as it was reported. */
export const isMadeUp = (sportKey: string, type: string): boolean =>
  GOAL_SPORTS.has(sportKey) || sportKey === "carrom" ? type.startsWith(`${sportKey}.`) : type === "cricket.toss";

/** The events of such a match without the made up ones. One recorded before the report, a toss the organiser entered, stays. */
export const knownEvents = <E extends { seq: number; type: string }>(sportKey: string, { from, to }: ReportedSpan, events: readonly E[]): E[] =>
  events.filter((e) => e.seq < from || e.seq > to || !isMadeUp(sportKey, e.type));

/** The span still stands on a ledger that has moved on since the server read it: nothing in it was taken back, and nothing after it scores. */
export function standsAsReported({ from, to }: ReportedSpan, events: readonly { id: string; seq: number; type: string; voids_event_id: string | null }[]): boolean {
  const reported = new Set(events.filter((e) => e.seq >= from && e.seq <= to).map((e) => e.id));
  return (
    reported.size === to - from + 1 &&
    events.every((e) => (e.voids_event_id === null || !reported.has(e.voids_event_id)) && (e.seq <= to || (SCORE_NEUTRAL as readonly string[]).includes(e.type)))
  );
}

const without = (detail: object, key: string) => Object.fromEntries(Object.entries(detail).filter(([k]) => k !== key));

/** The engine's summary of such a match without the made up detail: the periods of a goal sport, the boards of a carrom game. The score, each game's
 *  score and a shoot-out's stay. */
export function knownSummary<S>(sportKey: string, summary: S): S {
  const detail = (summary as { detail?: unknown } | null)?.detail;
  if (typeof detail !== "object" || detail === null) return summary;
  if (GOAL_SPORTS.has(sportKey)) return { ...summary, detail: without(detail, "periods") };
  const { games } = detail as { games?: unknown };
  if (sportKey !== "carrom" || !Array.isArray(games)) return summary;
  return { ...summary, detail: { ...without(detail, "firstBreak"), games: games.map((g: Record<string, unknown>) => ({ ...g, boards: [] })) } };
}
