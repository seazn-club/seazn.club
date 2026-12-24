"use client";

// What keeps the second half of a double tap off a screen that has only just come up. It lands where the first one did, and by then that is a name
// under a key, or a key under a name: it would answer a question or record a ball nobody meant.
//
// Two halves, because each misses what the other takes. The glass (`TapGuard`) is over the new screen for a moment and takes whatever is tapped there,
// also a tap that does not say when it was made. A busy page gets round to a tap only when the glass is gone, so the screen also asks each press when it
// was made (`useFreshGuard`). `FreshPanel` is both, for one panel of a page that otherwise goes on working.
//
// The scorer is told nothing: no answer of his was dropped, the question is still there, and a line over the pad would move what is under his thumb.
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPressClock } from "../../press-clock";
import { createPortal } from "react-dom";

/** How long a tap can still be the second of a quick double. */
export const DOUBLE_TAP_MS = 300;

/** A press that says it was made this long before the page got round to it does not say when it was made: a phone that slept can stamp its events far
 *  behind the page's own clock, and every new screen would take nothing. The glass decides then. So 2 s after a screen came up every press counts. */
const NO_TIME_AT_ALL_MS = 2_000 - DOUBLE_TAP_MS;

/**
 * Takes the taps for a moment after a sheet opens, changes or closes: a new one is mounted (a new `key`) for each.
 *
 * It covers the box it is in: the phone's screen under the bar, or one panel of a wider pad (`FreshPanel`). `phone-tap-guard` is its name at every
 * width. `overDialog`: the whole screen, the bar too, and over a dialog of the page (`z-50`).
 */
export function TapGuard({ overDialog = false }: { overDialog?: boolean }): ReactNode {
  const [up, setUp] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setUp(false), DOUBLE_TAP_MS);
    return () => clearTimeout(timer);
  }, []);
  return up ? <div aria-hidden data-role="phone-tap-guard" className={overDialog ? "fixed inset-0 z-[60]" : "absolute inset-0 z-20"} /> : null;
}

/** The same moment for the page, each time the pad over it closes. The start screen's Back lies on the site's logo there, and the second
 *  tap of a quick double left the match for the home page. */
export function ClosedPadGuard({ open }: { open: boolean }): ReactNode {
  const [{ was, closes }, setSeen] = useState({ was: open, closes: 0 });
  if (was !== open) setSeen({ was: open, closes: closes + (open ? 0 : 1) });
  return open || closes === 0 ? null : createPortal(<TapGuard key={closes} overDialog />, document.body);
}

/** A press made before the screen under it had stood for `DOUBLE_TAP_MS`. Both on the `performance.now()` clock. A press that does not say when it was
 *  made (`press-clock.ts`) is not one. */
export function pressedTooSoon(madeAt: number | null, shownAt: number): boolean {
  return madeAt !== null && madeAt - shownAt < DOUBLE_TAP_MS;
}

/** The `onClickCapture` of a screen: a press made too soon after `shown` last changed goes no further. A press it stops does not start the wait again. */
export function useFreshGuard(shown: string): (event: MouseEvent) => void {
  const [presses] = useState(createPressClock);
  const shownAt = useRef(0);
  // Before the browser can hand the page another press.
  useLayoutEffect(() => presses.watch(), [presses]);
  useLayoutEffect(() => {
    shownAt.current = performance.now();
  }, [shown]);
  return (event) => {
    const { madeAt, handledAt } = presses.read();
    const saysWhen = madeAt !== null && handledAt - madeAt < NO_TIME_AT_ALL_MS;
    if (!saysWhen || !pressedTooSoon(madeAt, shownAt.current)) return;
    event.preventDefault();
    event.stopPropagation();
  };
}

/** A panel that comes up in a page. `shown` is what it asks: a new value is a new panel, and the same one after a redraw is not. */
export function FreshPanel({ shown, children }: { shown: string; children: ReactNode }): ReactNode {
  return (
    <div className="relative" onClickCapture={useFreshGuard(shown)}>
      {children}
      <TapGuard key={shown} />
    </div>
  );
}
