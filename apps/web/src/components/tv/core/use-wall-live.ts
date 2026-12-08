"use client";
// A court wall's live feed (hall TV court screens, Task 6a): the wall view for a code, kept current by push or poll (`use-tv-live.ts`
// says how). A wall listens to every division its courts touch, `division:{id}`, by the competition's division door: one score or
// schedule change anywhere in them is one read of the whole wall.
import type { WallView } from "@/server/tv/court-view";
import type { TvTarget } from "./tv-transport";
import { courtIsLive } from "./use-court-live";
import { useTvLive, type TvLive, type TvLiveDeps, type TvLiveInit } from "./use-tv-live";

export type WallLiveInit = TvLiveInit<WallView>;
export type WallLiveResult = TvLive<WallView>;

/** The channels a wall view listens to: its divisions, in a stable order (so the same set never resubscribes). A wall with no
 *  competition or no divisions placed on its courts has none. */
export function wallTargetOf(view: WallView): TvTarget | null {
  if (view.state === "unavailable" || view.competitionId === "" || view.divisionIds.length === 0) return null;
  return { kind: "divisions", competitionId: view.competitionId, divisionIds: [...view.divisionIds].sort() };
}

/** A match is in play on any court of the wall. */
export const wallIsLive = (view: WallView): boolean => view.courts.some(courtIsLive);

export function useWallLive(
  init: WallLiveInit,
  opts: { code: string; realtime: boolean },
  overrides?: Partial<TvLiveDeps<WallView>>,
): WallLiveResult {
  return useTvLive<WallView>(init, { ...opts, targetOf: wallTargetOf, liveOf: wallIsLive }, overrides);
}
