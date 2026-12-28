import "server-only";
// The ladder as the public page draws it (`publicLadder`): everybody's rung, and their last result and how it moved them. It reads the log and
// the book the writers read (log.ts, book.ts), in one call and a fixed number of queries, and writes and locks nothing.
//
// Not exported by the barrel: it reads through `public-site/`, whose modules reach the external-play use-cases, and those reach the matches
// and stages that import the ladder. Import this file by its path (external-play/__tests__/no-import-cycle.test.ts).
import { sql } from "@/lib/db";
import { forfeitTag, NO_LEDGER } from "@/lib/forfeit-tag";
import { replayLadder, rungOf } from "@/lib/ladder/replay";
import type { LadderSettings } from "@/lib/ladder/settings";
import { maskPublicEntrantNames } from "@/server/public-site/data";
import { ownSideScoreLine, playerMatchResult, type OwnSideScoreRow } from "@/server/public-site/public-player-matches";
import { readLadderBook } from "./book";
import type { OpenedLadder } from "./log";
import type { LadderPlayer } from "./view";

/** A player's last result as a ladder screen shows it. */
export interface ShownLastResult {
  fixture_id: string;
  result: "won" | "lost" | "drawn";
  /** Decided without being played: somebody did not turn up or withdrew. "drawn" is then a match neither side turned up for. */
  walkover: boolean;
  /** Null for an opponent whose entry was deleted. */
  opponent: { entrant_id: string; name: string } | null;
  /** Their own side first, as the player page prints it; null when the match holds no score, and for any forfeit: what a sport prints for
   *  one is a scoreboard's code ("W/O") or a score nobody played. */
  score: string | null;
  at: string;
  /** How many rungs that result took them: 3 is up 3, -1 down 1. */
  moved: number;
}

/** The public page's ladder. No ids but entrants' and matches', which the page already links to. */
export interface PublicLadder {
  stage_id: string;
  finished: boolean;
  settings: LadderSettings;
  rungs: (LadderPlayer & {
    away: boolean;
    /** Their last result on the ladder; null before the first. */
    last: ShownLastResult | null;
  })[];
  /** The challenges sent and not decided yet, oldest first. */
  challenges: { fixture_id: string; challenger: LadderPlayer; opponent: LadderPlayer; issued_at: string; in_play: boolean }[];
}

/**
 * The ladder as anybody may see it, or null when the public views do not show it (a private competition, an archived division, a stage that is not
 * a ladder, no such stage). Names are the public entrant list's, masked by the same policy (`maskPublicEntrantNames`); a match is read from `public_fixtures_v`.
 */
