// The hall is shut today: from its page, every court is closed in at most three presses, and today's map and the schedule board both say so.
// Sport: one badminton match, because a closed court is the same to every sport.
import { expect, test, type Locator } from "@playwright/test";
import { isoFromZonedDateTime, zonedDateInput } from "../../src/lib/zoned-datetime";
import { dismissConsent, freshOrg, stamp, uniqueName, waitForHydration } from "../directory-kit";
import { apiJson, directoryPath, divisionPath, failOnNativeDialog, seedRosteredFixture, seedVenueWithCourts } from "../helpers";

test.use({ storageState: { cookies: [], origins: [] } });
// Matches the other walkthroughs in this folder: well above an idle run, and enough for a loaded machine.
test.setTimeout(120_000);

/** Not UTC, so "today" on the page has to be the organisation's. */
const TZ = "Pacific/Auckland";
const COURTS = Array.from({ length: 6 }, (_, i) => `Court ${i + 1}`);

test("a six-court hall is closed for today in at most three presses", async ({ page }) => {
  failOnNativeDialog(page);
  const s = stamp();
  const { orgId } = await freshOrg(page, "close-hall");
  await dismissConsent(page);
  const zone = await apiJson<{ timezone: string | null }>(page.request, `/api/orgs/${orgId}`, "PATCH", { timezone: TZ });
  expect(zone.data?.timezone, "the organisation's zone did not take").toBe(TZ);

  const venueName = uniqueName("City Sports Hall");
  const { venueId, courts } = await seedVenueWithCourts(page.request, COURTS, { orgId, venueName });
  const seeded = await seedRosteredFixture(page.request, {
    label: `Hall ${s}`,
    sportKey: "badminton",
    variantKey: "bwf",
    home: [{ fullName: `Home ${s}` }],
    away: [{ fullName: `Away ${s}` }],
    entrantKind: "individual",
    skipLineups: true,
  });
  const today = zonedDateInput(new Date(), TZ);
  const placed = await apiJson(page.request, `/api/v1/fixtures/${seeded.fixtureId}`, "PATCH", {
    court_id: courts[2]!.id,
    scheduled_at: isoFromZonedDateTime(`${today}T12:00`, TZ),
  });
  expect(placed.status, "could not place a match on the hall's third court").toBe(200);

  await page.goto(`${await directoryPath(page, "venues")}/${venueId}`);
  await expect(page.getByRole("heading", { level: 1, name: venueName })).toBeVisible();
  const map = page.getByTestId("venue-today-map").getByRole("listitem");
  await expect(map.filter({ hasText: "No hours set. Open all day." })).toHaveCount(COURTS.length);

  let presses = 0;
  const press = async (control: Locator) => {
    presses += 1;
    await control.click();
  };
  await press(page.getByRole("link", { name: "Close courts", exact: true }));
  const submit = page.getByTestId("closures-submit");
  await expect(submit).toHaveText("Close 6 courts");
  await waitForHydration(submit);
  await press(submit);
  await expect(page.getByText(/^Closed: /)).toBeVisible({ timeout: 15_000 });
  expect(presses).toBeLessThanOrEqual(3);

  // It says what that did to the match already there, and moves nothing.
  await expect(page.getByText(/^1 match on the courts you saved now falls outside the hours\./)).toBeVisible();
  // One entry, for the organisation's today, and the map above.
  await expect(page.getByTestId("venue-dates")).toHaveCount(1);
  await expect(page.getByTestId("venue-dates")).toHaveAttribute("data-from", today);
  await expect(page.getByTestId("venue-dates")).toHaveAttribute("data-to", today);
  await expect(map.filter({ hasText: "Closed today" })).toHaveCount(COURTS.length);

  await page.goto(await divisionPath(page.request, seeded.divisionId, "/schedule?tab=board"));
  await expect(page.getByTitle(/is closed at this time/).first()).toBeVisible({ timeout: 20_000 });
});
