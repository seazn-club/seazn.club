// The e2e bridge's client (per-sport overlay T2, P1): the overlay's `connect` in a build made with
// `NEXT_PUBLIC_E2E_REALTIME_BRIDGE=1`, where CI has no Realtime service. Only the socket is replaced: the token comes from
// the REAL mint (`mintOverlayToken`, I-4) through the REAL token route, and the stream is the channel that token reply
// names, served by `app/api/e2e/realtime-bridge/route.ts` from what the REAL producer published.
//
//   open                    → joined (the hook's join read)
//   FIXTURE_CHANGED_EVENT   → changed
//   SPONSORS_CHANGED_EVENT  → changed (I5-3)
//   E2E_BRIDGE_HEARD_EVENT  → heard
//   error                   → left
//
// Named events never reach `onmessage`, so none is used, and any other event reaches nothing. Reconnect (I5-1): the
// browser retries a stream the server ENDED by itself, but a refused connection (a non-200, or not
// `text/event-stream`) leaves the source CLOSED and the browser "does not attempt to reconnect" (HTML Living Standard,
// server-sent events); the hook does not reconnect on `left`. So a CLOSED error recreates the source after
// `E2E_BRIDGE_RETRY_MS` — one attempt per period, never while one is connecting or open, never after the closer.
// Test infrastructure: never a production path (the route answers 404 off the flag).
import {
  E2E_BRIDGE_HEARD_EVENT,
  E2E_BRIDGE_RETRY_MS,
  FIXTURE_CHANGED_EVENT,
  SPONSORS_CHANGED_EVENT,
} from "@/lib/realtime-events";
import type { ConnectOverlayChannel } from "./overlay-live-transport";
import { mintOverlayToken } from "./overlay-token-mint";

/** The bridge route's path (`app/api/e2e/realtime-bridge/route.ts`). */
export const E2E_BRIDGE_PATH = "/api/e2e/realtime-bridge";

export const e2eBridgeTransport: ConnectOverlayChannel = async (target, on) => {
  const token = await mintOverlayToken(target);
  const url = `${E2E_BRIDGE_PATH}?channel=${encodeURIComponent(token.channel)}`;
  let closed = false;
  let source: EventSource | null = null;
  let recreate: ReturnType<typeof setTimeout> | null = null;

  const open = () => {
    const mine = new EventSource(url);
    source = mine;
    const live = () => !closed && source === mine;
    mine.addEventListener("open", () => {
      if (live()) on.joined();
    });
    mine.addEventListener(FIXTURE_CHANGED_EVENT, () => {
      if (live()) on.changed();
    });
    mine.addEventListener(SPONSORS_CHANGED_EVENT, () => {
      if (live()) on.changed();
    });
    mine.addEventListener(E2E_BRIDGE_HEARD_EVENT, () => {
      if (live()) on.heard();
    });
    mine.addEventListener("error", () => {
      if (!live()) return;
      on.left();
      if (mine.readyState !== EventSource.CLOSED || recreate !== null) return;
      // The closer cancels this timer: it is the one guard against a recreate after close.
      recreate = setTimeout(() => {
        recreate = null;
        open();
      }, E2E_BRIDGE_RETRY_MS);
    });
  };
  open();

  return () => {
    closed = true;
    if (recreate !== null) clearTimeout(recreate);
    recreate = null;
    source?.close();
  };
};
