// The noticeboard's score, drawn as a TV scoreboard (owner layout A, 2026-12-08): one line per side — the name, the big match
// figure, then one column per set or game, the columns shared by the two lines. The shaping is `lib/slide-score.ts`; this only draws
// it, on a fixtures row and on a bracket node alike. A name shrinks to its room before it is cut, as on the hall TV
// (`components/kiosk/name-width.ts`).
import type { CSSProperties } from "react";
import { nameEm } from "@/components/kiosk/name-width";
import type { SlideCell, SlideColumn, SlideFigure, SlideScore, SlideSide } from "@/lib/slide-score";

/** `nameEm` is Archivo's measure; the board's face, Barlow Condensed Bold, takes under three quarters of it
 *  (slideshow-scoreboard.test.tsx holds this against the face itself). A screen drawing in another face passes its own factor. */
const CONDENSED = 0.75;
/** The smallest a name is drawn, in em of its line, before it is cut. */
const NAME_FLOOR = 0.6;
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

/** A name's width on the screen's face, in em of its own size. `factor`: the face against `nameEm`'s measure. */
export const nameWidthEm = (name: string, factor = CONDENSED): number => hundredths(nameEm(name) * factor);

/** A side's name: full size while it fits its room, smaller down to a floor, and only then cut. */
export function SideName({ name, winner, lost, factor }: { name: string; winner: boolean; lost: boolean; factor?: number }) {
  return (
    <span className="min-w-0 flex-1 [container-type:inline-size]">
      <span
        className={`block truncate ${winner ? "font-bold" : "font-semibold"}${lost ? " text-white/65" : ""}`}
        style={{ "--ss-name-em": nameWidthEm(name, factor), fontSize: `clamp(${NAME_FLOOR}em, calc(100cqi / var(--ss-name-em)), 1em)` } as CSSProperties}
      >
        {name}
      </span>
    </span>
  );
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

// ---- a bracket node ----------------------------------------------------------------------------------------------------------

/** A node's text size in px (`text-xl`): the canvas is laid out in px, then scaled into the screen. */
const NODE_FONT_PX = 20;
const NODE_GAP_PX = 4;
/** What a node's own width already holds for the figure. */
const NODE_FIGURE_PX = 60;

/** A bracket node's width: its own, plus the slide's set columns, plus what a long figure or tag needs over the usual. */
export function nodeWidth(base: number, tracks: ScoreTracks): number {
  const sets = tracks.sets * (Math.round(tracks.set * NODE_FONT_PX) + NODE_GAP_PX);
  return base + sets + Math.max(0, Math.round(tracks.figure * NODE_FONT_PX) - NODE_FIGURE_PX);
}

/** One column of a tree, in canvas px, with the score tracks its nodes share. */
export interface TreeColumn {
  left: number;
  width: number;
  tracks: ScoreTracks;
}

/** The name room a node's own width holds, what the live dot takes from it, and the most a long name may add to a column. */
const NODE_NAME_PX = 142;
const NODE_DOT_PX = 16;
const NODE_NAME_EXTRA_PX = 80;

interface TreeMatch {
  score: SlideScore | null;
  tag?: string | null;
  home?: string | null;
  away?: string | null;
  status?: string;
}

/** What a column gains so its longest name is drawn whole at the smallest size rather than cut. */
function nameExtra(matches: readonly TreeMatch[], factor: number): number {
  const needs = matches.flatMap((m) =>
    [m.home, m.away].map((name, side) =>
      name ? nameEm(name) * factor * NAME_FLOOR * NODE_FONT_PX + (side === 0 && m.status === "in_play" ? NODE_DOT_PX : 0) : 0,
    ),
  );
  return Math.min(NODE_NAME_EXTRA_PX, Math.max(0, Math.ceil(Math.max(0, ...needs) - NODE_NAME_PX)));
}

/** A tree's columns, left to right, each only as wide as its OWN matches' scores need: with one width for all, five sets in the
 *  first round widened the unplayed rounds too, and a draw of eight was scaled until its names could not be read. */
export function treeColumns(columns: readonly (readonly TreeMatch[])[], base: number, gap: number, factor = CONDENSED): TreeColumn[] {
  let left = 0;
  return columns.map((items) => {
    const tracks = scoreTracks(items);
    const column = { left, width: nodeWidth(base, tracks) + nameExtra(items, factor), tracks };
    left += column.width + gap;
    return column;
  });
}

/** A bracket node's two lines. */
export function NodeLines({
  home,
  away,
  score,
  tag,
  winner,
  live,
  tracks,
  factor,
}: {
  home: string;
  away: string;
  score: SlideScore | null;
  tag?: string | null;
  winner?: SlideSide;
  live: boolean;
  tracks: ScoreTracks;
  factor?: number;
}) {
  const board = score?.kind === "board";
  const setTracks = board && tracks.sets > 0 ? ` repeat(${tracks.sets},${Math.round(tracks.set * NODE_FONT_PX)}px)` : "";
  const template = score === null && !tag ? "minmax(0,1fr)" : `minmax(0,1fr) auto${setTracks}`;
  return (
    <div
      className="grid h-full content-center items-center font-display text-xl font-semibold leading-tight"
      style={{ gridTemplateColumns: template, columnGap: NODE_GAP_PX }}
    >
      {([0, 1] as const).map((side) => (
        <div key={side} className="contents">
          <span className="flex min-w-0 items-center gap-2 pr-1" style={{ gridColumn: 1, gridRow: side + 1 }}>
            <SideName name={side === 0 ? home : away} winner={winner === side} lost={winner !== undefined && winner !== side} factor={factor} />
            {side === 0 && live && <span className="animate-live-pulse h-2 w-2 shrink-0 rounded-full bg-emerald-400" />}
          </span>
          <LineCells score={score} side={side} winner={winner} first={2} />
        </div>
      ))}
      <ScoreWords score={score} tag={tag} place={{ gridColumn: 2, gridRow: "1 / span 2", maxWidth: TEXT_MAX_EM * NODE_FONT_PX * 0.6 }} />
      {/* A node has no status cell: its tag sits on the node's own top edge, taking no room from the two lines. */}
      <ScoreTag score={score} className="absolute right-3 top-0 -translate-y-1/2 rounded bg-court px-1.5 text-xs font-bold tracking-wider text-accent-line ring-1 ring-white/20" />
    </div>
  );
}
