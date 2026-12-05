// How the stage tests reach the REAL stage's live module (per-sport overlay T2, r7-I4). NOT a test file.
//
// The stage takes a test-only `liveDeps` and hands it to `useOverlayLive`. Two harnesses, one per kind of stage test:
//
//  - `manualChannel()` — for the stage tests that stub the overlay read (`fetchOverlayFixture`, the network hop) and
//    need no database. It replaces ONLY the channel: it joins on the next turn, proves life every `KEEPALIVE_MS` (as the
//    real transport's keepalive does), and the test says when a change arrives (`changed()`), where it used to advance a
//    poll. The read is the stage's real one, through the stubbed hop.
//  - `realPathHarness()` — for the DB-backed sequence tests: the REAL connector (`createOverlayChannelConnector`), the
//    REAL mint (`mintOverlayToken`) answered by the REAL token route, over 4b's fake socket (`fake-realtime.ts`), whose
//    broadcasts come from what the REAL producer published: `E2E_REALTIME_BRIDGE=1` turns on the bus tap in
//    `broadcast()`, and every message on `fixture:<id>` is forwarded to the fake socket. No test emits `changed` by hand.
import { vi } from "vitest";
import { KEEPALIVE_MS } from "@/lib/realtime-events";
import type { OverlayLiveDeps } from "../live/use-overlay-live";
import type { ChannelEvents, OverlayLiveTarget } from "../live/overlay-live-transport";
import { createOverlayChannelConnector } from "../live/overlay-live-transport";
import { mintOverlayToken } from "../live/overlay-token-mint";
import { fakeRealtime } from "../live/__tests__/fake-realtime";
import { subscribeE2eBus } from "@/lib/e2e-realtime-bus";

export interface ManualChannel {
  /** Hand to the stage as `liveDeps`. */
  deps: Partial<OverlayLiveDeps>;
  /** A change message on the channel: the page makes one read. */
  changed: () => void;
  /** G3u: stop the keep-alive (nothing is heard on any open channel), so the page goes stale after `STALE_AFTER_MS` — the
   *  Reconnecting scene. `unmute` restarts it and says the channel is heard again; the NEXT change read then lifts the stale. */
  mute: () => void;
  unmute: () => void;
  /** How many channels the stage opened, and the targets it opened them for. */
  targets: OverlayLiveTarget[];
  /** Every title the live module wrote. */
  titles: string[];
}

export function manualChannel(): ManualChannel {
  const handlers: ChannelEvents[] = [];
  const targets: OverlayLiveTarget[] = [];
  const titles: string[] = [];
  const beats = new Map<ChannelEvents, ReturnType<typeof setInterval>>();
  let muted = false;
  const connect = vi.fn(async (target: OverlayLiveTarget, on: ChannelEvents) => {
    targets.push(target);
    handlers.push(on);
    const join = setTimeout(() => on.joined(), 0);
    if (!muted) beats.set(on, setInterval(() => on.heard(), KEEPALIVE_MS));
    return () => {
      clearTimeout(join);
      clearInterval(beats.get(on));
      beats.delete(on);
      const i = handlers.indexOf(on);
      if (i >= 0) handlers.splice(i, 1);
    };
  });
  return {
    deps: { connect, setTitle: (t: string) => void titles.push(t) },
    changed: () => {
      if (handlers.length === 0) throw new Error("manualChannel: no open channel to send a change on");
      for (const on of handlers) on.changed();
    },
    mute: () => {
      muted = true;
      for (const id of beats.values()) clearInterval(id);
      beats.clear();
    },
    unmute: () => {
      muted = false;
      for (const on of handlers) {
        if (!beats.has(on)) beats.set(on, setInterval(() => on.heard(), KEEPALIVE_MS));
        on.heard();
      }
    },
    targets,
    titles,
  };
}

export interface RealPath {
  deps: Partial<OverlayLiveDeps>;
  rt: ReturnType<typeof fakeRealtime>;
  /** How many producer messages were forwarded to the fake socket. */
  forwarded: () => number;
  titles: string[];
  stop: () => void;
}

/** The real connector and mint over the fake socket, fed by the real producer through the e2e bus. The caller's `fetch`
 *  stub must answer the token path through the real token route (`realtimeTokenPath`). */
export function realPathHarness(fixtureId: string): RealPath {
  vi.stubEnv("E2E_REALTIME_BRIDGE", "1");
  vi.stubEnv("FLY_APP_NAME", "");
  const rt = fakeRealtime();
  let forwarded = 0;
  const unsubscribe = subscribeE2eBus(
    `fixture:${fixtureId}`,
    (m) => {
      forwarded += 1;
      rt.publish(m.event);
    },
    () => {},
  );
  const titles: string[] = [];
  const connect = createOverlayChannelConnector({ mint: mintOverlayToken, client: async () => rt.client, now: () => Date.now() });
  return {
    deps: { connect, setTitle: (t: string) => void titles.push(t) },
    rt,
    forwarded: () => forwarded,
    titles,
    stop: () => {
      unsubscribe();
      rt.stop();
    },
  };
}
