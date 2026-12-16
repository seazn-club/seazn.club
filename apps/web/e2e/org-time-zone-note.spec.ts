// One time zone, the organisation's (batch Task 16, #95): an organisation with no zone is asked AFTER landing, by a note, and once it
// answers every time on every screen is read on that one clock - the board's rows, the printed scorer sheet - whatever zone the browser
// is in. Driven on an organisation of its OWN (the shared e2e organisation's zone must never move), with the browser pinned to
// Pacific/Auckland: a zone that is neither UTC (what the screen says before the answer) nor the organisation's second answer
// (Europe/Madrid), so a time read on the browser's clock cannot pass for either.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import {
  apiJson,
  competitionPath,
  divisionPath,
  expectNoHorizontalScroll,
  invalidateOrgEntitlements,
  orgTimezoneSql,
  seedScoredDivision,
  setFixtureScheduledAtSql,
  setOrgPlanBySql,
} from "./helpers";
import { dismissConsent, freshOrg } from "./directory-kit";
import { pdfTextRuns } from "./pdf-uris";

// Pictures of the note, only when asked for (TZN_SHOTS_DIR): the competition-wide board at 1280 and 320.
const SHOTS_DIR = process.env.TZN_SHOTS_DIR ?? "";

const BROWSER_ZONE = "Pacific/Auckland";
const SECOND_ZONE = "Europe/Madrid";

/** "HH:MM" on a zone's clock, worked out here by Intl in the runner - never read back from the page. */
const face = (at: Date, timeZone: string): string =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(at);
/** The calendar day (YYYY-MM-DD) on a zone's clock. */
const dayOn = (at: Date, timeZone: string): string =>
  new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).format(at);

