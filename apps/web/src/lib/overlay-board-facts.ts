// Per-sport overlay group 3 H2 (R18) — the chess (`boardgame`) facts the engine states and the overlay wire already carries,
// read through ONE pure helper, and the static time-control label's text (R47, C8).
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
