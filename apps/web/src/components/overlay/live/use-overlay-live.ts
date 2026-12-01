"use client";
// The overlay's sport-free live module (Stage A web plan, Task 4; owner: "don't use x seconds polling"), for EVERY host
// since the per-sport overlay T2 (§6.7): the phone (`host=phone`), the compositor (`sid` + `st`, dormant) and a browser
// source (OBS, YoloBox). It hands back the data, when it was received, the health and the channel's state, and knows no
// sport or layout. The hosts differ only in the door they read and mint by (`overlay-live-transport.ts`).
//
//   one realtime subscription  -> a `state_changed` message makes ONE read; a heartbeat reply only proves life
//   one read on every join      -> the first join and each rejoin: a score that moved while the token and socket were
//                                  being set up is read on join. Never on a timer.
//   recovery                    -> once stale (or before the first read has landed), the first proof the channel is alive
//                                  (a heartbeat reply while joined, or any message) makes ONE read: a response to a live
//                                  channel, never a timer. `fresh` is emitted only when such a read succeeds; a join's read
//                                  draws but never lifts stale (a join is not proof of life, Task 4b review fix 1).
//   one 1 s clock               -> the health clock (`nextHealth`'s ticks), a clock and never a read
//   document.title              -> every non-null title `nextHealth` returns: the Android phone's only channel
//
//   a staler read is dropped  -> (R40, per-sport overlay T2, Calls rule 5) the hook keeps the highest `lastSeq` it has
//                                  applied (null ≡ 0), seeded from the server render (`seedLastSeq`). A read below it is
//                                  NOT applied: it counts as a successful read for the one-retry rule and sets nothing
//                                  else — no draw, no proof of life — so a loading page re-reads on the next heartbeat and
//                                  a stale page on each heartbeat until a read is applied. Only the public door can answer
//                                  behind (its doc is up to 30 s old); `last_seq` never legitimately falls, so this drops
//                                  no news. An EQUAL `lastSeq` is applied.
//
// Every health rule lives in `overlay-health.ts`; this hook is the adapter. Its I/O edges are ACCEPTED, not created
// (`OverlayLiveDeps`), so a test hands it a fake channel and a fake read.
//
//   the title queue            -> (sponsor airtime T4b) every health word goes through `overlay-title-queue.ts`'s channel,
//                                  which `host=phone` shares with the stage's sponsor sink (the card words). Any other host
//                                  gets the channel unqueued: its words are written straight, at Stage A's times.
import { useEffect, useRef, useState } from "react";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { initialHealth, nextHealth, STALE_AFTER_MS, type HealthEvent, type HealthState } from "./overlay-health";
import { createTitleChannel, type TitleChannel } from "./overlay-title-queue";
import {
  connectOverlayChannel,
  readOverlay,
  type ConnectOverlayChannel,
  type OverlayLiveTarget,
  type ReadOverlay,
} from "./overlay-live-transport";
import { e2eBridgeTransport } from "./e2e-bridge-transport";

export type OverlayLiveDeps = {
  read: ReadOverlay;
  connect: ConnectOverlayChannel;
  setTitle: (title: string) => void;
  now: () => number;
};

const BROWSER_DEPS: OverlayLiveDeps = {
  read: readOverlay,
  // CI's e2e builds (`NEXT_PUBLIC_E2E_REALTIME_BRIDGE=1`, inlined at build time) carry the channel over the e2e bridge;
  // only the socket differs — the mint, the token route and the producer are the real ones (P1).
  connect: process.env.NEXT_PUBLIC_E2E_REALTIME_BRIDGE === "1" ? e2eBridgeTransport : connectOverlayChannel,
  setTitle: (title) => {
    document.title = title;
  },
  now: () => Date.now(),
};
const NO_OVERRIDES: Partial<OverlayLiveDeps> = {};

/** The health clock's period: it advances `nextHealth`, it never reads. */
const CLOCK_MS = 1_000;

/** The channel as the page's phase rules need it: never joined (`none` — no grant, or not yet), `joined`, or joined once
 *  and since left (`lost`). Reconnecting is drawn only after a JOINED channel went stale (C4, §10). */
export type OverlayChannelState = "none" | "joined" | "lost";

