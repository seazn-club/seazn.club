import "server-only";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { isStoredVoidLine } from "@/lib/bye-line";
import {
  PUBLIC_HOLD,
  type PublicExternalPlay,
  type PublicGameBoard,
  type PublicGameResult,
  type PublicWatch,
  type PublicWatchDoc,
  type PublicWatchLink,
} from "@/server/external-play/public-view";
import { clockOfGame, publicTiebreakOf, type ExtraGamesRow } from "@/server/external-play/public-tiebreak";
import { roundOpenFor } from "@/server/external-play/round-open";
import { whiteSideOfFold } from "@/server/external-play/colours";
import { NEEDS_REASONS, type NeedsReason } from "@/server/external-play/types";
import { isPlayableFixtureStatus } from "./external-play/preflight";
import { fenAfter } from "@/server/external-play/fen";

type PublicBridgeRow = {
  status: PublicExternalPlay["status"];
  challenge_id: string | null;
  white_side: "home" | "away" | null;
  moves_uci: string[];
  move_count: number;
  white_ms: number | null;
  black_ms: number | null;
  last_move_at: Date | null;
};

/** The fixture's own facts the board reads (T16 fix round 1, I1/I4): whether it is still playable, its recorded
 *  result, and the hold's reason (read here, never published — only its public reading is). */
export type PublicFixtureRow = PublicBridgeRow & {
  fixture_id: string;
  /** The game the row is on: 1 the main game. */
  game_no: number;
  /** The match's extra games (public-tiebreak.ts); null while it is on its main game. */
  extra: ExtraGamesRow | null;
  needs_reason: string | null;
  /** When Lichess was read as having ended the game on the row (reconcile.ts, before anything is decided about it). Null while it is played. */
  game_over_at: Date | null;
  fixture_status: string;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  outcome: { kind?: string; winner?: string; method?: string } | null;
  summary: { perSide?: { entrantId?: string; line?: string }[]; detail?: { method?: string } } | null;
  finished_at: Date | null;
};

/** The view-only board from the move ledger (T10 writes it, V454), or null
 *  when no game exists at Lichess yet. The position is the ledger replayed
 *  from the start; a ledger chess.js cannot replay in full shows the plies it
 *  could (the room's reconcile repairs the ledger — a spectator never sees a
 *  last move the board does not show). */
export function watchFromLedger(row: PublicBridgeRow, fixtureClosed = false): PublicWatch | null {
  if (row.challenge_id === null) return null;
  const { fen, replayed, san } = fenAfter(row.moves_uci);
  // Over when the bridge closed, or when the fixture left play another way (I1) — its clocks stop either way.
  const over = row.status === "finished" || fixtureClosed;
  return {
    fen,
    lastMove: replayed > 0 ? row.moves_uci[replayed - 1]! : null,
    turn: replayed % 2 === 0 ? "white" : "black",
    ply: replayed,
    whiteMs: row.white_ms,
    blackMs: row.black_ms,
    asOf: row.last_move_at?.toISOString() ?? null,
    clockRunning: replayed >= 2 && !over && row.white_ms !== null && row.black_ms !== null,
    over,
    whiteSide: row.white_side,
    moves: san,
  };
}

/** A hold's public reading. The column is CHECKed to the vocabulary (V451); a drift is refused loudly rather than
 *  shown as some other hold. */
export function publicHoldOf(reason: string | null): PublicExternalPlay["hold"] {
  if (reason === null) return null;
  if (!(NEEDS_REASONS as readonly string[]).includes(reason)) throw new Error(`publicHoldOf: unknown hold reason ${JSON.stringify(reason)}`);
  return PUBLIC_HOLD[reason as NeedsReason];
}

/** The hold of a board's row, as the public reads it. A seat's problem leaves the game going on, so it is no hold (PUBLIC_HOLD) - except while
 *  the match waits for its next game: then no game goes on, and the board waits for the organiser. */
function rowHoldOf(row: Pick<PublicFixtureRow, "needs_reason" | "game_no" | "challenge_id"> & { status: string | null }): PublicExternalPlay["hold"] {
  if (row.status !== "needs_organiser") return null;
  return publicHoldOf(row.needs_reason) ?? (row.game_no > 1 && row.challenge_id === null ? "confirm" : null);
}