/** The note fits inside the viewport at 1280 and at 320 (the page itself never scrolls sideways), and is pictured when asked for. */
async function noteFitsAndShot(page: Page, name: string): Promise<void> {
  const note = page.getByTestId("time-zone-note");
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const box = await note.boundingBox();
    expect(box, `the note is on screen at ${width}`).not.toBeNull();
    expect(box!.x + box!.width, `the note fits the viewport at ${width}`).toBeLessThanOrEqual(width);
    if (SHOTS_DIR !== "") {
      mkdirSync(SHOTS_DIR, { recursive: true });
      await page.screenshot({ path: join(SHOTS_DIR, `${name}-${width}.png`), fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

/** The start time the board's grid prints on the card of one match (the card says the stored start, on the organisation's clock). */
async function boardRowTime(page: Page, fixtureId: string): Promise<string> {
  const card = page.locator(`[data-fixture-id="${fixtureId}"]`).first();
  await expect(card, "the match is on the board's grid").toBeVisible({ timeout: 30_000 });
  const time = /\b(\d{2}:\d{2})\b/.exec(await card.innerText())?.[1];
  expect(time, "the card prints its start time").toBeTruthy();
  return time!;
}

/** Every text the printed scorer sheet for `date` holds. */
async function sheetTexts(page: Page, competitionId: string, date: string): Promise<string[]> {
  const res = await page.request.post(`/api/v1/competitions/${competitionId}/exports/scorer-sheets`, {
    headers: { "Content-Type": "application/json" },
    data: { date },
  });
  expect(res.status(), `printing the sheets for ${date}: ${await res.text().catch(() => "")}`).toBe(200);
  return pdfTextRuns(Buffer.from(await res.body())).map((r) => r.text);
}

test.describe("the organisation's time zone, asked after landing", () => {
  test("land with no zone, press Use, and the board and the printed sheet read the same time - on the organisation's clock, not the browser's", async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const context = await browser.newContext({
      storageState: { cookies: [], origins: [] },
      viewport: { width: 1280, height: 900 },
      timezoneId: BROWSER_ZONE,
    });
    try {
      const page = await context.newPage();
      const { orgId } = await freshOrg(page, "tzn");
      await dismissConsent(page);
      // A new organiser meets the welcome tour on the landing page; it is not what this spec is about (auth.setup.ts does the same).
      await page.request.post("/api/tour", { data: {} });
      await setOrgPlanBySql({ orgId }, "pro");
      await invalidateOrgEntitlements(page.request, orgId);
      expect(await orgTimezoneSql(orgId), "premise: the new organisation has no zone").toBeNull();

      // One real upcoming match, at 06:00 UTC three days on: three different faces on the three clocks, all on one calendar day.
      const seeded = await seedScoredDivision(page.request, ["Ada", "Bo", "Cy", "Di"], { decide: false });
      const listed = await apiJson<{ id: string }[]>(page.request, `/api/v1/divisions/${seeded.divisionId}/fixtures`);
      const fixtureId = listed.data![0]!.id;
      const now = new Date();
      const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 3, 6, 0));
      await setFixtureScheduledAtSql(fixtureId, at.toISOString());
      // The seed's other matches sit on a past day the board would open on: leave this one alone on the board.
      for (const other of listed.data!.slice(1)) await setFixtureScheduledAtSql(other.id, null);
      const [utc, auckland, madrid] = [face(at, "UTC"), face(at, BROWSER_ZONE), face(at, SECOND_ZONE)];
      expect(new Set([utc, auckland, madrid]).size, "anti-vacuity: the three clocks read three different times").toBe(3);
      expect(new Set([dayOn(at, "UTC"), dayOn(at, BROWSER_ZONE), dayOn(at, SECOND_ZONE)]).size, "and on one calendar day").toBe(1);

      // Before the answer: the Schedule tab carries the note, and the board reads UTC.
      const schedule = await divisionPath(page.request, seeded.divisionId, "/schedule");
      await page.goto(schedule);
      const note = page.getByTestId("time-zone-note");
      await expect(note, "the Schedule tab asks").toBeVisible({ timeout: 30_000 });
      expect(await boardRowTime(page, fixtureId), "no zone yet: the board is on UTC").toBe(utc);

      // The competition-wide board reads the same one clock, so it asks too.
      await page.goto(await competitionPath(page.request, seeded.competitionId, "/schedule"));
      await expect(page.getByTestId("time-zone-note"), "the competition-wide board asks").toBeVisible({ timeout: 30_000 });
      await noteFitsAndShot(page, "7-competition-note");

      // The landing page asks too; the browser's zone is offered, and the example is the real match, both ways, before anything is saved.
      await page.goto("/o/" + (await orgSlug(page, orgId)));
      await expect(note).toBeVisible({ timeout: 30_000 });
      const use = note.getByTestId("time-zone-note-use");
      await expect(use, "the browser's own zone is offered").toContainText(BROWSER_ZONE);
      await use.click();
      const example = note.getByTestId("time-zone-note-example");
      await expect(example).toContainText(utc);
      await expect(example).toContainText(auckland);
      // The step changed under the pressed button: focus is on the new step's heading (never the page), and the live region says it.
      await expect(note.getByRole("heading"), "focus moves to the new step's heading").toBeFocused();
      await expect(note.getByTestId("time-zone-note-status"), "the new step is announced").toContainText(auckland);
      expect(await orgTimezoneSql(orgId), "nothing is saved until it is confirmed").toBeNull();
      await expectNoHorizontalScroll(page);
      await note.getByTestId("time-zone-note-confirm").click();
      await expect(note, "the note goes once a zone is set").toHaveCount(0, { timeout: 30_000 });
      expect(await orgTimezoneSql(orgId)).toBe(BROWSER_ZONE);

      // After: no note on the Schedule tab, and the board and the printed sheet read the SAME time.
      await page.goto(schedule);
      await expect(page.getByTestId("schedule-tab-board")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId("time-zone-note")).toHaveCount(0);
      expect(await boardRowTime(page, fixtureId), "the board reads the organisation's zone").toBe(auckland);
      expect(await sheetTexts(page, seeded.competitionId, dayOn(at, BROWSER_ZONE)), "the printed sheet reads the same time").toContain(auckland);

      // The organisation moves elsewhere while the browser stays in Auckland: the board and the sheet follow the organisation, not the browser.
      const moved = await apiJson(page.request, `/api/orgs/${orgId}`, "PATCH", { timezone: SECOND_ZONE });
      expect(moved.status, JSON.stringify(moved.error)).toBe(200);
      await page.goto(schedule);
      expect(await boardRowTime(page, fixtureId), "a browser-local reading would still say Auckland").toBe(madrid);
      const printed = await sheetTexts(page, seeded.competitionId, dayOn(at, SECOND_ZONE));
      expect(printed).toContain(madrid);
      expect(printed, "and the sheet no longer says the old clock").not.toContain(auckland);
    } finally {
      await context.close();
    }
  });
});

async function orgSlug(page: Page, orgId: string): Promise<string> {
  const orgs = await apiJson<{ id: string; slug: string }[]>(page.request, "/api/orgs");
  return orgs.data!.find((o) => o.id === orgId)!.slug;
}
