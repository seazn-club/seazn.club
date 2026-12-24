import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { apiJson, expectNoHorizontalScroll, fixturePath, seedRosteredFixture, TAG } from "../helpers";
import {
  closePhonePad,
  phoneBack,
  phoneBackToStart,
  phoneDoor as door,
  phoneEnter,
  phoneHalf,
  phoneKey as key,
  phonePad as frame,
  phoneStart,
} from "../helpers/phone-pad";
import { focusCourt, seedCalled, test as onOwnOrg } from "../match-day-court-kit";
import { expectDisplayFace, projectTag, projectViewport } from "./_shared";
import { HOLD_MS } from "../../src/components/v2/scorepad/queue";
import { DOUBLE_TAP_MS } from "../../src/components/v2/scorepad/v3/phone/tap-guard";

// The organiser's fixture page on a phone (docs/superpowers/specs/2026-12-21-phone-pad-app-layout-design.md, section 6): one button
// opens the match's start screen over the whole screen and the pad after it, Back takes the same two steps out, both are in the address,
// and a tap waiting on this phone survives leaving the pad, a reload and a lost network. From 768 up the page has no such button, so there is nothing here to test.
// Cricket: what is proven here belongs to the frame, which is the same for every sport with a phone board.

const MD = 768;
/** The longest a tap may take: a sport may hold one for `HOLD_MS`, and the rest is the request and the page's own reading. */
const LANDS_MS = HOLD_MS + 20_000;

interface Entry {
  id: string;
  type: string;
  payload: { runs?: { bat?: number }; event_id?: string };
}
async function ledger(request: APIRequestContext, fixtureId: string): Promise<Entry[]> {
  const read = await apiJson<Entry[]>(request, `/api/v1/fixtures/${fixtureId}/events?since_seq=0`);
  expect(read.status, JSON.stringify(read.error)).toBe(200);
  return read.data!;
}
/** Runs off the bat of every ball in the ledger, in order. */
const balls = async (request: APIRequestContext, fixtureId: string) =>
  (await ledger(request, fixtureId)).filter((e) => e.type === "cricket.ball").map((e) => e.payload.runs?.bat);

/** How far down the page can be scrolled right now, by the wheel, as a person would. Back at the top afterwards. */
async function scrolls(page: Page): Promise<boolean> {
  await page.mouse.move(150, 300);
  await page.mouse.wheel(0, 400);
  await page.waitForTimeout(300);
  const moved = (await page.evaluate(() => window.scrollY)) > 0;
  await page.evaluate(() => window.scrollTo(0, 0));
  return moved;
}

/** Where 40 presses of Tab go, and the few more that end on a control: how many different controls of the pad they reached, and what
 *  outside it. Ending outside the document would leave the next click to bring the focus back to the window, and the page then reads
 *  the match again, with Start disabled between the press and the release. */
async function tabs(page: Page): Promise<{ controls: number; outside: string[] }> {
  const inside = new Set<string>();
  const outside: string[] = [];
  for (let press = 0, onAControl = false; press < 40 || (!onAControl && press < 50); press++) {
    await page.keyboard.press("Tab");
    const at = await page.evaluate(() => {
      const active = document.activeElement;
      // The body: Tab has gone past the last control, and comes round to the first one again.
      if (active === null || active === document.body) return null;
      const name = `${active.tagName} ${active.getAttribute("data-key") ?? ""} ${active.textContent?.slice(0, 40)}`;
      return { inPad: active.closest('[data-role="phone-pad"]') !== null, name };
    });
    onAControl = at !== null;
    if (at?.inPad) inside.add(at.name);
    else if (at !== null) outside.push(at.name);
  }
  return { controls: inside.size, outside };
}

