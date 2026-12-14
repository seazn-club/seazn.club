// Stripe SANDBOX proof for the discount switch (plan docs/superpowers/plans/2026-12-14-discount-switch.md,
// Task 0). It settles two questions the Pro part of the PR depends on, against a real test-mode account:
//
//   A. A 50% coupon with `duration: "repeating", duration_in_months: 1` discounts EXACTLY ONE paid Pro
//      invoice, in all four cases: monthly and annual, with and without the 14-day trial. Each case runs on
//      its own Stripe test clock (customer, card, subscription) that is advanced across the first paid
//      invoice and one renewal, then the customer's invoices are judged (scripts/lib/discount-proof-core.ts):
//      the discounted invoice must be the FIRST paid one and a later paid invoice must be the full-price
//      renewal. The trial cells use the shipped trial: no card at creation, trial_settings missing_payment_method
//      "cancel", the card added mid-trial (see runCase). Subscriptions are created directly with `discounts`;
//      production puts the coupon on the Checkout Session, which Checkout hands to the subscription the same way,
//      but no hosted checkout is driven here.
//   B. How Stripe rounds `percent_off` in each currency. For every price the sale can touch (Pro monthly and
//      annual, the Event Pass, the three Seazn credit packs) in every currency the platform quotes, a
//      Checkout Session is created with a 33% and a 50% coupon and Stripe's own `amount_discount` is read
//      back and set beside round-half-up(list x percent / 100). The plan's Global Constraints say the shown
//      discount follows Stripe if this table shows a difference. What this measures is the DISCOUNT ROUNDING of
//      a plain session (mode, price, currency, discounts, quantity 1, hosted UI). Production's session also
//      uses ui_mode embedded_page, adaptive_pricing off, automatic_tax on and quantity from billedQuantity; none
//      of those is set here, so tax-driven rounding and quantity > 1 on the graduated Pro tiers are NOT covered.
//
// Usage:
//   npm run stripe:discount-proof                      (both halves)
//   npm run stripe:discount-proof -- --only=cases      (A only)
//   npm run stripe:discount-proof -- --only=rounding   (B only)
//   node --env-file-if-exists=apps/web/.env.local --experimental-strip-types scripts/discount-proof.ts
//
// SAFETY. Sandbox only. The key is read from the environment (the --env-file-if-exists flag in the package
// script loads apps/web/.env.local), never from argv, and only its last 4 characters are ever printed.
// assertSandboxKey refuses anything that is not sk_test_/rk_test_ before a client is even built. Every test
// clock and coupon this run creates is deleted in `finally` (including on SIGINT/SIGTERM); the Checkout
// Sessions of part B are expired as soon as they are read.
//
// Exit codes: 0 = all four cases passed and every rounding row matches half-up; 1 = a case failed (or the
// run could not reach a verdict) and the output says "STOP: report to the owner"; 2 = the cases passed but
// Stripe's rounding differs from half-up somewhere (record it, amend the Global Constraints, then Task 3).
//
// Runs under plain `node --experimental-strip-types`, so only relative `.ts` imports; the pure parts live in
// scripts/lib/discount-proof-core.ts, which scripts/__tests__/discount-proof.test.ts covers.
import Stripe from "stripe";
import { isMainModule } from "./lib/main-module.ts";
import {
  assertSandboxKey,
  classifyInvoices,
  formatRoundingTable,
  halfUpDiscount,
  judgeInvoices,
  keyTail,
  PROOF_CASES,
  PROOF_CURRENCIES,
  type ProofCase,
  type RoundingRow,
} from "./lib/discount-proof-core.ts";

const PROOF_TAG = "discount-switch";
const TRIAL_DAYS = 14;
const HOUR = 3600;
const DAY = 24 * HOUR;
/** How far into the trial the card is added (the trial cells, see runCase). */
const MID_TRIAL_DAYS = 7;
/** How long to wait for a test clock to finish advancing, and for invoices to settle after it. */
const CLOCK_TIMEOUT_MS = 240_000;
const SETTLE_TIMEOUT_MS = 120_000;

/** Lookup keys of the prices the sale touches (apps/web/src/config/stripe-plans.json and
 *  apps/web/src/lib/stream-credit-packs.ts; `npm run stripe:sync` puts them in the account). Typed here
 *  because this script cannot import the app's catalogue (`@/` alias). */
