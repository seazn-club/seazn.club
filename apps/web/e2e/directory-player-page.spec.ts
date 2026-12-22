// A player's own page in the Directory. An organiser finds a player on the second page of a search, opens them, reads their team, their
// entries, what they last played and what is next, corrects their details, and goes back to the same place in the list. Then the
// addresses: a merged player's leads to the one who was kept, a stranger's and a broken one lead nowhere.
//
// Expected values come from what each test seeded. Sport: the generic score sport, the page is told a score and a result in words.
//
// With PLAYER_SHOTS_DIR set, the page (full and empty) and the edit dialog are written there at each width.
import { mkdirSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { apiJson, directoryPath, expectNoHorizontalScroll, failOnNativeDialog, withDb } from "./helpers";
import { dismissConsent, freshOrg, stamp, waitForHydration } from "./directory-kit";
import { GENERIC, seedPair, uiEn } from "./entrant-rename-kit";
import { division, entrants, eventStream, leagueFixtures, scheduleFixture } from "./spectator-w2-kit";

test.use({ storageState: { cookies: [], origins: [] } });
test.setTimeout(180_000);

const DAY = 86_400_000;
const TZ = "Asia/Tokyo";
const nameAt = (n: number) => `Player ${String(n).padStart(3, "0")}`;
/** Forty-three characters. */
const LONG = "Wilhelmina Featherstonehaugh-Cholmondeley J";
/** A day on the organisation's clock, as the page writes one. */
const dayIn = (iso: string, weekday = false) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: TZ, ...(weekday ? { weekday: "short" } : {}), day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
/** `days` from now at 23:30 UTC: 08:30 of the day after in Tokyo. */
const lateOn = (days: number) => `${new Date(Date.now() + days * DAY).toISOString().slice(0, 10)}T23:30:00.000Z`;

const section = (page: Page, key: string) => page.getByRole("region", { name: uiEn[key], exact: true });
const fact = (page: Page, key: string) => page.locator("dt", { hasText: new RegExp(`^${uiEn[key]}$`) }).locator("xpath=following-sibling::dd[1]");
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const button = (scope: Page | Locator, key: string) => scope.getByRole("button", { name: uiEn[key], exact: true });
const editDialog = (page: Page) => page.getByRole("dialog", { name: uiEn["persons.page.edit"], exact: true });

/** An organisation in Tokyo with these people, in the list's order. */
async function openOrg(page: Page, label: string, names: string[]): Promise<{ orgId: string; ids: string[]; players: string }> {
  failOnNativeDialog(page);
  const { orgId } = await freshOrg(page, label);
  await dismissConsent(page);
  const ids = await withDb(async (sql) => {
    await sql`update organizations set timezone = ${TZ} where id = ${orgId}`;
    const rows = await sql<{ id: string; full_name: string }[]>`
      insert into persons (org_id, full_name) select ${orgId}, unnest(${names}::text[]) returning id, full_name`;
    return names.map((n) => rows.find((r) => r.full_name === n)!.id);
  });
  return { orgId, ids, players: await directoryPath(page, "players") };
}

/** `ids[0]` in a team of a club, in a pair, and in a singles league: one match won three to one, one still to come. */
async function seedCareer(page: Page, orgId: string, ids: [string, string, string], names: [string, string, string]) {
  await withDb(async (sql) => {
    const [club] = await sql<{ id: string }[]>`
      insert into clubs (org_id, name, slug) values (${orgId}, 'Riverside Shuttlers', 'riverside-shuttlers') returning id`;
    const [team] = await sql<{ id: string }[]>`insert into teams (org_id, club_id, name) values (${orgId}, ${club!.id}, 'Riverside Mixed 1') returning id`;
    await sql`insert into team_members (team_id, person_id, org_id, squad_number, is_captain) values (${team!.id}, ${ids[0]}, ${orgId}, 9, true)`;
  });
  const comp = await apiJson<{ id: string; slug: string }>(page.request, "/api/v1/competitions", "POST", {
    name: "City Badminton Open", visibility: "private", ends_on: "2030-12-31",
  });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);
  const doubles = await division(page.request, comp.data!.id, { name: "Doubles", sport_key: "generic", variant_key: "score", config: GENERIC });
  await seedPair(page.request, doubles.id, [{ id: ids[0], name: names[0] }, { id: ids[1], name: names[1] }]);
  const singles = await division(page.request, comp.data!.id, { name: "Singles", sport_key: "generic", variant_key: "score", config: GENERIC });
  const [me, played] = await entrants(page.request, singles.id, ids.map((id, i) => ({ kind: "individual" as const, name: names[i]!, members: [id] })));
  const mine = (await leagueFixtures(page.request, singles.id)).filter(
    (f) => f.home_entrant_id && f.away_entrant_id && [f.home_entrant_id, f.away_entrant_id].includes(me!),
  );
  expect(mine, "premise: one match against each of the others").toHaveLength(2);
  const past = mine.find((f) => [f.home_entrant_id, f.away_entrant_id].includes(played!))!;
  const coming = mine.find((f) => f !== past)!;
  const [pastAt, comingAt] = [lateOn(-3), lateOn(2)];
  await scheduleFixture(page.request, past.id, pastAt);
  await scheduleFixture(page.request, coming.id, comingAt);
  const events = await eventStream(page.request, past.id);
  await events.post("generic.result", past.home_entrant_id === me ? { p1Score: 3, p2Score: 1 } : { p1Score: 1, p2Score: 3 });
  return { pastAt, comingAt };
}

