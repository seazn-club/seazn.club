"use client";
// The kiosk chrome of a screen on a wall (hall TV court screens, Task 7; spec §6b): the little a screen needs from its person and nothing
// the board does not. The hall TV's board and wall mount it, and so does the slideshow, which is why it lives outside `components/tv`:
// no stream or kiosk surface may import the TV tree, where the scoring QR is (tv/__tests__/scoring-qr-isolation.test.ts). A full-screen button (a browser opens full screen only on a person's gesture, so a TV cannot be put there from
// code), and a polite note when the screen cannot be kept awake. Both are drawn over the board, hidden until someone is there:
// they show for a few seconds after the page loads (the moment someone is setting the TV up) and for a few seconds after any
// input, then fade, and the pointer goes with them (`useIdleReveal`, which the screen reads for its own cursor rule).
//
// Every browser fact comes in through an injected env, so node tests drive the sequences a TV meets (a browser with no full screen,
// a refused request, a lock taken back) and the browser's own objects are read in exactly one place each (`browserFullscreenEnv`,
// `browserActivity`, and wake-lock.ts's `browserWakeLockEnv`).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactElement } from "react";
import "./kiosk-controls.css";
import type { KioskWords } from "./kiosk-words";
import { browserWakeLockEnv, holdScreenAwake, type WakeLockEnv, type WakeLockHold, type WakeLockState } from "./wake-lock";

/** How long the chrome stays up after the page loads and after the last input. */
export const REVEAL_MS = 6_000;

// ── full screen ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface FullscreenEnv {
  /** The browser can put the page in full screen (an iPhone's Safari and some TV browsers cannot). */
  supported(): boolean;
  /** The page is in full screen now. */
  active(): boolean;
  request(): Promise<void>;
  exit(): Promise<void>;
  /** Call `cb` when the page enters or leaves full screen; returns the unsubscribe. */
  subscribe(cb: () => void): () => void;
}

/** The real browser's full screen. The server render has no `document`: nothing is supported there. */
export const browserFullscreenEnv: FullscreenEnv = {
  supported: () => typeof document !== "undefined" && document.fullscreenEnabled === true,
  active: () => typeof document !== "undefined" && document.fullscreenElement !== null,
  request: () => document.documentElement.requestFullscreen(),
  exit: () => document.exitFullscreen(),
  subscribe: (cb) => {
    if (typeof document === "undefined") return () => {};
    document.addEventListener("fullscreenchange", cb);
    return () => document.removeEventListener("fullscreenchange", cb);
  },
};

const never = () => false;

/** Whether full screen is on, whether it can be, and the one toggle. Both facts are the server's `false` until the page is hydrated, so
 *  the markup the server sends carries no guess about the visitor's browser. */
export function useFullscreen(env: FullscreenEnv = browserFullscreenEnv): { supported: boolean; active: boolean; toggle: () => void } {
  const supported = useSyncExternalStore(env.subscribe, () => env.supported(), never);
  const active = useSyncExternalStore(env.subscribe, () => env.active(), never);
  const toggle = useCallback(() => {
    // A refused request (no gesture, a policy) changes nothing on screen: the button stays what it was.
    void (env.active() ? env.exit() : env.request()).catch(() => {});
  }, [env]);
  return { supported, active, toggle };
}

// ── input: reveal the chrome, hide the pointer ────────────────────────────────────────────────────────────────────────────

/** The input a person at a TV gives: a remote's key, a mouse or a touch. Subscribes `cb`; returns the unsubscribe. */
export type ActivitySource = (cb: () => void) => () => void;

const ACTIVITY_EVENTS = ["pointermove", "pointerdown", "keydown", "touchstart", "wheel"] as const;

export const browserActivity: ActivitySource = (cb) => {
  if (typeof document === "undefined") return () => {};
  for (const type of ACTIVITY_EVENTS) document.addEventListener(type, cb, { passive: true });
  return () => {
    for (const type of ACTIVITY_EVENTS) document.removeEventListener(type, cb);
  };
};

/** True for `ms` after the page loads and after every input, false otherwise. The screen draws its pointer with it too. */
export function useIdleReveal(given: ActivitySource = browserActivity, ms: number = REVEAL_MS): boolean {
  const [revealed, setRevealed] = useState(true);
  // The source the screen STARTED with, kept for its whole life. It cannot be a dependency of the effect below: the production bundle
  // inlines the default into this parameter list, so every render builds a fresh function, and an effect keyed on it re-arms the clock
  // on every render (a poll tick, a health change), which on a screen that renders more often than `ms` never lets the chrome or the
  // pointer hide. Seen in a browser, invisible to node tests; the test passes a new source per render to pin it.
  const [source] = useState(() => given);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const arm = () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        setRevealed(false);
      }, ms);
    };
    arm(); // the first reveal, from the page's load
    const off = source(() => {
      setRevealed(true);
      arm();
    });
    return () => {
      off();
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [source, ms]);
  return revealed;
}

