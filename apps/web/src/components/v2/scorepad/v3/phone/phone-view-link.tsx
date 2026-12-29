"use client";

// "Phone View", on a wide page with a pad (the match page's Scoring card, a scoring link's page): the match at its phone pad, in a new tab
// (`phone-view-tab.tsx`).
import type { ReactNode } from "react";
import { ArrowUpRight, Smartphone } from "lucide-react";
import { useMsg } from "@/components/i18n/dict-provider";
import { flushMountedPads } from "../../pad-flush";
import { PHONE_VIEW } from "./phone-view";
import { padSearch, type PadPlace } from "./use-pad-place";

export interface PhoneViewLinkProps {
  /** Where the phone view opens. */
  place: Exclude<PadPlace, "page">;
  /** On the dark page of a scoring link, not on a white card. */
  onDark?: boolean;
}

/** The page whose phone has rung: once for a page that is opened, however often its button is drawn again. The server has not drawn the ring, so it
 *  starts when the page is ready and not before. */
let rung: string | null = null;
function ringOnce(icon: SVGSVGElement | null): void {
  if (icon === null || rung === window.location.pathname) return;
  rung = window.location.pathname;
  icon.classList.add("phone-ring");
}

export function PhoneViewLink({ place, onDark = false }: PhoneViewLinkProps): ReactNode {
  const msg = useMsg();
  return (
    <a
      // The page's own address, which a scoring link's secret is in, is not written out here.
      href={`${padSearch(place)}&${PHONE_VIEW}`}
      target="_blank"
      rel="noopener"
      // An entry still in its wait would be picked up by the second pad too, and stay there after it is taken back here. So it is sent now.
      onClick={() => void flushMountedPads()}
      // The other buttons are no click. The middle one opens the link too, and the right one's menu can.
      onAuxClick={() => void flushMountedPads()}
      aria-label={msg("console.phone.openViewAria")}
      data-testid="phone-view-open"
      // Not for a finger: a tablet has no use for a small phone in a tab of its own.
      className={`btn min-h-9 px-3 py-1.5 ${onDark ? "border border-slate-500 bg-slate-900 text-slate-100 hover:border-slate-300" : "btn-ghost"} max-md:hidden pointer-coarse:hidden`}
    >
      {/* The class goes when it is done: an icon that is hidden and shown again, on a page made narrow and wide, would ring once more. */}
      <Smartphone ref={ringOnce} onAnimationEnd={({ currentTarget }) => currentTarget.classList.remove("phone-ring")} aria-hidden className="phone-ring-on-hover h-4 w-4" />
      {msg("console.phone.openView")}
      <ArrowUpRight aria-hidden className="h-3.5 w-3.5" />
    </a>
  );
}
