// The overlay live module's two I/O edges, as the hook's DEFAULT dependencies (`use-overlay-live.ts` accepts them, so a
// test hands it fakes). Sport-free: one read of the overlay endpoint, one realtime channel for the fixture. Neither runs
// on a timer of its own except the keepalive below, which is a heartbeat on the open socket, never a read.
//
// The channel's own I/O is ACCEPTED too (`OverlayChannelDeps`: the token mint, the realtime client and the clock), so a
// test drives `createOverlayChannelConnector` with a fake client and a fake clock through hours of a match.
import {
  fetchOverlayFixture,
  fetchPublicRealtimeToken,
  OVERLAY_REALTIME_PURPOSE,
  type OverlayLiveData,
  type PublicRealtimeToken,
} from "@/components/public-site/live-score-data";
import { remintDueAt } from "./overlay-token-life";

/** What the channel tells the hook. `changed`: the match moved, read again. `heard`: proof of life only (a heartbeat reply). */
export type ChannelEvents = { changed: () => void; heard: () => void; joined: () => void; left: () => void };

export type OverlayLiveTarget = { fixtureId: string; overlayKey: string };

/** Opens the channel; resolves to its closer. Rejects when no channel can be had (the page then only shows its one read). */
export type ConnectOverlayChannel = (target: OverlayLiveTarget, on: ChannelEvents) => Promise<() => void>;
export type ReadOverlay = (target: OverlayLiveTarget) => Promise<OverlayLiveData>;

/** The slice of `@supabase/realtime-js`'s `RealtimeClient` the channel uses. */
export type OverlaySocket = {
  setAuth(token: string): Promise<void>;
  onHeartbeat(callback: (status: string) => void): void;
  sendHeartbeat(): Promise<void>;
};
/** The slice of `RealtimeChannel` the channel uses. */
export type OverlayChannel = {
  on(type: "broadcast", filter: { event: string }, callback: () => void): OverlayChannel;
  subscribe(callback: (status: string) => void): OverlayChannel;
  unsubscribe(): Promise<unknown>;
};
export type OverlayRealtime = {
  realtime: OverlaySocket;
  channel(topic: string, opts: { config: { private: true } }): OverlayChannel;
};
export type OverlayChannelDeps = {
  mint: (target: OverlayLiveTarget) => Promise<PublicRealtimeToken>;
  client: () => Promise<OverlayRealtime>;
  now: () => number;
};

/** The socket's own heartbeat is 25 s, longer than the 20 s stale rule, so one is sent on this period while joined. */
export const KEEPALIVE_MS = 10_000;

export const readOverlayAsPhone: ReadOverlay = ({ fixtureId, overlayKey }) =>
  fetchOverlayFixture(fixtureId, undefined, { phoneKey: overlayKey });

export function createOverlayChannelConnector(deps: OverlayChannelDeps): ConnectOverlayChannel {
  return async (target, on) => {
    const token = await deps.mint(target);
    const sb = await deps.client();
    await sb.realtime.setAuth(token.token);
    // The SDK has a setter and no removal, and the client is shared for the page's life: a per-subscription flag, cleared
    // by the closer, is what stops a later reply from reaching a page that has gone.
    let closed = false;
    const remint = tokenKeeper(deps, target, sb.realtime, token.token, () => closed);
    sb.realtime.onHeartbeat((status: string) => {
      if (closed || status !== "ok") return;
      on.heard();
      remint.ifDue();
    });
    let joined = false;
    const channel = sb
      .channel(token.channel, { config: { private: true } })
      .on("broadcast", { event: "state_changed" }, () => on.changed())
      .subscribe((status: string) => {
        joined = status === "SUBSCRIBED";
        if (joined) {
          remint.joined();
          on.joined();
        } else {
          remint.ifDue(); // the rejoin carries the token `setAuth` last set (its join payload), so a due one is renewed first
          on.left();
        }
      });
    const keepalive = setInterval(() => {
      if (joined) void sb.realtime.sendHeartbeat();
    }, KEEPALIVE_MS);
    return () => {
      closed = true;
      clearInterval(keepalive);
      void channel.unsubscribe();
    };
  };
}

/** A failed re-mint is tried once more at the next heartbeat reply; after that, nothing until the next join. */
const REMINT_TRIES = 2;

/**
 * Keeps the channel's token valid for a whole match. The token is applied with `setAuth(token)`, which the installed
 * realtime-js pushes to the joined channel as `access_token` and writes into the join payload every rejoin sends. A
 * token set that way is "manual", so the client never asks its `accessToken` callback for another: renewing it is ours.
 *
 * It is re-minted once due (`remintDueAt`), on a sign the socket is alive (a heartbeat reply) or a leave, never on a
 * timer of its own. A re-mint is not a change: it never reads and never tells the hook anything.
 */
function tokenKeeper(
  deps: OverlayChannelDeps,
  target: OverlayLiveTarget,
  socket: OverlaySocket,
  first: string,
  isClosed: () => boolean,
) {
  let dueAt = remintDueAt(first, deps.now());
  let minting = false;
  let misses = 0;
  const apply = async (fresh: PublicRealtimeToken) => {
    if (isClosed()) return;
    await socket.setAuth(fresh.token);
    dueAt = remintDueAt(fresh.token, deps.now());
    misses = 0;
  };
  return {
    ifDue() {
      if (isClosed() || minting || misses >= REMINT_TRIES || deps.now() < dueAt) return;
      minting = true;
      deps
        .mint(target)
        .then(apply)
        .catch(() => {
          misses += 1; // the token and the key are never logged; nothing is
        })
        .finally(() => {
          minting = false;
        });
    },
    /** A join re-arms the tries: a socket event, never a timer. */
    joined() {
      misses = 0;
    },
  };
}

const BROWSER_CHANNEL_DEPS: OverlayChannelDeps = {
  mint: ({ fixtureId, overlayKey }) => fetchPublicRealtimeToken(fixtureId, OVERLAY_REALTIME_PURPOSE, overlayKey),
  // The FIXTURE family's own client, as `use-live-fixture` does: `setAuth` is socket-wide.
  client: async () => (await import("@/lib/supabase-browser")).realtimeClient("fixture"),
  now: () => Date.now(),
};

export const connectOverlayChannel: ConnectOverlayChannel = createOverlayChannelConnector(BROWSER_CHANNEL_DEPS);
