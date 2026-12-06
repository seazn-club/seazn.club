// Staff set the extra organisation places on a REAL sandbox
// subscription through the /admin/orgs/[id] panel, and the payer then attaches the (P+1)th organisation onto the place that bought.
//
// This is the seam's producer→consumer proof (AGENTS.md class 1): the panel → POST /api/admin/orgs/[id]/extra-org-places →
// staffSetExtraOrgPlaces → Stripe (the rider item) → the Stripe webhook, which is the ONLY writer of `org_addons` (ruling R4, so this
// waits for it with expect.poll and never seeds the row) → the payer's billing panel, whose attach dialog must say the place is
// already paid for → the attach, which must not charge or touch the plan item.
//
// Runs only where the server's Stripe is the sandbox and the catalog is synced (the walkthrough legs: real test-mode key,
// `stripe:sync`, a `stripe listen` forwarder). Anywhere else it skips, naming what is missing. Desktop project only: /admin is
// staff-only and verified at 1280 (AGENTS.md). Screenshots go to the test's output dir, never the repo.
import { test, expect, type Page } from "@playwright/test";
import Stripe from "stripe";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { TAG, apiJson } from "../helpers";
import { signInAs } from "../overlay-kit";

const STRIPE_KEY = process.env.STRIPE_SECRET_KEY ?? "";
const SANDBOX = STRIPE_KEY.startsWith("sk_test_") || STRIPE_KEY.startsWith("rk_test_");
const stripe = new Stripe(SANDBOX ? STRIPE_KEY : "sk_test_missing");

// The payer's dialog copy, from the dictionary the page renders (never retyped here).
const UI = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../src/dictionaries/en/ui.json", import.meta.url)), "utf8"),
) as Record<string, string>;
const PAID_PLACE = UI["billing.group.attach.confirmPaidPlace"]!;
const ATTACH_ACTION = UI["billing.group.attach.confirmAction"]!;

/** helpers.ts's withDb is module-private — the stream-credits-admin.spec.ts local copy, same shape. */
async function withDb<T>(fn: (sql: import("postgres").Sql) => Promise<T>): Promise<T> {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error("DATABASE_URL required for direct DB setup in e2e");
  const { default: postgres } = await import("postgres");
  const sql = postgres(dbUrl, {
    connection: { search_path: process.env.DB_SCHEMA ?? "seazn_club" },
    ssl: process.env.DATABASE_SSL === "disable" ? false : /@(localhost|127\.0\.0\.1)[:/]/.test(dbUrl) ? false : "require",
    prepare: !dbUrl.includes(":6543"),
    max: 1,
  });
  try {
    return await fn(sql);
  } finally {
    await sql.end();
  }
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: join(process.env.VISUAL_DIR ?? test.info().outputDir, name), fullPage: true });

const minted: { staffEmail?: string; customerId?: string } = {};

// afterAll runs on a timeout; an in-test finally does not. The staff bit never outlives the run, and deleting the sandbox customer
// cancels its subscription with it.
test.afterAll(async () => {
  if (minted.staffEmail) {
    await withDb((sql) => sql`update users set is_staff = false, staff_role = null where email = ${minted.staffEmail!}`);
  }
  if (minted.customerId) await stripe.customers.del(minted.customerId).catch(() => undefined);
});

