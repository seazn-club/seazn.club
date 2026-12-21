import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { TAG, activeOrgIdFromRequest, apiJson, competitionPath, divisionPath, expectNoHorizontalScroll, seedVenueWithCourts } from "./helpers";
import { showAllFixtures } from "./support/swiss-app-a-kit";
import { dismissCookieBanner } from "./scorepad-a11y-kit";
import {
  ES,
  addEntrant,
  byeRowsOf,
  deDivision,
  deadOf,
  frameOf,
  homeWins,
  marksOn,
  newCompetition,
  playOut,
  say,
  type Fx,
} from "./support/w6-double-elim-kit";

// W6 double elimination, app PR A (spec 2026-11-23-format-matrix-w6-double-elim-design.md; rulebook-W6-double-elim.md). One describe per task that
// owes a browser proof (plan Task 14, inventory B), each driven through the real organiser screens and read back from the record.
//
// EXPECTED VALUES. Dead lines, byes and marks come from the REFERENCE (`packages/reference` `doubleElimDeadLines`, through the kit's `deadOf`):
// `LB a.b` is the stored `ext_key` `lb-r{a-1}-i{b-1}`. Every sentence the screen is expected to say is read from the dictionaries the product renders
// (`say`), never typed. The late player's opponent is the LOWEST-seeded bye holder (RB4-L4, RB6-L4): with `frame - n` byes the top seeds hold them, so
// the holder is the seed `frame - n`, computed here, never read from the product.
//
// SERIAL OR NOT. No describe shares module state: every test builds its own competition, divisions and entrants over the v1 API (REACHES) and the
// page is the thing under test, so the file runs in the default parallel project and NO describe is serial. (Nothing here flips an org-wide setting.)
//
// The void line (LB 1.2 at five; every `dead === 2` line of `doubleElimDeadLines`) is rendered by the owner's option C (task 14c): the organiser's run
// sheet shows a muted "No match: both places are empty in the draw" row (`run-sheet-void`: no names, no status word, no Result link, no time to set), and
// the public schedule, bracket and match page leave it out (the match URL is Not found). Every sentence is the dictionaries' (`say`).

const STEP_MS = 20_000;
const REACH_MS = 2_500;
/** Test budget from its own counts (AGENTS.md class 20): page loads plus the reaches (API calls) it makes. */
const budget = (navs: number, reaches = 0) => Math.max(120_000, navs * STEP_MS + reaches * REACH_MS);

const START_AT = "2030-08-01T09:00:00.000Z";
const scheduleSettings = (courts: string[]) => ({
  tz: "UTC",
  config: { startAt: START_AT, matchMinutes: 30, gapMinutes: 0, courts, perEntrantMinRest: 0, blackouts: [], sessionWindows: [] },
});

/** The organiser's Start: the console's button, then its confirmation. */
async function pressStart(page: Page) {
  await page.getByTestId("launch-start-division").click();
  await page.getByTestId("start-confirm").getByTestId("start-confirm-confirm").click();
}
const divisionStatus = async (request: APIRequestContext, divisionId: string) =>
  (await apiJson<{ status: string }>(request, `/api/v1/divisions/${divisionId}`)).data?.status;
const rowOf = (page: Page, f: Fx) => page.locator(`li[data-fixture-no="${f.fixture_no}"]`);
const byKey = (rows: Fx[], key: string) => {
  const f = rows.find((r) => r.ext_key === key);
  expect(f, `premise: the stage holds ${key}`).toBeDefined();
  return f!;
};
const withMarks = (rows: Fx[]) => rows.reduce((s, f) => s + marksOn(f), 0);
const totalDead = (n: number) => [...deadOf(n).values()].reduce((s, v) => s + v, 0);

