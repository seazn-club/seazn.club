// Runs ONLY in the seven width projects (mobile-320/360/se/14/430, tablet-768/834 - MOBILE_SPECS in playwright.config.ts).
//
// The billing-group panel's remove dialog on a PAST-DUE bill, at every phone
// and tablet width. A past_due bill is live but not paying, and the server hands out no paid period from it (a ride_out
// lands the org on Community now - detachOrgFromGroup's `paying`), so the dialog states that one outcome with Community's
// live fee and offers no ride-out radio. Desktop is covered by e2e/billing-groups.spec.ts; this file owns the narrow
// widths, where the dialog is a sheet and a long organisation name is the shape that overflows.
//
// Own org per project, released in `finally`: the seven projects share ONE signed-in Pro payer and run side by side, so a
// spec that bent the shared org's own bill to past_due would change every other width's billing page mid-run. Escape
// cancels before any confirm, so nothing is detached and Stripe is never called (the id below is a fixture string).
import { test, expect } from "@playwright/test";
import {
  TAG,
  apiJson,
  expectNoHorizontalScroll,
  planCapSql,
  releaseSeededOrgSql,
  setOrgSubscriptionSql,
  splitOrgIntoOwnGroupSql,
} from "../helpers";
import { projectTag } from "./_shared";

test("past-due group's remove dialog offers only Community, at this width", async ({ page }) => {
  const fee = await planCapSql("registration.fee_percent", "community");
  expect(fee, "premise: Community sets its own entry-fee rate").toBeGreaterThan(0);

  // A realistic long name: the dialog sentence interpolates it, and a phone sheet is where that overflows.
  const name = `Northside Featherstonehaugh Athletic ${TAG}-${projectTag()}`;
  const made = await apiJson<{ id: string }>(page.request, "/api/orgs", "POST", { name });
  expect(made.status, JSON.stringify(made.error)).toBeLessThan(300);
  const orgId = made.data!.id;
  try {
    // A bill of its own, then past_due on a (fixture) Stripe subscription: live, not paying. The panel shows for a
    // group of one here because the payer owns the setup org on another bill.
    await splitOrgIntoOwnGroupSql(orgId);
    await setOrgSubscriptionSql(orgId, {
      plan_key: "pro",
      status: "past_due",
      stripe_subscription_id: `sub_e2e_past_due_${projectTag()}`,
    });
    const active = await apiJson(page.request, "/api/orgs/active", "POST", { org_id: orgId });
    expect(active.status).toBeLessThan(300);

    await page.goto("/settings/billing");
    const panel = page.getByTestId("billing-group-panel");
    await expect(panel).toBeVisible({ timeout: 20_000 });
    await panel.locator("li").filter({ hasText: name }).getByRole("button", { name: "Remove from this bill" }).click();

    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(`${name} has an unpaid invoice on this bill, so it moves to Community now.`);
    // The fee line, with the rate read from plan_entitlements above.
    await expect(dialog).toContainText(`New competitions there use Community's ${fee}% fee.`);
    // No ride-out radio, no choice at all, and not the promise the server would break.
    await expect(dialog.getByRole("radio")).toHaveCount(0);
    await expect(dialog).not.toContainText("Keep its plan until the period ends");
    await expectNoHorizontalScroll(page);

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(panel.getByText(name)).toBeVisible();
  } finally {
    // Back to a non-live community bill, then the slot returned and the org out of every list.
    await setOrgSubscriptionSql(orgId, { plan_key: "community", status: "active", stripe_subscription_id: null });
    await releaseSeededOrgSql(orgId);
  }
});
