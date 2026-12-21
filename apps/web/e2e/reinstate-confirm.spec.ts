import { expect, test, type APIRequestContext } from "@playwright/test";
import { TAG, addEntrantsViaApi, apiJson, createStageAndGenerate, divisionPath, expectNoHorizontalScroll } from "./helpers";
import { fill } from "./match-room-kit";
import { dismissCookieBanner } from "./scorepad-a11y-kit";
import enCommon from "../src/dictionaries/en/common.json" with { type: "json" };

// P2 #256 and #259, through the organiser's own hands on the Entrants tab of a started league.
//   #256: Reinstate asks first, and says what it does (the dictionary's body, never retyped here); Cancel changes nothing. The
//         dialog fits the screen at 320, 768 and 1280 with no horizontal page scroll.
//   #259: a paid (confirmed) entry withdrawn and then reinstated comes back Confirmed, not Registered.
// Single sport on purpose (generic): the dialog and the PATCH it sends carry no sport; the per-format behaviour is the unit and
// DB suites' (reinstate-restores-status.test.ts, entrants-panel-knockout-late.test.tsx).

const STEP_MS = 20_000;
const GENERIC_CONFIG = { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false };
const WIDTHS = [1280, 768, 320] as const;

async function startedLeague(request: APIRequestContext) {
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `Reinstate ${TAG}`, visibility: "private" });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
    name: "Open",
    sport_key: "generic",
    variant_key: "score",
    config: GENERIC_CONFIG,
  });
  expect(div.status, JSON.stringify(div.error)).toBe(201);
  const names = ["Paid", "B", "C", "D"].map((n) => `${n} player ${TAG}`);
  const added = await addEntrantsViaApi(request, div.data!.id, names, "individual");
  expect(added.ids).toHaveLength(4);
  await createStageAndGenerate(request, div.data!.id, { kind: "league", name: "League" });
  const started = await apiJson(request, `/api/v1/divisions/${div.data!.id}/start`, "POST");
  expect(started.status, `start: ${JSON.stringify(started.error)}`).toBe(200);
  return { divisionId: div.data!.id, paidId: added.ids[0]!, paidName: names[0]! };
}

test("Reinstate asks first and says what it does; confirmed, a paid entry comes back Confirmed (P2 #256, #259)", async ({ page, request }) => {
  test.setTimeout(180_000);
  const d = await startedLeague(request);
  expect((await apiJson(request, `/api/v1/entrants/${d.paidId}`, "PATCH", { status: "confirmed" })).status, "the entry is paid: confirmed").toBe(200);
  expect((await apiJson(request, `/api/v1/entrants/${d.paidId}/withdraw`, "POST", {})).status, "withdrawn").toBe(200);

  const path = await divisionPath(request, d.divisionId, "?tab=entrants");
  let checked = 0;
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(path);
    await dismissCookieBanner(page);
    const row = page.locator("tbody tr").filter({ hasText: d.paidName });
    await expect(row, `${width}: one row for the withdrawn entry`).toHaveCount(1, { timeout: STEP_MS });
    await expect(row.locator("[data-entrant-status]").first()).toHaveAttribute("data-entrant-status", "withdrawn");
    await row.getByTestId("entrant-row-reinstate").click();
    const dialog = page.getByRole("alertdialog", { name: fill("confirm.reinstateEntrant.title", { name: d.paidName }) });
    await expect(dialog, `${width}: Reinstate asks first`).toBeVisible({ timeout: STEP_MS });
    await expect(dialog, `${width}: and says what it does`).toContainText(fill("confirm.reinstateEntrant.body", {}));
    const box = await dialog.boundingBox();
    expect(box, `${width}: the dialog is laid out`).not.toBeNull();
    expect(box!.x, `${width}: the dialog starts on screen`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${width}: the dialog ends on screen`).toBeLessThanOrEqual(width + 1);
    await expectNoHorizontalScroll(page);
    await dialog.getByRole("button", { name: enCommon["dialog.cancel"], exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row.locator("[data-entrant-status]").first(), `${width}: Cancel changes nothing`).toHaveAttribute("data-entrant-status", "withdrawn");
    checked++;
  }
  expect(checked, "every width checked").toBe(WIDTHS.length);

  // Confirmed: the PATCH the button sends ("registered") puts back the status the entry left from.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(path);
  await dismissCookieBanner(page);
  const row = page.locator("tbody tr").filter({ hasText: d.paidName });
  await row.getByTestId("entrant-row-reinstate").click();
  const dialog = page.getByRole("alertdialog", { name: fill("confirm.reinstateEntrant.title", { name: d.paidName }) });
  await dialog.getByRole("button", { name: fill("confirm.reinstateEntrant.label", {}), exact: true }).click();
  await expect(row.locator("[data-entrant-status]").first(), "back as Confirmed").toHaveAttribute("data-entrant-status", "confirmed", { timeout: STEP_MS });
  const stored = await apiJson<{ status: string }>(request, `/api/v1/entrants/${d.paidId}`);
  expect(stored.data?.status, "the stored status").toBe("confirmed");
});
