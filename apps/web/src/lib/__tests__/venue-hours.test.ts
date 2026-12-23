// The week a venue's courts share, and that week in words. Neither is stored: "follows the shared week" is worked out by
// comparing hours, so these two are the only authority on it.
import { describe, expect, it } from "vitest";
import type { CourtHoursRange } from "@/server/usecases/venues";
import { courtNamesInWords, hourGroups, hoursInWords, sharedWeek, type HoursLabels } from "../venue-hours";

const at = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const range = (weekday: number, open: string, close: string): CourtHoursRange => ({
  weekday,
  open_min: at(open),
  close_min: at(close),
});
const days = (weekdays: number[], open: string, close: string) => weekdays.map((d) => range(d, open, close));

const HALL = days([1, 2, 3, 4, 5], "09:00", "22:00");
const TABLES = days([0, 1, 2, 3, 4, 5, 6], "12:00", "14:00");

const court = (id: string, created_at: string, hours: CourtHoursRange[]) => ({ id, created_at, hours });

describe("sharedWeek", () => {
  it("is the most common week; a court with another week is the exception, a court with none is neither", () => {
    const week = sharedWeek([
      // The exception is the OLDEST court, so age alone cannot pick the answer.
      court("odd", "2026-01-01T00:00:00Z", TABLES),
      court("a", "2026-01-02T00:00:00Z", HALL),
      // The same week, its rows in another order.
      court("b", "2026-01-03T00:00:00Z", [...HALL].reverse()),
      court("unset", "2026-01-04T00:00:00Z", []),
    ]);
    expect(week).toEqual({ hours: HALL, followers: ["a", "b"], exceptions: ["odd"] });
  });

  it("on a tie, is the week of the earliest-created court, whatever order the courts come in", () => {
    const older = court("older", "2026-01-01T00:00:00Z", TABLES);
    const newer = court("newer", "2026-01-02T00:00:00Z", HALL);
    const answer = { hours: sharedWeek([older]).hours, followers: ["older"], exceptions: ["newer"] };
    expect(answer.hours).toHaveLength(7);
    expect(sharedWeek([older, newer])).toEqual(answer);
    expect(sharedWeek([newer, older])).toEqual(answer);
  });

  it("reads created_at as the database gives it (a Date) as well as over the wire (a string)", () => {
    const dated = (id: string, iso: string, hours: CourtHoursRange[]) =>
      court(id, new Date(iso) as unknown as string, hours);
    expect(sharedWeek([dated("newer", "2026-10-02T00:00:00Z", HALL), dated("older", "2026-09-30T00:00:00Z", TABLES)]).followers)
      .toEqual(["older"]);
  });

  it("has no shared week without hours: no courts, or only courts with none set", () => {
    const none = { hours: [], followers: [], exceptions: [] };
    expect(sharedWeek([])).toEqual(none);
    expect(sharedWeek([court("unset", "2026-01-01T00:00:00Z", [])])).toEqual(none);
  });

  it("leaves an archived court out", () => {
    const week = sharedWeek([
      { ...court("gone", "2026-01-01T00:00:00Z", TABLES), archived_at: "2026-02-01T00:00:00Z" },
      { ...court("here", "2026-01-02T00:00:00Z", HALL), archived_at: null },
    ]);
    expect(week).toEqual({ hours: HALL, followers: ["here"], exceptions: [] });
  });
});

describe("hoursInWords", () => {
  const EN: HoursLabels = { weekdays: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], everyDay: "Every day" };
  const ES: HoursLabels = { weekdays: ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"], everyDay: "Todos los días" };
  const WEEK = [...HALL, range(6, "14:00", "18:00"), range(6, "09:00", "12:00")];

  it("joins equal days into one run and lists a day's several ranges in time order", () => {
    expect(hoursInWords(WEEK, EN, "en")).toEqual(["Mon–Fri 09:00–22:00", "Sat 09:00–12:00 and 14:00–18:00"]);
  });

  it("takes the day words from its labels and the joining word from the locale", () => {
    expect(hoursInWords(WEEK, ES, "es")).toEqual(["Lun–Vie 09:00–22:00", "Sáb 09:00–12:00 y 14:00–18:00"]);
  });

  it("starts the week on Monday, ends it on Sunday, and breaks a run at a day with no hours", () => {
    expect(hoursInWords(days([0, 1, 3, 6], "08:00", "20:00"), EN, "en")).toEqual([
      "Mon 08:00–20:00",
      "Wed 08:00–20:00",
      "Sat–Sun 08:00–20:00",
    ]);
  });

  it("says every day when the whole week is one run, and writes midnight at the end of a day as 24:00", () => {
    expect(hoursInWords(days([0, 1, 2, 3, 4, 5, 6], "06:00", "24:00"), EN, "en")).toEqual(["Every day 06:00–24:00"]);
  });

  it("has nothing to say about a week with no hours", () => {
    expect(hoursInWords([], EN, "en")).toEqual([]);
  });
});

describe("hourGroups", () => {
  it("puts the shared week first, then the other weeks, then the courts with none, each in the venue's order", () => {
    const groups = hourGroups([
      court("odd", "2026-01-01T00:00:00Z", TABLES),
      court("unset", "2026-01-02T00:00:00Z", []),
      court("newer", "2026-01-05T00:00:00Z", HALL),
      court("older", "2026-01-03T00:00:00Z", HALL),
      { ...court("gone", "2026-01-01T00:00:00Z", HALL), archived_at: "2026-02-01T00:00:00Z" },
      { ...court("gone, unset", "2026-01-01T00:00:00Z", []), archived_at: "2026-02-01T00:00:00Z" },
    ]);
    expect(groups).toEqual([
      { hours: HALL, courtIds: ["newer", "older"] },
      { hours: [...TABLES].sort((a, b) => a.weekday - b.weekday), courtIds: ["odd"] },
      { hours: [], courtIds: ["unset"] },
    ]);
    expect(hourGroups([])).toEqual([]);
  });
});

describe("courtNamesInWords", () => {
  it("shortens a run of numbered courts, and names the rest", () => {
    const table: [string[], string][] = [
      [["Court 1", "Court 2", "Court 3", "Court 4"], "Court 1–4"],
      [["Court 1", "Court 2"], "Court 1 and Court 2"],
      [["Court 1", "Court 2", "Court 3", "Court 5", "Show Court"], "Court 1–3, Court 5 and Show Court"],
      [["Table 9", "Table 10", "Table 11", "Court 12"], "Table 9–11 and Court 12"],
      [["Court 01", "Court 02", "Court 03"], "Court 01, Court 02 and Court 03"],
      [["Centre"], "Centre"],
      [[], ""],
    ];
    for (const [names, want] of table) expect(courtNamesInWords(names, "en"), names.join()).toBe(want);
    expect(table).toHaveLength(7);
  });
});
