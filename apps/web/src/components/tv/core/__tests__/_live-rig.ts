// Shared by the hall TV live-transport tests (Task 6a): a ledger of every interval the code under test makes and lets go.
import { vi } from "vitest";
import type { OverlayChannel } from "@/components/overlay/live/overlay-live-transport";
import type { TvDivisionSession } from "../tv-division-channel";

/** Counts every interval the code under test makes and every one it lets go, so "none while push is up" and "never two at once" are
 *  MEASURED, not inferred from the timer count (a timeout is not an interval and a leaked one is not a stacked one). */
export function intervalLedger() {
  const made: number[] = [];
  const live = new Set<unknown>();
  let peak = 0;
  const realSet = globalThis.setInterval;
  const realClear = globalThis.clearInterval;
  vi.spyOn(globalThis, "setInterval").mockImplementation(((fn: () => void, ms?: number) => {
    const id = realSet(fn, ms);
    made.push(ms ?? 0);
    live.add(id);
    peak = Math.max(peak, live.size);
    return id;
  }) as typeof setInterval);
  vi.spyOn(globalThis, "clearInterval").mockImplementation(((id: unknown) => {
    live.delete(id);
    return realClear(id as never);
  }) as typeof clearInterval);
  return { made, live, peak: () => peak };
}


// ── a fake division door and its client, for the division connector's tests and the court seam ────────────────────────────────────

export type DivisionChan = { topic: string; opts: { config: { private: true } }; handlers: Map<string, () => void>; status: ((s: string) => void) | null; unsubscribed: number };

/** What the division door hands back, with every channel the connector opens recorded. `covered` is what the token admits. */
export function divisionRig(opts: { covered?: readonly string[] } = {}) {
  const chans: DivisionChan[] = [];
  let heartbeatCb: ((status: string) => void) | null = null;
  const sendHeartbeat = vi.fn(async () => {
    heartbeatCb?.("ok");
  });
  const client = {
    realtime: {
      setAuth: vi.fn(async () => {}),
      onHeartbeat: (cb: (status: string) => void) => {
        heartbeatCb = cb;
      },
      sendHeartbeat,
    },
    channel: (topic: string, o: { config: { private: true } }): OverlayChannel => {
      const c: DivisionChan = { topic, opts: o, handlers: new Map(), status: null, unsubscribed: 0 };
      chans.push(c);
      const channel: OverlayChannel = {
        on: (_type, filter, cb) => {
          c.handlers.set(filter.event, cb);
          return channel;
        },
        subscribe: (cb) => {
          c.status = cb;
          return channel;
        },
        unsubscribe: async () => {
          c.unsubscribed += 1;
        },
      };
      return channel;
    },
  };
  const renewed = new Set<() => void>();
  const statuses: string[] = [];
  const session: TvDivisionSession & { released: number } = {
    client,
    covers: (id) => (opts.covered ?? ["dv-a", "dv-b"]).includes(id),
    channelStatus: (s) => void statuses.push(s),
    onRenewed: (l) => {
      renewed.add(l);
      return () => renewed.delete(l);
    },
    release: () => void (session.released += 1),
    released: 0,
  };
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the typed parameters are what `mock.calls` reports
  const acquire = vi.fn(async (_id: string, _o: { signal?: AbortSignal }): Promise<TvDivisionSession | null> => session);
  return { chans, client, session, acquire, renewed, statuses, sendHeartbeat, byTopic: (t: string) => chans.filter((c) => c.topic === t).at(-1)! };
}
