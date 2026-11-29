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
    const sub = channelKeeper(sb, token.channel, on, remint, () => closed);
    sb.realtime.onHeartbeat((status: string) => {
      if (closed || status !== "ok") return;
      // Liveness is the CHANNEL joined, never the socket answering (Round 2, ruling a): a socket whose channel the server
      // closed still answers heartbeats, and counting those would keep a score that can no longer move titled alive.
      if (sub.isJoined()) on.heard();
      remint.ifDue();
      sub.replaceIfGone(); // a reply proves the socket alive: the one moment a closed channel's replacement is tried again
    });
    sub.open();
    const keepalive = setInterval(() => {
      if (sub.isJoined()) void sb.realtime.sendHeartbeat();
    }, KEEPALIVE_MS);
    return () => {
      closed = true;
      clearInterval(keepalive);
      sub.close();
    };
  };
}

/**
 * The fixture's channel, kept for the subscription's life. phoenix rejoins a channel that errors (CHANNEL_ERROR,
 * TIMED_OUT) itself, but one the SERVER closes (CLOSED) is removed and never rejoins (`channel.js:66-71`), so it is
 * replaced here with a fresh subscription, on a fresh token if the old one is due. That is a join, which reads once.
 *
 * The replacement is tried at once on the close, then only on a heartbeat reply, one at a time; never on a timer. Each
 * channel's callbacks are fenced by its generation, so a replaced channel can never speak for the current one.
 */
function channelKeeper(
  sb: OverlayRealtime,
  topic: string,
  on: ChannelEvents,
  remint: ReturnType<typeof tokenKeeper>,
  isClosed: () => boolean,
) {
  let generation = 0;
  let channel: OverlayChannel | null = null;
  let joined = false;
  let gone = false; // the server closed the channel: only a replacement brings it back
  let replacing = false;
  let triedSinceJoin = false; // the close's own immediate try is spent; the rest wait for heartbeat replies

  const onStatus = (status: string) => {
    joined = status === "SUBSCRIBED";
    if (joined) {
      triedSinceJoin = false;
      remint.joined();
      on.joined();
      return;
    }
    if (status === "CLOSED") gone = true;
    remint.ifDue(); // a rejoin carries the token `setAuth` last set (its join payload), so a due one is renewed first
    on.left();
    if (gone && !triedSinceJoin) {
      triedSinceJoin = true;
      replaceIfGone();
    }
  };
  const open = () => {
    const mine = ++generation;
    const live = () => !isClosed() && mine === generation;
    channel = sb
      .channel(topic, { config: { private: true } })
      .on("broadcast", { event: "state_changed" }, () => {
        if (live()) on.changed();
      })
      .subscribe((status: string) => {
        if (live()) onStatus(status);
      });
  };
  const replaceIfGone = () => {
    if (isClosed() || !gone || replacing) return;
    replacing = true;
    remint
      .freshIfDue()
      .then(() => {
        if (isClosed()) return;
        gone = false;
        open();
      })
      .catch(() => {
        // No token, or no channel: the next heartbeat reply tries again. Nothing is logged.
      })
      .finally(() => {
        replacing = false;
      });
  };
  return {
    open,
    replaceIfGone,
    isJoined: () => joined,
    close: () => {
      generation += 1;
      void channel?.unsubscribe();
    },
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
  let inflight: Promise<void> | null = null; // one mint at a time, shared by a re-mint and a replacement
  let misses = 0;
  const apply = async (fresh: PublicRealtimeToken) => {
    if (isClosed()) return;
    await socket.setAuth(fresh.token);
    dueAt = remintDueAt(fresh.token, deps.now());
    misses = 0;
  };
  const renew = () =>
    (inflight ??= deps
      .mint(target)
      .then(apply)
      .finally(() => {
        inflight = null;
      }));
  const due = () => deps.now() >= dueAt;
  return {
    ifDue() {
      if (isClosed() || inflight || misses >= REMINT_TRIES || !due()) return;
      renew().catch(() => {
        misses += 1; // the token and the key are never logged; nothing is
      });
    },
    /** For a replacement channel: resolves once the token is not due (re-minting it if it is), rejects if that fails. */
    freshIfDue(): Promise<void> {
      return due() ? renew() : Promise.resolve();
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
