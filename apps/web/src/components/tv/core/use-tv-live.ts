"use client";
// The hall TV's live module (hall TV court screens, Task 6a; owner: orgs with `realtime` get push and NO polling, a screen without
// push a poll, 5 s while a match is live and 10 s otherwise), for BOTH screens: `use-court-live.ts` and `use-wall-live.ts` say only which channel a view listens to. It hands back the
// view, the scoring link that came with it, how the feed is doing, and whether the link stopped opening; it knows no sport or layout.
// Its I/O edges are ACCEPTED, not created (`TvLiveDeps`, the overlay hook's seam), so a test hands it a fake read and a fake channel.
//
//   push healthy      -> NO interval timer, unless the screen passes `safetyMs` (the slideshow channel; the court and the wall pass
//                        none): then ONE interval, the safety read below. One subscription to what the view shows (`targetOf`: a
//                        court's current fixture, a wall's divisions), resubscribed when that changes. A nudge makes ONE read; a join
//                        makes one (the gap since the page was rendered); a heartbeat reply is proof of life. The other timers are the
//                        health watchdog (a rearming timeout), the venue's midnight, and the retry/reconnect backoffs below, each a
//                        timeout, none an interval.
//   push off          -> no subscription and an interval (spec §6c ruling 1): `LIVE_POLL_MS` (5 s) while the view has a match in play
//                        (`liveOf`: a court's own, any court of a wall), `POLL_MS` (10 s) otherwise (owner, 2026-12-07). The interval is
//                        rebuilt only when an answer changes which of the two it is.
//   push asked for    -> and not up (refused by the door, never joined, dropped for `POLL_MS`): the same poll, at the same two
//                        cadences (owner, 2026-12-07: a private competition's screen is not slower than a free one's), until the
//                        channel joins, and a reconnect is tried on a backoff ladder (each wait spread by `RECONNECT_JITTER`, so a hall
//                        of screens does not ask the door together). A drop that heals inside a poll's wait never polls.
//                        THE ONE TIMED POLL OF A PUSH SCREEN: a view with nothing to subscribe to (a court with no match AND no
//                        division, a wall with no divisions, a link that stopped opening) reads every `IDLE_POLL_MS`, so a match
//                        placed on it later is picked up. A court that has divisions (even without a match) listens to them.
//   health            -> `live` while something proved life within the stale threshold, `stale` after it, `offline` after the
//                        offline one (`tv-health.ts`: the overlay's 20 s and its triple, or two and three READS where the screen
//                        is on a slower poll than that: an idle screen read once a minute is healthy, not "reconnecting"). Proof is
//                        a read that landed, or a heartbeat reply while the data is current (a heartbeat on a screen whose last
//                        read FAILED is not proof: the data behind it is old).
//   a read            -> bounded by `READ_DEADLINE_MS`: one that has not answered is aborted and FAILS (never holds the next).
//   a failed read     -> retried on `READ_RETRY_MS`, a ladder of timeouts, unless a poll is running (it reads again anyway).
//   midnight          -> the view's `nextRefreshAt` is the end of the day its answer was for; nothing pushes a day rolling over, so
//                        one timeout re-reads at it. Its delay is the SERVER's remaining time (`nextRefreshAt` minus the answer's
//                        `serverTime`) less the time since the answer arrived, a duration on the device's own clock: a TV whose
//                        date is wrong still reads on time.
//   hidden tab        -> every timer is let go (but the deadline of a read already in flight, at most `READ_DEADLINE_MS`) and nothing
//                        reads; coming back makes ONE read and re-arms.
//   replaced          -> the screen WAS showing a view and now gets `unavailable`.
//
// THE SLIDESHOW CHANNEL'S FOUR OPTIONS, all off unless passed (the court and the wall pass none):
//   `safetyMs`        -> a JOINED screen also reads this often, in case a nudge was missed. Its health is still judged by the
//                        heartbeat, and a failed read is still retried on the ladder.
//   `minGapMs`        -> reads never START closer than this; one asked for sooner waits out the rest of the gap (any number of
//                        asks inside it are one read).
//   `deadlineMs`      -> how long a read may take, in place of `READ_DEADLINE_MS`: a channel read builds its decks.
//   `idleMs`          -> how often a push screen with nothing to subscribe to reads, in place of `IDLE_POLL_MS`: a channel with no started
//                        division (the holding scene) has no topic to hear a start on, so the poll is its only way to find one, and
//                        the signed-in channel reads it every ten seconds (`use-page-feed.ts`). A link that stopped opening keeps the slow one.
//
// One read at a time; a change that lands while one is in flight asks for exactly one more after it.
import { useEffect, useRef, useState } from "react";
import type { TvScoring } from "@/server/tv/view-endpoint";
import type { TvHealth } from "../designs/types";
import { healthThresholds } from "./tv-health";
import { midnightDelayMs, type MidnightBasis } from "./tv-midnight";
import { connectTv, readTvView, type TvAnswer, type TvChannelEvents, type TvConnect, type TvRead, type TvTarget } from "./tv-transport";

