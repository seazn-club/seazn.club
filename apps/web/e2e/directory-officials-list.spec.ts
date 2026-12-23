// The Directory's Officials with more people than one page holds. An organiser of two full pages and more turns pages, searches, filters by
// role, by who is not invited and by who is free on a day, goes Back and reloads; ticks several to give them roles and to invite them; follows
// an official's next match to their own page; and a member without edit rights reads the same list.
//
// Expected places come from the seeded names, which are numbered in list order. Sport: not applicable, an official belongs to no sport.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { addYmdDays, zonedDateInput } from "../src/lib/zoned-datetime";
import { LIST_PER_PAGE } from "../src/lib/paged-list";
import { dateRangeInWords } from "../src/lib/venue-dates";
import { directoryPath, expectNoHorizontalScroll, failOnNativeDialog, withDb } from "./helpers";
import { dismissConsent, expectPressedToTheEdges, freshOrg, officialRow, openAddOfficial, openOfficial, waitForHydration } from "./directory-kit";
import { uiEn } from "./entrant-rename-kit";
import { seedOfficiatedLeague } from "./officials-kit";

test.use({ storageState: { cookies: [], origins: [] } });
test.setTimeout(180_000);

const PER = LIST_PER_PAGE[0];
/** Two full pages and ten more. */
const MANY = 2 * PER + 10;
const DAY = "2030-05-10";
/** Wider than its column in the table. */
const LONG_EMAIL = "wilhelmina.featherstonehaugh@resend.dev";
const nameAt = (n: number) => `Official ${String(n).padStart(3, "0")}`;
const run = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => nameAt(from + i));

const box = (page: Page) => page.getByRole("searchbox", { name: uiEn["officials.list.search"] });
const range = (page: Page) => page.getByTestId("list-range");
const count = (page: Page) => page.getByTestId("list-count");
const next = (page: Page) => page.getByTestId("list-pager").getByRole("link", { name: uiEn["persons.pager.next"] });
const bar = (page: Page) => page.getByTestId("officials-bulk");
const all = (page: Page) => page.getByTestId("tick-page");
const invite = (page: Page, n: number) => bar(page).getByRole("button", { name: uiEn["officials.bulk.invite"]!.replace("{count}", String(n)), exact: true });
const tick = (page: Page, name: string) => page.getByRole("checkbox", { name: uiEn["officials.list.tick"]!.replace("{name}", name), exact: true });
/** The seeded officials on screen, in order. */
const listed = (page: Page) => page.getByTestId("official-row").evaluateAll((rows) => rows.map((r) => r.textContent!.match(/Official \d{3}/)?.[0]));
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
      select ${orgId}, 'Official ' || lpad(n::text, 3, '0'), case when n % 20 = 0 then '["referee","judge"]'::jsonb else '["referee"]'::jsonb end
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

test("officials by page, by search and by filter, and Back, a reload and an old link all find the same place", async ({ page }) => {
  const { orgId, list } = await openOrg(page, "officials-list", MANY);
  await linkLogin(orgId, 1);
  const secondPage = `${PER + 1}–${2 * PER} of ${MANY}`;
  await page.goto(list);
  await waitForHydration(box(page));
  await expect(count(page)).toHaveText(`${MANY} officials`);
  expect(await listed(page)).toEqual(run(1, PER));
  await next(page).click();
  await expect(range(page)).toHaveText(secondPage);
  expect(await listed(page)).toEqual(run(PER + 1, 2 * PER));
  await page.reload();
  await expect(range(page)).toHaveText(secondPage);

  // A search starts at page 1 and is one step: Back is the page left.
  await waitForHydration(box(page));
  const last = nameAt(MANY).toLowerCase();
  await box(page).pressSequentially(last, { delay: 40 });
  await expect.poll(() => listed(page)).toEqual([nameAt(MANY)]);
  expect(inAddress(page)).toEqual({ q: last });
  await page.goBack();
  await expect(range(page)).toHaveText(secondPage);
  await expect(box(page)).toHaveValue("");

  // Each filter from page 2 goes to page 1, and they add up.
  await page.getByTestId("officials-role").selectOption("judge");
  await expect.poll(() => listed(page)).toEqual(run(1, MANY).filter((_, i) => (i + 1) % 20 === 0));
  expect(inAddress(page)).toEqual({ role: "judge" });
  await page.getByTestId("officials-role").selectOption("");
  await expect(count(page)).toHaveText(`${MANY} officials`);
  await page.getByTestId("officials-free").fill(DAY);
  await expect(count(page)).toHaveText(`${MANY - 5} officials`);
  expect((await listed(page))[0]).toBe(nameAt(6));
  await page.getByTestId("officials-free").fill("");
  await expect(count(page)).toHaveText(`${MANY} officials`);
  const notInvited = page.getByTestId("officials-not-invited");
  await expect(notInvited).toContainText(String(MANY - 1));
  await notInvited.click();
  await expect(count(page)).toHaveText(`${MANY - 1} officials`);
  await box(page).fill(nameAt(1));
  await expect(page.getByTestId("officials-none")).toContainText(`No officials match "${nameAt(1)}" with these filters`);
  await page.getByRole("link", { name: uiEn["persons.clearFilters"], exact: true }).click();
  await expect.poll(() => listed(page)).toEqual([nameAt(1)]);
  await expect(notInvited).toHaveAttribute("aria-pressed", "false");

  // A link kept from when there were more officials.
  await page.goto(`${list}?page=99`);
  await expect(range(page)).toHaveText(`${2 * PER + 1}–${MANY} of ${MANY}`);
});

