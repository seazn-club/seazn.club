"use client";

// Where the phone pad stands on the page that holds it: closed ("page"), on the match's start screen ("start"), or scoring ("pad").
// Back goes one step at a time, pad to start screen to page, and the place is kept in the address (`?pad=start`, `?pad=open`), so the
// browser's own Back takes the same steps, Forward returns, and a reload stays where it was. The address only says what was asked for:
// whether there is a pad to open, at this width and for this viewer, is the page's question.
//
// The history calls are the browser's own. Next's router follows them ("Native History API" in its docs) and asks the server for
// nothing. They tell no listener of ours, so this file tells its readers itself.
import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";

export type PadPlace = "page" | "start" | "pad";

const PARAM = "pad";
const VALUE = { start: "start", pad: "open" } as const;
/** Put on a history entry this file pushes: the places of the entries before it, the nearest last, as far as they are known to be this
 *  page's own. Going to one of them is a Back. An entry without it was reached by its address, and what is before it is another page. A
 *  reload keeps what the entry holds. */
const BEHIND = "seaznPadBehind";

/** The same address with the pad at `place`. The other parameters and the hash stay. */
export function padAddress(href: string, place: PadPlace): string {
  const url = new URL(href);
  if (place === "page") url.searchParams.delete(PARAM);
  else url.searchParams.set(PARAM, VALUE[place]);
  return url.toString();
}

/** The same page with the pad at `place`, as a link on that page. What else its address says is for the tab it is in, and stays out. */
export const padSearch = (place: Exclude<PadPlace, "page">): string => `?${PARAM}=${VALUE[place]}`;

/** Null when the address does not say. */
export function placeIn(search: string): Exclude<PadPlace, "page"> | null {
  const value = new URLSearchParams(search).get(PARAM);
  return value === VALUE.start ? "start" : value === VALUE.pad ? "pad" : null;
}
/** Null too where there is no address: the page's refreshes ask this too, and they can run without a browser. */
const placeInAddress = () => (typeof window === "undefined" ? null : placeIn(window.location.search));
/** Does the pad or its start screen cover the page? Read from the address now, for what runs after a wait. */
export const padIsOpen = (): boolean => placeInAddress() !== null;

const readers = new Set<() => void>();
const onEntry = (): PadPlace[] => ((window.history.state as Record<string, unknown> | null)?.[BEHIND] as PadPlace[] | undefined) ?? [];
/** The same fact about the entry on the screen while it stays, because `router.refresh()` writes the router's own state over it. */
let behind: PadPlace[] = [];
/** A Back is on its way. A second one would go too far. */
let goingBack = false;

const tellReaders = () => readers.forEach((read) => read());
function onPopState(): void {
  goingBack = false;
  behind = onEntry();
  tellReaders();
}

function subscribe(onChange: () => void): () => void {
  if (readers.size === 0) {
    behind = onEntry();
    window.addEventListener("popstate", onPopState);
  }
  readers.add(onChange);
  return () => {
    readers.delete(onChange);
    if (readers.size > 0) return;
    window.removeEventListener("popstate", onPopState);
    behind = [];
    goingBack = false;
  };
}

function push(from: PadPlace, to: PadPlace): void {
  behind = [...behind, from];
  window.history.pushState({ [BEHIND]: behind }, "", padAddress(window.location.href, to));
}

function goBackTo(place: PadPlace): void {
  if (goingBack) return;
  const at = behind.lastIndexOf(place);
  if (at !== -1) {
    goingBack = true;
    window.history.go(at - behind.length);
    return;
  }
  window.history.replaceState(null, "", padAddress(window.location.href, place));
  behind = [];
  tellReaders();
}

/** `unsaid`: where the pad stands while the address does not say. */
export function usePadPlace(unsaid: PadPlace): { place: PadPlace; toPad: () => void; toStart: () => void; toPage: () => void } {
  const place = useSyncExternalStore(subscribe, placeInAddress, () => null) ?? unsaid;
  // Every Start is followed by a refresh, and a refresh draws the page again: the entry is told again here, for a reload to find.
  // Not when the page goes: what `pagehide` writes to the entry is lost in Chromium, and iOS sends no `beforeunload`. Added to what
  // the entry holds, because without the router's own part the router could not come back to it.
  useEffect(() => {
    if (behind.length === 0 || !padIsOpen()) return;
    // A tap on a page that is still waking up can come before the router follows the history. It is told here, or its next refresh would
    // write back the address it has, and the pad would close by itself.
    if (window.history.state?.__NA !== true) window.history.replaceState({ [BEHIND]: behind }, "", window.location.href);
    else if (onEntry().length === 0) window.history.replaceState({ ...window.history.state, [BEHIND]: behind }, "");
  });
  const go = useMemo(() => {
    const now = () => placeInAddress() ?? unsaid;
    return {
      /** From the page the start screen is put in between, for Back to find. */
      toPad: () => {
        if (now() === "pad") return;
        if (now() === "page") push("page", "start");
        // A scoring link: its address says nothing, which is the start screen until the match starts and the pad after that. Named before
        // it is left, or after a reload the first Back would seem to do nothing. What the entry holds stays, for the router.
        else if (placeInAddress() === null) window.history.replaceState(window.history.state, "", padAddress(window.location.href, "start"));
        push("start", "pad");
        tellReaders();
      },
      toStart: () => {
        if (now() === "pad") goBackTo("start");
        else if (now() === "page") {
          push("page", "start");
          tellReaders();
        }
      },
      toPage: () => {
        if (now() !== "page") goBackTo("page");
      },
    };
  }, [unsaid]);
  return { place, ...go };
}

/** The start screen gives way to the pad when the match starts, on this phone or another. Before the screen is painted, so the way
 *  back into a match under way is not seen in between. */
export function useEnterOnStart(started: boolean, atStart: boolean, toPad: () => void): void {
  const was = useRef(started);
  useLayoutEffect(() => {
    const now = started && !was.current;
    was.current = started;
    if (now && atStart) toPad();
  });
}
