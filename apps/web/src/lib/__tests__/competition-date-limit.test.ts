// The five-year limit on competition dates (P1 group 2, #35; design 2026-12-14 "No date more than 5 years ahead"). The
// expected days are read off the calendar by hand, never from the function under test.
import { describe, expect, it } from "vitest";
import { dateTooFar, maxCompetitionDate } from "@/lib/competition-date-limit";

describe("the competition date limit", () => {
  it("five years to the day is allowed, one day more is not", () => {
    const max = maxCompetitionDate(new Date("2026-12-14T23:59:00Z"));
    expect(max).toBe("2031-12-14");
    expect(dateTooFar({ starts_on: "2026-12-14", ends_on: "2031-12-14" }, max)).toBeNull();
    expect(dateTooFar({ ends_on: "2031-12-15" }, max)).toBe("ends_on");
  });

  it("from 29 February the limit is 28 February", () => {
    expect(maxCompetitionDate(new Date("2028-02-29T12:00:00Z"))).toBe("2033-02-28");
  });
});