const PRO_PRICE_KEY = { monthly: "seazn_pro_monthly", annual: "seazn_pro_annual" } as const;
const ROUNDING_PRICE_KEYS = [
  PRO_PRICE_KEY.monthly,
  PRO_PRICE_KEY.annual,
  "seazn_event_pass",
  "seazn_stream_pack_1",
  "seazn_stream_pack_5",
  "seazn_stream_pack_20",
] as const;
const ROUNDING_PERCENTS = [33, 50] as const;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What this run created, so `finally` can take all of it away again. */
type Created = { clocks: string[]; coupons: string[] };

function log(prefix: string, message: string): void {
  console.log(`${prefix ? `[${prefix}] ` : ""}${message}`);
}

function productId(price: Stripe.Price): string {
  return typeof price.product === "string" ? price.product : price.product.id;
}

async function loadPrices(stripe: Stripe): Promise<Map<string, Stripe.Price>> {
  const list = await stripe.prices.list({ lookup_keys: [...ROUNDING_PRICE_KEYS], limit: 100 });
  const byKey = new Map<string, Stripe.Price>();
  for (const p of list.data) if (p.lookup_key) byKey.set(p.lookup_key, p);
  const missing = ROUNDING_PRICE_KEYS.filter((k) => !byKey.has(k));
  if (missing.length > 0) {
    throw new Error(
      `the sandbox has no price for lookup key(s) ${missing.join(", ")}. ` +
        "Run `npm run stripe:sync` against the sandbox first (it creates them); this script never creates prices.",
    );
  }
  return byKey;
}

// ── Part A: the four Pro cases ──────────────────────────────────────────────────────────────────────

async function waitClockReady(stripe: Stripe, clockId: string): Promise<Stripe.TestHelpers.TestClock> {
  const deadline = Date.now() + CLOCK_TIMEOUT_MS;
  for (;;) {
    const clock = await stripe.testHelpers.testClocks.retrieve(clockId);
    if (clock.status === "ready") return clock;
    if (clock.status === "internal_failure") throw new Error(`test clock ${clockId} reported internal_failure`);
    if (Date.now() > deadline) throw new Error(`test clock ${clockId} still ${clock.status} after ${CLOCK_TIMEOUT_MS} ms`);
    await sleep(2_000);
  }
}

async function advanceClock(stripe: Stripe, clockId: string, frozenTime: number): Promise<void> {
  await stripe.testHelpers.testClocks.advance(clockId, { frozen_time: frozenTime });
  await waitClockReady(stripe, clockId);
}

type InvoiceRow = {
  id: string;
  status: string | null;
  reason: string | null;
  created: number;
  subtotal: number;
  discountMinor: number;
  total: number;
  amount_paid: number;
};

async function listInvoices(stripe: Stripe, customerId: string): Promise<InvoiceRow[]> {
  const list = await stripe.invoices.list({ customer: customerId, limit: 100 });
  return list.data
    .map((inv) => ({
      id: inv.id ?? "",
      status: inv.status,
      reason: inv.billing_reason,
      created: inv.created,
      subtotal: inv.subtotal,
      discountMinor: (inv.total_discount_amounts ?? []).reduce((sum, d) => sum + d.amount, 0),
      total: inv.total,
      amount_paid: inv.amount_paid,
    }))
    .sort((a, b) => a.created - b.created);
}

/** Poll until no invoice is still draft/open and the count has stopped moving. A renewal invoice is created at
 *  the period end but finalised and paid about an hour later, and a clock that reads "ready" can still be
 *  producing invoices for a few seconds. Returns false if it never settled (an inconclusive run, not a verdict). */
async function settleInvoices(stripe: Stripe, customerId: string): Promise<{ settled: boolean; invoices: InvoiceRow[] }> {
  const deadline = Date.now() + SETTLE_TIMEOUT_MS;
  let previous = -1;
  let invoices: InvoiceRow[] = [];
  for (;;) {
    invoices = await listInvoices(stripe, customerId);
    const pending = invoices.some((i) => i.status === "draft" || i.status === "open");
    if (!pending && invoices.length === previous) return { settled: true, invoices };
    previous = invoices.length;
    if (Date.now() > deadline) return { settled: false, invoices };
    await sleep(4_000);
  }
}

type CaseResult = { name: string; ok: boolean; reason: string; invoices: InvoiceRow[]; classified: ReturnType<typeof classifyInvoices> | null };

