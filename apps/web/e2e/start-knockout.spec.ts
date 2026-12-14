// P1 group 3 (#1, #2): one press on the source stage's card takes a groups-to-knockout division to a draft draw. No
// "Compute proposal" step, and no Generate on the next stage first - its waiting matches are written by the press.
import { expect, test, type Locator } from "@playwright/test";
import { waitForHydration } from "./directory-kit";
import { TAG, addEntrantsViaApi, apiJson, divisionPath, expectNoHorizontalScroll, scoreFixture, stageCardOf } from "./helpers";
import { seedGroupsToKnockout } from "./helpers/start-knockout";
import { dismissCookieBanner } from "./scorepad-a11y-kit";
import { say } from "./support/w6-double-elim-kit";

const STEP_MS = 20_000;

/** A tied qualifier has no default pick: take the first name each empty row still offers, in table order. */
async function resolveTies(panel: Locator): Promise<void> {
  const selects = panel.locator("tbody select");
  const n = await selects.count();
  for (let i = 0; i < n; i++) {
    const select = selects.nth(i);
    if ((await select.inputValue()) !== "") continue;
    const value = await select.locator("option:not([value=''])").first().getAttribute("value");
    await select.selectOption(value!);
  }
}

test("groups to knockout: greyed while a game is open, then one press draws the final and Confirm names it", async ({ page }) => {
  test.setTimeout(120_000);
  const rig = await seedGroupsToKnockout(page.request, `desk-${TAG}`);
  const [first, second] = rig.matches;
  await scoreFixture(page.request, first!.id, 2, 0);

  const path = await divisionPath(page.request, rig.divisionId, "?tab=fixtures");
  await page.goto(path);
  await dismissCookieBanner(page);
  const groups = stageCardOf(page, rig.groupsId);
  const start = groups.getByTestId("stage-advance");
  await expect(start).toHaveText(say("schedule.startKnockout"), { timeout: STEP_MS });
  await expect(start).toHaveAttribute("aria-disabled", "true");
  await expect(groups.getByTestId("stage-advance-hint")).toHaveText(say("stageCard.gamesToFinish", { count: 1 }));
  await expect(groups.getByTestId("stage-complete"), "it stands in Complete stage's place").toHaveCount(0);

  // A different margin, so the two group winners do not finish level.
  await scoreFixture(page.request, second!.id, 5, 0);
  await page.reload();
  await expect(start).not.toHaveAttribute("aria-disabled", "true", { timeout: STEP_MS });
  await waitForHydration(start); // a click before hydration is a no-op
  await start.click();

  const panel = page.locator(`#progression-${rig.knockoutId}`);
  await expect(panel).toHaveAttribute("data-progression-state", "draft", { timeout: STEP_MS });
  await expect(panel).toBeInViewport();
  await expect(panel.getByTestId("progression-confirm-final")).toBeVisible();
  await expect(page.getByRole("button", { name: say("progression.computeCta") }), "no second step").toHaveCount(0);

  await panel.getByRole("button", { name: say("progression.confirmCta") }).click();
  await expect(panel).toHaveAttribute("data-progression-state", "confirmed", { timeout: STEP_MS });
  const rows = stageCardOf(page, rig.knockoutId).locator("li[data-fixture-no]");
  await expect(rows, "the final, written by the press").toHaveCount(1);
  for (const match of [first!, second!]) {
    const name = rig.names.get(match.home_entrant_id!)!;
    await expect(rows.getByText(name, { exact: false }).locator("visible=true").first()).toBeVisible();
  }
  await expect(page.getByTestId("stage-advance"), "nothing left to start").toHaveCount(0);
  await expectNoHorizontalScroll(page);
});

// P1 G3 (#169): before the first match the stage's own Generate is the one primary button; Start appears once it has written one.
test("a new division shows only Generate; after it, Start appears", async ({ page }) => {
  test.setTimeout(120_000);
  const comp = await apiJson<{ id: string }>(page.request, "/api/v1/competitions", "POST", {
    name: `One button ${TAG}`,
    ends_on: "2030-12-31",
    visibility: "private",
  });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);
  const div = await apiJson<{ id: string }>(page.request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
    name: "Open",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  expect(div.status, JSON.stringify(div.error)).toBe(201);
  const divisionId = div.data!.id;
  expect((await addEntrantsViaApi(page.request, divisionId, [`One A ${TAG}`, `One B ${TAG}`])).status).toBeLessThan(300);
  const stage = await apiJson<{ id: string }>(page.request, `/api/v1/divisions/${divisionId}/stages`, "POST", { seq: 1, kind: "league", name: "League" });
  expect(stage.status, JSON.stringify(stage.error)).toBe(201);

  await page.goto(await divisionPath(page.request, divisionId, "?tab=fixtures"));
  await dismissCookieBanner(page);
  const generate = stageCardOf(page, stage.data!.id).getByTestId("stage-generate");
  await expect(generate).toBeVisible({ timeout: STEP_MS });
  await expect(page.getByTestId("launch-start-division"), "no match yet: Generate is the one primary button").toHaveCount(0);
  await waitForHydration(generate);
  await generate.click();
  await expect(page.getByTestId("launch-start-division"), "a match exists: Start appears").toBeVisible({ timeout: STEP_MS });
  await expectNoHorizontalScroll(page);
});

