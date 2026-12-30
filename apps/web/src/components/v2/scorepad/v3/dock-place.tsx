"use client";

// Where the wide pad's question about an entry is on the screen. Its place on the page is under the keys, which is below what most screens show, and the
// page used to be scrolled to it. That moved the halves from under the mouse: a second click at the same place was a Time-out, or gave the game away. So
// the page stands still here and the question comes to the screen: at the foot of it, or right above what was pressed when it would be on that. Scrolled
// down to its place on the page, it stays there and is on no key.
//
// Under 768 px, and where there is no such place, nothing is done here and the dock scrolls to itself as before (`revealDock`).
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { FreshPanel } from "./phone/tap-guard";

/** From the top of the screen, in px. */
export interface Span {
  top: number;
  bottom: number;
}

const WIDE = "(min-width: 768px)";
/** The site's bar, which stays at the top of the console's page. */
const SITE_BAR_PX = 56;
const GAP_PX = 12;

/** Where the dock is held: at the foot of the screen, or right above what was pressed. Null: it is on the screen as it is, or neither place is free.
 *  `pressed` is never under it; the `ribbon`, with Take back, only when nowhere else is free. */
export function dockHold({ dock, pressed, ribbon, screen }: { dock: Span; pressed: Span | null; ribbon: Span | null; screen: Span }): "foot" | "above" | null {
  if (dock.top >= screen.top && dock.bottom <= screen.bottom) return null;
  const height = dock.bottom - dock.top;
  const at = { foot: screen.bottom - GAP_PX, above: pressed === null ? -Infinity : pressed.top - GAP_PX };
  const free = (place: keyof typeof at, of: Span | null) => of === null || of.top >= at[place] || of.bottom <= at[place] - height;
  const places = (["foot", "above"] as const).filter((place) => at[place] - height >= screen.top && free(place, pressed));
  return places.find((place) => free(place, ribbon)) ?? places[0] ?? null;
}

/** What a press on this must not lose from under the mouse: both halves, or the one key. */
export const keptClear = (target: Element): Element | null => target.closest('[data-role="v3-scorebug"]') ?? target.closest("button");

/** `shown`: the entry it asks about (`FreshPanel`). `pressed`: what the scorer last pressed on the pad. */
export function DockPlace({ shown, pressed, children }: { shown: string; pressed: RefObject<Element | null>; children: ReactNode }): ReactNode {
  const place = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = place.current;
    if (node === null || !window.matchMedia(WIDE).matches) return;
    node.removeAttribute("style"); // measured where it is on the page
    const rect = (element: Element | null | undefined) => (element?.isConnected ? element.getBoundingClientRect() : null);
    const [dock, key] = [node.getBoundingClientRect(), rect(pressed.current)];
    const hold = dockHold({ dock, pressed: key, ribbon: rect(node.parentElement?.querySelector('[data-role="v3-ribbon"]')), screen: { top: SITE_BAR_PX, bottom: window.innerHeight } });
    if (hold === "foot") Object.assign(node.style, { position: "sticky", bottom: `${GAP_PX}px` });
    if (hold !== "above") return;
    // Out of the pad's own box, which `sticky` cannot leave. By its foot, so that a longer question grows away from the key; and it goes with the page.
    node.style.position = "absolute";
    const box = (node.offsetParent ?? document.body).getBoundingClientRect();
    Object.assign(node.style, { top: `${key!.top - GAP_PX - box.top}px`, left: `${dock.left - box.left}px`, width: `${dock.width}px`, transform: "translateY(-100%)" });
  }, [shown, pressed]);
  return (
    <div ref={place} data-role="v3-dock" className="z-10">
      <FreshPanel shown={shown}>{children}</FreshPanel>
    </div>
  );
}
