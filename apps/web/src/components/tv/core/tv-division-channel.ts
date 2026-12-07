"use client";
// The wall's channel (hall TV court screens, Task 6a): `division:{id}` for every division the wall's courts touch, by the competition's
// division door (`lib/division-realtime-auth.ts`: one token for every division of the competition, on the DIVISION family's client,
// kept fresh for the page's life). It speaks the overlay channel's four words (`ChannelEvents`) so the hook has ONE vocabulary:
//
//   changed   a `state_changed` (a score) or `schedule_changed` (a schedule edit) on any division: read again
//   joined    EVERY wanted division's channel is up (one that the token does not cover is never up, so a wall that cannot hear all of
//             its divisions is never "joined" and the hook polls: a half-heard wall would silently freeze its other courts)
//   left      it was all up and one went down
//   heard     a heartbeat reply while all are up: proof of life. The socket's own heartbeat (25 s) is longer than the 20 s stale rule,
//             so a heartbeat is sent every `KEEPALIVE_MS` while joined (the overlay connector's rule), and a reply is `heard`
//
// A closed or errored channel is rejoined on the door's renewed token (`onRenewed`: the door re-fetches on a channel's CHANNEL_ERROR or
// CLOSED, with backoff), exactly as the hub does it (`use-live-competition.ts`). It REJECTS when no channel can be had (the door
// refused, or it covers none of the divisions), releasing its hold, so the hook polls.
import { acquireDivisionRealtime, type DivisionRealtimeSession } from "@/lib/division-realtime-auth";
import { KEEPALIVE_MS } from "@/lib/realtime-events";
import type { ChannelEvents, OverlayChannel, OverlaySocket } from "@/components/overlay/live/overlay-live-transport";
import type { TvConnect } from "./tv-transport";

/** The slice of the session the connector uses: its client carries `division:{id}` channels and the socket's heartbeat. */
export type TvDivisionSession = Pick<DivisionRealtimeSession, "covers" | "channelStatus" | "onRenewed" | "release"> & {
  client: { realtime: OverlaySocket; channel(topic: string, opts: { config: { private: true } }): OverlayChannel };
};
export type TvDivisionDeps = {
  acquire: (competitionId: string, opts: { signal?: AbortSignal }) => Promise<TvDivisionSession | null>;
};

/** The division events the server publishes (`publishDivisionUpdate`, lib/realtime.ts): a score, and anything else. */
const DIVISION_EVENTS = ["state_changed", "schedule_changed"] as const;

type DivisionTarget = { competitionId: string; divisionIds: readonly string[] };

export function createTvDivisionConnector(deps: TvDivisionDeps) {
  return async (target: DivisionTarget, on: ChannelEvents, signal?: AbortSignal): Promise<() => void> => {
    const session = await deps.acquire(target.competitionId, { signal });
    if (session === null) throw new Error("tv: no division push for this competition");
    const covered = target.divisionIds.filter((id) => session.covers(id));
    if (covered.length === 0) {
      session.release();
      throw new Error("tv: the division door covers none of this wall's divisions");
    }
    let closed = false;
    const live = () => !closed;
    const sb = session.client;
    const channels = new Map<string, { channel: OverlayChannel | null; up: boolean }>();
    let allUp = false;

    // Joined only when EVERY wanted division is up (`target.divisionIds`, covered or not): one the token does not admit is never up.
    const report = () => {
      const now = target.divisionIds.every((id) => channels.get(id)?.up === true);
      if (now === allUp) return;
      allUp = now;
      if (now) on.joined();
      else on.left();
    };
    const open = (id: string) => {
      const entry: { channel: OverlayChannel | null; up: boolean } = { channel: null, up: false };
      // In the map BEFORE the subscribe: a status that arrives inside it must find its entry.
      channels.set(id, entry);
      const handler = () => {
        if (live() && channels.get(id) === entry) on.changed();
      };
      let channel = sb.channel(`division:${id}`, { config: { private: true } });
      for (const event of DIVISION_EVENTS) channel = channel.on("broadcast", { event }, handler);
      entry.channel = channel.subscribe((status: string) => {
        // A channel already let go reports a CLOSED nobody asked about: it is the leave this connector made.
        if (!live() || channels.get(id) !== entry) return;
        entry.up = status === "SUBSCRIBED";
        session.channelStatus(status);
        report();
      });
    };
    const letGo = (id: string) => {
      const entry = channels.get(id);
      channels.delete(id);
      void entry?.channel?.unsubscribe();
    };
    for (const id of covered) open(id);

    // After the door hands the client a fresh token, every channel that is not up is let go and joined again on it.
    const stopRenewals = session.onRenewed(() => {
      if (closed) return;
      for (const id of covered) {
        if (channels.get(id)?.up === true) continue;
        letGo(id);
        open(id);
      }
      report();
    });

    sb.realtime.onHeartbeat((status: string) => {
      if (live() && allUp && status === "ok") on.heard();
    });
    const keepalive = setInterval(() => {
      if (allUp) void sb.realtime.sendHeartbeat();
    }, KEEPALIVE_MS);

    return () => {
      closed = true;
      clearInterval(keepalive);
      stopRenewals();
      for (const id of [...channels.keys()]) letGo(id);
      session.release();
    };
  };
}

/** The division connector as a `TvConnect`, for the targets of kind `divisions` (a wall's, and the divisions half of a court's). */
export function asTvConnect(connect: ReturnType<typeof createTvDivisionConnector>): TvConnect {
  return (target, on, signal) =>
    target.kind === "divisions" ? connect(target, on, signal) : Promise.reject(new Error("tv: not a divisions target"));
}

export const connectTvDivisions = createTvDivisionConnector({
  // The real session's client is a `SupabaseClient`, whose `realtime` and `channel()` are the slices above.
  acquire: (competitionId, opts) => acquireDivisionRealtime(competitionId, opts) as Promise<TvDivisionSession | null>,
});
