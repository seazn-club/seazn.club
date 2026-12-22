// The Directory's Players list with more people than one read used to load (it stopped at the 200 oldest, so player 201 could not be
// found, renamed or merged from any screen). An organiser of 230: finds the last one, turns pages, goes Back, clicks a link while a
// search is still going out, edits players on a page of results, and merges two records that are never on the same page.
//
// Expected places come from the seeded names, which are numbered in list order. Sport: not applicable, a person belongs to no sport.
//
// With PLAYERS_SHOTS_DIR set, the list, the no-match state, the empty state and the renamed line are written there at each width.
import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { expectNoHorizontalScroll, failOnNativeDialog, withDb, directoryPath } from "./helpers";
import { dismissConsent, freshOrg, waitForHydration } from "./directory-kit";
import { uiEn } from "./entrant-rename-kit";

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
const range = (page: Page) => pager(page).getByTestId("players-range");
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

test("consent, an invite and a rename on the second page of a search stay there, and a rename that leaves it says where", async ({ page }) => {
  await openPlayers(page, "players-edit");
  await page.goto(`${await directoryPath(page, "players")}?q=${encodeURIComponent("Player 1")}&page=2`);
  await waitForHydration(box(page));
  const here = async (total = 100) => {
    await expect(range(page)).toHaveText(`26–50 of ${total}`);
    await expect(box(page)).toHaveValue("Player 1");
  };
  await here();
  expect(await listed(page)).toEqual(run(125, 149));

  const consent = row(page, nameAt(127)).getByRole("button", { name: uiEn["persons.consent.name"]!, exact: true });
  await expect(consent).toHaveAttribute("aria-pressed", "false");
  await consent.click();
  await expect(consent).toHaveAttribute("aria-pressed", "true");
  await here();

  await row(page, nameAt(128)).getByRole("button", { name: "Invite to claim…" }).click();
  const invite = page.getByRole("dialog", { name: `Invite ${nameAt(128)} to claim their profile` });
  await expect(invite.getByRole("heading"), "the row's actions are aligned right; its dialog is not").toHaveCSS("text-align", "left");
  await invite.getByLabel("Their email").fill(`delivered+players-list-${Date.now()}@resend.dev`);
  await invite.getByRole("button", { name: "Send invite" }).click();
  await invite.getByRole("button", { name: "Done" }).click();
  await expect(row(page, nameAt(128)).getByText(uiEn["claim.invited"]!)).toBeVisible();
  await here();

  const rename = async (from: string, to: string) => {
    await row(page, from).getByRole("button", { name: uiEn["persons.rename"]!.replace("{name}", from) }).click();
    await page.getByTestId("person-name-field").fill(to);
    await page.getByTestId("person-name-field").press("Enter");
  };
  const moved = page.getByTestId("player-renamed");
  await rename(nameAt(129), `${nameAt(129)} Junior`);
  await expect(row(page, `${nameAt(129)} Junior`)).toHaveCount(1);
  await here();
  await expect(moved, "still on the page: nothing to say").toHaveCount(0);

  // The last row of the page, so the line has to be seen from down there.
  await rename(nameAt(149), "Zed Okafor");
  await expect(row(page, nameAt(149))).toHaveCount(0);
  await here(99);
  await expect(moved).toContainText("Name changed to Zed Okafor.");
  await expect(moved).toBeInViewport({ ratio: 1 });
  const widths = [320, 768, 1280];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 720 });
    await pager(page).scrollIntoViewIfNeeded();
    await expect(moved).toBeInViewport({ ratio: 1 });
    await shot(page, "renamed", width, false);
  }
  await moved.getByRole("link", { name: uiEn["persons.added.find"] }).click();
  await expect(row(page, "Zed Okafor")).toHaveCount(1);
  await expect(box(page)).toHaveValue("Zed Okafor");
  await expect(moved).toHaveCount(0);
});

test("a player picked to merge stays picked when the page is turned", async ({ page }) => {
  await openPlayers(page, "players-carry");
  await waitForHydration(box(page));
  await row(page, nameAt(3)).getByRole("button", { name: uiEn["persons.merge"] }).click();
  await pager(page).getByRole("link", { name: uiEn["persons.pager.next"] }).click();
  await expect(range(page)).toHaveText(`26–50 of ${SEEDED}`);
  await row(page, nameAt(30)).getByRole("button", { name: uiEn["persons.keepThis"] }).click();
  const confirm = page.getByRole("dialog", { name: "Merge two records" });
  await expect(confirm.getByText("REF-0003")).toBeVisible();
  await expect(confirm.getByText("REF-0030")).toBeVisible();
  await confirm.locator('[data-affirm="1"]').check();
  await confirm.locator('[data-merge-confirm="1"]').click();
  await expect(range(page)).toHaveText(`26–50 of ${SEEDED - 1}`);
  expect(await listed(page), "003 is gone, so everyone after it moves up one").toEqual(run(27, 51));
});

test("a merge started on one page is finished on another, and a new player is found from the line that confirms them", async ({ page }) => {
  await openPlayers(page, "players-merge");
  await waitForHydration(box(page));

  await row(page, nameAt(3)).getByRole("button", { name: uiEn["persons.merge"] }).click();
  await box(page).fill(nameAt(227));
  await expect.poll(() => listed(page)).toEqual([nameAt(227)]);
  await row(page, nameAt(227)).getByRole("button", { name: uiEn["persons.keepThis"] }).click();
  const confirm = page.getByRole("dialog", { name: "Merge two records" });
  await expect(confirm.getByText("REF-0003")).toBeVisible();
  await expect(confirm.getByText("REF-0227")).toBeVisible();
  await confirm.locator('[data-affirm="1"]').check();
  await confirm.locator('[data-merge-confirm="1"]').click();
  // A merge from a row closes the window and says no more; the list is what shows it. (The "Merged into" window is the Duplicate check's.)
  await expect(confirm).toHaveCount(0);
  await expect(row(page, nameAt(227))).toHaveCount(1);

  await box(page).fill("");
  await expect(range(page)).toHaveText(`1–25 of ${SEEDED - 1}`);
  expect(await listed(page)).toEqual([...run(1, 2), ...run(4, 26)]);

  // "Zoe" sorts after every seeded player, so she lands on the last page.
  await page.getByLabel(uiEn["persons.form.fullName"]!).fill("Zoe Newcomer");
  await page.getByRole("button", { name: uiEn["persons.form.add"] }).click();
  const added = page.getByTestId("player-added");
  await expect(added).toContainText("Zoe Newcomer was added.");
  await expect(range(page)).toHaveText(`1–25 of ${SEEDED}`);
  await expect(row(page, "Zoe Newcomer")).toHaveCount(0);
  await added.getByRole("link", { name: uiEn["persons.added.find"] }).click();
  await expect(row(page, "Zoe Newcomer")).toHaveCount(1);
  await expect(box(page)).toHaveValue("Zoe Newcomer");
  await expect(added).toHaveCount(0);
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
    checked++;
  }

  await seedPlayers(orgId);
  await withDb((sql) => sql`insert into clubs (org_id, name, slug) values (${orgId}, 'Northgate Badminton Club', 'northgate-badminton-club')`);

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
