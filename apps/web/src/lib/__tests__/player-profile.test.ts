// The address and the suggested name of a public profile (spec 2026-12-22, Part 2 rules 3 and 4, and settled item 1).
import { describe, expect, it } from "vitest";
import { isPlausibleDob, profileAddress, suggestedProfileName } from "../player-profile";
import { isProfileName } from "../player-profile-constants";

describe("profileAddress", () => {
  it("writes a name in plain letters, whatever accents it has", () => {
    const names: [string, string][] = [
      ["Ashok Kumar K. S.", "ashok-kumar-k-s"],
      ["Zoë Müller-Lefèvre", "zoe-muller-lefevre"],
      ["Søren Łukasz Strauß", "soren-lukasz-strauss"],
      ["  Dev  O'Brien ", "dev-o-brien"],
    ];
    for (const [name, base] of names) expect(profileAddress(name), name).toEqual({ base, needsEnding: false });
    expect(names.length).toBe(4);
  });

  it("gives a reserved word, and a name with no letter it can write, a random ending", () => {
    const names: [string, string][] = [["Admin", "admin"], ["New", "new"], ["Seazn Sports", "seazn-sports"], ["李娜", "player"], ["...", "player"]];
    for (const [name, base] of names) expect(profileAddress(name), name).toEqual({ base, needsEnding: true });
    expect(names.length).toBe(5);
  });

  it("gives every name that begins with ours a random ending, and no other for having it inside", () => {
    const ours = ["Seazn Support", "SEAZN", "Seaznsports Help", "Séazn Admin"];
    for (const name of ours) expect(profileAddress(name), name).toMatchObject({ base: expect.stringMatching(/^seazn/), needsEnding: true });
    expect(ours).toHaveLength(4);
    expect(profileAddress("Ann Seazner")).toEqual({ base: "ann-seazner", needsEnding: false });
  });

  it("leaves room for the ending, and never ends on a dash", () => {
    const { base } = profileAddress(`${"a".repeat(59)} ${"b".repeat(20)}`);
    expect(base).toBe("a".repeat(59));
  });
});

describe("suggestedProfileName", () => {
  it("suggests the account's name", () => {
    expect(suggestedProfileName({ display_name: "Ashok Kumar", email: "k.s@example.com" })).toBe("Ashok Kumar");
    expect(suggestedProfileName({ display_name: "李娜", email: "lina@example.com" })).toBe("李娜");
  });

  it("suggests nothing where the name is the start of the email address", () => {
    const accounts = [
      { display_name: "Jane Doe", email: "jane.doe@example.com" },
      { display_name: "jane", email: "jane.doe@example.com" },
      { display_name: "Jané_Doe", email: "jane-doe@example.com" },
      { display_name: "  ", email: "jane@example.com" },
    ];
    for (const account of accounts) expect(suggestedProfileName(account), account.display_name).toBeNull();
    expect(accounts.length).toBe(4);
  });
});

describe("isPlausibleDob", () => {
  it("takes a player's age, and no slip of the year", () => {
    const now = new Date("2026-12-23T12:00:00Z");
    const dates: [string, boolean][] = [
      ["1990-05-06", true], ["2014-01-01", true], ["2022-12-23", true], ["1916-12-23", true],
      ["2022-12-24", false], ["2026-05-06", false], ["2027-01-01", false], ["1850-01-01", false], ["not a date", false],
    ];
    for (const [dob, plausible] of dates) expect(isPlausibleDob(dob, now), dob).toBe(plausible);
    expect(dates.length).toBe(9);
  });
});

describe("isProfileName", () => {
  it("takes a name in any script", () => {
    const names = ["Ashok K. S.", "O'Brien-Smith", "李娜", "Player 7", "\u0646\u0627\u0632\u200c\u0646\u06cc\u0646"];
    for (const name of names) expect(isProfileName(name), name).toBe(true);
    expect(names.length).toBe(5);
  });

  it("refuses what cannot be read, or changes how the page around it reads", () => {
    const names = ["...", "", "\u200d", "Sam\u0000", "Sam\nLee", "\u202eeeL maS", "Sam\u200b", "Sam\ud800"];
    for (const name of names) expect(isProfileName(name), JSON.stringify(name)).toBe(false);
    expect(names.length).toBe(8);
  });
});
