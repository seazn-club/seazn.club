// The card, wherever the phone pad draws one: on a key, on a team's line, on a half. A little card, or the shape the official shows. Always with its
// light edge: a red card on the ground of a key has a contrast of 2.6 without it.
import type { ReactNode } from "react";
import type { PhoneCardFace } from "./types";

const CARD_TONE = { advisory: "pad-tone-advisory", caution: "pad-tone-caution", dismissal: "pad-tone-dismissal" } as const;
/** In a box of 20 by 20, with room for half the edge. */
const SHAPE = {
  triangle: <path d="M10 2 18.6 17.6H1.4z" />,
  square: <rect x="2.2" y="2.2" width="15.6" height="15.6" rx="1" />,
  circle: <circle cx="10" cy="10" r="8.2" />,
} as const;

/** `says` is read out: leave it away where the words beside the card say it. `className` is its size. */
export function PhoneCard({ look, shape, says, className = shape === undefined ? "h-[17px] w-3" : "size-[17px]" }: PhoneCardFace & { says?: string; className?: string }): ReactNode {
  const drawn = shape === undefined ? "rounded-sm border border-phone-line bg-[var(--pad-tone)]" : "";
  return (
    <span data-role="phone-card" className={`${CARD_TONE[look]} ${className} shrink-0 ${drawn}`.trimEnd()}>
      {shape !== undefined && (
        <svg aria-hidden viewBox="0 0 20 20" strokeWidth="1.6" strokeLinejoin="round" className="block size-full fill-[var(--pad-tone)] stroke-phone-line">
          {SHAPE[shape]}
        </svg>
      )}
      {says !== undefined && <span className="sr-only">{says}</span>}
    </span>
  );
}
