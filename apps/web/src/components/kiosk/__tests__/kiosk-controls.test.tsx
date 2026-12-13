// The kiosk chrome of a hall TV screen (hall TV court screens, Task 7): the full-screen button, the polite "may sleep" note and the
// reveal clock that shows them for a few seconds and then hides them with the pointer. Driven through `renderIsland` (no DOM here), with
// the browser's full screen, wake lock and input all injected, so each case below is a thing a real TV does:
//  - a browser that cannot do full screen shows no button at all (and the same browser, on a button that can, shows it: the pair);
//  - a tap enters full screen, a second tap leaves it, and the button says which; the browser's own change (the remote's Back key) moves
//    the button without a tap;
//  - a request the browser refuses changes nothing and throws nothing;
//  - the note shows when the screen cannot be held awake, goes when a tap recovers it, and is absent where the lock is held;
//  - the chrome is up at load, down `REVEAL_MS` later, up again on input, and a second input moves the deadline.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactElement } from "react";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import { KioskControls, REVEAL_MS, useIdleReveal, type ActivitySource, type FullscreenEnv } from "../kiosk-controls";
import type { WakeLockEnv, WakeLockSentinelLike } from "../wake-lock";

const CHROME = { fullscreenEnter: "⟦enter⟧", fullscreenExit: "⟦exit⟧", wakeLockUnsupported: "⟦asleep⟧" };

/** A browser's full screen as plain state the test drives, every call counted. */
function fakeFullscreen(opts: { supported?: boolean; active?: boolean } = {}) {
  const state = { supported: opts.supported ?? true, active: opts.active ?? false };
  const listeners = new Set<() => void>();
  const env = {
    supported: () => state.supported,
    active: () => state.active,
    request: vi.fn(async () => {
      state.active = true;
      for (const cb of [...listeners]) cb();
    }),
    exit: vi.fn(async () => {
      state.active = false;
      for (const cb of [...listeners]) cb();
    }),
    subscribe: (cb: () => void) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
  } satisfies FullscreenEnv;
  /** The browser changes it by itself (the remote's Back key). */
  const browserSets = (active: boolean) => {
    state.active = active;
    for (const cb of [...listeners]) cb();
  };
  return { env, browserSets, listenerCount: () => listeners.size };
}

/** A wake-lock environment for the chrome: a stable factory (the hook keys its effect on it). */
function fakeAwake(opts: { supported?: boolean; visible?: boolean } = {}) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the typed parameter is what `mock.calls` reports
  const request = vi.fn(async (_t: "screen"): Promise<WakeLockSentinelLike> => ({ release: async () => {}, addEventListener: () => {} }));
  const listeners = new Set<() => void>();
  const env: WakeLockEnv = {
    ...((opts.supported ?? true) ? { wakeLock: { request } } : {}),
    visible: () => opts.visible ?? true,
    onVisible: (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
  };
  return { make: () => env, request, listenerCount: () => listeners.size };
}

/** A tap: the element's own `onClick`, called the way a browser calls it (with the event, whose `currentTarget` is the button). Returns
 *  the `blur` the button was handed, so a test can see whether the press let go of its focus. */
const tap = (el: ReactElement): ReturnType<typeof vi.fn> => {
  const blur = vi.fn();
  (propsOf(el)["onClick"] as (e: unknown) => void)({ currentTarget: { blur } });
  return blur;
};
const byId = (island: { tree: () => ReactElement[] }, id: string): ReactElement | undefined => island.tree().find((el) => propsOf(el)["data-testid"] === id);
const settle = () => new Promise<void>((r) => setTimeout(r, 0));

function mount(opts: { fullscreen?: ReturnType<typeof fakeFullscreen>; awake?: ReturnType<typeof fakeAwake>; revealed?: boolean } = {}) {
  const fullscreen = opts.fullscreen ?? fakeFullscreen();
  const awake = opts.awake ?? fakeAwake();
  // `hydrate`: the full-screen facts are browser stores, read after hydration exactly as a browser does.
  const island = renderIsland(KioskControls, { chrome: CHROME, revealed: opts.revealed ?? true, fullscreenEnv: fullscreen.env, wakeLockEnv: awake.make }, (n) => walk(n), { hydrate: true });
  return { island, fullscreen, awake };
}

