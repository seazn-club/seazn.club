// The Directory's landing page and its menu in the top bar. An organiser reads what there is and what needs a look, goes to put it right,
// searches all four sections at once and comes back; then goes round the menu with the keyboard, and with a thumb on a phone.
//
// Counts come from what is seeded here. Sport: not applicable, nothing in the Directory belongs to a sport.
import { expect, test, type Page } from "@playwright/test";
import { directoryPath, expectNoHorizontalScroll, failOnNativeDialog, withDb } from "./helpers";
import { dismissConsent, expectPressedToTheEdges, freshOrg, stamp, waitForHydration } from "./directory-kit";
import { uiEn } from "./entrant-rename-kit";

test.use({ storageState: { cookies: [], origins: [] } });
test.setTimeout(180_000);

const LONG = "Harbour and Wilhelmina Featherstonehaugh Memorial Pavilion";
const box = (page: Page) => page.getByRole("searchbox", { name: uiEn["directory.home.search"] });
const counts = (page: Page) => page.getByTestId("directory-counts");
const attention = (page: Page) => page.getByTestId("directory-attention");
const found = (page: Page) => page.getByTestId("directory-found");
const group = (page: Page, section: string) => page.getByTestId(`directory-group-${section}`);
const menu = (page: Page) => page.getByTestId("directory-menu");
const opener = (page: Page) => page.getByTestId("nav-directory");
const inAddress = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams);

/** An organisation of its own. Harbour is in eight players, a club, a team, an official and a venue; two players are one name and one date
 *  of birth; one official has an open invite; one court has no hours, and an archived one has none either. */
async function openOrg(page: Page, label: string): Promise<{ orgId: string; home: string }> {
  failOnNativeDialog(page);
  const { orgId } = await freshOrg(page, label);
  await withDb(async (sql) => {
    await sql`insert into persons (org_id, full_name) select ${orgId}, 'Harbour Player ' || n from generate_series(1, 8) n`;
    await sql`insert into persons (org_id, full_name, dob) select ${orgId}, 'Ann Lee', '2001-02-03' from generate_series(1, 2)`;
    await sql`insert into clubs (org_id, name, slug) values (${orgId}, 'Harbour Club', 'harbour-club')`;
    await sql`insert into teams (org_id, name) values (${orgId}, 'Harbour Juniors'), (${orgId}, 'Hill Seniors')`;
    await sql`insert into officials (org_id, display_name) values (${orgId}, 'Una Harbour'), (${orgId}, 'Ben Cole')`;
    // The record behind the invited official, of a name nobody else here has.
    await sql`
      with p as (insert into persons (org_id, full_name, lane) values (${orgId}, 'Ben Cole', 'official') returning id),
           c as (insert into person_claims (org_id, person_id, email, token_hash, expires_at)
                 select ${orgId}, id, 'delivered+ben@resend.dev', ${`landing-${stamp()}`}, now() + interval '7 days' from p returning person_id)
      update officials o set person_id = c.person_id from c where o.org_id = ${orgId} and o.display_name = 'Ben Cole'`;
    const [hall] = await sql<{ id: string }[]>`insert into venues (org_id, name) values (${orgId}, ${LONG}) returning id`;
    await sql`
      insert into courts (org_id, venue_id, name, archived_at) values (${orgId}, ${hall!.id}, 'Court 1', null), (${orgId}, ${hall!.id}, 'Old court', now())`;
    await sql`insert into venues (org_id, name, archived_at) values (${orgId}, 'Old Harbour Hall', now())`;
  });
  await dismissConsent(page);
  return { orgId, home: (await directoryPath(page, "players")).replace(/\/players$/, "") };
}

