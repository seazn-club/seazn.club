// ONE organiser runs a generic MEXICANO of nine - from the division builder to a finished stage - with auto-progress ON, and the screen says what the
// record says. W7a americano and mexicano, app PR A, Task 14 (spec 2026-12-03-format-matrix-w7-americano-mexicano-ladder-design.md; rulebook RB7).
//
// THE JOURNEY (desktop, 1280).
//   1. The builder: "Any other game" (generic). The Win/Loss result mode is tried first and the Format step REFUSES Mexicano with the guidance and a help
//      link (RB7-S5, OWNER 330); the Score mode is chosen back, Mexicano is picked, nine players are planned, the division is created.
//   2. The Fixtures tab: the session settings open at "Score their own average" / "Play the game out" and are editable (RB7-B4).
//   3. Generate (round 1 of the template's seven: nine players, two courts -> eight seated, one sits - RB7-M3), Auto-schedule on the Schedule tab
//      (both round-1 matches get a slot), Start.
//   4. Round 1 is scored in the panel, every court. Auto-progress is ON and the stage is STILL OPEN (a mexicano ends only at Finish - RB7-M5). Round 1's
//      sitter holds no credit mark (they had no counted games to average).
//   5. Draw next round: round 2 is drawn and the player who sat out round 1 plays (fewest sit-outs sits next). Then ONE court of round 2 is a no-show: the
//      match is a walkover, the stage stays open, the table shows the credit mark (ONE decimal) and the tie line (RB7-O1, B8, L4a).
//   6. Draw next round is tapped while court 2 is live: the reason names that court (RB7-M6, MEXICANO_ROUND_OPEN); court 2 is scored; round 3 is drawn.
//   7. Round 3 is scored, still open; Finish (in More) completes the stage and the table is locked (RB7-M5).
// SECOND PATH. A football division's Format step offers no usable americano or mexicano, and the API refuses the stage 422 PAIR_FORMAT_NEEDS_INDIVIDUALS
// with the sentence, writing nothing (RB7-R1).
//
// WHAT IS A REACH AND WHAT IS THE TEST (README rule). The competition, the nine persons and their entrants, `auto_progress: true` on the division
// (`PATCH /api/v1/divisions/{id}`) and the football division are REACHES over the v1 API. Everything else is DRIVEN IN THE BROWSER: the builder, the
// settings card, Generate, Auto-schedule, Start, the panel's scores, Draw next round, the no-show checklist and Finish; each claim is read back from the
// record (the v1 fixtures and stages).
//
// EXPECTED VALUES are the dictionary's own sentences (`say`, read from en/ui.json) and the rulebook's rules (RB7-M3: seats = 4 x min(courts, floor(n/4)) -
// derived below from the template's two courts and the nine players, never typed as 8); never the product's own output.
//
// THE PAD'S HOLD_MS. This journey scores in the americano PANEL (two number boxes and Save score per court), not on the scorepad, so no tap waits
// out the pad's HOLD_MS: taps x HOLD_MS = 0 and the budget below has no HOLD_MS term (class 20: it is stated, not omitted by accident).
import { expect, test } from "@playwright/test";
import { TAG, activeOrg, apiJson, divisionPath, expectNoHorizontalScroll, pickBuilderSport, seedVenueWithCourts, showAllFormats } from "../helpers";
import { dismissCookieBanner } from "../scorepad-a11y-kit";
import { builtinModules } from "@seazn/engine/sports";
import { fixturesOf, say } from "../support/w7-americano-kit";

// ---- The budget, derived from the steps (AGENTS.md class 20) ----------------------------------------------------------------
const STEP_MS = 20_000;
/** Page loads: the builder; the fixtures tab; the schedule tab; the fixtures tab after Auto-schedule; the football builder; the football Format reload. */
const NAVIGATIONS = 6;
/** Acts: Generate, Auto-schedule + confirm, Start + confirm, five Save score presses, two Draw presses (+ the refused tap), the no-show (open, tick, Record),
 *  the settings reads, Finish (+ confirm), the builder's steps (rules, format, review, create) twice. */
const ACTS = 28;
const ACT_MS = 5_000;
/** Reaches: the competition, nine persons, the entrants, the PATCH, the stage and fixture reads (~14), the football division, its two stage POSTs. */
const REACHES = 30;
const REACH_MS = STEP_MS / 8;
const HOLD_TAPS = 0;
const HOLD_MS = 0;
const BUDGET_MS = Math.max(120_000, NAVIGATIONS * STEP_MS + ACTS * ACT_MS + REACHES * REACH_MS + HOLD_TAPS * HOLD_MS);
/** The ceiling the file owns (README: asserted as the FIRST act, never at module scope). */
const CEILING_MS = 480_000;

