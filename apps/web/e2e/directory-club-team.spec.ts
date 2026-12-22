// A club's page and a team's page. An organiser with more than 2,000 players goes from the club to one of its teams, finds the 2,001st
// player by name, saves the squad and sees them among the club's members; moves a team between clubs; keeps the club's contacts. Then the
// addresses: the old one leads to the club in its own organisation, a stranger's and a broken one lead nowhere. A member without edit
// rights reads all of it.
//
// Expected values come from what each test seeded. Sport: not applicable, a club and a team here belong to no sport.
import { expect, test, type Page } from "@playwright/test";
import { directoryPath, expectNoHorizontalScroll, failOnNativeDialog, withDb } from "./helpers";
import { dismissConsent, freshOrg, stamp, waitForHydration } from "./directory-kit";
import { uiEn } from "./entrant-rename-kit";

test.use({ storageState: { cookies: [], origins: [] } });
test.setTimeout(180_000);

const RIVERSIDE = "Riverside Shuttlers";
const NORTHGATE = "Northgate Badminton Club";
const MIXED = "Riverside Mixed 1";
const JUNIORS = "Riverside Juniors";
/** Forty-four and forty-three characters. */
const LONG_CLUB = "Wilhelmina Featherstonehaugh Memorial Club J";
const LONG_PLAYER = "Wilhelmina Featherstonehaugh-Cholmondeley J";
const TABS = ["overview", "teams", "members", "entries", "contacts"] as const;

const word = (key: string) => uiEn[key]!;
const main = (page: Page) => page.locator("main");
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
/** A tab may carry how many it holds after its word. */
const tab = (page: Page, name: (typeof TABS)[number]) =>
  page.getByRole("navigation", { name: word("clubs.hub.sections"), exact: true }).getByRole("link", { name: new RegExp(`^${word(`clubs.hub.tab.${name}`)}`) });
const finder = (page: Page) => page.getByRole("searchbox", { name: word("clubs.squad.add") });
const save = (page: Page) => page.getByRole("button", { name: word("clubs.squad.save"), exact: true });
const players = (page: Page, n: number) => main(page).getByText(n === 1 ? "1 player" : `${n} players`, { exact: true });
const member = (page: Page, name: string) => page.getByRole("region", { name: word("clubs.hub.tab.members"), exact: true }).getByRole("listitem").filter({ hasText: name });

interface Seeded {
  orgId: string;
  /** The address of the Clubs & Teams list. */
  clubs: string;
  club: string;
  mixed: string;
  juniors: string;
}

/** An organisation of its own with two clubs. Riverside has two teams and a secretary; Holly Grant is in both teams. */
async function openOrg(page: Page, label: string): Promise<Seeded> {
  failOnNativeDialog(page);
  const { orgId } = await freshOrg(page, label);
  await dismissConsent(page);
  const ids = await withDb(async (sql) => {
    const [club] = await sql<{ id: string }[]>`insert into clubs (org_id, name, slug) values (${orgId}, ${RIVERSIDE}, 'riverside-shuttlers') returning id`;
    await sql`insert into clubs (org_id, name, slug) values (${orgId}, ${NORTHGATE}, 'northgate')`;
    await sql`insert into club_contacts (org_id, club_id, role_key, full_name, is_primary) values (${orgId}, ${club!.id}, 'secretary', 'Mark Ellis', true)`;
    const [mixed] = await sql<{ id: string }[]>`insert into teams (org_id, club_id, name) values (${orgId}, ${club!.id}, ${MIXED}) returning id`;
    const [juniors] = await sql<{ id: string }[]>`insert into teams (org_id, club_id, name) values (${orgId}, ${club!.id}, ${JUNIORS}) returning id`;
    await sql`with p as (insert into persons (org_id, full_name) values (${orgId}, 'Holly Grant') returning id)
      insert into team_members (team_id, person_id, org_id, squad_number) select t.id, p.id, ${orgId}, 4 from p, teams t where t.org_id = ${orgId}`;
    return { club: club!.id, mixed: mixed!.id, juniors: juniors!.id };
  });
  return { orgId, clubs: await directoryPath(page, "clubs"), ...ids };
}

