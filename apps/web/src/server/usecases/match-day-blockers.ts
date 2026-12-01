import "server-only";
// Match Day blockers (spec docs/superpowers/specs/2026-12-01-match-day-blockers-design.md): which matches may hold a player
// or a court.
import type postgres from "postgres";

type Tx = postgres.TransactionSql;

/**
 * True when the division `divisionIdColumn` names is not archived (`divisions.archived_at`) and neither is its competition
 * (`competitions.status = 'archived'`). A match of an archived division or competition holds no player and no court (spec
 * "Who counts as a blocker"): archiving is how an organiser sets aside matches nobody will finish.
 *
 * The ONE spelling of that rule. Every read of "who is held" adds it to BOTH its arms (in play, called): the player-busy
 * judge's held matches and a call's court-busy check (match-day-call.ts), and the board's court holders (match-day.ts
 * `readBoard`). The subquery's aliases are its own, so a caller's `d` or `c` is never shadowed.
 */
export function notArchivedSql(exec: Tx, divisionIdColumn: postgres.Fragment): postgres.Fragment {
  return exec`exists (
    select 1 from divisions held_d join competitions held_c on held_c.id = held_d.competition_id
     where held_d.id = ${divisionIdColumn} and held_d.archived_at is null and held_c.status <> 'archived')`;
}