export async function publicLadder(stageId: string): Promise<PublicLadder | null> {
  // One snapshot: everybody on a rung is among the entrants read after it, and every match shown is the one the log was read with.
  const read = await sql.begin("isolation level repeatable read read only", async (tx) => {
    const [stage] = await tx<{ division_id: string; youth: boolean; player_name_display: string | null; sport_key: string; module_version: string }[]>`
      select v.division_id, d.youth, d.player_name_display, d.sport_key, d.module_version
        from public_stages_v v join public_divisions_v pd on pd.id = v.division_id join divisions d on d.id = pd.id where v.id = ${stageId} and v.kind = 'ladder'`;
    if (!stage) return null;
    const book = await readLadderBook(tx, stageId);
    const last = lastResults(book.ladder);
    const entrants = await tx<{ id: string; kind: string; display_name: string }[]>`
      select id, kind, display_name from public_entrants_v where division_id = ${stage.division_id}`;
    const matches = await tx<(Pick<OwnSideScoreRow, "id" | "outcome" | "summary" | "away_state" | "home_entrant_id"> & { status: string; live_stale: boolean; issued_at: Date | null })[]>`
      select v.id, v.status, v.live_stale, v.outcome, v.summary, ms.state as away_state, v.home_entrant_id, c.issued_at
        from public_fixtures_v v
        left join match_states ms on ms.fixture_id = v.id
        left join ladder_challenges c on c.fixture_id = v.id
       where v.stage_id = ${stageId}
         and (c.status in ('open', 'accepted') or v.id = any(${[...new Set([...last.values()].map((r) => r.fixtureId))]}::uuid[]))`;
    return { stage, book, last, entrants, matchOf: new Map(matches.map((m) => [m.id, m])) };
  });
  if (read === null) return null;
  const { stage, book, last, matchOf } = read;
  const nameOf = new Map((await maskPublicEntrantNames(read.entrants, stage)).map((e) => [e.id, e.display_name]));
  const player = (id: string): LadderPlayer => ({ entrant_id: id, name: nameOf.get(id)!, rung: book.rungOf.get(id)! });

  const lastOf = (id: string) => {
    const result = last.get(id);
    return (result && shownLastResult(id, result, matchOf.get(result.fixtureId), nameOf, stage)) ?? null;
  };
  return {
    stage_id: stageId,
    finished: book.finished,
    settings: book.settings,
    rungs: book.rungs.map((id) => ({ ...player(id), away: book.away.has(id), last: lastOf(id) })),
    challenges: book.open.flatMap(({ fixtureId, challenger, defender }) => {
      const match = matchOf.get(fixtureId);
      if (match === undefined || !book.rungOf.has(challenger) || !book.rungOf.has(defender)) return [];
      const issued_at = match.issued_at!.toISOString();
      // A match left open for a day is not being played now, as on the schedule and the hub (V585).
      const in_play = match.status === "in_play" && !match.live_stale;
      return [{ fixture_id: fixtureId, challenger: player(challenger), opponent: player(defender), issued_at, in_play }];
    }),
  };
}

/** Null when the match is not among those the caller may show. */
export function shownLastResult(
  id: string,
  result: LastResult,
  match: (Pick<OwnSideScoreRow, "id" | "outcome" | "summary" | "away_state" | "home_entrant_id"> & { status: string }) | undefined,
  nameOf: ReadonlyMap<string, string>,
  sport: { sport_key: string; module_version: string },
): ShownLastResult | null {
  if (!match) return null;
  const verdict = playerMatchResult(match.status, match.outcome, id);
  const forfeit = forfeitTag(match.outcome, NO_LEDGER);
  const opponent = nameOf.get(result.opponent);
  return {
    fixture_id: match.id,
    // A match neither side turned up for has no winner and is no draw to the sport; on a ladder it moves nobody, as a draw does (RB7-D31).
    result: verdict === "won" || verdict === "lost" ? verdict : "drawn",
    // A player who retired or was disqualified did play: the line says who won, and calls it no walkover.
    walkover: forfeit !== null && forfeit.kind !== "retired" && forfeit.kind !== "disqualified",
    opponent: opponent === undefined ? null : { entrant_id: result.opponent, name: opponent },
    score: forfeit !== null ? null : ownSideScoreLine({ ...match, my_entrant_id: id, sport_key: sport.sport_key, module_version: sport.module_version }),
    at: result.at.toISOString(),
    moved: result.moved,
  };
}

interface LastResult {
  fixtureId: string;
  opponent: string;
  at: Date;
  moved: number;
}

/** Everybody's last result since they last joined, and the rungs it moved them: the ladder played event by event, looked at before and after. */
export function lastResults({ from, log }: OpenedLadder): Map<string, LastResult> {
  const last = new Map<string, LastResult>();
  let order = [...from];
  for (const { event, fixtureId, at } of log) {
    const before = order;
    order = replayLadder(before, [event]);
    if (event.kind === "leave") last.delete(event.entrant);
    if (event.kind !== "result" || fixtureId === null) continue;
    for (const [me, opponent] of [[event.challenger, event.defender], [event.defender, event.challenger]] as const) {
      last.set(me, { fixtureId, opponent, at, moved: (rungOf(before, me) ?? 0) - (rungOf(order, me) ?? 0) });
    }
  }
  return last;
}
