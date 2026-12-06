// W7a Task 6 (RB7-B4, RB7-T1): the session settings as read off a stage's config, pure. The expected values are quoted from the rulebook
// (rulebook-W7-americano-mexicano-ladder.md: B4 "Own average (default) or nothing"; T1 "Play the game out or Timed rounds (minutes)"), never
// imported from the module under test: a change to `AMERICANO_SETTINGS_DEFAULT` must red here, not move with it.
import { describe, expect, it } from "vitest";
import { HttpError } from "@/lib/errors";
import { americanoSettingsOf, refuseTimedWithoutMinutes } from "@/lib/americano-settings";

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

describe("refuseTimedWithoutMinutes", () => {
  // R24 pick 3 (owner, binding): the round-minutes control sends 10, 12, 15 or 20, or Other 5-120 - typed here from the pick, not imported.
  const CHIPS = [10, 12, 15, 20];
  const OTHER = { min: 5, max: 120 };

  it("RB7-T1 timed rounds with a round length the controls send are accepted; without one they are refused by name", () => {
    let accepted = 0;
    for (const roundMinutes of [...CHIPS, OTHER.min, OTHER.max, 60]) {
      expect(() => refuseTimedWithoutMinutes({ matchLength: "timed", roundMinutes }), `${roundMinutes}`).not.toThrow();
      accepted++;
    }
    expect(accepted, "the four chips, Other's two ends and a middle value").toBe(7);
    let refused = 0;
    for (const roundMinutes of [undefined, null, OTHER.min - 1, OTHER.max + 1, 7.5, "12", 0, -12]) {
      let thrown: unknown;
      try {
        refuseTimedWithoutMinutes({ matchLength: "timed", roundMinutes });
      } catch (e) {
        thrown = e;
      }
      expect(thrown, `${String(roundMinutes)}`).toBeInstanceOf(HttpError);
      expect(thrown, `${String(roundMinutes)}`).toMatchObject({ status: 422, code: "AMERICANO_ROUND_MINUTES_REQUIRED", extra: OTHER });
      refused++;
    }
    expect(refused).toBe(8);
    // Game out asks for no length, whatever minutes it holds (they are read only when timed); an absent key is game out.
    expect(() => refuseTimedWithoutMinutes({ matchLength: "game_out" })).not.toThrow();
    expect(() => refuseTimedWithoutMinutes({ matchLength: "game_out", roundMinutes: 3 })).not.toThrow();
    expect(() => refuseTimedWithoutMinutes({})).not.toThrow();
    expect(() => refuseTimedWithoutMinutes({ roundMinutes: 12 })).not.toThrow();
  });
});
