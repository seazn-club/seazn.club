// Per-sport overlay group 3 H11 - the "other" design's match-screen DATA (chess = `boardgame`, carrom, generic), decided in one place from the frame. Pure: no React, no clock, no
// measurement. The components in `scenes.tsx` only draw what this says.
//
// EVERY FACT IS READ OFF THE WIRE THE PAGE ALREADY HOLDS - nothing here counts, adds or types a number the engine states:
//   - the figure beside a side is `model.sides[i].big` (the kernel's own `perSide` line: chess's "1" / "0" / "½", carrom's games WON, generic's recorded score; a win_loss
//     fixture's letter is no figure, so its card is the model's own sentence alone);
//   - chess's METHOD, WHITE and CONTROL are `chessFactsOf` (`detail.method`, `detail.colorOfHome`) and the time control's LABEL (`chessModeOf`, never a clock);
//   - carrom's cells are `carromFactsOf` (`detail.games`, the queens the engine COUNTED), one per finished game;
//   - a sentence about HOW the match was decided is the model's own (`model.result`, `model.resultShort`: the page's `decidedOutcomeTemplates` in the org's language) - this design
//     types no sentence;
//   - names: a person or pair by R22 / R37 (`sideName`), a team in full; the codes are `OverlaySide.short` (R49 / R51).
import { forfeitTag, NO_LEDGER } from "@/lib/forfeit-tag";
import { carromFactsOf, chessFactsOf } from "@/lib/overlay-board-facts";
import type { OverlaySide } from "@/lib/overlay-model";
import { CHESS_METHOD_KEYS } from "@/lib/overlay-moments";
import { bugLabelsOf, sideName } from "../shared/names";
import type { OverlayFrame } from "../types";
import { chessModeOf, joined } from "./chess/header";

/** The glyph for "the engine states no figure": the en dash the box's rows use. */
export const NO_FIGURE = "–";
const MODEL_DASH = "—";
/** What a score is: whole or decimal digits, or chess's half point. A letter ("W", "N/R") is a result word, never a score. */
const FIGURE = /^(?:\d+(?:[.,]\d+)?|½)$/;
const SCORE_JOINER = "–";

/** A side's figure as a card draws it: the engine's own line (the sub beside it, carrom's open game "(14)"); the engine stating none reads as the dash. */
export function figureOf(side: OverlaySide): string {
  const line = side.sub === undefined ? side.big : `${side.big} ${side.sub}`;
  return line === "" || line === MODEL_DASH ? NO_FIGURE : line;
}

/** The pill: the lead word (RESULT) first, then the competition and the stage the page passed in, as the signed mock draws it ("RESULT · HARBOUR CARROM CUP · SEMI-FINAL"). "" with nothing. */
export function pillOf(frame: OverlayFrame, lead?: string): string {
  const meta = frame.model.slateMeta;
  return [lead, meta?.competition, meta?.stage].filter((p): p is string => p !== undefined && p.trim() !== "").join(" · ");
}

/** The sport's own fact, drawn at the right of the header: chess BOARD {n} · {mode}, carrom BEST OF {n} · FIRST TO {m}; generic has none. Null when the sport states none yet. */
export function factOf(frame: OverlayFrame): string | null {
  const { sportKey, live, msg } = frame;
  if (sportKey === "boardgame") {
    const board = chessFactsOf(live.summary, live.outcome).board;
    const text = joined([board === null ? null : msg("overlay.moment.board", { n: board }), chessModeOf(frame)]);
    return text === "" ? null : text;
  }
  if (sportKey === "carrom") {
    const cfg = live.carrom;
    return cfg === undefined || cfg === null ? null : msg("overlay.carrom.format", { bestOf: cfg.bestOf, gameTo: cfg.gameTo });
  }
  return null;
}

/** One fact below the headline: its id, its label and its value. `accent` draws the value in the live colour. */
export interface FactCell {
  id: string;
  label: string;
  value: string;
  accent?: true;
}

