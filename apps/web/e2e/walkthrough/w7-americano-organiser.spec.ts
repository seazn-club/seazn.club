// ONE organiser runs an AMERICANO NIGHT - from the template gallery to a finished stage - and the screen says what the record says.
// W7a americano and mexicano, app PR B, Task 14 (spec 2026-12-03-format-matrix-w7-americano-mexicano-ladder-design.md; rulebook RB7).
//
// THE JOURNEY (desktop, 1280).
//   1. The gallery's "Americano Night" template (tennis, doubles no-ad + match tie-break, twelve players, three courts, seven rounds). Its stage
//      rules read ONE short set (the template's stage `rules`: bestOf 1 and the short set), its schedule defaults are 25-minute slots (329), and
//      the session settings open at "Score their own average" / "Play the game out" (RB7-S4, B4).
//   2. Generate (the whole night: seven rounds of three courts), Auto-schedule (round 1's courts get a slot), Start.
//   3. Round 1 is scored from the PANEL: each court's row is a link to the sport's own scorer, and the tennis pad's Set score sheet (4-2, the short
//      set) decides it; back on the table, every court of round 1 reads its points (RB7-S1, S2).
//   4. Round 2 is played (a reach over the API), then a 13th player JOINS before round 3 on the Entrants tab: the notice says rounds 3-7 are redrawn
//      to seat her ("Add and redraw"), and the add names exactly one person (RB7-O5, O6). Rounds 1-2 stand.
//   5. Round 3 is played (a reach), then one player WITHDRAWS on the Entrants tab; her row reads
//      "left after round 3" with her points kept and she is seated in no later round (RB7-O8).
//   6. A TIMED session: the stage's settings are timed (a second division, a reach); a level score (a short set each way) is tapped on the pad and
//      Time is called through Match actions - a draw: the level total on all four rows, no win (RB7-T2, M7).
//   7. Finish: the stage completes and the final table lists everyone who played.
//
// WHAT IS A REACH AND WHAT IS THE TEST (README rule). The competition from the gallery is DRIVEN; the persons and their entrants, the venue and
// courts, rounds 2 and 3's results, the later rounds' results before Finish and the timed division's setup are REACHES over the v1 API. The gallery, Generate, Auto-schedule, Start, the panel's
// scorer link and the pad's sheet, the late join, the withdrawal and the Finish are DONE IN THE BROWSER; each claim is read back from the record.
//
// EXPECTED VALUES are the template file's own declarations (rules, slot minutes, courts, rounds, field), the dictionary's sentences (`say`) and
// the rulebook; never the product's output.
//
// THE PAD'S HOLD_MS (class 20). Scorer commits: round 1's three sheets + the timed court's two level sets (Time itself is a chrome action, no hold) = COURTS + 2 holds. The budget below is
// derived from the constant, so moving HOLD_MS moves the budget.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { TAG, activeOrg, apiJson, divisionPath, expectNoHorizontalScroll, openBoardAdvanced, openStagePanel, enclosingStageCard, seedVenueWithCourts } from "../helpers";
import { dismissCookieBanner } from "../scorepad-a11y-kit";
import { HOLD_MS } from "../../src/components/v2/scorepad/queue";
import { fixturesOf, say, startedSession } from "../support/w7-americano-kit";

type Tpl = {
  divisions: { sportKey: string; variantKey: string; entrantCount: number; stages: { config: { courtCount: number; rounds: number; rules: { bestOf: number; set: { gamesTo: number } } }; scheduleDefaults: { matchMinutes: number; gapMinutes: number } }[] }[];
};
const TEMPLATE = JSON.parse(readFileSync(fileURLToPath(new URL("../../src/server/templates/catalog/americano-night.json", import.meta.url)), "utf8")) as Tpl;
const DIV = TEMPLATE.divisions[0]!;
const STAGE = DIV.stages[0]!;
const COURTS = STAGE.config.courtCount;
const ROUNDS = STAGE.config.rounds;
const FIELD = DIV.entrantCount;
const SLOT_MINUTES = STAGE.scheduleDefaults.matchMinutes;
const GAP_MINUTES = STAGE.scheduleDefaults.gapMinutes;
const SET = STAGE.config.rules.set.gamesTo;

