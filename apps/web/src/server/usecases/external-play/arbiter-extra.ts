import "server-only";
// The extra games of a drawn online knockout, as the organiser's pages read them (arbiter.ts composes them into its boards, queue.ts into its
// rows): what the board shows of them, the clock of the game on it, and which game a flag is about.
//
// A board on its main game has nothing here, and costs nothing: `matchGamesOf` reads the history once, for the boards above game 1 only, and
// `extraOwedAmong` why the held ones of them wait.
import { sql } from "@/lib/db";
import type { ArbiterFlag, BoardExtra, ExtraOwed } from "@/lib/arbiter-view";
import { clockLabel, extraGameClock, extraGameClocks, extraGamesOf } from "@/lib/extra-games";
import { noneReadyDetail, undecidedOf } from "@/server/external-play/match-decision";
import { cameraMatchWindow, gameWindowsOf, type FinishedGame, type MatchTimes, type MatchWindow } from "@/server/external-play/video/match-window";
import type { Side } from "./guard";

/** The columns of a board's row these reads use. */
export type ExtraGamesRow = {
  fixtureId: string;
  /** Null with no row. */
  gameNo: number | null;
  challengeId: string | null;
  bridgeStatus: string | null;
  needsReason: string | null;
  whiteSide: Side | null;
  readyBy: Date | null;
  homeReadyAt: Date | null;
  awayReadyAt: Date | null;
  gameOverAt: Date | null;
  stageConfig: unknown;
};

/** A match that went on with extra games. */
export type MatchGames = {
  /** The time each player starts the current game with. */
  limitMs: number;
  extra: BoardExtra;
  /** The games in the history, for `judgedGameOf`. */
  finished: (FinishedGame & { no: number })[];
};

type KeptGame = {
  fixtureId: string;
  no: number;
  gameId: string;
  limit: number;
  increment: number;
  whiteSide: Side;
  endedBy: string;
  winner: Side | null;
  startedAt: Date | null;
  endedAt: Date;
};

export const DRAWN = "½–½";

export const onExtraGame = (r: { gameNo: number | null }): boolean => r.gameNo !== null && r.gameNo > 1;

/** The matches among `rows` that are on an extra game, by fixture. */
export async function matchGamesOf(rows: readonly ExtraGamesRow[]): Promise<ReadonlyMap<string, MatchGames>> {
  const listed = rows.filter(onExtraGame);
  if (listed.length === 0) return new Map();
  const owed = await extraOwedAmong(listed);
  const kept = await sql<KeptGame[]>`
    select fixture_id as "fixtureId", game_no as no, game_id as "gameId", clock_limit_s as limit, clock_increment_s as increment,
           white_side as "whiteSide", ended_by as "endedBy", winner_side as winner, started_at as "startedAt", ended_at as "endedAt"
      from fixture_external_games where fixture_id in ${sql(listed.map((r) => r.fixtureId))}
     order by game_no`;
  return new Map(listed.map((r) => [r.fixtureId, matchGames(r, kept.filter((g) => g.fixtureId === r.fixtureId), owed.get(r.fixtureId) ?? null)]));
}

function matchGames(r: ExtraGamesRow, kept: KeptGame[], owed: ExtraOwed | null): MatchGames {
  const gameNo = r.gameNo!;
  const games: BoardExtra["games"] = kept.map((g) => ({ no: g.no, clock: clockLabel(g), whiteSide: g.whiteSide, score: scoreOf(g) }));
  // Null for a game the setting does not have: a broken row (guard.ts `currentClock` logs it), whose game has no clock to list.
  const clock = extraGameClock(extraGamesOf(r.stageConfig), gameNo);
  // A game that is won, or that ends the extra games, stays on the row AND is in the history (extra-games.ts).
  if (clock !== null && r.whiteSide !== null && !kept.some((g) => g.no === gameNo)) {
    games.push({ no: gameNo, clock: clockLabel(clock), whiteSide: r.whiteSide, score: null });
  }
  return {
    limitMs: (clock?.limit ?? 0) * 1_000,
    extra: {
      gameNo,
      of: extraGameClocks(extraGamesOf(r.stageConfig)).length,
      readyBy: r.readyBy?.toISOString() ?? null,
      homeReady: r.homeReadyAt !== null,
      awayReady: r.awayReadyAt !== null,
      owed,
      running: extraGameRuns(r),
      games,
    },
    finished: kept,
  };
}

/** White first. A main game the organiser ended was recorded as the draw that brought the extra games; an extra game they ended has no result. */
function scoreOf(g: KeptGame): string | null {
  if (g.winner !== null) return g.winner === g.whiteSide ? "1–0" : "0–1";
  return g.no > 1 && g.endedBy === "organiser" ? null : DRAWN;
}

/** Why each board among `rows` that is held on an extra game waits for a winner, by fixture; a board held for another reason, or not held, is
 *  not in it. One nobody was ready on stays in it once the match is decided: its last game never was. The players' page and the public one read
 *  the same rule (match-decision.ts `undecidedOf`). One query, for the boards that can have such a reason only. */
