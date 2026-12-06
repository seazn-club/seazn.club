// LIVE verification for the extra-organisation recurring add-on (v17 gap
// #293) — NOT a unit test. Every other test in this wave mocks Stripe; this
// asks a real (test-mode) Stripe account to actually add the item to a
// subscription, then runs the REAL WRITER (syncOrgAddonsForSubscription /
// convergeOrgAddonPrices) against a scratch DB row: catalog -> Stripe item ->
// writer -> org_addons -> resolver.
//
// "The writer", NOT "the pipeline": no `customer.subscription.updated` event is
// ever processed here. The writers are invoked directly, and the order
// production calls them in (converge, then sync, on ONE subscription object) is
// hand-written below rather than observed. That order is unit-pinned in
// billing-events' own suite; what THIS file adds is that each writer does the
// right thing when the object it is handed came from Stripe rather than from a
// fixture.
//
// It exists because THREE premises this wave is built on were modelled rather
// than observed. Each has its own `it` below, named for the premise:
//
//   1. `transfer_lookup_key: true` leaves the SUPERSEDED price reporting
//      `lookup_key: null`, and a live subscription item riding that price
//      reports the null too (the item holds a REFERENCE to the Price, not a
//      snapshot of it). isOrgAddonItem()'s metadata fallback is therefore the
//      only thing that keeps a rider's row alive across a drift replacement —
//      and an item created WITHOUT the `metadata.feature_key` stamp is
//      silently cancelled by this very sync while the customer keeps paying.
//   2. `subscriptionItems.update(id, { price })` reverts quantity to 1 unless
//      `quantity` is restated. convergeOrgAddonPrices restates it BECAUSE of
//      this; if that line were dropped an upgrading 5-rider group would be cut
//      to 1 and the row sync would faithfully record the loss as a correct
//      reconcile. Both halves are asserted: restated survives, omitted does not.
//   3. A YEARLY rider rides a YEARLY subscription. The rider bills on the
//      cycle of the plan it rides, so the staff change
//      of places on an annual bill puts the annual rider SKU on it — never a
//      monthly rider beside an annual plan — and both items renew together.
//
// Skipped unless BILLING_LIVE=1; then it needs a TEST-mode Stripe key and a TEST
// database, or it refuses (billing-live-gate.ts).
// Under BILLING_LIVE=1, apps/web/vitest.config.ts keeps STRIPE_SECRET_KEY from
// the repo-root .env.local (it strips it otherwise). Everything created here is
// cleaned up in reverse order of creation; no real money moves. Run:
//
//   BILLING_LIVE=1 DATABASE_URL=postgres://postgres@127.0.0.1:54329/seazn_test \
//     DATABASE_SSL=disable DB_SCHEMA=<yours> \
//     npx vitest run --root apps/web extra-org-addon.live
//
// NOT self-contained on the catalog: the rider tests resolve the REAL
// `seazn_extra_org_*` prices through resolveOrgAddonPriceId, so an account
// where `npm run stripe:sync` has not been run fails with its 503 rather than
// passing against prices this file minted for itself. That is deliberate — a
// live suite that mints its own catalog cannot tell you the live catalog is
// wrong. (Its two Pro Plus cases are gone with the plan; the catalog's rider
// amounts are checked against stripe-plans.json by billing-groups.live.)
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Stripe from "stripe";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { createOrgForUser } from "@/lib/auth";
import { walletIdFor } from "@/lib/credits";
import { getLimit } from "@/lib/entitlements";
import {
  ORG_ADDONS,
  ORG_ADDON_DELTA_EACH,
  ORG_ADDON_FEATURE_KEY,
  orgAddonForPlan,
  resolveOrgAddonPriceId,
} from "@/lib/org-addons";
import stripePlans from "@/config/stripe-plans.json";
import { syncOrgAddonsForSubscription } from "../billing-events";
import { staffSetExtraOrgPlaces } from "../extra-orgs";
import { billingLiveGate } from "./billing-live-gate";

// Nothing is faked: the rider is created by the staff change of places (`staffSetExtraOrgPlaces`, the one path that writes a rider
// now that extra organisation places are staff-only), whose catalog resolve, Stripe writes and metadata
// stamp all run for real against the live account.

