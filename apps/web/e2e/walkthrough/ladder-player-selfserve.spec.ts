// The players of a ladder run it themselves (W7b PR 2; rulebook-W7 RB7-D8 to D13), and the organiser decides what is left over. Two players with
// accounts, each on their own browser, and the organiser on a third:
//   1. Lena challenges Kwame on her page, he accepts on his, she reports the score, he confirms it, and she takes his rung;
//   2. he challenges her back and reports a win she says is wrong: nobody moves until the organiser confirms it in the ladder's queue;
//   3. he challenges Ida, who has no account: the organiser accepts for her, and confirms the result nobody on her side can answer.
//
// One sport, badminton, because its games are what a player types; what each sport's form asks is ladder-score-draft.test.ts' subject.
import { expect, test, type Page } from "@playwright/test";
import { dismissConsent, stamp, waitForHydration } from "../directory-kit";
import { apiJson, divisionPath, expectNoHorizontalScroll, linkPersonToUserBySql, loginUi } from "../helpers";
import { ladderNames } from "../ladder-kit";
import { closeOpenContexts } from "../spectator-public-helpers";
import { API_CALL_MS, division, entrants, FLOOR_MS, mintSpectatorOrg, person, publicCompetition, spectator, STEP_MS, uiString } from "../spectator-w2-kit";

test.use({ storageState: { cookies: [], origins: [] } });
test.afterEach(closeOpenContexts);

/** Eighteen seeding calls, three sign-ins, and about forty steps on a page. */
const BUDGET_MS = Math.max(FLOOR_MS, 18 * API_CALL_MS + 47 * STEP_MS);

const say = (key: string, vars: Record<string, string | number> = {}) => uiString("en", key, vars);
const WIDTHS = [320, 768, 1280];

/** Press what a step offers, once the page answers a press. */
async function press(page: Page, testId: string): Promise<void> {
  const button = page.getByTestId(testId).filter({ visible: true });
  await waitForHydration(button);
  await button.click();
}

/** The one challenge on the player's card, at the step it must be on. */
const band = (page: Page, step: string) => page.locator(`[data-testid="ladder-band"][data-step="${step}"]`);

async function openLadders(page: Page): Promise<void> {
  await page.goto("/me?tab=ladders");
  await expect(page.getByTestId("my-ladder")).toBeVisible();
}

/** Send a challenge to the player on `rung`, and answer what the card then says. */
async function challenge(page: Page, rung: number): Promise<void> {
  await openLadders(page);
  await press(page, `ladder-challenge-${rung}`);
  await expect(page.getByRole("dialog")).toContainText(say("me.ladder.send.win"));
  await press(page, "ladder-send-challenge");
  await expect(band(page, "waiting")).toBeVisible();
}

/** Report 21-15, 21-18 for the player whose page this is. */
async function reportWin(page: Page): Promise<void> {
  await openLadders(page);
  await press(page, "ladder-report");
  for (const [field, points] of [["me.0", "21"], ["them.0", "15"], ["me.1", "21"], ["them.1", "18"]] as const) await page.getByTestId(`ladder-score-${field}`).fill(points);
  await page.getByRole("button", { name: say("me.ladder.form.send"), exact: true }).click();
  await expect(band(page, "reported")).toBeVisible();
}

const rung = (page: Page) => page.getByTestId("my-ladder-rung");

