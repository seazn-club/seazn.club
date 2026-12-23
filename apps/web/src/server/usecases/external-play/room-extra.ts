import "server-only";
// What the match room says of a drawn knockout's extra games: `RoomSnapshot.extra` (room-snapshot.ts has the contract). Reads only.
import { sql } from "@/lib/db";
import { extraGameClocks } from "@/lib/extra-games";
import type { Colour, RoomResult, RoomSnapshot } from "@/components/public-site/match-room/room-snapshot";
import type { LichessClock } from "@/server/external-play/types";
import { isReadyForfeitKey } from "./extra-games";
import type { BridgeRow, OnlinePlayFixture, Side } from "./guard";
import { isResultKey } from "./result";

type Extra = NonNullable<RoomSnapshot["extra"]>;
type FinishedGame = Extra["games"][number];

/** What decided the match, from the event that did: its last game, a player who was not ready in time, or the organiser. The keys are the
 *  writers' own; an event with neither was entered by a person. */
export function decidedBy(fixtureId: string, e: { type: string; key: string | null }): NonNullable<Extra["decidedBy"]> {
  if (e.type === "boardgame.tiebreak" && isResultKey(fixtureId, e.key)) return "game";
  if (e.type === "core.forfeit" && isReadyForfeitKey(e.key)) return "ready";
  return "organiser";
}

/** Null for a match that is on its main game: it has no extra games to speak of. */
export async function extraWire(a: {
  f: OnlinePlayFixture & { clock: LichessClock };
  bridge: BridgeRow | null;
  /** The viewer's side and their colour in the current game. */
  you: { side: Side; colour: Colour };
  /** Set once the match is decided. */
  decided: { by: NonNullable<Extra["decidedBy"]>; result: RoomResult } | null;
  /** The board waits for the organiser, or was closed with no result. */
  stopped: boolean;
}): Promise<RoomSnapshot["extra"]> {
  const { f, bridge: b, you, decided, stopped } = a;
  if (b === null || b.game_no === 1 || b.ready_by === null) return null;
  const ready = { home: b.home_ready_at !== null, away: b.away_ready_at !== null };
  const state = (): Extra["state"] => {
    if (decided !== null) return "decided";
    if (stopped) return "organiser";
    if (b.challenge_id !== null) return "playing";
    return ready.home && ready.away ? "creating" : "waiting";
  };
  return {
    gameNo: b.game_no,
    of: extraGameClocks(f.extraGames).length,
    clock: { limitSeconds: f.clock.limit, incrementSeconds: f.clock.increment },
    yourColour: you.colour,
    readyBy: b.ready_by.toISOString(),
    youReady: ready[you.side],
    opponentReady: ready[you.side === "home" ? "away" : "home"],
    state: state(),
    decidedBy: decided?.by ?? null,
    games: await finishedGames(f, b, you.side, decided, stopped),
  };
}

/** The match's finished games in the order they were played, each from the viewer's side. */
async function finishedGames(
  f: OnlinePlayFixture & { clock: LichessClock },
  b: BridgeRow,
  side: Side,
  decided: { by: NonNullable<Extra["decidedBy"]>; result: RoomResult } | null,
  stopped: boolean,
): Promise<FinishedGame[]> {
  const kept = await sql<{ no: number; gameId: string; limit: number; increment: number; endedBy: string; winner: Side | null }[]>`
    select game_no as no, game_id as "gameId", clock_limit_s as limit, clock_increment_s as increment, ended_by as "endedBy", winner_side as winner
      from fixture_external_games where fixture_id = ${f.fixtureId} order by game_no`;
  const games = kept.map((g): FinishedGame => ({ no: g.no, clock: clockLabel(g), outcome: howItEnded(g, side) }));
  // The game that ended the match can be on the row only (extra-games.ts `keepWonExtraGame`), and so is one nobody finished.
  if (b.challenge_id !== null && (decided !== null || stopped) && !kept.some((g) => g.gameId === b.challenge_id)) {
    const won = decided?.by === "game" ? decided.result.outcome : null;
    games.push({ no: b.game_no, clock: clockLabel(f.clock), outcome: won === "won" || won === "lost" ? won : "stopped" });
  }
  return games;
}

/** A main game the organiser ended was recorded as the draw that brought the extra games; an extra game they ended has no result of its own. */
function howItEnded(g: { no: number; endedBy: string; winner: Side | null }, side: Side): FinishedGame["outcome"] {
  if (g.no > 1 && g.endedBy === "organiser") return "stopped";
  if (g.winner === null) return "draw";
  return g.winner === side ? "won" : "lost";
}

/** "5+3": minutes and the seconds added on each move, as chess players write a clock. */
const clockLabel = (c: { limit: number; increment: number }) => `${c.limit / 60}+${c.increment}`;
