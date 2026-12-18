import { test, expect, type Page } from "@playwright/test";
import { apiJson, divisionPath, expectNoHorizontalScroll } from "./helpers";
import { instantAt, DAY, seedExactTimesBoard } from "./board-exact-times-kit";

// Schedule board, exact times (batch Tasks 5 to 7). The grid draws every match at the minute it really starts for the minutes it really
// lasts, on rows the organiser sizes (5, 10, 15 or 30 minutes); the move panel takes any minute and locks it.
//
// Only the browser can see this: the geometry is arithmetic on measured row heights, and "a card is reachable" is a hit test. The pure
// parts (`minute-layout.ts`) are unit tested; what is proven here is that the real board uses them.

/** The y of the row line labelled `hhmm`, and the height of one row, both measured off the page. */
async function rowLine(page: Page, hhmm: string): Promise<{ y: number; rowHeight: number }> {
  const label = page.locator(`[data-row-label="${hhmm}"]`);
  await expect(label, `a row labelled ${hhmm}`).toHaveCount(1);
  const labels = page.locator("[data-row-label]");
  const all = await labels.evaluateAll((els) => els.map((e) => ({ t: e.getAttribute("data-row-label")!, y: e.getBoundingClientRect().y })));
  const i = all.findIndex((l) => l.t === hhmm);
  expect(i, `row ${hhmm} found`).toBeGreaterThanOrEqual(0);
  expect(i + 1, "there is a next row").toBeLessThan(all.length);
  return { y: all[i]!.y, rowHeight: all[i + 1]!.y - all[i]!.y };
}

test("the grid draws a match at its real minute, on the row size the organiser chose, and remembers it", async ({ page, request }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const seed = await seedExactTimesBoard(request);

  await page.goto(await divisionPath(page.request, seed.divisionId, "/schedule?tab=board"));
  const card = page.locator(`[data-fixture-id="${seed.m0920}"]`).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  const control = page.getByTestId("board-row-size");
  await expect(control.locator("[data-row]")).toHaveCount(4);
  await expect(control.locator('[data-row="15"]'), "15 minutes is the default").toHaveAttribute("aria-pressed", "true");

  // 09:20 is 5 minutes into the 09:15 row: a third of a row at 15-minute rows, a whole row at 5. The row height is measured from two
  // row lines, never a typed constant.
  let rowsSeen = 0;
  for (const rowMinutes of [15, 5] as const) {
    await control.locator(`[data-row="${rowMinutes}"]`).click();
    await expect(control.locator(`[data-row="${rowMinutes}"]`)).toHaveAttribute("aria-pressed", "true");
    await card.scrollIntoViewIfNeeded();
    const { y, rowHeight } = await rowLine(page, "09:15");
    const box = (await card.boundingBox())!;
    // Within 1px: a collapsed table border (the header's court cells are 2px under a 1px time cell) shifts the body by half a pixel.
    expect(Math.abs(box.y - (y + (5 / rowMinutes) * rowHeight)), `${rowMinutes}-minute rows: the card starts 5 minutes into the 09:15 row`).toBeLessThanOrEqual(1);
    expect(Math.abs(box.height - (30 / rowMinutes) * rowHeight), `${rowMinutes}-minute rows: 30 minutes tall`).toBeLessThanOrEqual(1);
    await expect(card).toContainText("09:20");
    rowsSeen += await page.locator("[data-row-label]").count();
  }
  expect(rowsSeen, "the grid drew rows").toBeGreaterThan(0);

  // The size is remembered on this device.
  await page.reload();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("board-row-size").locator('[data-row="5"]')).toHaveAttribute("aria-pressed", "true");

  // Two matches that overlap on one court (09:20 and 09:40, each 30 minutes) are both reachable: the hit test at each centre lands on its own card.
  const other = page.locator(`[data-fixture-id="${seed.m0940}"]`).first();
  await expect(other).toBeVisible();
  for (const [id, loc] of [
    [seed.m0920, card],
    [seed.m0940, other],
  ] as const) {
    await loc.scrollIntoViewIfNeeded();
    const b = (await loc.boundingBox())!;
    const hit = await page.evaluate(
      ([x, y]) => document.elementFromPoint(x!, y!)?.closest("[data-fixture-id]")?.getAttribute("data-fixture-id") ?? null,
      [b.x + b.width / 2, b.y + b.height / 2],
    );
    expect(hit, `the centre of ${id} hits ${id}`).toBe(id);
  }
  const a = (await card.boundingBox())!;
  const b = (await other.boundingBox())!;
  expect(Math.abs(a.x - b.x), "the two overlapping cards sit side by side, not one over the other").toBeGreaterThan(a.width / 2);

  // Agenda and By division print the stored start too, not a row's label: Agenda heads the 09:20 match with 09:20, and a lane's card says it.
  const density = page.getByRole("group", { name: "Board density" });
  await density.getByRole("button", { name: "Agenda", exact: true }).click();
  await expect(page.getByRole("heading", { name: "09:20", exact: true })).toBeVisible();
  await density.getByRole("button", { name: "By division", exact: true }).click();
  await expect(page.locator(`[data-fixture-id="${seed.m0920}"]`).first()).toContainText("09:20");
  await page.getByRole("group", { name: "Board density" }).getByRole("button", { name: "Grid", exact: true }).click();
  await expect(card).toBeVisible();

  // Tap-to-assign: a picked match placed on a 5-minute row is proposed that row's start (12:05 here), and stored exactly.
  const moving = page.locator(`[data-fixture-id="${seed.m1120}"]`).first();
  await moving.getByRole("button", { pressed: false }).first().click();
  const slot = page.locator(`[data-slot="${instantAt(DAY, "12:05", seed.tz)}"]`).nth(1); // the second column is Court B
  await slot.getByRole("button").click();
  await expect
    .poll(async () => (await apiJson<{ scheduled_at: string | null }>(request, `/api/v1/fixtures/${seed.m1120}`)).data?.scheduled_at ?? null, { timeout: 20_000 })
    .toBe(instantAt(DAY, "12:05", seed.tz));
  await expectNoHorizontalScroll(page);
});

