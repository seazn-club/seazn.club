"use client";

// Is the phone pad open on the organiser's fixture page? Kept in the address (`?pad=open`), so the browser's Back closes the pad
// before it leaves the page, Forward opens it again, and a reload comes back to it. The address only says what was asked for:
// whether there is a pad to open, at this width and for this viewer, is the page's question.
//
// The history calls are the browser's own. Next's router follows them ("Native History API" in its docs) and asks the server for
// nothing. They tell no listener of ours, so this file tells its readers itself.
import { useEffect, useSyncExternalStore } from "react";

const PARAM = "pad";
const OPEN = "open";
/** Put on the history entry that opening pushes: the entry before it is this page with the pad closed, so closing may go back. An
 *  entry without it was reached by its address, and what is before it is another page. A reload keeps what the entry holds. */
const PUSHED = "seaznPadPushed";

/** The same address with the pad open or closed. The other parameters and the hash stay. */
export function padAddress(href: string, open: boolean): string {
  const url = new URL(href);
  if (open) url.searchParams.set(PARAM, OPEN);
  else url.searchParams.delete(PARAM);
  return url.toString();
}

const readers = new Set<() => void>();
/** The same fact while this page stays, because `router.refresh()` writes the router's own state over the entry's. */
let pushedHere = false;
/** A Back is on its way. A second one would leave the page. */
let goingBack = false;

const entryIsPushed = (): boolean => (window.history.state as Record<string, unknown> | null)?.[PUSHED] === true;

const tellReaders = () => readers.forEach((read) => read());
function onPopState(): void {
  goingBack = false;
  tellReaders();
}

function subscribe(onChange: () => void): () => void {
  if (readers.size === 0) {
    pushedHere = entryIsPushed();
    window.addEventListener("popstate", onPopState);
  }
  readers.add(onChange);
  return () => {
    readers.delete(onChange);
    if (readers.size > 0) return;
    window.removeEventListener("popstate", onPopState);
    pushedHere = false;
    goingBack = false;
  };
}

/** Read from the address now, for what runs after a wait: the `open` it was made with may be old by then. */
export const padIsOpen = (): boolean => new URLSearchParams(window.location.search).get(PARAM) === OPEN;
const closedOnServer = (): boolean => false;

function openPad(): void {
  if (padIsOpen()) return;
  pushedHere = true;
  window.history.pushState({ [PUSHED]: true }, "", padAddress(window.location.href, true));
  tellReaders();
}

function closePad(): void {
  if (!padIsOpen() || goingBack) return;
  if (pushedHere || entryIsPushed()) {
    goingBack = true;
    window.history.back();
    return;
  }
  window.history.replaceState(null, "", padAddress(window.location.href, false));
  tellReaders();
}

export function usePadOpen(): { open: boolean; openPad: () => void; closePad: () => void } {
  const open = useSyncExternalStore(subscribe, padIsOpen, closedOnServer);
  // Every Start is followed by a refresh, and a refresh draws the page again: the entry is told again here, for a reload to find.
  // Not when the page goes: what `pagehide` writes to the entry is lost in Chromium, and iOS sends no `beforeunload`. Added to what
  // the entry holds, because without the router's own part the router could not come back to it.
  useEffect(() => {
    if (!pushedHere || !padIsOpen()) return;
    // A tap on a page that is still waking up can come before the router follows the history. It is told here, or its next refresh would
    // write back the address it has, and the pad would close by itself.
    if (window.history.state?.__NA !== true) window.history.replaceState({ [PUSHED]: true }, "", window.location.href);
    else if (!entryIsPushed()) window.history.replaceState({ ...window.history.state, [PUSHED]: true }, "");
  });
  return { open, openPad, closePad };
}