/** The template's own stage config is what the builder writes (format-templates.ts: courtCount 2); the seats are the rulebook's rule RB7-M3. */
const COURTS = 2;
const PLAYERS = 9;
/** Football's first variant, read off the engine's registry (never typed). */
const FOOTBALL_VARIANT = Object.keys(builtinModules.find((m) => m.key === "football")!.variants)[0]!;
const SEATS = 4 * Math.min(COURTS, Math.floor(PLAYERS / 4));

test("W7 an organiser builds a generic mexicano of nine, plays three rounds with a no-show, and finishes it", async ({ page, request }) => {
  expect(BUDGET_MS, "the derived budget stays under the file's ceiling").toBeLessThanOrEqual(CEILING_MS);
  test.setTimeout(BUDGET_MS);
  const org = await activeOrg(page);
  const comp = await apiJson<{ id: string; slug: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W7 mexicano walk ${TAG}`, visibility: "private" });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);

  // ---- 1. The builder: Any other game; Win/Loss refuses Mexicano with guidance; Score accepts it -----------------------------------
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/o/${org.slug}/c/${comp.data!.slug}/d/new`);
  await dismissCookieBanner(page);
  const name = page.getByTestId("division-builder-name");
  await expect(name).toBeVisible({ timeout: STEP_MS });
  await name.fill(`Walk mexicano ${TAG}`);
  await pickBuilderSport(page, "generic");
  await expect(page.locator('label[data-sport="generic"]'), "the generic sport reads Any other game").toContainText(say("divBuilder.sport.generic"));
  await page.getByTestId("division-builder-step-rules").click();
  await page.getByTestId("division-settings-variant").selectOption("win_loss");
  await page.getByTestId("division-builder-step-format").click();
  await expect(page.getByTestId("division-builder")).toHaveAttribute("data-step", "format");
  await showAllFormats(page);
  const mexicanoCard = page.locator('label[data-template="mexicano"]');
  await expect(mexicanoCard, "Win/Loss: Mexicano stays on the picker, refused by name").toHaveAttribute("data-pair-refused", "PAIR_FORMAT_NEEDS_SCORE");
  await expect(mexicanoCard.locator("input")).toBeDisabled();
  await expect(page.getByTestId("division-builder-pair-reason-mexicano"), "the guidance says what to choose").toContainText(say("divset.err.pairFormatNeedsScore"));
  await expect(page.getByTestId("division-builder-pair-help-mexicano")).toHaveAttribute("href", "/help/formats/americano");
  await expectNoHorizontalScroll(page);
  // Back to the Score rules: the card opens.
  await page.getByTestId("division-builder-step-rules").click();
  await page.getByTestId("division-settings-variant").selectOption("score");
  await page.getByTestId("division-builder-step-format").click();
  await showAllFormats(page);
  await expect(mexicanoCard, "Score: no refusal").not.toHaveAttribute("data-pair-refused", /.+/);
  await expect(mexicanoCard.locator("input")).toBeEnabled();
  await mexicanoCard.click();
  await expect(mexicanoCard.locator("input")).toBeChecked();
  const plan = page.getByTestId("division-builder-plan-entrants");
  await plan.fill(String(PLAYERS));
  await plan.blur();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByRole("button", { name: /create division/i }).click();
  await page.waitForURL(/\/o\/[^/]+\/c\/[^/]+\/d\/(?!new(?:$|[/?]))[^/?]+/, { timeout: STEP_MS });
  const divSlug = page.url().match(/\/d\/([^/?]+)/)![1]!;
  const divs = await apiJson<{ id: string; slug: string }[]>(request, `/api/v1/competitions/${comp.data!.id}/divisions`);
  const divisionId = divs.data!.find((d) => d.slug === divSlug)!.id;
  const stages0 = (await apiJson<{ id: string; kind: string; status: string; config?: { mode?: string; courtCount?: number } }[]>(request, `/api/v1/divisions/${divisionId}/stages`)).data!;
  expect(stages0.map((s) => [s.kind, s.config?.mode]), "the builder wrote one mexicano stage").toEqual([["americano", "mexicano"]]);
  expect(stages0[0]!.config?.courtCount, "premise: the template's courts are the ones the seats rule uses").toBe(COURTS);
  const stageId = stages0[0]!.id;
  const stageStatus = async () => (await apiJson<{ id: string; status: string }[]>(request, `/api/v1/divisions/${divisionId}/stages`)).data!.find((s) => s.id === stageId)!.status;

  // Reaches: nine players with person records (a pair format seats persons), and auto-progress ON.
  const entrants = [];
  const names: string[] = [];
  for (let i = 0; i < PLAYERS; i++) {
    const p = await apiJson<{ id: string }>(request, "/api/v1/persons", "POST", { full_name: `Walk M${i + 1} ${TAG}`, consent: {} });
    expect(p.status, JSON.stringify(p.error)).toBe(201);
    names.push(`Walk M${i + 1} ${TAG}`);
    entrants.push({ kind: "individual", display_name: names[i], seed: i + 1, members: [{ person_id: p.data!.id, is_captain: false, roles: [] }] });
  }
  expect((await apiJson(request, `/api/v1/divisions/${divisionId}/entrants`, "POST", entrants)).status).toBe(201);
  const auto = await apiJson(request, `/api/v1/divisions/${divisionId}`, "PATCH", { auto_progress: true });
  expect(auto.status, JSON.stringify(auto.error)).toBe(200);

  // ---- 2. The settings open at the defaults, editable --------------------------------------------------------------------------
  await page.goto(await divisionPath(request, divisionId, "?tab=fixtures"));
  const settings = page.getByTestId("americano-settings");
  await expect(settings, "the session settings card").toBeVisible({ timeout: STEP_MS });
  await expect(settings.locator('input[value="average"]'), say("americano.settings.byeCredit.average")).toBeChecked();
  await expect(settings.locator('input[value="game_out"]'), say("americano.settings.matchLength.game_out")).toBeChecked();
  await expect(settings.locator('input[value="none"]')).toBeEnabled();
  await expect(settings).not.toHaveAttribute("data-locked", "");

  // ---- 3. Generate, Auto-schedule, Start ---------------------------------------------------------------------------------------
  const generate = page.getByTestId("stage-generate");
  await expect(generate).toBeVisible({ timeout: STEP_MS });
  await generate.click();
  await expect.poll(async () => (await fixturesOf(request, divisionId)).length, { timeout: STEP_MS, message: "round 1 is drawn" }).toBeGreaterThan(0);
  const drawn = await fixturesOf(request, divisionId);
  expect(drawn.map((f) => f.round_no), "round 1 only; one match per court").toEqual(Array(COURTS).fill(1));
  expect(drawn.length * 4, `${PLAYERS} players on ${COURTS} courts seat ${SEATS} (RB7-M3): one sits`).toBe(SEATS);
  const panel = page.getByLabel(say("americano.rotationAria"), { exact: true });
  const standings = page.getByTestId("americano-standings");
  await expect(panel).toBeVisible({ timeout: STEP_MS });
  await expect(standings.locator('[data-testid^="americano-row-"]'), "every one of the nine is on the table").toHaveCount(PLAYERS, { timeout: STEP_MS });
  const round = (n: number) => panel.locator("section", { has: page.getByRole("heading", { name: say("schedule.round", { n }), exact: true }) });
  const round1Text = (await round(1).innerText());
  const sitter = names.filter((n) => !round1Text.includes(n));
  expect(sitter, "exactly one player sits round 1").toHaveLength(PLAYERS - SEATS);

  // Reach: a fresh org holds no venue, so the division is given its two courts (the Courts tab's own record, `config.courts`).
  const { courts } = await seedVenueWithCourts(request, ["Court 1", "Court 2"]);
  const day = new Date(Date.now() + 2 * 86_400_000);
  day.setUTCHours(9, 0, 0, 0);
  const cfg = await apiJson(request, `/api/v1/divisions/${divisionId}/schedule-settings`, "PUT", {
    tz: "UTC",
    config: { startAt: day.toISOString(), matchMinutes: 30, gapMinutes: 0, courts: courts.map((c) => c.id) },
  });
  expect(cfg.status, JSON.stringify(cfg.error)).toBeLessThan(300);
  await page.goto(`${await divisionPath(request, divisionId)}/schedule?tab=board`);
  await page.getByTestId("schedule-auto").click();
  await page.getByTestId("schedule-rebuild-confirm").click();
  await expect(page.getByTestId("schedule-result-strip")).toBeVisible({ timeout: 90_000 });
  await expect.poll(async () => (await apiJson<{ scheduled_at: string | null }[]>(request, `/api/v1/divisions/${divisionId}/fixtures`)).data!.filter((f) => f.scheduled_at !== null).length, { timeout: STEP_MS, message: "Auto-schedule placed both round-1 matches" }).toBe(COURTS);

  await page.goto(await divisionPath(request, divisionId, "?tab=fixtures"));
  await page.getByTestId("launch-start-division").click();
  await page.getByTestId("start-confirm").getByTestId("start-confirm-confirm").click();
  await expect(page.getByTestId("launch-start-division"), "started").toHaveCount(0, { timeout: STEP_MS });
  expect((await apiJson<{ status: string }>(request, `/api/v1/divisions/${divisionId}`)).data?.status).toBe("active");

  // ---- 4. Round 1 scored, every court: the stage stays OPEN under auto-progress ------------------------------------------------
  const score = async (n: number, courts: number[], home = "21", away = "15") => {
    for (const c of courts) {
      const li = round(n).locator("li").nth(c);
      const boxes = li.locator('input[type="number"]');
      await boxes.nth(0).fill(home);
      await boxes.nth(1).fill(away);
      await li.getByRole("button", { name: say("americano.saveScore") }).click();
      await expect(li.getByText(say("americano.scored"))).toBeVisible({ timeout: STEP_MS });
    }
  };
  const draw = page.getByTestId("stage-draw-next");
  await expect(draw, "Draw next round leads the rail").toHaveText(say("americano.drawNext"), { timeout: STEP_MS });
  await expect(draw).toHaveAttribute("aria-disabled", "true");
  await score(1, [0, 1]);
  await expect(draw, "every court terminal: the door opens").not.toHaveAttribute("aria-disabled", "true", { timeout: STEP_MS });
  expect(await stageStatus(), "auto-progress is on and round 1 is decided: a mexicano still waits for Finish").toBe("active");
  await expect(standings.locator('[data-testid^="americano-credit-"]'), "the round-1 sitter has no counted games to average: no credit mark").toHaveCount(0);
  await expect(settings, "read-only once round 1 started").toHaveAttribute("data-locked", "");
  await expect(page.getByTestId("americano-settings-locked")).toHaveText(say("americano.settings.locked"));

  // ---- 5. Draw next round: the sitter plays; a no-show on one round-2 court ---------------------------------------------------
  await draw.click();
  await expect(round(2).getByRole("heading", { name: say("schedule.round", { n: 2 }), exact: true })).toBeVisible({ timeout: STEP_MS });
  expect((await fixturesOf(request, divisionId)).filter((f) => f.round_no === 2).length, "round 2 is drawn on both courts").toBe(COURTS);
  const round2Text = await round(2).innerText();
  for (const s of sitter) expect(round2Text, `${s} sat round 1, so they play round 2 (fewest sit-outs sits next)`).toContain(s);
  const court = round(2).locator("li").first();
  await court.getByRole("button", { name: say("americano.noShow.button") }).click();
  const boxes = court.locator('input[type="checkbox"]');
  await expect(boxes, "the court's four players are the checklist").toHaveCount(4);
  await boxes.first().check();
  await court.getByRole("button", { name: say("americano.noShow.record") }).click();
  await expect(court.getByText(say("americano.walkover"))).toBeVisible({ timeout: STEP_MS });
  expect(await stageStatus(), "a no-show settles one match; the stage stays open").toBe("active");
  const credited = standings.locator('[data-testid^="americano-credit-"]');
  await expect.poll(async () => await credited.count(), { timeout: STEP_MS, message: "round 2 is still OPEN here: the three players who turned up carry the credit mark; the absentee and the round-2 sitter (no counted bye yet) do not" }).toBe(3);
  for (const t of await credited.allTextContents()) expect(t, "a credit shows ONE decimal").toMatch(/^incl\. \d+\.\d avg$/);
  await expect(page.getByTestId("americano-tie-line"), "the tie line sits under the table").toHaveText(say("americano.tieLine"));
  await expectNoHorizontalScroll(page);

  // ---- 6. Draw while court 2 is live: the reason names it; score it; round 3 ---------------------------------------------------
  await expect(draw).toHaveAttribute("aria-disabled", "true", { timeout: STEP_MS });
  await draw.click({ force: true }); // aria-disabled reads "not enabled" to Playwright; a finger's tap still lands, and it must show the reason
  const hint = page.getByTestId("stage-draw-next-hint");
  await expect(hint, "the refused tap says which court is still playing").toBeVisible({ timeout: STEP_MS });
  await expect(hint).toHaveText(say("americano.err.MEXICANO_ROUND_OPEN.one", { round: 2, courts: "2" }));
  expect((await fixturesOf(request, divisionId)).filter((f) => f.round_no === 3).length, "the refused tap drew nothing").toBe(0);
  await score(2, [1], "21", "18");
  expect(await stageStatus(), "round 2 is terminal under auto-progress: still open").toBe("active");
  const sitter2 = names.filter((n) => !round2Text.includes(n));
  expect(sitter2, "exactly one player sits round 2").toHaveLength(PLAYERS - SEATS);
  for (const n of sitter2) {
    await expect(standings.locator('[data-testid^="americano-row-"]').filter({ hasText: n }).locator('[data-testid^="americano-credit-"]'), `${n} sat round 2, a terminal round: the bye credit shows on their row`).toHaveText(/^incl\. \d+\.\d avg$/, { timeout: STEP_MS });
  }
  await expect(draw).not.toHaveAttribute("aria-disabled", "true", { timeout: STEP_MS });
  await draw.click();
  await expect(round(3).getByRole("heading", { name: say("schedule.round", { n: 3 }), exact: true })).toBeVisible({ timeout: STEP_MS });
  expect((await fixturesOf(request, divisionId)).filter((f) => f.round_no === 3).length, "round 3 is drawn").toBe(COURTS);

  // ---- 7. Finish waits while a match is open; round 3 scored; Finish completes the stage ---------------------------------------
  await page.getByTestId("stage-more").click();
  await expect(page.getByTestId("stage-complete"), "Finish waits while round 3 plays").toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await score(3, [0, 1], "21", "12");
  expect(await stageStatus(), "round 3 decided with auto-progress on: only Finish ends a mexicano").toBe("active");
  await page.getByTestId("stage-more").click();
  const finish = page.getByTestId("stage-complete");
  await expect(finish).not.toHaveAttribute("aria-disabled", "true", { timeout: STEP_MS });
  await finish.click();
  await expect.poll(stageStatus, { timeout: STEP_MS, message: "Finish completed the stage" }).toBe("complete");
  const places = await standings.locator('[data-testid^="americano-place-"]').allTextContents();
  expect(places.length, "the final table still lists all nine").toBe(PLAYERS);
  await expectNoHorizontalScroll(page);

  // ---- Second path: a football division is offered no usable americano, and the API says why -------------------------------------
  const fComp = await apiJson<{ id: string; slug: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W7 football walk ${TAG}`, visibility: "private" });
  expect(fComp.status, JSON.stringify(fComp.error)).toBe(201);
  await page.goto(`/o/${org.slug}/c/${fComp.data!.slug}/d/new`);
  await expect(page.getByTestId("division-builder-name")).toBeVisible({ timeout: STEP_MS });
  await page.getByTestId("division-builder-name").fill(`Walk football ${TAG}`);
  await pickBuilderSport(page, "football");
  await page.getByTestId("division-builder-step-format").click();
  await expect(page.getByTestId("division-builder")).toHaveAttribute("data-step", "format");
  await showAllFormats(page);
  // The card is either not offered at all (absent) or offered refused and disabled: never pickable. Count which branch ran.
  const branch = { absent: 0, disabled: 0 };
  for (const key of ["americano", "mexicano"]) {
    const card = page.locator(`label[data-template="${key}"]`);
    if ((await card.count()) === 0) {
      branch.absent++;
      continue;
    }
    branch.disabled++;
    await expect(card.locator("input"), `${key} cannot be picked for football`).toBeDisabled();
    await expect(card, `${key} says why`).toHaveAttribute("data-pair-refused", "PAIR_FORMAT_NEEDS_INDIVIDUALS");
  }
  expect(branch.absent + branch.disabled, `both cards were judged (absent ${branch.absent}, disabled ${branch.disabled})`).toBe(2);
  await expectNoHorizontalScroll(page);
  const fDiv = await apiJson<{ id: string }>(request, `/api/v1/competitions/${fComp.data!.id}/divisions`, "POST", { name: `Football ${TAG}`, sport_key: "football", variant_key: FOOTBALL_VARIANT, config: {} });
  expect(fDiv.status, JSON.stringify(fDiv.error)).toBe(201);
  const refused = await apiJson(request, `/api/v1/divisions/${fDiv.data!.id}/stages`, "POST", { seq: 1, kind: "americano", name: "Rotation", config: { mode: "mexicano", courtCount: 2, rounds: 3 } });
  expect([refused.status, refused.error?.code]).toEqual([422, "PAIR_FORMAT_NEEDS_INDIVIDUALS"]);
  expect(refused.error?.message, "the refusal is the individuals sentence for a division that takes teams (RB7-R1)").toBe(
    "Americano and Mexicano rotate individual players into pairs; this division takes teams. Choose another format, or a division of individual players.",
  );
  const none = await apiJson<unknown[]>(request, `/api/v1/divisions/${fDiv.data!.id}/stages`);
  expect(none.data, "nothing written").toEqual([]);
});