export interface OverlayLive {
  /** The newest APPLIED read, or null before the first. */
  data: OverlayLiveData | null;
  /** The wall time (`deps.now()`) the newest applied read landed: the presentation delay's arrival time. */
  receivedAt: number | null;
  health: HealthState["phase"];
  channel: OverlayChannelState;
  /** The page's ONE title writer (sponsor airtime T4b): every health word goes out through it, and on `host=phone` the
   *  stage's sponsor sink writes its card words through it too, so the two share one queue. Stable for the hook's life. */
  titles: TitleChannel;
}

export function useOverlayLive(
  opts: OverlayLiveTarget & {
    /** The server render's `lastSeq` (the page's `initial`): the stale-read watermark starts here (R40, r8-m1). */
    seedLastSeq: number | null;
  },
  overrides: Partial<OverlayLiveDeps> = NO_OVERRIDES,
): OverlayLive {
  const { fixtureId, host, overlayKey } = opts;
  // The relay access as two strings, so a caller that re-mints `{ sid, st }` every render never reconnects (I11).
  const relaySid = opts.relay?.sid;
  const relaySt = opts.relay?.st;
  // A new object per read, so every applied read is a draw even when two reads carry equal data. `drawable` is false
  // for a read that began before the latest stale: its answer is shown but proves nothing about recovery.
  const [snap, setSnap] = useState<{ data: OverlayLiveData; drawable: boolean; at: number } | null>(null);
  const [health, setHealth] = useState<HealthState["phase"]>("loading");
  const [channel, setChannel] = useState<OverlayChannelState>("none");
  const feedRef = useRef<((e: HealthEvent) => void) | null>(null);
  // The highest `lastSeq` applied, per fixture, kept across a reconnect (an effect re-run): seeded once from the server
  // render. A ref, read and written only inside the effect.
  const seedRef = useRef(opts.seedLastSeq);
  const watermarkRef = useRef<{ fixtureId: string; seq: number } | null>(null);
  // Read through a ref, so an inline overrides object never resubscribes the channel.
  const overridesRef = useRef(overrides);
  useEffect(() => {
    overridesRef.current = overrides;
  });
  // The title channel (sponsor airtime T4b): one per hook, so the stage's sponsor sink and this hook's health words share one
  // queue. Its edges are the overrides the hook was MOUNTED with (a test's `setTitle` and clock; production passes none and
  // gets the browser's, for the page's life) — not a ref read in render. Only `host=phone` queues (it alone sends card words);
  // every other host's health words are written straight.
  // The queue's clock is MONOTONIC (`performance.now()`, T4b review M3): its 250 ms hold is a duration, and a wall clock
  // that steps back (a sync, a manual change) made the queue believe a hold had an hour left. A test's `now` still wins.
  const [titles] = useState(() =>
    createTitleChannel({
      write: (title) => (overrides.setTitle ?? BROWSER_DEPS.setTitle)(title),
      now: () => (overrides.now ?? (() => performance.now()))(),
      queued: host === "phone",
    }),
  );
  useEffect(() => () => titles.stop(), [titles]);

  useEffect(() => {
    const deps = { ...BROWSER_DEPS, ...overridesRef.current };
    const target: OverlayLiveTarget = {
      fixtureId,
      host,
      ...(overlayKey ? { overlayKey } : {}),
      ...(relaySid && relaySt ? { relay: { sid: relaySid, st: relaySt } } : {}),
    };
    if (watermarkRef.current?.fixtureId !== fixtureId) watermarkRef.current = { fixtureId, seq: seedRef.current ?? 0 };
    const watermark = watermarkRef.current;
    let cancelled = false;
    let joinedOnce = false;
    let reading = false;
    let again = false;
    let hasData = false;
    let retried = false; // a heartbeat-triggered read has failed since the last success, message or join
    let staleEpoch = 0; // how many times the page has gone stale; a read that spans a change of it is not a recovery
    let closer: (() => void) | null = null;
    let silenceTimer: ReturnType<typeof setTimeout> | null = null;
    let state: HealthState = initialHealth(deps.now());

    const feed = (e: HealthEvent) => {
      const was = state.phase;
      const out = nextHealth(state, e);
      state = out.state;
      if (was !== "stale" && state.phase === "stale") staleEpoch += 1;
      if (out.title !== null) titles.health(out.title, state.phase === "stale");
      setHealth(state.phase);
    };
    feedRef.current = feed;

    // One read at a time; a change that lands while one is in flight asks for exactly one more after it.
    // Resolves whether THIS read succeeded.
    // `proves`: may this read's draw lift a stale page? A change message's or a heartbeat's may; a join's may not, since a
    // join is not proof of life (Task 4b review fix 1): it reads and draws, but the page leaves stale only on a heartbeat.
    const read = async (proves = true): Promise<boolean> => {
      if (reading) {
        again = true;
        return true;
      }
      reading = true;
      const epochAtStart = staleEpoch;
      const liftsStale = proves || state.phase !== "stale";
      let ok = false;
      try {
        const data = await deps.read(target);
        ok = true;
        // R40: a read behind the highest applied `lastSeq` is dropped — `ok` and nothing else (see the header).
        const seq = data.lastSeq ?? 0;
        if (!cancelled && seq >= watermark.seq) {
          watermark.seq = seq;
          hasData = true;
          retried = false;
          setSnap({ data, drawable: liftsStale && epochAtStart === staleEpoch, at: deps.now() });
        }
      } catch {
        // No timed retry (owner): the next message, a join, or ONE heartbeat-reply retry reads again.
      } finally {
        reading = false;
      }
      if (again && !cancelled) {
        again = false;
        void read();
      }
      return ok;
    };

    // The page needs a read it does not have: stale, or nothing drawn yet. Only a live socket's word starts it, and
    // only ONCE per failure run: a read that keeps failing (5xx, a bad key) must not become a poll at the keepalive's
    // pace. A message, a join or a success re-arms it.
    const heardAlive = () => {
      if (cancelled) return;
      feed({ kind: "message" });
      if (reading || retried || (state.phase !== "stale" && hasData)) return;
      void read().then((ok) => {
        if (!ok) retried = true;
      });
    };

    const clearSilence = () => {
      if (silenceTimer) clearTimeout(silenceTimer);
      silenceTimer = null;
    };
    const armSilence = () => {
      clearSilence();
      silenceTimer = setTimeout(() => {
        silenceTimer = null;
        feed({ kind: "silence" });
      }, STALE_AFTER_MS);
    };

    const clock = setInterval(() => feed({ kind: "tick", nowMs: deps.now() }), CLOCK_MS);
    armSilence(); // not joined yet: the channel has this long to join
    deps
      .connect(target, {
        changed: () => {
          if (cancelled) return;
          retried = false;
          clearSilence();
          feed({ kind: "message" });
          void read();
        },
        heard: () => {
          clearSilence();
          heardAlive();
        },
        joined: () => {
          if (cancelled) return;
          joinedOnce = true;
          setChannel("joined");
          retried = false;
          // Every join reads: the first closes the gap since the page loaded, a rejoin the gap since it left. A join is
          // NOT proof of life (Task 4b review fix 1): a server can close every channel right after its join. So it
          // clears no silence and lifts no stale; the next heartbeat reply while joined (`heard`) does both.
          void read(false);
        },
        left: () => {
          if (cancelled) return;
          // A leave before any join (a refused join) is still `none`: Reconnecting needs a channel that was joined.
          if (joinedOnce) setChannel("lost");
          // Silence counts from the FIRST leave since the last proof of life: a join closed again at once never pushes
          // the stale point back.
          if (!silenceTimer) armSilence();
        },
      })
      .then(
        (close) => {
          if (!cancelled) {
            closer = close;
            return;
          }
          try {
            close();
          } catch {
            // Closing a channel nobody waits for is not a failure of anything.
          }
        },
        () => {
          // No channel (not entitled, env missing, socket refused): one read is all the page will have.
          if (!cancelled) void read();
        },
      );

    return () => {
      cancelled = true;
      feedRef.current = null;
      clearInterval(clock);
      clearSilence();
      closer?.();
    };
  }, [fixtureId, host, overlayKey, relaySid, relaySt, titles]);

  // The draw: committed data is the score on screen, so the health hears of it after the render that painted it.
  useEffect(() => {
    if (snap?.drawable) feedRef.current?.({ kind: "drawn" });
  }, [snap]);

  return { data: snap?.data ?? null, receivedAt: snap?.at ?? null, health, channel, titles };
}