/** The owner's number (spec §6c ruling 1): a screen without push (no `realtime`, or its channel not up) re-reads every 10 s between
 *  matches. Also how long a push screen waits for its channel before it starts polling. */
export const POLL_MS = 10_000;
/** The same screen while a match is in play on it (owner, 2026-12-07): the score is what the hall is watching. */
export const LIVE_POLL_MS = 5_000;
/** A screen with nothing to listen to, or whose link stopped opening: one read a minute is all it needs. */
export const IDLE_POLL_MS = 60_000;
/** The waits between attempts of a failed read, by failures in a row. The last rung repeats. A read that lands starts the ladder over. */
export const READ_RETRY_MS = [2_000, 5_000, 15_000, 30_000, 60_000] as const;
/** The waits between attempts to open a channel the door refused (or that failed), by refusals in a row. The last rung repeats. Each wait
 *  is spread by `RECONNECT_JITTER` (below), so a hall of screens that lost the network together does not ask the door together. */
export const RECONNECT_MS = [5_000, 15_000, 60_000, 300_000] as const;
/** A reconnect wait is its rung times a factor in [1 - this, 1 + this]: 25% either way. */
export const RECONNECT_JITTER = 0.25;
/** A read that has not answered by now has failed (the view is a small JSON on a hall's network): the next poll, nudge or retry may
 *  start. Under `POLL_MS`; reads never overlap, so a poll that comes round while one is in flight only asks for one more after it. */
export const READ_DEADLINE_MS = 8_000;

/** The tab's visibility: the one browser fact the hook reads. */
export type TvVisibility = { hidden: () => boolean; subscribe: (onChange: () => void) => () => void };

export type TvLiveDeps<V> = {
  read: TvRead<V>;
  connect: TvConnect;
  visibility: TvVisibility;
  now: () => number;
  /** In [0, 1): the reconnect ladder's jitter. */
  random: () => number;
};

export const BROWSER_VISIBILITY: TvVisibility = {
  hidden: () => typeof document !== "undefined" && document.visibilityState === "hidden",
  subscribe: (onChange) => {
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  },
};

/** What the hook needs of a view: its screen, and the instant its answer's day ends. */
export type TvLiveView = { state: string; nextRefreshAt: string | null };

export interface TvLiveInit<V> {
  view: V;
  /** The scoring link the page was rendered with, if it minted one. */
  scoring?: TvScoring | null;
  /** The server's clock when the page was rendered (ISO): what `view.nextRefreshAt` is measured against. Without it the device's clock
   *  stands in until the first read; the page should pass it. */
  serverTime?: string;
}

export interface TvLive<V> {
  view: V;
  scoring: TvScoring | null;
  health: TvHealth;
  /** The screen WAS showing a view and now gets `unavailable`: its link was revoked or regenerated. */
  replaced: boolean;
  /** The device's time when `view` arrived (the first paint's: when the screen mounted). New with every answer, an unchanged one too:
   *  what a match clock counts from (`use-match-clock.ts`). */
  receivedAt: number;
  /** The server's clock when it made that answer (ISO), or null for a first paint handed none: with `receivedAt`, how far the
   *  server's clock is from the TV's (`use-court-clock.ts`). */
  serverTime: string | null;
}

