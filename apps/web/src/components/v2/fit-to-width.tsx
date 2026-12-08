"use client";
// W6 app PR B, Task 16 fix wave A2 (ledger T74): scale a fixed-size tree down to the width it has. /present is a kiosk - nothing on it can be scrolled - and its
// double-elimination slide is 1392px wide for a bracket of eight (the reset column last), so a scroller there cut the reset at 1280 and the grand final at 768.
// The tree keeps its natural pixel geometry (every position inside it is computed in that space) and a transform shrinks the whole of it; the box around it is sized to
// the SCALED tree, so the page below sits where the picture ends. `fitScale` is the pure rule, exported for the node-only test suite.
// Owner layout A (2026-12-08): the set columns widen every node and a big draw is tall too, so the tree fits the box's HEIGHT as well
// as its width, on every bracket shape. The component takes its parent's height: give it a parent with a definite one.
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

export function FitToWidth({ width, height, children }: { width: number; height: number; children: ReactNode }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (host === null) return;
    const read = () => setScale((prev) => {
      const next = measureBox(host, width, height);
      return next === prev ? prev : next;
    });
    read();
    // the slide's own width moves with the window (a TV in portrait, a resized pane)
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(host);
    return () => observer?.disconnect();
  }, [width, height]);
  return (
    // `overflow-hidden`: the server paints at scale 1 (it has no measure) and the first client layout pass shrinks it before paint - this keeps that one frame from
    // widening the page. Nothing real is clipped: the scaled tree is never wider or taller than the host.
    <div ref={hostRef} data-testid="fit-to-width" data-scale={scale.toFixed(3)} className="flex h-full min-h-0 w-full flex-col justify-center overflow-hidden">
      <div className="mx-auto shrink-0" style={{ width: width * scale, height: height * scale }}>
        <div style={{ width, height, transform: `scale(${scale})`, transformOrigin: "top left" }}>{children}</div>
      </div>
    </div>
  );
}
