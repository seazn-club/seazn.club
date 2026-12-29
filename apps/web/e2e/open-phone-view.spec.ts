import { test, expect, type Frame, type Locator, type Page } from "@playwright/test";
import { apiJson, fixturePath, seedRosteredFixture, TAG, withDb } from "./helpers";
import { phoneBack, phoneBackOut, phoneBoardKey, phoneEnter, phoneGuardGone, phoneOption, phonePad, phoneSheet, phoneStart } from "./helpers/phone-pad";
import { anonymousBrowser, makeQuickMatch } from "./helpers/quick-match-guest";
import { consentedAnonymousState } from "./scorepad-a11y-kit";

// "Phone View" on a wide page with a pad (the desktop Scoring card, a scoring link's page): the same match at its phone pad, in a new tab. The tab is as
// wide as any, and draws the pad in a frame of a phone's size. That the pad takes its phone layout in there, and that the tab around it has no pad of
// its own, only a browser can say. Field hockey: any sport with a phone pad would do.

/** A phone's screen, and what is left above and below it in a lower tab. */
const SCREEN = { width: 390, height: 844 };
const MARGINS = 32;
/** A page load, and how long another screen may take to hear of an entry on a site with no realtime service, where it has to ask. */
const LOAD_MS = 30_000;
const HEARD_MS = 45_000;

const squad = (side: string) => ["Keeper", "Second", "Third"].map((name, index) => ({ fullName: `PV ${side} ${name} ${TAG}`, squadNumber: index + 1, ...(index === 0 ? { positionKey: "GK" } : {}) }));
const hockeyMatch = (page: Page, label: string, emitCoreStart: boolean) =>
  seedRosteredFixture(page.request, { label: `${label} ${TAG}`, sportKey: "hockey", variantKey: "fih-shootout", home: squad("Home"), away: squad("Away"), emitCoreStart });

/** The one frame of a tab. */
async function frameOf(tab: Page): Promise<Frame> {
  const holder = tab.locator("iframe");
  await expect(holder).toHaveCount(1, { timeout: LOAD_MS });
  return (await (await holder.elementHandle())!.contentFrame())!;
}

/** Press the link on a wide page. The tab it opens is as wide, and the match is in the one frame there. */
async function openPhoneView(wide: Page, fixtureId: string, place: "start" | "open"): Promise<{ tab: Page; phone: Frame }> {
  const asked: { url: string; by: Frame }[] = [];
  wide.context().on("request", (request) => {
    if (!request.isNavigationRequest() && request.url().includes(fixtureId)) asked.push({ url: request.url(), by: request.frame() });
  });
  const link = wide.getByRole("link", { name: "Phone View (opens in a new tab)", exact: true });
  await expect(link).toBeVisible({ timeout: LOAD_MS });
  const [tab] = await Promise.all([wide.context().waitForEvent("page"), link.click()]);
  // Null until it has gone somewhere: a new frame has no address yet, or an empty page's.
  const address = (at: Page | Frame) => (/^https?:/.test(at.url()) ? new URL(at.url()) : null);
  // Compared here and not by `expect`, which would print a scoring link's secret.
  const same = (at: Page | Frame) => address(at)?.pathname === new URL(wide.url()).pathname;
  await expect.poll(() => same(tab), { message: "the same page", timeout: LOAD_MS }).toBe(true);
  const phone = await frameOf(tab);
  await expect.poll(() => address(phone)?.searchParams.get("pad"), { message: "the frame's page is asked for at its pad", timeout: LOAD_MS }).toBe(place);
  expect(same(phone), "the same page in the frame").toBe(true);
  await expect(phonePad(phone)).toBeVisible({ timeout: LOAD_MS });

  const { width, height } = tab.viewportSize()!;
  expect(width, "rig: a wide tab").toBe(1280);
  expect(await phone.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))).toEqual({ ...SCREEN, height: Math.min(SCREEN.height, height - MARGINS) });
  await expect(phone.getByTestId("phone-view-open"), "a phone's page has no phone view of its own").toBeHidden();
  await expect.poll(() => tab.evaluate(() => document.activeElement?.tagName), { message: "the keyboard is in the frame" }).toBe("IFRAME");
  // One pad in the tab: the frame's page asks for the match, and the page around it never does.
  await expect(tab.locator('[data-role="pad-v3"]')).toHaveCount(0);
  await expect.poll(() => asked.filter(({ by }) => by === phone).length, { message: "the pad in the frame is at work", timeout: LOAD_MS }).toBeGreaterThan(0);
  expect(asked.filter(({ by }) => by === tab.mainFrame()).length, "requests for the match by the page around the frame").toBe(0);
  expect(
    await tab.evaluate(() => [...document.querySelectorAll("a[href], button")].filter((control) => control.closest("[inert]") === null).length),
    "controls of the site behind the frame that a keyboard still reaches",
  ).toBe(0);
  // Nothing that a window hands on names the page, whose address is a scoring link's secret.
  expect(await tab.evaluate(() => [window.name, document.title, document.querySelector("iframe")!.outerHTML].some((words) => words.includes(location.pathname.split("/").at(-1)!) && location.pathname.startsWith("/score/")))).toBe(false);
  return { tab, phone };
}