async function runCase(stripe: Stripe, c: ProofCase, price: Stripe.Price, coupon: Stripe.Coupon, created: Created): Promise<CaseResult> {
  const tag = c.name;
  const now = Math.floor(Date.now() / 1000);
  const clock = await stripe.testHelpers.testClocks.create({ frozen_time: now, name: `seazn discount proof: ${c.name}` });
  created.clocks.push(clock.id);
  const customer = await stripe.customers.create({
    name: `Seazn discount proof (${c.name})`,
    test_clock: clock.id,
    metadata: { seazn_proof: PROOF_TAG },
  });

  let sub: Stripe.Subscription;
  if (c.trial) {
    // The SHIPPED trial (apps/web/src/lib/billing.ts buildEmbeddedCheckoutParams, trialDays > 0): Checkout runs with
    // payment_method_collection "if_required" and the subscription is created with NO card, trial_period_days 14 and
    // trial_settings.end_behavior.missing_payment_method "cancel". So create it that way, with the coupon, and only
    // then add the card MID-TRIAL (a week in, as a customer adding a card from the billing page would): attach it
    // and make it the subscription's default payment method. The trial invoice is then paid by that card.
    sub = await stripe.subscriptions.create({
      customer: customer.id,
      items: [{ price: price.id, quantity: 1 }],
      discounts: [{ coupon: coupon.id }],
      trial_period_days: TRIAL_DAYS,
      trial_settings: { end_behavior: { missing_payment_method: "cancel" } },
      metadata: { seazn_proof: PROOF_TAG, proof_case: c.name },
    });
    log(tag, `subscription ${sub.id} created with NO card on clock ${clock.id} (status ${sub.status}, trial ${TRIAL_DAYS} d, missing_payment_method=cancel)`);
    await advanceClock(stripe, clock.id, now + MID_TRIAL_DAYS * DAY);
    const pm = await stripe.paymentMethods.attach("pm_card_visa", { customer: customer.id });
    sub = await stripe.subscriptions.update(sub.id, { default_payment_method: pm.id });
    log(tag, `card added ${MID_TRIAL_DAYS} d into the trial; subscription default payment method set (status ${sub.status})`);
  } else {
    // No trial: Checkout collects the card up front and charges at once, so the card exists before the subscription.
    const pm = await stripe.paymentMethods.attach("pm_card_visa", { customer: customer.id });
    await stripe.customers.update(customer.id, { invoice_settings: { default_payment_method: pm.id } });
    sub = await stripe.subscriptions.create({
      customer: customer.id,
      items: [{ price: price.id, quantity: 1 }],
      discounts: [{ coupon: coupon.id }],
      metadata: { seazn_proof: PROOF_TAG, proof_case: c.name },
    });
    log(tag, `subscription ${sub.id} created on clock ${clock.id} (status ${sub.status})`);
  }

  // Step 1: across the first PAID invoice. Without a trial it was charged at creation; with one it is charged when
  // the trial ends, so move past trial_end (and the hour an invoice takes to finalise).
  if (c.trial) {
    if (sub.trial_end === null) throw new Error(`${c.name}: the subscription has no trial_end`);
    await advanceClock(stripe, clock.id, sub.trial_end + 2 * HOUR);
    const afterTrial = await stripe.subscriptions.retrieve(sub.id);
    log(tag, `advanced past the end of the trial: subscription is ${afterTrial.status}`);
    if (afterTrial.status !== "active") {
      throw new Error(`${c.name}: the subscription is "${afterTrial.status}" after the trial, not "active" (it did not convert)`);
    }
  }

  // Step 2: across ONE renewal: to the subscription's own current period end plus an hour (the boundary the plan
  // names), then an hour more at a time (at most three) while the renewal invoice is still a draft.
  const afterFirst = await stripe.subscriptions.retrieve(sub.id);
  const periodEnd = afterFirst.items.data[0]?.current_period_end;
  if (typeof periodEnd !== "number") throw new Error(`${c.name}: the subscription item has no current_period_end`);
  let target = periodEnd + HOUR;
  let settled = false;
  let invoices: InvoiceRow[] = [];
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await advanceClock(stripe, clock.id, target);
    ({ settled, invoices } = await settleInvoices(stripe, customer.id));
    log(tag, `advanced to period end +${attempt + 1} h: ${invoices.length} invoice(s), settled=${settled}`);
    if (settled) break;
    target += HOUR;
  }

  const classified = classifyInvoices(invoices);
  if (!settled) {
    return { name: c.name, ok: false, reason: "invoices did not settle (inconclusive: not a coupon failure)", invoices, classified };
  }
  const verdict = judgeInvoices(invoices);
  return { name: c.name, ok: verdict.ok, reason: verdict.reason, invoices, classified };
}

