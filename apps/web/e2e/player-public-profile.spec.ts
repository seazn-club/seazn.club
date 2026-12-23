// A player shares their profile and takes it back (spec docs/superpowers/specs/2026-12-22-player-home-and-public-profile-design.md,
// Part 2): they give a date of birth, let their club show their name and turn the link on, which is still what /me says after Back; a signed-out
// visitor opens the card at 320 and at 1280; they turn it off, and the same visitor's next load is not found, picture included.
//
// One sport: who wins and how is another file's; this one needs a match that counts. A fresh account, because a profile and a date of
// birth belong to the person, and the shared Pro account is every other spec's too.
import { expect, test, type Page } from "@playwright/test";
import { apiJson, expectNoHorizontalScroll, linkPersonToUserBySql, loginUi } from "./helpers";
import { dismissConsent, stamp } from "./directory-kit";
import { closeOpenContexts } from "./spectator-public-helpers";
import {
  API_CALL_MS, division, entrants, eventStream, FLOOR_MS, leagueFixtures, mintSpectatorOrg, person, publicCompetition, publishCompetition,
  spectator, STEP_MS, uiString,
} from "./spectator-w2-kit";

test.use({ storageState: { cookies: [], origins: [] } });
test.afterEach(closeOpenContexts);

const BIRTHDAY = "1994-02-03";
const PROFILE_API = "/api/v1/me/player-profile";
/** Twelve seeding calls, a sign-in, and about twenty-one steps on a page. */
const BUDGET_MS = Math.max(FLOOR_MS, 12 * API_CALL_MS + 22 * STEP_MS);

/** The panel, from /me's header. The page is drawn before it answers a click, so the click is tried again until the dialog is there. */
async function openPanel(page: Page) {
  const dialog = page.getByRole("dialog", { name: uiString("en", "me.share.title") });
  await expect(async () => {
    if (!(await dialog.isVisible())) await page.getByTestId("me-share-open").click();
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: STEP_MS });
  return dialog;
}

const answered = (page: Page, url: string | RegExp, method: string) =>
  page.waitForResponse((r) => (typeof url === "string" ? r.url().endsWith(url) : url.test(r.url())) && r.request().method() === method);

