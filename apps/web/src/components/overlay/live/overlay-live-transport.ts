// The overlay live module's two I/O edges, as the hook's DEFAULT dependencies (`use-overlay-live.ts` accepts them, so a
// test hands it fakes). Sport-free: one read of the overlay endpoint, one realtime channel for the fixture. Neither runs
// on a timer of its own except the keepalive below, which is a heartbeat on the open socket, never a read.
import {
  fetchOverlayFixture,
  fetchPublicRealtimeToken,
  OVERLAY_REALTIME_PURPOSE,
  type OverlayLiveData,
} from "@/components/public-site/live-score-data";

/** What the channel tells the hook. `changed`: the match moved, read again. `heard`: proof of life only (a heartbeat reply). */
export type ChannelEvents = { changed: () => void; heard: () => void; joined: () => void; left: () => void };

export type OverlayLiveTarget = { fixtureId: string; overlayKey: string };

/** Opens the channel; resolves to its closer. Rejects when no channel can be had (the page then only shows its one read). */
export type ConnectOverlayChannel = (target: OverlayLiveTarget, on: ChannelEvents) => Promise<() => void>;
export type ReadOverlay = (target: OverlayLiveTarget) => Promise<OverlayLiveData>;

/** The socket's own heartbeat is 25 s, longer than the 20 s stale rule, so one is sent on this period while joined. */
export const KEEPALIVE_MS = 10_000;

export const readOverlayAsPhone: ReadOverlay = ({ fixtureId, overlayKey }) =>
  fetchOverlayFixture(fixtureId, undefined, { phoneKey: overlayKey });

export const connectOverlayChannel: ConnectOverlayChannel = async ({ fixtureId, overlayKey }, on) => {
  const token = await fetchPublicRealtimeToken(fixtureId, OVERLAY_REALTIME_PURPOSE, overlayKey);
  // The FIXTURE family's own client, as `use-live-fixture` does: `setAuth` is socket-wide.
  const { realtimeClient } = await import("@/lib/supabase-browser");
  const sb = realtimeClient("fixture");
  await sb.realtime.setAuth(token.token);
  // The SDK has a setter and no removal, and the client is shared for the page's life: a per-subscription flag, cleared
  // by the closer, is what stops a later reply from reaching a page that has gone.
  let closed = false;
  sb.realtime.onHeartbeat((status: string) => {
    if (!closed && status === "ok") on.heard();
  });
  let joined = false;
  const channel = sb
    .channel(token.channel, { config: { private: true } })
    .on("broadcast", { event: "state_changed" }, () => on.changed())
    .subscribe((status: string) => {
      joined = status === "SUBSCRIBED";
      if (joined) on.joined();
      else on.left();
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