const SHOTS = process.env.PLAYER_SHOTS_DIR;
async function shot(page: Page, state: string, width: number): Promise<void> {
  await expectNoHorizontalScroll(page);
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${state}-${width}.png`, fullPage: state !== "edit" });
}

test("an organiser opens a player from a search, reads what they have done, corrects them and goes back to the same place", async ({ page }) => {
  const { orgId, ids, players } = await openOrg(page, "player-page", Array.from({ length: 60 }, (_, i) => nameAt(i + 1)));
  const { pastAt, comingAt } = await seedCareer(page, orgId, [ids[29]!, ids[30]!, ids[31]!], [nameAt(30), nameAt(31), nameAt(32)]);

  await page.goto(`${players}?q=Player&page=2`);
  await expect(page.getByTestId("players-range")).toHaveText("26–50 of 60");
  await page.getByRole("table", { name: uiEn["persons.tableLabel"] }).getByRole("link", { name: nameAt(30), exact: true }).click();
  await expect(heading(page, nameAt(30))).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`${players}/${ids[29]}`);

  await expect(section(page, "persons.page.teams")).toContainText("Riverside Mixed 1");
  await expect(section(page, "persons.page.teams")).toContainText("Riverside Shuttlers");
  const entries = section(page, "persons.page.entries");
  await expect(entries.getByRole("link", { name: /Singles/ })).toContainText("City Badminton Open");
  await expect(entries).toContainText(`${nameAt(30)} & ${nameAt(31)}`);
  const recent = section(page, "persons.page.recent").getByRole("link");
  await expect(recent).toHaveCount(1);
  for (const words of [nameAt(31), uiEn["persons.page.won"]!, "3 — 1", "Singles", dayIn(pastAt)]) await expect(recent).toContainText(words);
  const next = section(page, "persons.page.next").getByRole("link");
  for (const words of [nameAt(32), "Singles", dayIn(comingAt, true), "08:30"]) await expect(next).toContainText(words);

  // Correct them. The photo route is answered here, so the picture goes to no storage.
  const photos: string[] = [];
  await page.route("**/api/v1/persons/*/photo", async (route) => {
    photos.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    await route.fulfill({ json: { ok: true, data: {} } });
  });
  await waitForHydration(button(page, "persons.page.edit"));
  await button(page, "persons.page.edit").click();
  const dialog = editDialog(page);
  await expect(dialog.getByLabel(uiEn["persons.form.fullName"]!)).toHaveValue(nameAt(30));
  const renamed = `${nameAt(30)} Junior`;
  await dialog.getByLabel(uiEn["persons.form.fullName"]!).fill(renamed);
  await dialog.getByLabel(uiEn["persons.form.dob"]!).fill("2001-02-04");
  await dialog.getByLabel(uiEn["persons.form.gender"]!).selectOption("f");
  await dialog.getByLabel(uiEn["persons.form.ref"]!).fill("RSH-0412");
  await dialog.getByLabel(uiEn["persons.form.consentName"]!).check();
  await dialog.getByLabel(uiEn["persons.form.photoAria"]!).setInputFiles({ name: "face.png", mimeType: "image/png", buffer: Buffer.from("png") });
  await button(dialog, "persons.page.save").click();
  await expect(dialog).toHaveCount(0);
  expect(photos).toEqual([`POST /api/v1/persons/${ids[29]}/photo`]);

  const corrected = async () => {
    await expect(heading(page, renamed)).toBeVisible();
    await expect(fact(page, "persons.dupes.field.dob")).toHaveText("4 Feb 2001");
    await expect(fact(page, "persons.dupes.field.gender")).toHaveText(uiEn["register.who.gender.f"]!);
    await expect(fact(page, "persons.form.ref")).toHaveText("RSH-0412");
    await expect(fact(page, "persons.page.publicName")).toHaveText(uiEn["persons.dupes.consent.on"]!);
    // The pair is named after its players, so it follows.
    await expect(section(page, "persons.page.entries")).toContainText(`${renamed} & ${nameAt(31)}`);
  };
  await corrected();
  await page.reload();
  await corrected();

  await page.getByRole("link", { name: uiEn["directory.tab.players"], exact: true }).click();
  await expect(page.getByTestId("players-range")).toHaveText("26–50 of 60");
  await expect(page.getByRole("searchbox", { name: uiEn["persons.search"] })).toHaveValue("Player");
  await expect(page.getByRole("table").getByRole("link", { name: renamed, exact: true })).toHaveCount(1);
});

test("merging keeps the player on screen and their old address leads here; a stranger's and a broken one are not found", async ({ page }) => {
  const { players, ids } = await openOrg(page, "player-merge", ["Aisha Okafor", "Aisha O.", "Zoe Ng"]);
  const [kept, gone] = [ids[0]!, ids[1]!];
  await page.goto(`${players}/${kept}?q=aisha`);
  const opener = button(page, "persons.page.merge");
  await waitForHydration(opener);
  const confirm = page.getByRole("dialog", { name: uiEn["persons.dupes.dialog.title"], exact: true });
  const pickTheOther = async () => {
    await opener.click();
    const pick = page.getByRole("dialog", { name: uiEn["persons.page.merge"], exact: true });
    await pick.getByRole("searchbox").fill("aisha o");
    await pick.getByRole("button", { name: /^Aisha O\./ }).click();
    await expect(confirm.locator(":focus")).toHaveCount(1);
  };
  // Left by keyboard: nothing is merged and the focus is back on the button, though the row that opened this dialog is gone.
  await pickTheOther();
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(opener).toBeFocused();

  await pickTheOther();
  await confirm.locator('[data-affirm="1"]').check();
  await confirm.locator('[data-merge-confirm="1"]').click();
  await expect(confirm).toHaveCount(0);
  await expect(heading(page, "Aisha Okafor")).toBeVisible();

  // The other's address, with the list it was opened from.
  await page.goto(`${players}/${gone}?q=aisha`);
  await expect(heading(page, "Aisha Okafor")).toBeVisible();
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(`${players}/${kept}?q=aisha`);

  const stranger = await withDb(async (sql) => {
    const other = `player-page-other-${stamp()}`;
    const [org] = await sql<{ id: string }[]>`insert into organizations (name, slug) values (${other}, ${other}) returning id`;
    const [row] = await sql<{ id: string }[]>`insert into persons (org_id, full_name) values (${org!.id}, 'Somebody Else') returning id`;
    return row!.id;
  });
  const statusOf = async (id: string) => (await page.request.get(`${players}/${id}`)).status();
  expect([await statusOf(kept), await statusOf(stranger), await statusOf("not-an-id")]).toEqual([200, 404, 404]);
});

test("a member without edit rights reads the page and finds nothing to press but links", async ({ page }) => {
  const { orgId, players, ids } = await openOrg(page, "player-viewer", ["Aisha Okafor"]);
  const actions = page.getByTestId("player-actions");
  await page.goto(`${players}/${ids[0]}`);
  await expect(actions.getByRole("button")).toHaveCount(3);
  await withDb((sql) => sql`update org_members set role = 'viewer' where org_id = ${orgId}`);
  await page.reload();
  await expect(heading(page, "Aisha Okafor")).toBeVisible();
  await expect(section(page, "persons.page.recent")).toBeVisible();
  await expect(actions).toHaveCount(0);
  await expect(page.locator("main").getByRole("button")).toHaveCount(0);
});

test("the page and its dialogs hold at three widths, by touch and by keyboard", async ({ page }) => {
  const names = [LONG, "Holly Grant", "Zara Ng", "Aaron Quist"];
  const { orgId, players, ids } = await openOrg(page, "player-widths", names);
  await seedCareer(page, orgId, [ids[0]!, ids[1]!, ids[2]!], [names[0]!, names[1]!, names[2]!]);
  await withDb((sql) => sql`
    update persons set dob = '2001-02-04', gender = 'f', external_ref = 'RSH-0412', consent = '{"public_name": true, "public_photo": false}' where id = ${ids[0]!}`);
  let targets = 0;
  /** Everything in here that can be pressed is 44px both ways. A label is the target of the box it holds. The shared modal's close is the
   *  one exception: 44px on a phone and 40px from 768 up, the size the owner set for it (`components/modal.tsx`, `closeSize`). */
  const touchable = async (scope: Locator, where: string, width: number) => {
    const all = await scope.locator('a:visible, button:visible, select:visible, input:not([type="checkbox"]):visible, label:has(input[type="checkbox"]):visible').all();
    expect(all.length, where).toBeGreaterThan(1);
    for (const el of all) {
      const size = (await el.boundingBox())!;
      const least = width >= 768 && (await el.getByTestId("modal-close-x").count()) === 1 ? 40 : 44;
      expect(Math.min(size.width, size.height), `${where}: ${await el.evaluate((e) => e.outerHTML.slice(0, 160))}`).toBeGreaterThanOrEqual(least);
      targets++;
    }
  };

  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${players}/${ids[0]}`);
    await expect(heading(page, LONG)).toBeVisible();
    const edit = button(page, "persons.page.edit");
    await waitForHydration(edit);
    await touchable(page.locator("main"), `the page at ${width}`, width);
    await shot(page, "full", width);

    // By keyboard: the focus goes in, stays in, and comes back. Each dialog the page opens.
    const dialogs = [
      [edit, uiEn["persons.page.edit"]!],
      [button(page, "persons.page.merge"), uiEn["persons.page.merge"]!],
      [page.getByRole("button", { name: `${uiEn["claim.invite"]}…`, exact: true }), uiEn["claim.invite.title"]!.replace("{name}", LONG)],
    ] as const;
    for (const [opener, title] of dialogs) {
      await opener.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: title, exact: true });
      await expect(dialog.locator(":focus")).toHaveCount(1);
      await touchable(dialog, `${title} at ${width}`, width);
      if (opener === edit) await shot(page, "edit", width);
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Shift+Tab");
      await expect(dialog.locator(":focus"), `${title}: Tab stays inside`).toHaveCount(1);
      await expectNoHorizontalScroll(page);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(opener, `${title}: the focus comes back`).toBeFocused();
    }

    await page.goto(`${players}/${ids[3]}`);
    for (const key of ["persons.page.noNext", "persons.page.noRecent", "persons.page.noTeams", "persons.page.noEntries"]) {
      await expect(page.getByText(uiEn[key]!, { exact: true })).toBeVisible();
    }
    await shot(page, "empty", width);
  }
  expect(targets).toBeGreaterThan(30);
});