/** Who has White on the board the public sees. A row that waits for the match's next game has that game's colours already, and the board is
 *  still the drawn game's: the other side's. */
function whiteOnBoard(row: Pick<PublicFixtureRow, "white_side" | "game_no" | "challenge_id">): "home" | "away" | null {
  if (row.game_no === 1 || row.challenge_id !== null || row.white_side === null) return row.white_side;
  return row.white_side === "home" ? "away" : "home";
}

/** The fixture's result as the finished board's header states it — from the fixture's engine outcome and its
 *  public summary, White's score first. Null while the fixture has none (or one this header cannot word). An
 *  ABANDONED fixture (I-3: VOID — the engine folds an abandon to no outcome) is No result, with no method or score. */
export function publicResultOf(
  row: Pick<
    PublicFixtureRow,
    "fixture_status" | "outcome" | "summary" | "home_entrant_id" | "away_entrant_id" | "white_side" | "game_no" | "challenge_id" | "finished_at"
  >,
): PublicGameResult | null {
  if (row.fixture_status === "abandoned") {
    return { kind: "no_result", winner: null, method: null, score: "", recordedAt: row.finished_at?.toISOString() ?? null };
  }
  const o = row.outcome;
  if (o === null || typeof o.kind !== "string") return null;
  const sideOf = (entrant: string | undefined): "home" | "away" | null =>
    entrant === undefined ? null : entrant === row.home_entrant_id ? "home" : entrant === row.away_entrant_id ? "away" : null;
  let kind: PublicGameResult["kind"];
  let winner: PublicGameResult["winner"] = null;
  if (o.kind === "win" || o.kind === "award") {
    winner = sideOf(o.winner);
    // A winner who is neither entrant is no result this header can state.
    if (winner === null) return null;
    kind = "win";
  } else if (o.kind === "draw" || o.kind === "tie") kind = "draw";
  // W2b BG-DW-1: a double forfeit folds to a double walkover now (the organiser's No result, both players absent) —
  // still no result to the spectator, as qualification-view.ts reads the two alike.
  else if (o.kind === "no_result" || o.kind === "double_walkover") kind = "no_result";
  else return null;
  const lineOf = (entrant: string | null) => row.summary?.perSide?.find((p) => p.entrantId === entrant)?.line ?? null;
  const whiteFirst = whiteOnBoard(row) === "away" ? [row.away_entrant_id, row.home_entrant_id] : [row.home_entrant_id, row.away_entrant_id];
  const [a, b] = whiteFirst.map(lineOf);
  return {
    kind,
    winner,
    method: row.summary?.detail?.method ?? o.method ?? null,
    score: a !== null && b !== null && a !== undefined && b !== undefined ? `${a}–${b}` : "",
    recordedAt: row.finished_at?.toISOString() ?? null,
  };
}

/** Privileged read of the public-safe bridge snapshot for a fixture (or null):
 *  the status, the view-only board and the match's extra games. Never `last_error`
 *  (operator text), the players' Lichess ids or the draw offer; a game's id at
 *  Lichess is compared and goes no further (public-tiebreak.ts). Runs for
 *  every public fixture page, so a column named here that the table lacks
 *  errors every one of them. One statement; the history and the ledger are
 *  read only for a match past its main game. */
