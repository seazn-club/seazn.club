// Hall TV court screens, plan Task 6a (fix round): what "stale" and "offline" mean for a screen whose proof of life is a read every
// `cadence` ms. Expected values are worked from the rule written on `healthThresholds` (the plain 20 s / 60 s, widened to two and
// three reads where the cadence is slower than that), with the numbers spelled out here.
import { describe, expect, it } from "vitest";
import { OFFLINE_AFTER_MS, STALE_AFTER_MS, healthThresholds } from "../tv-health";

describe("healthThresholds", () => {
  it("premise: the overlay's stale rule is 20 s and the offline rule three of those", () => {
    expect(STALE_AFTER_MS).toBe(20_000);
    expect(OFFLINE_AFTER_MS).toBe(60_000);
  });

  it("a push screen (no cadence) and a 10 s poll keep the plain thresholds: 20 s and 60 s", () => {
    expect(healthThresholds(null)).toEqual({ staleMs: 20_000, offlineMs: 60_000 });
    expect(healthThresholds(10_000), "two 10 s reads is exactly the stale rule; three is below the offline one").toEqual({ staleMs: 20_000, offlineMs: 60_000 });
  });

  it("a once-a-minute screen (the idle cadence) is stale after two missed reads (120 s) and offline after three (180 s)", () => {
    expect(healthThresholds(60_000)).toEqual({ staleMs: 120_000, offlineMs: 180_000 });
  });

  it("the thresholds only ever widen with the cadence: a table over cadences, each pair checked, never below the plain rule", () => {
    const table: [number, { staleMs: number; offlineMs: number }][] = [
      [5_000, { staleMs: 20_000, offlineMs: 60_000 }],
      [10_000, { staleMs: 20_000, offlineMs: 60_000 }],
      [20_000, { staleMs: 40_000, offlineMs: 60_000 }],
      [30_000, { staleMs: 60_000, offlineMs: 90_000 }],
      [60_000, { staleMs: 120_000, offlineMs: 180_000 }],
      [300_000, { staleMs: 600_000, offlineMs: 900_000 }],
    ];
    for (const [cadence, want] of table) expect(healthThresholds(cadence), `${cadence} ms`).toEqual(want);
    expect(table.length, "anti-vacuity: every row was checked").toBe(6);
  });
});