async function press(phone: Frame, key: Locator): Promise<void> {
  // A new screen of the pad takes no press for a moment.
  await phoneGuardGone(phone);
  await key.click();
}

/** A field goal by the home team's second player, recorded on the phone pad: in the ledger once, and on the wide page the tab was opened from. */
async function goalReachesTheFirstPage(wide: Page, phone: Frame, organiser: Page, fx: { fixtureId: string; homeEntrantId: string; personIds: Record<string, string> }): Promise<void> {
  const homeScore = wide.locator('[data-role="pad-v3"] [data-role="v3-scorebug-half"]').first();
  await expect(homeScore.getByText("0", { exact: true }), "no goal yet").toBeVisible({ timeout: HEARD_MS });
  await press(phone, phoneBoardKey(phone, "goal-home"));
  await press(phone, phoneOption(phone, "fg"));
  await press(phone, phoneSheet(phone).locator('[data-answer="player-1"]'));
  const goals = async () => {
    const read = await apiJson<{ type: string; payload: unknown }[]>(organiser.request, `/api/v1/fixtures/${fx.fixtureId}/events?since_seq=0`);
    expect(read.status, JSON.stringify(read.error)).toBe(200);
    return read.data!.filter(({ type }) => type === "hockey.goal").map(({ payload }) => payload);
  };
  const theGoal = [{ by: fx.homeEntrantId, kind: "fg", person: fx.personIds[squad("Home")[1]!.fullName] }];
  await expect.poll(goals, { timeout: LOAD_MS }).toEqual(theGoal);
  await expect(homeScore.getByText("1", { exact: true }), "the first page hears of it").toBeVisible({ timeout: HEARD_MS });
  expect(await goals(), "once").toEqual(theGoal);
}

const BUDGET_MS = 60_000 + 6 * LOAD_MS + 2 * HEARD_MS;

test("console: Phone View opens the match's phone pad in a new tab, at a phone's size; a goal there counts here, and only the match page stays in the frame", async ({ page }) => {
  test.setTimeout(BUDGET_MS);
  const fx = await hockeyMatch(page, "Phone View", false);
  const path = await fixturePath(page.request, fx.fixtureId);
  await page.goto(path);

  const { tab, phone } = await openPhoneView(page, fx.fixtureId, "start");
  expect(await tab.locator("a[href]").count(), "rig: the match page has the site's bar behind the frame").toBeGreaterThan(0);
  await press(phone, phoneStart(phone));
  await expect(phoneBoardKey(phone, "goal-home")).toBeVisible({ timeout: LOAD_MS });
  await goalReachesTheFirstPage(page, phone, page, fx);

  // Back from the pad is the match page, as on a phone. A link there to the rest of the site is for the whole tab.
  await phoneBackOut(phone);
  await expect(phonePad(phone)).toHaveCount(0);
  await expect(tab.locator("iframe")).toHaveCount(1);
  const up = phone.getByRole("link", { name: /^Back to / }).first();
  const division = path.replace(/\/f\/\d+$/, "");
  await expect(up).toHaveAttribute("href", new RegExp(`^${division}(\\?|$)`));
  await press(phone, up);
  await tab.waitForURL((url) => url.pathname === division, { timeout: LOAD_MS });
  await expect(tab.locator("iframe")).toHaveCount(0);
});