export async function loadPublicExternalPlay(fixtureId: string): Promise<PublicExternalPlay | null> {
  const [row] = await sql<PublicFixtureRow[]>`
    select ep.fixture_id, ep.status, ep.challenge_id, ep.white_side, ep.moves_uci, ep.move_count, ep.white_ms, ep.black_ms,
           ep.last_move_at, ep.needs_reason, ep.game_over_at, ep.game_no, f.status as fixture_status, f.home_entrant_id, f.away_entrant_id,
           f.outcome, v.summary, f.finished_at,
           case when ep.game_no > 1 then jsonb_build_object(
             'setting', (select s.config->'extraGames' from stages s where s.id = f.stage_id),
             'homeReady', ep.home_ready_at is not null,
             'awayReady', ep.away_ready_at is not null,
             'games', coalesce(
               (select jsonb_agg(jsonb_build_object(
                         'no', g.game_no, 'id', g.game_id, 'clock', jsonb_build_object('limit', g.clock_limit_s, 'increment', g.clock_increment_s),
                         'whiteSide', g.white_side, 'endedBy', g.ended_by, 'winner', g.winner_side, 'moves', g.moves_uci,
                         'whiteMs', g.white_ms, 'blackMs', g.black_ms) order by g.game_no)
                  from fixture_external_games g where g.fixture_id = ep.fixture_id), '[]'::jsonb),
             'decidedBy',
               (select jsonb_build_object('type', e.type, 'key', e.idempotency_key) from score_events e
                 where e.fixture_id = ep.fixture_id and e.type in ('boardgame.result', 'boardgame.tiebreak', 'core.forfeit')
                   and not exists (select 1 from score_events u where u.voids_event_id = e.id)
                 order by e.seq desc limit 1),
             'redrawn', exists(
               select 1 from score_events e join score_events u on u.voids_event_id = e.id
                where e.fixture_id = ep.fixture_id and e.type = 'boardgame.result')
           ) end as extra
      from fixture_external_play ep
      join fixtures f on f.id = ep.fixture_id
      left join public_fixtures_v v on v.id = ep.fixture_id
     where ep.fixture_id = ${fixtureId}`;
  return row ? publicPlayOf(row) : null;
}

/** The public reading of a bridge row under its fixture. The FIXTURE decides first (I1):
 *  - settled (decided, finalized, abandoned, forfeited, cancelled — the pad, a settle, a withdrawal, a cancel):
 *    over for the spectators even before the sweep closes its bridge, with no hold shown under it;
 *  - awaiting the organiser's decision (`needs_decision`, W2a: a level result in a bracket — played, not
 *    finished): the game is over and the board kept, and the hold is the fixture's — a draw's winner to be
 *    decided, any other level result to be confirmed — whatever the bridge reads;
 *  - open (scheduled, in_play): the bridge's own hold, if any. */
export function publicPlayOf(row: PublicFixtureRow): PublicExternalPlay {
  const open = isPlayableFixtureStatus(row.fixture_status);
  const awaitingDecision = row.fixture_status === "needs_decision";
  const decided = !open && !awaitingDecision;
  const level = row.outcome?.kind === "draw" || row.outcome?.kind === "tie";
  const hold: PublicExternalPlay["hold"] = decided ? null : awaitingDecision ? (level ? "tiebreak" : "confirm") : rowHoldOf(row);
  const result = publicResultOf(row);
  return {
    status: row.status,
    gameNo: row.game_no,
    // Over, though its fixture is open: a game Lichess ended, whatever the organiser has still to say about it, and the organiser's own draw
    // that waits for its winner. No clock runs on under the hold.
    watch: boardOf(row, !open || hold === "tiebreak" || row.game_over_at !== null),
    decided,
    hold,
    result,
    tiebreak:
      row.extra === null
        ? null
        : publicTiebreakOf({
            fixtureId: row.fixture_id,
            gameNo: row.game_no,
            gameId: row.challenge_id,
            whiteSide: row.white_side,
            needsReason: row.needs_reason,
            extra: row.extra,
            decided,
            stopped: hold !== null || row.status === "finished",
            result,
          }),
  };
}

/** The board on screen: the row's game, or - while the match has no game on, before its next one or after its last - the last one played. */
function boardOf(row: PublicFixtureRow, over: boolean): PublicGameBoard | null {
  const current = watchFromLedger(row, over);
  if (current !== null) {
    // An extra game nobody has moved in: both clocks at the time THIS game starts with, which is not the division's.
    const start = row.extra !== null && current.ply === 0 ? clockOfGame(row.extra, row.game_no) : null;
    const ms = start === null ? null : start.limit * 1000;
    return { ...current, whiteMs: current.whiteMs ?? ms, blackMs: current.blackMs ?? ms, gameNo: row.game_no };
  }
  const last = row.extra?.games.at(-1);
  if (last === undefined) return null;
  const drawn = watchFromLedger({
    status: "finished", challenge_id: last.id, white_side: last.whiteSide, moves_uci: last.moves, move_count: last.moves.length,
    white_ms: last.whiteMs, black_ms: last.blackMs, last_move_at: null,
  });
  return drawn === null ? null : { ...drawn, gameNo: last.no };
}