test("a player turns their public profile on, a visitor opens it, and it is gone once they turn it off", async ({ page, browser }) => {
  test.setTimeout(BUDGET_MS);
  const tag = stamp();
  const listed = `Adaeze Listed ${tag}`;
  const rival = `Bea Baseline ${tag}`;
  const chosen = `Ada Chosen-Featherstonehaugh ${tag}`;

  await loginUi(page, `delivered+share-${tag}@resend.dev`, "/");
  await dismissConsent(page);
  const org = await mintSpectatorOrg(page.request, { name: `Share ${tag}`, plan: "community" });
  // The club has the name off, as it is until somebody turns it on.
  const ada = await person(page.request, listed, false);
  const bea = await person(page.request, rival, true);
  const cup = await publicCompetition(page.request, { name: `Share Cup ${tag}`, orgId: org.id });
  const singles = await division(page.request, cup.id, { name: "Singles", sport_key: "generic", variant_key: "score" });
  await entrants(page.request, singles.id, [
    { kind: "individual", name: listed, members: [ada] },
    { kind: "individual", name: rival, members: [bea] },
  ]);
  const [match] = await leagueFixtures(page.request, singles.id);
  const stream = await eventStream(page.request, match!.id);
  await stream.post("core.start", {});
  await stream.post("generic.result", { p1Score: 2, p2Score: 1 });
  await publishCompetition(page.request, cup.id);
  const me = await apiJson<{ id: string }>(page.request, "/api/users/me");
  expect(me.data?.id, "the signed-in account").toBeTruthy();
  await linkPersonToUserBySql(ada, me.data!.id);

  // ---- on -----------------------------------------------------------------------
  await page.goto("/me");
  const panel = await openPanel(page);
  await expect(panel.getByTestId("me-share-nowhere")).toBeVisible();
  const shown = answered(page, /\/api\/v1\/me\/persons\/[^/]+\/consent$/, "PATCH");
  await panel.getByTestId(`me-share-club-${org.id}`).click();
  expect((await shown).status()).toBe(200);
  await expect(panel.getByTestId("me-share-nowhere")).toHaveCount(0);

  await panel.getByTestId("me-share-name").fill(chosen);
  // Without a date of birth it asks for one, and sends nothing.
  await panel.getByTestId("me-share-turn-on").click();
  await expect(panel.getByText(uiString("en", "register.errors.dob"))).toBeVisible();
  await panel.getByTestId("me-share-dob").fill(BIRTHDAY);
  const turnedOn = answered(page, PROFILE_API, "PUT");
  await panel.getByTestId("me-share-turn-on").click();
  expect((await turnedOn).status()).toBe(200);
  await expect(panel.getByTestId("me-share-copy")).toBeFocused();
  const address = (await panel.getByTestId("me-share-preview").getAttribute("href"))!;
  expect(address).toMatch(/^\/p\/ada-chosen-featherstonehaugh-/);

  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(page.getByTestId("me-share-open")).toBeFocused();

  // ---- Back ---------------------------------------------------------------------
  // The router draws /me again from what it was first sent with, and the link was off then.
  await page.getByTestId("player-app-switch-app").click();
  await page.waitForURL((url) => url.pathname !== "/me");
  await page.goBack();
  await page.waitForURL((url) => url.pathname === "/me");
  await openPanel(page);
  await expect(panel.getByText(uiString("en", "me.share.on"))).toBeVisible();
  await expect(panel.getByTestId("me-share-switch")).toBeChecked();
  await expect(panel.getByTestId("me-share-name")).toHaveValue(chosen);
  await page.keyboard.press("Escape");

  // ---- a visitor ----------------------------------------------------------------
  const visitors: Page[] = [];
  for (const width of [320, 1280]) {
    const visitor = await spectator(browser, { width });
    visitors.push(visitor);
    const res = await visitor.goto(address);
    expect(res?.status(), `${width}`).toBe(200);
    expect(res!.headers()["cache-control"], "nobody keeps it past the link").toContain("no-store");
    await expect(visitor.getByRole("heading", { level: 1, name: chosen })).toBeVisible();
    await expect(visitor.getByTestId("player-profile-results").getByRole("listitem")).toHaveCount(1);
    await expect(visitor.getByTestId("player-profile-results")).toContainText(rival);
    await expectNoHorizontalScroll(visitor);
    // What the club calls them, and their birthday, are nowhere in what was sent.
    const sent = await res!.text();
    expect(sent).not.toContain(listed);
    expect(sent).not.toContain(BIRTHDAY);
    await expect(visitor.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  }
  // The picture a chat shows is the one the page names.
  const named = new URL((await visitors[0]!.locator('meta[property="og:image"]').getAttribute("content"))!, visitors[0]!.url());
  const picture = `${named.pathname}${named.search}`;
  expect(picture).toBe(`${address}/card.png?lang=en`);
  const drawn = await visitors[0]!.request.get(picture);
  expect([drawn.status(), drawn.headers()["content-type"]]).toEqual([200, "image/png"]);

  // ---- off ----------------------------------------------------------------------
  await openPanel(page);
  const turnedOff = answered(page, PROFILE_API, "DELETE");
  await panel.getByTestId("me-share-switch").click();
  expect((await turnedOff).status()).toBe(200);
  await expect(panel.getByText(uiString("en", "me.share.off"))).toBeVisible();

  for (const visitor of visitors) {
    const res = await visitor.reload();
    expect(res?.status()).toBe(404);
    await expect(visitor.getByTestId("player-profile-not-found")).toBeVisible();
    await expect(visitor.getByText(chosen)).toHaveCount(0);
  }
  expect((await visitors[0]!.request.get(picture)).status()).toBe(404);
});
