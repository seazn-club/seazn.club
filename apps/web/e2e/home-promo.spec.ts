// The home page promotion in a real browser: a superadmin switches it on from /admin/settings, a visitor sees the pill above the headline
// on a phone and a desktop and follows it to the pilot index, and it goes when it is switched off.
//
// In the `serial` project (SERIAL_SPECS in playwright.config.ts): the promotion is one row for the whole database, so while it is on every
// other spec's home page has the pill too. The row is put back as it was after the test.
import { expect, test, type Page } from "@playwright/test";
import { dismissConsent, freshOrg, waitForHydration } from "./directory-kit";
import { expectNoHorizontalScroll, setOwnerStaffRoleSql, withDb } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });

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

test("a superadmin switches the home page promotion on, a visitor follows it to the pilot pages, and it is switched off", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { orgId } = await freshOrg(page, "home-promo");
  await dismissConsent(page);
  staffOrg = orgId;
  await setOwnerStaffRoleSql(orgId, "superadmin");

  const visitor = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
  const pill = visitor.getByTestId("home-promo");
  await visitor.goto("/en");
  await dismissConsent(visitor);
  await expect(visitor.getByTestId("hero-event-link")).toBeVisible();
  await expect(pill, "nothing shows before it is switched on").toHaveCount(0);

  await savePromo(page, true);
  for (const width of [320, 1280]) {
    await visitor.setViewportSize({ width, height: 844 });
    await visitor.goto("/en");
    await expect(pill, `${width}px`).toBeVisible();
    expect((await pill.boundingBox())!.height, `${width}px: a full tap target`).toBeGreaterThanOrEqual(44);
    await expectNoHorizontalScroll(visitor);
  }
  await pill.click();
  await visitor.waitForURL("**/en/pilot");

  await savePromo(page, false);
  await visitor.goto("/en");
  await expect(visitor.getByTestId("hero-event-link")).toBeVisible();
  await expect(pill).toHaveCount(0);
  await visitor.context().close();
});