/** A fixture row as the division Fixtures list reads it: the bridge's columns are null with no bridge row. */
export type WatchLinkRow = Omit<PublicFixtureRow, "status" | "moves_uci" | "white_ms" | "black_ms" | "last_move_at" | "game_over_at" | "fixture_id" | "extra"> & {
  status: PublicExternalPlay["status"] | null;
  round_opened: boolean;
};

/** The Fixtures list's link for one online board (I4), or null when there is nothing to watch — a bye, a no-show,
 *  a game not begun; the row says the rest. Before the round opens: "Round not opened yet" (D12). From the open
 *  until the first move, a board a game can still start on is "Starting" (T17 owner change, 2026-10-13). A game being
 *  played — a held seat whose game goes on (a revoked token) included — is "Watch live". A game over — the fixture
 *  out of play, the bridge closed, or a knockout draw held for its winner — is its final position, with the score.
 *  A board held for the organiser mid-question offers nothing: the fixture page says why.
 *
 *  A match on its extra games is being played from the drawn game to its winner: while it waits for the next game, and
 *  before that game's first move, it is "Watch live" too, and it always has a board to show (the game before). */
export function watchLinkOf(row: WatchLinkRow): PublicWatchLink | null {
  const open = isPlayableFixtureStatus(row.fixture_status);
  if (open && !row.round_opened) return { kind: "not_opened" };
  const onExtraGames = row.game_no > 1;
  const hasGame = onExtraGames || (row.status !== null && row.challenge_id !== null && row.move_count > 0);
  const hold = rowHoldOf(row);
  if (!hasGame) {
    // Starting: the watch panel's "not started" — the round open, no move on file — for a fixture still to be played
    // (an in-play one reads Live on its own row), both players paired (a bye has no game to start), no hold the
    // organiser owes an answer to, and the bridge not closed (a game that ended with no move is not starting).
    const starting =
      row.fixture_status === "scheduled" &&
      row.home_entrant_id !== null &&
      row.away_entrant_id !== null &&
      row.status !== "finished" &&
      hold === null;
    return starting ? { kind: "starting" } : null;
  }
  if (!open || row.status === "finished" || hold === "tiebreak") {
    return { kind: "final", score: publicResultOf(row)?.score ?? "", noResult: row.fixture_status === "abandoned" };
  }
  if ((onExtraGames || row.status === "live" || row.status === "needs_organiser") && hold === null) return { kind: "live" };
  return null;
}

/** Every online board's link on the division Fixtures list, in ONE read (a public read: `public_fixtures_v` decides
 *  which fixtures exist). Keyed by fixture id; a board with nothing to offer is absent. The caller asks only for a
 *  division that plays online. Never a challenge id, a Lichess id or a hold reason — only the link's kind and score.
 *
 *  V4 (T17 fix round 4): the same read also carries, for each board still to be played (scheduled, in play) whose
 *  round is open, the moment it opened — the stamp the fixture page's "Round opened HH:MM" line prints — for the
 *  rail of a board with no scheduled time. */
export async function loadDivisionWatch(
  divisionId: string,
): Promise<{ links: Record<string, PublicWatchLink>; roundOpenedAt: Record<string, string> }> {
  const rows = await watchLinkRows({ divisionId });
  const links: Record<string, PublicWatchLink> = {};
  const roundOpenedAt: Record<string, string> = {};
  for (const r of rows) {
    const l = watchLinkOf(r);
    if (l !== null) links[r.fixture_id] = l;
    if (r.round_opened_at !== null && isPlayableFixtureStatus(r.fixture_status)) roundOpenedAt[r.fixture_id] = r.round_opened_at.toISOString();
  }
  return { links, roundOpenedAt };
}

/** R3 (T16 fix round 1): is an online game being played on this board? Exactly when the Fixtures list offers "Watch
 *  live" for it (`watchLinkOf`), so the list and the match centre's header never disagree. Nothing marks a fixture in
 *  play for a Lichess game (its result is written when the game ends), so the header asks this instead. A fixture with
 *  no bridge row is not. */
export async function loadOnlineGameInPlay(fixtureId: string): Promise<boolean> {
  return (await loadOnlineHeader(fixtureId)).onlineGameInPlay;
}

/** The match centre header's two online inputs for one board, read off the Fixtures list's link for it — so the list
 *  and the header never disagree: "Watch live" is R3's live fold, "Starting" (T17 owner change, 2026-10-13) the
 *  starting chip. One link kind, so at most one is true. */
