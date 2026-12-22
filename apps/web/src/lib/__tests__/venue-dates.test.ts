// Closures and special openings as an organiser reads them: one line for the same rule on the same courts over following days.
// Sport: not applicable.
import { describe, expect, it } from "vitest";
import type { CourtException } from "@/server/usecases/venues";
import { dateRangeInWords, daysInRange, daysInWords, thisWeekend, venueDates, weekEnd } from "../venue-dates";

const closed = (date: string): CourtException => ({ date, closed: true, open_min: null, close_min: null });
const special = (date: string, open_min = 600, close_min = 900): CourtException => ({ date, closed: false, open_min, close_min });
const court = (id: string, exceptions: CourtException[], archived_at: string | null = null) => ({ id, exceptions, archived_at });

describe("venueDates", () => {
  it("joins the same rule on the same courts over following days, and nothing else", () => {
    const rows = venueDates([
      court("a", [closed("2026-12-31"), closed("2026-12-25"), closed("2026-12-26"), special("2026-12-28")]),
      court("b", [closed("2026-12-25"), closed("2026-12-26"), closed("2026-12-27"), special("2026-12-28", 600, 960), closed("2027-01-01")]),
      court("gone", [closed("2026-12-25")], "2026-01-01T00:00:00Z"),
    ]);
    const none = { closed: true, open_min: null, close_min: null };
    expect(rows).toEqual([
      { from: "2026-12-25", to: "2026-12-26", courtIds: ["a", "b"], ...none },
      // The next day, but one court fewer.
      { from: "2026-12-27", to: "2026-12-27", courtIds: ["b"], ...none },
      // One date, two different openings.
      { from: "2026-12-28", to: "2026-12-28", courtIds: ["a"], closed: false, open_min: 600, close_min: 900 },
      { from: "2026-12-28", to: "2026-12-28", courtIds: ["b"], closed: false, open_min: 600, close_min: 960 },
      { from: "2026-12-31", to: "2026-12-31", courtIds: ["a"], ...none },
      { from: "2027-01-01", to: "2027-01-01", courtIds: ["b"], ...none },
    ]);
  });

  it("joins days across the end of a year", () => {
    expect(venueDates([court("a", [closed("2026-12-31"), closed("2027-01-01")])])).toMatchObject([{ from: "2026-12-31", to: "2027-01-01" }]);
  });

  it("is empty when no court has a date", () => {
    expect(venueDates([])).toEqual([]);
    expect(venueDates([court("a", [])])).toEqual([]);
  });
});

describe("this week and this weekend", () => {
  it("the week ends on Sunday, and the weekend is what is left of it", () => {
    // 2026-12-21 is a Monday.
    const table: [string, string, { from: string; to: string }][] = [
      ["2026-12-21", "2026-12-27", { from: "2026-12-26", to: "2026-12-27" }],
      ["2026-12-25", "2026-12-27", { from: "2026-12-26", to: "2026-12-27" }],
      ["2026-12-26", "2026-12-27", { from: "2026-12-26", to: "2026-12-27" }],
      ["2026-12-27", "2026-12-27", { from: "2026-12-27", to: "2026-12-27" }],
      ["2026-12-28", "2027-01-03", { from: "2027-01-02", to: "2027-01-03" }],
    ];
    for (const [today, end, weekend] of table) {
      expect(weekEnd(today), today).toBe(end);
      expect(thisWeekend(today), today).toEqual(weekend);
    }
    expect(table).toHaveLength(5);
  });
});

describe("daysInRange", () => {
  it("counts both ends, and is 0 for a range that is unfinished or backwards", () => {
    expect(daysInRange("2026-12-25", "2026-12-25")).toBe(1);
    expect(daysInRange("2026-12-25", "2027-01-02")).toBe(9);
    expect(daysInRange("2026-12-25", "2026-12-24")).toBe(0);
    expect(daysInRange("", "2026-12-24")).toBe(0);
    expect(daysInRange("2026-12-24", "")).toBe(0);
  });
});

describe("dateRangeInWords", () => {
  it("names one day once, and gives the year only when it is not this one", () => {
    const words = (from: string, to: string, locale = "en") => dateRangeInWords(from, to, "2026-12-22", locale).replace(/,/g, "");
    expect(words("2026-12-25", "2026-12-25")).toBe("Fri 25 Dec");
    expect(words("2026-12-25", "2026-12-26")).toBe("Fri 25 Dec – Sat 26 Dec");
    expect(words("2026-12-31", "2027-01-01")).toBe("Thu 31 Dec – Fri 1 Jan 2027");
    expect(words("2026-12-25", "2026-12-25", "fr")).toBe("ven. 25 déc.");
  });
});

describe("daysInWords", () => {
  it("lists days, following ones as a range", () => {
    const words = (days: string[]) => daysInWords(days, "2026-12-22", "en").replace(/,/g, "");
    expect(words(["2026-12-25"])).toBe("Fri 25 Dec");
    expect(words(["2026-12-28", "2026-12-25", "2026-12-26"])).toBe("Fri 25 Dec – Sat 26 Dec and Mon 28 Dec");
    expect(words([])).toBe("");
  });
});
