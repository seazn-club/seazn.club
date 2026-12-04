// Groups 1-2 G5a — the set sports' SCORE BOX (tennis, badminton, table tennis, volleyball; mock g2 option A, "TV score box"): one
// row per side — the sets won in a dark cell on the left, the serve marker (a tick once decided), the side's label, the finished sets
// or games in columns, and the live cell in lime — and, at the right end, a small orange cell that says the set or game in play and the
// match timer (R25), the unit on the first row and the timer on the second.
//
// OWNER RULING 2026-12-04 (the compact scorebug, demo variant C "no header strip"; reference: a beach-volleyball scorebug): two thin rows,
// every text 30 px, no header strip - its words moved into that orange cell - and the side's whole name up to 12 characters.
//
// EVERY FACT IS THE ENGINE'S, read off the wire the page already holds:
//   - the columns are `summary.detail.sets` in the engine's order, read by `setBreakdown` (a `closed` entry is a finished set; the
//     `closed: false` one is the set in play);
//   - the live cell and the points are `scoreLevels(summary)` — tennis's games and the game's points ("15", "30", "40"; deuce is
//     `40` on both sides; advantage is the engine's `Ad`), a set sport's open set; a no-ad format never says `Ad` because the engine
//     never writes it (`detail.game`), and a tie-break (set or match) is the engine's `gameKind`;
//   - the server is `serveOf(data)`: the SIDE only (R36: a doubles pair names no partner here, and nobody else's name either).
// The label is `bugLabelsOf` (`shared/names.ts`, the owner's 12: the side's whole displayed name when it is at most `NAME_MAX_CHARS`
// characters, else `OverlaySide.short`, the R49 / R51 / R37 code, a pair `O/P`); the one rule, read through `model.sides`, never a name of
// this file's own.
//
// HOOKLESS: a pure function of the frame (`frame.reducedMotion` is the root's one class). The stylesheet is `set.css`, which reaches
// the page through `core/design-sheets.ts`.
import { Fragment, type ReactNode } from "react";
import { GAME_UNIT_SPORTS, setBreakdown } from "@/lib/public-site";
import { serveOf } from "@/lib/overlay-serve";
import { liveSide, scoreLevels, type LevelWords, type ScoreLevels } from "@/lib/score/levels";
import { bugLabelsOf } from "../shared/names";
import { beforeStart, startLabelOf } from "../shared/scene-view";
import type { OverlayFrame } from "../types";

/** The four set sports this design draws. */
export type SetSport = "tennis" | "badminton" | "tabletennis" | "volleyball";

/** One cell of a side's row, in column order. `won` = the sets (games) won, the dark cell at the row's LEFT end (the engine's own tally: every set
 *  sport, not volleyball alone); `set` = a finished (or, on an ended match, stopped) set or game; `live` = tennis's games in the set in play;
 *  `points` = the lime live cell. */
export interface BoxCell {
  kind: "set" | "live" | "won" | "points";
  value: string;
  /** A `set` cell: this side took that set (bright) — false is the side that lost it (dim). */
  won?: boolean;
  /** A `set` cell of a match that stopped mid-set (abandoned, forfeited): not finished, so neither bright nor dim. */
  open?: true;
  /** The `points` cell reads advantage. */
  advantage?: true;
}

export interface BoxRow {
  side: 0 | 1;
  /** `OverlaySide.short`, as the page door built it. */
  label: string;
  /** The side's kit colour (volleyball's bar); undefined -> the stylesheet's fallback. */
  colour: string | undefined;
  serving: boolean;
  /** The winner of a decided match: a tick takes the marker's place. */
  winner: boolean;
  cells: BoxCell[];
}

export interface BoxView {
  rows: [BoxRow, BoxRow];
  /** A set tie-break or a match tie-break is the live level (the engine's `gameKind`): the orange tab. */
  tiebreak: boolean;
  /** The orange cell's text as one string (`headOf`: unit, then timer), or null for none. */
  head: string | null;
  /** The orange cell's one or two lines, the unit on the first row and the timer on the second; null for none. */
  headLines: HeadLines | null;
}

