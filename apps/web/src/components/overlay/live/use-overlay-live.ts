"use client";
// The overlay's sport-free live module for `host=phone` (Stage A web plan, Task 4; owner: "don't use x seconds polling").
// The per-sport overlay builds on this unchanged: it hands back the data and the health, and knows no sport or layout.
//
//   one realtime subscription  -> a `state_changed` message makes ONE read; a heartbeat reply only proves life
//   one read on every join      -> the first join and each rejoin: a score that moved while the token and socket were
//                                  being set up is read on join. Never on a timer.
//   recovery                    -> once stale (or before the first read has landed), the first proof the socket is alive
//                                  (a heartbeat reply or any message) makes ONE read: a response to a live socket, never a
//                                  timer. `fresh` is emitted only when such a read, or a rejoin's, succeeds.
//   one 1 s clock               -> the health clock (`nextHealth`'s ticks), a clock and never a read
//   document.title              -> every non-null title `nextHealth` returns: the Android phone's only channel
//
// Every rule lives in `overlay-health.ts`; this hook is the adapter. Its I/O edges are ACCEPTED, not created
// (`OverlayLiveDeps`), so a test hands it a fake channel and a fake read.
import { useEffect, useRef, useState } from "react";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { initialHealth, nextHealth, STALE_AFTER_MS, type HealthEvent, type HealthState } from "./overlay-health";
import { connectOverlayChannel, readOverlayAsPhone, type ConnectOverlayChannel, type ReadOverlay } from "./overlay-live-transport";

export type OverlayLiveDeps = {
  read: ReadOverlay;
  connect: ConnectOverlayChannel;
  setTitle: (title: string) => void;
  now: () => number;
};

const BROWSER_DEPS: OverlayLiveDeps = {
  read: readOverlayAsPhone,
  connect: connectOverlayChannel,
  setTitle: (title) => {
    document.title = title;
  },
  now: () => Date.now(),
};
const NO_OVERRIDES: Partial<OverlayLiveDeps> = {};

/** The health clock's period: it advances `nextHealth`, it never reads. */
const CLOCK_MS = 1_000;

export function useOverlayLive(
  // `host` names the door this module serves; "phone" is the only one today and nothing branches on it.
  opts: { fixtureId: string; overlayKey: string; host: "phone" },
  overrides: Partial<OverlayLiveDeps> = NO_OVERRIDES,
): { data: OverlayLiveData | null; health: HealthState["phase"] } {
  const { fixtureId, overlayKey } = opts;
  // A new object per read, so every applied read is a draw even when two reads carry equal data. `drawable` is false
  // for a read that began before the latest stale: its answer is shown but proves nothing about recovery.
  const [snap, setSnap] = useState<{ data: OverlayLiveData; drawable: boolean } | null>(null);
  const [health, setHealth] = useState<HealthState["phase"]>("loading");
  const feedRef = useRef<((e: HealthEvent) => void) | null>(null);
  // Read through a ref, so an inline overrides object never resubscribes the channel.
  const overridesRef = useRef(overrides);
  useEffect(() => {
    overridesRef.current = overrides;
  });

  useEffect(() => {
    const deps = { ...BROWSER_DEPS, ...overridesRef.current };
    const target = { fixtureId, overlayKey };
    let cancelled = false;
    let reading = false;
    let again = false;
    let hasData = false;
    let staleEpoch = 0; // how many times the page has gone stale; a read that spans a change of it is not a recovery
    let closer: (() => void) | null = null;
    let silenceTimer: ReturnType<typeof setTimeout> | null = null;
    let state: HealthState = initialHealth(deps.now());

    const feed = (e: HealthEvent) => {
      const was = state.phase;
      const out = nextHealth(state, e);
      state = out.state;
      if (was !== "stale" && state.phase === "stale") staleEpoch += 1;
      if (out.title !== null) deps.setTitle(out.title);
      setHealth(state.phase);
    };
    feedRef.current = feed;

    // One read at a time; a change that lands while one is in flight asks for exactly one more after it.
    const read = async () => {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      const epochAtStart = staleEpoch;
      try {
        const data = await deps.read(target);
        if (!cancelled) {
          hasData = true;
          setSnap({ data, drawable: epochAtStart === staleEpoch });
        }
      } catch {
        // No timed retry (owner): the next message, heartbeat reply or join reads again.
      } finally {
        reading = false;
      }
      if (again && !cancelled) {
        again = false;
        void read();
      }
    };

    // The page needs a read it does not have: stale, or nothing drawn yet. Only a live socket's word starts it.
    const heardAlive = () => {
      feed({ kind: "message" });
      if (!reading && (state.phase === "stale" || !hasData)) void read();
    };

    const clearSilence = () => {
      if (silenceTimer) clearTimeout(silenceTimer);
      silenceTimer = null;
    };
    const armSilence = () => {
      clearSilence();
      silenceTimer = setTimeout(() => feed({ kind: "silence" }), STALE_AFTER_MS);
    };

    const clock = setInterval(() => feed({ kind: "tick", nowMs: deps.now() }), CLOCK_MS);
    armSilence(); // not joined yet: the channel has this long to join
    deps
      .connect(target, {
        changed: () => {
          clearSilence();
          feed({ kind: "message" });
          void read();
        },
        heard: () => {
          clearSilence();
          heardAlive();
        },
        joined: () => {
          clearSilence();
          feed({ kind: "rejoined" });
          void read(); // every join reads: the first closes the gap since the page loaded, a rejoin the gap since it left
        },
        left: armSilence,
      })
      .then((close) => {
        if (cancelled) close();
        else closer = close;
      })
      .catch(() => {
        // No channel (not entitled, env missing, socket refused): one read is all the page will have.
        void read();
      });

    return () => {
      cancelled = true;
      feedRef.current = null;
      clearInterval(clock);
      clearSilence();
      closer?.();
    };
  }, [fixtureId, overlayKey]);

  // The draw: committed data is the score on screen, so the health hears of it after the render that painted it.
  useEffect(() => {
    if (snap?.drawable) feedRef.current?.({ kind: "drawn" });
  }, [snap]);

  return { data: snap?.data ?? null, health };
}
