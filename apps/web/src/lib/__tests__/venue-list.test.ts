// What a row of the Directory's venues says, which rows a search keeps, and the order a moved court lands in. Sport: not applicable.
import { describe, expect, it } from "vitest";
import { moveCourt, rankTagsByCount, venueListRows, visibleVenues, type Court, type Venue } from "../venue-list";

const court = (id: string, over: Partial<Court> = {}): Court => ({
  id, venue_id: "v", name: id, sort: 0, tags: [], archived_at: null, created_at: "2026-01-01T00:00:00Z", hours: [], exceptions: [], ...over,
});
const venue = (id: string, over: Partial<Venue> = {}): Venue => ({
  id, name: id, address: null, sort: 0, archived_at: null, created_at: "2026-01-01T00:00:00Z", courts: [], ...over,
});
const everyDay = (open_min: number, close_min: number) => [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, open_min, close_min }));
const ARCHIVED = "2026-08-01T00:00:00Z";
const closed = (date: string) => ({ date, closed: true, open_min: null, close_min: null });

describe("venueListRows", () => {
  it("sums up a venue: its courts, today, the shared week, and what needs a look", () => {
    // 2026-12-23 is a Wednesday, so the week ends on the 27th.
    const [hall, empty] = venueListRows(
      [
        venue("Hall", {
          address: "1 Harbour Road",
          courts: [
            court("Court 1", { hours: everyDay(540, 1320), exceptions: [closed("2026-12-25"), closed("2026-12-21"), closed("2026-12-28")] }),
            court("Court 2", { hours: everyDay(540, 1320), exceptions: [closed("2026-12-25"), closed("2026-12-27")] }),
            court("Court 3", { hours: everyDay(480, 600) }),
            court("Table 5"),
            court("Old", { archived_at: ARCHIVED, exceptions: [closed("2026-12-24")] }),
          ],
        }),
        venue("Annex"),
      ],
      "2026-12-23",
      "Europe/London",
    );
    expect(hall).toEqual({
      id: "Hall",
      name: "Hall",
      address: "1 Harbour Road",
      archived: false,
      courts: [
        { name: "Court 1", archived: false },
        { name: "Court 2", archived: false },
        { name: "Court 3", archived: false },
        { name: "Table 5", archived: false },
        { name: "Old", archived: true },
      ],
      // Table 5 has no hours, so the scheduler has it open all day.
      openToday: [{ open_min: 0, close_min: 1440 }],
      hours: everyDay(540, 1320),
      ownHours: 1,
      noHours: ["Table 5"],
      closuresThisWeek: 2,
    });
    expect(empty).toMatchObject({ courts: [], openToday: [], hours: [], ownHours: 0, noHours: [], closuresThisWeek: 0 });
  });
});

describe("visibleVenues", () => {
  const rows = venueListRows(
    [
      venue("Annex", { archived_at: ARCHIVED, courts: [court("Annex Court")] }),
      venue("Riverside", { address: "1 Harbour Road", courts: [court("Show Court")] }),
      venue("Harbour Hall", { courts: [court("Centre Court"), court("Retired", { archived_at: ARCHIVED })] }),
    ],
    "2026-12-23",
    "Europe/London",
  );
  it("keeps a venue whose name or court matches, and nothing archived unless asked", () => {
    const table: [string, boolean, string[]][] = [
      ["", false, ["Riverside", "Harbour Hall"]],
      ["", true, ["Riverside", "Harbour Hall", "Annex"]],
      // The address is not searched.
      ["harbour", false, ["Harbour Hall"]],
      ["  CENTRE court ", false, ["Harbour Hall"]],
      ["retired", false, []],
      ["retired", true, ["Harbour Hall"]],
      ["annex", false, []],
    ];
    for (const [q, archived, want] of table) expect(visibleVenues(rows, q, archived).map((r) => r.id), `${q} ${archived}`).toEqual(want);
    expect(table).toHaveLength(7);
  });
});

describe("moveCourt", () => {
  it("numbers the courts in their new order and names only the ones whose number changes", () => {
    const untouched = ["a", "b", "c", "d"].map((id) => court(id));
    expect(moveCourt(untouched, "c", -1)).toEqual([{ id: "c", sort: 1 }, { id: "b", sort: 2 }, { id: "d", sort: 3 }]);
    const numbered = ["a", "b", "c", "d"].map((id, sort) => court(id, { sort }));
    expect(moveCourt(numbered, "b", 1)).toEqual([{ id: "c", sort: 1 }, { id: "b", sort: 2 }]);
    expect(moveCourt(numbered, "a", -1), "already first").toEqual([]);
    expect(moveCourt(numbered, "d", 1), "already last").toEqual([]);
    expect(moveCourt([], "a", 1)).toEqual([]);
  });
});

describe("rankTagsByCount", () => {
  it("lists the organisation's tags, most used first and by name on a tie", () => {
    const venues = [
      venue("a", { courts: [court("1", { tags: ["clay", "lit"] }), court("2", { tags: ["clay"] })] }),
      venue("b", { archived_at: ARCHIVED, courts: [court("3", { tags: ["indoor", "clay"] })] }),
    ];
    expect(rankTagsByCount(venues)).toEqual(["clay", "indoor", "lit"]);
    expect(rankTagsByCount([])).toEqual([]);
  });
});
