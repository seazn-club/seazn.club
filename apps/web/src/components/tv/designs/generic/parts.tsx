// The pieces the generic board and the generic wall cell share, and that a sport's own design may take: the screen it draws for a
// frame, the root's attributes, the plates, the halves with their figures and serving dot, the pill, the sponsor strip and the
// chrome. Draw-only and hookless; every word is the frame's (`frame.labels`), every colour a sport-palette token in `generic.css`.
import type { CSSProperties, ReactElement } from "react";
import { sportThemeStyle } from "@/components/v2/scorepad/v3/sport-theme";
import { figureEms, figureSize, figuresOf, formatClock, historyPill, levelsPill, tableSize } from "../shared/figures";
import { hexOrNull } from "../shared/colour";
import { nameEm } from "../shared/names";
import { qrSymbolOf } from "../shared/scoring-qr";
import { SeaznMark } from "../shared/seazn-mark";
import { SideName, widthStyle } from "../shared/side-name";
import type { CourtMatch, Side, TvFrame, TvSponsor, TvState } from "../types";

/** The screen a frame draws. A live screen needs a match IN PLAY: with none, or with one that is not in play, the data is wrong, and
 *  the honest picture is the between-matches screen, never a scoreboard of nothing. */
export function drawnState(frame: TvFrame): TvState {
  if (frame.state === "live" && (frame.match === null || frame.match.status !== "in_play")) return "upnext";
  return frame.state;
}

/** A screen that has a match to score: the scoring QR draws only on one (the live board, or the up-next of a seated match), and only
 *  when the link can be drawn as a symbol at all: the board's layout (`data-qr`) must not make room for a QR that will not appear. */
export function qrOf(frame: TvFrame): string | null {
  const drawn = drawnState(frame);
  const url = frame.qr.scoring;
  return (drawn === "live" || drawn === "upnext") && frame.match !== null && qrSymbolOf(url) !== null ? url : null;
}

/** The attributes every design root carries. `data-qr` / `data-motion` / `data-health` are what the sheet keys on. */
export function rootAttrs(frame: TvFrame, drawn: TvState): Record<string, string> {
  return {
    "data-state": drawn,
    "data-sport": frame.sportKey,
    "data-health": frame.health,
    "data-motion": frame.reducedMotion ? "reduced" : "on",
  };
}

/** The sport's palette tokens as inline custom properties (overrides only; `undefined` for a sport that has none, so it inherits
 *  the product's defaults from `:root` and its root gains no style attribute at all). */
export const paletteStyle = (sportKey: string): CSSProperties | undefined => sportThemeStyle(sportKey);

/** The colour a side paints in: its team's own colour, else the sport's fixed tone for that side (`--tv-side`, read by the sheet). */
export const sideVars = (side: Side, tone: string): CSSProperties => ({ "--tv-side": hexOrNull(side.colour) ?? tone }) as CSSProperties;

/** `em` is the wider of the two plates' names: both are drawn at the size it gives. */
export function Plate({ side, i, tone, em }: { side: Side; i: 0 | 1; tone: string; em: number }): ReactElement {
  return (
    <div className={`tv-plate tv-plate-${i}`} data-testid={`tv-plate-${i}`} style={sideVars(side, tone)}>
      <SideName name={side.name} className="tv-plate-name" style={widthStyle(em)} />
    </div>
  );
}

/** One half of the court: the side's figure, and the serving dot when the data names this side. `dotAt` is a sport's own word for WHERE in
 *  the half the dot rests (badminton's service court); it rides on the dot as `data-at` for that sport's sheet and means nothing to the
 *  generic one, which rests the dot in the half's lower corner. */
export function Half({ i, match, frame, dotAt }: { i: 0 | 1; match: CourtMatch; frame: TvFrame; dotAt?: string }): ReactElement {
  const figures = figuresOf(match, frame.labels);
  const figure = figures[i];
  const width = { "--tv-figure-em": figureEms(figures)[i] } as CSSProperties;
  return (
    <div className={`tv-half tv-half-${i}`} data-testid={`tv-half-${i}`}>
      <span className="tv-figure" data-testid={`tv-figure-${i}`} data-size={figureSize(figure)} style={width}>
        {figure}
      </span>
      {match.serving === i ? (
        <i className="tv-dot" data-testid="tv-dot" {...(dotAt === undefined ? {} : { "data-at": dotAt })} role="img" aria-label={frame.labels.servingAria} />
      ) : null}
    </div>
  );
}

/** The pill under the court: the levels above the figures. Nothing is drawn when there is no open level. With `history` (a sport that
 *  lists its games, badminton) it is the set-history pill instead: each completed game's scores, then the game in play. */
export function Levels({ match, frame, history = false }: { match: CourtMatch; frame: TvFrame; history?: boolean }): ReactElement | null {
  const entries: { label: string; value: string; open?: boolean }[] = history ? historyPill(match, frame.labels) : levelsPill(match, frame.labels);
  if (entries.length === 0) return null;
  return (
    <div className="tv-levels" data-testid="tv-levels">
      {entries.map((e, k) => (
        <span className="tv-levels-entry" data-testid="tv-levels-entry" key={e.label} {...(e.open === true ? { "data-open": "true" } : {})}>
          {k > 0 ? <i className="tv-levels-rule" aria-hidden="true" /> : null}
          <span className="tv-levels-label">{e.label}</span>
          <b className="tv-levels-value">{e.value}</b>
        </span>
      ))}
    </div>
  );
}

