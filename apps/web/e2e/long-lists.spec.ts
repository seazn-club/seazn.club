// Task 22 (#278, #279): long lists get a search and a page. One chess Swiss of 60 players, round 1 played through the real score route,
// then each long list is read as a person reads it:
//   * the Standings table (the organiser's, the public division page's and the competition page's Table tab): 20 rows and "Show 20 more"
//     (owner, 2026-12-16); a name low in the table is found with the place the table gives it, not a renumbered 1; a search that
//     finds nobody says so and says how to clear it; a printed page holds every row and neither control; the controls' room is the
//     same height before the script runs and after, at a phone's width and a desktop's;
//   * the Entrants tab: the same search above 20 entrants;
//   * the Fixtures tab: a round filter beside the chips narrows the run sheet to one stage's one round.
// The expected place is read from the unfiltered table itself (after "Show more" has drawn every row), never typed into the test.
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { TAG, apiJson, divisionPath, expectNoHorizontalScroll } from "./helpers";
import { dismissCookieBanner } from "./scorepad-a11y-kit";
import { activeOrgSlug, division, publicCompetition, publishCompetition } from "./spectator-w2-kit";
import { scoreAt, stageFixtures, isByeRow, type Seated } from "./support/swiss-app-a-kit";

const FIELD = 60;
const PAGE = 20;
const NAMES = Array.from({ length: FIELD }, (_, i) => `Pawn ${String(i + 1).padStart(2, "0")} ${TAG}`);

/** The table rows of the first table on the page (the stage's), the cut-line rows aside. */
const rowsOf = (page: Page): Locator => page.locator("table").first().locator("tbody tr").filter({ has: page.locator("th[scope=row]") });
const placeOf = async (row: Locator) => (await row.locator("td").first().innerText()).trim();
const nameOf = async (row: Locator) => (await row.locator("th[scope=row] span[title]").first().getAttribute("title")) ?? "";

/** Press "Show more" until the list is whole: each press adds a page, the button names the real number, and the last one removes it. */
async function showAll(page: Page, testid: string, rows: Locator, total: number) {
  let drawn = PAGE;
  while (drawn < total) {
    const next = Math.min(PAGE, total - drawn);
    await expect(page.getByTestId(testid), `the button names the real number: ${next}`).toHaveText(`Show ${next} more`);
    await page.getByTestId(testid).click();
    drawn += next;
    await expect(rows).toHaveCount(drawn);
  }
  await expect(page.getByTestId(testid)).toHaveCount(0);
}

/** A live refresh of the page's data: the same re-render of the server's rows a realtime update or an action's `router.refresh()` makes. */
const refreshData = (page: Page) => page.evaluate(() => (window as unknown as { next: { router: { refresh: () => void } } }).next.router.refresh());

async function searchLowRow(page: Page, url: string): Promise<{ lowName: string; lowPlace: string }> {
  await page.goto(url);
  await dismissCookieBanner(page);
  const search = page.getByTestId("standings-search");
  await expect(search, "a table of 60 rows is offered a search box").toBeVisible({ timeout: 30_000 });
  await expect(rowsOf(page)).toHaveCount(PAGE);
  await expect(page.getByTestId("standings-count")).toContainText(`${PAGE}`);
  // "Show more" draws the rest, a page at a time; read the LAST row's name and place from the unfiltered table.
  await showAll(page, "standings-show-more", rowsOf(page), FIELD);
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
  return { lowName, lowPlace };
}

/** A browser print draws every row of the table, in its order, and neither the search box nor the button: the print media is emulated, which
 *  is the query the island's print handler listens to (the `beforeprint` event itself is a browser's, and is not fired by emulation). */
async function printsEveryRow(page: Page, url: string) {
  await page.goto(url);
  await expect(page.getByTestId("standings-search")).toBeVisible({ timeout: 30_000 });
  await expect(rowsOf(page)).toHaveCount(PAGE);
  await page.getByTestId("standings-search").fill("Pawn 0");
  await expect(rowsOf(page)).toHaveCount(9);
  await page.emulateMedia({ media: "print" });
  await expect(rowsOf(page), "a printed page holds every row, whatever is typed in the box").toHaveCount(FIELD);
  await expect(page.getByTestId("standings-search")).toBeHidden();
  await expect(page.getByTestId("standings-paging")).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await expect(rowsOf(page), "back on screen the typed search holds again").toHaveCount(9);
  await page.getByTestId("standings-search-clear").click();
  await expect(rowsOf(page)).toHaveCount(PAGE);
}

/** The controls' room is held: the height of the placeholder the server draws (no script) is the height of the controls once they mount. */
async function controlsRoomIsHeld(browser: Browser, url: string, width: number) {
  const height = async (javaScriptEnabled: boolean, testid: string) => {
    const context = await browser.newContext({ javaScriptEnabled, viewport: { width, height: 900 } });
    try {
      const page = await context.newPage();
      await page.goto(url);
      const box = page.getByTestId(testid);
      await expect(box).toBeVisible({ timeout: 30_000 });
      return (await box.boundingBox())!.height;
    } finally {
      await context.close();
    }
  };
  const room = await height(false, "standings-paging-room");
  const controls = await height(true, "standings-paging");
  expect(controls, `the controls take the space the room held, at ${width}px`).toBeCloseTo(room, 0);
}

