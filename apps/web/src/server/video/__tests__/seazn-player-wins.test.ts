import { describe, expect, it } from "vitest";
import { ACTIVE_STATES, TERMINAL_STATES } from "@/server/relay/domain/session";
import { seaznPlayerWins, type SeaznWinsFacts } from "../seazn-player-wins";

const base: SeaznWinsFacts = { hasSeazn: true, latestKind: "seazn", latestState: "completed", hasYoutubeParts: false };
const wins = (o: Partial<SeaznWinsFacts>) => seaznPlayerWins({ ...base, ...o });

describe("seaznPlayerWins: the latest session decides", () => {
  it("EMPTY CASE FIRST: no Seazn session or recording never wins, whatever else is true", () => {
    expect(wins({ hasSeazn: false, latestKind: null, latestState: null })).toBe(false);
    expect(wins({ hasSeazn: false, latestKind: "youtube", latestState: "live", hasYoutubeParts: true })).toBe(false);
  });

  it("a recording with no session at all, and a latest Seazn session in any state, are Seazn", () => {
    expect(wins({ latestKind: null, latestState: null })).toBe(true);
    for (const st of [...ACTIVE_STATES, ...TERMINAL_STATES]) expect(wins({ latestKind: "seazn", latestState: st }), st).toBe(true);
  });

  it("a later YouTube session still in flight takes the page, in every active state", () => {
    expect(ACTIVE_STATES.length, "anti-vacuity").toBeGreaterThan(0);
    for (const st of ACTIVE_STATES) expect(wins({ latestKind: "youtube", latestState: st }), st).toBe(false);
  });

  it("a later YouTube session that ended takes the page only when it left parts", () => {
    expect(TERMINAL_STATES.length, "anti-vacuity").toBeGreaterThan(0);
    for (const st of TERMINAL_STATES) {
      expect(wins({ latestKind: "youtube", latestState: st, hasYoutubeParts: true }), `${st} with parts`).toBe(false);
      expect(wins({ latestKind: "youtube", latestState: st, hasYoutubeParts: false }), `${st} without parts`).toBe(true);
    }
  });
});