test("the landing page says what there is and what needs a look, and leads to where it is put right", async ({ page }) => {
  const { orgId, home } = await openOrg(page, "landing");
  await page.goto("/directory");
  await expect(page).toHaveURL(new RegExp(`${home}$`));
  await expect(page.getByRole("heading", { level: 1, name: uiEn["directory.title"], exact: true })).toBeVisible();
  // Which of the players the Players list counts is its own affair, so its number is read from it below.
  await expect(counts(page).getByRole("link")).toHaveText([/^Players\s*\d+$/, /^Clubs & Teams\s*1 club\s*2 teams$/, /^Officials\s*2$/, /^Venues\s*1$/]);
  const players = (await counts(page).getByRole("link").first().innerText()).replace(/\D/g, "");
  await expect(attention(page).getByRole("listitem")).toHaveText([
    /^1 possible duplicate/, /^1 court has no hours set.*open all day/, /^1 official has not accepted their invite/,
  ]);

  const ways: [action: string, to: RegExp][] = [
    ["persons.dupes.review", /\/directory\/players\/duplicates$/], ["directory.home.courts.open", /\/directory\/venues$/], ["directory.home.invites.open", /\/directory\/officials\?invited=open$/],
  ];
  for (const [action, to] of ways) {
    await attention(page).getByRole("link", { name: uiEn[action], exact: true }).click();
    await expect(page).toHaveURL(to);
    await page.goBack();
    await expect(attention(page)).toBeVisible();
  }
  // The invites it counts are the officials of the list it leads to, and the filter comes off there.
  await attention(page).getByRole("link", { name: uiEn["directory.home.invites.open"], exact: true }).click();
  await expect(page.getByTestId("list-count")).toHaveText("1 official");
  await expect(page.getByTestId("official-row")).toContainText("Ben Cole");
  const filter = page.getByTestId("officials-invite-open");
  await waitForHydration(filter);
  await filter.click();
  await expect(page.getByTestId("list-count")).toHaveText("2 officials");
  await expect(filter).toHaveCount(0);
  await page.goto(home);
  await counts(page).getByRole("link").first().click();
  await expect(page.getByTestId("list-count")).toHaveText(`${players} players`);

  await withDb((sql) => sql`update org_members set role = 'viewer' where org_id = ${orgId}`);
  await page.goto(home);
  await expect(attention(page).getByRole("listitem")).toHaveCount(3);
  await expect(attention(page).getByRole("link"), "a viewer is led to what they may open, not to setting hours").toHaveText(
    [uiEn["persons.dupes.review"]!, uiEn["directory.home.invites.open"]!],
  );
  await waitForHydration(opener(page));
  await opener(page).click();
  await expect(menu(page).getByRole("menuitem"), "and is not told in the menu what is to check").toHaveText([
    "Directory home", /^Players\s*\d+$/, /^Clubs & Teams\s*1 · 2$/, /^Officials\s*2$/, /^Venues\s*1$/,
  ]);
});