// ---- The budget, derived from the steps (AGENTS.md class 20) ----------------------------------------------------------------
const STEP_MS = 20_000;
const NAVIGATIONS = 12;
const ACTS = 40;
const ACT_MS = 5_000;
const REACHES = 80;
const REACH_MS = STEP_MS / 8;
/** Round 1's three Set score sheets are the only pad commits that wait out the soft-commit window. */
/** Round 1's courts + the timed court's two level sets. */
const HOLD_TAPS = COURTS + 2;
const BUDGET_MS = Math.max(180_000, NAVIGATIONS * STEP_MS + ACTS * ACT_MS + REACHES * REACH_MS + HOLD_TAPS * (HOLD_MS + 5_000));
const CEILING_MS = 900_000;

test("W7 an organiser runs an Americano Night of twelve: scores round 1 from the panel, a 13th joins, one leaves, a timed court is a draw, and Finish", async ({ page, request }) => {
  expect(BUDGET_MS, "the derived budget stays under the file's ceiling").toBeLessThanOrEqual(CEILING_MS);
  test.setTimeout(BUDGET_MS);
  const org = await activeOrg(page);
  await page.setViewportSize({ width: 1280, height: 900 });

  // ---- 1. The gallery: Americano Night ----------------------------------------------------------------------------------------
  await page.goto(`/o/${org.slug}/c/new`);
  await dismissCookieBanner(page);
  await expect(page.getByTestId("template-gallery")).toBeVisible({ timeout: STEP_MS });
  await page.getByTestId("template-card-americano-night").click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible({ timeout: STEP_MS });
  const name = `W7 americano walk ${TAG}`;
  await sheet.getByLabel("Name", { exact: false }).first().fill(name);
  await sheet.getByLabel("Ends on", { exact: false }).fill("2030-12-31");
  await page.getByTestId("template-detail-submit").click();
  await page.waitForURL((u) => !u.pathname.endsWith("/c/new"), { timeout: STEP_MS });
  const slug = page.url().match(/\/c\/([^/?]+)/)![1]!;
  const listed = (await apiJson<unknown>(request, "/api/v1/competitions?limit=200")).data as { id: string; name: string; slug: string }[] | { items: { id: string; name: string; slug: string }[] };
  const comp = (Array.isArray(listed) ? listed : listed.items).find((c) => c.slug === slug)!;
  expect(comp, "the gallery made the competition").toBeDefined();
  const divisionId = (await apiJson<{ id: string }[]>(request, `/api/v1/competitions/${comp.id}/divisions`)).data![0]!.id;
  const stages0 = (await apiJson<{ id: string; kind: string; config: { mode?: string; courtCount?: number; rounds?: number; rules?: { bestOf?: number; set?: { gamesTo?: number } } } }[]>(request, `/api/v1/divisions/${divisionId}/stages`)).data!;
  expect(stages0.map((s) => [s.kind, s.config.mode]), "one americano stage").toEqual([["americano", "americano"]]);
  const stageId = stages0[0]!.id;
  expect(stages0[0]!.config, "the template's rules reached the stage: one short set").toMatchObject({ courtCount: COURTS, rounds: ROUNDS, rules: { bestOf: 1, set: { gamesTo: SET } } });
  const stageStatus = async () => (await apiJson<{ id: string; status: string }[]>(request, `/api/v1/divisions/${divisionId}/stages`)).data!.find((s) => s.id === stageId)!.status;
  const people: { name: string; person: string; entrant: string }[] = [];
  const addPlayer = async (i: number) => {
    const full = `Walk A${i} ${TAG}`;
    const p = await apiJson<{ id: string }>(request, "/api/v1/persons", "POST", { full_name: full, consent: {} });
    expect(p.status, JSON.stringify(p.error)).toBe(201);
    return { full, person: p.data!.id };
  };
  const first = [];
  for (let i = 1; i <= FIELD; i++) first.push(await addPlayer(i));
  const posted = await apiJson<{ id: string; display_name: string }[]>(
    request, `/api/v1/divisions/${divisionId}/entrants`, "POST",
    first.map((p, i) => ({ kind: "individual", display_name: p.full, seed: i + 1, members: [{ person_id: p.person, is_captain: false, roles: [] }] })),
  );
  expect(posted.status, JSON.stringify(posted.error)).toBe(201);
  first.forEach((p, i) => people.push({ name: p.full, person: p.person, entrant: posted.data![i]!.id }));

  await page.goto(await divisionPath(request, divisionId, "?tab=fixtures"));
  const row = page.getByTestId(`stage-format-row-${stageId}`);
  await expect(row).toBeVisible({ timeout: STEP_MS });
  await expect(row.getByTestId("stage-format-summary"), "the stage card reads ONE short set").toContainText(`1 set of ${SET} games`);
  await openStagePanel(enclosingStageCard(row), "format");
  await expect(row.getByTestId("stage-format-editor")).toBeVisible({ timeout: STEP_MS });
  await expect(row.getByTestId("stage-rule-field-bestOf").getByRole("combobox"), "one set").toHaveValue("1");
  await shotName(page, "format");
  await openStagePanel(enclosingStageCard(row), "format");
  const settings = page.getByTestId("americano-settings");
  await expect(settings, "the session settings card").toBeVisible({ timeout: STEP_MS });
  await expect(settings.locator('input[value="average"]'), say("americano.settings.byeCredit.average")).toBeChecked();
  await expect(settings.locator('input[value="game_out"]'), say("americano.settings.matchLength.game_out")).toBeChecked();
  const schedule0 = await apiJson<{ config: { matchMinutes?: number; gapMinutes?: number } }>(request, `/api/v1/divisions/${divisionId}/schedule-settings`);
  // The template's `scheduleDefaults` become the division's schedule settings at instantiation (usecases/templates.ts).
  expect(schedule0.data?.config.matchMinutes, "25-minute slots (ruling 329), the template's own default").toBe(SLOT_MINUTES);
  expect(schedule0.data?.config.gapMinutes, "the template's own gap between slots").toBe(GAP_MINUTES);

  // ---- 2. Generate, Auto-schedule, Start --------------------------------------------------------------------------------------
  await page.getByTestId("stage-generate").click();
  await expect.poll(async () => (await fixturesOf(request, divisionId)).length, { timeout: STEP_MS, message: "the night is drawn" }).toBe(COURTS * ROUNDS);
  const panel = page.getByLabel(say("americano.rotationAria"), { exact: true });
  const standings = page.getByTestId("americano-standings");
  await expect(panel).toBeVisible({ timeout: STEP_MS });
  await expect(standings.locator('[data-testid^="americano-row-"]'), "all twelve are on the table").toHaveCount(FIELD, { timeout: STEP_MS });

  const { courts } = await seedVenueWithCourts(request, Array.from({ length: COURTS }, (_, i) => `Court ${i + 1}`));
  const day = new Date(Date.now() + 2 * 86_400_000);
  day.setUTCHours(9, 0, 0, 0);
  // Only what the walkthrough truly needs changes (a start day and the venue's courts): the template's slot and gap stay as instantiated.
  const current = await apiJson<{ tz?: string; config: Record<string, unknown> }>(request, `/api/v1/divisions/${divisionId}/schedule-settings`);
  const cfg = await apiJson(request, `/api/v1/divisions/${divisionId}/schedule-settings`, "PUT", {
    tz: current.data?.tz ?? "UTC",
    config: { ...current.data!.config, startAt: day.toISOString(), courts: courts.map((c) => c.id) },
  });
  expect(cfg.status, JSON.stringify(cfg.error)).toBeLessThan(300);
  await page.goto(`${await divisionPath(request, divisionId)}/schedule?tab=board`);
  await openBoardAdvanced(page); // Auto-schedule sits inside Advanced, shut on every load
  await page.getByTestId("schedule-auto").click();
  await page.getByTestId("schedule-rebuild-confirm").click();
  await expect(page.getByTestId("schedule-result-strip")).toBeVisible({ timeout: 90_000 });
  const placed = async () => (await apiJson<{ scheduled_at: string | null; round_no: number }[]>(request, `/api/v1/divisions/${divisionId}/fixtures`)).data!.filter((f) => f.scheduled_at !== null && f.round_no === 1).length;
  await expect.poll(placed, { timeout: STEP_MS, message: "Auto-schedule placed round 1's courts" }).toBe(COURTS);
  // The template's slots reach the placed times, IN ROUND ORDER (ruling "round order": players play round after round): every round's courts
  // share one start, and round n starts one slot plus one gap after round n-1 (the template's minutes). Premise: +25+5 holds because all
  // 3 courts are used each round (12 players, courtCount 3, a 3-court venue); gapMinutes is the per-court changeover, not a round gap
  // (ledger ruling). With an idle court a round may start the minute the previous one ends.
  const placedFixtures = (await apiJson<{ scheduled_at: string | null; round_no: number }[]>(request, `/api/v1/divisions/${divisionId}/fixtures`)).data!;
  const roundStarts: number[] = [];
  for (let round = 1; round <= ROUNDS; round++) {
    const starts = [...new Set(placedFixtures.filter((f) => f.round_no === round && f.scheduled_at !== null).map((f) => Date.parse(f.scheduled_at!)))];
    expect(starts.length, `round ${round}: its courts are placed on one slot`).toBe(1);
    roundStarts.push(starts[0]!);
  }
  expect(roundStarts.length, "anti-vacuity: every round of the night checked").toBe(ROUNDS);
  expect(
    roundStarts.slice(1).map((t, i) => `round ${i + 2}: +${(t - roundStarts[i]!) / 60_000} min`),
    "round n starts at round n-1's start + matchMinutes + gapMinutes (the template's minutes)",
  ).toEqual(roundStarts.slice(1).map((_, i) => `round ${i + 2}: +${SLOT_MINUTES + GAP_MINUTES} min`));

  await page.goto(await divisionPath(request, divisionId, "?tab=fixtures"));
  await page.getByTestId("launch-start-division").click();
  await page.getByTestId("start-confirm").getByTestId("start-confirm-confirm").click();
  await expect(page.getByTestId("launch-start-division"), "started").toHaveCount(0, { timeout: STEP_MS });

  // ---- 3. Round 1 scored FROM THE PANEL: each court's link, the pad's Set score sheet ------------------------------------------
  type Court = { fixture_id: string; court: number; team1: { score: number | null }; team2: { score: number | null } };
  type View = { rounds: { round_no: number; matches: Court[] }[]; field_changes: { person_id: string; joined_before_round: number; left_after_round: number | null }[]; leaderboard: { person_id: string; name: string; total: number }[] };
  const view = async () => (await apiJson<View>(request, `/api/v1/stages/${stageId}/americano`)).data!;
  const round = (v: View, n: number) => v.rounds.find((r) => r.round_no === n)!;
  for (const c of round(await view(), 1).matches) {
    await page.goto(await divisionPath(request, divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    await page.locator(`[data-testid="americano-score-${c.fixture_id}"]`).click();
    await expect(page).toHaveURL(/\/f\/\d+$/, { timeout: STEP_MS });
    expect((await apiJson(request, `/api/v1/fixtures/${c.fixture_id}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} })).status).toBeLessThan(300);
    await page.reload();
    const pad = page.locator('[data-testid="score-pad"]');
    await pad.locator('[data-tile-id="setScore"]').click();
    const set = pad.locator('[data-role="v3-sheet"]');
    await expect(set).toBeVisible({ timeout: STEP_MS });
    for (const value of [SET, 2]) {
      const field = set.getByRole("spinbutton");
      await expect(async () => {
        await field.fill(String(value));
        await expect(field).toHaveValue(String(value), { timeout: 1_000 });
      }).toPass({ timeout: STEP_MS });
      await set.getByRole("button", { name: "Confirm", exact: true }).click();
    }
    await expect.poll(async () => (await apiJson<{ status: string }>(request, `/api/v1/fixtures/${c.fixture_id}/state`)).data?.status, { timeout: HOLD_MS + STEP_MS, message: "the short set decides the court" }).toBe("decided");
  }
  await page.goto(await divisionPath(request, divisionId, "?tab=fixtures"));
  const v1 = await view();
  for (const c of round(v1, 1).matches) expect([c.team1.score, c.team2.score], "round 1's court reads the set").toEqual([SET, 2]);
  expect(v1.leaderboard.filter((l) => l.total === SET).length + v1.leaderboard.filter((l) => l.total === 2).length, "the twelve: each court's four bank the set").toBe(COURTS * 4);
  await expect(page.locator('[data-testid^="americano-total-"]').filter({ hasText: new RegExp(`^${SET}$`) }), "the winners' rows on screen").toHaveCount(COURTS * 2, { timeout: STEP_MS });
  await expectNoHorizontalScroll(page);

  // ---- 4. Round 2 (a reach), then a 13th joins before round 3 -----------------------------------------------------------------
  for (const c of round(await view(), 2).matches) {
    expect((await apiJson(request, `/api/v1/fixtures/${c.fixture_id}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} })).status).toBeLessThan(300);
    expect((await apiJson(request, `/api/v1/fixtures/${c.fixture_id}/events`, "POST", { expected_seq: 1, type: "tennis.set_summary", payload: { home: SET, away: 1 } })).status).toBeLessThan(300);
  }
  const before3 = JSON.stringify((await view()).rounds.filter((r) => r.round_no <= 2));
  const thirteenth = await addPlayer(FIELD + 1);
  await page.goto(await divisionPath(request, divisionId, "?tab=entrants"));
  await dismissCookieBanner(page);
  const filter = page.getByTestId("entrants-add-individual-search");
  await expect(filter).toBeVisible({ timeout: STEP_MS });
  await filter.fill(thirteenth.full);
  await page.locator(`[data-person="${thirteenth.person}"]`).click();
  const notice = page.getByTestId("entrants-americano-late-note");
  await expect(notice, "the notice names the rounds redrawn to seat the newcomer").toBeVisible({ timeout: STEP_MS });
  await expect(notice).toHaveAttribute("data-redraws", "true");
  await expect(notice).toContainText(`3–${ROUNDS}`);
  const addButton = page.getByTestId("entrants-add-submit");
  await expect(addButton, "the button says what it will do").toHaveText(say("entrants.americanoLate.submit"));
  await addButton.click();
  await expect.poll(async () => (await view()).field_changes.some((f) => f.person_id === thirteenth.person), { timeout: STEP_MS, message: "the 13th is on the record" }).toBe(true);
  const v3 = await view();
  expect(JSON.stringify(v3.rounds.filter((r) => r.round_no <= 2)), "rounds 1-2 stand").toBe(before3);
  expect(v3.field_changes).toContainEqual({ person_id: thirteenth.person, joined_before_round: 3, left_after_round: null, returned_before_round: null });
  const seated = (v: View, n: number) => round(v, n).matches.length;
  expect(seated(v3, 3), "round 3 is still drawn").toBeGreaterThan(0);

  // ---- 5. Round 3 is played (a reach); one player WITHDRAWS after it, on the Entrants tab: left after round 3, her points kept --------
  type Seats = { rounds: { round_no: number; matches: { fixture_id: string; team1: { players: { person_id: string }[] }; team2: { players: { person_id: string }[] } }[] }[] };
  const seats = async () => (await apiJson<Seats>(request, `/api/v1/stages/${stageId}/americano`)).data!;
  for (const c of round(await view(), 3).matches) {
    expect((await apiJson(request, `/api/v1/fixtures/${c.fixture_id}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} })).status).toBeLessThan(300);
    expect((await apiJson(request, `/api/v1/fixtures/${c.fixture_id}/events`, "POST", { expected_seq: 1, type: "tennis.set_summary", payload: { home: SET, away: 0 } })).status).toBeLessThan(300);
  }
  // The leaver played round 3 (the first of the TWELVE seated in it, court by court), so her round-3 points are the ones that must be kept.
  // Never simply the first seat: the draw is seeded per stage, and the 13th joiner may hold it.
  const leaverPerson = (await seats()).rounds.find((r) => r.round_no === 3)!.matches
    .flatMap((m) => [...m.team1.players, ...m.team2.players].map((p) => p.person_id))
    .find((id) => people.some((p) => p.person === id));
  const leaver = people.find((p) => p.person === leaverPerson)!;
  expect(leaver, "premise: the round-3 player is one of the twelve").toBeDefined();
  const pointsBefore = (await view()).leaderboard.find((l) => l.person_id === leaver.person)!.total;
  expect(pointsBefore, "premise: she banked points in rounds 1-3").toBeGreaterThan(0);
  await page.goto(await divisionPath(request, divisionId, "?tab=entrants"));
  await dismissCookieBanner(page);
  // The row whose own name button reads exactly her name (a prefix such as "Walk A1" also starts "Walk A10").
  const entrantRow = page.locator("tbody tr").filter({ has: page.getByTestId("entrant-row-disclosure").filter({ hasText: new RegExp(`^${leaver.name}\\s*[▸▾]?$`) }) });
  await expect(entrantRow, "one entrants row for her").toHaveCount(1, { timeout: STEP_MS });
  await entrantRow.getByTestId("entrant-row-withdraw").click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible({ timeout: STEP_MS });
  await dialog.getByRole("button", { name: say("confirm.withdrawEntrant.label"), exact: true }).click();
  await expect(entrantRow.locator("[data-entrant-status]")).toHaveAttribute("data-entrant-status", "withdrawn", { timeout: STEP_MS });
  await page.goto(await divisionPath(request, divisionId, "?tab=fixtures"));
  await expect(page.getByTestId(`americano-row-left-${leaver.person}`), "her row says when she left").toHaveText(say("americano.row.left", { round: 3 }), { timeout: STEP_MS });
  const v4 = await view();
  expect(v4.leaderboard.find((l) => l.person_id === leaver.person)!.total, "she keeps her points").toBe(pointsBefore);
  expect(v4.field_changes).toContainEqual({ person_id: leaver.person, joined_before_round: 1, left_after_round: 3, returned_before_round: null });
  const later = (await seats()).rounds.filter((x) => x.round_no >= 4);
  expect(later.length, "rounds 4 onward are still drawn").toBe(ROUNDS - 3);
  for (const r of later) {
    expect(r.matches.flatMap((m) => [...m.team1.players, ...m.team2.players]).map((p) => p.person_id), `round ${r.round_no}: she is seated in none`).not.toContain(leaver.person);
  }
  await expectNoHorizontalScroll(page);

  // The timed division plays tennis's `short-sets` variant, whose set is the template's own short set (gamesTo SET), so a set to SET games is a real set.
  // ---- 6. A timed session: Time at a level score through the pad is a draw ----------------------------------------------------
  const timed = await startedSession(request, { mode: "americano", name: "W7 walk timed", tag: TAG, sport: "tennis", variant: "short-sets", players: 4, courtCount: 1, rounds: 2, start: false });
  const patched = await apiJson(request, `/api/v1/stages/${timed.stageId}`, "PATCH", { matchLength: "timed", roundMinutes: 12 });
  expect(patched.status, JSON.stringify(patched.error)).toBe(200);
  expect((await apiJson(request, `/api/v1/divisions/${timed.divisionId}/start`, "POST")).status).toBeLessThan(300);
  const tcourt = (await apiJson<View>(request, `/api/v1/stages/${timed.stageId}/americano`)).data!.rounds.find((r) => r.round_no === 1)!.matches[0]!;
  expect((await apiJson(request, `/api/v1/fixtures/${tcourt.fixture_id}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} })).status).toBeLessThan(300);
  await page.goto(await divisionPath(request, timed.divisionId, "?tab=fixtures"));
  await page.locator(`[data-testid="americano-score-${tcourt.fixture_id}"]`).click();
  await expect(page).toHaveURL(/\/f\/\d+$/, { timeout: STEP_MS });
  // A non-zero LEVEL score through the pad first: a short set each way (the template's gamesTo-2 and 2-gamesTo), two commits, still in play.
  await page.reload();
  await dismissCookieBanner(page);
  const tpad = page.locator('[data-testid="score-pad"]');
  const tsheet = tpad.locator('[data-role="v3-sheet"]');
  for (const [n, [h, a]] of ([[SET, 2], [2, SET]] as const).entries()) {
    await tpad.locator('[data-tile-id="setScore"]').click();
    await expect(tsheet).toBeVisible({ timeout: STEP_MS });
    for (const value of [h, a]) {
      const field = tsheet.getByRole("spinbutton");
      await expect(async () => {
        await field.fill(String(value));
        await expect(field).toHaveValue(String(value), { timeout: 1_000 });
      }).toPass({ timeout: STEP_MS });
      await tsheet.getByRole("button", { name: "Confirm", exact: true }).click();
    }
    await expect.poll(async () => (await apiJson<{ type: string }[]>(request, `/api/v1/fixtures/${tcourt.fixture_id}/events?since_seq=0`)).data!.filter((e) => e.type === "tennis.set_summary").length, { timeout: HOLD_MS + STEP_MS }).toBe(n + 1);
  }
  expect((await apiJson<{ status: string }>(request, `/api/v1/fixtures/${tcourt.fixture_id}/state`)).data?.status, "level, so still in play").toBe("in_play");
  await page.getByTestId("match-actions-toggle").click();
  await page.getByTestId("pad-time-call").click();
  await expect(page.getByTestId("pad-time-confirm-panel")).toContainText(say("pad.timeCall.confirmDraw"));
  await page.getByTestId("pad-time-confirm").click();
  await expect.poll(async () => (await apiJson<{ status: string }>(request, `/api/v1/fixtures/${tcourt.fixture_id}/state`)).data?.status, { timeout: STEP_MS }).toBe("decided");
  const tview = (await apiJson<{ rounds: View["rounds"]; leaderboard: { total: number; won: number }[] }>(request, `/api/v1/stages/${timed.stageId}/americano`)).data!;
  const tc = tview.rounds.flatMap((r) => r.matches).find((m) => m.fixture_id === tcourt.fixture_id)!;
  expect([tc.team1.score, tc.team2.score], "level at the scripted games").toEqual([SET + 2, SET + 2]);
  expect(tview.leaderboard.map((l) => [l.total, l.won]), "a draw: the level total on all four rows, nobody won").toEqual(Array(4).fill([SET + 2, 0]));

  // ---- 7. Finish: the stage completes, the table is locked --------------------------------------------------------------------
  await page.goto(await divisionPath(request, divisionId, "?tab=fixtures"));
  const finish = page.getByTestId("stage-complete");
  await expect(finish, "Finish is on the stage card").toBeVisible({ timeout: STEP_MS });
  {
    // The unplayed rounds hold the stage open: settle them (a reach) so Finish is the organiser's one act.
    await expect(finish, "Finish waits while rounds are unplayed").toBeDisabled();
    for (const r of (await view()).rounds.filter((x) => x.round_no >= 4)) {
      for (const c of r.matches) {
        const st = (await apiJson<{ status: string; last_seq: number | null }>(request, `/api/v1/fixtures/${c.fixture_id}/state`)).data!;
        if (st.status === "decided" || st.status === "finalized") continue;
        let seq = st.last_seq ?? 0;
        if (st.status === "scheduled") {
          expect((await apiJson(request, `/api/v1/fixtures/${c.fixture_id}/events`, "POST", { expected_seq: seq, type: "core.start", payload: {} })).status).toBeLessThan(300);
          seq += 1;
        }
        expect((await apiJson(request, `/api/v1/fixtures/${c.fixture_id}/events`, "POST", { expected_seq: seq, type: "tennis.set_summary", payload: { home: SET, away: 0 } })).status).toBeLessThan(300);
      }
    }
    await page.reload();
  }
  await expect(finish).toBeEnabled({ timeout: STEP_MS });
  await finish.click();
  await expect.poll(stageStatus, { timeout: STEP_MS, message: "Finish completed the stage" }).toBe("complete");
  expect((await page.getByTestId("americano-standings").locator('[data-testid^="americano-place-"]').allTextContents()).length, "the final table lists the twelve, the 13th and the leaver").toBe(FIELD + 1);
  await expectNoHorizontalScroll(page);
});

async function shotName(page: import("@playwright/test").Page, name: string): Promise<void> {
  const dir = process.env.W7A_EVIDENCE;
  if (dir === undefined || dir === "") return;
  await page.screenshot({ path: `${dir}/w7a-b-walk-${name}-${page.viewportSize()?.width ?? 0}.png` });
}