// A quick match's guest scores on this same page. Signed out: the link is all that opens the match, in the new tab too.
test("scoring link: Phone View opens the same link's phone pad in a new tab, with no sign-in; a goal there counts here, and the browser's Back works in the frame", async ({ page, browser }) => {
  test.setTimeout(BUDGET_MS);
  const fx = await hockeyMatch(page, "Phone View Link", true);
  const minted = await apiJson<{ secret: string }>(page.request, `/api/v1/fixtures/${fx.fixtureId}/device-links`, "POST", { label: "Court 1" });
  expect(minted.status, JSON.stringify(minted.error)).toBe(201);

  const signedOut = await browser.newContext({ storageState: await consentedAnonymousState() });
  try {
    const wide = await signedOut.newPage();
    await wide.goto(`/score/${minted.data!.secret}`);
    const { tab, phone } = await openPhoneView(wide, fx.fixtureId, "open");
    await goalReachesTheFirstPage(wide, phone, page, fx);

    // The pad's own Back is the match's start screen. From the pad again the browser's Back is that same step, and the tab stays where it is.
    await press(phone, phoneBack(phone));
    await expect(phoneEnter(phone)).toBeVisible();
    await press(phone, phoneEnter(phone));
    await expect(phoneBoardKey(phone, "goal-home")).toBeVisible();
    await tab.evaluate(() => window.history.back());
    await expect(phoneEnter(phone), "the browser's Back, from the pad").toBeVisible();
    await expect(tab.locator("iframe")).toHaveCount(1);
  } finally {
    await signedOut.close();
  }
});

// The quick match's own page, made the way a guest makes it: three sides, so three matches. Badminton, `makeQuickMatch`'s sport.
test("quick match: Back is its own page in the frame, where another match can be scored, and a reload shows that match", async ({ browser }) => {
  test.setTimeout(60_000 + 10 * LOAD_MS);
  const guest = await anonymousBrowser(browser, { width: 1280, height: 800 });
  try {
    const wide = await guest.newPage();
    const { path: home, fixtureId } = await makeQuickMatch(wide, `Phone View ${TAG}`, ["Ravi", "Priya", "Ana"]);
    await expect(wide.getByTestId("qm-hero"), "rig: the third side is not in the first match").not.toContainText("Ana");
    await wide.getByTestId("qm-hero").getByTestId("qm-score").click();
    await wide.getByTestId("score-start-match").click();
    await expect(wide.locator('[data-role="pad-v3"]'), "the first match is under way: its keys work").toBeVisible({ timeout: LOAD_MS });
    const { tab, phone } = await openPhoneView(wide, fixtureId, "open");

    await phoneBackOut(phone);
    const second = phone.locator('[data-testid="qm-match"]').filter({ hasText: "Ana" }).first();
    await expect(second).toBeVisible({ timeout: LOAD_MS });
    // Addresses are compared here and not by `expect`: this one scores the matches too.
    expect(new URL(phone.url()).pathname === home, "the quick match's page, in the frame").toBe(true);
    await expect(tab.locator("iframe")).toHaveCount(1);
    const secondId = await second.getAttribute("data-fixture-id");
    await second.getByTestId("qm-score").click();
    await expect(phonePad(phone)).toContainText("Ana", { timeout: LOAD_MS });
    await press(phone, phoneStart(phone));
    await expect(phoneStart(phone)).toHaveCount(0, { timeout: LOAD_MS });

    await tab.reload();
    const again = await frameOf(tab);
    await expect(phonePad(again)).toBeVisible({ timeout: LOAD_MS });
    await expect(phonePad(again), "the match that was in the frame").toContainText("Ana");
    const started = await withDb((sql) => sql<{ fixture_id: string }[]>`select fixture_id from score_events where type = 'core.start' and fixture_id in ${sql([fixtureId, secondId!])}`);
    expect(started.map((row) => row.fixture_id).sort(), "each match started once").toEqual([fixtureId, secondId!].sort());
  } finally {
    await guest.close();
  }
});
