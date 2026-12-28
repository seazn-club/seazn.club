// Quick match streaming, Task 3: how the camera card talks to its doors (`/q/<token>/stream`, Task 2) and how often it asks for the state.
// No DOM: the clock is fake and the page's visibility is this test's own.
//
// Expected values are typed from the brief's controller additions (never faster than asked, none in a hidden tab, a 429 waits for its
// Retry-After), fix round 1 (every request is given up after 15 s) and the routes' contract (task-2-report.md), never read from the module.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GuestStream } from "@/server/usecases/quick-match-stream";
import { StreamDoorError, keepFold, keepStartedStream, keptFold, startStreamPoll, startedHere, streamDoors, watchDoor } from "../quick-match-stream-client";
import type { WatchedStream } from "../quick-match-watch";

const BASE = `/q/qm_${"T".repeat(43)}/stream`;
const M1 = "00000000-0000-4000-8000-000000000001";
const SESSION = "00000000-0000-4000-9000-000000000001";
const STATE: GuestStream = {
  available: true, left: 3, active: null, phone: { standing: "none", model: null, battery: null }, videoFixtureId: null,
  replays: [], replayComingFixtureId: null,
};

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

describe("the doors", () => {
  let sent: { url: string; init: RequestInit }[];
  let answer: () => Response | Promise<Response>;
  beforeEach(() => {
    sent = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      sent.push({ url, init });
      return answer();
    }));
  });
  afterEach(() => vi.unstubAllGlobals());
  const failure = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as StreamDoorError);

  it("each door's address, method and body; no answer is ever read from the browser's cache", async () => {
    const doors = streamDoors(BASE);
    answer = () => json({ ok: true, data: STATE });
    expect(await doors.state(null)).toEqual(STATE);
    expect(await doors.state(M1)).toEqual(STATE);
    answer = () => json({ ok: true, data: { text: "SEAZN2:x" } });
    expect(await doors.code(M1)).toBe("SEAZN2:x");
    answer = () => json({ ok: true, data: { sessionId: SESSION } }, 201);
    expect(await doors.start(M1), "the stream it started").toBe(SESSION);
    answer = () => new Response(null, { status: 204 });
    await doors.stop(M1, SESSION);
    expect(sent.map(({ url, init }) => [init.method, url, init.body])).toEqual([
      ["GET", BASE, undefined],
      ["GET", `${BASE}?fixture=${M1}`, undefined],
      ["POST", `${BASE}/${M1}/code`, undefined],
      ["POST", `${BASE}/${M1}/start`, undefined],
      ["POST", `${BASE}/${M1}/stop`, JSON.stringify({ sessionId: SESSION })],
    ]);
    expect(sent.map(({ init }) => init.cache)).toEqual(Array(5).fill("no-store"));
  });

  it("a watch link has one door, a GET of its own address; an answer that is not one is a fault, and a Retry-After holds for the next read", async () => {
    const WATCH = `/watch/${"A".repeat(22)}/stream`;
    const WAITING: WatchedStream = { step: "waiting", match: null, earlier: false, replays: [] };
    const watch = watchDoor(WATCH);
    expect(Object.keys(watch).sort()).toEqual(["notBefore", "state"]);
    answer = () => json({ ok: true, data: WAITING });
    expect(await watch.state()).toEqual(WAITING);
    expect(sent.map(({ url, init }) => [init.method, url, init.body, init.cache])).toEqual([["GET", WATCH, undefined, "no-store"]]);
    answer = () => json({ ok: true, data: STATE });
    expect(await failure(watch.state()), "the quick match page's own state is not this door's").toMatchObject({ status: 502 });
    expect(watch.notBefore()).toBe(0);
    answer = () => json({ ok: false, error: "slow down" }, 429, { "retry-after": "42" });
    const before = Date.now();
    const told = await failure(watch.state());
    expect(told).toMatchObject({ status: 429, retryAfterMs: 42_000 });
    expect(watch.notBefore()).toBeGreaterThanOrEqual(before + 42_000);
    expect(String(told?.message)).not.toContain("AAAA");
  });

  it("a refusal carries its status, its code and its Retry-After, and never the address it was sent to", async () => {
    const doors = streamDoors(BASE);
    answer = () => json({ ok: false, error: "x", code: "courts_at_once" }, 409);
    expect(await failure(doors.start(M1))).toMatchObject({ status: 409, code: "courts_at_once", retryAfterMs: null });
    answer = () => json({ ok: false, error: "slow down" }, 429, { "retry-after": "42" });
    expect(await failure(doors.state(null))).toMatchObject({ status: 429, code: null, retryAfterMs: 42_000 });
    answer = () => new Response(null, { status: 403 });
    expect(await failure(doors.code(M1))).toMatchObject({ status: 403, code: null });
    answer = () => Promise.reject(new TypeError(`Failed to fetch ${BASE}`));
    const offline = await failure(doors.start(M1));
    expect(offline).toBeInstanceOf(StreamDoorError);
    expect(offline).toMatchObject({ status: 0, code: null });
    for (const e of [offline, await failure(doors.stop(M1, SESSION))]) expect(String(e?.message)).not.toContain("qm_");
  });

  it("no door is waited for longer than fifteen seconds, its headers or its body: it is dropped, and is a request that did not arrive (counted)", async () => {
    vi.useFakeTimers();
    try {
      const doors = streamDoors(BASE);
      const dropped = (signal: AbortSignal) => new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new DOMException(`aborted ${BASE}`, "AbortError"))));
      const hangs: [string, (signal: AbortSignal) => Promise<Response>][] = [
        ["nothing comes back", dropped],
        ["the headers came, the body never does", async (signal) => Object.assign(new Response(null, { status: 200 }), { json: () => dropped(signal) })],
      ];
      let checked = 0;
      for (const [how, hang] of hangs) {
        vi.stubGlobal("fetch", (_url: string, init: RequestInit) => hang(init.signal!));
        for (const [name, ask] of Object.entries({
          state: () => doors.state(null), code: () => doors.code(M1), start: () => doors.start(M1), stop: () => doors.stop(M1, SESSION),
        })) {
          let settled = false;
          const outcome = failure(ask()).finally(() => { settled = true; });
          await vi.advanceTimersByTimeAsync(14_999);
          expect(settled, `${name}, ${how}: still waiting`).toBe(false);
          await vi.advanceTimersByTimeAsync(1);
          expect(settled, `${name}, ${how}: given up`).toBe(true);
          expect(await outcome, name).toMatchObject({ status: 0, code: null });
          expect(String((await outcome)?.message)).not.toContain("qm_");
          checked++;
        }
      }
      expect(checked).toBe(8);
      expect(vi.getTimerCount(), "no limit outlives its request").toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the caller can drop a read before that, also one it had dropped already; an answered one leaves nothing behind", async () => {
    vi.useFakeTimers();
    try {
      const doors = streamDoors(BASE);
      vi.stubGlobal("fetch", (_url: string, init: RequestInit) => new Promise<never>((_, reject) => {
        const drop = () => reject(new DOMException("aborted", "AbortError"));
        if (init.signal!.aborted) drop();
        else init.signal!.addEventListener("abort", drop);
      }));
      const mine = new AbortController();
      const read = failure(doors.state(null, mine.signal));
      mine.abort();
      expect(await read).toMatchObject({ status: 0 });
      expect(await failure(doors.state(null, mine.signal))).toMatchObject({ status: 0 });
      vi.stubGlobal("fetch", async () => json({ ok: true, data: STATE }));
      await doors.state(null, new AbortController().signal);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a 429 on the state is remembered for whoever asks next, the later one when there are two; another door's is not the state's", async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    try {
      const doors = streamDoors(BASE);
      expect(doors.notBefore(), "the empty case").toBeLessThanOrEqual(1_000_000);
      answer = () => json({ ok: false }, 429, { "retry-after": "90" });
      await failure(doors.start(M1));
      expect(doors.notBefore()).toBeLessThanOrEqual(1_000_000);
      answer = () => json({ ok: false }, 429, { "retry-after": "60" });
      await failure(doors.state(null));
      expect(doors.notBefore()).toBe(1_060_000);
      answer = () => json({ ok: false }, 429, { "retry-after": "5" });
      await failure(doors.state(null));
      expect(doors.notBefore()).toBe(1_060_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("an answer that is not the state, or no code, is a failure and never reaches the card (counted)", async () => {
    const doors = streamDoors(BASE);
    const bad: unknown[] = [null, {}, { ...STATE, left: "3" }, { ...STATE, phone: null }, { ...STATE, active: undefined }, { ...STATE, active: {} }, { ...STATE, videoFixtureId: 1 }, { ...STATE, replayComingFixtureId: undefined }];
    for (const data of bad) {
      answer = () => json({ ok: true, data });
      expect(await failure(doors.state(null)), JSON.stringify(data)).toBeInstanceOf(StreamDoorError);
    }
    answer = () => json({ ok: true, data: { text: "" } });
    expect(await failure(doors.code(M1)), "an empty code").toBeInstanceOf(StreamDoorError);
    for (const data of [null, {}, { sessionId: 1 }]) {
      answer = () => json({ ok: true, data }, 201);
      expect(await failure(doors.start(M1)), `a start that names no stream: ${JSON.stringify(data)}`).toBeInstanceOf(StreamDoorError);
    }
    expect(bad).toHaveLength(8);
  });

  it("no answer, or a proxy's instead of the server's, is not a no (counted)", async () => {
    const doors = streamDoors(BASE);
    const page = (status: number) => new Response("<html>bad gateway</html>", { status });
    const rows: [string, () => Response, boolean][] = [
      ["nothing came back", () => { throw new TypeError("Failed to fetch"); }, true],
      ["a proxy gave up on the server", () => page(502), true],
      ["a proxy waited too long for it", () => page(504), true],
      ["a yes that names no stream", () => json({ ok: true, data: {} }, 201), true],
      ["the server's own refusal", () => json({ ok: false, code: "courts_at_once" }, 409), false],
      ["the server's own failure", () => json({ ok: false, code: "stream_unavailable" }, 503), false],
      ["too many taps", () => json({ ok: false }, 429, { "retry-after": "5" }), false],
      ["not this quick match's", () => json({ ok: false }, 404), false],
    ];
    for (const [what, reply, unanswered] of rows) {
      answer = reply;
      expect(await failure(doors.start(M1)), what).toMatchObject({ unanswered });
    }
    expect(rows).toHaveLength(8);
  });
});

