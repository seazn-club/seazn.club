// A match whose score came from a player's report (W7b PR 2). The player typed a final score, and `final-score.ts` made the engine's events of
// it. Three sports have no event for a whole score, so theirs hold what nobody said: every goal of football and hockey stands in the first period, a
// carrom game is split into boards, and a cricket toss may be there only to say who batted first. A screen shows the score, and none of that.
//
// Pure and client-safe. Which match it is: `reportedSpanSql` (server/usecases/ladder/reported-span.ts). That stays so when the organiser takes an
// event back or adds one (owner, 2026-12-28): what they entered shows, and what was made up around it does not.

/** The reported events on the match's ledger: the first and the last of their numbers. */
export interface ReportedSpan {
  from: number;
  to: number;
}

/** The span of a match. `stands`: some of the score is still the report's. Not so once the organiser has taken every scoring entry of it back: the
 *  summary of what they scored instead is all theirs, and no screen says any more that a player reported it. */
export interface ReportedMatch extends ReportedSpan {
  stands: boolean;
}

const GOAL_SPORTS: ReadonlySet<string> = new Set(["football", "hockey", "icehockey"]);

/** The event was made up to carry the score, when it is one of a report's. */
export const isMadeUp = (sportKey: string, type: string): boolean =>
  GOAL_SPORTS.has(sportKey) || sportKey === "carrom" ? type.startsWith(`${sportKey}.`) : type === "cricket.toss";

/** The events of such a match without the made up ones. One the organiser recorded stays: a toss before the report, a correction after it. */
export const knownEvents = <E extends { seq: number; type: string }>(sportKey: string, { from, to }: ReportedSpan, events: readonly E[]): E[] =>
  events.filter((e) => e.seq < from || e.seq > to || !isMadeUp(sportKey, e.type));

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
