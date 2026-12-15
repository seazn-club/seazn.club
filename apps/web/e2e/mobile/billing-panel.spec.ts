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
  planFeePercentSql,
  releaseSeededOrgSql,
  setOrgSubscriptionSql,
  splitOrgIntoOwnGroupSql,
} from "../helpers";
import { projectTag } from "./_shared";

test("past-due group's remove dialog offers only Community, at this width", async ({ page }) => {
  const fee = await planFeePercentSql("community");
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

    // Which organisation is about to be removed must be readable: while the list is narrower than 24rem (every phone, and the half-width column the
    // page has from md to about 1280) the long name takes the whole row, wrapping rather than cutting, with the action under it (beside the button
    // a phone left "Northside Fea…" or less); from 24rem it is one line, as it always was. The list's own width decides, not the screen's.
    const row = panel.locator("li").filter({ hasText: name });
    const label = row.locator("span.break-words");
    const removeBtn = row.getByRole("button", { name: "Remove from this bill" });
    await expect(label, "the name's own span").toHaveText(name);
    const nameBox = (await label.boundingBox())!;
    const btnBox = (await removeBtn.boundingBox())!;
    const rowBox = (await row.boundingBox())!;
    const measured = await label.evaluate((el) => ({ clipped: el.scrollWidth > el.clientWidth + 1, whiteSpace: getComputedStyle(el).whiteSpace }));
    // Which branch ran is counted, so neither can go vacuous: one of the two always runs, and in the seven width projects this file runs in
    // (320 to 834) the list is narrower than 24rem (a phone's whole column, or the half column from md), so it is the stacked one.
    const ran = { stacked: 0, inline: 0 };
    ran[rowBox.width < 384 ? "stacked" : "inline"] += 1;
    expect(ran.stacked + ran.inline, "one of the two branches below ran").toBeGreaterThan(0);
    expect(ran.stacked, `at ${page.viewportSize()?.width}px the list is ${Math.round(rowBox.width)}px wide, under 24rem: the stacked branch runs`).toBe(1);
    if (rowBox.width < 384) {
      expect(measured.clipped, "the whole name is readable, not cut").toBe(false);
      expect(measured.whiteSpace, "the name wraps while the list is narrow").toBe("normal");
      expect(btnBox.y, "the action sits under the name").toBeGreaterThanOrEqual(nameBox.y + nameBox.height - 1);
      expect(nameBox.x + nameBox.width, "the name stays inside its row").toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
    } else {
      expect(btnBox.y, "from 24rem the action is beside the name on one line").toBeLessThan(nameBox.y + nameBox.height);
    }
    await expectNoHorizontalScroll(page);

    await removeBtn.click();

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

// Plan-limits PR 1 gate fix (S2): the current-plan card put the plan on the left and its one action on the right in a row that did not
// wrap. A Pro whose subscription had lapsed has a note and a "Subscribe to restore" button on the left, so "Downgrade to Community" ran
// 36 px past the card at 320 and the page scrolled sideways (340 px in 320); a trial with no card (an "Add a card" button, then Downgrade)
// did the same, in nl at 376 px. The row wraps now: the action drops under the plan. Every state the card draws without Stripe, in the
// four languages, at every width this file runs at: each button of the card sits inside the card, and the page does not scroll sideways.
test("the current-plan card keeps every action inside the card, in every state and language, at this width", async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  const name = `Southside Featherstonehaugh Athletic ${TAG}-${projectTag()}`;
  const made = await apiJson<{ id: string }>(page.request, "/api/orgs", "POST", { name });
  expect(made.status, JSON.stringify(made.error)).toBeLessThan(300);
  const orgId = made.data!.id;
  const inSixDays = new Date(Date.now() + 6 * 86_400_000).toISOString();
  // How many buttons the card draws in each state (a link styled as a button counts): the plan's own action, then Downgrade.
  const states = [
    { label: "a lapsed Pro", sub: { plan_key: "pro", status: "canceled", stripe_subscription_id: null }, buttons: 2 },
    { label: "a trial with no card", sub: { plan_key: "pro", status: "trialing", trial_end: inSixDays, stripe_subscription_id: null }, buttons: 2 },
    { label: "an active Pro with no live Stripe subscription", sub: { plan_key: "pro", status: "active", stripe_subscription_id: null }, buttons: 1 },
    { label: "a past-due Pro with no live Stripe subscription", sub: { plan_key: "pro", status: "past_due", stripe_subscription_id: null }, buttons: 1 },
  ] as const;
  let checked = 0;
  try {
    await splitOrgIntoOwnGroupSql(orgId);
    const active = await apiJson(page.request, "/api/orgs/active", "POST", { org_id: orgId });
    expect(active.status).toBeLessThan(300);
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      await page.context().addCookies([{ name: "seazn_locale", value: locale, url: baseURL! }]);
      for (const state of states) {
        await setOrgSubscriptionSql(orgId, state.sub);
        await page.goto("/settings/billing");
        const card = page.locator('[data-tour="billing-plan"]');
        await expect(card, `${locale}, ${state.label}: the card is on the page`).toBeVisible({ timeout: 20_000 });
        const buttons = card.locator(".btn");
        await expect(buttons, `${locale}, ${state.label}: the card's buttons`).toHaveCount(state.buttons);
        const cardBox = (await card.boundingBox())!;
        for (let i = 0; i < state.buttons; i += 1) {
          const box = (await buttons.nth(i).boundingBox())!;
          expect(box.x, `${locale}, ${state.label}: button ${i} starts inside the card`).toBeGreaterThanOrEqual(cardBox.x - 0.5);
          expect(box.x + box.width, `${locale}, ${state.label}: button ${i} ends inside the card`).toBeLessThanOrEqual(cardBox.x + cardBox.width + 0.5);
          checked += 1;
        }
        await expectNoHorizontalScroll(page);
      }
    }
    // 4 languages x (2 + 2 + 1 + 1) buttons
    expect(checked, "anti-vacuity: every button of every state and language was measured").toBe(24);
  } finally {
    await setOrgSubscriptionSql(orgId, { plan_key: "community", status: "active", stripe_subscription_id: null });
    await releaseSeededOrgSql(orgId);
  }
});
