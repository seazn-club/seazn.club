// The overlay page's health, as the Android phone reads it from `document.title` (Stage A web plan, Task 4). Pure: every
// rule is here and the hook (`use-overlay-live.ts`) only feeds it events and writes the title it returns.
//
// THE TITLES ARE THE PHONE'S CONTRACT; the phone parses these exact strings:
//   seazn-overlay:ready      the first score is drawn
//   seazn-overlay:alive:<n>  n from 1, one more every ALIVE_EVERY_MS while healthy
//   seazn-overlay:stale      nothing heard for STALE_AFTER_MS (or the adapter reported the silence)
//   seazn-overlay:fresh      the next draw after a rejoin
// Sport-free and layout-free on purpose: the per-sport overlay builds on this unchanged.

export type HealthEvent =
  | { kind: "drawn" } // a read was applied and the score drawn
  | { kind: "message" } // a realtime message or heartbeat reply arrived
  | { kind: "tick"; nowMs: number } // the health clock (a clock, never a read)
  | { kind: "silence" } // the adapter's own silence timeout fired (channel not joined, nothing heard)
  | { kind: "rejoined" }; // the realtime channel joined again

export type HealthState = {
  phase: "loading" | "ready" | "stale";
  alive: number;
  lastHeardMs: number;
  /** Events carry no clock, so a message or rejoin only flags itself here; the next tick stamps `lastHeardMs`. */
  heardPending: boolean;
  /** When the last alive beat (or the start) was; the next beat is due `ALIVE_EVERY_MS` after it. */
  aliveAtMs: number;
};

export const STALE_AFTER_MS = 20_000;
export const ALIVE_EVERY_MS = 10_000;

const TITLE = {
  ready: "seazn-overlay:ready",
  stale: "seazn-overlay:stale",
  fresh: "seazn-overlay:fresh",
  alive: (n: number) => `seazn-overlay:alive:${n}`,
} as const;

export function initialHealth(nowMs: number): HealthState {
  return { phase: "loading", alive: 0, lastHeardMs: nowMs, heardPending: false, aliveAtMs: nowMs };
}

type Out = { state: HealthState; title: string | null };

export function nextHealth(s: HealthState, e: HealthEvent): Out {
  switch (e.kind) {
    case "message":
    case "rejoined":
      return { state: { ...s, heardPending: true }, title: null };
    case "drawn":
      if (s.phase === "loading") return { state: { ...s, phase: "ready", heardPending: true }, title: TITLE.ready };
      if (s.phase === "stale") return { state: { ...s, phase: "ready", heardPending: true }, title: TITLE.fresh };
      return { state: s, title: null };
    case "silence":
      return s.phase === "ready" ? { state: { ...s, phase: "stale" }, title: TITLE.stale } : { state: s, title: null };
    case "tick":
      return onTick(s, e.nowMs);
  }
}

function onTick(before: HealthState, nowMs: number): Out {
  const s = before.heardPending ? { ...before, heardPending: false, lastHeardMs: nowMs } : before;
  if (s.phase !== "ready") return { state: s, title: null };
  if (nowMs - s.lastHeardMs >= STALE_AFTER_MS) return { state: { ...s, phase: "stale" }, title: TITLE.stale };
  if (nowMs - s.aliveAtMs >= ALIVE_EVERY_MS) {
    const alive = s.alive + 1;
    return { state: { ...s, alive, aliveAtMs: nowMs }, title: TITLE.alive(alive) };
  }
  return { state: s, title: null };
}