/** The facts of a DECIDED match: chess METHOD, WHITE, CONTROL (each only when the engine or the page states it); carrom one cell per finished game, then QUEENS when one counted. */
export function cellsOf(frame: OverlayFrame): FactCell[] {
  const { sportKey, live, model, msg } = frame;
  if (sportKey === "boardgame") {
    const facts = chessFactsOf(live.summary, live.outcome);
    const out: FactCell[] = [];
    if (facts.method !== null && Object.hasOwn(CHESS_METHOD_KEYS, facts.method)) out.push({ id: "method", label: msg("overlay.result.method"), value: msg(CHESS_METHOD_KEYS[facts.method]!), accent: true });
    if (facts.colourOfHome !== null) out.push({ id: "white", label: msg("overlay.result.white"), value: sideName(model.sides[facts.colourOfHome === "W" ? 0 : 1]) });
    const mode = chessModeOf(frame);
    if (mode !== null) out.push({ id: "control", label: msg("overlay.result.control"), value: mode });
    return out;
  }
  if (sportKey === "carrom") {
    const facts = carromFactsOf(live.summary, live);
    const out: FactCell[] = facts.games.map((g, i) => ({ id: `game:${i + 1}`, label: msg("overlay.header.game", { n: i + 1 }), value: `${g.home} ${SCORE_JOINER} ${g.away}` }));
    if (facts.queens[0] + facts.queens[1] > 0) out.push({ id: "queens", label: msg("overlay.result.queens"), value: `${facts.queens[0]} ${SCORE_JOINER} ${facts.queens[1]}`, accent: true });
    return out;
  }
  return [];
}

/** One rung of a headline: the plain text the ladder measures, and the lines it draws. */
export interface ScoreRung {
  left: string;
  right: string;
  figures: [string, string];
}
export type Headline = { kind: "score"; rungs: [ScoreRung, ScoreRung] } | { kind: "text"; rungs: [string, string] };

/** The plain text of a score rung, as it reads on one line. */
export const scoreText = (r: ScoreRung): string => `${r.left} ${r.figures[0]} ${SCORE_JOINER} ${r.figures[1]} ${r.right}`;

export interface ResultView {
  headline: Headline;
  /** DRAW, beside a scoreline (a drawn match whose headline is not already the word). */
  flag: boolean;
  /** How a tie-break decided a level game (the model's sentence and its short form), chess only. */
  sentence: [string, string] | null;
  cells: FactCell[];
}

/** The Result of a DECIDED match. A credited result (a withdrawal's award, a forfeit) is no score anyone played: the model's sentence alone and no facts. A fixture whose lines are no
 *  figures (a win_loss result) is the same: the sentence alone. Otherwise the scoreline over both sides, on the ladder: the names, then the codes. */
export function resultViewOf(frame: OverlayFrame): ResultView {
  const { model, live, msg } = frame;
  const [a, b] = model.sides;
  const credited = forfeitTag(live.outcome, NO_LEDGER) !== null;
  const drawn = live.outcome?.kind === "draw";
  const scored = !credited && FIGURE.test(a.big) && FIGURE.test(b.big);
  if (!scored) {
    const sentence = model.result ?? (drawn ? msg("overlay.moment.draw") : msg("overlay.slate.endedHeadline"));
    return { headline: { kind: "text", rungs: [sentence, model.resultShort ?? sentence] }, flag: false, sentence: null, cells: [] };
  }
  const figures: [string, string] = [a.big, b.big];
  // The second rung names each side as the box does (R49 / R51: the whole name up to 12 characters, else its code), so a side reads ONE way on every screen.
  const labels = bugLabelsOf(model.sides);
  // The figures say who won when the winner's is the higher; where they do not (a level game a tie-break or the organiser settled, a shoot-out), the model's own sentence is the line that does.
  const winner = model.sides[0].led ? 0 : model.sides[1].led ? 1 : null;
  const figureShowsIt = winner !== null && Number.parseFloat(figures[winner].replace(",", ".").replace("½", ".5")) > Number.parseFloat(figures[1 - winner].replace(",", ".").replace("½", ".5"));
  const says = model.result !== undefined && !drawn && !figureShowsIt;
  return {
    headline: {
      kind: "score",
      rungs: [
        { left: sideName(a), right: sideName(b), figures },
        { left: labels[0], right: labels[1], figures },
      ],
    },
    flag: drawn,
    sentence: says ? [model.result!, model.resultShort ?? model.result!] : null,
    cells: cellsOf(frame),
  };
}

/** A match that stopped with no verdict (abandoned, cancelled, a no-result outcome): the card says so, with the model's status word. */
export function noResultOf(frame: OverlayFrame): boolean {
  const { live, model } = frame;
  return live.outcome?.kind === "no_result" || (!model.decided && (live.status === "abandoned" || live.status === "cancelled"));
}
