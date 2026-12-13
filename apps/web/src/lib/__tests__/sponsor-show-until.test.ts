// P1 public pages Task 4 (#141, #238): `showUntilPassed`, the console's "Ended" rule. A sponsor shows through the WHOLE of
// its `show_until` date in the organisation's timezone; an empty date never ends. Expected values are the plan's literals and
// calendar arithmetic on fixed instants, never read back from the helper.
//
// Sport: not applicable (a date rule over a sponsor).
import { describe, expect, it } from "vitest";
import { showUntilPassed } from "../sponsor-show-until";

/** 14 December 11:30 UTC: already 15 December 00:30 in Auckland (NZDT, UTC+13), still 14 December 03:30 in Los Angeles (PST, UTC-8). */
const AT = new Date("2026-12-14T11:30:00Z");

describe("showUntilPassed", () => {
  it("no date (null or an empty string) never ends, in any zone", () => {
    expect(showUntilPassed(null, "UTC", AT)).toBe(false);
    expect(showUntilPassed("", "Pacific/Auckland", AT)).toBe(false);
  });

  it("the club's own midnight decides: 14 December is over in Auckland and not yet in Los Angeles", () => {
    expect(showUntilPassed("2026-12-14", "Pacific/Auckland", AT)).toBe(true);
    expect(showUntilPassed("2026-12-14", "America/Los_Angeles", AT)).toBe(false);
  });

  it("the date itself still shows (the whole of it); the day before has ended", () => {
    expect(showUntilPassed("2026-12-14", "UTC", AT)).toBe(false);
    expect(showUntilPassed("2026-12-13", "UTC", AT)).toBe(true);
    expect(showUntilPassed("2026-12-15", "UTC", AT)).toBe(false);
  });

  it("the last millisecond of the date shows, the first of the next does not", () => {
    expect(showUntilPassed("2026-12-14", "UTC", new Date("2026-12-14T23:59:59.999Z"))).toBe(false);
    expect(showUntilPassed("2026-12-14", "UTC", new Date("2026-12-15T00:00:00.000Z"))).toBe(true);
  });

  it("a zone the runtime does not know reads as UTC, never a throw (one bad setting must not break the console)", () => {
    expect(showUntilPassed("2026-12-13", "Mars/Olympus", AT)).toBe(true);
    expect(showUntilPassed("2026-12-14", "Mars/Olympus", AT)).toBe(false);
  });
});