// T4 (RB6-B1..B4; carried 1): a draw's dead seats are stored as marks and a dead line is never placed. Nothing in the e2e suite drove a
// non-power-of-two double elimination before this: every other spec uses four or eight.
test.describe("W6 dead lines never take a court", () => {
  test("a double elimination of five: the run sheet shows the byes and the void line, and BUILD gives those lines no time and no court", async ({ page, request }) => {
    test.setTimeout(budget(3, 20));
    const orgId = await activeOrgIdFromRequest(request);
    const { courts } = await seedVenueWithCourts(request, [`Dead Court A ${TAG}`, `Dead Court B ${TAG}`], { orgId });
    const comp = await newCompetition(request, "W6 dead lines");
    const de = await deDivision(request, comp.id, "Dead five", 5);
    const ref = deadOf(5);
    expect(ref.size, "anti-vacuity: the reference lists dead lines at five (RB6-B2: LB 1.1, 1.2, 2.2)").toBe(3);
    const lines = await de.rows();
    expect(withMarks(lines), `the stage stores the reference's ${totalDead(5)} marked seats`).toBe(totalDead(5));
    const voidKey = [...ref].find(([, v]) => v === 2)![0];
    const voided = byKey(lines, voidKey);
    expect([voided.status, voided.outcome, voided.home_entrant_id, voided.away_entrant_id], "the two-dead line is void, unseated, no result").toEqual(["abandoned", null, null, null]);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    await showAllFixtures(page);
    const sheet = page.getByTestId("stage-run-sheet");
    // The draw's own byes (frame - n) plus the one-dead losers' lines: five rows, none of them playable.
    await expect(sheet.getByTestId("run-sheet-bye"), "the byes the reference lists").toHaveCount(byeRowsOf(5), { timeout: STEP_MS });
    // The draw's own bye rows name the entrant who sits out, in the dictionary's sentence (seeds 1..frame-n hold them, RB4-D2).
    for (let seed = 1; seed <= frameOf(5) - 5; seed++) {
      await expect(sheet.getByTestId("run-sheet-bye").filter({ hasText: `${de.names[seed - 1]!} · ${say("schedule.outcome.byeAdvance")}` }), `seed ${seed} sits out in round 1`).toHaveCount(1);
    }
    // The void line, option C: a muted "No match" row for the organiser, one per reference void line (`dead === 2`), in the dictionary's words.
    const voidKeys = [...ref].filter(([, v]) => v === 2).map(([k]) => k);
    expect(voidKeys.length, "anti-vacuity: the reference lists a void line at five").toBeGreaterThan(0);
    await expect(sheet.getByTestId("run-sheet-void"), "one void row per reference void line").toHaveCount(voidKeys.length, { timeout: STEP_MS });
    const voidRow = rowOf(page, voided);
    await expect(voidRow, "the void line is on the sheet, as the void row").toHaveAttribute("data-testid", "run-sheet-void", { timeout: STEP_MS });
    await expect(voidRow, "it says it is no match, in the dictionary's sentence").toHaveText(say("schedule.voidLine"));
    await expect(voidRow, "never the bye row (byeRowsOf counts those)").not.toHaveAttribute("data-testid", "run-sheet-bye");
    await expect(voidRow.locator('[data-row-action="set_time"]'), "and cannot be given a time").toHaveCount(0);
    await expect(voidRow.getByRole("link"), "no Result link").toHaveCount(0);
    await expect(voidRow, "no status word").not.toContainText(/abandon/i);
    // The round bar over it is honest: the losers' round 1 holds a bye and the void line and no match, so it reads the bye's word, never "1 of 1 done".
    await expect(sheet.getByTestId("run-sheet-round-bar").filter({ hasText: say("runsheet.round.done.one", { done: 1, total: 1 }) }), "no bar claims a finished match").toHaveCount(0);
    await expect(sheet.getByTestId("run-sheet-round-bar").filter({ hasText: say("runsheet.round.byes.one") }), "the void round says Bye").not.toHaveCount(0);
    expect(byeRowsOf(5), "anti-vacuity: the sheet owes bye rows").toBeGreaterThan(0);
    await expectNoHorizontalScroll(page);

    // BUILD + apply, the way the Schedule tab's Build does.
    const put = await apiJson(request, `/api/v1/divisions/${de.divisionId}/schedule-settings`, "PUT", scheduleSettings(courts.map((c) => c.id)));
    expect(put.status, JSON.stringify(put.error)).toBeLessThan(300);
    const build = await apiJson<{ assignments: { fixture_id: string; scheduled_at: string; court_id: string }[] }>(request, `/api/v1/stages/${de.stageId}/schedule/auto`, "POST", { only_unlocked: false });
    expect(build.status, JSON.stringify(build.error)).toBe(200);
    const applied = await apiJson(request, `/api/v1/stages/${de.stageId}/schedule/apply`, "POST", { assignments: build.data!.assignments.map((a) => ({ fixture_id: a.fixture_id, scheduled_at: a.scheduled_at, court_id: a.court_id })), source: "auto" });
    expect(applied.status, JSON.stringify(applied.error)).toBe(200);

    const after = await de.rows();
    const dead = after.filter((f) => ref.has(f.ext_key ?? ""));
    expect(dead.length, "the three dead lines, read back").toBe(ref.size);
    for (const f of dead) expect([f.scheduled_at, f.court_id], `${f.ext_key} holds no time and no court`).toEqual([null, null]);
    const placed = after.filter((f) => f.scheduled_at !== null && f.court_id !== null);
    expect(placed.length, "the positive pair: BUILD did place real lines").toBeGreaterThan(0);
    await page.reload();
    await showAllFixtures(page);
    const nameOf = new Map(courts.map((c) => [c.id, c.name]));
    for (const f of placed.slice(0, 3)) {
      await expect(rowOf(page, f), `${f.ext_key} names its court on the run sheet`).toContainText(nameOf.get(f.court_id!)!, { timeout: STEP_MS });
    }
    for (const f of dead) await expect(rowOf(page, f).locator('[data-row-action="set_time"]'), `${f.ext_key} still offers no time`).toHaveCount(0);
    await expectNoHorizontalScroll(page);
  });

  test("a double elimination of five, public: the void line is absent from the schedule, the bracket, the competition page and the calendar, and its match URL is Not found", async ({ page, request }) => {
    test.setTimeout(budget(4, 12));
    const comp = await newCompetition(request, "W6 public void", "public");
    const de = await deDivision(request, comp.id, "Public five", 5, { start: true });
    const ref = deadOf(5);
    const voidKeys = [...ref].filter(([, v]) => v === 2).map(([k]) => k);
    expect(voidKeys.length, "anti-vacuity: the reference lists a void line at five").toBeGreaterThan(0);
    const lines = await de.rows();
    const voided = voidKeys.map((k) => byKey(lines, k));
    const real = lines.find((f) => !ref.has(f.ext_key ?? "") && f.home_entrant_id !== null && f.away_entrant_id !== null);
    expect(real, "premise: a seated, ordinary line").toBeDefined();
    const [, orgSlug, compSlug, divSlug] = /^\/o\/([^/]+)\/c\/([^/]+)\/d\/([^/]+)/.exec(await divisionPath(request, de.divisionId))!;
    const base = `/live/${orgSlug}/${compSlug}/${divSlug}`;
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const tab of ["schedule", "standings"]) {
      await page.goto(`${base}?tab=${tab}`);
      await dismissCookieBanner(page);
      // The positive pair first: the public page is rendering this division's lines (an ordinary line is linked), so the absence below is the filter's.
      await expect(page.locator(`a[href$="/fixtures/${real!.id}"]`).first(), `${tab}: an ordinary line is linked`).toBeAttached({ timeout: STEP_MS });
      for (const f of voided) await expect(page.locator(`a[href$="/fixtures/${f.id}"]`), `${tab}: the void line is left out`).toHaveCount(0);
      await expect(page.getByText(say("schedule.voidLine")), `${tab}: and nothing says "No match" to a spectator`).toHaveCount(0);
      await expectNoHorizontalScroll(page);
    }
    // The competition page (the hub): its Matches and Knockout tabs carry a card per match, and none for the void line. Positive pair first - the same
    // tab shows an ordinary line's card - because a hub that has not mounted its tab yet would satisfy the absence alone.
    for (const tab of ["matches", "knockout"]) {
      await page.goto(`/live/${orgSlug}/${compSlug}?tab=${tab}`);
      await dismissCookieBanner(page);
      await expect(page.getByTestId(`mh-match-${real!.id}`).first(), `hub ${tab}: an ordinary line has its card`).toBeVisible({ timeout: STEP_MS });
      for (const f of voided) await expect(page.getByTestId(`mh-match-${f.id}`), `hub ${tab}: the void line has no card`).toHaveCount(0);
      await expectNoHorizontalScroll(page);
    }
    // The calendar feed: an event per ordinary line (keyed on the fixture id, UID:<id>@<host>), and none for the void line.
    const feed = await request.get(`${base}/calendar.ics`);
    expect(feed.status(), "the calendar feed answers").toBe(200);
    const ics = await feed.text();
    expect(ics, "positive pair: an ordinary line is an event").toContain(`UID:${real!.id}@`);
    for (const f of voided) expect(ics.includes(f.id), `${f.ext_key}: no calendar event for the void line`).toBe(false);
    // Its match page is Not found, the answer any unknown fixture gets; an ordinary line's page is there.
    for (const f of voided) {
      const gone = await page.goto(`${base}/fixtures/${f.id}`);
      expect(gone?.status(), `${f.ext_key}: its public match page is Not found`).toBe(404);
    }
    const there = await page.goto(`${base}/fixtures/${real!.id}`);
    expect(there?.status(), "the positive pair: an ordinary line's page answers").toBe(200);
  });

  test("a double elimination of eight (a full frame): no bye row, no mark, no void line — the named empty case", async ({ page, request }) => {
    test.setTimeout(budget(1, 6));
    const comp = await newCompetition(request, "W6 full frame");
    const de = await deDivision(request, comp.id, "Full eight", 8);
    expect(deadOf(8).size, "the reference lists no dead line at eight (RB6-B1)").toBe(0);
    const lines = await de.rows();
    expect([lines.length, withMarks(lines), lines.filter((f) => f.status === "abandoned").length], "fourteen lines, no mark, no void line").toEqual([14, 0, 0]);
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await expect(page.getByTestId("stage-run-sheet")).toBeVisible({ timeout: STEP_MS });
    await expect(page.getByTestId("run-sheet-bye"), "no bye row at eight").toHaveCount(byeRowsOf(8));
  });
});

