import "server-only";
// What moves a player on a ladder other than a result: they leave (RB7-D24, D26), they are Away (D19), the organiser puts them on a rung (D23,
// D25). Each runs in the caller's transaction, under the `division:` lock. Joining is log.ts's (`joinMissingEntrants`). And what is kept of all
// that when the ladder's stage is replaced by the same one (`standingOf`, `restoreStanding`).
import type postgres from "postgres";
import { refoldLadderTable } from "@/server/engine-db/competition";
import { NOT_ON_LADDER, awayOf, openLadderBook, placementRefusal, readLadderBook, refused, rungsOf } from "./book";
import { cancelOpenChallenges } from "./challenges";
import { appendLadderEvent, ladderInUse, loadLadder, readLadder, startLadder } from "./log";

type Tx = postgres.TransactionSql;

/**
 * A player leaves the ladder: their challenges with no result are cancelled, everyone below moves up one, and they are not Away any more.
 * Results they played stand. Returns the matches cancelled. The stored table is NOT folded again here: it reads who is in the field, and
 * the caller writes that (their status, or the end of their row) after this. A ladder nobody has used has nothing to leave.
 */
export async function leaveLadder(tx: Tx, stageId: string, entrant: string, by: string | null): Promise<string[]> {
  const cancelled = await cancelOpenChallenges(tx, stageId, { entrant }, "left");
  await writeAway(tx, stageId, entrant, false);
  if (!(await ladderInUse(tx, stageId))) return cancelled;
  const { order } = await loadLadder(tx, stageId);
  if (order.includes(entrant)) await appendLadderEvent(tx, stageId, { kind: "leave", entrant }, by);
  return cancelled;
}

/** A player is Away, or back. Away cancels their open challenges, without a result; their rung stays theirs. Returns the matches cancelled. */
export async function setAway(tx: Tx, stageId: string, entrant: string, away: boolean): Promise<string[]> {
  if (!(await readLadderBook(tx, stageId)).rungOf.has(entrant)) throw refused(NOT_ON_LADDER);
  const cancelled = away ? await cancelOpenChallenges(tx, stageId, { entrant }, "away") : [];
  await writeAway(tx, stageId, entrant, away);
  return cancelled;
}

/**
 * The organiser puts a player on a rung, and everyone from that rung down shifts one (D23). Returns the ladder after it. The rung they are on
 * already writes nothing. A ladder nobody has challenged on starts here, in the order of its seeds: from now on a rung is moved by the log
 * and a seed moves nobody. Its challenge rules stay open (they lock at the first challenge).
 */
export async function placeOnRung(tx: Tx, stageId: string, { entrant, rung }: { entrant: string; rung: number }, by: string | null): Promise<string[]> {
  const book = await openLadderBook(tx, stageId);
  const refusal = placementRefusal(book, entrant);
  if (refusal) throw refused(refusal);
  const max = book.rungs.length;
  if (rung > max) throw refused({ code: "LADDER_RUNG_OUT_OF_RANGE", message: `the ladder has ${max} rungs`, extra: { max } });
  if (book.rungOf.get(entrant) === rung) return book.rungs;
  const placed = await appendLadderEvent(tx, stageId, { kind: "place", entrant, rung }, by);
  await refoldStoredTable(tx, stageId);
  return placed;
}

/** The ladder's stored table, folded again after a change of who stands where. One nobody has a table of yet gets none. */
export async function refoldStoredTable(tx: Tx, stageId: string): Promise<void> {
  const [stored] = await tx`select 1 from standings_snapshots where stage_id = ${stageId} limit 1`;
  if (stored) await refoldLadderTable(tx, stageId, "roster");
}

/** A ladder as its organiser left it, less everything that has no player in the field any more. */
export interface LadderStanding {
  /** Top rung first; null for a ladder that has not started, which has the order of its seeds and not one of its own. */
  order: string[] | null;
  away: string[];
}

/** Read before the stage goes, for the one that takes its place (a Format saved again: stages/stage-graph.ts, which refuses one with results). */
export async function standingOf(tx: Tx, stage: { id: string; config: Record<string, unknown> | null }): Promise<LadderStanding> {
  const ladder = await readLadder(tx, stage.id);
  const rungs = rungsOf(ladder);
  return { order: ladder.started && rungs.length > 0 ? rungs : null, away: awayOf(stage.config).filter((id) => rungs.includes(id)) };
}

/** The new ladder starts in the order the old one stood in, its placements among it, with the same players Away. Returns its config. */
export async function restoreStanding(tx: Tx, stageId: string, { order, away }: LadderStanding): Promise<Record<string, unknown>> {
  if (order !== null) await startLadder(tx, stageId, order);
  for (const entrant of away) await writeAway(tx, stageId, entrant, true);
  const [stage] = await tx<{ config: Record<string, unknown> }[]>`select config from stages where id = ${stageId}`;
  return stage!.config;
}

/** The list alone, merged server-side: no other key of the stage's config is written back over. */
async function writeAway(tx: Tx, stageId: string, entrant: string, away: boolean): Promise<void> {
  const [stage] = await tx<{ config: Record<string, unknown> | null }[]>`select config from stages where id = ${stageId} for no key update`;
  const before = awayOf(stage!.config);
  if (before.includes(entrant) === away) return;
  const list = away ? [...before, entrant] : before.filter((id) => id !== entrant);
  await tx`update stages set config = config || ${tx.json({ ladder_away: list } as never)} where id = ${stageId}`;
}