test("one search finds a player, a club, a team, an official and a venue; each opens, and Back returns to the search and then to the counts", async ({ page }) => {
  const { home } = await openOrg(page, "landing-search");
  // Reached from another page, so that Back has somewhere wrong to go.
  await page.goto("/dashboard");
  await page.goto(home);
  await waitForHydration(box(page));
  await box(page).pressSequentially("harbour", { delay: 60 });
  await expect(found(page)).toHaveText('12 results for "harbour"');
  expect(inAddress(page)).toEqual({ q: "harbour" });
  await expect(counts(page)).toHaveCount(0);
  for (const [section, name] of [["clubs", "Harbour Club"], ["teams", "Harbour Juniors"], ["officials", "Una Harbour"], ["venues", LONG]] as const) {
    await expect(group(page, section).getByRole("listitem"), section).toHaveText([name]);
  }
  await expect(group(page, "players").getByRole("listitem")).toHaveCount(5);
  await group(page, "players").getByRole("link", { name: "See all 8 players", exact: true }).click();
  await expect(page.getByTestId("list-count")).toHaveText("8 players");
  await page.goBack();

  for (const [section, name] of [["players", "Harbour Player 1"], ["clubs", "Harbour Club"], ["teams", "Harbour Juniors"], ["venues", LONG]] as const) {
    await group(page, section).getByRole("link", { name, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible({ timeout: 20_000 });
    await page.goBack();
    await expect(found(page), `Back from ${name}`).toHaveText('12 results for "harbour"');
    await expect(box(page)).toHaveValue("harbour");
  }
  await page.goBack();
  await expect(counts(page)).toBeVisible();
  await expect(box(page)).toHaveValue("");
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(home);

  await waitForHydration(box(page));
  await box(page).fill("100%_nobody");
  await expect(found(page)).toHaveText('Nothing in the directory matches "100%_nobody"');
  await page.getByRole("link", { name: uiEn["persons.clearSearch"], exact: true }).click();
  await expect(counts(page)).toBeVisible();
  await expect(box(page)).toHaveValue("");

  await box(page).fill("harbour");
  await group(page, "officials").getByRole("link", { name: "Una Harbour", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Una Harbour", exact: true })).toBeVisible({ timeout: 20_000 });
});

test("the menu in the bar: the keyboard opens it, goes round it and leaves it, and the counts are asked for only then", async ({ page }) => {
  const { orgId, home } = await openOrg(page, "landing-menu");
  const asked: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith(`/api/v1/orgs/${orgId}/directory/summary`)) asked.push(r.url());
  });
  // The narrowest window with the dropdown: the button has the least room to its left here.
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto("/dashboard");
  await waitForHydration(opener(page));
  await opener(page).focus();
  expect(asked, "a page does not pay for the counts").toEqual([]);
  await page.keyboard.press("Enter");
  const items = menu(page).getByRole("menuitem");
  await expect(items).toHaveText([
    "Directory home", /^Players\s*\d+$/, "1 to check", /^Clubs & Teams\s*1 · 2$/, /^Officials\s*2$/, "1 to check", /^Venues\s*1$/, "1 to check",
  ]);
  expect(asked).toHaveLength(1);
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await expect(items.last()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(items.first(), "round the end").toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(opener(page)).toBeFocused();
  // The dropdown lies wholly inside the window.
  await page.keyboard.press("Enter");
  const { x, width } = (await menu(page).boundingBox())!;
  expect(x).toBeGreaterThanOrEqual(0);
  expect(x + width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${home}$`));
  await expect(menu(page)).toHaveCount(0);

  // What is to check has a way of its own, beside the way to the whole section.
  await waitForHydration(opener(page));
  await opener(page).click();
  await menu(page).getByTestId("directory-menu-officials-check").click();
  await expect(page).toHaveURL(new RegExp(`${home}/officials\\?invited=open$`));
  await expect(page.getByTestId("list-count")).toHaveText("1 official");
  await expect(menu(page)).toHaveCount(0);

  // Without the counts it is a menu all the same.
  await page.route(`**/api/v1/orgs/${orgId}/directory/summary`, (route) => route.abort());
  await page.goto("/dashboard");
  await waitForHydration(opener(page));
  await opener(page).click();
  await expect(items).toHaveText(["Directory home", "Players", "Clubs & Teams", "Officials", "Venues"]);
  await items.nth(3).click();
  await expect(page).toHaveURL(new RegExp(`${home}/officials$`));
});

test("on a phone the menu lists the four sections in rows a thumb can hit, and what needs a look comes before the counts", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const { home } = await openOrg(page, "landing-phone");
  await page.goto(home);
  await waitForHydration(opener(page));
  await expectNoHorizontalScroll(page);
  const top = async (id: string) => (await page.getByTestId(id).boundingBox())!.y;
  expect(await top("directory-attention")).toBeLessThan(await top("directory-counts"));
  await expectPressedToTheEdges(counts(page).getByRole("link"), "the four sections");
  // The link is under the words: beside them there is no room for both in every language.
  const under = await attention(page).getByRole("listitem").evaluateAll((lines) =>
    lines.map((line) => line.querySelector("a")!.getBoundingClientRect().top >= line.querySelector("div")!.getBoundingClientRect().bottom),
  );
  expect(under).toEqual([true, true, true]);

  await opener(page).click();
  const items = menu(page).getByRole("menuitem");
  // The landing page, the four sections, and what is to check in three of them.
  await expect(items).toHaveCount(8);
  await expectPressedToTheEdges(items, "the menu");
  const heights = [...(await items.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height)))];
  heights.push(...(await counts(page).getByRole("link").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))));
  expect(heights).toHaveLength(12);
  for (const height of heights) expect(height).toBeGreaterThanOrEqual(44);
  await expectNoHorizontalScroll(page);
  await menu(page).getByTestId("directory-menu-clubs").click();
  await expect(page).toHaveURL(new RegExp(`${home}/clubs$`));
  await expect(menu(page)).toHaveCount(0);

  await page.goto(`${home}?q=harbour`);
  await expect(found(page)).toHaveText('12 results for "harbour"');
  await expectNoHorizontalScroll(page);
  await expectPressedToTheEdges(group(page, "players").getByRole("link"), "what was found");
});
