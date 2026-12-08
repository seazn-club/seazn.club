// WALKTHROUGH — the server saves a rally and the answer never reaches the phone.
//
// While the rally is still queued, a live read brings its row in. Two things must
// hold on a real pad against the real server: the rally is not shown twice, and the
// NEXT rally still reaches the ledger. The second is the one that failed: it was
// stamped one past the ledger's end, answered 409, and stayed on the phone, with
// everything behind it, reloads included.
//
// `rows without a key` is a pad that cannot tell the landed row is its own (an older
// server, or any other road to a stamp past the end): it must still free the stamp.
import { test, expect, type Page, type APIRequestContext } from "@playwright/test";
import { apiJson, fixturePath, seedRosteredFixture, TAG } from "../helpers";
import { HOLD_MS } from "../../src/components/v2/scorepad/queue";

// Two held taps, one wait for a live read (a poll is 15 s apart where realtime is off)
// and the resend backoff. Derived from the real hold (AGENTS.md failure class 20).
const READ_MS = 45_000;
const LAND_MS = HOLD_MS + 70_000;
const BUDGET_MS = 90_000 + READ_MS + LAND_MS + 2 * HOLD_MS;

const EVENTS = /\/api\/v1\/fixtures\/[^/]+\/events(\?.*)?$/;
const pad = (page: Page) => page.locator('[data-testid="score-pad"]');
const half = (page: Page, side: "home" | "away") => pad(page).locator(`button[data-role="v3-scorebug-half"][data-side="${side}"]`);
const score = (page: Page, side: "home" | "away") => half(page, side).locator(".app-display.font-bold");

type Row = { seq: number; type: string; idempotency_key?: string | null };

async function rallies(request: APIRequestContext, fixtureId: string) {
  const res = await apiJson<Row[]>(request, `/api/v1/fixtures/${fixtureId}/events?since_seq=0`);
  expect(res.status, `ledger read failed: ${JSON.stringify(res.error)}`).toBe(200);
  return (res.data ?? []).filter((e) => e.type === "badminton.rally");
}

for (const keyed of [true, false]) {
  test(`a rally whose answer is lost does not strand the next one (rows ${keyed ? "with their key" : "without a key"})`, async ({ page }) => {
    test.setTimeout(BUDGET_MS);
    const fx = await seedRosteredFixture(page.request, {
      label: `Lost Answer ${keyed ? "K" : "N"} ${TAG}`,
      sportKey: "badminton",
      variantKey: "bwf",
      entrantKind: "individual",
      home: [{ fullName: `Lost Home ${TAG}` }],
      away: [{ fullName: `Lost Away ${TAG}` }],
      emitCoreStart: true,
    });

    // The first write reaches the server and its answer is dropped; writes then fail until the line is back.
    let lineDown = false;
    let lostKey: string | null = null;
    let readBroughtItIn = false;
    const writes: { key: string; expected: number; status: number }[] = [];
    await page.route(EVENTS, async (route) => {
      const request = route.request();
      if (request.method() === "GET") {
        const response = await route.fetch();
        const body = (await response.json()) as { data?: Row[] };
        const rows = body.data ?? [];
        // Seen by type: the key is what this test may strip.
        const hasRally = lostKey !== null && rows.some((r) => r.type === "badminton.rally");
        if (!keyed) for (const r of rows) delete r.idempotency_key;
        await route.fulfill({ response, json: body });
        if (hasRally) readBroughtItIn = true;
        return;
      }
      const sent = request.postDataJSON() as { idempotency_key: string; expected_seq: number };
      if (lostKey === null) {
        const response = await route.fetch();
        expect(response.status(), "premise: the server wrote the first rally").toBe(201);
        lostKey = sent.idempotency_key;
        lineDown = true;
        return route.abort("connectionreset");
      }
      if (lineDown) return route.abort("connectionreset");
      const response = await route.fetch();
      writes.push({ key: sent.idempotency_key, expected: sent.expected_seq, status: response.status() });
      return route.fulfill({ response });
    });

    const url = await fixturePath(page.request, fx.fixtureId);
    await page.goto(url);
    await expect(pad(page), "the v3 pad must mount, or there is nothing to tap").toBeVisible({ timeout: 20_000 });

    await half(page, "home").click();
    await expect
      .poll(() => readBroughtItIn, { timeout: READ_MS, message: "premise: no live read brought the landed rally in" })
      .toBe(true);
    // The read is applied a moment after it is answered.
    await page.waitForTimeout(1_000);
    // With the key the pad knows its own rally: shown once. Without it the same rally is on screen twice, which is also
    // the proof that the read was applied before the next tap is stamped.
    await expect(score(page, "home")).toHaveText(keyed ? "1" : "2");

    await half(page, "away").click();
    await expect(score(page, "away")).toHaveText("1");
    await expect(score(page, "home")).toHaveText(keyed ? "1" : "2");
    lineDown = false;

    await expect
      .poll(async () => (await rallies(page.request, fx.fixtureId)).length, { timeout: LAND_MS, message: "the next rally never reached the ledger" })
      .toBe(2);
    expect((await rallies(page.request, fx.fixtureId)).map((r) => r.seq)).toEqual([2, 3]);

    const second = writes.filter((w) => w.key !== lostKey);
    expect(second.length, "anti-vacuity: the second rally's writes were seen").toBeGreaterThan(0);
    // Stamped right the first time with the key; without it, refused past the end and then resent at the end.
    expect(second.map((w) => w.status)).toEqual(keyed ? [201] : [409, 201]);

    await expect(score(page, "home")).toHaveText("1");
    await expect(score(page, "away")).toHaveText("1");

    // Nothing is left on the phone: a reload shows the same score and writes nothing more.
    const before = writes.length;
    await page.reload();
    await expect(score(page, "home")).toHaveText("1", { timeout: 20_000 });
    await expect(score(page, "away")).toHaveText("1");
    expect(writes.length, "a reload found nothing queued to send").toBe(before);
  });
}
