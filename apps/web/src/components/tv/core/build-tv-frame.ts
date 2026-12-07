// The core's ONE hand-off to a design (hall TV Task 4; the overlay's `core/build-frame.ts`): everything the screen knows, folded into the
// `TvFrame` a design draws from. PURE: no React, no clock, no fetch, so what a design is handed is a function of these inputs alone.
//
// It holds the ONE credential-shaped input to the line. The scoring URL is a live scoring link for a court's current match, so a QR is
// drawn only for the match the READ MODEL says can be scored now (`view.scoringQr.fixtureId`, set only while the screen's switch is
// on and the match shown can be scored), never for whatever URL a caller kept in state: when the match ends, or the organiser
// switches the QR off, the next view carries no fixture and the QR is gone with it (plan Review Focus 4), and the next match's URL
// is a different one the caller fetches (`getScoringQrUrl`).
import type { CourtView } from "@/server/tv/court-view";
import type { TvFrame, TvLabels, TvSponsor } from "../designs/types";
import type { CourtLive } from "./types";

export interface TvFrameExtras {
  labels: TvLabels;
  /** The viewer's `prefers-reduced-motion`, resolved by the caller (the one place a media query is read). Default off. */
  reducedMotion?: boolean;
  /** The presenting sponsor, if the competition has one. Never carried on an unavailable screen. */
  sponsor?: TvSponsor;
}

/** A link a QR can be drawn for at all: a non-blank string. (Whether the encoder can hold it is the design's own check; the frame never
 *  carries an empty string or a non-string, which a caller bug or a bad cast could otherwise hand a hookless design.) */
const usable = (url: unknown): url is string => typeof url === "string" && url.trim() !== "";

export function buildTvFrame(view: CourtView, live: CourtLive, urls: { scoringQr: string | null }, extras: TvFrameExtras): TvFrame {
  const match = view.state === "unavailable" ? null : view.match;
  const scorable = (view.state === "live" || view.state === "upnext") && match !== null && view.scoringQr.fixtureId === match.fixtureId;
  const frame: TvFrame = {
    sportKey: view.sportKey,
    state: view.state,
    courtName: view.courtName,
    match,
    reducedMotion: extras.reducedMotion ?? false,
    qr: { scoring: scorable && usable(urls.scoringQr) ? urls.scoringQr : null },
    health: live.health,
    labels: extras.labels,
  };
  // An unavailable screen holds none of the organisation's data: no sponsor either.
  if (extras.sponsor !== undefined && view.state !== "unavailable") frame.sponsor = extras.sponsor;
  return frame;
}
