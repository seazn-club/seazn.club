// Match Day court card, Option A (owner rulings 2026-12-22). A called court's card has ONE filled "Start match": it opens the match's
// own console, which presses its own Start once (so the tennis toss question, the division's Start popup and every refusal stay the
// console's, never a copy). Then the court card reads "In play" with the points of the game in play as its two figures (the hall TV
// court board's rule). Driven through the real page and the real server; the expected figures are read from the engine's own folded
// summary as the app stored it, and copy comes from the shipped dictionaries, never typed here.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test as base, expect, type APIRequestContext, type Page } from "@playwright/test";
import {
  TAG,
  addEntrantsViaApi,
  apiJson,
  competitionPath,
  createStageAndGenerate,
  expectNoHorizontalScroll,
  invalidateOrgEntitlements,
  seedVenueWithCourts,
  setOrgPlanBySql,
  withDb,
} from "./helpers";
import { dismissConsent, freshOrg } from "./directory-kit";
import { middayZoneFor, withinToday } from "./midday-zone";

const read = (rel: string) => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8")) as Record<string, string>;
const EN = read("../src/dictionaries/en/ui.json");
const PUB = read("../src/dictionaries/en/public.json");

/** Each test on an organisation of its own (Pro) in the zone where the real clock reads midday, as match-day.spec.ts does: the
 *  board's "today" is the organisation's. */
const test = base.extend({
  page: [
    async ({ page }, provide) => {
      const { orgId } = await freshOrg(page, "mdcard");
      await dismissConsent(page);
      await page.request.post("/api/tour", { data: {} });
      await setOrgPlanBySql({ orgId }, "pro");
      await invalidateOrgEntitlements(page.request, orgId);
      await withDb((sql) => sql`update organizations set timezone = ${middayZoneFor(Date.now())} where id = ${orgId}`);
      await provide(page);
    },
    { scope: "test", timeout: 120_000 },
  ],
});
test.use({ storageState: { cookies: [], origins: [] } });

interface CalledSeed {
  competitionId: string;
  divisionId: string;
  fixtureId: string;
  court: string;
  home: string;
  away: string;
}

/** One badminton singles match called to a court (through the call route, as the board's Call does). `started` says whether the
 *  division was started first; one sport on purpose: the card's rule per sport is swept in court-card-score.test.ts. */
