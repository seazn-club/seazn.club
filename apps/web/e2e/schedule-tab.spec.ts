import { readFileSync } from "node:fs";
import { test, expect, type Locator } from "@playwright/test";
import {
  TAG,
  addEntrantsViaApi,
  apiJson,
  createStageAndGenerate,
  divisionPath,
  expectNoHorizontalScroll,
  openBoardAdvanced,
  openPrintDialog,
  seedVenueWithCourts,
} from "./helpers";
import { waitForHydration } from "./directory-kit";
import { uiString } from "./spectator-w2-kit";

// Batch Task 13b (owner, 2026-12-15): the schedule is a TAB of the division, between Fixtures and Standings. One organiser's walk:
// from Fixtures press Schedule, open Courts, go back to Fixtures; then on the Schedule tab start the division from the header's one
// Start (the tab must show the started division afterwards) and print the scoring QR sheets through the pop-up.
//
// A division with timed matches that has NOT been started, so the header offers Start. The header and the strip are one copy drawn
// by both routes, so going between tabs must not move them or change their width.

const word = (key: string) => uiString("en", key);

test("the Schedule tab: in and out of it from Fixtures, Start from its header, and the print pop-up downloads the sheets", async ({
  page,
  request,
}) => {
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `Schedule tab ${TAG}`,
    visibility: "private",
  });
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
    name: "Under-12 Boys",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  const divisionId = div.data!.id;
  await addEntrantsViaApi(request, divisionId, ["Ash Mills", "Brook Dale", "Clay Fenn", "Dune Holt"]);
  const { fixtureIds } = await createStageAndGenerate(request, divisionId);
  // A time and a court on every match: the schedule has a day to print, and Start has no matches to refuse.
  const { courts } = await seedVenueWithCourts(request, ["Court 1", "Court 2"]);
  const base = Date.UTC(2026, 8, 15, 9, 0, 0);
  for (const [i, id] of fixtureIds.entries()) {
    const placed = await apiJson(request, `/api/v1/fixtures/${id}`, "PATCH", {
      scheduled_at: new Date(base + i * 90 * 60_000).toISOString(),
      court_id: courts[i % 2]!.id,
    });
    expect(placed.status, `placing match ${i}: ${JSON.stringify(placed.error)}`).toBe(200);
  }
  const status = async () => (await apiJson<{ status: string }>(request, `/api/v1/divisions/${divisionId}`)).data!.status;

  // The division's own strip: the first <nav> under <main> on both routes.
  const strip = page.locator("main > nav").first();
  const title = page.locator("main h1.page-title");
  const scheduleLink = strip.getByRole("link", { name: word("div.detail.tab.schedule"), exact: true });

  // ---- Fixtures, then Schedule: the tab sits between Fixtures and Standings, and the header does not move ----------------------
  await page.goto(await divisionPath(request, divisionId, "?tab=fixtures"));
  await expect(title).toHaveText("Under-12 Boys", { timeout: 30_000 });
  await expect(strip.getByRole("link").allInnerTexts()).resolves.toEqual(
    ["entrants", "fixtures", "schedule", "standings", "stats", "settings"].map((t) => word(`div.detail.tab.${t}`)),
  );
  const stripOnFixtures = (await strip.boundingBox())!;
  const titleOnFixtures = (await title.boundingBox())!;

  await scheduleLink.click();
  await expect(page).toHaveURL(/\/d\/[^/?]+\/schedule/, { timeout: 30_000 });
  await expect(page.getByTestId("schedule-action-bar"), "the board is up").toBeVisible({ timeout: 30_000 });
  await expect(scheduleLink).toHaveAttribute("aria-current", "page");
  await expect(title, "the division's own title, not a page title of the schedule").toHaveText("Under-12 Boys");
  const stripOnSchedule = (await strip.boundingBox())!;
  const titleOnSchedule = (await title.boundingBox())!;
  expect({ x: stripOnSchedule.x, width: stripOnSchedule.width }, "the strip is in the same place at the same width").toEqual({
    x: stripOnFixtures.x,
    width: stripOnFixtures.width,
  });
  expect({ x: titleOnSchedule.x, y: titleOnSchedule.y }, "so is the title").toEqual({ x: titleOnFixtures.x, y: titleOnFixtures.y });

  // ---- Courts, then back to Fixtures ---------------------------------------------------------------------------------------------
  await page.getByTestId("schedule-tab-courts").click();
  await expect(page).toHaveURL(/tab=courts/, { timeout: 30_000 });
  await expect(page.getByTestId("schedule-tab-courts")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("schedule-action-bar"), "Courts replaces the board").toHaveCount(0);
  await strip.getByRole("link", { name: word("div.detail.tab.fixtures"), exact: true }).click();
  await expect(page).toHaveURL(/\/d\/[^/?]+\?tab=fixtures/, { timeout: 30_000 });
  await expect(strip.getByRole("link", { name: word("div.detail.tab.fixtures"), exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.locator("li[data-fixture-no]").first(), "the run sheet is back").toBeVisible({ timeout: 30_000 });

  // ---- Start, from the Schedule tab's header: the tab shows the started division ----------------------------------------------------
  await scheduleLink.click();
  await expect(page.getByTestId("schedule-action-bar")).toBeVisible({ timeout: 30_000 });
  expect(await status(), "premise: not started yet").not.toBe("active");

  // ---- The help button: one question mark after the three buttons says what each does, stays on the screen, and Escape closes it ----
  const helpButton = page.getByTestId("schedule-actions-help");
  const helpPanel = page.getByTestId("schedule-actions-help-panel");
  await expect(async () => {
    if (!(await helpPanel.isVisible())) await helpButton.click({ timeout: 2_000 });
    await expect(helpPanel).toBeVisible({ timeout: 1_000 });
  }, "the help opens").toPass({ timeout: 15_000 });
  // This division has not started, so all four lines are on offer: Lock, Publish, QR sheets, and pinning a single match. The
  // competition is private, so Publish says who does see the times instead of a public page.
  for (const [line, key] of [
    ["lock", "board.actionsHelp.lock"],
    ["publish", "board.actionsHelp.publishPrivate"],
    ["print", "board.actionsHelp.print"],
    ["pin", "board.actionsHelp.pin.body"],
  ] as const) {
    await expect(page.getByTestId(`schedule-actions-help-${line}`)).toContainText(word(key));
  }
  const helpBox = (await helpPanel.boundingBox())!;
  expect(helpBox.x, "the help starts on the screen").toBeGreaterThanOrEqual(0);
  expect(helpBox.x + helpBox.width, "the help ends on the screen").toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.keyboard.press("Escape");
  await expect(helpPanel).toBeHidden();

  await page.getByTestId("launch-start-division").click();
  await page.getByTestId("start-confirm").getByTestId("start-confirm-confirm").click();
  await expect.poll(status, { timeout: 30_000 }).toBe("active");
  await expect(page.getByTestId("launch-start-division"), "the header no longer offers Start").toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId("board-publish-schedule"), "the board shows the started division").toHaveCount(0, { timeout: 30_000 });

  // ---- Print scoring QR sheets: the button, the pop-up, Download ----------------------------------------------------------------------
  await openPrintDialog(page);
  await expect(page.getByTestId("print-sheets-day")).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 30_000 }),
    page.getByTestId("print-sheets-confirm").click(),
  ]);
  expect(readFileSync((await download.path())!).subarray(0, 5).toString("latin1"), "the saved file is a PDF").toBe("%PDF-");
  await page.getByTestId("print-sheets-cancel").click();
  await expect(page.getByTestId("print-sheets")).toBeHidden();
});