export async function extraOwedAmong(
  rows: readonly Pick<ExtraGamesRow, "fixtureId" | "gameNo" | "challengeId" | "bridgeStatus" | "needsReason" | "homeReadyAt" | "awayReadyAt">[],
): Promise<ReadonlyMap<string, ExtraOwed>> {
  const over = (r: (typeof rows)[number]) => r.bridgeStatus === "finished";
  const asked = rows.filter((r) => onExtraGame(r) && (over(r) ? r.challengeId === null : r.bridgeStatus === "needs_organiser" && r.needsReason === "tiebreak_owed"));
  if (asked.length === 0) return new Map();
  const facts = await sql<{ fixtureId: string; lastError: string | null; gameKept: boolean; redrawn: boolean }[]>`
    select ep.fixture_id as "fixtureId", ep.last_error as "lastError",
           exists(select 1 from fixture_external_games g where g.fixture_id = ep.fixture_id and g.game_id = ep.challenge_id) as "gameKept",
           exists(select 1 from score_events e join score_events u on u.voids_event_id = e.id
                   where e.fixture_id = ep.fixture_id and e.type = 'boardgame.result') as redrawn
      from fixture_external_play ep where ep.fixture_id in ${sql(asked.map((r) => r.fixtureId))}`;
  const factsOf = new Map(facts.map((f) => [f.fixtureId, f]));
  return new Map(
    asked.flatMap((r): [string, ExtraOwed][] => {
      const f = factsOf.get(r.fixtureId);
      if (f === undefined || (over(r) && f.lastError !== noneReadyDetail(r.gameNo!))) return [];
      const why = undecidedOf({ ...f, needsReason: "tiebreak_owed", gameId: r.challengeId, homeReady: r.homeReadyAt !== null, awayReady: r.awayReadyAt !== null });
      return why === null ? [] : [[r.fixtureId, why]];
    }),
  );
}

/** For a match still to be decided: its extra game was made and nobody has seen it over, so it may still be played, held or not, and the
 *  organiser's pick ends it (end-game.ts `stopExtraGame`). */
export const extraGameRuns = (r: Pick<ExtraGamesRow, "gameNo" | "challengeId" | "needsReason" | "gameOverAt">): boolean =>
  onExtraGame(r) && r.challengeId !== null && r.gameOverAt === null && r.needsReason !== "tiebreak_owed";

/** For a match still to be decided: a Draw by the organiser starts its first extra game, because the row holds its main game, made at Lichess,
 *  in a stage that plays extra games (resolve.ts `afterOrganisersDraw`). */
export const drawGoesOn = (r: Pick<ExtraGamesRow, "gameNo" | "challengeId" | "bridgeStatus" | "needsReason" | "stageConfig">): boolean =>
  r.challengeId !== null && !winnerOnly(r) && extraGameClocks(extraGamesOf(r.stageConfig)).length > 0;

/** The settle takes one of the two names and nothing else: the tie-break is owed, or the match is on an extra game. */
export const winnerOnly = (r: { gameNo: number | null; bridgeStatus: string | null; needsReason: string | null }): boolean =>
  onExtraGame(r) || (r.bridgeStatus === "needs_organiser" && r.needsReason === "tiebreak_owed");

/** The game a flag is about: its number (null in a match of one game, or when the flag cannot be placed), its first move, and the time its
 *  player's camera was judged over. */
export type JudgedGame = { no: number | null; startedAt: Date | null; window: MatchWindow };

/** `row` carries the board's current game and the room of the flag's own player. In a match of several games the sweep judges each on its own and
 *  writes the times it found into the note, so the note's first time says which game; moves made outside Seazn are found while their game is on
 *  the row, so the flag's own time does. A camera note with no time in it (many stamps, all of no length) belongs to no game we can name. */
export function judgedGameOf(
  flag: { kind: ArbiterFlag["kind"] | string; note: string | null; openedAt: Date },
  row: MatchTimes & { challengeId: string | null; gameNo: number | null },
  match: MatchGames | undefined,
): JudgedGame {
  if (match === undefined) return { no: null, startedAt: row.startedAt, window: cameraMatchWindow(row) };
  const games = gameWindowsOf({ ...row, gameId: row.challengeId }, match.finished);
  const at = firstTimeIn(flag.note);
  const game =
    flag.kind === "out_of_band_play"
      ? games.filter((g) => g.startedAt <= flag.openedAt).at(-1)
      : at === null
        ? undefined
        : games.find(({ window: w }) => w.kind === "window" && w.from.getTime() <= at && at <= w.to.getTime());
  if (game === undefined) return { no: null, startedAt: null, window: { kind: "no_match" } };
  return { no: match.finished.find((g) => g.gameId === game.gameId)?.no ?? row.gameNo, startedAt: game.startedAt, window: game.window };
}

function firstTimeIn(note: string | null): number | null {
  const found = note === null ? null : /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/.exec(note);
  return found === null ? null : Date.parse(found[0]);
}
