import { test, expect, type Page, type Locator } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  TAG,
  apiJson,
  groupSeatsPaidSql,
  invalidateOrgEntitlements,
  setEntitlementOverrideSql,
  setGroupSeatsPaidSql,
  splitOrgIntoOwnGroupSql,
} from "./helpers";
import { en } from "./discount-kit";

// The multi-org billing workflow, walked end to end and photographed at every
// step (spec 2026-07-21 billing-groups).
//
// This file does the REAL moves — attach, detach, re-attach, hand over — through
// the UI, not through SQL. That is possible because every Stripe call in the
// model sits behind `hasLiveSubscription(...)`:
//   syncGroupQuantity returns before its first Stripe touch when the group is
//   not live; offerGroupTransfer's card handover is behind
//   `hasLiveSubscription(group) && group.stripe_customer_id` and its else branch
//   completes locally; cancelBillingGroup guards the same way.
// So a group with no `stripe_subscription_id` exercises the whole flow with no
// Stripe API call at all. That group must be
// COMMUNITY: a paid plan with no live subscription is the staff-comp shape and
// takes no new organisation. The payer's bill is therefore Community with
// `orgs.max_owned` lifted on its oldest org (step 01), and turns Pro only for
// step 05's inheritance check. What genuinely needs Stripe — an attach that CHARGES,
// the SetupIntent card handover, and seat arithmetic against a live
// subscription — stays in the mocked usecase suite.
//
// The screenshots are the deliverable as much as the assertions: each `shot`
// is taken immediately after the assertion that proves the state is real, so
// the walkthrough cannot show a screen the product does not actually produce.
//
// ORG BUDGET: owned orgs are a SHARED, run-wide budget — cap and reasoning in
// e2e/auth.setup.ts, "ORG BUDGET". This file mints TWO it reuses throughout,
// plus one transient org in step 02 (create-onto-an-existing-bill), plus THREE
// in the ride-out describe, plus TWO in the full-bill describe at the end.
const SHOTS = resolve(process.cwd(), "e2e/__shots__/billing-groups");