// Owner, 2026-12-22: the board's toolbar (Advanced, Lock, QR sheets, the help button) sits at the END of the line that holds the
// schedule's tabs, not on a row of its own under them, and its buttons are a little smaller where a mouse is the norm (36px from
// lg, still 44px below it). The started division of the owner's screenshot: Advanced, Lock, QR sheets and help. Geometry is the
// browser's to say (a class scan cannot see a wrap), so it is measured here at 1280, 768 and 390.
test("the board's toolbar shares the schedule tabs' line at its far end, and drops under the tabs on a phone", async ({
  page,
  request,
}) => {
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `Toolbar row ${TAG}`,
    visibility: "private",
  });
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
    name: "Under-14 Girls",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  const divisionId = div.data!.id;
  await addEntrantsViaApi(request, divisionId, ["Ash Mills", "Brook Dale", "Clay Fenn", "Dune Holt"]);
  const { fixtureIds } = await createStageAndGenerate(request, divisionId);
  // Times and courts, so the QR sheets button is offered; then started, so the row is the owner's (no Publish).
  const { courts } = await seedVenueWithCourts(request, ["Court 1", "Court 2"]);
  const base = Date.UTC(2026, 8, 15, 9, 0, 0);
  for (const [i, id] of fixtureIds.entries()) {
    const placed = await apiJson(request, `/api/v1/fixtures/${id}`, "PATCH", {
      scheduled_at: new Date(base + i * 90 * 60_000).toISOString(),
      court_id: courts[i % 2]!.id,
    });
    expect(placed.status, `placing match ${i}: ${JSON.stringify(placed.error)}`).toBe(200);
  }
  const started = await apiJson(request, `/api/v1/divisions/${divisionId}/start`, "POST");
  expect(started.status, `starting: ${JSON.stringify(started.error)}`).toBeLessThan(300);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(await divisionPath(request, divisionId, "/schedule?tab=board"));
  const tabs = page.getByRole("navigation", { name: word("schedule.tab.navAria"), exact: true });
  const bar = page.getByTestId("schedule-action-bar");
  const toggle = page.getByTestId("board-advanced-toggle");
  await expect(bar).toBeVisible({ timeout: 30_000 });
  await waitForHydration(toggle);
  // The owner's row: every one of these is on screen at 1280.
  const toolbar = ["board-advanced-toggle", "board-freeze", "print-sheets-open", "schedule-actions-help"] as const;
  for (const id of toolbar) await expect(bar.getByTestId(id), `${id} is in the toolbar`).toBeVisible();
  await expect(page.getByTestId("board-publish-schedule"), "premise: started, so no Publish").toHaveCount(0);

  const boxOf = async (l: Locator, what: string) => {
    const b = await l.boundingBox();
    expect(b, `${what} has a box`).not.toBeNull();
    return b!;
  };
  /** The toolbar's buttons, measured. */
  const heights = async () => Promise.all(toolbar.map(async (id) => [id, (await boxOf(page.getByTestId(id), id)).height] as const));

  // ---- 1280: one line, tabs at the start, the toolbar at the far end, both centred on the line; 36px buttons ----------------------
  await expectNoHorizontalScroll(page);
  const t = await boxOf(tabs, "the tabs");
  const b = await boxOf(bar, "the toolbar");
  const board = await boxOf(page.getByTestId("schedule-board"), "the board");
  expect(Math.abs(t.y + t.height / 2 - (b.y + b.height / 2)), "the tabs and the toolbar are centred on one line").toBeLessThanOrEqual(2);
  expect(b.y, "the toolbar starts inside the tabs' band").toBeGreaterThanOrEqual(t.y - 1);
  expect(b.y + b.height, "and ends inside it").toBeLessThanOrEqual(t.y + t.height + 1);
  expect(b.x, "the toolbar is after the tabs").toBeGreaterThan(t.x + t.width);
  expect(Math.abs(b.x + b.width - (board.x + board.width)), "at the far end of the line").toBeLessThanOrEqual(1);
  for (const [id, h] of await heights()) expect(h, `${id} at 1280`).toBeCloseTo(36, 0);

  // Opening Advanced leaves the toolbar where it is: the panel takes its own line under the tabs and the toolbar.
  const toggleBefore = await boxOf(toggle, "Advanced");
  await openBoardAdvanced(page);
  const toggleAfter = await boxOf(toggle, "Advanced, open");
  expect({ x: toggleAfter.x, y: toggleAfter.y }, "the toggle did not move").toEqual({ x: toggleBefore.x, y: toggleBefore.y });
  const panel = await boxOf(page.getByTestId("board-advanced-panel"), "the Advanced panel");
  expect(panel.y, "the panel is under the line").toBeGreaterThanOrEqual(t.y + t.height);
  await toggle.click();
  await expect(page.getByTestId("board-advanced-panel")).toHaveCount(0);

  // ---- 768: a touch width, so 44px buttons; the toolbar is on the tabs' line or wholly under it, never across or over it ----------
  await page.setViewportSize({ width: 768, height: 900 });
  await expectNoHorizontalScroll(page);
  {
    const t2 = await boxOf(tabs, "the tabs at 768");
    const b2 = await boxOf(bar, "the toolbar at 768");
    const sameLine = Math.abs(t2.y + t2.height / 2 - (b2.y + b2.height / 2)) <= 2 && b2.x > t2.x + t2.width;
    expect(sameLine || b2.y >= t2.y + t2.height, "on the tabs' line, or wholly below it").toBe(true);
    for (const [id, h] of await heights()) expect(h, `${id} at 768`).toBeGreaterThanOrEqual(44);
  }

  // ---- 390: the tabs keep their line, the toolbar takes the next one; Lock and QR sheets are inside Advanced there -----------------
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalScroll(page);
  await expect(bar).toBeVisible();
  await expect(toggle).toBeVisible();
  const t3 = await boxOf(tabs, "the tabs at 390");
  const b3 = await boxOf(bar, "the toolbar at 390");
  expect(b3.y, "the toolbar is under the tabs").toBeGreaterThanOrEqual(t3.y + t3.height);
  expect(b3.x + b3.width, "and inside the screen").toBeLessThanOrEqual(390);
  for (const id of ["board-advanced-toggle", "schedule-actions-help"] as const) {
    expect((await boxOf(page.getByTestId(id), id)).height, `${id} at 390`).toBeGreaterThanOrEqual(44);
  }
});
