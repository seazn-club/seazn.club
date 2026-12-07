// The generic design's non-live screens (spec §5.2, §6b): between matches, the day over, and a link that opens nothing. A sport's own
// design draws its own LIVE board and reuses these. None of them holds a countdown (no field of the frame can: the read model has
// none), and the unavailable one holds none of the organisation's data.
import type { ReactElement } from "react";
import { ScoringQr } from "../shared/scoring-qr";
import { sideTonesOf } from "../shared/side-tones";
import type { TvFrame, TvState } from "../types";
import { CourtGlyph, type CourtDrawing } from "./court-glyph";
import { Chrome, paletteStyle, rootAttrs, sideVars } from "./parts";

/** The root every board screen shares: a 16:9 container carrying the sport's palette and the state the sheet keys on. */
export function BoardRoot({ frame, drawn, qr, children }: { frame: TvFrame; drawn: TvState; qr: string | null; children: React.ReactNode }): ReactElement {
  return (
    <div className="tv-board" data-testid="tv-board" {...rootAttrs(frame, drawn)} data-qr={qr === null ? "off" : "on"} style={paletteStyle(frame.sportKey)}>
      <div className="tv-floor" aria-hidden="true" />
      {children}
    </div>
  );
}

/** Up next: the two sides of the next match on this court, plain. The scheduled time and a countdown are not here by design. `Court` is the
 *  sport's own surface, drawn as the ghost behind the words (the generic glyph by default). */
export function UpNextScreen({ frame, qr, Court = CourtGlyph }: { frame: TvFrame; qr: string | null; Court?: CourtDrawing }): ReactElement {
  const match = frame.match;
  const tones = sideTonesOf(frame.sportKey);
  return (
    <BoardRoot frame={frame} drawn="upnext" qr={qr}>
      <Court className="tv-ghost" />
      <Chrome frame={frame} drawn="upnext" />
      <div className="tv-upnext" data-testid="tv-upnext">
        <p className="tv-upnext-lead">{frame.labels.upNext}</p>
        {match !== null ? (
          <div className="tv-vs">
            <div className="tv-vs-side" style={sideVars(match.sides[0], tones[0])}>
              <b>{match.sides[0].name}</b>
            </div>
            <span className="tv-vs-mark">{frame.labels.versus}</span>
            <div className="tv-vs-side" style={sideVars(match.sides[1], tones[1])}>
              <b>{match.sides[1].name}</b>
            </div>
          </div>
        ) : (
          <p className="tv-free">{frame.labels.free}</p>
        )}
      </div>
      {qr !== null ? <ScoringQr url={qr} labels={frame.labels} /> : null}
    </BoardRoot>
  );
}

/** The day over on this court. The read model carries no table for it yet, so the screen says so in the caller's words and holds the
 *  court and sponsor, rather than draw a table nobody gave it. */
export function StandingsScreen({ frame, Court = CourtGlyph }: { frame: TvFrame; Court?: CourtDrawing }): ReactElement {
  return (
    <BoardRoot frame={frame} drawn="standings" qr={null}>
      <Court className="tv-ghost" />
      <Chrome frame={frame} drawn="standings" />
      <div className="tv-standings" data-testid="tv-standings">
        <h2 className="tv-title">{frame.labels.standingsTitle}</h2>
        <p className="tv-note">{frame.labels.standingsBody}</p>
      </div>
    </BoardRoot>
  );
}

/** A link that opens nothing. Neutral by construction: the caller's two sentences, the product's mark, and nothing of the court, the
 *  event or the sponsor, whatever the frame carries (a stale frame must not leak a name onto a replaced screen). */
export function UnavailableScreen({ frame }: { frame: TvFrame }): ReactElement {
  return (
    <BoardRoot frame={frame} drawn="unavailable" qr={null}>
      <div className="tv-mark" data-testid="tv-mark">
        {frame.labels.brand}
      </div>
      <div className="tv-unavailable" data-testid="tv-unavailable">
        <h2 className="tv-msg-title">{frame.labels.unavailableTitle}</h2>
        <p className="tv-msg-body">{frame.labels.unavailableBody}</p>
      </div>
    </BoardRoot>
  );
}
