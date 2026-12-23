// An official's own page in the Directory. An organiser finds an official in the list, opens them, reads what they still have to do in two
// competitions, gives them a daily limit, blocks a day that has matches and is warned, corrects their name before and after inviting them,
// unlinks the login they then have, looks for a second record of theirs, and deletes them.
// Then who may see it: a member without edit rights reads it with nothing to press, and another organisation's official is not found.
//
// Expected values come from what each test seeded. Sport: the generic score sport, a match is a duty whatever is played.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { addYmdDays, zonedDateInput } from "../src/lib/zoned-datetime";
import { directoryPath, expectNoHorizontalScroll, failOnNativeDialog, withDb } from "./helpers";
import { dismissConsent, freshOrg, stamp, waitForHydration } from "./directory-kit";
import { uiEn } from "./entrant-rename-kit";
import { seedOfficiatedLeague } from "./officials-kit";

test.use({ storageState: { cookies: [], origins: [] } });
test.setTimeout(180_000);

const TZ = "Asia/Tokyo";
const ANA = "Ana Ruiz";
/** Forty-three characters. */
const LONG = "Wilhelmina Featherstonehaugh-Cholmondeley J";
/** A day of the organisation's, `n` from today, and how the page writes one. */
const dayAt = (n: number) => addYmdDays(zonedDateInput(new Date(), TZ), n);
const inWords = (day: string) => {
  const year = day.slice(0, 4) === dayAt(0).slice(0, 4) ? {} : { year: "numeric" as const };
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", ...year }).format(new Date(`${day}T00:00:00Z`));
};
/** The same, for a comma the browser puts after the weekday and this process does not, or the other way round. */
const sayingDay = (day: string, words = "{day}") => new RegExp(words.replace("{day}", inWords(day).replace(/^(\w+),? /, "$1,? ")));
const plural = (key: string, count: number) => uiEn[`${key}.${count === 1 ? "one" : "other"}`]!.replace("{count}", String(count));

const section = (page: Page, key: string) => page.getByRole("region", { name: uiEn[key], exact: true });
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const button = (scope: Page | Locator, key: string) => scope.getByRole("button", { name: uiEn[key], exact: true });
const facts = (page: Page) => page.getByTestId("official-facts");
const clash = (page: Page) => page.getByTestId("official-clash");
const matches = (page: Page) => page.getByTestId("official-match").getByRole("link");
/** Answers a confirmation, whose two buttons are for a finger. */
async function agree(page: Page, key: string) {
  const asked = page.getByRole("alertdialog");
  await expect(button(asked, key)).toBeVisible();
  const heights = await asked.getByRole("button").evaluateAll((all) => all.map((b) => b.getBoundingClientRect().height));
  expect([heights.length, Math.min(...heights) >= 44], `${key}: ${heights}`).toEqual([2, true]);
  await button(asked, key).click();
}

/** An organisation in Tokyo with these officials, all referees. */
async function openOrg(page: Page, label: string, names: string[]): Promise<{ orgId: string; ids: string[]; list: string }> {
  failOnNativeDialog(page);
  const { orgId } = await freshOrg(page, label);
  await dismissConsent(page);
  const ids = await withDb(async (sql) => {
    await sql`update organizations set timezone = ${TZ} where id = ${orgId}`;
    const rows = await sql<{ id: string; display_name: string }[]>`
      insert into officials (org_id, display_name, role_keys) select ${orgId}, unnest(${names}::text[]), '["referee"]'::jsonb returning id, display_name`;
    return names.map((name) => rows.find((r) => r.display_name === name)!.id);
  });
  return { orgId, ids, list: await directoryPath(page, "officials") };
}

/** Three matches of a league for `name`, on one day, from 08:30 on the organisation's clock: the evening before in UTC. */
async function leagueOn(page: Page, orgId: string, name: string, competition: string, day: string) {
  const league = await seedOfficiatedLeague(page.request, orgId, name, competition);
  await withDb((sql) => sql`
    update fixtures f set scheduled_at = (${day}::date + time '08:30' + n.at * interval '1 hour') at time zone ${TZ}
      from (select f.id, row_number() over (order by f.id) - 1 as at from fixtures f join divisions d on d.id = f.division_id join competitions c on c.id = d.competition_id
             where c.org_id = ${orgId} and c.slug = ${league.compSlug}) n
     where f.id = n.id`);
  return league;
}

