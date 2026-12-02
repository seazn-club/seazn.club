// ONE organiser runs a badminton DOUBLE ELIMINATION of five - from the division builder to a finished stage - and the system's own record
// agrees with what was done. W6 double elimination app PR A, Task 14a (inventory A).
//
// THE JOURNEY (desktop, 1280).
//   1. The builder makes a double elimination for five; the five are entered; Generate is pressed on the Fixtures tab. The run sheet shows the byes
//      and the void line the REFERENCE lists for five, and the record holds the reference's marks (3 dead lines, 1 void: LB 1.1, 1.2, 2.2).
//   2. A sixth entrant is added BEFORE Start: the banner says "unplaced", Update draw is VISIBLE (Task 12b I1: the offer used to be hidden at
//      exactly five), and Start seats them in seed 3's bye line (the lowest-seeded holder, RB4-L4).
//   3. A separate four, then a fifth entrant (a crossed frame): Start is refused by name (KO_START_NEEDS_UPDATE_DRAW), Update draw redraws,
//      Start passes.
//   4. The running six takes a late player through the rail: the Entrants note is the DOUBLE-ELIMINATION variant, the newcomer is placed on
//      the lowest-seeded bye holder, and the notice line says so. A further division holds a newcomer while its schedule is frozen: the waiting
//      strip lists them and one tap seats them.
//   5. A field of five plays to the end with auto-progress on: the stage completes on its last result over the void line with no manual Complete,
//      the final places are one to five once each, and the public page names the champion.
//
// WHAT IS A REACH AND WHAT IS THE TEST (README rule). The competition, the five entrants and every scorer's result are REACHES over the v1 API
// (the pad has its own walkthroughs). The builder, Generate / Update draw, Start, the rail's Add late player + the entrants form, the waiting
// strip's tap and the finished pages are DRIVEN IN THE BROWSER, and each claim is read back from the record.
//
// TWO MORE REACHES, NAMED (W6 app B Task 16, T60): `PATCH /api/v1/stages/{id} { bracketReset: false }` - the builder's template now writes the grand-final reset ON, and this journey's
// claims (the reference's byes and void line, the in-place reconcile at Start, the late player's seat) are the SINGLE match's, so the journey states that setting before Generate (only the
// stage's config changes; the reset-on journey is `w6-double-elim.spec.ts`) - and `PATCH /api/v1/divisions/{id}/locks { schedule_locked: true }`, the freeze the waiting strip's division starts under.
//
// EXPECTED VALUES are the reference's (`packages/reference` `doubleElimDeadLines`, through the kit's `deadOf`), the rulebook's ranks (RB6-R2,
// R5: a field of five is ranked 1st, 2nd, 3rd, 4th, 5th, each once) and the dictionaries the product renders (`say`) - never the product's own output.
import { expect, test } from "@playwright/test";
import { TAG, activeOrg, apiJson, divisionPath, expectNoHorizontalScroll, pickBuilderSport, showAllFormats } from "../helpers";
import { dismissCookieBanner } from "../scorepad-a11y-kit";
import { showAllFixtures } from "../support/swiss-app-a-kit";
import { addEntrant, byeRowsOf, deDivision, deadOf, frameOf, marksOn, playOut, say, type Fx } from "../support/w6-double-elim-kit";

// ---- The budget, derived from the steps (AGENTS.md class 20) ----------------------------------------------------------------
const STEP_MS = 20_000;
/** Page loads: builder; fixtures x3 (generate, update draw, start); entrants; fixtures; crossed division x2; late entry (fixtures, entrants);
 *  the frozen division x2; the finished division; the public page. */
const NAVIGATIONS = 14;
/** Reaches: competition, 5 entrants (one call), reads (~12), the crossed four (build + add), the frozen five (build, lock, add, start), the
 *  finished five (build, patch, start, 3 events x ~9 lines + state reads, standings). A line is three events and three state reads. */
const LINES_PLAYED = 9;
const REACHES = 40 + LINES_PLAYED * 6;
const REACH_MS = STEP_MS / 8;
const BUDGET_MS = Math.max(180_000, NAVIGATIONS * STEP_MS + REACHES * REACH_MS);
/** The ceiling the file owns (README: asserted as the FIRST act, never at module scope). The README's 90 s is the scorepad walkthroughs' own and the W4
 *  knockout walkthroughs carry 300 s; this one is five journeys in one test (fourteen page loads, ~94 reaches), so its DERIVED budget is 515 s
 *  and the ceiling is 600 s, recorded in the README budget table. The guard stays live: add a navigation or a reach and it can go red. */
