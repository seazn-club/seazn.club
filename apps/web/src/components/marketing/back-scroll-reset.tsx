"use client";

// Reset window scroll to top after an in-page BackButton click commits the
// returned route. Leaving native browser Back untouched preserves scroll
// restoration there, while clicking the top-of-page Back arrow no longer
// lands in a previous page's footer or Related section.
import { useEffect } from "react";
import { usePathname } from "next/navigation";

const CLAIM_TTL_MS = 2_000;

let resetRequestedUntil = 0;

/** Mark that the upcoming route change came from an in-page BackButton click. */
export function requestBackScrollReset(now = Date.now()): void {
  resetRequestedUntil = now + CLAIM_TTL_MS;
}

/** Consume the one-shot BackButton scroll reset if still within its TTL. */
export function consumeBackScrollReset(now = Date.now()): boolean {
  const active = resetRequestedUntil > now;
  resetRequestedUntil = 0;
  return active;
}

/** Mounted once in RootLayout so the listener survives unmounting BackButton pages. */
export function BackScrollReset(): null {
  const pathname = usePathname();

  useEffect(() => {
    if (!consumeBackScrollReset()) return;
    const prev = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    window.scrollTo(0, 0);
    const raf = window.requestAnimationFrame(() => {
      window.scrollTo(0, 0);
      window.history.scrollRestoration = prev;
    });
    return () => {
      window.cancelAnimationFrame(raf);
      window.history.scrollRestoration = prev;
    };
  }, [pathname]);

  return null;
}
