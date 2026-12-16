// Schedule board, exact times (Task 6): the row-size buttons. Markup only (apps/web has no DOM); the board owns the state and the
// device memory, and `schedule-board-grid-step.test.tsx` covers what it hands the grid.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RowSizeControl } from "../row-size-control";
import { ROW_SIZES } from "../minute-layout";

describe("RowSizeControl", () => {
  it("shows the four row sizes in a named group, and marks only the chosen one as pressed", () => {
    const html = renderToStaticMarkup(<RowSizeControl value={5} onChange={() => {}} />);
    expect(html).toContain('data-testid="board-row-size"');
    expect(html).toContain('aria-label="Row size in minutes"');
    const buttons = [...html.matchAll(/<button[^>]*data-row="(\d+)"[^>]*aria-pressed="(true|false)"/g)];
    expect(buttons.map((m) => Number(m[1]))).toEqual([...ROW_SIZES]); // four, in order
    expect(buttons.filter((m) => m[2] === "true").map((m) => Number(m[1]))).toEqual([5]);
    expect(html).toContain('aria-label="15 minutes"'); // a screen reader hears the unit, not a bare "15"
  });
});
