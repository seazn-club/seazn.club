"use client";
// The overlay's sport-free live module for `host=phone` (Stage A web plan, Task 4; owner: "don't use x seconds polling").
// The per-sport overlay builds on this unchanged: it hands back the data and the health, and knows no sport or layout.
//
//   one realtime subscription  -> a `state_changed` message makes ONE read; a heartbeat reply only proves life
//   one read on mount           -> and one after each reconnect (a rejoin), never on a timer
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
  opts: { fixtureId: string; overlayKey: string; host: "phone" },
  overrides: Partial<OverlayLiveDeps> = NO_OVERRIDES,
): { data: OverlayLiveData | null; health: HealthState["phase"] } {
  const { fixtureId, overlayKey } = opts;
  // A new object per read, so every applied read is a draw even when two reads carry equal data.
  const [snap, setSnap] = useState<{ data: OverlayLiveData } | null>(null);
  const [health, setHealth] = useState<HealthState["phase"]>("loading");
  const feedRef = useRef<((e: HealthEvent) => void) | null>(null);

  useEffect(() => {
    const deps = { ...BROWSER_DEPS, ...overrides };
    const target = { fixtureId, overlayKey };
    let cancelled = false;
    let reading = false;
    let again = false;
    let hasLeft = false;
    let closer: (() => void) | null = null;
    let silenceTimer: ReturnType<typeof setTimeout> | null = null;
    let state: HealthState = initialHealth(deps.now());

    const feed = (e: HealthEvent) => {
      const out = nextHealth(state, e);
      state = out.state;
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
      try {
        const data = await deps.read(target);
        if (!cancelled) setSnap({ data });
      } catch {
        // No timed retry (owner): the next change or rejoin reads again.
      } finally {
        reading = false;
      }
      if (again && !cancelled) {
        again = false;
        void read();
      }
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
    void read();
    deps
      .connect(target, {
        changed: () => {
          clearSilence();
          feed({ kind: "message" });
          void read();
        },
        heard: () => {
          clearSilence();
          feed({ kind: "message" });
        },
        joined: () => {
          clearSilence();
          feed({ kind: "rejoined" });
          if (hasLeft) void read(); // one read after a reconnect; the first join is not one
          hasLeft = false;
        },
        left: () => {
          hasLeft = true;
          armSilence();
        },
      })
      .then((close) => {
        if (cancelled) close();
        else closer = close;
      })
      .catch(() => {
        // No channel (not entitled, env missing, socket refused): the one read stands, the silence timer says the rest.
      });

    return () => {
      cancelled = true;
      feedRef.current = null;
      clearInterval(clock);
      clearSilence();
      closer?.();
    };
  }, [fixtureId, overlayKey, overrides]);

  // The draw: committed data is the score on screen, so the health hears of it after the render that painted it.
  useEffect(() => {
    if (snap) feedRef.current?.({ kind: "drawn" });
  }, [snap]);

  return { data: snap?.data ?? null, health };
}
