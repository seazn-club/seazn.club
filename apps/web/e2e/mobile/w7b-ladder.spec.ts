// Runs ONLY in the seven width projects (MOBILE_SPECS in playwright.config.ts).
//
// W7b T7 (RB7-D27): the public ladder at a phone's and a tablet's width - six rungs, one match played and three challenges open. The player whose
// name is as long as names get here has the fullest row there is: a last result with its movement, a challenge sent and one received. Every word
// is on screen, nothing is cut or pushed out of the page, no score or date breaks across lines, and the lines stay in their gutter.
// Desktop is case F of e2e/w7b-ladder.spec.ts.
//
// W7b T6: the ORGANISER's ladder at the same widths: two tabs, Challenges first, a sheet for a new challenge, and a rung's menu that stays on the
// screen. Desktop is case J of e2e/w7b-ladder.spec.ts.
import { test, expect } from "@playwright/test";
import { TAG, activeOrg, apiJson, divisionPath, expectNoHorizontalScroll, scoreFixture } from "../helpers";
import { challengeInPanel, ladderNames, ladderRung, rungAction } from "../ladder-kit";
import { consentedAnonymousState } from "../scorepad-a11y-kit";
import { paintedInsideViewport, projectTag, projectViewport } from "./_shared";

const GENERIC_CONFIG = { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false };
const LONG = "Badminton Club de Saint-Germain-en-Laye-et-Alentours";
/** By seed: the rung each starts on. */
const PLAYERS = ["Mia", LONG, "Ana", "Tom", "Bea", "Kai"];
/** Once Bea has beaten the long name for rung 2. */
const ORDER = ["Mia", "Bea", LONG, "Ana", "Tom", "Kai"];

test("the public ladder reads whole at this width", async ({ browser, page, request }) => {
  const comp = await apiJson<{ id: string; slug: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `Public Ladder ${TAG}-${projectTag()}`, visibility: "public" });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);
  const div = await apiJson<{ id: string; slug: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", { name: "Club ladder", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG });
  expect(div.status, JSON.stringify(div.error)).toBe(201);
  const ents = await apiJson<{ id: string }[]>(request, `/api/v1/divisions/${div.data!.id}/entrants`, "POST", PLAYERS.map((display_name, i) => ({ kind: "individual", display_name, seed: i + 1 })));
  expect(ents.status, JSON.stringify(ents.error)).toBe(201);
  const stages = await apiJson<{ id: string }[]>(request, `/api/v1/divisions/${div.data!.id}/stages`, "POST", [{ seq: 1, kind: "ladder", name: "Club ladder", config: { challengeRange: 3 } }]);
  expect(stages.status, JSON.stringify(stages.error)).toBe(201);
  const started = await apiJson(request, `/api/v1/divisions/${div.data!.id}/start`, "POST", {});
  expect(started.status, JSON.stringify(started.error)).toBeLessThan(300);
  const idOf = (name: string) => ents.data![PLAYERS.indexOf(name)]!.id;
  const challenge = async (challenger: string, opponent: string) => {
    const sent = await apiJson<{ fixture_id: string }>(request, `/api/v1/stages/${stages.data![0]!.id}/challenges`, "POST", { challenger_id: idOf(challenger), opponent_id: idOf(opponent) });
    expect(sent.status, JSON.stringify(sent.error)).toBe(201);
    return sent.data!.fixture_id;
  };
  await scoreFixture(request, await challenge("Bea", LONG), 2, 1);
  // Three that cross, so lines run side by side on every rung: 3 wants rung 1, 4 wants rung 2, 6 wants rung 3.
  await challenge(LONG, "Mia");
  await challenge("Ana", "Bea");
  await challenge("Kai", LONG);

  const context = await browser.newContext({ viewport: projectViewport()!, storageState: await consentedAnonymousState() });
  try {
    const visitor = await context.newPage();
    const res = await visitor.goto(`/live/${(await activeOrg(page)).slug}/${comp.data!.slug}/${div.data!.slug}?tab=standings`);
    expect(res?.status()).toBe(200);
    const ladder = visitor.getByTestId("public-ladder");
    const rungs = ladder.locator('[data-testid^="ladder-rung-"]');
    await expect(rungs).toHaveCount(PLAYERS.length);
    for (const [i, name] of ORDER.entries()) await expect(rungs.nth(i)).toContainText(name);
    await expect(rungs.nth(1).getByText(`Beat ${LONG} 2 — 1`)).toBeVisible();
    await expect(rungs.nth(5).getByText(`Challenging ${LONG}`)).toBeVisible();
    for (const said of ["Down 1", "Challenging Mia", "Challenged by Kai", "Lost to Bea 1 — 2"]) await expect(rungs.nth(2).getByText(said)).toBeVisible();
    await expectNoHorizontalScroll(visitor);
    expect(await paintedInsideViewport(ladder, "the ladder"), "boxes measured").toBeGreaterThan(PLAYERS.length * 3);
    // No name or sentence is cut: each text box holds all of its text.
    const texts = await ladder.locator("li p").evaluateAll((els) => els.filter((e) => e.getClientRects().length > 0).map((e) => ({ text: e.textContent, cut: e.scrollWidth > e.clientWidth + 1 })));
    expect(texts.length, "names and sentences measured").toBeGreaterThanOrEqual(PLAYERS.length * 2);
    expect(texts.filter((x) => x.cut)).toEqual([]);
    // Two results on screen: each one's score and date stands on one line.
    const whole = await ladder.locator("li p span").evaluateAll((els) =>
      els.filter((e) => /\d/.test(e.textContent ?? "")).map((e) => {
        const range = document.createRange();
        range.selectNodeContents(e);
        return { text: e.textContent, lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size };
      }),
    );
    expect(whole).toHaveLength(4);
    expect(whole.filter((x) => x.lines !== 1)).toEqual([]);
    // The lines are drawn, and stay clear of the rung numbers.
    const lines = ladder.getByTestId("ladder-line");
    await expect(lines).toHaveCount(ORDER.length);
    const gaps = await lines.evaluateAll((els) => els.map((e) => e.nextElementSibling!.getBoundingClientRect().left - e.getBoundingClientRect().right));
    for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(-0.5);
  } finally {
    await context.close();
  }
});

