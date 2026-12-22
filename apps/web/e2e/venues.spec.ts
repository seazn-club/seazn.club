import { test, expect, type APIRequestContext } from "@playwright/test";
import { addCourt, addVenue, chooseAction, courtRow, uniqueName, venueRow, waitForHydration } from "./directory-kit";
import { apiJson, activeOrg, failOnNativeDialog, directoryPath } from "./helpers";

// A venue and its court from adding to deleting, and the division's required court tags surviving a reload: the exact thing that caught
// the picker's PATCH being silently stripped by PatchDivision. Hours and closures: directory-venue-page.spec.ts.
//
// This runs in an organisation other specs share, so every name is unique and every lookup starts from one venue's own page or row.

test("venue + court: tags, archive behind the switch, restore, delete", async ({ page }) => {
  test.setTimeout(120_000);
  failOnNativeDialog(page);
  const venueName = uniqueName("Riverside Sports Centre");
  const courtName = uniqueName("Court A");
  const confirm = (name: string) => page.getByRole("alertdialog").getByRole("button", { name, exact: true }).click();

  await page.goto(await directoryPath(page, "venues"));
  await addVenue(page, venueName);
  await expect(await addCourt(page, courtName)).toContainText("No hours set. Open all day.");

  // --- tag the court; the server's answer is what a reload shows ---
  await chooseAction(courtRow(page, courtName), "court-menu", "tags");
  const tag = courtRow(page, courtName).getByLabel("Type a tag and press Enter");
  await tag.fill("indoor");
  await tag.press("Enter");
  await expect(courtRow(page, courtName).getByRole("button", { name: "Remove indoor" })).toBeVisible();
  await page.reload();
  await expect(courtRow(page, courtName).getByText("indoor", { exact: true })).toBeVisible();

  // --- archive the court: gone from the list, back behind the switch ---
  await waitForHydration(courtRow(page, courtName).getByTestId("court-menu-toggle"));
  await chooseAction(courtRow(page, courtName), "court-menu", "archive");
  await confirm("Archive court");
  await expect(page.getByText("Court archived.")).toBeVisible({ timeout: 15_000 });
  await expect(courtRow(page, courtName)).toHaveCount(0);
  await page.getByTestId("courts-show-archived").click();
  await expect(courtRow(page, courtName).getByText("Archived", { exact: true })).toBeVisible();

  // --- restore: active again, and the switch has nothing left to show ---
  await courtRow(page, courtName).getByTestId("court-restore").click();
  await expect(page.getByText("Court restored.")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("courts-show-archived")).toHaveCount(0);
  await expect(courtRow(page, courtName)).toBeVisible();

  // --- delete the court, then the venue, which leads back to the list ---
  await chooseAction(courtRow(page, courtName), "court-menu", "delete");
  await confirm("Delete court");
  await expect(courtRow(page, courtName)).toHaveCount(0, { timeout: 15_000 });
  await chooseAction(page, "venue-menu", "delete");
  await confirm("Delete venue");
  await expect(page).toHaveURL(/\/directory\/venues$/, { timeout: 15_000 });
  await expect(venueRow(page, venueName)).toHaveCount(0);
});

async function seedDivision(request: APIRequestContext, name: string) {
  const comp = await apiJson<{ id: string; slug: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: uniqueName("Court Tags Cup"),
    visibility: "public",
  });
  const div = await apiJson<{ id: string; slug: string }>(
    request,
    `/api/v1/competitions/${comp.data!.id}/divisions`,
    "POST",
    {
      name,
      sport_key: "generic",
      variant_key: "score",
      config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
    },
  );
  return { compSlug: comp.data!.slug, divSlug: div.data!.slug };
}

test("division required_court_tags picker persists across a reload", async ({ page, request }) => {
  test.setTimeout(90_000);
  const org = await activeOrg(page);
  const rig = await seedDivision(request, "Clay Courts");
  const base = `/o/${org.slug}/c/${rig.compSlug}/d/${rig.divSlug}`;

  await page.goto(`${base}?tab=settings`);
  await expect(page.getByTestId("division-settings")).toBeVisible({ timeout: 20_000 });

  const tagsGroup = page.getByRole("button", { name: /Required court tags/ });
  await tagsGroup.click();
  await page.getByLabel("Type a tag and press Enter").fill("clay");
  await page.getByLabel("Type a tag and press Enter").press("Enter");
  await expect(page.getByRole("button", { name: "Remove clay" })).toBeVisible();

  await page.getByRole("button", { name: "Save requirement", exact: true }).click();
  await expect(page.getByText("Requirement saved.")).toBeVisible({ timeout: 15_000 });

  // Reload: this is the exact regression a stripped PatchDivision field
  // hides — the chip would still show pre-reload (it's local state) but
  // come back empty once the server is asked again.
  await page.reload();
  await expect(page.getByTestId("division-settings")).toBeVisible({ timeout: 20_000 });
  // Collapsed by default; the Group's own summary is `requiredCourtTags.join(", ")`
  // when non-empty — a read of what the SERVER has stored, not local state.
  await expect(page.getByRole("button", { name: /Required court tags/ })).toContainText("clay");

  await page.getByRole("button", { name: /Required court tags/ }).click();
  await expect(page.getByRole("button", { name: "Remove clay" })).toBeVisible();
});
