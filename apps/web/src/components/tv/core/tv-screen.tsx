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
//  - the pointer and the kiosk chrome: shown for a few seconds after load and after any input, hidden after.
//
// The code and the scoring path are PROPS and are never drawn as text: the QR symbol carries the link (a design's `ph-no-capture` slot),
// and nothing here puts either into an attribute, a title or a label.
import type { ReactElement } from "react";
import { usePrefersReducedMotion } from "@/components/ui/use-prefers-reduced-motion";
import type { Locale } from "@/lib/i18n-constants";
import type { CourtView } from "@/server/tv/court-view";
import type { TvScoring } from "@/server/tv/view-endpoint";
import type { TvLabels } from "../designs/types";
import { buildTvFrame, type TvScoringLink } from "./build-tv-frame";
import { KioskControls, useIdleReveal, type ActivitySource, type FullscreenEnv } from "./kiosk-controls";
import type { TvChromeWords, TvReplacedWords } from "./tv-labels";
import { TvStage } from "./tv-stage";
import { useCourtLive } from "./use-court-live";
import type { WakeLockEnv } from "./wake-lock";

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
  /** Push (the org has `realtime`) or the 10 s poll. */
  realtime: boolean;
  /** The origin the scoring path is a path of (the one the page was served from). */
  origin: string;
  /** The dictionary's tag (en, es, fr, nl), never the browser's: the screen's words and its clock are in it. */
  locale: Locale;
  labels: TvLabels;
  replacedLabels: TvReplacedWords;
  chrome: TvChromeWords;
  /** Test seams. Absent, the real browser's. */
  seams?: { live?: Parameters<typeof useCourtLive>[2]; activity?: ActivitySource; fullscreen?: FullscreenEnv; wakeLock?: () => WakeLockEnv };
}

export function TvScreen({ code, init, realtime, origin, locale, labels, replacedLabels, chrome, seams }: TvScreenProps): ReactElement {
  const live = useCourtLive(init, { code, realtime }, seams?.live);
  const reducedMotion = usePrefersReducedMotion();
  const revealed = useIdleReveal(seams?.activity);
  const frame = buildTvFrame(live.view, { health: live.health }, { scoringQr: scoringUrlOf(origin, live.scoring) }, { labels: labelsFor(labels, replacedLabels, live.replaced), locale, reducedMotion });
  return (
    <main lang={locale} className="tv-screen" data-testid="tv-screen" data-revealed={revealed ? "true" : "false"}>
      <TvStage frame={frame} />
      <KioskControls chrome={chrome} revealed={revealed} fullscreenEnv={seams?.fullscreen} wakeLockEnv={seams?.wakeLock} />
    </main>
  );
}
