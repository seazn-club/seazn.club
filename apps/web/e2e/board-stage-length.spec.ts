import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TAG, apiJson, divisionPath, expectNoHorizontalScroll, seedVenueWithCourts } from "./helpers";
import { instantAt, DAY } from "./board-exact-times-kit";

// Match length by stage (batch Tasks 8 to 11). A division of two stages plays the first at the division's 10 minutes and the second at a
// length of its own: the setting sits under Match length on the Times tab, is stored by stage, and the real board draws that stage's cards
// at that length. Only the browser can see the second half: the heights are measured off the page, never typed.

const UI_EN: Record<string, string> = JSON.parse(
  readFileSync(fileURLToPath(new URL("../src/dictionaries/en/ui.json", import.meta.url)), "utf8"),
);
const SAVED = UI_EN["boardset.saved"]!;
const STAGE_TITLE = UI_EN["schedule.stageLengths.title"]!;
const INVALID = UI_EN["schedule.stageLengths.invalid"]!.replace("{max}", "1440");

interface Seed {
  divisionId: string;
  groupsId: string;
  finalId: string;
  groupFixture: string;
  finalFixture: string;
}

async function stageLengthsOf(request: APIRequestContext, divisionId: string): Promise<Record<string, number> | undefined> {
  const res = await apiJson<{ config: { stageMatchMinutes?: Record<string, number> } }>(
    request,
    `/api/v1/divisions/${divisionId}/schedule-settings`,
    "GET",
  );
  expect(res.status, JSON.stringify(res.error)).toBe(200);
  return res.data!.config.stageMatchMinutes;
}

/** One division of four players with two league stages, "Groups" and "Final", each of six matches, on two courts at the division's 10 minutes.
 *  The Groups matches sit from 09:00, the Final's from 11:00, every one on a 30-minute grid so they are legal at 10 or 20 minutes. */
async function seedTwoStages(request: APIRequestContext): Promise<Seed> {
  const rand = Math.random().toString(36).slice(2, 6);
  const { courts } = await seedVenueWithCourts(request, ["Court A", "Court B"]);
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", {
    name: `Stage length ${TAG}-${rand}`,
    visibility: "private",
    starts_on: DAY,
    ends_on: DAY,
  });
  expect(comp.status, JSON.stringify(comp.error)).toBeLessThan(300);
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
    name: "Open",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  const divisionId = div.data!.id;
  await apiJson(
    request,
    `/api/v1/divisions/${divisionId}/entrants`,
    "POST",
    ["Ada", "Bay", "Cy", "Dot"].map((n, i) => ({ kind: "individual", display_name: n, seed: i + 1 })),
  );
  const put = await apiJson<{ tz: string }>(request, `/api/v1/divisions/${divisionId}/schedule-settings`, "PUT", {
    config: {
      startAt: `${DAY}T09:00:00.000Z`,
      matchMinutes: 10,
      gapMinutes: 0,
      courts: courts.map((c) => c.id),
      perEntrantMinRest: 0,
      blackouts: [],
      sessionWindows: [],
    },
  });
  expect(put.status, JSON.stringify(put.error)).toBeLessThan(300);
  const tz = put.data!.tz;

  const stageIds: string[] = [];
  const fixtureIds: string[][] = [];
  for (const [seq, name] of [
    [1, "Groups"],
    [2, "Final"],
  ] as const) {
    const stage = await apiJson<{ id: string }>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", { seq, kind: "league", name });
    expect(stage.status, JSON.stringify(stage.error)).toBeLessThan(300);
    const gen = await apiJson<{ fixtures: { id: string; round_no: number }[] }>(request, `/api/v1/stages/${stage.data!.id}/generate`, "POST");
    expect(gen.status, `generate ${name}: ${JSON.stringify(gen.error)}`).toBeLessThan(300);
    expect(gen.data!.fixtures, `${name} has six matches`).toHaveLength(6);
    stageIds.push(stage.data!.id);
    fixtureIds.push(gen.data!.fixtures.map((f) => f.id));
  }

  // Three matches a stage, on the half hours, alternating the two courts (only the first of each is read by the specs below).
  const hours = [
    ["09:00", "09:00", "09:30", "09:30", "10:00", "10:00"],
    ["11:00", "11:00", "11:30", "11:30", "12:00", "12:00"],
  ];
  for (const [i, stageId] of stageIds.entries()) {
    const applied = await apiJson(request, `/api/v1/stages/${stageId}/schedule/apply`, "POST", {
      assignments: fixtureIds[i]!.map((id, k) => ({ fixture_id: id, scheduled_at: instantAt(DAY, hours[i]![k]!, tz), court_id: courts[k % 2]!.id })),
      source: "auto",
    });
    expect(applied.status, `apply stage ${i + 1}: ${applied.error?.code ?? ""} ${applied.error?.message ?? ""}`).toBeLessThan(300);
  }
  return { divisionId, groupsId: stageIds[0]!, finalId: stageIds[1]!, groupFixture: fixtureIds[0]![0]!, finalFixture: fixtureIds[1]![0]! };
}

