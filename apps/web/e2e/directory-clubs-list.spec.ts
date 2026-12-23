// The Directory's Clubs & Teams with more teams than one page holds. An organiser of 60 teams turns pages, searches, changes between the
// three lists, goes Back and reloads; adds a team and puts it in a club; makes a club with another of their organisations open in a second
// tab; and a member without edit rights reads the same lists.
//
// Expected places come from the seeded names, which are numbered in list order. Sport: not applicable, a team here belongs to no sport.
import { expect, test, type Page } from "@playwright/test";
import { directoryPath, expectNoHorizontalScroll, failOnNativeDialog, withDb } from "./helpers";
import { dismissConsent, expectPressedToTheEdges, freshOrg, stamp, waitForHydration } from "./directory-kit";
import { uiEn } from "./entrant-rename-kit";
import { LIST_PER_PAGE } from "../src/lib/paged-list";

test.use({ storageState: { cookies: [], origins: [] } });
test.setTimeout(180_000);

const PER = LIST_PER_PAGE[0];
/** What the pager says on page `n` of 60 teams. */
const span = (n: number) => `${(n - 1) * PER + 1}–${Math.min(n * PER, 60)} of 60`;
const LONG = "Wilhelmina Featherstonehaugh Memorial Club J";
const nameAt = (n: number) => `Team ${String(n).padStart(2, "0")}`;
const run = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => nameAt(from + i));

type Show = "clubs" | "teams" | "unattached";
const lists = (page: Page) => page.getByRole("navigation", { name: uiEn["clubs.list.show.label"] });
/** A list's link says how many it has: "Teams 60". */
const choose = (page: Page, show: Show) => lists(page).getByRole("link", { name: new RegExp(`^${uiEn[`clubs.list.show.${show}`]} [\\d,]+$`) });
const table = (page: Page, show: Show) => page.getByRole("table", { name: uiEn[`clubs.list.show.${show}`], exact: true });
const row = (page: Page, show: Show, name: string) => table(page, show).getByRole("row").filter({ hasText: name });
const box = (page: Page) => page.getByRole("searchbox", { name: uiEn["clubs.list.search"] });
const range = (page: Page) => page.getByTestId("list-range");
const next = (page: Page) => page.getByTestId("list-pager").getByRole("link", { name: uiEn["persons.pager.next"] });
const count = (page: Page) => page.getByTestId("list-count");
/** The seeded teams on screen, in order. */
const listed = (page: Page, show: Show) => table(page, show).locator("tbody tr").evaluateAll((rows) => rows.map((r) => r.textContent!.match(/Team \d{2}/)?.[0]));
const inAddress = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams);

/** An organisation of its own with two clubs, and `teams` teams: every fifteenth in no club, the others in Riverside. */
async function openOrg(page: Page, label: string, teams: number): Promise<{ orgId: string; clubs: string }> {
  failOnNativeDialog(page);
  const { orgId } = await freshOrg(page, label);
  await withDb(async (sql) => {
    const [club] = await sql<{ id: string }[]>`
      insert into clubs (org_id, name, short_name, slug) values (${orgId}, 'Riverside Shuttlers', 'RSH', 'riverside-shuttlers') returning id`;
    await sql`insert into clubs (org_id, name, slug) values (${orgId}, ${LONG}, 'memorial')`;
    await sql`
      insert into teams (org_id, name, club_id)
      select ${orgId}, 'Team ' || lpad(n::text, 2, '0'), case when n % 15 = 0 then null else ${club!.id}::uuid end from generate_series(1, ${teams}) n`;
    await sql`insert into club_contacts (org_id, club_id, role_key, full_name) values (${orgId}, ${club!.id}, 'secretary', 'Mark Ellis')`;
    await sql`
      with p as (insert into persons (org_id, full_name) values (${orgId}, 'Holly Grant') returning id)
      insert into team_members (team_id, person_id, org_id)
      select t.id, p.id, ${orgId} from p, teams t where t.org_id = ${orgId} and t.name in ('Team 01', 'Team 02')`;
  });
  await dismissConsent(page);
  return { orgId, clubs: await directoryPath(page, "clubs") };
}

