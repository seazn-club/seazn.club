"use client";

// G4 T4 (#157): "Pages take a few seconds to change with no loading sign. I clicked twice more than once."
//
// One root island, mounted once in app/layout.tsx, and two small jobs that both want a sign the page itself cannot give:
//
//  1. NAVIGATION. A click on a same-origin link starts a 2 px bar along the top of the window, and the bar ends when the URL
//     moves (or after 10 s). A second click on the SAME pending page is swallowed (`preventDefault`), which is the owner's
//     double click. There are 370+ links, so this is ONE listener on `document` rather than a pending state per link, and
//     it is not a segment `loading.tsx`: a loading boundary streams before a gate runs, so a gate's 404 becomes a 200.
//     Not covered, on purpose: `router.push` from a button (it has its own pending state to give) and form posts.
//     It is decided in the CAPTURE phase, never after the page's handlers: a Next `<Link>` calls `preventDefault()` on every
//     local click it takes (app-dir/link.js `linkClicked`), and React's listener is on `document` too, added before this
//     one's, so a bubble listener reads `defaultPrevented === true` for every link there is and could never tell a taken
//     click from a held one. Capture can: the one thing that holds a click (the registration hub's unsaved-changes guard)
//     is a `window` capture listener, and `window` captures before `document`.
//  2. SLOW SAVES. `apiV1(..., { retryTransient: true })` (lib/client-v1.ts) tells the page, through `SAVING_SLOW_EVENT`,
//     while a write rides out a server blip; this shows one polite toast until the last such write settles.
//
// Both read their words from the `common` bundle (`clientCommon`), the one namespace a root-layout island can reach without
// shipping a whole UI catalogue to every page: the layout is static, so it cannot be handed a server-resolved dictionary.
import { useEffect, useState, useSyncExternalStore } from "react";
import { clientCommon, readActiveLocale } from "@/lib/client-dict";
import { DEFAULT_LOCALE } from "@/lib/i18n-constants";
import { SAVING_SLOW_EVENT } from "@/lib/saving-status";

/** A navigation that never lands (a redirect back to the page you are on, a route that hangs) lets go of the bar, and of
 *  the swallowed re-click, after this long. */
const MAX_PENDING_MS = 10_000;
/** How often a pending navigation looks at the URL. The URL moves in the same commit as the new page, so this is also how
 *  late the bar can outlive the page it was waiting for. */
const POLL_MS = 100;

/** What `navTargetOf` needs of an anchor: its resolved `href`, and its `target` / `download` ATTRIBUTES (null when absent;
 *  the `download` property cannot tell an absent attribute from a bare one, so the attribute is what is read). */
export interface AnchorLike {
  href: string;
  target?: string | null;
  download?: string | null;
  /** `data-nav-bar="off"`: the page opens this link's target in place (a handler takes the click), so no URL change will
   *  ever end a bar for it. */
  navBar?: string | null;
}

