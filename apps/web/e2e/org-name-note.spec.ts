// The organisation's name, asked after first login (org-name banner, spec docs/superpowers/specs/2026-12-21-org-name-banner-design.md).
// A brand-new organiser signs in and the app provisions "My organization" for them (`ensureActiveOrg`): a name they never chose, which
// players would see on the public pages. The organisation home asks, above the time zone note and in its style:
//
//   Save name        renames through the one organisation PATCH; the slug changes, so the browser lands on the NEW address, the old
//                    one redirects, and the banner is gone for good.
//   Keep this name   the name stays, and the banner is gone for good too (remembered server-side, so a reload does not bring it back).
//
// Each test signs in its OWN fresh organiser (a blank storage state): the shared e2e organisations keep their name in auth.setup.ts.
// Pictures of the banner, only when asked for (ONB_SHOTS_DIR): both banners together, and the name banner alone, at 1280, 768 and 320.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Browser, type Page } from "@playwright/test";
import { activeOrg, apiJson, expectNoHorizontalScroll, loginUi } from "./helpers";
import { dismissConsent, stamp } from "./directory-kit";

const SHOTS_DIR = process.env.ONB_SHOTS_DIR ?? "";
const WIDTHS = [1280, 768, 320] as const;

/** A fresh organiser, signed in through a magic link with nothing else: the sign-in provisions their organisation. */
async function freshOrganiser(browser: Browser, label: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await loginUi(page, `delivered+e2e-orgname-${label}-${stamp()}@resend.dev`);
  await dismissConsent(page);
  // A new organiser meets the welcome tour on the landing page; it is not what this spec is about (auth.setup.ts does the same).
  await page.request.post("/api/tour", { data: {} });
  return { page, close: () => context.close() };
}

/** The page never scrolls sideways at any of the three widths, and is pictured at each when asked for. */
async function fitsAndShot(page: Page, name: string): Promise<void> {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByTestId("org-name-note")).toBeVisible();
    await expectNoHorizontalScroll(page);
    if (SHOTS_DIR !== "") {
      mkdirSync(SHOTS_DIR, { recursive: true });
      await page.screenshot({ path: join(SHOTS_DIR, `${name}-${width}.png`), fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

test.describe("the organisation's name, asked after first login", () => {
  test("a fresh organisation named by the app is asked, saves a name, lands on the new address, and is not asked again", async ({ browser }) => {
    test.setTimeout(120_000);
    const { page, close } = await freshOrganiser(browser, "save");
    try {
      await page.goto("/dashboard");
      const before = await activeOrg(page);
      expect(before.name, "premise: the sign-in provisioned the app's own name").toBe("My organization");
      await expect(page).toHaveURL(new RegExp(`/o/${before.slug}$`));

      const note = page.getByTestId("org-name-note");
      await expect(note).toBeVisible({ timeout: 30_000 });
      await expect(note.getByRole("heading", { level: 2 })).toHaveText("Your organisation is called “My organization”");
      await expect(note).toContainText("Players see this name on your public pages.");
      // Both banners at once (a fresh organisation has no time zone either): the name first, then the time zone, and neither pushes
      // the page sideways at any width.
      const zone = page.getByTestId("time-zone-note");
      await expect(zone).toBeVisible();
      expect((await note.boundingBox())!.y, "the name banner sits above the time zone note").toBeLessThan((await zone.boundingBox())!.y);
      await fitsAndShot(page, "both-banners");

      const field = note.getByLabel("Organisation name");
      const save = note.getByRole("button", { name: "Save name" });
      await expect(field).toHaveValue("My organization");
      await expect(save, "the unchanged name cannot be saved").toBeDisabled();
      await field.fill("   ");
      await expect(save, "nor an empty one").toBeDisabled();

      const name = `Riverside Badminton ${stamp()}`;
      await field.fill(name);
      await expect(save).toBeEnabled();
      await save.click();

      // The slug follows the name, and the browser follows the slug: the new address, the new name, no banner.
      await expect.poll(async () => (await activeOrg(page)).name, { message: "the name is stored", timeout: 15_000 }).toBe(name);
      const after = await activeOrg(page);
      expect(after.slug, "a rename moves the slug").not.toBe(before.slug);
      await expect(page).toHaveURL(new RegExp(`/o/${after.slug}$`), { timeout: 15_000 });
      await expect(page.getByRole("heading", { level: 1, name: "Competitions" })).toBeVisible();
      await expect(note, "answered: the banner is gone").toHaveCount(0);
      await expect(page.locator('[data-tour="org-chip"]'), "the top bar names the organisation as it is now").toContainText(name);
      await expect(zone, "only the name was answered: the time zone note still asks").toBeVisible();

      // For good: the old address redirects to the new one, and the banner stays gone after a reload.
      await page.goto(`/o/${before.slug}`);
      await expect(page).toHaveURL(new RegExp(`/o/${after.slug}$`));
      await page.reload();
      await expect(page.getByRole("heading", { level: 1, name: "Competitions" })).toBeVisible();
      await expect(note).toHaveCount(0);
    } finally {
      await close();
    }
  });

  test("Keep this name keeps the app's name and the banner is gone for good", async ({ browser }) => {
    test.setTimeout(120_000);
    const { page, close } = await freshOrganiser(browser, "keep");
    try {
      await page.goto("/dashboard");
      const org = await activeOrg(page);
      // The time zone answered first, so this is the name banner on its own.
      const zoned = await apiJson(page.request, `/api/orgs/${org.id}`, "PATCH", { timezone: "Europe/Amsterdam" });
      expect(zoned.status, "premise: the zone is set").toBe(200);
      await page.reload();

      const note = page.getByTestId("org-name-note");
      await expect(note).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId("time-zone-note")).toHaveCount(0);
      await fitsAndShot(page, "name-banner");

      await note.getByRole("button", { name: "Keep this name" }).click();
      await expect(note, "kept: the banner is gone").toHaveCount(0, { timeout: 15_000 });
      await expect(page).toHaveURL(new RegExp(`/o/${org.slug}$`));

      // Remembered by the server, not the page: a reload does not bring it back, and the name is the one it was.
      await page.reload();
      await expect(page.getByRole("heading", { level: 1, name: "Competitions" })).toBeVisible();
      await expect(note).toHaveCount(0);
      expect((await activeOrg(page)).name).toBe("My organization");
    } finally {
      await close();
    }
  });
});
