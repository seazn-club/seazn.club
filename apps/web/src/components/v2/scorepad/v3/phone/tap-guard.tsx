"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** How long a tap can still be the second of a quick double. */
export const DOUBLE_TAP_MS = 300;

/**
 * Takes the taps for a moment after a sheet opens, changes or closes: a new one is mounted (a new `key`) for each. The second
 * tap of a quick double lands where the first one did, and by then that is a name under a key, or a key under a name: it would
 * answer a question or record a ball nobody meant.
 *
 * It covers the box it is in, under the bar. `overDialog`: the whole screen, the bar too, and over a dialog of the page (`z-50`).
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
