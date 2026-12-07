// Keeping a hall TV awake (hall TV court screens, Task 7): the Screen Wake Lock API behind `holdScreenAwake`. A TV that falls asleep in
// the middle of a match is the failure this exists for, so the cases are the ones a real screen meets: a browser with no API, a request
// the browser refuses, the tab hidden and shown again (the browser lets the lock go on hide), a lock the system takes back, and the
// screen being closed while a request is still in flight. The browser is a fake whose every call is counted.
import { describe, expect, it, vi } from "vitest";
import { holdScreenAwake, type WakeLockEnv, type WakeLockSentinelLike, type WakeLockState } from "../wake-lock";

/** A browser's wake-lock API and visibility, as plain objects the test drives. `request` is a mock, so a test can make it refuse or wait. */
function fakeBrowser(opts: { supported?: boolean; visible?: boolean } = {}) {
  const state = { visible: opts.visible ?? true };
  const sentinels: (WakeLockSentinelLike & { released: number; fireRelease: () => void; listeners: (() => void)[] })[] = [];
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the typed parameter is what `mock.calls` reports
  const request = vi.fn(async (_type: "screen") => {
    const listeners: (() => void)[] = [];
    const s = {
      released: 0,
      listeners,
      release: vi.fn(async () => {
        s.released += 1;
        for (const cb of listeners) cb();
      }),
      addEventListener: (_type: "release", cb: () => void) => {
        listeners.push(cb);
      },
      fireRelease: () => {
        for (const cb of listeners) cb();
      },
    };
    sentinels.push(s);
    return s as WakeLockSentinelLike;
  });
  const visibleListeners = new Set<() => void>();
  const env: WakeLockEnv = {
    ...((opts.supported ?? true) ? { wakeLock: { request } } : {}),
    visible: () => state.visible,
    onVisible: (cb) => {
      visibleListeners.add(cb);
      return () => void visibleListeners.delete(cb);
    },
  };
  const setVisible = (v: boolean) => {
    state.visible = v;
    if (v) for (const cb of [...visibleListeners]) cb();
  };
  return { env, request, sentinels, setVisible, listenerCount: () => visibleListeners.size };
}
const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const reports = () => {
  const seen: WakeLockState[] = [];
  return { seen, report: (s: WakeLockState) => void seen.push(s) };
};

