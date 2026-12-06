// Per-sport overlay group 3 H6 (C1) - the SHELL of the "other" design's score box (carrom, generic and - H8 - chess): the HEADER STRIP, the two rows and the
// grid they share. One shell, per-sport CELLS: a sport hands it the header's words, and for each side a leading mark, a label and its cells - the shell draws
// them and knows no sport's rule.
//
//   mark  : the carrom coin (white on the breaker, black on the other side), the chess colour tile (the colour the side plays) or the decided winner's tick; none for a
//           side with none of them;
//   kit   : the side's kit colour as a thin bar (generic's teams); absent where no side has one;
//   label : the side's name as the scorebug names it (`bugLabelsOf`, whole up to 12 characters, else its code) - the sport's reader hands it over;
//   cells : a column per finished game, the live cell in lime, or the engine's one line verbatim - `tone` says how a finished column or a plain line reads
//           (bright: the side won it; dim: lost it; plain: level). A chess row's one cell is the engine's line: lime for the winner (`result`), else plain (`line`).
//
// The compact scorebug (OWNER RULING 2026-12-04): every text 30 px; the sizes are `box-scale.ts`'s, the pixels `other.css`'s. HOOKLESS: a pure function of its props.
// The two rows share ONE set of columns (a row is a `subgrid` of the box's grid, as the set box's), so a cell the one row has the other must have too: a pair
// of rows with different numbers of cells is refused by name rather than drawn out of line.
import { Fragment, type ReactNode } from "react";

/** How a finished game's column reads for the side it belongs to. */
export type OtherCellTone = "won" | "lost" | "level";

/** One cell of a side's row, in column order. `game` = a finished game; `live` = the lime cell of the game (or the match tally) in play; `result` = an
 *  engine line drawn as given (generic's "W", "N/R", "5"; chess's "1" for the winner), in lime; `line` = an engine line drawn as given on the box's own ink,
 *  never lime (chess's "0", "½" and the dash of a game not yet played), its `tone` the brightness. */
export interface OtherCell {
  kind: "game" | "live" | "result" | "line";
  value: string;
  tone?: OtherCellTone;
}

export type OtherMark = { kind: "coin"; colour: "white" | "black" } | { kind: "tile"; colour: "white" | "black" } | { kind: "tick" };

export interface OtherRow {
  side: 0 | 1;
  label: string;
  /** The coin or the tick that leads the row; null = none. */
  mark: OtherMark | null;
  /** The side's kit colour; null = no bar. */
  kit: string | null;
  /** The decided match's winner. */
  winner: boolean;
  /** The decided match's loser, where there is one to name (a decisive result; never a draw): its name reads dim. */
  loser?: boolean;
  cells: OtherCell[];
  /** The 300 ms score tick pops this row's live cell. */
  pop?: boolean;
}

export interface OtherHead {
  label: string;
  /** The match timer beside the label; null = none. */
  timer: string | null;
  /** A chip after the label (chess's TIE-BREAK); absent or null = none. */
  chip?: string | null;
}

/** The grid's column list for the sheet's `grid-template-columns`: the mark's track, the kit bar's where a side has one, the name's capped track, then one track
 *  per cell - every width is the stylesheet's (`--ot-*`), a cell growing to its content past its floor. */
export function columnsOf(rows: readonly [OtherRow, OtherRow]): string {
  const cols = ["var(--ot-mark-w)"];
  if (rows.some((r) => r.kit !== null)) cols.push("var(--ot-kit-col)");
  cols.push("fit-content(var(--ot-name-max))");
  for (const cell of rows[0].cells) cols.push(cell.kind === "game" ? "minmax(var(--ot-game-w), max-content)" : "minmax(var(--ot-live-w), max-content)");
  return cols.join(" ");
}

/** A coin of the carrom board: the breaker's is white, the other side's black (Law 43). Decorative: the row says who breaks in `data-mark`. */
function Coin({ colour }: { colour: "white" | "black" }): ReactNode {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10.5" fill={colour === "white" ? "#f5f0e8" : "#0b0720"} stroke={colour === "white" ? "#b7aede" : "#5a4aa8"} strokeWidth="1.5" />
      <circle cx="12" cy="12" r="5.5" fill="none" stroke={colour === "white" ? "#b7aede" : "#5a4aa8"} strokeWidth="1.2" />
    </svg>
  );
}

