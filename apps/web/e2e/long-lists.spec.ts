// Task 22 (#278, #279): long lists get a search and a page. One chess Swiss of 60 players, round 1 played through the real score route,
// then each long list is read as a person reads it:
//   * the Standings table (the organiser's, and the public division page's): 50 rows and "Show more"; a name low in the table is found
//     with the place the table gives it, not a renumbered 1; a search that finds nobody says so and says how to clear it;
//   * the Entrants tab: the same search above 50 entrants;
//   * the Fixtures tab: a round filter beside the chips narrows the run sheet to one round.
// The expected place is read from the unfiltered table itself (after "Show more" has drawn every row), never typed into the test.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { TAG, apiJson, divisionPath, expectNoHorizontalScroll } from "./helpers";
import { dismissCookieBanner } from "./scorepad-a11y-kit";
import { activeOrgSlug, division, publicCompetition, publishCompetition } from "./spectator-w2-kit";
import { scoreAt, stageFixtures, isByeRow, type Seated } from "./support/swiss-app-a-kit";

const FIELD = 60;
const PAGE = 50;
const NAMES = Array.from({ length: FIELD }, (_, i) => `Pawn ${String(i + 1).padStart(2, "0")} ${TAG}`);

/** The table rows of the first table on the page (the stage's), the cut-line rows aside. */
const rowsOf = (page: Page): Locator => page.locator("table").first().locator("tbody tr").filter({ has: page.locator("th[scope=row]") });
const placeOf = async (row: Locator) => (await row.locator("td").first().innerText()).trim();
const nameOf = async (row: Locator) => (await row.locator("th[scope=row] span[title]").first().getAttribute("title")) ?? "";

/** A live refresh of the page's data: the same re-render of the server's rows a realtime update or an action's `router.refresh()` makes. */
const refreshData = (page: Page) => page.evaluate(() => (window as unknown as { next: { router: { refresh: () => void } } }).next.router.refresh());

async function searchLowRow(page: Page, url: string) {
  await page.goto(url);
  await dismissCookieBanner(page);
  const search = page.getByTestId("standings-search");
  await expect(search, "a table of 60 rows is offered a search box").toBeVisible({ timeout: 30_000 });
  await expect(rowsOf(page)).toHaveCount(PAGE);
  await expect(page.getByTestId("standings-count")).toContainText(`${PAGE}`);
  // "Show more" draws the rest; read the LAST row's name and place from the unfiltered table.
  await page.getByTestId("standings-show-more").click();
  await expect(rowsOf(page)).toHaveCount(FIELD);
  await expect(page.getByTestId("standings-show-more")).toHaveCount(0);
  const last = rowsOf(page).nth(FIELD - 1);
  const [lowName, lowPlace] = [await nameOf(last), await placeOf(last)];
  expect(lowName, "the last row is a player of this field").toContain(TAG);
  // A joint place reads "=31" with the tie mark after it; a plain one reads "37".
  // A live refresh leaves "Show more" open.
  await refreshData(page);
  await page.waitForTimeout(2_000);
  await expect(rowsOf(page), "a refresh keeps Show more open").toHaveCount(FIELD);
  expect(lowPlace, "a place, not blank").toMatch(/^=?\d+\s*\*?$/);
  expect(Number(lowPlace.match(/\d+/)![0]), "a place below the first page's best").toBeGreaterThan(1);

  // A fresh load is back on the first page; the search finds the same row with the same place.
  await page.reload();
  await expect(rowsOf(page)).toHaveCount(PAGE);
  await expect(page.getByTestId("standings-search")).toBeVisible();
  await page.getByTestId("standings-search").fill(lowName);
  await expect(rowsOf(page)).toHaveCount(1);
  expect(await nameOf(rowsOf(page).first())).toBe(lowName);
  expect(await placeOf(rowsOf(page).first()), "the found row keeps its real place").toBe(lowPlace);
  // ...and leaves the typed query, the found row and the focus where they were.
  await page.getByTestId("standings-search").focus();
  await refreshData(page);
  await page.waitForTimeout(2_000);
  await expect(page.getByTestId("standings-search")).toHaveValue(lowName);
  await expect(page.getByTestId("standings-search"), "focus stays in the box").toBeFocused();
  await expect(rowsOf(page)).toHaveCount(1);

  // A search that finds nobody says so, and how to clear it.
  await page.getByTestId("standings-search").fill("Nobody Here");
  await expect(page.getByTestId("standings-search-none")).toContainText("Nobody Here");
  await page.getByTestId("standings-search-none").getByRole("button").click();
  await expect(rowsOf(page)).toHaveCount(PAGE);
  await expect(page.getByTestId("standings-search")).toHaveValue("");
  await expectNoHorizontalScroll(page);
}

