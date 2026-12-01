"use client";
// Per-sport overlay T6a — FIT (Batch 3, mock v5 §5): a name in a fixed box shrinks to fit, never below 75 % of its normal
// size, and past that it is one line with an ellipsis (CSS `text-overflow`). Nothing ever pushes the layout.
//
// The one stateful piece of the cricket design, so it is a CHILD the hookless top component renders (T1 review m1). It
// measures after layout and again once the web fonts are ready (a promise, not a timer): no timer, no fetch, no log.
import { useLayoutEffect, useRef, type ReactNode } from "react";

/** The smallest a fitted text may be drawn, as a share of its normal size (Batch 3: "a floor of 75 %"). */
export const FIT_FLOOR = 0.75;

/** The scale that fits `scroll` px of text into `client` px: 1 when it fits (or nothing is laid out yet), else the ratio,
 *  floored at `FIT_FLOOR` — under the floor the box keeps the floor and the ellipsis cuts the rest. */
export function fitScale(client: number, scroll: number): number {
  if (!(client > 0) || scroll <= client) return 1;
  return Math.max(FIT_FLOOR, client / scroll);
}

/**
 * A one-line text that fits its box: `--cx-fit` scales the font size its class declares (`cricket.css`). `target` names a
 * descendant to measure instead of the span itself — for a component this design draws but does not own (the title
 * lockup's name, `sponsor-card.tsx`), which keeps its own ellipsis and reads the inherited `--cx-fit`.
 */
export function Fit({
  className,
  testId,
  target,
  children,
}: {
  className: string;
  testId?: string;
  target?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    let live = true;
    const measure = () => {
      if (!live) return;
      el.style.removeProperty("--cx-fit");
      const box = (target === undefined ? null : el.querySelector<HTMLElement>(target)) ?? el;
      const scale = fitScale(box.clientWidth, box.scrollWidth);
      if (scale < 1) el.style.setProperty("--cx-fit", String(scale));
    };
    measure();
    void document.fonts?.ready.then(measure);
    return () => {
      live = false;
    };
  }, [children, target]);
  return (
    <span ref={ref} className={`cx-fit ${className}`} data-testid={testId} data-fit-target={target}>
      {children}
    </span>
  );
}
