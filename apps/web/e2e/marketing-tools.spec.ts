import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { expectNoHorizontalScroll } from "./helpers";
import { TOOL_PAGES } from "../src/lib/marketing/tool-pages";

test.use({ storageState: { cookies: [], origins: [] } });

const WIDTHS = [320, 768, 1280] as const;

async function answerBanner(page: Page) {
  const banner = page.getByTestId("cookie-consent");
  if (await banner.isVisible().catch(() => false)) {
    await banner.locator('button:not([data-testid="cookie-accept"])').click();
    await expect(banner).toBeHidden();
  }
}

async function seriousViolations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.length} — ${v.nodes[0]?.target}`);
}

test.describe("Format tools (/tools/*) layout, accessibility & interactions", () => {
  for (const width of WIDTHS) {
    test(`no horizontal scroll and axe clean at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      for (const path of ["/en/tools", ...TOOL_PAGES.map((s) => `/en/tools/${s}`)]) {
        await page.goto(path);
        await answerBanner(page);
        await expectNoHorizontalScroll(page);
        expect(await seriousViolations(page), `${path} axe @ ${width}`).toEqual([]);
      }
    });
  }

  test("Bracket generator switches to Double Elimination, updates presets, and hands off to /start", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/en/tools/bracket-generator");
    await answerBanner(page);

    await expect(page.getByTestId("bracket-tree-single")).toBeVisible();
    await page.getByTestId("bracket-variant-double").click();
    await expect(page.getByTestId("bracket-tree-double")).toBeVisible();
    await expectNoHorizontalScroll(page);

    // Double-elim Grand Final cards must stay in flow and not overlap the CTA bar below.
    const doubleTreeBox = await page.getByTestId("bracket-tree-double").boundingBox();
    const handoffBox = await page.getByTestId("bracket-tool-handoff").boundingBox();
    expect(doubleTreeBox).not.toBeNull();
    expect(handoffBox).not.toBeNull();
    expect(doubleTreeBox!.y + doubleTreeBox!.height).toBeLessThanOrEqual(handoffBox!.y);

    // Shuffle materializes the shuffled order without double-shuffling on subsequent variant toggles.
    await page.getByTestId("bracket-tool-shuffle").click();
    await expect(page.getByTestId("bracket-tool-generate")).toBeEnabled();
    const afterShuffle = await page.getByTestId("bracket-tool-entrants").inputValue();
    await page.getByTestId("bracket-variant-single").click();
    await expect(page.getByTestId("bracket-tree-single")).toBeVisible();
    expect(await page.getByTestId("bracket-tool-entrants").inputValue()).toBe(afterShuffle);

    await page.getByTestId("bracket-variant-double").click();
    await expect(page.getByTestId("bracket-tree-double")).toBeVisible();
    await page.getByTestId("bracket-tool-preset-16").click();
    await expect(page.getByTestId("bracket-tool-sheet-meta")).toContainText("16 entrants");

    // 32-team single-elim must trigger landscape print + zoom to fit without clipping right edge.
    await page.getByTestId("bracket-variant-single").click();
    await expect(page.getByTestId("bracket-tree-single")).toBeVisible();
    await page.getByTestId("bracket-tool-preset-32").click();
    await expect(page.getByTestId("bracket-tool-sheet-meta")).toContainText("32 entrants");
    await expect(page.locator('[data-print-landscape="true"]')).toBeAttached();
    await page.emulateMedia({ media: "print" });
    const printBox32 = await page.getByTestId("bracket-tree-single").boundingBox();
    expect(printBox32).not.toBeNull();
    expect(printBox32!.width).toBeLessThanOrEqual(980);
    await page.emulateMedia({ media: "screen" });
    await page.getByTestId("bracket-variant-double").click();
    await page.getByTestId("bracket-tool-preset-16").click();
    await expect(page.getByTestId("bracket-tool-sheet-meta")).toContainText("16 entrants");

    // Optional event title prints into the sheet header, Copy shows feedback, and Run live carries title + entrants to /start.
    await page.getByTestId("bracket-tool-title").fill("Southend Summer Cup");
    await expect(page.getByTestId("bracket-tool-sheet-title")).toHaveText("Southend Summer Cup");
    await expect(page.getByTestId("bracket-tool-sheet-meta")).toContainText("Double elimination");
    await page.getByTestId("bracket-tool-copy").click();
    await expect(page.getByTestId("bracket-tool-copy")).toHaveAttribute("data-copied", "true");

    const handoff = page.getByTestId("bracket-tool-handoff");
    await expect(handoff).toHaveAttribute("href", "/en/start?format=double_elim&entrants=16");
    await handoff.click();
    await expect(page).toHaveURL(/\/en\/start\?format=double_elim&entrants=16/);
    await expect(page.locator('input[maxlength="200"]')).toHaveValue("Southend Summer Cup");
    const savedHandoff = await page.evaluate(() => sessionStorage.getItem("seazn:tool-handoff:v1"));
    expect(savedHandoff).not.toBeNull();
    expect(JSON.parse(savedHandoff!).entrants).toHaveLength(16);

    await page.goto("/en/tools/bracket-generator");
    await page.getByTestId("tool-crumb-back").click();
    await expect(page).toHaveURL(/\/en\/tools$/);
  });

  test("Round-robin generator switches to Groups -> Knockout, rejects <4 without toggle desync, and hands off to /start", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/en/tools/round-robin-generator");
    await answerBanner(page);

    // Clicking Groups -> Knockout with only 2 teams errors cleanly and keeps League pressed.
    await page.getByTestId("rr-tool-entrants").fill("Team Alpha\nTeam Beta");
    await page.getByTestId("rr-variant-groups").click();
    await expect(page.getByTestId("rr-tool-error")).toBeVisible();
    await expect(page.getByTestId("rr-variant-league")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("rr-variant-groups")).toHaveAttribute("aria-pressed", "false");

    await page.getByTestId("rr-tool-preset-12").click();
    await expect(page.getByTestId("rr-tool-sheet-meta")).toContainText("12 entrants");
    await page.getByTestId("rr-variant-groups").click();
    await expect(page.getByTestId("rr-ko-preview")).toBeVisible();
    await expect(page.getByTestId("rr-tool-handoff")).toHaveAttribute("href", "/en/start?format=groups-knockout&entrants=12");

    // Clicking hero #try CTA ("Make a schedule") focuses the entrants textarea and flashes Step 1 controls.
    await page.locator('a[href="#try"]').click();
    await expect(page.getByTestId("rr-tool-entrants")).toBeFocused();
    await expect(page.locator('meta[name="keywords"]')).toHaveAttribute("content", /round robin schedule generator/i);

    // Print media must keep only the draw sheet and hide all marketing/nav chrome.
    await page.emulateMedia({ media: "print" });
    await expect(page.getByTestId("rr-group-A")).toBeVisible();
    for (const sel of [
      "header",
      "footer",
      '[data-section="road"]',
      '[data-section="ticket"]',
      '[data-section="club"]',
      '[data-section="questions"]',
      '[data-section="closing"]',
      ".mkt-tool-controls",
      ".mkt-cta-bar",
    ]) {
      await expect(page.locator(sel).first(), `${sel} hidden in print`).toBeHidden();
    }
    await page.emulateMedia({ media: "screen" });
  });

  test("Swiss pairing generator switches pairing mode and pairs Round 2 from sample Round 1 results", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/en/tools/swiss-pairing");
    await answerBanner(page);

    await page.getByTestId("swiss-pairing-adjacent").click();
    await page.getByTestId("swiss-round-2").click();
    await expect(page.getByTestId("swiss-tool-sheet-title")).toContainText("Round 2");
    await expect(page.getByTestId("swiss-board-1")).toBeVisible();
  });

  test("Americano generator switches to Mexicano, updates player presets, and links to signup", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/en/tools/americano-generator");
    await answerBanner(page);

    await expect(page.getByTestId("americano-round-7")).toBeVisible();
    await page.getByTestId("americano-tool-preset-12").click();
    await expect(page.getByTestId("americano-tool-sheet-meta")).toContainText("12 entrants");
    await page.getByTestId("americano-variant-mexicano").click();
    await expect(page.getByTestId("americano-mexicano-note")).toBeVisible();
    await expect(page.getByTestId("americano-round-2")).toBeVisible();
    await expect(page.getByTestId("americano-tool-handoff")).toHaveAttribute("href", "/en/login?tab=signup");
  });

  test("tap targets >= 44px on phone (320px) for interactive tool controls", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/en/tools/bracket-generator");
    await answerBanner(page);
    for (const tid of [
      "bracket-tool-title",
      "bracket-variant-single",
      "bracket-variant-double",
      "bracket-tool-generate",
      "bracket-tool-shuffle",
      "bracket-tool-print",
      "bracket-tool-copy",
      "bracket-tool-handoff",
    ]) {
      const box = await page.getByTestId(tid).boundingBox();
      expect(box, tid).not.toBeNull();
      expect(box!.height, `${tid} height >= 44`).toBeGreaterThanOrEqual(44);
    }
  });

  test.describe("no-script opening HTML", () => {
    test.use({ javaScriptEnabled: false });
    test("every tool page renders its full opening draw without JavaScript", async ({ page }) => {
      for (const [slug, testid] of [
        ["bracket-generator", "bracket-tree-single"],
        ["round-robin-generator", "rr-group-A"],
        ["swiss-pairing", "swiss-pairings-table"],
        ["americano-generator", "americano-rounds"],
      ] as const) {
        await page.goto(`/en/tools/${slug}`);
        await expect(page.getByTestId(testid)).toBeVisible();
      }
    });
  });
});
