// Schedule board, exact times (Task 7): the move panel takes ANY minute. The time half is a native time input with a list of suggestions
// (one per row of the grid), and Move sends the typed minute, read on the venue's clock, together with the lock.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { isoFromZonedDateTime, zonedDateTimeInput } from "@/lib/zoned-datetime";
import { MovePanel } from "../move-panel";
import type { BoardFixture } from "../types";
import type { RowMinutes } from "../minute-layout";

const fixture = (scheduledAt: string | null): BoardFixture => ({
  id: "fx-1",
  stage_id: "st-1",
  division_id: "dv-1",
  round_no: 1,
  seq_in_round: 1,
  home_entrant_id: null,
  away_entrant_id: null,
  scheduled_at: scheduledAt,
  venue: null,
  court_label: null,
  court_id: "c-1",
  court_name: null,
  status: "scheduled",
  schedule_source: "manual",
  schedule_locked: false,
  outcome: null,
});

const props = (over: Partial<Parameters<typeof MovePanel>[0]> = {}) => ({
  fixture: fixture("2027-01-09T09:07:00.000Z"),
  courts: ["c-1"],
  entrantNames: {},
  feedLabels: {},
  orgTz: "Europe/London",
  rowMinutes: 15 as RowMinutes,
  onMove: () => {},
  onRemove: () => {},
  onClose: () => {},
  ...over,
});

describe("the move panel's time field", () => {
  it("is a native time input that takes any minute, with one suggestion per row of the grid", () => {
    for (const [rowMinutes, options] of [
      [15, (24 * 60) / 15],
      [5, (24 * 60) / 5],
    ] as const) {
      const html = renderToStaticMarkup(<MovePanel {...props({ rowMinutes })} />);
      expect(html, `${rowMinutes}-minute rows`).toMatch(/<input[^>]*type="time"[^>]*step="60"/);
      expect(html.match(/<datalist[^>]*>/g)).toHaveLength(1);
      expect(html.match(/<option value="\d\d:\d\d"><\/option>|<option value="\d\d:\d\d"\/>/g) ?? [], `${rowMinutes}-minute rows`).toHaveLength(options);
      // The input points at its own list.
      const listId = /<input[^>]*type="time"[^>]*list="([^"]+)"/.exec(html)?.[1];
      expect(listId).toBeTruthy();
      expect(html).toContain(`<datalist id="${listId}">`);
    }
  });

  it("is seeded with the typed minute as it reads on the venue's clock", () => {
    const html = renderToStaticMarkup(<MovePanel {...props()} />);
    expect(html).toMatch(/<input[^>]*type="time"[^>]*value="09:07"/);
  });
});

describe("Move", () => {
  const moveButton = (els: ReactElement[]) =>
    els.find((el) => (el.props as { "data-testid"?: string })["data-testid"] === "move-panel-move");

  it("sends the minute as the venue's instant, the court, and the lock", () => {
    const sent: [string, string | null, boolean][] = [];
    const island = renderIsland(MovePanel, props({ onMove: (at, court, lock) => sent.push([at, court, lock]) }));
    (moveButton(island.tree())!.props as { onClick: () => void }).onClick();
    expect(sent).toEqual([["2027-01-09T09:07:00.000Z", "c-1", true]]);
  });

  it("reads a typed minute on the venue's clock on a day the clocks change, and gives it back unchanged", () => {
    // 2027-03-28: Europe/London goes from UTC to UTC+1. 12:07 there is 11:07 UTC.
    expect(isoFromZonedDateTime("2027-03-28T12:07", "Europe/London")).toBe("2027-03-28T11:07:00.000Z");
    expect(zonedDateTimeInput("2027-03-28T11:07:00.000Z", "Europe/London")).toBe("2027-03-28T12:07");
    // And the day before, on winter time, the two clocks agree.
    expect(isoFromZonedDateTime("2027-01-09T09:07", "Europe/London")).toBe("2027-01-09T09:07:00.000Z");
    expect(zonedDateTimeInput("2027-01-09T09:07:00.000Z", "Europe/London")).toBe("2027-01-09T09:07");

    const sent: string[] = [];
    const island = renderIsland(MovePanel, props({ fixture: fixture("2027-03-28T11:07:00.000Z"), onMove: (at) => sent.push(at) }));
    (moveButton(island.tree())!.props as { onClick: () => void }).onClick();
    expect(sent).toEqual(["2027-03-28T11:07:00.000Z"]);
  });

  it("does nothing while no date and time are chosen, so a blank field can never place a match at the present moment", () => {
    const sent: string[] = [];
    const island = renderIsland(MovePanel, props({ fixture: fixture(null), onMove: (at) => sent.push(at) }));
    const button = moveButton(island.tree())!.props as { onClick: () => void; disabled?: boolean };
    expect(button.disabled).toBe(true);
    button.onClick();
    expect(sent).toEqual([]);
  });
});
