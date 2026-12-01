// The e2e realtime bridge's route (per-sport overlay T2, Step 0b): CI's stand-in for the realtime socket. Driven through
// the REAL route handlers and the REAL producer (`publishFixtureUpdate` / `broadcast()` in `lib/realtime.ts`, with no
// service-role key, as in CI), reading the REAL response stream. The frame names come from `lib/realtime-events.ts`, the
// module both the producer and the bridge client import; the framing (named events, `retry:`, no comment) is the
// HTML Living Standard's server-sent events format, typed here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  E2E_BRIDGE_HEARD_EVENT,
  E2E_BRIDGE_RETRY_MS,
  FIXTURE_CHANGED_EVENT,
  KEEPALIVE_MS,
  SPONSORS_CHANGED_EVENT,
} from "@/lib/realtime-events";
import { broadcast, publishFixtureUpdate, sponsorsMessage } from "@/lib/realtime";
import { e2eBusListenerCount } from "@/lib/e2e-realtime-bus";
import { DELETE, GET, POST } from "../route";

const CH = "fixture:11111111-2222-4333-8444-555555555555";
const OTHER = "fixture:99999999-2222-4333-8444-555555555555";
const FX = CH.slice("fixture:".length);
const url = (channel: string, extra = "") => `http://app.test/api/e2e/realtime-bridge?channel=${encodeURIComponent(channel)}${extra}`;