/** The orange cell's lines: the first row's, and the second row's (null: the cell reads one line, centred over both rows). */
export type HeadLines = readonly [string, string | null];

const IDLE = "0";

/** The level's live figures (home, away) in the reader's words: advantage reads `words.advantage`. */
function pointsOf(levels: ScoreLevels | null, words: LevelWords): { value: [string, string]; advantage: [boolean, boolean] } | null {
  const live = levels?.live ?? null;
  if (live === null) return null;
  return {
    value: [liveSide(live, 0, words), liveSide(live, 1, words)],
    advantage: [live.kind === "game" && live.sides[0] === "Ad", live.kind === "game" && live.sides[1] === "Ad"],
  };
}

/** What the orange cell says, as the model words it. `live`: the engine's own period line while in play ("Set 2", `model.header.period`; the model
 *  builds it off the set table, ONE authority - and "Set 1" / "Game 1" before the first point has opened a table), then the match timer when the core has
 *  one (R25; `frame.matchElapsed` is null for a sport with none - no dangling second line). `before`: the scheduled time and NOT STARTED (R59 b; with no
 *  start label, NOT STARTED alone), gated by the wire's own `scoringStarted`, so the first scoring event turns it into the unit and the timer. `ended`:
 *  the status word of a void or held match, or the short result of a decided one (`header.context` is "" for a plain decided fixture, whose result lives
 *  in `header.period`). Never a placeholder: null when the model has nothing to say. */
function headPartsOf(frame: OverlayFrame): { kind: "live" | "before" | "ended"; parts: string[] } | null {
  const { model, msg } = frame;
  if (beforeStart(frame)) return { kind: "before", parts: [startLabelOf(frame), msg("overlay.header.notStarted")].filter((p): p is string => p !== null) };
  if (!model.live) {
    const word = model.header.context !== "" ? model.header.context : (model.header.period ?? "");
    return word === "" ? null : { kind: "ended", parts: [word] };
  }
  const unit = model.header.period ?? msg(GAME_UNIT_SPORTS.has(frame.sportKey) ? "overlay.header.game" : "overlay.header.set", { n: 1 });
  return { kind: "live", parts: frame.matchElapsed === null ? [unit] : [unit, frame.matchElapsed] };
}

/** The orange cell's text as ONE string (unit · timer; the scheduled time · NOT STARTED; a result sentence whole): the model's words, before the cell
 *  lays them over its two rows. */
export function headOf(frame: OverlayFrame): string | null {
  const head = headPartsOf(frame);
  return head === null ? null : head.parts.join(" \u00b7 ");
}

/** A line the cell sets on ONE row is at most this many characters; a longer sentence (a result's: "<code> didn't turn up - walkover", an organiser's
 *  decision in es) is laid over BOTH rows, split where it is most nearly even, so the cell stays as narrow as half the sentence and never cuts a word. */
export const HEAD_LINE_MAX_CHARS = 14;

/** How wide a character reads against a lowercase letter (1): a capital or a digit is about 1.4 times one in the face, a space about half, a dash nearly two. The cell
 *  cannot measure (no DOM here), so it balances its two halves by this proxy; `set-css.test.ts` measures the result with the real face. */
function weightOf(ch: string): number {
  if (ch === " ") return 0.5;
  if (ch === "\u2014" || ch === "\u2013") return 1.8;
  if (ch !== ch.toLowerCase() || /\p{N}/u.test(ch)) return 1.4;
  return /\p{L}/u.test(ch) ? 1 : 0.8;
}

/** `text` as the cell's one or two lines: itself when it fits one row, else two halves split at the space that leaves them most nearly even in width (null for the
 *  second when there is no space to split at). Counted in code points. */
