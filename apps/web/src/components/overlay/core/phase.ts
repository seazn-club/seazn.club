// The overlay's phase on EVERY host (per-sport overlay T2, spec §6.3a, R13). Pure.
//
// The compositor's phase is its programme phase, as before (`use-programme-phase.ts`). Every other host — the phone,
// OBS, a YoloBox (`browser`) — derives one from what the page itself knows: the fixture's slate, the live module's
// health and its channel.
//
//   starting      fixture not yet live (scheduled / warming)
//   live          fixture live
//   reconnecting  live module health `stale` while the fixture is live — and only on a channel that JOINED (C4: a page
//                 that never joined realtime shows the score, never Reconnecting)
//   final         fixture ended, after the Result slate's hold: `RESULT_TO_FINAL_MS` (R17, owner "60s ok")
//
// The hold: mounting on an ended fixture counts as held (the Result was decided before this page existed); leaving
// `ended` — the undo of the winning ball (R40) — resets it, so a re-decide holds a full `RESULT_TO_FINAL_MS` again.
import type { ProgrammePhaseWire } from "@/lib/relay-phase";
import type { HealthState } from "../live/overlay-health";
import type { OverlayChannelState } from "../live/use-overlay-live";
import type { OverlayHost } from "../live/overlay-live-transport";
import type { SlateState } from "../overlay-slate";
import type { SceneDecision } from "../overlay-scene";

/** Which feed a Reconnecting card says dropped (Step 8b; R28 as amended by R63): the phone and a browser host keep their
 *  video and lose the SCORE; the compositor loses the camera or the stream. */
export type ReconnectingFeed = "camera" | "score";
export function reconnectingFeedFor(host: OverlayHost): ReconnectingFeed {
  return host === "compositor" ? "camera" : "score";
}

/**
 * G10 F2 (capture finding 2): on a host whose VIDEO is live and whose SCORE is stale (`reconnectingFeed` "score": the phone, a
 * browser source) the Reconnecting scene draws no centred match card — it would cover the play — and the core marks the score
 * stale instead (`stale`), beside the panel the design keeps drawing. Only the Reconnecting CARD is dropped: a decided match's
 * Result card, every other scene and the compositor's card ("camera", where the camera is what is lost) pass through unchanged,
 * and the scene (its see-through backdrop, its carousel, `data-scene`) stays as `sceneFor` decided it.
 */
export function staleScoreDecision(decision: SceneDecision, feed: ReconnectingFeed): { decision: SceneDecision; stale: boolean } {
  if (feed === "score" && decision.card === "reconnecting") return { decision: { ...decision, card: null }, stale: true };
  return { decision, stale: false };
}

/** A scene's backdrop (Step 8; R20, owner 2026-11-29): the compositor lost its camera, so its scenes keep the opaque
 *  night plate; the phone and a browser host keep their video, so their scenes paint no fill and the camera shows. */
export type SceneBackdrop = "solid" | "see-through";
export function sceneBackdropFor(host: OverlayHost): SceneBackdrop {
  return host === "compositor" ? "solid" : "see-through";
}

/** How long the Result slate holds before a non-compositor host shows Final (R17). */
export const RESULT_TO_FINAL_MS = 60_000;

export interface OverlayPhaseInput {
  host: OverlayHost;
  /** The compositor's programme phase (null with none). Read on the compositor host only. */
  programmePhase: ProgrammePhaseWire | null;
  slate: SlateState;
  health: HealthState["phase"];
  channel: OverlayChannelState;
  /** How long the fixture has been `ended` on this page (`endedForMs`), null when it is not ended. */
  endedForMs: number | null;
}

export function overlayPhaseFor(i: OverlayPhaseInput): ProgrammePhaseWire | null {
  if (i.host === "compositor") return i.programmePhase;
  switch (i.slate) {
    case "warming":
      return "waiting";
    case "live":
      return i.health === "stale" && i.channel !== "none" ? "reconnecting" : "live";
    case "ended":
      // A hold the core has not started yet (`endedForMs` null while ended) is not yet held.
      return i.endedForMs !== null && i.endedForMs >= RESULT_TO_FINAL_MS ? "final" : "live";
  }
}

/** When the fixture's `ended` began on this page, on each slate the core sees: null off `ended` (the reset, M12),
 *  `-Infinity` when the page MOUNTED on an ended fixture (held at once), else the first moment it was seen ended. */
export function nextEndedSince(prev: number | null, slate: SlateState, nowMs: number, mounting: boolean): number | null {
  if (slate !== "ended") return null;
  if (prev !== null) return prev;
  return mounting ? -Infinity : nowMs;
}

/** `endedForMs` for `overlayPhaseFor`, from `nextEndedSince`'s answer. */
export function endedForMsOf(endedSince: number | null, nowMs: number): number | null {
  return endedSince === null ? null : nowMs - endedSince;
}