async function openFixture(page: Page, request: APIRequestContext, label: string, startDivision = true): Promise<string> {
  const people = (side: string) => ["One", "Two", "Three"].map((name) => ({ fullName: `${side} ${name} ${TAG}` }));
  const { fixtureId } = await seedRosteredFixture(request, {
    label: `Phone pad ${label} ${TAG}-${projectTag()}`,
    sportKey: "cricket",
    variantKey: "t20",
    home: people("Home"),
    away: people("Away"),
    startDivision,
  });
  await page.goto(await fixturePath(request, fixtureId), { waitUntil: "load" });
  await expect(door(page)).toHaveText("Start match", { timeout: 30_000 });
  return fixtureId;
}

/** Start, the toss (the home side bats), the openers as offered, and the first name for the bowler. */
async function startMatch(page: Page): Promise<void> {
  await frame(page).locator('[data-role="phone-start-match"]').click();
  await answerStart(page);
}

/** What a Start asks once it has been pressed. */
async function answerStart(page: Page): Promise<void> {
  const answers = frame(page).locator('[data-role="phone-start-answer"]');
  await answers.first().click({ timeout: 30_000 });
  await expect(answers.first()).toHaveText(/bat/i);
  await answers.first().click();
  const question = frame(page).locator('[data-role="phone-question"]');
  await expect(question).toBeVisible({ timeout: 30_000 });
  await expectDisplayFace(question.locator("h2"), "a sheet's title");
  await question.locator('[data-role="phone-question-confirm"]').click({ timeout: 30_000 });
  await expect(question.locator('[data-role="phone-question-slot"]')).toHaveCount(0);
  await question.locator("[data-candidate-id]").first().click();
  await expect(question).toHaveCount(0);
}

test.beforeEach(() => {
  test.skip((projectViewport()?.width ?? MD) >= MD, "the page keeps today's pad from 768 up");
});

test("open, start, score, Back twice: the start screen, then the page with the ball in it; a reload keeps the pad and its Undo", async ({ page, request }) => {
  test.setTimeout(120_000 + 2 * LANDS_MS);
  const fixtureId = await openFixture(page, request, "back");
  await expect(frame(page)).toHaveCount(0);
  await expectNoHorizontalScroll(page);

  // A quick double tap: one entry in the history, and the Start under it is not pressed.
  const entries = await page.evaluate(() => history.length);
  await door(page).dblclick();
  await expect(frame(page)).toBeVisible();
  await expect(page).toHaveURL(/[?&]pad=start(&|$)/);
  expect(await page.evaluate(() => history.length)).toBe(entries + 1);
  expect((await ledger(request, fixtureId)).length, "opening sends nothing").toBe(0);
  await startMatch(page);
  expect((await ledger(request, fixtureId)).map((e) => e.type)).toEqual(["cricket.toss", "core.start"]);
  await expectDisplayFace(key(page, "run4"), "a key");
  await expectDisplayFace(frame(page).locator('[data-role="phone-board"]').getByText("0/0", { exact: true }), "the score");

  // Back while the tap is still on the phone: it is neither lost nor sent twice. Cricket sends a ball at once, so it is the network
  // that keeps this one.
  let letGo = () => {};
  const slow = new Promise<void>((resolve) => (letGo = resolve));
  await page.route(/\/events$/, async (route) => {
    if (route.request().method() === "POST") await slow;
    await route.continue();
  });
  await key(page, "run1").click();
  expect(await scrolls(page), "the page behind stays where it is").toBe(false);
  expect(await balls(request, fixtureId), "premise: the tap is still on the phone").toEqual([]);
  await expect(page).toHaveURL(/[?&]pad=open(&|$)/);
  await page.goBack();
  await expect(phoneEnter(page), "the start screen, with the way back to the pad").toHaveText("Continue scoring");
  await expect(frame(page).locator('[data-role="phone-unsent"]'), "it says that a tap waits").toHaveText("1 waiting to send");
  await expectNoHorizontalScroll(page);
  await page.goBack();
  await expect(frame(page)).toHaveCount(0);
  await expect(page).not.toHaveURL(/pad=/);
  await expect(door(page)).toHaveText("Score");
  await expect(page.locator('[data-role="phone-unsent"]'), "the page says that a tap waits").toHaveText("1 waiting to send");
  letGo();
  await expect.poll(() => balls(request, fixtureId), { timeout: LANDS_MS }).toEqual([1]);
  await expect(page.locator('[data-role="phone-pad-score"]')).toContainText("1/0", { timeout: 20_000 });
  // On the tallest phone the page fits, and then there is nothing to scroll.
  const taller = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);
  expect(await scrolls(page), "the page scrolls again").toBe(taller);
  await expect(page.locator('[data-role="phone-unsent"]')).toHaveCount(0);
  await expectNoHorizontalScroll(page);

  // Forward takes the two steps in again, and a reload stays on the pad.
  await page.goForward();
  await expect(phoneEnter(page)).toBeVisible();
  await page.goForward();
  await expect(key(page, "run1")).toBeVisible();
  await page.reload({ waitUntil: "load" });
  await expect(key(page, "run1")).toBeVisible({ timeout: 30_000 });

  // Undo after a reload takes back this scorer's own ball, and the ledger says which.
  await key(page, "undo").click();
  await expect.poll(async () => (await ledger(request, fixtureId)).filter((e) => e.type === "core.void").length, { timeout: LANDS_MS }).toBe(1);
  const all = await ledger(request, fixtureId);
  expect(all.find((e) => e.type === "core.void")!.payload.event_id).toBe(all.find((e) => e.type === "cricket.ball")!.id);
  expect(await balls(request, fixtureId), "the ball was sent once, and a void leaves it in the ledger").toEqual([1]);

  // The pad's own Back takes the same two steps, and a quick double tap on it is one of them. One tap brings the scorer back.
  await phoneBack(page).dblclick();
  await expect(phoneEnter(page)).toBeVisible();
  await page.waitForTimeout(2 * DOUBLE_TAP_MS);
  await phoneEnter(page).click();
  await expect(key(page, "run1")).toBeVisible();
  await closePhonePad(page);
  await expect(door(page)).toBeVisible();
  await expect(page).toHaveURL(/\/f\/\d+$/);
});