test.describe.serial("billing groups — visual workflow", () => {
  let payerOrg = "";
  let otherOrg = "";
  let groupId = "";
  let payerUserId = "";
  let step = 0;

  test.beforeAll(() => {
    mkdirSync(SHOTS, { recursive: true });
  });

  /**
   * A local SQL client rather than a helpers.ts export, deliberately and
   * temporarily: e2e/helpers.ts is being edited concurrently, and reaching into
   * it for two queries would mean two sessions writing one file. Fold these into
   * helpers once that settles.
   */
  async function db<T>(fn: (sql: import("postgres").Sql) => Promise<T>): Promise<T> {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL required");
    const { default: postgres } = await import("postgres");
    const sql = postgres(url, {
      connection: { search_path: process.env.DB_SCHEMA ?? "seazn_club" },
      ssl: /@(localhost|127\.0\.0\.1)[:/]/.test(url) ? false : "require",
      max: 1,
    });
    try {
      return await fn(sql);
    } finally {
      await sql.end();
    }
  }

  /**
   * Numbered so the artifact can order them without a manifest. NOT wrapped in
   * `.catch(() => undefined)` like the AI-architect helper: a missing shot here
   * is a missing step in the walkthrough, and swallowing it would publish a
   * workflow with a silent hole in it.
   */
  async function shot(target: Page | Locator, name: string): Promise<void> {
    step += 1;
    const file = resolve(SHOTS, `${String(step).padStart(2, "0")}-${name}.png`);
    await target.screenshot({ path: file });
  }

  const panelOf = (page: Page) => page.getByTestId("billing-group-panel");
  const dialogOf = (page: Page) => page.getByRole("alertdialog");

  async function activate(page: Page, orgId: string): Promise<void> {
    const res = await apiJson(page.request, "/api/orgs/active", "POST", { org_id: orgId });
    expect(res.status).toBeLessThan(300);
  }

  async function openBilling(page: Page, orgId: string): Promise<Locator> {
    await activate(page, orgId);
    await page.goto("/settings/billing");
    const panel = panelOf(page);
    await expect(panel).toBeVisible({ timeout: 20_000 });
    return panel;
  }

  /** Confirm the open dialog and wait for the panel to reload behind it. Every
   *  org-level billing act is type-to-confirm, so the action button stays
   *  disabled until "CONFIRM" is typed. */
  async function confirmDialog(page: Page, action: string): Promise<void> {
    const dialog = dialogOf(page);
    const button = dialog.getByRole("button", { name: action });
    await expect(button).toBeDisabled();
    await dialog.getByRole("textbox").fill("CONFIRM");
    await expect(button).toBeEnabled();
    await button.click();
    await expect(dialogOf(page)).toHaveCount(0);
    // Every mutation is followed by `load()`, so the panel is briefly stale.
    // Settle briefly instead of networkidle: the billing page holds a realtime
    // socket, so the network is NEVER idle → networkidle hits the 60s test
    // timeout. Web-first assertions after this auto-wait for the refreshed panel.
    await page.waitForTimeout(500);
  }

  test("01 — a bill with one organisation, and others that could join it", async ({ page }) => {
    const a = await apiJson<{ id: string }>(page.request, "/api/orgs", "POST", {
      name: `Riverside ${TAG}`,
    });
    expect(a.status).toBeLessThan(300);
    payerOrg = a.data!.id;

    const b = await apiJson<{ id: string }>(page.request, "/api/orgs", "POST", {
      name: `Northside ${TAG}`,
    });
    expect(b.status).toBeLessThan(300);
    otherOrg = b.data!.id;

    // Individual by default (#212): every new org mints its OWN community group
    // (lib/auth.ts createOrgForUser). So these two arrive on SEPARATE bills, with
    // nothing to break apart — the journey opens where a real customer starts:
    // separate organisations, separate bills. (Before #212 a second org joined
    // its creator's existing group, and this step had to split them back out.)
    const groups = await db((sql) =>
      sql<{ id: string; subscription_id: string }[]>`
        select id, subscription_id from organizations where id in (${payerOrg}, ${otherOrg})`,
    );
    const groupOf = (orgId: string) => groups.find((g) => g.id === orgId)!.subscription_id;
    // The default IS separation: two freshly-created orgs sit on two bills.
    expect(groupOf(payerOrg)).not.toBe(groupOf(otherOrg));

    // The payer's bill stays COMMUNITY, with room. A paid
    // plan with no live Stripe subscription takes no new organisation, and buying
    // a live one is checkout's job, which DOES need Stripe. Community is the one
    // open bill with no Stripe; the room is `orgs.max_owned` on payerOrg, the
    // group's OLDEST org, which groupOrgLimit resolves through (50 is what step
    // 11 restores). Step 05 turns the bill Pro for its own check. Everything after
    // this point is the real product.
    const row = await db(async (sql) => {
      const gid = groupOf(payerOrg);
      await sql`update subscriptions set plan_key = 'community', status = 'active', quantity_paid = 1
                 where id = ${gid}`;
      const [g] = await sql<{ owner_user_id: string }[]>`
        select owner_user_id from subscriptions where id = ${gid}`;
      return { groupId: gid, ownerId: g.owner_user_id };
    });
    groupId = row.groupId;
    payerUserId = row.ownerId;
    await setEntitlementOverrideSql(payerOrg, "orgs.max_owned", 50);

    const panel = await openBilling(page, payerOrg);
    await expect(panel.getByText("1 organisation · room for 50")).toBeVisible();
    await expect(panel.getByRole("button", { name: `Northside ${TAG}` })).toBeVisible();
    // The summary above the sections counts the same bill: one of the fifty it has room for (Task 10, one helper behind both numbers).
    await expect(page.getByTestId("billing-summary-orgs")).toContainText(en("billing.summary.orgsOf", { count: 1, max: 50 }));
    await shot(panel, "one-org-on-the-bill");
  });

  test("02 — a new organisation can be created straight onto an existing bill", async ({ page }) => {
    // Share AT CREATION (#212): the create-org form's "Add to an existing bill"
    // choice POSTs `attachToGroupId`, and this drives that same server path
    // (matching how every other step here issues requests). The org is born on
    // the payer's paid group instead of a bill of its own.
    const created = await apiJson<{ id: string; attach?: { ok: boolean; charged?: boolean } }>(
      page.request,
      "/api/orgs",
      "POST",
      { name: `Eastside ${TAG}`, attachToGroupId: groupId },
    );
    expect(created.status).toBeLessThan(300);
    expect(created.data!.attach?.ok).toBe(true);
    const thirdOrg = created.data!.id;

    try {
      // It really landed on the payer's group — one bill now covers both.
      const landed = await db((sql) =>
        sql<{ subscription_id: string }[]>`
          select subscription_id from organizations where id = ${thirdOrg}`,
      );
      expect(landed[0].subscription_id).toBe(groupId);

      const panel = await openBilling(page, payerOrg);
      // The bill count rose from one to two, and both organisations are on it.
      // quantity_paid stays 1: the group is not live, so nothing was billed.
      await expect(panel.getByTestId("billing-group-head")).toHaveText(/^2 organisations\b/);
      expect(await groupSeatsPaidSql(groupId), "nothing was billed, so no seat was paid for").toBe(1);
      await expect(panel.getByText(`Riverside ${TAG}`)).toBeVisible();
      await expect(panel.getByText(`Eastside ${TAG}`)).toBeVisible();
      await shot(panel, "created-onto-an-existing-bill");
    } finally {
      // Restore the spine: the rest of the journey walks Riverside + Northside,
      // so give Eastside a bill of its own again and leave the group at one org.
      await splitOrgIntoOwnGroupSql(thirdOrg);
    }
  });

  test("03 — moving an organisation in says what it costs before the click", async ({ page }) => {
    const panel = await openBilling(page, payerOrg);
    await panel.getByRole("button", { name: `Northside ${TAG}` }).click();

    const dialog = dialogOf(page);
    await expect(dialog).toBeVisible();
    // The bill is Community with no Stripe subscription (step 01): nothing is
    // billed, so the dialog says nothing about money.
    // It used to say "your bill goes up by …" here, on a bill that bills
    // nothing. The charged bodies, monthly and yearly, are covered where Stripe
    // is mocked (components/__tests__/billing-group-attach-dialog.test.tsx).
    await expect(dialog).toContainText(`Northside ${TAG} moves onto this plan straight away.`);
    await expect(dialog).not.toContainText("your bill goes up by");
    await expect(dialog).not.toContainText("invoice");
    await expect(dialog).not.toContainText("charged");
    await shot(dialog, "attach-confirm-no-bill");
  });

  test("04 — the attach actually happens", async ({ page }) => {
    const panel = await openBilling(page, payerOrg);
    // A marker that only survives while this document does: the counts below must move WITHOUT a reload (the panel's own refresh).
    await page.evaluate(() => {
      (window as unknown as { __billingNoReload?: number }).__billingNoReload = 1;
    });
    await panel.getByRole("button", { name: `Northside ${TAG}` }).click();
    await confirmDialog(page, "Move it onto this bill");

    const after = panelOf(page);
    await expect(after.getByText(`Riverside ${TAG}`)).toBeVisible();
    await expect(after.getByText(`Northside ${TAG}`)).toBeVisible();
    // quantity_paid does NOT move on a non-live group — nothing was billed, so
    // nothing may claim to have been paid for.
    await expect(after.getByTestId("billing-group-head")).toHaveText(/^2 organisations\b/);
    // Add-then-count (Task 10): the summary's own count moved with the panel's, and the page was never reloaded.
    await expect(page.getByTestId("billing-summary-orgs"), "the summary counts the added organisation").toContainText(
      en("billing.summary.orgsOf", { count: 2, max: 50 }),
    );
    expect(
      await page.evaluate(() => (window as unknown as { __billingNoReload?: number }).__billingNoReload),
      "no reload: the marker set before the move is still on the window",
    ).toBe(1);
    expect(await groupSeatsPaidSql(groupId), "seats paid did not move").toBe(1);
    await shot(after, "two-orgs-on-one-bill");
  });

  test("05 — the joined organisation inherits the plan on its own page", async ({ page }) => {
    // The point of the whole model: Northside did not buy anything, and is Pro.
    // The bill turns Pro only NOW, after step 04's attach (fixture; see step 01).
    // It is repriced by the payer's GROUP id, so Northside reads Pro only because
    // step 04 really put it on that group. Back to Community in `finally`: a Pro
    // bill with no Stripe takes no new organisation, and step 10 moves Northside
    // back onto it.
    await db((sql) => sql`update subscriptions set plan_key = 'pro' where id = ${groupId}`);
    try {
      await activate(page, otherOrg);
      await page.goto("/settings/billing");
      await expect(page.getByRole("heading", { name: "Plan & Billing" })).toBeVisible({
        timeout: 20_000,
      });
      const sub = await apiJson<{ plan_key: string; status: string }>(
        page.request,
        `/api/orgs/${otherOrg}/subscription`,
      );
      expect(sub.data?.plan_key).toBe("pro");
      await shot(page, "joined-org-is-pro");
    } finally {
      await db((sql) => sql`update subscriptions set plan_key = 'community' where id = ${groupId}`);
    }
  });

  test("06 — removing an organisation says what it costs and what it does not", async ({
    page,
  }) => {
    const panel = await openBilling(page, payerOrg);
    const row = panel.locator("li").filter({ hasText: `Northside ${TAG}` });
    await row.getByRole("button", { name: "Remove from this bill" }).click();

    const dialog = dialogOf(page);
    await expect(dialog).toBeVisible();
    // This workflow's group is non-live (no stripe_subscription_id, see file
    // header), so removal has no paid seat to ride out or free: the org moves to
    // Community now and there is nothing to refund.
    await expect(dialog).toContainText("moves to its own Community plan now");
    await expect(dialog).toContainText("there is nothing to refund");
    await shot(dialog, "detach-confirm");
  });

  test("07 — the detach happens, and the organisation lands on its own plan", async ({ page }) => {
    const panel = await openBilling(page, payerOrg);
    const row = panel.locator("li").filter({ hasText: `Northside ${TAG}` });
    await row.getByRole("button", { name: "Remove from this bill" }).click();
    await confirmDialog(page, "Take it off this bill");

    const after = panelOf(page);
    // Scoped to the BILL ROWS, not the panel. The panel is where candidates
    // live too, and a detached org lands in a group of its own — which makes it
    // immediately re-addable, so its name is still on screen, now as an "add"
    // button. Asserting its absence from the whole panel failed for exactly
    // that reason, and would have been the wrong thing to demand anyway.
    const rows = after.locator("li").filter({ has: page.getByRole("button", { name: "Remove from this bill" }) });
    await expect(rows.filter({ hasText: `Northside ${TAG}` })).toHaveCount(0);
    await expect(rows.filter({ hasText: `Riverside ${TAG}` })).toHaveCount(1);
    // Positive proof the detach did what it claims: it is offerable again,
    // which only happens once it is in a group of its own.
    await expect(after.getByRole("button", { name: `Northside ${TAG}` })).toBeVisible();
    await shot(after, "back-to-one-org");

    // It kept the plan it was paid up for, on a group of its own — not a
    // silent downgrade the moment the payer let go.
    const moved = await db((sql) =>
      sql<{ subscription_id: string }[]>`
        select subscription_id from organizations where id = ${otherOrg}`,
    );
    expect(moved[0].subscription_id).not.toBe(groupId);

    // Email outbox, phase 3 wave 4: a detach tells only the party who did NOT press the button. Here the one actor owns the
    // org AND pays for the group, so there is nobody else to tell: no `group_org_removed` and no `group_org_left` row, by the
    // detached org or by this detach's ref (`group_detach`, the org's new subscription). Such a row would be written in the
    // detach's own transaction, which the reads above have already seen commit, so there is nothing to poll for. The positive
    // pair (the payer removes another owner's org; an org's own owner leaves) is
    // src/server/usecases/__tests__/billing-group-detach-notify.test.ts: this journey has no second person to detach.
    // Premise, not assumed: the payer (who pressed the button: only the payer sees this panel) also owns the detached org.
    const detachedOwners = await db((sql) =>
      sql<{ user_id: string }[]>`
        select user_id from org_members where org_id = ${otherOrg} and role = 'owner'`,
    );
    expect(detachedOwners.map((o) => o.user_id), "premise: the payer owns the detached org").toEqual([payerUserId]);
    const detachMail = await db((sql) =>
      sql<{ kind: string }[]>`
        select kind from email_outbox
         where kind in ('group_org_removed', 'group_org_left')
           and (org_id = ${otherOrg} or (ref_type = 'group_detach' and ref_id = ${moved[0].subscription_id}))`,
    );
    expect(detachMail.map((r) => r.kind), "no detach notice when the actor owns both the org and the bill").toEqual([]);
  });

  test("08 — an organisation that already pays for itself cannot just join", async ({ page }) => {
    // attachOrgToGroup refuses this with a 409: Stripe cannot move credit
    // between customers, and refunding an annual plan mid-term could be $130+.
    // The panel used to offer it anyway, so the payer agreed to a charge and
    // THEN got the error. Now the rule is on screen instead of the button.
    await db((sql) =>
      sql`update subscriptions
             set status = 'active', plan_key = 'pro',
                 stripe_subscription_id = ${"sub_e2e_paying"}
           where id = (select subscription_id from organizations where id = ${otherOrg})`,
    );
    try {
      const panel = await openBilling(page, payerOrg);
      // Scoped to the org this test just made self-paying. Unscoped, the
      // locator matched TWO rows and died on a strict-mode violation: an
      // earlier test in this file leaves "Departed" self-paying too, so by 08
      // the panel legitimately lists two. It passes alone and fails in the
      // full project every time — the ambiguity is in the assertion, not the
      // page, and naming the subject is what fixes it.
      await expect(
        panel.locator("li").filter({ hasText: `Northside ${TAG}` }).getByText(/pays for its own subscription/),
      ).toBeVisible();
      // And it is not offerable: no button, so no dialog promising a charge.
      await expect(panel.getByRole("button", { name: `Northside ${TAG}` })).toHaveCount(0);
      await shot(panel, "already-paying-cannot-join");
    } finally {
      await db((sql) =>
        sql`update subscriptions
               set stripe_subscription_id = null, plan_key = 'community'
             where id = (select subscription_id from organizations where id = ${otherOrg})`,
      );
    }
  });

  test("09 — a paid slot that has been freed is stated, with its number", async ({ page }) => {
    // Three seats were paid for at renewal; two organisations left the bill.
    // This is the state that makes the next move free, and the reason the panel
    // never merges the two counts into "1 of 3".
    await setGroupSeatsPaidSql(groupId, 3);
    const panel = await openBilling(page, payerOrg);
    await expect(panel.getByTestId("billing-group-head")).toHaveText(/^1 organisation\b/);
    await expect(panel.getByText(/Paid slots free until renewal: 2\b/)).toBeVisible();
    await shot(panel, "freed-slots");
  });

  test("10 — moving into a slot already paid for is offered as free", async ({ page }) => {
    const panel = await openBilling(page, payerOrg);
    await panel.getByRole("button", { name: `Northside ${TAG}` }).click();

    const dialog = dialogOf(page);
    await expect(dialog).toBeVisible();
    // Still the Community bill of step 01, which bills nothing whatever its
    // seat count says, so the body is the no-bill one
    // rather than the freed-slot one — that body needs a LIVE bill, and is
    // driven in billing-groups.spec.ts ("moving into a slot already paid for").
    // The move itself happens below, so this bill stays non-live: a live one
    // would send the attach to Stripe.
    await expect(dialog).toContainText(`Northside ${TAG} moves onto this plan straight away.`);
    await expect(dialog).not.toContainText("your bill goes up by");
    await expect(dialog).not.toContainText("invoice");
    await shot(dialog, "attach-confirm-no-bill-freed-slots");

    await confirmDialog(page, "Move it onto this bill");
    const after = panelOf(page);
    await expect(after.getByTestId("billing-group-head")).toHaveText(/^2 organisations\b/);
    // Three seats paid, two organisations in them: one slot is still free.
    await expect(after.getByText(/Paid slots free until renewal: 1\b/)).toBeVisible();
    await shot(after, "re-attached-into-a-freed-slot");
  });

  test("11 — a full plan says so instead of offering a move it would refuse", async ({ page }) => {
    // groupOrgLimit resolves through the OLDEST org in the group.
    await setEntitlementOverrideSql(payerOrg, "orgs.max_owned", 2);
    try {
      const panel = await openBilling(page, payerOrg);
      await expect(
        panel.getByText(/This plan covers 2 organisations, and they are all in use/),
      ).toBeVisible();
      await shot(panel, "plan-is-full");
    } finally {
      await setEntitlementOverrideSql(payerOrg, "orgs.max_owned", 50);
    }
  });

  test("12 — with nobody else owning an org here, the handover explains itself", async ({
    page,
  }) => {
    const panel = await openBilling(page, payerOrg);
    await expect(
      panel.getByText(/You can only hand this bill to someone who owns one/),
    ).toBeVisible();
    await shot(panel, "handover-no-recipients");
  });

  test("13 — handing the whole bill to someone else", async ({ page }) => {
    // Give Northside a different owner, which is what makes them a candidate.
    // Ownership of an ORG is separate from who pays, and it is the only consent
    // in the no-card handover path.
    const heirEmail = `delivered+e2e-heir-${TAG}@resend.dev`;
    const heir = await db(async (sql) => {
      await sql`insert into users (email, display_name, email_verified)
                values (${heirEmail}, ${"Sam Heir"}, true) on conflict (email) do nothing`;
      const [u] = await sql<{ id: string }[]>`select id from users where email = ${heirEmail}`;
      await sql`delete from org_members where org_id = ${otherOrg} and role = 'owner'`;
      await sql`insert into org_members (org_id, user_id, role)
                values (${otherOrg}, ${u.id}, 'owner')`;
      return u.id;
    });

    try {
      const panel = await openBilling(page, payerOrg);
      // No live subscription, so the handover is immediate and the explainer
      // must NOT promise a card step — the pair that has been wrong once.
      await expect(panel.getByText(/There is nothing to bill on this plan/)).toBeVisible();
      await expect(
        panel.getByText(/Your card stays on the bill until theirs is confirmed/),
      ).toHaveCount(0);
      await shot(panel, "handover-picker");

      await panel.getByRole("button", { name: /Sam Heir/ }).click();
      const dialog = dialogOf(page);
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("hands the bill to Sam Heir straight away");
      await shot(dialog, "handover-confirm");

      await confirmDialog(page, "Offer the bill");

      // The bill really changed hands: the former payer is no longer the payer,
      // so the panel is not theirs to see.
      const owner = await db((sql) =>
        sql<{ owner_user_id: string }[]>`
          select owner_user_id from subscriptions where id = ${groupId}`,
      );
      expect(owner[0].owner_user_id).toBe(heir);

      // Email outbox, phase 3 wave 4: the immediate handover queues ONE `group_transfer_complete` row in its own transaction,
      // ref the group (`subscription`), addressed to the heir's account and address, no organisation on it (a group can span
      // several). This server has no Resend key, so the first attempt (made after commit, hence the poll) settles it with no
      // body kept.
      const handoverMail = () =>
        db((sql) =>
          sql<{ userId: string | null; recipient: string; orgId: string | null; status: string; hasBody: boolean }[]>`
            select recipient_user_id as "userId", recipient, org_id as "orgId", status,
                   body_sealed is not null as "hasBody"
              from email_outbox
             where kind = 'group_transfer_complete' and ref_type = 'subscription' and ref_id = ${groupId}`,
        );
      await expect
        .poll(
          async () => {
            const rows = await handoverMail();
            return rows.length > 0 && rows.every((r) => r.status !== "queued" && r.status !== "sending");
          },
          { timeout: 20_000, message: "the handover notice was queued and its first attempt made" },
        )
        .toBe(true);
      expect(
        (await handoverMail()).map((r) => ({
          userId: r.userId,
          recipient: r.recipient,
          orgId: r.orgId,
          waiting: r.status === "queued" || r.status === "sending",
          hasBody: r.hasBody,
        })),
        "one handover notice, to the heir's account and address, attempted, no body kept",
      ).toEqual([{ userId: heir, recipient: heirEmail, orgId: null, waiting: false, hasBody: false }]);

      await page.goto("/settings/billing", { waitUntil: "load" });
      await page.waitForTimeout(500); // settle, not networkidle (realtime socket never idles → 60s hang)
      await expect(panelOf(page)).toHaveCount(0);
      await shot(page, "handed-over-panel-gone");
    } finally {
      // Give the bill and the org back: this file runs on the SHARED Pro user
      // and every serial spec after it assumes that user still pays for its own
      // organisations.
      await db(async (sql) => {
        await sql`update subscriptions set owner_user_id = ${payerUserId} where id = ${groupId}`;
        await sql`delete from org_members where org_id = ${otherOrg} and role = 'owner'`;
        await sql`insert into org_members (org_id, user_id, role)
                  values (${otherOrg}, ${payerUserId}, 'owner')`;
      });
    }
  });

  test("14 — the panel on a phone", async ({ page }) => {
    await setGroupSeatsPaidSql(groupId, 3);
    await page.setViewportSize({ width: 390, height: 844 });
    const panel = await openBilling(page, payerOrg);
    await shot(panel, "mobile-panel");
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  });

  test("15 — what the pricing page promises about it", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/pricing");
    const row = page.getByText("Organisations on one bill").first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await row.scrollIntoViewIfNeeded();
    await shot(page, "pricing-row");
  });

  test("16 — the help page a customer lands on", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/help/billing/groups");
    await expect(page.getByRole("heading").first()).toBeVisible({ timeout: 20_000 });
    await shot(page, "help-page");
  });
});

