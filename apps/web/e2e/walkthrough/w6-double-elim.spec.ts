// ONE organiser runs a badminton DOUBLE ELIMINATION of eight with the grand-final reset ON, from the division builder to a crowned champion on the public page, and the system's own record
// agrees with what was done. W6 double elimination app PR B, Task 15 (the walkthrough this PR owns; design 2026-11-23-format-matrix-w6-double-elim-design.md section 6.3).
//
// THE JOURNEY (desktop, 1280).
//   1. The division builder, template "Double elimination": the Grand final control opens at "Reset if needed" (R24), and Create writes that choice onto the stage.
//   2. Eight entrants are entered; Generate is pressed on the Fixtures tab. The run sheet lists the reset as an "If needed" row in a round of its own, and the stage's Bracket tree draws the dashed
//      "If needed" tile under its Reset caption. The division is Started.
//   3. A no-show in winners' round 1 is recorded in the console's forfeit dialog (a walkover): the absent side DROPS - it is seated in losers' 1.1, not out - and the opponent advances.
//   4. The field is played to the grand final; the LOSERS' champion wins it, so the reset is owed: both finalists are seated in it.
//   5. The reset is played; the organiser's Complete ends the stage; the Grand final control is read-only.
//   6. The public live page crowns ONE champion (the reset's winner) and draws the played reset; the hub's Knockout tab agrees.
//
// WHAT IS A REACH AND WHAT IS THE TEST (README rule). The competition, the eight entrants and every scorer's result are REACHES over the v1 API (the pad has its own walkthroughs). The builder, Generate,
// Start, the forfeit dialog, Complete and the public pages are DRIVEN IN THE BROWSER, and each claim is read back from the record.
//
// WHAT THE BRIEF EXPECTED AND THE PRODUCT DOES NOT DO. The brief listed "the shared 5th and 7th places (the chip, never 5=)" on the public page. No page mounts a places table for a bracket stage
// (the live page, the embed and the hub draw the BRACKET; the division page lists league, group and Swiss stages only), so the chip is on no screen (Task 3's recorded finding, e2e `X-FR-7`). This
// walkthrough asserts what the page DOES show: the champion and the bracket with the played reset. The places are the standings export's and the API's.
//
// EXPECTED VALUES are the dictionaries the product renders (`say`) and the stored rows (who the lanes' last lines name as the finalists), never the product's own tables.
//
// SCREENSHOTS. One picture per screen is attached to the test result (`testInfo.attach`), so it lands in the CI run's Playwright artifact and nothing is ever written into the repo.
import { expect, test, type APIRequestContext, type Locator, type Page, type TestInfo } from "@playwright/test";
import { TAG, activeOrg, apiJson, divisionPath, expectNoHorizontalScroll, fixturePath, pickBuilderSport, showAllFormats, stageCardOf } from "../helpers";
import { openMatchActions } from "../helpers/match-actions";
import { dismissCookieBanner } from "../scorepad-a11y-kit";
import { showAllFixtures } from "../support/swiss-app-a-kit";
import { playable, say, type Fx } from "../support/w6-double-elim-kit";

// ---- The budget, derived from the steps (AGENTS.md class 20) ----------------------------------------------------------------
const STEP_MS = 20_000;
/** Page loads, counted off the walk: the builder; the page after Create; the Fixtures tab (generate, start); the fixture console (forfeit); the Fixtures tab after the walkover and again with the
 *  reset owed; a reload with the reset played; a reload after Complete; the live division page (two polls allowed); its bracket tab; the hub. */
const NAVIGATIONS = 12;
/** Reaches: the competition, eight entrants (one call), the divisions and stages reads, the row reads around each step, and one scorer's result per line (a state read and the events). */
const LINES_PLAYED = 16; // the field's fourteen lines (one is walked over) plus the grand final and the reset
const REACHES = 30 + LINES_PLAYED * 6;
const REACH_MS = STEP_MS / 8;
const BUDGET_MS = Math.max(180_000, NAVIGATIONS * STEP_MS + REACHES * REACH_MS);
/** The ceiling the file owns (README: asserted as the FIRST act, never at module scope). */
const CEILING_MS = 600_000;

/** Bring an element to the middle of the viewport, so a picture shows the thing its verdict is about. */
const centre = (el: Locator) => el.evaluate((node) => node.scrollIntoView({ block: "center", inline: "nearest" }));

/** One picture of the viewport, attached to the test result under the screen's name (the CI artifact carries it). */
async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: false }), contentType: "image/png" });
}

