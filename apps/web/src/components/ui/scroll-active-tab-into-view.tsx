"use client";

// A horizontally-scrolling tab strip hides its own active tab once the tabs
// stop fitting. P8 added a fourth Directory tab, which pushed "Venues" past the
// right edge at 320px: you land on that tab and cannot see which one is
// selected. The strip is *meant* to scroll, so a no-horizontal-scroll gate
// cannot catch this — only looking at the rendered page at 320 does.
//
// Scrolling the marked child into view fixes it for every tab count, rather
// than tuning padding until four happens to fit. It runs when the current tab
// CHANGES, not only on mount: a link in the page body can move to another tab
// while the strip stays mounted. Only the strip itself is scrolled, never the
// page: `scrollIntoView` would also pull the page down to a strip below the fold.
import { useEffect, useRef } from "react";

// `className="contents"` is the escape hatch for a STICKY strip: the wrapper
// would otherwise be exactly strip-height, leaving `position: sticky` no room
// to travel inside it. `display: contents` generates no box, so the strip
// still resolves its containing block against the real parent, and the ref
// keeps working because querySelector walks the DOM, not the box tree.
export function ScrollActiveTabIntoView({
  children,
  className,
  inline = "center",
}: {
  children: React.ReactNode;
  className?: string;
  /** Where the current tab lands. `nearest` scrolls only as far as it takes to show it, so the tabs before it stay in view as far
   *  as they can: a strip whose earlier tab carries a dot (the division's Fixtures) must not slide that dot off the edge. */
  inline?: "center" | "nearest";
}) {
  const ref = useRef<HTMLDivElement>(null);
  const shown = useRef<Element | null>(null);

  useEffect(() => {
    const active = ref.current?.querySelector('[aria-current="page"]') ?? null;
    if (active === shown.current) return;
    shown.current = active;
    const strip = active?.closest(".scroll-x");
    if (!active || !strip) return;
    const tab = active.getBoundingClientRect();
    const box = strip.getBoundingClientRect();
    if (inline === "center") strip.scrollLeft += tab.left + tab.width / 2 - (box.left + box.width / 2);
    else if (tab.left < box.left) strip.scrollLeft += tab.left - box.left;
    else if (tab.right > box.right) strip.scrollLeft += tab.right - box.right;
  });

  return <div ref={ref} className={className}>{children}</div>;
}
