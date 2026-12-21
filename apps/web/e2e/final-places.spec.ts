// Final places (Option A, owner 2026-12-02): the "Final places" card above a bracket - on the PUBLIC page (the live division's Standings tab) and on the
// organiser's CONSOLE (the Fixtures tab) - for a double elimination and a single knockout, a place shown as soon as it is final.
//
// Driven over the real v1 API of a signed-in organiser and read off the screens a person reaches. WHAT THE SCREEN SAYS is asserted: the chips ("1st",
// "5th, shared", "Title vacant"), the names under them, the staff line on the console ("Out in losers' round 2") and its ABSENCE on the public page.
// EXPECTED VALUES are the reference's `placesRB6` / the stored final and semi-finals (e2e/support/final-places-kit.ts), never the card's own words.
// The desktop proofs only: the seven width projects read the same card in e2e/mobile/w6-double-elim.spec.ts ("Final places at this width").
//
// Badminton only, on purpose: the card reads stored columns (ext_key, status, outcome, the two seats) that no sport's rule reads; the sport-blind rows are swept in the reader's unit tests.
// No describe is serial: each test builds its own competition over the API (REACHES), so the file stays in the default parallel project.
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { TAG, apiJson, closeStagePanel, divisionPath, expandStageCard, expectNoHorizontalScroll, openBracket, stageCardOf } from "./helpers";
import { dismissCookieBanner } from "./scorepad-a11y-kit";
import {
  chipWord,
  completeStage,
  deDivision,
  expectedChips,
  homeWins,
  knockoutDivision,
  newCompetition,
  playOut,
  playUntil,
  rulebookDoubleElim,
  rulebookKnockout,
  say,
  sayPublic,
  slugsOf,
  type Fx,
} from "./support/final-places-kit";

const STEP_MS = 20_000;
const REACH_MS = 2_500;
/** Test budget from its own counts (AGENTS.md class 20): page loads plus the reaches (API calls) it makes. */
const budget = (navs: number, reaches = 0) => Math.max(120_000, navs * STEP_MS + reaches * REACH_MS);

const chipsOf = (page: Page) => page.getByTestId("final-places-chip").allTextContents();
const namesOf = (page: Page) => page.getByTestId("final-places-name").allTextContents();

/** Load the public Standings tab until `ready` holds (the page is ISR: a score reaches it a beat later). */
async function publicStandings(page: Page, live: string, ready: () => Promise<unknown>, what: string): Promise<void> {
  let first = true;
  await expect
    .poll(
      async () => {
        await page.goto(`${live}?tab=standings`);
        if (first) await dismissCookieBanner(page);
        first = false;
        return ready();
      },
      { message: what, timeout: STEP_MS * 3, intervals: [500, 1_000, 2_000] },
    )
    .toEqual(true);
}

const settled = (lines: Fx[], extKeyPrefix: string): Fx[] => lines.filter((l) => l.ext_key?.startsWith(extKeyPrefix) === true && l.outcome !== null);

