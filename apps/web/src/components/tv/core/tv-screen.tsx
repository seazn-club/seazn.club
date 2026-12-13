"use client";
// A hall TV screen (hall TV court screens, Task 7; spec §5.3, §6b): the client shell `/tv/{code}` mounts. It owns the one thing the
// server cannot: a screen that stays current. The page hands it the first paint (`init`, read on the server through the SAME door as the
// poll); `useCourtLive` keeps it current by push or poll; `buildTvFrame` folds what the screen knows into the frame; and the stage draws
// it. The words, the locale and the origin all come in as plain props, so no dictionary ships to a TV.
//
// WHAT THIS SHELL DECIDES (and a design must not):
//  - the scoring URL: the view endpoint hands a PATH (`/score/dl_...`), and the QR needs a full URL, so the origin the page was
//    served from is put in front of it here, once. A path that is not a path (or no scoring link at all) is no QR.
//  - the words of an unavailable screen: a screen that WAS a board and now is not (`replaced`: the organiser replaced or switched
//    off its link) says so; a screen that never was one says the plain unavailable words.
//  - reduced motion: the viewer's media query, read once here (`usePrefersReducedMotion`), handed to the frame.
//  - the match clock: the view's `elapsed` is a number at the server's read; the shell counts on from its arrival (`use-match-clock.ts`)
//    and hands the frame the number to draw, so a design only draws. A sport with a clock of its own has that instead
//    (`use-court-clock.ts`: the stream overlay's clock and words, ticked here).
//  - the pointer and the kiosk chrome: shown for a few seconds after load and after any input, hidden after.
//  - the sponsor lockup: the view's own `sponsor` (the producer is `server/tv/sponsor.ts`), so the strip follows the feed like the score
//    does; a view from a server a deploy behind has none, and a screen that opens nothing never draws one (`buildTvFrame`).
//  - a code that is a WALL's or a SLIDESHOW's: a throttled first paint reads nothing, so it cannot know its kind and is handed the neutral
//    court-shaped screen; the read that recovers it answers a wall's view or a channel's, which this shell cannot draw. It keeps drawing
//    what it was handed and asks the page to load again (the page, no longer throttled, draws it: `wall-screen.tsx`, `channel-screen.tsx`).
//
// The code and the scoring path are PROPS and are never drawn as text: the QR symbol carries the link (a design's `ph-no-capture` slot),
// and nothing here puts either into an attribute, a title or a label.
import { useEffect, useState, type ReactElement } from "react";
import { t } from "@/lib/i18n-runtime";
import { usePrefersReducedMotion } from "@/components/ui/use-prefers-reduced-motion";
import type { Locale } from "@/lib/i18n-constants";
import type { CourtView } from "@/server/tv/court-view";
import type { TvScoring } from "@/server/tv/view-endpoint";
import type { TvLabels } from "../designs/types";
import { buildTvFrame, type TvScoringLink } from "./build-tv-frame";
import { KioskControls, useIdleReveal, type ActivitySource, type FullscreenEnv } from "@/components/kiosk/kiosk-controls";
import type { KioskWords } from "@/components/kiosk/kiosk-words";
import type { TvClockWords, TvReplacedWords } from "./tv-labels";
import { TvStage } from "./tv-stage";
import { useCourtClock } from "./use-court-clock";
import { useCourtLive } from "./use-court-live";
import { useMatchClock } from "./use-match-clock";
import type { WakeLockEnv } from "@/components/kiosk/wake-lock";

/** The full scoring URL for the link the view endpoint handed (`/score/dl_...`), or null when there is none to draw: no link, or a path
 *  that does not start with a single slash (a protocol-relative `//host` would make the origin a different site's). */
export function scoringUrlOf(origin: string, scoring: TvScoring | null): TvScoringLink | null {
  if (scoring === null || !scoring.path.startsWith("/") || scoring.path.startsWith("//")) return null;
  return { fixtureId: scoring.fixtureId, url: `${origin.replace(/\/+$/, "")}${scoring.path}` };
}

/** The labels a screen draws: the plain words, or, once the link was replaced, the two unavailable words swapped for the replaced ones. */
export function labelsFor(labels: TvLabels, replacedLabels: TvReplacedWords, replaced: boolean): TvLabels {
  return replaced ? { ...labels, ...replacedLabels } : labels;
}

