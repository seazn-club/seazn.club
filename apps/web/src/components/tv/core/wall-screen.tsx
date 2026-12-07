"use client";
// A hall TV court WALL (hall TV court screens, Task 8; spec §5.3, §5.4, §6b): the client shell `/tv/{code}` mounts for a competition's wall
// link. The court shell's sibling (`tv-screen.tsx`), and it decides the same few things the same way: the page hands it the first paint
// (`init`, read on the server through the SAME door as the poll), `useWallLive` keeps it current by push or poll, the stage draws it, and
// the words, the locale and the clock all come in as plain props, so no dictionary ships to a TV.
//
// WHAT THIS SHELL OWNS (and the stage must not):
//  - the page clock (`useWallPage`), keyed on the page COUNT: a poll hands over a new view object every read, which must not restart it;
//  - the words of an unavailable wall: a wall that WAS shown and now is not (`replaced`: the organiser replaced or switched off its link)
//    says so; a wall that never was says the plain unavailable words;
//  - reduced motion (the viewer's media query, read once) and the pointer and the kiosk chrome (one idle clock, as the board's).
//
// NO SCORING LINK, NO ORIGIN. A wall has no QR, so there is no scoring path to turn into a URL and the shell is handed no origin; the
// feed's `scoring` is ignored, and the code is a prop that is never drawn.
import type { ReactElement } from "react";
import { usePrefersReducedMotion } from "@/components/ui/use-prefers-reduced-motion";
import type { Locale } from "@/lib/i18n-constants";
import type { WallView } from "@/server/tv/court-view";
import type { TvLabels } from "../designs/types";
import { KioskControls, useIdleReveal, type ActivitySource, type FullscreenEnv } from "@/components/kiosk/kiosk-controls";
import type { KioskWords } from "@/components/kiosk/kiosk-words";
import type { TvReplacedWords, TvWallWords } from "./tv-labels";
import { labelsFor } from "./tv-screen";
import { useWallLive } from "./use-wall-live";
import { useWallPage } from "./use-wall-page";
import { WallStage, wallPageCountOf } from "./wall-stage";
import type { WakeLockEnv } from "@/components/kiosk/wake-lock";

export interface WallScreenProps {
  /** The wall's code: the poll's and the push's key. Never drawn. */
  code: string;
  /** The first paint, read on the server, and the server's clock (what the view's `nextRefreshAt` is measured against). */
  init: { view: WallView; serverTime: string };
  /** Push (the org has `realtime`) or the 10 s poll. */
  realtime: boolean;
  /** The dictionary's tag (en, es, fr, nl), never the browser's: the wall's words and its cells' clocks are in it. */
  locale: Locale;
  labels: TvLabels;
  replacedLabels: TvReplacedWords;
  words: TvWallWords;
  chrome: KioskWords;
  /** Test seams. Absent, the real browser's. */
  seams?: { live?: Parameters<typeof useWallLive>[2]; activity?: ActivitySource; fullscreen?: FullscreenEnv; wakeLock?: () => WakeLockEnv };
}

export function WallScreen({ code, init, realtime, locale, labels, replacedLabels, words, chrome, seams }: WallScreenProps): ReactElement {
  const live = useWallLive({ view: init.view, serverTime: init.serverTime }, { code, realtime }, seams?.live);
  const reducedMotion = usePrefersReducedMotion();
  const revealed = useIdleReveal(seams?.activity);
  const page = useWallPage(wallPageCountOf(live.view));
  return (
    <main lang={locale} className="tv-screen" data-testid="tv-screen" data-revealed={revealed ? "true" : "false"}>
      <WallStage
        view={live.view}
        page={page}
        health={live.health}
        labels={labelsFor(labels, replacedLabels, live.replaced)}
        words={words}
        locale={locale}
        reducedMotion={reducedMotion}
      />
      <KioskControls chrome={chrome} revealed={revealed} placement="top" fullscreenEnv={seams?.fullscreen} wakeLockEnv={seams?.wakeLock} />
    </main>
  );
}
