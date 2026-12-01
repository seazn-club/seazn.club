"use client";
// Per-sport overlay T6a — FIT (Batch 3, mock v5 §5): a name in a fixed box shrinks to fit, never below 75 % of its normal
// size, and past that it is one line with an ellipsis (CSS `text-overflow`). Nothing ever pushes the layout.
//
// The one stateful piece of the cricket design, so it is a CHILD the hookless top component renders (T1 review m1). It
// measures after layout, again once the web fonts are ready (a promise), and again whenever its box changes width
// (a ResizeObserver — a neighbour's figures grow under an unchanged name, T6a review I4): events, never a timer; no fetch,
// no log.
import { useLayoutEffect, useRef, type ReactNode } from "react";

/** The smallest a fitted text may be drawn, as a share of its normal size (Batch 3: "a floor of 75 %"). */
export const FIT_FLOOR = 0.75;

/** The scale that fits `scroll` px of text into `client` px: 1 when it fits (or nothing is laid out yet), else the ratio,
 *  floored at `FIT_FLOOR` — under the floor the box keeps the floor and the ellipsis cuts the rest. */
export function fitScale(client: number, scroll: number): number {
  if (!(client > 0) || scroll <= client) return 1;
  return Math.max(FIT_FLOOR, client / scroll);
}

/** The most layouts one fit reads: the first at full size, then one after each scale it tries. A line that scales with its font
 *  settles in two or three; the rest is the bisect below, which a staircase of widths can need all of. */
export const FIT_PASSES = 14;

/** How close to the largest scale that fits `fitTo` closes in, as a share of the normal size. 0.0005 is under a pixel of a
 *  1440 px line (the widest here), so a name is never drawn visibly smaller than the box needs. */
export const FIT_TOLERANCE = 0.0005;

/** What `fitTo` stops for besides `FIT_TOLERANCE`: a bracket whose two ends differ by no more than this many px of text width has
 *  no pixel left to find (the browser's `scrollWidth` is a whole number). `Fit`'s `exact` reads fractions and asks for less. */
export const FIT_RESOLUTION_PX = 1;
export const FIT_RESOLUTION_EXACT_PX = 0.25;

/**
 * The largest scale at which the text fits its box, found by READING layouts, never by trusting a formula.
 *
 * Why a search and not a ratio (T6a review I3, then T6b slice 4): a line's width is a straight line in the font size only where
 * glyph advances are fractional (macOS). Where each advance is a WHOLE pixel (Linux Chromium: the advance of "I" is 5 px from 20
 * to 23.5 px of font size, then 6) the width is a staircase — steps of up to 10 px, and now and then a width that falls as the
 * font grows. A ratio then lands on the plateau above the line (1441 in 1440, the last letter cut), a secant creeps down that
 * plateau a pixel per layout, and the last scale computed was returned without ever being laid out; or the first scale that
 * fits is a step under the largest one, and the sponsor banner stops short of its cap.
 *
 * `measureAt(scale)` lays the text out at `scale` and answers its box's client and scroll widths. This keeps the largest scale
 * READ as fitting and the smallest READ as overflowing, and answers a scale that was read as fitting (or the floor, where the
 * ellipsis takes over); it never answers one it has not laid out. Before anything fits it guesses with a secant through the last
 * two layouts (exact for a line that is part scaling text, part fixed — the es chase note, review I3; the ratio where they read
 * the same, a plateau). Once a scale fits it interpolates between the two ends of the bracket, aimed half a `resolution` past the box, and bisects
 * whenever a guess has not halved the bracket. It stops when the bracket is `FIT_TOLERANCE` wide, when its ends' text widths are
 * within `resolution` px of each other, or when the text that fits is less than `resolution` px short of the box (nothing larger can add
 * more than that). Nothing is assumed of the widths between two layouts except that what was read as fitting fits. `passes` is the
 * most layouts it reads (`FIT_PASSES`; no width met so far needs more than 12); when they run out it answers the best scale READ
 * as fitting, or the floor.
 */
