// The overlay live module's two I/O edges, as the hook's DEFAULT dependencies (`use-overlay-live.ts` accepts them, so a
// test hands it fakes). Sport-free: one read of the overlay endpoint, one realtime channel for the fixture. Neither runs
// on a timer of its own except the keepalive below, which is a heartbeat on the open socket, never a read.
//
// The channel's own I/O is ACCEPTED too (`OverlayChannelDeps`: the token mint, the realtime client and the clock), so a
// test drives `createOverlayChannelConnector` with a fake client and a fake clock through hours of a match. Its rules
// live in two modules this file only wires: `overlay-channel-state.ts` (the channel's life, pure) and
// `overlay-token-keeper.ts` (the token and the one mint-retry policy).
import { fetchOverlayFixture, type OverlayLiveData, type PublicRealtimeToken } from "@/components/public-site/live-score-data";
import { FIXTURE_CHANGED_EVENT, KEEPALIVE_MS, SPONSORS_CHANGED_EVENT } from "@/lib/realtime-events";
import { INITIAL_CHANNEL, nextChannel, type ChannelInput, type ChannelState } from "./overlay-channel-state";
import { tokenKeeper, type TokenKeeper } from "./overlay-token-keeper";
import { mintOverlayToken } from "./overlay-token-mint";

/** What the channel tells the hook. `changed`: the match moved, read again. `heard`: proof of life only (a heartbeat
 *  reply while the channel is joined). `joined`: a join, which reads; it is NOT proof of life. */
export type ChannelEvents = { changed: () => void; heard: () => void; joined: () => void; left: () => void };

/** Which page the overlay is (per-sport overlay T2, §6.7): the Android phone drawing it into its own video (`host=phone`,
 *  the primary host since Stage A), the compositor (`host=compositor`, dormant: never started), or a browser source —
 *  OBS, YoloBox, any other. Every host reads through this module; only the door each reads by differs. */
export type OverlayHost = "phone" | "compositor" | "browser";

/** What the page holds that opens a door: the phone's key (`host=phone`), the OBS URL's signed `?key=`, or the composed
 *  session's relay page access (`sid` + `st`). None of them is ever logged. */
export type OverlayLiveTarget = { fixtureId: string; host: OverlayHost; overlayKey?: string; relay?: { sid: string; st: string } };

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

/** The socket's own heartbeat is 25 s, longer than the 20 s stale rule, so one is sent on this period while joined. Declared
 *  in `lib/realtime-events.ts` (the e2e bridge's liveness frame uses the same period) and re-exported here, so its
 *  importers are unchanged. */
export { KEEPALIVE_MS };

/** The one read, by the host's own door (per-sport overlay T2): the phone by its key (`host=phone`), a page holding the
 *  relay page access by `sid` + `st` (the compositor; also an OBS source pasted from a composed session's URL, which reads
 *  a private fixture the same way), every other page by the public door. The OBS `?key=` is NOT a read credential: it
 *  earns only the realtime token (`overlay-access.ts`). */
export const readOverlay: ReadOverlay = ({ fixtureId, host, overlayKey, relay }) => {
  if (host === "phone") return fetchOverlayFixture(fixtureId, undefined, { phoneKey: overlayKey ?? "" });
  if (relay) return fetchOverlayFixture(fixtureId, relay);
  return fetchOverlayFixture(fixtureId);
};

export function createOverlayChannelConnector(deps: OverlayChannelDeps): ConnectOverlayChannel {
  return async (target, on) => {
    const token = await deps.mint(target);
    const sb = await deps.client();
    await sb.realtime.setAuth(token.token);
    // The SDK has a setter and no removal, and the client is shared for the page's life: a per-subscription flag, cleared
    // by the closer, is what stops a later reply from reaching a page that has gone.
    let closed = false;
    const isClosed = () => closed;
    const keeper = tokenKeeper({
      mint: () => deps.mint(target),
      apply: (t) => sb.realtime.setAuth(t),
      now: deps.now,
      first: token.token,
      isClosed,
    });
    const sub = channelKeeper(sb, token.channel, on, keeper, isClosed);
    sb.realtime.onHeartbeat((status: string) => {
      if (!closed && status === "ok") sub.beat();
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
 * The fixture's channel, kept for the subscription's life by `nextChannel`. A server-closed channel is replaced with a
 * fresh subscription, on a fresh token when one is due and may be had, else on the token held while it is unexpired.
 * That is a join, which reads once. Each channel's callbacks are fenced by its generation, so a replaced channel can never
 * speak for the current one, and the closer ends every generation.
 */
function channelKeeper(sb: OverlayRealtime, topic: string, on: ChannelEvents, keeper: TokenKeeper, isClosed: () => boolean) {
  let generation = 0;
  let channel: OverlayChannel | null = null;
  let state: ChannelState = INITIAL_CHANNEL;

  const feed = (input: ChannelInput) => {
    const wasJoined = state.kind === "joined";
    const out = nextChannel(state, input);
    state = out.state;
    if (out.heard) on.heard();
    if (out.joined) {
      keeper.joined();
      on.joined();
    }
    // Any leave FROM joined (CLOSED, CHANNEL_ERROR or TIMED_OUT: the server's frame at expiry may be any of them) re-arms
    // the token's transient tries, before the rejoin or the replacement asks. errored -> errored refusals never do.
    if (wasJoined && out.left) keeper.leftJoined();
    if (out.left) {
      keeper.ifDue(); // a rejoin carries the token `setAuth` last set (its join payload), so a due one is renewed first
      on.left();
    }
    if (input.kind === "beat") keeper.ifDue();
    if (out.replace) replace();
  };
  const open = () => {
    const mine = ++generation;
    const live = () => !isClosed() && mine === generation;
    channel = sb
      .channel(topic, { config: { private: true } })
      .on("broadcast", { event: FIXTURE_CHANGED_EVENT }, () => {
        if (live()) on.changed();
      })
      // R29 (per-sport overlay T2 Step 5a): a sponsor roster change is its own event, heard by the overlay alone, and it
      // reads once like a score change. Behind the SAME generation fence, so a replaced channel never speaks for this one.
      .on("broadcast", { event: SPONSORS_CHANGED_EVENT }, () => {
        if (live()) on.changed();
      })
      .subscribe((status: string) => {
        if (live()) feed({ kind: "status", status });
      });
  };
  const replace = () => {
    void keeper
      .readyForReplacement()
      .then((ok) => {
        if (isClosed()) return;
        if (!ok) return feed({ kind: "unopened" }); // the next heartbeat reply tries again
        open();
        feed({ kind: "opened" });
      })
      .catch(() => {
        if (!isClosed()) feed({ kind: "unopened" }); // no channel could be made: the next heartbeat reply tries again
      });
  };
  return {
    open,
    beat: () => feed({ kind: "beat" }),
    isJoined: () => state.kind === "joined",
    close: () => {
      generation += 1;
      void channel?.unsubscribe();
    },
  };
}

const BROWSER_CHANNEL_DEPS: OverlayChannelDeps = {
  // The ONE mint (I-4): every host's credentials, through the function the e2e bridge calls too.
  mint: mintOverlayToken,
  // The FIXTURE family's own client, as `use-live-fixture` does: `setAuth` is socket-wide.
  client: async () => (await import("@/lib/supabase-browser")).realtimeClient("fixture"),
  now: () => Date.now(),
};

export const connectOverlayChannel: ConnectOverlayChannel = createOverlayChannelConnector(BROWSER_CHANNEL_DEPS);
