// The e2e bridge's client (per-sport overlay T2, P1, I5-1): the `connect` CI's builds swap in for the realtime socket.
// A fake `EventSource` whose `readyState` the test sets, the REAL `mintOverlayToken` over a stubbed `fetch` (the token
// reply's `channel` is the one thing the stream URL may carry), and a fake clock. The event names come from
// `lib/realtime-events.ts`, the module the bridge ROUTE writes them from; the reconnect rule (a non-200 answer closes an
// EventSource for good) is the HTML Living Standard's, typed here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  E2E_BRIDGE_HEARD_EVENT,
  E2E_BRIDGE_RETRY_MS,
  FIXTURE_CHANGED_EVENT,
  SPONSORS_CHANGED_EVENT,
} from "@/lib/realtime-events";
import { E2E_BRIDGE_PATH, e2eBridgeTransport } from "../e2e-bridge-transport";
import type { OverlayLiveTarget } from "../overlay-live-transport";
import { fakeJwt } from "./fake-realtime";
import { renderIsland } from "@/components/__tests__/_hook-harness";

const CONNECTING = 0;
const OPEN = 1;
const CLOSED = 2;

class FakeEventSource {
  static readonly CONNECTING = CONNECTING;
  static readonly OPEN = OPEN;
  static readonly CLOSED = CLOSED;
  static made: FakeEventSource[] = [];
  readyState = CONNECTING;
  closed = false;
  private readonly listeners = new Map<string, Array<() => void>>();
  onmessage: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeEventSource.made.push(this);
  }
  addEventListener(type: string, cb: () => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), cb]);
  }
  close() {
    this.closed = true;
    this.readyState = CLOSED;
  }
  /** Fire a named event as the browser would. */
  fire(type: string) {
    if (type === "open") this.readyState = OPEN;
    for (const cb of this.listeners.get(type) ?? []) cb();
  }
  /** The browser's `error`, with the `readyState` it leaves behind. */
  fail(state: number) {
    this.readyState = state;
    this.fire("error");
  }
}

