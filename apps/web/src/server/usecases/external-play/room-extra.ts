import "server-only";
// What the match room says of a drawn knockout's extra games: `RoomSnapshot.extra` (room-snapshot.ts has the contract). Reads only.
import { sql } from "@/lib/db";
import { clockLabel, extraGameClocks } from "@/lib/extra-games";
import type { Colour, RoomResult, RoomSnapshot } from "@/components/public-site/match-room/room-snapshot";
import { undecidedOf } from "@/server/external-play/match-decision";
import type { LichessClock } from "@/server/external-play/types";
import type { BridgeRow, OnlinePlayFixture, Side } from "./guard";

type Extra = NonNullable<RoomSnapshot["extra"]>;
type FinishedGame = Extra["games"][number];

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
  const kept = await keptGames(f.fixtureId);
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
    undecided:
      decided === null && stopped
        ? undecidedOf({
            needsReason: b.needs_reason,
            gameId: b.challenge_id,
            gameKept: kept.some((g) => g.gameId === b.challenge_id),
            homeReady: ready.home,
            awayReady: ready.away,
            redrawn: b.challenge_id === null && (await mainResultTakenBack(f.fixtureId)),
          })
        : null,
    games: finishedGames(f, b, kept, you.side, decided, stopped),
  };
}

type KeptGame = { no: number; gameId: string; limit: number; increment: number; endedBy: string; winner: Side | null };
const keptGames = (fixtureId: string) => sql<KeptGame[]>`
  select game_no as no, game_id as "gameId", clock_limit_s as limit, clock_increment_s as increment, ended_by as "endedBy", winner_side as winner
    from fixture_external_games where fixture_id = ${fixtureId} order by game_no`;

/** The public's `redrawn` (external-play-read.ts), for the same reason: match-decision.ts `undecidedOf`. */
async function mainResultTakenBack(fixtureId: string): Promise<boolean> {
  const [row] = await sql`
    select 1 from score_events e join score_events u on u.voids_event_id = e.id
     where e.fixture_id = ${fixtureId} and e.type = 'boardgame.result' limit 1`;
  return row !== undefined;
}

/** The match's finished games in the order they were played, each from the viewer's side. */
function finishedGames(
  f: OnlinePlayFixture & { clock: LichessClock },
  b: BridgeRow,
  kept: readonly KeptGame[],
  side: Side,
  decided: { by: NonNullable<Extra["decidedBy"]>; result: RoomResult } | null,
  stopped: boolean,
): FinishedGame[] {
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
