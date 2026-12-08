"use client";
// The page a court wall shows (hall TV court screens, Task 8): turns to the next page every `WALL_PAGE_MS` and wraps. Only a wall with
// more than one page has a clock.
//
// KEYED ON THE PAGE COUNT, A NUMBER, and on nothing else: the screen's view is a new object on every poll, and an effect keyed on it (or
// on anything derived from it by identity) would restart the 15 s clock on each read, so a wall on a 5 s or 10 s poll would never turn. The
// count changes only when courts are added or taken off, which is when a restart is right.
//
// The tick is kept raw and read modulo the count, so a wall that loses courts under the clock never shows a page that no longer exists.
import { useEffect, useState } from "react";
import { WALL_PAGE_MS } from "./wall-layout";

/** The index of the page to show, for a wall of `pageCount` pages (0 pages and 1 page are both page 0). */
export function useWallPage(pageCount: number): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (pageCount <= 1) return;
    const id = setInterval(() => setTick((t) => t + 1), WALL_PAGE_MS);
    return () => clearInterval(id);
  }, [pageCount]);
  return pageCount <= 1 ? 0 : tick % pageCount;
}
