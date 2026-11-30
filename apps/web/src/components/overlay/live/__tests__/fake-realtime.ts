// A fake realtime client and server for the overlay channel, on vitest's fake timers. It models what the INSTALLED
// `@supabase/realtime-js` 2.110.0 and `@supabase/phoenix` 0.4.4 do (Task 4b report, vendor findings), and what the server
// is inferred to do with an expired token:
//   setAuth(token)   the token joins and re-joins carry; a joined channel is pushed it at once (RealtimeClient._performAuth)
//   a refused join   CHANNEL_ERROR, then the rejoin timer tries again while the socket is up (phoenix channel.js:61-65)
//   socket drop      the joined channel errors (CHANNEL_ERROR) and rejoins when the socket opens (channel.js:49-53)
//   server close     CLOSED; the channel is removed and never rejoins (channel.js:66-71); `channel()` then makes a new one
//   token expiry     INFERRED server rule: a channel whose token expires is closed (CLOSED), and a join with an expired
//                    token is refused
//   heartbeats       the socket's own every 25 s while up, plus any `sendHeartbeat`; each replies "ok" while up
//   broadcasts       routed by EVENT, as Supabase routes them: a channel keeps one callback per `.on("broadcast",
//                    { event })` filter, and a message reaches only its own event's callback (per-sport overlay T2,
//                    m6-2: the overlay channel listens for two events, and a one-slot fake would let the second `.on`
//                    overwrite the first). `publish()` with no event is `FIXTURE_CHANGED_EVENT`, so every 4b case means
//                    what it meant.
import { vi } from "vitest";
import { FIXTURE_CHANGED_EVENT } from "@/lib/realtime-events";
import type { OverlayChannel, OverlayRealtime } from "../overlay-live-transport";

export const SOCKET_HEARTBEAT_MS = 25_000;
/** phoenix's first rejoin backoff step. */
export const REJOIN_AFTER_MS = 1_000;
/** How long after a join the `closeAfterJoin` server closes the channel: about a round trip. */
export const CLOSE_AFTER_JOIN_MS = 50;

/** A JWT-shaped token whose payload carries `iat` and `exp`, as `mintRealtimeToken` signs (`setIssuedAt`, `setExpirationTime`). */
export function fakeJwt(iatSec: number, expSec: number): string {
  const payload = Buffer.from(JSON.stringify({ iat: iatSec, exp: expSec, role: "authenticated" })).toString("base64url");
  return `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${payload}.c2ln`;
}
export function expOf(token: string): number {
  return (JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as { exp: number }).exp;
}
const nowSec = () => Math.floor(Date.now() / 1000);

/** The token route: each mint is a fresh token of `lifeSec`, issued now. */
export function fakeMint(lifeSec: number) {
  return vi.fn(async () => ({ token: fakeJwt(nowSec(), nowSec() + lifeSec), channel: "fixture:f1" }));
}

type Ch = {
  status: "closed" | "joining" | "joined" | "errored";
  token: string | null;
  subscribeCb: ((status: string) => void) | null;
  /** One callback per broadcast filter's event. */
  broadcastCbs: Map<string, () => void>;
  left: boolean;
};