/** The scorer's events for a two-game win, scored from the DIVISION'S OWN rules: the builder's badminton default is the 3 x 15 variant, so the kit's 21-point scores are not a reachable final here. */
async function winIn(request: APIRequestContext, fixtureId: string, setTo: number, home = true): Promise<void> {
  const won = { home: setTo, away: setTo - 5 };
  const lost = { home: setTo - 5, away: setTo };
  const game = home ? won : lost;
  for (const [type, payload] of [["core.start", {}], ["badminton.game.summary", game], ["badminton.game.summary", game]] as const) {
    const state = await apiJson<{ last_seq: number }>(request, `/api/v1/fixtures/${fixtureId}/state`);
    const res = await apiJson(request, `/api/v1/fixtures/${fixtureId}/events`, "POST", { expected_seq: state.data!.last_seq, type, payload });
    expect(res.status, `${type}: ${JSON.stringify(res.error)}`).toBeLessThan(300);
  }
}

test("W6 an organiser builds a double elimination of eight with the reset on, records a no-show that drops, plays to the grand final, plays the earned reset, completes, and the public page crowns one champion", async ({ page, request }, testInfo) => {
  // The ceiling is the test's FIRST act.
  expect(BUDGET_MS, "the derived budget stays under the file's ceiling").toBeLessThanOrEqual(CEILING_MS);
  test.setTimeout(BUDGET_MS);
  const org = await activeOrg(page);
  await page.setViewportSize({ width: 1280, height: 900 });

  // ---- Reach: a public competition ----------------------------------------------------------------------------------------
  const comp = await apiJson<{ id: string; slug: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W6 DE B walk ${TAG}`, visibility: "public" });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);

  // ---- 1. The builder: badminton, Double elimination; the Grand final control opens at "Reset if needed" ----------------------------
  await page.goto(`/o/${org.slug}/c/${comp.data!.slug}/d/new`);
  await dismissCookieBanner(page);
  const name = page.getByTestId("division-builder-name");
  await expect(name).toBeVisible({ timeout: STEP_MS });
  await name.fill(`Walk eight ${TAG}`);
  await pickBuilderSport(page, "badminton");
  await page.getByTestId("division-builder-step-format").click();
  await expect(page.getByTestId("division-builder")).toHaveAttribute("data-step", "format");
  await showAllFormats(page);
  const card = page.locator('label[data-template="double_elim"]');
  await card.click();
  await expect(card.locator("input")).toBeChecked();
  const control = page.getByTestId("grand-final-choice");
  await expect(control, "a double elimination offers the Grand final control").toBeAttached();
  await control.scrollIntoViewIfNeeded();
  await expect(control, "it opens at Reset if needed").toHaveAttribute("data-grand-final", "reset");
  await expect(control.getByTestId("grand-final-choice-note"), "and says what that means").toHaveText(say("grandFinal.resetHint"));
  const plan = page.getByTestId("division-builder-plan-entrants");
  await plan.fill("8");
  await plan.blur();
  await expectNoHorizontalScroll(page);
  await centre(control);
  await shot(page, testInfo, "01-builder-grand-final-control");
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByRole("button", { name: /create division/i }).click();
  await page.waitForURL(/\/o\/[^/]+\/c\/[^/]+\/d\/(?!new(?:$|[/?]))[^/?]+/, { timeout: STEP_MS });
  const divSlug = page.url().match(/\/d\/([^/?]+)/)![1]!;
  const divs = await apiJson<{ id: string; slug: string }[]>(request, `/api/v1/competitions/${comp.data!.id}/divisions`);
  const divisionId = divs.data!.find((d) => d.slug === divSlug)!.id;
  const stages = (await apiJson<{ id: string; kind: string; config?: { bracketReset?: boolean } }[]>(request, `/api/v1/divisions/${divisionId}/stages`)).data!;
  expect(stages.map((s) => s.kind), "the builder wrote one double-elimination stage").toEqual(["double_elim"]);
  expect(stages[0]!.config?.bracketReset, "the stage holds what the control showed: the reset on").toBe(true);
  const stageId = stages[0]!.id;
  const division = await apiJson<{ config?: { setTo?: number; bestOf?: number } }>(request, `/api/v1/divisions/${divisionId}`);
  const setTo = division.data?.config?.setTo;
  expect([typeof setTo, division.data?.config?.bestOf], "premise: the division's own rules say how a game is won (best of three)").toEqual(["number", 3]);
  await dismissCookieBanner(page);
  await shot(page, testInfo, "02-division-created");

  // Reach: eight entrants, seeded 1..8.
  const added = await apiJson<{ id: string; seed: number; display_name: string }[]>(
    request,
    `/api/v1/divisions/${divisionId}/entrants`,
    "POST",
    Array.from({ length: 8 }, (_, i) => ({ kind: "individual", display_name: `Walk P${i + 1} ${TAG}`, seed: i + 1 })),
  );
  expect(added.status, JSON.stringify(added.error)).toBe(201);
  const nameOf = (id: string) => added.data!.find((e) => e.id === id)!.display_name;
  const rows = async (): Promise<Fx[]> => ((await apiJson<Fx[]>(request, `/api/v1/divisions/${divisionId}/fixtures`)).data ?? []).filter((f) => f.stage_id === stageId);
  const stageStatus = async () => (await apiJson<{ id: string; status: string }[]>(request, `/api/v1/divisions/${divisionId}/stages`)).data?.find((s) => s.id === stageId)?.status;

  // ---- 2. Generate, in the browser: fifteen lines, the reset listed as "If needed" ---------------------------------------------------
  await page.goto(await divisionPath(request, divisionId, "?tab=fixtures"));
  await dismissCookieBanner(page);
  const generate = page.getByTestId("stage-generate");
  await expect(generate, "before Generate the stage has no fixtures").toBeVisible({ timeout: STEP_MS });
  await generate.click();
  await showAllFixtures(page);
  await expect(page.getByTestId("stage-run-sheet")).toBeVisible({ timeout: STEP_MS });
  const drawn = await rows();
  expect(drawn.length, "an eight draws fourteen lines and the reset").toBe(14 + 1);
  const reset0 = drawn.find((f) => f.ext_key === "gf-reset")!;
  expect([reset0.status, [reset0.home_entrant_id, reset0.away_entrant_id].filter((x) => x !== null).length], "the reset is 'if needed': scheduled, nobody seated").toEqual(["scheduled", 0]);
  const resetRow = page.locator(`li[data-fixture-no="${reset0.fixture_no}"]`);
  await expect(resetRow, "the run sheet lists the reset as 'If needed'").toContainText(say("fixture.status.ifNeeded"), { timeout: STEP_MS });
  const tree = page.locator(`#bracket-${stageId}`).getByTestId("bracket-panel-de");
  await expect(tree.getByTestId("bracket-reset-if-needed"), "the stage's tree draws the dashed tile").toBeAttached({ timeout: STEP_MS });
  await expect(tree.getByText(say("bracket.reset"), { exact: true }), "under its Reset caption").toHaveCount(1);
  await expectNoHorizontalScroll(page);
  await shot(page, testInfo, "03-fixtures-after-generate");
  await centre(resetRow);
  await shot(page, testInfo, "03b-run-sheet-reset-if-needed");
  await stageCardOf(page, stageId).getByTestId("stage-tool-bracket").click();
  await expect(tree.getByTestId("bracket-reset-if-needed")).toBeVisible();
  await shot(page, testInfo, "04-bracket-tree-if-needed");

  // Start, in the browser
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByTestId("launch-start-division").click();
  await page.getByTestId("start-confirm").getByTestId("start-confirm-confirm").click();
  await expect(page.getByTestId("launch-start-division"), "started: no Start button").toHaveCount(0, { timeout: STEP_MS });
  expect((await apiJson<{ status: string }>(request, `/api/v1/divisions/${divisionId}`)).data?.status).toBe("active");

  // ---- 3. A no-show in winners' round 1, recorded in the forfeit dialog: the absent side DROPS --------------------------------------
  const wb11 = (await rows()).find((f) => f.ext_key === "wb-r0-i0")!;
  const absent = wb11.away_entrant_id!;
  const present = wb11.home_entrant_id!;
  expect([typeof absent, typeof present], "premise: WB 1.1 is seated on both sides").toEqual(["string", "string"]);
  await page.goto(await fixturePath(request, wb11.id));
  await openMatchActions(page);
  await page.getByTestId("score-forfeit").click({ timeout: STEP_MS });
  const dialog = page.getByTestId("forfeit-dialog");
  await expect(dialog).toBeVisible({ timeout: STEP_MS });
  await dialog.getByTestId("forfeit-who-away").click();
  await dialog.getByTestId("forfeit-why-walkover").check();
  await expect(dialog.getByTestId("forfeit-preview"), "the credited score names the absent side").toContainText(nameOf(absent));
  await expect(dialog.getByTestId("forfeit-confirm")).toHaveText(say("forfeitDialog.confirm.walkover"));
  await shot(page, testInfo, "05-forfeit-dialog");
  await dialog.getByTestId("forfeit-confirm").click();
  await expect(page.getByTestId("score-forfeit"), "decided: no Forfeit offered").toHaveCount(0, { timeout: STEP_MS });
  const dropped = await rows();
  const lb11 = dropped.find((f) => f.ext_key === "lb-r0-i0")!;
  const wb21 = dropped.find((f) => f.ext_key === "wb-r1-i0")!;
  expect([lb11.home_entrant_id, lb11.away_entrant_id], "the absent side holds a seat in LB 1.1: one loss, not out").toContain(absent);
  expect([wb21.home_entrant_id, wb21.away_entrant_id], "the opponent advanced to WB 2.1").toContain(present);
  expect([wb21.home_entrant_id, wb21.away_entrant_id], "and the absent side is not there").not.toContain(absent);
  await page.goto(await divisionPath(request, divisionId, "?tab=fixtures"));
  await showAllFixtures(page);
  await expect(page.locator(`li[data-fixture-no="${lb11.fixture_no}"]`), "the run sheet names the absent side in LB 1.1").toContainText(nameOf(absent), { timeout: STEP_MS });
  await centre(page.locator(`li[data-fixture-no="${lb11.fixture_no}"]`));
  await shot(page, testInfo, "06-run-sheet-after-the-no-show");

  // ---- 4. Play to the grand final; the LOSERS' champion wins it, so the reset is owed ---------------------------------------------------
  const isFinal = (f: Fx) => f.ext_key === "gf" || f.ext_key === "gf-reset";
  let played = 0;
  for (let pass = 0; pass < 40; pass++) {
    const next = (await rows()).find((f) => playable(f) && !isFinal(f));
    if (next === undefined) break;
    await winIn(request, next.id, setTo!);
    played++;
  }
  expect(played, "anti-vacuity: the field was played").toBeGreaterThan(8);
  const toGf = await rows();
  const winnerOf = (f: Fx | undefined) => (f?.outcome as { winner?: string } | null | undefined)?.winner;
  const laneFinal = (prefix: string) => toGf.filter((f) => f.ext_key?.startsWith(prefix)).sort((a, b) => b.round_no - a.round_no || b.seq_in_round - a.seq_in_round)[0];
  const wb = winnerOf(laneFinal("wb-"));
  const lb = winnerOf(laneFinal("lb-"));
  expect([typeof wb, typeof lb], "premise: both lanes' last lines are decided").toEqual(["string", "string"]);
  expect(wb, "premise: two different finalists").not.toBe(lb);
  const gf = toGf.find((f) => f.ext_key === "gf")!;
  expect(playable(gf), "premise: the grand final is seated and waiting").toBe(true);
  await winIn(request, gf.id, setTo!, gf.home_entrant_id === lb);
  const owed = (await rows()).find((f) => f.ext_key === "gf-reset")!;
  expect([owed.status, [owed.home_entrant_id, owed.away_entrant_id].sort()], "the losers' champion won: the reset is owed and seated with both finalists").toEqual(["scheduled", [lb, wb].sort()]);
  await page.goto(await divisionPath(request, divisionId, "?tab=fixtures"));
  await showAllFixtures(page);
  const owedRow = page.locator(`li[data-fixture-no="${owed.fixture_no}"]`);
  await expect(owedRow, "the run sheet's reset names both finalists").toContainText(nameOf(wb!), { timeout: STEP_MS });
  await expect(owedRow).toContainText(nameOf(lb!));
  await expect(owedRow, "and no longer says 'If needed'").not.toContainText(say("fixture.status.ifNeeded"));
  await expect(page.getByTestId("stage-complete"), "Complete waits for the owed reset").toBeDisabled();
  await expectNoHorizontalScroll(page);
  await centre(owedRow);
  await shot(page, testInfo, "07-reset-owed");
  await stageCardOf(page, stageId).getByTestId("stage-tool-bracket").click();
  await expect(tree.getByTestId("bracket-reset-if-needed"), "the dashed tile became an ordinary tile").toHaveCount(0);
  await shot(page, testInfo, "08-bracket-tree-reset-owed");

  // ---- 5. Play the reset, then Complete --------------------------------------------------------------------------------------------------
  // The WINNERS' champion wins the reset (the side that lost GF1). The reset seats GF1's winner on its home side, so a home win would crown GF1's winner and nothing below could tell
  // "the reset's winner" from "GF1's winner" (T15 review I2); which seat holds the winners' champion is read off the stored row.
  await winIn(request, owed.id, setTo!, owed.home_entrant_id === wb);
  const champion = winnerOf((await rows()).find((f) => f.ext_key === "gf-reset"));
  expect(champion, "the winners' champion won the reset").toBe(wb);
  expect(champion, "so the champion is NOT the side that won GF1").not.toBe(lb);
  await page.reload();
  await showAllFixtures(page);
  const complete = page.getByTestId("stage-complete");
  await expect(complete, "the reset is played: Complete is offered").toBeEnabled({ timeout: STEP_MS });
  await complete.click();
  await expect.poll(stageStatus, { timeout: STEP_MS, message: "Complete ended the stage" }).toBe("complete");
  await page.reload();
  await expect(page.getByTestId("stage-locked"), "the stage reads as finished").toBeAttached({ timeout: STEP_MS });
  const toggle = page.getByTestId("stage-collapse-toggle");
  await expect(toggle, "a finished stage folds into one line").toHaveAttribute("aria-expanded", "false", { timeout: STEP_MS });
  await toggle.click();
  const finished = page.getByTestId("stage-grand-final-choice");
  await expect(finished, "opened, the Grand final control is on the screen").toBeVisible({ timeout: STEP_MS });
  await expect(finished, "and it is read-only now").toHaveAttribute("data-read-only", "");
  await expect(finished.getByTestId("stage-grand-final-choice-note")).toHaveText(say("grandFinal.locked"));
  await expectNoHorizontalScroll(page);
  await centre(finished);
  await shot(page, testInfo, "09-stage-complete");

  // ---- 6. The public pages: one champion, and the bracket with the played reset ----------------------------------------------------------
  const places = await apiJson<{ standings: { stage_id: string; rows: { entrantId: string; rank: number | null }[] }[] }>(
    request,
    `/api/v1/public/orgs/${org.slug}/competitions/${comp.data!.slug}/divisions/${divSlug}/standings`,
  );
  expect(places.status, JSON.stringify(places.error)).toBe(200);
  const placed = places.data!.standings.find((x) => x.stage_id === stageId)?.rows ?? [];
  expect(placed.length, "the public document holds one row per entrant").toBe(8);
  expect(placed.filter((r) => r.rank === 1).map((r) => r.entrantId), "1st is the reset's winner, the winners' champion").toEqual([wb]);
  expect(placed.filter((r) => r.rank === 2).map((r) => r.entrantId), "2nd is GF1's winner, who lost the reset").toEqual([lb]);
  const live = `/live/${org.slug}/${comp.data!.slug}/${divSlug}`;
  await expect
    .poll(async () => {
      await page.goto(live);
      return page.getByTestId("division-title-champion").count();
    }, { timeout: 30_000, message: "the champion banner on the public division page" })
    .toBe(1);
  await expect(page.getByTestId("division-title-champion"), "the reset's winner is the champion").toContainText(nameOf(champion!));
  await expect(page.getByTestId("division-title-champion"), "and not the side that won GF1").not.toContainText(nameOf(lb!));
  await expect(page.getByTestId("division-title-vacant")).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await shot(page, testInfo, "10-public-division-champion");
  await page.goto(`${live}?tab=standings`);
  const publicTree = page.locator('[data-bracket="double-elim"]');
  await expect(publicTree, "the public bracket is on the page").toBeAttached({ timeout: STEP_MS });
  await expect(publicTree.getByText(say("bracket.reset"), { exact: true }), "it draws the reset, played").toHaveCount(1);
  await expect(publicTree.getByTestId("bracket-reset-if-needed"), "no dashed 'If needed' card: the reset was owed and played").toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await publicTree.scrollIntoViewIfNeeded();
  await shot(page, testInfo, "11-public-bracket");
  await publicTree.getByText(say("bracket.reset"), { exact: true }).scrollIntoViewIfNeeded();
  await shot(page, testInfo, "11b-public-bracket-reset-column");
  await page.goto(`/live/${org.slug}/${comp.data!.slug}?tab=knockout`);
  await expect(page.getByTestId("mh-tab-panel-knockout")).toBeVisible({ timeout: STEP_MS });
  const hubBanner = page.locator('[data-testid^="mh-knockout-champion-"]');
  await expect(hubBanner, "the hub crowns the same champion").toContainText(nameOf(champion!), { timeout: 30_000 });
  // textContent, not innerText: the banner's name paragraph is `uppercase` and innerText applies text-transform, so a mixed-case name would never be found in it
  const hubText = (await hubBanner.textContent()) ?? "";
  expect(hubText.indexOf(nameOf(lb!)), "the hub names the side that won GF1 as the one beaten").toBeGreaterThanOrEqual(0);
  expect(hubText.indexOf(nameOf(wb!)), "the winners' champion is named above it").toBeLessThan(hubText.indexOf(nameOf(lb!)));
  await expectNoHorizontalScroll(page);
  await shot(page, testInfo, "12-hub-knockout-champion");
});
