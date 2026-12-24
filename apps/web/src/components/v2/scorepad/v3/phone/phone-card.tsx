// The little card, wherever the phone pad draws one: on a key, on a team's line, on a half. Always with its light edge: a red card on the ground of a
// key has a contrast of 2.6 without it.
import type { ReactNode } from "react";

const CARD_TONE = { caution: "pad-tone-caution", dismissal: "pad-tone-dismissal" } as const;

/** `says` is read out: leave it away where the words beside the card say it. `className` is its size. */
export function PhoneCard({ look, says, className = "h-[17px] w-3" }: { look: "caution" | "dismissal"; says?: string; className?: string }): ReactNode {
  return (
    <span data-role="phone-card" className={`${CARD_TONE[look]} ${className} shrink-0 rounded-sm border border-phone-line bg-[var(--pad-tone)]`}>
      {says !== undefined && <span className="sr-only">{says}</span>}
    </span>
  );
}
