// The e2e realtime bridge's bus (per-sport overlay T2, Step 0b; C1). CI's e2e job has no Realtime service (it builds
// against a stub Supabase URL), and its server has no service-role key, so `broadcast()` sends nothing there. With
// `E2E_REALTIME_BRIDGE=1` (and never on Fly), `broadcast()` hands every message it is given to this bus FIRST, before it
// decides whether anything leaves the process, and `app/api/e2e/realtime-bridge/route.ts` streams one channel's messages
// to the page as server-sent events. So CI drives the REAL producer, the real token route and mint, and the real hook;
// only the socket is replaced.
//
// In-process and history-free: a subscriber hears what is published after it subscribed and nothing older (the page's
// join read covers the gap), and each open stream hears each message once. It lives on `globalThis`, as `lib/db.ts`
// keeps its client, so a module that is evaluated twice in one server still has one bus.
//
// The CUT is test infrastructure for E0 (the channel lost): it ends every open stream on a channel and refuses new ones
// until it is restored. Never a production path: the route answers 404 unless the bus is active.

/** The message shape the bus carries — `lib/realtime.ts`'s `RealtimeMessage`, restated so this module stays client-free
 *  of `server-only` and that module can import this one. */
export type BusMessage = { topic: string; event: string; payload: unknown; private?: true };

type Subscriber = { channel: string; onMessage: (m: BusMessage) => void; end: () => void };
type Bus = { subscribers: Set<Subscriber>; cut: Set<string> };

const store = globalThis as unknown as { _seaznE2eRealtimeBus?: Bus };
function bus(): Bus {
  store._seaznE2eRealtimeBus ??= { subscribers: new Set(), cut: new Set() };
  return store._seaznE2eRealtimeBus;
}

/** On only in an e2e build's server: the flag set, and not on Fly (`FLY_APP_NAME` is how this repo tells a deploy,
 *  `lib/peer-revalidate.ts`). A deploy file that set the flag is caught by the deploy guard test as well. */
export function e2eRealtimeBusActive(): boolean {
  return process.env.E2E_REALTIME_BRIDGE === "1" && !process.env.FLY_APP_NAME;
}

/** Hand messages to every subscriber of their topic. A no-op unless the bus is active. Never throws: a subscriber's
 *  failure is that stream's, not the publisher's. */
export function publishToE2eBus(messages: readonly BusMessage[]): void {
  if (!e2eRealtimeBusActive()) return;
  const subs = [...bus().subscribers];
  for (const m of messages) {
    for (const s of subs) {
      if (s.channel !== m.topic) continue;
      try {
        s.onMessage(m);
      } catch {
        // A stream that cannot take a message is closing; the next publish will not find it.
      }
    }
  }
}

/** Subscribe one stream to one channel. Answers the unsubscribe; `end` is how a cut closes this stream. */
export function subscribeE2eBus(channel: string, onMessage: (m: BusMessage) => void, end: () => void): () => void {
  const sub: Subscriber = { channel, onMessage, end };
  bus().subscribers.add(sub);
  return () => {
    bus().subscribers.delete(sub);
  };
}

/** How many streams are subscribed, on one channel or on all. */
export function e2eBusListenerCount(channel?: string): number {
  let n = 0;
  for (const s of bus().subscribers) if (channel === undefined || s.channel === channel) n += 1;
  return n;
}

/** E0's cut: end every open stream on `channel`, refuse new ones until `restoreE2eChannel`. Answers how many ended. */
export function cutE2eChannel(channel: string): number {
  const b = bus();
  b.cut.add(channel);
  const ended = [...b.subscribers].filter((s) => s.channel === channel);
  for (const s of ended) {
    b.subscribers.delete(s);
    try {
      s.end();
    } catch {
      // Already closed.
    }
  }
  return ended.length;
}

export function restoreE2eChannel(channel: string): void {
  bus().cut.delete(channel);
}

export function e2eChannelCut(channel: string): boolean {
  return bus().cut.has(channel);
}
