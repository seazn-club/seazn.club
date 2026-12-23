import "server-only";
// The extra games of an online knockout (design docs/superpowers/specs/2026-12-22-online-knockout-tiebreak-games-design.md): what happens to
// a board's ONE row when a game of the match is over and the match is not.
//
// `fixture_external_play` holds the CURRENT game of a match. A game that is over moves to `fixture_external_games`, and the row is reset for
// the next one, in one transaction under the fixture's append lock (append-event.ts), guarded on the finished game's Lichess id: whoever
// asks second finds another game on the row, or none, and is told so. One rule holds throughout: a row is never reset unless its game is in
// the history, so no failure here can lose a game.
//
// The DRAW itself is written before this, by the scoring door, in the door's own transaction (it takes the same lock, so it can never be
// called inside this one). A server that stops between the two leaves a drawn board on its finished game, and the next read of that game
// calls `advanceAfterDraw` again (result.ts `afterDraw`, which a replayed result runs too, or `afterOrganisersDraw`).
import { sql, type Tx } from "@/lib/db";
import { EXTRA_GAME_CREATE_GIVE_UP_MS, EXTRA_GAME_READY_MS, extraGameClock, extraGameClocks, extraGamesOf } from "@/lib/extra-games";
import type { LichessClock } from "@/server/external-play/types";
import { log } from "@/server/logger";
import { PLAYABLE_FIXTURE_STATUSES } from "./bridge-close";
import { currentClock, onlinePlayClock, type Side } from "./guard";
import { isPlayableFixtureStatus } from "./preflight";

/** A game of the match that is over. Everything else about it is on the row that holds it. */
export type EndedGame = {
  fixtureId: string;
  /** Lichess's id of the game. */
  gameId: string;
  /** Lichess's status word, or `organiser`. */
  endedBy: string;
  /** Null for a draw. */
  winnerSide: Side | null;
};

/** Where a drawn game took the match:
 *  - `extra_game`: the row waits for game `gameNo`, both players to be ready by `readyBy`;
 *  - `organiser`: every extra game is played (or the finished one could not be kept): the board is held `tiebreak_owed`;
 *  - `not_set`: nothing was done, because this match has no extra games, or is already settled. The caller does what it did before them;
 *  - `gone`: nothing was done, because the row is not on this game any more. Somebody else moved the match on: leave the board alone. */
export type Advance = { to: "extra_game"; gameNo: number; readyBy: Date } | { to: "organiser" } | { to: "not_set" } | { to: "gone" };

/** The key of the walkover a player takes who was not ready for game `gameNo` in time (room-ready.ts): one per game of a match, whoever asks. */
const READY_KEY_PREFIX = "extplay:ready:";
export const readyForfeitKey = (fixtureId: string, gameNo: number): string => `${READY_KEY_PREFIX}${fixtureId}:${gameNo}`;
export const isReadyForfeitKey = (key: string | null): boolean => key?.startsWith(READY_KEY_PREFIX) === true;

/** Until when the server makes extra game `gameNo`, on the database's clock: both players are ready for it, the board still waits, and the time
 *  to make it is not used up. Null when there is no game to make. It stands in for the check-ins and their window, which are the MATCH's and
 *  were over before this game was thought of. */
export async function extraGameDueUntil(fixtureId: string, gameNo: number): Promise<Date | null> {
  const [row] = await sql<{ until: Date }[]>`
    select until from (
      select ready_by + ${EXTRA_GAME_CREATE_GIVE_UP_MS}::int * interval '1 millisecond' as until from fixture_external_play
       where fixture_id = ${fixtureId} and game_no = ${gameNo} and game_no > 1 and status = 'pending' and challenge_id is null
         and home_ready_at is not null and away_ready_at is not null) due
     where clock_timestamp() < until`;
  return row?.until ?? null;
}

/** Both players were ready for extra game `gameNo` and the server's time to make it is over: the board goes to the organiser. The other half of
 *  `extraGameDueUntil`, on the same clock. `create_outcome_unknown` when a create was sent and nothing came back (a game may exist at Lichess),
 *  `not_started` when none was: in both the players did everything right, and nobody has lost.
 *
 *  Not while a create may still be on its way (a claim taken at or after `liveClaimSince`): it ends by itself, and the caller comes back. The row
 *  leaves `pending` in this one statement, and every write of a create asks for `pending` and its own claim, so a create that is slower still can
 *  neither record a game over this hold nor send one after it. False when nothing was given up. */
