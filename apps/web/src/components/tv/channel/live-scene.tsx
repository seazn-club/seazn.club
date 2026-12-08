// A match in play, on the sport's own court board, in a 16:9 box under the channel's frame. The board is handed a frame with no
// scoring link and no sponsor (the channel never shows a QR, and the frame has the sponsor strip); the sheet takes the board's
// own mark off. The board itself is the caller's to look up (`designFor(live.sportKey).Board`): the design table and the QR
// encoder the boards import stay out of this folder's drawing code (`designs/__tests__/import-boundary.test.ts`).
import type { ReactElement } from "react";
import { buildTvFrame } from "../core/build-tv-frame";
import type { ChannelLive, CourtView, TvDesign, TvHealth, TvLabels, TvMatchClock } from "./types";

export interface LiveSceneProps {
  live: ChannelLive;
  tvLabels: TvLabels;
  locale: string;
  /** The sport's own match clock as the caller ticks it, or null: a public screen shows no running time at all, so it hands
   *  null here and a match whose `elapsed` is null. */
  matchClock: TvMatchClock | null;
  health: TvHealth;
  reducedMotion: boolean;
  Board: TvDesign["Board"];
}

export function LiveScene({ live, tvLabels, locale, matchClock, health, reducedMotion, Board }: LiveSceneProps): ReactElement {
  const view: CourtView = {
    state: "live",
    sportKey: live.sportKey,
    courtName: live.courtName,
    match: live.match,
    realtime: false,
    palette: { sportKey: live.sportKey },
    scoringQr: { enabled: false, fixtureId: null },
    competitionId: "",
    divisionIds: [],
    nextRefreshAt: null,
    nextAt: null,
    timeZone: null,
    standings: null,
    sponsor: null,
  };
  const frame = buildTvFrame(view, { health }, { scoringQr: null }, { labels: tvLabels, locale, matchClock, reducedMotion });
  return (
    <div className="tvc-live" data-testid="tvc-live">
      <div className="tvc-live-box">
        <Board frame={frame} />
      </div>
    </div>
  );
}