describe("holdScreenAwake", () => {
  it("takes one screen lock on a supported, visible browser and reports `on`; stop lets it go exactly once and its listener with it", async () => {
    const b = fakeBrowser();
    const r = reports();
    const hold = holdScreenAwake(b.env, r.report);
    await settle();
    expect(b.request).toHaveBeenCalledTimes(1);
    expect(b.request).toHaveBeenCalledWith("screen");
    expect(r.seen).toEqual(["on"]);
    hold.stop();
    await settle();
    expect(b.sentinels[0]!.released, "the lock is let go").toBe(1);
    expect(b.listenerCount(), "no visibility listener left behind").toBe(0);
    hold.stop();
    expect(b.sentinels[0]!.released, "a second stop lets nothing go twice").toBe(1);
  });

  it("a browser with no wake-lock API reports `unsupported` at once and asks for nothing (the polite fallback's trigger)", () => {
    const b = fakeBrowser({ supported: false });
    const r = reports();
    const hold = holdScreenAwake(b.env, r.report);
    expect(r.seen).toEqual(["unsupported"]);
    expect(b.request).not.toHaveBeenCalled();
    expect(b.listenerCount(), "nothing to listen for").toBe(0);
    expect(() => {
      hold.retry();
      hold.stop();
    }, "retry and stop on nothing are harmless").not.toThrow();
  });

  it("a request the browser refuses reports `unsupported`; a retry after it (a person's tap) can recover to `on`", async () => {
    const b = fakeBrowser();
    b.request.mockRejectedValueOnce(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
    const r = reports();
    const hold = holdScreenAwake(b.env, r.report);
    await settle();
    expect(r.seen).toEqual(["unsupported"]);
    hold.retry();
    await settle();
    expect(r.seen, "the second ask succeeded, the note goes").toEqual(["unsupported", "on"]);
    expect(b.request).toHaveBeenCalledTimes(2);
    hold.stop();
  });

  it("the tab hidden then shown asks again (the browser let the lock go on hide), and asks once however many times it is shown", async () => {
    const b = fakeBrowser();
    const r = reports();
    const hold = holdScreenAwake(b.env, r.report);
    await settle();
    b.setVisible(false);
    b.sentinels[0]!.fireRelease(); // the browser releases on hide
    await settle();
    expect(b.request, "nothing asked while hidden").toHaveBeenCalledTimes(1);
    b.setVisible(true);
    await settle();
    expect(b.request, "asked again on return").toHaveBeenCalledTimes(2);
    b.setVisible(true);
    await settle();
    expect(b.request, "still holding one: a second 'shown' asks for nothing").toHaveBeenCalledTimes(2);
    expect(r.seen, "the browser's own release on hide is no news, and the second hold is the same state: reported once").toEqual(["on"]);
    hold.stop();
  });

  it("a tab that STARTS hidden asks nothing until it is shown", async () => {
    const b = fakeBrowser({ visible: false });
    const r = reports();
    const hold = holdScreenAwake(b.env, r.report);
    await settle();
    expect([b.request.mock.calls.length, r.seen]).toEqual([0, []]);
    b.setVisible(true);
    await settle();
    expect([b.request.mock.calls.length, r.seen]).toEqual([1, ["on"]]);
    hold.stop();
  });

  it("a lock the system takes back while the tab is visible reports `unsupported` (the screen may now sleep), never loops asking again", async () => {
    const b = fakeBrowser();
    const r = reports();
    const hold = holdScreenAwake(b.env, r.report);
    await settle();
    b.sentinels[0]!.fireRelease();
    await settle();
    expect(r.seen).toEqual(["on", "unsupported"]);
    expect(b.request, "not asked again by itself").toHaveBeenCalledTimes(1);
    hold.stop();
  });

  it("a screen closed while the request is still in flight lets the late lock go at once and reports nothing", async () => {
    const b = fakeBrowser();
    let resolve!: (s: WakeLockSentinelLike) => void;
    b.request.mockImplementationOnce(() => new Promise<WakeLockSentinelLike>((r) => (resolve = r)));
    const r = reports();
    const hold = holdScreenAwake(b.env, r.report);
    hold.stop();
    const late = { release: vi.fn(async () => {}), addEventListener: vi.fn() };
    resolve(late as unknown as WakeLockSentinelLike);
    await settle();
    expect(late.release, "the late lock is let go").toHaveBeenCalledTimes(1);
    expect(r.seen, "nothing is reported after stop").toEqual([]);
  });

  it("a request refused AFTER the screen was closed reports nothing either", async () => {
    const b = fakeBrowser();
    let reject!: (e: Error) => void;
    b.request.mockImplementationOnce(() => new Promise<WakeLockSentinelLike>((_res, rej) => (reject = rej)));
    const r = reports();
    const hold = holdScreenAwake(b.env, r.report);
    hold.stop();
    reject(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
    await settle();
    expect(r.seen).toEqual([]);
  });

  it("never asks twice at once: a retry while a request is in flight is folded", async () => {
    const b = fakeBrowser();
    let resolve!: (s: WakeLockSentinelLike) => void;
    b.request.mockImplementationOnce(() => new Promise<WakeLockSentinelLike>((r) => (resolve = r)));
    const hold = holdScreenAwake(b.env, reports().report);
    hold.retry();
    hold.retry();
    expect(b.request).toHaveBeenCalledTimes(1);
    resolve({ release: async () => {}, addEventListener: () => {} });
    await settle();
    hold.retry();
    expect(b.request, "and while holding one, a retry asks for nothing").toHaveBeenCalledTimes(1);
    hold.stop();
  });
});
