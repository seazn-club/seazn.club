// A venue with three courts, hours set for the middle one alone, and the proof that they reached the scheduler: the save answers with the
// number of matches it left outside the hours, which the server works out from the stored match and the engine's own opening rule. The
// form knows about hours; this is an answer about matches. The hours go on the MIDDLE court, so that a save that reached another court, or
// every court, answers 0.
//
// "Outside the hours" is advice by design: it never refuses a write or a publish (isBlockingConflict). So the last part asks the schedule
// check for it directly, and expects the match to be where it was put.
//
// Sport: badminton, one match; opening hours do not depend on the sport.
import { expect, test } from "@playwright/test";
import { addCourt, addVenue, chooseAction, courtRow, dismissConsent, freshOrg, stamp, uniqueName, waitForHydration } from "../directory-kit";
import { apiJson, directoryPath, failOnNativeDialog, seedRosteredFixture, upcomingUtcDay } from "../helpers";

test.use({ storageState: { cookies: [], origins: [] } });
// Well above an idle run (35 s), and enough for a loaded machine: a blown clock reads as a data defect.
test.setTimeout(120_000);

const WEDNESDAY = 3;
const DAY_MS = 86_400_000;
/** Wednesday 10:00, well outside the 18:00 to 20:00 set below. The weekday is a constant and the day is derived from it. */
const MATCH_AT = new Date(upcomingUtcDay(WEDNESDAY) + 10 * 3_600_000);
/** A week later, not the match's own day: the closure must not be what leaves the match out. */
const CLOSED_ON = new Date(MATCH_AT.getTime() + 7 * DAY_MS).toISOString().slice(0, 10);