test("officials with an open invite: an address shows them, a page at a time and with a search, and the filter comes off in the bar", async ({ page }) => {
  const { orgId, list } = await openOrg(page, "officials-open", MANY);
  const invited = PER + 2;
  await withDb((sql) => sql`
    with who as (select id, gen_random_uuid() as person, display_name from officials where org_id = ${orgId} and display_name <= ${nameAt(invited)}),
         p as (insert into persons (id, org_id, full_name, lane) select person, ${orgId}, display_name, 'official' from who returning id),
         c as (insert into person_claims (org_id, person_id, email, token_hash, expires_at)
               select ${orgId}, id, replace('delivered+ID@resend.dev', 'ID', id::text), 'open-' || id, now() + interval '7 days' from p returning person_id)
    update officials o set person_id = c.person_id from who join c on c.person_id = who.person where o.id = who.id`);
  const on = page.getByTestId("officials-invite-open");
  const none = page.getByTestId("officials-not-invited");
  await page.goto(`${list}?invited=open`);
  await waitForHydration(box(page));
  await expect(count(page)).toHaveText(`${invited} officials`);
  await expect(on).toHaveText(uiEn["officials.list.filter.inviteOpen"]!);
  await expect(none).toHaveAttribute("aria-pressed", "false");
  await next(page).click();
  await expect.poll(() => listed(page)).toEqual(run(PER + 1, invited));
  expect(inAddress(page)).toEqual({ invited: "open", page: "2" });
  await box(page).fill(nameAt(3));
  await expect.poll(() => listed(page)).toEqual([nameAt(3)]);
  expect(inAddress(page)).toEqual({ q: nameAt(3), invited: "open" });
  await box(page).fill("");
  await expect(count(page)).toHaveText(`${invited} officials`);

  // The two halves of the people without a login: never both at once.
  await none.click();
  await expect(count(page)).toHaveText(`${MANY - invited} officials`);
  await expect(on).toHaveCount(0);
  expect(inAddress(page)).toEqual({ invited: "no" });
  await page.goBack();
  await expect(count(page)).toHaveText(`${invited} officials`);

  await page.setViewportSize({ width: 320, height: 568 });
  await expectNoHorizontalScroll(page);
  expect((await on.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await on.click();
  await expect(count(page)).toHaveText(`${MANY} officials`);
  await expect(on).toHaveCount(0);
  await expect(none, "the keyboard's place in the bar").toBeFocused();
  expect(inAddress(page)).toEqual({});
});

test("a row says when they cannot come and what is next, and leads to the official's own page and back", async ({ page }) => {
  const { orgId, list } = await openOrg(page, "officials-next", 2);
  const soon = addYmdDays(zonedDateInput(new Date(), "UTC"), 3);
  await withDb((sql) => sql`
    insert into official_availability (org_id, official_id, date) select org_id, id, ${soon}::date from officials where org_id = ${orgId} and display_name = ${nameAt(1)}`);
  await withDb((sql) => sql`delete from official_availability where org_id = ${orgId} and official_id = (select id from officials where org_id = ${orgId} and display_name = ${nameAt(2)})`);
  const league = await seedOfficiatedLeague(page.request, orgId, nameAt(1));
  await page.goto(`${list}?role=referee`);
  const [one, two] = [officialRow(page, nameAt(1)), officialRow(page, nameAt(2))];
  // In the last days of December it is a day of the next year, and says so.
  const day = dateRangeInWords(soon, soon, zonedDateInput(new Date(), "UTC"), "en");
  await expect(one).toContainText(`Unavailable ${day}`);
  await expect(two).toContainText(uiEn["officials.list.notBlocked"]!);
  await expect(two).toContainText(uiEn["officials.list.next.none"]!);
  // What is next opens the page that has every match; so does the name.
  for (const name of [`${league.matches} matches · ${league.competition}`, nameAt(1)]) {
    const link = one.getByRole("link", { name, exact: true });
    await waitForHydration(link);
    await expectPressedToTheEdges(one.getByRole("link", { name: nameAt(1), exact: true }), "the name");
    await link.click();
    await expect(page.getByRole("heading", { level: 1, name: nameAt(1), exact: true })).toBeVisible();
    await expect(page.getByTestId("official-match")).toHaveCount(league.matches);
    await page.getByRole("link", { name: uiEn["directory.tab.officials"], exact: true }).click();
    await expect(page.getByTestId("officials-role")).toHaveValue("referee");
  }
});

test("several officials get roles at once: added, then replaced, with the ticks kept until the results change", async ({ page }) => {
  const { orgId, list } = await openOrg(page, "officials-roles", PER + 5);
  await page.goto(list);
  await waitForHydration(tick(page, nameAt(1)));
  await expect(bar(page)).toHaveCount(0);
  await tick(page, nameAt(1)).check();
  await tick(page, nameAt(PER)).check();
  await expect(bar(page)).toContainText("2 selected");

  const dialog = page.getByRole("dialog");
  const setRoles = bar(page).getByRole("button", { name: uiEn["officials.bulk.roles"], exact: true });
  const role = (name: string) => dialog.getByRole("group", { name: uiEn["officials.roles"] }).getByRole("button", { name, exact: true });
  const before = await rolesOf(orgId, PER);
  await setRoles.click();
  await expect(dialog).toContainText("Set roles for 2 officials");
  await expect(dialog.getByRole("radio", { name: new RegExp(uiEn["officials.bulk.roles.add"]!) })).toBeChecked();
  await role("scorer").click();
  await dialog.getByRole("button", { name: uiEn["officials.bulk.roles.add.save"], exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(bar(page)).toContainText("Roles saved for 2 officials.");
  await expect(officialRow(page, nameAt(1))).toContainText("scorer");
  expect([await rolesOf(orgId, 1), await rolesOf(orgId, PER), await rolesOf(orgId, 2)]).toEqual([["referee", "scorer"], [...before, "scorer"], ["referee"]]);
  await expect(tick(page, nameAt(PER)), "the same page of results").toBeChecked();

  // Replacing says what it takes away before it is saved, and takes it away.
  await setRoles.click();
  await dialog.getByRole("radio", { name: new RegExp(uiEn["officials.bulk.roles.replace"]!) }).check();
  await expect(dialog).toContainText(uiEn["officials.bulk.roles.replace.hint"]!);
  await role("umpire").click();
  await dialog.getByRole("button", { name: uiEn["officials.bulk.roles.replace.save"], exact: true }).click();
  await expect(officialRow(page, nameAt(PER))).toContainText("umpire");
  expect([await rolesOf(orgId, 1), await rolesOf(orgId, PER)]).toEqual([["umpire"], ["umpire"]]);

  // Another page: other results, no ticks, and none again on the way back.
  await next(page).click();
  await expect(range(page)).toHaveText(`${PER + 1}–${PER + 5} of ${PER + 5}`);
  await expect(tick(page, nameAt(PER + 1))).not.toBeChecked();
  await expect(bar(page)).toHaveCount(0);
  await page.goBack();
  await expect(tick(page, nameAt(1))).not.toBeChecked();

  // The whole page, and none of it.
  await all(page).check();
  await expect(bar(page)).toContainText(`${PER} selected`);
  await bar(page).getByRole("button", { name: uiEn["officials.bulk.clear"], exact: true }).click();
  await expect(all(page)).not.toBeChecked();
  await expect(bar(page)).toHaveCount(0);
});

test("several officials are invited at once, and the answer names who was not and why", async ({ page }) => {
  const { orgId, list } = await openOrg(page, "officials-invites", 4);
  await linkLogin(orgId, 2);
  await withDb((sql) => sql`
    update officials set email = replace('delivered+ID@resend.dev', 'ID', id::text) where org_id = ${orgId} and display_name in ${sql([1, 2, 4].map(nameAt))}`);
  await page.goto(`${list}?invited=no`);
  await waitForHydration(tick(page, nameAt(1)));
  await expect(count(page), "one has a login").toHaveText("3 officials");
  await page.goto(list);
  await waitForHydration(all(page));
  await all(page).check();
  await invite(page, 4).click();

  // This server has no key for the mail provider, so no email leaves it: the two who could be invited are named as such, and nothing is left
  // of their invites: their rows offer it again.
  const result = page.getByTestId("officials-invited");
  await expect(result).toContainText(uiEn["officials.bulk.invited.nobody"]!, { timeout: 30_000 });
  const section = (key: string) => result.locator("section").filter({ hasText: uiEn[key] });
  await expect(section("officials.bulk.invited.failed")).toContainText(`${nameAt(1)}, ${nameAt(4)}`);
  await expect(section("officials.bulk.invited.no_email")).toContainText(nameAt(3));
  await expect(section("officials.bulk.invited.linked")).toContainText(nameAt(2));
  await page.getByRole("dialog").getByRole("button", { name: uiEn["officials.done"], exact: true }).click();
  for (const n of [1, 4]) await expect(officialRow(page, nameAt(n)).getByRole("button", { name: uiEn["officials.invite"], exact: true })).toBeVisible();
  const mails = await withDb((sql) => sql<{ n: number }[]>`
    select count(*)::int as n from email_outbox where kind = 'official_invite' and org_id = ${orgId}`);
  expect(mails[0]!.n, "one email each for the two").toBe(2);

  // What the answer told them to do: Invite on the row, with the saved email in it, and a link to copy when that fails too.
  await officialRow(page, nameAt(1)).getByRole("button", { name: uiEn["officials.invite"], exact: true }).click();
  const single = page.getByRole("dialog").filter({ has: page.getByTestId("official-invite") });
  await expect(single.getByLabel(uiEn["officials.inviteEmail"]!, { exact: true })).toHaveValue(/@resend\.dev$/);
  await single.getByRole("button", { name: uiEn["officials.inviteSend"], exact: true }).click();
  await expect(single.getByText(/\/claim\/pc_/)).toBeVisible({ timeout: 20_000 });
  await single.getByRole("button", { name: uiEn["officials.done"], exact: true }).click();
  await expect(single).toHaveCount(0);
  await expect(officialRow(page, nameAt(1)).getByRole("link", { name: nameAt(1), exact: true }), "the keyboard is on the name").toBeFocused();
});

test("a member without edit rights reads the list and changes nothing", async ({ page }) => {
  const { orgId, list } = await openOrg(page, "officials-viewer", 3);
  await withDb((sql) => sql`update officials set email = 'private@x.test' where org_id = ${orgId}`);
  await linkLogin(orgId, 2);
  await page.goto(list);
  await expect(page.getByTestId("official-row").getByRole("button", { name: uiEn["officials.invite"], exact: true }), "an editor can invite the two without a login").toHaveCount(2);
  await expect(page.getByTestId("official-row").getByText("private@x.test", { exact: true }), "an editor reads every email, linked or not").toHaveCount(3);
  await withDb((sql) => sql`update org_members set role = 'viewer' where org_id = ${orgId}`);
  await page.reload();
  await expect(count(page)).toHaveText("3 officials");
  expect(await listed(page)).toEqual(run(1, 3));
  expect(await page.content(), "a viewer's has not, anywhere").not.toContain("private@x.test");
  await expect(page.locator("main").getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByTestId("official-add")).toHaveCount(0);
  await expect(page.getByTestId("official-row").getByRole("button")).toHaveCount(0);
});

test("the list holds at three widths, with 44px to press on a phone, and the bar is where it should be", async ({ page }) => {
  const { orgId, list } = await openOrg(page, "officials-widths", PER + 1);
  await seedOfficiatedLeague(page.request, orgId, nameAt(PER));
  await withDb((sql) => sql`
    update officials set display_name = ${`${nameAt(PER)} Wilhelmina Featherstonehaugh-Cholmondeley`}, max_per_day = 2, email = ${LONG_EMAIL},
      role_keys = '["referee","chair_umpire","technical_officer"]' where org_id = ${orgId} and display_name = ${nameAt(PER)}`);
  // Next year, so the chip carries the year: the longest it gets.
  await withDb((sql) => sql`
    insert into official_availability (org_id, official_id, date)
    select org_id, id, ${`${new Date().getFullYear() + 1}-06-15`}::date from officials where org_id = ${orgId} and display_name = ${nameAt(6)}`);
  let targets = 0;
  // 700: still the phone's list, and wider than the first breakpoint.
  for (const width of [320, 700, 768, 1280]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
    await page.goto(list);
    await waitForHydration(tick(page, nameAt(1)));
    await expect(page.getByTestId("official-row")).toHaveCount(PER);
    await tick(page, nameAt(1)).check();
    await expectNoHorizontalScroll(page);
    const place = async (what: "officials-bulk" | "official-row" | "list-pager") => (await page.getByTestId(what).first().boundingBox())!;
    if (width >= 768) {
      const [above, first] = [await place("officials-bulk"), await place("official-row")];
      expect(above.y + above.height, `${width}: above the table`).toBeLessThanOrEqual(first.y);
      // The longest name breaks between its parts and never inside one; the email is one line, and whole where a mouse asks for it.
      const longest = page.getByTestId("official-row").last();
      const email = longest.getByText(LONG_EMAIL, { exact: true });
      const parts = await longest.getByRole("link", { name: "Featherstonehaugh" }).evaluate((link) => {
        const text = document.createTreeWalker(link, NodeFilter.SHOW_TEXT).nextNode() as Text;
        return [...text.data.matchAll(/[^\s-]+/g)].map(({ 0: word, index }) => {
          const at = document.createRange();
          at.setStart(text, index);
          at.setEnd(text, index + word.length);
          return `${word}: ${new Set([...at.getClientRects()].map((r) => r.top)).size}`;
        });
      });
      expect(parts, `${width}: lines each part of the name is on`).toEqual(["Official: 1", `${nameAt(PER).slice(-3)}: 1`, "Wilhelmina: 1", "Featherstonehaugh: 1", "Cholmondeley: 1"]);
      expect((await email.boundingBox())!.height, `${width}: the email is one line`).toBeLessThan(20);
      await expect(longest.getByTitle(LONG_EMAIL, { exact: true })).toBeVisible();
      if (width === 768) {
        const day = officialRow(page, nameAt(6)).getByText(uiEn["officials.list.blocked"]!.replace(" {day}", ""));
        const [height, corner] = await day.evaluate((el) => [el.getBoundingClientRect().height, parseFloat(getComputedStyle(el).borderTopLeftRadius)]);
        expect(height, "premise: more than one line of words").toBeGreaterThan(30);
        expect(corner, "its corners do not reach the words").toBeLessThan(height! / 3);
      }
      continue;
    }
    // A phone: in reach from the top of the list, and below its last row at the end.
    await expect(bar(page)).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(bar(page)).toBeInViewport({ ratio: 1 });
    const [under, pager] = [await place("officials-bulk"), await place("list-pager")];
    expect(under.y, "the bar starts below the list").toBeGreaterThanOrEqual(pager.y + pager.height);

    const pressed = await page.locator("main").locator('[data-testid=list-header] button:visible, form button:visible, form input:visible, select:visible, table button:visible, table a:visible, table label:visible, [data-testid=officials-bulk] button:visible').all();
    const bigEnough = async (el: Locator) => {
      const size = (await el.boundingBox())!;
      expect(Math.min(size.width, size.height), `${width}: ${await el.evaluate((e) => e.outerHTML.slice(0, 160))}`).toBeGreaterThanOrEqual(44);
      targets++;
    };
    for (const el of pressed) await bigEnough(el);

    // The last row's menu opens over the bar, not under it.
    const row = page.getByTestId("official-row").last();
    await row.getByTestId("official-menu-toggle").click();
    const item = row.getByTestId("official-menu-item-delete");
    await item.scrollIntoViewIfNeeded();
    expect(await item.evaluate((el) => {
      const at = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2));
    })).toBe(true);
    await page.keyboard.press("Escape");

    // The role chips, in all three dialogs that have them.
    const chips = page.getByRole("dialog").getByRole("group", { name: uiEn["officials.roles"] }).getByRole("button");
    const close = () => page.getByRole("dialog").getByRole("button", { name: uiEn["officials.cancel"], exact: true }).click();
    for (const open of [
      () => bar(page).getByRole("button", { name: uiEn["officials.bulk.roles"], exact: true }).click(),
      () => openOfficial(page, nameAt(1), "roles"),
      () => openAddOfficial(page),
    ]) {
      await open();
      await expect(chips.first()).toBeVisible();
      for (const chip of await chips.all()) await bigEnough(chip);
      await close();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  }
  expect(targets).toBeGreaterThan(4 * PER);
});