test("the move panel takes any minute, moves the match there and locks it", async ({ page, request }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const seed = await seedExactTimesBoard(request);
  const typed = instantAt(DAY, "12:07", seed.tz);

  await page.goto(await divisionPath(page.request, seed.divisionId, "/schedule?tab=board"));
  // Pick the 11:20 match on Court B; the move panel opens for it.
  const card = page.locator(`[data-fixture-id="${seed.m1120}"]`).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.getByRole("button", { pressed: false }).first().click();
  const dialog = page.getByRole("dialog", { name: /^Move / });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Moving a match here locks it, so the automatic tools leave it alone.")).toBeVisible();

  // 12:07 is a minute no row size reaches (the rows are 15 minutes), typed into the one free time field.
  const time = dialog.getByLabel("Time", { exact: true });
  await expect(time).toHaveAttribute("type", "time");
  await time.fill("12:07");
  await dialog.getByRole("button", { name: "Move", exact: true }).click();

  await expect
    .poll(async () => (await apiJson<{ scheduled_at: string; schedule_locked: boolean }>(request, `/api/v1/fixtures/${seed.m1120}`)).data, { timeout: 20_000 })
    .toMatchObject({ scheduled_at: typed, schedule_locked: true });
  // The card is drawn there, says 12:07, and carries the lock mark.
  await expect(card).toContainText("12:07", { timeout: 20_000 });
  await expect(card.getByRole("button", { name: /^Unlock/ })).toBeVisible();
});

test("taking a locked match off the board clears its lock", async ({ page, request }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const seed = await seedExactTimesBoard(request);

  await page.goto(await divisionPath(page.request, seed.divisionId, "/schedule?tab=board"));
  const card = page.locator(`[data-fixture-id="${seed.m1120}"]`).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.getByRole("button", { pressed: false }).first().click();
  const dialog = page.getByRole("dialog", { name: /^Move / });
  await dialog.getByLabel("Time", { exact: true }).fill("12:07");
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect
    .poll(async () => (await apiJson<{ schedule_locked: boolean }>(request, `/api/v1/fixtures/${seed.m1120}`)).data?.schedule_locked, { timeout: 20_000 })
    .toBe(true);

  // Pick it again and remove it: it is no longer on the board, so a lock on it would pin nothing.
  await expect(card).toContainText("12:07", { timeout: 20_000 });
  await card.getByRole("button", { pressed: false }).first().click();
  await page.getByTestId("move-panel-remove").click();
  await expect
    .poll(async () => (await apiJson<{ scheduled_at: string | null; schedule_locked: boolean }>(request, `/api/v1/fixtures/${seed.m1120}`)).data, { timeout: 20_000 })
    .toMatchObject({ scheduled_at: null, schedule_locked: false });
});