test("the 2,001st player is found by name, joins a team's squad and is a member of its club", async ({ page }) => {
  const { orgId, clubs, club, mixed } = await openOrg(page, "club-team");
  await withDb(async (sql) => {
    await sql`insert into persons (org_id, full_name, created_at)
      select ${orgId}, 'Filler ' || lpad(n::text, 4, '0'), now() - interval '2 days' from generate_series(1, 2000) n`;
    await sql`insert into persons (org_id, full_name) values (${orgId}, 'Aïsha Okafor')`;
  });

  await page.goto(clubs);
  await page.getByRole("link", { name: RIVERSIDE }).click();
  await expect(heading(page, RIVERSIDE)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`${clubs}/${club}`);
  await tab(page, "teams").click();
  await main(page).getByRole("link", { name: MIXED, exact: true }).click();
  await expect(heading(page, MIXED)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(clubs.replace(/clubs$/, `teams/${mixed}`));
  await expect(players(page, 1)).toBeVisible();

  await waitForHydration(finder(page));
  await finder(page).fill("filler");
  await expect(page.getByRole("button", { name: /^\+ Filler/ })).toHaveCount(8);
  await expect(main(page).getByText(word("clubs.squad.more"))).toBeVisible();
  await finder(page).fill("aisha ok");
  await page.getByRole("button", { name: "+ Aïsha Okafor", exact: true }).click();
  await page.getByRole("spinbutton", { name: word("clubs.squad.noAria").replace("{name}", "Aïsha Okafor") }).fill("7");
  await save(page).click();
  await expect(players(page, 2), "the page counts the saved squad").toBeVisible();
  await expect(save(page), "nothing is left to save").toBeDisabled();

  // The captain alone is a change worth saving.
  const captain = page.getByRole("listitem").filter({ hasText: "Aïsha Okafor" }).getByRole("checkbox");
  await captain.check();
  await expect(save(page)).toBeEnabled();
  await Promise.all([page.waitForResponse((r) => r.request().method() === "PUT" && r.url().endsWith(`/teams/${mixed}/squad`) && r.ok()), save(page).click()]);
  await page.reload();
  await expect(captain).toBeChecked();
  await expect(page.getByRole("spinbutton", { name: word("clubs.squad.noAria").replace("{name}", "Aïsha Okafor") })).toHaveValue("7");

  // Among the club's members, once each, with the teams they are in.
  await main(page).getByRole("link", { name: RIVERSIDE, exact: true }).click();
  await expect(tab(page, "teams")).toHaveAttribute("aria-current", "page");
  await tab(page, "members").click();
  await expect(member(page, "Aïsha Okafor").getByRole("link")).toHaveText(["Aïsha Okafor", MIXED]);
  await expect(member(page, "Holly Grant").getByRole("link")).toHaveText(["Holly Grant", JUNIORS, MIXED]);
  await page.goto(`${clubs}?show=teams`);
  await expect(page.getByRole("row").filter({ hasText: MIXED }).getByRole("cell").nth(2)).toHaveText("2", { useInnerText: true });
});

test("a team moves to another club and out of every club, and the club's contacts are kept on their own tab", async ({ page }) => {
  const { clubs, club, juniors } = await openOrg(page, "club-moves");
  await page.goto(clubs.replace(/clubs$/, `teams/${juniors}`));
  const belongsTo = page.getByRole("combobox", { name: word("clubs.team.club") });
  const change = page.getByRole("button", { name: word("clubs.team.changeClub"), exact: true });
  await waitForHydration(change);
  await expect(change, "it is in that club already").toBeDisabled();
  await belongsTo.selectOption({ label: NORTHGATE });
  await change.click();
  await expect(main(page).getByRole("link", { name: NORTHGATE, exact: true })).toBeVisible();

  await belongsTo.selectOption({ label: word("clubs.team.noClub") });
  await change.click();
  await page.getByRole("alertdialog").getByRole("button", { name: word("clubs.team.detach"), exact: true }).click();
  await expect(main(page).getByText(word("clubs.list.standalone"), { exact: true })).toBeVisible();
  await expect(players(page, 1), "its squad stays").toBeVisible();
  await main(page).getByRole("link", { name: word("directory.tab.clubs"), exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: JUNIORS })).toContainText(word("clubs.list.standalone"));

  await page.goto(`${clubs}/${club}`);
  await tab(page, "contacts").click();
  const contacts = page.getByRole("region", { name: word("clubs.overview.contactsTitle"), exact: true });
  await contacts.getByLabel(word("clubs.contact.role")).selectOption("treasurer");
  await contacts.getByLabel(word("clubs.contact.name")).fill("Joanne Pryce");
  await contacts.getByRole("button", { name: word("clubs.contact.add"), exact: true }).click();
  const joanne = contacts.getByRole("listitem").filter({ hasText: "Joanne Pryce" });
  await joanne.getByRole("button", { name: word("clubs.contact.makePrimary"), exact: true }).click();
  await expect(joanne.getByText(word("clubs.contact.primary"), { exact: true })).toBeVisible();
  await page.reload();
  await expect(joanne.getByText(word("clubs.contact.primary"), { exact: true })).toBeVisible();
  await expect(contacts.getByRole("button", { name: word("clubs.contact.makePrimary"), exact: true }), "the other one is not").toHaveCount(1);
});

