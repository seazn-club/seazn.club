// Groups 1-2 G5a — the set sports' SCORE BOX (tennis, badminton, table tennis, volleyball; mock g2 option A, "TV score box"): one
// row per side — the serve marker (a tick once decided), the side's label, the finished sets or games in columns, and the live
// cell in lime — under a header that says the set or game in play and the match timer (R25).
//
// EVERY FACT IS THE ENGINE'S, read off the wire the page already holds:
//   - the columns are `summary.detail.sets` in the engine's order, read by `setBreakdown` (a `closed` entry is a finished set; the
//     `closed: false` one is the set in play);
//   - the live cell and the points are `scoreLevels(summary)` — tennis's games and the game's points ("15", "30", "40"; deuce is
//     `40` on both sides; advantage is the engine's `Ad`), a set sport's open set; a no-ad format never says `Ad` because the engine
//     never writes it (`detail.game`), and a tie-break (set or match) is the engine's `gameKind`;
//   - the server is `serveOf(data)`: the SIDE only (R36: a doubles pair names no partner here, and nobody else's name either).
// The label is `OverlaySide.short` (R49 / R51 / R37: the name when it fits `BOX_NAME_MAX_CHARS` code points, else the code, a pair
// `O/P`), never `side.name`; this file never reads a name.
//
// HOOKLESS: a pure function of the frame (`frame.reducedMotion` is the root's one class). The stylesheet is `set.css`, which reaches
// the page through `core/design-sheets.ts`.
import { Fragment, type ReactNode } from "react";
import { GAME_UNIT_SPORTS, setBreakdown } from "@/lib/public-site";
import { serveOf } from "@/lib/overlay-serve";
import { liveSide, scoreLevels, type LevelWords, type ScoreLevels } from "@/lib/score/levels";
import { beforeStart, startLabelOf } from "../shared/scene-view";
import type { OverlayFrame } from "../types";

/** The four set sports this design draws. */
export type SetSport = "tennis" | "badminton" | "tabletennis" | "volleyball";

/** One cell of a side's row, in column order. `set` = a finished (or, on an ended match, stopped) set or game; `live` = tennis's
 *  games in the set in play; `won` = volleyball's sets won; `points` = the lime live cell. */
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
  /** The header's text, or null for none. */
  head: string | null;
}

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

/** The header: the engine's own period line while in play ("Set 2", `model.header.period`; the model builds it off the set table, ONE
 *  authority - and "Set 1" / "Game 1" before the first point has opened a table), then the match timer when the core has one (R25;
 *  `frame.matchElapsed` is null for a sport with none - no dangling separator). Before the start the scheduled label; after it the
 *  status word of a void or held match, or the short result of a decided one (`header.context` is "" for a plain decided fixture,
 *  whose result lives in `header.period`). Never a placeholder: null when the model has nothing to say. */
export function headOf(frame: OverlayFrame): string | null {
  const { model, msg } = frame;
  // Before the start (R59 b): the scheduled time, then NOT STARTED, on the one header line (the 42 px band cannot stack two 30 px lines); with no
  // start label, NOT STARTED alone. Gated by the wire's own `scoringStarted`, so the first scoring event turns it into the unit and the timer.
  if (beforeStart(frame)) return [startLabelOf(frame), msg("overlay.header.notStarted")].filter((p): p is string => p !== null).join(" \u00b7 ");
  if (!model.live) {
    const word = model.header.context !== "" ? model.header.context : (model.header.period ?? "");
    return word === "" ? null : word;
  }
  const unit = model.header.period ?? msg(GAME_UNIT_SPORTS.has(frame.sportKey) ? "overlay.header.game" : "overlay.header.set", { n: 1 });
  return frame.matchElapsed === null ? unit : `${unit} \u00b7 ${frame.matchElapsed}`;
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

  const rowOf = (side: 0 | 1): BoxRow => {
    const key = side === 0 ? "home" : "away";
    const cells: BoxCell[] = [];
    if (sport === "volleyball") {
      // Sets won, in the dark cell (mock): the engine's own tally (`perSide[].line`, read by `scoreLevels`).
      cells.push({ kind: "won", value: String(levels?.won[side] ?? 0) });
    } else {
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
      label: model.sides[side].short,
      colour: model.sides[side].colour,
      serving: serving === key,
      winner: model.decided && model.sides[side].led,
      cells,
    };
  };
  return { rows: [rowOf(0), rowOf(1)], tiebreak, head: headOf(frame) };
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

/** The grid's column list, for the sheet's `grid-template-columns`: the marker, [volleyball's bar], the label, one track per cell,
 *  and the tie-break tab's own track before the points cell. Every width is the stylesheet's (`--st-*`). */
export function columnsOf(view: BoxView, sport: SetSport): string {
  const cols = ["var(--st-sv-w)"];
  if (sport === "volleyball") cols.push("var(--st-bar-col)");
  cols.push("fit-content(var(--st-name-max))");
  for (const cell of view.rows[0].cells) {
    if (cell.kind === "points" && view.tiebreak) cols.push("max-content");
    cols.push(cell.kind === "won" ? "var(--st-won-w)" : cell.kind === "points" ? "var(--st-pts-w)" : "var(--st-set-w)");
  }
  return cols.join(" ");
}

/** The 300 ms score tick (`frame.tick`: the side whose sets or games won just changed) pops the cell that moved: volleyball's sets-won
 *  cell, or the finished column the set just added. */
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
  return (
    <div data-testid="st-box" className="st-box">
      {view.head !== null ? (
        <div data-testid="st-head" className="st-head">
          {view.head}
        </div>
      ) : null}
      <div className="st-grid" style={{ gridTemplateColumns: columnsOf(view, sport) }}>
        {view.rows.map((row) => (
          <div
            key={row.side}
            data-testid={row.side === 0 ? "ovl-side-home" : "ovl-side-away"}
            data-serving={row.serving ? "true" : undefined}
            data-winner={row.winner ? "true" : undefined}
            className={`st-row${row.side === 1 ? " st-row--away" : ""}`}
          >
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
            {row.cells.map((cell, i) => (
              <Fragment key={i}>
                {cell.kind === "points" && view.tiebreak ? (
                  // The tab's column: the FIRST row's cell carries the orange tab and overflows into the second row's (an empty spacer).
                  <span className="st-gap" aria-hidden={row.side === 0 ? undefined : true}>
                    {row.side === 0 ? (
                      <span data-testid="st-tiebreak" className="st-tab">
                        <span>{tbA}</span>
                        {tbB === undefined ? null : <span>{tbB}</span>}
                      </span>
                    ) : null}
                  </span>
                ) : null}
                <span data-testid={`st-cell-${row.side}-${cell.kind}`} data-kind={cell.kind} data-advantage={cell.advantage === true ? "true" : undefined} className={cellClass(cell, tick[row.side] && popsOn(row.cells, i))}>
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