/** The day-over table (Task 6b): the court's division, compact. Rank, name, played, points: the cells arrive written (as the public table
 *  prints them) and are drawn as given. The size steps down with the row count so eight rows fit where four are drawn large. */
export function TvStandingsTable({ frame }: { frame: TvFrame }): ReactElement | null {
  const standings = frame.standings;
  if (standings === null) return null;
  // One name size for the whole table: the widest row's.
  const widest = Math.max(nameEm(""), ...standings.rows.map((row) => nameEm(row.name)));
  return (
    <div className="tv-table" data-testid="tv-table" data-size={tableSize(standings.rows.length)} role="table" aria-label={standings.divisionName} style={widthStyle(widest)}>
      <div className="tv-table-row tv-table-head" role="row">
        <span role="columnheader" />
        <span role="columnheader">{frame.labels.standingsName}</span>
        <span role="columnheader" className="tv-table-r">
          {frame.labels.standingsPlayed}
        </span>
        <span role="columnheader" className="tv-table-r">
          {frame.labels.standingsPoints}
        </span>
      </div>
      {standings.rows.map((row, i) => (
        <div className="tv-table-row" data-testid="tv-table-row" data-rank={row.rank} role="row" key={`${i}-${row.name}`}>
          <span className="tv-table-rank" role="cell">
            {row.rank}
          </span>
          <SideName name={row.name} className="tv-table-name" role="cell" />
          <span className="tv-table-r tv-table-num" role="cell">
            {row.played}
          </span>
          <span className="tv-table-r tv-table-pts" role="cell">
            {row.points}
          </span>
        </div>
      ))}
    </div>
  );
}

/** The chip a match in play wears, only while the feed is live: a stale or lost feed never claims it (the stage says so itself). */
export function LiveChip({ frame, className }: { frame: TvFrame; className: string }): ReactElement | null {
  return frame.health === "live" ? (
    <span className={className} data-testid="tv-live">
      {frame.labels.live}
    </span>
  ) : null;
}

/** The sponsor lockup, the bottom strip's only content; absent with no sponsor. */
export function Strip({ frame }: { frame: TvFrame }): ReactElement | null {
  const sponsor = frame.sponsor;
  if (sponsor === undefined) return null;
  return (
    <div className="tv-strip" data-testid="tv-strip">
      <Lockup sponsor={sponsor} presentedBy={frame.labels.presentedBy} />
    </div>
  );
}

/** The sponsor lockup itself, without the strip it sits in: the lead-in, then the sponsor's logo (or the org's colour as a swatch when it
 *  has none) and name. The board's strip and the wall's draw this one, so the two cannot drift. */
export function Lockup({ sponsor, presentedBy }: { sponsor: TvSponsor; presentedBy: string }): ReactElement {
  const swatch = hexOrNull(sponsor.colour);
  return (
    <>
      <span className="tv-spon-lead">{presentedBy}</span>
      <b className="tv-spon-name">
        {sponsor.logoUrl !== null ? (
          // A plain <img>: a TV frame is a fixed 16:9 canvas scaled as a whole (the overlay's sponsor card does the same).
          // eslint-disable-next-line @next/next/no-img-element
          <img className="tv-spon-logo" src={sponsor.logoUrl} alt="" />
        ) : swatch !== null ? (
          <i className="tv-spon-swatch" style={{ backgroundColor: swatch }} aria-hidden="true" />
        ) : null}
        {sponsor.name}
      </b>
    </>
  );
}

/** The watermark, the top clock/chip and the context line: the chrome of a screen that holds a court. */
export function Chrome({ frame, drawn }: { frame: TvFrame; drawn: TvState }): ReactElement {
  // The sport's own match clock (with its period, or a break's word) where it has one; else the time since the start.
  const own = drawn === "live" ? (frame.matchClock ?? null) : null;
  const clock = own?.reading ?? (drawn === "live" && frame.match?.elapsed != null ? formatClock(frame.match.elapsed) : null);
  const period = own?.period ?? null;
  return (
    <>
      <SeaznMark className="tv-mark" alt={frame.labels.brand} />
      <div className="tv-topr">
        {drawn === "live" ? <LiveChip frame={frame} className="tv-live" /> : null}
        {period !== null ? (
          <span className="tv-period" data-testid="tv-period">
            {period}
          </span>
        ) : null}
        {clock !== null ? (
          <span className="tv-clock" data-testid="tv-clock">
            {clock}
          </span>
        ) : null}
      </div>
      {frame.courtName !== "" ? (
        <div className={period === null ? "tv-ctx" : "tv-ctx tv-ctx-period"} data-testid="tv-ctx">
          <b>{frame.courtName}</b>
        </div>
      ) : null}
      <Strip frame={frame} />
    </>
  );
}