test("two players challenge, accept, report and confirm; what they cannot settle reaches the organiser", async ({ page, browser }) => {
  test.setTimeout(BUDGET_MS);
  const tag = stamp();
  // The longest name a phone meets: the rows, the bands and the queue must wrap it.
  const [IDA, KWAME, LENA, ROSA] = [`Ida ${tag}`, `Kwame Asante-Featherstonehaugh ${tag}`, `Lena ${tag}`, `Rosa ${tag}`];

  // ---- the club, its ladder and its players -------------------------------------
  await loginUi(page, `delivered+ladder-org-${tag}@resend.dev`, "/");
  await dismissConsent(page);
  const org = await mintSpectatorOrg(page.request, { name: `Ladder ${tag}`, plan: "pro" });
  const cup = await publicCompetition(page.request, { name: `Club Ladder ${tag}`, orgId: org.id });
  const singles = await division(page.request, cup.id, { name: "Singles", sport_key: "badminton", variant_key: "bwf", config: {} });
  const names = [IDA, KWAME, LENA, ROSA];
  const persons: string[] = [];
  for (const name of names) persons.push(await person(page.request, name, true));
  await entrants(page.request, singles.id, names.map((name, i) => ({ kind: "individual", name, members: [persons[i]!] })));
  // A return match in the same week is part of the journey, so no wait between two matches of the same players.
  const stage = await apiJson<{ id: string }[]>(page.request, `/api/v1/divisions/${singles.id}/stages`, "POST", [{ seq: 1, kind: "ladder", name: "Singles ladder", config: { challengeRange: 3, rematchCooldownDays: 0 } }]);
  expect(stage.status, JSON.stringify(stage.error)).toBe(201);
  const started = await apiJson(page.request, `/api/v1/divisions/${singles.id}/start`, "POST", {});
  expect(started.status, JSON.stringify(started.error)).toBeLessThan(300);

  const signIn = async (personId: string, who: string): Promise<Page> => {
    const player = await spectator(browser, { width: 390 });
    await loginUi(player, `delivered+ladder-${who}-${tag}@resend.dev`, "/me");
    const me = await apiJson<{ id: string }>(player.request, "/api/users/me");
    expect(me.data?.id, `${who}'s account`).toBeTruthy();
    await linkPersonToUserBySql(personId, me.data!.id);
    return player;
  };
  const kwame = await signIn(persons[1]!, "kwame");
  const lena = await signIn(persons[2]!, "lena");
  const console_ = await divisionPath(page.request, singles.id, "?tab=fixtures");

  // ---- 1. a match the two settle themselves --------------------------------------
  await test.step("Lena finds her ladder on her page and challenges the rung above", async () => {
    await lena.goto("/me");
    await press(lena, "me-tab-ladders");
    await expect(rung(lena)).toHaveText("3");
    await expect(lena.getByTestId("ladder-challenge-1")).toBeVisible();
    await challenge(lena, 2);
    await expect(band(lena, "waiting")).toContainText(KWAME);
  });

  await test.step("Kwame's page opens on what waits for him; he can accept, and is not offered to decline", async () => {
    await kwame.goto("/me");
    await expect(kwame.getByTestId("me-tab-ladders-count")).toContainText("1");
    const asked = band(kwame, "asked");
    await expect(asked).toContainText(say("me.ladder.asked.title", { name: LENA }));
    await expect(asked.getByRole("button")).toHaveCount(1);
    for (const width of WIDTHS) {
      await kwame.setViewportSize({ width, height: 844 });
      await expectNoHorizontalScroll(kwame);
    }
    await kwame.setViewportSize({ width: 390, height: 844 });
    await press(kwame, "ladder-accept");
    await expect(band(kwame, "play")).toContainText(LENA);
    await expect(kwame.getByTestId("me-tab-ladders-count")).toHaveCount(0);
  });

  await test.step("Lena reports her win, corrects a game, Kwame confirms it, and she takes his rung", async () => {
    await reportWin(lena);
    await expect(rung(lena), "nobody moves on a report").toHaveText("3");
    await press(lena, "ladder-change");
    await expect(lena.getByTestId("ladder-score-them.0"), "the form opens with what she sent").toHaveValue("15");
    await lena.getByTestId("ladder-score-them.0").fill("13");
    await lena.getByRole("button", { name: say("me.ladder.form.sendChange"), exact: true }).click();
    await expect(band(lena, "reported").getByRole("row").nth(2)).toContainText(/13\s*18/);
    await kwame.goto("/me");
    const answer = band(kwame, "answer");
    // His own points first, whoever sent the challenge.
    await expect(answer.getByRole("row").nth(1)).toContainText(/13\s*18/);
    await press(kwame, "ladder-confirm");
    await expect(rung(kwame)).toHaveText("3");
    await expect(band(kwame, "answer")).toHaveCount(0);
    await openLadders(lena);
    await expect(rung(lena)).toHaveText("2");
  });

  // ---- 2. a result they do not agree on ------------------------------------------
  await test.step("Kwame challenges her back and reports a win; Lena says it is wrong", async () => {
    await challenge(kwame, 2);
    await openLadders(lena);
    await press(lena, "ladder-accept");
    await expect(band(lena, "play")).toBeVisible();
    await reportWin(kwame);
    await openLadders(lena);
    await press(lena, "ladder-dispute");
    await lena.getByTestId("ladder-dispute-note").fill("The second game was 21-18 to me.");
    await press(lena, "ladder-send-dispute");
    await expect(band(lena, "disputed")).toContainText("The second game was 21-18 to me.");
    await expect(rung(lena)).toHaveText("2");
  });

  await test.step("the organiser reads both sides in the queue and decides", async () => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(console_);
    const item = page.getByTestId("ladder-queue-item");
    await expect(item).toHaveCount(1);
    await expect(item).toHaveAttribute("data-reason", "disputed");
    await expect(item).toContainText("The second game was 21-18 to me.");
    await expect(item.getByTestId("ladder-score")).toBeVisible();
    expect(await ladderNames(page, 4), "nobody has moved yet").toEqual([IDA, LENA, KWAME, ROSA]);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoHorizontalScroll(page);
    }
    await press(page, "ladder-queue-confirm");
    await expect(item).toHaveCount(0);
    await expect.poll(() => ladderNames(page, 4)).toEqual([IDA, KWAME, LENA, ROSA]);
  });

  // ---- 3. a player with no account -----------------------------------------------
  await test.step("the organiser accepts for Ida, and confirms the result nobody on her side can answer", async () => {
    await challenge(kwame, 1);
    await page.goto(console_);
    await press(page, "ladder-accept-for");
    const ask = page.getByRole("alertdialog");
    await expect(ask).toContainText(say("ladder.accept.title", { name: IDA }));
    await ask.getByRole("button", { name: say("ladder.accept"), exact: true }).click();
    await expect(page.getByTestId("ladder-accept-for")).toHaveCount(0);

    await reportWin(kwame);
    await expect(band(kwame, "reported")).toContainText(say("me.ladder.sent.titleOrganiser"));
    await page.goto(console_);
    await expect(page.getByTestId("ladder-queue-item")).toHaveAttribute("data-reason", "nobody_to_answer");
    await press(page, "ladder-queue-confirm");
    await expect.poll(() => ladderNames(page, 4)).toEqual([KWAME, IDA, LENA, ROSA]);
    await openLadders(kwame);
    await expect(rung(kwame)).toHaveText("1");
  });
});
