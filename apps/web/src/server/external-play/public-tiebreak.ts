import "server-only";
// What the public reads of a match that went to extra games (`PublicExternalPlay.tiebreak`), from the match's rows. Pure: the one read is
// `loadPublicExternalPlay` (usecases/external-play-read.ts).
//
// The rows hold what the public may not have: each game's id at Lichess, how Lichess said it ended ("cheat"), why the organiser has the board.
// They stop here. An id is only compared, an ending is a method of the engine's or nothing, a hold is "the organiser's".
import type { BoardgameMethod } from "@seazn/engine/sports/boardgame";
import { extraGameClock, extraGamesOf, type ExtraClock } from "@/lib/extra-games";
import type { PublicGameResult, PublicTiebreak, PublicTiebreakGame } from "./public-view";
import type { LichessStatus } from "./types";

type Side = "home" | "away";

/** A finished game, from `fixture_external_games`. */
export type FinishedGameRow = {
  no: number;
  id: string;
  clock: ExtraClock;
  whiteSide: Side;
  /** Lichess's status word, or `organiser`. */
  endedBy: string;
  /** Null for a draw. */
  winner: Side | null;
  moves: string[];
  whiteMs: number | null;
  blackMs: number | null;
};

/** What the public read loads beside the board's row once the match is past its main game. */
export type ExtraGamesRow = {
  /** `stages.config.extraGames`. */
  setting: unknown;
  homeReady: boolean;
  awayReady: boolean;
  /** In playing order. */
  games: FinishedGameRow[];
  /** The latest event on the ledger that nothing voided and that can decide a match. */
  decidedBy: { type: string; key: string | null } | null;
  /** A result of the main game was taken back: the draw that stands now may be younger than the wait for the extra game. */
  redrawn: boolean;
};

/** The clock of the game the row is on, or null when its stage does not have that game. */
export const clockOfGame = (extra: ExtraGamesRow, gameNo: number): ExtraClock | null => extraGameClock(extraGamesOf({ extraGames: extra.setting }), gameNo);

/** A clock as chess writes it: "5+3". */
export const clockLabel = (c: ExtraClock | null): string => (c === null ? "" : `${c.limit / 60}+${c.increment}`);
const scoreOf = (winner: Side | null, whiteSide: Side | null): string => (winner === null ? "½–½" : winner === (whiteSide ?? "home") ? "1–0" : "0–1");

/** How a finished game ended, in the engine's words: the same reading as the result door's (usecases/external-play/result.ts `dispositionOf`).
 *  A word with no entry has no method: "draw" covers several, and anything else is not the public's. */
const WON_BY: Partial<Record<LichessStatus, BoardgameMethod>> = { mate: "checkmate", resign: "resign", outoftime: "time", timeout: "time" };
const DRAWN_BY: Partial<Record<LichessStatus, BoardgameMethod>> = { stalemate: "stalemate", insufficientMaterialClaim: "insufficient", outoftime: "insufficient" };

function finishedGame(g: FinishedGameRow): PublicTiebreakGame {
  // The organiser's draw of the main game brought the extra games; an extra game they ended has no result of its own.
  const scored = g.no === 1 || g.endedBy !== "organiser";
  const method = (g.winner === null ? DRAWN_BY : WON_BY)[g.endedBy as LichessStatus] ?? null;
  return { no: g.no, clock: clockLabel(g.clock), score: scored ? scoreOf(g.winner, g.whiteSide) : null, method, winner: g.winner };
}

/** The writers' own keys: `resultIdempotencyKey` (result.ts) and `readyForfeitKey` (extra-games.ts) of usecases/external-play, which the public
 *  read must not load. external-play-public-watch.test.ts drives both writers. An event with neither key was entered by a person. */
function decider(fixtureId: string, e: ExtraGamesRow["decidedBy"]): NonNullable<PublicTiebreak["by"]> {
  if (e?.type === "boardgame.tiebreak" && e.key?.startsWith(`extplay:${fixtureId}:`)) return "game";
  if (e?.type === "core.forfeit" && e.key?.startsWith(`extplay:ready:${fixtureId}:`)) return "ready";
  return "organiser";
}

export function publicTiebreakOf(m: {
  fixtureId: string;
  /** The board's row: the game the match is on, its id at Lichess (null: none yet), who is White in it, why it is held. */
  gameNo: number;
  gameId: string | null;
  whiteSide: Side | null;
  needsReason: string | null;
  extra: ExtraGamesRow;
  /** The fixture is out of play. */
  decided: boolean;
  /** The board waits for the organiser, or was closed with no result. */
  stopped: boolean;
  result: PublicGameResult | null;
}): PublicTiebreak {
  const { extra, gameId } = m;
  const state = m.decided ? "decided" : m.stopped ? "organiser" : gameId === null ? "waiting" : "playing";
  const winner = m.decided ? (m.result?.winner ?? null) : null;
  const by = winner === null ? null : decider(m.fixtureId, extra.decidedBy);

  const games = extra.games.map(finishedGame);
  const kept = extra.games.some((g) => g.id === gameId);
  // The game on the row is not in the history while it is played, and not when the server stopped between its result and the copy.
  if (gameId !== null && !kept) {
    const won = by === "game" ? winner : null;
    games.push({ no: m.gameNo, clock: clockLabel(clockOfGame(extra, m.gameNo)), score: won === null ? null : scoreOf(won, m.whiteSide), method: null, winner: won });
  }

  const owed = state === "organiser" && m.needsReason === "tiebreak_owed";
  // Nobody was ready IN TIME: not said of a match whose draw was taken back, since its players may have been told to stop waiting.
  const noneReady = gameId === null && !extra.homeReady && !extra.awayReady && !extra.redrawn;
  const undecided = owed && kept ? "all_drawn" : owed && noneReady ? "none_ready" : null;
  return { state, winner, by, undecided, games };
}