test("staff set one extra organisation place on a live monthly bill; Stripe's webhook records it; the payer then moves the (P+1)th organisation onto it at no charge, and the Adjustments log shows the staff change with its reason", async ({
  page,
}) => {
  test.setTimeout(240_000);
  test.skip(!SANDBOX, "needs a test-mode STRIPE_SECRET_KEY (the walkthrough legs carry one)");
  const [prices] = await withDb((sql) => sql<{ monthly: string | null }[]>`
    select stripe_price_id_monthly as monthly from plans where key = 'pro'`);
  test.skip(!prices?.monthly, "plans.pro has no stripe_price_id_monthly — run `npm run stripe:sync`");
  const [rider] = (await stripe.prices.list({ lookup_keys: ["seazn_extra_org_pro_monthly"], active: true, limit: 1 })).data;
  test.skip(!rider, "the Pro monthly extra-organisation price is not in this sandbox — run `npm run stripe:sync`");

  // --- the rig: a fresh payer, a fresh superadmin, a Pro bill, and one more org of the payer's on a bill of its own -------------
  const tag = `${TAG}-${randomBytes(4).toString("hex")}`;
  const payerEmail = `delivered+places-payer-${tag}@resend.dev`;
  const staffEmail = `delivered+places-staff-${tag}@resend.dev`;
  minted.staffEmail = staffEmail;
  const payerOrgName = `Places Riverside ${tag}`;
  const joinerName = `Places Northside ${tag}`;
  const rig = await withDb(async (sql) => {
    const [{ id: payerId }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified) values (${payerEmail}, ${"Places Payer " + tag}, true) returning id`;
    const [{ id: staffId }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified, is_staff, staff_role)
      values (${staffEmail}, ${"Places Staff " + tag}, true, true, 'superadmin') returning id`;
    const [{ id: groupId }] = await sql<{ id: string }[]>`
      insert into subscriptions (owner_user_id, plan_key, status, quantity_paid) values (${payerId}, 'pro', 'active', 1) returning id`;
    const mkOrg = async (name: string, slug: string, subscriptionId: string) => {
      const [{ id }] = await sql<{ id: string }[]>`
        insert into organizations (name, slug, status, created_by, subscription_id)
        values (${name}, ${slug}, 'active', ${payerId}, ${subscriptionId}) returning id`;
      await sql`insert into org_members (org_id, user_id, role) values (${id}, ${payerId}, 'owner')`;
      return id;
    };
    const payerOrg = await mkOrg(payerOrgName, `places-a-${tag}`, groupId);
    const [{ id: ownGroup }] = await sql<{ id: string }[]>`
      insert into subscriptions (owner_user_id, plan_key, status, quantity_paid) values (${payerId}, 'community', 'active', 1) returning id`;
    const joiner = await mkOrg(joinerName, `places-x-${tag}`, ownGroup);
    return { payerId, staffId, groupId, payerOrg, joiner };
  });

  // P is the product's own Pro organisation cap, read through the endpoint the billing tab reads — never typed here.
  await signInAs(page, payerEmail);
  const ent = await apiJson<{ entitlements: Record<string, { limit?: number | null }> }>(
    page.request,
    `/api/orgs/${rig.payerOrg}/entitlements`,
  );
  const P = ent.data?.entitlements["orgs.max_owned"]?.limit;
  expect(typeof P === "number" && P >= 2, `premise: Pro has a finite organisation cap (got ${P})`).toBe(true);
  // Fill the bill to P: the joiner is then exactly the (P+1)th.
  await withDb(async (sql) => {
    for (let i = 1; i < P!; i++) {
      const [{ id }] = await sql<{ id: string }[]>`
        insert into organizations (name, slug, status, created_by, subscription_id)
        values (${`Places Fill ${tag} ${i}`}, ${`places-f${i}-${tag}`}, 'active', ${rig.payerId}, ${rig.groupId}) returning id`;
      await sql`insert into org_members (org_id, user_id, role) values (${id}, ${rig.payerId}, 'owner')`;
    }
  });

  // A REAL, active (not trialing) monthly subscription for P organisations, card on file — the event-pass.spec.ts U14 recipe.
  const customer = await stripe.customers.create({ email: payerEmail, name: `Places e2e ${tag}` });
  minted.customerId = customer.id;
  const pm = await stripe.paymentMethods.attach("pm_card_visa", { customer: customer.id });
  await stripe.customers.update(customer.id, { invoice_settings: { default_payment_method: pm.id } });
  const sub = await stripe.subscriptions.create({
    customer: customer.id,
    items: [{ price: prices!.monthly!, quantity: P! }],
    currency: "usd",
    metadata: { org_id: rig.payerOrg, subscription_id: rig.groupId },
  });
  expect(sub.status).toBe("active");
  await withDb((sql) => sql`
    update subscriptions
       set stripe_subscription_id = ${sub.id}, stripe_customer_id = ${customer.id}, status = 'active', plan_key = 'pro',
           quantity_paid = ${P!}, extra_org_places_paid = 0
     where id = ${rig.groupId}`);

  // --- the payer, refused, on this REAL subscription (extra organisation places are staff-only) -----
  // The page is still the payer's session. Their POST to the customer-facing places route is refused 401, and the subscription's
  // items are read back from Stripe: without the gate the payer's change would run the staff usecase and put a rider on this
  // subscription, so the read-back is the witness that can fail (the route never writes org_addons; the webhook does).
  const itemsNow = async () =>
    (await stripe.subscriptions.retrieve(sub.id)).items.data.map((it) => `${it.price.id}:${it.quantity}`).sort();
  const untouched = await itemsNow();
  expect(untouched, "premise: the subscription holds its plan item alone").toEqual([`${prices!.monthly!}:${P}`]);
  const payerTry = await page.request.post("/api/billing/extra-orgs", {
    headers: { "x-seazn-org": `places-a-${tag}` },
    data: { count: 1, reason: `e2e payer ${tag}` },
  });
  expect(payerTry.status(), "the bill's own payer is refused: places are staff-only").toBe(401);
  expect(await itemsNow(), "and the payer's real subscription is untouched: no rider").toEqual(untouched);
  const payerAudits = await withDb((sql) => sql`
    select id from staff_audit_log where action = 'extra_org_places_set' and target_id = ${rig.payerOrg}`);
  expect(payerAudits, "and no change was recorded").toHaveLength(0);

  // --- staff: /admin/orgs/[id] ------------------------------------------------------------------------------------------------
  await signInAs(page, staffEmail);
  await page.goto(`/admin/orgs/${rig.payerOrg}`);
  const panel = page.getByTestId("extra-org-places");
  await expect(panel.getByTestId("extra-org-places-count")).toHaveText("Extra organisation places: 0", { timeout: 30_000 });
  await expect(panel.getByTestId("extra-org-places-paid")).toHaveText("paid this period: 0");
  // The control OPENS AT the bill's count, and Save waits for a reason.
  await expect(panel.getByTestId("extra-org-places-input")).toHaveValue("0");
  await expect(panel.getByTestId("extra-org-places-save")).toBeDisabled();
  await shot(page, "01-admin-panel-before.png");

  const reason = `e2e: agreed with the payer on a call ${tag}`;
  await panel.getByTestId("extra-org-places-input").fill("1");
  await panel.getByTestId("extra-org-places-reason").fill(reason);
  await expect(panel.getByTestId("extra-org-places-save")).toBeEnabled();
  const saved = page.waitForResponse((r) => r.url().endsWith(`/api/admin/orgs/${rig.payerOrg}/extra-org-places`) && r.request().method() === "POST");
  await panel.getByTestId("extra-org-places-save").click();
  const savedRes = await saved;
  expect(savedRes.status()).toBe(200);
  expect(((await savedRes.json()) as { data: unknown }).data).toMatchObject({ previous: 0, extraOrgs: 1, charged: true, timing: "next_invoice" });
  await expect(panel.getByTestId("extra-org-places-saved")).toHaveText("Saved: 0 → 1, charged on the next invoice.");

  // Through the READ path, not client state: the page re-reads Stripe and the audit log.
  await page.reload();
  await expect(panel.getByTestId("extra-org-places-count")).toHaveText("Extra organisation places: 1", { timeout: 30_000 });
  await expect(panel.getByTestId("extra-org-places-paid")).toHaveText("paid this period: 1");
  const log = page.getByRole("region", { name: "Adjustments log" });
  const row = log.getByRole("row").filter({ hasText: "Extra organisation places set" });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(reason);
  await expect(row).toContainText("addon");
  await shot(page, "02-admin-panel-after-save.png");

  // What the server wrote: one audit row by THIS staff member, one payer email for it, and the rider on Stripe.
  const audits = await withDb((sql) => sql<{ id: string; actor_id: string; detail: Record<string, unknown> }[]>`
    select id, actor_id, detail from staff_audit_log where action = 'extra_org_places_set' and target_id = ${rig.payerOrg}`);
  expect(audits).toHaveLength(1);
  expect(audits[0]!.actor_id).toBe(rig.staffId);
  expect(audits[0]!.detail).toMatchObject({ subscription_id: rig.groupId, previous: 0, next: 1, charged: true, reason });
  const mails = await withDb((sql) => sql<{ recipient: string }[]>`
    select recipient from email_outbox where kind = 'extra_org_places_changed' and ref_id = ${audits[0]!.id}`);
  expect(mails.map((m) => m.recipient.toLowerCase())).toEqual([payerEmail.toLowerCase()]);
  const live = await stripe.subscriptions.retrieve(sub.id);
  expect(live.items.data.filter((it) => it.price.id === rider!.id).map((it) => it.quantity)).toEqual([1]);
  const planItem = live.items.data.find((it) => it.price.id === prices!.monthly);
  expect(planItem?.quantity, "a staff place never moves the plan item").toBe(P);

  // R4: the webhook is the single writer of org_addons — wait for it, never seed it.
  await expect
    .poll(
      () => withDb(async (sql) => {
        const [r] = await sql<{ n: number }[]>`
          select coalesce(sum(quantity), 0)::int as n from org_addons where wallet_id = ${rig.groupId} and status = 'active'`;
        return r!.n;
      }),
      { timeout: 90_000, message: "the Stripe webhook records the staff place on org_addons" },
    )
    .toBe(1);

  // --- the payer: attach the (P+1)th organisation ------------------------------------------------------------------------------
  await signInAs(page, payerEmail);
  expect((await apiJson(page.request, "/api/orgs/active", "POST", { org_id: rig.payerOrg })).status).toBeLessThan(300);
  await page.goto("/settings/billing");
  const billing = page.getByTestId("billing-group-panel");
  await expect(billing).toBeVisible({ timeout: 30_000 });
  await billing.getByRole("button", { name: joinerName }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  // Onto a place already paid for, the dialog names no charge at all.
  await expect(dialog).toContainText(PAID_PLACE.replace("{org}", joinerName));
  await expect(dialog).not.toContainText("your bill goes up by");
  await expect(dialog).not.toContainText("invoice");
  await shot(page, "03-payer-attach-onto-the-paid-place.png");

  const attached = page.waitForResponse((r) => r.url().endsWith("/api/billing/group/attach") && r.request().method() === "POST");
  const confirm = dialog.getByRole("button", { name: ATTACH_ACTION });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("textbox").fill("CONFIRM");
  await confirm.click();
  const attachRes = await attached;
  expect(attachRes.status()).toBe(200);
  expect(((await attachRes.json()) as { data?: { charged?: boolean } }).data?.charged).toBe(false);
  await expect(dialog).toHaveCount(0);

  const after = await withDb(async (sql) => {
    const [o] = await sql<{ subscription_id: string }[]>`select subscription_id from organizations where id = ${rig.joiner}`;
    const [g] = await sql<{ quantity_paid: number; paid: number }[]>`
      select quantity_paid, extra_org_places_paid as paid from subscriptions where id = ${rig.groupId}`;
    return { group: o!.subscription_id, quantityPaid: g!.quantity_paid, paid: g!.paid };
  });
  expect(after).toEqual({ group: rig.groupId, quantityPaid: P, paid: 1 });
  const afterAttach = await stripe.subscriptions.retrieve(sub.id);
  expect(afterAttach.items.data.find((it) => it.price.id === prices!.monthly)?.quantity, "the attach wrote no plan-item update").toBe(P);
  await expect(billing.getByText(joinerName)).toBeVisible();
  await shot(page, "04-payer-bill-after-attach.png");
});
