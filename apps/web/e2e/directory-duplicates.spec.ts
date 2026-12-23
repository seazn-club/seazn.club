// The Directory's duplicates page. An organiser follows the count on the Players list to a suggested pair, says it is two people, takes
// that back, merges the pair and undoes the merge. Then two players whose names differ, which no list of suggestions would hold: found from
// one player's own page and merged there.
//
// Expected values come from what each test seeded. Sport: not applicable, a person belongs to no sport.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { directoryPath, expectNoHorizontalScroll, failOnNativeDialog, withDb } from "./helpers";
import { dismissConsent, freshOrg, waitForHydration } from "./directory-kit";
import { uiEn } from "./entrant-rename-kit";

test.use({ storageState: { cookies: [], origins: [] } });
test.setTimeout(180_000);

type Seed = { name: string; dob?: string; linked?: boolean };

/** An organisation of its own holding these people, oldest first: a pair keeps its older record until somebody swaps it. `linked` is
 *  signed in to by the organiser's own account. */
async function openOrg(page: Page, label: string, people: Seed[]): Promise<{ players: string; ids: string[] }> {
  failOnNativeDialog(page);
  const { orgId } = await freshOrg(page, label);
  await dismissConsent(page);
  const ids = await withDb(async (sql) => {
    const made: string[] = [];
    for (const [i, p] of people.entries()) {
      const [row] = await sql<{ id: string }[]>`
        insert into persons (org_id, full_name, dob, gender, created_at, user_id)
        values (${orgId}, ${p.name}, ${p.dob ?? null}, 'f', now() - ${people.length - i} * interval '1 hour',
                ${p.linked ? sql`(select user_id from org_members where org_id = ${orgId} limit 1)` : null})
        returning id`;
      made.push(row!.id);
    }
    return made;
  });
  return { players: await directoryPath(page, "players"), ids };
}

const button = (scope: Page | Locator, key: string) => scope.getByRole("button", { name: uiEn[key], exact: true });
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const comparison = (page: Page) => page.getByRole("dialog", { name: uiEn["persons.dupes.dialog.title"], exact: true });
const queue = (page: Page) => page.getByRole("region", { name: uiEn["persons.dupes.title"], exact: true });
const toldApart = (page: Page) => page.getByRole("region", { name: uiEn["persons.dupes.notSame"], exact: true });
const roster = (page: Page) => page.getByRole("table", { name: uiEn["persons.tableLabel"] });

test("a suggested pair is told apart, taken back, merged and undone, and the Players list keeps count", async ({ page }) => {
  const name = "Ines Okonkwo";
  const { players, ids } = await openOrg(page, "dupes", [{ name }, { name }, { name: "Zoe Ng" }]);
  const pair = page.locator(`[data-candidate="${ids[0]}:${ids[1]}"]`);
  const bar = page.getByTestId("players-duplicates-bar");
  const there = page.getByTestId("players-duplicates");
  const both = roster(page).getByRole("row").filter({ hasText: name });
  const marked = roster(page).getByRole("row").filter({ hasText: uiEn["persons.dupes.mark"] });

  await page.goto(players);
  await expect(bar).toContainText("1 possible duplicate. Same name.");
  await expect(marked, "both of the pair, and not Zoe").toHaveCount(2);
  await expect(marked.filter({ hasText: name })).toHaveCount(2);
  await there.click();
  await expect(heading(page, uiEn["persons.dupes.title"]!)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`${players}/duplicates`);
  await expect(pair).toBeVisible();

  // Two people after all.
  await waitForHydration(button(pair, "persons.dupes.notSame"));
  await button(pair, "persons.dupes.notSame").click();
  await expect(pair).toHaveCount(0);
  await expect(queue(page).locator("[data-dupes-empty]")).toBeVisible();
  await expect(page.getByTestId("not-same-done")).toContainText(`${name} and ${name} will not be suggested again.`);
  await expect(toldApart(page)).toContainText(name);
  await page.getByRole("link", { name: uiEn["directory.tab.players"], exact: true }).click();
  await expect(both).toHaveCount(2);
  await expect(there, "nothing left to review, and still the way there").toHaveText(uiEn["persons.dupes.open"]!);

  // They are the same after all: restored from the list of pairs, on a page opened again.
  await there.click();
  await expect(heading(page, uiEn["persons.dupes.title"]!)).toBeVisible();
  await expect(pair).toHaveCount(0);
  await waitForHydration(button(toldApart(page), "persons.dupes.restore"));
  await button(toldApart(page), "persons.dupes.restore").click();
  await expect(pair).toBeVisible();
  await expect(toldApart(page)).toHaveCount(0);

  await button(pair, "persons.dupes.review").click();
  await comparison(page).locator('[data-affirm="1"]').check();
  await comparison(page).locator('[data-merge-confirm="1"]').click();
  const outcome = page.getByRole("dialog", { name: `Merged into ${name}`, exact: true });
  await expect(outcome).toBeVisible();
  await expect(pair).toHaveCount(0);

  await button(outcome, "persons.dupes.undo").click();
  const undo = page.getByRole("dialog", { name: uiEn["persons.dupes.reverse.title"], exact: true });
  await expect(outcome, "one window at a time").toHaveCount(0);
  await undo.locator('[data-reverse-confirm="1"]').click();
  await expect(undo).toHaveCount(0);
  await expect(queue(page), "the buttons that led here are gone").toBeFocused();
  await expect(pair, "the pair is a question again").toBeVisible();
  const merges = page.getByRole("region", { name: uiEn["persons.dupes.history.title"], exact: true });
  await expect(merges.locator("[data-merge-entry]")).toHaveCount(1);
  await expect(merges).toContainText(uiEn["persons.dupes.history.reversed"]!);
  await page.getByRole("link", { name: uiEn["directory.tab.players"], exact: true }).click();
  await expect(bar).toContainText("1 possible duplicate");
  await expect(both, "each is a record of its own again").toHaveCount(2);
});