const CHANNEL = "fixture:f1-from-the-token-reply";
const TARGET: OverlayLiveTarget = { fixtureId: "f1", host: "browser", overlayKey: "obs-key" };

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000 });
  FakeEventSource.made = [];
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      const iat = Math.floor(Date.now() / 1000);
      return new Response(JSON.stringify({ ok: true, data: { token: fakeJwt(iat, iat + 3600), channel: CHANNEL } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const handlers = () => ({ changed: vi.fn(), heard: vi.fn(), joined: vi.fn(), left: vi.fn() });
const source = (n = -1) => FakeEventSource.made.at(n)!;

describe("e2eBridgeTransport", () => {
  it("the stream URL carries the token reply's channel, never a topic built from the fixture id", async () => {
    const close = await e2eBridgeTransport(TARGET, handlers());
    expect(FakeEventSource.made).toHaveLength(1);
    const url = new URL(source().url, "http://app.test");
    expect(url.pathname).toBe(E2E_BRIDGE_PATH);
    expect(url.searchParams.getAll("channel")).toEqual([CHANNEL]);
    expect(source().url, "the overlay key never rides the stream URL").not.toContain("obs-key");
    close();
  });

  it("open → joined; a FIXTURE_CHANGED_EVENT frame → changed; a SPONSORS_CHANGED_EVENT frame → changed (I5-3); heard → heard; any other named event → nothing", async () => {
    const on = handlers();
    const close = await e2eBridgeTransport(TARGET, on);
    source().fire("open");
    expect(on.joined).toHaveBeenCalledTimes(1);
    source().fire(FIXTURE_CHANGED_EVENT);
    expect(on.changed).toHaveBeenCalledTimes(1);
    source().fire(SPONSORS_CHANGED_EVENT);
    expect(on.changed).toHaveBeenCalledTimes(2);
    source().fire(E2E_BRIDGE_HEARD_EVENT);
    expect(on.heard).toHaveBeenCalledTimes(1);
    source().fire("division_changed");
    source().fire("message");
    expect([on.changed.mock.calls.length, on.heard.mock.calls.length, on.joined.mock.calls.length, on.left.mock.calls.length]).toEqual([
      2, 1, 1, 0,
    ]);
    close();
  });

  it("error → left", async () => {
    const on = handlers();
    const close = await e2eBridgeTransport(TARGET, on);
    source().fire("open");
    source().fail(CONNECTING); // the browser retries an ENDED stream on its own: still CONNECTING
    expect(on.left).toHaveBeenCalledTimes(1);
    close();
  });

  it("I5-1: error with readyState CLOSED → a new EventSource on the same URL after E2E_BRIDGE_RETRY_MS, and its open → joined", async () => {
    const on = handlers();
    const close = await e2eBridgeTransport(TARGET, on);
    source().fire("open");
    source().fail(CLOSED); // a refused connection: the browser does not reconnect
    await vi.advanceTimersByTimeAsync(E2E_BRIDGE_RETRY_MS - 1);
    expect(FakeEventSource.made, "never sooner than the period").toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeEventSource.made, "sources counted").toHaveLength(2);
    expect(source(1).url).toBe(source(0).url);
    source(1).fire("open");
    expect(on.joined).toHaveBeenCalledTimes(2);
    close();
  });

  it("error while CONNECTING → no new source (the browser's own retry is running)", async () => {
    const close = await e2eBridgeTransport(TARGET, handlers());
    source().fail(CONNECTING);
    await vi.advanceTimersByTimeAsync(3 * E2E_BRIDGE_RETRY_MS);
    expect(FakeEventSource.made).toHaveLength(1);
    close();
  });

  it("a refused recreate (CLOSED again) tries once more one period later, never sooner", async () => {
    const close = await e2eBridgeTransport(TARGET, handlers());
    source().fail(CLOSED);
    await vi.advanceTimersByTimeAsync(E2E_BRIDGE_RETRY_MS);
    expect(FakeEventSource.made).toHaveLength(2);
    source(1).fail(CLOSED);
    await vi.advanceTimersByTimeAsync(E2E_BRIDGE_RETRY_MS - 1);
    expect(FakeEventSource.made, "one attempt per period").toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeEventSource.made).toHaveLength(3);
    close();
  });

  it("the closer closes the stream and cancels a pending recreate", async () => {
    const on = handlers();
    const close = await e2eBridgeTransport(TARGET, on);
    source().fire("open");
    source().fail(CLOSED);
    close();
    expect(source(0).closed).toBe(true);
    await vi.advanceTimersByTimeAsync(3 * E2E_BRIDGE_RETRY_MS);
    expect(FakeEventSource.made, "no recreate after the closer").toHaveLength(1);
    // A late frame on the closed source reaches nobody.
    source(0).fire(FIXTURE_CHANGED_EVENT);
    expect(on.changed).not.toHaveBeenCalled();
  });

  it("the closer on an open stream closes it", async () => {
    const close = await e2eBridgeTransport(TARGET, handlers());
    source().fire("open");
    close();
    expect(source().closed).toBe(true);
  });
});

// The seam (class 1, the inert seam): the flag must reach the hook's OWN default `connect`, with no override. The flag is
// inlined at build time, so the module is re-imported under each value.
describe("the hook's default connect follows NEXT_PUBLIC_E2E_REALTIME_BRIDGE", () => {
  async function mountDefault(flag: string): Promise<() => void> {
    vi.stubEnv("NEXT_PUBLIC_E2E_REALTIME_BRIDGE", flag);
    vi.resetModules();
    const { useOverlayLive } = await import("../use-overlay-live");
    const overrides = { read: vi.fn(async () => { throw new Error("no read in this test"); }), setTitle: () => {} };
    function Probe() {
      useOverlayLive({ fixtureId: "f1", host: "browser", overlayKey: "obs-key", seedLastSeq: null }, overrides);
      return <i />;
    }
    const island = renderIsland<Record<string, never>>(Probe, {});
    await vi.advanceTimersByTimeAsync(10);
    return () => island.unmount();
  }

  it("flag 1: the hook opens the bridge stream on the token reply's channel", async () => {
    const unmount = await mountDefault("1");
    expect(FakeEventSource.made, "the bridge transport ran").toHaveLength(1);
    expect(new URL(source().url, "http://app.test").searchParams.get("channel")).toBe(CHANNEL);
    unmount();
    expect(source().closed, "the hook's closer reaches the bridge").toBe(true);
  });

  it("flag unset: the hook never opens a bridge stream (the real transport is its connect)", async () => {
    const unmount = await mountDefault("");
    expect(FakeEventSource.made).toHaveLength(0);
    unmount();
  });
});
