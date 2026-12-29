import { test, expect } from "@playwright/test";
import { apiJson, fixturePath, seedRosteredFixture, TAG } from "./helpers";
import { phoneHalf, phonePad, phoneStart } from "./helpers/phone-pad";
import { consentedAnonymousState } from "./scorepad-a11y-kit";

// "Open phone view" on a wide page with a pad (the desktop Scoring card, a scoring link's page): the same match at its phone pad, in a
// small window. That a click gives a window of a phone's width, and that the pad takes its phone layout there, only a browser can say.
// Badminton: any sport with a phone pad would do.
test("console: Open phone view opens the match's phone pad in a small window", async ({ page }) => {
  test.setTimeout(90_000);
  const fx = await seedRosteredFixture(page.request, {
    label: `Phone View ${TAG}`,
    sportKey: "badminton",
    variantKey: "bwf",
    entrantKind: "individual",
    home: [{ fullName: `PV Home ${TAG}` }],
    away: [{ fullName: `PV Away ${TAG}` }],
  });
  const path = await fixturePath(page.request, fx.fixtureId);
  // The pad asks for this once the page is awake. A press before that follows the link itself, which gives a whole tab.
  const awake = page.waitForRequest((req) => req.url().includes(`/api/v1/public/fixtures/${fx.fixtureId}/realtime-token`), { timeout: 30_000 });
  await page.goto(path);
  await awake;

  const link = page.getByRole("link", { name: "Open phone view", exact: true });
  const [phone] = await Promise.all([page.waitForEvent("popup"), link.click()]);
  await phone.waitForURL((url) => url.pathname === path && url.searchParams.get("pad") === "start");
  expect(await phone.evaluate(() => window.innerWidth)).toBe(390);
  await expect(phonePad(phone)).toBeVisible({ timeout: 30_000 });
  await expect(phoneStart(phone)).toBeVisible();
});

// A quick match's guest scores on this same page. Signed out: the link is all that opens the match, in the small window too.
test("scoring link: Open phone view opens the same link's phone pad in a small window, with no sign-in", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const fx = await seedRosteredFixture(page.request, {
    label: `Phone View Link ${TAG}`,
    sportKey: "badminton",
    variantKey: "bwf",
    entrantKind: "individual",
    home: [{ fullName: `PVL Home ${TAG}` }],
    away: [{ fullName: `PVL Away ${TAG}` }],
    emitCoreStart: true,
  });
  const minted = await apiJson<{ secret: string }>(page.request, `/api/v1/fixtures/${fx.fixtureId}/device-links`, "POST", { label: "Court 1" });
  expect(minted.status, JSON.stringify(minted.error)).toBe(201);

  const signedOut = await browser.newContext({ storageState: await consentedAnonymousState() });
  try {
    const wide = await signedOut.newPage();
    // As above: the pad asks for this once the page is awake.
    const awake = wide.waitForRequest((req) => req.url().includes(`/api/v1/public/fixtures/${fx.fixtureId}/realtime-token`), { timeout: 30_000 });
    await wide.goto(`/score/${minted.data!.secret}`);
    await awake;

    const link = wide.getByRole("link", { name: "Open phone view", exact: true });
    const [phone] = await Promise.all([wide.waitForEvent("popup"), link.click()]);
    await phone.waitForURL((url) => url.searchParams.get("pad") === "open");
    // Compared here and not by `expect`, which would print the link's secret.
    expect(new URL(phone.url()).pathname === new URL(wide.url()).pathname, "the same scoring link").toBe(true);
    expect(await phone.evaluate(() => window.innerWidth)).toBe(390);
    await expect(phonePad(phone)).toBeVisible({ timeout: 30_000 });
    await expect(phoneHalf(phone, "home"), "it can be scored on").toBeEnabled();
  } finally {
    await signedOut.close();
  }
});
