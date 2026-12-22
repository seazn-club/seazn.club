// The Directory's Officials with more people than one page holds. An organiser of 60 officials turns pages, searches, filters by role, by who
// is not invited and by who is free on a day, goes Back and reloads; ticks several to give them roles and to invite them; and a member without
// edit rights reads the same list.
//
// Expected places come from the seeded names, which are numbered in list order. Sport: not applicable, an official belongs to no sport.
import { expect, test, type Page } from "@playwright/test";
import { directoryPath, expectNoHorizontalScroll, failOnNativeDialog, withDb } from "./helpers";
import { dismissConsent, freshOrg, officialRow, openOfficial, waitForHydration } from "./directory-kit";
import { uiEn } from "./entrant-rename-kit";

test.use({ storageState: { cookies: [], origins: [] } });
test.setTimeout(180_000);

const DAY = "2030-05-10";
const nameAt = (n: number) => `Official ${String(n).padStart(2, "0")}`;
const run = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => nameAt(from + i));

const box = (page: Page) => page.getByRole("searchbox", { name: uiEn["officials.list.search"] });
const range = (page: Page) => page.getByTestId("list-range");
const count = (page: Page) => page.getByTestId("officials-count");
const next = (page: Page) => page.getByTestId("list-pager").getByRole("link", { name: uiEn["persons.pager.next"] });
const bar = (page: Page) => page.getByTestId("officials-bulk");
const tick = (page: Page, name: string) => page.getByRole("checkbox", { name: uiEn["officials.list.tick"]!.replace("{name}", name), exact: true });
/** The seeded officials on screen, in order. */
const listed = (page: Page) => page.getByTestId("official-row").evaluateAll((rows) => rows.map((r) => r.textContent!.match(/Official \d{2}/)?.[0]));
const inAddress = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams);
const rolesOf = async (orgId: string, n: number) =>
  (await withDb((sql) => sql<{ role_keys: string[] }[]>`select role_keys from officials where org_id = ${orgId} and display_name = ${nameAt(n)}`))[0]!.role_keys;

/** An organisation of its own with `officials` officials, all referees. Every twentieth judges as well, and the first five cannot come on DAY. */
async function openOrg(page: Page, label: string, officials: number): Promise<{ orgId: string; list: string }> {
  failOnNativeDialog(page);
  const { orgId } = await freshOrg(page, label);
  await withDb(async (sql) => {
    await sql`
      insert into officials (org_id, display_name, role_keys)
      select ${orgId}, 'Official ' || lpad(n::text, 2, '0'), case when n % 20 = 0 then '["referee","judge"]'::jsonb else '["referee"]'::jsonb end
        from generate_series(1, ${officials}) n`;
    await sql`
      insert into official_availability (org_id, official_id, date)
      select org_id, id, ${DAY}::date from officials where org_id = ${orgId} and display_name <= ${nameAt(5)}`;
  });
  await dismissConsent(page);
  return { orgId, list: await directoryPath(page, "officials") };
}

/** The official's person has a login, as after an accepted invite. */
const linkLogin = (orgId: string, n: number) =>
  withDb((sql) => sql`
    with p as (insert into persons (org_id, full_name, lane, user_id)
      select ${orgId}, ${nameAt(n)}, 'official', user_id from org_members where org_id = ${orgId} limit 1 returning id)
    update officials o set person_id = p.id from p where o.org_id = ${orgId} and o.display_name = ${nameAt(n)}`);

test("60 officials by page, by search and by filter, and Back, a reload and an old link all find the same place", async ({ page }) => {
  const { orgId, list } = await openOrg(page, "officials-list", 60);
  await linkLogin(orgId, 1);
  await page.goto(list);
  await waitForHydration(box(page));
  await expect(count(page)).toHaveText("60 officials");
  expect(await listed(page)).toEqual(run(1, 25));
  await next(page).click();
  await expect(range(page)).toHaveText("26–50 of 60");
  expect(await listed(page)).toEqual(run(26, 50));
  await page.reload();
  await expect(range(page)).toHaveText("26–50 of 60");

  // A search starts at page 1 and is one step: Back is the page left.
  await waitForHydration(box(page));
  await box(page).pressSequentially("official 6", { delay: 40 });
  await expect.poll(() => listed(page)).toEqual([nameAt(60)]);
  expect(inAddress(page)).toEqual({ q: "official 6" });
  await page.goBack();
  await expect(range(page)).toHaveText("26–50 of 60");
  await expect(box(page)).toHaveValue("");

  // Each filter from page 2 goes to page 1, and they add up.
  await page.getByTestId("officials-role").selectOption("judge");
  await expect.poll(() => listed(page)).toEqual([20, 40, 60].map(nameAt));
  expect(inAddress(page)).toEqual({ role: "judge" });
  await page.getByTestId("officials-role").selectOption("");
  await expect(count(page)).toHaveText("60 officials");
  await page.getByTestId("officials-free").fill(DAY);
  await expect(count(page)).toHaveText("55 officials");
  expect((await listed(page))[0]).toBe(nameAt(6));
  await page.getByTestId("officials-free").fill("");
  await expect(count(page)).toHaveText("60 officials");
  const notInvited = page.getByRole("button", { name: uiEn["officials.list.filter.notInvited"], exact: true });
  await notInvited.click();
  await expect(count(page)).toHaveText("59 officials");
  await box(page).fill("official 01");
  await expect(page.getByTestId("officials-none")).toContainText('No officials match "official 01" with these filters');
  await page.getByRole("link", { name: uiEn["persons.clearFilters"], exact: true }).click();
  await expect.poll(() => listed(page)).toEqual([nameAt(1)]);
  await expect(notInvited).toHaveAttribute("aria-pressed", "false");

  // A link kept from when there were more officials.
  await page.goto(`${list}?page=99`);
  await expect(range(page)).toHaveText("51–60 of 60");
});

