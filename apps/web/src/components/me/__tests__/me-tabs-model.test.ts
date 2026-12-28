// The rules behind /me's tabs and header (player home redesign, spec 2026-12-22 Part 1), apart from any markup: which tabs
// an account has, which one opens, and what the header counts. Sport-free: no rule here reads a sport.
import { describe, expect, it } from "vitest";
import { defaultMeTab, isPlayerRecord, ME_TABS, meCounts, meTabsFor, pickMeTab } from "../me-tabs-model";

type Person = Parameters<typeof meCounts>[0][number];
const person = (over: Partial<Person>): Person => ({ org_id: "org-a", lane: "player", hasPhotoFeature: true, ...over });
const officialRecord = (org_id: string) => person({ org_id, lane: "official", hasPhotoFeature: false });

describe("/me tabs: which ones an account has", () => {
  const tabs = (isOfficial: boolean, onLadder: boolean) => meTabsFor({ isOfficial, onLadder });
  it("Matches, Stats, Teams and Settings for everyone; Officiating, last, only for an official; Ladders only for someone on one", () => {
    expect(tabs(false, false)).toEqual(["matches", "stats", "teams", "settings"]);
    expect(tabs(true, false)).toEqual(["matches", "stats", "teams", "settings", "officiating"]);
    expect(tabs(false, true)).toEqual(["matches", "ladders", "stats", "teams", "settings"]);
    expect(tabs(true, true)).toEqual([...ME_TABS]);
  });
});

describe("/me tabs: a player record is told apart from an official one", () => {
  it("a player-lane record is a player's, rostered or not; an official-lane one only once it is on a roster; a coach's never", () => {
    const rows: [Partial<Person>, boolean][] = [
      [{ lane: "player", hasPhotoFeature: true }, true],
      [{ lane: "player", hasPhotoFeature: false }, true], // claimed, on no team yet
      [{ lane: "official", hasPhotoFeature: false }, false],
      [{ lane: "official", hasPhotoFeature: true }, true], // V348: a record that is both is a player's
      [{ lane: "coach", hasPhotoFeature: true }, false],
      [{ lane: "staff", hasPhotoFeature: true }, false],
    ];
    for (const [over, want] of rows) expect(isPlayerRecord(person(over)), JSON.stringify(over)).toBe(want);
    expect(rows.length).toBe(6);
  });
});

describe("/me tabs: the one that opens with nothing in the address", () => {
  it("the empty case first: an account with no record at all opens on Matches", () => {
    expect(defaultMeTab(false, [], 0)).toBe("matches");
  });
  it("an official with no PLAYER record opens on Officiating, though the official record itself is listed", () => {
    expect(defaultMeTab(true, [officialRecord("org-a")], 0)).toBe("officiating");
    expect(defaultMeTab(true, [officialRecord("org-a"), officialRecord("org-a")], 0), "twice on one club's roster").toBe("officiating");
  });
  it("an official who also plays opens on Matches, whichever record is listed first", () => {
    expect(defaultMeTab(true, [officialRecord("org-a"), person({})], 0)).toBe("matches");
    expect(defaultMeTab(true, [person({}), officialRecord("org-a")], 0)).toBe("matches");
  });
  it("something waiting on a ladder opens Ladders, for an official too", () => {
    expect(defaultMeTab(false, [person({})], 1)).toBe("ladders");
    expect(defaultMeTab(true, [officialRecord("org-a")], 2)).toBe("ladders");
  });
  it("a player who is no official opens on Matches", () => {
    expect(defaultMeTab(false, [person({})], 0)).toBe("matches");
  });
});

describe("/me tabs: what the address opens", () => {
  const player = meTabsFor({ isOfficial: false, onLadder: false });
  const official = meTabsFor({ isOfficial: true, onLadder: true });
  const pick = (over: Partial<Parameters<typeof pickMeTab>[0]>) =>
    pickMeTab({ tab: null, lichess: null, hash: "", available: player, fallback: "matches", ...over });

  it("each tab by its own name", () => {
    let checked = 0;
    for (const tab of ME_TABS) {
      expect(pick({ tab, available: official, fallback: tab === "matches" ? "officiating" : "matches" })).toBe(tab);
      checked++;
    }
    expect(checked).toBe(6);
  });

  it("no name, an unknown one, an empty one and one this account does not have all fall back", () => {
    for (const tab of [null, "", "profile", "Matches", "toString", "officiating"]) {
      expect(pick({ tab }), String(tab)).toBe("matches");
    }
    expect(pick({ tab: "nope", available: official, fallback: "officiating" })).toBe("officiating");
  });

  it("a Lichess return opens Settings, for each outcome the flow reports; any other value is no return", () => {
    for (const lichess of ["linked", "oauth_state", "unavailable"]) {
      expect(pick({ lichess }), lichess).toBe("settings");
      expect(pick({ lichess, available: official, fallback: "officiating" }), `${lichess}, official`).toBe("settings");
    }
    for (const lichess of ["", "pwned", null]) expect(pick({ lichess }), String(lichess)).toBe("matches");
  });

  it("#quick-matches opens Matches, over an official's own default; any other fragment changes nothing", () => {
    const at = (hash: string) => pick({ hash, available: official, fallback: "officiating" });
    expect(at("#quick-matches")).toBe("matches");
    expect(at("#other")).toBe("officiating");
    expect(at("")).toBe("officiating");
  });

  it("a named tab wins over a Lichess return and over the fragment: it is what the person last tapped", () => {
    expect(pick({ tab: "stats", lichess: "linked", hash: "#quick-matches" })).toBe("stats");
  });
});

describe("/me header: what it counts", () => {
  const sport = (matches: number) => ({ matches });

  it("the empty case first: nothing claimed, nothing played", () => {
    expect(meCounts([], [])).toEqual({ sports: 0, matches: 0, clubs: 0 });
  });

  it("a club once, however many records the account holds there, and only clubs it plays at", () => {
    const persons = [
      person({ org_id: "org-a" }),
      person({ org_id: "org-a" }), // the same club, a second player record nobody merged
      officialRecord("org-a"), // the same club, as an official
      person({ org_id: "org-b" }),
      officialRecord("org-c"), // only ever an official there
    ];
    expect(meCounts(persons, []).clubs).toBe(2);
  });

  it("sports are the career's sports and matches their sum", () => {
    expect(meCounts([person({})], [sport(12), sport(4), sport(0)])).toEqual({ sports: 3, matches: 16, clubs: 1 });
  });
});