test("the keyboard stays in the open pad; after a Start and a reload, closing leaves no dead entry in the history", async ({ page, request }) => {
  test.setTimeout(150_000);
  await page.goto("/dashboard", { waitUntil: "load" });
  const before = page.url();
  await openFixture(page, request, "keys");
  const inert = () => page.locator("[inert]").count();
  const inertOnThePage = await inert();

  // Pressed once and by hand: `openPhonePad` tries again, and would not see a button that needs two presses.
  await door(page).click();
  await expect(frame(page)).toBeVisible();
  const start = await tabs(page);
  expect(start.outside).toEqual([]);
  expect(start.controls, "rig: Tab went round something").toBeGreaterThan(1);
  await startMatch(page);
  const pad = await tabs(page);
  expect(pad.outside).toEqual([]);
  expect(pad.controls).toBeGreaterThan(5);

  await page.reload({ waitUntil: "load" });
  await expect(key(page, "run1")).toBeVisible({ timeout: 30_000 });
  await phoneBackToStart(page);
  const between = await tabs(page);
  expect(between.outside).toEqual([]);
  expect(between.controls, "Back and the way in").toBeGreaterThan(1);
  await page.reload({ waitUntil: "load" });
  await expect(phoneEnter(page), "loaded again on the start screen, it stays there").toBeVisible({ timeout: 30_000 });
  await closePhonePad(page);
  await expect(door(page)).toBeFocused();
  expect(await inert(), "the page has its keyboard back").toBe(inertOnThePage);
  await page.goBack();
  await expect.poll(() => page.url(), { message: "one Back leaves the match" }).toBe(before);
});