export async function giveUpOnExtraGame(fixtureId: string, gameNo: number, liveClaimSince: Date): Promise<boolean> {
  return sql.begin(async (tx) => {
    // No result lands between the look at the fixture's status and the hold (append-event.ts takes the same lock).
    await tx`select pg_advisory_xact_lock(hashtext(${"fixture:" + fixtureId}))`;
    const held = await tx`
      update fixture_external_play ep
         set status = 'needs_organiser',
             needs_reason = case when ep.create_sent_at is null then 'not_started' else 'create_outcome_unknown' end,
             last_error = ${`extra game ${gameNo - 1}: both players were ready, and no game was made in time`}
                          || coalesce('. The last try: ' || left(ep.last_error, 300), ''),
             updated_at = now()
        from fixtures f
       where ep.fixture_id = ${fixtureId} and f.id = ep.fixture_id
         and ep.game_no = ${gameNo} and ep.game_no > 1 and ep.status = 'pending' and ep.challenge_id is null
         and ep.home_ready_at is not null and ep.away_ready_at is not null
         and ep.ready_by + ${EXTRA_GAME_CREATE_GIVE_UP_MS}::int * interval '1 millisecond' <= clock_timestamp()
         and (ep.mint_claimed_at is null or ep.mint_claimed_at < ${liveClaimSince})
         and f.status in ${tx(PLAYABLE_FIXTURE_STATUSES as string[])}
      returning ep.fixture_id`;
    return held.length > 0;
  }) as Promise<boolean>;
}

/** Is `gameId` one of this match's finished games? */
export async function gameIsKept(fixtureId: string, gameId: string, db: Tx | typeof sql = sql): Promise<boolean> {
  const rows = await db`select 1 from fixture_external_games where fixture_id = ${fixtureId} and game_id = ${gameId}`;
  return rows.length > 0;
}

/** Copy the game on the row into the history, once. True when the game is there afterwards: a second call keeps the first copy, and a row that
 *  has moved on answers for the copy made then. False, and logged, when the row cannot give one (no colours, no accounts, a clock its stage
 *  does not have): a damaged row, which the caller must then leave as it is. */
export async function archiveGame(tx: Tx, g: EndedGame): Promise<boolean> {
  const [row] = await tx<{ gameNo: number; whole: boolean; divisionConfig: unknown; stageConfig: unknown }[]>`
    select ep.game_no as "gameNo", d.config as "divisionConfig", s.config as "stageConfig",
           (ep.white_side is not null and ep.white_lichess_id is not null and ep.black_lichess_id is not null) as whole
      from fixture_external_play ep
      join fixtures f on f.id = ep.fixture_id
      join divisions d on d.id = f.division_id
      join stages s on s.id = f.stage_id
     where ep.fixture_id = ${g.fixtureId} and ep.challenge_id = ${g.gameId}`;
  const clock = row ? clockOnRow(g.fixtureId, row) : null;
  if (row?.whole && clock !== null) {
    await tx`
      insert into fixture_external_games
        (fixture_id, org_id, game_no, game_id, clock_limit_s, clock_increment_s, white_side, white_lichess_id, black_lichess_id,
         moves_uci, move_count, white_ms, black_ms, ended_by, winner_side, started_at, ended_at)
      select ep.fixture_id, ep.org_id, ep.game_no, ep.challenge_id, ${clock.limit}, ${clock.increment}, ep.white_side, ep.white_lichess_id,
             ep.black_lichess_id, ep.moves_uci, ep.move_count, ep.white_ms, ep.black_ms, ${g.endedBy}, ${g.winnerSide}, ep.started_at,
             -- Stamped by the read that saw the game over (reconcile.ts); a game the organiser ends has no such read.
             coalesce(ep.game_over_at, now())
        from fixture_external_play ep
       where ep.fixture_id = ${g.fixtureId} and ep.challenge_id = ${g.gameId}
      on conflict do nothing`;
  }
  const kept = await gameIsKept(g.fixtureId, g.gameId, tx);
  if (!kept) log.error({ fixtureId: g.fixtureId, gameId: g.gameId, gameNo: row?.gameNo ?? null }, "extra games: a finished game could not be kept");
  return kept;
}

/** An extra game was WON, and the engine has its tie-break: keep that game too. Once, and only for an extra game: a match decided by its main
 *  game has no history, only the row.
 *
 *  The tie-break is written before this, in the scoring door's own transaction, and a server that stops between the two leaves this game on
 *  the row only: the match is decided, so nothing reads the game again. The row still has all of it. Whoever lists a match's games takes the
 *  history AND the row's game, when its id is not in the history. */
export async function keepWonExtraGame(g: Omit<EndedGame, "winnerSide"> & { winner: "white" | "black" }): Promise<void> {
  await sql.begin(async (tx) => {
    const [row] = await tx<{ whiteSide: Side | null }[]>`
      select white_side as "whiteSide" from fixture_external_play
       where fixture_id = ${g.fixtureId} and challenge_id = ${g.gameId} and game_no > 1`;
    if (!row) return;
    const blackSide = row.whiteSide === "home" ? "away" : "home";
    await archiveGame(tx, { fixtureId: g.fixtureId, gameId: g.gameId, endedBy: g.endedBy, winnerSide: g.winner === "white" ? row.whiteSide : blackSide });
  });
}

