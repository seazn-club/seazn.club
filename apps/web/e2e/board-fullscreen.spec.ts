import { test, expect, type Locator, type Page } from "@playwright/test";
import {
  TAG,
  apiJson,
  addEntrantsViaApi,
  competitionPath,
  createStageAndGenerate,
  divisionPath,
  seedVenueWithCourts,
} from "./helpers";

// Full screen for the schedule board (owner, option A, 2026-12-21; board/board-fullscreen.tsx). The toggle in the board's view row
// makes the board cover the window: the site header is no longer what is painted at its own spot, the board and its grid get more
// of the screen, Esc closes an open panel before it leaves full screen, and leaving puts focus back on the toggle. Both places the
// board mounts: the division's Schedule tab and the competition-wide board. Desktop project (1280): the toggle is md-up only.

/** Is the site header what the page paints at its own centre? A covered header is still "visible" to Playwright, so hit-test. */
const headerOnTop = (page: Page) =>
  page.evaluate(() => {
    const header = document.querySelector("header.app-gantry");
    if (!header) return null;
    const r = header.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit !== null && header.contains(hit);
  });

/** The part of an element's box inside the viewport, in px² (what the organiser can actually see of it without scrolling). */
const visibleArea = async (page: Page, el: Locator) => {
  const box = await el.boundingBox();
  const vp = page.viewportSize()!;
  if (!box) return 0;
  const w = Math.max(0, Math.min(box.x + box.width, vp.width) - Math.max(box.x, 0));
  const h = Math.max(0, Math.min(box.y + box.height, vp.height) - Math.max(box.y, 0));
  return w * h;
};

test("full screen: the board covers the page, Esc closes the Move panel first, then leaves with focus on the toggle", async ({
  page,
  request,
}) => {
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `Full screen ${TAG}`,
    visibility: "private",
  });
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
    name: "Wide",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  const divisionId = div.data!.id;
  await addEntrantsViaApi(request, divisionId, ["Ash", "Birch", "Cedar", "Dune"]);
  const out = await createStageAndGenerate(request, divisionId);
  const venue = await seedVenueWithCourts(request, ["Court A", "Court B"]);
  const day = Date.UTC(2026, 9, 20, 9, 0);
  await apiJson(request, `/api/v1/divisions/${divisionId}/schedule-settings`, "PUT", {
    tz: "UTC",
    config: {
      startAt: new Date(day).toISOString(),
      matchMinutes: 30,
      gapMinutes: 0,
      courts: venue.courts.map((c) => c.id),
      perEntrantMinRest: 0,
    },
  });
  await apiJson(request, `/api/v1/fixtures/${out.fixtureIds[0]!}`, "PATCH", {
    scheduled_at: new Date(day).toISOString(),
    court_id: venue.courts[0]!.id,
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(await divisionPath(page.request, divisionId, "/schedule?tab=board"));
  const board = page.getByTestId("schedule-board");
  const toggle = page.getByTestId("board-fullscreen");
  const grid = page.getByRole("table", { name: /^Schedule board/ }).locator("xpath=..");
  await expect(toggle).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Ash").first()).toBeVisible();

  // Normal: the site header is on top, and the toggle offers full screen.
  await expect(toggle).toHaveAccessibleName("Full screen");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  expect(await headerOnTop(page)).toBe(true);
  const boardBefore = await visibleArea(page, board);
  const gridBefore = await visibleArea(page, grid);

  // In: the board covers the window, the header is under it, the page behind does not scroll, and focus is inside the board.
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(toggle).toHaveAccessibleName("Exit full screen");
  await expect(board).toBeFocused();
  await expect.poll(() => headerOnTop(page)).toBe(false);
  expect(await board.boundingBox()).toEqual({ x: 0, y: 0, width: 1280, height: 800 });
  expect(await visibleArea(page, board)).toBeGreaterThan(boardBefore);
  expect(await visibleArea(page, grid)).toBeGreaterThan(gridBefore);
  expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe("hidden");

  // A panel open: Esc closes the panel and the board stays full screen.
  await page.locator("[data-fixture-id] button[aria-pressed]").first().click();
  const move = page.getByRole("dialog", { name: /^Move / });
  await expect(move).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(move).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  expect(await headerOnTop(page)).toBe(false);

  // Nothing open: Esc leaves, focus is back on the toggle, the header is on top again and the page scrolls again.
  await page.keyboard.press("Escape");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(toggle).toBeFocused();
  await expect.poll(() => headerOnTop(page)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe("");

  // The competition-wide board has the same toggle; the same button leaves.
  await page.goto(await competitionPath(page.request, comp.data!.id, "/schedule"));
  await expect(toggle).toBeVisible({ timeout: 30_000 });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => headerOnTop(page)).toBe(false);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(toggle).toBeFocused();
  await expect.poll(() => headerOnTop(page)).toBe(true);
});
