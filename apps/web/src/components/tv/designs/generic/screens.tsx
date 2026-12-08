// The generic design's non-live screens (spec §5.2, §6b): between matches, the day over, and a link that opens nothing. A sport's own
// design draws its own LIVE board and reuses these. None of them holds a countdown (no field of the frame can: the read model has
// none), and the unavailable one holds none of the organisation's data.
import type { CSSProperties, ReactElement } from "react";
import { interpolate } from "@/lib/i18n-runtime";
import { versusFit } from "../shared/names";
import { ScoringQr } from "../shared/scoring-qr";
import { SeaznMark } from "../shared/seazn-mark";
import { SideName, widthStyle } from "../shared/side-name";
import { sideTonesOf } from "../shared/side-tones";
import type { TvFrame, TvState } from "../types";
import { CourtGlyph, type CourtDrawing } from "./court-glyph";
import { Chrome, TvStandingsTable, paletteStyle, rootAttrs, sideVars } from "./parts";

/** The root every board screen shares: a 16:9 container carrying the sport's palette and the state the sheet keys on. */
export function BoardRoot({ frame, drawn, qr, children }: { frame: TvFrame; drawn: TvState; qr: string | null; children: React.ReactNode }): ReactElement {
  return (
    <div className="tv-board" data-testid="tv-board" {...rootAttrs(frame, drawn)} data-qr={qr === null ? "off" : "on"} style={paletteStyle(frame.sportKey)}>
      <div className="tv-floor" aria-hidden="true" />
      {children}
    </div>
  );
}

/** Up next: the two sides of the next match on this court, plain, and when it is planned for (the frame's `nextAt`, a clock time, in the
 *  caller's "scheduled for" words) when the read model gave one. A countdown is not here by design: no field of the frame can hold one.
 *  `Court` is the sport's own surface, drawn as the ghost behind the words (the generic glyph by default). */
export function UpNextScreen({ frame, qr, Court = CourtGlyph }: { frame: TvFrame; qr: string | null; Court?: CourtDrawing }): ReactElement {
  const match = frame.match;
  const tones = sideTonesOf(frame.sportKey);
  const fit = versusFit(match?.sides[0].name ?? "", match?.sides[1].name ?? "", qr !== null);
  return (
    <BoardRoot frame={frame} drawn="upnext" qr={qr}>
      <Court className="tv-ghost" />
      <Chrome frame={frame} drawn="upnext" />
      <div className="tv-upnext" data-testid="tv-upnext">
        <p className="tv-upnext-lead">{frame.labels.upNext}</p>
        {match !== null ? (
          <>
            <div
              className="tv-vs"
              data-share={fit.share === null ? undefined : "true"}
              style={{ ...widthStyle(fit.em), ...(fit.share === null ? {} : ({ "--tv-vs-share": fit.share } as CSSProperties)) }}
            >
              <div className="tv-vs-side" style={sideVars(match.sides[0], tones[0])}>
                <SideName as="b" name={match.sides[0].name} className="tv-vs-name" />
              </div>
              <span className="tv-vs-mark">{frame.labels.versus}</span>
              <div className="tv-vs-side" style={sideVars(match.sides[1], tones[1])}>
                <SideName as="b" name={match.sides[1].name} className="tv-vs-name" />
              </div>
            </div>
            {frame.nextAt !== null ? (
              <p className="tv-note tv-upnext-at" data-testid="tv-upnext-at">
                {interpolate(frame.labels.upNextAt, { time: frame.nextAt })}
              </p>
            ) : null}
          </>
        ) : (
          <p className="tv-free">{frame.labels.free}</p>
        )}
      </div>
      <ScoringQr url={qr} labels={frame.labels} />
    </BoardRoot>
  );
}

/** The day over on this court: the compact table of the division it played (the frame's `standings`), under the division's name and, for
 *  a group, its pool. A court with no table (a knockout, an empty table) keeps the message in the caller's words: it holds the court and
 *  sponsor and draws no table nobody gave it. */
export function StandingsScreen({ frame, Court = CourtGlyph }: { frame: TvFrame; Court?: CourtDrawing }): ReactElement {
  const standings = frame.standings;
  return (
    <BoardRoot frame={frame} drawn="standings" qr={null}>
      <Court className="tv-ghost" />
      <Chrome frame={frame} drawn="standings" />
      <div className="tv-standings" data-testid="tv-standings" data-table={standings === null ? "off" : "on"}>
        <h2 className="tv-title">{frame.labels.standingsTitle}</h2>
        {standings === null ? (
          <p className="tv-note">{frame.labels.standingsBody}</p>
        ) : (
          <>
            <p className="tv-standings-for" data-testid="tv-standings-for">
              {standings.pool === null
                ? standings.divisionName
                : `${standings.divisionName} · ${interpolate(frame.labels.standingsPool, { key: standings.pool })}`}
            </p>
            <TvStandingsTable frame={frame} />
          </>
        )}
      </div>
    </BoardRoot>
  );
}

/** A link that opens nothing. Neutral by construction: the caller's two sentences, the product's mark, and nothing of the court, the
 *  event or the sponsor, whatever the frame carries (a stale frame must not leak a name onto a replaced screen). */
export function UnavailableScreen({ frame }: { frame: TvFrame }): ReactElement {
  return (
    <BoardRoot frame={frame} drawn="unavailable" qr={null}>
      <SeaznMark className="tv-mark" alt={frame.labels.brand} />
      <div className="tv-unavailable" data-testid="tv-unavailable">
        <h2 className="tv-msg-title">{frame.labels.unavailableTitle}</h2>
        <p className="tv-msg-body">{frame.labels.unavailableBody}</p>
      </div>
    </BoardRoot>
  );
}
