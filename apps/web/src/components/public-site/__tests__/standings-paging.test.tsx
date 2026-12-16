// Task 22 (#278): a long table is still a server-rendered table. With no script (this render is the server's pass, before any
// effect) every row is in the HTML for a reader or a crawler, and the search box - which needs script - is not offered.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import type { StandingsRow } from "@seazn/engine/competition";
import en from "@/dictionaries/en/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { LIST_PAGE_SIZE } from "@/lib/visible-rows";
import { StandingsTable } from "../standings-table";

const render = (count: number) => {
  const rows: StandingsRow[] = Array.from({ length: count }, (_, i) => ({
    entrantId: `e${i + 1}`, played: 1, won: 1, drawn: 0, lost: 0, points: count - i, metrics: {}, rank: i + 1,
  }));
  const names = Object.fromEntries(rows.map((r, i) => [r.entrantId, `Invented Player ${i + 1}`]));
  const html = renderToStaticMarkup(
    createElement(StandingsTable, { rows, metricSpecs: [], cascade: [], entrantNames: names, entrantKinds: Object.fromEntries(rows.map((r) => [r.entrantId, "individual"])), dict: en as Dict }),
  );
  return { html, names: Object.values(names) };
};

describe("a long standings table without JavaScript", () => {
  it("above one page: every row is in the server HTML, the box's room is held and the box itself is not drawn", () => {
    const { html, names } = render(LIST_PAGE_SIZE + 10);
    expect(names).toHaveLength(60);
    for (const name of names) expect(html, name).toContain(`>${name}</span>`);
    expect(html).toContain('data-testid="standings-paging-room"');
    expect(html).not.toContain('data-testid="standings-search"');
    expect(html).not.toContain('data-testid="standings-show-more"');
  });

  it("at one page or fewer: the table is as it was - no room held, no box", () => {
    const { html } = render(LIST_PAGE_SIZE);
    expect(html).not.toContain('data-testid="standings-paging-room"');
    expect(html).not.toContain('data-testid="standings-search"');
    expect(html.split("<tr").length - 1, "the header row and one row each").toBe(LIST_PAGE_SIZE + 1);
  });
});
