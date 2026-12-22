"use client";

// Full screen for the schedule board (owner, option A, 2026-12-21): one button in the board's view row makes the board fill the
// window, covering the site header, the division or competition header and tabs, and the footer, so more rows and courts fit.
//
// ONE TREE. The board's own root element becomes the cover (`FULLSCREEN_ROOT_CLASS`: fixed, inset 0, above the site header), so
// nothing is mounted twice and no state, focus or open panel is lost on the way in or out. Every layer the board opens itself
// (the Move panel, the conflicts and AI panels, the confirm dialogs, menus, tips) is a descendant and so still paints above it.
// Not on a phone: below md the toggle is not shown, and a window narrowed past md leaves full screen. Not remembered, not in the URL.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import { useMsg } from "@/components/i18n/dict-provider";
import { useMdUp } from "@/components/ui/use-md-up";

/**
 * The board root while it covers the window. z-40: over the site header (z-20) and the board's own phone tray (z-30); under the
 * app-wide dialogs, account menu and toasts (z-50 and up), so nothing the app opens over a page renders behind the board. No
 * transform, filter or backdrop blur here: any of them would trap the board's own fixed panels and dialogs inside this box.
 */
export const FULLSCREEN_ROOT_CLASS =
  "fixed inset-0 z-40 flex flex-col space-y-4 overflow-y-auto overscroll-contain bg-background p-4 outline-none lg:px-6";

/**
 * What closes on Escape and sits above the board, so the board leaves full screen only when none is open (the topmost closes first).
 * Anywhere in the page: a dialog (the board's confirms, the Move panel, the app's own confirm, the tour). Inside the board: a native
 * `<details>` menu (the stage picker, Documents), a tip or the help popover (`role="note"`, rendered only while open), an open hint.
 */
const DIALOG_OPEN = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open]';
const POPOVER_OPEN = 'details[open], [role="note"], [data-hint-bubble][data-open="true"]';

function escapeIsTaken(root: HTMLElement | null): boolean {
  return document.querySelector(DIALOG_OPEN) !== null || (root?.querySelector(POPOVER_OPEN) ?? null) !== null;
}

/**
 * What stays usable beside the cover when the rest of the page is made `inert`: the app's own layers, mounted in the root layout as
 * siblings of the page (NavProgress's bar and its live toast, the cookie banner, which paints over the cover), a dialog the app
 * already has open there (its confirm, the tour), and Next's route announcer. A layer that mounts later (a confirm, the tour, a
 * body portal) is a new element and was never made inert.
 */
const STAYS_USABLE =
  '[data-testid="nav-progress"], [aria-live], [data-testid="cookie-consent"], [role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], next-route-announcer';

/**
 * The full-screen state and its behaviours: Escape closes the open panels one at a time and then leaves, the page behind does not
 * scroll and cannot be reached by keyboard or screen reader, the board's side panels start below the toggle, and focus moves into
 * the board on the way in and back to the toggle on the way out.
 * `closers`: the board's own panels that Escape closes and the DOM cannot see as dialogs (the AI console, the conflicts panel), as
 * the function that closes each, `null` while it is shut, topmost first. They hear Escape only from inside themselves, so while one
 * is open the board closes it from anywhere, before it leaves full screen.
 */
export function useBoardFullscreen(closers: ReadonlyArray<(() => void) | null>) {
  const mdUp = useMdUp();
  const [on, setOn] = useState(false);
  // Below md there is no toggle to leave by.
  if (on && mdUp === false) setOn(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const closersRef = useRef(closers);
  useEffect(() => {
    closersRef.current = closers;
  });

  // Capture phase on the window, so this runs BEFORE any panel's own Escape handler and sees the page as it was when the key went
  // down. Topmost first: a popover or a dialog (the Move panel among them) closes itself on this Escape and the board does nothing;
  // else the first open panel closes; else the board leaves full screen.
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      if (escapeIsTaken(rootRef.current)) return;
      const close = closersRef.current.find((c) => c !== null);
      if (close) close();
      else setOn(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [on]);

  // The page behind (the site header, the division header and tabs, the footer) is covered but still in the tab order and the
  // accessibility tree: make every sibling on the way up from the board inert, and give back exactly what was taken (an element
  // that was already inert stays so).
  useEffect(() => {
    const root = rootRef.current;
    if (!on || !root) return;
    const taken: Element[] = [];
    for (let node: Element = root; node.parentElement && node !== document.body; node = node.parentElement) {
      for (const sibling of node.parentElement.children) {
        if (sibling === node || sibling.hasAttribute("inert") || sibling.matches(STAYS_USABLE)) continue;
        sibling.setAttribute("inert", "");
        taken.push(sibling);
      }
    }
    return () => {
      for (const el of taken) el.removeAttribute("inert");
    };
  }, [on]);

  // The board's side panels (the conflicts panel, the AI console) are fixed to the window's top right, where the view row ends and
  // this toggle sits in full screen: they start below the toggle instead (`--board-panel-top`, read by their `top` and `max-height`;
  // unset outside full screen, so they keep their own values there). Measured after every render of the board (a notice can appear
  // above the toggle) and whenever one of the board's rows changes size (Advanced opening, a narrower window); at the cover's own
  // scroll 0, so scrolling only moves the toggle further up from the panels.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const toggle = toggleRef.current;
    if (!on || !root || !toggle) return;
    const place = () =>
      root.style.setProperty("--board-panel-top", `${Math.ceil(toggle.getBoundingClientRect().bottom + root.scrollTop) + 8}px`);
    place();
    const rows = new ResizeObserver(place);
    for (const row of root.children) rows.observe(row);
    return () => {
      rows.disconnect();
      root.style.removeProperty("--board-panel-top");
    };
  });

  // The page scrolls on <html> here (`html, body { overflow-x: clip }` hands html's overflow to the viewport), so that is the one
  // to hold; its own inline value comes back on the way out.
  useEffect(() => {
    if (!on) return;
    const html = document.documentElement;
    const before = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      html.style.overflow = before;
    };
  }, [on]);

  const wasOn = useRef(false);
  useEffect(() => {
    if (on) rootRef.current?.focus({ preventScroll: true });
    else if (wasOn.current) toggleRef.current?.focus({ preventScroll: true });
    wasOn.current = on;
  }, [on]);

  return { on, toggle: () => setOn((v) => !v), rootRef, toggleRef };
}

/** The toggle: an icon button from md up, named for what it will do, `aria-pressed` while the board is full screen. */
export function BoardFullscreenToggle({
  on,
  onToggle,
  buttonRef,
}: {
  on: boolean;
  onToggle: () => void;
  buttonRef?: React.Ref<HTMLButtonElement>;
}) {
  const msg = useMsg();
  const label = msg(on ? "board.fullscreen.exit" : "board.fullscreen.enter");
  const Icon = on ? Minimize2 : Maximize2;
  return (
    <button
      ref={buttonRef}
      type="button"
      data-testid="board-fullscreen"
      aria-pressed={on}
      aria-label={label}
      title={label}
      onClick={onToggle}
      className={`btn btn-ghost hidden min-h-11 min-w-11 p-0 md:ms-auto md:inline-flex ${on ? "bg-purple-100" : ""}`}
    >
      <Icon aria-hidden className="h-4 w-4 shrink-0" strokeWidth={2} />
    </button>
  );
}
