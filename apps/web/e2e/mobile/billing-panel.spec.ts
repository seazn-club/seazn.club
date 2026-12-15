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
import { ui } from "../discount-kit";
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

    // Which organisation is about to be removed must be readable: while the list is narrower than 24rem (every phone; and the half-width column
    // the page has from md WHEN its right column has content) the long name takes the whole row, wrapping rather than cutting, with the action
    // under it (beside the button a phone left "Northside Fea…" or less); from 24rem it is one line, as it always was. The list's own width
    // decides, not the screen's. THIS org is past due with no payment overview, no pass and no invoice, so its right column is empty and the grid
    // collapses to ONE column (Task 14's `:empty` rule): from md the list is the whole width (486px at 768) and the inline branch is the right one.
    const row = panel.locator("li").filter({ hasText: name });
    const label = row.locator("span.break-words");
    const removeBtn = row.getByRole("button", { name: "Remove from this bill" });
    await expect(label, "the name's own span").toHaveText(name);
    const nameBox = (await label.boundingBox())!;
    const btnBox = (await removeBtn.boundingBox())!;
    const rowBox = (await row.boundingBox())!;
    const measured = await label.evaluate((el) => ({ clipped: el.scrollWidth > el.clientWidth + 1, whiteSpace: getComputedStyle(el).whiteSpace }));
    // Which branch ran is counted, so neither can go vacuous: EXACTLY ONE of the two runs, picked by the list's measured width (the `if` below
    // reads the same number), and each branch keeps its own real assertions. Phones land in the stacked one, the one-column tablet widths in
    // the inline one.
    const ran = { stacked: 0, inline: 0 };
    ran[rowBox.width < 384 ? "stacked" : "inline"] += 1;
    expect(ran.stacked + ran.inline, `at ${page.viewportSize()?.width}px (the list is ${Math.round(rowBox.width)}px wide) exactly one branch ran`).toBe(1);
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
// 36 px past the card at 320 and the page scrolled sideways (340 px in 320); a trial with no card did the same, in nl at 376 px. The row
// wraps now: the action drops under the plan. Every state the page draws without Stripe, in the four languages, at every width this file
// runs at: each button of the summary sits inside the summary card, each button of Your plan's plan card sits inside that card, and the
// page does not scroll sideways.
//
// RE-SCOPED for the Plan & Billing redesign (Task 16): the old "current plan" card is now TWO boxes, the summary (`data-tour="billing-plan"`,
// carrying the state's ONE action) and the plan card in Your plan (`#your-plan`, headed "Your plan", carrying only what the summary is not).
// Each state's count is the sum of the two. The counts are read from `summaryAction` (lib/billing-summary.ts) and Your plan's own
// predicates, NOT from the old page: with no live Stripe subscription (every state here has `stripe_subscription_id` null) the summary
// never offers "Add a card" (its anchor would land on a payment section that is not drawn), so a trial with no card is now Downgrade
// alone, where the old card drew an "Add a card" link beside it. That one button is gone by design, not by weakening: 4 x (2 + 1 + 1 + 1).
test("the summary and the plan card keep every action inside their card, in every state and language, at this width", async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  const name = `Southside Featherstonehaugh Athletic ${TAG}-${projectTag()}`;
  const made = await apiJson<{ id: string }>(page.request, "/api/orgs", "POST", { name });
  expect(made.status, JSON.stringify(made.error)).toBeLessThan(300);
  const orgId = made.data!.id;
  const inSixDays = new Date(Date.now() + 6 * 86_400_000).toISOString();
  // How many buttons each box draws in each state (a link styled as a button counts): the summary's one action, then the plan card's rest.
  const states = [
    { label: "a lapsed Pro", sub: { plan_key: "pro", status: "canceled", stripe_subscription_id: null }, summary: 1, plan: 1 }, // Subscribe to restore | Downgrade
    { label: "a trial with no card", sub: { plan_key: "pro", status: "trialing", trial_end: inSixDays, stripe_subscription_id: null }, summary: 1, plan: 0 }, // Downgrade
    { label: "an active Pro with no live Stripe subscription", sub: { plan_key: "pro", status: "active", stripe_subscription_id: null }, summary: 1, plan: 0 }, // Downgrade
    { label: "a past-due Pro with no live Stripe subscription", sub: { plan_key: "pro", status: "past_due", stripe_subscription_id: null }, summary: 1, plan: 0 }, // Downgrade
  ] as const;
  const expectedTotal = 4 * states.reduce((n, s) => n + s.summary + s.plan, 0);
  expect(expectedTotal, "premise: the table states five buttons a language").toBe(20);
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
        const summary = page.locator('[data-tour="billing-plan"]');
        await expect(summary, `${locale}, ${state.label}: the summary is on the page`).toBeVisible({ timeout: 20_000 });
        // The plan card is the box headed "Your plan"; a state with no controls of its own draws no such card, and says so.
        const planCard = page.locator("#your-plan > section.card").filter({ has: page.locator("h2", { hasText: ui(locale, "billing.yourPlan") }) });
        await expect(planCard, `${locale}, ${state.label}: the plan card is drawn exactly when it has controls`).toHaveCount(state.plan > 0 ? 1 : 0);
        for (const [box, owner, want] of [[summary, "summary", state.summary], [planCard, "plan card", state.plan]] as const) {
          const buttons = box.locator(".btn");
          await expect(buttons, `${locale}, ${state.label}: the ${owner}'s buttons`).toHaveCount(want);
          if (want === 0) continue;
          const boxRect = (await box.boundingBox())!;
          for (let i = 0; i < want; i += 1) {
            const b = (await buttons.nth(i).boundingBox())!;
            expect(b.x, `${locale}, ${state.label}: ${owner} button ${i} starts inside its card`).toBeGreaterThanOrEqual(boxRect.x - 0.5);
            expect(b.x + b.width, `${locale}, ${state.label}: ${owner} button ${i} ends inside its card`).toBeLessThanOrEqual(boxRect.x + boxRect.width + 0.5);
            checked += 1;
          }
        }
        await expectNoHorizontalScroll(page);
      }
    }
    expect(checked, "anti-vacuity: every button of every state and language was measured").toBe(expectedTotal);
  } finally {
    await setOrgSubscriptionSql(orgId, { plan_key: "community", status: "active", stripe_subscription_id: null });
    await releaseSeededOrgSql(orgId);
  }
});