async function seedCalled(request: APIRequestContext, label: string, started: boolean): Promise<CalledSeed> {
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `Court card ${label} ${TAG}`,
    visibility: "public",
  });
  if (comp.status >= 300 || !comp.data) throw new Error(`competition → ${comp.status} ${JSON.stringify(comp.error)}`);
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data.id}/divisions`, "POST", {
    name: "Open badminton",
    sport_key: "badminton",
    variant_key: "bwf",
  });
  if (div.status >= 300 || !div.data) throw new Error(`division → ${div.status} ${JSON.stringify(div.error)}`);
  const divisionId = div.data.id;
  const nonce = Math.random().toString(36).slice(2, 7);
  const ents = await addEntrantsViaApi(request, divisionId, [`Ana ${label} ${nonce}`, `Ben ${label} ${nonce}`]);
  if (ents.status >= 300 || ents.ids.length !== 2) throw new Error(`entrants → ${ents.status}`);
  const { fixtureIds } = await createStageAndGenerate(request, divisionId);
  if (started) {
    const s = await apiJson(request, `/api/v1/divisions/${divisionId}/start`, "POST");
    expect(s.status, `division start: ${JSON.stringify(s.error)}`).toBeLessThan(300);
  }
  const { courts } = await seedVenueWithCourts(request, [`CC ${label} ${nonce} ${TAG}`]);
  const court = courts[0]!;
  const settings = await apiJson(request, `/api/v1/divisions/${divisionId}/schedule-settings`, "PUT", {
    config: { matchMinutes: 30, courts: [court.id] },
  });
  expect(settings.status, `schedule settings: ${JSON.stringify(settings.error)}`).toBeLessThan(300);
  const fixtureId = fixtureIds[0]!;
  const now = Date.now();
  await withDb((sql) => sql`update fixtures set scheduled_at = ${withinToday(now, middayZoneFor(now))(5)} where id = ${fixtureId}`);
  const call = await apiJson(request, `/api/v1/fixtures/${fixtureId}/call`, "POST", { court_id: court.id });
  expect(call.status, `call: ${JSON.stringify(call.error)}`).toBeLessThan(300);
  const status = await apiJson<{ status: string }>(request, `/api/v1/divisions/${divisionId}`);
  expect(status.data!.status, "premise: the division is in the state the test names").toBe(started ? "active" : "setup");
  return { competitionId: comp.data.id, divisionId, fixtureId, court: court.name, home: ents.ids[0]!, away: ents.ids[1]! };
}

async function ledgerTypes(request: APIRequestContext, fixtureId: string): Promise<string[]> {
  const res = await apiJson<{ type: string }[]>(request, `/api/v1/fixtures/${fixtureId}/events?since_seq=0`);
  expect(res.status, `ledger read failed: ${JSON.stringify(res.error)}`).toBe(200);
  return (res.data ?? []).map((e) => e.type);
}

/** The Match Day board with `court` focused (a phone opens it from the list; wider screens may have it focused already). */
async function focusCourt(page: Page, competitionId: string, court: string) {
  await page.goto(await competitionPath(page.request, competitionId, "/match-day"), { waitUntil: "load" });
  await page.getByTestId("md-court-row").filter({ hasText: court }).click();
  const focus = page.getByTestId("md-focus");
  await expect(focus).toBeVisible();
  return focus;
}

async function expectTapTarget(page: Page, testId: string): Promise<void> {
  const box = (await page.getByTestId("md-focus").getByTestId(testId).first().boundingBox())!;
  expect(box, `${testId} is on screen`).not.toBeNull();
  expect(box.height, `${testId} is a 44px target`).toBeGreaterThanOrEqual(43.5);
}

test.describe("Match Day court card", () => {
  test("a called court: Start match starts it on the pad (division started, no popup), then the card reads In play with the game's points", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    const seed = await seedCalled(page.request, "Go", true);
    const focus = await focusCourt(page, seed.competitionId, seed.court);
    await expect(focus).toHaveAttribute("data-state", "called");

    // The called card: one filled Start match, Undo as a small text link, Court tools holding the rest.
    const start = focus.getByTestId("md-start-match");
    await expect(start).toHaveText(EN["matchDay.called.start"]!);
    await expect(focus.getByTestId("md-undo-call")).toHaveText(EN["matchDay.called.undo"]!);
    await expectTapTarget(page, "md-start-match");
    await expectTapTarget(page, "md-undo-call");
    const toggle = focus.getByTestId("md-court-tools-toggle");
    await expect(toggle).toHaveText(EN["matchDay.tools.label"]!);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(focus.getByTestId("md-scoring-link")).toBeVisible();
    await expect(focus.getByTestId("md-tools-open-pad")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(toggle).toBeFocused();
    expect(await ledgerTypes(page.request, seed.fixtureId), "nothing is sent before the press").toEqual([]);

    await start.click();
    await page.waitForURL(/\/f\/\d+/);
    await expect
      .poll(() => ledgerTypes(page.request, seed.fixtureId), { timeout: 30_000, message: "the press started the match" })
      .toEqual(["core.start"]);
    await expect(page.getByTestId("start-confirm"), "a started division asks nothing").toHaveCount(0);
    await expect(page.getByTestId("score-pad")).toBeVisible({ timeout: 30_000 });
    expect(new URL(page.url()).searchParams.get("start"), "the one-shot start leaves the address").toBeNull();

    // Score through the API, each event on the last one's seq: 3-1 in game 1.
    let seq = (await apiJson<{ seq: number }[]>(page.request, `/api/v1/fixtures/${seed.fixtureId}/events?since_seq=0`)).data!.length;
    for (const wonBy of [seed.home, seed.away, seed.home, seed.home]) {
      const res = await apiJson<{ seq: number }>(page.request, `/api/v1/fixtures/${seed.fixtureId}/events`, "POST", {
        expected_seq: seq,
        type: "badminton.rally",
        payload: { wonBy },
      });
      expect(res.status, `rally: ${JSON.stringify(res.error)}`).toBeLessThan(300);
      seq = res.data!.seq;
    }
    // The oracle: the engine's folded summary as stored - the open game's points, home then away.
    const rows = await withDb(
      (sql) => sql<{ summary: { detail: { sets: { home: number; away: number; closed: boolean }[] } } }[]>`
        select summary from match_states where fixture_id = ${seed.fixtureId}`,
    );
    const open = rows[0]!.summary.detail.sets.find((s) => !s.closed)!;
    expect([open.home, open.away], "premise: the rallies landed").toEqual([3, 1]);

    const card = (await focusCourt(page, seed.competitionId, seed.court)).getByTestId("md-scoreboard");
    await expect(page.getByTestId("md-focus")).toHaveAttribute("data-state", "playing");
    await expect(card.locator('[data-md-status="in_play"]')).toHaveText(PUB["matchCentre.status.in_play"]!);
    await expect(card.locator('[data-md-figure="home"]')).toHaveText(String(open.home));
    await expect(card.locator('[data-md-figure="away"]')).toHaveText(String(open.away));
    await expect(card.getByTestId("md-score-line")).toHaveText(`${PUB["matchCentre.games"]} 0–0`);
    // Open pad is on the live card only - not in Court tools while live.
    await expect(card.getByTestId("md-open-pad")).toHaveText(EN["matchDay.focus.openPad"]!);
    await expectTapTarget(page, "md-open-pad");
    await page.getByTestId("md-court-tools-toggle").click();
    await expect(page.getByTestId("md-scoring-link")).toBeVisible();
    await expect(page.getByTestId("md-tools-open-pad")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expectNoHorizontalScroll(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(card).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  test("a called court in a division nobody has started: Start match opens the division's Start popup OVER Match Day; Cancel stays, Confirm starts both", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const seed = await seedCalled(page.request, "Ask", false);
    const focus = await focusCourt(page, seed.competitionId, seed.court);
    await expect(focus).toHaveAttribute("data-state", "called");
    const matchDayUrl = page.url();
    const starts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && /\/api\/v1\/divisions\/[^/]+\/start$/.test(new URL(r.url()).pathname)) starts.push(r.url());
    });

    await focus.getByTestId("md-start-match").click();
    const dialog = page.getByTestId("start-confirm");
    await expect(dialog, "the card's press opens the division's Start confirmation").toBeVisible();
    await expect(dialog.getByTestId("start-confirm-from-match")).toHaveText(EN["launch.confirm.fromMatch"]!);
    expect(page.url(), "the popup is over Match Day: the address has not moved").toBe(matchDayUrl);

    // Cancel: nothing sent, the organiser stays on Match Day and the match stays called.
    await dialog.getByTestId("start-confirm-cancel").click();
    await expect(dialog).toHaveCount(0);
    expect(page.url(), "Cancel keeps the organiser on Match Day").toBe(matchDayUrl);
    await expect(focus, "the match is still called").toHaveAttribute("data-state", "called");
    await expect(focus.getByTestId("md-called-panel")).toBeVisible();
    await expect(focus.getByTestId("md-start-match"), "focus returns to Start match").toBeFocused();
    expect(starts, "Cancel posted no start").toEqual([]);
    const still = await apiJson<{ status: string }>(page.request, `/api/v1/divisions/${seed.divisionId}`);
    expect(still.data!.status, "the division is still unstarted").toBe("setup");
    expect(await ledgerTypes(page.request, seed.fixtureId), "no event was sent").toEqual([]);

    // Confirm: the division starts, then the pad opens and starts the match, as the card's plain press does.
    await focus.getByTestId("md-start-match").click();
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("start-confirm-confirm").click();
    await page.waitForURL(/\/f\/\d+/, { timeout: 60_000 });
    expect(starts.length, "one start of the division").toBe(1);
    await expect
      .poll(() => ledgerTypes(page.request, seed.fixtureId), { timeout: 30_000, message: "the pad started the match" })
      .toEqual(["core.start"]);
    const now = await apiJson<{ status: string }>(page.request, `/api/v1/divisions/${seed.divisionId}`);
    expect(now.data!.status, "the division started").toBe("active");
    await expect(page.getByTestId("start-confirm"), "the pad asks nothing more").toHaveCount(0);
  });
});
