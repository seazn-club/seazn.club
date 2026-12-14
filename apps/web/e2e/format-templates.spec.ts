import { test, expect } from "@playwright/test";
import { apiJson, planCapSql, type OrgInfo } from "./helpers";

// D1a (P4): create-competition wizard step 0 — template gallery + detail
// sheet. Pins the acceptance criterion verbatim: pick template -> structure
// on competition page -> entrant guidance.
//
// Runs on the "parallel" project (default storageState: e2e/.auth/pro.json)
// — it only touches state it creates itself (its own new competition, via
// its own uniquely-named division), never shared org-level quota, so it
// needs no serial isolation. slam128 (knockout) is deliberately the chosen
// template: it is not behind formats.double_elim or formats.advanced, so
// this spec proves the picker flow on the SAME plan tier regardless of
// which auth-state project runs it.

test("pick a template, land on the competition page with its structure, see entrant guidance", async ({
  page,
  request,
}) => {
  const { data: orgs } = await apiJson<OrgInfo[]>(request, "/api/orgs");
  const orgSlug = orgs?.[0]?.slug;
  if (!orgSlug) throw new Error("no org for the authenticated session — auth.setup.ts must run first");

  await page.goto(`/o/${orgSlug}/c/new`);

  // Step 0: the gallery, not a bare blank form — every launch template is a
  // card, plus a distinct "start blank" affordance.
  const gallery = page.getByTestId("template-gallery");
  await expect(gallery).toBeVisible();
  await expect(page.getByTestId("template-card-slam128")).toBeVisible();
  await expect(page.getByTestId("template-card-swiss11")).toBeVisible();
  await expect(page.getByTestId("template-card-wc32")).toBeVisible();
  await expect(page.getByTestId("template-card-americano-night")).toBeVisible();
  await expect(page.getByTestId("template-card-box-league")).toBeVisible();
  await expect(page.getByTestId("template-start-blank")).toBeVisible();

  // Pick slam128 -> the detail sheet opens showing the real structure and
  // entrant guidance BEFORE commit (design doc: "placeholder counts as
  // guidance") — 128 entrants, a single knockout stage, never a fake entrant
  // row.
  // D8: the draw is larger than this plan's teams-or-players limit (Pro holds 64, owner decision 2026-12-13), so the CARD says so BEFORE it is
  // picked, with the figure the plan table holds, and the cards whose draw fits (wc32, 32 places) say nothing.
  const proLimit = await planCapSql("entrants.per_division.max", "pro");
  expect(proLimit, "premise: Pro holds a finite figure the 128 draw passes").toEqual(expect.any(Number));
  expect(proLimit as number, "premise: and the 32 draw does not pass it").toBeGreaterThanOrEqual(32);
  await expect(page.getByTestId("template-card-slam128").getByTestId("template-card-over-limit")).toContainText(String(proLimit));
  await expect(page.getByTestId("template-card-wc32").getByTestId("template-card-over-limit")).toHaveCount(0);
  await page.getByTestId("template-card-slam128").click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId("template-detail-over-limit"), "and the sheet says it again before the form").toContainText(String(proLimit));
  const structure = page.getByTestId("template-detail-structure");
  await expect(structure).toContainText("Knockout");
  await expect(structure).toContainText("128");

  // Minimal name + dates form — name is pre-filled from the template, only
  // the mandatory end date needs filling in.
  await sheet.getByLabel("Ends on", { exact: false }).fill("2030-12-31");
  await page.getByTestId("template-detail-submit").click();

  // Navigation off /c/new (not merely a URL that still CONTAINS /c/, which
  // /c/new itself also matches) proves the POST succeeded and the wizard
  // followed through, rather than the sheet just sitting there on a network
  // error the assertions below would otherwise paper over.
  await page.waitForURL((u) => !u.pathname.endsWith("/c/new"), { timeout: 20_000 });

  // Structure on the competition page: the created division renders as a
  // DivisionLedger row named after the template's division (localized "Main
  // Draw"). Its format line (label "Knockout" from the REAL stage kind just
  // written) and its status line ("0 entrants" — never a fake headcount) are
  // page-level text next to, not inside, the row's accessible link name, so
  // these are checked as visible page content rather than folded into one
  // locator's name.
  await expect(page.getByRole("link", { name: "Main Draw" })).toBeVisible({ timeout: 20_000 });
  // DivisionLedger (W1) renders the format line into BOTH its responsive
  // compositions (mobile card + desktop grid, one `md:hidden`); this spec
  // runs at the default desktop viewport, so the desktop (DOM-last) copy is
  // the one actually visible — `getByText` alone hits strict-mode's
  // duplicate-match error since it doesn't discriminate on visibility.
  await expect(page.getByTestId("desk-ledger-format").last()).toHaveText("Knockout");
  // Same dual-DOM reason as above: the desktop (DOM-last) status-line copy
  // is the one on screen at this spec's default desktop viewport.
  await expect(page.getByText(/entrants?/i).last()).toBeVisible();
});

test("a date past five years leaves Use this template off and says why", async ({ page, request }) => {
  const { data: orgs } = await apiJson<OrgInfo[]>(request, "/api/orgs");
  const orgSlug = orgs?.[0]?.slug;
  if (!orgSlug) throw new Error("no org for the authenticated session — auth.setup.ts must run first");

  await page.goto(`/o/${orgSlug}/c/new`);
  await page.getByTestId("template-card-box-league").click();
  const sheet = page.getByRole("dialog");
  const ends = sheet.getByLabel("Ends on", { exact: false });
  const year = new Date().getUTCFullYear();
  await ends.fill(`${year + 6}-01-01`);
  await expect(ends).toHaveAttribute("max", new RegExp(`^${year + 5}-`));
  await expect(sheet.getByTestId("template-date-too-far")).toContainText(String(year + 5));
  await expect(sheet.getByTestId("template-detail-submit")).toBeDisabled();
});

test("a card names its sport, and picking a start date fills the end date", async ({ page, request }) => {
  const { data: orgs } = await apiJson<OrgInfo[]>(request, "/api/orgs");
  const orgSlug = orgs?.[0]?.slug;
  if (!orgSlug) throw new Error("no org for the authenticated session — auth.setup.ts must run first");

  await page.goto(`/o/${orgSlug}/c/new`);
  await expect(page.getByTestId("template-card-box-league").getByTestId("template-card-sport")).toHaveText("Badminton");
  await page.getByTestId("template-card-box-league").click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByTestId("template-detail-sport")).toHaveText("Badminton");
  const starts = sheet.getByLabel("Starts on", { exact: false });
  const ends = sheet.getByLabel("Ends on", { exact: false });
  await expect(ends).toHaveValue("");
  await starts.fill("2030-06-10");
  await expect(ends).toHaveValue("2030-06-10");
  // Start moves past End: End goes with it.
  await starts.fill("2030-06-12");
  await expect(ends).toHaveValue("2030-06-12");
});