export interface TvScreenProps {
  /** The screen's code: the poll's and the push's key. Never drawn. */
  code: string;
  /** The first paint, read on the server: the view, the scoring link that came with it, and the server's clock (what the view's
   *  `nextRefreshAt` is measured against, since a TV's own clock is often wrong). */
  init: { view: CourtView; scoring: TvScoring | null; serverTime: string };
  /** Push (the org has `realtime`) or the poll. */
  realtime: boolean;
  /** The origin the scoring path is a path of (the one the page was served from). */
  origin: string;
  /** The dictionary's tag (en, es, fr, nl), never the browser's: the screen's words and its clock are in it. */
  locale: Locale;
  labels: TvLabels;
  replacedLabels: TvReplacedWords;
  /** The overlay's words for a match clock's period, interval and shoot-out (`tvClockWordsFrom`). */
  clockWords: TvClockWords;
  chrome: KioskWords;
  /** Test seams. Absent, the real browser's. */
  seams?: {
    live?: Parameters<typeof useCourtLive>[2];
    activity?: ActivitySource;
    fullscreen?: FullscreenEnv;
    wakeLock?: () => WakeLockEnv;
    reload?: () => void;
  };
}

/** Whether a read answered a READY wall's view (it holds `courts` and its state is "ready") on a screen that is drawing a court's: the code's
 *  kind was unknown at first paint. The neutral answer (a link that opens nothing: revoked, regenerated, archived) is a court's unavailable
 *  view and a wall's spread into one, so it holds `courts: []` too and is NOT a wall (same predicate as `isWallView` in server/tv/tv-page.ts). */
const isWallView = (view: unknown): boolean =>
  typeof view === "object" && view !== null && Array.isArray((view as { courts?: unknown }).courts) && (view as { state?: unknown }).state === "ready";

/** Whether a read answered a slideshow's LIVE channel (it holds `divisions` and its state is "on_air"). The neutral answer holds `divisions: []`
 *  too and is NOT one: the same trap as the wall's `courts`, kept out the same way, by the state. */
const isChannelView = (view: unknown): boolean =>
  typeof view === "object" && view !== null && Array.isArray((view as { divisions?: unknown }).divisions) && (view as { state?: unknown }).state === "on_air";

const browserReload = (): void => window.location.reload();

export function TvScreen({ code, init, realtime, origin, locale, labels, replacedLabels, clockWords, chrome, seams }: TvScreenProps): ReactElement {
  const live = useCourtLive(init, { code, realtime }, seams?.live);
  const reducedMotion = usePrefersReducedMotion();
  const revealed = useIdleReveal(seams?.activity);
  // The seam the screen STARTED with (as `useIdleReveal` keeps its source): a default parameter is inlined by the production minifier as a
  // fresh function per render, which an effect keyed on it would re-run for every render.
  const [reload] = useState(() => seams?.reload ?? browserReload);
  const elsewhere = isWallView(live.view) || isChannelView(live.view);
  useEffect(() => {
    if (elsewhere) reload();
  }, [elsewhere, reload]);
  // A wall's or a channel's view is never drawn as a court's: the screen holds what the page handed it until the page is loaded again.
  const view = elsewhere ? init.view : live.view;
  // Only a live match runs a clock; the same device clock as the feed's.
  const clock = useMatchClock(view.state === "live" ? (view.match?.elapsed ?? null) : null, live.receivedAt, seams?.live?.now);
  const matchClock = useCourtClock({
    // `clock` is absent on a view from a server a deploy behind.
    facts: view.state === "live" ? (view.match?.clock ?? null) : null,
    fixtureId: view.match?.fixtureId ?? null,
    sportKey: view.sportKey,
    serverTime: live.serverTime,
    receivedAt: live.receivedAt,
    msg: (key, vars) => t(clockWords, key, vars),
  });
  const frame = buildTvFrame(
    view.state === "live" && view.match !== null ? { ...view, match: { ...view.match, elapsed: clock } } : view,
    { health: live.health },
    { scoringQr: scoringUrlOf(origin, live.scoring) },
    // `sponsor` is absent on a view from a server a deploy behind (`?? undefined`); an unavailable screen draws none either way.
    { labels: labelsFor(labels, replacedLabels, live.replaced), locale, reducedMotion, matchClock, ...(view.sponsor == null ? {} : { sponsor: view.sponsor }) },
  );
  return (
    <main lang={locale} className="tv-screen" data-testid="tv-screen" data-revealed={revealed ? "true" : "false"}>
      <TvStage frame={frame} />
      <KioskControls chrome={chrome} revealed={revealed} fullscreenEnv={seams?.fullscreen} wakeLockEnv={seams?.wakeLock} />
    </main>
  );
}