test("the organiser runs the ladder from two tabs at this width", async ({ page, request }) => {
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `Ladder Tabs ${TAG}-${projectTag()}`, visibility: "private" });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", { name: "Club ladder", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG });
  expect(div.status, JSON.stringify(div.error)).toBe(201);
  const ents = await apiJson<{ id: string }[]>(request, `/api/v1/divisions/${div.data!.id}/entrants`, "POST", PLAYERS.map((display_name, i) => ({ kind: "individual", display_name, seed: i + 1 })));
  expect(ents.status, JSON.stringify(ents.error)).toBe(201);
  const stages = await apiJson<{ id: string }[]>(request, `/api/v1/divisions/${div.data!.id}/stages`, "POST", [{ seq: 1, kind: "ladder", name: "Club ladder", config: { challengeRange: 3 } }]);
  expect(stages.status, JSON.stringify(stages.error)).toBe(201);

  await page.goto(await divisionPath(request, div.data!.id, "?tab=fixtures"));
  const challenges = page.getByRole("tab", { name: /^Challenges \d+$/ });
  const ladder = page.getByRole("tab", { name: /^Ladder \d+$/ });
  await expect(challenges, "Challenges is the tab it opens on").toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("ladder-rungs")).toBeHidden();

  // A new challenge, from its sheet, against the longest name there is.
  const sheet = page.getByRole("dialog", { name: "New challenge" });
  await expect(async () => {
    if (!(await sheet.isVisible())) await page.getByTestId("ladder-new-challenge").click();
    await expect(sheet).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await challengeInPanel(page, "Bea", LONG);
  await expect(sheet).toHaveCount(0);
  const card = page.getByTestId("ladder-challenge");
  await expect(card).toHaveCount(1);
  await expect(card.getByText(LONG)).toBeVisible();
  await expect(challenges).toHaveText(/1$/);
  await paintedInsideViewport(card, "the open challenge");
  await expectNoHorizontalScroll(page);

  // The other tab, by keyboard: the rungs, and the last one's menu on the screen.
  await challenges.press("ArrowRight");
  await expect(ladder).toBeFocused();
  await expect(card).toBeHidden();
  expect(await ladderNames(page, PLAYERS.length)).toEqual(PLAYERS);
  await expect(ladderRung(page, LONG)).toContainText("Challenged by rung 5");
  await ladderRung(page, "Kai").getByRole("button", { name: "Actions for Kai" }).click();
  await paintedInsideViewport(page.getByRole("menu", { name: "Actions for Kai" }), "the bottom rung's menu");
  await expectNoHorizontalScroll(page);
  await rungAction(page, "Kai", "away");
  await expect(ladderRung(page, "Kai")).toContainText("Away");
});