export function fitTo(
  measureAt: (scale: number) => { client: number; scroll: number },
  resolution: number = FIT_RESOLUTION_PX,
  passes: number = FIT_PASSES,
): number {
  const first = measureAt(1);
  let scale = fitScale(first.client, first.scroll);
  if (scale === 1) return 1;
  let fits: { scale: number; scroll: number } | null = null; // the largest scale a layout showed fitting
  let over = { scale: 1, scroll: first.scroll, client: first.client }; // the smallest a layout showed overflowing (1 did)
  let last = { scale: 1, scroll: first.scroll };
  let bisecting = false;
  for (let layouts = 2; layouts <= passes; layouts++) {
    const { client, scroll } = measureAt(scale);
    const spanBefore = fits === null ? Number.POSITIVE_INFINITY : over.scale - fits.scale;
    if (scroll <= client) {
      if (fits === null || scale > fits.scale) fits = { scale, scroll };
    } else if (scale <= FIT_FLOOR) {
      return FIT_FLOOR; // over at the floor: the ellipsis cuts the rest
    } else {
      if (scale < over.scale) over = { scale, scroll, client };
    }
    if (fits !== null) {
      const bracket = over.scale - fits.scale;
      // Closed: the scales are `FIT_TOLERANCE` apart, or the text widths at the two ends are within a pixel of each other, or the
      // text that fits already sits within a pixel of the box — nothing larger can add more than that.
      if (bracket <= FIT_TOLERANCE || over.scroll - fits.scroll <= resolution || over.client - fits.scroll < resolution) return fits.scale;
      // A guess that did not halve a bracket whose two ends are both read has not earned another: bisect from here on.
      if (bracket > spanBefore / 2) bisecting = true;
    }
    let guess: number;
    if (fits === null) {
      // Descent: aimed half a pixel inside the box (`scrollWidth` rounds up); the ratio when the last two layouts read the same.
      const slope = (last.scroll - scroll) / (last.scale - scale);
      guess = slope > 0 ? scale - (scroll - (client - 0.5)) / slope : scale * (client / scroll);
      guess = Math.max(FIT_FLOOR, guess);
    } else {
      // Ascent: the bracket's ends, interpolated to half a resolution past the box (the capacity is the overflow's own `client`:
      // a box that grows with its text reads its text as its client whenever the text fits).
      const t = (over.client + resolution / 2 - fits.scroll) / (over.scroll - fits.scroll);
      guess = fits.scale + Math.min(Math.max(t, 0), 1) * (over.scale - fits.scale);
      guess = Math.min(Math.max(guess, fits.scale + FIT_TOLERANCE), over.scale - FIT_TOLERANCE);
    }
    last = { scale, scroll };
    const low = fits === null ? FIT_FLOOR : fits.scale;
    const usable = (fits === null ? guess >= low : guess > low) && guess < over.scale;
    scale = bisecting || !usable ? (low + over.scale) / 2 : guess;
  }
  return fits === null ? FIT_FLOOR : fits.scale;
}

/**
 * A one-line text that fits its box: `--cx-fit` scales the font size its class declares (`cricket.css`). `target` names a
 * descendant to measure instead of the span itself — for a component this design draws but does not own (the title
 * lockup's name, `sponsor-card.tsx`), which keeps its own ellipsis and reads the inherited `--cx-fit`.
 *
 * `exact` (default off — every other caller measures as before) reads the FRACTIONAL widths instead of `scrollWidth` and
 * `clientWidth`. Those two are ROUNDED integers, so a line up to a pixel over its box still reads as fitting at an early
 * scale — and the browser, which compares the real fractions, then ellipsises its last letters with room left to shrink (the
 * sponsor looks' fixed boxes: a 507.11px line in a 507.02px box cut "LTD" to "L…" at 85 %). It is for a box with no padding or
 * border of its own, that a fixed width holds: the text's width is its content range's, the box's its own rect's.
 */
export function Fit({
  className,
  testId,
  target,
  exact = false,
  children,
}: {
  className: string;
  testId?: string;
  target?: string;
  exact?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    let live = true;
    /** The box's width at the last fit: a resize that leaves it (our own scale never moves it) changes nothing. */
    let fittedAt = -1;
    const apply = (scale: number) => {
      if (scale < 1) el.style.setProperty("--cx-fit", String(scale));
      else el.style.removeProperty("--cx-fit");
    };
    const measure = () => {
      if (!live) return;
      const box = (target === undefined ? null : el.querySelector<HTMLElement>(target)) ?? el;
      apply(
        fitTo((scale) => {
          apply(scale);
          if (!exact) return { client: box.clientWidth, scroll: box.scrollWidth };
          const range = document.createRange();
          range.selectNodeContents(box);
          return { client: box.getBoundingClientRect().width, scroll: range.getBoundingClientRect().width };
        }, exact ? FIT_RESOLUTION_EXACT_PX : FIT_RESOLUTION_PX),
      );
      fittedAt = el.clientWidth;
    };
    measure();
    void document.fonts?.ready.then(measure);
    // T6a review I4: the box narrows under an unchanged name when a neighbour grows (a batter's figures, all innings).
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      if (el.clientWidth !== fittedAt) measure();
    });
    resized?.observe(el);
    return () => {
      live = false;
      resized?.disconnect();
    };
  }, [children, target, exact]);
  return (
    <span ref={ref} className={`cx-fit ${className}`} data-testid={testId} data-fit-target={target}>
      {children}
    </span>
  );
}
