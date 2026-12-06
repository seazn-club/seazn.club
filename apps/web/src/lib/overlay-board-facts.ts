// Per-sport overlay group 3 H2 + H3 (R18) — the chess (`boardgame`) facts and the carrom facts the engine states and the overlay wire
// already carries, each read through ONE pure helper, and the static time-control label's text (R47, C8).
//
// A design never reads `summary.detail` itself: `detail` is typed `unknown` on the wire, so every design would re-test its shape
// (and each would test it differently). Everything here is DEFENSIVE — an unknown shape reads as null, never a throw, because
// this runs on air.
//
// SERVER-FREE, ON PURPOSE (R50, review m8). Designs import it, so it must never reach the time-control catalogue
// (`server/external-play/time-controls`, which imports `@/lib/errors`): the catalogue's answer, the control's KEY, is computed
// on the server and rides the wire as `chess.controlKey`. `components/overlay/designs/__tests__/import-boundary.test.ts`
// scans this file by name, one level below every design.
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { OverlayMsg } from "@/lib/overlay-model";
import { TIEBREAK_RUNG_IDS } from "@/lib/scoring-vocab";

/** The rung ids the engine declares (`TIEBREAK_RUNGS`; the app's typed copy `satisfies` it, so a new rung is a compile error). */
type TiebreakRung = (typeof TIEBREAK_RUNG_IDS)[number];

