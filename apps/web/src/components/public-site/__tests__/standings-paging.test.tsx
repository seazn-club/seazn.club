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
import { StandingsTableView } from "../standings-table-view";
import { tableRow, tableView } from "./hub-fixtures";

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
    expect(names).toHaveLength(30);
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

// Owner decision 2026-12-16 (B): the competition page's Table tab pages through the SAME island (`standings-paging.tsx`), so a long hub
// table is a server-rendered table too: every row in the HTML, the controls' room held, the box only once the island has mounted.
describe("a long table on the competition page's Table tab, without JavaScript", () => {
  const renderHub = (count: number, props: { preview?: number } = {}) => {
    const rows = Array.from({ length: count }, (_, i) => tableRow(`p${i + 1}`, i + 1, { name: `Invented Hub Player ${i + 1}` }));
    const view = tableView("t1", "open", { rows });
    const html = renderToStaticMarkup(createElement(StandingsTableView, { view, dict: en as Dict, testid: "mh-table-t1", ...props }));
    return { html, names: rows.map((r) => r.name) };
  };

  it("above one page: every row is in the server HTML, the room is held and neither the box nor the button is drawn", () => {
    const { html, names } = renderHub(LIST_PAGE_SIZE + 10);
    expect(names).toHaveLength(30);
    for (const name of names) expect(html, name).toContain(`>${name}</span>`);
    expect(html).toContain('data-testid="standings-paging-room"');
    expect(html).not.toContain('data-testid="standings-search"');
    expect(html).not.toContain('data-testid="standings-show-more"');
  });

  it("at one page or fewer, and for the Overview's preview of a long table: as it was - no room held", () => {
    expect(renderHub(LIST_PAGE_SIZE).html).not.toContain('data-testid="standings-paging-room"');
    const preview = renderHub(LIST_PAGE_SIZE + 10, { preview: 5 });
    expect(preview.html).not.toContain('data-testid="standings-paging-room"');
    expect(preview.html.match(/<tr/g)!.length, "the header row and five rows").toBe(6);
  });
});