test("60 teams by page, by search and by list, and Back, a reload and an old link all find the same place", async ({ page }) => {
  const { clubs } = await openOrg(page, "clubs-list", 60);
  await page.goto(clubs);
  await waitForHydration(box(page));
  await expect(count(page)).toHaveText("2 clubs with 60 teams");
  await expect(lists(page).getByRole("link")).toHaveText(["Clubs 2", "Teams 60", "Teams without a club 4"]);
  // Name, short name, teams, members, contact. Holly Grant is in two of its teams and counts once.
  await expect(row(page, "clubs", "Riverside Shuttlers").getByRole("cell")).toHaveText([/Riverside Shuttlers$/, "RSH", "56", "1", "Mark Ellis"], { useInnerText: true });

  await choose(page, "teams").click();
  await expect(range(page)).toHaveText(span(1));
  expect(await listed(page, "teams")).toEqual(run(1, PER));
  await next(page).click();
  await expect(range(page)).toHaveText(span(2));
  expect(await listed(page, "teams")).toEqual(run(PER + 1, 2 * PER));
  expect(inAddress(page)).toEqual({ show: "teams", page: "2" });
  await page.reload();
  await expect(range(page)).toHaveText(span(2));

  // A search starts at page 1 of the same list, and is one step: Back is the page left.
  await waitForHydration(box(page));
  await box(page).pressSequentially("team 6", { delay: 40 });
  await expect.poll(() => listed(page, "teams")).toEqual([nameAt(60)]);
  await expect(count(page)).toHaveText("1 team");
  expect(inAddress(page)).toEqual({ q: "team 6", show: "teams" });
  await page.goBack();
  await expect(range(page)).toHaveText(span(2));
  await expect(box(page)).toHaveValue("");

  // Another list, chosen before the typing has settled, keeps the words.
  await box(page).fill("team 3");
  await choose(page, "unattached").click();
  await expect.poll(() => listed(page, "unattached")).toEqual([nameAt(30)]);
  await expect(box(page)).toHaveValue("team 3");
  await expect(choose(page, "unattached")).toHaveAttribute("aria-current", "page");
  expect(inAddress(page)).toEqual({ q: "team 3", show: "unattached" });
  await box(page).fill("");
  await expect.poll(() => listed(page, "unattached")).toEqual([15, 30, 45, 60].map(nameAt));

  // A link kept from when there were more teams.
  await page.goto(`${clubs}?show=teams&page=99`);
  await expect(range(page)).toHaveText(span(Math.ceil(60 / PER)));

  await page.goto(`${clubs}?q=rsh`);
  await expect(row(page, "clubs", "Riverside Shuttlers")).toBeVisible();
  await expect(count(page), "found by its short name").toHaveText("1 club");
});

test("another organisation's teams are never found", async ({ page }) => {
  const { clubs } = await openOrg(page, "clubs-apart", 3);
  const theirs = `Team Theirs ${stamp()}`;
  await withDb(async (sql) => {
    const slug = `clubs-apart-other-${stamp()}`;
    const [org] = await sql<{ id: string }[]>`insert into organizations (name, slug) values (${slug}, ${slug}) returning id`;
    await sql`insert into teams (org_id, name) values (${org!.id}, ${theirs})`;
  });
  for (const show of ["teams", "unattached"] as const) {
    await page.goto(`${clubs}?show=${show}&q=${encodeURIComponent(theirs)}`);
    await expect(page.getByTestId("clubs-none")).toContainText(`match "${theirs}"`);
  }
  await page.getByTestId("clubs-none").getByRole("link", { name: uiEn["persons.clearSearch"] }).click();
  await expect(page.getByTestId("clubs-none"), "three teams, all in a club").toHaveText(uiEn["clubs.list.empty.unattached"]!);
});