test.describe("Final places on a double elimination", () => {
  test("the card fills in as the stage plays: absent while nothing is out, one shared chip after the first losers' loss, the rulebook's eight when it ends - public, then console", async ({ page, request }) => {
    test.setTimeout(budget(6, 120));
    await page.setViewportSize({ width: 1280, height: 900 });
    const comp = await newCompetition(request, "FP DE", "public");
    const de = await deDivision(request, comp.id, "FinalPlaces8", 8, { start: true });
    const { live } = await slugsOf(request, de.divisionId);
    const nameOf = async (id: string) => (await de.entrants()).find((e) => e.id === id)!.display_name;

    // 1. Only the winners' first round is played: everyone has lost at most once, so nobody is out and there is NO card (positive pair: the bracket is drawn).
    await playUntil(request, de.rows, (all) => all.filter((l) => l.ext_key?.startsWith("wb-r0-") && l.outcome !== null).length === 4);
    const gf = (await de.rows()).find((l) => l.ext_key === "gf")!;
    await page.goto(`${live}?tab=standings`);
    await dismissCookieBanner(page);
    await expect(page.locator(`a[href$="/fixtures/${gf.id}"]`).first(), "the page is drawing this division's bracket").toBeAttached({ timeout: STEP_MS });
    await expect(page.getByTestId("final-places"), "nobody is out: no card").toHaveCount(0);

    // 2. The first losers'-bracket line is decided: its loser is out and holds a place - 7th, shared with the other round-1 loser to come (only a later double walkover could re-rank it).
    await playUntil(request, de.rows, (all) => settled(all, "lb-r0-").length >= 1);
    const lbFirst = settled(await de.rows(), "lb-r0-")[0]!;
    const loser = (lbFirst.outcome as { loser: string }).loser;
    await publicStandings(page, live, async () => (await chipsOf(page)).length === 1, "the first losers'-round loss shows one place");
    expect(await chipsOf(page), "7th, shared: the other round-1 loser has not played yet").toEqual([chipWord(7, true)]);
    expect(await namesOf(page), "and the name under it is the loser's").toEqual([await nameOf(loser)]);
    await expect(page.getByTestId("final-places-sub"), "public: no staff line").toHaveCount(0);

    // 3. The stage ends: the rulebook's eight, 5th and 7th each shared by two.
    await playOut(request, de.rows);
    await completeStage(request, de.stageId);
    const lines = await de.rows();
    const want = rulebookDoubleElim(lines);
    expect([...want.values()].sort((a, b) => a - b), "premise: the rulebook's 8-draw (RB6 section 10)").toEqual([1, 2, 3, 4, 5, 5, 7, 7]);
    await publicStandings(page, live, async () => (await page.getByTestId("final-places-chip").count()) === 6, "the finished card shows six places");
    expect(await chipsOf(page)).toEqual(expectedChips(want));
    expect(await chipsOf(page), "the exact words").toEqual(["1st", "2nd", "3rd", "4th", chipWord(5, true), chipWord(7, true)]);
    let namesChecked = 0;
    for (const rank of [1, 2, 3, 4, 5, 7]) {
      const held = [...want].filter(([, p]) => p === rank).map(([id]) => id);
      const cell = page.locator(`[data-testid="final-places-group"][data-rank="${rank}"]`);
      const got = (await cell.getByTestId("final-places-name").allTextContents()).sort();
      expect(got, `place ${rank}: the names under the chip`).toEqual((await Promise.all(held.map(nameOf))).sort());
      expect(await cell.getAttribute("data-shared"), `place ${rank}: shared exactly where the rulebook shares`).toBe(held.length > 1 ? "true" : "false");
      namesChecked += got.length;
    }
    expect(namesChecked, "every entrant's name was read").toBe(8);
    await expect(page.getByTestId("final-places-note")).toHaveText(sayPublic("division.finalPlaces.noteDoubleElim"));
    await expect(page.getByTestId("final-places-sub"), "public: still no staff line").toHaveCount(0);
    await expect(page.getByTestId("final-places")).toHaveAttribute("data-complete", "true");
    await expectNoHorizontalScroll(page);

    // 4. The console: the same eight places, and under each name where it went out. This is staff-only: the page above has none.
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const card = page.getByTestId("final-places");
    await expect(card, "the console shows the card above the bracket").toBeVisible({ timeout: STEP_MS });
    expect(await chipsOf(page)).toEqual(expectedChips(want));
    const subs = async (rank: number) => page.locator(`[data-testid="final-places-group"][data-rank="${rank}"]`).getByTestId("final-places-sub").allTextContents();
    expect(await subs(1), "1st").toEqual([say("finalPlaces.exit.wonGrandFinal")]);
    expect(await subs(2), "2nd").toEqual([say("finalPlaces.exit.lostGrandFinal")]);
    expect(await subs(3), "3rd: out in the losers' final").toEqual([say("finalPlaces.exit.outIn", { round: say("bracket.round.losersFinal").toLowerCase() })]);
    expect(await subs(4), "4th").toEqual([say("finalPlaces.exit.outIn", { round: say("bracket.round.losersRound", { n: 3 }).toLowerCase() })]);
    expect(await subs(5), "5th, both").toEqual(Array(2).fill(say("finalPlaces.exit.outIn", { round: say("bracket.round.losersRound", { n: 2 }).toLowerCase() })));
    expect(await subs(7), "7th, both").toEqual(Array(2).fill(say("finalPlaces.exit.outIn", { round: say("bracket.round.losersRound", { n: 1 }).toLowerCase() })));
    await expect(card.getByTestId("final-places-note")).toHaveText(say("finalPlaces.noteDoubleElim"));
    await expectNoHorizontalScroll(page);
  });

  test("a reset owed withholds the title: nobody is 1st or 2nd until the reset is played; the other places stand", async ({ page, request }) => {
    test.setTimeout(budget(2, 100));
    await page.setViewportSize({ width: 1280, height: 900 });
    const comp = await newCompetition(request, "FP reset", "public");
    const de = await deDivision(request, comp.id, "ResetOwed4", 4, { start: true, stageConfig: { bracketReset: true } });
    const { live } = await slugsOf(request, de.divisionId);
    // everything but the grand final, the home side winning; then the grand final goes to the AWAY side (the losers' champion): a reset is owed.
    await playUntil(request, de.rows, (all) => all.find((l) => l.ext_key === "gf")?.home_entrant_id != null && all.find((l) => l.ext_key === "gf")?.away_entrant_id != null && all.find((l) => l.ext_key === "gf")?.status === "scheduled");
    const gf = (await de.rows()).find((l) => l.ext_key === "gf")!;
    await homeWins(request, gf.id, false);
    const rows = await de.rows();
    const reset = rows.find((l) => l.ext_key === "gf-reset")!;
    expect(reset.outcome ?? null, "premise: the reset is owed and not yet played").toBeNull();
    expect([reset.home_entrant_id, reset.away_entrant_id].every((x) => x !== null), "premise: the reset is seated").toBe(true);
    await publicStandings(page, live, async () => (await page.getByTestId("final-places-chip").count()) >= 1, "the third and fourth places show");
    const ranks = await page.getByTestId("final-places-group").evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-rank"))));
    expect(ranks, "owed reset: the title (1st, 2nd) is withheld; 3rd and 4th stand").toEqual([3, 4]);
    // the reset is played: the title is decided and the card says so
    await homeWins(request, reset.id);
    await completeStage(request, de.stageId);
    const want = rulebookDoubleElim(await de.rows());
    await publicStandings(page, live, async () => (await chipsOf(page)).length === 4, "the finished card shows the title");
    expect(await chipsOf(page)).toEqual(expectedChips(want));
    expect(await chipsOf(page), "1st, 2nd, 3rd, 4th").toEqual(["1st", "2nd", "3rd", "4th"]);
  });

  test("a vacant title: a dashed 'Title vacant' cell with the product's own reason, both finalists share 2nd, nobody is 1st", async ({ page, request }) => {
    test.setTimeout(budget(2, 200));
    await page.setViewportSize({ width: 1280, height: 900 });
    const comp = await newCompetition(request, "FP vacant", "public");
    const de = await deDivision(request, comp.id, "Vacant4", 4, { start: true, stageConfig: { bracketReset: true } });
    const { live } = await slugsOf(request, de.divisionId);
    await playUntil(request, de.rows, (all) => all.find((l) => l.ext_key === "gf")?.status === "scheduled" && all.find((l) => l.ext_key === "gf")?.home_entrant_id != null && all.find((l) => l.ext_key === "gf")?.away_entrant_id != null);
    const gf = (await de.rows()).find((l) => l.ext_key === "gf")!;
    for (const id of [gf.home_entrant_id!, gf.away_entrant_id!]) {
      const out = await apiJson(request, `/api/v1/entrants/${id}/withdraw`, "POST");
      expect(out.status, JSON.stringify(out.error)).toBe(200);
    }
    await completeStage(request, de.stageId);
    const want = rulebookDoubleElim(await de.rows());
    expect([want.get(gf.home_entrant_id!), want.get(gf.away_entrant_id!)], "oracle: both finalists are 2nd").toEqual([2, 2]);
    await publicStandings(page, live, async () => (await page.getByTestId("final-places").count()) === 1, "the card shows");
    await expect(page.getByTestId("final-places-vacant")).toContainText(sayPublic("title.vacant"));
    await expect(page.getByTestId("final-places-vacant")).toContainText(sayPublic("title.vacantReason"));
    expect(await chipsOf(page), "nobody holds 1st; the finalists share 2nd").toEqual(expectedChips(want));
    expect((await chipsOf(page))[0]).toBe(chipWord(2, true));
    await expect(page.getByTestId("final-places-note")).toHaveText(sayPublic("division.finalPlaces.noteVacant"));
  });
});

