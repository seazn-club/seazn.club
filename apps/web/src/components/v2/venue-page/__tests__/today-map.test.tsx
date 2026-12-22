// Today's opening map: what it says about each court at a given time. Sport: not applicable.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { TodayMap, type MapCourt } from "../today-map";

const DAY = "2026-12-22";
const COURTS: MapCourt[] = [
  { id: "a", name: "Court 1", open: [{ open_min: 540, close_min: 720 }, { open_min: 840, close_min: 1320 }], hasHours: true },
  { id: "b", name: "Court 2", open: [], hasHours: true },
  { id: "c", name: "Court 3", open: [{ open_min: 0, close_min: 1440 }], hasHours: false },
  { id: "d", name: "Court 4", open: [{ open_min: 0, close_min: 1440 }], hasHours: true },
  { id: "e", name: "Court 5", open: [{ open_min: 360, close_min: 480 }], hasHours: true },
];
/** Each court's row, as words. London is on UTC in December. */
const rowsAt = (time: string) => {
  const html = renderToStaticMarkup(<TodayMap courts={COURTS} today={DAY} now={Date.parse(`${DAY}T${time}:00Z`)} tz="Europe/London" />);
  return Object.fromEntries(
    html.split(/(?=<li)/).slice(1).map((li) => [li.match(/data-court-id="([^"]*)"/)![1]!, li.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|")]),
  );
};

describe("TodayMap", () => {
  it("says what each court is doing now", () => {
    const table: [string, string, string][] = [
      ["10:00", "a", "Open until 12:00"],
      ["12:30", "a", "Opens 14:00"],
      ["22:30", "a", "Closed now"],
      ["10:00", "b", "Closed today"],
      ["10:00", "c", "No hours set. Open all day."],
      ["10:00", "d", "Open all day"],
      ["10:00", "e", "Closed now"],
    ];
    for (const [time, court, words] of table) expect(rowsAt(time)[court], `${court} at ${time}`).toContain(`|${words}|`);
    expect(table).toHaveLength(7);
  });

  it("gives the times in words too, for a reader who cannot see the bars", () => {
    expect(rowsAt("10:00").a).toContain("09:00–12:00 and 14:00–22:00");
  });
});