test("the keyboard stays in the pad of a courtside link too; loaded again on the pad one Back is the start screen, and there it stays there", async ({ page, request, browser }) => {
  test.setTimeout(150_000);
  const fixtureId = await openFixture(page, request, "link");
  const link = await apiJson<{ secret: string }>(request, `/api/v1/fixtures/${fixtureId}/device-links`, "POST", { label: "Court 1" });
  // Signed out: the link is all a scorer has.
  const phone = await browser.newContext({ viewport: projectViewport()!, storageState: { cookies: [], origins: [] } });
  try {
    const courtside = await phone.newPage();
    await courtside.goto(`/score/${link.data!.secret}`, { waitUntil: "load" });
    await expect(frame(courtside)).toBeVisible({ timeout: 30_000 });
    await startMatch(courtside);
    const pad = await tabs(courtside);
    expect(pad.outside).toEqual([]);
    expect(pad.controls).toBeGreaterThan(5);

    // The link was opened before the Start, and a phone loads a page again when it needs the memory.
    await courtside.reload({ waitUntil: "load" });
    await expect(key(courtside, "run1")).toBeVisible({ timeout: 30_000 });
    // Behind the start screen of a link there is nothing: no Back there, only the public page of the match, and the pad again.
    await phoneBackToStart(courtside);
    await expect(phoneBack(courtside)).toHaveCount(0);
    await expect(frame(courtside).locator('[data-role="phone-public-page"]')).toHaveAttribute("href", new RegExp(`/fixtures/${fixtureId}$`));
    await expectNoHorizontalScroll(courtside);
    await courtside.reload({ waitUntil: "load" });
    await phoneEnter(courtside).click({ timeout: 30_000 });
    // Not enabled: no ball was bowled, so who opens was not recorded, and after a reload the pad asks again.
    await expect(key(courtside, "run1")).toBeVisible();
    await courtside.goBack();
    await expect(phoneEnter(courtside), "the browser's Back too").toBeVisible();
    expect((await ledger(request, fixtureId)).map((e) => e.type), "and no second Start").toEqual(["cricket.toss", "core.start"]);
  } finally {
    await phone.close();
  }
});

// Owner ruling 2026-12-22: Start match in a division nobody has started asks the division's own Start confirmation first. The page
// behind the pad is inert, so the clicks below also say that the confirmation is over the pad and can be used.
test("in a division nobody has started, Start asks for the division over the pad, then starts the division and the match", async ({ page, request }) => {
  test.setTimeout(150_000);
  const fixtureId = await openFixture(page, request, "division", false);
  await door(page).click();
  const start = phoneStart(page);
  const confirmation = page.getByTestId("start-confirm");
  let starts = 0;
  page.on("request", (sent) => void (starts += Number(sent.method() === "POST" && /\/divisions\/[^/]+\/start$/.test(sent.url()))));

  // The answers lie where Start was, the one that starts the division on the right: the second tap of a quick double is not one.
  const { width, height } = (await start.boundingBox())!;
  await start.dblclick({ position: { x: width * 0.8, y: height / 2 } });
  await page.waitForTimeout(2 * DOUBLE_TAP_MS);
  await expect(confirmation).toBeVisible();
  await expectNoHorizontalScroll(page);
  await confirmation.getByTestId("start-confirm-cancel").click();
  await expect(confirmation).toHaveCount(0);
  await expect(start).toBeFocused();

  // The phone on its side and back: the question is still there, and still answers.
  await start.click();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(frame(page)).toHaveCount(0);
  await expect(confirmation).toBeVisible();
  await page.setViewportSize(projectViewport()!);
  await expect(frame(page)).toBeVisible();
  await confirmation.getByTestId("start-confirm-cancel").click();
  await expect(confirmation).toHaveCount(0);

  // Back closes the question with the pad, and the pad opens again without it.
  await start.click();
  await expect(confirmation).toBeVisible();
  await page.goBack();
  await expect(frame(page)).toHaveCount(0);
  await expect(confirmation).toHaveCount(0);
  await door(page).click();
  await expect(start).toBeVisible();
  await expect(confirmation).toHaveCount(0);
  expect(starts, "nothing so far started the division").toBe(0);
  expect((await ledger(request, fixtureId)).length, "nor the match").toBe(0);

  await start.click();
  await confirmation.getByTestId("start-confirm-confirm").click();
  await answerStart(page);
  expect(starts).toBe(1);
  expect((await ledger(request, fixtureId)).map((e) => e.type)).toEqual(["cricket.toss", "core.start"]);
  await expect(key(page, "run1")).toBeEnabled();
});

