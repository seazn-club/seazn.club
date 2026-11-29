// A fake realtime client and server for the overlay channel, on vitest's fake timers. It models what the INSTALLED
// `@supabase/realtime-js` 2.110.0 and `@supabase/phoenix` 0.4.4 do (Task 4b report, vendor findings), and what the server
// is inferred to do with an expired token:
//   setAuth(token)   the token joins and re-joins carry; a joined channel is pushed it at once (RealtimeClient._performAuth)
//   a refused join   CHANNEL_ERROR, then the rejoin timer tries again while the socket is up (phoenix channel.js:61-65)
//   socket drop      the joined channel errors (CHANNEL_ERROR) and rejoins when the socket opens (channel.js:49-53)
//   token expiry     INFERRED server rule: a channel whose token expires is closed (CLOSED) and never rejoins on its own,
//                    and a join with an expired token is refused
//   heartbeats       the socket's own every 25 s while up, plus any `sendHeartbeat`; each replies "ok" while up
import { vi } from "vitest";
import type { OverlayChannel, OverlayRealtime } from "../overlay-live-transport";

export const SOCKET_HEARTBEAT_MS = 25_000;
/** phoenix's first rejoin backoff step. */
export const REJOIN_AFTER_MS = 1_000;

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

export function fakeRealtime() {
  let auth: string | null = null;
  let socketUp = true;
  let heartbeatCb: ((status: string) => void) | null = null;
  const ch = {
    status: "closed" as "closed" | "joining" | "joined" | "errored",
    token: null as string | null,
    subscribeCb: null as ((status: string) => void) | null,
    broadcastCb: null as (() => void) | null,
    left: false,
  };
  const log = { joins: [] as string[], refused: 0, delivered: 0, closedByServer: 0, pushedTokens: [] as string[] };

  const expired = (token: string | null) => token === null || nowSec() >= expOf(token);
  const report = (status: string) => setTimeout(() => ch.subscribeCb?.(status), 0);
  const armExpiry = (token: string) => {
    setTimeout(() => {
      if (ch.status !== "joined" || ch.token !== token) return; // a newer token was pushed, or the channel is gone
      ch.status = "closed";
      log.closedByServer += 1;
      report("CLOSED");
    }, Math.max(0, expOf(token) * 1000 - Date.now()));
  };
  const join = () => {
    if (!socketUp || ch.left || (ch.status !== "joining" && ch.status !== "errored")) return;
    if (expired(auth)) {
      ch.status = "errored";
      log.refused += 1;
      report("CHANNEL_ERROR");
      setTimeout(join, REJOIN_AFTER_MS);
      return;
    }
    ch.status = "joined";
    ch.token = auth;
    log.joins.push(auth!);
    armExpiry(auth!);
    report("SUBSCRIBED");
  };
  const reply = () => {
    if (socketUp) setTimeout(() => heartbeatCb?.("ok"), 0);
  };
  const socketBeat = setInterval(reply, SOCKET_HEARTBEAT_MS);

  const channel: OverlayChannel = {
    on: (_type, _filter, cb) => {
      ch.broadcastCb = cb;
      return channel;
    },
    subscribe: (cb) => {
      ch.subscribeCb = cb;
      ch.status = "joining";
      setTimeout(join, 0);
      return channel;
    },
    unsubscribe: async () => {
      ch.left = true;
      ch.status = "closed";
    },
  };
  const realtime = {
    setAuth: vi.fn(async (token: string) => {
      auth = token;
      if (ch.status !== "joined") return;
      log.pushedTokens.push(token);
      ch.token = token;
      armExpiry(token);
    }),
    onHeartbeat: (cb: (status: string) => void) => {
      heartbeatCb = cb;
    },
    sendHeartbeat: vi.fn(async () => reply()),
  };
  const client: OverlayRealtime = { realtime, channel: () => channel };

  return {
    client,
    realtime,
    log,
    channelStatus: () => ch.status,
    joinedToken: () => (ch.status === "joined" ? ch.token : null),
    /** The server broadcasts `state_changed`; only a joined channel hears it. */
    publish: () => {
      if (ch.status !== "joined") return false;
      log.delivered += 1;
      setTimeout(() => ch.broadcastCb?.(), 0);
      return true;
    },
    drop: () => {
      socketUp = false;
      if (ch.status === "joined") {
        ch.status = "errored";
        report("CHANNEL_ERROR");
      }
    },
    restore: () => {
      socketUp = true;
      if (ch.status === "errored") join();
    },
    stop: () => clearInterval(socketBeat),
  };
}