test("an organiser opens an official from a search, limits their day, blocks one that has matches, and goes back to the same list", async ({ page }) => {
  const { orgId, ids, list } = await openOrg(page, "official-page", [ANA, "Ben Cole"]);
  const [soon, later] = [dayAt(3), dayAt(9)];
  const winter = await leagueOn(page, orgId, ANA, "Winter League", later);
  const city = await leagueOn(page, orgId, ANA, "City Open", soon);

  await page.goto(`${list}?q=ana`);
  await page.getByTestId("official-row").getByRole("link", { name: ANA, exact: true }).click();
  await expect(heading(page, ANA)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`${list}/${ids[0]}`);
  await expect(facts(page)).toContainText(plural("officials.page.toCome", 6));
  await expect(facts(page)).toContainText(uiEn["officials.page.noLimit"]!);

  // Both competitions, soonest first, each match opening its own division's schedule.
  await expect(matches(page)).toHaveCount(6);
  await expect(matches(page).first()).toContainText("08:30");
  await expect(matches(page).first()).toContainText("City Open");
  await expect(matches(page).last()).toContainText("Winter League");
  const org = list.split("/directory/")[0]!;
  const schedule = (league: typeof winter) => `${org}/c/${league.compSlug}/d/${league.divSlug}/schedule`;
  await expect(matches(page).first()).toHaveAttribute("href", schedule(city));
  await expect(matches(page).last()).toHaveAttribute("href", schedule(winter));

  // A daily limit, and none again.
  const limitOf = async () => (await withDb((sql) => sql<{ max_per_day: number | null }[]>`select max_per_day from officials where id = ${ids[0]!}`))[0]!.max_per_day;
  for (const [typed, said, stored] of [["2", uiEn["officials.list.limit"]!.replace("{count}", "2"), 2], ["", uiEn["officials.page.noLimit"]!, null]] as const) {
    await waitForHydration(button(page, "officials.page.limit"));
    await button(page, "officials.page.limit").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(uiEn["officials.page.limit.field"]!).fill(typed);
    await button(dialog, "officials.page.limit.save").click();
    await expect(dialog).toHaveCount(0);
    await expect(facts(page)).toContainText(said);
    expect(await limitOf()).toBe(stored);
  }

  // The day of the three matches: a warning at the top, by the matches and by the day; and none once the day is taken back.
  const days = section(page, "officials.page.days.title");
  await expect(days).toContainText(uiEn["officials.list.notBlocked"]!);
  await days.getByLabel(uiEn["officials.page.days.date"]!).fill(soon);
  await button(days, "officials.page.days.block").click();
  await expect(clash(page)).toContainText(plural("officials.page.clash", 3));
  await expect(clash(page)).toContainText(sayingDay(soon));
  await expect(page.getByTestId("official-day")).toContainText(plural("officials.page.matches", 3));
  await expect(section(page, "officials.page.matches.title")).toContainText(uiEn["officials.page.unavailableThatDay"]!);
  await page.reload();
  await expect(clash(page)).toBeVisible();
  const remove = page.getByRole("button", { name: sayingDay(soon, uiEn["officials.page.days.removeDay"]!) });
  await waitForHydration(remove);
  await remove.click();
  await expect(clash(page)).toHaveCount(0);
  await expect(days).toContainText(uiEn["officials.list.notBlocked"]!);

  await page.getByRole("link", { name: uiEn["directory.tab.officials"], exact: true }).click();
  await expect(page.getByRole("searchbox", { name: uiEn["officials.list.search"] })).toHaveValue("ana");
  await expect(page.getByTestId("official-row")).toHaveCount(1);
});