/** What it needs of the click. A plain left click is the default. */
export interface ClickLike {
  button?: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

/** The page a click is taking the window to, as path + search (a hash is not sent to the server), or null when the click is
 *  not a navigation worth a sign: a link marked `data-nav-bar="off"`, a modified or non-primary click (it opens a tab), another window or a download, another
 *  origin, `/api/` (it answers a file or a redirect the browser may not navigate to, so a bar for it would hang), or the page
 *  the window is already on (this includes a hash-only link). `current` is the window's `location.href`. */
export function navTargetOf(anchor: AnchorLike, current: string, click: ClickLike = {}): string | null {
  if ((click.button ?? 0) !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return null;
  if (anchor.target && anchor.target !== "_self") return null;
  if (anchor.download != null) return null;
  if (anchor.navBar === "off") return null;
  let from: URL;
  let to: URL;
  try {
    from = new URL(current);
    to = new URL(anchor.href, from);
  } catch {
    return null;
  }
  if (to.origin !== from.origin || to.pathname.startsWith("/api/")) return null;
  const key = to.pathname + to.search;
  return key === from.pathname + from.search ? null : key;
}

/** One navigation in flight: the page it is going to, the page it left, and when it started. */
interface Pending {
  key: string;
  from: string;
  at: number;
}

let pending: Pending | null = null;
const subscribers = new Set<() => void>();

function setPending(next: Pending | null): void {
  if (pending === next) return;
  pending = next;
  for (const notify of subscribers) notify();
}

function subscribePending(notify: () => void): () => void {
  subscribers.add(notify);
  return () => {
    subscribers.delete(notify);
  };
}

const readPending = (): Pending | null => pending;
const noPending = (): Pending | null => null;
const neverNotifies = (): (() => void) => () => undefined;
const englishOnServer = (): typeof DEFAULT_LOCALE => DEFAULT_LOCALE;

const hereKey = (): string => window.location.pathname + window.location.search;

/** A click on the page that is already pending, while it is still inside the cap: the owner's second click. */
function isRepeat(p: Pending | null, target: string, now: number): boolean {
  return p !== null && p.key === target && now - p.at < MAX_PENDING_MS;
}

/** The window has left the page it was on (a redirect counts: it lands somewhere else), or the cap is up. */
function isDone(p: Pending, now: number): boolean {
  return hereKey() !== p.from || now - p.at >= MAX_PENDING_MS;
}

/** The anchor a click landed in, as the pure decision wants it, or null (not a link; an SVG `<a>`, whose `href` is not a string). */
function anchorOf(event: Event): AnchorLike | null {
  const el = event.target as { closest?: (selector: string) => unknown } | null;
  if (!el || typeof el.closest !== "function") return null;
  const a = el.closest("a[href]") as { href: unknown; getAttribute: (name: string) => string | null } | null;
  if (!a || typeof a.href !== "string") return null;
  return { href: a.href, target: a.getAttribute("target"), download: a.getAttribute("download"), navBar: a.getAttribute("data-nav-bar") };
}

export function NavProgress() {
  const inFlight = useSyncExternalStore(subscribePending, readPending, noPending);
  const locale = useSyncExternalStore(neverNotifies, readActiveLocale, englishOnServer);
  const [slow, setSlow] = useState(false);

  // The click. Capture runs before any page handler, so it sees the click as the guard left it: `defaultPrevented` here is the
  // unsaved-changes guard's hold (a `window` capture listener, run before this `document` one), and a held link is not a
  // navigation, so it shows nothing and is not swallowed. A repeat of the pending page is swallowed here, before the Link's
  // onClick can hand it to the router a second time (the Link leaves a prevented click alone).
  useEffect(() => {
    const onClick = (event: Event) => {
      if (event.defaultPrevented) return;
      const anchor = anchorOf(event);
      if (!anchor) return;
      const target = navTargetOf(anchor, window.location.href, event as MouseEvent);
      if (!target) return;
      if (isRepeat(pending, target, Date.now())) {
        event.preventDefault();
        return;
      }
      setPending({ key: target, from: hereKey(), at: Date.now() });
    };
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      setPending(null);
    };
  }, []);

  // The end: the URL moving off the page the click started on, or the cap.
  useEffect(() => {
    if (!inFlight) return;
    const timer = setInterval(() => {
      if (isDone(inFlight, Date.now())) setPending(null);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [inFlight]);

  // `aria-busy` on the body for the length of it, so a screen reader hears that the page is about to change.
  const busy = inFlight !== null;
  useEffect(() => {
    if (!busy) return;
    document.body.setAttribute("aria-busy", "true");
    return () => document.body.removeAttribute("aria-busy");
  }, [busy]);

  // The toast: `detail.on` is the aggregate (true while ANY write still retries), so it is read, never counted here.
  useEffect(() => {
    const onSlow = (event: Event) => setSlow((event as CustomEvent<{ on?: boolean }>).detail?.on === true);
    window.addEventListener(SAVING_SLOW_EVENT, onSlow);
    return () => window.removeEventListener(SAVING_SLOW_EVENT, onSlow);
  }, []);

  return (
    <>
      {inFlight && (
        // Fixed and 2 px, so it moves nothing; it never takes a tap. The crawl, its delay and its reduced-motion form are
        // globals.css `.nav-progress-bar`.
        <div
          role="progressbar"
          aria-label={clientCommon(locale, "nav.loading")}
          data-testid="nav-progress"
          className="pointer-events-none fixed inset-x-0 top-[env(safe-area-inset-top,0px)] z-[60] h-0.5 print:hidden"
        >
          <div className="nav-progress-bar h-full w-full bg-gradient-to-r from-violet-600 to-fuchsia-400 shadow-[0_0_8px_rgba(124,58,237,0.55)]" />
        </div>
      )}
      {/* Mounted when empty: a live region inserted together with its words is announced unreliably. Zero height until the
          toast is in it, `pointer-events-none` so it never covers a tap (the scoring pad's controls live at the bottom). */}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex justify-center px-3 print:hidden"
      >
        {slow && (
          <p
            data-testid="saving-slow-toast"
            className="mb-[calc(0.75rem+env(safe-area-inset-bottom))] max-w-full rounded-2xl bg-slate-900/90 px-4 py-2 text-center text-xs font-medium text-white shadow-lg sm:text-sm"
          >
            {clientCommon(locale, "net.savingSlow")}
          </p>
        )}
      </div>
    </>
  );
}