test("several officials get roles at once: added, then replaced, with the ticks kept until the results change", async ({ page }) => {
  const { orgId, list } = await openOrg(page, "officials-roles", 30);
  await page.goto(list);
  await waitForHydration(tick(page, nameAt(1)));
  await expect(bar(page)).toHaveCount(0);
  await tick(page, nameAt(1)).check();
  await tick(page, nameAt(20)).check();
  await expect(bar(page)).toContainText("2 selected");

  const dialog = page.getByRole("dialog");
  const setRoles = bar(page).getByRole("button", { name: uiEn["officials.bulk.roles"], exact: true });
  const role = (name: string) => dialog.getByRole("group", { name: uiEn["officials.roles"] }).getByRole("button", { name, exact: true });
  await setRoles.click();
  await expect(dialog).toContainText("Set roles for 2 officials");
  await expect(dialog.getByRole("radio", { name: new RegExp(uiEn["officials.bulk.roles.add"]!) })).toBeChecked();
  await role("scorer").click();
  await dialog.getByRole("button", { name: uiEn["officials.bulk.roles.add.save"], exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(bar(page)).toContainText("Roles saved for 2 officials.");
  await expect(officialRow(page, nameAt(1))).toContainText("scorer");
  expect([await rolesOf(orgId, 1), await rolesOf(orgId, 20), await rolesOf(orgId, 2)]).toEqual([["referee", "scorer"], ["referee", "judge", "scorer"], ["referee"]]);
  await expect(tick(page, nameAt(20)), "the same page of results").toBeChecked();

  // Replacing says what it takes away before it is saved, and takes it away.
  await setRoles.click();
  await dialog.getByRole("radio", { name: new RegExp(uiEn["officials.bulk.roles.replace"]!) }).check();
  await expect(dialog).toContainText(uiEn["officials.bulk.roles.replace.hint"]!);
  await role("umpire").click();
  await dialog.getByRole("button", { name: uiEn["officials.bulk.roles.replace.save"], exact: true }).click();
  await expect(officialRow(page, nameAt(20))).toContainText("umpire");
  expect([await rolesOf(orgId, 1), await rolesOf(orgId, 20)]).toEqual([["umpire"], ["umpire"]]);

  // Another page: other results, no ticks, and none again on the way back.
  await next(page).click();
  await expect(range(page)).toHaveText("26–30 of 30");
  await expect(tick(page, nameAt(26))).not.toBeChecked();
  await expect(bar(page)).toHaveCount(0);
  await page.goBack();
  await expect(tick(page, nameAt(1))).not.toBeChecked();

  // The whole page, and none of it.
  const all = page.getByRole("checkbox", { name: uiEn["officials.list.tickPage"], exact: true });
  await all.check();
  await expect(bar(page)).toContainText("25 selected");
  await bar(page).getByRole("button", { name: uiEn["officials.bulk.clear"], exact: true }).click();
  await expect(all).not.toBeChecked();
  await expect(bar(page)).toHaveCount(0);
});

test("several officials are invited at once, and the answer names who was not and why", async ({ page }) => {
  const { orgId, list } = await openOrg(page, "officials-invites", 4);
  await linkLogin(orgId, 2);
  await withDb((sql) => sql`
    update officials set email = 'delivered+' || id || '@resend.dev' where org_id = ${orgId} and display_name in ${sql([1, 2, 4].map(nameAt))}`);
  await page.goto(`${list}?invited=no`);
  await waitForHydration(tick(page, nameAt(1)));
  await expect(count(page), "one has a login").toHaveText("3 officials");
  await page.goto(list);
  const all = page.getByRole("checkbox", { name: uiEn["officials.list.tickPage"], exact: true });
  await waitForHydration(all);
  await all.check();
  await bar(page).getByRole("button", { name: uiEn["officials.invite"], exact: true }).click();

  // This server has no key for the mail provider, so no email leaves it: the two who could be invited are named as such, and their rows hold
  // the invite whose link can be copied.
  const result = page.getByTestId("officials-invited");
  await expect(result).toContainText(uiEn["officials.bulk.invited.nobody"]!, { timeout: 30_000 });
  const section = (key: string) => result.locator("section").filter({ hasText: uiEn[key] });
  await expect(section("officials.bulk.invited.failed")).toContainText(`${nameAt(1)}, ${nameAt(4)}`);
  await expect(section("officials.bulk.invited.no_email")).toContainText(nameAt(3));
  await expect(section("officials.bulk.invited.linked")).toContainText(nameAt(2));
  await page.getByRole("dialog").getByRole("button", { name: uiEn["officials.done"], exact: true }).click();
  await expect(officialRow(page, nameAt(1))).toContainText(uiEn["officials.invited"]!);
  const mails = await withDb((sql) => sql<{ n: number }[]>`
    select count(*)::int as n from email_outbox where kind = 'official_invite' and org_id = ${orgId}`);
  expect(mails[0]!.n, "one email each for the two").toBe(2);

  // Their row still has the single invite.
  await openOfficial(officialRow(page, nameAt(1)));
  await officialRow(page, nameAt(1)).getByRole("button", { name: uiEn["officials.invite"], exact: true }).click();
  await expect(officialRow(page, nameAt(1)).getByLabel(uiEn["officials.inviteEmail"]!, { exact: true })).toHaveValue(/@resend\.dev$/);
});

test("a member without edit rights reads the list and changes nothing", async ({ page }) => {
  const { orgId, list } = await openOrg(page, "officials-viewer", 3);
  await withDb((sql) => sql`update officials set email = 'private@x.test' where org_id = ${orgId}`);
  await page.goto(list);
  await expect(page.getByText("private@x.test"), "an editor sees the emails").toHaveCount(3);
  await withDb((sql) => sql`update org_members set role = 'viewer' where org_id = ${orgId}`);
  await page.reload();
  await expect(count(page)).toHaveText("3 officials");
  expect(await listed(page)).toEqual(run(1, 3));
  await expect(page.getByText("private@x.test")).toHaveCount(0);
  expect(await page.content(), "nor in what the page was sent").not.toContain("private@x.test");
  await expect(page.locator("main").getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: uiEn["officials.list.new"], exact: true })).toHaveCount(0);
  await expect(page.getByTestId("official-row").getByRole("button")).toHaveCount(0);
});

