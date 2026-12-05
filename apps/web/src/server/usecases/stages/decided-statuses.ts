// A board whose result is in (W3 T9 reads it too: a late player's "current round" is the one with a board not in it). Its own file,
// no imports: fixture-started-sql.ts reads it, and swiss-gen.ts (where it lived) reaches the schedule and stages barrels, so a file
// that imports fixture-started-sql (rule-locks.ts, stages/stage-graph.ts) must not reach it through here (see match-day-live-call-sql.ts).
export const DECIDED: ReadonlySet<string> = new Set(["decided", "finalized", "forfeited"]);
