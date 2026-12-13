// The noticeboard's score, drawn as a TV scoreboard (owner layout A, 2026-12-08): the match figure, then one column per set or game,
// the columns shared by the two lines of a side. The shaping is `lib/slide-score.ts`; this only draws the cells, on a results row and on
// a bracket node alike (the hall TV channel's two scenes, `components/tv/channel`, place them and draw the names).
import type { CSSProperties } from "react";
import type { SlideCell, SlideColumn, SlideFigure, SlideScore, SlideSide } from "@/lib/slide-score";

/** A character of a figure, a cell or a word, in em of its own size, rounded up. */
const CHAR_EM = 0.52;
/** The figure's size, in em of its line. */
const FIGURE_SIZE = 1.2;
/** A column's own label ("SO"), in em of the line, drawn before the value in each cell. */
const LABEL_SIZE = 0.55;
/** The most an unstructured summary may take; past it, its words wrap. */
const TEXT_MAX_EM = 9;

const hundredths = (n: number): number => Math.round(n * 100) / 100;

const figureEm = (f: SlideFigure): number => f.main.length * CHAR_EM + (f.note === undefined ? 0 : f.note.length * CHAR_EM * 0.55 + 0.2);
const cellEm = (c: SlideCell, label = ""): number =>
  c.value.length * CHAR_EM + (c.tiebreak === undefined ? 0 : c.tiebreak.length * CHAR_EM * 0.6) + (label === "" ? 0 : label.length * CHAR_EM * LABEL_SIZE + 0.2);

/** The score columns every line of a slide shares, in em of the line. */
export interface ScoreTracks {
  figure: number;
  /** How many set columns the longest match on the slide has. */
  sets: number;
  set: number;
}

export function scoreTracks(items: readonly { score: SlideScore | null; tag?: string | null }[], vs = ""): ScoreTracks {
  const boards = items.flatMap((i) => (i.score?.kind === "board" ? [i.score] : []));
  const sets = Math.max(0, ...boards.map((b) => b.columns.length));
  const set = Math.max(1.3, ...boards.flatMap((b) => b.columns.flatMap((c) => c.cells.map((cell) => cellEm(cell, c.label) + 0.4))));
  const figures = boards.flatMap((b) => b.figures.map((f) => figureEm(f) * FIGURE_SIZE + 0.5));
  // Words standing where a score would (vs, a tag, an unstructured summary) may run on into the set columns.
  const words = items.map((i) => {
    if (i.score?.kind === "board") return 0;
    const need = i.score === null ? (i.tag ?? vs).length * CHAR_EM : Math.min(TEXT_MAX_EM, i.score.text.length * CHAR_EM);
    return need - sets * set;
  });
  return { figure: hundredths(Math.max(1.4, ...figures, ...words)), sets, set: hundredths(set) };
}

function SetCell({ column, side, place }: { column: SlideColumn; side: SlideSide; place: CSSProperties }) {
  const cell = column.cells[side];
  const tone =
    column.kind === "points"
      ? "rounded-[0.2em] bg-emerald-400/15 font-bold text-emerald-300"
      : column.kind === "current"
        ? "font-semibold text-emerald-300"
        : column.won === side
          ? "font-bold text-court-ink"
          : column.won === null
            ? "font-semibold text-court-ink"
            : "font-medium text-court-muted";
  return (
    <span data-testid="slide-set" data-line={side} data-kind={column.kind} className={`whitespace-nowrap text-center leading-[1.32] tabular-nums ${tone}`} style={place}>
      {column.label !== undefined && <span className="mr-[0.25em] text-[0.55em] font-semibold uppercase text-court-muted">{column.label} </span>}
      {cell.value}
      {cell.tiebreak !== undefined && <sup className="ml-[0.08em] text-[0.55em] font-semibold">{cell.tiebreak}</sup>}
    </span>
  );
}

/** One side's figure and set cells, placed from grid column `first` on that side's line. Nothing unless the score is a scoreboard. */
export function LineCells({ score, side, winner, first }: { score: SlideScore | null; side: SlideSide; winner?: SlideSide; first: number }) {
  if (score?.kind !== "board") return null;
  const figure = score.figures[side];
  const tone = winner === undefined ? "font-semibold text-accent-line" : winner === side ? "font-bold text-accent-line" : "font-medium text-court-muted";
  // The rule between the match figure and the sets: unseen where there are none, so that figure still lines up with the others.
  const divider = ` border-r pr-[0.3em] ${score.columns.length > 0 ? "border-white/20" : "border-transparent"}`;
  return (
    <>
      <span
        data-testid="slide-figure"
        data-line={side}
        className={`flex items-center justify-end self-stretch whitespace-nowrap text-[1.2em] leading-none tabular-nums ${tone}${divider}`}
        style={{ gridColumn: first, gridRow: side + 1 }}
      >
        {figure.main}
        {figure.note !== undefined && <span className="ml-[0.2em] text-[0.55em]">{figure.note}</span>}
      </span>
      {score.columns.map((column, j) => (
        <SetCell key={j} column={column} side={side} place={{ gridColumn: first + 1 + j, gridRow: side + 1 }} />
      ))}
    </>
  );
}

/** The match's own word beside its score: the period in play, "OT", a tie-break's rung. */
export function ScoreTag({ score, className, style }: { score: SlideScore | null; className: string; style?: CSSProperties }) {
  if (score?.kind !== "board" || score.tag === undefined) return null;
  return (
    <span data-testid="slide-tag" className={`whitespace-nowrap uppercase ${className}`} style={style}>
      {score.tag}
    </span>
  );
}

/** What stands where a scoreboard would, across both lines: a tag (a result that credits nobody — design review I-1), a summary
 *  with nothing structured in it, or `empty` (a fixtures row's "vs"). */
export function ScoreWords({ score, tag, empty, place }: { score: SlideScore | null; tag?: string | null; empty?: string; place: CSSProperties }) {
  if (score?.kind === "board") return null;
  if (score?.kind === "text") {
    return (
      <span className="line-clamp-2 min-w-0 break-words text-right text-[0.85em] font-bold leading-tight tabular-nums text-accent-line" style={place}>
        {score.text}
      </span>
    );
  }
  const word = tag ?? empty;
  if (!word) return null;
  return (
    <span className="self-center whitespace-nowrap text-center text-[0.85em] font-semibold text-court-muted" style={place}>
      {word}
    </span>
  );
}
