// Start match in a division nobody has started (owner ruling 2026-12-22). Before this, the press posted `core.start` and the
// scoring door refused it (422 WRONG_PHASE, division_not_started): the organiser had to leave the match, find the division's
// Start, and come back. Now the press opens the division's own Start confirmation; on confirm the division starts and then the
// match does, and Cancel changes nothing. Driven through the real page and the real server, read back from the API: the
// division's status and the match's ledger. Copy comes from the shipped dictionary, never typed here.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect, type APIRequestContext } from "@playwright/test";
import { apiJson, fixturePath, seedRosteredFixture, TAG, type RosteredFixture } from "./helpers";

const EN = JSON.parse(readFileSync(fileURLToPath(new URL("../src/dictionaries/en/ui.json", import.meta.url)), "utf8")) as Record<
  string,
  string
>;

async function divisionStatus(request: APIRequestContext, divisionId: string): Promise<string> {
  const res = await apiJson<{ status: string }>(request, `/api/v1/divisions/${divisionId}`);
  expect(res.status, `division read failed: ${JSON.stringify(res.error)}`).toBe(200);
  return res.data!.status;
}

async function ledgerTypes(request: APIRequestContext, fixtureId: string): Promise<string[]> {
  const res = await apiJson<{ type: string }[]>(request, `/api/v1/fixtures/${fixtureId}/events?since_seq=0`);
  expect(res.status, `ledger read failed: ${JSON.stringify(res.error)}`).toBe(200);
  return (res.data ?? []).map((e) => e.type);
}

/** A badminton singles match in a division left in setup (Draft): its fixtures exist, nobody has started it. One sport, on
 *  purpose: the gate reads the division's status and the organiser's right, never the sport (the unit table covers the rule). */
async function seedUnstarted(request: APIRequestContext, label: string): Promise<RosteredFixture> {
  const fx = await seedRosteredFixture(request, {
    label,
    sportKey: "badminton",
    variantKey: "bwf",
    entrantKind: "individual",
    home: [{ fullName: `${label} Home` }],
    away: [{ fullName: `${label} Away` }],
    startDivision: false,
  });
  expect(await divisionStatus(request, fx.divisionId), "premise: nobody has started the division").toBe("setup");
  return fx;
}

test.describe("Start match in a division nobody has started", () => {
  test("asks to start the division first, then starts the division and the match", async ({ page }) => {
    test.setTimeout(120_000);
    const fx = await seedUnstarted(page.request, `SFM Go ${TAG}`);
    await page.goto(await fixturePath(page.request, fx.fixtureId));

    await page.getByTestId("score-start-match").click();
    const dialog = page.getByTestId("start-confirm");
    await expect(dialog, "Start match opens the division's Start confirmation").toBeVisible();
    await expect(dialog).toContainText(EN["launch.confirm.title"]!);
    await expect(dialog.getByTestId("start-confirm-from-match")).toHaveText(EN["launch.confirm.fromMatch"]!);
    await expect(dialog.getByTestId("start-confirm-confirm")).toHaveText(EN["launch.start"]!);
    expect(await ledgerTypes(page.request, fx.fixtureId), "nothing is sent before the confirm").toEqual([]);

    await dialog.getByTestId("start-confirm-confirm").click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => divisionStatus(page.request, fx.divisionId), { timeout: 30_000 }).toBe("active");
    await expect
      .poll(() => ledgerTypes(page.request, fx.fixtureId), { timeout: 30_000, message: "the match started after the division" })
      .toEqual(["core.start"]);
    await expect(page.getByTestId("score-start-match"), "the match is live: no Start match left").toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId("score-pad"), "and its pad is up").toBeVisible();
  });

  test("Cancel leaves the division unstarted and sends nothing", async ({ page }) => {
    const fx = await seedUnstarted(page.request, `SFM Cancel ${TAG}`);
    await page.goto(await fixturePath(page.request, fx.fixtureId));

    await page.getByTestId("score-start-match").click();
    const dialog = page.getByTestId("start-confirm");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("start-confirm-cancel").click();
    await expect(dialog).toHaveCount(0);

    await expect(page.getByTestId("score-start-match"), "Start match is offered again").toBeVisible();
    expect(await divisionStatus(page.request, fx.divisionId), "the division is still unstarted").toBe("setup");
    expect(await ledgerTypes(page.request, fx.fixtureId), "no event was sent").toEqual([]);
  });
});