/** The chess colour tile's piece: a pawn, drawn in the tile's ink. Decorative: the row says which colour it plays in `data-mark`. */
export function Pawn(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="6.6" r="3.7" fill="currentColor" />
      <rect x="8.2" y="10.6" width="7.6" height="1.9" rx=".9" fill="currentColor" />
      <path d="M9.7 12.6c0 3-1.7 4.7-2.9 7.6h10.4c-1.2-2.9-2.9-4.6-2.9-7.6z" fill="currentColor" />
      <rect x="5.6" y="20" width="12.8" height="2.6" rx="1.2" fill="currentColor" />
    </svg>
  );
}

/** The decided winner's tick: a lime disc with an ink check, in the coin's place. */
function Tick(): ReactNode {
  return (
    <i className="ot-tick">
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3 8.4l3.2 3.2L13 4.6" fill="none" stroke="#150b36" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </i>
  );
}

function cellClass(cell: OtherCell, pop: boolean): string {
  const tone = cell.kind === "game" || cell.kind === "line" ? ` ot-c--${cell.tone ?? "lost"}` : "";
  return `ot-c ot-c--${cell.kind}${tone}${pop ? " ot-c--pop" : ""}`;
}

export function BoxShell({ sport, header, rows, decided }: { sport: string; header: OtherHead | null; rows: readonly [OtherRow, OtherRow]; decided: boolean }): ReactNode {
  if (rows[0].cells.length !== rows[1].cells.length) {
    throw new Error(`BoxShell: both rows must hold the same number of cells (they share one set of columns); got ${rows[0].cells.length} and ${rows[1].cells.length}`);
  }
  // The strip is the grid's first row when there is one; a box with no strip is the two rows alone, never a blank band over them.
  const first = header === null ? 1 : 2;
  const rowTracks = "var(--ot-row-h) calc(var(--ot-row-h) + var(--ot-div-h))";
  return (
    <div data-testid="ot-box" data-sport={sport} data-decided={decided ? "true" : undefined} className="ot-box">
      <div className="ot-grid" style={{ gridTemplateColumns: columnsOf(rows), gridTemplateRows: header === null ? rowTracks : `var(--ot-head-h) ${rowTracks}` }}>
        {header === null ? null : (
          <div data-testid="ot-head" className="ot-head" style={{ gridColumn: "1 / -1", gridRow: 1 }}>
            <span data-testid="ot-head-label" className="ot-head-label">
              {header.label}
            </span>
            {header.chip === undefined || header.chip === null ? null : (
              <i data-testid="ot-head-chip" className="ot-head-chip">
                {header.chip}
              </i>
            )}
            {header.timer === null ? null : (
              <span data-testid="ot-head-timer" className="ot-head-timer">
                {header.timer}
              </span>
            )}
          </div>
        )}
        {rows.map((row) => (
          <div
            key={row.side}
            data-testid={row.side === 0 ? "ovl-side-home" : "ovl-side-away"}
            data-winner={row.winner ? "true" : undefined}
            className={`ot-row${row.side === 1 ? " ot-row--away" : ""}`}
            style={{ gridColumn: "1 / -1", gridRow: row.side + first }}
          >
            <span data-testid={`ot-mark-${row.side}`} data-mark={row.mark === null ? undefined : row.mark.kind === "tick" ? "tick" : row.mark.colour} className="ot-mark">
              {row.mark === null ? null : row.mark.kind === "tick" ? (
                <Tick />
              ) : row.mark.kind === "tile" ? (
                <i className={`ot-tile ot-tile--${row.mark.colour}`}>
                  <Pawn />
                </i>
              ) : (
                <Coin colour={row.mark.colour} />
              )}
            </span>
            {rows.some((r) => r.kit !== null) ? (
              <span className="ot-bar-cell">
                {row.kit === null ? null : <span data-testid={`ot-bar-${row.side}`} className="ot-bar" style={{ background: row.kit }} />}
              </span>
            ) : null}
            <span data-testid={`ot-label-${row.side}`} className={`ot-nm${row.winner ? " ot-nm--win" : row.loser === true ? " ot-nm--lose" : ""}`}>
              {row.label}
            </span>
            {row.cells.map((cell, i) => (
              <Fragment key={i}>
                <span data-testid={`ot-cell-${row.side}-${i}`} data-kind={cell.kind} data-tone={cell.tone} className={cellClass(cell, row.pop === true && cell.kind !== "game")}>
                  {cell.value}
                </span>
              </Fragment>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
