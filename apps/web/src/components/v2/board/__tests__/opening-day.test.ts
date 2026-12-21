import { describe, expect, it } from "vitest";
import { openingDay, startDayOf } from "../opening-day";

// The board's first choice of day, one case per step of the order: today when it has a match, else the first match day,
// else the division's start, else the competition's start, else today. Each case is built so that the step under test
// and the step below it give DIFFERENT answers, so a swapped pair of steps cannot pass.
const TODAY = "2026-12-16";

describe("openingDay", () => {
  it("opens on today when today has a match, even though an earlier day has one too", () => {
    expect(
      openingDay({
        matchDays: ["2026-12-14", "2026-12-16", "2026-12-18"],
        divisionStart: "2026-12-10",
        competitionStart: "2026-12-01",
        today: TODAY,
      }),
    ).toBe("2026-12-16");
  });

  it("opens on the first match day when today has none (days given out of order)", () => {
    expect(
      openingDay({
        matchDays: ["2026-12-20", "2026-12-18"],
        divisionStart: "2026-12-10",
        competitionStart: "2026-12-01",
        today: TODAY,
      }),
    ).toBe("2026-12-18");
  });

  it("opens on the division's start when nothing is scheduled", () => {
    expect(openingDay({ matchDays: [], divisionStart: "2026-12-10", competitionStart: "2026-12-01", today: TODAY })).toBe(
      "2026-12-10",
    );
  });

  it("opens on the competition's start when the division has none", () => {
    expect(openingDay({ matchDays: [], divisionStart: null, competitionStart: "2026-12-01", today: TODAY })).toBe(
      "2026-12-01",
    );
  });

  it("opens on today when there is nothing else to go by", () => {
    expect(openingDay({ matchDays: [], divisionStart: null, competitionStart: null, today: TODAY })).toBe(TODAY);
  });
});

describe("startDayOf", () => {
  it("keeps a plain date as it is, and reads an instant on the organisation's clock", () => {
    // A date-only value is a calendar day, not an instant: running it through `new Date` reads it as UTC midnight and
    // names the PREVIOUS day anywhere west of Greenwich.
    expect(startDayOf("2026-12-20", "Pacific/Kiritimati")).toBe("2026-12-20");
    // 10:30 UTC on the 20th is 00:30 on the 21st at UTC+14: the organisation's day, whatever zone this test process is in.
    expect(startDayOf("2026-12-20T10:30:00.000Z", "Pacific/Kiritimati")).toBe("2026-12-21");
    expect(startDayOf(null, "UTC")).toBeNull();
    expect(startDayOf("", "UTC")).toBeNull();
  });
});