function printCase(result: CaseResult): void {
  const iso = (t: number) => new Date(t * 1000).toISOString().slice(0, 16);
  console.log(`\n  ${result.name}: ${result.ok ? "PASS" : "FAIL"}${result.reason ? ` (${result.reason})` : ""}`);
  if (result.classified) {
    const c = result.classified;
    console.log(`    discountedPaid=${c.discountedPaid} zeroDiscountPaid=${c.zeroDiscountPaid} zeroValue=${c.zeroValue}`);
  }
  for (const i of result.invoices) {
    console.log(
      `    ${iso(i.created)}  ${String(i.status).padEnd(5)}  ${String(i.reason).padEnd(24)}  subtotal ${String(i.subtotal).padStart(6)}  discount ${String(i.discountMinor).padStart(5)}  paid ${String(i.amount_paid).padStart(6)}`,
    );
  }
}

// ── Part B: percent_off rounding per currency ──────────────────────────────────────────────────────

async function measureRounding(stripe: Stripe, prices: Map<string, Stripe.Price>, created: Created): Promise<{ rows: RoundingRow[]; errors: string[] }> {
  const coupons = new Map<number, Stripe.Coupon>();
  for (const percent of ROUNDING_PERCENTS) {
    const coupon = await stripe.coupons.create({
      percent_off: percent,
      duration: "once",
      metadata: { seazn_proof: PROOF_TAG, purpose: "rounding" },
    });
    created.coupons.push(coupon.id);
    coupons.set(percent, coupon);
  }

  const rows: RoundingRow[] = [];
  const errors: string[] = [];
  for (const currency of PROOF_CURRENCIES) {
    for (const key of ROUNDING_PRICE_KEYS) {
      const price = prices.get(key)!;
      for (const percent of ROUNDING_PERCENTS) {
        const label = `${currency} ${key} ${percent}%`;
        let sessionId: string | null = null;
        try {
          const session = await stripe.checkout.sessions.create({
            mode: price.type === "recurring" ? "subscription" : "payment",
            line_items: [{ price: price.id, quantity: 1 }],
            discounts: [{ coupon: coupons.get(percent)!.id }],
            currency,
            success_url: "https://example.com/discount-proof/ok",
            cancel_url: "https://example.com/discount-proof/cancel",
          });
          sessionId = session.id;
          const list = session.amount_subtotal;
          const stripeDiscount = session.total_details?.amount_discount;
          if (typeof list !== "number" || typeof stripeDiscount !== "number") {
            errors.push(`${label}: the session carried no amount_subtotal/amount_discount`);
            continue;
          }
          rows.push({ currency, product: key, list, percent, stripeDiscount, halfUpDiscount: halfUpDiscount(list, percent) });
        } catch (err) {
          errors.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          if (sessionId) await stripe.checkout.sessions.expire(sessionId).catch(() => undefined);
        }
      }
    }
  }
  return { rows, errors };
}

// ── Cleanup ───────────────────────────────────────────────────────────────────────────────────────