// Under BILLING_LIVE=1 this runs or REFUSES (billing-live-gate.ts): it CREATES
// products, prices, customers and subscriptions and, through createOrgForUser,
// INSERTS users, organizations and subscriptions rows, so a non-test key or a
// database that is not a throwaway one stops the run — and so does a missing
// prerequisite, because a skipped live suite reads as a pass.
const LIVE = billingLiveGate("extra-org-addon.live");

/** LIFO — a price cannot be archived while its product still needs it, and a
 *  product cannot be archived while it has an active price. Registering in
 *  creation order and unwinding backwards gets both right without thought.
 *  Each entry names the object it disposes of, so a partial teardown can say
 *  WHAT it left behind. */
const cleanup: Array<{ what: string; run: () => Promise<unknown> }> = [];
const seededOrgIds: string[] = [];
const seededUserIds: string[] = [];

afterAll(async () => {
  // A teardown step that fails must not be silent. Every step here used to be
  // `.catch(() => undefined)`, so the stranding incident documented below would
  // have left NO signal at all — just objects sitting in an account several
  // tasks share. Ids are not secrets; print them so a sweep is possible.
  const stranded: string[] = [];
  for (const { what, run } of cleanup.reverse()) {
    await run().catch((err) => {
      stranded.push(`${what} (${err instanceof Error ? err.message : String(err)})`);
    });
  }
  if (LIVE) {
    const groups = await sql<{ subscription_id: string }[]>`
      select subscription_id from organizations
       where id = any(${seededOrgIds}) and subscription_id is not null`.catch(() => []);
    await sql`delete from organizations where id = any(${seededOrgIds})`.catch(() => undefined);
    if (groups.length) {
      const walletIds = groups.map((g) => g.subscription_id);
      // The ONLY org_addons delete that does anything: walletIdFor is
      // `coalesce(subscription_id, id)` and createOrgForUser always writes a
      // subscriptions row, so a wallet id is never an org id.
      await sql`delete from org_addons where wallet_id = any(${walletIds})`.catch(() => undefined);
      await sql`delete from subscriptions where id = any(${walletIds})`.catch(() => undefined);
    }
    await sql`delete from users where id = any(${seededUserIds})`.catch(() => undefined);
  }
  await sql.end({ timeout: 5 }).catch(() => undefined);
  if (stranded.length) {
    console.warn(
      `[extra-org-addon.live] ${stranded.length} of ${cleanup.length} teardown steps FAILED — ` +
        `these objects are stranded in the shared test account:\n  ${stranded.join("\n  ")}`,
    );
  }
  // ~40 sequential Stripe round trips. Vitest's DEFAULT hook timeout is 10s and
  // is NOT covered by --testTimeout; a hook that blows it fails the SUITE while
  // every test still reports as passed — `success: false` with
  // `numFailedTests: 0`, which reads exactly like a clean pass in any summary
  // that only counts tests. Worse, the teardown is abandoned mid-way, so
  // throwaway customers and subscriptions are stranded. Observed 2026-07-28 the
  // moment a sixth test pushed the unwind past 10s.
}, 180_000);

