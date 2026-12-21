import { resolve } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { TAG, apiJson, divisionPath, seedVenueWithCourts, activeOrgIdFromRequest, pickCourt } from "./helpers";
import { waitForHydration } from "./directory-kit";

// P9 review wave 2, findings 6 + 13 — the court multi-picker, moved from
// `/schedule?tab=settings` onto its own `/schedule?tab=courts` (2026-09-17).
//
// A court name is unique only WITHIN its venue (V367's
// `courts_venue_name_active_idx` is scoped per venue), so two venues may each
// legally name one "Court 1". Before this pass the picker rendered the bare
// `court.name` in the selected-order strip, which made those two courts
// indistinguishable at the exact moment the organiser is choosing between
// them — and `resolveCourtNames` built its map from the non-archived venue
// list, so an archived court that still holds a placed fixture rendered as a
// raw uuid instead of a name.
//
// The unit tests cover both rules directly. What they cannot cover is the
// thing the repo's UI bar is actually about: that the longer, qualified label
// still fits. Qualification makes every one of these strings longer ("Court 1"
// -> "Court 1 (Riverside Centre)"), and the narrowest supported width is where
// a longer label stops fitting — so this runs the same surface at 1280, 768
// and 320 and requires no horizontal page scroll at any of them.
//
// Screenshots are written for a human to look at, but they are NOT the
// assertion: a shot nobody opens proves nothing, so the no-scroll check and
// the distinct-label check are what fail the run.
const SHOTS = process.env.COURT_PICKER_SHOTS_DIR ?? null;

