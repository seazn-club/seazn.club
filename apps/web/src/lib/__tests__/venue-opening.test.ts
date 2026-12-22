// When a venue's courts are open on one day, read through the scheduler's own rule. Sport: not applicable.
import { describe, expect, it } from "vitest";
import type { CourtException, CourtHoursRange } from "@/server/usecases/venues";
import { courtStateAt, openOn, openTogether } from "../venue-opening";

const court = (hours: CourtHoursRange[], exceptions: CourtException[] = []) => ({ id: "c", hours, exceptions });
const range = (weekday: number, open_min: number, close_min: number): CourtHoursRange => ({ weekday, open_min, close_min });

// 2026-12-22 is a Tuesday (weekday 2).
const TUESDAY = "2026-12-22";

describe("openOn", () => {
  it("follows the scheduler: weekly hours, a closure, a special opening, and no hours at all", () => {
    const lunchBreak = [range(2, 840, 1080), range(2, 540, 720)];
    const table: [string, ReturnType<typeof court>, { open_min: number; close_min: number }[]][] = [
      ["the day's hours, in order", court(lunchBreak), [{ open_min: 540, close_min: 720 }, { open_min: 840, close_min: 1080 }]],
      ["hours on other days only: closed", court([range(3, 540, 720)]), []],
      ["no hours: open all day", court([]), [{ open_min: 0, close_min: 1440 }]],
      ["closed that date", court([], [{ date: TUESDAY, closed: true, open_min: null, close_min: null }]), []],
      ["a special opening replaces the week", court(lunchBreak, [{ date: TUESDAY, closed: false, open_min: 600, close_min: 660 }]), [{ open_min: 600, close_min: 660 }]],
      ["open to midnight", court([range(2, 1080, 1440)]), [{ open_min: 1080, close_min: 1440 }]],
    ];
    for (const [what, given, want] of table) expect(openOn(given, TUESDAY, "Europe/London"), what).toEqual(want);
    expect(table).toHaveLength(6);
  });

  it("reads the times on the organisation's clock, on the days the clocks change too", () => {
    // 2026-03-29: London skips 01:00-02:00. 2026-10-25: it has that hour twice.
    for (const day of ["2026-03-29", "2026-10-25"]) {
      expect(openOn(court([range(0, 540, 1320)]), day, "Europe/London"), day).toEqual([{ open_min: 540, close_min: 1320 }]);
      expect(openOn(court([]), day, "Europe/London"), day).toEqual([{ open_min: 0, close_min: 1440 }]);
    }
    expect(openOn(court([range(2, 540, 1320)]), TUESDAY, "Pacific/Auckland")).toEqual([{ open_min: 540, close_min: 1320 }]);
  });
});

describe("openTogether", () => {
  it("is every time that at least one court is open", () => {
    const morning = { open_min: 540, close_min: 720 };
    expect(openTogether([[morning], [{ open_min: 600, close_min: 780 }], [], [{ open_min: 900, close_min: 960 }]])).toEqual([
      { open_min: 540, close_min: 780 },
      { open_min: 900, close_min: 960 },
    ]);
    expect(openTogether([[morning], [{ open_min: 720, close_min: 800 }]]), "back to back is one").toEqual([{ open_min: 540, close_min: 800 }]);
    expect(openTogether([])).toEqual([]);
    expect(openTogether([[], []])).toEqual([]);
  });
});

describe("courtStateAt", () => {
  it("says what the court is doing now and when that changes", () => {
    const day = [{ open_min: 540, close_min: 720 }, { open_min: 840, close_min: 1080 }];
    const table: [number, ReturnType<typeof courtStateAt>][] = [
      [0, { kind: "opens", at: 540 }],
      [540, { kind: "open", until: 720 }],
      [719, { kind: "open", until: 720 }],
      [720, { kind: "opens", at: 840 }],
      [900, { kind: "open", until: 1080 }],
      [1080, { kind: "over" }],
    ];
    for (const [now, want] of table) expect(courtStateAt(day, now), String(now)).toEqual(want);
    expect(table).toHaveLength(6);
    expect(courtStateAt([], 600)).toEqual({ kind: "closed" });
    expect(courtStateAt([{ open_min: 0, close_min: 1440 }], 600)).toEqual({ kind: "allDay" });
  });
});