const heightOf = async (page: Page, fixtureId: string): Promise<number> => {
  const card = page.locator(`[data-fixture-id="${fixtureId}"]`).first();
  await expect(card, `the card of ${fixtureId} is on the board`).toBeVisible({ timeout: 30_000 });
  await card.scrollIntoViewIfNeeded();
  return (await card.boundingBox())!.height;
};

test("a stage with its own match length: set it, save it, reload, and the board draws that stage's cards at it", async ({ page, request }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const seed = await seedTwoStages(request);
  const settingsUrl = await divisionPath(page.request, seed.divisionId, "/schedule?tab=settings");
  const boardUrl = await divisionPath(page.request, seed.divisionId, "/schedule?tab=board");

  // Nothing set: the block is closed under Match length, and both stages' cards are the same height.
  await page.goto(settingsUrl);
  await expect(page.getByTestId("settings-match-minutes")).toHaveValue("10");
  const toggle = page.getByTestId("stage-match-lengths-toggle");
  await expect(toggle).toHaveText(STAGE_TITLE);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("stage-match-length")).toHaveCount(0);
  await page.goto(boardUrl);
  const groupsBefore = await heightOf(page, seed.groupFixture);
  const finalBefore = await heightOf(page, seed.finalFixture);
  expect(groupsBefore, "the cards have a height").toBeGreaterThan(0);
  expect(Math.abs(finalBefore - groupsBefore), "with no stage length both stages draw at the division's").toBeLessThanOrEqual(1);

  // Set 20 on the Final only. A wrong entry is marked and nothing is saved over it.
  await page.goto(settingsUrl);
  await toggle.click();
  const rows = page.getByTestId("stage-match-length");
  await expect(rows, "one row per stage").toHaveCount(2);
  await expect(rows.nth(0)).toHaveAttribute("placeholder", "10");
  const finalRow = page.locator(`[data-testid="stage-match-length"][data-stage-id="${seed.finalId}"]`);
  await finalRow.fill("0");
  await expect(page.getByTestId("stage-match-length-error")).toHaveText(INVALID);
  // Folded away with the wrong entry still in it: the reason stays on screen, and Save still refuses it.
  await toggle.click();
  await expect(rows).toHaveCount(0);
  await page.getByRole("button", { name: /^Save/i }).click();
  await expect(page.getByTestId("stage-match-length-error"), "a folded block still says why").toBeVisible();
  await expect(page.getByText(SAVED), "an invalid length is not saved").toHaveCount(0);
  expect(await stageLengthsOf(request, seed.divisionId)).toBeUndefined();
  await toggle.click();
  await finalRow.fill("20");
  await expect(page.getByTestId("stage-match-length-error")).toHaveCount(0);
  await page.getByRole("button", { name: /^Save/i }).click();
  await expect(page.getByText(SAVED)).toBeVisible();
  expect(await stageLengthsOf(request, seed.divisionId), "stored by stage id, for the Final only").toEqual({ [seed.finalId]: 20 });

  // Reload: the block opens itself, the Final's box shows 20 and the Groups' stays empty on the division's 10.
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(`[data-testid="stage-match-length"][data-stage-id="${seed.finalId}"]`)).toHaveValue("20");
  await expect(page.locator(`[data-testid="stage-match-length"][data-stage-id="${seed.groupsId}"]`)).toHaveValue("");

  // The board: the Final's card is twice as tall as a Groups card (measured).
  await page.goto(boardUrl);
  const groups = await heightOf(page, seed.groupFixture);
  const final = await heightOf(page, seed.finalFixture);
  expect(Math.abs(groups - groupsBefore), "the Groups card did not change").toBeLessThanOrEqual(1);
  expect(Math.abs(final - 2 * groups), `the Final card (${final}px) is twice the Groups card (${groups}px)`).toBeLessThanOrEqual(1);
  await expectNoHorizontalScroll(page);

  // Clear it: back to the division's length, and the stored entry is gone.
  await page.goto(settingsUrl);
  await page.locator(`[data-testid="stage-match-length"][data-stage-id="${seed.finalId}"]`).fill("");
  await page.getByRole("button", { name: /^Save/i }).click();
  await expect(page.getByText(SAVED)).toBeVisible();
  expect(await stageLengthsOf(request, seed.divisionId), "clearing removes the entry, it does not store 0").toBeUndefined();
  await page.goto(boardUrl);
  const finalAfter = await heightOf(page, seed.finalFixture);
  expect(Math.abs(finalAfter - groupsBefore), "back to the division's length").toBeLessThanOrEqual(1);
});

