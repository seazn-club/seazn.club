// The Directory's Players list with more people than one read used to load (it stopped at the 200 oldest, so player 201 could not be
// found from any screen). An organiser of 230: finds the last one, turns pages, goes Back, clicks a link while a search is still going
// out, and adds a player from a page of results.
//
// Expected places come from the seeded names, which are numbered in list order. Sport: not applicable, a person belongs to no sport.
//
// With PLAYERS_SHOTS_DIR set, the list, the no-match state, the empty state and the add pop-up are written there at each width.
import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { expectNoHorizontalScroll, failOnNativeDialog, withDb, directoryPath } from "./helpers";
import { dismissConsent, freshOrg, waitForHydration } from "./directory-kit";
import { uiEn } from "./entrant-rename-kit";
import { createNewPlayer } from "./support/new-player";

test.use({ storageState: { cookies: [], origins: [] } });
test.setTimeout(180_000);

const SEEDED = 230;
/** "Player 001" is the newest and "Player 230" the oldest: 001 to 030 are the ones the old read never reached. */
const nameAt = (n: number) => `Player ${String(n).padStart(3, "0")}`;

const seedPlayers = (orgId: string) =>
  withDb(async (sql) => {
    await sql`
      insert into persons (org_id, full_name, external_ref, created_at)
      select ${orgId}, 'Player ' || lpad(n::text, 3, '0'), 'REF-' || lpad(n::text, 4, '0'), now() - interval '90 days' - n * interval '1 minute'
        from generate_series(1, ${SEEDED}) n`;
  });

const table = (page: Page) => page.getByRole("table", { name: uiEn["persons.tableLabel"] });
const box = (page: Page) => page.getByRole("searchbox", { name: uiEn["persons.search"] });
const pager = (page: Page) => page.getByRole("navigation", { name: uiEn["persons.pager.label"] });
const range = (page: Page) => pager(page).getByTestId("list-range");
const row = (page: Page, name: string) => table(page).getByRole("row").filter({ hasText: name });
/** The names on screen, in order. */
const listed = (page: Page) => table(page).locator("tbody tr").evaluateAll((rows) => rows.map((r) => r.textContent!.match(/Player \d{3}/)?.[0]));
const run = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => nameAt(from + i));