beforeEach(() => {
  vi.stubEnv("E2E_REALTIME_BRIDGE", "1");
  vi.stubEnv("FLY_APP_NAME", "");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  vi.stubEnv("REALTIME_PUBLISH", "off");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** Open a stream; `read()` drains what has arrived so far as text; `abort()` ends the request as a closing tab does. */
async function open(channel: string) {
  const ac = new AbortController();
  const res = await GET(new Request(url(channel), { signal: ac.signal }));
  const reader = res.body?.getReader();
  const decoder = new TextDecoder();
  let text = "";
  // ONE outstanding read at a time, kept across calls: a read abandoned by the race below would swallow its chunk.
  let pending: Promise<ReadableStreamReadResult<Uint8Array>> | null = null;
  const read = async (): Promise<string> => {
    if (!reader) return text;
    // Drain every chunk already enqueued; stop at the first that is not ready within a few ms of real time.
    for (;;) {
      pending ??= reader.read();
      const next = await Promise.race([pending, new Promise<null>((r) => setTimeout(() => r(null), 5))]);
      if (next === null) break;
      pending = null;
      if (next.done) break;
      text += decoder.decode(next.value, { stream: true });
    }
    return text;
  };
  return { res, read, abort: () => ac.abort(), frames: () => text.split("\n\n").filter((f) => f.trim().length > 0) };
}

const named = (frames: string[], event: string) => frames.filter((f) => f.split("\n").includes(`event: ${event}`));

describe("the e2e realtime bridge route", () => {
  it("404 without the flag", async () => {
    vi.stubEnv("E2E_REALTIME_BRIDGE", "");
    expect((await GET(new Request(url(CH)))).status).toBe(404);
    expect((await DELETE(new Request(url(CH), { method: "DELETE" }))).status).toBe(404);
    expect((await POST(new Request(url(CH, "&restore=1"), { method: "POST" }))).status).toBe(404);
  });

  it("404 with the flag under FLY_APP_NAME", async () => {
    vi.stubEnv("FLY_APP_NAME", "seazn-stg");
    expect((await GET(new Request(url(CH)))).status).toBe(404);
    expect((await DELETE(new Request(url(CH), { method: "DELETE" }))).status).toBe(404);
  });

  it("the response carries Cache-Control: no-cache, no-transform, then retry: E2E_BRIDGE_RETRY_MS and one heard frame before any keepalive", async () => {
    const s = await open(CH);
    expect(s.res.status).toBe(200);
    expect(s.res.headers.get("content-type")).toMatch(/^text\/event-stream/);
    expect(s.res.headers.get("cache-control")).toBe("no-cache, no-transform");
    const text = await s.read();
    expect(text.startsWith(`retry: ${E2E_BRIDGE_RETRY_MS}\n\n`), text).toBe(true);
    expect(named(s.frames(), E2E_BRIDGE_HEARD_EVENT), "one heard frame at once").toHaveLength(1);
    s.abort();
  });

  it(`with SUPABASE_SERVICE_ROLE_KEY unset, one publishFixtureUpdate → one "event: ${FIXTURE_CHANGED_EVENT}" frame on the token's channel (N1)`, async () => {
    const s = await open(CH);
    await s.read();
    await publishFixtureUpdate(FX, "event");
    await s.read();
    expect(named(s.frames(), FIXTURE_CHANGED_EVENT)).toHaveLength(1);
    s.abort();
  });

  it(`a sponsorsMessage on the channel → one "event: ${SPONSORS_CHANGED_EVENT}" frame (I5-3)`, async () => {
    const s = await open(CH);
    await s.read();
    await broadcast([sponsorsMessage(FX)], "test");
    await s.read();
    expect(named(s.frames(), SPONSORS_CHANGED_EVENT)).toHaveLength(1);
    expect(named(s.frames(), FIXTURE_CHANGED_EVENT), "its own event, not a score change").toHaveLength(0);
    s.abort();
  });

  it("a message on another channel writes nothing", async () => {
    const s = await open(CH);
    await s.read();
    const before = s.frames().length;
    await publishFixtureUpdate(OTHER.slice("fixture:".length), "event");
    await s.read();
    expect(s.frames().length).toBe(before);
    s.abort();
  });

  it(`an idle stream writes one "event: ${E2E_BRIDGE_HEARD_EVENT}" frame per KEEPALIVE_MS and no comment line (P1)`, async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const s = await open(CH);
    await s.read();
    const at = named(s.frames(), E2E_BRIDGE_HEARD_EVENT).length;
    for (let i = 0; i < 3; i++) await vi.advanceTimersByTimeAsync(KEEPALIVE_MS);
    await s.read();
    expect(named(s.frames(), E2E_BRIDGE_HEARD_EVENT).length - at, "three keepalives, three heard frames").toBe(3);
    const lines = (await s.read()).split("\n");
    expect(lines.filter((l) => l.startsWith(":")), "never an SSE comment: no script would see it").toEqual([]);
    s.abort();
  });

  it("after the request aborts, the listener count returns to its baseline and a publish writes nothing", async () => {
    const base = e2eBusListenerCount(CH);
    const s = await open(CH);
    expect(e2eBusListenerCount(CH)).toBe(base + 1);
    s.abort();
    await new Promise((r) => setTimeout(r, 10));
    expect(e2eBusListenerCount(CH), "unsubscribed on abort").toBe(base);
  });

  it("DELETE ends every open stream on that channel and answers the count; a new GET is a plain 404 until POST restore; another channel's stream is untouched", async () => {
    const a = await open(CH);
    const b = await open(CH);
    const other = await open(OTHER);
    const cut = await DELETE(new Request(url(CH), { method: "DELETE" }));
    expect(cut.status).toBe(200);
    expect(((await cut.json()) as { ended: number }).ended).toBe(2);
    expect(e2eBusListenerCount(CH)).toBe(0);
    expect(e2eBusListenerCount(OTHER), "another channel's stream stays").toBe(1);
    const refused = await GET(new Request(url(CH)));
    expect(refused.status).toBe(404);
    expect(refused.headers.get("content-type") ?? "", "a plain 404, never an event stream").not.toMatch(/event-stream/);
    const restored = await POST(new Request(url(CH, "&restore=1"), { method: "POST" }));
    expect(restored.status).toBe(200);
    const again = await open(CH);
    expect(again.res.status).toBe(200);
    for (const s of [a, b, other, again]) s.abort();
  });
});
