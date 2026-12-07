"use client";
// A court screen's live feed (hall TV court screens, Task 6a): the court view for a code, kept current by push or poll
// (`use-tv-live.ts` says how). A court listens to TWO things (controller ruling R1): the fixture on it NOW, `fixture:{id}`, for the
// score, and the divisions it plays, `division:{id}`, so a reschedule (a match moved onto or off the court, which the fixture
// channel never hears) makes it read again. Either one alone when the court has only that (a court with no match yet still hears its
// divisions; a view that is not showing a court hears nothing and is read on the slow idle poll). It resubscribes when what it
// shows changes.
import type { CourtView } from "@/server/tv/court-view";
import type { TvScoring } from "@/server/tv/view-endpoint";
import type { TvTarget } from "./tv-transport";
import { useTvLive, type TvLive, type TvLiveDeps, type TvLiveInit } from "./use-tv-live";

export type CourtLiveInit = TvLiveInit<CourtView>;
export type CourtLiveResult = TvLive<CourtView>;
export type { TvScoring };

/** What a court view listens to: its fixture and its divisions (see the header), the divisions in a stable order so the same set
 *  never resubscribes. Null for a view with nothing to hear: unavailable, or a court with no match and no division. */
export function courtTargetOf(view: CourtView): TvTarget | null {
  if (view.state === "unavailable") return null;
  const fixtureId = view.match?.fixtureId ?? null;
  const divisionIds = view.competitionId === "" ? [] : [...new Set(view.divisionIds)].sort();
  if (fixtureId !== null && divisionIds.length > 0) return { kind: "court", fixtureId, competitionId: view.competitionId, divisionIds };
  if (fixtureId !== null) return { kind: "fixture", fixtureId };
  if (divisionIds.length > 0) return { kind: "divisions", competitionId: view.competitionId, divisionIds };
  return null;
}

/** A match is in play on this court. */
export const courtIsLive = (view: CourtView): boolean => view.state === "live";

export function useCourtLive(
  init: CourtLiveInit,
  opts: { code: string; realtime: boolean },
  overrides?: Partial<TvLiveDeps<CourtView>>,
): CourtLiveResult {
  return useTvLive<CourtView>(init, { ...opts, targetOf: courtTargetOf, liveOf: courtIsLive }, overrides);
}