export function evenLines(text: string): HeadLines {
  const chars = Array.from(text);
  if (chars.length <= HEAD_LINE_MAX_CHARS) return [text, null];
  const spaces = chars.flatMap((c, i) => (c === " " ? [i] : []));
  if (spaces.length === 0) return [text, null];
  const widths = chars.map(weightOf);
  const total = widths.reduce((a, b) => a + b, 0);
  let before = 0;
  let best = { at: spaces[0]!, gap: Number.POSITIVE_INFINITY };
  for (const [i, w] of widths.entries()) {
    if (chars[i] === " ") {
      const gap = Math.abs(before - (total - before - w));
      if (gap < best.gap) best = { at: i, gap };
    }
    before += w;
  }
  return [chars.slice(0, best.at).join(""), chars.slice(best.at + 1).join("")];
}

/** The orange cell's lines: the unit over the timer; the scheduled time over NOT STARTED; a status word or a result sentence on one row or split over both. */
export function headLinesOf(frame: OverlayFrame): HeadLines | null {
  const head = headPartsOf(frame);
  if (head === null) return null;
  return head.kind === "ended" ? evenLines(head.parts[0]!) : [head.parts[0]!, head.parts[1] ?? null];
}

/** The box as data: what each row draws, in order. Exported for the tests, which read these facts without parsing markup. */
export function boxOf(frame: OverlayFrame, sport: SetSport): BoxView {
  const { model, live: data, msg } = frame;
  const words: LevelWords = { tiebreak: "", matchTiebreak: "", advantage: msg("matchCentre.level.advantage") };
  const table = setBreakdown(data.summary, frame.sportKey);
  const levels = scoreLevels(data.summary);
  const serving = model.live ? (serveOf(data)?.side ?? null) : null;
  // Before the start and in play the live cells show; an ended match shows its columns only (a match stopped mid-set keeps the open
  // set as a column no side is credited with, so the score as it stands is not lost).
  const ended = !model.live && data.status !== "scheduled";
  const sets = table?.sets ?? [];
  const finished = sets.filter((s) => s.closed);
  const open = sets.find((s) => !s.closed);
  const points = ended ? null : pointsOf(levels, words);
  const tiebreak = !ended && (levels?.live?.kind === "tiebreak" || levels?.live?.kind === "matchTiebreak");
  const labels = bugLabelsOf(model.sides);

  const rowOf = (side: 0 | 1): BoxRow => {
    const key = side === 0 ? "home" : "away";
    // Sets (games) won, in the dark cell at the row's left end - the engine's own tally (`perSide[].line`, read by `scoreLevels`), every set sport.
    const cells: BoxCell[] = [{ kind: "won", value: String(levels?.won[side] ?? 0) }];
    if (sport !== "volleyball") {
      // A set sport's finished sets, in columns (volleyball's tally is the dark cell alone).
      for (const s of finished) {
        const mine = side === 0 ? s.home : s.away;
        const theirs = side === 0 ? s.away : s.home;
        cells.push({ kind: "set", value: String(mine), won: mine > theirs });
      }
      if (ended && open !== undefined) cells.push({ kind: "set", value: String(side === 0 ? open.home : open.away), open: true });
    }
    if (!ended) {
      const nested = levels !== null && levels.mid !== null;
      if (sport === "tennis") {
        // Tennis: the games of the set in play (a match tie-break has no games level: its points ARE the live level).
        if (levels === null && open !== undefined) cells.push({ kind: "live", value: String(side === 0 ? open.home : open.away) });
        else if (nested) cells.push({ kind: "live", value: String(levels!.mid![side]) });
        else if (levels?.live?.kind !== "matchTiebreak") cells.push({ kind: "live", value: IDLE });
      }
      if (points !== null) cells.push({ kind: "points", value: points.value[side], ...(points.advantage[side] ? { advantage: true as const } : {}) });
      else if (!(sport === "tennis" && levels === null && open !== undefined)) cells.push({ kind: "points", value: IDLE });
    }
    return {
      side,
      label: labels[side],
      colour: model.sides[side].colour,
      serving: serving === key,
      winner: model.decided && model.sides[side].led,
      cells,
    };
  };
  return { rows: [rowOf(0), rowOf(1)], tiebreak, head: headOf(frame), headLines: headLinesOf(frame) };
}