// N8, C3.
describe("the stream this tab started", () => {
  const TAPPED = Date.parse("2026-12-28T10:00:00.000Z");
  const UNTIL = TAPPED + 60_000;
  /** A stream of match `fixtureId`, on air since `at` (ms), or not yet. */
  const running = (at: number | null, fixtureId = M1, sessionId = SESSION) => ({
    fixtureId, sessionId, state: at === null ? "warming" as const : "live" as const, endsAt: at === null ? null : new Date(at + 60 * 60_000).toISOString(),
  });
  beforeEach(() => {
    vi.useFakeTimers({ now: TAPPED });
    const tab = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (k: string) => tab.get(k) ?? null, setItem: (k: string, v: string) => void tab.set(k, v) });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("kept by its id: that stream for good, and no other", () => {
    expect([startedHere(null), startedHere(running(null))], "the empty case: nothing was started here").toEqual([false, false]);
    keepStartedStream(SESSION);
    vi.setSystemTime(TAPPED + 24 * 60 * 60_000);
    expect(startedHere(null), "nothing is running").toBe(false);
    expect(startedHere(running(TAPPED + 23 * 60 * 60_000))).toBe(true);
    expect(startedHere(running(TAPPED, M1, "another"))).toBe(false);
  });

  it("kept by its match, while the start has no answer: within the minute whatever runs there; after it, only a stream that was on air in time (counted)", () => {
    const rows: [why: string, now: number, stream: ReturnType<typeof running>, theirs: boolean][] = [
      ["still starting, the last moment of the minute", UNTIL - 1, running(null), true],
      ["still starting after it: somebody else's", UNTIL, running(null), false],
      ["on air in time, looked at within the minute", UNTIL - 1, running(TAPPED + 20_000), true],
      ["on air in time, looked at fifty minutes later", TAPPED + 50 * 60_000, running(TAPPED + 20_000), true],
      ["asked for in time, its picture a little later", TAPPED + 50 * 60_000, running(UNTIL + 59_999), true],
      ["on air well after it", TAPPED + 50 * 60_000, running(UNTIL + 60_000), false],
      ["another match's", UNTIL - 1, running(TAPPED + 20_000, "00000000-0000-4000-8000-00000000000f"), false],
    ];
    keepStartedStream(M1, UNTIL);
    for (const [why, now, stream, theirs] of rows) {
      vi.setSystemTime(now);
      expect(startedHere(stream), why).toBe(theirs);
    }
    expect(rows).toHaveLength(7);
  });

  it("a browser that refuses its storage has started nothing", () => {
    const no = () => { throw new DOMException("denied", "SecurityError"); };
    vi.stubGlobal("sessionStorage", { getItem: no, setItem: no });
    keepStartedStream(SESSION);
    expect(startedHere(running(TAPPED))).toBe(false);
  });
});

