import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import {
  TAG,
  addEntrantsViaApi,
  apiJson,
  createStageAndGenerate,
  divisionPath,
  expectNoHorizontalScroll,
  openBoardAdvanced,
} from "./helpers";
import { dismissConsent, freshOrg, waitForHydration } from "./directory-kit";
import { rowToggle } from "./entrant-rename-kit";

// Three staging-walkthrough bugs, each driven through the real screen:
//   - a second entrant of the same name was accepted in silence ("Gold Stars vs Gold Stars");
//   - a double tap on Add entrant could add twice;
//   - Auto-schedule with no court to use showed nothing an organiser could see.

const GENERIC = { points: { w: 3, d: 1, l: 0 }, progressScore: false };

async function seedDivision(request: APIRequestContext, label: string): Promise<string> {
  const comp = (await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `${label} ${TAG}`,
    visibility: "private",
  })).data!;
  const div = (await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.id}/divisions`, "POST", {
    name: "Singles",
    sport_key: "generic",
    variant_key: "score",
    config: GENERIC,
  })).data!;
  return div.id;
}

const storedNames = async (request: APIRequestContext, divisionId: string): Promise<string[]> =>
  ((await apiJson<{ display_name: string }[]>(request, `/api/v1/divisions/${divisionId}/entrants`)).data ?? [])
    .map((e) => e.display_name)
    .sort();

const nameBox = (page: Page) => page.getByRole("textbox", { name: "Name", exact: true });
const addButton = (page: Page) => page.getByRole("button", { name: "Add entrant", exact: true });

/** The add form opens in "Existing team" mode (no Name box) once the org has a saved team, and the teams arrive AFTER first paint
 *  (`AddEntrantForm`, `canExisting`). The shared org holds whatever teams the specs before this one saved, so wait for that answer
 *  (it is asked for on mount, so the page has hydrated by then) and pick "New entrant": an explicit pick is never overridden. */
async function openNewEntrantForm(page: Page, divisionId: string): Promise<void> {
  const teams = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/teams");
  await page.goto(await divisionPath(page.request, divisionId, "?tab=entrants"));
  const { data } = (await (await teams).json()) as { data: unknown[] };
  if (data.length > 0) {
    const mode = page.getByRole("button", { name: "New entrant", exact: true });
    await mode.click();
    await expect(mode).toHaveAttribute("aria-pressed", "true");
  }
  await expect(nameBox(page)).toBeVisible();
}

test("a name already in the division asks first, and adds only on Add anyway", async ({ page }) => {
  const divisionId = await seedDivision(page.request, "Same Name Add");
  await openNewEntrantForm(page, divisionId);

  await nameBox(page).fill("Gold Stars");
  await addButton(page).click();
  await expect(page.getByTestId("entrants-add-done")).toBeVisible();
  const warning = page.getByTestId("duplicate-name-warning");
  await expect(warning).toHaveCount(0);

  // Another spelling of the same name: asked, and nothing is written.
  await nameBox(page).fill("  gold   STARS ");
  await addButton(page).click();
  await expect(warning).toBeVisible();
  await expect(warning).toContainText("is already in this division. Add anyway?");
  expect(await storedNames(page.request, divisionId)).toEqual(["Gold Stars"]);

  await page.getByTestId("duplicate-name-cancel").click();
  await expect(warning).toHaveCount(0);
  expect(await storedNames(page.request, divisionId)).toEqual(["Gold Stars"]);

  await addButton(page).click();
  await page.getByTestId("duplicate-name-confirm").click();
  await expect.poll(async () => (await storedNames(page.request, divisionId)).length).toBe(2);
  await expect(warning).toHaveCount(0);
});

test("renaming onto a taken name asks first, and Cancel keeps the old name", async ({ page }) => {
  const divisionId = await seedDivision(page.request, "Same Name Rename");
  await addEntrantsViaApi(page.request, divisionId, ["Gold Stars", "Blue Sharks"]);
  await page.goto(await divisionPath(page.request, divisionId, "?tab=entrants"));
  await rowToggle(page, "Blue Sharks").click();
  const field = page.getByTestId("entrant-name-field");
  await field.fill("Gold Stars");
  await field.press("Enter");

  const warning = page.getByTestId("duplicate-name-warning");
  await expect(warning).toContainText("Rename anyway?");
  await page.getByTestId("duplicate-name-cancel").click();
  await expect(field).toHaveValue("Blue Sharks");
  expect(await storedNames(page.request, divisionId)).toEqual(["Blue Sharks", "Gold Stars"]);
});

test("a double tap on Add entrant sends one request and adds one entrant", async ({ page }) => {
  const divisionId = await seedDivision(page.request, "Double Tap");
  await openNewEntrantForm(page, divisionId);

  // Held open, so the second tap lands while the first add is still in flight.
  const posts: string[] = [];
  await page.route(`**/api/v1/divisions/${divisionId}/entrants`, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    posts.push(route.request().postData() ?? "");
    await new Promise((r) => setTimeout(r, 1_500));
    await route.continue();
  });

  await nameBox(page).fill("Twice Tapped");
  await addButton(page).dblclick();
  await expect(page.getByTestId("entrants-add-done")).toBeVisible({ timeout: 20_000 });
  expect(posts).toHaveLength(1);
  expect(await storedNames(page.request, divisionId)).toEqual(["Twice Tapped"]);
});

// A FRESH org: the shared Pro org holds many courts, and the case is an org with none.
test.describe("auto-schedule with no court to use", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("says why beside the button, links to the courts, and fits 320px", async ({ page }) => {
    await freshOrg(page, "nocourts");
    await dismissConsent(page);
    const divisionId = await seedDivision(page.request, "No Courts");
    await addEntrantsViaApi(page.request, divisionId, ["Ash", "Brook", "Clay", "Dune"]);
    await createStageAndGenerate(page.request, divisionId);
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(await divisionPath(page.request, divisionId, "/schedule?tab=board"));

    await openBoardAdvanced(page); // Auto-schedule sits inside Advanced, shut on every load
    const button = page.getByTestId("schedule-auto");
    await expect(button).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("schedule-auto-issue")).toHaveCount(0);
    await button.click();
    await page.getByTestId("schedule-rebuild-confirm").click();

    const note = page.getByTestId("schedule-auto-issue");
    await expect(note).toBeVisible({ timeout: 30_000 });
    await expect(note).toHaveAttribute("role", "alert");
    await expect(note).toContainText("Auto-schedule has no courts to use");
    await expect(note).not.toContainText("required tags");
    await expect(note).toBeInViewport();
    await expect(page.getByTestId("schedule-auto-issue-link")).toHaveAttribute("href", /./);
    await expectNoHorizontalScroll(page);
  });
});

test("quick match says which side is listed twice and holds Start", async ({ page }) => {
  await page.goto("/play");
  const first = page.getByLabel("Side 1", { exact: true });
  const second = page.getByLabel("Side 2", { exact: true });
  await waitForHydration(first);
  await page.locator('input[aria-describedby="qm-name-hint"]').fill(`Twins ${TAG}`);
  await first.fill("Gold Stars");
  await second.fill("gold stars ");

  const alert = page.getByTestId("qm-duplicate-side");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("is listed twice");
  await expect(page.getByTestId("qm-start")).toBeDisabled();

  await second.fill("Blue Sharks");
  await expect(alert).toHaveCount(0);
  await expect(page.getByTestId("qm-start")).toBeEnabled();
});
