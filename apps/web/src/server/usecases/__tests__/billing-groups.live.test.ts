// LIVE proof of the billing-group money rules — NOT a unit test. Every case drives the REAL usecases
// (`attachOrgToGroup`, `detachOrgFromGroup`, `staffSetExtraOrgPlaces`,
// `previewIntervalChange` + `applyIntervalChange`, `setCancelAtPeriodEnd`)
// against real test-mode (sandbox) Stripe subscriptions on the SYNCED catalog
// prices, then reads back what Stripe actually invoiced. Expected amounts come
// from config/stripe-plans.json — the file the catalog is synced from — never
// from a number typed here, and the organisation cap from `plan_entitlements`.
//
// What a unit test cannot say and this file asks the account:
//   (a) attaching organisations 2..P: a yearly raise is invoiced and paid at
//       once for the tier-2 proration; a monthly one makes no invoice and
//       leaves pending invoice items for the next one. And the price shown
//       before each click (`previewAttachCharge`) is what was billed.
//   (b) staff add one extra place, then organisation P+1 attaches: the rider is
//       billed (yearly: now), and the plan item stays at P.
//   (c) removing an organisation lowers the plan item with no credit line.
//   (d) after (a), cancel-at-period-end refuses a further attach (409).
//   (e) monthly → yearly and back, on a group of two with a rider: ONE update
//       each way, the rider moves to the target cycle's SKU, both items keep
//       their quantities, and the preview's "renews on" date is where the new
//       period really ends.
//   (f) attaching into the ride-out bill (c) minted is refused (409), with no
//       invoice.
//   (g) a yearly attach with a card that is declined: 409 `card_declined`, the
//       organisation is not attached, nothing is paid.
//   (h) a yearly group OVER its cap: a staff raise of the places is ONE update
//       (plan item down, rider up), and the plan's credit nets against the
//       rider's charge on the same invoice.
//   SCA: a yearly attach whose card needs 3-D Secure: refused and undone like
//       a decline, and told apart from one (409 `authentication_required`).
//   Case 0: a subscription created the way checkout creates one, and its
//       `billing_mode`, recorded.
//
// Every invoice line each case inspects is recorded (console.info, and as JSON
// to $BILLING_GROUPS_EVIDENCE when set); every case asserts it inspected more
// than zero lines — or, where Stripe made no invoice, more than zero events.
//
// The webhook is driven by hand: there is no endpoint in a test run, so where
// production would receive `customer.subscription.updated` this file passes the
// subscription, freshly retrieved from Stripe, to the real dispatcher
// (`processStripeEvent`). The envelope is ours; the object is Stripe's.
//
// Runs only under BILLING_LIVE=1, and then refuses rather than skips when a
// prerequisite is missing (billing-live-gate.ts). Needs the synced catalog: the
// `seazn_pro_*` and `seazn_extra_org_pro_*` prices (npm run stripe:sync). CI
// runs the sync first, which also fills `plans.stripe_price_id_*`; a local
// scratch database has those empty, so beforeAll fills them from the same
// lookup keys the sync writes, and refuses when they disagree. Run:
//
//   cd apps/web && BILLING_LIVE=1 DATABASE_URL=postgres://…/<name>_test \
//     DATABASE_SSL=disable DB_SCHEMA=seazn_club \
//     npx vitest run src/server/usecases/__tests__/billing-groups.live.test.ts
//
// Every customer this file creates is deleted afterwards (which cancels its
// subscription); the rows stay in the scratch database, which is thrown away.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import stripePlans from "@/config/stripe-plans.json";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { getStripe } from "@/lib/stripe";
import { buildEmbeddedCheckoutParams } from "@/lib/billing";
import { planItem } from "@/lib/subscription-items";
import { isOrgAddonItem } from "@/lib/org-addons";
import {
  attachOrgToGroup,
  detachOrgFromGroup,
  previewAttachCharge,
  type AttachChargePreview,
} from "@/server/usecases/billing-groups";
import { staffSetExtraOrgPlaces } from "@/server/usecases/extra-orgs";
import {
  applyIntervalChange,
  previewIntervalChange,
  setCancelAtPeriodEnd,
} from "@/server/usecases/billing-manage";
import { processStripeEvent } from "@/server/usecases/billing-events";
import { billingLiveGate } from "./billing-live-gate";

const LIVE = billingLiveGate("billing-groups.live");

type Cadence = "month" | "year";
const CADENCES: Cadence[] = ["month", "year"];

// ---------------------------------------------------------------------------
// The catalog, as the seed declares it
// ---------------------------------------------------------------------------

const PRO = stripePlans.plans.find((p) => p.key === "pro");
const planSpec = (c: Cadence) => (c === "month" ? PRO!.prices.monthly : PRO!.prices.annual);
/** Tier 1 (the first organisation) or tier 2 (every further one) of the Pro price on this cycle. */
function tierAmount(c: Cadence, which: 1 | 2): number {
  const tiers = planSpec(c).tiers ?? [];
  const t = which === 1 ? tiers[0] : tiers.find((x) => x.up_to === "inf");
  if (!t) throw new Error(`stripe-plans.json: pro ${c} has no tier ${which}`);
  return t.unit_amount;
}
const riderSpec = (c: Cadence) => {
  const e = stripePlans.org_addons.find((x) => x.plan_key === "pro" && x.price.interval === c);
  if (!e) throw new Error(`stripe-plans.json: no pro rider on ${c}`);
  return e;
};

const catalog: { plan: Partial<Record<Cadence, Stripe.Price>>; rider: Partial<Record<Cadence, Stripe.Price>> } = {
  plan: {},
  rider: {},
};
let P = 0; // pro's organisation cap, from plan_entitlements

// ---------------------------------------------------------------------------
// Evidence: every line a case inspected, for the report
// ---------------------------------------------------------------------------

const EVIDENCE: Record<string, unknown> = {};
function record(name: string, data: unknown): void {
  EVIDENCE[name] = data;
  console.info(`[billing-groups.live] ${name}: ${JSON.stringify(data)}`);
}

const iso = (s: number | null | undefined) => (typeof s === "number" ? new Date(s * 1000).toISOString() : null);

type LineRow = {
  amount: number;
  currency: string;
  description: string | null;
  proration: boolean;
  price: string | null;
  quantity: number | null;
  period_start: string | null;
  period_end: string | null;
  credited_items: unknown;
};