describe("the fold this device remembers", () => {
  const QM = "00000000-0000-4000-a000-000000000001";
  const OTHER = "00000000-0000-4000-a000-000000000002";

  it("is one quick match's own, by its id, until the card is opened again", () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
    expect(keptFold(QM), "the empty case").toBeNull();
    keepFold(QM, "mark");
    expect([keptFold(QM), keptFold(OTHER)]).toEqual(["mark", null]);
    expect([...kept.keys()]).toEqual([expect.stringContaining(QM)]);
    keepFold(OTHER, "other");
    keepFold(QM, null);
    expect([keptFold(QM), keptFold(OTHER), kept.size]).toEqual([null, "other", 1]);
    vi.unstubAllGlobals();
  });

  it("a browser that keeps nothing, or throws when asked, forgets and never throws (counted)", () => {
    const no = () => { throw new DOMException("denied", "SecurityError"); };
    const refusals: [string, () => void][] = [
      ["reading and writing throw", () => vi.stubGlobal("localStorage", { getItem: no, setItem: no, removeItem: no })],
      ["touching it throws", () => Object.defineProperty(globalThis, "localStorage", { configurable: true, get: no })],
      ["there is none", () => vi.stubGlobal("localStorage", undefined)],
    ];
    for (const [why, refuse] of refusals) {
      refuse();
      expect(() => { keepFold(QM, "mark"); keepFold(QM, null); }, why).not.toThrow();
      expect(keptFold(QM), why).toBeNull();
    }
    expect(refusals).toHaveLength(3);
    vi.stubGlobal("localStorage", undefined);
    vi.unstubAllGlobals();
  });
});