test.describe("Final places on a single knockout", () => {
  test("no third-place match: 1st, 2nd and ONE shared 3rd - and nothing below the semi-finals; the card appears with the first semi-final", async ({ page, request }) => {
    test.setTimeout(budget(5, 100));
    await page.setViewportSize({ width: 1280, height: 900 });
    const comp = await newCompetition(request, "FP KO", "public");
    const ko = await knockoutDivision(request, comp.id, "KnockOut8", 8, { start: true });
    const { live } = await slugsOf(request, ko.divisionId);
    const nameOf = async (id: string) => (await ko.entrants()).find((e) => e.id === id)!.display_name;

    // Round 1 (the quarter-finals) played: four are out, but a knockout prints nothing below the semi-finals (RB4-R2) - no card.
    await playUntil(request, ko.rows, (all) => all.filter((l) => l.outcome !== null).length === 4);
    await page.goto(`${live}?tab=standings`);
    await dismissCookieBanner(page);
    await expect(page.locator('a[href*="/fixtures/"]').first(), "the page draws the bracket").toBeAttached({ timeout: STEP_MS });
    await expect(page.getByTestId("final-places"), "quarter-final losers hold no printed place").toHaveCount(0);

    // The first semi-final is decided: its loser is 3rd (shared with the other semi-final's loser, to come).
    await playUntil(request, ko.rows, (all) => all.filter((l) => l.outcome !== null).length === 5);
    const semi = (await ko.rows()).filter((l) => l.outcome !== null && l.round_no === 2)[0]!;
    await publicStandings(page, live, async () => (await chipsOf(page)).length === 1, "the first semi-final loser shows 3rd");
    expect(await chipsOf(page)).toEqual([chipWord(3, true)]);
    expect(await namesOf(page)).toEqual([await nameOf((semi.outcome as { loser: string }).loser)]);

    await playOut(request, ko.rows);
    await completeStage(request, ko.stageId);
    const want = rulebookKnockout(await ko.rows());
    expect(want.size, "premise: four names (champion, runner-up, two semi-final losers)").toBe(4);
    await publicStandings(page, live, async () => (await chipsOf(page)).length === 3, "the finished card shows three places");
    expect(await chipsOf(page)).toEqual(expectedChips(want, 4));
    expect(await chipsOf(page), "the exact words").toEqual(["1st", "2nd", chipWord(3, true)]);
    expect((await namesOf(page)).length, "four names under three chips - and no more below the semi-finals").toBe(4);
    await expect(page.getByTestId("final-places-note")).toHaveText(sayPublic("division.finalPlaces.noteKnockoutShared"));
    await expect(page.getByTestId("final-places-sub"), "public: no staff line").toHaveCount(0);
    await expectNoHorizontalScroll(page);

    // The console: the card sits in the stage card's body, OUTSIDE the Bracket panel (review I-3) - so unfolding the finished stage (it starts folded, PB1)
    // is enough, and it reads the same with the Bracket panel closed. The panel opens with the card (P1 G3 #81), so it is closed by its own button first.
    // Each name carries where the run ended.
    await page.goto(await divisionPath(request, ko.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const stage = stageCardOf(page, ko.stageId);
    await expect(stage).toBeVisible({ timeout: STEP_MS });
    await expandStageCard(stage);
    await expect(stage.getByTestId("stage-bracket"), "the bracket is open with its card (#81)").toHaveCount(1);
    await closeStagePanel(stage, "bracket");
    const card = stage.getByTestId("final-places");
    await expect(card, "the console's card is read without opening the Bracket panel").toBeVisible({ timeout: STEP_MS });
    await expect(stage.getByTestId("stage-bracket"), "premise: the Bracket panel is still closed").toHaveCount(0);
    expect(await card.getByTestId("final-places-chip").allTextContents()).toEqual(["1st", "2nd", chipWord(3, true)]);
    expect(await card.getByTestId("final-places-sub").allTextContents()).toEqual([
      say("finalPlaces.exit.wonFinal"),
      say("finalPlaces.exit.lostFinal"),
      ...Array(2).fill(say("finalPlaces.exit.outIn", { round: say("bracket.round.semi").toLowerCase() })),
    ]);
    // Opening the Bracket panel adds the tree and leaves the one card where it was: above it, and still one.
    await openBracket(page, ko.stageId);
    await expect(stage.getByTestId("final-places"), "one card, not a second inside the panel").toHaveCount(1);
    expect(
      await stage.evaluate((el) => {
        const c = el.querySelector('[data-testid="final-places"]');
        const b = el.querySelector('[data-testid="stage-bracket"]');
        return c !== null && b !== null && Boolean(c.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      }),
      "the card comes before the Bracket panel in the page",
    ).toBe(true);
    await expect(stage.getByTestId("stage-bracket").getByTestId("final-places"), "and is not inside it").toHaveCount(0);
    await expectNoHorizontalScroll(page);
  });

  test("with a third-place match: 3rd and 4th each alone, no shared chip, the plain note", async ({ page, request }) => {
    test.setTimeout(budget(2, 100));
    await page.setViewportSize({ width: 1280, height: 900 });
    const comp = await newCompetition(request, "FP KO3", "public");
    const ko = await knockoutDivision(request, comp.id, "KnockOut3rd8", 8, { start: true, thirdPlace: true });
    const { live } = await slugsOf(request, ko.divisionId);
    await playOut(request, ko.rows);
    await completeStage(request, ko.stageId);
    const want = rulebookKnockout(await ko.rows());
    expect([...want.values()].sort(), "premise: four distinct places").toEqual([1, 2, 3, 4]);
    await publicStandings(page, live, async () => (await chipsOf(page)).length === 4, "the finished card shows four places");
    expect(await chipsOf(page)).toEqual(["1st", "2nd", "3rd", "4th"]);
    await expect(page.locator('[data-testid="final-places-group"][data-shared="true"]'), "nobody shares").toHaveCount(0);
    await expect(page.getByTestId("final-places-note")).toHaveText(sayPublic("division.finalPlaces.noteKnockoutPlayOff"));
  });

  // #346: the console's Standings tab of a bracket division. A knockout has no table, so the tab used to say "No table stages"; it now says
  // that places come as matches finish, and once the final is played it shows the card the Fixtures tab shows, naming the winner.
  test("the console's Standings tab: 'Places appear as matches finish' before the final, the winner named after it", async ({ page, request }) => {
    test.setTimeout(budget(3, 60));
    await page.setViewportSize({ width: 1280, height: 900 });
    const comp = await newCompetition(request, "FP console", "public");
    const ko = await knockoutDivision(request, comp.id, "Console4", 4, { start: true });
    const nameOf = async (id: string) => (await ko.entrants()).find((e) => e.id === id)!.display_name;
    const standings = await divisionPath(request, ko.divisionId, "?tab=standings");

    await page.goto(standings);
    await dismissCookieBanner(page);
    await expect(page.getByTestId("standings-places-wait"), "nothing is final yet: the plain line").toHaveText(say("div.detail.standings.placesWait"), { timeout: STEP_MS });
    await expect(page.getByTestId("final-places"), "and no card").toHaveCount(0);

    await playOut(request, ko.rows);
    await completeStage(request, ko.stageId);
    const want = rulebookKnockout(await ko.rows());
    const champion = [...want].find(([, place]) => place === 1)![0];
    await page.goto(standings);
    const card = page.getByTestId("final-places");
    await expect(card, "the final is played: the card").toBeVisible({ timeout: STEP_MS });
    await expect(card.locator('[data-testid="final-places-group"][data-rank="1"]').getByTestId("final-places-name")).toHaveText(await nameOf(champion));
    await expect(page.getByTestId("standings-places-wait"), "the line gives way to the card").toHaveCount(0);
    await expectNoHorizontalScroll(page);
  });
});

// Owner ruling 2026-12-02 (whole-branch review M4/M6): the card is on a bracket stage that feeds NO later stage. A qualifying knockout (its top four go on to a main
// draw) carries none; the main draw it feeds does. A Plate (fed only by the main draw's first-round losers) has its own card, titled "Plate places", beside the
// main draw's "Final places". Each is built stage by stage over the v1 API - the stages the two templates write - and read off the public Standings tab and the console.
/** A badminton division of `n` seeded individuals holding a knockout and a second knockout fed by `take` (setup timing), started; the second stage's lines are generated. */
async function twoKnockouts(
  request: APIRequestContext,
  competitionId: string,
  label: string,
  n: number,
  second: { name: string; take: Record<string, unknown>[] },
  firstConfig: Record<string, unknown> = {},
) {
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${competitionId}/divisions`, "POST", { name: label, sport_key: "badminton", variant_key: "bwf", config: {} });
  expect(div.status, JSON.stringify(div.error)).toBe(201);
  const divisionId = div.data!.id;
  const added = await apiJson(
    request,
    `/api/v1/divisions/${divisionId}/entrants`,
    "POST",
    Array.from({ length: n }, (_, i) => ({ kind: "individual", display_name: `${label} P${i + 1} ${TAG}`, seed: i + 1 })),
  );
  expect(added.status, JSON.stringify(added.error)).toBe(201);
  const first = await apiJson<{ id: string }>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", { seq: 1, kind: "knockout", name: "First", config: firstConfig });
  expect(first.status, JSON.stringify(first.error)).toBe(201);
  const next = await apiJson<{ id: string }>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", {
    seq: 2,
    kind: "knockout",
    name: second.name,
    config: {},
    progression: { sources: [{ stage: "previous", take: second.take }], placement: "rank_order", timing: "setup" },
  });
  expect(next.status, JSON.stringify(next.error)).toBe(201);
  expect((await apiJson(request, `/api/v1/stages/${first.data!.id}/generate`, "POST")).status).toBe(200);
  const started = await apiJson(request, `/api/v1/divisions/${divisionId}/start`, "POST");
  expect(started.status, JSON.stringify(started.error)).toBe(200);
  expect((await apiJson(request, `/api/v1/stages/${next.data!.id}/generate`, "POST")).status).toBe(200);
  const rowsOf = (stageId: string) => async () => {
    const all = await apiJson<Fx[]>(request, `/api/v1/divisions/${divisionId}/fixtures`);
    expect(all.status, JSON.stringify(all.error)).toBe(200);
    return (all.data ?? []).filter((f) => f.stage_id === stageId);
  };
  return { divisionId, firstId: first.data!.id, nextId: next.data!.id, firstRows: rowsOf(first.data!.id), nextRows: rowsOf(next.data!.id) };
}

test.describe("Final places: only a stage that feeds no later stage carries the card", () => {
  test("a qualifying knockout has no card, finished; the main draw it feeds has one - public and console", async ({ page, request }) => {
    test.setTimeout(budget(4, 120));
    await page.setViewportSize({ width: 1280, height: 900 });
    const comp = await newCompetition(request, "FP QUAL", "public");
    // A third-place match gives the top four four DISTINCT places: a shared 3rd would be a flagged tie the seed proposal refuses until it is picked.
    const rig = await twoKnockouts(request, comp.id, "Qualifying8", 8, { name: "Main draw", take: [{ kind: "rankRange", from: 1, to: 4 }] }, { thirdPlace: true });
    const { live } = await slugsOf(request, rig.divisionId);
    await playOut(request, rig.firstRows);
    const qualifying = rulebookKnockout(await rig.firstRows());
    expect(qualifying.size, "premise: the qualifying stage placed its semi-finalists - a card it WOULD show if it were the end of the road").toBe(4);
    await completeStage(request, rig.firstId);
    // The finished qualifying stage proposes its top four for the main draw; the organiser confirms, and the main draw's lines are seated.
    const proposal = await apiJson<{ id: string }>(request, `/api/v1/stages/${rig.nextId}/seed-proposal`, "POST");
    expect(proposal.status, JSON.stringify(proposal.error)).toBeLessThan(300);
    const confirmed = await apiJson(request, `/api/v1/stages/${rig.nextId}/seed-proposal/confirm`, "POST", { proposalId: proposal.data!.id });
    expect(confirmed.status, JSON.stringify(confirmed.error)).toBeLessThan(300);
    await playOut(request, rig.nextRows);
    await completeStage(request, rig.nextId);
    const mainPlaces = rulebookKnockout(await rig.nextRows());
    expect(mainPlaces.size, "premise: the main draw of four names its places").toBe(4);

    await publicStandings(page, live, async () => (await chipsOf(page)).length === 3, "the finished main draw shows its card");
    await expect(page.getByTestId("final-places"), "ONE card on the page: the main draw's - the qualifying stage has none").toHaveCount(1);
    expect(await chipsOf(page)).toEqual(expectedChips(mainPlaces, 4));
    await expect(page.getByTestId("final-places").getByRole("heading", { level: 4 })).toHaveText(sayPublic("division.finalPlaces.title"));
    await expectNoHorizontalScroll(page);

    await page.goto(await divisionPath(request, rig.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const qualStage = stageCardOf(page, rig.firstId);
    const mainStage = stageCardOf(page, rig.nextId);
    await expect(qualStage).toBeVisible({ timeout: STEP_MS });
    await expandStageCard(qualStage);
    await expandStageCard(mainStage);
    await expect(mainStage.getByTestId("final-places"), "the console's main draw has its card").toBeVisible({ timeout: STEP_MS });
    await expect(qualStage.getByTestId("final-places"), "and the qualifying stage has none, though it is finished").toHaveCount(0);
  });

  test("Knockout + Plate: the main draw keeps 'Final places' and the Plate has its own card, 'Plate places', over the first-round losers - public and console", async ({ page, request }) => {
    test.setTimeout(budget(4, 160));
    await page.setViewportSize({ width: 1280, height: 900 });
    const comp = await newCompetition(request, "FP PLATE", "public");
    const rig = await twoKnockouts(request, comp.id, "Plate8", 8, { name: "Plate", take: [{ kind: "firstLosses" }] });
    const { live } = await slugsOf(request, rig.divisionId);
    await playUntil(request, rig.firstRows, (all) => all.filter((l) => l.round_no <= 2).every((l) => l.outcome !== null));
    const proposal = await apiJson<{ id: string }>(request, `/api/v1/stages/${rig.nextId}/seed-proposal`, "POST");
    expect(proposal.status, JSON.stringify(proposal.error)).toBeLessThan(300);
    const confirmed = await apiJson(request, `/api/v1/stages/${rig.nextId}/seed-proposal/confirm`, "POST", { proposalId: proposal.data!.id });
    expect(confirmed.status, JSON.stringify(confirmed.error)).toBeLessThan(300);
    await playOut(request, rig.firstRows);
    await playOut(request, rig.nextRows);
    await completeStage(request, rig.firstId);
    await completeStage(request, rig.nextId);
    const mainPlaces = rulebookKnockout(await rig.firstRows());
    const platePlaces = rulebookKnockout(await rig.nextRows());
    expect([mainPlaces.size, platePlaces.size], "premise: each bracket names four").toEqual([4, 4]);
    expect([...platePlaces.keys()].some((id) => mainPlaces.has(id)), "premise: the Plate's names are the first-round losers, none of the main draw's top four").toBe(false);

    await publicStandings(page, live, async () => (await page.getByTestId("final-places").count()) === 2, "both cards show");
    const headings = await page.getByTestId("final-places").getByRole("heading", { level: 4 }).allTextContents();
    expect(headings.sort(), "one card per stage: the main draw's and the Plate's").toEqual([sayPublic("division.finalPlaces.titlePlate"), sayPublic("division.finalPlaces.title")].sort());
    expect((await chipsOf(page)).sort(), "both cards read the rulebook's places (chips, whatever the stage order on the page)").toEqual([...expectedChips(mainPlaces, 4), ...expectedChips(platePlaces, 4)].sort());
    await expectNoHorizontalScroll(page);

    await page.goto(await divisionPath(request, rig.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const mainStage = stageCardOf(page, rig.firstId);
    const plateStage = stageCardOf(page, rig.nextId);
    await expect(mainStage).toBeVisible({ timeout: STEP_MS });
    await expandStageCard(mainStage);
    await expandStageCard(plateStage);
    await expect(mainStage.getByTestId("final-places").getByRole("heading", { level: 4 })).toHaveText(say("finalPlaces.title"), { timeout: STEP_MS });
    await expect(plateStage.getByTestId("final-places").getByRole("heading", { level: 4 })).toHaveText(say("finalPlaces.titlePlate"), { timeout: STEP_MS });
  });
});