/** The serve marker: the sport's ball, in the house colours (mock symbols). Decorative: the row says who serves in `data-serving`. */
function Ball({ sport }: { sport: SetSport }): ReactNode {
  switch (sport) {
    case "tennis":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="10.5" fill="#d7ef3a" />
          <path d="M3.2 6.6c5.4 2.6 5.4 8.4 0 11M20.8 6.6c-5.4 2.6-5.4 8.4 0 11" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case "badminton":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 14.5 5.2 2.6c4.2-1.6 9.4-1.6 13.6 0z" fill="#f5f0e8" />
          <circle cx="12" cy="18.4" r="4.6" fill="#fb923c" />
        </svg>
      );
    case "tabletennis":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="10" fill="#fb923c" />
          <circle cx="8.6" cy="8.6" r="3" fill="#fff" opacity=".35" />
        </svg>
      );
    case "volleyball":
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="10.5" fill="#f5f0e8" />
          <path d="M12 1.5c-3 4.5-3 16.5 0 21M2.2 8c5-1 13.4-1 19.6 4M3 17.5c5.6-3.6 12.6-3.4 18 .2" fill="none" stroke="#e6b422" strokeWidth="1.8" />
        </svg>
      );
  }
}

function Tick(): ReactNode {
  return (
    <i className="st-tick" data-testid="st-tick">
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3 8.4l3.2 3.2L13 4.6" fill="none" stroke="#150b36" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </i>
  );
}

/** The grid's column list, for the sheet's `grid-template-columns`: the sets-won cell, the serve marker, [volleyball's kit bar], the label, one track per
 *  remaining cell, the tie-break tab's own track before the points cell, and the orange cell's track at the right end. Every width is the stylesheet's
 *  (`--st-*`). */
export function columnsOf(view: BoxView, sport: SetSport): string {
  const cols: string[] = [];
  const [lead, ...rest] = view.rows[0].cells;
  // The sets-won cell leads the row, in front of the serve marker (every set sport: the ruling's reference scorebug).
  if (lead !== undefined) cols.push("var(--st-won-w)");
  cols.push("var(--st-sv-w)");
  if (sport === "volleyball") cols.push("var(--st-bar-col)");
  cols.push("fit-content(var(--st-name-max))");
  for (const cell of rest) {
    if (cell.kind === "points" && view.tiebreak) cols.push("max-content");
    cols.push(cell.kind === "points" ? "var(--st-pts-w)" : "var(--st-set-w)");
  }
  if (view.headLines !== null) cols.push("fit-content(var(--st-head-max))");
  return cols.join(" ");
}

/** The number of tracks a side's row takes: every track but the orange cell's. The cell stands in the track after them. */
export function rowTracks(view: BoxView, sport: SetSport): number {
  const [lead, ...rest] = view.rows[0].cells;
  return (lead === undefined ? 0 : 1) + 1 + (sport === "volleyball" ? 1 : 0) + 1 + rest.length + (view.tiebreak && rest.some((c) => c.kind === "points") ? 1 : 0);
}

/** The 300 ms score tick (`frame.tick`: the side whose sets or games won just changed) pops the cell that moved: the sets-won cell, or the finished
 *  column the set just added. */
function popsOn(cells: readonly BoxCell[], i: number): boolean {
  const cell = cells[i]!;
  if (cell.kind === "won") return true;
  return cell.kind === "set" && cells.findLastIndex((c) => c.kind === "set") === i;
}