// ── screen awake ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** `null` until the screen has said anything (a tab that started hidden asks nothing yet), then `on` or `unsupported`. */
export function useScreenAwake(given: () => WakeLockEnv = browserWakeLockEnv): { state: WakeLockState | null; retry: () => void } {
  const [state, setState] = useState<WakeLockState | null>(null);
  // The factory the screen STARTED with, kept for its whole life: the production bundle inlines the default into this parameter list (a
  // fresh function every render, as with `useIdleReveal`), and an effect keyed on it would release and re-request the lock on every render.
  const [makeEnv] = useState(() => given);
  const hold = useRef<WakeLockHold | null>(null);
  useEffect(() => {
    const h = holdScreenAwake(makeEnv(), setState);
    hold.current = h;
    return () => {
      h.stop();
      hold.current = null;
    };
  }, [makeEnv]);
  const retry = useCallback(() => hold.current?.retry(), []);
  return { state, retry };
}

// ── the chrome ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface KioskControlsProps {
  chrome: KioskWords;
  /** Whether the chrome is up (`useIdleReveal`); the screen owns it so its pointer rule follows the same clock. */
  revealed: boolean;
  /** Where the chrome sits (kiosk-controls.css). Absent, the viewport's bottom corners (a court's board). `top` is the court wall,
   *  whose bottom edge is the cells' names: the chrome sits over its header band. `inline` is a screen with a header of its own (the
   *  slideshow), which gives the chrome a place in that row, so nothing is covered. */
  placement?: "top" | "inline";
  /** Test seams: the browser's full screen and wake lock. Absent, the real ones. */
  fullscreenEnv?: FullscreenEnv;
  wakeLockEnv?: () => WakeLockEnv;
  /** Given, the screen draws the "cannot keep awake" note itself and the chrome draws none: this is told what the wake lock said (`null`
   *  at load, until it has said anything) whenever that changes. For a screen whose frame has no free corner for a sentence (the hall TV
   *  channel's header holds it, `channel/frame.tsx`). Absent, the chrome's own note stands beside its button. */
  reportAwake?: (state: WakeLockState | null) => void;
}

export function KioskControls({ chrome, revealed, placement, fullscreenEnv, wakeLockEnv, reportAwake }: KioskControlsProps): ReactElement {
  const fullscreen = useFullscreen(fullscreenEnv);
  const awake = useScreenAwake(wakeLockEnv);
  // Told once per CHANGE of what the lock said, whichever function the screen hands over on a later render (a fresh one each time would
  // otherwise re-tell it on every render): the latest is kept in a ref, and only the state keys the telling.
  const tell = useRef(reportAwake);
  useEffect(() => {
    tell.current = reportAwake;
  });
  useEffect(() => {
    tell.current?.(awake.state);
  }, [awake.state]);
  const toggle = (e: MouseEvent<HTMLButtonElement>) => {
    fullscreen.toggle();
    // A tap is a person's gesture, which some browsers want before they will hold a screen awake: ask again with it.
    awake.retry();
    // The chrome stays up while it holds focus (`:focus-within` in kiosk-controls.css, which is what keeps a keyboard user's focused
    // control from vanishing under them), and a click, a tap or a remote's Enter leaves THIS button focused: so without this a pressed
    // button pins the chrome on the board for good. Let go of focus once the press has done its work.
    e.currentTarget.blur();
  };
  return (
    <div className="tv-kiosk" data-testid="tv-kiosk" data-revealed={revealed ? "true" : "false"} data-place={placement}>
      {awake.state === "unsupported" && reportAwake === undefined ? (
        <p className="tv-kiosk-note" data-testid="tv-wake-note" role="status">
          {chrome.wakeLockUnsupported}
        </p>
      ) : null}
      {fullscreen.supported ? (
        <button type="button" className="tv-kiosk-button" data-testid="tv-fullscreen" aria-pressed={fullscreen.active} onClick={toggle}>
          <svg className="tv-kiosk-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            {fullscreen.active ? <path d="M6 1v5H1M10 1v5h5M6 15v-5H1M10 15v-5h5" /> : <path d="M1 6V1h5M10 1h5v5M15 10v5h-5M6 15H1v-5" />}
          </svg>
          <span>{fullscreen.active ? chrome.fullscreenExit : chrome.fullscreenEnter}</span>
        </button>
      ) : null}
    </div>
  );
}