test("super groups: the groups card starts the Super groups, which then offer the knockout", async ({ page }) => {
  test.setTimeout(240_000);
  const made = await apiJson<{ divisions: { id: string }[] }>(page.request, "/api/v1/competitions/from-template", "POST", {
    template_key: "super-groups",
    name: `Start Super ${TAG}`,
    ends_on: "2030-12-31",
    visibility: "private",
    sport_key: "generic",
    variant_key: "score",
    entrant_kind: "individual",
    entrant_count: 12,
  });
  expect(made.status, JSON.stringify(made.error)).toBe(201);
  const divisionId = made.data!.divisions[0]!.id;
  const field = await apiJson<{ id: string }[]>(
    page.request,
    `/api/v1/divisions/${divisionId}/entrants`,
    "POST",
    Array.from({ length: 12 }, (_, i) => ({ kind: "individual", display_name: `Super P${i + 1}`, seed: i + 1 })),
  );
  expect(field.status, JSON.stringify(field.error)).toBe(201);
  const seedOf = new Map(field.data!.map((e, i) => [e.id, i + 1]));
  const stages = (await apiJson<{ id: string; seq: number; name: string }[]>(page.request, `/api/v1/divisions/${divisionId}/stages`))
    .data!.slice()
    .sort((a, b) => a.seq - b.seq);
  expect(stages, "premise: groups, Super groups, knockout").toHaveLength(3);
  const [groups, superGroups] = stages;
  expect((await apiJson(page.request, `/api/v1/stages/${groups!.id}/generate`, "POST")).status).toBe(200);
  expect((await apiJson(page.request, `/api/v1/divisions/${divisionId}/start`, "POST")).status).toBe(200);
  const rows = (
    await apiJson<{ id: string; stage_id: string; home_entrant_id: string | null; away_entrant_id: string | null }[]>(
      page.request,
      `/api/v1/divisions/${divisionId}/fixtures`,
    )
  ).data!.filter((f) => f.stage_id === groups!.id);
  expect(rows.length, "anti-vacuity: the groups have matches").toBeGreaterThan(0);
  for (const f of rows) {
    const home = seedOf.get(f.home_entrant_id!)!;
    const away = seedOf.get(f.away_entrant_id!)!;
    // The better seed wins, by a margin that depends on who lost.
    await scoreFixture(page.request, f.id, home < away ? 40 - away : 0, home < away ? 0 : 40 - home);
  }

  await page.goto(await divisionPath(page.request, divisionId, "?tab=fixtures"));
  await dismissCookieBanner(page);
  const start = stageCardOf(page, groups!.id).getByTestId("stage-advance");
  await expect(start).toHaveText(say("schedule.startNextGroups", { stage: superGroups!.name }), { timeout: STEP_MS });
  await waitForHydration(start);
  await start.click();

  const panel = page.locator(`#progression-${superGroups!.id}`);
  await expect(panel).toHaveAttribute("data-progression-state", "draft", { timeout: STEP_MS });
  await expect(panel.getByTestId("progression-confirm-final")).toBeVisible();
  await expect(page.getByRole("button", { name: say("progression.computeCta") })).toHaveCount(0);
  await resolveTies(panel);
  await panel.getByRole("button", { name: say("progression.confirmCta") }).click();
  await expect(panel).toHaveAttribute("data-progression-state", "confirmed", { timeout: STEP_MS });

  // The next link of the chain: the Super groups card offers the knockout, greyed until its own games are in.
  const next = stageCardOf(page, superGroups!.id).getByTestId("stage-advance");
  await expect(next).toHaveText(say("schedule.startKnockout"), { timeout: STEP_MS });
  await expect(next).toHaveAttribute("aria-disabled", "true");
  await expectNoHorizontalScroll(page);
});