const CEILING_MS = 600_000;

test("W6 an organiser builds a double elimination of five, adds a sixth before Start, fixes a crossed frame, takes a late player, and plays the field to the end", async ({ page, request }) => {
  // The ceiling is the test's FIRST act.
  expect(BUDGET_MS, "the derived budget stays under the file's ceiling").toBeLessThanOrEqual(CEILING_MS);
  test.setTimeout(BUDGET_MS);
  const org = await activeOrg(page);

  // ---- Reach: a public competition ----------------------------------------------------------------------------------------
  const comp = await apiJson<{ id: string; slug: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W6 DE walk ${TAG}`, visibility: "public" });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);

  // ---- 1. The builder: badminton, Double elimination, five entrants planned -----------------------------------------------
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/o/${org.slug}/c/${comp.data!.slug}/d/new`);
  await dismissCookieBanner(page);
  const name = page.getByTestId("division-builder-name");
  await expect(name).toBeVisible({ timeout: STEP_MS });
  await name.fill(`Walk five ${TAG}`);
  await pickBuilderSport(page, "badminton");
  await page.getByTestId("division-builder-step-format").click();
  await expect(page.getByTestId("division-builder")).toHaveAttribute("data-step", "format");
  await showAllFormats(page);
  const card = page.locator('label[data-template="double_elim"]');
  await card.click();
  await expect(card.locator("input")).toBeChecked();
  const plan = page.getByTestId("division-builder-plan-entrants");
  await plan.fill("5");
  await plan.blur();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByRole("button", { name: /create division/i }).click();
  await page.waitForURL(/\/o\/[^/]+\/c\/[^/]+\/d\/(?!new(?:$|[/?]))[^/?]+/, { timeout: STEP_MS });
  const divSlug = page.url().match(/\/d\/([^/?]+)/)![1]!;
  const divs = await apiJson<{ id: string; slug: string }[]>(request, `/api/v1/competitions/${comp.data!.id}/divisions`);
  const divisionId = divs.data!.find((d) => d.slug === divSlug)!.id;
  const stages = (await apiJson<{ id: string; kind: string; config?: { bracketReset?: boolean } }[]>(request, `/api/v1/divisions/${divisionId}/stages`)).data!;
  expect(stages.map((s) => s.kind), "the builder wrote one double-elimination stage").toEqual(["double_elim"]);
  const stageId = stages[0]!.id;
  // W6 app B Task 9: the builder's template now writes the grand-final reset ON ("Reset if needed"). This journey's claims (the reference's byes and void
  // line, the in-place reconcile at Start, the late player's seat) were written for the single match, so it states that setting through the new route
  // before Generate (only the stage's config changes). The reset-on organiser journey is Task 14's walkthrough.
  expect(stages[0]!.config?.bracketReset, "premise: the builder's template wrote the reset on").toBe(true);
  const single = await apiJson<{ changed: boolean }>(request, `/api/v1/stages/${stageId}`, "PATCH", { bracketReset: false });
  expect([single.status, single.data?.changed], JSON.stringify(single.error)).toEqual([200, true]);

  // Reach: the five entrants, seeded 1..5.
  const added = await apiJson<{ id: string; seed: number }[]>(
    request,
    `/api/v1/divisions/${divisionId}/entrants`,
    "POST",
    Array.from({ length: 5 }, (_, i) => ({ kind: "individual", display_name: `Walk P${i + 1} ${TAG}`, seed: i + 1 })),
  );
  expect(added.status, JSON.stringify(added.error)).toBe(201);
  const idOfSeed = (s: number) => added.data!.find((e) => e.seed === s)!.id;
  const fixtureRows = async (): Promise<Fx[]> => {
    const all = await apiJson<Fx[]>(request, `/api/v1/divisions/${divisionId}/fixtures`);
    return (all.data ?? []).filter((f) => f.stage_id === stageId);
  };

  // Generate, in the browser: the run sheet's byes and void line are the reference's.
  await page.goto(await divisionPath(request, divisionId, "?tab=fixtures"));
  const generate = page.getByTestId("stage-generate");
  await expect(generate, "before Generate the stage has no fixtures").toBeVisible({ timeout: STEP_MS });
  await expect(page.getByTestId("stage-no-fixtures")).toBeVisible();
  await generate.click();
  await showAllFixtures(page);
  await expect(page.getByTestId("run-sheet-bye"), "the byes the reference lists for five (the frame's own plus the one-dead losers' lines)").toHaveCount(byeRowsOf(5), { timeout: STEP_MS });
  const ref5 = deadOf(5);
  expect(ref5.size, "anti-vacuity: the reference lists dead lines at five").toBeGreaterThan(0);
  const drawn = await fixtureRows();
  expect(drawn.reduce((s, f) => s + marksOn(f), 0), "the record holds the reference's marked seats").toBe([...ref5.values()].reduce((s, v) => s + v, 0));
  const voidKey = [...ref5].find(([, v]) => v === 2)![0];
  expect(drawn.find((f) => f.ext_key === voidKey)?.status, `${voidKey} is the stored void line`).toBe("abandoned");
  await expectNoHorizontalScroll(page);

  // ---- 2. A sixth entrant BEFORE Start: unplaced, Update draw visible, seated in seed 3's bye line, Start passes ----------------
  await page.goto(await divisionPath(request, divisionId, "?tab=entrants"));
  const addForm = page.locator("#add-entrant");
  await expect(addForm).toBeVisible({ timeout: STEP_MS });
  const sixth = `Walk P6 ${TAG}`;
  await addForm.getByLabel(say("entrants.add.name"), { exact: true }).fill(sixth);
  await addForm.getByRole("button", { name: say("entrants.add.submit") }).click();
  await expect(page.getByText(sixth).first(), "the sixth is on the list").toBeVisible({ timeout: STEP_MS });
  await page.goto(await divisionPath(request, divisionId, "?tab=fixtures"));
  const banner = page.getByTestId("roster-drift-banner");
  await expect(banner, "the banner names the newcomer as unplaced").toHaveAttribute("data-roster-drift-state", "unplaced", { timeout: STEP_MS });
  await expect(banner).toContainText(sixth);
  await expect(page.getByTestId("stage-generate"), "Update draw is offered (it was hidden exactly at five)").toHaveText(say("schedule.updateDraw"));
  // Start itself seats a newcomer who fits the frame (publish.ts: the in-place reconcile before the first match) - no Update draw needed.
  await page.getByTestId("launch-start-division").click();
  await page.getByTestId("start-confirm").getByTestId("start-confirm-confirm").click();
  await expect(page.getByTestId("launch-start-division"), "started: no Start button").toHaveCount(0, { timeout: STEP_MS });
  expect((await apiJson<{ status: string }>(request, `/api/v1/divisions/${divisionId}`)).data?.status).toBe("active");
  const entrantsNow = (await apiJson<{ id: string; display_name: string }[]>(request, `/api/v1/divisions/${divisionId}/entrants`)).data!;
  const sixthId = entrantsNow.find((e) => e.display_name === sixth)!.id;
  const holder3 = idOfSeed(frameOf(5) - 5); // the lowest-seeded of the draw's `frame - n` bye holders (RB4-L4)
  const seat = (await fixtureRows()).find((f) => f.round_no === 1 && (f.home_entrant_id === holder3 || f.away_entrant_id === holder3))!;
  expect([seat.home_entrant_id, seat.away_entrant_id].sort(), "the sixth plays seed 3, whose bye line it fills").toEqual([holder3, sixthId].sort());
  const ref6 = deadOf(6);
  for (const f of await fixtureRows()) expect(marksOn(f), `${f.ext_key}: the reference's marks for six`).toBe(ref6.get(f.ext_key ?? "") ?? 0);


  // ---- 3. A separate four plus a fifth entrant: the crossed frame ---------------------------------------------------------
  const crossed = await deDivision(request, comp.data!.id, `Walk crossed ${TAG}`, 4);
  expect((await addEntrant(request, crossed.divisionId, `Crossed P5 ${TAG}`, 5)).status).toBe(201);
  await page.goto(await divisionPath(request, crossed.divisionId, "?tab=fixtures"));
  await expect(page.getByTestId("stage-generate")).toHaveText(say("schedule.updateDraw"), { timeout: STEP_MS });
  await page.getByTestId("launch-start-division").click();
  await page.getByTestId("start-confirm").getByTestId("start-confirm-confirm").click();
  await expect(page.getByText(say("knockout.refusal.KO_START_NEEDS_UPDATE_DRAW"), { exact: true }), "Start is refused by name").toBeVisible({ timeout: STEP_MS });
  expect((await apiJson<{ status: string }>(request, `/api/v1/divisions/${crossed.divisionId}`)).data?.status, "nothing started").toBe("setup");
  // W6 T14d (sign-off 4a): the refusal carries its own Update draw (the stage card's Generate), so the organiser presses it where the sentence is.
  await expect(page.getByTestId("start-refusal-update-draw"), "the refusal carries Update draw").toHaveText(say("schedule.updateDraw"));
  await page.getByTestId("start-refusal-update-draw").click();
  await expect(page.getByTestId("launch-update-draw-done"), "the inline Update draw says what the redraw did, as the stage card does (I1)").toContainText(say("schedule.notice.reconcileRedrawn"), { timeout: STEP_MS });
  await expect(page.getByTestId("launch-update-draw-done"), "and that printed sheets stop working").toContainText(say("progression.rosterDrift.sheetsStop"));
  await expect(page.getByTestId("launch-update-draw-done"), "and what to do next").toContainText(say("launch.updateDrawDone"));
  await expect(page.getByText(say("knockout.refusal.KO_START_NEEDS_UPDATE_DRAW"), { exact: true }), "the refusal is answered").toHaveCount(0);
  expect((await crossed.rows()).length, "the fresh draw of five").toBe(14);
  await page.getByTestId("launch-start-division").click();
  await page.getByTestId("start-confirm").getByTestId("start-confirm-confirm").click();
  await expect(page.getByTestId("launch-start-division")).toHaveCount(0, { timeout: STEP_MS });
  expect((await apiJson<{ status: string }>(request, `/api/v1/divisions/${crossed.divisionId}`)).data?.status, "the crossed four started").toBe("active");

  // ---- 4. A late player on the running six (the rail), then a waiting arrival on a frozen board ---------------------------------
  await page.goto(await divisionPath(request, divisionId, "?tab=fixtures"));
  await page.getByTestId("stage-more").click();
  await expect(page.getByTestId("stage-add-late-player")).toContainText(say("knockout.addToBracket"));
  await page.getByTestId("stage-add-late-player").click();
  await expect(page).toHaveURL(/[?&]tab=entrants/, { timeout: STEP_MS });
  const lateForm = page.locator("#add-entrant");
  await expect(lateForm.getByTestId("entrants-knockout-late-note"), "the page names the double-elimination variant").toHaveText(say("entrants.doubleElimLate.note"), { timeout: STEP_MS });
  const seventh = `Walk P7 ${TAG}`;
  await lateForm.getByLabel(say("entrants.add.name"), { exact: true }).fill(seventh);
  await lateForm.getByRole("button", { name: say("entrants.add.submit") }).click();
  const holder2 = idOfSeed(frameOf(6) - 6); // at six the byes are seeds 1 and 2; the lowest-seeded holder is seed 2
  const holderName = (await apiJson<{ id: string; display_name: string }[]>(request, `/api/v1/divisions/${divisionId}/entrants`)).data!.find((e) => e.id === holder2)!.display_name;
  const line = page.getByTestId("entrants-late-entry-line").first();
  await expect(line, "the notice names the newcomer and the bye holder").toHaveText(say("knockout.lateEntry.tookBye", { name: seventh, holder: holderName }), { timeout: STEP_MS });
  await expect(line).toHaveAttribute("data-tone", "done");
  const seventhId = (await apiJson<{ id: string; display_name: string }[]>(request, `/api/v1/divisions/${divisionId}/entrants`)).data!.find((e) => e.display_name === seventh)!.id;
  const lateSeat = (await fixtureRows()).find((f) => f.round_no === 1 && (f.home_entrant_id === seventhId || f.away_entrant_id === seventhId))!;
  expect([lateSeat.home_entrant_id, lateSeat.away_entrant_id].sort(), "the newcomer plays the lowest-seeded holder").toEqual([holder2, seventhId].sort());
  await expectNoHorizontalScroll(page);

  // The waiting strip: a newcomer added while the board is frozen waits, and one tap seats them.
  const frozen = await deDivision(request, comp.data!.id, `Walk frozen ${TAG}`, 5);
  expect((await apiJson(request, `/api/v1/divisions/${frozen.divisionId}/locks`, "PATCH", { schedule_locked: true })).status).toBe(200);
  const waiting = `Walk waiting ${TAG}`;
  expect((await addEntrant(request, frozen.divisionId, waiting, 6)).status).toBe(201);
  expect((await apiJson(request, `/api/v1/divisions/${frozen.divisionId}/start`, "POST")).status, "a frozen board starts with the newcomer waiting").toBe(200);
  await page.goto(await divisionPath(request, frozen.divisionId, "?tab=fixtures"));
  const strip = page.getByTestId("knockout-waiting");
  await expect(strip).toBeVisible({ timeout: STEP_MS });
  await expect(strip.getByTestId("knockout-waiting-row")).toContainText(waiting);
  await expect(strip.getByTestId("knockout-waiting-row")).toContainText(say("knockout.waiting.sub"));
  // W6 T14d (sign-off 6a): one truth - the strip names the newcomer; the roster-drift banner and its Rebuild do not.
  await expect(page.getByTestId("roster-drift-banner"), "the older banner does not name the newcomer too").toHaveCount(0);
  await expect(page.getByTestId("roster-drift-rebuild")).toHaveCount(0);
  const frozenHolder = await frozen.seeded(frameOf(5) - 5); // the lowest-seeded bye holder of the five
  const tapped = page.waitForResponse((r) => r.url().includes("/late-entrants/") && r.url().endsWith("/place") && r.request().method() === "POST");
  await strip.getByTestId("knockout-waiting-place").click();
  const answer = ((await (await tapped).json()) as { data: { case: string; opponent_id: string; schedule_frozen?: boolean } }).data;
  expect(answer, "the tap seats them against the lowest-seeded bye holder and says the schedule is frozen").toMatchObject({ case: "bye", opponent_id: frozenHolder.id, schedule_frozen: true });
  await expect(page.getByText(say("knockout.lateEntry.tookBye", { name: waiting, holder: frozenHolder.display_name })), "the notice names both").toBeVisible({ timeout: STEP_MS });
  await expect(strip, "one tap, and nobody waits").toHaveCount(0, { timeout: STEP_MS });
  const frozenRows = await frozen.rows();
  const waitingId = (await frozen.entrants()).find((e) => e.display_name === waiting)!.id;
  const waitingSeat = frozenRows.find((f) => f.round_no === 1 && (f.home_entrant_id === waitingId || f.away_entrant_id === waitingId));
  expect([waitingSeat?.home_entrant_id, waitingSeat?.away_entrant_id].sort(), "the newcomer holds the holder's bye line").toEqual([frozenHolder.id, waitingId].sort());

  // ---- 5. A field of five plays to the end: auto-progress, a void line, final places ---------------------------------------------
  const finish = await deDivision(request, comp.data!.id, `Walk finish ${TAG}`, 5, { autoProgress: true, start: true });
  const statuses: string[] = [];
  const played = await playOut(request, finish.rows, async () => void statuses.push((await finish.stageStatus()) ?? "-"));
  expect(played, "anti-vacuity: lines were played").toBeGreaterThan(1);
  expect(statuses.slice(0, -1).every((s) => s === "active"), `the stage holds until the last result (${statuses.join(",")})`).toBe(true);
  expect(statuses.at(-1), "and completes on the last, with no Complete pressed").toBe("complete");
  const finishRows = await finish.rows();
  expect(finishRows.find((f) => f.ext_key === voidKey)?.status, "over the void line, which was never played").toBe("abandoned");

  await page.goto(await divisionPath(request, finish.divisionId, "?tab=fixtures"));
  await expect(page.getByTestId("stage-locked"), "the stage reads as finished").toBeAttached({ timeout: STEP_MS });
  await expect(page.getByTestId("stage-complete")).toHaveCount(0);
  const standings = (await apiJson<{ rows: { entrantId: string; rank: number }[] }>(request, `/api/v1/stages/${finish.stageId}/standings`)).data!.rows;
  expect(standings.map((r) => r.rank).sort(), "RB6-R5: a field of five is ranked 1st..5th, each place once").toEqual([1, 2, 3, 4, 5]);
  expect(new Set(standings.map((r) => r.entrantId)).size, "every entrant once").toBe(5);
  const finalLine = finishRows.find((f) => f.ext_key === "gf")!;
  expect(standings.find((r) => r.rank === 1)?.entrantId, "1st is the grand final's winner (the home side, who won every line)").toBe(finalLine.home_entrant_id);
  const champName = (await finish.entrants()).find((e) => e.id === finalLine.home_entrant_id)!.display_name;
  const complete = await apiJson<{ slug: string }>(request, `/api/v1/divisions/${finish.divisionId}`);
  await expect
    .poll(async () => {
      await page.goto(`/live/${org.slug}/${comp.data!.slug}/${complete.data!.slug}`);
      return page.getByTestId("division-title-champion").count();
    }, { timeout: 30_000, message: "the champion banner on the public division page" })
    .toBe(1);
  await expect(page.getByTestId("division-title-champion")).toContainText(champName);
  await expectNoHorizontalScroll(page);
});
