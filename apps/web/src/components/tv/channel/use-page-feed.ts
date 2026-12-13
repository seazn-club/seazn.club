"use client";
// The channel's feed on the two PAGE-fed screens (hall TV slideshow, Task 6): the signed-in board and the public Present screen get
// their data by the page being rendered again (`refresh`, in practice `router.refresh()`). This is the realtime and poll the noticeboard board
// had before the channel replaced it (moved here, not rewritten) plus the screen's health.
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
// READS. `router.refresh()` hands back no promise and Next runs the page's refreshes one behind another, so a page that renders slower
// than the screen asks (a board without push, a match in play, 5 s) would pile refreshes up without end. A read is therefore ASKED only
// while none is waiting: one is waiting until the page's `generatedAt` has moved off the one it was asked at, or until
// `CHANNEL_READ_DEADLINE_MS` has passed (a server that never answers is asked again; the public page's cache hands the same page back,
// and its 45 s pace is past the deadline). A broadcast is one read after `PUSH_DEBOUNCE_MS` of quiet, or `PUSH_MAX_WAIT_MS` after the
// first of a burst that never goes quiet; never closer than `MIN_READ_GAP_MS` to the last; and one that comes while a read is waiting is
// asked the moment that one lands. A HIDDEN tab reads nothing (no poll, no broadcast), and reads at once on coming back, as the court
// screens do (`use-tv-live.ts`). Ages are measured on the monotonic clock (`performance.now()`), so a TV whose clock is set does not
// free a waiting read early, hold one for ever, or read stale.
//
// HEALTH is the age of the newest answer: a page has no heartbeat, so its proof of life is a read that CHANGED what the server says
// (`generatedAt` moves on every render of the channel's data). The thresholds are the court screens' (`healthThresholds`) for the
// pace the screen reads at, and `PAGE_ANSWER_MS` more: the public page is cached on the server for 30 s, so a refresh at 45 s may
// still be handed the old page and the new one only at 90 s, exactly the stale line of a 45 s pace.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { acquireDivisionRealtime, type DivisionRealtimeSession } from "@/lib/division-realtime-auth";
import { healthThresholds } from "../core/tv-health";
import { BROWSER_VISIBILITY, type TvVisibility } from "../core/use-tv-live";
import { CHANNEL_READ_DEADLINE_MS, MIN_READ_GAP_MS, type ChannelFeed } from "./channel-clock";
import type { ChannelData, TvHealth } from "./types";

/** How late an answer may be, beyond its pace, before the screen says so. */
export const PAGE_ANSWER_MS = 5_000;
/** Broadcasts that come close together are one read. */
const PUSH_DEBOUNCE_MS = 1_000;
/** A burst of broadcasts that never goes quiet is read this long after its first. */
const PUSH_MAX_WAIT_MS = 3_000;

/** Test seam. Absent, the real browser's. */
export interface PageFeedSeams {
  visibility?: TvVisibility;
}

const notHidden = () => false;

/** A timer that is set again or let go by name, and never fires twice. */
function slot() {
  let id: ReturnType<typeof setTimeout> | null = null;
  const clear = () => {
    if (id !== null) clearTimeout(id);
    id = null;
  };
  return {
    set(fn: () => void, ms: number) {
      clear();
      id = setTimeout(() => {
        id = null;
        fn();
      }, ms);
    },
    clear,
  };
}

interface Reads {
  /** What a read is: the page's newest `refresh`. */
  setRead(read: () => void): void;
  /** The poll came round. */
  tick(): void;
  /** A broadcast arrived. */
  nudge(): void;
  /** The page's answer is now this one. */
  answered(generatedAt: string): void;
  /** The tab is hidden: nothing is read, and nothing waits to be. */
  pause(): void;
  /** The tab is back: read at once. */
  resume(): void;
  /** The screen is going: no timer is left. */
  dispose(): void;
}

/**
 * When a read may be asked (see READS above). Pure scheduling over `read` and `performance.now()`: it holds no React state, so the
 * hook builds it once and every effect talks to the same one.
 */