// Match Day's court card opens this page with `#start-match`, and the page presses its own Start once.
test("Match Day's Start match opens the pad on the toss; after Back and a reload Start is for the scorer to press", async ({ page, request }) => {
  test.setTimeout(150_000);
  const fixtureId = await openFixture(page, request, "match day");
  const match = page.url();
  const asked = async () => {
    // From another page: with only the fragment new, the browser would stay on this one and load nothing.
    await page.goto("about:blank");
    await page.goto(`${match}#start-match`, { waitUntil: "load" });
    await expect(frame(page).locator('[data-role="phone-start-answer"]'), "the pad is open and asks, with nothing pressed on it").toHaveCount(2, { timeout: 30_000 });
    await expect(frame(page).locator("h1"), "the question has the focus, not the page's section around it").toBeFocused();
    await expect(page).toHaveURL(`${match}?pad=start`);
    expect((await ledger(request, fixtureId)).length, "nothing is sent before the toss is answered").toBe(0);
  };

  await asked();
  await page.goBack();
  await expect(frame(page)).toHaveCount(0);
  await expect(page).toHaveURL(match);
  await page.reload({ waitUntil: "load" });
  await door(page).click();
  await expect(frame(page).locator('[data-role="phone-start-match"]')).toBeEnabled();
  await expect(frame(page).locator('[data-role="phone-start-answer"]'), "it was not pressed again").toHaveCount(0);

  await asked();
  await answerStart(page);
  expect((await ledger(request, fixtureId)).map((e) => e.type)).toEqual(["cricket.toss", "core.start"]);
  await expect(key(page, "run1")).toBeEnabled();
  // The Start made the page read itself again, and the parameter does not come back with it.
  await expect(page).toHaveURL(`${match}?pad=open`);
  await closePhonePad(page);
  await expect(page).toHaveURL(match);
  await expect(door(page)).toHaveText("Score");
});

// The way a person takes: a press on the card, so the page arrives by the router and not by a load. Badminton: it asks nothing before it
// starts, so whatever pressed Start again would show as a second write. One width: how the page arrives does not depend on it.
onOwnOrg.describe("from Match Day's own card", () => {
  onOwnOrg.use({ storageState: { cookies: [], origins: [] } });
  onOwnOrg.skip(({ viewport }) => viewport?.width !== 390, "one phone width is enough");

  onOwnOrg("Start match starts the match once and opens its pad; its Back, Match Day, Forward and a reload start nothing", async ({ page }) => {
    onOwnOrg.setTimeout(180_000);
    const seed = await seedCalled(page.request, "Phone", true);
    const focus = await focusCourt(page, seed.competitionId, seed.court);
    const matchDay = page.url();
    const writes: string[] = [];
    page.on("request", (sent) => {
      if (sent.method() === "POST" && sent.url().endsWith(`/api/v1/fixtures/${seed.fixtureId}/events`)) writes.push((sent.postDataJSON() as { type: string }).type);
    });
    const types = async () => (await ledger(page.request, seed.fixtureId)).map((entry) => entry.type);

    await focus.getByTestId("md-start-match").click();
    await expect(phoneHalf(page, "home"), "the pad is open on its board").toBeEnabled({ timeout: 30_000 });
    expect(await types()).toEqual(["core.start"]);

    await closePhonePad(page);
    await expect(door(page)).toHaveText("Score");
    const match = page.url();
    expect(new URL(match).search, "nothing left in the address to start it again").toBe("");

    await page.goBack();
    await expect(page).toHaveURL(matchDay);
    await expect(page.getByTestId("md-court-row").first()).toBeVisible({ timeout: 30_000 });
    await page.goForward();
    await expect(page).toHaveURL(match);
    await expect(door(page), "Forward draws the match, and not the address alone").toHaveText("Score", { timeout: 30_000 });
    // Loaded too, and a press on arrival gets the time to go out.
    await page.reload({ waitUntil: "load" });
    await expect(door(page)).toHaveText("Score", { timeout: 30_000 });
    await page.waitForTimeout(2_000);
    expect(writes, "one Start was sent, by the card's press").toEqual(["core.start"]);
    expect(await types()).toEqual(["core.start"]);
  });
});