test("three courts, hours for the middle one, and the count the scheduler sends back", async ({ page }) => {
  failOnNativeDialog(page);
  const s = stamp();
  const { orgId } = await freshOrg(page, "venues");
  await dismissConsent(page);
  // A court's hours are read in the organisation's zone, and every time below is UTC. Written, not assumed, and read back.
  const tz = await apiJson<{ timezone: string | null }>(page.request, `/api/orgs/${orgId}`, "PATCH", { timezone: "UTC" });
  expect(tz.status, "could not pin the org's scheduling timezone").toBe(200);
  expect(tz.data?.timezone, "the org's scheduling timezone did not take").toBe("UTC");

  // --- A. a venue and three courts, all typed in ---------------------------
  const venueName = uniqueName("Riverside Sports Centre");
  const courtNames = [uniqueName("Court A"), uniqueName("Court B"), uniqueName("Court C")];
  const restricted = courtNames[1]!;
  await page.goto(await directoryPath(page, "venues"));
  const venueId = await addVenue(page, venueName);
  for (const name of courtNames) await addCourt(page, name);

  type Range = { weekday: number; open_min: number; close_min: number };
  const readCourts = async () =>
    (await apiJson<{ courts: { id: string; name: string; hours: Range[]; exceptions: { date: string; closed: boolean }[] }[] }>(
      page.request,
      `/api/v1/orgs/${orgId}/venues/${venueId}`,
    )).data!.courts;
  const courts = await readCourts();
  expect(courts.map((c) => c.name)).toEqual(courtNames);
  const restrictedId = courts[1]!.id;

  // --- B. a match on the middle court, at a time the hours below leave out --
  const seeded = await seedRosteredFixture(page.request, {
    label: `Riverside ${s}`,
    sportKey: "badminton",
    variantKey: "bwf",
    home: [{ fullName: `Home ${s}` }],
    away: [{ fullName: `Away ${s}` }],
    entrantKind: "individual",
    skipLineups: true,
  });
  const placed = await apiJson(page.request, `/api/v1/fixtures/${seeded.fixtureId}`, "PATCH", {
    court_id: restrictedId,
    scheduled_at: MATCH_AT.toISOString(),
  });
  expect(placed.status, "could not place the match on the court under test").toBe(200);

  // --- C. hours for that court alone, from its own menu ----------------------
  await chooseAction(courtRow(page, restricted), "court-menu", "hours");
  const court = page.locator(`[data-testid="court-hours"][data-court-id="${restrictedId}"]`);
  const wednesday = court.locator(`[data-testid="week-day"][data-weekday="${WEDNESDAY}"]`);
  const addTimes = wednesday.getByRole("button", { name: "Wednesday: add times" });
  await waitForHydration(addTimes);
  await addTimes.click();
  await wednesday.getByRole("button", { name: /^Closes \d/ }).click();
  await wednesday.getByRole("group", { name: "Hour" }).getByRole("button", { name: "20", exact: true }).click();
  await wednesday.getByRole("button", { name: /^Opens \d/ }).click();
  await wednesday.getByRole("group", { name: "Hour" }).getByRole("button", { name: "18", exact: true }).click();

  // Registered before the press that sends it.
  const answer = page.waitForResponse((r) => r.url().endsWith(`/venues/${venueId}/hours`) && r.request().method() === "PUT");
  await court.getByTestId("week-save").click();
  const saved = (await (await answer).json()) as { data?: { strandedFixtureCount: number; newlyStrandedFixtureCount: number } };
  // Pinned to 1: this organisation has one match, so nothing else is right.
  expect(saved.data?.newlyStrandedFixtureCount, "the save left no match out: the hours never reached the engine's opening rule").toBe(1);
  expect(saved.data?.strandedFixtureCount).toBe(1);
  await expect(page.getByText(/^1 match on the courts you saved now falls outside the hours\./)).toBeVisible();

  // --- D. a closed day for that court alone, from its own menu ----------------
  await page.goto(`${await directoryPath(page, "venues")}/${venueId}`);
  await waitForHydration(courtRow(page, restricted).getByTestId("court-menu-toggle"));
  await chooseAction(courtRow(page, restricted), "court-menu", "closures");
  await page.getByRole("radio", { name: "Date range" }).check();
  await page.getByLabel("First day").fill(CLOSED_ON);
  await page.getByLabel("Last day").fill(CLOSED_ON);
  await expect(page.getByTestId("closures-submit")).toHaveText("Close 1 court");
  await page.getByTestId("closures-submit").click();
  await expect(page.locator(`[data-testid="venue-dates"][data-from="${CLOSED_ON}"]`)).toContainText(`${restricted} closed all day`, { timeout: 15_000 });

  // What the server holds: one Wednesday range and one closed day on the middle court, and nothing on the others.
  const stored = await readCourts();
  expect(stored.map((c) => c.hours.map((h) => [h.weekday, h.open_min, h.close_min]))).toEqual([[], [[WEDNESDAY, 18 * 60, 20 * 60]], []]);
  expect(stored.map((c) => c.exceptions.map((e) => [e.date, e.closed]))).toEqual([[], [[CLOSED_ON, true]], []]);

  // --- E. the conflict is raised, and it is advice ---------------------------
  const validated = await apiJson<{
    conflicts: { fixture_id: string; code: string; blocking: boolean; details?: { kind: string } }[];
  }>(page.request, `/api/v1/divisions/${seeded.divisionId}/schedule/validate`, "POST", {});
  expect(validated.status).toBe(200);
  const forFixture = (validated.data?.conflicts ?? []).filter((c) => c.fixture_id === seeded.fixtureId);
  const outsideHours = forFixture.filter((c) => c.details?.kind === "outside_court_hours");
  expect(
    outsideHours.length,
    `no outside_court_hours conflict was raised for the stranded fixture (got ${JSON.stringify(forFixture)})`,
  ).toBe(1);
  expect(
    outsideHours[0]!.blocking,
    "outside_court_hours is advisory by design (isBlockingConflict carves it out) — a blocking one is a behaviour change, not a stricter test",
  ).toBe(false);
  // Non-vacuous ONLY because the length assertion above pinned `outsideHours`
  // to 1 first: `[].every(...)` is true, so on an empty `forFixture` this line
  // would pass while reporting nothing at all. That ordering is load-bearing —
  // do not reorder these two, and do not delete the one above as redundant.
  expect(
    forFixture.every((c) => c.blocking === false),
    "narrowing a court's hours under an already-placed fixture must never produce a BLOCKING conflict — that is the publish deadlock the carve-out exists to prevent",
  ).toBe(true);

  // ...and the fixture is still standing where it was put. "Not blocking" is a
  // claim about the report; this is the claim about the board.
  const after = await apiJson<{ court_id: string | null; status: string; scheduled_at: string }>(
    page.request,
    `/api/v1/fixtures/${seeded.fixtureId}`,
    "GET",
  );
  expect(after.data?.court_id).toBe(restrictedId);
  expect(after.data?.status).toBe("scheduled");
});