function lineProration(l: Stripe.InvoiceLineItem): boolean {
  return l.parent?.subscription_item_details?.proration ?? l.parent?.invoice_item_details?.proration ?? false;
}
function linePrice(l: Stripe.InvoiceLineItem): string | null {
  const p = l.pricing?.price_details?.price;
  return typeof p === "string" ? p : (p?.id ?? null);
}
function lineRow(l: Stripe.InvoiceLineItem): LineRow {
  return {
    amount: l.amount,
    currency: l.currency,
    description: l.description,
    proration: lineProration(l),
    price: linePrice(l),
    quantity: l.quantity ?? null,
    period_start: iso(l.period?.start),
    period_end: iso(l.period?.end),
    credited_items:
      l.parent?.subscription_item_details?.proration_details?.credited_items ??
      l.parent?.invoice_item_details?.proration_details?.credited_items ??
      null,
  };
}

type InvoiceRecord = {
  id: string;
  billing_reason: string | null;
  status: string | null;
  total: number;
  amount_paid: number;
  created: string | null;
  lines: LineRow[];
  raw: Stripe.InvoiceLineItem[];
};

let stripe: Stripe;
const uniq = () => randomUUID().slice(0, 8);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function invoiceRecord(inv: Stripe.Invoice): Promise<InvoiceRecord> {
  const raw = (await stripe.invoices.listLineItems(inv.id!, { limit: 100 })).data;
  return {
    id: inv.id!,
    billing_reason: inv.billing_reason ?? null,
    status: inv.status ?? null,
    total: inv.total,
    amount_paid: inv.amount_paid,
    created: iso(inv.created),
    lines: raw.map(lineRow),
    raw,
  };
}
const forReport = (r: InvoiceRecord) => ({ ...r, raw: undefined });

async function invoiceIds(stripeSubId: string): Promise<Set<string>> {
  const list = await stripe.invoices.list({ subscription: stripeSubId, limit: 100 });
  return new Set(list.data.map((i) => i.id!));
}
/** Invoices of the subscription that are not in `before`. */
async function newInvoices(stripeSubId: string, before: Set<string>): Promise<InvoiceRecord[]> {
  const list = await stripe.invoices.list({ subscription: stripeSubId, limit: 100 });
  const fresh = list.data.filter((i) => !before.has(i.id!)).sort((a, b) => a.created - b.created);
  return Promise.all(fresh.map(invoiceRecord));
}
async function allInvoices(stripeSubId: string): Promise<InvoiceRecord[]> {
  return newInvoices(stripeSubId, new Set());
}

type PendingRow = {
  id: string;
  amount: number;
  currency: string;
  description: string | null;
  proration: boolean;
  price: string | null;
  quantity: number;
  date: string | null;
  period_start: string | null;
  period_end: string | null;
  invoicing_rules: unknown;
  proration_details: unknown;
};
async function pendingItems(customerId: string): Promise<PendingRow[]> {
  const list = await stripe.invoiceItems.list({ customer: customerId, pending: true, limit: 100 });
  return list.data.map((ii) => {
    const p = ii.pricing?.price_details?.price;
    return {
      id: ii.id,
      amount: ii.amount,
      currency: ii.currency,
      description: ii.description,
      proration: ii.proration,
      price: typeof p === "string" ? p : (p?.id ?? null),
      quantity: ii.quantity,
      date: iso(ii.date),
      period_start: iso(ii.period?.start),
      period_end: iso(ii.period?.end),
      // Where a deferred credit shows itself (defer_until_credited_items_resolved).
      invoicing_rules: (ii as unknown as { invoicing_rules?: unknown }).invoicing_rules ?? null,
      proration_details: ii.proration_details ?? null,
    };
  });
}

/** How many `defer_until_credited_items_resolved` invoicing rules an invoice item carries: the mark Stripe puts on a
 *  credit proration it holds back until the debit it credits is paid (credit proration deferral). */
function deferRules(rules: unknown): number {
  return Array.isArray(rules)
    ? rules.filter((r) => (r as { type?: unknown })?.type === "defer_until_credited_items_resolved").length
    : 0;
}

/** The share of a period of length `periodLen` that runs from `from` to `end`: what a proration bills. */
const share = (from: number, end: number, periodLen: number) => (end - from) / periodLen;

/** A sum of prorated lines against `perPeriod × share`. Each line is rounded to the minor unit on its own, so
 *  the sum may sit up to one minor unit per line away from the exact figure. */
function expectProrated(sum: number, perPeriod: number, sh: number, lineCount: number, what: string): void {
  const exact = perPeriod * sh;
  expect(lineCount, `${what}: lines inspected`).toBeGreaterThan(0);
  expect(Math.abs(sum - exact), `${what}: ${sum} vs ${perPeriod} × ${sh.toFixed(6)} = ${exact.toFixed(2)}`).toBeLessThanOrEqual(lineCount);
}

// ---------------------------------------------------------------------------
// Fixtures: a real group on a real subscription
// ---------------------------------------------------------------------------

const customers: string[] = [];
const sessions: string[] = [];

interface Group {
  c: Cadence;
  customerId: string;
  stripeSubId: string;
  payer: string;
  groupId: string;
  orgIds: string[];
}

async function insertUser(label: string, staff = false): Promise<string> {
  const [u] = staff
    ? await sql<{ id: string }[]>`
        insert into users (email, display_name, email_verified, is_staff, staff_role)
        values (${`t9-${label}-${uniq()}@test.local`}, 'T9 Staff', true, true, 'superadmin') returning id`
    : await sql<{ id: string }[]>`
        insert into users (email, display_name, email_verified)
        values (${`t9-${label}-${uniq()}@test.local`}, 'T9 Payer', true) returning id`;
  return u!.id;
}