describe("the full-screen button", () => {
  it("is drawn where the browser can do full screen, and absent where it cannot (the pair), in the caller's words", () => {
    const can = mount();
    const button = byId(can.island, "tv-fullscreen");
    expect(button, "a browser that can").toBeDefined();
    expect(JSON.stringify(propsOf(button!).children), "the enter words").toContain(CHROME.fullscreenEnter);
    expect(propsOf(button!)["aria-pressed"]).toBe(false);
    const cannot = mount({ fullscreen: fakeFullscreen({ supported: false }) });
    expect(byId(cannot.island, "tv-fullscreen"), "a browser that cannot").toBeUndefined();
    expect(byId(cannot.island, "tv-kiosk"), "the chrome itself is still there (it may hold the note)").toBeDefined();
  });

  it("a tap enters full screen, the button then says exit and is pressed; a second tap leaves it (a sequence, never a one-way)", async () => {
    const { island, fullscreen } = mount();
    tap(byId(island, "tv-fullscreen")!);
    await settle();
    expect(fullscreen.env.request).toHaveBeenCalledTimes(1);
    expect(fullscreen.env.exit).not.toHaveBeenCalled();
    let button = byId(island, "tv-fullscreen")!;
    expect(propsOf(button)["aria-pressed"], "pressed while in full screen").toBe(true);
    expect(JSON.stringify(propsOf(button).children)).toContain(CHROME.fullscreenExit);
    tap(button);
    await settle();
    expect(fullscreen.env.exit).toHaveBeenCalledTimes(1);
    button = byId(island, "tv-fullscreen")!;
    expect(propsOf(button)["aria-pressed"]).toBe(false);
    expect(JSON.stringify(propsOf(button).children)).toContain(CHROME.fullscreenEnter);
  });

  it("follows the browser's own change (the remote's Back key leaves full screen) with no tap", () => {
    const { island, fullscreen } = mount();
    fullscreen.browserSets(true);
    expect(propsOf(byId(island, "tv-fullscreen")!)["aria-pressed"]).toBe(true);
    fullscreen.browserSets(false);
    expect(propsOf(byId(island, "tv-fullscreen")!)["aria-pressed"]).toBe(false);
  });

  it("a request the browser refuses changes nothing and throws nothing; the button is still there for the next tap", async () => {
    const base = fakeFullscreen();
    // A plain function, NOT `vi.fn().mockRejectedValueOnce`: a spy attaches its own handler to the promise it returns (to record the
    // settled result), which marks a rejection handled and makes an unhandled-rejection check vacuous (mutation K7 survived on it).
    let refused = false;
    const fullscreen = {
      ...base,
      env: {
        ...base.env,
        request: (): Promise<void> => {
          if (refused) return base.env.request();
          refused = true;
          return Promise.reject(Object.assign(new Error("not allowed"), { name: "NotAllowedError" }));
        },
      },
    };
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => void unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    // The cast is the point of the plain function above: `mount` types the env as the spy's, and the spy is what must not be used here.
    const { island } = mount({ fullscreen: fullscreen as unknown as ReturnType<typeof fakeFullscreen> });
    tap(byId(island, "tv-fullscreen")!);
    await settle();
    process.off("unhandledRejection", onUnhandled);
    expect(refused, "premise: the refusal was actually delivered").toBe(true);
    expect(unhandled, "no unhandled rejection").toEqual([]);
    expect(propsOf(byId(island, "tv-fullscreen")!)["aria-pressed"], "still not full screen").toBe(false);
    tap(byId(island, "tv-fullscreen")!);
    await settle();
    expect(propsOf(byId(island, "tv-fullscreen")!)["aria-pressed"], "the next tap works").toBe(true);
  });

  it("a press lets go of the button's focus, so the chrome can fade: every press, in both directions, and never before the press", async () => {
    // The chrome stays up while it holds focus (`:focus-within`), and a click leaves the button focused: without the blur a pressed
    // button pins the chrome on the board for good (review I1; seen in a browser as chrome that never faded after Full screen).
    const { island, fullscreen } = mount();
    const blurs: number[] = [];
    for (const [i, expectCalls] of [[0, "request"], [1, "exit"], [2, "request"]] as const) {
      const blur = tap(byId(island, "tv-fullscreen")!);
      await settle();
      expect(blur, `press ${i + 1} (${expectCalls})`).toHaveBeenCalledTimes(1);
      blurs.push(blur.mock.calls.length);
    }
    expect(blurs, "anti-vacuity: three presses, each let go").toEqual([1, 1, 1]);
    expect(fullscreen.env.request, "the presses did their work too").toHaveBeenCalledTimes(2);
    expect(fullscreen.env.exit).toHaveBeenCalledTimes(1);
  });

  it("a press that the browser refuses still lets go of focus (a refused request must not pin the chrome either)", async () => {
    const base = fakeFullscreen();
    const env = { ...base.env, request: (): Promise<void> => Promise.reject(new Error("not allowed")) };
    const { island } = mount({ fullscreen: { ...base, env } as unknown as ReturnType<typeof fakeFullscreen> });
    const blur = tap(byId(island, "tv-fullscreen")!);
    await settle();
    expect(blur).toHaveBeenCalledTimes(1);
  });

  it("lets go of the browser's full-screen event when the screen is closed", () => {
    const { island, fullscreen } = mount();
    expect(fullscreen.listenerCount(), "premise: it listens while mounted").toBeGreaterThan(0);
    island.unmount();
    expect(fullscreen.listenerCount()).toBe(0);
  });

  it("lets go of the wake lock's tab listener too when the screen is closed", async () => {
    const { island, awake } = mount();
    await settle();
    expect(awake.listenerCount(), "premise: it listens for the tab being shown").toBeGreaterThan(0);
    island.unmount();
    expect(awake.listenerCount()).toBe(0);
  });

  it("is the SERVER'S markup before hydration: no button (the server cannot know the browser), and the same chrome element", () => {
    const fullscreen = fakeFullscreen();
    const server = renderIsland(KioskControls, { chrome: CHROME, revealed: true, fullscreenEnv: fullscreen.env, wakeLockEnv: fakeAwake().make }, (n) => walk(n));
    expect(byId(server, "tv-fullscreen"), "no hydration, no guess").toBeUndefined();
    expect(byId(server, "tv-kiosk")).toBeDefined();
  });
});

