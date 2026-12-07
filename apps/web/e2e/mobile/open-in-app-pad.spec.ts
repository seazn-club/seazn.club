import { test, expect, devices, type APIRequestContext, type Browser } from "@playwright/test";
import { apiJson, expectNoHorizontalScroll } from "../helpers";
import { seedGenericDivision } from "../helpers/open-in-app-seeds";

// "Open in app" on the browser pad /score/{token} (task 12, owner 2026-12-06): a TV scan or a shared link lands here, and
// the button hands the same link to the Android app. Shown with the release flag on, in an Android browser, below `md`.
// The width is the project's (this directory runs at 320 to 834), so both sides of `md` are covered; the pad is opened by
// a phone with no session, as a scan is. A generic fixture: the row reads no sport.

const ENABLED = process.env.NEXT_PUBLIC_OPEN_IN_APP === "1";
const MD = 768;
const ANDROID_UA = devices["Pixel 7"].userAgent;
const IPHONE_UA = devices["iPhone 14"].userAgent;

test.beforeAll(() => {
  if (process.env.CI) {
    expect(ENABLED, "CI must build AND run with NEXT_PUBLIC_OPEN_IN_APP=1 (the e2e.yml job env): without it nothing here is tested").toBe(true);
  }
});

/** A device link as the organiser's panel mints it, for a match that is ready to be scored. */
async function mintDeviceLink(request: APIRequestContext, label: string): Promise<string> {
  const seed = await seedGenericDivision(request, label);
  const started = await apiJson(request, `/api/v1/divisions/${seed.divisionId}/start`, "POST");
  expect(started.status, `division start: ${JSON.stringify(started.error)}`).toBeLessThan(300);
  const minted = await apiJson<{ secret: string }>(request, `/api/v1/fixtures/${seed.fixtureId}/device-links`, "POST", {});
  expect(minted.status, JSON.stringify(minted.error)).toBeLessThan(300);
  return minted.data!.secret;
}

const scanningPhone = (browser: Browser, baseURL: string, viewport: { width: number; height: number }, userAgent: string) =>
  browser.newContext({ baseURL, storageState: { cookies: [], origins: [] }, viewport, userAgent, hasTouch: true });

test("the browser pad offers Open in app below md on an Android phone, between the scoreboard and the undo", async ({ browser, baseURL, request, viewport }) => {
  const secret = await mintDeviceLink(request, "pad app button");
  const phone = await scanningPhone(browser, baseURL!, viewport!, ANDROID_UA);
  const page = await phone.newPage();
  await page.goto(`/score/${secret}`);
  await expect(page.getByTestId("score-start-match"), "premise: the pad is up, hydrated by the time it is tapped").toBeVisible({ timeout: 30_000 });

  const button = page.getByTestId("open-in-app");
  const offered = ENABLED && viewport!.width < MD;
  if (!ENABLED) await expect(button).toHaveCount(0);
  else if (offered) await expect(button).toBeVisible();
  else await expect(button, "hidden from md").toBeHidden();
  await expectNoHorizontalScroll(page);

  // Start the match: the pad now holds this link's own entry, so the undo is under the row.
  await page.getByTestId("score-start-match").click();
  const undo = page.getByTestId("device-void-mine");
  await expect(undo).toBeVisible({ timeout: 30_000 });
  await expectNoHorizontalScroll(page);

  if (offered) {
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute("href", `${new URL(baseURL!).origin}/app/score#${secret}`);
    await expect(button).toHaveAttribute("rel", "noreferrer");
    expect(await button.getAttribute("target"), "same tab: Chrome hands it to the app").toBeNull();
    // Out of analytics: the credential sits inside one ph-no-capture element, and no element outside it spells it.
    expect(await button.evaluate((el) => el.closest(".ph-no-capture") !== null)).toBe(true);
    const outside = await page.evaluate(
      (wanted) =>
        [...document.querySelectorAll("body *:not(script)")].filter(
          (el) => !el.closest(".ph-no-capture") && [...el.attributes].some((a) => a.value.includes(wanted)),
        ).length,
      secret,
    );
    expect(outside).toBe(0);

    const header = page.locator("header").first();
    const [h, b, u] = [(await header.boundingBox())!, (await button.boundingBox())!, (await undo.boundingBox())!];
    expect(h.y, "the scoreboard is on the first screen").toBeGreaterThanOrEqual(0);
    expect(h.y + h.height).toBeLessThanOrEqual(viewport!.height);
    expect(b.y, "below the scoreboard").toBeGreaterThanOrEqual(h.y + h.height);
    expect(b.y + b.height, "above the undo").toBeLessThanOrEqual(u.y);
    expect(b.height).toBeGreaterThanOrEqual(44);
    const lands = await button.evaluate((el) => {
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return hit !== null && (hit === el || el.contains(hit));
    });
    expect(lands, "the tap lands on the button").toBe(true);
  }
  await phone.close();

  // The pair: the same pad on an iPhone has no button at any width.
  const iphone = await scanningPhone(browser, baseURL!, viewport!, IPHONE_UA);
  const other = await iphone.newPage();
  await other.goto(`/score/${secret}`);
  await expect(other.getByTestId("device-void-mine")).toBeVisible({ timeout: 30_000 });
  await expect(other.getByTestId("open-in-app")).toHaveCount(0);
  await iphone.close();
});
