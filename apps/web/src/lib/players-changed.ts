// W7a app PR B, fix round 4 (item 7): a scoring screen left open while its match gets other players (an americano drawn again, a bracket seat corrected)
// still shows the old ones. Every screen says which two entrants it shows (`sides` on POST /fixtures/{id}/events), and the scoring door refuses a match
// that no longer has them, home and away in order: a generic score names a side and no entrant, so the same two the other way round is as wrong.

/** 409: the match no longer has the two entrants the sender shows. Nothing was written. Also a device link's answer for the match a redraw moved it off. */
export const FIXTURE_PLAYERS_CHANGED = "FIXTURE_PLAYERS_CHANGED";
export const FIXTURE_PLAYERS_CHANGED_EN = "The players in this match have changed. Nothing was recorded: load the match again, check the names, then enter it again.";

/** The two entrants a scoring screen shows. */
export interface ShownSides {
  home: string;
  away: string;
}

/** What a refused entry was to the scorer. `lost`: a score, which has to be entered again. `unsaved`: something else they did, which was not saved. */
export interface RefusedEntry {
  lost: boolean;
  unsaved?: boolean;
}

/** A Start is simply pressed again. An undo, a ruling on the match (every other `core.` event) or a toss is no score. */
export function refusedEntry(type: string): RefusedEntry {
  if (type === "core.start") return { lost: false };
  if (type.startsWith("core.") || type.endsWith(".toss")) return { lost: false, unsaved: true };
  return { lost: true };
}

/** Do the entrants a screen shows still stand in `now`, in the same seats? A seat the screen has no entrant for (a bracket seat not filled) counts. */
export function sidesMoved(shown: { home: string | null; away: string | null }, now: { home: string | null; away: string | null }): boolean {
  return shown.home !== now.home || shown.away !== now.away;
}

/** Does a re-read of `GET /fixtures/{id}/state` name other entrants than the ones a screen shows? An answer without them (an older server, during a
 *  deploy) says nothing. */
export function rereadMoved(
  shown: { home: string | null; away: string | null },
  state: { home_entrant_id?: string | null; away_entrant_id?: string | null },
): boolean {
  if (state.home_entrant_id === undefined || state.away_entrant_id === undefined) return false;
  return sidesMoved(shown, { home: state.home_entrant_id, away: state.away_entrant_id });
}
