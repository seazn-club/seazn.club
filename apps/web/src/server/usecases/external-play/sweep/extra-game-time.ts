import "server-only";
import { sql } from "@/lib/db";
import { EXTRA_GAME_CREATE_GIVE_UP_MS } from "@/lib/extra-games";
import { publishExternalPlayLobby } from "@/lib/realtime";
import { NO_SHOW_CLOSE_WITHIN_MS, liveMintClaimSince } from "@/server/external-play/window";
import { giveUpOnExtraGame } from "../extra-games";
import type { RoomEndDeps } from "../room-end";
import { settleReadyTime } from "../room-ready";
import { closingTime, each, orgScope, type Pass } from "./pass";

// ─── The time limit of an extra game ───────────────────────────────────────
//
// A drawn online knockout game is followed by an extra one, and its board waits for both players to press ready (room-ready.ts). A player's page
// settles the limit when its countdown ends, and this job does it when no page is open. Who wins, and when the organiser is asked, is decided
// in ONE place, `settleReadyTime`: the page, the 5-minute sweep and the 30-second close (close-pass.ts) may all ask at the same moment.
//
// Both players were ready and there is still no game: the server has EXTRA_GAME_CREATE_GIVE_UP_MS more to make it (mint-retry.ts, and either
// player's own page). When that is over too, the board goes to the organiser, and nobody has lost for it.
//
// A board is looked at while its time is over and it still waits: a press that came in time may still be being checked (`too_early`), and a create
// may still be on its way. Both end within a minute, and the next pass comes back. `cron_gate()`'s `extra_games` asks for the same boards.

type DueExtraGame = {
  fixtureId: string;
  gameNo: number;
  /** How long ago its time was over, on the database's clock: the players' limit, or the server's when both were ready. */
  overForMs: number;
};

/** The boards whose extra game's time is over, the longest due first, and after them those the 30-second close does not look at any more: a board that
 *  fails on every sweep must not take the time of one that is new. No fixture status is asked: a match that is decided while its board still
 *  waits (a walkover whose server stopped before it closed the board) is finished by `settleReadyTime` as well. */
export async function dueExtraGames(pass: Pass): Promise<DueExtraGame[]> {
  return sql<DueExtraGame[]>`
    select "fixtureId", "gameNo", (extract(epoch from clock_timestamp() - due_at) * 1000)::float8 as "overForMs"
      from (select ep.fixture_id as "fixtureId", ep.game_no as "gameNo",
                   ep.ready_by + case when ep.home_ready_at is not null and ep.away_ready_at is not null
                                      then ${EXTRA_GAME_CREATE_GIVE_UP_MS}::int else 0 end * interval '1 millisecond' as due_at
              from fixture_external_play ep
              join fixtures f on f.id = ep.fixture_id
             where ep.game_no > 1 and ep.status = 'pending' and ep.challenge_id is null
               ${orgScope(pass)}) waiting
     where due_at <= clock_timestamp()
     order by due_at < clock_timestamp() - ${NO_SHOW_CLOSE_WITHIN_MS}::int * interval '1 millisecond', due_at, "fixtureId"`;
}

/** Settle `boards`, starting none once `timeIsUp`. `room` is where a decided match's camera rooms end (room-end.ts). */
export async function settleExtraGames(
  pass: Pass,
  boards: readonly DueExtraGame[],
  timeIsUp: ReturnType<typeof closingTime>,
  room: RoomEndDeps = {},
): Promise<void> {
  await each(pass, "extra_game_time", boards, async (c) => {
    if (timeIsUp()) {
      pass.report.deferred++;
      return;
    }
    const settled = await settleReadyTime(c.fixtureId, c.gameNo, { now: pass.now, room });
    const asked = settled === "organiser" || (settled === "both_ready" && (await giveUp(pass, c)));
    if (settled === "walkover" || asked) pass.report.extraGameSettled++;
    if (asked) pass.report.heldForOrganiser++;
  });
}

/** Both players are ready, and the server's own time to make their game is over: the organiser is asked, and both pages hear of it. */
async function giveUp(pass: Pass, c: DueExtraGame): Promise<boolean> {
  if (!(await giveUpOnExtraGame(c.fixtureId, c.gameNo, liveMintClaimSince(pass.now)))) return false;
  await publishExternalPlayLobby(c.fixtureId);
  return true;
}
