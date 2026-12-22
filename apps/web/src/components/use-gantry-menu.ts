"use client";

// How a menu of the top bar opens, closes and answers the keyboard: the account menu and the Directory's.
//
// The panel is PORTALLED to <body>: the gantry is `sticky z-20`, a stacking context, and page chrome above it (the settings strip,
// sticky z-30; the board tray, fixed z-30) would otherwise paint over the panel and its scrim. One DOM, branched: below `md` it is a
// bottom sheet over a scrim, from `md` a dropdown under its trigger.
//
// Dismissal is the help menu's pattern: outside pointerdown, Escape, and after choosing. Because the panel is portalled to the end of
// <body>, focus moves INTO it on open (Tab from the trigger would otherwise skip it), arrow keys move between items, and Escape or Tab
// hands focus back to the trigger.
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { usePathname } from "next/navigation";

/** Where the md+ dropdown sits: just under the trigger, its right edge on the trigger's. Measured, not guessed - the bar is
 *  centred in a `max-w-6xl` row, so the trigger's distance from the viewport edge depends on the width. */
export type GantryMenuPosition = { top: number; right: number };

/** The panel's look at every width. `app-account-menu` scopes the lime focus ring (globals.css): the platform's violet ring is 2.6:1 on
 *  night, and the panel is portalled out of `.app-gantry`, whose rule would otherwise supply it. */
export const GANTRY_PANEL =
  "app-account-menu fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] overflow-y-auto overscroll-contain rounded-t-2xl border-t border-cream/10 bg-night-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-sm text-cream shadow-2xl md:inset-x-auto md:bottom-auto md:top-[var(--am-top,3.5rem)] md:right-[var(--am-right,1rem)] md:max-h-[calc(100dvh-var(--am-top,3.5rem)-1rem)] md:w-[300px] md:rounded-xl md:border md:pb-0";
export const GANTRY_SCRIM = "fixed inset-0 z-50 bg-night/60 md:hidden";
/** The bar across the top of the phone's sheet. */
export const GANTRY_GRIP = "mx-auto mt-2 h-1 w-9 rounded-full bg-cream/20 md:hidden";
export const GANTRY_ITEM =
  "group flex w-full min-h-12 items-center gap-2.5 rounded-lg px-2.5 text-left text-cream/85 transition-colors hover:bg-cream/10 hover:text-cream disabled:cursor-default md:min-h-10";

/** The panel's place, as the variables `GANTRY_PANEL` reads. */
export const gantryPanelStyle = (position: GantryMenuPosition | null): CSSProperties | undefined =>
  position ? ({ "--am-top": `${position.top}px`, "--am-right": `${position.right}px` } as CSSProperties) : undefined;

const ITEM_SELECTOR = '[role="menuitem"],[role="menuitemradio"]:not([disabled])';

export function useGantryMenu() {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<GantryMenuPosition | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const menuId = useId();

  const measure = () => {
    const r = triggerRef.current?.getBoundingClientRect();
    if (!r) return;
    setPosition({ top: Math.round(r.bottom + 6), right: Math.max(8, Math.round(document.documentElement.clientWidth - r.right)) });
  };
  const close = useCallback((refocus = false) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }, []);
  const toggle = () => {
    if (!open) measure();
    setOpen((v) => !v);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      // The scrim closes on its own CLICK: closing on its pointerdown would unmount it mid-tap and hand the click to whatever
      // link sits under it.
      if (rootRef.current?.contains(t) || panelRef.current?.contains(t) || scrimRef.current?.contains(t)) return;
      close();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") close(true);
    };
    const onResize = () => measure();
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    // Focus moves into the portalled panel (the first item), or keyboard users could not reach it.
    const raf = window.requestAnimationFrame(() => panelRef.current?.querySelector<HTMLElement>(ITEM_SELECTOR)?.focus());
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
      window.cancelAnimationFrame(raf);
    };
  }, [open, close]);

  // A navigation (a link item, a soft sign-out) ends the menu's moment: close it when the path changes.
  // (State adjusted during render, React's documented pattern, rather than a set-state-in-effect.)
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    setOpen(false);
  }

  const onPanelKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Tab") {
      e.preventDefault();
      close(true);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    // Laid-out rows only: focus() on a folded row (the account menu's Player home from `md`) does nothing, and the arrows would stop dead beside it.
    const items = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? []).filter((el) => el.getClientRects().length > 0);
    if (items.length === 0) return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next =
      e.key === "Home" ? 0
      : e.key === "End" ? items.length - 1
      : e.key === "ArrowDown" ? (at + 1) % items.length
      : (at - 1 + items.length) % items.length;
    items[next]?.focus();
  };

  return { open, position, menuId, rootRef, triggerRef, panelRef, scrimRef, toggle, close, onPanelKeyDown };
}
