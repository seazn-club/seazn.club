// WALKTHROUGH — a scorer leaves the match page inside the soft-commit hold.
//
// P0 (organiser report, staging, 2026-12): a score "looked lost" when the page was left during the hold. A held tap is durable (IndexedDB) but
// its release tick is a timer in the page's memory, so after a close or a reload the tap reached the server only when that fixture's pad was
// opened again. Leaving now commits it: `pagehide` (and a frozen page) release what is held and send it as a `keepalive` write, and the browser
// asks before the page closes while anything is unsent.
//
// Two things only a browser can show: the write really leaves a page that is going away, and the prompt really appears (and stops appearing).
// The in-app navigation half (the pad unmounting) is use-pad-pipeline.test.tsx's: no screen of this app links away from a mounted pad in a way
// a spec can rely on, and the unit suite drives the same unmount.
import { test, expect, type Page, type APIRequestContext } from "@playwright/test";
import { apiJson, fixturePath, seedRosteredFixture, TAG } from "../helpers";
import { HOLD_MS } from "../../src/components/v2/scorepad/queue";

// The page clock runs in real time until `freezeClock`; it has to be installed before the tap arms the hold's timer.
test.beforeEach(async ({ page }) => {
  await page.clock.install();
});

const pad = (page: Page) => page.locator('[data-testid="score-pad"]');
const half = (page: Page, side: "home" | "away") => pad(page).locator(`button[data-role="v3-scorebug-half"][data-side="${side}"]`);
const score = (page: Page, side: "home" | "away") => half(page, side).locator(".app-display.font-bold");

type Row = { seq: number; type: string };

async function rallies(request: APIRequestContext, fixtureId: string) {
  const res = await apiJson<Row[]>(request, `/api/v1/fixtures/${fixtureId}/events?since_seq=0`);
  expect(res.status, `ledger read failed: ${JSON.stringify(res.error)}`).toBe(200);
  return (res.data ?? []).filter((e) => e.type === "badminton.rally");
}

/** Stop the page clock where it stands, so the held tap's own release tick can never fire: whatever then reaches the ledger came from the
 *  leave, not from the hold running out. Jumped forward by a small step only (the hold has most of its window left), retried if the clock has
 *  already passed the target. */
async function freezeClock(page: Page): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    const now = await page.evaluate(() => Date.now());
    try {
      await page.clock.pauseAt(now + 100);
      return;
    } catch (error) {
      if (attempt >= 5 || !String(error).includes("past")) throw error;
    }
  }
}

async function seed(page: Page, label: string) {
  return seedRosteredFixture(page.request, {
    label: `${label} ${TAG}`,
    sportKey: "badminton",
    variantKey: "bwf",
    entrantKind: "individual",
    home: [{ fullName: `Leave Home ${TAG}` }],
    away: [{ fullName: `Leave Away ${TAG}` }],
    emitCoreStart: true,
  });
}

test("leaving the page inside the hold sends the held tap, once, with the hold's own timer unable to fire", async ({ page }) => {
  test.setTimeout(HOLD_MS + 120_000);
  const api = page.context().request; // outlives the page
  const fx = await seed(page, "Leave Pagehide");
  const url = await fixturePath(page.request, fx.fixtureId);
  await page.goto(url);
  await expect(pad(page), "the v3 pad must mount, or there is nothing to tap").toBeVisible({ timeout: 20_000 });

  await half(page, "home").click();
  await freezeClock(page);
  await expect(score(page, "home"), "the tap shows on the pad").toHaveText("1");
  expect(await rallies(api, fx.fixtureId), "premise: the tap is held, not sent").toHaveLength(0);

  // Leave. A navigation away fires `pagehide` on the pad; the clock is paused, so the hold cannot end by itself.
  await page.goto("about:blank");
  await expect
    .poll(async () => (await rallies(api, fx.fixtureId)).length, { timeout: 30_000, message: "the held tap never reached the ledger after the page was left" })
    .toBe(1);

  // Coming back: the same score, and the hold running out later sends nothing a second time.
  await page.clock.resume();
  await page.goto(url);
  await expect(score(page, "home"), "the pad shows the tap once").toHaveText("1", { timeout: 20_000 });
  await page.waitForTimeout(HOLD_MS + 1_500);
  expect((await rallies(api, fx.fixtureId)).length, "nothing was sent twice").toBe(1);
  await expect(score(page, "home")).toHaveText("1");
});

test("the browser asks before the page closes while a tap is unsent, and not once it has been sent", async ({ page }) => {
  test.setTimeout(HOLD_MS + 120_000);
  const api = page.context().request;
  const fx = await seed(page, "Leave Prompt");
  await page.goto(await fixturePath(page.request, fx.fixtureId));
  await expect(pad(page)).toBeVisible({ timeout: 20_000 });

  // Dismissing a beforeunload dialog keeps the page open.
  const dialogs: string[] = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.type());
    void dialog.dismiss();
  });

  await half(page, "home").click();
  // Stop the page clock, as the test above does: CI's hold is 3 s, and on a slow runner it ran out, and the tap went out, before the
  // browser had been closed and asked. With the clock stopped the tap stays held for as long as the asking takes.
  await freezeClock(page);
  await expect(score(page, "home")).toHaveText("1");
  expect(await rallies(api, fx.fixtureId), "premise: the tap is held, not sent").toHaveLength(0);
  // `close({ runBeforeUnload })` does not wait for the page's handlers, so the dialog and the close are both waited for.
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => dialogs, { message: "asked, while the tap was held" }).toEqual(["beforeunload"]);
  expect(await rallies(api, fx.fixtureId), "premise: the tap was still held when the browser asked").toHaveLength(0);
  await expect(score(page, "home"), "dismissing the prompt keeps the page").toHaveText("1");

  // The clock runs again: the hold runs out and the tap goes out; the page then has nothing unsent.
  await page.clock.resume();
  await expect
    .poll(async () => (await rallies(api, fx.fixtureId)).length, { timeout: HOLD_MS + 60_000, message: "the held tap never reached the ledger" })
    .toBe(1);
  await page.waitForTimeout(1_500); // the pad has taken the answer and dropped its listener
  await page.close({ runBeforeUnload: true });
  // A second prompt would be dismissed by the handler above, leaving the page open: closing is the proof it did not ask.
  await expect.poll(() => page.isClosed(), { message: "closed, unasked" }).toBe(true);
  expect(dialogs, "no second prompt: nothing was unsent").toEqual(["beforeunload"]);
});
