"use client";

// A horizontally-scrolling tab strip hides its own active tab once the tabs
// stop fitting. P8 added a fourth Directory tab, which pushed "Venues" past the
// right edge at 320px: you land on that tab and cannot see which one is
// selected. The strip is *meant* to scroll, so a no-horizontal-scroll gate
// cannot catch this — only looking at the rendered page at 320 does.
//
// Scrolling the marked child into view on mount fixes it for every tab count,
// rather than tuning padding until four happens to fit. `block: "nearest"`
// keeps the page from jumping vertically; `inline: "center"` is what actually
// brings an off-screen tab in.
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
  inline?: ScrollLogicalPosition;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const active = ref.current?.querySelector('[aria-current="page"]');
    active?.scrollIntoView({ block: "nearest", inline });
  }, [inline]);

  return <div ref={ref} className={className}>{children}</div>;
}
