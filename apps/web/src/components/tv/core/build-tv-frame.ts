// The core's ONE hand-off to a design (hall TV Task 4; the overlay's `core/build-frame.ts`): everything the screen knows, folded into the
// `TvFrame` a design draws from. PURE: no React, no clock, no fetch, so what a design is handed is a function of these inputs alone.
//
// It holds the ONE credential-shaped input to the line. The scoring URL is a live scoring link for ONE match, so it is held three times:
//  - to the VIEW: a QR is drawn only for the match the READ MODEL says can be scored now (`view.scoringQr.fixtureId`, set only while the
//    screen's switch is on and the match shown can be scored), never for whatever a caller kept in state: when the match ends, or the
//    organiser switches the QR off, the next view carries no fixture and the QR is gone with it (plan Review Focus 4);
//  - to ITSELF: the link names the fixture it was minted for (`TvScoringLink.fixtureId`, as the view endpoint hands it), and is drawn
//    only on the frame of THAT match. A screen that has fetched the next match's view but still holds the previous match's link (a
//    refetch is two reads, and a hook keeps the last link between them) would otherwise draw a dead QR beside the next match's names.
//    The next match's link is a different one the endpoint hands the screen (`getScoringQrUrl`);
//  - to the FEED: a screen that has lost its feed (`offline`, three silent polls) shows a board nobody can vouch for, and a link that may
//    have been retired meanwhile, so the QR goes with the "Live" chip (owner ruling, Task 7 review). A screen that is only `stale`
//    ("reconnecting", a hiccup) keeps it: the match is still on, and a QR that flickers off and on is worse than one that stays.
import { formatPublicInstant } from "@/lib/public-date-locale";
import type { CourtView } from "@/server/tv/court-view";
import type { TvFrame, TvLabels, TvMatchClock, TvSponsor } from "../designs/types";
import type { CourtLive } from "./types";

export interface TvFrameExtras {
  labels: TvLabels;
  /** The viewer's locale (the dictionary's own tag: en, es, fr, nl): the clock time up next is written in it, 24-hour as that locale reads. */
  locale: string;
  /** The viewer's `prefers-reduced-motion`, resolved by the caller (the one place a media query is read). Default off. */
  reducedMotion?: boolean;
  /** The presenting sponsor, if the competition has one. Never carried on an unavailable screen. */
  sponsor?: TvSponsor;
  /** The live match's own clock, ticked by the caller (`use-court-clock.ts`). Carried on a live screen only. */
  matchClock?: TvMatchClock | null;
}

/** A link a QR can be drawn for at all: a non-blank string. (Whether the encoder can hold it is the design's own check; the frame never
 *  carries an empty string or a non-string, which a caller bug or a bad cast could otherwise hand a hookless design.) */
const usable = (url: unknown): url is string => typeof url === "string" && url.trim() !== "";

/** The clock time a match up next starts at, in its venue's zone and the viewer's locale ("14:50"); null when there is none to say: no
 *  instant, no zone, a zone `Intl` does not know (`formatPublicInstant` would read it as UTC: a guessed clock, which a hall screen must
 *  never print), or an instant that is not a time. */
function clockAt(locale: string, instant: string | null, zone: string | null): string | null {
  if (instant === null || zone === null) return null;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
  } catch {
    return null;
  }
  return formatPublicInstant(locale, zone, instant, {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** A scoring link and the fixture it was minted for: the view endpoint's `scoring`, with its path made into a full URL. */
export interface TvScoringLink {
  fixtureId: string;
  url: string;
}

export function buildTvFrame(view: CourtView, live: CourtLive, urls: { scoringQr: TvScoringLink | null }, extras: TvFrameExtras): TvFrame {
  const match = view.state === "unavailable" ? null : view.match;
  const scorable = (view.state === "live" || view.state === "upnext") && match !== null && view.scoringQr.fixtureId === match.fixtureId;
  const link = urls.scoringQr;
  const ownMatch = link !== null && match !== null && link.fixtureId === match.fixtureId;
  const frame: TvFrame = {
    sportKey: view.sportKey,
    state: view.state,
    courtName: view.courtName,
    match,
    matchClock: view.state === "live" && match !== null ? (extras.matchClock ?? null) : null,
    // The view is JSON off the wire, possibly from a server a deploy behind this script: a field it predates reads as absent (`?? null`).
    nextAt: view.state === "upnext" && match !== null ? clockAt(extras.locale, view.nextAt ?? null, view.timeZone ?? null) : null,
    standings: view.state === "standings" ? (view.standings ?? null) : null,
    reducedMotion: extras.reducedMotion ?? false,
    qr: { scoring: scorable && ownMatch && usable(link.url) && live.health !== "offline" ? link.url : null },
    health: live.health,
    labels: extras.labels,
  };
  // An unavailable screen holds none of the organisation's data: no sponsor either.
  if (extras.sponsor !== undefined && view.state !== "unavailable") frame.sponsor = extras.sponsor;
  return frame;
}