test("long lists: standings, entrants and fixtures of a 60-player division", async ({ page, request }) => {
  test.setTimeout(300_000);
  const org = await activeOrgSlug(request);
  const comp = await publicCompetition(request, { name: `Long lists ${TAG}`, orgId: org.id });
  const div = await division(request, comp.id, { name: "Open", sport_key: "boardgame", variant_key: "classical", config: { chess: true } });
  const added = await apiJson<{ id: string }[]>(
    request,
    `/api/v1/divisions/${div.id}/entrants`,
    "POST",
    NAMES.map((display_name, i) => ({ kind: "individual", display_name, seed: i + 1, members: [] })),
  );
  expect(added.status, JSON.stringify(added.error)).toBe(201);
  const stage = await apiJson<{ id: string }>(request, `/api/v1/divisions/${div.id}/stages`, "POST", { seq: 1, kind: "swiss", name: "Swiss", config: { rounds: 3 } });
  expect(stage.status, JSON.stringify(stage.error)).toBe(201);
  expect((await apiJson(request, `/api/v1/divisions/${div.id}/start`, "POST")).status).toBe(200);
  expect((await apiJson(request, `/api/v1/stages/${stage.data!.id}/generate`, "POST")).status).toBe(200);
  const boards = ((await stageFixtures(request, div.id, stage.data!.id)) as Seated[]).filter(
    (f) => f.round_no === 1 && !isByeRow(f) && f.home_entrant_id !== null && f.away_entrant_id !== null,
  );
  expect(boards, "round 1 is paired: 30 boards").toHaveLength(FIELD / 2);
  for (const b of boards) {
    await scoreAt(request, b.id, "core.start");
    await scoreAt(request, b.id, "boardgame.result", { winner: b.home_entrant_id, method: "resign" });
  }
  await publishCompetition(request, comp.id);

  // Standings, the organiser's table and the public division page's.
  await searchLowRow(page, await divisionPath(request, div.id, "?tab=standings"));
  await searchLowRow(page, `/live/${org.slug}/${comp.slug}/${div.slug}?tab=standings`);

  // Entrants: the same search above 50 entrants; the list's own count line and testids stay.
  await page.goto(await divisionPath(request, div.id, "?tab=entrants"));
  await dismissCookieBanner(page);
  await expect(page.getByTestId("entrants-list")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("entrants-count")).toContainText(`${FIELD}`);
  const entrantRows = page.getByTestId("entrants-list").locator("tbody tr");
  await expect(entrantRows).toHaveCount(PAGE);
  await page.getByTestId("entrants-search").fill(NAMES[FIELD - 1]!);
  await expect(entrantRows).toHaveCount(1);
  await expect(entrantRows.first()).toContainText(NAMES[FIELD - 1]!);
  await page.getByTestId("entrants-search").fill("Nobody Here");
  await expect(page.getByTestId("entrants-search-none")).toContainText("Nobody Here");
  await page.getByTestId("entrants-search-none").getByRole("button").click();
  await expect(entrantRows).toHaveCount(PAGE);
  await page.getByTestId("entrants-show-more").click();
  await expect(entrantRows).toHaveCount(FIELD);
  await expectNoHorizontalScroll(page);

  // Fixtures: the round filter beside the chips.
  await page.goto(await divisionPath(request, div.id, "?tab=fixtures"));
  await dismissCookieBanner(page);
  const filter = page.getByTestId("run-sheet-round-filter");
  await expect(filter, "a Swiss of several rounds offers the round filter").toBeVisible({ timeout: 30_000 });
  await expect(filter.locator("option")).toHaveCount(1 + 3);
  const bars = page.locator("[data-run-sheet-round]");
  await expect(bars).toHaveCount(3);
  await filter.selectOption("2");
  await expect(bars).toHaveCount(1);
  await expect(bars.first()).toHaveAttribute("data-run-sheet-round", "2");
  await expect(bars.first().locator("li").first(), "the one round is open: its boards are drawn").toBeVisible();
  await filter.selectOption("");
  await expect(bars).toHaveCount(3);
  await expectNoHorizontalScroll(page);
});