async function insertOrg(owner: string, groupId: string, label: string): Promise<string> {
  const s = uniq();
  const [{ id }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by, subscription_id)
    values (${`T9 ${label} ${s}`}, ${`t9-${label}-${s}`}, ${owner}, ${groupId}) returning id`;
  await sql`insert into org_members (org_id, user_id, role) values (${id}, ${owner}, 'owner')`;
  return id;
}

/** An organisation on a Community bill of its own, owned by `owner`: the one an attach moves. */
async function joiner(owner: string): Promise<string> {
  const [{ id: g }] = await sql<{ id: string }[]>`
    insert into subscriptions (owner_user_id, plan_key, status, quantity_paid)
    values (${owner}, 'community', 'active', 1) returning id`;
  return insertOrg(owner, g, "joiner");
}

/**
 * A live Pro group of `orgCount` organisations on cycle `c`, paid with a good card: the subscriptions row, the
 * organisations, a customer, and a subscription created with the line item, currency and metadata the checkout
 * builder (`buildEmbeddedCheckoutParams`) puts on the session — the subscription a completed checkout leaves.
 */
async function liveGroup(c: Cadence, orgCount: number, label: string): Promise<Group> {
  const payer = await insertUser(label);
  const [{ id: groupId }] = await sql<{ id: string }[]>`
    insert into subscriptions
      (owner_user_id, plan_key, status, quantity_paid, currency, trial_used_at, status_changed_at)
    values (${payer}, 'pro', 'active', ${orgCount}, 'usd', now(), now())
    returning id`;
  const orgIds: string[] = [];
  for (let i = 0; i < orgCount; i++) orgIds.push(await insertOrg(payer, groupId, label));

  const customer = await stripe.customers.create({
    email: `t9-${label}-${uniq()}@example.com`,
    payment_method: "pm_card_visa",
    invoice_settings: { default_payment_method: "pm_card_visa" },
  });
  customers.push(customer.id);

  const params = buildEmbeddedCheckoutParams({
    priceId: catalog.plan[c]!.id,
    orgId: orgIds[0]!,
    returnUrl: "https://example.invalid/billing/return",
    trialDays: 0,
    customerId: customer.id,
    currency: "usd",
    quantity: orgCount,
    billingScheme: catalog.plan[c]!.billing_scheme,
    subscriptionId: groupId,
  });
  const sub = await stripe.subscriptions.create({
    customer: customer.id,
    items: (params.line_items ?? []).map((li) => ({ price: li.price!, quantity: li.quantity! })),
    currency: params.currency,
    metadata: params.subscription_data?.metadata ?? {},
  });
  expect(sub.status, `${label}: the first invoice is paid`).toBe("active");
  const item = planItem(sub)!;
  await sql`
    update subscriptions
       set stripe_subscription_id = ${sub.id}, stripe_customer_id = ${customer.id},
           current_period_end = ${new Date(item.current_period_end * 1000).toISOString()}
     where id = ${groupId}`;
  return { c, customerId: customer.id, stripeSubId: sub.id, payer, groupId, orgIds };
}

async function liveItems(g: Group): Promise<{ plan: Stripe.SubscriptionItem; riders: Stripe.SubscriptionItem[] }> {
  const live = await stripe.subscriptions.retrieve(g.stripeSubId);
  return { plan: planItem(live)!, riders: live.items.data.filter((i) => isOrgAddonItem(i)) };
}

/** What the `customer.subscription.updated` webhook would deliver now, through the real dispatcher. */
async function deliverSubscriptionUpdated(stripeSubId: string): Promise<void> {
  const fresh = await stripe.subscriptions.retrieve(stripeSubId);
  await processStripeEvent({
    id: `evt_t9_${uniq()}`,
    object: "event",
    type: "customer.subscription.updated",
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    data: { object: fresh, previous_attributes: {} },
  } as unknown as Stripe.Event);
}

/** Events about `customerId` since `since` (unix s) of the given types, polled until one matches `until` or the
 *  budget runs out. The Events API lists events whether or not a webhook endpoint exists. */
async function customerEvents(
  customerId: string,
  since: number,
  types: string[],
  until: (e: Stripe.Event) => boolean,
  budgetMs = 30_000,
): Promise<Stripe.Event[]> {
  const deadline = Date.now() + budgetMs;
  let mine: Stripe.Event[] = [];
  while (Date.now() < deadline) {
    // Every page: the account's event list is shared with whatever else runs against the sandbox at the same time.
    mine = [];
    for await (const e of stripe.events.list({ created: { gte: since }, types, limit: 100 }))
      if ((e.data.object as { customer?: unknown }).customer === customerId) mine.push(e);
    if (mine.some(until)) break;
    await sleep(2_000);
  }
  return mine.sort((a, b) => a.created - b.created);
}

async function orgGroup(orgId: string): Promise<string | null> {
  const [row] = await sql<{ subscription_id: string | null }[]>`
    select subscription_id from organizations where id = ${orgId}`;
  return row?.subscription_id ?? null;
}

async function refusal(p: Promise<unknown>): Promise<HttpError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "the call must be refused").toBeInstanceOf(HttpError);
  return err as HttpError;
}

// ---------------------------------------------------------------------------

afterAll(async () => {
  const stranded: string[] = [];
  for (const id of sessions) await stripe?.checkout.sessions.expire(id).catch(() => undefined);
  // Deleting a customer cancels its subscriptions at once, with no proration.
  for (const id of customers.reverse()) {
    await stripe.customers.del(id).catch((err: unknown) => {
      stranded.push(`customer ${id} (${err instanceof Error ? err.message : String(err)})`);
    });
  }
  if (stranded.length) console.warn(`[billing-groups.live] teardown left ${stranded.length} objects:\n  ${stranded.join("\n  ")}`);
  const path = process.env.BILLING_GROUPS_EVIDENCE;
  if (path && Object.keys(EVIDENCE).length) writeFileSync(path, JSON.stringify(EVIDENCE, null, 2));
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
}, 180_000);

describe.skipIf(!LIVE)("billing-group money rules (live Stripe, sandbox)", () => {
  beforeAll(async () => {
    stripe = getStripe();
    // Before anything else: the yearly rider must exist in this account. Without it every yearly case
    // below would fail at its first rider write with a 503 that reads like a product fault.
    const lookup = async (key: string) =>
      (await stripe.prices.list({ lookup_keys: [key], limit: 1, expand: ["data.tiers"] })).data[0];
    const annualRider = riderSpec("year").price.lookup_key;
    if (!(await lookup(annualRider)))
      throw new Error(`the sandbox has no price with lookup key ${annualRider} — run npm run stripe:sync against it`);
    for (const c of CADENCES) {
      const plan = await lookup(planSpec(c).lookup_key);
      const rider = await lookup(riderSpec(c).price.lookup_key);
      if (!plan || !rider)
        throw new Error(`the sandbox lacks ${planSpec(c).lookup_key} or ${riderSpec(c).price.lookup_key} — run npm run stripe:sync`);
      catalog.plan[c] = plan;
      catalog.rider[c] = rider;
    }
    // `plans` is what the interval switch and the webhook's plan mapping read. CI's sync writes it; a scratch
    // database has it empty, and it gets exactly what the sync would write. A row naming OTHER prices is drift,
    // and is refused rather than overwritten.
    const [row] = await sql<{ stripe_price_id_monthly: string | null; stripe_price_id_annual: string | null }[]>`
      select stripe_price_id_monthly, stripe_price_id_annual from plans where key = 'pro'`;
    if (!row) throw new Error("no 'pro' row in plans");
    if (row.stripe_price_id_monthly === null && row.stripe_price_id_annual === null) {
      await sql`
        update plans set stripe_price_id_monthly = ${catalog.plan.month!.id},
                         stripe_price_id_annual = ${catalog.plan.year!.id}
         where key = 'pro'`;
    } else if (
      row.stripe_price_id_monthly !== catalog.plan.month!.id ||
      row.stripe_price_id_annual !== catalog.plan.year!.id
    ) {
      throw new Error("plans.stripe_price_id_* for 'pro' disagree with the sandbox catalog — run npm run stripe:sync");
    }
    const [cap] = await sql<{ int_value: number | null }[]>`
      select int_value from plan_entitlements where plan_key = 'pro' and feature_key = 'orgs.max_owned'`;
    if (!cap?.int_value || cap.int_value < 2) throw new Error("pro's orgs.max_owned must be a number of at least 2");
    P = cap.int_value;
  }, 120_000);

  it("the sandbox carries the synced catalog at stripe-plans.json's amounts (plan tiers and both riders)", async () => {
    let checked = 0;
    for (const c of CADENCES) {
      const plan = catalog.plan[c]!;
      expect(plan.active).toBe(true);
      expect(plan.recurring?.interval).toBe(c);
      expect(plan.billing_scheme).toBe("tiered");
      expect(plan.tiers_mode).toBe("graduated");
      expect((plan.tiers ?? []).map((t) => [t.up_to, t.unit_amount])).toEqual(
        (planSpec(c).tiers ?? []).map((t) => [t.up_to === "inf" ? null : t.up_to, t.unit_amount]),
      );
      const rider = catalog.rider[c]!;
      expect(rider.active).toBe(true);
      expect(rider.recurring?.interval, `the ${c} rider bills on the ${c} cycle`).toBe(c);
      expect(rider.unit_amount).toBe(riderSpec(c).price.unit_amount);
      // The rider is the plan's own tier 2 on the same cycle.
      expect(rider.unit_amount).toBe(tierAmount(c, 2));
      checked += 2;
    }
    record("catalog", {
      P,
      plan: Object.fromEntries(CADENCES.map((c) => [c, { id: catalog.plan[c]!.id, tiers: catalog.plan[c]!.tiers?.map((t) => [t.up_to, t.unit_amount]) }])),
      rider: Object.fromEntries(CADENCES.map((c) => [c, { id: catalog.rider[c]!.id, unit_amount: catalog.rider[c]!.unit_amount }])),
    });
    expect(checked).toBe(4);
  });

  it("case 0: a subscription made the way checkout makes it — its billing_mode recorded", async () => {
    const payer = await insertUser("case0");
    const [{ id: groupId }] = await sql<{ id: string }[]>`
      insert into subscriptions (owner_user_id, plan_key, status, quantity_paid, currency)
      values (${payer}, 'community', 'active', 1, 'usd') returning id`;
    const orgId = await insertOrg(payer, groupId, "case0");
    const customer = await stripe.customers.create({
      email: `t9-case0-${uniq()}@example.com`,
      payment_method: "pm_card_visa",
      invoice_settings: { default_payment_method: "pm_card_visa" },
    });
    customers.push(customer.id);
    const params = buildEmbeddedCheckoutParams({
      priceId: catalog.plan.month!.id,
      orgId,
      returnUrl: "https://example.invalid/billing/return",
      trialDays: 0,
      customerId: customer.id,
      currency: "usd",
      quantity: 2,
      billingScheme: catalog.plan.month!.billing_scheme,
      subscriptionId: groupId,
    });
    // The session itself, as the checkout route sends it. A Checkout Session cannot be completed without a
    // browser, so the subscription below is created with the session's own line item, currency and metadata.
    let session: Record<string, unknown>;
    try {
      const s = await stripe.checkout.sessions.create(params);
      sessions.push(s.id);
      session = { created: true, id: s.id, mode: s.mode, currency: s.currency, amount_total: s.amount_total };
    } catch (err) {
      session = { created: false, error: err instanceof Error ? err.message : String(err) };
    }
    const sub = await stripe.subscriptions.create({
      customer: customer.id,
      items: (params.line_items ?? []).map((li) => ({ price: li.price!, quantity: li.quantity! })),
      currency: params.currency,
      metadata: params.subscription_data?.metadata ?? {},
    });
    const first = await allInvoices(sub.id);
    const lines = first.flatMap((i) => i.lines);
    const billingMode = (sub as unknown as { billing_mode?: unknown }).billing_mode ?? null;
    record("case0", {
      session,
      subscription: sub.id,
      billing_mode: billingMode,
      invoices: first.map(forReport),
    });
    console.info(`[billing-groups.live] case 0 billing_mode.type = ${(billingMode as { type?: string } | null)?.type ?? "absent"}`);
    // Anti-vacuity, and the catalog billed as the seed says: tier 1 + one tier 2 for two organisations.
    expect(lines.length).toBeGreaterThan(0);
    expect(first[0]!.total).toBe(tierAmount("month", 1) + tierAmount("month", 2));
  }, 120_000);

  describe.each(CADENCES)("on a %sly bill", (c) => {
    let A: Group | null = null; // (a), then (d)
    const previews: { k: number; preview: AttachChargePreview | null; billed: number }[] = [];
    let rideOutGroup: string | null = null; // minted by (c), used by (f)
    let C: Group | null = null;

    it("(a) attaching organisations 2..P bills each one the tier-2 proration", async () => {
      const g = await liveGroup(c, 1, `a-${c}`);
      A = g;
      const rows: unknown[] = [];
      let inspected = 0;
      for (let k = 2; k <= P; k++) {
        const org = await joiner(g.payer);
        const beforeInv = await invoiceIds(g.stripeSubId);
        const beforePending = new Set((await pendingItems(g.customerId)).map((p) => p.id));
        const preview = await previewAttachCharge(g.groupId);
        const res = await attachOrgToGroup({
          actorUserId: g.payer,
          orgId: org,
          subscriptionId: g.groupId,
          prorationDate: preview?.proration_date,
        });
        expect(res, `org ${k}`).toMatchObject({ quantity: k, charged: true, timing: c === "year" ? "now" : "next_invoice" });
        expect(await orgGroup(org)).toBe(g.groupId);
        const { plan } = await liveItems(g);
        expect(plan.quantity).toBe(k);
        const periodLen = plan.current_period_end - plan.current_period_start;

        const invoices = await newInvoices(g.stripeSubId, beforeInv);
        const pending = (await pendingItems(g.customerId)).filter((p) => !beforePending.has(p.id));
        if (c === "year") {
          // Invoiced and paid at the click: one invoice, its proration lines the tier-2 share of the year.
          expect(invoices, `org ${k}: one invoice for the raise`).toHaveLength(1);
          const inv = invoices[0]!;
          expect(inv.billing_reason).toBe("subscription_update");
          expect(inv.status).toBe("paid");
          const pr = inv.raw.filter(lineProration);
          const sum = pr.reduce((n, l) => n + l.amount, 0);
          expectProrated(sum, tierAmount(c, 2), share(pr[0]!.period.start, pr[0]!.period.end, periodLen), pr.length, `org ${k}`);
          expect(inv.amount_paid).toBe(inv.total);
          previews.push({ k, preview, billed: inv.total });
          inspected += inv.lines.length;
        } else {
          // Booked for the next invoice: no invoice now, pending proration items instead.
          expect(invoices, `org ${k}: a monthly raise makes no invoice`).toHaveLength(0);
          expect(pending.length, `org ${k}: pending proration items`).toBeGreaterThan(0);
          expect(pending.every((p) => p.proration)).toBe(true);
          const sum = pending.reduce((n, p) => n + p.amount, 0);
          const first = pending[0]!;
          const from = Date.parse(first.period_start!) / 1000;
          const end = Date.parse(first.period_end!) / 1000;
          expectProrated(sum, tierAmount(c, 2), share(from, end, periodLen), pending.length, `org ${k}`);
          previews.push({ k, preview, billed: sum });
          inspected += pending.length;
        }
        rows.push({ k, preview, result: res, plan_quantity: plan.quantity, invoices: invoices.map(forReport), pending });
      }
      record(`a-${c}`, rows);
      expect(inspected, "invoice lines / pending items inspected").toBeGreaterThan(0);
    }, 300_000);

    it("(a) the price shown before each attach is the amount it billed, with its timing", async () => {
      // The payer reads `previewAttachCharge` on the create-org button before the click (a null preview renders
      // "free"). Yearly: the invoice total. Monthly: the pending proration booked for the next invoice.
      expect(previews.length, "(a) ran and recorded its attaches").toBe(P - 1);
      for (const { k, preview, billed } of previews) {
        expect(preview, `org ${k}: a charged attach must not preview as free`).not.toBeNull();
        expect(preview!.timing).toBe(c === "year" ? "now" : "next_invoice");
        expect(preview!.amount_minor, `org ${k}`).toBe(billed);
      }
    });

    it("(d) after (a), cancel-at-period-end refuses a further attach with the cancelling copy, and bills nothing", async () => {
      expect(A, "premise: (a) built its group").not.toBeNull();
      const g = A!;
      const cancelled = await setCancelAtPeriodEnd(g.orgIds[0]!, true, "t9 live probe");
      expect(cancelled.cancel_at_period_end).toBe(true);
      const org = await joiner(g.payer);
      const beforeInv = await invoiceIds(g.stripeSubId);
      const beforePending = (await pendingItems(g.customerId)).map((p) => p.id);
      const err = await refusal(attachOrgToGroup({ actorUserId: g.payer, orgId: org, subscriptionId: g.groupId }));
      expect(err.status).toBe(409);
      expect(err.message).toMatch(/scheduled to cancel/);
      expect(await orgGroup(org), "the organisation stays where it was").not.toBe(g.groupId);
      expect(await newInvoices(g.stripeSubId, beforeInv)).toHaveLength(0);
      expect((await pendingItems(g.customerId)).map((p) => p.id)).toEqual(beforePending);
      const { plan } = await liveItems(g);
      expect(plan.quantity).toBe(P);
      const history = await allInvoices(g.stripeSubId);
      const inspected = history.reduce((n, i) => n + i.lines.length, 0);
      record(`d-${c}`, { refusal: { status: err.status, message: err.message }, plan_quantity: plan.quantity, invoices_inspected: history.length, lines_inspected: inspected });
      expect(inspected).toBeGreaterThan(0);
    }, 180_000);

    it("(b) staff add one place, then organisation P+1 attaches: the rider is billed, the plan item stays P", async () => {
      const g = await liveGroup(c, P, `b-${c}`);
      const staff = await insertUser("staff", true);
      const beforeInv = await invoiceIds(g.stripeSubId);
      const beforePending = new Set((await pendingItems(g.customerId)).map((p) => p.id));
      const placed = await staffSetExtraOrgPlaces({ staffUserId: staff, orgId: g.orgIds[0]!, count: 1, reason: "t9 live probe (b)" });
      expect(placed).toMatchObject({ subscriptionId: g.groupId, extraOrgs: 1, charged: true, timing: c === "year" ? "now" : "next_invoice" });
      const { plan, riders } = await liveItems(g);
      expect(riders).toHaveLength(1);
      expect(riders[0]!.price.id, "the rider is on this cycle's SKU").toBe(catalog.rider[c]!.id);
      expect(riders[0]!.quantity).toBe(1);
      const periodLen = plan.current_period_end - plan.current_period_start;
      const placeInvoices = await newInvoices(g.stripeSubId, beforeInv);
      const placePending = (await pendingItems(g.customerId)).filter((p) => !beforePending.has(p.id));
      let inspected = 0;
      if (c === "year") {
        expect(placeInvoices, "the place is invoiced at once").toHaveLength(1);
        const inv = placeInvoices[0]!;
        expect(inv.status).toBe("paid");
        const riderLines = inv.raw.filter((l) => linePrice(l) === catalog.rider[c]!.id);
        expect(riderLines.length).toBeGreaterThan(0);
        const sum = riderLines.reduce((n, l) => n + l.amount, 0);
        expectProrated(sum, riderSpec(c).price.unit_amount, share(riderLines[0]!.period.start, riderLines[0]!.period.end, periodLen), riderLines.length, "rider");
        inspected += inv.lines.length;
      } else {
        expect(placeInvoices, "a monthly place makes no invoice").toHaveLength(0);
        const riderItems = placePending.filter((p) => p.price === catalog.rider[c]!.id);
        expect(riderItems.length).toBeGreaterThan(0);
        const sum = riderItems.reduce((n, p) => n + p.amount, 0);
        expectProrated(
          sum,
          riderSpec(c).price.unit_amount,
          share(Date.parse(riderItems[0]!.period_start!) / 1000, Date.parse(riderItems[0]!.period_end!) / 1000, periodLen),
          riderItems.length,
          "rider",
        );
        inspected += placePending.length;
      }

      // The webhook records the place (org_addons), which is what lets the next organisation stand on it.
      await deliverSubscriptionUpdated(g.stripeSubId);
      const [addon] = await sql<{ qty: number; status: string }[]>`
        select qty, status from org_addons where wallet_id = ${g.groupId} and feature_key = 'orgs.max_owned'`;
      expect(addon).toMatchObject({ qty: 1, status: "active" });

      const org = await joiner(g.payer);
      const beforeAttachInv = await invoiceIds(g.stripeSubId);
      const beforeAttachPending = (await pendingItems(g.customerId)).map((p) => p.id);
      const preview = await previewAttachCharge(g.groupId);
      expect(preview, "an attach onto a paid place previews no charge").toBeNull();
      const res = await attachOrgToGroup({ actorUserId: g.payer, orgId: org, subscriptionId: g.groupId });
      expect(res).toMatchObject({ quantity: P, charged: false });
      expect(await orgGroup(org)).toBe(g.groupId);
      const after = await liveItems(g);
      expect(after.plan.quantity, "the plan item stays at P").toBe(P);
      expect(after.riders[0]!.quantity).toBe(1);
      expect(await newInvoices(g.stripeSubId, beforeAttachInv), "the attach bills nothing").toHaveLength(0);
      expect((await pendingItems(g.customerId)).map((p) => p.id)).toEqual(beforeAttachPending);
      record(`b-${c}`, {
        staff_result: placed,
        place_invoices: placeInvoices.map(forReport),
        place_pending: placePending,
        attach: { preview, result: res, plan_quantity: after.plan.quantity, rider_quantity: after.riders[0]!.quantity },
      });
      expect(inspected).toBeGreaterThan(0);
    }, 240_000);

    it("(c) removing an organisation lowers the plan item, with no credit line", async () => {
      const g = await liveGroup(c, 3, `c-${c}`);
      C = g;
      const beforeInv = await invoiceIds(g.stripeSubId);
      const beforePending = (await pendingItems(g.customerId)).map((p) => p.id);
      const res = await detachOrgFromGroup({ actorUserId: g.payer, orgId: g.orgIds[2]! });
      rideOutGroup = res.subscription_id;
      const { plan } = await liveItems(g);
      expect(plan.quantity, "the plan item comes down").toBe(2);
      expect(await newInvoices(g.stripeSubId, beforeInv), "no invoice").toHaveLength(0);
      expect((await pendingItems(g.customerId)).map((p) => p.id), "no credit item").toEqual(beforePending);
      // What the NEXT invoice will hold: no credit for the removed organisation, the lower quantity.
      const upcoming = await stripe.invoices.createPreview({ subscription: g.stripeSubId });
      const lines = upcoming.lines.data;
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.filter((l) => l.amount < 0), "no credit line").toHaveLength(0);
      expect(lines.filter((l) => lineProration(l)), "no proration line").toHaveLength(0);
      expect(upcoming.total).toBe(tierAmount(c, 1) + tierAmount(c, 2));
      const [row] = await sql<{ quantity_paid: number; plan_key: string; comped_until: string | null }[]>`
        select s.quantity_paid, r.plan_key, r.comped_until from subscriptions s, subscriptions r
         where s.id = ${g.groupId} and r.id = ${res.subscription_id}`;
      record(`c-${c}`, {
        detach: res,
        plan_quantity: plan.quantity,
        quantity_paid: row?.quantity_paid,
        ride_out: { plan_key: row?.plan_key, comped_until: row?.comped_until },
        upcoming: { total: upcoming.total, lines: lines.map(lineRow) },
      });
    }, 180_000);

    it("(f) attaching into the ride-out bill (c) minted is refused 409, and invoices nothing", async () => {
      expect(rideOutGroup && C, "premise: (c) minted a ride-out bill").toBeTruthy();
      const g = C!;
      const [ride] = await sql<{ plan_key: string; stripe_subscription_id: string | null; comped_until: string | null }[]>`
        select plan_key, stripe_subscription_id, comped_until from subscriptions where id = ${rideOutGroup}`;
      expect(ride, "a ride-out: a paid plan with no Stripe subscription").toMatchObject({ plan_key: "pro", stripe_subscription_id: null });
      expect(ride!.comped_until).not.toBeNull();
      const org = await joiner(g.payer);
      const beforeInv = await invoiceIds(g.stripeSubId);
      const beforePending = (await pendingItems(g.customerId)).map((p) => p.id);
      const err = await refusal(attachOrgToGroup({ actorUserId: g.payer, orgId: org, subscriptionId: rideOutGroup! }));
      expect(err.status).toBe(409);
      expect(await orgGroup(org)).not.toBe(rideOutGroup);
      expect(await newInvoices(g.stripeSubId, beforeInv)).toHaveLength(0);
      expect((await pendingItems(g.customerId)).map((p) => p.id)).toEqual(beforePending);
      const history = await allInvoices(g.stripeSubId);
      const inspected = history.reduce((n, i) => n + i.lines.length, 0);
      record(`f-${c}`, { refusal: { status: err.status, code: err.code ?? null, message: err.message }, lines_inspected: inspected });
      expect(inspected).toBeGreaterThan(0);
    }, 180_000);
  });

  it("(e) monthly → yearly and back, with a rider, on a group of two: one update each way, quantities kept", async () => {
    const g = await liveGroup("month", 2, "e");
    const staff = await insertUser("staff", true);
    await staffSetExtraOrgPlaces({ staffUserId: staff, orgId: g.orgIds[0]!, count: 1, reason: "t9 live probe (e)" });
    await deliverSubscriptionUpdated(g.stripeSubId);
    const legs: unknown[] = [];
    let inspected = 0;
    for (const [target, cycle] of [
      ["annual", "year"],
      ["monthly", "month"],
    ] as const) {
      const beforeInv = await invoiceIds(g.stripeSubId);
      const preview = await previewIntervalChange(g.orgIds[0]!, target);
      const update = vi.spyOn(stripe.subscriptions, "update");
      let result: unknown;
      try {
        result = await applyIntervalChange(g.orgIds[0]!, target, preview.prorationDate);
        expect(update, `→ ${target}: ONE subscription update`).toHaveBeenCalledTimes(1);
        const sent = update.mock.calls[0]![1] as Stripe.SubscriptionUpdateParams;
        expect(sent.items, "the plan item and the rider in the same call").toHaveLength(2);
      } finally {
        update.mockRestore();
      }
      const { plan, riders } = await liveItems(g);
      expect(plan.price.id).toBe(catalog.plan[cycle]!.id);
      expect(plan.quantity, `→ ${target}: the plan item keeps its quantity`).toBe(2);
      expect(riders).toHaveLength(1);
      expect(riders[0]!.price.id, `→ ${target}: the rider is on the ${cycle} SKU`).toBe(catalog.rider[cycle]!.id);
      expect(riders[0]!.price.lookup_key).toBe(riderSpec(cycle).price.lookup_key);
      expect(riders[0]!.quantity, `→ ${target}: the rider keeps its quantity`).toBe(1);
      // What the confirm dialog said the new period runs to is where Stripe ended it (D9-2: yearly → monthly used to show
      // the credited yearly time's end, a year out).
      expect(preview.newPeriodEnd, `→ ${target}: the previewed period end`).toBe(iso(plan.current_period_end));
      // The webhook that follows must leave the rider where the switch put it.
      await deliverSubscriptionUpdated(g.stripeSubId);
      const again = await liveItems(g);
      expect(again.riders.map((r) => [r.price.id, r.quantity])).toEqual([[catalog.rider[cycle]!.id, 1]]);
      expect(again.plan.quantity).toBe(2);
      const invoices = await newInvoices(g.stripeSubId, beforeInv);
      const live = await stripe.subscriptions.retrieve(g.stripeSubId);
      inspected += invoices.reduce((n, i) => n + i.lines.length, 0);
      legs.push({
        target,
        preview,
        result,
        plan: { price: plan.price.id, quantity: plan.quantity, period: [iso(plan.current_period_start), iso(plan.current_period_end)] },
        rider: { price: riders[0]!.price.id, quantity: riders[0]!.quantity, period: [iso(riders[0]!.current_period_start), iso(riders[0]!.current_period_end)] },
        billing_cycle_anchor: iso(live.billing_cycle_anchor),
        invoices: invoices.map(forReport),
        pending_after: await pendingItems(g.customerId),
      });
    }
    record("e", legs);
    expect(inspected).toBeGreaterThan(0);
  }, 300_000);

  describe("on a yearly bill only", () => {
    it("(g) a declined card: 409 card_declined, the organisation is not attached, nothing is paid", async () => {
      const g = await liveGroup("year", 1, "g");
      const pm = await stripe.paymentMethods.attach("pm_card_chargeCustomerFail", { customer: g.customerId });
      await stripe.customers.update(g.customerId, { invoice_settings: { default_payment_method: pm.id } });
      const org = await joiner(g.payer);
      const beforeInv = await invoiceIds(g.stripeSubId);
      const since = Math.floor(Date.now() / 1000) - 5;
      const preview = await previewAttachCharge(g.groupId);
      const err = await refusal(
        attachOrgToGroup({ actorUserId: g.payer, orgId: org, subscriptionId: g.groupId, prorationDate: preview?.proration_date }),
      );
      expect(err.status).toBe(409);
      expect(err.code).toBe("card_declined");
      expect(await orgGroup(org), "the organisation is not attached").not.toBe(g.groupId);
      const { plan } = await liveItems(g);
      expect(plan.quantity).toBe(1);
      const attempt = await newInvoices(g.stripeSubId, beforeInv);
      expect(attempt.filter((i) => i.status === "paid"), "no paid invoice for the attempt").toHaveLength(0);
      const events = await customerEvents(
        g.customerId,
        since,
        ["charge.failed", "payment_intent.payment_failed", "invoice.payment_failed", "invoice.created", "invoice.finalized"],
        (e) => e.type === "charge.failed",
      );
      record("g", {
        invoices_before_attempt: [...beforeInv],
        preview,
        refusal: { status: err.status, code: err.code ?? null, message: err.message },
        plan_quantity: plan.quantity,
        invoices_for_attempt: attempt.map(forReport),
        events: events.map((e) => ({ type: e.type, object: (e.data.object as { id?: string }).id ?? null })),
      });
      // No invoice survives a refused raise, so the events are what was inspected.
      expect(events.length, "events inspected").toBeGreaterThan(0);
      expect(events.some((e) => e.type === "charge.failed"), "the card was tried").toBe(true);
    }, 180_000);

    it("(h) over its cap: a staff raise of the places is ONE update, and the plan credit nets against the rider on the same invoice", async () => {
      // A group holding P+1 organisations on the plan item — over the cap, as a plan downgrade or an expired
      // override leaves one (caps are admission-only).
      const g = await liveGroup("year", P + 1, "h");
      const staff = await insertUser("staff", true);
      const beforeInv = await invoiceIds(g.stripeSubId);
      const before = await liveItems(g);
      expect(before.plan.quantity).toBe(P + 1);
      const update = vi.spyOn(stripe.subscriptions, "update");
      let placed: Awaited<ReturnType<typeof staffSetExtraOrgPlaces>>;
      try {
        placed = await staffSetExtraOrgPlaces({ staffUserId: staff, orgId: g.orgIds[0]!, count: 1, reason: "t9 live probe (h)" });
        expect(update, "ONE subscription update").toHaveBeenCalledTimes(1);
        const sent = update.mock.calls[0]![1] as Stripe.SubscriptionUpdateParams;
        expect(sent.items).toHaveLength(2);
        expect(sent.items).toContainEqual({ id: before.plan.id, quantity: P });
        expect(sent.proration_behavior).toBe("always_invoice");
        expect(sent.payment_behavior).toBe("error_if_incomplete");
      } finally {
        update.mockRestore();
      }
      expect(placed).toMatchObject({ extraOrgs: 1, charged: true, timing: "now" });
      const after = await liveItems(g);
      expect(after.plan.quantity, "the plan item moves down to P").toBe(P);
      expect(after.riders.map((r) => [r.price.id, r.quantity])).toEqual([[catalog.rider.year!.id, 1]]);

      const invoices = await newInvoices(g.stripeSubId, beforeInv);
      expect(invoices, "the credit and the charge are on ONE invoice").toHaveLength(1);
      const inv = invoices[0]!;
      const periodLen = after.plan.current_period_end - after.plan.current_period_start;
      const planLines = inv.raw.filter((l) => linePrice(l) === catalog.plan.year!.id);
      const riderLines = inv.raw.filter((l) => linePrice(l) === catalog.rider.year!.id);
      const planSum = planLines.reduce((n, l) => n + l.amount, 0);
      const riderSum = riderLines.reduce((n, l) => n + l.amount, 0);
      expect(planLines.length, "a plan credit line").toBeGreaterThan(0);
      expect(riderLines.length, "a rider charge line").toBeGreaterThan(0);
      expect(planSum, "the plan's lines net to a credit").toBeLessThan(0);
      expect(riderSum, "the rider's lines are a charge").toBeGreaterThan(0);
      const sh = share(riderLines[0]!.period.start, riderLines[0]!.period.end, periodLen);
      expectProrated(-planSum, tierAmount("year", 2), sh, planLines.length, "plan credit");
      expectProrated(riderSum, riderSpec("year").price.unit_amount, sh, riderLines.length, "rider charge");
      expect(inv.total, "the invoice nets the two").toBe(planSum + riderSum);
      expect(Math.abs(inv.total), "rider = tier 2, so the net is rounding only").toBeLessThanOrEqual(planLines.length + riderLines.length);
      // Where Stripe would show a deferred credit: the credit line's credited items, and the invoice items'
      // invoicing rules (defer_until_credited_items_resolved). Recorded, not asserted.
      const items = (await stripe.invoiceItems.list({ invoice: inv.id, limit: 100 })).data.map((ii) => ({
        id: ii.id,
        amount: ii.amount,
        proration: ii.proration,
        invoicing_rules: (ii as unknown as { invoicing_rules?: unknown }).invoicing_rules ?? null,
        proration_details: ii.proration_details ?? null,
      }));
      const live = await stripe.subscriptions.retrieve(g.stripeSubId);
      record("h", {
        staff_result: placed,
        plan_quantity: [before.plan.quantity, after.plan.quantity],
        invoice: forReport(inv),
        invoice_items: items,
        billing_mode: (live as unknown as { billing_mode?: unknown }).billing_mode ?? null,
      });
      console.info(
        `[billing-groups.live] credit deferral (h): billing_mode=${JSON.stringify((live as unknown as { billing_mode?: unknown }).billing_mode ?? null)}; ` +
          `credit lines on the update's own invoice: ${planLines.filter((l) => l.amount < 0).length}; ` +
          `invoice items carrying a defer_until_credited_items_resolved rule: ${items.filter((i) => deferRules(i.invoicing_rules) > 0).length} of ${items.length}`,
      );
      expect(inv.lines.length).toBeGreaterThan(0);
    }, 240_000);

    it("SCA: a card that needs 3-D Secure on a yearly attach — what the bill, the organisation and the payer get", async () => {
      const g = await liveGroup("year", 1, "sca");
      const pm = await stripe.paymentMethods.attach("pm_card_authenticationRequired", { customer: g.customerId });
      await stripe.customers.update(g.customerId, { invoice_settings: { default_payment_method: pm.id } });
      const org = await joiner(g.payer);
      const beforeInv = await invoiceIds(g.stripeSubId);
      const since = Math.floor(Date.now() / 1000) - 5;
      const preview = await previewAttachCharge(g.groupId);
      const outcome = await attachOrgToGroup({
        actorUserId: g.payer,
        orgId: org,
        subscriptionId: g.groupId,
        prorationDate: preview?.proration_date,
      }).then(
        (r) => ({ ok: true as const, result: r }),
        (e: unknown) => ({ ok: false as const, err: e }),
      );
      const { plan } = await liveItems(g);
      const live = await stripe.subscriptions.retrieve(g.stripeSubId);
      const attempt = await newInvoices(g.stripeSubId, beforeInv);
      const events = await customerEvents(
        g.customerId,
        since,
        [
          "charge.failed",
          "payment_intent.requires_action",
          "payment_intent.payment_failed",
          "payment_intent.created",
          "invoice.payment_action_required",
          "invoice.payment_failed",
          "invoice.created",
          "invoice.finalized",
        ],
        (e) => e.type.startsWith("payment_intent.") || e.type === "charge.failed",
      );
      const err = outcome.ok ? null : outcome.err;
      record("sca", {
        invoices_before_attempt: [...beforeInv],
        preview,
        outcome: outcome.ok
          ? { attached: true, result: outcome.result }
          : {
              attached: false,
              status: err instanceof HttpError ? err.status : null,
              code: err instanceof HttpError ? (err.code ?? null) : null,
              message: err instanceof Error ? err.message : String(err),
            },
        org_group_is_target: (await orgGroup(org)) === g.groupId,
        subscription: { status: live.status, plan_quantity: plan.quantity },
        invoices_for_attempt: attempt.map(forReport),
        events: events.map((e) => ({ type: e.type, object: (e.data.object as { id?: string }).id ?? null })),
      });
      // The money-safety half, whatever the copy: nothing attached unpaid, nothing charged, the bill unmoved.
      expect(outcome.ok, "an attach whose payment needs authentication is not completed").toBe(false);
      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe(409);
      // Told apart from a decline (D9-3): the bank asked to confirm, the card was not declined.
      expect((err as HttpError).code).toBe("authentication_required");
      expect((err as HttpError).message).toBe(
        "Your bank asked to confirm this payment. Nothing was charged and the organisation was not added. Confirm payments are possible from this device, or use another card, then try again.",
      );
      expect(await orgGroup(org)).not.toBe(g.groupId);
      expect(plan.quantity).toBe(1);
      expect(live.status).toBe("active");
      expect(attempt.filter((i) => i.status === "paid")).toHaveLength(0);
      expect(events.length + attempt.reduce((n, i) => n + i.lines.length, 0), "events / lines inspected").toBeGreaterThan(0);
    }, 180_000);
  });
});
