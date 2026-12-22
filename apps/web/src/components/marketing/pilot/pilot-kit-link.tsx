"use client";

import type { ReactNode } from "react";
import { EVENTS, track } from "@/lib/analytics";
import { pilotKitHref, type PilotSportKey } from "@/lib/pilot";

/** The quiet link under the closing button, to the affiliate kit in the page's language. */
export function PilotKitLink({ lang, sport, children }: { lang: string; sport: PilotSportKey; children: ReactNode }) {
  return (
    <a href={pilotKitHref(lang, sport)} data-testid="pilot-kit-link" onClick={() => track(EVENTS.PILOT_KIT_CLICKED, { sport })}>
      {children}
    </a>
  );
}