/** The three widths the project mandates for any user-facing surface. */
const WIDTHS = [
  { name: "desktop", width: 1280, height: 900 },
  { name: "tablet-768", width: 768, height: 1000 },
  { name: "mobile-320", width: 320, height: 800 },
] as const;

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === null) return;
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`), fullPage: true });
}

test("court picker: two venues sharing a court name stay distinguishable at every width", async ({
  page,
  request,
}) => {
  const orgId = await activeOrgIdFromRequest(request);

  // The premise. Both venues get a court called exactly "Court 1"; the second
  // venue also gets a uniquely-named one, so the run still proves that an
  // UNAMBIGUOUS name is left bare rather than qualified for everybody.
  // Deliberately PREFIX-SHARING. Two venues whose names diverge early would
  // pass even with a single truncating label, because the clip happens to
  // fall after the difference — the assertion would then be luck, not
  // coverage. These two differ only at the very end.
  const venueA = `Riverside Centre ${TAG}`;
  const venueB = `Riverside Hall ${TAG}`;
  // TAG-unique court names. The ambiguity under test is the SAME name in two
  // different venues — not the literal string "Court 1", which CI's shared Pro
  // org already carries several of from other specs (`seedVenueWithCourts`
  // defaults to it). Without this the option locator matched four checkboxes
  // and picked two courts this test never created.
  const shared = `Shared Court ${TAG}`;
  const solo = `Solo Court ${TAG}`;
  await seedVenueWithCourts(request, [shared], { orgId, venueName: venueA });
  await seedVenueWithCourts(request, [shared, solo], { orgId, venueName: venueB });

  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `Court Picker Widths ${TAG}`,
    visibility: "private",
  });
  const div = await apiJson<{ id: string }>(
    request,
    `/api/v1/competitions/${comp.data!.id}/divisions`,
    "POST",
    {
      name: "Widths Division",
      sport_key: "generic",
      variant_key: "score",
      config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
    },
  );

  await page.goto(await divisionPath(page.request, div.data!.id, "/schedule?tab=courts"));

  // The picker: picked courts on top, then one search box and a closed row per venue. Searching for the (TAG-unique)
  // shared name opens the two venues that hold it, and each shows its own copy: the venue row is what tells the two
  // "Shared Court"s apart there. The count is the premise: there really are two of them.
  const search = page.getByTestId("court-search");
  await waitForHydration(page.getByTestId("court-picker"));
  await search.fill(shared);
  const options = page.getByRole("button", { name: shared, exact: true });
  await expect(options).toHaveCount(2);
  await expect(page.getByTestId("court-venue").filter({ hasText: venueA })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("court-venue").filter({ hasText: venueB })).toHaveAttribute("aria-expanded", "true");

  // Pick both. The numbered chips on top are the surface finding 13 is about: they are flat, so the court's bare name
  // alone would read as the same court twice at the exact moment the organiser is ordering them. Each chip carries its
  // venue under the name.
  await options.nth(0).click();
  await options.nth(1).click();

  const chips = page.getByTestId("court-chip");
  // Scoped to the seeded name: a bare chip count is hostage to anything else already picked.
  await expect(chips.filter({ hasText: shared })).toHaveCount(2);
  await expect(chips.filter({ hasText: venueA })).toHaveCount(1);
  await expect(chips.filter({ hasText: venueB })).toHaveCount(1);

  // A court that is not shared is picked and drawn the same way: its own venue under its name.
  await search.fill(solo);
  await page.getByRole("button", { name: solo, exact: true }).click();
  const soloChip = chips.filter({ hasText: solo });
  await expect(soloChip).toHaveCount(1);
  await expect(soloChip).toContainText(venueB);

  for (const v of WIDTHS) {
    await page.setViewportSize({ width: v.width, height: v.height });
    // Let the layout settle before measuring it.
    await page.waitForTimeout(200);

    // Still distinguishable after the reflow: a chip that clipped both venues back to "Riverside…" would defeat the
    // fix at exactly the width where it matters most.
    await expect(chips.filter({ hasText: venueA })).toHaveCount(1);
    await expect(chips.filter({ hasText: venueB })).toHaveCount(2);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(overflow, `horizontal page scroll at ${v.width}px`).toBe(false);

    // Every button of the picker is at least 44px on its short side (owner, 2026-12-15).
    const small = await page.getByTestId("court-picker").evaluate((root) =>
      Array.from(root.querySelectorAll("button"))
        .filter((b) => b.getClientRects().length > 0)
        .map((b) => ({ name: b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "", h: b.getBoundingClientRect().height, w: b.getBoundingClientRect().width }))
        .filter((b) => b.h < 43.5 || b.w < 43.5),
    );
    expect(small, `buttons under 44px at ${v.width}px`).toEqual([]);

    await shot(page, `court-picker-${v.name}`);
  }
});

// Task 11b's whole flow, as the owner described it: search for a venue, pick a court in it, save, reload, and it is
// still picked.
test("court picker: search a venue, pick a court, save, reload: the court is still picked", async ({ page, request }) => {
  const orgId = await activeOrgIdFromRequest(request);
  const venueName = `Pick Hall ${TAG}`;
  const [first, second, third] = [`Alpha ${TAG}`, `Bravo ${TAG}`, `Charlie ${TAG}`];
  await seedVenueWithCourts(request, [first, second, third], { orgId, venueName });

  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `Court Picker Save ${TAG}`,
    visibility: "private",
  });
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
    name: "Save Division",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  const url = await divisionPath(page.request, div.data!.id, "/schedule?tab=courts");

  await page.goto(url);
  const picker = page.getByTestId("court-picker");
  await waitForHydration(picker);
  // The search finds the venue by its name and opens it in place: its courts are right there.
  await picker.getByTestId("court-search").fill(venueName);
  const row = picker.getByTestId("court-venue").filter({ hasText: venueName });
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await picker.getByRole("button", { name: second, exact: true }).click();
  await expect(picker.getByRole("button", { name: second, exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(picker.getByTestId("court-chip").filter({ hasText: second })).toHaveCount(1);
  await expect(row).toContainText("1 of 3");

  const saved = page.waitForResponse((r) => r.url().includes("/schedule-settings") && r.request().method() === "PUT");
  await page.getByRole("button", { name: "Save settings" }).click();
  expect((await saved).ok()).toBe(true);

  await page.reload();
  const chip = page.getByTestId("court-chip").filter({ hasText: second });
  await expect(chip).toHaveCount(1);
  await expect(chip).toContainText(venueName);
  // Only the one court was picked.
  await expect(page.getByTestId("court-chip").filter({ hasText: first })).toHaveCount(0);
  await expect(page.getByTestId("court-chip").filter({ hasText: third })).toHaveCount(0);
});

// Task 14 (#98): a court that does not exist yet is added inside the picker, is picked at once, and is saved with the
// rest. Driven the way an organiser does it: pick a court, add another beside it, see the Directory's reason when a name
// is refused, then save and look for the new court's column on the board.
test("court picker: pick a court, add another from the picker, save: both are columns on the board", async ({ page, request }) => {
  const orgId = await activeOrgIdFromRequest(request);
  const venueName = `Add Hall ${TAG}`;
  const [existing, added] = [`Old Court ${TAG}`, `New Court ${TAG}`];
  const { venueId, courts: seeded } = await seedVenueWithCourts(request, [existing], { orgId, venueName });
  // A second, empty venue: it is listed (so its first court can be added) and says it has none.
  const emptyName = `Empty Hall ${TAG}`;
  const emptyVenue = await apiJson<{ id: string }>(request, `/api/v1/orgs/${orgId}/venues`, "POST", { name: emptyName });

  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `Court Picker Add ${TAG}`,
    visibility: "private",
  });
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
    name: "Add Division",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  await page.goto(await divisionPath(page.request, div.data!.id, "/schedule?tab=courts"));

  const picker = page.getByTestId("court-picker");
  await waitForHydration(picker);
  const row = (id: string) => picker.locator(`[data-testid="court-venue"][data-venue-id="${id}"]`);
  const addButton = (id: string) => picker.locator(`[data-testid="court-add"][data-venue-id="${id}"]`);

  // The empty venue says so, and has the way to add.
  await row(emptyVenue.data!.id).click();
  await expect(row(emptyVenue.data!.id)).toContainText("No courts yet");
  await expect(addButton(emptyVenue.data!.id)).toBeVisible();

  // Pick a court, then add another beside it.
  await pickCourt(page, seeded[0]!.id);
  await addButton(venueId).click();
  const name = picker.getByTestId("court-add-name");
  await expect(name).toBeFocused();

  // A name the venue already has is refused in the Directory's words, and the box stays open for another try.
  await name.fill(existing);
  await picker.getByTestId("court-add-submit").click();
  await expect(picker.getByTestId("court-add-error")).toContainText("already has that name");

  await name.fill(added);
  await picker.getByTestId("court-add-submit").click();
  const chips = picker.getByTestId("court-chip");
  await expect(chips.filter({ hasText: added })).toHaveCount(1);
  // The court picked before the add is still picked, and the new one comes after it.
  await expect(chips).toHaveCount(2);
  await expect(chips.nth(0)).toContainText(existing);
  await expect(chips.nth(1)).toContainText(added);
  await expect(picker.getByTestId("court-add-notice")).toContainText(added);

  const saved = page.waitForResponse((r) => r.url().includes("/schedule-settings") && r.request().method() === "PUT");
  await page.getByRole("button", { name: "Save settings" }).click();
  expect((await saved).ok()).toBe(true);

  await page.goto(await divisionPath(page.request, div.data!.id, "/schedule?tab=board"));
  await expect(page.getByRole("columnheader", { name: existing })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: added })).toBeVisible();
});
