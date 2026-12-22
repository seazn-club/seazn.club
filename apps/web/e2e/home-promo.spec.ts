// The home page promotion in a real browser: a superadmin switches it on from /admin/settings, a visitor sees the pill above the headline
// at the three sign-off widths and follows it to the pilot index, and it goes when staff switch it off.
//
// In the `serial` project (SERIAL_SPECS in playwright.config.ts): the promotion is one row for the whole database, so while it is on every
// other spec's home page has the pill too. The row is put back as it was after the test.
import { expect, test, type Page } from "@playwright/test";
import { livePilotSlugs } from "../src/lib/pilot";
import { dismissConsent, freshOrg, waitForHydration } from "./directory-kit";
import { expectNoHorizontalScroll, setOwnerStaffRoleSql, withDb } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });

const WIDTHS = [320, 768, 1280] as const;

let kept: { value: unknown } | undefined;
let staffOrg: string | null = null;
test.beforeAll(async () => {
  kept = await withDb(async (sql) => {
    const [row] = await sql<{ value: unknown }[]>`select value from platform_settings where key = 'home_promo'`;
    await sql`delete from platform_settings where key = 'home_promo'`;
    return row;
  });
});
test.afterAll(async () => {
  await withDb(async (sql) => {
    await sql`delete from platform_settings where key = 'home_promo'`;
    if (kept) await sql`insert into platform_settings (key, value) values ('home_promo', ${sql.json(kept.value as Parameters<typeof sql.json>[0])})`;
  });
  if (staffOrg) await setOwnerStaffRoleSql(staffOrg, null);
});

/** Sets the switch on the admin card and saves, and waits for the card to say what the home page does. */
async function savePromo(page: Page, on: boolean) {
  await page.goto("/admin/settings");
  const card = page.getByTestId("admin-home-promo");
  const save = card.getByRole("button", { name: "Save" });
  await waitForHydration(save);
  await card.getByLabel("Show the promotion").setChecked(on);
  await save.click();
  await expect(card.getByTestId("admin-home-promo-status")).toHaveText(on ? "Showing on the home page" : "Off: not showing");
}

test("staff switch the home page promotion on, a visitor follows it to the pilot pages, and staff switch it off", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { orgId } = await freshOrg(page, "home-promo");
  await dismissConsent(page);
  staffOrg = orgId;
  const card = page.getByTestId("admin-home-promo");
  await setOwnerStaffRoleSql(orgId, "support");
  await page.goto("/admin/settings");
  await expect(card.getByText("Superadmin only.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Save" })).toBeDisabled();
  await setOwnerStaffRoleSql(orgId, "superadmin");

  const visitor = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
  const pill = visitor.getByTestId("home-promo");
  await visitor.goto("/en");
  await dismissConsent(visitor);
  await expect(visitor.getByTestId("hero-event-link")).toBeVisible();
  await expect(pill, "nothing shows before staff switch it on").toHaveCount(0);

  // An end with only its month typed is refused, not saved as "no end".
  await page.goto("/admin/settings");
  await waitForHydration(card.getByRole("button", { name: "Save" }));
  await card.getByLabel("Ends (UTC), optional").focus();
  await page.keyboard.type("12");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByText("The end needs a full date and time")).toBeVisible();
  expect(await withDb((sql) => sql`select 1 from platform_settings where key = 'home_promo'`), "nothing was stored").toHaveLength(0);

  await savePromo(page, true);

  for (const lang of ["en", "fr"]) {
    for (const width of WIDTHS) {
      await visitor.setViewportSize({ width, height: 844 });
      await visitor.goto(`/${lang}`);
      await expect(pill, `${lang} ${width}px`).toBeVisible();
      await expect(pill).toHaveAttribute("href", `/${lang}/pilot`);
      const box = (await pill.boundingBox())!;
      expect(box.height, `${lang} ${width}px: the pill is a full tap target`).toBeGreaterThanOrEqual(44);
      const headline = (await visitor.locator("h1").boundingBox())!;
      expect(box.y + box.height, `${lang} ${width}px: the pill is above the headline`).toBeLessThanOrEqual(headline.y);
      await expectNoHorizontalScroll(visitor);
    }
  }

  await pill.click();
  await visitor.waitForURL("**/fr/pilot");
  for (const width of WIDTHS) {
    await visitor.setViewportSize({ width, height: 844 });
    for (const slug of livePilotSlugs()) {
      await expect(visitor.getByTestId(`pilot-sport-${slug}`), `${width}px`).toHaveAttribute("href", `/fr/pilot/${slug}`);
    }
    await expectNoHorizontalScroll(visitor);
  }

  await savePromo(page, false);
  await visitor.goto("/en");
  await expect(visitor.getByTestId("hero-event-link")).toBeVisible();
  await expect(pill).toHaveCount(0);
  await visitor.context().close();
});
