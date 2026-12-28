"use client";

// "Open phone view", on a wide page with a pad (the match page's Scoring card, a scoring link's page): the same page again, at its phone
// pad, in a small window of its own. The pad takes its phone layout from the width of the window it is in (`use-phone-pad.ts`), and a
// browser gives a tab the width of the others, so it has to be a window.
import type { MouseEvent, ReactNode } from "react";
import { flushMountedPads } from "../../pad-flush";
import { padSearch, type PadPlace } from "./use-pad-place";

/** The size of a phone's screen. */
const FEATURES = "popup,width=390,height=844";

export interface PhoneViewLinkProps {
  fixtureId: string;
  /** Where the phone view opens. */
  place: Exclude<PadPlace, "page">;
  label: string;
  /** Its colour, for a page that is not white. */
  ink?: string;
}

export function PhoneViewLink({ fixtureId, place, label, ink = "text-purple-700" }: PhoneViewLinkProps): ReactNode {
  /** One window for each match. Never the page's address: a scoring link's holds its secret. */
  const name = `seazn-phone-${fixtureId}`;
  const openWindow = (event: MouseEvent<HTMLAnchorElement>) => {
    // An entry still in its wait would be picked up by the second page too, and stay there after it is taken back here. So it is sent
    // now. Not waited for: a browser blocks a window that is not opened in the click itself.
    void flushMountedPads();
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const { href, pathname } = event.currentTarget;
    // No address yet: with one, a window that is open already would load again under the scorer who is using it.
    const phone = window.open("", name, FEATURES);
    // Blocked: the browser follows the link.
    if (phone === null) return;
    event.preventDefault();
    // A new window is blank, and an old one may have been taken to another page.
    if (phone.location.pathname !== pathname) phone.location.replace(href);
    phone.focus();
  };
  return (
    <a
      href={padSearch(place)}
      target={name}
      onClick={openWindow}
      data-testid="phone-view-open"
      // Not for a finger: a tablet or a sideways phone opens a whole tab, the same page again. As tall as a finger needs for a hybrid with a mouse.
      className={`-my-3 inline-flex min-h-11 items-center text-sm font-medium ${ink} hover:underline max-md:hidden pointer-coarse:hidden`}
    >
      {label}
    </a>
  );
}
