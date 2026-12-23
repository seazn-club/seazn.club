// Match Day court card, Option A (owner rulings 2026-12-22). A called court's card has ONE filled "Start match": it opens the match's
// own console, which presses its own Start once (so the tennis toss question, the division's Start popup and every refusal stay the
// console's, never a copy). Then the court card reads "In play" with the points of the game in play as its two figures (the hall TV
// court board's rule). Driven through the real page and the real server; the expected figures are read from the engine's own folded
// summary as the app stored it, and copy comes from the shipped dictionaries, never typed here.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { apiJson, expectNoHorizontalScroll, withDb } from "./helpers";
import { focusCourt, seedCalled, test } from "./match-day-court-kit";

const read = (rel: string) => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8")) as Record<string, string>;
const EN = read("../src/dictionaries/en/ui.json");
const PUB = read("../src/dictionaries/en/public.json");

test.use({ storageState: { cookies: [], origins: [] } });

async function ledgerTypes(request: APIRequestContext, fixtureId: string): Promise<string[]> {
  const res = await apiJson<{ type: string }[]>(request, `/api/v1/fixtures/${fixtureId}/events?since_seq=0`);
  expect(res.status, `ledger read failed: ${JSON.stringify(res.error)}`).toBe(200);
  return (res.data ?? []).map((e) => e.type);
}

async function expectTapTarget(page: Page, testId: string): Promise<void> {
  const box = (await page.getByTestId("md-focus").getByTestId(testId).first().boundingBox())!;
  expect(box, `${testId} is on screen`).not.toBeNull();
  expect(box.height, `${testId} is a 44px target`).toBeGreaterThanOrEqual(43.5);
}

test.describe("Match Day court card", () => {
  test("a Start from Match Day that is undone stays undone: the refresh after it does not bring the press back for a reload", async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    const seed = await seedCalled(page.request, "Undo", true);
    const focus = await focusCourt(page, seed.competitionId, seed.court);
    // Every time the router asks for the match page: to open it, then to refresh it after the Start.
    let asked = 0;
    let drawn = 0;
    let last = 0;
    const forMatchPage = (url: string) => /\/f\/\d+$/.test(new URL(url).pathname) && url.includes("_rsc=");
    page.on("request", (req) => void (forMatchPage(req.url()) && (asked++, (last = Date.now()))));
    page.on("response", (res) => void (forMatchPage(res.url()) && (drawn++, (last = Date.now()))));
    await focus.getByTestId("md-start-match").click();
    await expect.poll(() => ledgerTypes(page.request, seed.fixtureId), { timeout: 30_000 }).toEqual(["core.start"]);
    await expect.poll(() => drawn, { timeout: 30_000, message: "the page was refreshed after the Start" }).toBeGreaterThanOrEqual(2);
    // The router writes its own address as it draws the answer: a reload before that would see nothing of the fault. So: every request
    // for the page is answered, and it was quiet for a second. Not `finished()`: it can stay open for an answer the router stops reading.
    await expect
      .poll(() => asked === drawn && Date.now() - last > 1_000, { timeout: 30_000, message: "the router has settled on the refreshed page" })
      .toBe(true);
    await expect(page.getByTestId("score-pad")).toBeVisible({ timeout: 30_000 });

    const [started] = (await apiJson<{ id: string }[]>(page.request, `/api/v1/fixtures/${seed.fixtureId}/events?since_seq=0`)).data!;
    const undone = await apiJson(page.request, `/api/v1/fixtures/${seed.fixtureId}/events`, "POST", {
      expected_seq: 1,
      type: "core.void",
      payload: { event_id: started!.id },
    });
    expect(undone.status, `void: ${JSON.stringify(undone.error)}`).toBeLessThan(300);
    await page.reload({ waitUntil: "load" });
    await expect(page.getByRole("button", { name: EN["score.startMatch"]!, exact: true }), "Start waits for a person").toBeEnabled({ timeout: 30_000 });
    // Long enough for a press on arrival to have gone out.
    await page.waitForTimeout(2_000);
    expect(await ledgerTypes(page.request, seed.fixtureId)).toEqual(["core.start", "core.void"]);
    expect(new URL(page.url()).searchParams.get("start")).toBeNull();
  });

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
