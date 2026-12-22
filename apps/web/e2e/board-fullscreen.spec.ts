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
// of the screen, the page behind cannot be reached by keyboard, Esc closes the open panels one at a time (topmost first) before it
// leaves full screen, and leaving puts focus back on the toggle. Both places the board mounts: the division's Schedule tab and the
// competition-wide board. Desktop project (1280): the toggle is md-up only.

type Fx = { id: string; round_no: number; home_entrant_id: string | null; away_entrant_id: string | null };

/** Is the site header what the page paints at its own centre? A covered header is still "visible" to Playwright, so hit-test. */
const headerOnTop = (page: Page) =>
  page.evaluate(() => {
    const header = document.querySelector("header.app-gantry");
    if (!header) return null;
    const r = header.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit !== null && header.contains(hit);
  });

/** Is this element what the page paints at its own centre (not covered by a panel)? */
const onTop = (el: Locator) =>
  el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit !== null && node.contains(hit);
  });

/** Where keyboard focus is: in the board, handed to the browser's own controls (`body`), or on the page behind the board. */
const focusIs = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) return "browser";
    return active.closest('[data-testid="schedule-board"]') ? "board" : "page behind";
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

test("full screen: the board covers the page, Esc closes the Move panel, then the conflicts panel, then leaves with focus on the toggle", async ({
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
      // An hour's rest: the second match below, a later round's that shares a player and starts as the first ends, is a rest
      // warning, so the board has a conflicts badge and a conflicts panel to open.
      perEntrantMinRest: 60,
    },
  });
  const rows = (await Promise.all(out.fixtureIds.map((id) => apiJson<Fx>(request, `/api/v1/fixtures/${id}`)))).map((r) => r.data!);
  const first = rows.find((f) => f.id === out.fixtureIds[0])!;
  const players = [first.home_entrant_id, first.away_entrant_id];
  const second = rows.find(
    (f) => f.round_no > first.round_no && [f.home_entrant_id, f.away_entrant_id].some((e) => e !== null && players.includes(e)),
  );
  expect(second, "a later round's match sharing a player with the first").toBeDefined();
  for (const [f, at, court] of [
    [first, day, venue.courts[0]!.id],
    [second!, day + 30 * 60_000, venue.courts[1]!.id],
  ] as const) {
    const patched = await apiJson(request, `/api/v1/fixtures/${f.id}`, "PATCH", { scheduled_at: new Date(at).toISOString(), court_id: court });
    expect(patched.status, `placing ${f.id}`).toBeLessThan(300);
  }

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(await divisionPath(page.request, divisionId, "/schedule?tab=board"));
  const board = page.getByTestId("schedule-board");
  const toggle = page.getByTestId("board-fullscreen");
  // The scroller around the grid's table: the box whose own height full screen changes.
  const grid = page.getByRole("table", { name: /^Schedule board/ }).locator("xpath=..");
  const badge = page.getByRole("button", { name: /conflicts? — open the list/ });
  const conflicts = page.getByRole("region", { name: "Schedule conflicts" });
  await expect(toggle).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Ash").first()).toBeVisible();
  await expect(badge).toBeVisible({ timeout: 15_000 });

  // Normal: the site header is on top, and the toggle offers full screen.
  await expect(toggle).toHaveAccessibleName("Full screen");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  expect(await headerOnTop(page)).toBe(true);
  const boardBefore = await visibleArea(page, board);
  const gridBefore = await visibleArea(page, grid);
  const gridHeightBefore = (await grid.boundingBox())!.height;
  const inertBefore = await page.locator("[inert]").count();

  // In: the board covers the window, the header is under it, the page behind does not scroll, and focus is inside the board.
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(toggle).toHaveAccessibleName("Exit full screen");
  await expect(board).toBeFocused();
  await expect.poll(() => headerOnTop(page)).toBe(false);
  expect(await board.boundingBox()).toEqual({ x: 0, y: 0, width: 1280, height: 800 });
  expect(await visibleArea(page, board)).toBeGreaterThan(boardBefore);
  expect(await visibleArea(page, grid)).toBeGreaterThan(gridBefore);
  // The grid itself is taller (it fills the window), not just moved up the page.
  expect((await grid.boundingBox())!.height).toBeGreaterThan(gridHeightBefore);
  expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe("hidden");
  // The page behind is out of reach: Shift+Tab from the board does not land on the division tabs or the site header. Nothing before
  // the board can take focus, so the browser takes it (as from a modal dialog), and the next Shift+Tab comes round to the board's
  // last control.
  await page.keyboard.press("Shift+Tab");
  expect(await focusIs(page)).toBe("browser");
  await page.keyboard.press("Shift+Tab");
  expect(await focusIs(page)).toBe("board");

  // Two panels open, the Move panel over the conflicts panel. The conflicts panel starts below the view row, so the Exit button
  // is still what is painted at its own spot.
  await badge.click();
  await expect(conflicts).toBeVisible();
  const toggleBox = (await toggle.boundingBox())!;
  expect((await conflicts.boundingBox())!.y).toBeGreaterThanOrEqual(toggleBox.y + toggleBox.height);
  expect(await onTop(toggle)).toBe(true);
  await page.locator(`[data-fixture-id="${first.id}"] button[aria-pressed]`).click();
  const move = page.getByRole("dialog", { name: /^Move / });
  await expect(move).toBeVisible();

  // Esc closes the Move panel only (it is a dialog, so it closes itself): the conflicts panel and full screen stay.
  await page.keyboard.press("Escape");
  await expect(move).toHaveCount(0);
  await expect(conflicts).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");

  // Esc again, focus on the grid and not in the panel: the conflicts panel closes, full screen stays.
  expect(await conflicts.evaluate((el) => el.contains(document.activeElement))).toBe(false);
  await page.keyboard.press("Escape");
  await expect(conflicts).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  expect(await headerOnTop(page)).toBe(false);

  // Nothing open: Esc leaves, focus is back on the toggle, the header is on top again and the page scrolls again.
  await page.keyboard.press("Escape");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(toggle).toBeFocused();
  await expect.poll(() => headerOnTop(page)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe("");
  // Nothing is left inert: the site header takes focus again.
  expect(await page.locator("[inert]").count()).toBe(inertBefore);
  const headerLink = page.locator("header.app-gantry a").first();
  await headerLink.focus();
  await expect(headerLink).toBeFocused();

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