// T5 (RB6-B3, B4; Review Focus 5): a FED double elimination's draw row. A league of six feeds the top five (timing: setup); the finals are drawn on
// day one with their dead seats already marked, the desk owes the draw until the seed proposal is confirmed, and owes none after.
test.describe("W6 a fed double elimination: the draw row clears at the confirm", () => {
  test("the desk's Needs-you names the draw until the confirm, then the row is gone and the marks stand; a bye holder who leaves un-fills the draw and it is owed again", async ({ page, request }) => {
    test.setTimeout(budget(5, 110));
    const orgId = await activeOrgIdFromRequest(request);
    const { courts } = await seedVenueWithCourts(request, [`Fed Court A ${TAG}`, `Fed Court B ${TAG}`], { orgId });
    const comp = await newCompetition(request, "W6 fed draw");
    const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.id}/divisions`, "POST", { name: "Fed", sport_key: "badminton", variant_key: "bwf", config: {} });
    expect(div.status, JSON.stringify(div.error)).toBe(201);
    const divisionId = div.data!.id;
    const ents = await apiJson<{ id: string; seed: number }[]>(
      request,
      `/api/v1/divisions/${divisionId}/entrants`,
      "POST",
      Array.from({ length: 6 }, (_, i) => ({ kind: "individual", display_name: `Fed P${i + 1} ${TAG}`, seed: i + 1 })),
    );
    expect(ents.status, JSON.stringify(ents.error)).toBe(201);
    const seedOf = new Map(ents.data!.map((e) => [e.id, e.seed]));
    const league = await apiJson<{ id: string }>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", { seq: 1, kind: "league", name: "League", config: {} });
    const finals = await apiJson<{ id: string }>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", {
      seq: 2,
      kind: "double_elim",
      name: "Finals",
      config: { bracketReset: false }, // W6 app B Task 9: the reset is the default now; this fed-finals journey was written for the single match
      progression: { sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 5 }] }], placement: "rank_order", timing: "setup" },
    });
    expect(league.status, JSON.stringify(league.error)).toBe(201);
    expect(finals.status, JSON.stringify(finals.error)).toBe(201);
    for (const [id, what] of [[league.data!.id, "league"], [finals.data!.id, "finals"]] as const) {
      if (what === "finals") expect((await apiJson(request, `/api/v1/divisions/${divisionId}/start`, "POST")).status).toBe(200);
      const gen = await apiJson(request, `/api/v1/stages/${id}/generate`, "POST");
      expect(gen.status, `${what}: ${JSON.stringify(gen.error)}`).toBe(200);
    }
    const all = async () => ((await apiJson<Fx[]>(request, `/api/v1/divisions/${divisionId}/fixtures`)).data ?? []);
    const leagueRows = (await all()).filter((f) => f.stage_id === league.data!.id);
    expect(leagueRows.length, "premise: a league of six plays fifteen").toBe(15);
    // The better (lower) seed wins every match, so the table is P1 > P2 > ... > P6 and the top five qualify.
    for (const f of leagueRows) await homeWins(request, f.id, seedOf.get(f.home_entrant_id!)! < seedOf.get(f.away_entrant_id!)!);
    const done = await apiJson(request, `/api/v1/stages/${league.data!.id}/complete`, "POST", {});
    expect(done.status, JSON.stringify(done.error)).toBe(200);

    const dayOne = (await all()).filter((f) => f.stage_id === finals.data!.id);
    expect(withMarks(dayOne), "the finals' dead seats are marked at setup (the reference's five)").toBe(totalDead(5));
    expect(totalDead(5), "anti-vacuity").toBeGreaterThan(0);

    const needsDraw = page.locator('[data-attention="needs_draw"]');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(await competitionPath(request, comp.id));
    await dismissCookieBanner(page);
    await expect(needsDraw, "before the confirm the desk owes the draw").toHaveCount(1, { timeout: STEP_MS });
    await expect(needsDraw).toContainText(say("desk.needsYou.needs_draw", { division: "Fed", stage: "Finals" }));
    await expectNoHorizontalScroll(page);

    const proposal = await apiJson<{ id: string; computed: { ties: { slots: string[]; entrantIds: string[] }[] } }>(request, `/api/v1/stages/${finals.data!.id}/seed-proposal`, "POST");
    expect(proposal.status, JSON.stringify(proposal.error)).toBeLessThan(300);
    const confirmed = await apiJson(request, `/api/v1/stages/${finals.data!.id}/seed-proposal/confirm`, "POST", {
      proposalId: proposal.data!.id,
      ...(proposal.data!.computed.ties.length > 0 ? { tiePicks: proposal.data!.computed.ties.map((t) => ({ slots: t.slots, order: t.entrantIds })) } : {}),
    });
    expect(confirmed.status, JSON.stringify(confirmed.error)).toBe(200);

    await page.reload();
    // The desk's own positive first (the division's ledger row has rendered), so "no draw row" below is not just an empty page.
    await expect(page.getByTestId("desk-ledger-row").filter({ hasText: "Fed" }).first(), "the desk rendered the division's row").toBeVisible({ timeout: STEP_MS });
    await expect(needsDraw, "after the confirm no draw is owed (the row is gone)").toHaveCount(0, { timeout: STEP_MS });
    const seated = (await all()).filter((f) => f.stage_id === finals.data!.id);
    expect(withMarks(seated), "the marks are unchanged by the confirm").toBe(totalDead(5));
    expect(new Set(seated.flatMap((f) => [f.home_entrant_id, f.away_entrant_id]).filter(Boolean)).size, "the five qualifiers are seated").toBe(5);

    // THE UN-FILL (task 5 review I-1): the first seed holds a structural bye at five (RB4-D2: the top `frame - n` seeds). They leave AFTER the
    // confirm, which stales the confirmed seed proposal and wipes every seat; the setup writer re-runs. The draw is owed again, the reference's
    // marks and the void line are back, and BUILD still gives no dead line a time or a court.
    const leaver = ents.data!.find((e) => e.seed === 1)!;
    expect(frameOf(5) - 5, "premise: the draw has byes, and seed 1 is the first holder").toBeGreaterThanOrEqual(1);
    expect(seated.some((f) => f.home_entrant_id === leaver.id || f.away_entrant_id === leaver.id), "premise: the leaver was seated by the confirm").toBe(true);
    expect((await apiJson(request, `/api/v1/entrants/${leaver.id}/withdraw`, "POST")).status).toBe(200);
    const unfilled = (await all()).filter((f) => f.stage_id === finals.data!.id);
    expect(unfilled.filter((f) => f.home_entrant_id !== null || f.away_entrant_id !== null).length, "premise: the un-fill emptied every seat").toBe(0);
    expect(withMarks(unfilled), "the reference's marks are back after the wipe").toBe(totalDead(5));
    const voidKeyFed = [...deadOf(5)].find(([, v]) => v === 2)![0];
    const voidFed = byKey(unfilled, voidKeyFed);
    expect([voidFed.status, voidFed.outcome], `${voidKeyFed} is void again, with no result`).toEqual(["abandoned", null]);
    await page.reload();
    await expect(needsDraw, "the draw is owed again").toHaveCount(1, { timeout: STEP_MS });
    await expect(needsDraw).toContainText(say("desk.needsYou.needs_draw", { division: "Fed", stage: "Finals" }));
    await expectNoHorizontalScroll(page);

    const put = await apiJson(request, `/api/v1/divisions/${divisionId}/schedule-settings`, "PUT", scheduleSettings(courts.map((c) => c.id)));
    expect(put.status, JSON.stringify(put.error)).toBeLessThan(300);
    const build = await apiJson<{ assignments: { fixture_id: string; scheduled_at: string; court_id: string }[] }>(request, `/api/v1/stages/${finals.data!.id}/schedule/auto`, "POST", { only_unlocked: false });
    expect(build.status, JSON.stringify(build.error)).toBe(200);
    const applied = await apiJson(request, `/api/v1/stages/${finals.data!.id}/schedule/apply`, "POST", { assignments: build.data!.assignments.map((a) => ({ fixture_id: a.fixture_id, scheduled_at: a.scheduled_at, court_id: a.court_id })), source: "auto" });
    expect(applied.status, JSON.stringify(applied.error)).toBe(200);
    const built = (await all()).filter((f) => f.stage_id === finals.data!.id);
    const deadFed = built.filter((f) => deadOf(5).has(f.ext_key ?? ""));
    expect(deadFed.length, "the reference's three dead lines, read back").toBe(deadOf(5).size);
    for (const f of deadFed) expect([f.scheduled_at, f.court_id], `${f.ext_key} holds no time and no court after the un-fill`).toEqual([null, null]);
    expect(built.filter((f) => !deadOf(5).has(f.ext_key ?? "") && f.scheduled_at !== null && f.court_id !== null).length, "anti-vacuity: BUILD placed other lines").toBeGreaterThan(0);
  });
});

// T6 (call 32; ruling 306(d)): a stored void line is settled, so the open count no longer waits on it.
test.describe("W6 a field of five finishes without a manual Complete", () => {
  test("auto-progress on: the last decided result completes the stage over its void line", async ({ page, request }) => {
    test.setTimeout(budget(1, 90));
    const comp = await newCompetition(request, "W6 auto advance");
    const de = await deDivision(request, comp.id, "Auto five", 5, { autoProgress: true, start: true });
    const voidKey = [...deadOf(5)].find(([, v]) => v === 2)![0];
    const statuses: string[] = [];
    const played = await playOut(request, de.rows, async () => void statuses.push((await de.stageStatus()) ?? "-"));
    expect(played, "anti-vacuity: lines were played").toBeGreaterThan(1);
    expect(statuses.slice(0, -1).every((s) => s === "active"), `the stage holds until the last result (${statuses.join(",")})`).toBe(true);
    expect(statuses.at(-1), "and completes on the last, with no Complete pressed").toBe("complete");
    expect(byKey(await de.rows(), voidKey).status, "over the void line, which was never played").toBe("abandoned");

    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    await expect(page.getByTestId("stage-locked"), "the stage reads as finished").toBeAttached({ timeout: STEP_MS });
    await expect(page.getByTestId("stage-complete"), "there is nothing left to complete").toHaveCount(0);
  });

  test("auto-progress off: the stage holds after the last result and the organiser's Complete is accepted over the void line", async ({ page, request }) => {
    test.setTimeout(budget(2, 90));
    const comp = await newCompetition(request, "W6 manual complete");
    const de = await deDivision(request, comp.id, "Manual five", 5, { start: true });
    const played = await playOut(request, de.rows);
    expect(played, "anti-vacuity: lines were played").toBeGreaterThan(1);
    expect(await de.stageStatus(), "nothing advances the stage").toBe("active");
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const complete = page.getByTestId("stage-complete");
    await expect(complete).toBeEnabled({ timeout: STEP_MS });
    await complete.click();
    await expect.poll(() => de.stageStatus(), { timeout: STEP_MS }).toBe("complete");
    await expect(page.getByTestId("schedule-warning"), "the void line did not refuse Complete").toHaveCount(0);
  });
});

// T8 (RB6-P1..P3): Rebuild carries a double elimination's slots by lane role. Four lines laid out hour by hour, the grand final alone on Court 2.
test.describe("W6 Rebuild keeps the grand final's court", () => {
  test("a four laid out, a fifth entrant, Rebuild on the desk: the grand final holds its court and time; the new lines are unscheduled", async ({ page, request }) => {
    test.setTimeout(budget(3, 20));
    const orgId = await activeOrgIdFromRequest(request);
    const { venueId, courts } = await seedVenueWithCourts(request, [`Role Court ${TAG}`, `Final Court ${TAG}`], { orgId });
    const comp = await newCompetition(request, "W6 role carry");
    const de = await deDivision(request, comp.id, "Role four", 4);
    const before = await de.rows();
    expect(before.length, "premise: a four draws six lines").toBe(6);
    let oldGf = { scheduled_at: "", court_id: "" };
    for (const [i, f] of before.entries()) {
      const at = `2030-06-15T${String(8 + i).padStart(2, "0")}:00:00.000Z`;
      const court = f.ext_key === "gf" ? courts[1]! : courts[0]!;
      const placed = await apiJson(request, `/api/v1/fixtures/${f.id}`, "PATCH", { scheduled_at: at, venue_id: venueId, court_id: court.id });
      expect(placed.status, JSON.stringify(placed.error)).toBe(200);
      if (f.ext_key === "gf") oldGf = { scheduled_at: at, court_id: court.id };
    }
    expect((await addEntrant(request, de.divisionId, `Role P5 ${TAG}`, 5)).status).toBe(201);

    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const banner = page.getByTestId("roster-drift-banner");
    await expect(banner).toBeVisible({ timeout: STEP_MS });
    await banner.getByTestId("roster-drift-rebuild").click();
    const dialog = page.getByRole("alertdialog", { name: say("progression.rosterDrift.confirmTitle") });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: say("progression.rosterDrift.confirmLabel") }).click();

    // The click only STARTS the Rebuild: reading the rows now read the old six on the CI run that went red once (the notice then counted "6 drawn in
    // their place"), so the expected notice was built from a draw that had not happened. Wait until no old line is left, then read the new draw.
    const oldIds = new Set(before.map((f) => f.id));
    await expect
      .poll(async () => (await de.rows()).filter((f) => oldIds.has(f.id)).length, { message: "Rebuild replaced every old line", timeout: STEP_MS })
      .toBe(0);
    const after = await de.rows();
    // Six lines replaced by the fresh draw of five (fourteen); six slots carried by role, none freed, the two new real lines unscheduled.
    const expected = [
      say("progression.rosterDrift.rebuiltNotice", { removed: before.length }),
      say("progression.rosterDrift.rebuiltCreated", { created: after.length }),
      say("progression.rosterDrift.rebuiltSlots", { kept: 6, freed: 0, unscheduled: 2 }),
    ].join(" ");
    await expect(page.getByText(expected), "the Rebuild notice counts what moved").toBeVisible({ timeout: STEP_MS });
    expect(after.length, "the fresh draw of five").toBe(14);
    const gf = byKey(after, "gf");
    expect({ scheduled_at: gf.scheduled_at && new Date(gf.scheduled_at).toISOString(), court_id: gf.court_id }, "the grand final keeps the grand final's slot").toEqual(oldGf);
    await showAllFixtures(page);
    await expect(rowOf(page, gf), "the run sheet's grand final names the final's court").toContainText(courts[1]!.name, { timeout: STEP_MS });
    const unscheduled = after.filter((f) => f.scheduled_at === null && f.status === "scheduled" && f.home_entrant_id !== null && f.away_entrant_id !== null);
    expect(unscheduled.length, "the new real lines hold no slot yet (the notice said 2 unscheduled)").toBeGreaterThan(0);
    for (const f of unscheduled.slice(0, 2)) {
      await expect(rowOf(page, f), `${f.ext_key} reads "${say("runsheet.noTimeYet")}" on the run sheet`).toContainText(say("runsheet.noTimeYet"), { timeout: STEP_MS });
    }
    const marked = after.filter((f) => marksOn(f) > 0);
    expect(marked.length, "anti-vacuity: the fresh draw of five has mark-carrying lines").toBeGreaterThan(0);
    expect(marked.every((f) => f.scheduled_at === null && f.court_id === null), "no mark-carrying line took a slot").toBe(true);
  });
});

// T9/T10 (RB6-L1..L4, B6; rulings 263, 271): "Add late player" on a running double elimination, read on the REAL page (Task 10 review M6: the page's
// kind wiring had a unit witness only on the component side).
test.describe("W6 the desk adds a late player into the winners' bracket", () => {
  test("seven Started: the rail's item lands on the double-elimination note; the add takes seed 1's bye and the losers' line goes live", async ({ page, request }) => {
    test.setTimeout(budget(4, 12));
    const comp = await newCompetition(request, "W6 late bye");
    const de = await deDivision(request, comp.id, "Late seven", 7, { start: true });
    const holder = await de.seeded(frameOf(7) - 7); // the lowest-seeded bye holder (RB4-L4): the byes go to the top `frame - n` seeds
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    await showAllFixtures(page);
    await expect(page.getByTestId("run-sheet-bye"), "before: the draw's bye and the one-dead losers' line").toHaveCount(byeRowsOf(7), { timeout: STEP_MS });
    expect(byeRowsOf(7), "anti-vacuity").toBeGreaterThan(0);

    await page.getByTestId("stage-more").click();
    const item = page.getByTestId("stage-add-late-player");
    await expect(item).toContainText(say("knockout.addToBracket"));
    await item.click();
    await expect(page).toHaveURL(/[?&]tab=entrants/, { timeout: STEP_MS });
    const form = page.locator("#add-entrant");
    await expect(form.getByTestId("entrants-knockout-late-note"), "the page names the double-elimination variant").toHaveText(say("entrants.doubleElimLate.note"));
    const name = `Late Eight ${TAG}`;
    await form.getByLabel(say("entrants.add.name"), { exact: true }).fill(name);
    const answered = page.waitForResponse((r) => r.url().endsWith(`/api/v1/divisions/${de.divisionId}/entrants`) && r.request().method() === "POST");
    await form.getByRole("button", { name: say("entrants.add.submit") }).click();
    const body = (await (await answered).json()) as { data?: { id: string; late_entry?: { case: string; opponent_id: string } } };
    expect(body.data?.late_entry, "it took a bye, against the lowest-seeded holder").toMatchObject({ case: "bye", opponent_id: holder.id });
    const line = page.getByTestId("entrants-late-entry-line").first();
    await expect(line).toHaveText(say("knockout.lateEntry.tookBye", { name, holder: holder.display_name }), { timeout: STEP_MS });
    await expect(line).toHaveAttribute("data-tone", "done");
    await expectNoHorizontalScroll(page);

    // The dead seat is re-worked: the field is eight, the reference's set is empty, so no bye row and no mark remain.
    const rows = await de.rows();
    expect(deadOf(8).size, "the reference's set for eight is empty").toBe(0);
    expect([withMarks(rows), rows.filter((f) => f.status === "abandoned").length], "no mark and no void line remain").toEqual([0, 0]);
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await showAllFixtures(page);
    await expect(page.getByTestId("run-sheet-bye"), "after: no bye row (LB 1.1 is a live line)").toHaveCount(byeRowsOf(8), { timeout: STEP_MS });
  });

  test("a full round 1 with a match started: the add is refused by name, in Spanish, and writes nothing", async ({ page, request }) => {
    test.setTimeout(budget(2, 12));
    const comp = await newCompetition(request, "W6 late refused");
    const de = await deDivision(request, comp.id, "Late full", 4, { start: true });
    const first = (await de.rows()).find((f) => f.round_no === 1 && f.home_entrant_id !== null && f.away_entrant_id !== null)!;
    const state = await apiJson<{ last_seq: number }>(request, `/api/v1/fixtures/${first.id}/state`);
    const start = await apiJson(request, `/api/v1/fixtures/${first.id}/events`, "POST", { expected_seq: state.data!.last_seq, type: "core.start", payload: {} });
    expect(start.status, JSON.stringify(start.error)).toBeLessThan(300);
    const seatsBefore = JSON.stringify((await de.rows()).map((f) => [f.id, f.home_entrant_id, f.away_entrant_id, f.status]));
    expect(ES["knockout.refusal.KO_LATE_ENTRY_NO_SLOT"], "premise: Spanish has its own sentence").not.toBe(say("knockout.refusal.KO_LATE_ENTRY_NO_SLOT"));
    await page.context().addCookies([{ name: "seazn_locale", value: "es", url: new URL(process.env.PLAYWRIGHT_BASE ?? "http://localhost:3000").origin }]);
    await page.goto(await divisionPath(request, de.divisionId, "?tab=entrants"));
    await dismissCookieBanner(page);
    const form = page.locator("#add-entrant");
    await expect(form.getByTestId("entrants-knockout-late-note"), "the note is the double-elimination variant, in Spanish").toHaveText(ES["entrants.doubleElimLate.note"]!, { timeout: STEP_MS });
    await form.getByLabel(say("entrants.add.name", {}, ES), { exact: true }).fill(`Late Full ${TAG}`);
    await form.getByRole("button", { name: say("entrants.add.submit", {}, ES) }).click();
    await expect(page.getByTestId("entrants-error"), "the refusal in Spanish").toHaveText(ES["knockout.refusal.KO_LATE_ENTRY_NO_SLOT"]!, { timeout: STEP_MS });
    expect(JSON.stringify((await de.rows()).map((f) => [f.id, f.home_entrant_id, f.away_entrant_id, f.status])), "nothing moved").toBe(seatsBefore);
  });
});

// T10 (ruling 271; T12b): an AUTOMATIC arrival waits on the stage's card and one tap places them. Here the arrival is a newcomer added while the
// board is FROZEN (the schedule cannot move, so Start passes with them waiting); the tap seats them on the lowest-seeded holder's bye.
test.describe("W6 a waiting arrival is placed by one tap", () => {
  test("a frozen five with a newcomer: Start passes, the strip names them, one tap seats them against seed 3 and the losers' lines are re-worked", async ({ page, request }) => {
    test.setTimeout(budget(4, 14));
    const comp = await newCompetition(request, "W6 waiting");
    const de = await deDivision(request, comp.id, "Waiting five", 5);
    const holder = await de.seeded(frameOf(5) - 5);
    const lock = await apiJson(request, `/api/v1/divisions/${de.divisionId}/locks`, "PATCH", { schedule_locked: true });
    expect(lock.status, JSON.stringify(lock.error)).toBe(200);
    try {
      const newcomer = `Waiting P6 ${TAG}`;
      const added = await addEntrant(request, de.divisionId, newcomer, 6);
      expect(added.status, JSON.stringify(added.error)).toBe(201);
      const started = await apiJson(request, `/api/v1/divisions/${de.divisionId}/start`, "POST");
      expect(started.status, `a frozen board starts with the newcomer waiting: ${JSON.stringify(started.error)}`).toBe(200);

      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
      await dismissCookieBanner(page);
      const strip = page.getByTestId("knockout-waiting");
      await expect(strip, "the card lists the waiting player").toBeVisible({ timeout: STEP_MS });
      await expect(strip).toContainText(say("knockout.waiting.title"));
      await expect(strip.getByTestId("knockout-waiting-row")).toContainText(newcomer);
      await expect(strip.getByTestId("knockout-waiting-row")).toContainText(say("knockout.waiting.sub"));
      // W6 T14d (sign-off 6a): one truth - the strip names her, the roster-drift banner (with its Rebuild) does not.
      await expect(page.getByTestId("roster-drift-banner"), "the older banner does not name her too").toHaveCount(0);
      await expect(page.getByTestId("roster-drift-rebuild")).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      const tap = strip.getByTestId("knockout-waiting-place");
      await expect(tap).toHaveText(say("knockout.addToBracket"));
      const answered = page.waitForResponse((r) => r.url().includes("/late-entrants/") && r.url().endsWith("/place") && r.request().method() === "POST");
      await tap.click();
      const answer = ((await (await answered).json()) as { data: { case: string; opponent_id: string; schedule_frozen?: boolean } }).data;
      expect(answer, "case (1): the lowest-seeded holder's bye; the frozen schedule is said").toMatchObject({ case: "bye", opponent_id: holder.id, schedule_frozen: true });
      await expect(page.getByText(say("knockout.lateEntry.tookBye", { name: newcomer, holder: holder.display_name }))).toBeVisible({ timeout: STEP_MS });
      await expect(strip, "nobody waits any more").toHaveCount(0, { timeout: STEP_MS });
      await expectNoHorizontalScroll(page);

      // The dead seats are what a fresh draw of six leaves (RB6-B6): the reference's two marks, and no void line.
      const rows = await de.rows();
      const ref = deadOf(6);
      for (const f of rows) expect(marksOn(f), `${f.ext_key}: the reference's marks for six`).toBe(ref.get(f.ext_key ?? "") ?? 0);
      expect(withMarks(rows), "anti-vacuity: marks remain at six").toBe(totalDead(6));
      expect(totalDead(6)).toBeGreaterThan(0);
      expect(rows.filter((f) => f.status === "abandoned").length, "LB 1.2 is a live line again: no void line").toBe(0);
    } finally {
      await apiJson(request, `/api/v1/divisions/${de.divisionId}/locks`, "PATCH", { schedule_locked: false });
    }
  });

  test("a fed double elimination takes no late player: the list is locked on the page and the add is refused ENTRANT_LIST_LOCKED", async ({ page, request }) => {
    test.setTimeout(budget(2, 10));
    const comp = await newCompetition(request, "W6 fed locked");
    // A frozen `config.qualified` list is what makes a stage fed from another (the stage `CreateStage` accepts it with, schemas/stages.ts).
    const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.id}/divisions`, "POST", { name: "Fed locked", sport_key: "badminton", variant_key: "bwf", config: {} });
    expect(div.status, JSON.stringify(div.error)).toBe(201);
    const ents = await apiJson<{ id: string }[]>(
      request,
      `/api/v1/divisions/${div.data!.id}/entrants`,
      "POST",
      Array.from({ length: 5 }, (_, i) => ({ kind: "individual", display_name: `Locked P${i + 1} ${TAG}`, seed: i + 1 })),
    );
    expect(ents.status, JSON.stringify(ents.error)).toBe(201);
    const stage = await apiJson<{ id: string }>(request, `/api/v1/divisions/${div.data!.id}/stages`, "POST", {
      seq: 1,
      kind: "double_elim",
      name: "Finals",
      config: { qualified: ents.data!.map((e) => e.id), bracketReset: false }, // W6 app B Task 9: single match, stated (the reset is the default now)
    });
    expect(stage.status, JSON.stringify(stage.error)).toBe(201);
    expect((await apiJson(request, `/api/v1/stages/${stage.data!.id}/generate`, "POST")).status).toBe(200);
    expect((await apiJson(request, `/api/v1/divisions/${div.data!.id}/start`, "POST")).status).toBe(200);

    const refused = await addEntrant(request, div.data!.id, `Locked P6 ${TAG}`, 6);
    expect([refused.status, refused.error?.code], "RB6-L1: a fed double elimination never takes one").toEqual([422, "ENTRANT_LIST_LOCKED"]);
    expect((await apiJson<unknown[]>(request, `/api/v1/divisions/${div.data!.id}/entrants`)).data!.length, "nobody was added").toBe(5);

    await page.goto(await divisionPath(request, div.data!.id, "?tab=fixtures"));
    await expect(page.getByTestId("stage-run-sheet")).toBeVisible({ timeout: STEP_MS });
    await expect(page.getByTestId("stage-add-late-player"), "the rail offers no Add late player").toHaveCount(0);
    await page.goto(await divisionPath(request, div.data!.id, "?tab=entrants"));
    await expect(page.getByTestId("entrants-roster-locked")).toHaveText(say("entrants.locked.note"), { timeout: STEP_MS });
    await expect(page.locator("#add-entrant"), "and the add form is not on the page").toHaveCount(0);
  });
});

// T11 (RB6-E1, E2): 0 and 1 entrants are refused by name, through every door: Generate, the board's Start (the console offers none
// before a match, #169), Rebuild.
test.describe("W6 an empty double elimination says why", () => {
  const refusal = () => say("doubleElim.refusal.DE_TOO_FEW_ENTRANTS");
  const refusalEs = () => ES["doubleElim.refusal.DE_TOO_FEW_ENTRANTS"]!;

  test("Generate on 0 and then 1 entrants: the amber line names the rule, never 'isn't ready', and nothing is drawn", async ({ page, request }) => {
    test.setTimeout(budget(3, 8));
    const comp = await newCompetition(request, "W6 empty");
    const de = await deDivision(request, comp.id, "Empty", 0, { generate: false });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const generate = page.getByTestId("stage-generate");
    await expect(generate).toBeVisible({ timeout: STEP_MS });
    await generate.click();
    const warning = page.getByTestId("schedule-warning");
    await expect(warning, "at 0 entrants").toHaveText(refusal(), { timeout: STEP_MS });
    await expect(warning).not.toHaveText(say("engineError.STAGE_NOT_READY"));
    await expectNoHorizontalScroll(page);
    expect(await de.rows(), "nothing drawn").toEqual([]);

    expect((await addEntrant(request, de.divisionId, `Empty P1 ${TAG}`, 1)).status).toBe(201);
    await page.reload();
    await page.getByTestId("stage-generate").click();
    await expect(page.getByTestId("schedule-warning"), "at 1 entrant").toHaveText(refusal(), { timeout: STEP_MS });
    expect(await de.rows(), "still nothing drawn").toEqual([]);
    expect((await addEntrant(request, de.divisionId, `Empty P2 ${TAG}`, 2)).status, "the positive pair: a second entrant").toBe(201);
    await page.reload();
    await page.getByTestId("stage-generate").click();
    await expect.poll(async () => (await de.rows()).length, { timeout: STEP_MS }).toBeGreaterThan(0);
    await expect(page.getByTestId("schedule-warning"), "two entrants draw: no refusal").toHaveCount(0);
  });

  test("the same refusal in Spanish on the stage card", async ({ page, request }) => {
    test.setTimeout(budget(1, 4));
    const comp = await newCompetition(request, "W6 empty es");
    const de = await deDivision(request, comp.id, "Vacio", 0, { generate: false });
    expect(refusalEs(), "premise: Spanish has its own sentence").not.toBe(refusal());
    await page.context().addCookies([{ name: "seazn_locale", value: "es", url: new URL(process.env.PLAYWRIGHT_BASE ?? "http://localhost:3000").origin }]);
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    await page.getByTestId("stage-generate").click();
    await expect(page.getByTestId("schedule-warning")).toHaveText(refusalEs(), { timeout: STEP_MS });
  });

  test("Start with one entrant: the console offers none before a match (#169), the board's Start says it by name and the division stays in setup", async ({ page, request }) => {
    test.setTimeout(budget(3, 8));
    const comp = await newCompetition(request, "W6 start one");
    const de = await deDivision(request, comp.id, "Single", 1, { generate: false });
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    // P1 G3 (#169): with no match the console offers the stage's Generate alone (its refusal is the test above).
    await expect(page.getByTestId("stage-generate"), "the stage card is up").toBeVisible({ timeout: STEP_MS });
    await expect(page.getByTestId("launch-start-division"), "no match yet: no Start").toHaveCount(0);

    await page.goto(await divisionPath(request, de.divisionId, "/schedule?tab=board"));
    // The board's Start has no confirm dialog (`start-confirm*` belongs to the console's launch actions): one tap, and the red line is the refusal.
    await expect(page.getByText(refusal(), { exact: true }), "premise: the refusal is not on the board before the tap").toHaveCount(0);
    await page.getByTestId("board-start-division").click();
    await expect(page.getByText(refusal(), { exact: true }), "the board's Start line").toBeVisible({ timeout: STEP_MS });
    expect(await divisionStatus(request, de.divisionId), "and still in setup").toBe("setup");
  });

  test("Rebuild after a drawn two lost a player: the red line names the rule", async ({ page, request }) => {
    test.setTimeout(budget(2, 8));
    const comp = await newCompetition(request, "W6 rebuild one");
    const de = await deDivision(request, comp.id, "Pair", 2);
    expect((await de.rows()).length, "premise: two entrants draw").toBeGreaterThan(0);
    const gone = await de.seeded(2);
    expect((await apiJson(request, `/api/v1/entrants/${gone.id}/withdraw`, "POST")).status).toBe(200);
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    await page.getByTestId("roster-drift-banner").getByTestId("roster-drift-rebuild").click();
    const dialog = page.getByRole("alertdialog", { name: say("progression.rosterDrift.confirmTitle") });
    await expect(dialog).toBeVisible({ timeout: STEP_MS });
    await dialog.getByRole("button", { name: say("progression.rosterDrift.confirmLabel") }).click();
    await expect(page.getByTestId("schedule-error"), "Rebuild's refusal is the red line").toHaveText(refusal(), { timeout: STEP_MS });
  });
});

// T12/T12b (MB-007, MB-010, call 18): a drawn bracket whose roster moved. The desk offers Update draw for a double elimination (Task 12b review I1:
// the offer read a void line as a begun match and hid it exactly at five), Start refuses a crossed frame by name, and Generate is quiet when
// nothing can change.
test.describe("W6 a roster that moved on a drawn double elimination", () => {
  test("a sixth entrant on a drawn five: the banner says unplaced, Update draw is offered, pressing it seats them in seed 3's bye, then Start passes", async ({ page, request }) => {
    test.setTimeout(budget(3, 12));
    const comp = await newCompetition(request, "W6 sixth");
    const de = await deDivision(request, comp.id, "Sixth", 5);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    await expect(page.getByTestId("stage-run-sheet")).toBeVisible({ timeout: STEP_MS });
    await expect(page.getByTestId("stage-generate"), "nothing moved: no Update draw").toHaveCount(0);
    const newcomer = await addEntrant(request, de.divisionId, `Sixth P6 ${TAG}`, 6);
    expect(newcomer.status, JSON.stringify(newcomer.error)).toBe(201);
    const holder = await de.seeded(frameOf(5) - 5);

    await page.reload();
    const banner = page.getByTestId("roster-drift-banner");
    await expect(banner).toHaveAttribute("data-roster-drift-state", "unplaced", { timeout: STEP_MS });
    await expect(banner).toContainText(say("progression.rosterDrift.unplacedLabel"));
    await expect(banner).toContainText(`Sixth P6 ${TAG}`);
    const generate = page.getByTestId("stage-generate");
    await expect(generate, "Update draw is offered at five (the void line is not a begun match)").toHaveText(say("schedule.updateDraw"));
    await expectNoHorizontalScroll(page);
    await generate.click();
    await expect(page.getByText(say("schedule.notice.reconcilePlaced", { count: 1 }))).toBeVisible({ timeout: STEP_MS });
    await expect(page.getByTestId("roster-drift-banner"), "no drift left").toHaveCount(0, { timeout: STEP_MS });
    await expect(page.getByTestId("stage-generate"), "and no Update draw").toHaveCount(0, { timeout: STEP_MS });

    const rows = await de.rows();
    const seatOfHolder = rows.find((f) => f.round_no === 1 && (f.home_entrant_id === holder.id || f.away_entrant_id === holder.id))!;
    expect([seatOfHolder.home_entrant_id, seatOfHolder.away_entrant_id].sort(), "the newcomer plays the lowest-seeded holder").toEqual([holder.id, newcomer.data!.id].sort());
    const ref = deadOf(6);
    for (const f of rows) expect(marksOn(f), `${f.ext_key}: the reference's marks for six`).toBe(ref.get(f.ext_key ?? "") ?? 0);

    await pressStart(page);
    await expect(page.getByTestId("launch-start-division"), "started").toHaveCount(0, { timeout: STEP_MS });
    expect(await divisionStatus(request, de.divisionId)).toBe("active");
  });

  test("a four with a fifth entrant (a crossed frame): Start is refused by name, Update draw redraws, Start passes", async ({ page, request }) => {
    test.setTimeout(budget(3, 10));
    const comp = await newCompetition(request, "W6 crossed");
    const de = await deDivision(request, comp.id, "Crossed", 4);
    expect((await addEntrant(request, de.divisionId, `Crossed P5 ${TAG}`, 5)).status).toBe(201);
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    await expect(page.getByTestId("stage-generate")).toHaveText(say("schedule.updateDraw"), { timeout: STEP_MS });
    await pressStart(page);
    await expect(page.getByText(say("knockout.refusal.KO_START_NEEDS_UPDATE_DRAW"), { exact: true }), "refused by name").toBeVisible({ timeout: STEP_MS });
    expect(await divisionStatus(request, de.divisionId), "nothing started").toBe("setup");
    // W6 T14d (sign-off 4a): the refusal carries its own Update draw - the stage card's Generate, pressed from beside the sentence.
    await expect(page.getByTestId("start-refusal-update-draw"), "the refusal carries Update draw").toHaveText(say("schedule.updateDraw"));
    const generated = page.waitForResponse((r) => /\/stages\/[^/]+\/generate$/.test(r.url()) && r.request().method() === "POST");
    await page.getByTestId("start-refusal-update-draw").click();
    expect((await generated).status(), "it posts the stage card's own Generate").toBe(200);
    await expect(page.getByTestId("launch-update-draw-done"), "the inline Update draw says what the redraw did, as the stage card does (I1)").toContainText(say("schedule.notice.reconcileRedrawn"), { timeout: STEP_MS });
    await expect(page.getByTestId("launch-update-draw-done"), "and that printed sheets stop working").toContainText(say("progression.rosterDrift.sheetsStop"));
    await expect(page.getByTestId("launch-update-draw-done"), "and what to do next").toContainText(say("launch.updateDrawDone"));
    await expect(page.getByText(say("knockout.refusal.KO_START_NEEDS_UPDATE_DRAW"), { exact: true }), "the refusal is answered").toHaveCount(0);
    expect((await de.rows()).length, "the fresh draw of five").toBe(14);
    await expect(page.getByTestId("roster-drift-banner")).toHaveCount(0, { timeout: STEP_MS });
    await pressStart(page);
    await expect(page.getByTestId("launch-start-division")).toHaveCount(0, { timeout: STEP_MS });
    expect(await divisionStatus(request, de.divisionId), "Start went through").toBe("active");
    const rows = await de.rows();
    expect(withMarks(rows), "the drawn five's marks, by the reference").toBe(totalDead(5));
  });

  // Fix round 1 (M2): the schedule board's Start is the second door that carries the inline Update draw - driven in the browser, through `board-start-division`.
  // A division's own Schedule tab has one Start, the header's, so the board's door is the COMPETITION board's (a one-division competition keeps its own).
  test("a four with a fifth entrant, from the competition schedule board's Start: the same refusal carries Update draw, and its notice says what the redraw did", async ({ page, request }) => {
    test.setTimeout(budget(3, 8));
    const comp = await newCompetition(request, "W6 board crossed");
    const de = await deDivision(request, comp.id, "Board crossed", 4);
    expect((await addEntrant(request, de.divisionId, `Board P5 ${TAG}`, 5)).status).toBe(201);
    await page.goto(await competitionPath(request, comp.id, "/schedule"));
    await dismissCookieBanner(page);
    await expect(page.getByText(say("knockout.refusal.KO_START_NEEDS_UPDATE_DRAW"), { exact: true }), "premise: not refused before the tap").toHaveCount(0);
    await page.getByTestId("board-start-division").click();
    await expect(page.getByText(say("knockout.refusal.KO_START_NEEDS_UPDATE_DRAW"), { exact: true }), "the board's Start is refused by name").toBeVisible({ timeout: STEP_MS });
    expect(await divisionStatus(request, de.divisionId), "nothing started").toBe("setup");
    await expect(page.getByTestId("start-refusal-update-draw"), "the board's refusal carries Update draw").toHaveText(say("schedule.updateDraw"));
    const generated = page.waitForResponse((r) => /\/stages\/[^/]+\/generate$/.test(r.url()) && r.request().method() === "POST");
    await page.getByTestId("start-refusal-update-draw").click();
    expect((await generated).status(), "it posts the stage card's own Generate").toBe(200);
    await expect(page.getByText(say("schedule.notice.reconcileRedrawn"), { exact: false }), "the board says what the redraw did").toBeVisible({ timeout: STEP_MS });
    await expect(page.getByText(say("progression.rosterDrift.sheetsStop"), { exact: false })).toBeVisible();
    await expect(page.getByText(say("knockout.refusal.KO_START_NEEDS_UPDATE_DRAW"), { exact: true }), "the refusal is answered").toHaveCount(0);
    await expect(page.getByTestId("board-start-division"), "Start can be pressed again").toBeEnabled();
    expect((await de.rows()).length, "the fresh draw of five").toBe(14);
  });

  test("a departure before Start on a drawn five: Start is refused, Update draw redraws, and the leaver is on no line", async ({ page, request }) => {
    test.setTimeout(budget(3, 10));
    const comp = await newCompetition(request, "W6 leaver");
    const de = await deDivision(request, comp.id, "Leaver", 5);
    const leaver = await de.seeded(5);
    expect((await apiJson(request, `/api/v1/entrants/${leaver.id}/withdraw`, "POST")).status).toBe(200);
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    await pressStart(page);
    await expect(page.getByText(say("knockout.refusal.KO_START_NEEDS_UPDATE_DRAW"), { exact: true })).toBeVisible({ timeout: STEP_MS });
    await page.getByTestId("stage-generate").click();
    await expect(page.getByText(say("schedule.notice.reconcileRedrawn"))).toBeVisible({ timeout: STEP_MS });
    const rows = await de.rows();
    expect(rows.some((f) => f.home_entrant_id === leaver.id || f.away_entrant_id === leaver.id), "the leaver sits on no line").toBe(false);
    expect(rows.length, "a four: six lines").toBe(6);
    await pressStart(page);
    await expect(page.getByTestId("launch-start-division")).toHaveCount(0, { timeout: STEP_MS });
    expect(await divisionStatus(request, de.divisionId), "Start went through").toBe("active");
  });

  // Task 12b's driven test (double-elim-start-reconcile.test.ts "Start after a withdrawal (6 -> 5)"): a departure INSIDE the frame is refused at Start too.
  test("a departure inside the frame (six to five): Start is refused by name, Update draw settles it, Start goes through", async ({ page, request }) => {
    test.setTimeout(budget(3, 10));
    const comp = await newCompetition(request, "W6 leaver six");
    const de = await deDivision(request, comp.id, "Leaver six", 6);
    expect(frameOf(6), "premise: six and five share a frame").toBe(frameOf(5));
    const leaver = await de.seeded(6);
    expect((await apiJson(request, `/api/v1/entrants/${leaver.id}/withdraw`, "POST")).status).toBe(200);
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    await pressStart(page);
    await expect(page.getByText(say("knockout.refusal.KO_START_NEEDS_UPDATE_DRAW"), { exact: true }), "refused by name").toBeVisible({ timeout: STEP_MS });
    expect(await divisionStatus(request, de.divisionId), "nothing started").toBe("setup");
    await page.getByTestId("stage-generate").click();
    await expect(page.getByText(say("schedule.notice.reconcileRedrawn")), "a departure on a double elimination is the draw made again").toBeVisible({ timeout: STEP_MS });
    const rows = await de.rows();
    expect(rows.some((f) => f.home_entrant_id === leaver.id || f.away_entrant_id === leaver.id), "the leaver sits on no line").toBe(false);
    const ref5 = deadOf(5);
    for (const f of rows) expect(marksOn(f), `${f.ext_key}: the reference's marks for five`).toBe(ref5.get(f.ext_key ?? "") ?? 0);
    expect(rows.reduce((n, f) => n + marksOn(f), 0), "anti-vacuity: marks remain at five").toBe(totalDead(5));
    await pressStart(page);
    await expect(page.getByTestId("launch-start-division")).toHaveCount(0, { timeout: STEP_MS });
    expect(await divisionStatus(request, de.divisionId), "Start went through").toBe("active");
  });

  test("Generate over a drawn bracket by the API: five + one is in place, four + one is regenerated, a repeat is noop, a started field after a withdrawal is noop", async ({ request }) => {
    test.setTimeout(budget(0, 40));
    const comp = await newCompetition(request, "W6 reconcile");
    type Rec = { reconcile?: { kind: string; placed: string[]; slots?: unknown } };
    const five = await deDivision(request, comp.id, "Rec five", 5);
    const before = await five.rows();
    const sixth = await addEntrant(request, five.divisionId, `Rec P6 ${TAG}`, 6);
    const inPlace = await apiJson<Rec>(request, `/api/v1/stages/${five.stageId}/generate`, "POST");
    expect([inPlace.status, inPlace.data?.reconcile?.kind, inPlace.data?.reconcile?.placed], "5 -> 6: in place, the newcomer placed").toEqual([200, "in_place", [sixth.data!.id]]);
    expect((await five.rows()).map((f) => f.id).sort(), "no line inserted or deleted").toEqual(before.map((f) => f.id).sort());
    const repeat = await apiJson<Rec>(request, `/api/v1/stages/${five.stageId}/generate`, "POST");
    expect([repeat.status, repeat.data?.reconcile?.kind], "the repeat is the named noop").toEqual([200, "noop"]);

    const four = await deDivision(request, comp.id, "Rec four", 4);
    await addEntrant(request, four.divisionId, `Rec P5 ${TAG}`, 5);
    const redrawn = await apiJson<Rec>(request, `/api/v1/stages/${four.stageId}/generate`, "POST");
    expect([redrawn.status, redrawn.data?.reconcile?.kind, (await four.rows()).length], "4 -> 5 crosses the frame: drawn again, fourteen lines").toEqual([200, "regenerated", 14]);

    const running = await deDivision(request, comp.id, "Rec started", 4, { start: true });
    const leaver = await running.seeded(4);
    expect((await apiJson(request, `/api/v1/entrants/${leaver.id}/withdraw`, "POST")).status).toBe(200);
    const snapshot = JSON.stringify(await running.rows());
    const quiet = await apiJson<Rec>(request, `/api/v1/stages/${running.stageId}/generate`, "POST");
    expect([quiet.status, quiet.data?.reconcile?.kind, JSON.stringify(await running.rows()) === snapshot], "a Started double elimination after a withdrawal: noop, nothing written (it was a 500)").toEqual([200, "noop", true]);
    await homeWins(request, (await running.rows()).find((f) => f.status === "scheduled" && f.home_entrant_id && f.away_entrant_id)?.id ?? "no-playable-line");
  });
});
