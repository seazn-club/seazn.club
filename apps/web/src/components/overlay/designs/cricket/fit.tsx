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

/** The most layouts one fit reads (T6a review I3): the first at full size, then one after each scale it applies. */
export const FIT_PASSES = 4;

/**
 * T6a review I3: the scale that fits, RE-MEASURED after each scale it applies. One ratio assumes the whole line scales
 * with the font; rounding and any part that does not (a border, a glyph's side bearing) leave it a pixel over, and the
 * ellipsis then cut a line that still had room to shrink — the es chase note lost its Revised marker at 0.934. Each pass
 * scales by what is still over, never below `FIT_FLOOR`, and stops when the line fits; at most `FIT_PASSES` layouts.
 * `measureAt(scale)` lays the text out at `scale` and answers its box's client and scroll widths.
 */
export function fitTo(measureAt: (scale: number) => { client: number; scroll: number }): number {
  let { client, scroll } = measureAt(1);
  if (fitScale(client, scroll) === 1) return 1;
  let prev = { scale: 1, scroll };
  let scale = fitScale(client, scroll);
  for (let pass = 1; pass < FIT_PASSES; pass++) {
    ({ client, scroll } = measureAt(scale));
    if (scroll <= client || scale === FIT_FLOOR) return scale;
    // A secant step through the last two layouts, aimed half a pixel inside the box (`scrollWidth` rounds up): exact for
    // a line that is part scaling text, part fixed, where the ratio alone only creeps toward it.
    const slope = (prev.scroll - scroll) / (prev.scale - scale);
    const ratio = scale * (client / scroll);
    const secant = slope > 0 ? scale - (scroll - (client - 0.5)) / slope : ratio;
    prev = { scale, scroll };
    scale = Math.max(FIT_FLOOR, Math.min(secant, ratio));
  }
  return scale;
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
        }),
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