test("two players whose names differ are merged from one's own page, and every control on the way is 44px", async ({ page }) => {
  // Forty-three characters, and the account is on the other record: the comparison then has its account line, with a swap of its own.
  const long = "Wilhelmina Featherstonehaugh-Cholmondeley J";
  const { players, ids } = await openOrg(page, "dupes-pick", [
    { name: long, dob: "2001-02-04" },
    { name: "Minnie Cholmondeley", dob: "2001-04-02", linked: true },
    { name: "Zoe Ng" },
  ]);
  let targets = 0;
  /** A label is the target of the box it holds. The shared modal's close is the one exception, as on the player's page. */
  const touchable = async (scope: Locator, where: string, width: number) => {
    const all = await scope.locator('a:visible, button:visible, summary:visible, input[type="search"]:visible, label:has(input[type="checkbox"]):visible').all();
    expect(all.length, where).toBeGreaterThan(1);
    for (const el of all) {
      const size = (await el.boundingBox())!;
      const least = width >= 768 && (await el.getByTestId("modal-close-x").count()) === 1 ? 40 : 44;
      expect(Math.min(size.width, size.height), `${where}: ${await el.evaluate((e) => e.outerHTML.slice(0, 160))}`).toBeGreaterThanOrEqual(least);
      targets++;
    }
  };

  // Opened from a search, which stays in every address from here to the end of the merge.
  await page.goto(`${players}/${ids[0]}?q=wil`);
  await page.getByRole("link", { name: uiEn["persons.page.merge"], exact: true }).click();
  await expect(heading(page, uiEn["persons.page.merge"]!)).toBeVisible();
  expect(new URL(page.url()).search).toBe(`?keep=${ids[0]}&list_q=wil`);
  const wayBack = page.locator("main").getByRole("link", { name: long, exact: true }).first();
  await expect(wayBack).toHaveAttribute("href", `${players}/${ids[0]}?q=wil`);
  await expect(page.getByTestId("merge-kept")).toHaveText(long);
  // It starts from the first name, which nobody else has.
  const search = page.getByRole("searchbox", { name: uiEn["persons.search"] });
  await expect(search).toHaveValue("Wilhelmina");
  await expect(page.getByText('Nobody else matches "Wilhelmina".', { exact: true })).toBeVisible();

  await waitForHydration(search);
  await search.fill("cholmondeley");
  await search.press("Enter");
  const found = page.locator("[data-merge-with]");
  await expect(found, "the other one, and never the player themselves").toHaveCount(1);
  await expect(found).toContainText("Minnie Cholmondeley");
  await expect(found).toContainText("2 Apr 2001");
  const searched = new URL(page.url()).search;
  expect(searched).toBe(`?keep=${ids[0]}&q=cholmondeley&list_q=wil`);

  // Opened, and left both ways: nothing is merged and the search is still there.
  // Next 16.4 drops the next press of a link when Back comes before the page it left has finished arriving (within about 100 ms, on any
  // list), so the answer is waited for: this test is about the search, not about that.
  const answered = page.waitForResponse((r) => new URL(r.url()).searchParams.get("with") === ids[1]);
  await found.click();
  await expect(comparison(page)).toBeVisible();
  expect(new URL(page.url()).searchParams.get("with")).toBe(ids[1]);
  await (await answered).finished();
  await page.goBack();
  await expect(comparison(page)).toHaveCount(0);
  await found.click();
  await expect(comparison(page).locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(comparison(page)).toHaveCount(0);
  await expect(found).toBeFocused();
  await expect.poll(() => new URL(page.url()).search).toBe(searched);

  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${players}/duplicates${searched}`);
    await waitForHydration(search);
    await touchable(page.locator("main"), `the search at ${width}`, width);
    await expectNoHorizontalScroll(page);
    await found.click();
    await expect(comparison(page).locator('[data-swap-account="1"]')).toBeVisible();
    await expect(comparison(page).locator("[data-dob-differ]")).toContainText("4 Feb 2001 · 2 Apr 2001");
    await touchable(comparison(page), `the comparison at ${width}`, width);
    await expectNoHorizontalScroll(page);
  }
  expect(targets).toBeGreaterThan(30);

  // The account's own record is the one to keep: the line about it goes, and the window after the merge names her.
  await comparison(page).locator('[data-swap-account="1"]').click();
  await expect(comparison(page).locator("[data-account-note]")).toHaveCount(0);
  await comparison(page).locator('[data-affirm="1"]').check();
  await comparison(page).locator('[data-affirm-dob="1"]').check(); // the dates of birth differ
  await comparison(page).locator('[data-merge-confirm="1"]').click();
  const outcome = page.getByRole("dialog", { name: "Merged into Minnie Cholmondeley", exact: true });
  await expect(outcome).toBeVisible();
  await expect.poll(() => new URL(page.url()).search, "the merge's own address is left, and the list's search is not").toBe("?list_q=wil");
  await outcome.getByRole("link", { name: "Open Minnie Cholmondeley", exact: true }).click();
  await expect(heading(page, "Minnie Cholmondeley")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`${players}/${ids[1]}`);
  await page.goto(`${players}/${ids[0]}`);
  await expect(heading(page, "Minnie Cholmondeley"), "the other's address leads to her").toBeVisible();
});