const SHOTS = process.env.PLAYERS_SHOTS_DIR;
async function shot(page: Page, state: string, width: number, fullPage = true): Promise<void> {
  await expectNoHorizontalScroll(page);
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${state}-${width}.png`, fullPage });
}

/** Opens the list in an org of its own, and returns the org's id. */
async function openPlayers(page: Page, label: string, seed = true): Promise<string> {
  failOnNativeDialog(page);
  const { orgId } = await freshOrg(page, label);
  if (seed) await seedPlayers(orgId);
  await dismissConsent(page);
  await page.goto(await directoryPath(page, "players"));
  return orgId;
}

test("every one of 230 players can be found by typing and by turning pages, and Back returns to the page left", async ({ page }) => {
  await openPlayers(page, "players-list");
  await waitForHydration(box(page));
  await expect(range(page)).toHaveText(`1–25 of ${SEEDED}`);
  expect(await listed(page)).toEqual(run(1, 25));

  await pager(page).getByRole("link", { name: "Page 2", exact: true }).click();
  await expect(range(page)).toHaveText(`26–50 of ${SEEDED}`);
  expect(await listed(page)).toEqual(run(26, 50));
  await expect(page).toHaveURL(/[?&]page=2(&|$)/);

  // The last one, typed the way a person types, against a slow server: nothing typed is lost to an answer that lands meanwhile.
  await page.route(/\/directory\/players\?.*_rsc=/, async (route) => {
    await new Promise((done) => setTimeout(done, 1_200));
    await route.continue();
  });
  const firstAsk = page.waitForResponse((r) => /[?&]q=/.test(r.url()) && r.url().includes("_rsc="));
  await box(page).pressSequentially("Player 2", { delay: 40 });
  await firstAsk;
  await box(page).pressSequentially("30", { delay: 40 });
  await expect(box(page)).toHaveValue("Player 230");
  await expect.poll(() => listed(page)).toEqual([nameAt(230)]);
  await expect(box(page)).toHaveValue("Player 230");
  await expect(page.getByTestId("players-count")).toHaveText("1 player");
  await expect(pager(page)).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("q")).toBe("Player 230");
  await page.unroute(/\/directory\/players\?.*_rsc=/);

  // The whole search was one step: Back is page 2 of everyone, with an empty box.
  await page.goBack();
  await expect(range(page)).toHaveText(`26–50 of ${SEEDED}`);
  expect(await listed(page)).toEqual(run(26, 50));
  await expect(box(page)).toHaveValue("");

  // Inside a search too: "Player 1" is 100 to 199. Page 2 of it, then Back to its page 1, the words still there.
  await box(page).fill("Player 1");
  await expect(range(page)).toHaveText("1–25 of 100");
  await pager(page).getByRole("link", { name: uiEn["persons.pager.next"] }).click();
  await expect(range(page)).toHaveText("26–50 of 100");
  await page.goBack();
  await expect(range(page)).toHaveText("1–25 of 100");
  expect(await listed(page)).toEqual(run(100, 124));
  await expect(box(page)).toHaveValue("Player 1");

  // The reference finds a player the old read never loaded, and an address opened cold shows the same list.
  await box(page).fill("ref-0001");
  await expect.poll(() => listed(page)).toEqual([nameAt(1)]);
  await page.reload();
  await expect.poll(() => listed(page)).toEqual([nameAt(1)]);
  await expect(box(page)).toHaveValue("ref-0001");
});

test("a link clicked after typing wins over the search", async ({ page }) => {
  await openPlayers(page, "players-links");
  await waitForHydration(box(page));

  // Before the pause is over.
  await box(page).pressSequentially("Player 2");
  await pager(page).getByRole("link", { name: "Page 2", exact: true }).click();
  await expect(range(page)).toHaveText(`26–50 of ${SEEDED}`);
  await page.waitForTimeout(1_000); // longer than the pause: a search that was only late would have landed
  await expect(range(page)).toHaveText(`26–50 of ${SEEDED}`);
  await expect(box(page)).toHaveValue("");
  expect(new URL(page.url()).searchParams.get("q")).toBeNull();

  // After it, with the search on its way to a slow server.
  const slow = /\/directory\/players\?(.*&)?q=.*_rsc=/;
  await page.route(slow, async (route) => {
    await new Promise((done) => setTimeout(done, 1_500));
    await route.continue().catch(() => {}); // overtaken, so the browser may have dropped it
  });
  const asked = page.waitForRequest(slow);
  await box(page).fill(nameAt(230));
  await asked;
  await page.getByRole("link", { name: "Players", exact: true }).click();
  await expect(range(page)).toHaveText(`1–25 of ${SEEDED}`);
  await expect(box(page)).toHaveValue("");
  await page.unroute(slow);
  await box(page).fill(nameAt(230));
  await expect.poll(() => listed(page), "the same words again").toEqual([nameAt(230)]);

});

test("two searches typed and cleared on a slow server leave the organiser on Players, and one Back does not leave it either", async ({ page }) => {
  await openPlayers(page, "players-clear");
  await page.goto("/dashboard");
  const directory = page.getByRole("link", { name: "Directory", exact: true });
  await waitForHydration(directory);
  await directory.click();
  await expect(range(page)).toHaveText(`1–25 of ${SEEDED}`);

  const slow = /\/directory\/players\?(.*&)?q=.*_rsc=/;
  await page.route(slow, async (route) => {
    await new Promise((done) => setTimeout(done, 1_500));
    await route.continue().catch(() => {}); // overtaken, so the browser may have dropped it
  });
  const asked = page.waitForRequest(slow);
  await box(page).fill(nameAt(230));
  await asked;
  const cleared = page.waitForResponse((r) => /\/directory\/players\?.*_rsc=/.test(r.url()) && !/[?&]q=/.test(r.url()));
  await box(page).fill(""); // before the answer
  await cleared;
  await box(page).fill(nameAt(229));
  await expect.poll(() => listed(page)).toEqual([nameAt(229)]);
  await box(page).fill("");

  const onPlayers = async () => {
    await expect(range(page)).toHaveText(`1–25 of ${SEEDED}`);
    expect(new URL(page.url()).pathname).toMatch(/\/directory\/players$/);
    await expect(box(page)).toHaveValue("");
  };
  await onPlayers();
  await expect(box(page)).toBeFocused();
  await page.goBack();
  await page.waitForTimeout(500);
  await onPlayers();
});

test("the keyboard keeps its place at the last page", async ({ page }) => {
  await openPlayers(page, "players-keys");
  await page.goto(`${await directoryPath(page, "players")}?page=9`);
  const next = pager(page).getByRole("link", { name: uiEn["persons.pager.next"] });
  await waitForHydration(next);
  await next.focus();
  await page.keyboard.press("Enter");
  await expect(range(page)).toHaveText(`226–230 of ${SEEDED}`);
  await expect(range(page)).toHaveRole("status");
  await expect(next).toBeFocused();
  await expect(next).toHaveAttribute("aria-disabled", "true");

  // Switched off: it asks the server for nothing. Its address is the page on screen, so only the requests can tell. The current page's
  // number has that same address and does ask, which shows that the count sees such a request.
  const sent: string[] = [];
  page.on("request", (r) => {
    if (/\/directory\/players\?.*_rsc=/.test(r.url())) sent.push(r.url());
  });
  await page.keyboard.press("Enter");
  await next.click({ force: true }); // Playwright waits for an aria-disabled control to be enabled
  await page.waitForTimeout(1_000);
  expect(sent).toEqual([]);
  await pager(page).getByRole("link", { name: "Page 10", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
});

test("a player is added from the list, and the line that says so leads to their page", async ({ page }) => {
  const orgId = await openPlayers(page, "players-add");
  const players = await directoryPath(page, "players");
  await page.goto(`${players}?q=${encodeURIComponent("Player 1")}&page=2`);
  const open = page.getByTestId("add-player-open");
  await waitForHydration(open);
  await open.click();
  const panel = page.getByTestId("new-player-dialog");
  await expect(panel.getByTestId("new-player-name")).toBeFocused();
  // Left by keyboard: nobody is added, and the focus is back on the button.
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(open).toBeFocused();

  // The first answer is a refusal, in the server's words. Nothing typed is lost.
  await page.route("**/api/v1/persons", (route) =>
    route.fulfill({ status: 422, json: { ok: false, error: { code: "INVALID", message: "Check the date of birth" } } }), { times: 1 });
  // "Zoe" sorts after every seeded player, and is not a "Player 1" at all: she is not on the page she was added from.
  await createNewPlayer(page.locator("main"), "Zoe Newcomer", "add-player-open");
  await expect(panel.getByTestId("new-player-note")).toHaveText("Check the date of birth");
  await expect(panel.getByTestId("new-player-name")).toHaveValue("Zoe Newcomer");
  await expect(panel.getByTestId("new-player-add")).toBeEnabled();
  await panel.getByTestId("new-player-add").click();
  await expect(panel).toHaveCount(0);
  await expect(open).toBeFocused();
  const added = page.getByTestId("player-added");
  await expect(added).toContainText("Zoe Newcomer was added.");
  await expect(range(page)).toHaveText("26–50 of 100");
  const stored = await withDb((sql) => sql`select id from persons where org_id = ${orgId} and full_name = 'Zoe Newcomer'`);
  expect(stored, "added once").toHaveLength(1);

  await added.getByRole("link", { name: uiEn["persons.added.open"] }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Zoe Newcomer", exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`${players}/${stored[0]!.id}`);
  await page.getByRole("link", { name: uiEn["directory.tab.players"], exact: true }).click();
  await expect(range(page), "and back to the same place").toHaveText("26–50 of 100");
  await expect(box(page)).toHaveValue("Player 1");
});

test("a photo that does not upload is said once the player is in, with the way to their page", async ({ page }) => {
  await openPlayers(page, "players-photo", false);
  await page.route("**/api/v1/persons/*/photo", (route) => route.fulfill({ status: 500, json: { ok: false } }));
  const open = page.getByTestId("add-player-open");
  await waitForHydration(open);
  await open.click();
  const panel = page.getByTestId("new-player-dialog");
  await panel.getByTestId("new-player-name").fill("Zoe Newcomer");
  await panel.getByLabel(uiEn["persons.form.photoAria"]!).setInputFiles({ name: "face.png", mimeType: "image/png", buffer: Buffer.from("png") });
  await panel.getByTestId("new-player-add").click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId("player-added")).toContainText("Zoe Newcomer was added, but the photo did not upload. Add it on their page.");
  await expect(row(page, "Zoe Newcomer")).toHaveCount(1);
});

test("the list, no match and nobody yet, at the three widths", async ({ page }) => {
  let checked = 0;

  const orgId = await openPlayers(page, "players-empty", false);
  const nobody = page.getByText(uiEn["persons.empty"]!, { exact: true });
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(nobody).toBeVisible();
    await expect(box(page), "nobody to search for").toHaveCount(0);
    await shot(page, "empty", width);
    const open = page.getByTestId("add-player-open");
    await waitForHydration(open);
    expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await open.click();
    await expect(page.getByTestId("new-player-dialog")).toBeVisible();
    await shot(page, "add", width, false);
    await page.keyboard.press("Escape");
    checked++;
  }

  await seedPlayers(orgId);
  // The first player of page 2 is in two teams of one club, has a long name, a date of birth and an invite that is not answered yet.
  await withDb(async (sql) => {
    const [club] = await sql<{ id: string }[]>`
      insert into clubs (org_id, name, slug) values (${orgId}, 'Northgate Badminton Club', 'northgate-badminton-club') returning id`;
    for (const team of ["Northgate 1", "Northgate 2"]) {
      await sql`with t as (insert into teams (org_id, club_id, name) values (${orgId}, ${club!.id}, ${team}) returning id)
        insert into team_members (team_id, person_id, org_id)
        select t.id, p.id, ${orgId} from t, persons p where p.org_id = ${orgId} and p.full_name = ${nameAt(26)}`;
    }
    const [invited] = await sql<{ id: string }[]>`
      update persons set full_name = ${`${nameAt(26)} Wilhelmina Featherstonehaugh-Cholmondeley`}, dob = '2001-02-04'
       where org_id = ${orgId} and full_name = ${nameAt(26)} returning id`;
    await sql`
      insert into person_claims (org_id, person_id, email, token_hash, expires_at)
      values (${orgId}, ${invited!.id}, 'invited@example.test', gen_random_uuid()::text, now() + interval '7 days')`;
  });

  const players = await directoryPath(page, "players");
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${players}?page=2`);
    await expect(range(page)).toHaveText(`26–50 of ${SEEDED}`);
    // Previous, Next and the three sizes everywhere; the page numbers (1 to 5 and 10) only where there is room. All of them 44px.
    const numbers = pager(page).getByRole("link", { name: /^Page \d+$/ });
    await expect(numbers).toHaveCount(width < 640 ? 0 : 6);
    const links = await pager(page).getByRole("link").all();
    expect(links.length).toBe(width < 640 ? 5 : 11);
    for (const link of links) {
      const size = (await link.boundingBox())!;
      expect(Math.min(size.width, size.height), (await link.getAttribute("aria-label"))!).toBeGreaterThanOrEqual(44);
    }
    // Named once, in the table or on the phone card, whichever is on screen.
    const rows = page.locator(`table[aria-label="${uiEn["persons.tableLabel"]}"], ul[aria-label="${uiEn["persons.tableLabel"]}"]`);
    await expect(rows.getByText("Northgate Badminton Club", { exact: true }).filter({ visible: true })).toHaveCount(1);
    await expect(rows.getByText("4 Feb 2001", { exact: true }).filter({ visible: true })).toHaveCount(1);
    // Two words of 16px lines: a second line would make the chip 36px.
    const chip = rows.getByText(uiEn["claim.invited"]!, { exact: true }).filter({ visible: true });
    await expect(chip).toHaveCount(1);
    expect((await chip.boundingBox())!.height, `the invite chip is one line at ${width}`).toBeLessThan(28);
    await shot(page, "list", width);

    await page.goto(`${players}?q=${encodeURIComponent("okafr")}&added=30`);
    const none = page.getByTestId("players-no-match");
    await expect(none.getByText('No players match "okafr" with these filters', { exact: true })).toBeVisible();
    await shot(page, "no-match", width);
    await none.getByRole("link", { name: uiEn["persons.clearFilters"] }).click();
    // Exact: the sentence before contains this one, and a click before the answer lands uses the old address.
    await expect(none.getByText('No players match "okafr"', { exact: true })).toBeVisible();
    await none.getByRole("link", { name: uiEn["persons.clearSearch"] }).click();
    await expect(range(page)).toHaveText(`1–25 of ${SEEDED}`);
    await expect(box(page)).toHaveValue("");
    checked++;
  }
  expect(checked).toBe(6);
});
