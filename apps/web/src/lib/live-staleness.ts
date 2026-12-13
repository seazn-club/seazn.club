// A match idle for 24 hours is not live (#240). The 24 hours are decided in SQL, once: `public_fixtures_v.live_stale`
// (V585). This is the app-side reading of that flag.

/** In play, and scored within the last 24 hours. A row with no `live_stale` (a hand-built or older cached fixture)
 *  reads as not stale. */
export function isLiveFixture(f: { status: string; live_stale?: boolean | null }): boolean {
  return f.status === "in_play" && f.live_stale !== true;
}

/** Still `in_play` on the row, but idle for 24 hours: filed under Results and read as "Not finished", never as live. */
export function isStaleFixture(f: { status: string; live_stale?: boolean | null }): boolean {
  return f.status === "in_play" && f.live_stale === true;
}

/** The public dictionary key a stale match reads by. */
export const NOT_FINISHED_KEY = "matchCentre.status.not_finished";

/** A hub document's stale match: filed under `completed` and marked only by its status line. It can still be scored again,
 *  so nothing may treat it as finished. */
export function isNotFinished(m: { header: { statusLine: { key: string } | null } }): boolean {
  return m.header.statusLine?.key === NOT_FINISHED_KEY;
}
