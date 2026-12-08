"use client";
// W6 app PR B, Task 16 fix wave A2 (ledger T74): scale a fixed-size tree down to the width it has. /present is a kiosk - nothing on it can be scrolled - and its
// double-elimination slide is 1392px wide for a bracket of eight (the reset column last), so a scroller there cut the reset at 1280 and the grand final at 768.
// The tree keeps its natural pixel geometry (every position inside it is computed in that space) and a transform shrinks the whole of it; the box around it is sized to
// the SCALED tree, so the page below sits where the picture ends. `fitScale` is the pure rule, exported for the node-only test suite.
// Owner layout A (2026-12-08): the set columns widen every node and a big draw is tall too, so from `lg` (a TV) the tree fits the box's
// HEIGHT as well as its width, on every bracket shape: give it a parent with a definite one there. Below `lg` the board is a page a
// viewer asked for on a phone or tablet, it scrolls, and each shape says what it does (`NarrowFit`) — never fitted to a height,
// which would be its own shrunk content's, so that a turned phone could never grow it back.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** The scale at which a tree `natural` px wide fits a box `available` px wide: never above 1 (a tree that fits is not enlarged), and 1 - never 0 or NaN, which would
 *  hide the slide - for a box or a tree with no usable measure. */
export function fitScale(available: number, natural: number): number {
  if (!(available > 0) || !(natural > 0)) return 1;
  return Math.min(1, available / natural);
}

/** What the browser asks for: the scale of a host as it is laid out RIGHT NOW. A host that is not displayed (clientWidth 0 - /present's slide sits behind the kiosk phone card
 *  until "Show the board anyway") answers 1; the ResizeObserver reads it again when it is shown. */
export function measureScale(host: { clientWidth: number }, natural: number): number {
  return fitScale(host.clientWidth, natural);
}

/** The scale at which a `width` by `height` tree fits the box it is given, both ways. */
export function measureBox(host: { clientWidth: number; clientHeight: number }, width: number, height: number): number {
  return Math.min(measureScale(host, width), fitScale(host.clientHeight, height));
}

/** Below `lg`. `scroll`: drawn at its own size in a rail (knockout, page playoff). `width`: fitted to the width only (double
 *  elimination). `fluid`: the box takes the page's width and the content lays itself out (the stepladder). */
export type NarrowFit = "scroll" | "width" | "fluid";

/** Tailwind's `lg`. */
const WIDE_QUERY = "(min-width: 64rem)";

const NARROW_CLASS: Record<NarrowFit, string> = { scroll: " max-lg:overflow-x-auto", width: " max-lg:overflow-hidden", fluid: "" };

/** The scale a measured host asks for on a screen that is `wide` (`lg` and up) or not. */
export function measureFit(host: { clientWidth: number; clientHeight: number }, width: number, height: number, wide: boolean, narrow: NarrowFit): number {
  if (wide) return measureBox(host, width, height);
  return narrow === "width" ? measureScale(host, width) : 1;
}

const isWide = (): boolean => typeof window.matchMedia !== "function" || window.matchMedia(WIDE_QUERY).matches;

/** The scale at which content `content` px tall fits a box `host` px tall. A TV's (`wide`) only: below lg the page grows instead. */
export function heightScale(host: number, content: number, wide: boolean): number {
  return wide ? fitScale(host, content) : 1;
}

/** A block of rows held to its parent's height from `lg`: drawn at its own size, and shrunk as one only if the screen cannot hold
 *  it (a window that is not full screen, a caption on two lines). Give it a parent with a definite height there. */
export function FitToHeight({ children }: { children: ReactNode }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const host = hostRef.current;
    const content = contentRef.current;
    if (host === null || content === null) return;
    // `offsetHeight` is the layout height, which the transform below does not change.
    const read = () => setScale(heightScale(host.clientHeight, content.offsetHeight, isWide()));
    read();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(host);
    observer?.observe(content);
    return () => observer?.disconnect();
  }, []);
  return (
    // Centred and scaled about its centre: content taller than the host overflows it equally above and below, and so lands inside it.
    <div ref={hostRef} data-testid="fit-to-height" data-scale={scale.toFixed(3)} className="w-full lg:flex lg:h-full lg:min-h-0 lg:flex-col lg:justify-center lg:overflow-hidden">
      <div ref={contentRef} className="shrink-0" style={scale === 1 ? undefined : { transform: `scale(${scale})` }}>
        {children}
      </div>
    </div>
  );
}

export function FitToWidth({ width, height, narrow = "width", children }: { width: number; height: number; narrow?: NarrowFit; children: ReactNode }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ scale: 1, wide: true });
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (host === null) return;
    const read = () => setFit((prev) => {
      const wide = isWide();
      const scale = measureFit(host, width, height, wide, narrow);
      return scale === prev.scale && wide === prev.wide ? prev : { scale, wide };
    });
    read();
    // the slide's own width moves with the window (a TV in portrait, a resized pane, a turned phone)
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(host);
    return () => observer?.disconnect();
  }, [width, height, narrow]);
  const { scale, wide } = fit;
  // A fluid box below lg is no fixed canvas at all.
  const free = !wide && narrow === "fluid";
  return (
    // `overflow-hidden` from lg: the server paints at scale 1 (it has no measure) and the first client layout pass shrinks it before paint -
    // this keeps that one frame from widening the page. Nothing real is clipped: the scaled tree is never wider or taller than the host.
    <div ref={hostRef} data-testid="fit-to-width" data-scale={scale.toFixed(3)} className={`w-full lg:flex lg:h-full lg:min-h-0 lg:flex-col lg:justify-center lg:overflow-hidden${NARROW_CLASS[narrow]}`}>
      <div className="mx-auto shrink-0" style={free ? undefined : { width: width * scale, height: height * scale }}>
        <div style={free ? undefined : { width, height, transform: `scale(${scale})`, transformOrigin: "top left" }}>{children}</div>
      </div>
    </div>
  );
}
