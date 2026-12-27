import { test, expect } from "@playwright/test";
import { fixturePath, seedRosteredFixture, TAG } from "./helpers";
import { phonePad, phoneStart } from "./helpers/phone-pad";

// "Open phone view" on the desktop Scoring card: the same match at its phone pad, in a small window. That a click gives a window of a
// phone's width, and that the pad takes its phone layout there, only a browser can say. Badminton: any sport with a phone pad would do.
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