describe("the screen-awake note", () => {
  it("shows, in the caller's words, where the browser cannot hold the screen awake, and is absent where it can (the pair)", async () => {
    const cannot = mount({ awake: fakeAwake({ supported: false }) });
    await settle();
    const note = byId(cannot.island, "tv-wake-note");
    expect(note, "a browser with no wake lock").toBeDefined();
    expect(propsOf(note!).role, "a polite status, not an alert").toBe("status");
    expect(JSON.stringify(propsOf(note!).children)).toContain(CHROME.wakeLockUnsupported);
    const can = mount();
    await settle();
    expect(byId(can.island, "tv-wake-note"), "a browser that holds it").toBeUndefined();
  });

  it("a refused lock shows the note, and the person's tap on the button asks again and takes it away", async () => {
    const awake = fakeAwake();
    awake.request.mockRejectedValueOnce(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
    const { island } = mount({ awake });
    await settle();
    expect(byId(island, "tv-wake-note"), "refused at load").toBeDefined();
    tap(byId(island, "tv-fullscreen")!);
    await settle();
    expect(awake.request, "the tap asked again").toHaveBeenCalledTimes(2);
    expect(byId(island, "tv-wake-note"), "and the second ask held").toBeUndefined();
  });

  it("a re-render does NOT release and re-take the lock, even when it hands the chrome a NEW factory each time (same inlined-default trap as the idle clock)", async () => {
    // The production bundle inlines the default factory into the hook's parameter list, so every render builds a fresh function; an effect
    // keyed on it stopped the hold and started another on every render (a poll tick on the screen), each one a release and a new request.
    const awake = fakeAwake();
    const fresh = () => () => awake.make();
    const island = renderIsland(KioskControls, { chrome: CHROME, revealed: true, fullscreenEnv: fakeFullscreen().env, wakeLockEnv: fresh() }, (n) => walk(n), { hydrate: true });
    await settle();
    expect(awake.request, "premise: held once at load").toHaveBeenCalledTimes(1);
    expect(awake.listenerCount(), "premise: one visibility listener").toBe(1);
    let renders = 0;
    for (const revealed of [false, true, false, true, false]) {
      island.rerender({ chrome: CHROME, revealed, fullscreenEnv: fakeFullscreen().env, wakeLockEnv: fresh() });
      await settle();
      renders++;
    }
    expect(renders, "anti-vacuity: five more renders, five more factories").toBe(5);
    expect(awake.request, "never asked again by a render").toHaveBeenCalledTimes(1);
    expect(awake.listenerCount(), "never a second listener (nor a lost one)").toBe(1);
    island.unmount();
    expect(awake.listenerCount(), "closed: nothing listens").toBe(0);
  });

  it("a tab that STARTS hidden has said nothing yet, so there is no note (silence is not 'unsupported')", async () => {
    const { island, awake } = mount({ awake: fakeAwake({ visible: false }) });
    await settle();
    expect(awake.request, "nothing was asked while hidden").not.toHaveBeenCalled();
    expect(byId(island, "tv-wake-note")).toBeUndefined();
  });

  it("is drawn in the chrome that fades with it: its parent carries the reveal state", () => {
    const shown = mount({ revealed: true });
    expect(propsOf(byId(shown.island, "tv-kiosk")!)["data-revealed"]).toBe("true");
    const hidden = mount({ revealed: false });
    expect(propsOf(byId(hidden.island, "tv-kiosk")!)["data-revealed"]).toBe("false");
  });
});

// A screen with a frame of its own (the hall TV channel) has no free corner for a sentence: it draws the note itself, in the header's row,
// and the chrome only tells it what the wake lock said (`reportAwake`). Capture review, 2026-12-13: the chrome's own note lay over the
// sponsors' strip.
describe("a screen that draws the note itself (reportAwake)", () => {
  const mountReporting = (awake: ReturnType<typeof fakeAwake>, said: unknown[]) =>
    renderIsland(KioskControls, { chrome: CHROME, revealed: true, fullscreenEnv: fakeFullscreen().env, wakeLockEnv: awake.make, reportAwake: (s: unknown) => void said.push(s) }, (n) => walk(n), { hydrate: true });

  it("draws no note of its own where the browser cannot hold the screen, and tells the screen the state: silence at load, then unsupported", async () => {
    const said: unknown[] = [];
    const island = mountReporting(fakeAwake({ supported: false }), said);
    await settle();
    expect(said, "told once per change, the first being 'nothing said yet'").toEqual([null, "unsupported"]);
    expect(byId(island, "tv-wake-note"), "the note is the screen's now").toBeUndefined();
    expect(byId(island, "tv-fullscreen"), "the button stays the chrome's").toBeDefined();
  });

  it("a tap that wins the lock tells the screen it is held (the second call), and a render in between tells it nothing new", async () => {
    const said: unknown[] = [];
    const awake = fakeAwake();
    awake.request.mockRejectedValueOnce(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
    const island = mountReporting(awake, said);
    await settle();
    expect(said).toEqual([null, "unsupported"]);
    island.rerender({ chrome: CHROME, revealed: false, fullscreenEnv: fakeFullscreen().env, wakeLockEnv: awake.make, reportAwake: (s: unknown) => void said.push(s) });
    await settle();
    expect(said.length, "a render says nothing: the state did not change").toBe(2);
    tap(byId(island, "tv-fullscreen")!);
    await settle();
    expect(said, "the tap asked again and held").toEqual([null, "unsupported", "on"]);
  });

  it("is the pair of the chrome's own note: with no reporter the chrome still draws it", async () => {
    const own = mount({ awake: fakeAwake({ supported: false }) });
    await settle();
    expect(byId(own.island, "tv-wake-note"), "no reportAwake: the chrome's own note").toBeDefined();
  });
});

describe("where the chrome sits", () => {
  it("is the bottom corners unless the screen asks otherwise, and says where it was asked to sit", () => {
    const place = (placement?: "top" | "inline") => {
      const island = renderIsland(KioskControls, { chrome: CHROME, revealed: true, placement, fullscreenEnv: fakeFullscreen().env, wakeLockEnv: fakeAwake().make }, (n) => walk(n), { hydrate: true });
      const root = byId(island, "tv-kiosk")!;
      island.unmount();
      return propsOf(root)["data-place"];
    };
    expect(place(), "the court board: no attribute, the corners").toBeUndefined();
    expect(place("top")).toBe("top");
    expect(place("inline")).toBe("inline");
  });
});

describe("useIdleReveal", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** An input source the test fires by hand, counting who is listening. */
  function fakeInput() {
    const listeners = new Set<() => void>();
    const source: ActivitySource = (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    };
    return { source, fire: () => [...listeners].forEach((cb) => cb()), listenerCount: () => listeners.size };
  }
  function Probe({ source, ms }: { source: ActivitySource; ms: number }): ReactElement {
    return createElement("i", { "data-up": String(useIdleReveal(source, ms)) });
  }
  const up = (island: { tree: () => ReactElement[] }) => propsOf(island.tree().find((e) => e.type === "i")!)["data-up"];

  it("is up at load, down after the deadline, up on input, and down again a deadline after the LAST input (never early)", () => {
    const input = fakeInput();
    const island = renderIsland(Probe, { source: input.source, ms: 1000 });
    expect(up(island), "at load").toBe("true");
    vi.advanceTimersByTime(999);
    expect(up(island), "one tick before the deadline").toBe("true");
    vi.advanceTimersByTime(1);
    expect(up(island), "at the deadline").toBe("false");
    input.fire();
    expect(up(island), "an input").toBe("true");
    vi.advanceTimersByTime(900);
    input.fire(); // a second input moves the deadline
    vi.advanceTimersByTime(900);
    expect(up(island), "900 ms after the second input: its deadline, not the first's").toBe("true");
    vi.advanceTimersByTime(100);
    expect(up(island), "a deadline after the last input").toBe("false");
  });

  it("a re-render does NOT restart the countdown, even when it hands the hook a NEW source function each time (a poll tick must not keep the chrome up)", () => {
    // Seen in a browser, in the production bundle only: the minifier inlined the default source into the hook's parameter list, so every
    // render built a fresh function, the effect (keyed on it) re-ran, and EVERY render re-armed the 6 s clock: a screen that renders more
    // often than every 6 s never hid its chrome or its pointer. A fresh source per render is exactly what that looks like from outside.
    const input = fakeInput();
    const fresh = (): ActivitySource => (cb) => input.source(cb);
    const island = renderIsland(Probe, { source: fresh(), ms: 1000 });
    expect(input.listenerCount(), "premise: listening").toBe(1);
    vi.advanceTimersByTime(600);
    island.rerender({ source: fresh(), ms: 1000 }); // a render 600 ms in, with a source that is a different function
    vi.advanceTimersByTime(400);
    expect(up(island), "the deadline is counted from the load, not from the render").toBe("false");
    let renders = 0;
    for (let i = 0; i < 5; i++) {
      island.rerender({ source: fresh(), ms: 1000 });
      renders++;
    }
    expect(renders, "anti-vacuity: five more renders with five more sources").toBe(5);
    expect(up(island), "renders never reveal by themselves").toBe("false");
    expect(input.listenerCount(), "and never pile up listeners").toBe(1);
    input.fire();
    expect(up(island), "the source it started with still works: input reveals").toBe("true");
    island.unmount();
    expect(input.listenerCount(), "closed: nothing listens").toBe(0);
  });

  it("lets go of its listener and its timer when the screen is closed (nothing fires into a closed screen)", () => {
    const input = fakeInput();
    const island = renderIsland(Probe, { source: input.source, ms: 1000 });
    expect(input.listenerCount(), "premise: listening").toBe(1);
    island.unmount();
    expect(input.listenerCount()).toBe(0);
    expect(vi.getTimerCount(), "no timer left behind").toBe(0);
  });

  it("the default deadline is a few seconds, not a blink and not a minute", () => {
    expect(REVEAL_MS).toBeGreaterThanOrEqual(3000);
    expect(REVEAL_MS).toBeLessThanOrEqual(10_000);
  });
});
