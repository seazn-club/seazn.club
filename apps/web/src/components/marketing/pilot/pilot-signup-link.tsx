"use client";

import type { ReactNode } from "react";
import { EVENTS, track } from "@/lib/analytics";
import { PILOT_SIGNUP_HREF, type PilotSportKey } from "@/lib/pilot";

/** The page's one action. The campaign names the sport (`pilot-badminton`), so a sign-up can be traced to the page it came from. */
export function PilotSignupLink({
  sport,
  placement,
  className,
  children,
}: {
  sport: PilotSportKey;
  placement: "hero" | "closing";
  className: string;
  children: ReactNode;
}) {
  return (
    <a
      className={className}
      href={`${PILOT_SIGNUP_HREF}-${sport}`}
      data-testid={`pilot-signup-${placement}`}
      onClick={() => track(EVENTS.PILOT_SIGNUP_CLICKED, { sport, placement })}
    >
      {children}
    </a>
  );
}
