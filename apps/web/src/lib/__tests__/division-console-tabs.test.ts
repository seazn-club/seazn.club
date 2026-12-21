// Batch Task 13b (owner, 2026-12-15): the schedule is a tab of the division, between Fixtures and Standings, for everyone who can open
// the page. The division page and the division's schedule tab draw one strip from this list, so who sees which tab is decided here.
// And the division has ONE Start, the header's: the board hides its own exactly when the header shows one.
import { describe, expect, it } from "vitest";
import { stripTabs } from "@/lib/division-console-tabs";
import { startShownInHeader } from "@/lib/division-start";

describe("the division's tab strip", () => {
  const cases = [
    // [who, canEdit, disciplineAvailable, the strip, written out from the plan, not read back from the module]
    ["a viewer (or a billing-frozen club's reader)", false, false, ["entrants", "fixtures", "schedule", "standings", "stats"]],
    ["a viewer on a card sport: discipline is the editors' tab", false, true, ["entrants", "fixtures", "schedule", "standings", "stats"]],
    ["an organiser", true, false, ["entrants", "fixtures", "schedule", "standings", "stats", "settings"]],
    ["an organiser on a card sport", true, true, ["entrants", "fixtures", "schedule", "standings", "stats", "discipline", "settings"]],
  ] as const;

  it("puts Schedule between Fixtures and Standings for every kind of reader, and Settings and Discipline only where they were offered", () => {
    let checked = 0;
    for (const [who, canEdit, disciplineAvailable, expected] of cases) {
      expect(stripTabs({ canEdit, disciplineAvailable }), who).toEqual([...expected]);
      checked++;
    }
    expect(checked, "anti-vacuity: every case was read").toBe(cases.length);
  });
});

describe("the division's one Start", () => {
  const league = [{ kind: "league", seq: 1 }];
  const ladder = [{ kind: "ladder", seq: 1 }];
  const base = { canEdit: true, status: "scheduled", fixturesExist: true, stages: league };

  it("is the header's while a match exists (or a ladder, which writes none), for an organiser, before the division starts", () => {
    expect(startShownInHeader(base)).toBe(true);
    expect(startShownInHeader({ ...base, status: "setup" })).toBe(true);
    expect(startShownInHeader({ ...base, fixturesExist: false, stages: ladder })).toBe(true);
  });

  it("is not the header's when there is no match yet to start, nobody may edit, or the division has started: then the board keeps its own", () => {
    expect(startShownInHeader({ ...base, fixturesExist: false })).toBe(false);
    expect(startShownInHeader({ ...base, canEdit: false })).toBe(false);
    expect(startShownInHeader({ ...base, status: "active" })).toBe(false);
    expect(startShownInHeader({ ...base, status: "completed" })).toBe(false);
  });
});
