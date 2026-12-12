// P0 (2026-12-12): sign-ups on a division that has already started. An organiser could open them on a running league with
// no warning, and a player who joined was told "You're in" while they were still waiting to be added to the table.
//
// Three doors, one started league, driven through the real pages: the organiser's settings (warning, closing date, confirm),
// the sign-up page (said before anything is paid) and the player's registration page (not "You're in" until the organiser
// adds them). A test has no Stripe, so the sign-up is free and auto-approved: the same `materialise` every paid and webhook
// confirmation runs. The paid wording is pinned in vitest (registration-started-division.test.ts).
import { expect, test, type APIRequestContext } from "@playwright/test";
import { TAG, apiJson, competitionPath, expectNoHorizontalScroll } from "./helpers";
import { seedStartedTable, type StartedTable } from "./support/table-late-entry-kit";

async function savedEnabled(request: APIRequestContext, t: StartedTable): Promise<boolean> {
  const got = await apiJson<{ enabled: boolean }>(request, `/api/v1/divisions/${t.divisionId}/registration-settings`);
  expect(got.status, JSON.stringify(got.error)).toBe(200);
  return got.data!.enabled;
}

test("an organiser opening sign-ups on a started league is warned and asked; Cancel saves nothing", async ({ page, request }) => {
  test.setTimeout(150_000);
  const t = await seedStartedTable(request, { label: "LateOpen", n: 4 });
  await page.goto(`${await competitionPath(request, t.competitionId)}/registration`, { waitUntil: "load" });
  await page.locator(`[data-registration-hub-row][data-division-id="${t.divisionId}"] [data-registration-hub-row-configure]`).click();
  const panel = page.locator(`[data-registration-hub-config-panel][data-layout="page"][data-division-id="${t.divisionId}"]`);
  await expect(panel.locator('[data-field="enabled"]')).toBeVisible({ timeout: 20_000 });

  const warning = panel.getByTestId("reg-late-entry");
  await expect(warning).toHaveAttribute("data-mode", "table");
  await expect(warning).toContainText("This division has already started.");
  await panel.locator('[data-field="enabled"]').check();

  const dialog = page.getByRole("alertdialog");
  await panel.locator('[data-action="save"]').click();
  await expect(dialog).toContainText("Keep sign-ups open on a started division?");
  await expect(dialog).toContainText("No closing date is set");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await savedEnabled(request, t), "Cancel saved nothing").toBe(false);

  await panel.locator('[data-action="save"]').click();
  await dialog.getByRole("button", { name: "Keep sign-ups open" }).click();
  await expect(panel.locator('[data-config-status="clean"]')).toBeVisible({ timeout: 20_000 });
  expect(await savedEnabled(request, t), "confirmed: saved").toBe(true);
  await expectNoHorizontalScroll(page);
});

test("a player is told before signing up, and is not told they are in until the organiser adds them", async ({ page, request }) => {
  test.setTimeout(150_000);
  const t = await seedStartedTable(request, { label: "LateJoin", n: 4 });
  const settings = await apiJson(request, `/api/v1/divisions/${t.divisionId}/registration-settings`, "PUT", {
    enabled: true,
    entrant_kind: "individual",
    fee_cents: 0,
    payment_method: "offline",
    form_fields: [],
    approval: "auto",
  });
  expect(settings.status, JSON.stringify(settings.error)).toBeLessThan(300);
  const [, orgSlug, compSlug] = /^\/o\/([^/]+)\/c\/([^/]+)/.exec(await competitionPath(request, t.competitionId))!;

  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(`/live/${orgSlug}/${compSlug}/register`, { waitUntil: "load" });
  await expect(page.getByTestId("register-started")).toContainText("This event has started. The organiser will confirm your place.");
  await expectNoHorizontalScroll(page);

  const who = `Late Lena ${TAG}`;
  const sent = await apiJson<{ group_id: string; access_token: string; entries: { status: string }[] }>(
    request,
    `/api/v1/public/orgs/${orgSlug}/competitions/${compSlug}/register`,
    "POST",
    {
      contact: { name: who, email: `delivered+late-${Math.random().toString(36).slice(2, 8)}@resend.dev` },
      privacy_consent: true,
      entries: [{ division_id: t.divisionId, entrant_kind: "individual", players: [{ full_name: who }], answers: {} }],
    },
  );
  expect(sent.status, JSON.stringify(sent.error)).toBe(201);
  expect(sent.data!.entries[0]!.status, "premise: confirmed at once").toBe("confirmed");
  const list = await apiJson<{ id: string; display_name: string }[]>(request, `/api/v1/divisions/${t.divisionId}/entrants`);
  const entrant = list.data!.find((e) => e.display_name === who);
  expect(entrant, "premise: the confirmation made an entrant").toBeTruthy();

  const status = `/live/${orgSlug}/${compSlug}/register/status?rid=${sent.data!.group_id}&token=${encodeURIComponent(sent.data!.access_token)}`;
  await page.goto(status, { waitUntil: "load" });
  const headline = page.getByTestId("reg-status-headline");
  await expect(headline).toHaveAttribute("data-headline", "parked");
  await expect(headline).toHaveText("You're registered. The organiser will add you to the table.");
  await expect(page.getByTestId("reg-status-parked")).toHaveAttribute("data-parked", "table");
  await expectNoHorizontalScroll(page);

  const placed = await apiJson(request, `/api/v1/stages/${t.stageId}/late-entrants/${entrant!.id}/place`, "POST");
  expect(placed.status, JSON.stringify(placed.error)).toBeLessThan(300);
  await page.reload({ waitUntil: "load" });
  await expect(headline, "added to the table: the ordinary wording").toHaveAttribute("data-headline", "in");
  await expect(page.getByTestId("reg-status-parked")).toHaveCount(0);
});
