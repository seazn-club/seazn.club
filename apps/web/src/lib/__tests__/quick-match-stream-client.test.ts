// Quick match streaming, Task 3: how the camera card talks to its doors (`/q/<token>/stream`, Task 2) and how often it asks for the state.
// No DOM: the clock is fake and the page's visibility is this test's own.
//
// Expected values are typed from the brief's controller additions (never faster than asked, none in a hidden tab, a 429 waits for its
// Retry-After) and the routes' contract (task-2-report.md), never read from the module.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GuestStream } from "@/server/usecases/quick-match-stream";
import { StreamDoorError, startStreamPoll, streamDoors } from "../quick-match-stream-client";

const BASE = `/q/qm_${"T".repeat(43)}/stream`;
const M1 = "00000000-0000-4000-8000-000000000001";
const SESSION = "00000000-0000-4000-9000-000000000001";
const STATE: GuestStream = {
  available: true, left: 3, active: null, phone: { standing: "none", model: null, battery: null }, videoFixtureId: null,
  replayComingFixtureId: null,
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
    await doors.start(M1);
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

  it("an answer that is not the state, or no code, is a failure and never reaches the card (counted)", async () => {
    const doors = streamDoors(BASE);
    const bad: unknown[] = [null, {}, { ...STATE, left: "3" }, { ...STATE, phone: null }, { ...STATE, active: undefined }, { ...STATE, active: {} }, { ...STATE, videoFixtureId: 1 }, { ...STATE, replayComingFixtureId: undefined }];
    for (const data of bad) {
      answer = () => json({ ok: true, data });
      expect(await failure(doors.state(null)), JSON.stringify(data)).toBeInstanceOf(StreamDoorError);
    }
    answer = () => json({ ok: true, data: { text: "" } });
    expect(await failure(doors.code(M1)), "an empty code").toBeInstanceOf(StreamDoorError);
    expect(bad).toHaveLength(8);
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

  it("a 429 waits for its Retry-After, also through a tab switch; a shorter one than the interval changes nothing", async () => {
    let refuse: number | null = 60_000;
    const read = vi.fn(async () => {
      if (refuse !== null) throw new StreamDoorError(429, null, refuse);
    });
    startStreamPoll({ everyMs: 5_000, read, visibility });
    await pass(5_000);
    expect(read).toHaveBeenCalledTimes(1);
    show(false);
    show(true);
    await pass(59_999);
    expect(read).toHaveBeenCalledTimes(1);
    refuse = 1_000;
    await pass(1);
    expect(read).toHaveBeenCalledTimes(2);
    await pass(4_999);
    expect(read, "never faster than the interval").toHaveBeenCalledTimes(2);
    await pass(1);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("any other failure keeps asking; a read that never answers is given up, and reads never overlap", async () => {
    const signals: AbortSignal[] = [];
    let mode: "fail" | "hang" = "fail";
    const read = vi.fn((signal: AbortSignal) => {
      signals.push(signal);
      return mode === "fail"
        ? Promise.reject(new Error("network"))
        : new Promise<void>((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
    });
    const stop = startStreamPoll({ everyMs: 5_000, read, visibility });
    await pass(5_000);
    mode = "hang";
    await pass(5_000);
    expect(read).toHaveBeenCalledTimes(2);
    await pass(14_999);
    expect(read, "one at a time").toHaveBeenCalledTimes(2);
    expect(signals[1]!.aborted).toBe(false);
    await pass(5_001);
    expect(signals[1]!.aborted, "given up after 15 s").toBe(true);
    expect(read).toHaveBeenCalledTimes(3);
    stop();
    expect(signals[2]!.aborted, "a stop drops the read in flight").toBe(true);
  });
});
