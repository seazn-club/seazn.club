import { test, expect } from "@playwright/test";
import { TAG, apiJson, addEntrantsViaApi, createStageAndGenerate, expectNoHorizontalScroll } from "./helpers";
import { HOLD_MS } from "../src/components/v2/scorepad/queue";
import { phoneBoardKey, phoneOption, phonePad, phoneStart, phoneStartAnswers } from "./helpers/phone-pad";

// What this file protects: on v1, carrom could not be scored over a device link at all. S13 fixed that. The pad behind the link has changed since
// (R7/A3 the v3 skin, and below 768 the phone pad), and this test still proves that a real link scores a real carrom board, end to end, on a phone.
test("carrom fixture scores a queen-covered board over a real device link", async ({ page, request }) => {
  test.setTimeout(120_000);

  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", {
    name: `Carrom ${TAG}`,
    ends_on: "2030-12-31",
    visibility: "public",
  });
  expect(comp.status, `create competition: ${JSON.stringify(comp.error)}`).toBe(201);

  const div = await apiJson<{ id: string }>(
    request,
    `/api/v1/competitions/${comp.data!.id}/divisions`,
    "POST",
    { name: "Boards", sport_key: "carrom", variant_key: "icf", config: {} },
  );
  expect(div.status, `create division: ${JSON.stringify(div.error)}`).toBe(201);
  const divisionId = div.data!.id;

  const entrants = await addEntrantsViaApi(request, divisionId, ["Meena", "Ravi"]);
  expect(entrants.status, "add entrants").toBe(201);

  const { fixtureIds } = await createStageAndGenerate(request, divisionId, { kind: "league", name: "League" });
  expect(fixtureIds.length, "a 2-entrant league generates exactly one fixture").toBe(1);
  const fixtureId = fixtureIds[0]!;
  await apiJson(request, `/api/v1/divisions/${divisionId}/start`, "POST");

  // Read the real home entrant id back off the fixture rather than assuming
  // entrant-creation order — generation is free to assign home/away by seed,
  // not by POST order (the convention every other roster-aware spec in this
  // suite follows, e.g. helpers.ts's own `seedRosteredFixture`).
  const fx = await apiJson<{ home_entrant_id: string | null }>(request, `/api/v1/fixtures/${fixtureId}`);
  expect(fx.status, "read fixture").toBe(200);
  const homeId = fx.data!.home_entrant_id;
  if (!homeId) throw new Error(`fixture ${fixtureId} has no home entrant`);

  const minted = await apiJson<{ secret: string }>(
    request,
    `/api/v1/fixtures/${fixtureId}/device-links`,
    "POST",
    { label: `Carrom ${TAG}` },
  );
  expect(minted.status, `mint device link: ${JSON.stringify(minted.error)}`).toBe(201);

  // Phone viewport: the pad and its timeline must hold 390px without page-
  // level horizontal scroll (v3/02 gate) — the same width the v1 regression
  // this test replaces was originally measured at.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/score/${minted.data!.secret}`);

  // Start asks who breaks first, because the engine takes no toss after it.
  await phoneStart(page).click();
  await expect(phoneStartAnswers(page)).toHaveCount(2);
  await phoneStartAnswers(page).first().click();
  await expect
    .poll(
      async () => {
        const res = await apiJson<{ type: string }[]>(request, `/api/v1/fixtures/${fixtureId}/events?since_seq=0`);
        return (res.data ?? []).map((e) => e.type);
      },
      { timeout: HOLD_MS + 20_000 },
    )
    .toEqual(["carrom.toss", "core.start"]);

  // The square of a side is its key: this side won the board. Then the coins left to the other side, and who covered the queen: an INDEPENDENT side
  // (Law 53(b)/(c) lets the side that lost the board cover it). The same side here, so the queen's points count.
  await expect(phoneBoardKey(page, "board-home"), "the pad opens on the device-link route").toBeVisible({ timeout: 20_000 });
  await phoneBoardKey(page, "board-home").click();
  await phoneOption(page, "4").click();
  await phoneOption(page, "home").click();

  // The board reached the REAL ledger — coins 4 x pointsPerCoin(1) + queen 3
  // (queenCapAt 22, unreached) = 7 banked to Meena's side — the server's own
  // fold accepted it, not merely that a local promise resolved.
  await expect
    .poll(
      async () => {
        const res = await apiJson<{ type: string }[]>(request, `/api/v1/fixtures/${fixtureId}/events?since_seq=0`);
        return (res.data ?? []).filter((e) => e.type === "carrom.board.summary").length;
      },
      { timeout: 20_000 },
    )
    .toBe(1);
  const ledger = await apiJson<{ type: string; payload: Record<string, unknown> }[]>(
    request,
    `/api/v1/fixtures/${fixtureId}/events?since_seq=0`,
  );
  const board = ledger.data!.find((e) => e.type === "carrom.board.summary")!;
  expect(board.payload.winner, "winner must be the real entrant clicked, not a synthetic id").toBe(homeId);
  expect(board.payload.opponentCoinsLeft).toBe(4);
  expect(board.payload.queenTo, "queen covered by the same side that won the board").toBe(homeId);

  // And it is ON SCREEN: in the square, and in the line that says what was last recorded. Copy that is in the dictionaries and never reaches the screen
  // has shipped before (a raw key past parity, tsc and 13000+ unit tests), so the words are read here, and a raw key or an unfilled brace is a failure.
  await expect(phonePad(page).locator('[data-role="phone-column"][data-side="home"] [data-role="phone-square-face"]')).toContainText("7");
  await expect(phonePad(page).locator('[data-role="phone-last"]')).toContainText(/Board · (Meena|Ravi) · 4 coins \+ queen · 7 points/);
  const bodyText = await page.locator("body").innerText();
  expect(bodyText, "no raw pad.carrom.* key ever reaches the screen").not.toMatch(/pad\.carrom\.[a-zA-Z.]+/);
  expect(bodyText, "no unresolved i18n template brace reaches the screen").not.toMatch(/\{[a-zA-Z]+\}/);

  await expect(page.getByText(/unknown event/i)).toHaveCount(0);
  await expectNoHorizontalScroll(page);
});