test("long lists: standings, entrants and fixtures of a 60-player division", async ({ page, request, browser }) => {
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

  // Standings, the organiser's table, the public division page's and the competition page's Table tab: the same island, the same rows.
  await searchLowRow(page, await divisionPath(request, div.id, "?tab=standings"));
  const divisionPage = `/live/${org.slug}/${comp.slug}/${div.slug}?tab=standings`;
  const onDivisionPage = await searchLowRow(page, divisionPage);
  const hubPage = `/live/${org.slug}/${comp.slug}?tab=table`;
  const onHub = await searchLowRow(page, hubPage);
  expect(onHub, "the Table tab finds the same player with the same place the division page gives").toEqual(onDivisionPage);

  // A printed page; the room held for the controls at a phone's width and a desktop's.
  await printsEveryRow(page, divisionPage);
  await printsEveryRow(page, hubPage);
  for (const width of [320, 1280]) await controlsRoomIsHeld(browser, divisionPage, width);

  // Entrants: the same search above 20 entrants; the list's own count line and testids stay.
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
  await showAll(page, "entrants-show-more", entrantRows, FIELD);
  await expect(page.getByTestId("entrants-list-footer"), "the last press leaves focus in the list's footer, not on the page").toBeFocused();
  await expectNoHorizontalScroll(page);

  // Fixtures: the round filter beside the chips.
  await page.goto(await divisionPath(request, div.id, "?tab=fixtures"));
  await dismissCookieBanner(page);
  const filter = page.getByTestId("run-sheet-round-filter");
  await expect(filter, "a Swiss of several rounds offers the round filter").toBeVisible({ timeout: 30_000 });
  await expect(filter.locator("option")).toHaveCount(1 + 3);
  const bars = page.locator("[data-run-sheet-round]");
  await expect(bars).toHaveCount(3);
  await filter.selectOption({ label: "Round 2" });
  await expect(bars).toHaveCount(1);
  await expect(bars.first()).toHaveAttribute("data-run-sheet-round", "2");
  await expect(bars.first().locator("li").first(), "the one round is open: its boards are drawn").toBeVisible();
  await filter.selectOption("");
  await expect(bars).toHaveCount(3);
  await expectNoHorizontalScroll(page);
});


test("long lists: the Round filter of a groups-then-knockout division picks one stage's round", async ({ page, request }) => {
  test.setTimeout(180_000);
  const org = await activeOrgSlug(request);
  const comp = await publicCompetition(request, { name: `Round filter ${TAG}`, orgId: org.id });
  const div = await division(request, comp.id, { name: "Open", sport_key: "generic", variant_key: "score", config: { points: { w: 3, d: 1, l: 0 }, progressScore: false } });
  const added = await apiJson<{ id: string }[]>(
    request,
    `/api/v1/divisions/${div.id}/entrants`,
    "POST",
    ["Ada", "Bea", "Cy", "Di"].map((name, i) => ({ kind: "individual", display_name: `${name} ${TAG}`, seed: i + 1, members: [] })),
  );
  expect(added.status, JSON.stringify(added.error)).toBe(201);
  for (const [seq, kind, name] of [[1, "league", "Groups"], [2, "knockout", "Playoffs"]] as const) {
    const stage = await apiJson<{ id: string }>(request, `/api/v1/divisions/${div.id}/stages`, "POST", { seq, kind, name });
    expect(stage.status, JSON.stringify(stage.error)).toBe(201);
    const gen = await apiJson(request, `/api/v1/stages/${stage.data!.id}/generate`, "POST");
    expect(gen.status, JSON.stringify(gen.error)).toBeLessThan(300);
  }
  await page.goto(await divisionPath(request, div.id, "?tab=fixtures"));
  await dismissCookieBanner(page);
  const filter = page.getByTestId("run-sheet-round-filter");
  await expect(filter).toBeVisible({ timeout: 30_000 });
  // Both stages have rounds: a group each, the knockout's rounds named as its own bars name them.
  await expect(filter.locator("optgroup")).toHaveCount(2);
  await expect(filter.locator('optgroup[label="Playoffs"] option')).toHaveText(["Semi-finals", "Final"]);
  await expect(filter.locator('optgroup[label="Groups"] option')).toHaveText(["Round 1", "Round 2", "Round 3"]);
  const groupRounds = page.locator("[data-run-sheet-round]");
  await expect(groupRounds, "premise: the group stage draws its three rounds").toHaveCount(3);
  await filter.selectOption({ label: "Final" });
  await expect(groupRounds, "the group stage's round 2 is not the final: nothing of the groups is left").toHaveCount(0);
  const bracket = page.locator('[data-run-sheet-block="bracket"]');
  await expect(bracket).toHaveCount(1);
  await expect(bracket.locator("header")).toHaveCount(1);
  await expect(bracket.locator("header").first()).toContainText("Final");
  await expect(bracket.locator("li")).toHaveCount(1);
  await filter.selectOption("");
  await expect(groupRounds).toHaveCount(3);
  await expectNoHorizontalScroll(page);
});