export function onlineHeaderOf(link: PublicWatchLink | null): { onlineGameInPlay: boolean; onlineGameStarting: boolean } {
  return { onlineGameInPlay: link?.kind === "live", onlineGameStarting: link?.kind === "starting" };
}

/** `onlineHeaderOf` for a fixture, in one read, and whether its drawn knockout waits for the organiser: the list has the board's last
 *  position for that one, as for a match that is over. A fixture with no row in the public view is none of them. */
export async function loadOnlineHeader(
  fixtureId: string,
): Promise<{ onlineGameInPlay: boolean; onlineGameStarting: boolean; onlineTiebreakOwed: boolean }> {
  const [row] = await watchLinkRows({ fixtureId });
  if (row === undefined) return { ...onlineHeaderOf(null), onlineTiebreakOwed: false };
  return { ...onlineHeaderOf(watchLinkOf(row)), onlineTiebreakOwed: rowHoldOf(row) === "tiebreak" };
}

/** The rows `watchLinkOf` reads — a public read: `public_fixtures_v` decides which fixtures exist. ONE query for the
 *  Fixtures list (a division) and the match centre (a fixture), so the two read the same columns the same way. */
function watchLinkRows(of: { divisionId: string } | { fixtureId: string }) {
  return sql<(WatchLinkRow & { fixture_id: string; round_opened_at: Date | null })[]>`
    select v.id as fixture_id, f.status as fixture_status, f.home_entrant_id, f.away_entrant_id, f.outcome, v.summary,
           f.finished_at, ep.status, ep.challenge_id, ep.white_side, coalesce(ep.move_count, 0)::int as move_count,
           ep.needs_reason, coalesce(ep.game_no, 1)::int as game_no,
           exists(select 1 from stage_round_opens o where o.stage_id = f.stage_id and o.round_no = f.round_no) as round_opened,
           (select o.opened_at from stage_round_opens o where o.stage_id = f.stage_id and o.round_no = f.round_no) as round_opened_at
      from public_fixtures_v v
      join fixtures f on f.id = v.id
      left join fixture_external_play ep on ep.fixture_id = v.id
     where ${"divisionId" in of ? sql`v.division_id = ${of.divisionId}` : sql`v.id = ${of.fixtureId}`}`;
}

/** When this fixture's round was opened (D12), as the stamp says, or null. */
export async function loadPublicRoundOpenedAt(fixtureId: string): Promise<string | null> {
  return (await roundOpenFor(sql, fixtureId))?.roundOpenedAt.toISOString() ?? null;
}

/** Option B (owner ruling 2026-10-13): which entrant plays White as the pairing stands, for the start position the
 *  public page draws from the round's open — before a game, and its own `white_side`, exist. The same fold the game's
 *  creation reads (`whiteSideOf`); no fold yet reads home, as it does there. */
export async function loadPublicPairedWhiteSide(fixtureId: string): Promise<"home" | "away"> {
  const [row] = await sql<{ state: unknown }[]>`select state from match_states where fixture_id = ${fixtureId}`;
  return whiteSideOfFold(row?.state ?? null);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The watch island's poll: the public page's own board facts for a fixture
 *  the public can see (`public_fixtures_v` — a public or unlisted
 *  competition), 404 for any other. Uncached here: one keyed read per call,
 *  and the route's short public window collapses a crowd at the edge. */
export async function publicFixtureBoard(fixtureId: string): Promise<PublicWatchDoc> {
  if (!UUID.test(fixtureId)) throw new HttpError(404, "fixture not found");
  const [visible] = await sql<{ id: string; status: string; outcome: unknown; home_entrant_id: string | null; away_entrant_id: string | null }[]>`
    select id, status, outcome, home_entrant_id, away_entrant_id from public_fixtures_v where id = ${fixtureId}`;
  // W6 T14c (re-review N1): a stored void line has no public match, so it answers as an unknown id does (the page and `publicFixture` already do).
  if (!visible || isStoredVoidLine(visible)) throw new HttpError(404, "fixture not found");
  const [externalPlay, roundOpenedAt] = await Promise.all([loadPublicExternalPlay(fixtureId), loadPublicRoundOpenedAt(fixtureId)]);
  return { roundOpened: roundOpenedAt !== null, roundOpenedAt, externalPlay };
}
