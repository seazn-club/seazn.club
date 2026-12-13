// A match idle for 24 hours is not live (#240). The 24 hours are decided in SQL, once: `public_fixtures_v.live_stale`
// (V585). This is the app-side reading of that flag.

/** In play, and scored within the last 24 hours. A row with no `live_stale` (a hand-built or older cached fixture)
 *  reads as not stale. */
export function isLiveFixture(f: { status: string; live_stale?: boolean | null }): boolean {
  return f.status === "in_play" && f.live_stale !== true;
}