describe("asking for the state", () => {
  let hidden: boolean;
  let changed: Set<() => void>;
  const visibility = {
    hidden: () => hidden,
    onChange: (fn: () => void) => { changed.add(fn); return () => void changed.delete(fn); },
  };
  const show = (on: boolean) => { hidden = !on; for (const fn of [...changed]) fn(); };
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  beforeEach(() => { vi.useFakeTimers({ now: Date.parse("2026-12-27T10:00:00Z") }); hidden = false; changed = new Set(); });
  afterEach(() => vi.useRealTimers());

  it("waits a whole interval before the first read (the page has just read), then one read an interval, until stopped", async () => {
    const read = vi.fn(async () => {});
    const stop = startStreamPoll({ everyMs: 15_000, read, visibility });
    await pass(14_999);
    expect(read).toHaveBeenCalledTimes(0);
    await pass(1);
    expect(read).toHaveBeenCalledTimes(1);
    await pass(30_000);
    expect(read).toHaveBeenCalledTimes(3);
    stop();
    await pass(60_000);
    expect(read).toHaveBeenCalledTimes(3);
    expect(changed.size, "the page's listener is gone").toBe(0);
  });

  it("a hidden tab asks nothing; shown again it asks at once, and a blink does not ask twice", async () => {
    const read = vi.fn(async () => {});
    startStreamPoll({ everyMs: 5_000, read, visibility });
    await pass(5_000);
    show(false);
    await pass(600_000);
    expect(read, "ten minutes hidden").toHaveBeenCalledTimes(1);
    show(true);
    await pass(0);
    expect(read).toHaveBeenCalledTimes(2);
    show(false);
    show(true);
    await pass(4_999);
    expect(read, "a blink").toHaveBeenCalledTimes(2);
    await pass(1);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("an interval that is worked out anew each time: a page may slow down as it stays open", async () => {
    const read = vi.fn(async () => {});
    const T0 = Date.now();
    const stop = startStreamPoll({ everyMs: () => (Date.now() - T0 < 20_000 ? 5_000 : 30_000), read, visibility });
    await pass(20_000);
    expect(read).toHaveBeenCalledTimes(4);
    await pass(29_999);
    expect(read).toHaveBeenCalledTimes(4);
    await pass(1);
    expect(read).toHaveBeenCalledTimes(5);
    stop();
  });

  it("opened in a background tab, it waits to be shown", async () => {
    hidden = true;
    const read = vi.fn(async () => {});
    startStreamPoll({ everyMs: 5_000, read, visibility });
    await pass(60_000);
    expect(read).toHaveBeenCalledTimes(0);
    show(true);
    await pass(0);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("asks nothing before the time the server named, also through a tab switch or in a loop that has just started; an earlier one changes nothing", async () => {
    const T0 = Date.now();
    let named = 0;
    const notBefore = () => named;
    const read = vi.fn(async () => {});
    const stop = startStreamPoll({ everyMs: 5_000, read, notBefore, visibility });
    named = T0 + 60_000;   // told while the loop's own timer was already running
    await pass(5_000);
    expect(read).toHaveBeenCalledTimes(0);
    show(false);
    show(true);
    stop();
    startStreamPoll({ everyMs: 5_000, read, notBefore, visibility });
    await pass(54_999);
    expect(read).toHaveBeenCalledTimes(0);
    await pass(1);
    expect(read).toHaveBeenCalledTimes(1);
    named = Date.now() + 1_000;
    await pass(4_999);
    expect(read, "never faster than the interval").toHaveBeenCalledTimes(1);
    await pass(1);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("a failed read keeps asking; reads never overlap, and a stop drops the one in flight", async () => {
    const signals: AbortSignal[] = [];
    let answered: () => void = () => {};
    let mode: "fail" | "wait" = "fail";
    const read = vi.fn((signal: AbortSignal) => {
      signals.push(signal);
      return mode === "fail" ? Promise.reject(new Error("network")) : new Promise<void>((done) => { answered = done; });
    });
    const stop = startStreamPoll({ everyMs: 5_000, read, visibility });
    await pass(5_000);
    mode = "wait";
    await pass(5_000);
    expect(read).toHaveBeenCalledTimes(2);
    await pass(12_000);
    expect(read, "one at a time").toHaveBeenCalledTimes(2);
    answered();
    await pass(0);
    expect(read, "it was due long ago").toHaveBeenCalledTimes(3);
    stop();
    expect(signals[2]!.aborted).toBe(true);
  });
});
