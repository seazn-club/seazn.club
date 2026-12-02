"use client";
// W6 app PR B, Task 16 fix wave A2 (ledger T86 / T87 / T74): a SIDEWAYS scroller that says so. A double-elimination bracket is wider than the card it sits in at every
// width up to 1280 and past it - its reset column is the last one - and a bare `overflow-x-auto` showed the reset tile CUT, with nothing to say the box scrolls. Here the
// edge that has more behind it FADES (a mask on the scroller itself: no cover colour to match against the page, so it reads the same on the dark console card and the light
// public page), and the box is what rule 23 asks of any scrolling region: focusable (arrow keys scroll it), a role, and an accessible name.
//
// `role="group"`, not `region`: a region with a name is a LANDMARK, and a division of several stages holds several brackets of one name.
//
// The measure runs in the browser only (the server has no scroll position), so the server-rendered markup carries no mask - which is also the right first paint for a
// bracket that fits. `edgesOf` and `maskOf` are the pure rules, exported so the node-only test suite can hold them without a DOM.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/** How far in from an edge the fade reaches. */
export const SCROLL_FADE_PX = 36;

export interface ScrollEdges {
  /** Content is scrolled out of sight past the LEFT edge. */
  left: boolean;
  /** Content lies past the RIGHT edge. */
  right: boolean;
}

/** Which edges of a sideways scroller have more behind them. One pixel of slack: `scrollLeft` is fractional on a zoomed or scaled page, and a box one rounding step short
 *  of fitting is not a scroller. */
export function edgesOf(m: { scrollLeft: number; scrollWidth: number; clientWidth: number }): ScrollEdges {
  const max = m.scrollWidth - m.clientWidth;
  if (max <= 1) return { left: false, right: false };
  return { left: m.scrollLeft > 1, right: m.scrollLeft < max - 1 };
}

/** The mask that fades exactly the edges with more behind them; undefined when there are none. */
export function maskOf(e: ScrollEdges): string | undefined {
  if (!e.left && !e.right) return undefined;
  const start = e.left ? `transparent 0, #000 ${SCROLL_FADE_PX}px` : "#000 0";
  const end = e.right ? `#000 calc(100% - ${SCROLL_FADE_PX}px), transparent 100%` : "#000 100%";
  return `linear-gradient(to right, ${start}, ${end})`;
}

export function ScrollHintX({
  label,
  labelledBy,
  className,
  children,
  ...data
}: {
  /** The accessible name, when the scroller has no heading of its own. */
  label?: string;
  /** The id of the heading that names it (the console card's own `<h3>`). One of the two is required. */
  labelledBy?: string;
  className?: string;
  children: ReactNode;
  "data-bracket"?: string;
  "data-testid"?: string;
}) {
  // An EMPTY name is no name (axe's scrollable-region rule reads `aria-label=""` as unnamed, and a blank dictionary lookup is how one arrives): blank counts as absent, and a blank one is never emitted.
  const name = label !== undefined && label.trim() !== "" ? label : undefined;
  const nameRef = labelledBy !== undefined && labelledBy.trim() !== "" ? labelledBy : undefined;
  if (name === undefined && nameRef === undefined) throw new Error("ScrollHintX: a scrolling region owes an accessible name (label or labelledBy)");
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState<ScrollEdges>({ left: false, right: false });
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const read = () => setEdges((prev) => {
      const next = edgesOf(el);
      return next.left === prev.left && next.right === prev.right ? prev : next;
    });
    read();
    el.addEventListener("scroll", read, { passive: true });
    // the tree's own width moves with a late layout (fonts, a status change), and the box's with the window
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(el);
    if (el.firstElementChild !== null) observer?.observe(el.firstElementChild);
    return () => {
      el.removeEventListener("scroll", read);
      observer?.disconnect();
    };
  }, []);
  const mask = maskOf(edges);
  const style: CSSProperties | undefined = mask === undefined ? undefined : { maskImage: mask, WebkitMaskImage: mask };
  return (
    <div
      ref={ref}
      role="group"
      tabIndex={0}
      aria-label={name}
      aria-labelledby={nameRef}
      // an INSET outline: a mask clips whatever paints outside the box, and the focus ring would go with it
      className={`${className ?? ""} focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-purple-600`.trim()}
      data-scroll-more={edges.right ? (edges.left ? "both" : "right") : edges.left ? "left" : "none"}
      style={style}
      {...data}
    >
      {children}
    </div>
  );
}