/** The clock the game on the row was played with. The row does not store it, so it is read BEFORE the reset moves the row to another game. */
function clockOnRow(fixtureId: string, row: { gameNo: number; divisionConfig: unknown; stageConfig: unknown }): LichessClock | null {
  const main = onlinePlayClock(row.divisionConfig);
  return main.ok ? currentClock(fixtureId, main.clock, extraGamesOf(row.stageConfig), row.gameNo) : null;
}

/** A game of the match ended in a draw and the engine waits in its tie-break: keep the game and move the board on, once. The caller has
 *  checked that the tie-break is owed (result.ts `afterDraw`, `afterOrganisersDraw`). */
export async function advanceAfterDraw(g: Omit<EndedGame, "winnerSide">): Promise<Advance> {
  return sql.begin(async (tx): Promise<Advance> => {
    await tx`select pg_advisory_xact_lock(hashtext(${"fixture:" + g.fixtureId}))`;
    const [row] = await tx<{ status: string; gameId: string | null; gameNo: number; fixtureStatus: string; stageConfig: unknown }[]>`
      select ep.status, ep.challenge_id as "gameId", ep.game_no as "gameNo", f.status as "fixtureStatus", s.config as "stageConfig"
        from fixture_external_play ep
        join fixtures f on f.id = ep.fixture_id
        join stages s on s.id = f.stage_id
       where ep.fixture_id = ${g.fixtureId}
         for update of ep`;
    if (!row) return { to: "gone" };
    const setting = extraGamesOf(row.stageConfig);
    if (extraGameClocks(setting).length === 0) return { to: "not_set" };
    if (row.gameId !== g.gameId) return { to: "gone" };
    // Settled since the caller looked: the hold of the caller's own path refuses such a board itself.
    if (row.status === "finished" || !isPlayableFixtureStatus(row.fixtureStatus)) return { to: "not_set" };

    const kept = await archiveGame(tx, { ...g, winnerSide: null });
    if (kept && extraGameClock(setting, row.gameNo + 1) !== null) return resetForNextGame(tx, g);

    const why = kept ? "the last extra game was drawn too" : "the game could not be kept, so no extra game was started";
    await tx`
      update fixture_external_play
         set status = 'needs_organiser', needs_reason = 'tiebreak_owed', revoked_seat = null, draw_offer_by = null,
             last_error = ${`lichess game ${g.gameId.slice(0, 32)}: drawn; ${why}. The tie-break is owed`}, updated_at = now()
       where fixture_id = ${g.fixtureId}`;
    return { to: "organiser" };
  });
}

/** The row, for the next game. Every column of the table has a place here: what is not named is the MATCH's and is kept (the ids, the round
 *  and its check-in, the video override); a column added to the table must be put in one list or the other
 *  (external-play-extra-games.test.ts reads the table's columns and fails on a new one). */
async function resetForNextGame(tx: Tx, g: { fixtureId: string; gameId: string }): Promise<Advance> {
  const [next] = await tx<{ gameNo: number; readyBy: Date }[]>`
    update fixture_external_play
       set status = 'pending',
           game_no = game_no + 1,
           -- The database's clock, at the reset: five minutes from the draw for both players, whoever's page asked.
           ready_by = clock_timestamp() + ${EXTRA_GAME_READY_MS}::int * interval '1 millisecond',
           home_pressed_at = null, away_pressed_at = null, home_ready_at = null, away_ready_at = null,
           -- The colours swap, and what is recorded by colour swaps with them (an UPDATE reads the old values).
           white_side = case white_side when 'home' then 'away' else 'home' end,
           white_lichess_id = black_lichess_id, black_lichess_id = white_lichess_id,
           white_emailed_at = black_emailed_at, black_emailed_at = white_emailed_at,
           -- The game itself, now in the history.
           challenge_id = null, moves_uci = '[]'::jsonb, move_count = 0, white_ms = null, black_ms = null, clock_increment_s = null,
           started_at = null, last_move_at = null, game_over_at = null, finished_at = null, expires_at = null,
           draw_offer_by = null, white_draw_offer_ply = null, black_draw_offer_ply = null,
           pending_move_ply = null, pending_move_uci = null, pending_move_at = null,
           -- What was tried or found wrong with it.
           mint_claimed_at = null, create_sent_at = null, needs_reason = null, last_error = null, revoked_seat = null,
           last_polled_at = null, sweep_no_truth_reads = 0,
           strays_attempts = 0, strays_closed_at = null, strays_closed_reason = null,
           updated_at = now()
     where fixture_id = ${g.fixtureId} and challenge_id = ${g.gameId}
    returning game_no as "gameNo", ready_by as "readyBy"`;
  if (!next) throw new Error(`extra games: fixture ${g.fixtureId} left game ${g.gameId} under its own row lock`);
  return { to: "extra_game", gameNo: next.gameNo, readyBy: next.readyBy };
}
