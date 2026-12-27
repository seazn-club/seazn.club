// The organiser's standings tab, read as the page shows it (Task 5). Product
// facts, read at Step 0:
//  - d/[divSlug]/page.tsx TABLE_KINDS = league, group, swiss: one
//    StandingsTable per stage/pool, captioned. #346 (d10b0c8603): a knockout or
//    double elimination that feeds no later stage (finalPlaceStageIds) draws a
//    `standings-places-<stage>` section, its Final places; the note
//    div.detail.standings.empty shows only when there is neither.
//  - public-site/standings-table.tsx: each table sits in
//    `<div role="region">` (:200) as its direct child (:205), always — the
//    region is returned even with no cut line (:387). A body row is
//    td(rank) then `<th scope="row">` (:326) whose name span carries
//    `title={entrantNames[row.entrantId] ?? row.entrantId}` (:340) — the FULL
//    name (below md the text is line-clamped). The rank cell is the chip, or a
//    tie/qualification popover whose button (chip first) precedes its hidden
//    panel (standings-popover.tsx) — so the cell's text STARTS with the rank.
//    A row still tied after every step prints its class's shared place,
//    `=${tiedPlace}` ("=1", #286). The qualification cut line is a <tr> with
//    no th (QualCutRow).
//  - The results grid (ResultsMatrix, inside <details>) is not in a region.
import type { PageCtx, DivisionWhere } from "./ctx.ts";
import { READS_ONLY, awaitScreen, navBudget, shoot, visit } from "./ctx.ts";
import { DATA, NAME } from "../selectors.ts";
import { paths } from "./paths.ts";
import { LEVEL_RANK } from "@seazn/engine/competition";

/** `rank` null: the row is LEVEL — the table has no counted result yet, so the page prints `LEVEL_RANK` ("–") and no
 *  place (W2d T17, X-TB-6; anti-goal 3). `joint`: the place is SHARED, printed "=1" (#286); absent on a place of its own. */
export interface UiTable { rows: { rank: number | null; name: string; joint?: true }[] }

/** The mark the page prints before a shared place (standings-table.tsx rankChip, `=${tiedPlace}`; text-pinned). */
export const JOINT_MARK = "=";

export class UnreadableStandingsRow extends Error {
  readonly row: number;
  constructor(row: number, cells: readonly string[]) {
    super(`standings: row ${row} reads ${JSON.stringify(cells)} — no leading rank, or no name; the page is not read as a table it is not`);
    this.name = "UnreadableStandingsRow";
    this.row = row;
  }
}

/** One table's rows from its [rank cell text, name] pairs, IN THE ORDER THE
 *  PAGE SHOWS THEM — never re-sorted: the comparison with the API table
 *  (Task 6) must see a page that orders its rows wrongly. The rank is the
 *  cell's leading number — after the shared-place mark, when the place is
 *  shared ("=1") — or null when the cell leads with the level mark (W2d T17:
 *  an empty table prints "–" and a spoken "level" after it); a row with
 *  neither, or without a name, is refused. */
export function tablesFromCells(cells: readonly (readonly string[])[]): UiTable {
  return {
    rows: cells.map((row, i) => {
      const text = row[0] ?? "";
      const place = new RegExp(`^\\s*(${JOINT_MARK})?(\\d+)`).exec(text);
      const rank = place?.[2];
      const level = rank === undefined && text.trimStart().startsWith(LEVEL_RANK);
      const name = (row[1] ?? "").trim();
      if (row.length < 2 || (rank === undefined && !level) || name === "") throw new UnreadableStandingsRow(i + 1, row);
      return { rank: level ? null : Number(rank), name, ...(place?.[1] === undefined ? {} : { joint: true as const }) };
    }),
  };
}

/** The element surface standingsCellsOf reads — a DOM Element meets it. */
export interface CellElement {
  readonly tagName: string;
  readonly children: ArrayLike<CellElement>;
  readonly textContent: string | null;
  getAttribute(name: string): string | null;
  matches(selector: string): boolean;
  querySelector(selector: string): CellElement | null;
}

/** Per table, per body row that has a row header: [rank cell text, the row
 *  header's full name]. Runs IN THE PAGE (evaluateAll serialises it), so it
 *  reads nothing outside its arguments. */
export function standingsCellsOf(tables: readonly CellElement[], sel: { rowHeader: string; name: string }): string[][][] {
  return tables.map((table) => {
    const out: string[][] = [];
    for (const section of Array.from(table.children)) {
      if (section.tagName !== "TBODY") continue;
      for (const tr of Array.from(section.children)) {
        const cells = Array.from(tr.children);
        const head = cells.find((cell) => cell.tagName === "TH" && cell.matches(sel.rowHeader));
        if (head === undefined) continue;
        const rank = cells.find((cell) => cell.tagName === "TD");
        out.push([rank?.textContent ?? "", head.querySelector(sel.name)?.getAttribute("title") ?? ""]);
      }
    }
    return out;
  });
}

/** Every standings table inside `scope` (a region's direct <table>). */
export const TABLE_SELECTOR = `${DATA.standingsRegion.selector} > table`;
export const CELL_SELECTORS = Object.freeze({ rowHeader: DATA.standingsRowHeader.selector, name: DATA.standingsRowName.selector });

/** The page surface standingsTabShown composes over; a Playwright Page meets it. */
export interface ShownPage<L extends { or(other: L): L }> {
  locator(selector: string): L;
  getByText(text: string, options: { exact: boolean }): L;
}

/** What proves the organiser standings tab rendered, one locator for each arm it draws: a table, the no-table note, or a
 *  bracket stage's Final places section (#346; a division of brackets alone shows no note). */
export function standingsTabShown<L extends { or(other: L): L }>(page: ShownPage<L>): L {
  return page.locator(TABLE_SELECTOR).or(page.getByText(NAME.standingsEmpty.text, { exact: true })).or(page.locator(DATA.standingsPlaces.selector)).or(page.locator(DATA.standingsLadders.selector));
}

/** The organiser standings tab's tables, as shown; [] when the division has no
 *  table stage (the tab's own note, a bracket's Final places, or a ladder's rungs, says what it
 *  draws instead, and is waited for — an empty answer is never read off a
 *  screen that did not render). */
export async function readStandingsUi(c: PageCtx, where: DivisionWhere): Promise<UiTable[]> {
  const { page } = c;
  await visit(c, paths.division(c.orgSlug, where.compSlug, where.divSlug, "standings"), READS_ONLY);
  const tables = page.locator(TABLE_SELECTOR);
  const t = navBudget(c);
  await awaitScreen(() => standingsTabShown(page).first().waitFor({ state: "attached", timeout: t }), "the standings tab's tables, its no-table note, a bracket's final places, or a ladder's rungs", t);
  const cells = await tables.evaluateAll(standingsCellsOf, CELL_SELECTORS);
  await shoot(c, "10-standings");
  return cells.map(tablesFromCells);
}