describe.skipIf(!LIVE)("extra-org add-on (live Stripe, test mode)", () => {
  // Constructed in beforeAll, NOT in the describe body: vitest evaluates the
  // describe factory during COLLECTION even when skipIf is true, so
  // `new Stripe(process.env.STRIPE_SECRET_KEY!)` at body scope throws
  // "Neither apiKey nor config.authenticator provided" on every ordinary run —
  // a suite-collection failure (pass 0 / fail 0, zero assertions) that reads
  // like a clean skip. pass-credit.live.test.ts documents the same trap.
  let stripe: Stripe;
  beforeAll(() => {
    stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
  });

  const uniq = () => randomUUID().slice(0, 8);

  /** A throwaway recurring price on its own throwaway product. `lookupKey` is
   *  deliberately NOT a catalog key unless a test says otherwise — stealing a
   *  real `seazn_extra_org_*` key with transfer_lookup_key would leave the
   *  live catalog price permanently keyless for every other task sharing this
   *  account. */
  async function throwawayPrice(opts: {
    amount: number;
    interval?: "month" | "year";
    lookupKey?: string;
    transfer?: boolean;
    product?: string;
  }): Promise<Stripe.Price> {
    let productId = opts.product;
    if (!productId) {
      const product = await stripe.products.create({
        name: `t8-org-addon-probe-${uniq()}`,
      });
      cleanup.push({
        what: `product ${product.id}`,
        run: () => stripe.products.update(product.id, { active: false }),
      });
      productId = product.id;
    }
    const price = await stripe.prices.create({
      product: productId,
      currency: "usd",
      unit_amount: opts.amount,
      recurring: { interval: opts.interval ?? "month" },
      ...(opts.lookupKey
        ? {
            lookup_key: opts.lookupKey,
            ...(opts.transfer ? { transfer_lookup_key: true } : {}),
          }
        : {}),
    });
    cleanup.push({
      what: `price ${price.id}`,
      run: () => stripe.prices.update(price.id, { active: false }),
    });
    return price;
  }

  /** A customer with a working card and a subscription on `basePrice`. */
  async function throwawaySubscription(basePrice: string): Promise<Stripe.Subscription> {
    const customer = await stripe.customers.create({
      email: `t8-org-addon-probe-${uniq()}@example.com`,
      payment_method: "pm_card_visa",
      invoice_settings: { default_payment_method: "pm_card_visa" },
    });
    cleanup.push({
      what: `customer ${customer.id}`,
      run: () => stripe.customers.del(customer.id),
    });
    const sub = await stripe.subscriptions.create({
      customer: customer.id,
      items: [{ price: basePrice, quantity: 1 }],
    });
    cleanup.push({
      what: `subscription ${sub.id}`,
      run: () => stripe.subscriptions.cancel(sub.id),
    });
    return sub;
  }

  /** A real billing group in the scratch schema: user -> org -> subscriptions
   *  row, pinned to `planKey`/active. Returns the WALLET id, which is what
   *  syncOrgAddonsForSubscription writes rows against. Pass `stripeSubId` when
   *  the group must be reachable by `staffSetExtraOrgPlaces`, which resolves its
   *  Stripe subscription from this row. */
  async function scratchGroup(
    planKey = "pro",
    stripeSubId?: string,
  ): Promise<{ orgId: string; walletId: string }> {
    const [owner] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified)
      values (${`t8-org-addon-probe-${randomUUID()}@test.local`}, 'T8 Probe Owner', true)
      returning id`;
    seededUserIds.push(owner!.id);
    const org = await createOrgForUser(owner!.id, `T8 Org Addon Probe ${uniq()}`);
    seededOrgIds.push(org.id);
    const walletId = await walletIdFor(org.id);
    await sql`
      update subscriptions
         set plan_key = ${planKey}, status = 'active',
             stripe_subscription_id = coalesce(${stripeSubId ?? null}, stripe_subscription_id)
       where id = ${walletId}`;
    return { orgId: org.id, walletId };
  }

  async function addonRows(walletId: string) {
    return sql<
      {
        stripe_item_id: string;
        qty: number;
        status: string;
        feature_key: string;
        delta_each: number;
        target_org_id: string | null;
      }[]
    >`
      select stripe_item_id, qty, status, feature_key, delta_each, target_org_id
        from org_addons where wallet_id = ${walletId} order by stripe_item_id`;
  }

  it("rides the group's subscription as an extra item and the webhook lifts orgs.max_owned", async () => {
    const proPriceId = await resolveOrgAddonPriceId("pro", "month");
    const basePrice = await throwawayPrice({ amount: 1_900 });
    const sub = await throwawaySubscription(basePrice.id);

    // The SHAPE the rider writer sends — catalog price, quantity, metadata stamp
    // — hand-built here rather than produced by it. Worth stating precisely,
    // because "exactly what the writer sends" is the narrative that produced
    // review finding G1: this test asks what STRIPE does with that shape, and
    // it would go on passing if the usecase started sending a different one.
    // What pins the argument object is the mocked suite, which asserts the
    // exact `subscriptionItems.create` call; the two are complementary and
    // neither substitutes for the other.
    //
    // The stamp is not decoration — test 3 shows the row is cancelled without
    // it the first time the price is re-minted.
    const item = await stripe.subscriptionItems.create({
      subscription: sub.id,
      price: proPriceId,
      quantity: 2,
      metadata: { feature_key: ORG_ADDON_FEATURE_KEY },
    });

    const live = await stripe.subscriptions.retrieve(sub.id);
    const riding = live.items.data.find((i) => i.id === item.id);
    expect(riding?.quantity).toBe(2);
    // One subscription, one cycle — never a second subscription.
    expect(live.items.data).toHaveLength(2);
    expect(typeof riding!.price, "subscription items expand `price` by default").toBe("object");
    expect(riding!.price.lookup_key).toBe(ORG_ADDONS.find((e) => e.planKey === "pro")!.lookupKey);

    const { orgId, walletId } = await scratchGroup("pro");
    const [{ int_value: base }] = await sql<{ int_value: number | null }[]>`
      select int_value from plan_entitlements
       where plan_key = 'pro' and feature_key = ${ORG_ADDON_FEATURE_KEY}`;
    expect(base).toBe(5);

    await syncOrgAddonsForSubscription(live, walletId);

    expect(await getLimit(orgId, ORG_ADDON_FEATURE_KEY)).toBe((base ?? 0) + 2);
    const [row] = await addonRows(walletId);
    expect(row).toMatchObject({
      stripe_item_id: item.id,
      qty: 2,
      status: "active",
      feature_key: ORG_ADDON_FEATURE_KEY,
      delta_each: ORG_ADDON_DELTA_EACH,
      // GROUP-WIDE, never scoped to one org — the half that makes this a
      // sibling of the seat sync rather than the same function.
      target_org_id: null,
    });

    // Removal, live: the customer drops the rider, Stripe stops reporting the
    // item, and the reconcile sweep FREEZES the row rather than deleting it
    // (V323/V324) — capacity goes back to the plan base.
    await stripe.subscriptionItems.del(item.id);
    const after = await stripe.subscriptions.retrieve(sub.id);
    expect(after.items.data.some((i) => i.id === item.id)).toBe(false);

    await syncOrgAddonsForSubscription(after, walletId);

    expect(await getLimit(orgId, ORG_ADDON_FEATURE_KEY)).toBe(base ?? 0);
    const [frozen] = await addonRows(walletId);
    expect(frozen).toMatchObject({
      stripe_item_id: item.id,
      status: "canceled",
      qty: 2,
    });
  }, 60_000);

  it("PREMISE 1: a re-minted price nulls the LIVE item's lookup_key, and only the metadata stamp saves the row", async () => {
    // Read-only inspection could get as far as "the superseded PRICE object
    // reports lookup_key: null". What it could not close is whether a
    // subscription ITEM riding that price reports the null too — i.e. whether
    // the item holds a reference or a snapshot. Everything downstream
    // (isOrgAddonItem's fallback, convergeOrgAddonPrices comparing by price ID
    // rather than lookup key) is built on the reference answer. This asks.
    //
    // The probe uses its OWN lookup keys, never `seazn_extra_org_*`:
    // transfer_lookup_key MOVES the key, so borrowing a catalog key would
    // leave the live catalog price permanently keyless for every other task
    // sharing this test account.
    const keyStamped = `seazn-t8-stamped-${uniq()}`;
    const keyBare = `seazn-t8-bare-${uniq()}`;
    const basePrice = await throwawayPrice({ amount: 1_900 });
    const sub = await throwawaySubscription(basePrice.id);

    // ---- The stamped rider is created by PRODUCTION, not by this test ----
    // Hand-building the item with `metadata: { feature_key }` under a comment
    // saying "exactly what production sends" proves nothing about production:
    // delete the stamp from extra-orgs.ts and a hand-built item still carries
    // it. Since the whole point of this test is that an UNSTAMPED rider is
    // silently cancelled, the stamp has to come from the code that ships it —
    // the staff change of places, the one writer of a rider.
    const { orgId, walletId } = await scratchGroup("pro", sub.id);
    const [staff] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified, is_staff, staff_role)
      values (${`t8-org-addon-staff-${randomUUID()}@test.local`}, 'T8 Probe Staff', true, true, 'superadmin')
      returning id`;
    seededUserIds.push(staff!.id);
    const purchase = await staffSetExtraOrgPlaces({
      staffUserId: staff!.id,
      orgId,
      count: 3,
      reason: "live probe: the rider's metadata stamp",
    });
    expect(purchase).toMatchObject({ subscriptionId: walletId, extraOrgs: 3 });

    const purchased = await stripe.subscriptions.retrieve(sub.id);
    expect(
      purchased.items.data,
      "one plan item + one rider, never a second subscription",
    ).toHaveLength(2);
    const stamped = purchased.items.data.find((i) => i.price.id !== basePrice.id)!;
    expect(stamped.quantity).toBe(3);
    // PRODUCTION STAMPED IT. This is the assertion that binds the premise below
    // to the line it is about (extra-orgs.ts, the `metadata` argument of
    // subscriptionItems.create).
    expect(stamped.metadata?.feature_key, "the staff change must stamp the item").toBe(
      ORG_ADDON_FEATURE_KEY,
    );
    // …and it bought at the catalog price for the group's plan.
    expect(stamped.price.lookup_key).toBe(ORG_ADDONS.find((e) => e.planKey === "pro")!.lookupKey);

    // The rider's row, written the ordinary way, so its survival below is a
    // REVOCATION of something the group is paying for rather than a failure to
    // create something new.
    await syncOrgAddonsForSubscription(purchased, walletId);
    expect((await addonRows(walletId))[0]).toMatchObject({
      stripe_item_id: stamped.id,
      qty: 3,
      status: "active",
    });

    // Now relocate that SAME item — production's item, with production's stamp
    // and production's id — onto a price this suite owns. This is the one
    // concession to sharing the account: a drift replacement would re-mint the
    // CATALOG price and move `seazn_extra_org_pro_monthly` onto the
    // replacement, which would leave the catalog price keyless for every other
    // task. Relocating reaches the identical end state (a live item whose
    // price's key is about to be transferred away) without touching the
    // catalog. Quantity is restated because of PREMISE 2, below.
    const oldStamped = await throwawayPrice({
      amount: 900,
      lookupKey: keyStamped,
    });
    const moved = await stripe.subscriptionItems.update(stamped.id, {
      price: oldStamped.id,
      quantity: 3,
      proration_behavior: "none",
    });
    expect(moved.id, "relocation must not change the id org_addons is keyed on").toBe(stamped.id);
    // A price update does not touch metadata — asserted, not assumed, because
    // everything below depends on the stamp still being production's.
    expect(moved.metadata?.feature_key).toBe(ORG_ADDON_FEATURE_KEY);

    // The unstamped rider: what a Dashboard edit, or a pre-stamp code path,
    // leaves on a subscription.
    const oldBare = await throwawayPrice({ amount: 900, lookupKey: keyBare });
    const bare = await stripe.subscriptionItems.create({
      subscription: sub.id,
      price: oldBare.id,
      quantity: 1,
    });

    const before = await stripe.subscriptions.retrieve(sub.id);
    const beforeStamped = before.items.data.find((i) => i.id === stamped.id)!;
    expect(beforeStamped.price.lookup_key, "the item reports its price's key before the swap").toBe(
      keyStamped,
    );

    // The drift replacement stripe-sync.ts performs: mint the corrected price
    // and MOVE the lookup key onto it. Amounts are immutable in Stripe, so
    // this — not an update — is how a price change ships.
    const newStamped = await throwawayPrice({
      amount: 1_000,
      lookupKey: keyStamped,
      transfer: true,
      product: typeof oldStamped.product === "string" ? oldStamped.product : undefined,
    });
    const newBare = await throwawayPrice({
      amount: 1_000,
      lookupKey: keyBare,
      transfer: true,
      product: typeof oldBare.product === "string" ? oldBare.product : undefined,
    });
    expect(newStamped.lookup_key).toBe(keyStamped);
    expect(newBare.lookup_key).toBe(keyBare);
    // The superseded PRICE object — the half that was already observed.
    expect((await stripe.prices.retrieve(oldStamped.id)).lookup_key).toBeNull();

    const after = await stripe.subscriptions.retrieve(sub.id);
    const liveStamped = after.items.data.find((i) => i.id === stamped.id)!;
    const liveBare = after.items.data.find((i) => i.id === bare.id)!;

    // ==== PREMISE 1, observed ====
    // The items never moved — they still hold the OLD price ids — yet both now
    // report a null lookup_key. So `item.price` IS a live reference, and any
    // handler matching riders on lookup_key alone stops recognising a rider
    // the moment its price is re-minted, with no event of its own.
    expect(liveStamped.price.id).toBe(oldStamped.id);
    expect(liveBare.price.id).toBe(oldBare.id);
    expect(liveStamped.price.lookup_key).toBeNull();
    expect(liveBare.price.lookup_key).toBeNull();

    // …which is why isOrgAddonItem falls back to the metadata stamp: after the
    // swap the stamped rider is still recognised and the bare one is not.
    //
    // The bare rider gets its row by hand — no code path creates an unstamped
    // item, which is the point. It stands for a rider the group IS being billed
    // for, so that the sweep below is a revocation rather than a no-op. The
    // stamped rider's row was written by the real sync, above.
    await sql`
      insert into org_addons
        (wallet_id, target_org_id, target_competition_id, feature_key, delta_each, qty,
         stripe_item_id, status)
      values (${walletId}, null, null, ${ORG_ADDON_FEATURE_KEY}, ${ORG_ADDON_DELTA_EACH},
              1, ${bare.id}, 'active')`;

    await syncOrgAddonsForSubscription(after, walletId);

    const rows = Object.fromEntries((await addonRows(walletId)).map((r) => [r.stripe_item_id, r]));
    // The rider PRODUCTION created survives its price being re-minted, because
    // production stamped it…
    expect(rows[stamped.id]).toMatchObject({ status: "active", qty: 3 });
    // …and the UNSTAMPED one is cancelled by the reconcile sweep while the
    // customer is still being billed for it. That is the production hazard the
    // stamp exists to close, and it is only reachable once the lookup_key has
    // gone null — i.e. it depends on exactly the premise above.
    expect(rows[bare.id]).toMatchObject({ status: "canceled" });
    // The capacity follows: 3 riders still standing on the pro base of 5.
    expect(await getLimit(orgId, ORG_ADDON_FEATURE_KEY)).toBe(8);
  }, 120_000);

  it("PREMISE 2: re-pricing an item reverts quantity to 1 unless quantity is restated", async () => {
    // convergeOrgAddonPrices passes `quantity` explicitly on the strength of
    // one sentence in Stripe's docs. Until now the invariant was pinned only
    // against a mock written from that sentence — i.e. the test and the code
    // shared a single source of belief. This asks the API.
    const p1 = await throwawayPrice({ amount: 900 });
    const p2 = await throwawayPrice({ amount: 1_900 });
    const p3 = await throwawayPrice({ amount: 1_900 });
    const basePrice = await throwawayPrice({ amount: 1_900 });
    const sub = await throwawaySubscription(basePrice.id);

    const item = await stripe.subscriptionItems.create({
      subscription: sub.id,
      price: p1.id,
      quantity: 5,
      metadata: { feature_key: ORG_ADDON_FEATURE_KEY },
    });
    expect(item.quantity).toBe(5);

    // (a) EXACTLY what convergeOrgAddonPrices sends on a tier change.
    const restated = await stripe.subscriptionItems.update(item.id, {
      price: p2.id,
      quantity: 5,
      proration_behavior: "create_prorations",
    });
    expect(restated.price.id).toBe(p2.id);
    // The item id is PRESERVED by an in-place update — every org_addons row
    // keyed on stripe_item_id stays valid, which is why this is not a
    // delete+create.
    expect(restated.id).toBe(item.id);
    // Read back live rather than trusting the update's own response object.
    const afterRestated = await stripe.subscriptionItems.retrieve(item.id);
    expect(afterRestated.quantity, "restated quantity must survive a price change").toBe(5);

    // (b) The SAME call with the quantity line dropped — the hole the code's
    // explicit `quantity:` closes.
    await stripe.subscriptionItems.update(item.id, {
      price: p3.id,
      proration_behavior: "create_prorations",
    });
    const afterOmitted = await stripe.subscriptionItems.retrieve(item.id);
    // ==== PREMISE 2, observed ====
    expect(afterOmitted.price.id).toBe(p3.id);
    expect(afterOmitted.quantity, "omitting quantity on a price change resets it to 1").toBe(1);

    // And the damage is not confined to Stripe: the row sync is the single
    // writer, so it records the loss as a perfectly ordinary reconcile. Four
    // organisations of paid capacity vanish with nothing to alert on — which
    // is the whole reason the `quantity:` line is not optional.
    const { orgId, walletId } = await scratchGroup("pro");
    const damaged = await stripe.subscriptions.retrieve(sub.id);
    await syncOrgAddonsForSubscription(damaged, walletId);
    const [row] = await addonRows(walletId);
    expect(row).toMatchObject({
      stripe_item_id: item.id,
      qty: 1,
      status: "active",
    });
    expect(await getLimit(orgId, ORG_ADDON_FEATURE_KEY)).toBe(6); // 5 + 1, not 5 + 5
  }, 90_000);

  it("PREMISE 3: a yearly rider rides a yearly subscription", async () => {
    // The rider bills on its plan's cycle: a yearly
    // bill's extra place is a yearly charge at the plan's annual tier-2. The
    // rider is created by PRODUCTION — the staff change of places, the one
    // writer of a rider — on a subscription to the live catalog's annual Pro
    // price, so what is observed is what an annual customer is sold.
    const annualKey = stripePlans.plans.find((p) => p.key === "pro")!.prices.annual.lookup_key;
    const [annual] = (await stripe.prices.list({ lookup_keys: [annualKey], limit: 1 })).data;
    expect(annual, `the sandbox must carry ${annualKey} (npm run stripe:sync)`).toBeTruthy();
    const sub = await throwawaySubscription(annual!.id);
    const { orgId, walletId } = await scratchGroup("pro", sub.id);
    const [staff] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified, is_staff, staff_role)
      values (${`t8-org-addon-staff-${randomUUID()}@test.local`}, 'T8 Probe Staff', true, true, 'superadmin')
      returning id`;
    seededUserIds.push(staff!.id);

    const placed = await staffSetExtraOrgPlaces({
      staffUserId: staff!.id,
      orgId,
      count: 1,
      reason: "live probe: a yearly rider on a yearly bill",
    });
    // A yearly raise is invoiced and charged at the click.
    expect(placed).toMatchObject({ subscriptionId: walletId, extraOrgs: 1, charged: true, timing: "now" });

    const live = await stripe.subscriptions.retrieve(sub.id);
    expect(live.items.data, "one plan item + one rider, never a second subscription").toHaveLength(2);
    const plan = live.items.data.find((i) => i.price.id === annual!.id)!;
    const riding = live.items.data.find((i) => i.id !== plan.id)!;
    // ==== PREMISE 3, observed ====
    expect(plan.price.recurring?.interval).toBe("year");
    expect(riding.price.recurring?.interval, "the rider bills on the plan's cycle").toBe("year");
    expect(riding.price.lookup_key).toBe(orgAddonForPlan("pro", "year")!.lookupKey);
    expect(riding.quantity).toBe(1);
    // …and renews with the plan, not on a cycle of its own.
    expect(riding.current_period_end, "the rider renews on the plan's date").toBe(plan.current_period_end);

    // The webhook writer lifts the cap by the place, whatever the cadence.
    const [{ int_value: base }] = await sql<{ int_value: number | null }[]>`
      select int_value from plan_entitlements
       where plan_key = 'pro' and feature_key = ${ORG_ADDON_FEATURE_KEY}`;
    await syncOrgAddonsForSubscription(live, walletId);
    expect(await getLimit(orgId, ORG_ADDON_FEATURE_KEY)).toBe((base ?? 0) + 1);
  }, 90_000);
});