export interface TvLiveOptions<V> {
  code: string;
  /** The org has `realtime`: push. False: the poll. */
  realtime: boolean;
  /** What a view listens to: null for a view with nothing to hear. Module-level and pure. */
  targetOf: (view: V) => TvTarget | null;
  /** Whether a match is in play on this view: what quickens the poll of a screen without push. Module-level and pure. */
  liveOf: (view: V) => boolean;
  /** A joined screen also reads this often. Absent: a joined screen never polls. */
  safetyMs?: number;
  /** Reads never start closer together than this. Absent: no gap. */
  minGapMs?: number;
  /** How long a read may take before it has failed. Absent: `READ_DEADLINE_MS`. */
  deadlineMs?: number;
  /** A push screen with nothing to listen to reads this often. Absent: `IDLE_POLL_MS`. */
  idleMs?: number;
}

/** One timeout at a time: setting it again lets the old one go, so a slot can never stack two. */
function slot() {
  let id: ReturnType<typeof setTimeout> | null = null;
  return {
    set(fn: () => void, ms: number) {
      if (id !== null) clearTimeout(id);
      id = setTimeout(() => {
        id = null;
        fn();
      }, ms);
    },
    clear() {
      if (id !== null) clearTimeout(id);
      id = null;
    },
  };
}

type Snap<V> = { view: V; scoring: TvScoring | null; everShown: boolean; receivedAt: number; serverTime: string | null };
type Latest = MidnightBasis & { state: string; live: boolean };

const NO_OVERRIDES = {};