test("on a phone an official is invited and unlinked, renamed, looked for among the other records, and deleted", async ({ page }) => {
  const { orgId, ids, list } = await openOrg(page, "official-login", [ANA]);
  await page.setViewportSize({ width: 320, height: 900 });
  const login = section(page, "officials.list.col.login");
  await page.goto(`${list}/${ids[0]}`);
  await expect(login).toContainText(uiEn["officials.list.filter.notInvited"]!);
  const dialog = page.getByRole("dialog");
  // Not invited yet, so there is no record behind them: a typo in their name is put right among the page's own actions.
  await waitForHydration(button(page, "officials.page.rename"));
  await button(page, "officials.page.rename").click();
  await dialog.getByLabel(uiEn["officials.name"]!, { exact: true }).fill("Ana Ruiz Soler");
  await button(dialog, "officials.page.rename.save").click();
  await expect(dialog).toHaveCount(0);
  await expect(heading(page, "Ana Ruiz Soler")).toBeVisible();

  await button(login, "officials.invite").click();
  await dialog.getByLabel(uiEn["officials.inviteEmail"]!, { exact: true }).fill(`delivered+${stamp()}@resend.dev`);
  await button(dialog, "officials.inviteSend").click();
  await button(dialog, "officials.done").click();
  await expect(dialog).toHaveCount(0);

  // What the mail provider answers is set here, one after the other.
  for (const [status, says] of [["delivered", "officials.page.login.invited"], ["bounced", "officials.page.login.notDelivered"]] as const) {
    const { count } = await withDb((sql) => sql`update email_outbox set status = ${status} where org_id = ${orgId} and kind = 'official_invite' and ref_id = ${ids[0]!}`);
    expect(count, "the invite's one email").toBe(1);
    await page.reload();
    await expect(login).toContainText(uiEn["officials.list.login.invited"]!.replace(" {day}", ""));
    await expect(login).toContainText(uiEn[says]!);
  }
  await expect(button(login, "officials.page.login.again")).toBeVisible();

  // They accept it. How that is done is the claim's own spec.
  await withDb(async (sql) => {
    const [claim] = await sql<{ person_id: string }[]>`update person_claims set claimed_at = now() where org_id = ${orgId} returning person_id`;
    await sql`update persons set user_id = (select user_id from org_members where org_id = ${orgId} limit 1) where id = ${claim!.person_id}`;
  });
  await page.reload();
  await expect(login).toContainText(uiEn["officials.linked"]!);
  await waitForHydration(button(login, "claim.unlink"));
  await button(login, "claim.unlink").click();
  await agree(page, "claim.unlink");
  await expect(login).toContainText(uiEn["officials.list.filter.notInvited"]!);
  expect(await withDb((sql) => sql`select 1 from persons where org_id = ${orgId} and user_id is not null`)).toHaveLength(0);

  // The record behind them is corrected here: it is not on the Players list. A new name is the official's as well.
  const details = section(page, "officials.page.details.title");
  await button(details, "persons.page.edit").click();
  await dialog.getByLabel(uiEn["persons.form.fullName"]!).fill("Ana Bello");
  await dialog.getByLabel(uiEn["persons.form.consentName"]!).check();
  await button(dialog, "persons.page.save").click();
  await expect(dialog).toHaveCount(0);
  await expect(details).toContainText(uiEn["persons.dupes.consent.on"]!);
  await expect(heading(page, "Ana Bello")).toBeVisible();

  // Their other record is looked for as an official's, and the way back is this page.
  await details.getByRole("link", { name: uiEn["officials.page.details.merge"], exact: true }).click();
  await expect(heading(page, uiEn["persons.page.mergeOfficial"]!)).toBeVisible();
  await expect(page.getByTestId("merge-kept")).toHaveAttribute("href", `${list}/${ids[0]}`);
  await expectNoHorizontalScroll(page);
  await page.locator("main").getByRole("link", { name: "Ana Bello", exact: true }).first().click();
  await expect(facts(page)).toBeVisible();
  const players = await directoryPath(page, "players");
  await page.goto(players);
  await expect(page.getByTestId("list-count")).toHaveText("0 players");

  // Deleted, the list is where they end up, and Back does not bring the page back.
  await page.goto(`${list}/${ids[0]}`);
  await waitForHydration(button(page, "officials.delete"));
  await button(page, "officials.delete").click();
  await agree(page, "officials.deleteLabel");
  await expect(page.getByTestId("officials-none")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(list);
  await page.goBack();
  await expect.poll(() => new URL(page.url()).pathname).toBe(players);
});

test("a member without edit rights reads the page and has nothing to press but links; another organisation's official is not found", async ({ page }) => {
  const { orgId, ids, list } = await openOrg(page, "official-viewer", [ANA]);
  await leagueOn(page, orgId, ANA, "Winter League", dayAt(3));
  const stranger = await withDb(async (sql) => {
    await sql`update officials set email = 'private@x.test' where id = ${ids[0]!}`;
    const other = `official-page-other-${stamp()}`;
    const [org] = await sql<{ id: string }[]>`insert into organizations (name, slug) values (${other}, ${other}) returning id`;
    const [row] = await sql<{ id: string }[]>`insert into officials (org_id, display_name) values (${org!.id}, ${ANA}) returning id`;
    return row!.id;
  });
  const statusOf = async (id: string) => (await page.request.get(`${list}/${id}`)).status();
  expect([await statusOf(ids[0]!), await statusOf(stranger), await statusOf("not-an-id")]).toEqual([200, 404, 404]);

  await page.goto(`${list}/${ids[0]}`);
  await expect(page.getByText("private@x.test", { exact: true })).toBeVisible();
  await withDb((sql) => sql`update org_members set role = 'viewer' where org_id = ${orgId}`);
  await page.reload();
  await expect(heading(page, ANA)).toBeVisible();
  await expect(matches(page)).toHaveCount(3);
  await expect(page.getByText("private@x.test")).toHaveCount(0);
  await expect(page.locator("main").locator("button, input")).toHaveCount(0);
});

test("the page and its dialogs hold at three widths, by touch and by keyboard", async ({ page }) => {
  const { orgId, ids, list } = await openOrg(page, "official-widths", [LONG]);
  await leagueOn(page, orgId, LONG, "Riverside Winter Badminton League 2026-27", dayAt(3));
  await withDb((sql) => sql`insert into official_availability (org_id, official_id, date, note) values (${orgId}, ${ids[0]!}, ${dayAt(3)}, 'At the national finals')`);
  let targets = 0;
  /** Everything in here that can be pressed is 44px both ways, but for the shared modal's close from 768 up (`components/modal.tsx`). */
  const touchable = async (scope: Locator, where: string, width: number) => {
    const all = await scope.locator("a:visible, button:visible, input:visible").all();
    expect(all.length, where).toBeGreaterThan(1);
    for (const el of all) {
      const size = (await el.boundingBox())!;
      const least = width >= 768 && (await el.getByTestId("modal-close-x").count()) === 1 ? 40 : 44;
      // The role chips are pressed with a mouse from 768 up.
      if (width >= 768 && (await el.getAttribute("aria-pressed")) !== null) continue;
      expect(Math.min(size.width, size.height), `${where}: ${await el.evaluate((e) => e.outerHTML.slice(0, 160))}`).toBeGreaterThanOrEqual(least);
      targets++;
    }
  };
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${list}/${ids[0]}`);
    await expect(heading(page, LONG)).toBeVisible();
    await waitForHydration(button(page, "officials.editRoles"));
    await expectNoHorizontalScroll(page);
    await touchable(page.locator("main"), `the page at ${width}`, width);
    // The warning is what is seen first.
    expect((await clash(page).boundingBox())!.y).toBeLessThan((await section(page, "officials.page.matches.title").boundingBox())!.y);
    for (const key of ["officials.editRoles", "officials.page.rename", "officials.page.limit", "officials.invite"]) {
      const opener = button(page, key);
      await opener.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog");
      await expect(dialog.locator(":focus")).toHaveCount(1);
      await touchable(dialog, `${key} at ${width}`, width);
      await expectNoHorizontalScroll(page);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(opener, `${key}: the focus comes back`).toBeFocused();
    }
  }
  expect(targets).toBeGreaterThan(30);
});