test("a team is added, found, given a club and opened; over the plan's limit the pop-up says so", async ({ page }) => {
  const { orgId, clubs } = await openOrg(page, "clubs-add", 1);
  await page.goto(clubs);
  const add = page.getByRole("button", { name: uiEn["clubs.list.newTeam"], exact: true });
  await waitForHydration(add);
  await add.click();
  const popup = page.getByRole("dialog", { name: uiEn["clubs.list.newTeam"], exact: true });
  await popup.getByLabel(uiEn["clubs.list.newTeamPrompt"]!).fill("Sunday Casuals");
  await popup.getByRole("button", { name: uiEn["clubs.list.create"], exact: true }).click();
  await expect(popup).toHaveCount(0);
  // The list on screen is of clubs: the line says it worked, and leads to the team.
  const added = page.getByTestId("team-added");
  await expect(added).toContainText("Sunday Casuals was added to Teams without a club.");
  await added.getByRole("link").click();
  const casuals = row(page, "teams", "Sunday Casuals");
  await expect(casuals.getByText(uiEn["clubs.list.standalone"]!)).toBeVisible();
  await expect(box(page)).toHaveValue("Sunday Casuals");

  await casuals.getByRole("combobox").selectOption({ label: "Riverside Shuttlers" });
  await expect(casuals.getByRole("link", { name: "Riverside Shuttlers" })).toBeVisible();
  await expect(added, "it is in a club now").toHaveCount(0);

  // Its name leads to its own page, where its squad is (directory-club-team.spec.ts), and that page back to the teams.
  await casuals.getByRole("link", { name: "Sunday Casuals" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sunday Casuals" })).toBeVisible();
  await page.locator("main").getByRole("link", { name: uiEn["directory.tab.clubs"], exact: true }).click();
  await expect(choose(page, "teams")).toHaveAttribute("aria-current", "page");

  // Past the plan's number of teams.
  await withDb((sql) => sql`insert into teams (org_id, name) select ${orgId}, 'More ' || n from generate_series(1, 40) n`);
  await add.click();
  await popup.getByLabel(uiEn["clubs.list.newTeamPrompt"]!).fill("One Too Many");
  await popup.getByRole("button", { name: uiEn["clubs.list.create"], exact: true }).click();
  await expect(popup.locator('[data-feature="teams.max"]')).toBeVisible();
  await expect(popup.getByLabel(uiEn["clubs.list.newTeamPrompt"]!)).toHaveValue("One Too Many");
  await expect(page.getByTestId("team-added")).toHaveCount(0);
});

test("a club made in one tab is in that tab's organisation, with another organisation open in a second one", async ({ page }) => {
  const { orgId, clubs } = await openOrg(page, "clubs-two-tabs", 1);
  const other = await withDb(async (sql) => {
    const slug = `clubs-other-${stamp()}`;
    const [org] = await sql<{ id: string }[]>`insert into organizations (name, slug) values (${slug}, ${slug}) returning id`;
    await sql`insert into org_members (org_id, user_id, role) select ${org!.id}, user_id, 'owner' from org_members where org_id = ${orgId}`;
    return { id: org!.id, slug };
  });
  const active = async () => (await page.context().cookies()).find((c) => c.name === "seazn_org")?.value;
  const told = (url: string) => new URL(url).pathname === "/api/orgs/active";
  await page.goto(clubs);
  const add = page.getByRole("button", { name: uiEn["clubs.list.newClub"], exact: true });
  await waitForHydration(add);
  let posts = 0;
  page.on("request", (request) => {
    if (told(request.url())) posts++;
  });

  // Playwright keeps every page focused, so what the browser fires on the way out and back is fired here.
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  const second = await page.context().newPage();
  await Promise.all([second.waitForResponse((r) => told(r.url()) && r.ok()), second.goto(`/o/${other.slug}/directory/clubs`)]);
  expect(await active(), "the second tab's organisation is the active one now").toBe(other.id);

  const answer = page.waitForResponse((r) => told(r.url()));
  await page.bringToFront();
  await page.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
  });
  expect((await answer).ok()).toBe(true);
  expect(await active()).toBe(orgId);

  const name = `Harbour ${stamp()}`;
  await add.click();
  const popup = page.getByRole("dialog", { name: uiEn["clubs.list.newClub"], exact: true });
  await popup.getByLabel(uiEn["clubs.list.newClubPrompt"]!).fill(name);
  await popup.getByRole("button", { name: uiEn["clubs.list.create"], exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname.startsWith(`${clubs}/`)).toBe(true);
  const kept = await withDb((sql) => sql<{ org_id: string }[]>`select org_id from clubs where name = ${name}`);
  expect(kept.map((club) => club.org_id)).toEqual([orgId]);
  expect(posts, "one return, one post").toBe(1);
});

test("with teams but no club, the first view leads to the teams", async ({ page }) => {
  const { orgId, clubs } = await openOrg(page, "clubs-none", 3);
  await withDb((sql) => sql`delete from clubs where org_id = ${orgId}`);
  await page.goto(clubs);
  const none = page.getByTestId("clubs-none");
  await expect(none).toContainText(uiEn["clubs.list.empty.clubs"]!);
  await none.getByRole("link", { name: uiEn["clubs.list.empty.clubs.teams"], exact: true }).click();
  await expect.poll(() => listed(page, "teams")).toEqual(run(1, 3));
});

test("a member without edit rights reads the lists and changes nothing", async ({ page }) => {
  const { orgId, clubs } = await openOrg(page, "clubs-viewer", 15);
  await page.goto(`${clubs}?show=teams`);
  await expect(page.locator("main").getByRole("combobox"), "an editor can give Team 15 a club").toHaveCount(1);
  await withDb((sql) => sql`update org_members set role = 'viewer' where org_id = ${orgId}`);
  await page.reload();
  await expect(row(page, "teams", nameAt(15))).toContainText(uiEn["clubs.list.standalone"]!);
  await expect(page.locator("main").getByRole("combobox")).toHaveCount(0);
  for (const key of ["clubs.list.newClub", "clubs.list.newTeam"]) await expect(page.getByRole("button", { name: uiEn[key], exact: true })).toHaveCount(0);
  await expect(page.locator('main a[href="/import"]')).toHaveCount(0);
  await choose(page, "clubs").click();
  await expect(row(page, "clubs", "Riverside Shuttlers")).toBeVisible();
});

test("the lists hold at three widths, with 44px to press", async ({ page }) => {
  const { clubs } = await openOrg(page, "clubs-widths", 60);
  let targets = 0;
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [address, show, last] of [["", "clubs", "Riverside Shuttlers"], [`?show=teams&page=${Math.ceil(60 / PER)}`, "teams", nameAt(60)], ["?show=unattached", "unattached", nameAt(60)]] as const) {
      await page.goto(clubs + address);
      await expect(row(page, show, last), "one copy of a row at every width").toHaveCount(1);
      await expect(row(page, show, last)).toBeVisible();
      await expectNoHorizontalScroll(page);
      await expectPressedToTheEdges(table(page, show).locator("a:visible"), `${show} at ${width}`);
      const pressed = await page.locator("main").locator('nav[aria-label] a:visible, table a:visible, button:visible, select:visible, input:visible, a[href="/import"]:visible').all();
      expect(pressed.length).toBeGreaterThan(6);
      for (const el of pressed) {
        const size = (await el.boundingBox())!;
        expect(Math.min(size.width, size.height), `${width}: ${await el.evaluate((e) => e.outerHTML.slice(0, 160))}`).toBeGreaterThanOrEqual(44);
        targets++;
      }
    }
  }
  expect(targets).toBeGreaterThan(100);
});
