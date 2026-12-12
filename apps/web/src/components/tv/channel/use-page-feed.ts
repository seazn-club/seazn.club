"use client";
// The channel's feed on the two PAGE-fed screens (hall TV slideshow, Task 6): the signed-in board and the public Present screen get
// their data by the page being rendered again (`refresh`, in practice `router.refresh()`). This is the old board's realtime and poll
// (`v2/slideshow.tsx`, moved here, not rewritten) plus the screen's health.
//
// Refresh is entitlement-split (doc 09 §4 pattern, same as live-score): an org with `realtime` subscribes to `division:{id}`
// broadcasts and refreshes on push, with a slow safety read behind it; everyone else (and any subscription failure) polls. Since
// realtime push nudges (Task 13, spec §4.2) the topics are PRIVATE: the competition's division door
// (`lib/division-realtime-auth.ts`) sets its token on the division family's client first, and a refused door means the poll.
//
//   push up on every division -> `feed.safetyMs` (60 s)
//   otherwise, a match in play -> `feed.liveMs` (5 s signed in; the public screen's own 45 s)
//   otherwise                  -> `feed.idleMs` (10 s signed in; 45 s public)
//
// HEALTH is the age of the newest answer: a page has no heartbeat, so its proof of life is a read that CHANGED what the server says
// (`generatedAt` moves on every render of the channel's data). The thresholds are the court screens' (`healthThresholds`) for the
// pace the screen reads at, and `PAGE_ANSWER_MS` more: the public page is cached on the server for 30 s, so a refresh at 45 s may
// still be handed the old page and the new one only at 90 s, exactly the stale line of a 45 s pace.
import { useEffect, useRef, useState } from "react";
import { acquireDivisionRealtime, type DivisionRealtimeSession } from "@/lib/division-realtime-auth";
import { healthThresholds } from "../core/tv-health";
import type { ChannelFeed } from "./channel-clock";
import type { ChannelData, TvHealth } from "./types";

/** How late an answer may be, beyond its pace, before the screen says so. */
export const PAGE_ANSWER_MS = 5_000;
/** Broadcasts that come close together are one refresh. */
const PUSH_DEBOUNCE_MS = 1_000;

export function usePageFeed(feed: Extract<ChannelFeed, { kind: "page" }>, data: ChannelData, refresh: () => void): TvHealth {
  const { realtime, liveMs, idleMs, safetyMs } = feed;
  const competitionId = data.competitionId;
  // The page hands down a new `refresh` (and new arrays) on every render: the feed reads them through a ref, so a refresh can
  // never tear down the sockets it was asked by, and a timer or a broadcast always calls the newest.
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  const [subscribed, setSubscribed] = useState(false);

  // Realtime push: refresh on any division's score/schedule broadcast. Any failure leaves `subscribed` false and the poll takes over.
  // Keyed on the joined ids: a refresh hands us a fresh array each time and identity-keying would tear down the sockets on every one.
  const divisionKey = data.divisions.map((d) => d.divisionId).join(",");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Bumped when the door hands the client a fresh token after a channel failed: the effect re-runs and rejoins every topic on it.
  const [rejoinTick, setRejoinTick] = useState(0);
  // The previous run's leaves. Until a leave completes, realtime-js hands back the same-topic LEAVING channel, whose subscribe()
  // does nothing; a rejoin waits for them.
  const leavingRef = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    const ids = divisionKey ? divisionKey.split(",") : [];
    if (!realtime || ids.length === 0) return;
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return;
    let cancelled = false;
    // Ends the door's retries (a temporary refusal keeps the acquire pending) when this run is let go.
    const doorAbort = new AbortController();
    let session: DivisionRealtimeSession | null = null;
    // A channel of THIS run reported CHANNEL_ERROR or CLOSED.
    let failed = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const channels: any[] = [];
    const onPush = () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => refreshRef.current(), PUSH_DEBOUNCE_MS);
    };
    (async () => {
      try {
        const held = await acquireDivisionRealtime(competitionId, { signal: doorAbort.signal });
        // Null: the door refused for good (403, 404, ...) or there is no client: the poll carries the screen.
        if (held === null) return;
        if (cancelled) {
          held.release();
          return;
        }
        session = held;
        held.onRenewed(() => {
          if (!cancelled && failed) setRejoinTick((n) => n + 1);
        });
        await leavingRef.current;
        if (cancelled) return;
        // The divisions whose channel is SUBSCRIBED now. Push carries the screen only while EVERY division has one: a channel that
        // fails later (and a renewal the door refuses) puts it back on its poll, and so does a division the token does not cover.
        const up = new Set<string>();
        for (const id of ids) {
          if (!held.covers(id)) continue;
          channels.push(
            held.client
              .channel(`division:${id}`, { config: { private: true } })
              .on("broadcast", { event: "state_changed" }, onPush)
              .on("broadcast", { event: "schedule_changed" }, onPush)
              .subscribe((status: string) => {
                // After cleanup: the CLOSED is the leave this screen asked for.
                if (cancelled) return;
                if (status === "SUBSCRIBED") up.add(id);
                else up.delete(id);
                if (status === "CHANNEL_ERROR" || status === "CLOSED") failed = true;
                setSubscribed(up.size === ids.length);
                held.channelStatus(status);
              }),
          );
        }
      } catch {
        // env missing / websocket refused: polling
      }
    })();
    return () => {
      cancelled = true;
      doorAbort.abort();
      if (debounceRef.current) clearTimeout(debounceRef.current);
      setSubscribed(false);
      leavingRef.current = Promise.all(channels.map((ch) => ch.unsubscribe?.())).catch(() => undefined);
      session?.release();
    };
  }, [realtime, divisionKey, competitionId, rejoinTick]);

  // Polling: the primary refresh without push, a slow safety net once push is live.
  const cadence = subscribed ? safetyMs : data.live.length > 0 ? liveMs : idleMs;
  useEffect(() => {
    const t = setInterval(() => refreshRef.current(), cadence);
    return () => clearInterval(t);
  }, [cadence]);

  // Health: how long since the server last said something new. Judged by timers (never in the render or the effect body itself),
  // each recomputing from the answer's age, so a pace that changes (push joining) re-judges rather than keeps an old verdict.
  const [health, setHealth] = useState<TvHealth>("live");
  const answeredAt = useRef(0);
  useEffect(() => {
    answeredAt.current = Date.now();
  }, [data.generatedAt]);
  useEffect(() => {
    const { staleMs, offlineMs } = healthThresholds(cadence);
    const stale = staleMs + PAGE_ANSWER_MS;
    const offline = offlineMs + PAGE_ANSWER_MS;
    const age = () => Date.now() - answeredAt.current;
    const judge = () => {
      const old = age();
      setHealth(old >= offline ? "offline" : old >= stale ? "stale" : "live");
    };
    const timers = [setTimeout(judge, 0), setTimeout(judge, Math.max(0, stale - age())), setTimeout(judge, Math.max(0, offline - age()))];
    return () => timers.forEach(clearTimeout);
  }, [data.generatedAt, cadence]);
  return health;
}