function cellClass(cell: BoxCell, pop: boolean): string {
  const tone = cell.kind === "set" ? (cell.open === true ? " st-c--open" : cell.won === true ? " st-c--w" : " st-c--d") : "";
  // A finished set's look is its tone (won / lost / stopped); the other three kinds have a look of their own.
  const own = cell.kind === "set" ? "" : ` st-c--${cell.kind}`;
  return `st-c${own}${tone}${pop ? " st-c--pop" : ""}`;
}

export function SetBox({ frame, sport }: { frame: OverlayFrame; sport: SetSport }): ReactNode {
  const { tick, msg } = frame;
  const view = boxOf(frame, sport);
  const [tbA, tbB] = msg("overlay.box.tiebreak").split(" ");
  const tracks = rowTracks(view, sport);
  const lines = view.headLines;
  return (
    <div data-testid="st-box" className="st-box">
      <div className="st-grid" style={{ gridTemplateColumns: columnsOf(view, sport) }}>
        {view.rows.map((row) => (
          <div
            key={row.side}
            data-testid={row.side === 0 ? "ovl-side-home" : "ovl-side-away"}
            data-serving={row.serving ? "true" : undefined}
            data-winner={row.winner ? "true" : undefined}
            className={`st-row${row.side === 1 ? " st-row--away" : ""}`}
            style={{ gridColumn: `1 / ${tracks + 1}`, gridRow: row.side + 1 }}
          >
            {/* The sets-won cell leads the row (`boxOf` puts it first in every sport's cells). */}
            <CellView row={row} cell={row.cells[0]!} pop={tick[row.side] && popsOn(row.cells, 0)} />
            <span className="st-sv" data-testid={`st-sv-${row.side}`}>
              {row.winner ? <Tick /> : row.serving ? <Ball sport={sport} /> : null}
            </span>
            {sport === "volleyball" ? (
              <span className="st-bar-cell">
                <span data-testid={`st-bar-${row.side}`} className="st-bar" style={row.colour === undefined ? undefined : { background: row.colour }} />
              </span>
            ) : null}
            <span data-testid={`st-label-${row.side}`} className={`st-nm${row.winner ? " st-nm--win" : ""}`}>
              {row.label}
            </span>
            {row.cells.slice(1).map((cell, j) => {
              const i = j + 1;
              return (
                <Fragment key={i}>
                  {cell.kind === "points" && view.tiebreak ? (
                    // The tab's column: the FIRST row's cell carries the orange tab and overflows into the second row's (an empty spacer).
                    <span className="st-gap" aria-hidden={row.side === 0 ? undefined : true}>
                      {row.side === 0 ? (
                        <span data-testid="st-tiebreak" className="st-tab">
                          <span className="st-tab-w">{tbA}</span>
                          {tbB === undefined ? null : <span className="st-tab-w">{tbB}</span>}
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                  <CellView row={row} cell={cell} pop={tick[row.side] && popsOn(row.cells, i)} />
                </Fragment>
              );
            })}
          </div>
        ))}
        {lines === null ? null : lines[1] === null ? (
          // One line: the cell stands over both rows, the words in its middle.
          <span data-testid="st-head" className="st-head st-head--tall" style={{ gridColumn: tracks + 1, gridRow: "1 / span 2" }}>
            {lines[0]}
          </span>
        ) : (
          <>
            <span data-testid="st-head" className="st-head" style={{ gridColumn: tracks + 1, gridRow: 1 }}>
              {lines[0]}
            </span>
            <span data-testid="st-head-2" className="st-head st-head--second" style={{ gridColumn: tracks + 1, gridRow: 2 }}>
              {lines[1]}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

function CellView({ row, cell, pop }: { row: BoxRow; cell: BoxCell; pop: boolean }): ReactNode {
  return (
    <span data-testid={`st-cell-${row.side}-${cell.kind}`} data-kind={cell.kind} data-advantage={cell.advantage === true ? "true" : undefined} className={cellClass(cell, pop)}>
      {cell.value}
    </span>
  );
}