export function useTvLive<V extends TvLiveView>(init: TvLiveInit<V>, opts: TvLiveOptions<V>, overrides: Partial<TvLiveDeps<V>> = NO_OVERRIDES): TvLive<V> {
  const { code, realtime, targetOf, liveOf, safetyMs, minGapMs, deadlineMs, idleMs } = opts;
  const [snap, setSnap] = useState<Snap<V>>(() => ({
    view: init.view,
    scoring: init.scoring ?? null,
    everShown: init.view.state !== "unavailable",
    receivedAt: (overrides.now ?? Date.now)(),
    serverTime: init.serverTime ?? null,
  }));
  const [health, setHealth] = useState<TvHealth>("live");
  // Kept across an effect re-run (a new fixture on the court): when the last proof of life was, and the newest answer's clock.
  const lastProof = useRef<number | null>(null);
  const latest = useRef<Latest | null>(null);
  // When the last read started: the gap holds across an effect re-run too.
  const lastStart = useRef<number | null>(null);
  // Read through a ref, so an inline overrides object never resubscribes the channel.
  const overridesRef = useRef(overrides);
  useEffect(() => {
    overridesRef.current = overrides;
  });

  // The channel the CURRENT view listens to, as a string, so an unchanged target never resubscribes.
  const target = realtime ? targetOf(snap.view) : null;
  const targetKey = target === null ? "" : JSON.stringify(target);

  useEffect(() => {
    const deps: TvLiveDeps<V> = { read: readTvView as unknown as TvRead<V>, connect: connectTv, visibility: BROWSER_VISIBILITY, now: () => Date.now(), random: Math.random, ...overridesRef.current };
    const channelTarget = targetKey === "" ? null : (JSON.parse(targetKey) as TvTarget);
    if (lastProof.current === null) lastProof.current = deps.now();
    if (latest.current === null) {
      latest.current = {
        state: init.view.state,
        live: liveOf(init.view),
        nextRefreshAt: init.view.nextRefreshAt,
        serverTime: init.serverTime ?? new Date(deps.now()).toISOString(),
        receivedAt: deps.now(),
      };
    }
    const abort = new AbortController();
    let cancelled = false;
    let paused = deps.visibility.hidden();
    let up = false; // the channel is joined: push is healthy
    let refused = false; // no channel could be had (or it failed to open): poll, and ask again
    let graceOver = false; // a whole poll's wait has passed without the channel being up
    let connecting = false;
    let closer: (() => void) | null = null;
    let reading = false;
    let again = false; // a change landed while a read was in flight
    let needsRead = false; // the last read FAILED: the data on screen is older than the feed knows
    let retryStep = 0;
    let reconnectStep = 0;
    let poll: { ms: number; id: ReturnType<typeof setInterval> } | null = null;
    const grace = slot();
    const watchdog = slot();
    const midnight = slot();
    const retry = slot();
    const reconnect = slot();
    const deadline = slot();
    const gap = slot(); // a read asked for inside `minGapMs` of the last one
    let inflight: AbortController | null = null;

    // ── health: one rearming timeout, evaluated against the last proof of life ─────────────────────────────────────────────
    const arm = () => {
      watchdog.clear();
      if (paused || cancelled) return;
      // The proof a screen can expect is as frequent as its poll, so a polling screen is judged by the poll's cadence. A JOINED screen is
      // judged by the plain thresholds (`null`): its proof is the heartbeat, and the safety read that may run beside it (`safetyMs`) is
      // too far apart to be one. Read afresh at every fire, so a cadence that changed since the timer was set (a view change always
      // follows a read, which is proof) is judged by the cadence in force.
      const { staleMs, offlineMs } = healthThresholds(poll === null || up ? null : poll.ms);
      const silent = deps.now() - lastProof.current!;
      if (silent >= offlineMs) {
        setHealth("offline");
        return;
      }
      if (silent >= staleMs) {
        setHealth("stale");
        watchdog.set(arm, offlineMs - silent);
        return;
      }
      watchdog.set(arm, staleMs - silent);
    };
    const proof = () => {
      lastProof.current = deps.now();
      setHealth("live");
      arm();
    };

    // ── the poll: at most one interval, whose cadence follows what the screen is waiting on ────────────────────────────────
    const wantedPollMs = (): number | null => {
      if (paused || cancelled) return null;
      if (latest.current!.state === "unavailable") return IDLE_POLL_MS;
      const cadence = latest.current!.live ? LIVE_POLL_MS : POLL_MS;
      if (!realtime) return cadence;
      if (channelTarget === null) return idleMs ?? IDLE_POLL_MS;
      if (refused || graceOver) return cadence; // joined clears both (the `joined` handler)
      return up && safetyMs !== undefined ? safetyMs : null; // a joined screen polls only when asked to, at the safety pace
    };
    const syncPoll = () => {
      const ms = wantedPollMs();
      if (poll !== null && poll.ms === ms) return;
      if (poll !== null) clearInterval(poll.id);
      poll = null;
      if (ms !== null) poll = { ms, id: setInterval(() => void read(), ms) };
    };

    // ── the venue's midnight ───────────────────────────────────────────────────────────────────────────────────────────────
    const armMidnight = () => {
      midnight.clear();
      if (paused || cancelled) return;
      const delay = midnightDelayMs(latest.current!, deps.now());
      if (delay !== null) midnight.set(() => void read(), delay);
    };

    // ── the read ───────────────────────────────────────────────────────────────────────────────────────────────────────────
    const apply = (a: TvAnswer<V>) => {
      const receivedAt = deps.now();
      latest.current = { state: a.view.state, live: liveOf(a.view), nextRefreshAt: a.view.nextRefreshAt, serverTime: a.serverTime, receivedAt };
      // A view that listens to something else re-runs this effect, whose start re-arms the poll and the midnight for it; arming them
      // here too would build timers the cleanup lets go a moment later. One that listens to the same thing re-arms them here.
      const nextTarget = realtime ? targetOf(a.view) : null;
      if ((nextTarget === null ? "" : JSON.stringify(nextTarget)) === targetKey) {
        syncPoll();
        armMidnight();
      }
      setSnap((prev) => ({ view: a.view, scoring: a.scoring, everShown: prev.everShown || a.view.state !== "unavailable", receivedAt, serverTime: a.serverTime }));
    };
    const scheduleRetry = () => {
      if ((poll !== null && !up) || paused || cancelled) return; // a poll reads again by itself (the safety read is too far off)
      retry.set(() => void read(), READ_RETRY_MS[Math.min(retryStep, READ_RETRY_MS.length - 1)]!);
      retryStep += 1;
    };
    /** One read, bounded: a request that has not answered in `READ_DEADLINE_MS` is aborted and FAILS, so a hung one never holds
     *  `reading` (every later poll, nudge and midnight would fold into it, and the screen would freeze on its last view). */
    const readWithDeadline = () =>
      new Promise<TvAnswer<V>>((resolve, reject) => {
        const ctl = new AbortController();
        inflight = ctl;
        deadline.set(() => {
          ctl.abort();
          reject(new Error("tv: the read took too long"));
        }, deadlineMs ?? READ_DEADLINE_MS);
        deps.read(code, ctl.signal).then(resolve, reject);
      });
    async function read(): Promise<void> {
      if (cancelled) return;
      if (paused) return; // the tab's return makes the one read
      if (reading) {
        again = true;
        return;
      }
      if (minGapMs !== undefined && lastStart.current !== null) {
        const wait = lastStart.current + minGapMs - deps.now();
        if (wait > 0) {
          gap.set(() => void read(), wait);
          return;
        }
      }
      gap.clear();
      lastStart.current = deps.now();
      reading = true;
      retry.clear();
      let ok = false;
      try {
        const answer = await readWithDeadline();
        if (cancelled) return;
        apply(answer);
        ok = true;
      } catch {
        // The ladder (or the poll) reads again.
      } finally {
        reading = false;
        deadline.clear();
        inflight = null;
      }
      if (cancelled) return;
      if (ok) {
        retryStep = 0;
        needsRead = false;
        proof();
        if (again) {
          again = false;
          void read();
        }
      } else {
        again = false;
        needsRead = true;
        scheduleRetry();
      }
    }

    // ── the channel ────────────────────────────────────────────────────────────────────────────────────────────────────────
    const startGrace = () => {
      if (paused || up || refused || channelTarget === null) return;
      grace.set(() => {
        graceOver = true;
        syncPoll();
        void read();
      }, POLL_MS);
    };
    const events: TvChannelEvents = {
      changed: () => {
        if (cancelled) return;
        void read(); // a hidden tab's read is the one on its return (`read` waits for it), for every nudge it missed
      },
      heard: () => {
        if (cancelled) return;
        if (!needsRead) proof(); // while hidden the watchdog is off: this only records the proof, and the tab's return resets it anyway
      },
      joined: () => {
        if (cancelled) return;
        up = true;
        refused = false;
        graceOver = false;
        reconnectStep = 0;
        grace.clear();
        reconnect.clear();
        syncPoll();
        void read(); // the gap since the page was rendered, or since the channel left
      },
      left: () => {
        if (cancelled) return;
        up = false;
        graceOver = false;
        startGrace();
        syncPoll();
      },
    };
    const scheduleReconnect = () => {
      if (paused || cancelled) return;
      const rung = RECONNECT_MS[Math.min(reconnectStep, RECONNECT_MS.length - 1)]!;
      reconnect.set(connectNow, Math.round(rung * (1 - RECONNECT_JITTER + 2 * RECONNECT_JITTER * deps.random())));
      reconnectStep += 1;
    };
    function connectNow(): void {
      if (channelTarget === null || cancelled || connecting || closer !== null) return;
      connecting = true;
      deps.connect(channelTarget, events, abort.signal).then(
        (close) => {
          connecting = false;
          if (cancelled) {
            try {
              close();
            } catch {
              // Closing a channel nobody waits for is not a failure of anything.
            }
            return;
          }
          closer = close;
        },
        () => {
          connecting = false;
          if (cancelled) return;
          refused = true;
          grace.clear();
          syncPoll();
          scheduleReconnect();
        },
      );
    }

    // ── the tab ────────────────────────────────────────────────────────────────────────────────────────────────────────────
    const onVisibility = () => {
      if (cancelled) return;
      const hidden = deps.visibility.hidden();
      if (hidden === paused) return;
      paused = hidden;
      if (paused) {
        syncPoll();
        for (const s of [grace, watchdog, midnight, retry, reconnect, gap]) s.clear();
        return;
      }
      lastProof.current = deps.now(); // a tab nobody was looking at is not a feed that went quiet
      arm();
      armMidnight();
      syncPoll();
      startGrace();
      if (refused && closer === null && !connecting) scheduleReconnect();
      again = false;
      void read();
    };
    const unsubscribeVisibility = deps.visibility.subscribe(onVisibility);

    arm();
    armMidnight();
    syncPoll();
    startGrace();
    connectNow();

    return () => {
      cancelled = true;
      abort.abort();
      inflight?.abort();
      if (poll !== null) clearInterval(poll.id);
      poll = null;
      for (const s of [grace, watchdog, midnight, retry, reconnect, deadline, gap]) s.clear();
      unsubscribeVisibility();
      closer?.();
    };
    // `init` is the first render's and read once (the refs above hold the rest); `targetOf` and `liveOf` are module-level.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, realtime, targetKey, safetyMs, minGapMs, deadlineMs, idleMs]);

  return { view: snap.view, scoring: snap.scoring, health, replaced: snap.everShown && snap.view.state === "unavailable", receivedAt: snap.receivedAt, serverTime: snap.serverTime };
}