test("a division left with one stage still shows its stored length, and clearing it removes it", async ({ page, request }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const seed = await seedTwoStages(request);
  const read = await apiJson<{ config: Record<string, unknown> }>(request, `/api/v1/divisions/${seed.divisionId}/schedule-settings`, "GET");
  const put = await apiJson(request, `/api/v1/divisions/${seed.divisionId}/schedule-settings`, "PUT", {
    config: { ...read.data!.config, stageMatchMinutes: { [seed.groupsId]: 20 } },
  });
  expect(put.status, JSON.stringify(put.error)).toBeLessThan(300);
  const gone = await apiJson(request, `/api/v1/stages/${seed.finalId}`, "DELETE");
  expect(gone.status, JSON.stringify(gone.error)).toBeLessThan(300);

  await page.goto(await divisionPath(page.request, seed.divisionId, "/schedule?tab=settings"));
  const row = page.getByTestId("stage-match-length");
  await expect(row, "the one stage's row, open on its stored length").toHaveValue("20");
  const save = async () => {
    const stored = page.waitForResponse((r) => r.url().endsWith("/schedule-settings") && r.request().method() === "PUT");
    await page.getByRole("button", { name: /^Save/i }).click();
    expect((await stored).status()).toBeLessThan(300);
  };
  await row.fill("");
  await save();
  expect(await stageLengthsOf(request, seed.divisionId), "cleared").toBeUndefined();
  // The box stays for the rest of the visit, and what is typed into it is still saved.
  await row.fill("15");
  await save();
  expect(await stageLengthsOf(request, seed.divisionId)).toEqual({ [seed.groupsId]: 15 });
});

// Pictures for the sign-off page, only when asked for: STL_SHOTS=<directory> writes the setting and the board (two stages, two lengths).
test("pictures of the setting and of the board", async ({ page, request }) => {
  test.skip(!process.env.STL_SHOTS, "pictures are taken only when STL_SHOTS names a directory");
  test.setTimeout(240_000);
  const dir = process.env.STL_SHOTS!;
  const seed = await seedTwoStages(request);
  const read = await apiJson<{ config: Record<string, unknown> }>(request, `/api/v1/divisions/${seed.divisionId}/schedule-settings`, "GET");
  const put = await apiJson(request, `/api/v1/divisions/${seed.divisionId}/schedule-settings`, "PUT", {
    config: { ...read.data!.config, stageMatchMinutes: { [seed.finalId]: 20 } },
  });
  expect(put.status, JSON.stringify(put.error)).toBeLessThan(300);
  const boardUrl = await divisionPath(page.request, seed.divisionId, "/schedule?tab=board");
  const settingsUrl = await divisionPath(page.request, seed.divisionId, "/schedule?tab=settings");
  for (const width of [1280, 768, 320] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(boardUrl);
    // A phone opens on the Agenda (a list, no heights): the picture is of the Grid, which is where a card's length shows.
    await page.getByRole("group", { name: "Board density" }).getByRole("button", { name: "Grid", exact: true }).click();
    await heightOf(page, seed.finalFixture);
    await expectNoHorizontalScroll(page);
    await page.screenshot({ path: `${dir}/board-${width}.png` });
  }
  for (const width of [1280, 768, 320] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(settingsUrl);
    await expect(page.getByTestId("stage-match-lengths-toggle")).toHaveAttribute("aria-expanded", "true");
    await page.getByTestId("stage-match-lengths").scrollIntoViewIfNeeded();
    await expectNoHorizontalScroll(page);
    await page.screenshot({ path: `${dir}/setting-${width}.png` });
    // Folded with a wrong entry: the reason stays under the closed block.
    await page.locator(`[data-testid="stage-match-length"][data-stage-id="${seed.finalId}"]`).fill("0");
    await page.getByTestId("stage-match-lengths-toggle").click();
    await expect(page.getByTestId("stage-match-length-error")).toBeVisible();
    await page.getByTestId("stage-match-length-error").scrollIntoViewIfNeeded();
    await expectNoHorizontalScroll(page);
    await page.screenshot({ path: `${dir}/setting-folded-error-${width}.png` });
  }
});