// A ride-out bill (a paid plan with
// no Stripe subscription, minted by a ride_out detach) takes no new
// organisation, so the create-org form must not offer it.
//
// Its own describe, NOT a step of the serial walkthrough above: it seeds its
// own three bills, so a red step in the walkthrough cannot skip it, and it
// never touches the walkthrough's group. This file runs in the serial phase
// (one worker), so nothing else moves these bills while it runs.
//
// ORG BUDGET: mints THREE organisations (see e2e/auth.setup.ts, "ORG BUDGET").
test.describe("billing groups — a ride-out bill on the create-org form", () => {
  async function db<T>(fn: (sql: import("postgres").Sql) => Promise<T>): Promise<T> {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL required");
    const { default: postgres } = await import("postgres");
    const sql = postgres(url, {
      connection: { search_path: process.env.DB_SCHEMA ?? "seazn_club" },
      ssl: /@(localhost|127\.0\.0\.1)[:/]/.test(url) ? false : "require",
      max: 1,
    });
    try {
      return await fn(sql);
    } finally {
      await sql.end();
    }
  }

  test("a ride-out bill is not offered on the create-org form", async ({ page }) => {
    const mk = async (name: string) => {
      const res = await apiJson<{ id: string }>(page.request, "/api/orgs", "POST", { name });
      expect(res.status).toBeLessThan(300);
      return res.data!.id;
    };
    // Each is born on its own community bill (#212).
    const paying = await mk(`Paying Club ${TAG}`);
    const rider = await mk(`Ride Out Rovers ${TAG}`);
    const open = await mk(`Open Bill ${TAG}`);

    // The paying group: Pro, active, a period end to ride out to, holding
    // `paying` and `rider`. Buying the plan is checkout's job (Stripe), so it
    // is SQL; everything after it goes through the product. No Stripe id, so
    // the detach below makes no Stripe call (syncGroupQuantity returns first).
    const payingGroup = await db(async (sql) => {
      const [p] = await sql<{ subscription_id: string }[]>`
        select subscription_id from organizations where id = ${paying}`;
      const [r] = await sql<{ subscription_id: string }[]>`
        select subscription_id from organizations where id = ${rider}`;
      await sql`update subscriptions
                   set plan_key = 'pro', status = 'active', quantity_paid = 2,
                       current_period_end = now() + interval '20 days'
                 where id = ${p.subscription_id}`;
      await sql`update organizations set subscription_id = ${p.subscription_id} where id = ${rider}`;
      // The rider's own community bill is empty now: drop it, as a real move
      // would, or it lists as an open bill named after nothing.
      await sql`delete from subscriptions s where s.id = ${r.subscription_id}
                  and not exists (select 1 from organizations o where o.subscription_id = s.id)`;
      return p.subscription_id;
    });

    // The ride-out, through the real detach route.
    const detached = await apiJson<{ subscription_id: string }>(
      page.request,
      "/api/billing/group/detach",
      "POST",
      { org_id: rider, mode: "ride_out" },
    );
    expect(detached.status).toBeLessThan(300);
    const rideOut = detached.data!.subscription_id;
    // Premise: it IS the ride-out shape, so the absence below is about it.
    const [shape] = await db((sql) =>
      sql<{ plan_key: string; stripe_subscription_id: string | null; comped_until: Date | null }[]>`
        select plan_key, stripe_subscription_id, comped_until from subscriptions where id = ${rideOut}`,
    );
    expect(shape.plan_key).toBe("pro");
    expect(shape.stripe_subscription_id).toBeNull();
    expect(shape.comped_until).not.toBeNull();

    // The positive's bill: community, open, with room (community's own cap is
    // one; groupOrgLimit resolves through the group's oldest org).
    await setEntitlementOverrideSql(open, "orgs.max_owned", 5);
    // Against a cached target (staging) the plan-base read would win for 300s.
    await invalidateOrgEntitlements(page.request, open);
    const listed = await apiJson<{ id: string; accepts_orgs: boolean }[]>(
      page.request,
      "/api/billing/groups",
    );
    const flag = (id: string) => listed.data!.find((g) => g.id === id)?.accepts_orgs;
    expect(flag(rideOut), "the listing reports the ride-out closed").toBe(false);
    expect(flag(payingGroup), "Pro with no Stripe (the comp shape) is closed too").toBe(false);

    await page.goto("/orgs/new");
    const bills = page.locator("fieldset");
    await bills.getByRole("button", { name: "Add to an existing bill" }).click();
    // Positive first: the open bill IS offered, so the list has loaded and the
    // absences below are not a page that has not rendered yet.
    await expect(bills.getByRole("button", { name: new RegExp(`Open Bill ${TAG}`) })).toBeVisible({
      timeout: 20_000,
    });
    await expect(bills.getByRole("button", { name: new RegExp(`Ride Out Rovers ${TAG}`) })).toHaveCount(0);
    await expect(bills.getByRole("button", { name: new RegExp(`Paying Club ${TAG}`) })).toHaveCount(0);
  });
});

