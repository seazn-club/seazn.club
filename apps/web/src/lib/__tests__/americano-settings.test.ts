// W7a Task 6 (RB7-B4, RB7-T1): the session settings as read off a stage's config, pure. The expected values are quoted from the rulebook
// (rulebook-W7-americano-mexicano-ladder.md: B4 "Own average (default) or nothing"; T1 "Play the game out or Timed rounds (minutes)"), never
// imported from the module under test: a change to `AMERICANO_SETTINGS_DEFAULT` must red here, not move with it.
import { describe, expect, it } from "vitest";
import { HttpError } from "@/lib/errors";
import { americanoSettingsOf, refuseTimedUntilPrB } from "@/lib/americano-settings";

// RB7-B4 "Own average (default)"; RB7-T1 "Play the game out" (PR A plays only that, so it is where the round format opens); no minutes.
const RULEBOOK_DEFAULTS = { byeCredit: "average", matchLength: "game_out", roundMinutes: null };

describe("americanoSettingsOf", () => {
  it("RB7-B4 settings open at own average and play the game out", () => {
    // A stage stored before Task 6 has none of the keys (no backfill, Task 0 census), and a stage with no config at all reads the same.
    expect(americanoSettingsOf(null)).toEqual(RULEBOOK_DEFAULTS);
    expect(americanoSettingsOf({})).toEqual(RULEBOOK_DEFAULTS);
    // The other keys of an americano config are not settings: a stored stage reads its defaults beside them.
    expect(americanoSettingsOf({ mode: "mexicano", courtCount: 2, rounds: 5 })).toEqual(RULEBOOK_DEFAULTS);
  });

  it("RB7-B4 a stored choice is read back, key by key; an unreadable value reads as its default", () => {
    expect(americanoSettingsOf({ byeCredit: "none" })).toEqual({ ...RULEBOOK_DEFAULTS, byeCredit: "none" });
    expect(americanoSettingsOf({ roundMinutes: 12 })).toEqual({ ...RULEBOOK_DEFAULTS, roundMinutes: 12 });
    expect(americanoSettingsOf({ matchLength: "timed", roundMinutes: 15 })).toEqual({ byeCredit: "average", matchLength: "timed", roundMinutes: 15 });
    // differential: a value outside the vocabulary is not passed through as if it were a setting
    expect(americanoSettingsOf({ byeCredit: "half", matchLength: "sudden", roundMinutes: "10" })).toEqual(RULEBOOK_DEFAULTS);
    expect(americanoSettingsOf({ roundMinutes: 7.5 })).toEqual(RULEBOOK_DEFAULTS);
  });
});

describe("refuseTimedUntilPrB", () => {
  it("RB7-T1 timed rounds are refused by name until app PR B; game out and an absent key pass", () => {
    let thrown: unknown;
    try {
      refuseTimedUntilPrB({ matchLength: "timed", roundMinutes: 12 });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(HttpError);
    expect(thrown).toMatchObject({ status: 422, code: "AMERICANO_TIMED_NOT_YET" });
    expect(() => refuseTimedUntilPrB({ matchLength: "game_out" })).not.toThrow();
    expect(() => refuseTimedUntilPrB({})).not.toThrow();
    // minutes alone ask for nothing timed (the round format stays game out)
    expect(() => refuseTimedUntilPrB({ roundMinutes: 12 })).not.toThrow();
  });
});
