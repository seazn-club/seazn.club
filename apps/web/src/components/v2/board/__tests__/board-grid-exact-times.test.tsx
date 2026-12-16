// Schedule board, exact times (Task 6): the grid draws each match at the minute it really starts and for the minutes it really lasts, and
// two matches that overlap on one court sit side by side. `BoardGrid` calls `useMsg`, so it is mounted with `renderToStaticMarkup`.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BoardGrid } from "../board-grid";
import type { BoardFixture } from "../types";
import type { RowMinutes } from "../minute-layout";

const MIN = 60_000;
const T0900 = Date.parse("2026-08-10T09:00:00.000Z");
const slotsFor = (rowMinutes: number, rows: number) => Array.from({ length: rows }, (_, i) => T0900 + i * rowMinutes * MIN);

function fx(id: string, at: string, court = "crt-a"): BoardFixture {
  return {
    id,
    stage_id: "st-1",
    division_id: "d1",
    round_no: 1,
    seq_in_round: 1,
    home_entrant_id: "e1",
    away_entrant_id: "e2",
    scheduled_at: at,
    venue: null,
    court_label: null,
    court_name: null,
    court_id: court,
    status: "scheduled",
    schedule_source: "manual",
    schedule_locked: false,
    outcome: null,
  } as unknown as BoardFixture;
}

function grid(rowMinutes: RowMinutes, fixtures: BoardFixture[], matchMinutes = 30) {
  return renderToStaticMarkup(
    <BoardGrid
      day="2026-08-10"
      tz="UTC"
      slots={slotsFor(rowMinutes, (4 * 60) / rowMinutes)}
      rowMinutes={rowMinutes}
      matchMinutes={matchMinutes}
      courts={["crt-a"]}
      fixtures={fixtures}
      divisionNames={{ d1: "Open" }}
      entrantNames={{ e1: "Ada", e2: "Bea", e3: "Cy", e4: "Del" }}
      feedLabels={{}}
      fixtureTitles={{}}
      roundCodes={new Map()}
      conflictsByFixture={{}}
      canEdit
      multi={false}
      pickedId={null}
      onPick={() => {}}
      onPlace={() => {}}
      onDropCard={() => {}}
      onTogglePin={() => {}}
      venueCap="Court"
      highlightId={null}
    />,
  );
}

/** A card's box, read off the markup: px for top and height, % for left and width. */
function boxOf(html: string, id: string) {
  const m = new RegExp(`data-card-box="${id}"[^>]*style="top:([\\d.]+)(?:px)?;height:([\\d.]+)(?:px)?;left:([\\d.]+)%;width:([\\d.]+)%"`).exec(html);
  if (!m) throw new Error(`no box for ${id}`);
  return { top: Number(m[1]), height: Number(m[2]), left: Number(m[3]), width: Number(m[4]) };
}

/** One row's height as drawn, so the expected top is arithmetic on what the grid itself drew and not a typed constant. */
const rowPxOf = (html: string) => Number(/data-slot="[^"]+" style="height:([\d.]+)px"/.exec(html)![1]);

describe("BoardGrid draws a match at its real minute", () => {
  it.each([15, 5] as const)("puts a 09:20 match 20 minutes down and 30 minutes tall on %i-minute rows", (rowMinutes) => {
    const html = grid(rowMinutes, [fx("m1", "2026-08-10T09:20:00.000Z")]);
    const rowPx = rowPxOf(html);
    const box = boxOf(html, "m1");
    expect(box.top).toBeCloseTo((20 / rowMinutes) * rowPx, 6);
    expect(box.height).toBeCloseTo((30 / rowMinutes) * rowPx, 6);
    expect(box.left).toBe(0);
    expect(box.width).toBe(100);
  });

  it("prints the stored start on the card, not the row's label", () => {
    const html = grid(15, [fx("m1", "2026-08-10T09:07:00.000Z")]);
    const card = html.slice(html.indexOf('data-fixture-id="m1"'));
    expect(card).toContain(">09:07<");
  });

  it("puts two matches that overlap on one court side by side, each half the width", () => {
    const html = grid(15, [fx("m1", "2026-08-10T09:00:00.000Z"), fx("m2", "2026-08-10T09:20:00.000Z")]);
    expect(boxOf(html, "m1")).toMatchObject({ left: 0, width: 50 });
    expect(boxOf(html, "m2")).toMatchObject({ left: 50, width: 50 });
  });

  it("leaves no place target under a match, and keeps one on every free row once a match is picked", () => {
    const html = renderToStaticMarkup(
      <BoardGrid
        day="2026-08-10"
        tz="UTC"
        slots={slotsFor(15, 8)}
        rowMinutes={15}
        matchMinutes={30}
        courts={["crt-a"]}
        fixtures={[fx("m1", "2026-08-10T09:15:00.000Z")]}
        divisionNames={{}}
        entrantNames={{}}
        feedLabels={{}}
        fixtureTitles={{}}
        roundCodes={new Map()}
        conflictsByFixture={{}}
        canEdit
        multi={false}
        pickedId="other"
        onPick={() => {}}
        onPlace={() => {}}
        onDropCard={() => {}}
        onTogglePin={() => {}}
        venueCap="Court"
        highlightId={null}
      />,
    );
    // 8 rows, the 30-minute match at 09:15 covers two of them (09:15 and 09:30).
    expect(html.match(/Place picked match at/g)).toHaveLength(6);
  });
});