export function fakeRealtime() {
  let auth: string | null = null;
  let socketUp = true;
  let heartbeatCb: ((status: string) => void) | null = null;
  const chans: Ch[] = [];
  // closeEveryJoin: the server closes a channel before it joins. closeAfterJoin: it lets it join, then closes it
  // CLOSE_AFTER_JOIN_MS later (a channel that SUBSCRIBED and still cannot be kept).
  // expiryAs: how the server's frame at token expiry reaches the channel. "CLOSED" (the inferred default) removes it;
  // "CHANNEL_ERROR" errors it, and phoenix then rejoins on its own timer.
  const server = { closeEveryJoin: false, closeAfterJoin: false, expiryAs: "CLOSED" as "CLOSED" | "CHANNEL_ERROR" };
  const log = {
    joins: [] as string[],
    refused: 0,
    delivered: 0,
    closedByServer: 0,
    erroredByServer: 0,
    pushedTokens: [] as string[],
    subscribes: 0,
    heartbeatReplies: 0,
  };
  const current = (): Ch | undefined => chans.at(-1);

  const expired = (token: string | null) => token === null || nowSec() >= expOf(token);
  const report = (ch: Ch, status: string) => setTimeout(() => ch.subscribeCb?.(status), 0);
  const serverClose = (ch: Ch) => {
    ch.status = "closed";
    log.closedByServer += 1;
    report(ch, "CLOSED");
  };
  const armExpiry = (ch: Ch, token: string) => {
    setTimeout(() => {
      if (ch.status !== "joined" || ch.token !== token) return; // a newer token was pushed, or the channel is gone
      if (server.expiryAs === "CLOSED") return serverClose(ch);
      ch.status = "errored";
      log.erroredByServer += 1;
      report(ch, "CHANNEL_ERROR");
      setTimeout(() => join(ch), REJOIN_AFTER_MS);
    }, Math.max(0, expOf(token) * 1000 - Date.now()));
  };
  const join = (ch: Ch) => {
    if (!socketUp || ch.left || (ch.status !== "joining" && ch.status !== "errored")) return;
    if (expired(auth)) {
      ch.status = "errored";
      log.refused += 1;
      report(ch, "CHANNEL_ERROR");
      setTimeout(() => join(ch), REJOIN_AFTER_MS);
      return;
    }
    if (server.closeEveryJoin) return serverClose(ch);
    ch.status = "joined";
    ch.token = auth;
    log.joins.push(auth!);
    armExpiry(ch, auth!);
    report(ch, "SUBSCRIBED");
    if (server.closeAfterJoin) {
      setTimeout(() => {
        if (ch.status === "joined") serverClose(ch);
      }, CLOSE_AFTER_JOIN_MS);
    }
  };
  const reply = () => {
    if (!socketUp) return;
    setTimeout(() => {
      log.heartbeatReplies += 1;
      heartbeatCb?.("ok");
    }, 0);
  };
  const socketBeat = setInterval(reply, SOCKET_HEARTBEAT_MS);

  const makeChannel = (): OverlayChannel => {
    const ch: Ch = { status: "closed", token: null, subscribeCb: null, broadcastCbs: new Map(), left: false };
    chans.push(ch);
    const channel: OverlayChannel = {
      on: (_type, filter, cb) => {
        ch.broadcastCbs.set(filter.event, cb);
        return channel;
      },
      subscribe: (cb) => {
        log.subscribes += 1;
        ch.subscribeCb = cb;
        ch.status = "joining";
        setTimeout(() => join(ch), 0);
        return channel;
      },
      unsubscribe: async () => {
        ch.left = true;
        ch.status = "closed";
      },
    };
    return channel;
  };
  const realtime = {
    setAuth: vi.fn(async (token: string) => {
      auth = token;
      const ch = current();
      if (!ch || ch.status !== "joined") return;
      log.pushedTokens.push(token);
      ch.token = token;
      armExpiry(ch, token);
    }),
    onHeartbeat: (cb: (status: string) => void) => {
      heartbeatCb = cb;
    },
    sendHeartbeat: vi.fn(async () => reply()),
  };
  const client: OverlayRealtime = { realtime, channel: () => makeChannel() };

  return {
    client,
    realtime,
    log,
    server,
    channelStatus: () => current()?.status ?? "closed",
    joinedToken: () => {
      const ch = current();
      return ch?.status === "joined" ? ch.token : null;
    },
    /** The server broadcasts `event` (`state_changed` by default); only a joined channel hears it, and only through the
     *  callback registered for that event. */
    publish: (event: string = FIXTURE_CHANGED_EVENT) => {
      const ch = current();
      if (ch?.status !== "joined") return false;
      log.delivered += 1;
      setTimeout(() => ch.broadcastCbs.get(event)?.(), 0);
      return true;
    },
    /** The server closes the joined channel (an expired token, a policy change, a node restart). */
    closeChannel: () => {
      const ch = current();
      if (ch?.status === "joined") serverClose(ch);
    },
    drop: () => {
      socketUp = false;
      const ch = current();
      if (ch?.status === "joined") {
        ch.status = "errored";
        report(ch, "CHANNEL_ERROR");
      }
    },
    restore: () => {
      socketUp = true;
      const ch = current();
      if (ch?.status === "errored") join(ch);
    },
    /** A callback the n-th channel had queued, arriving late (after that channel was replaced). */
    lateStatusFrom: (n: number, status: string) => chans[n]?.subscribeCb?.(status),
    lateChangeFrom: (n: number, event: string = FIXTURE_CHANGED_EVENT) => chans[n]?.broadcastCbs.get(event)?.(),
    /** How many broadcast filters the n-th channel registered (the current one by default). */
    filtersOn: (n?: number) => (n === undefined ? current() : chans[n])?.broadcastCbs.size ?? 0,
    stop: () => clearInterval(socketBeat),
  };
}
