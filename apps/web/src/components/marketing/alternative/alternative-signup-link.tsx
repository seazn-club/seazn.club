"use client";

import type { ReactNode } from "react";
import { EVENTS, track } from "@/lib/analytics";
import { alternativeSignupHref, type AlternativeTool } from "@/lib/alternatives";

/** The page's one action. The campaign names the tool (`alternative-challonge`), so a sign-up can be traced to the page it came from. */
export function AlternativeSignupLink({
  tool,
  placement,
  className,
  children,
}: {
  tool: AlternativeTool;
  placement: "hero" | "closing";
  className: string;
  children: ReactNode;
}) {
  return (
    <a
      className={className}
      href={alternativeSignupHref(tool)}
      data-testid={`alternative-signup-${placement}`}
      onClick={() => track(EVENTS.ALTERNATIVE_SIGNUP_CLICKED, { tool, placement })}
    >
      {children}
    </a>
  );
}
