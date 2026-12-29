"use client";

// The tab that "Phone view" opens: the same page once more, at its phone pad, in a frame the size of a phone's screen. The pad takes its phone layout
// from the width of the window it is in, and in a frame that is the frame's, however wide the tab is (a browser in full screen opens no small window).
// This page has no pad of its own. The frame is this site's, so by a browser's defaults it may do all that the page itself may (keep the screen on, copy).
import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { coverPage } from "./cover-page";
import { PHONE_VIEW } from "./phone-view";
import { padSearch, placeIn } from "./use-pad-place";
import { usePhonePad } from "./use-phone-pad";

/** What the frame may show: this match's page, and for a quick match its own page and the scoring links of its matches. */
const isTheMatch = ({ origin, pathname }: { origin: string; pathname: string }): boolean =>
  origin === window.location.origin && (pathname === window.location.pathname || /^\/(q|score)\/[^/]+$/.test(pathname));

/** The same page without this tab around it, at the place the tab's address asks for. Its path, a scoring link's secret, is not written out. */
function pageItself(): string {
  const place = placeIn(window.location.search);
  return place === null ? "?" : padSearch(place);
}

/** The tab's address is the frame's, asked for its phone view: a reload shows the match that was there, not the one the tab was opened for. The quick
 *  match's own page has no phone view, so there it stays the last match's. */
function follow({ pathname, search }: Location): void {
  if (pathname !== window.location.pathname && !pathname.startsWith("/score/")) return;
  const place = placeIn(search);
  const address = `${pathname}${place === null ? "?" : `${padSearch(place)}&`}${PHONE_VIEW}`;
  // No page is loaded for it, and Next's router hears of it (`use-pad-place.ts`).
  if (address !== window.location.pathname + window.location.search) window.history.replaceState(null, "", address);
}

/** A page has loaded in the frame. Whatever is not the match's is for the whole tab: a page that loads there all the same (sign-in, where the server
 *  sends a reader), and from then on whatever the page is about to go to. */
function keepToTheMatch({ currentTarget: frame }: SyntheticEvent<HTMLIFrameElement>): void {
  frame.focus();
  const inside = frame.contentWindow!;
  try {
    if (inside.location.protocol === "about:") return;
    if (!isTheMatch(inside.location)) return window.location.replace(inside.location.href);
  } catch {
    return; // The browser's own page for a lost connection: no other page may read its address.
  }
  follow(inside.location);
  // Not every browser has it. There a link that loads a page is caught above, once it has.
  inside.navigation?.addEventListener("currententrychange", () => follow(inside.location));
  inside.navigation?.addEventListener("navigate", (event) => {
    if (event.formData !== null || event.downloadRequest !== null || isTheMatch(new URL(event.destination.url))) return;
    event.preventDefault();
    window.location.assign(event.destination.url);
  });
}

export function PhoneViewTab({ title }: { title: string }): ReactNode {
  const width = usePhonePad();
  // Decided once: a tab that is made narrow later keeps the pad that is in the frame, and a new address for the tab does not load the frame again.
  const [src, setSrc] = useState<string | null>(null);
  if (width === "wide" && src === null) setSrc(pageItself());
  const straight = width === "phone" && src === null;
  useEffect(() => {
    if (straight) window.location.replace(pageItself());
  }, [straight]);
  // The site's own bar is still there on the match page.
  const page = useRef<HTMLElement>(null);
  useEffect(() => (page.current === null ? undefined : coverPage(page.current)), []);
  return (
    <main ref={page} className="fixed inset-0 z-[110] overflow-y-auto bg-court">
      <div className="flex min-h-full items-center justify-center">
        {src !== null && (
          <iframe
            src={src}
            title={title}
            onLoad={keepToTheMatch}
            // Not lower than 440px, or the pad has no phone layout. The edge is outside the screen, and cuts none of the pad's corner buttons.
            // `ph-no-capture`: the page in the frame is recorded by itself, and this address of it holds a scoring link's secret once it is resolved.
            className="ph-no-capture box-content h-[clamp(440px,calc(100dvh-32px),844px)] w-[min(390px,calc(100vw-16px))] rounded-[28px] border-8 border-zinc-950 bg-zinc-950 shadow-[0_24px_64px_-16px_rgb(0_0_0/0.7)]"
          />
        )}
      </div>
    </main>
  );
}
