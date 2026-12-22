"use client";

// What a keyboard and a screen reader can reach while the full-screen phone pad is up: the pad, and the one notice that stands over
// it (players-changed-gate.tsx). Everything else on the page is behind it, and `inert` until it closes.
import { createContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** On an element that is drawn over the open phone pad. */
export const OVER_PAD = "data-over-phone-pad";

/** Is such an element up? A sheet of the pad then stops saying that nothing outside it can be used. */
export const NoticeOverPad = createContext(false);

/** A dialog that the page itself opens from the pad. In the page it would be behind the pad and `inert`, so while the pad is `up` it is
 *  drawn at the end of the body. */
export function OverPad({ up, children }: { up: boolean; children: ReactNode }): ReactNode {
  return up && typeof document !== "undefined" ? createPortal(children, document.body) : children;
}

/** Makes the page around `frame` inert, and answers with what gives it back. */
export function coverPage(frame: Element): () => void {
  const covered: Element[] = [];
  const cover = (element: Element) => {
    if (element.hasAttribute("inert") || element.hasAttribute(OVER_PAD)) return;
    element.setAttribute("inert", "");
    covered.push(element);
  };
  // The page goes on drawing behind the pad (a payment prompt, a saved line), and what it adds is behind the pad too. Not watched at
  // the end of the body: a dialog that turns up there was opened from the pad.
  const watch = new MutationObserver((records) => {
    for (const { addedNodes } of records) for (const node of addedNodes) if (node.nodeType === 1) cover(node as Element);
  });
  for (let inside = frame; inside !== document.body && inside.parentElement !== null; inside = inside.parentElement) {
    for (const sibling of inside.parentElement.children) if (sibling !== inside) cover(sibling);
    if (inside.parentElement !== document.body) watch.observe(inside.parentElement, { childList: true });
  }
  return () => {
    watch.disconnect();
    for (const element of covered) element.removeAttribute("inert");
  };
}

/** Where Tab goes from `active` while a sheet is open: round the sheet and whatever stands over the pad, and nowhere else. Null where
 *  the browser's own order already goes to the right place. */
export function sheetTabTarget<T>(over: readonly T[], inside: readonly T[], active: T | null, back: boolean): T | null {
  const stops = [...over, ...inside];
  const at = active === null ? -1 : stops.indexOf(active);
  if (at === -1) return (back ? stops.at(-1) : stops[0]) ?? null;
  const next = at + (back ? -1 : 1);
  const leaves = next < 0 || next >= stops.length || at < over.length !== next < over.length;
  return leaves ? stops[(next + stops.length) % stops.length]! : null;
}
