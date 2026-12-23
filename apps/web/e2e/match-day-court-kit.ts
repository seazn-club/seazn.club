// A badminton match called to a court of an organisation of its own, and the Match Day board with that court focused. Shared by
// match-day-court-card.spec.ts and e2e/mobile/phone-pad-console.spec.ts. Not a spec.
import { test as base, expect, type APIRequestContext, type Page } from "@playwright/test";
import { TAG, addEntrantsViaApi, apiJson, competitionPath, createStageAndGenerate, invalidateOrgEntitlements, seedVenueWithCourts, setOrgPlanBySql, withDb } from "./helpers";
import { dismissConsent, freshOrg } from "./directory-kit";
import { middayZoneFor, withinToday } from "./midday-zone";

/** Each test on an organisation of its own (Pro) in the zone where the real clock reads midday, as match-day.spec.ts does: the
 *  board's "today" is the organisation's. */
export const test = base.extend({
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

export interface CalledSeed {
  competitionId: string;
  divisionId: string;
  fixtureId: string;
  court: string;
  home: string;
  away: string;
}

/** One badminton singles match called to a court (through the call route, as the board's Call does). `started` says whether the
 *  division was started first; one sport on purpose: the card's rule per sport is swept in court-card-score.test.ts. */
export async function seedCalled(request: APIRequestContext, label: string, started: boolean): Promise<CalledSeed> {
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

/** The Match Day board with `court` focused (a phone opens it from the list; wider screens may have it focused already). */
export async function focusCourt(page: Page, competitionId: string, court: string) {
  await page.goto(await competitionPath(page.request, competitionId, "/match-day"), { waitUntil: "load" });
  await page.getByTestId("md-court-row").filter({ hasText: court }).click();
  const focus = page.getByTestId("md-focus");
  await expect(focus).toBeVisible();
  return focus;
}
