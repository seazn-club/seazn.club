// The pilot pages (/<lang>/pilot/<sport>) in a real browser: each sport's layout at the three sign-off widths and its sign-up link. The clip
// player is one component for every sport, so it is driven on badminton alone: it plays once it is on screen, a picked clip takes the stage,
// and nothing moves for a visitor who prefers reduced motion.
import { expect, test, type Page } from "@playwright/test";
import { expectNoHorizontalScroll } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });

const WIDTHS = [320, 768, 1280] as const;
/** How many clips a sport has; online chess, with its own list, states its own number below. */
const CLIPS = 7;
/** The pages whose layout is checked: every live sport in English, and one translation, whose longer words wrap differently. */
const PAGES: { lang: string; sport: string; clips?: number }[] = [
  { lang: "en", sport: "badminton" },
  { lang: "fr", sport: "badminton" },
  { lang: "en", sport: "cricket" },
  { lang: "en", sport: "football" },
  { lang: "en", sport: "ice-hockey" },
  { lang: "en", sport: "tennis" },
  { lang: "en", sport: "table-tennis" },
  { lang: "en", sport: "volleyball" },
  { lang: "en", sport: "field-hockey" },
  { lang: "en", sport: "online-chess", clips: 8 },
];

/** Opens the page and answers the cookie banner, which only a hydrated page draws. */
async function visit(page: Page, lang: string, sport: string) {
  await page.goto(`/${lang}/pilot/${sport}`);
  const banner = page.getByTestId("cookie-consent");
  await banner.locator('button:not([data-testid="cookie-accept"])').click();
  await expect(banner).toBeHidden();
}

// The page has two players (the hero clip and the stage), so everything about the stage is looked up inside it.
const stageOf = (page: Page) => page.getByTestId("pilot-stage");
const currentTime = (page: Page) => stageOf(page).locator("video").evaluate((v: HTMLVideoElement) => v.currentTime);

test.describe("pilot pages", () => {
  for (const { lang, sport, clips = CLIPS } of PAGES) {
    test(`/${lang}/pilot/${sport}: fits 320, 768 and 1280, with every clip and the sign-up link`, async ({ page }) => {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 844 });
        if (width === WIDTHS[0]) await visit(page, lang, sport);
        else await page.goto(`/${lang}/pilot/${sport}`);
        await expectNoHorizontalScroll(page);

        const tabs = page.getByTestId("pilot-clip-tab");
        await expect(tabs, `${width}px`).toHaveCount(clips);
        for (let i = 0; i < clips; i++) await expect(tabs.nth(i), `${width}px clip ${i + 1}`).toBeVisible();

        const signup = page.getByTestId("pilot-signup-hero");
        await expect(signup, `${width}px`).toBeVisible();
        await expect(signup).toHaveAttribute("href", /^\/login\?tab=signup/);
      }
    });
  }

  test("the stage plays once it is scrolled into view", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await visit(page, "en", "badminton");
    const h264 = await page.evaluate(() => document.createElement("video").canPlayType('video/mp4; codecs="avc1.64001f"'));
    test.skip(h264 === "", "this Chromium has no H.264 decoder, so the .mp4 clips cannot play in it");

    await stageOf(page).scrollIntoViewIfNeeded();
    await expect.poll(() => currentTime(page), { timeout: 15_000 }).toBeGreaterThan(0);
  });

  test("picking the fourth clip puts it on the stage", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 844 });
    await visit(page, "en", "badminton");
    const video = stageOf(page).locator("video");
    await expect(video).toHaveAttribute("src", /\/create\.mp4$/);

    const fourth = page.getByTestId("pilot-clip-tab").nth(3);
    await fourth.click();
    await expect(fourth).toHaveAttribute("aria-pressed", "true");
    await expect(video).toHaveAttribute("src", /\/badminton-scoring\.mp4$/);
  });

  test("with reduced motion the stage stays still and offers Play", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await visit(page, "en", "badminton");
    // The server sends a Play button to everybody. A tab that answers a click proves the page is live, so the Play below is its own choice.
    const second = page.getByTestId("pilot-clip-tab").nth(1);
    await second.click();
    await expect(second).toHaveAttribute("aria-pressed", "true");

    await stageOf(page).scrollIntoViewIfNeeded();
    await expect(stageOf(page).locator("video")).toBeInViewport({ ratio: 0.35 });
    // Long enough for a clip that was going to start to have started (the test above sees one move within this time).
    await page.waitForTimeout(1_500);
    expect(await currentTime(page)).toBe(0);
    await expect(stageOf(page).getByRole("button", { name: "Play clip" })).toBeVisible();
  });
});