function readsOf(initial: string): Reads {
  let read: () => void = () => {};
  let current = initial;
  // The read that was asked and has not been answered: answered once `generatedAt` has moved off `from`.
  let asked: { from: string; at: number } | null = null;
  let lastAt = -Infinity;
  // A broadcast came while a read was waiting: one more is owed when that one lands.
  let wanted = false;
  // The first broadcast of the burst that is waiting out its debounce.
  let burstAt: number | null = null;
  let hidden = false;
  const debounce = slot();
  const gap = slot();

  const waiting = (now: number) => asked !== null && asked.from === current && now - asked.at < CHANNEL_READ_DEADLINE_MS;
  const begin = (now: number) => {
    asked = { from: current, at: now };
    lastAt = now;
    wanted = false;
    read();
  };
  // A read for a broadcast (or a tab coming back): after the gap since the last, and after the one that is waiting.
  const forPush = () => {
    const now = performance.now();
    const wait = lastAt + MIN_READ_GAP_MS - now;
    if (wait > 0) {
      gap.set(forPush, wait);
      return;
    }
    if (waiting(now)) {
      wanted = true;
      return;
    }
    begin(now);
  };
  return {
    setRead(next) {
      read = next;
    },
    tick() {
      const now = performance.now();
      if (!waiting(now)) begin(now);
    },
    nudge() {
      if (hidden) return;
      const now = performance.now();
      if (burstAt === null) burstAt = now;
      debounce.set(
        () => {
          burstAt = null;
          forPush();
        },
        Math.max(0, Math.min(PUSH_DEBOUNCE_MS, burstAt + PUSH_MAX_WAIT_MS - now)),
      );
    },
    answered(generatedAt) {
      current = generatedAt;
      if (wanted) forPush();
    },
    pause() {
      hidden = true;
      wanted = false;
      burstAt = null;
      debounce.clear();
      gap.clear();
    },
    resume() {
      hidden = false;
      forPush();
    },
    dispose() {
      debounce.clear();
      gap.clear();
    },
  };
}

export function usePageFeed(feed: Extract<ChannelFeed, { kind: "page" }>, data: ChannelData, refresh: () => void, seams?: PageFeedSeams): TvHealth {
  const { realtime, liveMs, idleMs, safetyMs } = feed;
  const competitionId = data.competitionId;
  // When a read may be asked: built once, talked to by the poll, the broadcasts, the tab and the page's answers.
  const [reads] = useState(() => readsOf(data.generatedAt));
  // The page hands down a new `refresh` (and new arrays) on every render: the reads are handed the newest and keep no other, so a
  // refresh can never tear down the sockets it was asked by, and a timer or a broadcast always calls the newest.
  useEffect(() => reads.setRead(refresh), [reads, refresh]);
  useEffect(() => () => reads.dispose(), [reads]);
  const [visibility] = useState(() => seams?.visibility ?? BROWSER_VISIBILITY);
  const hidden = useSyncExternalStore(visibility.subscribe, visibility.hidden, notHidden);
  // Whether the tab has been away: coming back reads at once, a screen that starts visible does not.
  const wasHidden = useRef(false);
  useEffect(() => {
    if (hidden) {
      wasHidden.current = true;
      reads.pause();
    } else if (wasHidden.current) {
      wasHidden.current = false;
      reads.resume();
    }
  }, [hidden, reads]);

  const [subscribed, setSubscribed] = useState(false);

  // Realtime push: refresh on any division's score/schedule broadcast. Any failure leaves `subscribed` false and the poll takes over.
  // Keyed on the joined ids: a refresh hands us a fresh array each time and identity-keying would tear down the sockets on every one.
  const divisionKey = data.divisions.map((d) => d.divisionId).join(",");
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
    const onPush = () => reads.nudge();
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
      setSubscribed(false);
      leavingRef.current = Promise.all(channels.map((ch) => ch.unsubscribe?.())).catch(() => undefined);
      session?.release();
    };
  }, [realtime, divisionKey, competitionId, rejoinTick, reads]);

  // Polling: the primary refresh without push, a slow safety net once push is live.
  const cadence = subscribed ? safetyMs : data.live.length > 0 ? liveMs : idleMs;
  useEffect(() => {
    if (hidden) return;
    const t = setInterval(reads.tick, cadence);
    return () => clearInterval(t);
  }, [cadence, hidden, reads]);

  // Health: how long since the server last said something new. Judged by timers (never in the render or the effect body itself),
  // each recomputing from the answer's age, so a pace that changes (push joining) re-judges rather than keeps an old verdict.
  const [health, setHealth] = useState<TvHealth>("live");
  const answeredAt = useRef(0);
  useEffect(() => {
    answeredAt.current = performance.now();
    reads.answered(data.generatedAt);
  }, [data.generatedAt, reads]);
  useEffect(() => {
    const { staleMs, offlineMs } = healthThresholds(cadence);
    const stale = staleMs + PAGE_ANSWER_MS;
    const offline = offlineMs + PAGE_ANSWER_MS;
    const age = () => performance.now() - answeredAt.current;
    const judge = () => {
      const old = age();
      setHealth(old >= offline ? "offline" : old >= stale ? "stale" : "live");
    };
    const timers = [setTimeout(judge, 0), setTimeout(judge, Math.max(0, stale - age())), setTimeout(judge, Math.max(0, offline - age()))];
    return () => timers.forEach(clearTimeout);
  }, [data.generatedAt, cadence]);
  return health;
}
