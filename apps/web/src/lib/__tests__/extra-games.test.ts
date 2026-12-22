// The extra games of an online knockout (spec docs/superpowers/specs/2026-12-22-online-knockout-tiebreak-games-design.md, "Which games"):
// the setting a stage stores, the clock of each game, and the two time limits. The figures below are the owner's words from the spec,
// "Two games: 5+3, then 3+2" / "One game: 3+2" / "None: I decide" / five minutes, in seconds.
import { describe, expect, it } from "vitest";
import { findTimeControl } from "@/server/external-play/time-controls";
import {
  EXTRA_GAME_CREATE_GIVE_UP_MS,
  EXTRA_GAME_READY_MS,
  EXTRA_GAMES_SETTINGS,
  extraGameClock,
  extraGameClocks,
  extraGamesOf,
} from "../extra-games";

const FIVE_THREE = { limit: 300, increment: 3 };
const THREE_TWO = { limit: 180, increment: 2 };

describe("extra games after a draw", () => {
  it("each setting plays the games the owner named, in that order", () => {
    expect(extraGameClocks("two")).toEqual([FIVE_THREE, THREE_TWO]);
    expect(extraGameClocks("one")).toEqual([THREE_TWO]);
    expect(extraGameClocks("none")).toEqual([]);
    expect(extraGameClocks(null), "a stage without the setting plays none").toEqual([]);
  });

  it("game 2 is the first extra game: the main game and a game past the last have no extra clock", () => {
    expect(extraGameClock("two", 1), "the main game").toBeNull();
    expect(extraGameClock("two", 2)).toEqual(FIVE_THREE);
    expect(extraGameClock("two", 3)).toEqual(THREE_TWO);
    expect(extraGameClock("two", 4), "past the last").toBeNull();
    expect(extraGameClock("one", 2)).toEqual(THREE_TWO);
    expect(extraGameClock("one", 3)).toBeNull();
    expect(extraGameClock("none", 2)).toBeNull();
    expect(extraGameClock(null, 2)).toBeNull();
  });

  it("every extra clock is one Lichess play already accepts", () => {
    let checked = 0;
    for (const setting of EXTRA_GAMES_SETTINGS) {
      for (const c of extraGameClocks(setting)) {
        expect(findTimeControl({ base: c.limit, increment: c.increment }), `${setting} ${c.limit}+${c.increment}`).toBeDefined();
        checked += 1;
      }
    }
    expect(checked, "two games, one game, no games").toBe(3);
  });

  it("reads the setting from a stage's config; a stage without the key, or with a word that is no setting, has none", () => {
    let checked = 0;
    for (const setting of ["two", "one", "none"] as const) {
      expect(extraGamesOf({ thirdPlace: true, extraGames: setting })).toBe(setting);
      checked += 1;
    }
    expect(checked, "every setting").toBe(EXTRA_GAMES_SETTINGS.length);
    for (const config of [{}, null, undefined, "two", { extraGames: null }, { extraGames: "three" }]) {
      expect(extraGamesOf(config), JSON.stringify(config)).toBeNull();
    }
  });

  it("five minutes to press ready, and five more for the game to be made", () => {
    expect(EXTRA_GAME_READY_MS).toBe(300_000);
    expect(EXTRA_GAME_CREATE_GIVE_UP_MS).toBe(300_000);
  });
});