// Extra organisation places
// are arranged by our team, so a FULL bill on a plan that holds places offers
// the contact page — never the Add-ons tab, which sells nothing any more.
//
// Its own describe, like the ride-out one: it seeds its own bill, so a red step
// in the walkthrough cannot skip it, and it never touches the walkthrough's
// group. The bill is live Pro by SQL with a fixture Stripe id that nothing here
// dereferences (the listing and the form read columns only), full at a cap of 2
// set by an override on its oldest org — the cap `groupOrgLimit` resolves.
//
// ORG BUDGET: mints TWO organisations (see e2e/auth.setup.ts, "ORG BUDGET").
test.describe("billing groups — a full bill on the create-org form", () => {
  async function db<T>(fn: (sql: import("postgres").Sql) => Promise<T>): Promise<T> {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL required");
    const { default: postgres } = await import("postgres");
    const sql = postgres(url, {
      connection: { search_path: process.env.DB_SCHEMA ?? "seazn_club" },
      ssl: /@(localhost|127\.0\.0\.1)[:/]/.test(url) ? false : "require",
      max: 1,
    });
    try {
      return await fn(sql);
    } finally {
      await sql.end();
    }
  }

  test("at the limit the create-org form offers Contact us, linking to /contact?topic=more-orgs, and no Add-ons link", async ({
    page,
  }) => {
    const mk = async (name: string) => {
      const res = await apiJson<{ id: string }>(page.request, "/api/orgs", "POST", { name });
      expect(res.status).toBeLessThan(300);
      return res.data!.id;
    };
    // Each is born on its own community bill (#212); the second joins the first's.
    const first = await mk(`Full Bill ${TAG}`);
    const second = await mk(`Full Bill Two ${TAG}`);
    const bill = await db(async (sql) => {
      const [a] = await sql<{ subscription_id: string }[]>`select subscription_id from organizations where id = ${first}`;
      const [b] = await sql<{ subscription_id: string }[]>`select subscription_id from organizations where id = ${second}`;
      await sql`update subscriptions
                   set plan_key = 'pro', status = 'active', stripe_subscription_id = ${`sub_e2e_full_${TAG}`}
                 where id = ${a.subscription_id}`;
      await sql`update organizations set subscription_id = ${a.subscription_id} where id = ${second}`;
      // The second org's own community bill is empty now: drop it, as a real move would.
      await sql`delete from subscriptions s where s.id = ${b.subscription_id}
                  and not exists (select 1 from organizations o where o.subscription_id = s.id)`;
      return a.subscription_id;
    });
    await setEntitlementOverrideSql(first, "orgs.max_owned", 2);
    // Against a cached target (staging) the plan-base read would win for 300s.
    await invalidateOrgEntitlements(page.request, first);
    try {
      // Premise: the listing reports this bill open, live, Pro and FULL — the state the link is for.
      const listed = await apiJson<{ id: string; accepts_orgs: boolean; max_orgs: number | null; orgs: unknown[] }[]>(
        page.request,
        "/api/billing/groups",
      );
      const row = listed.data!.find((g) => g.id === bill);
      expect(row, "the payer's full bill is listed").toBeTruthy();
      expect(row!.accepts_orgs, "a live Pro bill takes organisations").toBe(true);
      expect([row!.orgs.length, row!.max_orgs], "…and is full: 2 held against a cap of 2").toEqual([2, 2]);

      await page.goto("/orgs/new");
      const bills = page.locator("fieldset");
      // The fieldset renders only once the bills have loaded, so the toggle's state below is final.
      const addToExisting = bills.getByRole("button", { name: "Add to an existing bill" });
      await expect(addToExisting).toBeVisible({ timeout: 20_000 });
      // With another bill of this user's open, the full bill's own row carries the link (inside the picker); with none open, the
      // link stands next to "No eligible bills". Either way it is the same link.
      if (await addToExisting.isEnabled()) await addToExisting.click();
      const contact = bills.locator('a[href="/contact?topic=more-orgs"]', {
        hasText: "Need more than 2 organisations? Contact us",
      });
      await expect(contact, "the full Pro bill offers the contact page").toBeVisible({ timeout: 20_000 });
      await expect(page.locator('a[href*="/settings/add-ons"]'), "…and never the Add-ons tab").toHaveCount(0);

      await contact.click();
      await expect(page, "the link lands on the contact page with its topic").toHaveURL(/\/contact\?topic=more-orgs$/, {
        timeout: 20_000,
      });
    } finally {
      // Back to a bill nothing else can mistake for a live one.
      await db(async (sql) => {
        await sql`update subscriptions set plan_key = 'community', stripe_subscription_id = null where id = ${bill}`;
        await sql`delete from org_entitlement_overrides where org_id = ${first} and feature_key = 'orgs.max_owned'`;
      });
      await invalidateOrgEntitlements(page.request, first);
    }
  });
});
