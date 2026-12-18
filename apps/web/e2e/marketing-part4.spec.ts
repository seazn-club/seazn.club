// Part 4 landing pages (/for, /for/[role], /compare/spreadsheets) in a real browser:
// interactive scenario/comparison switching, /start handoff links, locale routing,
// mobile/tablet/desktop layout (zero horizontal overflow), tap target height (>=44px), and axe a11y.
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { expectNoHorizontalScroll } from "./helpers";
import {
  COMPARE_SPREADSHEETS_PATH,
  FOR_INDEX_PATH,
  ROLE_PAGES,
} from "../src/lib/marketing/part4-pages";

test.use({ storageState: { cookies: [], origins: [] } });

const WIDTHS = [320, 768, 1280] as const;

async function answerBanner(page: Page) {
  const banner = page.getByTestId("cookie-consent");
  await banner.locator('button:not([data-testid="cookie-accept"])').click();
  await expect(banner).toBeHidden();
}

async function seriousViolations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.length} — ${v.nodes[0]?.target}`);
}

async function visit(page: Page, path: string) {
  await page.goto(path);
  await answerBanner(page);
}

test.describe("Part 4 landing pages", () => {
  test("hub /for links all 6 role pages + comparison and navigates into a role page", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await visit(page, `/en${FOR_INDEX_PATH}`);

    for (const role of ROLE_PAGES) {
      const card = page.getByTestId(`role-card-${role}`);
      await expect(card).toBeVisible();
      await expect(card).toHaveAttribute("href", `/en${FOR_INDEX_PATH}/${role}`);
    }
    const compareCard = page.getByTestId("role-card-compare");
    await expect(compareCard).toBeVisible();
    await expect(compareCard).toHaveAttribute("href", `/en${COMPARE_SPREADSHEETS_PATH}`);

    await page.getByTestId("role-card-junior-festivals").click();
    await expect(page).toHaveURL(/\/en\/for\/junior-festivals$/);
    await expect(page.getByTestId("role-demo")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("role page RoleDemo switches scenario, updates preview & /start handoff href, and checks 44px targets", async ({ page }) => {
    await visit(page, `/en${FOR_INDEX_PATH}/club-nights`);

    const primaryChip = page.getByTestId("role-scenario-primary");
    const secondaryChip = page.getByTestId("role-scenario-secondary");
    const cta = page.getByTestId("role-demo-cta");
    const preview = page.getByTestId("role-preview-card");

    await expect(primaryChip).toHaveAttribute("aria-pressed", "true");
    await expect(secondaryChip).toHaveAttribute("aria-pressed", "false");
    await expect(cta).toHaveAttribute("href", "/login?tab=signup");
    const beforePreview = await preview.textContent();

    await secondaryChip.click();
    await expect(secondaryChip).toHaveAttribute("aria-pressed", "true");
    await expect(primaryChip).toHaveAttribute("aria-pressed", "false");
    await expect(cta).toHaveAttribute("href", "/en/start?sport=badminton&format=league&entrants=8");
    expect(await preview.textContent()).not.toBe(beforePreview);

    for (const locator of [primaryChip, secondaryChip, cta]) {
      const box = await locator.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  });

  test("/compare/spreadsheets CompareDemo switches all 4 tabs and preserves /start handoff", async ({ page }) => {
    await visit(page, `/en${COMPARE_SPREADSHEETS_PATH}`);

    const before = page.getByTestId("compare-before");
    const after = page.getByTestId("compare-after");
    const initialBefore = await before.textContent();
    const initialAfter = await after.textContent();

    for (const id of ["scoring", "withdrawals", "parents", "draw"] as const) {
      const tab = page.getByTestId(`compare-tab-${id}`);
      await tab.click();
      await expect(tab).toHaveAttribute("aria-pressed", "true");
      if (id !== "draw") {
        expect(await before.textContent()).not.toBe(initialBefore);
        expect(await after.textContent()).not.toBe(initialAfter);
      }
      const box = await tab.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    const cta = page.getByTestId("compare-demo-cta");
    await expect(cta).toHaveAttribute("href", "/en/start");
    expect((await cta.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  });

  test("unprefixed routing, /sports discovery links, French localization, and retired /use-cases 404", async ({ page }) => {
    await visit(page, "/en/sports");
    await expect(page.locator('a[href="/en/for"]')).toBeVisible();
    await expect(page.locator('a[href="/en/compare/spreadsheets"]')).toBeVisible();

    await page.goto(`/fr${FOR_INDEX_PATH}/venues`);
    await expect(page.getByTestId("role-demo-cta")).toHaveAttribute("href", "/fr/start?format=knockout&entrants=16");

    const unprefixed = await page.goto(`${FOR_INDEX_PATH}/leagues`);
    expect(unprefixed?.headers()["content-language"]).toBe("en");
    await expect(page.getByTestId("role-demo-cta")).toHaveAttribute("href", "/en/start?format=league&entrants=10");

    const badRole = await page.request.get("/en/for/chess-arbiters");
    expect(badRole.status()).toBe(404);
    const retired = await page.request.get("/use-cases/clubs");
    expect(retired.status()).toBe(404);
  });

  for (const path of [
    `/en${FOR_INDEX_PATH}`,
    `/en${FOR_INDEX_PATH}/club-nights`,
    `/en${FOR_INDEX_PATH}/venues`,
    `/en${COMPARE_SPREADSHEETS_PATH}`,
    `/fr${FOR_INDEX_PATH}/club-nights`,
    `/fr${COMPARE_SPREADSHEETS_PATH}`,
  ]) {
    test(`${path}: zero horizontal overflow and zero serious axe violations at 320, 768, 1280`, async ({ page }) => {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 844 });
        if (width === WIDTHS[0]) {
          await visit(page, path);
        } else {
          await page.goto(path);
        }
        await expectNoHorizontalScroll(page);
        expect(await seriousViolations(page), `${path} @ ${width}px axe`).toEqual([]);
      }
    });
  }
});
