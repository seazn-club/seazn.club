// Keeping a hall TV awake (hall TV court screens, Task 7; spec §6b): the Screen Wake Lock API, held while the screen is on show.
// PURE of the browser: every browser fact (the API, whether the tab is visible, the visibility event) comes in through `WakeLockEnv`,
// so the cases a real screen meets (no API, a refused request, the tab hidden and shown, a lock the system takes back, a screen closed
// mid-request) are driven in node. `browserWakeLockEnv` is the one place that reads `navigator` and `document`.
//
// The browser lets the lock go whenever the tab is hidden, so it is asked for again when the tab is shown. A lock the system takes back
// while the tab is visible is NOT re-asked by itself (that would loop against a policy that keeps refusing); the screen says so
// politely instead, and a person's tap (`retry`) asks again. Nothing here throws: a TV that cannot be kept awake still shows its board.

/** What a held lock is to this module: the two members of the browser's `WakeLockSentinel` it uses. */
export interface WakeLockSentinelLike {
  release(): Promise<void>;
  addEventListener(type: "release", listener: () => void): void;
}

export interface WakeLockEnv {
  /** The browser's wake-lock API, absent where it has none (an old TV browser, or a page that is not a secure context). */
  wakeLock?: { request(type: "screen"): Promise<WakeLockSentinelLike> };
  /** Is the tab visible right now. */
  visible(): boolean;
  /** Call `cb` whenever the tab's visibility changes; returns the unsubscribe. */
  onVisible(cb: () => void): () => void;
}

/** `on`: the screen is held awake. `unsupported`: it is not, and may sleep (no API, a refused request, or a lock taken back). */
export type WakeLockState = "on" | "unsupported";

export interface WakeLockHold {
  /** Ask again (a person's tap on the note). A no-op while a lock is held, a request is in flight, the tab is hidden or the hold is stopped. */
  retry(): void;
  /** Let the lock go and stop listening. Idempotent. Nothing is reported after it. */
  stop(): void;
}

/** Hold the screen awake and report the state, once per CHANGE. Reports nothing while the tab starts hidden (nothing was asked yet). */
export function holdScreenAwake(env: WakeLockEnv, report: (state: WakeLockState) => void): WakeLockHold {
  let stopped = false;
  let inFlight = false;
  let held: WakeLockSentinelLike | null = null;
  let last: WakeLockState | null = null;

  const say = (state: WakeLockState): void => {
    if (stopped || state === last) return;
    last = state;
    report(state);
  };

  const api = env.wakeLock;
  if (api === undefined) {
    say("unsupported");
    return { retry: () => {}, stop: () => {} };
  }

  const letGo = async (sentinel: WakeLockSentinelLike): Promise<void> => {
    try {
      await sentinel.release();
    } catch {
      // A lock the browser already took back has nothing left to release.
    }
  };

  const acquire = async (): Promise<void> => {
    if (stopped || inFlight || held !== null || !env.visible()) return;
    inFlight = true;
    try {
      const sentinel = await api.request("screen");
      if (stopped) {
        // The screen was closed while the browser was deciding: the late lock is let go at once.
        void letGo(sentinel);
        return;
      }
      held = sentinel;
      sentinel.addEventListener("release", () => {
        if (held !== sentinel) return;
        held = null;
        // Hidden: the browser's own release, asked for again when the tab is shown. Visible: taken back, so the screen may now sleep.
        if (env.visible()) say("unsupported");
      });
      say("on");
    } catch {
      say("unsupported");
    } finally {
      inFlight = false;
    }
  };

  const off = env.onVisible(() => void acquire());
  void acquire();

  return {
    retry: () => void acquire(),
    stop: () => {
      if (stopped) return;
      stopped = true;
      off();
      const sentinel = held;
      held = null;
      if (sentinel !== null) void letGo(sentinel);
    },
  };
}

/** The real browser's environment. Where there is no `navigator` or `document` (the server render) nothing is supported. */
export function browserWakeLockEnv(): WakeLockEnv {
  const wakeLock = typeof navigator === "undefined" ? undefined : (navigator as Navigator & { wakeLock?: WakeLockEnv["wakeLock"] }).wakeLock;
  return {
    ...(wakeLock === undefined ? {} : { wakeLock }),
    visible: () => typeof document === "undefined" || document.visibilityState === "visible",
    onVisible: (cb) => {
      if (typeof document === "undefined") return () => {};
      document.addEventListener("visibilitychange", cb);
      return () => document.removeEventListener("visibilitychange", cb);
    },
  };
}