export interface ChessFacts {
  /** The colour of the HOME side: "W" or "B"; null when colours are off or the detail names none. */
  colourOfHome: "W" | "B" | null;
  /** The board number of the pairing card; null until a card names one. */
  board: number | null;
  /** How the classical game ended, as the engine recorded it (a `BoardgameMethod`); null before a result. */
  method: string | null;
  /** The tie-break the engine opened for a drawn bracket game: `{ rung: null, score: null }` while it is pending; null when the
   *  game never went to one. */
  tiebreak: { rung: TiebreakRung | null; score: string | null } | null;
  /** True once a tie-break DECIDED the game: its rung is recorded AND the outcome is the win the engine names for it
   *  (`tiebreak_<rung>`). A pending tie-break, a withdrawal over it and a plain result are all false. */
  tiebreakDecided: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const RUNGS: readonly string[] = TIEBREAK_RUNG_IDS;

/**
 * The chess facts of a wire frame: `summary.detail` (the engine's own, with its person ids already stripped, R38) and the
 * outcome row. Total: a null summary, a detail that is not an object, a field of the wrong type — each reads as null.
 */
export function chessFactsOf(summary: OverlayLiveData["summary"], outcome: OverlayLiveData["outcome"]): ChessFacts {
  const detail = summary?.detail;
  if (!isRecord(detail)) return { colourOfHome: null, board: null, method: null, tiebreak: null, tiebreakDecided: false };
  const colour = detail.colorOfHome;
  const board = detail.board;
  const method = detail.method;
  let tiebreak: ChessFacts["tiebreak"] = null;
  if (isRecord(detail.tiebreak)) {
    const { rung, score } = detail.tiebreak;
    tiebreak = {
      rung: typeof rung === "string" && RUNGS.includes(rung) ? (rung as TiebreakRung) : null,
      score: typeof score === "string" && score !== "" ? score : null,
    };
  }
  return {
    colourOfHome: colour === "W" || colour === "B" ? colour : null,
    board: typeof board === "number" && Number.isInteger(board) && board > 0 ? board : null,
    method: typeof method === "string" && method !== "" ? method : null,
    tiebreak,
    tiebreakDecided:
      tiebreak?.rung != null && outcome?.kind === "win" && outcome.method === `tiebreak_${tiebreak.rung}`,
  };
}

/** Minutes as the label writes them: whole minutes bare ("90"), a fraction kept to two places ("1.5"), never rounded away. */
const minutesText = (seconds: number): string => `${Number((seconds / 60).toFixed(2))}`;

/**
 * The static time-control label's text (R47, C8) — a LABEL, never a clock (R41): the catalogue key the server named
 * (`chess.controlKey`, "10+5"), else `{min}+{inc}` from the stored seconds, a delay through its own dictionary key. Null with no
 * control (a division that configured no clock) and for a control that is not a time (a non-finite or negative base).
 */
export function timeControlText(chess: OverlayLiveData["chess"], msg: OverlayMsg): string | null {
  if (chess === null || chess === undefined) return null;
  if (typeof chess.controlKey === "string" && chess.controlKey !== "") return chess.controlKey;
  const control = chess.control;
  if (control === null || control === undefined) return null;
  const { base, increment, delay } = control;
  if (!Number.isFinite(base) || base < 0) return null;
  const inc = typeof increment === "number" && Number.isFinite(increment) && increment > 0 ? increment : 0;
  if (typeof delay === "number" && Number.isFinite(delay) && delay > 0) {
    return msg("overlay.chess.delay", { control: inc > 0 ? `${minutesText(base)}+${inc}` : minutesText(base), delay });
  }
  return `${minutesText(base)}+${inc}`;
}

/**
 * The words the chess design (H8) draws for the engine's CLOSED lists — each a literal, never templated (the dictionary gate would
 * excuse a whole prefix from the orphan check): the cfg's `variant` enum, the tie-break `TIEBREAK_RUNGS`, and the tie-break's own word.
 * Created with the rules that share their dictionary section (H5); the test holds each table against the engine's own list, so a variant
 * or rung the engine grows is a missing key here, never an English word on a French broadcast. A method's word is `CHESS_METHOD_KEYS`
 * (`lib/overlay-moments.ts`), the slab's.
 */
export const CHESS_VARIANT_KEYS: Readonly<Record<string, string>> = {
  classical: "overlay.chess.variant.classical",
  rapid: "overlay.chess.variant.rapid",
  blitz: "overlay.chess.variant.blitz",
};
export const CHESS_RUNG_KEYS: Readonly<Record<string, string>> = {
  rapid: "overlay.chess.rung.rapid",
  blitz: "overlay.chess.rung.blitz",
  armageddon: "overlay.chess.rung.armageddon",
};
export const CHESS_TIEBREAK_KEY = "overlay.chess.tiebreak";

// ---------------------------------------------------------------------------------------------------------------------------
// Carrom (group 3 H3, R18, C11, K10). The engine's `summary().detail` — entrant ids, person ids already stripped (R38) — read once
// instead of in every design.
// ---------------------------------------------------------------------------------------------------------------------------

export interface CarromFacts {
  /** The FINISHED games, ledger order: each game's points (home, away) and who won it (0 home, 1 away, "draw" for a drawn game under
   *  `tieBoard: "draw"`; null only for a winner the detail names that is neither side). */
  games: { home: number; away: number; winner: 0 | 1 | "draw" | null }[];
  /** The open game's points; null once the match is decided or abandoned (and when there is no open game to read). */
  live: { home: number; away: number } | null;
  /** The game the header names: the open game, else the last one played. 1-based; 1 when the detail names none. */
  game: number;
  /** The board the header names: the open game's boards banked + 1 while a game is open (the board being played), else the boards
   *  the last game banked. */
  board: number;
  /** True when the open game's board number is past the cap (`carrom.maxBoards`): the Law 56b sudden-death board. Needs the wire's
   *  `carrom` block; false without it. */
  extraBoard: boolean;
  /** Who breaks the board being played (`detail.breaker`, live only); null otherwise. */
  breaker: 0 | 1 | null;
  /** Boards whose queen COUNTED (`queenScored`, which the cap and Law 53 decide), per side, over the whole match. */
  queens: [number, number];
}

const EMPTY_CARROM: CarromFacts = { games: [], live: null, game: 1, board: 1, extraBoard: false, breaker: null, queens: [0, 0] };

const finiteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * The carrom facts of a wire frame: `summary.detail` (the engine's own, R38-stripped), `summary.perSide` (the two entrant ids, home
 * first — how a winner in the detail becomes a side), the wire's outcome and its `carrom` block (the board cap). Total, like
 * `chessFactsOf`: a null summary, a detail that is not an object, a game or board of the wrong shape each read as nothing — never a
 * throw, because this runs on air.
 */
export function carromFactsOf(
  summary: OverlayLiveData["summary"],
  live: Pick<OverlayLiveData, "carrom" | "outcome">,
): CarromFacts {
  const detail = summary?.detail;
  if (!isRecord(detail) || !Array.isArray(detail.games)) return EMPTY_CARROM;
  const perSide = summary?.perSide;
  const sideIds: [string | null, string | null] = [
    Array.isArray(perSide) && typeof perSide[0]?.entrantId === "string" ? perSide[0].entrantId : null,
    Array.isArray(perSide) && typeof perSide[1]?.entrantId === "string" ? perSide[1].entrantId : null,
  ];
  const sideOf = (id: unknown): 0 | 1 | null => (id !== null && id === sideIds[0] ? 0 : id !== null && id === sideIds[1] ? 1 : null);

  const games: { score: { home: number; away: number }; winner: unknown; boards: unknown[] }[] = [];
  for (const g of detail.games) {
    if (!isRecord(g) || !Array.isArray(g.boards) || !isRecord(g.score)) return EMPTY_CARROM;
    const { home, away } = g.score;
    if (!finiteNumber(home) || !finiteNumber(away)) return EMPTY_CARROM;
    games.push({ score: { home, away }, winner: g.winner, boards: g.boards });
  }

  const finished = games
    .filter((g) => g.winner !== null && g.winner !== undefined)
    .map((g) => ({ home: g.score.home, away: g.score.away, winner: g.winner === "draw" ? ("draw" as const) : sideOf(g.winner) }));

  // "Decided" is the wire's own outcome row, or an abandonment the engine's detail states (an abandoned match records no outcome).
  const over = live.outcome !== null && live.outcome !== undefined ? true : detail.abandoned === true;
  const open = over ? undefined : games.find((g) => g.winner === null || g.winner === undefined);
  const shown = open ?? games[games.length - 1];
  const liveScore = open === undefined ? null : { home: open.score.home, away: open.score.away };
  const board = shown === undefined ? 1 : open === undefined ? shown.boards.length : shown.boards.length + 1;
  const maxBoards = live.carrom?.maxBoards;

  const queens: [number, number] = [0, 0];
  for (const g of games) {
    for (const b of g.boards) {
      if (!isRecord(b) || b.queenScored !== true) continue;
      const side = sideOf(b.queenTo);
      if (side !== null) queens[side]++;
    }
  }

  return {
    games: finished,
    live: liveScore,
    game: shown === undefined ? 1 : games.indexOf(shown) + 1,
    board,
    extraBoard: open !== undefined && finiteNumber(maxBoards) && board > maxBoards,
    breaker: open === undefined ? null : sideOf(detail.breaker),
    queens,
  };
}
