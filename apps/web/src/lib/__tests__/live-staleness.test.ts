// The app-side half of the stale-live rule (plan 2026-12-13 P1 G1, #240): the SQL half is `public_fixtures_v.live_stale`
// (V585), pinned against real Postgres in server/public-site/__tests__/live-stale.test.ts.
import { describe, expect, it } from "vitest";
import { isLiveFixture } from "../live-staleness";

describe("isLiveFixture", () => {
  it("is live only when in play and not stale", () => {
    expect(isLiveFixture({ status: "in_play" })).toBe(true);
    expect(isLiveFixture({ status: "in_play", live_stale: false })).toBe(true);
    expect(isLiveFixture({ status: "in_play", live_stale: true })).toBe(false);
    expect(isLiveFixture({ status: "scheduled", live_stale: false })).toBe(false);
  });

  it("reads a missing flag (a row or cached document without the column) as not stale", () => {
    expect(isLiveFixture({ status: "in_play", live_stale: null })).toBe(true);
    expect(isLiveFixture({ status: "in_play", live_stale: undefined })).toBe(true);
  });

  it("is never live for a match that is not in play, stale flag or not", () => {
    const statuses = ["scheduled", "needs_decision", "decided", "finalized", "forfeited", "abandoned", "cancelled", ""];
    let checked = 0;
    for (const status of statuses) {
      for (const live_stale of [true, false, undefined]) {
        expect(isLiveFixture({ status, live_stale }), `${status}/${String(live_stale)}`).toBe(false);
        checked += 1;
      }
    }
    expect(checked).toBe(statuses.length * 3);
  });
});
