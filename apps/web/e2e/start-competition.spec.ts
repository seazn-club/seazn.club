// Start competition (owner-approved 2026-12-22): Match Day's banner (the one page that shows it, owner 2026-12-22) opens a
// dialog that lists each division as Ready or Blocked (with its reason), starts only the ready one, publishes the DRAFT
// competition (owner 2026-12-22: Start competition starts and publishes), and reports what happened. Driven through the
// real browser against a real server: the preview is the server's rehearsal of each division's own Start, so a "Ready"
// here is the start gate's own verdict, and the blocked division is left exactly as it was.
//
// Generic sport only: the competition-wide action has no sport branch (every sport rule it meets is the division Start's).
import { expect, test } from "@playwright/test";
import { waitForHydration } from "./directory-kit";
import { TAG, addEntrantsViaApi, apiJson, competitionPath } from "./helpers";
import { dismissCookieBanner } from "./scorepad-a11y-kit";
import { say } from "./support/w6-double-elim-kit";
import { TOO_FEW_ENTRANTS_REASON, stageReadyRefusalText } from "@/lib/stage-ready-refusal";

const STEP_MS = 20_000;

/** A `setup` generic league with `names` as its entrants and no fixtures: Start draws them on the way. */
async function seedLeague(request: Parameters<typeof apiJson>[0], competitionId: string, name: string, names: string[]): Promise<string> {
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${competitionId}/divisions`, "POST", {
    name,
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  expect(div.status, JSON.stringify(div.error)).toBe(201);
  const added = await addEntrantsViaApi(request, div.data!.id, names);
  expect(added.ids, `premise: ${names.length} entrants`).toHaveLength(names.length);
  const stages = await apiJson(request, `/api/v1/divisions/${div.data!.id}/stages`, "POST", [
    { seq: 1, kind: "league", name: "League", config: {} },
  ]);
  expect(stages.status, JSON.stringify(stages.error)).toBeLessThan(300);
  return div.data!.id;
}

test("Start competition on Match Day starts the ready division, leaves the blocked one, and publishes the draft", async ({ page }) => {
  test.setTimeout(120_000);
  const request = page.request;
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `Start all ${TAG}`,
    visibility: "private",
  });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);
  const competitionId = comp.data!.id;
  // Left a DRAFT: Start competition publishes it once a division has started.
  const statusOf = async (path: string) => (await apiJson<{ status: string }>(request, path)).data!.status;
  expect(await statusOf(`/api/v1/competitions/${competitionId}`), "premise: a new competition is a draft").toBe("draft");
  const ready = await seedLeague(request, competitionId, "Ready league", ["Ready Ada", "Ready Bo", "Ready Cy", "Ready Di"]);
  // One entrant: the draw refuses a field under two (STAGE_NOT_READY, reason too_few_entrants), so Start would refuse it.
  const tooFew = await seedLeague(request, competitionId, "Too few league", ["Lonely Lu"]);

  await page.goto(await competitionPath(request, competitionId, "/match-day"));
  await dismissCookieBanner(page);
  const banner = page.getByTestId("start-competition-banner");
  await expect(banner).toContainText(say("startAll.banner", { count: 2 }), { timeout: STEP_MS });
  const open = banner.getByTestId("start-competition-open");
  await waitForHydration(open);
  await open.click();

  const dialog = page.getByTestId("start-competition");
  const row = (id: string) => dialog.locator(`[data-testid="start-competition-row"][data-division-id="${id}"]`);
  await expect(row(ready)).toHaveAttribute("data-outcome", "ready", { timeout: STEP_MS });
  // A draft: the dialog says before the press that the competition will be published.
  await expect(dialog.getByTestId("start-competition-lead")).toHaveText(say("startAll.leadDraft"));
  await expect(row(ready)).toContainText(say("startAll.status.ready"));
  await expect(row(tooFew)).toHaveAttribute("data-outcome", "blocked");
  // P2 #314's sentence for a stage under two entrants, as the lib words that refusal - not the generic "not ready" line.
  const tooFewText = stageReadyRefusalText({ code: "STAGE_NOT_READY", extra: { reason: TOO_FEW_ENTRANTS_REASON } }, (key) => say(key));
  expect(tooFewText, "premise: the lib names the too-few refusal").not.toBeNull();
  await expect(row(tooFew).getByTestId("start-competition-reason")).toHaveText(tooFewText!);
  await expect(row(tooFew).getByTestId("start-competition-open-division")).toHaveAttribute("href", /\/d\//);
  const confirm = dialog.getByTestId("start-competition-confirm");
  await expect(confirm).toHaveText(say("startAll.confirm", { count: 1 }));
  await confirm.click();

  await expect(dialog.getByTestId("start-competition-summary")).toHaveText(say("startAll.result.summary", { count: 1 }), { timeout: STEP_MS });
  await expect(row(ready)).toHaveAttribute("data-outcome", "started");
  await expect(row(tooFew)).toHaveAttribute("data-outcome", "blocked");
  await expect(row(tooFew)).toContainText(say("startAll.status.notStarted"));
  const publish = dialog.getByTestId("start-competition-publish");
  await expect(publish).toHaveAttribute("data-outcome", "published");
  await expect(publish).toHaveText(say("startAll.result.published"));

  // What the server holds: the ready division started, the blocked one did not move, the draft was published and is live.
  expect(await statusOf(`/api/v1/divisions/${ready}`)).toBe("active");
  expect(await statusOf(`/api/v1/divisions/${tooFew}`)).toBe("setup");
  expect(await statusOf(`/api/v1/competitions/${competitionId}`)).toBe("live");

  // Closed, the page reads itself again: one division is still unstarted.
  await dialog.getByTestId("start-competition-cancel").click();
  await expect(banner).toContainText(say("startAll.banner", { count: 1 }), { timeout: STEP_MS });
});
