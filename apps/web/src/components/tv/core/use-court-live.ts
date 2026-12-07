"use client";
// A court screen's live feed (hall TV court screens, Task 6a): the court view for a code, kept current by push or poll
// (`use-tv-live.ts` says how). A court listens to the fixture on it NOW, `fixture:{id}`, and resubscribes when that changes; a court
// with no match has no channel to hear.
import type { CourtView } from "@/server/tv/court-view";
import type { TvScoring } from "@/server/tv/view-endpoint";
import type { TvTarget } from "./tv-transport";
import { useTvLive, type TvLive, type TvLiveDeps, type TvLiveInit } from "./use-tv-live";

export type CourtLiveInit = TvLiveInit<CourtView>;
export type CourtLiveResult = TvLive<CourtView>;
export type { TvScoring };

/** The one channel a court view listens to: the fixture it shows. A view that shows none (idle, standings, unavailable) has none. */
export function courtTargetOf(view: CourtView): TvTarget | null {
  return view.state !== "unavailable" && view.match !== null ? { kind: "fixture", fixtureId: view.match.fixtureId } : null;
}

export function useCourtLive(
  init: CourtLiveInit,
  opts: { code: string; realtime: boolean },
  overrides?: Partial<TvLiveDeps<CourtView>>,
): CourtLiveResult {
  return useTvLive<CourtView>(init, { ...opts, targetOf: courtTargetOf }, overrides);
}
