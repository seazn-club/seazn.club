// Where a division is played, read from its own config. A wrong answer is worse than none, so a sport that cannot be played
// online has no mode at all - even with a stray onlinePlay in its config. One sport by nature: only chess has a mode.
import { describe, expect, it } from "vitest";
import { playModeOf } from "../play-mode";

describe("playModeOf", () => {
  it("chess set to Lichess is online", () => {
    expect(playModeOf({ sport_key: "boardgame", config: { onlinePlay: "lichess" } })).toBe("online");
  });

  it("chess with the setting absent is over the board", () => {
    expect(playModeOf({ sport_key: "boardgame", config: {} })).toBe("over_the_board");
  });

  it("chess whose config was not read has no mode: not known is never over the board", () => {
    expect(playModeOf({ sport_key: "boardgame", config: null })).toBeNull();
    expect(playModeOf({ sport_key: "boardgame", config: undefined })).toBeNull();
  });

  it("another sport has no mode, whatever its config holds", () => {
    expect(playModeOf({ sport_key: "football", config: { onlinePlay: "lichess" } })).toBeNull();
    expect(playModeOf({ sport_key: "football", config: {} })).toBeNull();
  });
});