test("the old address leads to the club in its own organisation; a stranger's and a broken one are not found", async ({ page }) => {
  const { orgId, clubs, club } = await openOrg(page, "club-old-address");
  /** Another organisation with a club and a team; `member`: this user is in it too. */
  const elsewhere = (member: boolean) =>
    withDb(async (sql) => {
      const slug = `club-elsewhere-${stamp()}`;
      const [org] = await sql<{ id: string }[]>`insert into organizations (name, slug) values (${slug}, ${slug}) returning id`;
      if (member) await sql`insert into org_members (org_id, user_id, role) select ${org!.id}, user_id, 'owner' from org_members where org_id = ${orgId}`;
      const [theirs] = await sql<{ id: string }[]>`insert into clubs (org_id, name, slug) values (${org!.id}, 'Elsewhere FC', 'elsewhere') returning id`;
      const [team] = await sql<{ id: string }[]>`insert into teams (org_id, name) values (${org!.id}, 'Elsewhere Firsts') returning id`;
      return { slug, club: theirs!.id, team: team!.id };
    });

  await page.goto(`/clubs/${club}?tab=members`);
  await expect(heading(page, RIVERSIDE)).toBeVisible();
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(`${clubs}/${club}?tab=members`);

  // The session is on the first organisation; the club is in the second.
  const second = await elsewhere(true);
  await page.goto(`/clubs/${second.club}?tab=contacts`);
  await expect(heading(page, "Elsewhere FC")).toBeVisible();
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(`/o/${second.slug}/directory/clubs/${second.club}?tab=contacts`);

  const stranger = await elsewhere(false);
  const teams = clubs.replace(/clubs$/, "teams");
  const statusOf = async (address: string) => (await page.request.get(address)).status();
  expect(await statusOf(`${clubs}/${club}`)).toBe(200);
  // The second organisation is this user's own, and its club and team are still not in the first one's Directory.
  for (const address of [
    `${clubs}/${stranger.club}`, `${teams}/${stranger.team}`, `${clubs}/${second.club}`, `${teams}/${second.team}`,
    `${clubs}/not-an-id`, `${teams}/not-an-id`, `/clubs/${stranger.club}`, "/clubs/not-an-id",
  ]) expect(await statusOf(address), address).toBe(404);
});

test("a member without edit rights reads every tab and the squad, and finds nothing that writes", async ({ page }) => {
  const { orgId, clubs, club, mixed } = await openOrg(page, "club-viewer");
  await withDb(async (sql) => {
    await sql`update clubs set home_ground = 'Meadow Lane' where id = ${club}`;
    await sql`update org_members set role = 'viewer' where org_id = ${orgId}`;
  });
  const writes = main(page).locator("button, input, select, textarea");
  const reads = { overview: "Meadow Lane", teams: MIXED, members: "Holly Grant", entries: word("clubs.entries.empty"), contacts: "Mark Ellis" };
  for (const name of TABS) {
    await page.goto(`${clubs}/${club}?tab=${name}`);
    await expect(tab(page, name)).toHaveAttribute("aria-current", "page");
    await expect(main(page).getByText(reads[name])).toBeVisible();
    await expect(writes, name).toHaveCount(0);
  }
  await page.goto(clubs.replace(/clubs$/, `teams/${mixed}`));
  await expect(main(page).getByRole("link", { name: "Holly Grant", exact: true })).toBeVisible();
  await expect(writes, "the team").toHaveCount(0);
});

test("both pages hold at three widths, with 44px to press", async ({ page }) => {
  const { orgId, clubs, club, mixed } = await openOrg(page, "club-widths");
  await withDb(async (sql) => {
    await sql`update clubs set name = ${LONG_CLUB} where id = ${club}`;
    await sql`update persons set full_name = ${LONG_PLAYER} where org_id = ${orgId}`;
    await sql`update club_contacts set email = 'bartholomew.montgomery-fitzwilliam@resend.dev', phone = '+44 20 7946 0958' where club_id = ${club}`;
    await sql`insert into persons (org_id, full_name, external_ref) values (${orgId}, ${`${LONG_PLAYER}r`}, 'RSH-0412')`;
  });
  let targets = 0;
  /** Everything in the page that can be pressed is 44px both ways. A label is the target of the box it holds. */
  const hold = async (where: string) => {
    await expectNoHorizontalScroll(page);
    const all = await main(page).locator('a:visible, button:visible, select:visible, textarea:visible, input:not([type="checkbox"]):visible, label:has(input[type="checkbox"]):visible').all();
    expect(all.length, "the way back and the tabs at least").toBeGreaterThanOrEqual(6);
    for (const el of all) {
      const size = (await el.boundingBox())!;
      expect(Math.min(size.width, size.height), `${where}: ${await el.evaluate((e) => e.outerHTML.slice(0, 160))}`).toBeGreaterThanOrEqual(44);
      targets++;
    }
  };
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const name of TABS) {
      await page.goto(`${clubs}/${club}?tab=${name}`);
      await expect(heading(page, LONG_CLUB)).toBeVisible();
      await expect(tab(page, name), "the tab being read is on screen").toBeInViewport({ ratio: 1 });
      await hold(`${name} at ${width}`);
    }
    await page.goto(clubs.replace(/clubs$/, `teams/${mixed}`));
    await waitForHydration(finder(page));
    await finder(page).fill("wilhelmina");
    await expect(page.getByRole("button", { name: /^\+ Wilhelmina/ })).toBeVisible();
    await hold(`the team at ${width}`);
  }
  expect(targets).toBeGreaterThan(120);
});