async function cleanup(stripe: Stripe, created: Created): Promise<boolean> {
  let allGone = true;
  let clocksDeleted = 0;
  let couponsDeleted = 0;
  for (const id of created.clocks) {
    try {
      const res = await stripe.testHelpers.testClocks.del(id);
      if (res.deleted) clocksDeleted += 1;
      else allGone = false;
    } catch (err) {
      allGone = false;
      console.log(`cleanup: could not delete test clock ${id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  for (const id of created.coupons) {
    try {
      const res = await stripe.coupons.del(id);
      if (res.deleted) couponsDeleted += 1;
      else allGone = false;
    } catch (err) {
      allGone = false;
      console.log(`cleanup: could not delete coupon ${id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  console.log(`\ncleanup: test clocks ${clocksDeleted}/${created.clocks.length} deleted, coupons ${couponsDeleted}/${created.coupons.length} deleted`);
  return allGone;
}

// ── main ──────────────────────────────────────────────────────────────────────────────────────────

function parseOnly(argv: readonly string[]): "cases" | "rounding" | "both" {
  const arg = argv.find((a) => a.startsWith("--only="));
  if (!arg) return "both";
  const value = arg.slice("--only=".length);
  if (value === "cases" || value === "rounding") return value;
  throw new Error(`--only must be "cases" or "rounding", got "${value}"`);
}

async function main(): Promise<number> {
  const key = process.env.STRIPE_SECRET_KEY;
  try {
    assertSandboxKey(key);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
  const only = parseOnly(process.argv.slice(2));
  console.log(`Stripe mode: TEST (key ends ...${keyTail(key)})`);

  const stripe = new Stripe(key!, {
    // Pinned, same as scripts/stripe-connect-fixture.ts and apps/web/src/lib/stripe.ts.
    apiVersion: "2026-06-24.dahlia",
    timeout: 30_000,
    maxNetworkRetries: 2,
  });

  const created: Created = { clocks: [], coupons: [] };
  let cleaningUp = false;
  const onSignal = (signal: NodeJS.Signals) => {
    if (cleaningUp) return;
    cleaningUp = true;
    console.log(`\n${signal}: cleaning up before exit`);
    void cleanup(stripe, created).finally(() => process.exit(130));
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  let code = 0;
  try {
    const prices = await loadPrices(stripe);

    if (only !== "rounding") {
      const proProducts = [...new Set([PRO_PRICE_KEY.monthly, PRO_PRICE_KEY.annual].map((k) => productId(prices.get(k)!)))];
      const coupon = await stripe.coupons.create({
        percent_off: 50,
        duration: "repeating",
        duration_in_months: 1,
        applies_to: { products: proProducts },
        metadata: { seazn_proof: PROOF_TAG },
      });
      created.coupons.push(coupon.id);
      console.log(`\nPart A: ${PROOF_CASES.length} cases, coupon ${coupon.id} (50%, repeating x 1 month, products ${proProducts.join(",")})`);

      const results: CaseResult[] = [];
      for (const c of PROOF_CASES) {
        const price = prices.get(PRO_PRICE_KEY[c.interval])!;
        let result: CaseResult;
        try {
          result = await runCase(stripe, c, price, coupon, created);
        } catch (err) {
          result = {
            name: c.name,
            ok: false,
            reason: `the case could not run: ${err instanceof Error ? err.message : String(err)}`,
            invoices: [],
            classified: null,
          };
        }
        results.push(result);
        printCase(result);
      }
      const failed = results.filter((r) => !r.ok);
      console.log(`\nPart A result: ${results.length - failed.length}/${results.length} cases passed`);
      if (results.length !== PROOF_CASES.length) throw new Error("internal: a case produced no result");
      if (failed.length > 0) {
        console.log(`STOP: report to the owner (failed: ${failed.map((f) => f.name).join("; ")})`);
        code = 1;
      }
    }

    if (only !== "cases") {
      console.log(`\nPart B: percent_off rounding, ${PROOF_CURRENCIES.length} currencies x ${ROUNDING_PRICE_KEYS.length} prices x ${ROUNDING_PERCENTS.length} percents = ${PROOF_CURRENCIES.length * ROUNDING_PRICE_KEYS.length * ROUNDING_PERCENTS.length} rows expected`);
      const { rows, errors } = await measureRounding(stripe, prices, created);
      console.log("");
      console.log(formatRoundingTable(rows));
      const mismatches = rows.filter((r) => r.stripeDiscount !== r.halfUpDiscount);
      console.log(`\nPart B result: ${rows.length} rows measured, ${mismatches.length} differ from round-half-up, ${errors.length} could not be measured`);
      for (const e of errors) console.log(`  could not measure: ${e}`);
      if (mismatches.length > 0) {
        console.log("ROUNDING DIFFERS FROM HALF-UP: record it exactly and amend the Global Constraints rounding line and the design doc before Task 3.");
        if (code === 0) code = 2;
      }
      if (errors.length > 0 && code === 0) code = 2;
    }
  } catch (err) {
    console.error(`\nSTOP: report to the owner (the run could not reach a verdict: ${err instanceof Error ? err.message : String(err)})`);
    code = 1;
  } finally {
    cleaningUp = true;
    const gone = await cleanup(stripe, created);
    if (!gone && code === 0) code = 1;
  }
  return code;
}

if (isMainModule(import.meta.url)) {
  const code = await main();
  if (code !== 0) process.exit(code);
}