// A Start refreshes the page. Made under the open pad's address, that refresh left the browser's Back nothing to show: the address was
// the match's, and the screen the page before it, until a reload (found 2026-12-23).
test("Start in the pad, out of it, a link, Back: the match is on the screen as it now is, with no reload", async ({ page, request }) => {
  test.setTimeout(150_000 + LANDS_MS);
  const fixtureId = await openFixture(page, request, "return");
  const match = page.url();
  const division = page.locator(`a[href^="${new URL(match).pathname.replace(/\/f\/\d+$/, "")}"]`).filter({ visible: true }).first();
  await door(page).click();
  await startMatch(page);
  await key(page, "run1").click();
  await expect.poll(() => balls(request, fixtureId), { timeout: LANDS_MS }).toEqual([1]);
  await closePhonePad(page);
  await page.evaluate(() => void Object.assign(window, { sameDocument: true }));

  // The first time the link comes at once, before the page has had its refresh; the second time after it.
  for (const when of ["straight after the pad", "with the page refreshed"]) {
    await division.click();
    await expect(page, when).not.toHaveURL(match, { timeout: 30_000 });
    await expect(door(page), when).toHaveCount(0);
    await page.goBack();
    await expect(page, when).toHaveURL(match);
    await expect(door(page), when).toHaveText("Score", { timeout: 15_000 });
    await expect(page.locator('[data-role="phone-pad-score"]'), when).toContainText("1/0", { timeout: 15_000 });
    expect(await page.evaluate(() => "sameDocument" in window), `${when}: not by a reload`).toBe(true);
    await page.waitForLoadState("networkidle");
  }

  // Out by a quick double on Back: the second tap comes down where the page has the site's logo, and does not press it.
  await door(page).click();
  await phoneBackToStart(page);
  await page.waitForTimeout(2 * DOUBLE_TAP_MS);
  const back = (await phoneBack(page).boundingBox())!;
  const spot = [back.x + back.width / 2, back.y + back.height / 2] as const;
  // Both presses inside the page, by its own clock: from here a busy machine stretches the gap past the moment that is guarded.
  await page.evaluate(
    async ([x, y, gap]) => {
      const press = () => document.elementFromPoint(x, y)!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      press();
      await new Promise((done) => setTimeout(done, gap));
      press();
    },
    [...spot, DOUBLE_TAP_MS / 3] as const,
  );
  await page.waitForTimeout(3 * DOUBLE_TAP_MS);
  await expect(page).toHaveURL(match);
  await expect(door(page)).toBeVisible();
  expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("a") != null, spot), "premise: a link is there").toBe(true);
});

test("a ball tapped with no network, and a reload once it is back: the ledger holds it once", async ({ page, request, context }) => {
  test.setTimeout(120_000 + 3 * LANDS_MS);
  const fixtureId = await openFixture(page, request, "offline");
  await door(page).click();
  await startMatch(page);

  await context.setOffline(true);
  await key(page, "run2").click();
  await expect(frame(page).locator('[data-role="v3-queue-status"]')).toContainText("Offline", { timeout: LANDS_MS });
  expect(await balls(request, fixtureId), "premise: nothing got out").toEqual([]);

  await context.setOffline(false);
  await page.reload({ waitUntil: "load" });
  await expect(key(page, "run2")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => balls(request, fixtureId), { timeout: LANDS_MS }).toEqual([2]);
  // Long enough for a second send of the same tap to have landed too.
  await page.waitForTimeout(HOLD_MS + 3_000);
  expect(await balls(request, fixtureId)).toEqual([2]);
});
