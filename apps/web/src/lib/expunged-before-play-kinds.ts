/** The stage kinds whose withdrawal before play leaves an expunge-only line that is NOT a start: americano (mexicano is that kind
 *  with `config.mode = 'mexicano'`), and the round-robin tables, league and group - under half played their withdrawal EXPUNGES
 *  (the engine's `withdrawTableEntrant`, EXPUNGES_EARLY_WITHDRAWAL), so before any play every line of hers is expunged. Not
 *  knockout (nor any bracket kind): its withdrawal walks the line over (`core.forfeit {withdrew}`), which decides the match and
 *  advances the opponent - a result, and it locks as one. Not Swiss: it never expunges (owner ruling 2026-09-24). A scope, not a
 *  shape: were any other kind ever to carry an expunge-only line, it still locks. Pinned against the engine's own rule (fix round
 *  1, M-4: `withdrawTableEntrant` over every stage kind, table-withdrawal-format-locks.test.ts).
 *
 *  Its own module (fix round 2) because two layers read it: the usecases' `expungedBeforePlaySql` (fixture-started-sql.ts) and the
 *  append path's un-freeze (engine-db/append-event.ts), which cannot import a usecase. One list. */
export const EXPUNGED_BEFORE_PLAY_KINDS: readonly string[] = ["americano", "league", "group"];
