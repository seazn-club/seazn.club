// The generic wall cell (hall TV Task 4, built on by Task 8's wall stage): the court board made small, so a lobby screen reads every
// court at a glance. A live court is its sport's surface with each side's figure in its half; an idle one is the dashed variant that
// says what is next, or that the court is free. A cell carries ITS OWN sport's palette (a mixed-sport hall reads at a glance), and
// it NEVER carries a QR: the wall is the one screen that shows every court, and the scoring QR belongs to one court's screen.
//
// `CourtWallCell` is the ONE composition (Task 5): a sport's cell is this one with its own surface (`Court`) and its own resting place
// for the serving dot (`dotAt`), as the board's `CourtBoard` is.
//
// The cell fills the box its grid gives it (a container in both axes: its type scales with the smaller side, so one rule serves a
// 3 by 2 wall and a 3 by 3 one) and holds no clock, no strip and no context line: the wall's own stage draws those once.
import type { ReactElement } from "react";
import { interpolate } from "@/lib/i18n-runtime";
import { nameEm } from "../shared/names";
import { SideName, widthStyle } from "../shared/side-name";
import { sideTonesOf } from "../shared/side-tones";
import type { TvFrame } from "../types";
import { CourtGlyph, type CourtDrawing } from "./court-glyph";
import { Half, LiveChip, drawnState, paletteStyle, rootAttrs, sideVars } from "./parts";

export function CourtWallCell({ frame, Court, dotAt }: { frame: TvFrame; Court: CourtDrawing; dotAt?: string }): ReactElement {
  const drawn = drawnState(frame);
  const match = frame.match;
  const live = drawn === "live" && match !== null;
  const tones = sideTonesOf(frame.sportKey);
  return (
    <div className="tv-cell" data-testid="tv-cell" data-idle={live ? "false" : "true"} {...rootAttrs(frame, drawn)} style={paletteStyle(frame.sportKey)}>
      <div className="tv-cell-in">
        <div className="tv-cell-head">
          {drawn === "unavailable" ? null : (
            <span className="tv-cell-name" data-testid="tv-cell-name">
              {frame.courtName}
            </span>
          )}
          {live ? <LiveChip frame={frame} className="tv-cell-live" /> : null}
        </div>
        <div className="tv-cell-stage">
          <div className="tv-cell-pitch">
            <Court className="tv-cell-court" />
            {live ? (
              <div className="tv-cell-halves">
                <Half i={0} match={match} frame={frame} dotAt={dotAt} />
                <Half i={1} match={match} frame={frame} dotAt={dotAt} />
              </div>
            ) : null}
          </div>
          {live ? null : (
            <div className="tv-cell-idle">
              {drawn === "unavailable" ? (
                <b className="tv-cell-word" data-testid="tv-cell-unavailable">
                  {frame.labels.unavailableTitle}
                </b>
              ) : drawn === "upnext" && match !== null ? (
                <div data-testid="tv-cell-next" style={widthStyle(Math.max(nameEm(match.sides[0].name), nameEm(`${frame.labels.versus} ${match.sides[1].name}`)))}>
                  <b className="tv-cell-word">
                    {frame.nextAt === null
                      ? frame.labels.next
                      : interpolate(frame.labels.nextAt, {
                          time: frame.nextAt,
                        })}
                  </b>
                  <SideName name={match.sides[0].name} className="tv-cell-vs" />
                  <SideName name={match.sides[1].name} lead={frame.labels.versus} className="tv-cell-vs" />
                </div>
              ) : (
                <b className="tv-cell-word" data-testid="tv-cell-free">
                  {frame.labels.free}
                </b>
              )}
            </div>
          )}
        </div>
        {live ? (
          <div className="tv-cell-names" style={widthStyle(Math.max(...match.sides.map((side) => nameEm(side.name))))}>
            <SideName name={match.sides[0].name} className="tv-cell-na" style={sideVars(match.sides[0], tones[0])} />
            <SideName name={match.sides[1].name} className="tv-cell-nb" style={sideVars(match.sides[1], tones[1])} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

// Called, not mounted, as `GenericBoard` is: the contract's hookless check calls it as a plain function.
export function GenericWallCell({ frame }: { frame: TvFrame }): ReactElement {
  return CourtWallCell({ frame, Court: CourtGlyph });
}