test("the list holds at three widths, with 44px to press on a phone, and the bar never covers the last row", async ({ page }) => {
  const { orgId, list } = await openOrg(page, "officials-widths", 26);
  await withDb((sql) => sql`
    update officials set display_name = 'Official 25 Wilhelmina Featherstonehaugh-Cholmondeley', max_per_day = 2, email = 'wilhelmina.featherstonehaugh@resend.dev',
      role_keys = '["referee","chair_umpire","technical_officer"]' where org_id = ${orgId} and display_name = ${nameAt(25)}`);
  let targets = 0;
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
    await page.goto(list);
    await waitForHydration(tick(page, nameAt(1)));
    await expect(page.getByTestId("official-row")).toHaveCount(25);
    await tick(page, nameAt(1)).check();
    await openOfficial(officialRow(page, nameAt(1)));
    await officialRow(page, nameAt(1)).getByRole("button", { name: uiEn["officials.editRoles"], exact: true }).click();
    await expectNoHorizontalScroll(page);

    // In reach from the top of the list, and below its last row at the end.
    await expect(bar(page)).toBeInViewport({ ratio: 1 });
    const pager = page.getByTestId("list-pager");
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(bar(page)).toBeInViewport({ ratio: 1 });
    const [under, above] = [(await bar(page).boundingBox())!, (await pager.boundingBox())!];
    expect(under.y, `${width}: the bar starts below the list`).toBeGreaterThanOrEqual(above.y + above.height);

    if (width === 320) {
      const pressed = await page.locator("main").locator("form button:visible, form input:visible, select:visible, table button:visible, [data-testid=officials-bulk] button:visible, table label:visible").all();
      for (const el of pressed) {
        const size = (await el.boundingBox())!;
        expect(size.height, await el.evaluate((e) => e.outerHTML.slice(0, 160))).toBeGreaterThanOrEqual(44);
        targets++;
      }
    }
  }
  expect(targets).toBeGreaterThan(50);
});
