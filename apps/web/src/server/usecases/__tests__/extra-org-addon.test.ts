// v17 gap #293: the extra-organisation recurring add-on ($9/mo Pro -> +1
// orgs.max_owned per unit, GROUP-WIDE). The webhook
// (syncOrgAddonsForSubscription) is the SINGLE writer of the org_addons row;
// these tests drive it against real Postgres and assert on the resolver
// (getLimit / groupOrgLimit), mirroring extra-seat-addon.test.ts.
//
// The other half was the PURCHASE usecase (setExtraOrgs), which
// mutated Stripe ONLY, plus a >= 25 total-allowance staff alert. Extra
// organisation places are now STAFF-ONLY: the
// customer's purchase is gone, and every test that drove it now drives the one
// path left, `staffSetExtraOrgPlaces` (through `setPlaces` below), which runs
// the same core (`applyExtraOrgPlaces`). The allowance alert went with the
// purchase (its one producer); its outbox kind leaves the CHECK by migration.
//
// Entitlements v18 (V393) deleted the `pro_plus` plan from both `plans` and
// `plan_entitlements` — `PlanKey` is now community|pro|enterprise, and
// `enterprise` has no entry in stripe-plans.json and no Stripe price (staff
// comp only, never self-serve). `pro` is therefore the ONLY priced org-addon
// tier left. Tests that used to drive a REAL tier change (Pro <-> Pro Plus)
// now simulate "a rider stranded on a price that is not the plan's current
// one" with a SYNTHETIC stale price id on a `pro` group instead — see
// STALE_PRICE_ID below. That is not a coverage downgrade:
// `convergeOrgAddonPrices` compares `item.price.id` against the resolved
// target price id, never the tier that produced the old id, so a synthetic
// stale id exercises the identical branch a genuine cross-tier mismatch did.
//
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import type { EmailContent, ExtraOrgRepriceFailedAlertEmail, UnrecordedRaiseAlertEmail } from "@/lib/email";
import type { ExtraOrgPlacesChangedArgs } from "@/lib/email-templates";

// getLimit reads through resolve()'s entitlement cache; disable it so a
// just-written add-on row is seen on the very next read (same mock as
// extra-seat-addon.test.ts).
vi.mock("@/lib/cache", () => ({
  cacheEnabled: () => false,
  cacheGet: async () => null,
  cacheSet: async () => {},
  cacheDelPattern: async () => {},
  incrWindow: async () => ({ count: 1, ttlMs: 60_000 }),
}));

// Spy on Stripe to assert exactly which mutation fired, and spy on the staff alerts' builders (call-through:
// the outbox queues what they render) so what each alert says is observable.
const {
  retrieveSpy,
  subUpdateSpy,
  itemCreateSpy,
  itemUpdateSpy,
  itemDelSpy,
  pricesListSpy,
  itemRetrieveSpy,
  repriceAlertSpy,
  realBuilders,
  placesEmailSpy,
  raiseAlertSpy,
  invoiceItemsListSpy,
} = vi.hoisted(() => ({
  retrieveSpy: vi.fn(),
  itemCreateSpy: vi.fn(),
  itemUpdateSpy: vi.fn(),
  itemDelSpy: vi.fn(),
  // Task 4b: converge re-reads the ITEM live before mutating it, so the
  // quantity it writes back can never come from a stale event snapshot.
  itemRetrieveSpy: vi.fn(),
  // The re-price alert's BUILDER (it renders; the outbox queues), a spy that
  // calls through: the mock factory below sets its implementation to the real
  // builder, and the convergence describe restores it before every test.
  repriceAlertSpy: vi.fn<(opts: ExtraOrgRepriceFailedAlertEmail) => EmailContent>(),
  realBuilders: {} as {
    reprice?: (opts: ExtraOrgRepriceFailedAlertEmail) => EmailContent;
  },
  // Typed with the resolver's args so a test can answer PER LOOKUP KEY (Task
  // 4b's `describe` block resolves every lookup key to its own live price id,
  // via its local `livePriceFor`); the default implementation ignores them.
  pricesListSpy: vi.fn<
    (args: { lookup_keys: string[]; limit?: number }) => Promise<{ data: { id: string }[] }>
  >(async () => ({ data: [{ id: "price_org_addon" }] })),
  // The plan item's quantity sync (`subscriptions.update`), which a staff change of the places runs when organisations move onto or
  // off paid places. statefulStripe answers it.
  subUpdateSpy: vi.fn(),
  // The payer's notice of a staff change and the staff alert for a raise that did not commit: call-through spies, so a test reads what
  // each was asked to say (the invoice's total, both items of a combined raise) and what it rendered.
  placesEmailSpy: vi.fn<(args: Omit<ExtraOrgPlacesChangedArgs, "locale">, locale: string) => Promise<EmailContent>>(),
  raiseAlertSpy: vi.fn<(opts: UnrecordedRaiseAlertEmail) => EmailContent>(),
  // The customer's pending invoice items (`invoiceItems.list`), read around a monthly raise over the cap to tell what its one update left
  // for the next invoice. statefulStripe answers it from the lines it booked; an unanswered one lists nothing.
  invoiceItemsListSpy: vi.fn<(params: { customer: string; pending?: boolean }) => AsyncIterable<{ id: string; amount: number }>>(
    () => ({ async *[Symbol.asyncIterator]() {} }),
  ),
}));
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({
    subscriptions: { retrieve: retrieveSpy, update: subUpdateSpy },
    subscriptionItems: {
      create: itemCreateSpy,
      update: itemUpdateSpy,
      del: itemDelSpy,
      retrieve: itemRetrieveSpy,
    },
    prices: { list: pricesListSpy },
    invoiceItems: { list: invoiceItemsListSpy },
  }),
}));
// Partial mock: billing-events/ imports a dozen other builders from this
// module, so only the ones under test are replaced. The re-price alert is
// queued on the email outbox (phase 3 wave 5, kind
// `staff_extra_org_reprice_failed`, once per rider per UTC day), so its builder
// is a call-through spy and the tests read its rows; Sentry's issue
// capture is observed (call-through) so a test can tell a drop apart.
vi.mock("@/lib/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email")>();
  realBuilders.reprice = actual.extraOrgRepriceFailedAlertEmail;
  repriceAlertSpy.mockImplementation(actual.extraOrgRepriceFailedAlertEmail);
  placesEmailSpy.mockImplementation(actual.extraOrgPlacesChangedEmail as never);
  raiseAlertSpy.mockImplementation(actual.unrecordedRaiseAlertEmail);
  return {
    ...actual,
    extraOrgRepriceFailedAlertEmail: repriceAlertSpy,
    extraOrgPlacesChangedEmail: placesEmailSpy,
    unrecordedRaiseAlertEmail: raiseAlertSpy,
  };
});
vi.mock("@/lib/sentry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sentry")>();
  return { ...actual, captureError: vi.fn(actual.captureError) };
});

import { sql } from "@/lib/db";
import { createOrgForUser } from "@/lib/auth";
import { walletIdFor } from "@/lib/credits";
import { getLimit, invalidateOrgEntitlements } from "@/lib/entitlements";
import { capacityBasis, groupOrgLimit, ridersInUse } from "@/lib/billing-group";
import { HttpError } from "@/lib/errors";
import { log } from "@/server/logger";
import { captureError } from "@/lib/sentry";
import { staffAlertDrops, staffRows } from "./_money-fixtures";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { ORG_ADDON_FEATURE_KEY, ORG_ADDONS } from "@/lib/org-addons";
import {
  convergeOrgAddonPrices,
  maybeAlertOrgRepriceFailed,
  processStripeEvent,
  runEvent,
  syncOrgAddonsForSubscription,
  syncSeatAddonsForSubscription,
} from "../billing-events";
import { detachOrgFromGroup, syncGroupQuantity } from "../billing-groups";
import {
  MAX_EXTRA_ORGS,
  placesPaidThisPeriod,
  staffSetExtraOrgPlaces,
} from "../extra-orgs";
import stripePlansSeed from "@/config/stripe-plans.json";
import { adjustmentsForOrg } from "../admin-adjustments-log";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);

// pino's log.{warn,error} take (fields, message) — a bare String() on the
// fields object gives "[object Object]" and loses every id it carries.
// JSON-serialise objects, leave strings as-is, and search across all args
// (not just c[0]) since the identifier under test may be in either position.
const stringifyLogArg = (arg: unknown): string =>
  typeof arg === "string" ? arg : JSON.stringify(arg);
const logCallIncludes = (call: unknown[], needle: string): boolean =>
  call.some((arg) => stringifyLogArg(arg).includes(needle));

async function makeUser(): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`org-addon-${uniq()}@test.local`}, 'Org Addon Owner', true) returning id`;
  return row!.id;
}

async function makeGroupOrg(
  planKey: "pro",
): Promise<{ orgId: string; walletId: string }> {
  const org = await createOrgForUser(await makeUser(), `Org Addon ${planKey} ${uniq()}`);
  await setOrgPlan(org.id, planKey);
  const walletId = await walletIdFor(org.id);
  return { orgId: org.id, walletId };
}

/** A group that looks BILLED: a live Stripe subscription id on the group row,
 *  and remembered as the group `setPlaces` changes. */
async function makeBilledGroupOrg(
  planKey: "pro",
): Promise<{ orgId: string; walletId: string; stripeSubId: string }> {
  const { orgId, walletId } = await makeGroupOrg(planKey);
  const stripeSubId = `sub_stripe_${uniq()}`;
  await sql`
    update subscriptions set stripe_subscription_id = ${stripeSubId} where id = ${walletId}`;
  billedOrgId = orgId;
  return { orgId, walletId, stripeSubId };
}

/** The organisation `setPlaces` changes: the group `makeBilledGroupOrg` billed last (what the payer gate's stub used to hand the
 *  removed self-serve purchase). */
let billedOrgId: string | undefined;
let placesStaffId: string | undefined;

/** A staff change of the places on the last billed group: `staffSetExtraOrgPlaces`, the one path that changes them now that
 *  they are staff-only. Everything the shared core (`applyExtraOrgPlaces`) does — the read, the
 *  floor, the reconcile, the rider SKU — is driven through it. */
async function setPlaces(count: number) {
  if (!billedOrgId) throw new Error("setPlaces needs a billed group first (makeBilledGroupOrg)");
  placesStaffId ??= await makeUser();
  return staffSetExtraOrgPlaces({ staffUserId: placesStaffId, orgId: billedOrgId, count, reason: REASON });
}

/** The usage floor a reduction may not go below, as the staff path computes it (`ridersInUse` on the group's capacity basis). */
async function inUse(walletId: string, planKey: string, purchased: number): Promise<number> {
  return ridersInUse(await capacityBasis(walletId, planKey, ORG_ADDON_FEATURE_KEY), purchased);
}

/** Pad a billing group out to a given size. Bare rows on purpose: the usage
 *  floor counts ORGANISATIONS IN THE GROUP, so what matters is the row and its
 *  `subscription_id`, not who owns it. (An org with no owner member also
 *  cannot be detached, which is what makes the detach test below pick a real
 *  owned org instead.) */
async function addFillerOrgs(walletId: string, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    await sql`
      insert into organizations (name, slug, subscription_id)
      values (${`Filler ${uniq()}`}, ${`filler-${uniq()}-${i}`}, ${walletId})`;
  }
}

/** An org-addon subscription item as the webhook sees it: the recurring SKU
 *  (matched by lookup_key), no target_org_id — group-wide by definition. */
function orgAddonItem(
  id: string,
  lookupKey: string,
  quantity: number,
  metadata: Record<string, string> = {},
): Stripe.SubscriptionItem {
  return {
    id,
    quantity,
    price: { id: `price_${id}`, lookup_key: lookupKey },
    metadata,
  } as unknown as Stripe.SubscriptionItem;
}

/** A SEAT item — a different add-on family riding the SAME subscription. */
function seatItem(id: string, targetOrgId: string, quantity: number): Stripe.SubscriptionItem {
  return {
    id,
    quantity,
    price: { id: `price_${id}`, lookup_key: "seazn_seat_monthly" },
    metadata: { target_org_id: targetOrgId, feature_key: "members.max" },
  } as unknown as Stripe.SubscriptionItem;
}

function subWith(items: Stripe.SubscriptionItem[]): Stripe.Subscription {
  return { id: `sub_${uniq()}`, items: { data: items } } as unknown as Stripe.Subscription;
}

/** Billing periods, as Stripe stamps them on an item (`current_period_start`, unix seconds) and on an invoice line (`period.start`):
 *  the one every fixture is in unless a test turns it over, the next one, and one a cadence switch or a new checkout starts. */
const PERIOD_1 = 1_798_761_600; // 2027-01-01T00:00:00Z
const PERIOD_2 = 1_801_440_000; // 2027-02-01T00:00:00Z
const PERIOD_SWITCH = 1_799_971_200; // 2027-01-15T00:00:00Z

/** The PLAN item every live subscription carries, on a cadence. Its
 *  `price.recurring` is what picks the rider SKU (the
 *  rider bills on the plan's cycle), and Stripe always sends it. */
function planItemOn(interval: "month" | "year" = "month", periodStart: number | null = PERIOD_1): Stripe.SubscriptionItem {
  return {
    id: "si_plan",
    quantity: 1,
    ...(periodStart === null ? {} : { current_period_start: periodStart }),
    price: {
      id: `price_plan_${interval}`,
      lookup_key: interval === "year" ? "seazn_plan_annual" : "seazn_plan_monthly",
      recurring: { interval, interval_count: 1 },
    },
  } as unknown as Stripe.SubscriptionItem;
}

/** A live subscription as `subscriptions.retrieve` returns it to a change of places:
 *  the plan item on `interval`, then `items` (riders, seats). */
function liveSub(id: string, items: unknown[], interval: "month" | "year" = "month") {
  return { id, items: { data: [planItemOn(interval), ...items] } };
}

/** Stripe's write endpoints answer as Stripe does — the created item's id, the updated item, a deletion — and every queued one-off
 *  answer an earlier test left unconsumed is dropped. The payer's purchase read nothing back, so these suites ran on bare `vi.fn()`s;
 *  the staff path records the item it created, so a bare `undefined` would fail its commit. */
function answerWrites(): void {
  for (const spy of [retrieveSpy, subUpdateSpy, itemCreateSpy, itemUpdateSpy, itemDelSpy]) spy.mockReset();
  itemCreateSpy.mockImplementation(async () => ({ id: `si_created_${uniq()}` }));
  itemUpdateSpy.mockImplementation(async (id: string, p: Record<string, unknown>) => ({ id, ...p }));
  itemDelSpy.mockImplementation(async (id: string) => ({ id, deleted: true }));
}

/** The (item, params) of every call to a Stripe write, without the request options (idempotency key) the staff path adds. */
const argsOf = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((c) => [c[0], c[1]]);

let proBase: number;
/** What the resolver DEGRADES to — dunning, an incomplete first payment and a
 *  suspended org all read this plan. The floor must never. */
let communityBase: number;
/** The MONTHLY Pro rider — the SKU a monthly bill (every fixture below that
 *  does not name a cadence) is billed on. Picked by its key, not by being
 *  the first `pro` entry: the catalog holds a yearly one too. */
const proEntry = ORG_ADDONS.find((e) => e.lookupKey === "seazn_extra_org_pro_monthly")!;

/**
 * A price id that carries a REAL, recognised org-addon `lookup_key`
 * (`proEntry.lookupKey`, the only priced tier left after entitlements v18
 * deleted `pro_plus`) but is deliberately NOT the id
 * `resolveOrgAddonPriceId("pro")` currently resolves to — i.e. a rider
 * stranded on a superseded rate. `convergeOrgAddonPrices` and its callers
 * compare `item.price.id` against the resolved target id, never the tier
 * that produced the old id (see `billing-events/` folder's
 * `item.price?.id === expectedPriceId` check), so this literal exercises the
 * identical "needs re-pricing" branch a genuine Pro <-> Pro Plus mismatch
 * used to. Never resolved by `pricesListSpy` — only ever compared against by
 * id — so any string that differs from `livePriceFor(proEntry.lookupKey)`
 * works.
 */
const STALE_PRICE_ID = "price_stale_superseded_rate";

/**
 * A rider item that is recognised as an org-addon (`isOrgAddonItem`) purely
 * through its METADATA stamp, not its `lookup_key` — the same shape
 * `transfer_lookup_key` leaves behind (see the "stamps an item that T2 still
 * recognises" test below). Used where the mismatch has to be invisible to a
 * LOOKUP-KEY comparison specifically: the change of places' `survivor` search
 * (`extra-orgs.ts`) matches on `item.price?.lookup_key === addon.lookupKey`,
 * not on price id, so a stale item with a real (matching) lookup_key would
 * be found as the survivor and merely quantity-updated — never replaced.
 * With only one priced tier left there is no second real lookup_key to
 * mismatch against, so a null lookup_key plus the metadata fallback is what
 * stands in for "this item predates the plan's current price" everywhere a
 * test needs a change of places to delete-and-recreate rather than update.
 */
function staleOrgAddonItem(
  id: string,
  quantity: number,
  priceId: string = STALE_PRICE_ID,
): { id: string; quantity: number; price: { id: string; lookup_key: null }; metadata: Record<string, string> } {
  return {
    id,
    quantity,
    price: { id: priceId, lookup_key: null },
    metadata: { feature_key: "orgs.max_owned" },
  };
}

beforeAll(async () => {
  if (!HAS_DB) return;
  // Plan bases are READ, never hard-coded (V314 seeded pro 5; V393 dropped
  // pro_plus from the catalog entirely).
  const rows = await sql<{ plan_key: string; int_value: number | null }[]>`
    select plan_key, int_value from plan_entitlements
     where feature_key = 'orgs.max_owned' and plan_key in ('pro', 'community')`;
  proBase = rows.find((r) => r.plan_key === "pro")?.int_value ?? 0;
  communityBase = rows.find((r) => r.plan_key === "community")?.int_value ?? 0;
});

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("extra-org add-on — webhook sync -> resolver", () => {
  it("a pro org-addon item (qty=1) lifts orgs.max_owned by 1, group-wide", async () => {
    const { orgId, walletId } = await makeGroupOrg("pro");
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase);
    expect(await groupOrgLimit(walletId)).toBe(proBase);

    await syncOrgAddonsForSubscription(
      subWith([orgAddonItem(`si_${uniq()}`, proEntry.lookupKey, 1)]),
      walletId,
    );

    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 1);
    expect(await groupOrgLimit(walletId)).toBe(proBase + 1);

    // Group-wide by construction: target_org_id is NEVER set on an org-addon row.
    const [row] = await sql<{ target_org_id: string | null; feature_key: string }[]>`
      select target_org_id, feature_key from org_addons where wallet_id = ${walletId}`;
    expect(row?.target_org_id).toBeNull();
    expect(row?.feature_key).toBe("orgs.max_owned");
  });

  it("removal freezes the row (freeze-not-delete) and the cap drops back", async () => {
    const { orgId, walletId } = await makeGroupOrg("pro");
    const itemId = `si_${uniq()}`;
    await syncOrgAddonsForSubscription(
      subWith([orgAddonItem(itemId, proEntry.lookupKey, 1)]),
      walletId,
    );
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 1);

    await syncOrgAddonsForSubscription(subWith([]), walletId);
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase);

    const [row] = await sql<{ status: string; qty: number }[]>`
      select status, qty from org_addons where stripe_item_id = ${itemId}`;
    expect(row?.status).toBe("canceled");
    // Freeze-not-delete keeps the history: the row is still there, qty intact.
    expect(row?.qty).toBe(1);
  });

  it("a quantity-0 item is a removal in disguise, never a qty=0 row (V324 CHECK)", async () => {
    const { orgId, walletId } = await makeGroupOrg("pro");
    const itemId = `si_${uniq()}`;
    await syncOrgAddonsForSubscription(
      subWith([orgAddonItem(itemId, proEntry.lookupKey, 1)]),
      walletId,
    );

    await syncOrgAddonsForSubscription(
      subWith([orgAddonItem(itemId, proEntry.lookupKey, 0)]),
      walletId,
    );

    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase);
    const [row] = await sql<{ status: string; qty: number }[]>`
      select status, qty from org_addons where stripe_item_id = ${itemId}`;
    expect(row?.status).toBe("canceled");
    expect(row?.qty).toBe(1);
  });

  it("re-processing the SAME event is idempotent — one row, qty unchanged", async () => {
    const { orgId, walletId } = await makeGroupOrg("pro");
    const sub = subWith([orgAddonItem(`si_${uniq()}`, proEntry.lookupKey, 3)]);

    await syncOrgAddonsForSubscription(sub, walletId);
    await syncOrgAddonsForSubscription(sub, walletId);

    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 3);
    const [row] = await sql<{ n: number }[]>`
      select count(*)::int as n from org_addons where wallet_id = ${walletId}`;
    expect(row?.n).toBe(1);
  });

  it("a quantity CHANGE updates the same row rather than adding a second", async () => {
    const { orgId, walletId } = await makeGroupOrg("pro");
    const itemId = `si_${uniq()}`;

    await syncOrgAddonsForSubscription(
      subWith([orgAddonItem(itemId, proEntry.lookupKey, 1)]),
      walletId,
    );
    await syncOrgAddonsForSubscription(
      subWith([orgAddonItem(itemId, proEntry.lookupKey, 4)]),
      walletId,
    );

    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 4);
    const [row] = await sql<{ n: number }[]>`
      select count(*)::int as n from org_addons where wallet_id = ${walletId}`;
    expect(row?.n).toBe(1);
  });

  it("is GROUP-WIDE: a second org sharing the wallet also sees the raised cap", async () => {
    const { orgId, walletId } = await makeGroupOrg("pro");
    const org2 = await createOrgForUser(await makeUser(), `Org Addon Sibling ${uniq()}`);
    await sql`update organizations set subscription_id = ${walletId} where id = ${org2.id}`;

    await syncOrgAddonsForSubscription(
      subWith([orgAddonItem(`si_${uniq()}`, proEntry.lookupKey, 1)]),
      walletId,
    );

    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 1);
    expect(await getLimit(org2.id, "orgs.max_owned")).toBe(proBase + 1);
  });

  it("pins feature_key to orgs.max_owned even when item metadata says otherwise", async () => {
    const { orgId, walletId } = await makeGroupOrg("pro");
    const itemId = `si_${uniq()}`;
    // An org-addon SKU (matched by lookup_key) whose metadata names a DIFFERENT
    // cap. It lifts orgs.max_owned BY DEFINITION, so the rogue key must be
    // ignored — otherwise the row lands on a cap the orgs.max_owned-scoped
    // reconcile never cancels: a stuck lift.
    await syncOrgAddonsForSubscription(
      subWith([orgAddonItem(itemId, proEntry.lookupKey, 1, { feature_key: "members.max" })]),
      walletId,
    );

    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 1);
    const [row] = await sql<{ feature_key: string }[]>`
      select feature_key from org_addons where stripe_item_id = ${itemId}`;
    expect(row?.feature_key).toBe("orgs.max_owned");

    // …and a later removal still cancels it — proves it is not a stuck lift.
    await syncOrgAddonsForSubscription(subWith([]), walletId);
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase);
  });
});

describe.skipIf(!HAS_DB)("extra-org add-on — never sweeps another add-on family", () => {
  // Still correct after #330, which is a different path: the CHURN cancel
  // (handleSubscriptionDeleted) now takes both families down together, but this
  // RECONCILE sweep stays scoped to orgs.max_owned — a subscription that no
  // longer reports an org item says nothing about its seat items, which
  // syncSeatAddonsForSubscription reconciles on its own.
  it("removing every org add-on leaves the SEAT rows on the same wallet untouched", async () => {
    const { orgId, walletId } = await makeGroupOrg("pro");
    const membersBase = (await getLimit(orgId, "members.max"))!;
    const seatItemId = `si_seat_${uniq()}`;
    const orgItemId = `si_org_${uniq()}`;

    // Both families ride the SAME subscription, as they do in production.
    const both = subWith([
      seatItem(seatItemId, orgId, 2),
      orgAddonItem(orgItemId, proEntry.lookupKey, 1),
    ]);
    await syncSeatAddonsForSubscription(both, walletId);
    await syncOrgAddonsForSubscription(both, walletId);
    expect(await getLimit(orgId, "members.max")).toBe(membersBase + 2);
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 1);

    // The org add-on is dropped; the seat item stays on the subscription.
    const seatOnly = subWith([seatItem(seatItemId, orgId, 2)]);
    await syncSeatAddonsForSubscription(seatOnly, walletId);
    await syncOrgAddonsForSubscription(seatOnly, walletId);

    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase);
    expect(await getLimit(orgId, "members.max")).toBe(membersBase + 2);
    const [seat] = await sql<{ status: string }[]>`
      select status from org_addons where stripe_item_id = ${seatItemId}`;
    expect(seat?.status).toBe("active");
  });

  it("an ADMIN-granted org row (null stripe_item_id) survives the reconcile", async () => {
    const { orgId, walletId } = await makeGroupOrg("pro");
    // SPEC-3: staff can comp extra orgs. status='granted', stripe_item_id NULL.
    await sql`
      insert into org_addons (wallet_id, target_org_id, feature_key, delta_each, qty, status)
      values (${walletId}, null, 'orgs.max_owned', 1, 2, 'granted')`;
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 2);

    // A purchase, then its removal: the Stripe row freezes, the grant does not.
    const itemId = `si_${uniq()}`;
    await syncOrgAddonsForSubscription(
      subWith([orgAddonItem(itemId, proEntry.lookupKey, 1)]),
      walletId,
    );
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 3);

    await syncOrgAddonsForSubscription(subWith([]), walletId);
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 2);
    const rows = await sql<{ status: string }[]>`
      select status from org_addons
       where wallet_id = ${walletId} and stripe_item_id is null`;
    expect(rows.map((r) => r.status)).toEqual(["granted"]);
  });
});

// ---------------------------------------------------------------------------
// The PURCHASE usecase's core, now driven by the staff path:
// a change of places mutates STRIPE ONLY; the webhook above stays the single
// writer of org_addons.
// ---------------------------------------------------------------------------

describe.skipIf(!HAS_DB)("extra-org places — a change of places mutates Stripe only", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    answerWrites();
    vi.unstubAllEnvs();
  });

  // The refusals before Stripe (422 a count out of range, 404 no such org, 409 a group with no live subscription or no rider) are
  // the staff path's own and are pinned in its describe below ("refuses before Stripe").
  it("creates a subscription item on the PLAN-SPECIFIC price, group-wide metadata only", async () => {
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    retrieveSpy.mockResolvedValueOnce(liveSub(stripeSubId, []));

    const result = await setPlaces(2);

    expect(result).toMatchObject({ subscriptionId: walletId, extraOrgs: 2 });
    expect(retrieveSpy).toHaveBeenCalledWith(stripeSubId);
    expect(pricesListSpy).toHaveBeenCalledWith(
      expect.objectContaining({ lookup_keys: [proEntry.lookupKey] }),
    );
    expect(itemCreateSpy).toHaveBeenCalledTimes(1);
    expect(itemCreateSpy.mock.calls[0]![0]).toMatchObject({
      subscription: stripeSubId,
      price: "price_org_addon",
      quantity: 2,
      proration_behavior: "create_prorations",
      // Group-wide: NO target_org_id (unlike a seat item).
      metadata: { feature_key: "orgs.max_owned" },
    });
  });

  it("raising an existing item prorates now; lowering waits for renewal", async () => {
    const { stripeSubId } = await makeBilledGroupOrg("pro");
    const existing = { id: "si_existing", quantity: 2, price: { lookup_key: proEntry.lookupKey } };
    retrieveSpy.mockResolvedValueOnce(liveSub(stripeSubId, [existing]));

    await setPlaces(5);
    expect(argsOf(itemUpdateSpy)).toEqual([
      ["si_existing", expect.objectContaining({ quantity: 5, proration_behavior: "create_prorations" })],
    ]);

    retrieveSpy.mockResolvedValueOnce(liveSub(stripeSubId, [existing]));
    await setPlaces(1);
    expect(argsOf(itemUpdateSpy).at(-1)).toEqual(["si_existing", { quantity: 1, proration_behavior: "none" }]);
    expect(itemCreateSpy).not.toHaveBeenCalled();
  });

  it("removal is a Stripe DELETE, proration_behavior none", async () => {
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const existing = { id: "si_existing", quantity: 3, price: { lookup_key: proEntry.lookupKey } };
    retrieveSpy.mockResolvedValueOnce(liveSub(stripeSubId, [existing]));

    const result = await setPlaces(0);

    expect(result).toMatchObject({ subscriptionId: walletId, extraOrgs: 0 });
    expect(itemDelSpy).toHaveBeenCalledWith("si_existing", { proration_behavior: "none" });
  });

  it("removing when there is no item is a no-op, not a Stripe DELETE", async () => {
    const { stripeSubId } = await makeBilledGroupOrg("pro");
    retrieveSpy.mockResolvedValueOnce(liveSub(stripeSubId, []));

    await expect(setPlaces(0)).resolves.toMatchObject({ extraOrgs: 0 });
    expect(itemDelSpy).not.toHaveBeenCalled();
  });

  // T1 review, CRITICAL. Recognition (isOrgAddonItem) normally goes through
  // price.lookup_key — but a drift replacement moves the key with Stripe's
  // `transfer_lookup_key`, so an item ALREADY riding a live subscription
  // starts reporting `price.lookup_key: null` and recognition falls entirely
  // to the metadata a change of places stamped at create time. The org-addon sweep cancels
  // every org-addon row whose item it no longer sees, so an unstamped item is
  // silently cancelled and a paying customer loses the cap.
  //
  // These two tests are deliberately end-to-end across the seam: the metadata
  // handed to the webhook is READ OFF the real create call rather than
  // hand-written, so dropping the stamp in the usecase turns the first one red
  // rather than leaving it asserting a copy of itself.
  it("stamps an item that T2 still recognises after transfer_lookup_key nulls its lookup_key", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    retrieveSpy.mockResolvedValueOnce(liveSub(stripeSubId, []));
    await setPlaces(2);

    const created = itemCreateSpy.mock.calls[0]?.[0] as {
      quantity: number;
      metadata?: Record<string, string>;
    };
    const itemId = `si_${uniq()}`;
    const asWebhookSeesIt = (lookupKey: string | null) =>
      subWith([
        {
          id: itemId,
          quantity: created.quantity,
          price: { id: "price_org_addon", lookup_key: lookupKey },
          metadata: created.metadata ?? {},
        } as unknown as Stripe.SubscriptionItem,
      ]);

    // Before the replacement: matched on lookup_key, as usual.
    await syncOrgAddonsForSubscription(asWebhookSeesIt(proEntry.lookupKey), walletId);
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 2);

    // After it: the key has moved to the replacement price, so this item's own
    // lookup_key is null and ONLY the stamp can identify it.
    await syncOrgAddonsForSubscription(asWebhookSeesIt(null), walletId);

    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 2);
    const [row] = await sql<{ status: string }[]>`
      select status from org_addons where stripe_item_id = ${itemId}`;
    expect(row?.status).toBe("active");
  });

  it("shows the hazard: an UNSTAMPED item is swept the moment its lookup_key goes null", async () => {
    const { orgId, walletId } = await makeGroupOrg("pro");
    const itemId = `si_${uniq()}`;
    const bare = (lookupKey: string | null) =>
      subWith([
        {
          id: itemId,
          quantity: 2,
          price: { id: "price_org_addon", lookup_key: lookupKey },
          metadata: {}, // what a create WITHOUT the stamp leaves behind
        } as unknown as Stripe.SubscriptionItem,
      ]);

    await syncOrgAddonsForSubscription(bare(proEntry.lookupKey), walletId);
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 2);

    await syncOrgAddonsForSubscription(bare(null), walletId);

    // The customer is still being billed for this item; the cap is gone.
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase);
    const [row] = await sql<{ status: string }[]>`
      select status from org_addons where stripe_item_id = ${itemId}`;
    expect(row?.status).toBe("canceled");
  });

  // The rider bills on the plan's cycle, so the PLAN
  // item's cadence picks the SKU. Lookup keys are the spec's.
  it("on a YEARLY bill the rider is created on the yearly SKU", async () => {
    const { stripeSubId } = await makeBilledGroupOrg("pro");
    retrieveSpy.mockResolvedValueOnce(liveSub(stripeSubId, [], "year"));
    pricesListSpy.mockImplementationOnce(async (args) => ({
      data: [{ id: `price_live_${args.lookup_keys[0]}` }],
    }));

    await setPlaces(1);

    expect(pricesListSpy).toHaveBeenCalledWith(
      expect.objectContaining({ lookup_keys: ["seazn_extra_org_pro_annual"] }),
    );
    expect(itemCreateSpy.mock.calls[0]![0]).toMatchObject({
      subscription: stripeSubId,
      price: "price_live_seazn_extra_org_pro_annual",
      quantity: 1,
    });
  });

  it("a yearly bill still holding the MONTHLY rider has it replaced by the yearly one, not resized", async () => {
    // The monthly item is NOT this bill's survivor: resizing it would keep a
    // monthly charge on a yearly bill.
    const { stripeSubId } = await makeBilledGroupOrg("pro");
    const monthly = {
      id: "si_monthly_rider",
      quantity: 1,
      price: { id: "price_live_seazn_extra_org_pro_monthly", lookup_key: "seazn_extra_org_pro_monthly" },
      metadata: { feature_key: "orgs.max_owned" },
    };
    retrieveSpy.mockResolvedValueOnce(liveSub(stripeSubId, [monthly], "year"));
    pricesListSpy.mockImplementationOnce(async (args) => ({
      data: [{ id: `price_live_${args.lookup_keys[0]}` }],
    }));

    await setPlaces(2);

    // Never resized: the monthly item is deleted, and nothing writes to it again.
    expect(argsOf(itemUpdateSpy).filter(([id]) => id === "si_monthly_rider")).toEqual([]);
    expect(itemDelSpy).toHaveBeenCalledWith("si_monthly_rider", expect.anything());
    // Its replacement is the YEARLY rider. The staff path restates the place it credited (1) on it first, so the swap's credit is
    // never turned into a free place, then raises it to the count asked for.
    expect(itemCreateSpy).toHaveBeenCalledTimes(1);
    expect(itemCreateSpy.mock.calls[0]![0]).toMatchObject({ price: "price_live_seazn_extra_org_pro_annual", quantity: 1 });
    const created = ((await itemCreateSpy.mock.results[0]!.value) as { id: string }).id;
    expect(argsOf(itemUpdateSpy)).toEqual([[created, expect.objectContaining({ quantity: 2 })]]);
  });

  it("a subscription with no plan item is refused before ANY Stripe write — its cadence is never guessed", async () => {
    const { stripeSubId } = await makeBilledGroupOrg("pro");
    retrieveSpy.mockResolvedValueOnce({ id: stripeSubId, items: { data: [] } });

    await expect(setPlaces(1)).rejects.toMatchObject({ status: 500 });
    expect(pricesListSpy).not.toHaveBeenCalled();
    expect(itemCreateSpy).not.toHaveBeenCalled();
    expect(itemUpdateSpy).not.toHaveBeenCalled();
    expect(itemDelSpy).not.toHaveBeenCalled();
  });

  it("a plan that sells the rider on one cycle only refuses a bill on the OTHER cycle (409), with nothing written", async () => {
    // Unreachable with today's seed (Pro sells both), so the catalog's yearly
    // entry is taken out for this test: a plan that HAS a rider, on a bill whose
    // cycle has none, must be refused by name — never fall through to a
    // TypeError, never priced on the other cycle's SKU.
    const yearly = ORG_ADDONS.findIndex((e) => e.planKey === "pro" && e.interval === "year");
    expect(yearly, "premise: the seed sells a yearly Pro rider").toBeGreaterThanOrEqual(0);
    const [removed] = ORG_ADDONS.splice(yearly, 1);
    try {
      const { stripeSubId } = await makeBilledGroupOrg("pro");
      retrieveSpy.mockResolvedValueOnce(liveSub(stripeSubId, [], "year"));

      await expect(setPlaces(1)).rejects.toMatchObject({ status: 409 });
      expect(pricesListSpy).not.toHaveBeenCalled();
      expect(itemCreateSpy).not.toHaveBeenCalled();
      expect(itemUpdateSpy).not.toHaveBeenCalled();
      expect(itemDelSpy).not.toHaveBeenCalled();
    } finally {
      ORG_ADDONS.splice(yearly, 0, removed!);
    }
    expect(ORG_ADDONS.some((e) => e.planKey === "pro" && e.interval === "year")).toBe(true);
  });

  it("writes NO org_addons row — the webhook is the single writer", async () => {
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    retrieveSpy.mockResolvedValueOnce(liveSub(stripeSubId, []));

    await setPlaces(3);

    const [row] = await sql<{ n: number }[]>`
      select count(*)::int as n from org_addons where wallet_id = ${walletId}`;
    expect(row?.n).toBe(0);
  });
});

// The route's auth (a payer, support staff or nobody signed in is refused 401 before any Stripe call) is pinned against the real
// route in app/api/billing/extra-orgs/__tests__/group-scope.test.ts.

// ---------------------------------------------------------------------------
// Task 3 (owner-approved addition) — the usage floor.
//
// Caps in this codebase are ADMISSION-ONLY: assertMayOwnAnotherOrg and
// assertWithinGroupCap both check `count + 1 > limit` on the way IN and are
// never re-evaluated against organisations that already exist (T2's
// investigation, report §5). So without this guard the add-on is optional
// after month one: buy it, create org #11, cancel it — the cap falls back to
// 10, org #11 keeps working for ever, the group keeps paying 11 seats and
// stops paying the $9/$19 rider. That IS the "silent reseller" case
// V314__billing_groups.sql:244-245 was written about.
//
// The fix refuses only REDUCTIONS below current usage. There is no org
// deletion anywhere in the product (no deleteOrg; /api/orgs/[id] has PATCH
// only), so detach is the ONLY exit — which is why the floor counts orgs in
// the GROUP, not orgs a user owns. Count the wrong thing and the customer pays
// for ever with no way out, so the detach-then-reduce test below drives the
// REAL detachOrgFromGroup usecase rather than describing it.
// ---------------------------------------------------------------------------

describe.skipIf(!HAS_DB)("extra-org usage floor — you cannot cancel what you are using", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    answerWrites();
    vi.unstubAllEnvs();
  });

  /** A pro group holding `total` live orgs, with `extras` purchased riders
   *  already on its Stripe subscription AND in `org_addons`. entitlements v18
   *  deleted `pro_plus` (previously used here to keep the fixture small with
   *  a base of 10); Pro's base of 5 works the same way, just with smaller
   *  numbers — `proBase + 1` is one org over the base regardless.
   *
   *  The DB row is not decoration. The floor is
   *  `totalBonus - grantedBonus` — purchased capacity, with admin comps taken
   *  out — and with no ACTIVE row on the wallet both terms are 0 whatever the
   *  status sets say. Widening the granted set to `["granted", "active"]`
   *  (which subtracts the very riders the floor measures, and reopens the
   *  silent-reseller leak this whole guard exists to close) left the suite
   *  fully green until this row existed.
   *
   *  Column for column what the webhook writes — the single writer of
   *  Stripe-paid rows (billing-events/, `ORG_ADDON_FEATURE_KEY` /
   *  `ORG_ADDON_DELTA_EACH`, `target_org_id` null, status 'active'). */
  async function groupInUse(total: number, extras: number) {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    await addFillerOrgs(walletId, total - 1);
    // V324's unique index is on `stripe_item_id` ALONE, so a literal reused
    // across tests does not collide loudly — it MOVES the previous test's row
    // onto this wallet. Unique per fixture call, and the same id in Stripe and
    // in the database, which is the pairing production maintains.
    const addonItemId = `si_addon_${uniq()}`;
    if (extras > 0) {
      await sql`
        insert into org_addons
          (wallet_id, target_org_id, target_competition_id, feature_key, delta_each, qty,
           stripe_item_id, status)
        values (${walletId}, null, null, 'orgs.max_owned', 1, ${extras},
                ${addonItemId}, 'active')`;
    }
    const addonItem = {
      id: addonItemId,
      quantity: extras,
      price: { id: "price_addon", lookup_key: proEntry.lookupKey },
    };
    // items.data[0] is the PLAN item, as it is in production — syncGroupQuantity
    // reads that one, a change of places finds the add-on by lookup_key.
    retrieveSpy.mockResolvedValue({
      id: stripeSubId,
      items: {
        data: [
          {
            id: "si_plan",
            quantity: total,
            current_period_start: PERIOD_1,
            price: {
              id: "price_plan",
              billing_scheme: "tiered",
              recurring: { interval: "month",
              interval_count: 1 },
              lookup_key: "seazn_pro_monthly",
            },
          },
          ...(extras > 0 ? [addonItem] : []),
        ],
      },
    });
    return { orgId, walletId, stripeSubId, addonItemId };
  }

  it("refuses to reduce below the organisations the group is actually using", async () => {
    // proBase + 1 live orgs: exactly one org is standing on the rider, and
    // that rider is an ACTIVE org_addons row, as it is in production.
    const { walletId } = await groupInUse(proBase + 1, 1);
    expect(await inUse(walletId, "pro", 1)).toBe(1);

    await expect(setPlaces(0)).rejects.toMatchObject({ status: 423 });

    // The add-on is untouched — the leak is that this DELETE used to go through.
    expect(itemDelSpy).not.toHaveBeenCalled();
    expect(itemUpdateSpy).not.toHaveBeenCalled();
    expect(itemCreateSpy).not.toHaveBeenCalled();
  });

  it("counts a PURCHASED rider as capacity in use, not as capacity granted", async () => {
    // The arithmetic the floor is: purchased = totalBonus - grantedBonus. The
    // sibling comp test proves a 'granted' row lowers the floor; this proves an
    // 'active' one does NOT. Without both, widening the granted status set to
    // include 'active' subtracts every purchased rider, the floor collapses to
    // 0, and "buy, create org #11, cancel, keep it for ever" is back.
    const { walletId } = await groupInUse(proBase + 1, 1);
    const [row] = await sql<{ qty: number; status: string }[]>`
      select qty, status from org_addons
       where wallet_id = ${walletId} and feature_key = 'orgs.max_owned'`;
    expect(row).toMatchObject({ qty: 1, status: "active" });
    expect(await inUse(walletId, "pro", 1)).toBe(1);
  });

  it("allows a reduction to exactly what is in use (the boundary, not one past it)", async () => {
    const { walletId, addonItemId } = await groupInUse(proBase + 1, 2);
    expect(await inUse(walletId, "pro", 2)).toBe(1);

    const result = await setPlaces(1);

    expect(result.extraOrgs).toBe(1);
    expect(argsOf(itemUpdateSpy)).toEqual([[addonItemId, { quantity: 1, proration_behavior: "none" }]]);
  });

  it("increases are never refused, however many organisations the group holds", async () => {
    const { addonItemId } = await groupInUse(proBase + 1, 1);

    await expect(setPlaces(5)).resolves.toMatchObject({ extraOrgs: 5 });
    expect(argsOf(itemUpdateSpy)).toContainEqual([
      addonItemId,
      expect.objectContaining({ quantity: 5, proration_behavior: "create_prorations" }),
    ]);
  });

  it("DETACH THEN REDUCE: the real exit works, so nobody is trapped paying for ever", async () => {
    const { walletId, stripeSubId, addonItemId } = await groupInUse(proBase, 1);
    // One extra org over the base, owned by a real user so it can be detached
    // (filler orgs have no owner member and detach refuses those on purpose).
    const leaverOwner = await makeUser();
    const leaver = await createOrgForUser(leaverOwner, `Org Addon Leaver ${uniq()}`);
    await sql`update organizations set subscription_id = ${walletId} where id = ${leaver.id}`;
    expect(await inUse(walletId, "pro", 1)).toBe(1);
    await expect(setPlaces(0)).rejects.toMatchObject({ status: 423 });

    // The documented way out — the real usecase, not a hand-written UPDATE.
    await detachOrgFromGroup({ actorUserId: leaverOwner, orgId: leaver.id, mode: "release" });

    // The group is back inside its plan's own cap, so the rider is now
    // genuinely optional and cancelling it is allowed.
    expect(await inUse(walletId, "pro", 1)).toBe(0);
    retrieveSpy.mockResolvedValue({
      id: stripeSubId,
      items: {
        data: [
          {
            id: "si_plan",
            quantity: proBase,
            price: {
              id: "price_plan",
              billing_scheme: "tiered",
              recurring: { interval: "month",
              interval_count: 1 },
              lookup_key: "seazn_pro_monthly",
            },
          },
          { id: addonItemId, quantity: 1, price: { id: "price_addon", lookup_key: proEntry.lookupKey } },
        ],
      },
    });

    await expect(setPlaces(0)).resolves.toMatchObject({ extraOrgs: 0 });
    expect(itemDelSpy).toHaveBeenCalledWith(addonItemId, { proration_behavior: "none" });
  });

  it("an ADMIN-COMPED rider is not counted as usage — a comped group is never forced to buy", async () => {
    // proBase + 1 orgs, ONE purchased rider and one staff comp. The purchased
    // rider matters: with none, the clamp would answer 0 whatever the comp
    // arithmetic did, and this test would prove nothing.
    const { walletId, addonItemId } = await groupInUse(proBase + 1, 1);
    // SPEC-3 staff comp: status='granted', no stripe_item_id. It is what is
    // holding the extra org up, so it must lower the floor, or this group is
    // told to buy a rider for capacity it was given.
    await sql`
      insert into org_addons (wallet_id, target_org_id, feature_key, delta_each, qty, status)
      values (${walletId}, null, 'orgs.max_owned', 1, 1, 'granted')`;

    // Without the comp this is 1; the comp is the only reason it is 0.
    expect(await inUse(walletId, "pro", 1)).toBe(0);
    await expect(setPlaces(0)).resolves.toMatchObject({ extraOrgs: 0 });
    expect(itemDelSpy).toHaveBeenCalledWith(addonItemId, { proration_behavior: "none" });
  });

  it("never traps a group whose plan has no orgs.max_owned row at all", async () => {
    // Unknown base => no floor. Refusing on the basis of a cap we cannot read
    // would be the one unrecoverable outcome, so this fails OPEN.
    const { walletId } = await groupInUse(proBase + 1, 1);
    expect(await inUse(walletId, `no_such_plan_${uniq()}`, 1)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Review findings A and B — the two ways the "one item, right price"
// assumption breaks in production.
// ---------------------------------------------------------------------------

describe.skipIf(!HAS_DB)("extra-org item reconciliation — tier changes and duplicates", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    answerWrites();
    vi.unstubAllEnvs();
  });

  const planItem = {
    id: "si_plan",
    quantity: 1,
    current_period_start: PERIOD_1,
    price: {
      id: "price_plan",
      billing_scheme: "tiered",
      recurring: { interval: "month",
      interval_count: 1 },
      lookup_key: "seazn_plan_monthly",
    },
  };
  const addonItem = (id: string, lookupKey: string, quantity: number) => ({
    id,
    quantity,
    price: { id: `price_${id}`, lookup_key: lookupKey },
  });

  // FINDING A, as it stood with two priced tiers: isOrgAddonItem matches ANY
  // tier's lookup key, so an item bought at the OLD rate was still "an org
  // add-on" after a tier change and would otherwise be reused at the stale
  // price for ever — the "Pro + extras undercuts Pro Plus" arbitrage the two
  // rates existed to close.
  //
  // Entitlements v18 deleted `pro_plus`, so there is no second real tier left
  // to drive a genuine cross-tier mismatch with (see STALE_PRICE_ID's doc
  // comment). the change of places' `survivor` search matches on
  // `item.price?.lookup_key === addon.lookupKey` (extra-orgs.ts), not on
  // price id, so the stand-in has to be `staleOrgAddonItem` — a real
  // recognised org-addon (via its metadata stamp) whose `lookup_key` is null,
  // the same shape `transfer_lookup_key` drift leaves behind — rather than
  // `STALE_PRICE_ID` alone. Originally two tests (Pro -> Pro Plus and the
  // mirror Pro Plus -> Pro); collapsed to one, since the code takes the
  // identical delete+recreate branch either way and a second copy with only
  // the (now nonexistent) tier names swapped proved nothing further.
  it("re-prices an item stranded on a superseded rate: it is replaced, not reused", async () => {
    const { stripeSubId } = await makeBilledGroupOrg("pro");
    retrieveSpy.mockResolvedValue({
      id: stripeSubId,
      items: { data: [planItem, staleOrgAddonItem("si_old_rate", 2)] },
    });

    await setPlaces(3);

    expect(itemDelSpy).toHaveBeenCalledWith("si_old_rate", {
      proration_behavior: "create_prorations",
    });
    expect(pricesListSpy).toHaveBeenCalledWith(
      expect.objectContaining({ lookup_keys: [proEntry.lookupKey] }),
    );
    // Replaced: the 2 places the swap credited are restated on a NEW item at the current price (never turned into free places),
    // which is then raised to 3.
    expect(itemCreateSpy).toHaveBeenCalledTimes(1);
    expect(itemCreateSpy.mock.calls[0]![0]).toMatchObject({ price: "price_org_addon", quantity: 2 });
    const created = ((await itemCreateSpy.mock.results[0]!.value) as { id: string }).id;
    expect(argsOf(itemUpdateSpy)).toEqual([[created, expect.objectContaining({ quantity: 3 })]]);
    // The bug was that the stale item was resized instead, keeping the old rate for ever.
    expect(argsOf(itemUpdateSpy).filter(([id]) => id === "si_old_rate")).toEqual([]);
  });

  it("leaves a correctly-priced item alone — re-pricing must not churn the normal case", async () => {
    const { stripeSubId } = await makeBilledGroupOrg("pro");
    retrieveSpy.mockResolvedValue({
      id: stripeSubId,
      items: { data: [planItem, addonItem("si_ok", proEntry.lookupKey, 1)] },
    });

    await setPlaces(2);

    expect(argsOf(itemUpdateSpy)).toEqual([
      ["si_ok", expect.objectContaining({ quantity: 2, proration_behavior: "create_prorations" })],
    ]);
    expect(itemDelSpy).not.toHaveBeenCalled();
    expect(itemCreateSpy).not.toHaveBeenCalled();
  });

  // FINDING B. Two concurrent calls both see an empty item list and both
  // create. A `find` then sees only the first.
  it("cancelling removes EVERY duplicate — none is left billing invisibly", async () => {
    const { stripeSubId } = await makeBilledGroupOrg("pro");
    retrieveSpy.mockResolvedValue({
      id: stripeSubId,
      items: {
        data: [
          planItem,
          addonItem("si_dup_a", proEntry.lookupKey, 1),
          addonItem("si_dup_b", proEntry.lookupKey, 1),
        ],
      },
    });

    await expect(setPlaces(0)).resolves.toMatchObject({ extraOrgs: 0 });

    expect(itemDelSpy).toHaveBeenCalledWith("si_dup_a", { proration_behavior: "none" });
    expect(itemDelSpy).toHaveBeenCalledWith("si_dup_b", { proration_behavior: "none" });
    expect(itemDelSpy).toHaveBeenCalledTimes(2);
  });

  it("consolidates duplicates onto one item rather than stranding the second", async () => {
    const { stripeSubId } = await makeBilledGroupOrg("pro");
    retrieveSpy.mockResolvedValue({
      id: stripeSubId,
      items: {
        data: [
          planItem,
          addonItem("si_dup_a", proEntry.lookupKey, 2),
          addonItem("si_dup_b", proEntry.lookupKey, 3),
        ],
      },
    });

    await setPlaces(4);

    expect(itemDelSpy).toHaveBeenCalledWith("si_dup_b", {
      proration_behavior: "create_prorations",
    });
    // 5 were billed, 4 are wanted. The swap credited the deleted duplicate's 3, so the staff path first restates the 5 billed on
    // the survivor (prorated, so the credit is never turned into free places), then lowers it to 4 with no mid-cycle charge.
    expect(argsOf(itemUpdateSpy)).toEqual([
      ["si_dup_a", expect.objectContaining({ quantity: 5, proration_behavior: "create_prorations" })],
      ["si_dup_a", { quantity: 4, proration_behavior: "none" }],
    ]);
    expect(itemCreateSpy).not.toHaveBeenCalled();
  });

});

// Review finding C (400 means org state, never a malformed body) and re-review RF3 (junk input answers 422, never 500) are pinned
// against the real, staff-only route in app/api/billing/extra-orgs/__tests__/group-scope.test.ts.

// ---------------------------------------------------------------------------
// Re-review RF1 — a staff override REPLACES the plan base (resolve() returns
// `int_value: ov.int_value`, not a coalesce), and groupOrgLimit resolves the
// group cap through a representative member org. So an override IS the
// group's effective base, and reading plan_entitlements instead turns the
// cancel guard from a leak-stopper into a TRAP — aimed squarely at the >= 25
// population the alert exists to court, where an override is the natural
// staff remedy.
// ---------------------------------------------------------------------------

describe.skipIf(!HAS_DB)("extra-org usage floor — a staff override is the base", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    answerWrites();
    vi.unstubAllEnvs();
  });

  it("counts an override as capacity, so a comped group can cancel riders it does not need", async () => {
    // A Pro group (plan base 5) grown to 20 organisations on a staff override
    // of 50 — the exact enterprise shape #293's >= 25 alert is meant to create.
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    await addFillerOrgs(walletId, 19);
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, int_value)
      values (${orgId}, 'orgs.max_owned', 50)`;

    // 50 covers all 20 organisations, so NOTHING is standing on a rider.
    // Against plan_entitlements this read 20 - 5 = 15 and refused.
    expect(await inUse(walletId, "pro", 3)).toBe(0);

    retrieveSpy.mockResolvedValue({
      id: stripeSubId,
      items: {
        data: [
          { id: "si_plan", quantity: 20, price: { id: "price_plan", billing_scheme: "tiered", recurring: { interval: "month", interval_count: 1 } } },
          { id: "si_addon", quantity: 3, price: { id: "price_addon", lookup_key: proEntry.lookupKey } },
        ],
      },
    });

    await expect(setPlaces(0)).resolves.toMatchObject({ extraOrgs: 0 });
    expect(itemDelSpy).toHaveBeenCalledWith("si_addon", { proration_behavior: "none" });
  });

  it("still holds the floor when the override is SMALLER than the organisations in use", async () => {
    // An override of 6 on a group of 8: two organisations are genuinely
    // standing on purchased riders, so the guard must still bite. Proves the
    // fix READS the override rather than merely ignoring the base.
    //
    // FOUR riders purchased, not two, deliberately: at two the clamp would cap
    // the answer at 2 and the plan base of 5 (raw floor 3) would give the same
    // 2, so the test could not tell the override from the plan. At four,
    // override-6 answers 2 and plan-5 answers 3.
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    await addFillerOrgs(walletId, 7);
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, int_value)
      values (${orgId}, 'orgs.max_owned', 6)`;

    expect(await inUse(walletId, "pro", 4)).toBe(2);

    retrieveSpy.mockResolvedValue({
      id: stripeSubId,
      items: {
        data: [
          { id: "si_plan", quantity: 8, price: { id: "price_plan", billing_scheme: "tiered", recurring: { interval: "month", interval_count: 1 } } },
          { id: "si_addon", quantity: 4, price: { id: "price_addon", lookup_key: proEntry.lookupKey } },
        ],
      },
    });

    await expect(setPlaces(1)).rejects.toMatchObject({ status: 423 });
    expect(itemUpdateSpy).not.toHaveBeenCalled();
  });

  it("reads expires_at BOTH ways: the same override counts when live and not when expired", async () => {
    // Round 4 shipped this as an expired-only assertion, and 8 - 5 = 3 came out
    // the same under the implementation it was meant to guard AND the one it
    // replaced — it carried no regression weight at all. Driving the SAME row
    // through both states is what discriminates: an implementation that ignores
    // overrides fails the live half, and one that ignores expiry fails the
    // expired half. Neither can be reached by accident.
    const { orgId, walletId } = await makeBilledGroupOrg("pro");
    await addFillerOrgs(walletId, 7);
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, int_value, expires_at)
      values (${orgId}, 'orgs.max_owned', 50, now() - interval '1 day')`;

    // Expired => dead, exactly as resolve() treats it. Back to the plan base of
    // 5: 8 orgs - 5 = 3 riders genuinely in use.
    expect(await inUse(walletId, "pro", 5)).toBe(3);

    // The one and only change: push the SAME row's expiry into the future.
    await sql`
      update org_entitlement_overrides set expires_at = now() + interval '30 days'
       where org_id = ${orgId} and feature_key = 'orgs.max_owned'`;

    // 50 now covers all 8, so nothing stands on a rider.
    expect(await inUse(walletId, "pro", 5)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Round-5 CRITICAL — round 4 derived the floor from `groupOrgLimit`, which
// resolves through `resolve()`. `hasLiveSubscription` ADMITS `past_due` and
// `incomplete` (lib/subscription-status.ts), while `resolve()` collapses both
// to `community` (lib/entitlements.ts). So the floor was computed against the
// DEGRADED base rather than the plan the customer is paying for, and a customer
// in dunning trying to cancel the rider they can no longer afford was refused
// 423 and told to move an organisation out — when the remedy is to pay the
// invoice. Deriving from the resolver re-created the very trap round 4 removed,
// one layer down.
// ---------------------------------------------------------------------------

describe.skipIf(!HAS_DB)("extra-org usage floor — dunning must not invent riders", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    answerWrites();
    vi.unstubAllEnvs();
  });

  /** A Pro group of `liveOrgs` organisations with `riders` purchased add-on
   *  ROWS in the DB (what the webhook writes) and a matching Stripe item. */
  async function proGroupWithRiders(liveOrgs: number, riders: number) {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    await addFillerOrgs(walletId, liveOrgs - 1);
    if (riders > 0) {
      await sql`
        insert into org_addons
          (wallet_id, target_org_id, feature_key, delta_each, qty, status, stripe_item_id)
        values (${walletId}, null, 'orgs.max_owned', 1, ${riders}, 'active', ${`si_${uniq()}`})`;
    }
    retrieveSpy.mockResolvedValue({
      id: stripeSubId,
      items: {
        data: [
          { id: "si_plan", quantity: liveOrgs, price: { id: "price_plan", billing_scheme: "tiered", recurring: { interval: "month", interval_count: 1 } } },
          ...(riders > 0
            ? [
                {
                  id: "si_addon",
                  quantity: riders,
                  price: { id: "price_addon", lookup_key: proEntry.lookupKey },
                },
              ]
            : []),
        ],
      },
    });
    return { orgId, walletId, stripeSubId };
  }

  it("a PAST_DUE group beyond the grace window is not billed a floor it never bought", async () => {
    // Exactly the measured case: Pro, 5 live orgs (= the plan base), 2 riders.
    const { orgId, walletId } = await proGroupWithRiders(proBase, 2);
    await sql`
      update subscriptions
         set status = 'past_due', status_changed_at = now() - interval '30 days'
       where id = ${walletId}`;
    await invalidateOrgEntitlements(orgId);

    // POSITIVE DISCRIMINATOR (this suite's absence-assertions can pass against
    // their own hole otherwise): prove the resolver really IS degraded here, so
    // a floor of 0 below cannot be passing merely because nothing degraded.
    // Healthy this is proBase + 2; in dunning it reads the COMMUNITY base.
    expect(await groupOrgLimit(walletId)).toBe(communityBase + 2);

    // Nothing stands on a rider: 5 organisations, a base of 5. Round 4 read the
    // degraded cap and answered 4 — four riders that were never purchased.
    expect(await inUse(walletId, "pro", 2)).toBe(0);
  });

  it("an INCOMPLETE subscription — a first payment that never landed — does not raise it either", async () => {
    // `incomplete` gets no grace at all (#206/#223-B), so it degrades at once.
    const { orgId, walletId } = await proGroupWithRiders(proBase, 2);
    await sql`update subscriptions set status = 'incomplete' where id = ${walletId}`;
    await invalidateOrgEntitlements(orgId);

    expect(await groupOrgLimit(walletId)).toBe(communityBase + 2);
    expect(await inUse(walletId, "pro", 2)).toBe(0);
  });

  it("a group in dunning can still CANCEL the rider it can no longer afford", async () => {
    // The end-to-end shape of the trap. Round 4 answered 423 here, telling a
    // customer to move an organisation out when the remedy is the invoice.
    const { orgId, walletId } = await proGroupWithRiders(proBase, 2);
    await sql`
      update subscriptions
         set status = 'past_due', status_changed_at = now() - interval '30 days'
       where id = ${walletId}`;
    await invalidateOrgEntitlements(orgId);

    await expect(setPlaces(0)).resolves.toMatchObject({ extraOrgs: 0 });
    expect(itemDelSpy).toHaveBeenCalledWith("si_addon", { proration_behavior: "none" });
  });

  // NOTE for the next reader: a suspended-org case was drafted here and
  // DELIBERATELY NOT SHIPPED. resolve() degrades a suspended org to community
  // too, so it looks like the same bug — but `groupCapResolvingOrg` prefers a
  // non-suspended org and `groupOrgLimit`'s degenerate branch reads
  // plan_entitlements directly, so suspension could not reach the floor even
  // before this fix. The test passed against the implementation it was meant to
  // catch, i.e. it carried no regression weight, so it is a comment instead.
});

// ---------------------------------------------------------------------------
// Round-5 CRITICAL, second half — `floor > previousExtraOrgs` is incoherent by
// construction: you cannot stand on more riders than you purchased. Its absence
// is what let the dunning bug ship, so it gets its own pin. It is reachable
// with nothing broken at all: caps are ADMISSION-ONLY, so a plan downgrade
// leaves a group holding more organisations than its total capacity and the raw
// arithmetic blames the whole overhang on riders.
// ---------------------------------------------------------------------------

describe.skipIf(!HAS_DB)("extra-org usage floor — it can never quote unpurchased riders", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  async function overCapProGroup(liveOrgs: number, riders: number) {
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    await addFillerOrgs(walletId, liveOrgs - 1);
    retrieveSpy.mockResolvedValue({
      id: stripeSubId,
      items: {
        data: [
          { id: "si_plan", quantity: liveOrgs, price: { id: "price_plan", billing_scheme: "tiered", recurring: { interval: "month", interval_count: 1 } } },
          ...(riders > 0
            ? [
                {
                  id: "si_addon",
                  quantity: riders,
                  price: { id: "price_addon", lookup_key: proEntry.lookupKey },
                },
              ]
            : []),
        ],
      },
    });
    return { walletId, stripeSubId };
  }

  it("an over-cap group is quoted its RIDERS, not its overhang", async () => {
    // 9 organisations on a Pro base of 5 with a single rider — total capacity
    // 6, so three organisations are over-cap. The raw arithmetic says 4.
    const { walletId } = await overCapProGroup(proBase + 4, 1);
    expect(await inUse(walletId, "pro", 1)).toBe(1);
  });

  it("a group that purchased NOTHING has no floor, whatever its overhang", async () => {
    const { walletId } = await overCapProGroup(proBase + 4, 0);
    expect(await inUse(walletId, "pro", 0)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Round-5 MINOR — the added-back sum omitted the scope predicates of the very
// function it inverts (`addonBonusForWallet`: `target_org_id is null or = the
// representative org`, `target_competition_id is null`). It now runs the SAME
// statement, narrowed to 'granted', so the two cannot diverge again.
// ---------------------------------------------------------------------------

describe.skipIf(!HAS_DB)("extra-org usage floor — comps count only where they apply", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  /** 8 organisations on a Pro base of 5, with 5 riders billed so the clamp
   *  never masks the arithmetic. Baseline floor is 3. */
  async function group8() {
    const { orgId, walletId } = await makeBilledGroupOrg("pro");
    await addFillerOrgs(walletId, 7);
    return { orgId, walletId };
  }

  const grant = (walletId: string, targetOrg: string | null, targetComp: string | null, qty: number) =>
    sql`insert into org_addons
          (wallet_id, target_org_id, target_competition_id, feature_key, delta_each, qty, status)
        values (${walletId}, ${targetOrg}, ${targetComp}, 'orgs.max_owned', 1, ${qty}, 'granted')`;

  it("baseline: no comp, so the plan base alone sets the floor", async () => {
    const { walletId } = await group8();
    expect(await inUse(walletId, "pro", 5)).toBe(3);
  });

  it("a GROUP-WIDE comp lowers the floor", async () => {
    const { walletId } = await group8();
    await grant(walletId, null, null, 2);
    expect(await inUse(walletId, "pro", 5)).toBe(1);
  });

  it("a comp targeted AT the representative org lowers it too (the `or =` half)", async () => {
    const { orgId, walletId } = await group8();
    await grant(walletId, orgId, null, 2);
    expect(await inUse(walletId, "pro", 5)).toBe(1);
  });

  it("a comp granted to ANOTHER organisation does not lower this group's floor", async () => {
    const { walletId } = await group8();
    const { orgId: strangerId } = await makeGroupOrg("pro");
    await grant(walletId, strangerId, null, 2);
    // Still 3. Without the target_org_id predicate this read 1.
    expect(await inUse(walletId, "pro", 5)).toBe(3);
  });

  it("a COMPETITION-scoped comp does not lower an org-level cap", async () => {
    const { walletId } = await group8();
    await grant(walletId, null, randomUUID(), 2);
    expect(await inUse(walletId, "pro", 5)).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// Round-5 — the delete-then-create window, PINNED AS IT STANDS TODAY. RF2 moved
// the price resolve above the delete loop, which closed the 503 half; the
// `create` call itself is still outside any transaction Stripe can offer, so a
// create that fails after a successful delete strands the customer with no
// rider. The report deferred the real fix (a single
// `subscriptions.update({ items: [...] })`) but left it with NO red to turn
// green. This is that red: when the items[] rewrite lands,
// `subscriptionItems.del` stops being called and this test fails, which is
// exactly the signal the follow-up needs.
//
// The one path left is the staff one, whose
// failure handling (`staffPlacesFailure`) puts the places back after any Stripe
// write it could not finish: the window still opens (delete, then a create that
// fails), but the group no longer leaves it without its rider.
// ---------------------------------------------------------------------------

describe.skipIf(!HAS_DB)("extra-org tier swap — today's non-atomic window", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    answerWrites();
    vi.unstubAllEnvs();
    pricesListSpy.mockResolvedValue({ data: [{ id: "price_org_addon" }] });
  });

  it("a create that fails AFTER the delete is answered 502, never left as a 500 (follow-up: items[])", async () => {
    const { stripeSubId } = await makeBilledGroupOrg("pro");
    // Group still carrying a rider stranded on a superseded rate: a swap, not
    // an update. See STALE_PRICE_ID's doc comment — entitlements v18 left no
    // second real tier to drive this mismatch with genuinely.
    retrieveSpy.mockResolvedValue({
      id: stripeSubId,
      items: {
        data: [
          { id: "si_plan", quantity: 1, current_period_start: PERIOD_1, price: { id: "price_plan", billing_scheme: "tiered", recurring: { interval: "month", interval_count: 1 } } },
          staleOrgAddonItem("si_old_pro", 2, "price_old"),
        ],
      },
    });
    itemCreateSpy.mockRejectedValueOnce(new Error("stripe_down"));

    // A CHANGE (2 -> 3): a staff re-save of the count Stripe already holds writes nothing at all, so it never reaches the swap.
    await expect(setPlaces(3)).rejects.toMatchObject({ status: 502, message: expect.stringMatching(/put back/) });

    // TODAY'S BEHAVIOUR: the working rider is deleted first and its replacement
    // fails — the window. What the put-back then writes is not visible here
    // (this fixture's `retrieve` still answers the pre-delete items, so the
    // restore reads nothing missing); the put-back after a failed write is
    // pinned against a Stripe that remembers in the staff describe below.
    expect(itemDelSpy).toHaveBeenCalledWith("si_old_pro", {
      proration_behavior: "create_prorations",
    });
    expect(itemCreateSpy).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// Re-review RF2 — the delete loop is destructive and ran BEFORE the price
// resolve, so a tier change against an unsynced catalog deleted the working
// rider and THEN threw 503.
// ---------------------------------------------------------------------------

describe.skipIf(!HAS_DB)("extra-org tier change — an unsynced catalog must not destroy the rider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    answerWrites();
    vi.unstubAllEnvs();
    pricesListSpy.mockResolvedValue({ data: [{ id: "price_org_addon" }] });
  });

  it("refuses 503 WITHOUT deleting the item it could not replace", async () => {
    const { stripeSubId } = await makeBilledGroupOrg("pro");
    // The rider is stranded on a superseded rate, so it is not the survivor
    // and must be swapped — but the replacement price does not exist in this
    // account.
    retrieveSpy.mockResolvedValue({
      id: stripeSubId,
      items: {
        data: [
          { id: "si_plan", quantity: 1, current_period_start: PERIOD_1, price: { id: "price_plan", billing_scheme: "tiered", recurring: { interval: "month", interval_count: 1 } } },
          staleOrgAddonItem("si_old_pro", 2, "price_old"),
        ],
      },
    });
    pricesListSpy.mockResolvedValue({ data: [] });

    // A CHANGE (2 -> 3): a staff re-save of the count Stripe already holds writes nothing at all, so it never reaches the swap.
    await expect(setPlaces(3)).rejects.toMatchObject({ status: 503 });

    // The whole point: the customer still has the rider that worked.
    expect(itemDelSpy).not.toHaveBeenCalled();
    expect(itemCreateSpy).not.toHaveBeenCalled();
  });

  it("resolves the price BEFORE deleting, so the swap order is resolve -> delete -> create", async () => {
    const { stripeSubId } = await makeBilledGroupOrg("pro");
    retrieveSpy.mockResolvedValue({
      id: stripeSubId,
      items: {
        data: [
          { id: "si_plan", quantity: 1, current_period_start: PERIOD_1, price: { id: "price_plan", billing_scheme: "tiered", recurring: { interval: "month", interval_count: 1 } } },
          staleOrgAddonItem("si_old_pro", 2, "price_old"),
        ],
      },
    });

    await setPlaces(3);

    expect(pricesListSpy.mock.invocationCallOrder[0]).toBeLessThan(
      itemDelSpy.mock.invocationCallOrder[0]!,
    );
    expect(itemDelSpy.mock.invocationCallOrder[0]).toBeLessThan(
      itemCreateSpy.mock.invocationCallOrder[0]!,
    );
  });
});

// ---------------------------------------------------------------------------
// Task 4b — the PASSIVE half of re-pricing. Task 3 made a PURCHASE re-price;
// a plan change is not a purchase. A group that upgrades pro -> pro_plus never
// calls a change of places, and syncOrgAddonsForSubscription reconciles ROWS only —
// it never looks at an item's price. So the rider stayed on the old rate for
// ever: an upgraded Pro Plus group kept paying $9/rider (the arbitrage the two
// rates exist to close) and a downgraded Pro group kept paying $19.
//
// The fix lives in the WEBHOOK because that is the one convergence point for
// an in-app change, a Dashboard edit and a Portal change alike.
// ---------------------------------------------------------------------------

describe.skipIf(!HAS_DB)("extra-org rider prices converge on a PLAN change (webhook)", () => {
  /** The live price id `stripe:sync` would resolve for a lookup key. Distinct
   *  from the id an item is CARRYING, which is the whole point of the test. */
  const livePriceFor = (lookupKey: string) => `price_live_${lookupKey}`;

  /** Subscription-item ids, UNIQUE PER TEST. `org_addons`' V324 unique index is
   *  on `stripe_item_id` ALONE (feature-key and wallet agnostic), so a literal
   *  id reused between tests does not insert a second row — it UPSERTS the
   *  previous test's row onto this test's wallet. Assertions scoped by wallet
   *  still pass, which is what hides it; an assertion like "the row does not
   *  exist yet" instead reads another test's leftovers and fails for a reason
   *  that has nothing to do with the code. */
  let riderId: string;
  let dupA: string;
  let dupB: string;
  let seatId: string;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    riderId = `si_rider_${uniq()}`;
    dupA = `si_dup_a_${uniq()}`;
    dupB = `si_dup_b_${uniq()}`;
    seatId = `si_seat_${uniq()}`;
    // Resolve by lookup key. Only `proEntry.lookupKey` is ever asked for now
    // (the only priced tier left), so this always answers the same live id —
    // `riderItem`'s explicit `priceId` override is what puts a rider on a
    // DIFFERENT (stale) one.
    pricesListSpy.mockImplementation(async (args: { lookup_keys: string[] }) => ({
      data: [{ id: livePriceFor(args.lookup_keys[0]!) }],
    }));
    // The in-place update returns the item as it now stands. Mirrors Stripe:
    // the id survives, the price moves, the quantity is whatever was sent.
    itemUpdateSpy.mockImplementation(
      async (id: string, params: { price: string; quantity: number }) => ({
        id,
        quantity: params.quantity,
        price: { id: params.price, lookup_key: null },
        metadata: { feature_key: "orgs.max_owned" },
      }),
    );
    // LIVE Stripe by default agrees with whatever the payload said — tests that
    // care about staleness override this per test.
    itemRetrieveSpy.mockImplementation(async (id: string) => liveItems[id] ?? null);
    // The subscription as Stripe holds it NOW, item for item the same as `subscriptionItems.retrieve` answers: the webhook reads it
    // again before it re-syncs the plan item, so a stale payload is never what the places are written from.
    retrieveSpy.mockImplementation(async (id: string) => ({
      id,
      currency: "usd",
      items: { data: [planItemOn("month"), ...Object.values(liveItems)] },
    }));
    liveItems = {};
    // `clearAllMocks` keeps an implementation a test replaced (a throwing
    // render), so the real builder is put back before every test.
    repriceAlertSpy.mockImplementation(realBuilders.reprice!);
    // Every alert in this codebase is gated on STAFF_ALERT_EMAIL first, so
    // without this the alert assertions would pass vacuously. This test's own
    // address: CI sets none, and the database is shared.
    staff = `staff-${RUN}-${uniq()}@x.test`;
    vi.stubEnv("STAFF_ALERT_EMAIL", staff);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await sql`delete from email_outbox where kind = ${REPRICE_KIND} and lower(recipient) like ${`staff-${RUN}-%`}`;
  });

  const RUN = `eoa-${uniq()}`;
  const REPRICE_KIND = "staff_extra_org_reprice_failed";
  let staff = "";
  /** Pin the clock (Date only) and return its UTC day, the once-key's day part (Q2, P-W5-4), so a call cannot straddle midnight. */
  const pinnedDay = (): string => {
    const now = new Date();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    return now.toISOString().slice(0, 10);
  };
  /** One queued re-price row to this test's address, keyed `<group>:<item or "plan">:<UTC day>`, its subject the sender's literal. */
  const repriceRow = (groupId: string, item: string, day: string) => ({
    ref_id: `${groupId}:${item}:${day}`,
    dedupe_key: `${groupId}:${item}:${day}`,
    status: "queued",
    recipient: staff,
    subject: `Extra-org rider stuck on the wrong price (group ${groupId})`,
  });

  /** What Stripe would return from `subscriptionItems.retrieve`, keyed by item
   *  id. `riderItem` registers the item here as it builds it, so LIVE agrees
   *  with the payload by default; a test models a STALE payload by mutating the
   *  entry afterwards. That asymmetry is the point — the payload is a snapshot,
   *  Stripe is the truth. */
  let liveItems: Record<string, unknown> = {};

  /** A rider item as the webhook sees it, also registered as its live Stripe
   *  state. `priceId` defaults to the live price for that lookup key (i.e.
   *  already converged); pass `STALE_PRICE_ID` (or any other id) explicitly
   *  to model a rider stranded on a superseded price — the stand-in for what
   *  used to be "on another tier's real price" before entitlements v18
   *  deleted `pro_plus`. */
  const riderItem = (
    id: string,
    lookupKey: string,
    quantity: number,
    priceId: string = livePriceFor(lookupKey),
  ) => {
    const item = {
      id,
      quantity,
      price: { id: priceId, lookup_key: lookupKey },
      metadata: { feature_key: "orgs.max_owned" },
    };
    liveItems[id] = { ...item, price: { ...item.price } };
    return item as unknown as Stripe.SubscriptionItem;
  };

  const planItem = planItemOn("month");

  const subFor = (stripeSubId: string, items: Stripe.SubscriptionItem[]) =>
    ({ id: stripeSubId, items: { data: items } }) as unknown as Stripe.Subscription;

  /** A `customer.subscription.updated` event for a group, so the ORDER of
   *  converge vs row-sync is exercised through the real handler rather than
   *  asserted on a function called in isolation. No `org_id`: that would drag
   *  the pass-credit usecase in, which this behaviour has nothing to do with.
   *  The plan item deliberately carries NO price ID, so syncSubscriptionForGroup
   *  keeps the plan already on the row (its documented unknown-price rule) —
   *  which is exactly the post-plan-change state: row on the new tier, rider
   *  item still on the old tier's price. It does carry the price's cadence,
   *  as every real payload does, because that is what picks the rider SKU. */
  const updatedEvent = (
    stripeSubId: string,
    walletId: string,
    items: Stripe.SubscriptionItem[],
    planInterval: "month" | "year" = "month",
  ): Stripe.Event =>
    ({
      id: `evt_${uniq()}`,
      type: "customer.subscription.updated",
      data: {
        object: {
          id: stripeSubId,
          status: "active",
          customer: `cus_${uniq()}`,
          trial_end: null,
          cancel_at_period_end: false,
          metadata: { subscription_id: walletId },
          items: {
            data: [
              {
                id: "si_plan",
                quantity: 1,
                price: { recurring: { interval: planInterval, interval_count: 1 } },
              },
              ...items,
            ],
          },
        },
      },
    }) as unknown as Stripe.Event;

  // A rider bills on its plan's cycle, so a plan that
  // moves monthly ↔ yearly (in-app, Dashboard or Portal alike) moves the rider
  // onto the other cadence's SKU. Lookup keys are the spec's.
  const MONTHLY_RIDER_KEY = "seazn_extra_org_pro_monthly";
  const YEARLY_RIDER_KEY = "seazn_extra_org_pro_annual";

  it("a yearly plan item with a monthly rider is moved onto the annual rider price, quantity restated", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    // Converged on the MONTHLY rider: the plan has just gone yearly under it.
    const rider = riderItem(riderId, MONTHLY_RIDER_KEY, 3);
    await processStripeEvent(updatedEvent(stripeSubId, walletId, [rider], "year"));

    expect(pricesListSpy).toHaveBeenCalledWith(
      expect.objectContaining({ lookup_keys: [YEARLY_RIDER_KEY] }),
    );
    expect(itemUpdateSpy).toHaveBeenCalledTimes(1);
    expect(itemUpdateSpy).toHaveBeenCalledWith(riderId, {
      price: livePriceFor(YEARLY_RIDER_KEY),
      // Restated: a price change resets quantity to 1 unless it is sent.
      quantity: 3,
      // A yearly bill's raise is charged now, and a payment Stripe cannot
      // collect rejects the update (raiseParams) — not deferred to a
      // renewal up to a year away.
      proration_behavior: "always_invoice",
      payment_behavior: "error_if_incomplete",
    });
    // A cadence change is a RATE change, never a capacity change.
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 3);
  });

  it("a converged yearly rider makes no write", async () => {
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});
    await convergeOrgAddonPrices(
      subFor(stripeSubId, [planItemOn("year"), riderItem(riderId, YEARLY_RIDER_KEY, 2)]),
      walletId,
    );
    expect(itemUpdateSpy).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  it("yearly → monthly moves it back: the monthly plan item takes the rider off the annual price", async () => {
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    // Month → year first, as the in-app switch would…
    await convergeOrgAddonPrices(
      subFor(stripeSubId, [planItemOn("year"), riderItem(riderId, MONTHLY_RIDER_KEY, 2)]),
      walletId,
    );
    expect(itemUpdateSpy).toHaveBeenCalledWith(riderId, {
      price: livePriceFor(YEARLY_RIDER_KEY),
      quantity: 2,
      proration_behavior: "always_invoice",
      payment_behavior: "error_if_incomplete",
    });
    itemUpdateSpy.mockClear();

    // …then back. Stripe now holds the rider on the annual price.
    await convergeOrgAddonPrices(
      subFor(stripeSubId, [planItemOn("month"), riderItem(riderId, YEARLY_RIDER_KEY, 2)]),
      walletId,
    );
    expect(itemUpdateSpy).toHaveBeenCalledTimes(1);
    expect(itemUpdateSpy).toHaveBeenCalledWith(riderId, {
      price: livePriceFor(MONTHLY_RIDER_KEY),
      quantity: 2,
      // The positive pair: a monthly bill's re-price is booked onto the next
      // invoice, and no payment_behavior is sent.
      proration_behavior: "create_prorations",
    });
  });

  it("a plan item whose cadence it cannot read is ALERTED, never priced by a guess", async () => {
    // Every three months is "month" by name and is not a monthly bill. The
    // webhook never throws, so the refusal is a log + a staff alert, and no
    // rider price is resolved or written.
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const day = pinnedDay();
    const quarterly = {
      id: "si_plan",
      quantity: 1,
      price: { id: "price_plan_q", recurring: { interval: "month", interval_count: 3 } },
    } as unknown as Stripe.SubscriptionItem;
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});

    await convergeOrgAddonPrices(
      subFor(stripeSubId, [quarterly, riderItem(riderId, MONTHLY_RIDER_KEY, 1)]),
      walletId,
    );

    expect(itemUpdateSpy).not.toHaveBeenCalled();
    expect(pricesListSpy).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
    expect(await staffRows(REPRICE_KIND, "subscription", walletId)).toEqual([
      repriceRow(walletId, "plan", day),
    ]);
  });

  // Originally two tests (Pro -> Pro Plus and the mirror Pro Plus -> Pro,
  // each asserting the OTHER tier's real price as the target). Entitlements
  // v18 deleted `pro_plus`, and `convergeOrgAddonPrices` compares
  // `item.price.id` against the resolved target — never the tier the old id
  // came from — so both directions exercised the identical branch; collapsed
  // to one, driven with `STALE_PRICE_ID` in place of a genuine second tier's
  // price (see its doc comment).
  it("a rider stranded on a superseded rate is re-priced, keeping its item id, qty and cap", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    // A rider still on whatever rate it was bought at, before the plan's
    // current price existed under that id.
    const stranded = riderItem(riderId, proEntry.lookupKey, 3, STALE_PRICE_ID);
    await processStripeEvent(updatedEvent(stripeSubId, walletId, [stranded]));

    // Moved onto the CURRENT plan's price…
    expect(itemUpdateSpy).toHaveBeenCalledTimes(1);
    expect(itemUpdateSpy).toHaveBeenCalledWith(riderId, {
      price: livePriceFor(proEntry.lookupKey),
      // NOT optional: Stripe resets quantity to 1 on a price change unless it
      // is restated (billing/subscriptions/change-price). Omitting it would cut
      // a 3-rider group to 1 and revoke two organisations of paid capacity.
      quantity: 3,
      proration_behavior: "create_prorations",
    });
    // …never deleted and re-created, so the row keyed on the item id survives.
    expect(itemDelSpy).not.toHaveBeenCalled();
    expect(itemCreateSpy).not.toHaveBeenCalled();

    const rows = await sql<{ stripe_item_id: string; qty: number; status: string }[]>`
      select stripe_item_id, qty, status from org_addons
       where wallet_id = ${walletId} and feature_key = 'orgs.max_owned'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.stripe_item_id).toBe(riderId);
    expect(rows[0]!.qty).toBe(3);
    expect(rows[0]!.status).toBe("active");
    // A re-price is a RATE change, never a capacity change.
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 3);
    expect(await groupOrgLimit(walletId)).toBe(proBase + 3);
  });

  it("a superseded price object (lookup_key transferred away) is moved to the live one", async () => {
    // transfer_lookup_key leaves the OLD price reporting lookup_key: null, so a
    // lookup-key comparison cannot tell this from "wrong tier". Comparing price
    // IDS answers both the same way — move to the price the catalog resolves.
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const superseded = {
      id: riderId,
      quantity: 1,
      price: { id: "price_superseded", lookup_key: null },
      metadata: { feature_key: "orgs.max_owned" },
    } as unknown as Stripe.SubscriptionItem;

    await convergeOrgAddonPrices(subFor(stripeSubId, [planItem, superseded]), walletId);

    expect(itemUpdateSpy).toHaveBeenCalledWith(riderId, {
      price: livePriceFor(proEntry.lookupKey),
      quantity: 1,
      proration_behavior: "create_prorations",
    });
  });

  it("an already-correct price is NOT written — this is what stops it churning every event", async () => {
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    await convergeOrgAddonPrices(
      subFor(stripeSubId, [planItem, riderItem(riderId, proEntry.lookupKey, 4)]),
      walletId,
    );
    expect(itemUpdateSpy).not.toHaveBeenCalled();
    expect(itemDelSpy).not.toHaveBeenCalled();
    expect(itemCreateSpy).not.toHaveBeenCalled();
  });

  it("CONVERGES, does not loop: the event our own update produces writes nothing", async () => {
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const items = [planItem, riderItem(riderId, proEntry.lookupKey, 2, STALE_PRICE_ID)];
    const sub = subFor(stripeSubId, items);

    await convergeOrgAddonPrices(sub, walletId);
    expect(itemUpdateSpy).toHaveBeenCalledTimes(1);

    // Stripe now emits a SECOND customer.subscription.updated describing the
    // item as we left it. Feed exactly that back in — the payload converge
    // itself rewrote, which is the same object Stripe would send.
    //
    // Note the re-priced item reports `lookup_key: null` (see the itemUpdate
    // mock): that is the post-drift-replacement shape, and it is the shape that
    // makes this test DISCRIMINATE. Comparing lookup keys, the settled item
    // reads as "not the current tier" for ever, and every subsequent event
    // tries to move it again — a handler that oscillates on its own output.
    // Comparing price IDS, it reads as settled. Hence the silence assertion:
    // "no update call" alone is satisfied by the duplicate guard refusing the
    // write, which is a different reason and one that logs.
    vi.clearAllMocks();
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});
    await convergeOrgAddonPrices(sub, walletId);
    expect(itemUpdateSpy).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  it("spends NO Stripe round trip when the subscription carries no rider at all", async () => {
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    await convergeOrgAddonPrices(subFor(stripeSubId, [planItem]), walletId);
    // Every subscription.updated for every group we bill runs this; the vast
    // majority carry no rider, and none of them may become a prices.list.
    expect(pricesListSpy).not.toHaveBeenCalled();
    expect(itemUpdateSpy).not.toHaveBeenCalled();
  });

  it("a plan with no rider SKU does nothing — no write, no throw, no noise, rows still sync", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    await setOrgPlan(orgId, "community");
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});

    await processStripeEvent(
      updatedEvent(stripeSubId, walletId, [riderItem(riderId, proEntry.lookupKey, 1)]),
    );

    // No price to move to, and cancelling from inside a webhook is the cancel
    // paths' call, not this one's.
    expect(pricesListSpy).not.toHaveBeenCalled();
    expect(itemUpdateSpy).not.toHaveBeenCalled();
    expect(itemDelSpy).not.toHaveBeenCalled();
    // Recognised and skipped, NOT tripped over: without the orgAddonForPlan
    // guard this reaches resolveOrgAddonPriceId, which 400s on a plan with no
    // SKU, and every community group with a legacy rider logs an error on
    // every subscription event for the rest of time.
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
    const [row] = await sql<{ qty: number; status: string }[]>`
      select qty, status from org_addons
       where wallet_id = ${walletId} and feature_key = 'orgs.max_owned'`;
    expect(row).toMatchObject({ qty: 1, status: "active" });
  });

  it("an unsynced catalog is LOGGED, never thrown — the row sync still runs", async () => {
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    pricesListSpy.mockResolvedValue({ data: [] }); // resolveOrgAddonPriceId 503s
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});

    // A throw here would fail the whole webhook, which Stripe retries for ever
    // and which would skip every handler after it — including the row sync the
    // resolver actually reads.
    await expect(
      processStripeEvent(
        updatedEvent(stripeSubId, walletId, [riderItem(riderId, proEntry.lookupKey, 2)]),
      ),
    ).resolves.toBeUndefined();

    expect(itemUpdateSpy).not.toHaveBeenCalled();
    // Actionable identifiers, not just "something failed".
    const messages = logged.mock.calls.map((c) => c.map(stringifyLogArg).join(" "));
    expect(messages.some((m) => m.includes(walletId) && m.includes(stripeSubId))).toBe(true);
    logged.mockRestore();

    // The rows reconciled anyway: only the RATE is stale.
    const [row] = await sql<{ stripe_item_id: string; qty: number; status: string }[]>`
      select stripe_item_id, qty, status from org_addons
       where wallet_id = ${walletId} and feature_key = 'orgs.max_owned'`;
    expect(row).toMatchObject({ stripe_item_id: riderId, qty: 2, status: "active" });
  });

  it("a failing Stripe update is LOGGED, never thrown — the row sync still runs", async () => {
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    itemUpdateSpy.mockRejectedValue(new Error("stripe is having a day"));
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});

    await expect(
      processStripeEvent(
        updatedEvent(stripeSubId, walletId, [
          riderItem(riderId, proEntry.lookupKey, 2, STALE_PRICE_ID),
        ]),
      ),
    ).resolves.toBeUndefined();

    const messages = logged.mock.calls.map((c) => c.map(stringifyLogArg).join(" "));
    expect(messages.some((m) => m.includes(riderId))).toBe(true);
    logged.mockRestore();

    const [row] = await sql<{ qty: number; status: string }[]>`
      select qty, status from org_addons
       where wallet_id = ${walletId} and feature_key = 'orgs.max_owned'`;
    expect(row).toMatchObject({ qty: 2, status: "active" });
  });

  it("never touches the plan item or a seat item", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    await convergeOrgAddonPrices(
      subFor(stripeSubId, [
        planItem,
        seatItem(seatId, orgId, 5),
        riderItem(riderId, proEntry.lookupKey, 1, STALE_PRICE_ID),
      ]),
      walletId,
    );
    expect(itemUpdateSpy).toHaveBeenCalledTimes(1);
    expect(itemUpdateSpy.mock.calls[0]![0]).toBe(riderId);
  });

  it("claims the target price once: a duplicate rider is left for the next change of places to consolidate", async () => {
    // Duplicates are reachable (two concurrent creates), and Stripe will not
    // hold two items on one subscription at the same price — so re-pricing BOTH
    // would fail the second call for nothing. Tidying the shape is the purchase
    // path's job; the webhook's job is that the RATE is right.
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});
    const day = pinnedDay();
    await convergeOrgAddonPrices(
      subFor(stripeSubId, [
        planItem,
        riderItem(dupA, proEntry.lookupKey, 1, STALE_PRICE_ID),
        riderItem(dupB, proEntry.lookupKey, 1, STALE_PRICE_ID),
      ]),
      walletId,
    );
    expect(itemUpdateSpy).toHaveBeenCalledTimes(1);
    expect(itemUpdateSpy.mock.calls[0]![0]).toBe(dupA);
    expect(logged.mock.calls.some((c) => logCallIncludes(c, dupB))).toBe(true);
    expect(staffAlertDrops(logged, vi.mocked(captureError)), "the alert was queued, not dropped").toEqual({ logged: 0, issues: 0 });
    logged.mockRestore();
    // …and the loser is ALERTED, not just logged: it bills the wrong rate until
    // a human or a purchase consolidates it, and nothing here retries. One
    // page, keyed by the group, the loser and the UTC day.
    expect(await staffRows(REPRICE_KIND, "subscription", walletId)).toEqual([repriceRow(walletId, dupB, day)]);
    expect(repriceAlertSpy).toHaveBeenCalledTimes(1);
    expect(repriceAlertSpy).toHaveBeenCalledWith(
      expect.objectContaining({ itemId: dupB, expectedPriceId: livePriceFor(proEntry.lookupKey) }),
    );
  });

  // Renamed from "converges BEFORE the row sync": mutating the payload holds
  // at ANY call order, so the old name promised an ordering guarantee this
  // assertion never made. It pins the PAYLOAD REWRITE; the test after it pins
  // the order.
  it("rewrites the event payload with the post-update item, so no stale item reaches the sync", async () => {
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const event = updatedEvent(stripeSubId, walletId, [
      riderItem(riderId, proEntry.lookupKey, 2, STALE_PRICE_ID),
    ]);
    await processStripeEvent(event);

    const items = (event.data.object as Stripe.Subscription).items.data;
    const rider = items.find((it) => it.id === riderId)!;
    expect(rider.price.id).toBe(livePriceFor(proEntry.lookupKey));
    expect(rider.quantity).toBe(2);
  });

  it("runs the re-price BEFORE the row sync — observed from the DB at update time", async () => {
    // The order is asserted from OBSERVABLE STATE rather than from the payload:
    // at the moment the Stripe update fires, the org_addons row must not exist
    // yet, because the row sync has not run. Swap the two calls in
    // handleSubscriptionChanged and the row is already there — which is the
    // reversal this test exists to catch, and which mutating the payload
    // (the test above) cannot see at all.
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    let rowExistedAtUpdateTime: boolean | null = null;
    itemUpdateSpy.mockImplementation(
      async (id: string, params: { price: string; quantity: number }) => {
        const [seen] = await sql<{ one: number }[]>`
          select 1 as one from org_addons where stripe_item_id = ${id}`;
        rowExistedAtUpdateTime = !!seen;
        return {
          id,
          quantity: params.quantity,
          price: { id: params.price, lookup_key: null },
          metadata: { feature_key: "orgs.max_owned" },
        };
      },
    );

    await processStripeEvent(
      updatedEvent(stripeSubId, walletId, [
        riderItem(riderId, proEntry.lookupKey, 2, STALE_PRICE_ID),
      ]),
    );

    expect(itemUpdateSpy).toHaveBeenCalledTimes(1);
    expect(rowExistedAtUpdateTime).toBe(false);
    // And the sync did run afterwards, so this is "before", not "instead of".
    const [row] = await sql<{ qty: number }[]>`
      select qty from org_addons where stripe_item_id = ${riderId}`;
    expect(row?.qty).toBe(2);
  });

  // -------------------------------------------------------------------------
  // Review fix round 1 — the quantity written back to Stripe must be LIVE.
  // Webhook deliveries are not ordered and runEvent's lease dedupes only the
  // same event, so an older `updated` can be processed after a newer purchase.
  // Trusting the payload's quantity would revoke paid capacity in STRIPE, which
  // is authoritative — unlike a stale row, which the next event repairs.
  // -------------------------------------------------------------------------

  it("STALE EVENT: re-reads the live quantity, so an out-of-order delivery cannot shrink the rider", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    // E1: the earlier event, emitted when the group held 2 riders on a
    // superseded rate.
    const stale = riderItem(riderId, proEntry.lookupKey, 2, STALE_PRICE_ID);
    // E2 already happened: the customer bought 3 more, so Stripe holds 5 — and
    // on a price the event has never seen, which is what lets the success log
    // below be checked for WHICH price it reports.
    liveItems[riderId] = {
      ...(liveItems[riderId] as object),
      quantity: 5,
      price: { id: "price_stripe_actually_holds", lookup_key: proEntry.lookupKey },
    };
    const warned = vi.spyOn(log, "warn").mockImplementation(() => {});

    await processStripeEvent(updatedEvent(stripeSubId, walletId, [stale]));

    // The success log names the price STRIPE held, not the payload's, for the
    // same reason the failure alert does: a responder reading "re-priced from
    // X" must be able to trust X.
    expect(
      warned.mock.calls.some((c) => logCallIncludes(c, "price_stripe_actually_holds")),
    ).toBe(true);
    warned.mockRestore();

    expect(itemRetrieveSpy).toHaveBeenCalledWith(riderId);
    // 5, never the payload's 2. Sending 2 would revoke three organisations of
    // paid capacity — and because Stripe is authoritative, nothing would undo it.
    expect(itemUpdateSpy).toHaveBeenCalledWith(riderId, {
      price: livePriceFor(proEntry.lookupKey),
      quantity: 5,
      proration_behavior: "create_prorations",
    });
    // …and the row the sync then writes carries the live quantity too, so the
    // cap matches what the customer is actually paying for.
    const [row] = await sql<{ qty: number }[]>`
      select qty from org_addons where stripe_item_id = ${riderId}`;
    expect(row?.qty).toBe(5);
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 5);
  });

  it("STALE EVENT: a rider already converged by a newer delivery is left alone — AND the row follows Stripe", async () => {
    // Driven through processStripeEvent, not convergeOrgAddonPrices directly:
    // calling converge alone never runs the row sync, and the row is exactly
    // where this branch used to go wrong. a change of places sells AND re-prices in
    // one go (Task 3), so "someone got there first" means Stripe holds a NEW
    // quantity as well as the new price — and the event still says the old one.
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const stale = riderItem(riderId, proEntry.lookupKey, 2, STALE_PRICE_ID);
    liveItems[riderId] = {
      ...(liveItems[riderId] as object),
      quantity: 5,
      price: { id: livePriceFor(proEntry.lookupKey), lookup_key: proEntry.lookupKey },
    };

    await processStripeEvent(updatedEvent(stripeSubId, walletId, [stale]));

    // Nothing to write to Stripe: the price is already right.
    expect(itemRetrieveSpy).toHaveBeenCalledWith(riderId);
    expect(itemUpdateSpy).not.toHaveBeenCalled();
    expect(repriceAlertSpy).not.toHaveBeenCalled();

    // But the ROW must follow Stripe, not the stale event. Writing 2 here bills
    // the customer for 5 riders and entitles them to 2 — and nothing repairs
    // it, because convergence only fires on a plan change and #332's sweep does
    // not exist yet.
    const [row] = await sql<{ qty: number }[]>`
      select qty from org_addons where stripe_item_id = ${riderId}`;
    expect(row?.qty).toBe(5);
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 5);
  });

  // Round 3: the publish moved to the READ, so EVERY exit after it leaves the
  // row sync looking at live Stripe state. These two pin the exits that were
  // still handing on the stale payload after round 2 — the property is now
  // structural, and an exit added later inherits it rather than having to
  // remember it.

  it("STALE EVENT: a REJECTED update still leaves the row on the live quantity", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const stale = riderItem(riderId, proEntry.lookupKey, 2, STALE_PRICE_ID);
    liveItems[riderId] = { ...(liveItems[riderId] as object), quantity: 5 };
    // The currency class this suite already covers: Stripe refuses the swap.
    itemUpdateSpy.mockRejectedValue(
      Object.assign(new Error("subscription is in currency usd"), {
        code: "price_currency_mismatch",
      }),
    );
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});

    await processStripeEvent(updatedEvent(stripeSubId, walletId, [stale]));
    logged.mockRestore();

    // The RATE stays wrong — that is what the alert is for. The CAP must not
    // also go wrong: `live` was in hand (it is three lines from the alert's own
    // currentPriceId) and was being dropped for `quantity`, so the row was
    // written 2 against Stripe's 5 — the identical failure round 2 fixed on the
    // converged exit, surviving here.
    expect(repriceAlertSpy).toHaveBeenCalledTimes(1);
    const [row] = await sql<{ qty: number }[]>`
      select qty from org_addons where stripe_item_id = ${riderId}`;
    expect(row?.qty).toBe(5);
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 5);
  });

  it("STALE EVENT: a rider Stripe has already emptied is CANCELED, not left billing a cap", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    // Two events, because freeze-not-delete needs a row to freeze. First the
    // rider exists and is correctly priced, so the row is written the ordinary
    // way and the cap goes up.
    await processStripeEvent(
      updatedEvent(stripeSubId, walletId, [riderItem(riderId, proEntry.lookupKey, 2)]),
    );
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 2);

    // Now a STALE delivery: the event still remembers 2 riders on a superseded
    // rate, but Stripe has since been emptied to 0. The mismatched price is
    // what carries it past the steady-state exit and into the live read.
    vi.clearAllMocks();
    const stale = riderItem(riderId, proEntry.lookupKey, 2, STALE_PRICE_ID);
    liveItems[riderId] = { ...(liveItems[riderId] as object), quantity: 0 };

    await processStripeEvent(updatedEvent(stripeSubId, walletId, [stale]));

    // Nothing to re-price on the way out…
    expect(itemUpdateSpy).not.toHaveBeenCalled();
    // …but the row must follow Stripe to zero. Trusting the payload kept it
    // { qty: 2, active } and left the group holding two organisations of
    // capacity nobody is paying for — this issue's own leak direction.
    const [row] = await sql<{ qty: number; status: string }[]>`
      select qty, status from org_addons where stripe_item_id = ${riderId}`;
    expect(row?.status).toBe("canceled");
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase);
  });

  it("STALE EVENT: the DUPLICATE that loses the claim still gets its row from Stripe", async () => {
    // Round 4: the third pre-read exit. The duplicate check used to sit with the
    // payload-trust skips, so the loser `continue`d before the live read and its
    // row was written from the event snapshot — the same leak as the two exits
    // closed in round 3. It now sits after the read and the publish, which costs
    // nothing extra: this branch only runs for duplicates, is already inside the
    // round trips, and already alerts.
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const winner = riderItem(dupA, proEntry.lookupKey, 1, STALE_PRICE_ID);
    const loser = riderItem(dupB, proEntry.lookupKey, 2, STALE_PRICE_ID);
    // Stripe holds 7 on the loser, on a price the event has never seen — so the
    // alert and the log can be checked for WHICH price they report.
    liveItems[dupB] = {
      ...(liveItems[dupB] as object),
      quantity: 7,
      price: { id: "price_loser_actually_on", lookup_key: proEntry.lookupKey },
    };
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});

    await processStripeEvent(updatedEvent(stripeSubId, walletId, [winner, loser]));

    // Both the alert and the log name what Stripe holds, not the payload's
    // price — this is the field a responder acts on.
    expect(
      logged.mock.calls.some((c) => logCallIncludes(c, "price_loser_actually_on")),
    ).toBe(true);
    logged.mockRestore();

    // The winner converges; the loser is alerted, not written to Stripe.
    expect(itemUpdateSpy).toHaveBeenCalledTimes(1);
    expect(itemUpdateSpy.mock.calls[0]![0]).toBe(dupA);
    expect(repriceAlertSpy).toHaveBeenCalledTimes(1);
    expect(repriceAlertSpy).toHaveBeenCalledWith(
      expect.objectContaining({ itemId: dupB, currentPriceId: "price_loser_actually_on" }),
    );

    // …and the loser's ROW follows Stripe. Writing 2 here would hand the group
    // five organisations of capacity nobody is paying for.
    const [row] = await sql<{ qty: number }[]>`
      select qty from org_addons where stripe_item_id = ${dupB}`;
    expect(row?.qty).toBe(7);
    expect(await getLimit(orgId, "orgs.max_owned")).toBe(proBase + 1 + 7);
  });

  // Round 5: the CLAIM itself was uncovered. Every test above drove
  // `targetClaimed` through the post-update assignment, so the opening scan,
  // the quantity-0 clause in it, and the converged branch's assignment were all
  // free to be deleted with the suite green. These three pin them. They need
  // three fixtures rather than one because the four ways the claim can be taken
  // have mutually exclusive preconditions — see each test's comment.

  it("an already-correct rider HOLDS the claim, even at quantity 0, so a sibling is never sent into a rejected update", async () => {
    // Pins the OPENING SCAN and its deliberate inclusion of quantity-0 items.
    // A is on the target price at qty 0 — which still occupies that price in
    // Stripe — and takes the steady-state exit, which never sets the claim. So
    // the scan is the only thing that records it.
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const a = riderItem(dupA, proEntry.lookupKey, 0);
    const b = riderItem(dupB, proEntry.lookupKey, 2, STALE_PRICE_ID);
    liveItems[dupB] = { ...(liveItems[dupB] as object), quantity: 9 };
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});

    await processStripeEvent(updatedEvent(stripeSubId, walletId, [a, b]));
    logged.mockRestore();

    // Without the claim, B is sent into an update onto a price Stripe already
    // holds; Stripe rejects it, and a well-understood duplicate becomes a
    // spurious "Stripe rejected the item update" page. Fail-safe, but wrong.
    expect(itemUpdateSpy).not.toHaveBeenCalled();
    expect(repriceAlertSpy).toHaveBeenCalledTimes(1);
    expect(repriceAlertSpy).toHaveBeenCalledWith(expect.objectContaining({ itemId: dupB }));
    const [row] = await sql<{ qty: number }[]>`
      select qty from org_addons where stripe_item_id = ${dupB}`;
    expect(row?.qty).toBe(9);
  });

  it("a rider Stripe has ALREADY moved onto the target claims it — the claim answers to live state", async () => {
    // Pins the CONVERGED BRANCH's `targetClaimed = true`. Neither payload names
    // the target, so the opening scan claims nothing and only the live read can
    // discover that A is already there. This is the benefit round 4 advertised
    // in a comment and left unpinned.
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const a = riderItem(dupA, proEntry.lookupKey, 1, STALE_PRICE_ID);
    const b = riderItem(dupB, proEntry.lookupKey, 3, STALE_PRICE_ID);
    liveItems[dupA] = {
      ...(liveItems[dupA] as object),
      price: { id: livePriceFor(proEntry.lookupKey), lookup_key: proEntry.lookupKey },
    };
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});

    await processStripeEvent(updatedEvent(stripeSubId, walletId, [a, b]));
    logged.mockRestore();

    expect(itemUpdateSpy).not.toHaveBeenCalled();
    expect(repriceAlertSpy).toHaveBeenCalledTimes(1);
    expect(repriceAlertSpy).toHaveBeenCalledWith(expect.objectContaining({ itemId: dupB }));
  });

  it("a rider that IS on the target is never alerted as a duplicate, however the claim was taken", async () => {
    // Pins the ORDER of the converged check against the duplicate check. The
    // payload claims the target for A, but A has since moved off it and B is
    // the item Stripe now has on it. A stale claim must not turn B — precisely
    // the item that is already correct — into a duplicate alert.
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const a = riderItem(dupA, proEntry.lookupKey, 1);
    const b = riderItem(dupB, proEntry.lookupKey, 4, STALE_PRICE_ID);
    liveItems[dupA] = {
      ...(liveItems[dupA] as object),
      price: { id: "price_a_moved_away", lookup_key: proEntry.lookupKey },
    };
    liveItems[dupB] = {
      ...(liveItems[dupB] as object),
      price: { id: livePriceFor(proEntry.lookupKey), lookup_key: proEntry.lookupKey },
    };
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});

    await processStripeEvent(updatedEvent(stripeSubId, walletId, [a, b]));
    logged.mockRestore();

    expect(itemUpdateSpy).not.toHaveBeenCalled();
    expect(repriceAlertSpy).not.toHaveBeenCalled();
    const [row] = await sql<{ qty: number }[]>`
      select qty from org_addons where stripe_item_id = ${dupB}`;
    expect(row?.qty).toBe(4);
  });

  it("an item deleted between emission and processing is a benign race, not an alert", async () => {
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const item = riderItem(riderId, proEntry.lookupKey, 2, STALE_PRICE_ID);
    const gone = Object.assign(new Error("No such subscription item"), {
      code: "resource_missing",
    });
    itemRetrieveSpy.mockRejectedValue(gone);
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});

    await convergeOrgAddonPrices(subFor(stripeSubId, [planItem, item]), walletId);

    expect(itemUpdateSpy).not.toHaveBeenCalled();
    // There is nothing left to re-price, so paging a human would be noise.
    expect(logged).not.toHaveBeenCalled();
    expect(repriceAlertSpy).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  // -------------------------------------------------------------------------
  // Review fix round 1 — a failed convergence must be OBSERVABLE. There is no
  // retry and no sweep (#332), and this runs only on subscription.updated, so a
  // group that never changes plan again never re-converges. A log nobody reads
  // is not a safety net for the load-bearing $9/$19 split.
  // -------------------------------------------------------------------------

  it("ALERTS staff when the catalog cannot name a price, with the identifiers to act on", async () => {
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    pricesListSpy.mockResolvedValue({ data: [] }); // stripe:sync never run here
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});
    const day = pinnedDay();

    await processStripeEvent(
      updatedEvent(stripeSubId, walletId, [riderItem(riderId, proEntry.lookupKey, 2)]),
    );
    expect(staffAlertDrops(logged, vi.mocked(captureError)), "the alert was queued, not dropped").toEqual({ logged: 0, issues: 0 });
    logged.mockRestore();

    // No item could be named before the catalog failed, so the key's item part is "plan".
    expect(await staffRows(REPRICE_KIND, "subscription", walletId)).toEqual([repriceRow(walletId, "plan", day)]);
    expect(repriceAlertSpy).toHaveBeenCalledTimes(1);
    expect(repriceAlertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        itemId: null,
        subscriptionId: walletId,
        stripeSubscriptionId: stripeSubId,
        // The plan is KNOWN here — resolveOrgAddonPriceId throws after the plan
        // row has been read — and it is what tells a responder which plan's
        // rider price to expect. "unknown" is reserved for the case where the
        // plan read itself is what failed.
        planKey: "pro",
      }),
    );
  });

  it("the alert reports the price STRIPE holds, not the stale event's", async () => {
    // An out-of-order delivery names a price the item has since left. The
    // payload is a snapshot; `live` is the truth, and `currentPriceId` is the
    // field a responder acts on.
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const stale = riderItem(riderId, proEntry.lookupKey, 2, "price_the_event_remembers");
    liveItems[riderId] = {
      ...(liveItems[riderId] as object),
      price: { id: "price_stripe_actually_holds", lookup_key: proEntry.lookupKey },
    };
    itemUpdateSpy.mockRejectedValue(new Error("nope"));
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});

    await convergeOrgAddonPrices(subFor(stripeSubId, [planItem, stale]), walletId);
    logged.mockRestore();

    expect(repriceAlertSpy).toHaveBeenCalledWith(
      expect.objectContaining({ currentPriceId: "price_stripe_actually_holds" }),
    );
  });

  it("ALERTS staff when Stripe REJECTS THE CURRENCY — the #191 class, logged and not thrown", async () => {
    // The rider prices carry currency_options for eur/gbp/inr/aud. A group
    // whose subscription currency is outside that set has the item update
    // rejected outright, and the group then sits on the wrong rate for ever.
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    itemUpdateSpy.mockRejectedValue(
      Object.assign(
        new Error(
          "The price specified has unit_amount_decimal in currency jpy, " +
            "but the subscription is in currency usd.",
        ),
        { code: "price_currency_mismatch", type: "StripeInvalidRequestError" },
      ),
    );
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});
    const day = pinnedDay();

    // Never throws: a rejected currency must not fail the whole webhook.
    await expect(
      processStripeEvent(
        updatedEvent(stripeSubId, walletId, [
          riderItem(riderId, proEntry.lookupKey, 2, STALE_PRICE_ID),
        ]),
      ),
    ).resolves.toBeUndefined();

    expect(logged.mock.calls.some((c) => logCallIncludes(c, riderId))).toBe(true);
    expect(staffAlertDrops(logged, vi.mocked(captureError)), "the alert was queued, not dropped").toEqual({ logged: 0, issues: 0 });
    logged.mockRestore();

    expect(await staffRows(REPRICE_KIND, "subscription", walletId)).toEqual([repriceRow(walletId, riderId, day)]);
    expect(repriceAlertSpy).toHaveBeenCalledTimes(1);
    expect(repriceAlertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        subscriptionId: walletId,
        itemId: riderId,
        currentPriceId: STALE_PRICE_ID,
        expectedPriceId: livePriceFor(proEntry.lookupKey),
        reason: expect.stringContaining("currency"),
      }),
    );

    // …and the rows still reconciled: only the RATE is stale.
    const [row] = await sql<{ qty: number; status: string }[]>`
      select qty, status from org_addons where stripe_item_id = ${riderId}`;
    expect(row).toMatchObject({ qty: 2, status: "active" });
  });

  it("stays silent when STAFF_ALERT_EMAIL is unset — the gate comes before the render", async () => {
    vi.stubEnv("STAFF_ALERT_EMAIL", "");
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    pricesListSpy.mockResolvedValue({ data: [] });
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});

    await processStripeEvent(
      updatedEvent(stripeSubId, walletId, [riderItem(riderId, proEntry.lookupKey, 2)]),
    );
    expect(staffAlertDrops(logged, vi.mocked(captureError)), "unset is not a drop").toEqual({ logged: 0, issues: 0 });
    logged.mockRestore();
    expect(repriceAlertSpy).not.toHaveBeenCalled();
    expect(await staffRows(REPRICE_KIND, "subscription", walletId), "no row, to any recipient").toHaveLength(0);
  });

  it("a failing ALERT can never be what breaks the webhook", async () => {
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    pricesListSpy.mockResolvedValue({ data: [] });
    repriceAlertSpy.mockImplementation(() => {
      throw new Error("the alert builder failed");
    });
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});

    // Telemetry on a failure path must never turn "the rate is stale" into
    // "the webhook fails and Stripe retries it for ever".
    await expect(
      processStripeEvent(
        updatedEvent(stripeSubId, walletId, [riderItem(riderId, proEntry.lookupKey, 2)]),
      ),
    ).resolves.toBeUndefined();
    // The lost page is logged and opens a Sentry issue (Q1), and nothing was queued.
    expect(staffAlertDrops(logged, vi.mocked(captureError)), "one drop, seen").toEqual({ logged: 1, issues: 1 });
    logged.mockRestore();
    expect(await staffRows(REPRICE_KIND, "subscription", walletId)).toHaveLength(0);

    const [row] = await sql<{ qty: number }[]>`
      select qty from org_addons where stripe_item_id = ${riderId}`;
    expect(row?.qty).toBe(2);
  });

  it("maybeAlertOrgRepriceFailed resolves rather than throwing when the render throws", async () => {
    repriceAlertSpy.mockImplementation(() => {
      throw new Error("the alert builder failed");
    });
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});
    const groupId = randomUUID();
    await expect(
      maybeAlertOrgRepriceFailed({
        subscriptionId: groupId,
        stripeSubscriptionId: "sub",
        planKey: "pro",
        itemId: "si",
        currentPriceId: "p1",
        expectedPriceId: "p2",
        reason: "test",
      }),
    ).resolves.toBeNull();
    expect(staffAlertDrops(logged, vi.mocked(captureError)), "one drop, seen").toEqual({ logged: 1, issues: 1 });
    logged.mockRestore();
    expect(await staffRows(REPRICE_KIND, "subscription", groupId)).toHaveLength(0);
    // Positive pair: the same call with the real builder queues the page.
    repriceAlertSpy.mockImplementation(realBuilders.reprice!);
    const day = pinnedDay();
    await expect(
      maybeAlertOrgRepriceFailed({
        subscriptionId: groupId,
        stripeSubscriptionId: "sub",
        planKey: "pro",
        itemId: "si",
        currentPriceId: "p1",
        expectedPriceId: "p2",
        reason: "test",
      }),
    ).resolves.toEqual(expect.any(String));
    expect(await staffRows(REPRICE_KIND, "subscription", groupId)).toEqual([repriceRow(groupId, "si", day)]);
  });

  it("a CANCELED subscription is skipped — no update attempt, no alert, no noise", async () => {
    // Stripe emits a final `updated` carrying status canceled just before
    // `deleted`. Re-pricing an item on a dead subscription fails, and alerting
    // about a group that is leaving anyway is noise, not signal.
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});
    const sub = subFor(stripeSubId, [planItem, riderItem(riderId, proEntry.lookupKey, 2)]);
    (sub as { status?: string }).status = "canceled";

    await convergeOrgAddonPrices(sub, walletId);

    expect(pricesListSpy).not.toHaveBeenCalled();
    expect(itemRetrieveSpy).not.toHaveBeenCalled();
    expect(itemUpdateSpy).not.toHaveBeenCalled();
    expect(repriceAlertSpy).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Staff-set extra-organisation places
// ---------------------------------------------------------------------------------------------------------------------------------

/** The Pro rider on a cadence, as the SEED declares it (config/stripe-plans.json), never as the code under test reads it: its lookup
 *  key is what a created item carries, and its unit amount is the price the audit row and the email must state. */
function seedRider(interval: "month" | "year") {
  const e = stripePlansSeed.org_addons.find((r) => r.plan_key === "pro" && r.price.interval === interval);
  if (!e) throw new Error(`the seed has no ${interval} Pro rider`);
  return e;
}

/** How the next keyed rider write goes wrong on the wire (`statefulStripe(...).fail`):
 *  - `drop`: Stripe runs it and keeps its answer under the key, and the connection drops before the answer arrives ("apply, then drop
 *    the answer");
 *  - `late`: the first send is still running at Stripe when the SDK's re-send is answered 409; it lands when the test calls `land()`;
 *  - `lost`: it never reached Stripe — nothing ran, nothing is kept under the key. */
type WireFault = "drop" | "late" | "lost";

const connectionDropped = () => Object.assign(new Error("socket hang up"), { type: "StripeConnectionError" });
const resendInProgress = () =>
  Object.assign(new Error("A request with this key is in progress."), { type: "StripeIdempotencyError", statusCode: 409 });

/** A stand-in for the group's Stripe subscription that REMEMBERS: `retrieve` answers what the writes before it left, so a sequence of
 *  staff changes reads each one's result, as Stripe would. Riders are recognised by the cadence's seed lookup key.
 *
 *  Keyed writes behave as Stripe's idempotency does: a key seen before is answered from the store with nothing run again (a different
 *  body under it is refused 400), and a key whose first send is still running is answered 409. `charges()` lists every raise that RAN
 *  and billed (a proration other than `none`, upwards) — what the payer was charged, however many sends carried it. */
function statefulStripe(
  stripeSubId: string,
  interval: "month" | "year",
  riders: { id: string; quantity: number }[] = [],
  periodStart: number | null = PERIOD_1,
  /** How many organisations the PLAN item bills. */
  planQuantity = 1,
  /** The plan price's scheme: tiered, as every group's is, or a legacy per-unit one that cannot bill more than one organisation. */
  planScheme: "tiered" | "per_unit" = "tiered",
) {
  let planQty = planQuantity;
  const planNow = () => {
    const base = planItemOn(interval, periodStart) as unknown as { price: Record<string, unknown> };
    return { ...base, quantity: planQty, price: { ...base.price, billing_scheme: planScheme } } as unknown as Stripe.SubscriptionItem;
  };
  const items = new Map<string, Stripe.SubscriptionItem>();
  const key = seedRider(interval).price.lookup_key;
  for (const r of riders) items.set(r.id, orgAddonItem(r.id, key, r.quantity, { feature_key: "orgs.max_owned" }));
  let n = 0;
  const held = () => [...items.values()].reduce((s, it) => s + (it.quantity ?? 0), 0);
  const charges: { from: number; to: number; proration: unknown; key: string | undefined }[] = [];
  // What Stripe bills, line by line (`invoices()`, `pending()`): an `always_invoice` write is invoiced at once together with every
  // pending line; `create_prorations` leaves its lines pending for the next invoice; `none` bills nothing. A line is an item and how
  // far it moved — a negative one on the plan item is the credit for the seats it gave up.
  type Line = { item: "plan" | "rider"; delta: number };
  // What one organisation costs on each item over the rest of the period, in minor units: the same by default (a place is priced as
  // the marginal plan seat), so a combined raise's invoice nets to nothing. A test sets its own (`priceUnits`).
  let units = { plan: 1000, rider: 1000 };
  const totalOf = (lines: Line[]) => lines.reduce((n, l) => n + l.delta * units[l.item], 0);
  const invoices: Line[][] = [];
  let pending: Line[] = [];
  // The same pending lines as the customer's invoice items, each with an id and the amount it will bill (`invoiceItems.list`).
  let pendingItems: { id: string; amount: number }[] = [];
  let itemSeq = 0;
  const bill = (proration: unknown, lines: Line[]) => {
    const moved = lines.filter((l) => l.delta !== 0);
    if (moved.length === 0 || proration === undefined || proration === "none") return;
    if (proration === "always_invoice") {
      invoices.push([...pending, ...moved]);
      pending = [];
      pendingItems = [];
    } else {
      pending.push(...moved);
      for (const l of moved) pendingItems.push({ id: `ii_${++itemSeq}`, amount: l.delta * units[l.item] });
    }
  };
  const kept = new Map<string, { body: string; answer: unknown }>();
  let running: { key: string; land: () => void } | null = null;
  const faults: WireFault[] = [];
  /** Runs one rider write as Stripe would, with its key and any fault queued for it. */
  const wire = (
    body: Record<string, unknown>,
    opts: { idempotencyKey?: string } | undefined,
    run: () => unknown,
  ): unknown => {
    const k = opts?.idempotencyKey;
    const text = JSON.stringify(body);
    if (k && running?.key === k) throw resendInProgress();
    if (k && kept.has(k)) {
      const prior = kept.get(k)!;
      if (prior.body !== text) {
        throw Object.assign(new Error("Keys for idempotent requests can only be used with the same parameters."), {
          type: "StripeIdempotencyError",
          statusCode: 400,
        });
      }
      return prior.answer;
    }
    const billed = () => {
      const before = held();
      const answer = run();
      const p = body.proration_behavior;
      if (p !== undefined && p !== "none" && held() > before) charges.push({ from: before, to: held(), proration: p, key: k });
      if (k) kept.set(k, { body: text, answer });
      return answer;
    };
    const fault = k ? faults.shift() : undefined;
    if (fault === "lost") throw connectionDropped();
    if (fault === "late") {
      running = {
        key: k!,
        land: () => {
          running = null;
          billed();
        },
      };
      throw resendInProgress();
    }
    const answer = billed();
    if (fault === "drop") throw connectionDropped();
    return answer;
  };
  retrieveSpy.mockImplementation(async () => ({
    id: stripeSubId,
    currency: "usd",
    customer: "cus_stateful",
    items: { data: [planNow(), ...items.values()] },
  }));
  invoiceItemsListSpy.mockImplementation(() => ({
    async *[Symbol.asyncIterator]() {
      for (const ii of pendingItems) yield { ...ii };
    },
  }));
  // One update of the subscription carries any of its items, all billed together under one proration (the combined raise): the plan item by id, a rider by id, or a NEW rider by price.
  subUpdateSpy.mockImplementation(
    async (
      _id: string,
      p: {
        items?: { id?: string; quantity: number; price?: string; metadata?: Record<string, string> }[];
        proration_behavior?: string;
        expand?: string[];
      },
      opts?: { idempotencyKey?: string },
    ) =>
      wire({ op: "subscription", ...p }, opts, () => {
        const lines: Line[] = [];
        for (const it of p.items ?? []) {
          if (it.id === "si_plan") {
            lines.push({ item: "plan", delta: it.quantity - planQty });
            planQty = it.quantity;
          } else if (it.id) {
            const cur = items.get(it.id);
            if (!cur) throw new Error(`no item ${it.id}`);
            lines.push({ item: "rider", delta: it.quantity - (cur.quantity ?? 0) });
            (cur as { quantity: number }).quantity = it.quantity;
          } else {
            const id = `si_rider_${++n}_${uniq()}`;
            items.set(id, orgAddonItem(id, key, it.quantity, it.metadata ?? {}));
            lines.push({ item: "rider", delta: it.quantity });
          }
        }
        bill(p.proration_behavior, lines);
        // `latest_invoice`, expanded when asked: the subscription's newest invoice — the one this write cut, when it cut one; otherwise
        // the one that opened the period, which billed the plan item in full.
        const last = invoices.at(-1);
        const latest = last
          ? { id: `in_${invoices.length}`, total: totalOf(last) }
          : { id: "in_period_open", total: planQuantity * units.plan };
        return {
          id: stripeSubId,
          items: { data: [planNow(), ...items.values()] },
          ...(p.expand?.includes("latest_invoice") ? { latest_invoice: latest } : {}),
        };
      }),
  );
  itemCreateSpy.mockImplementation(
    async (p: { quantity: number; metadata?: Record<string, string> }, opts?: { idempotencyKey?: string }) =>
      wire({ op: "create", ...p }, opts, () => {
        const id = `si_rider_${++n}_${uniq()}`;
        items.set(id, orgAddonItem(id, key, p.quantity, p.metadata ?? {}));
        bill((p as { proration_behavior?: string }).proration_behavior, [{ item: "rider", delta: p.quantity }]);
        return { id };
      }),
  );
  itemUpdateSpy.mockImplementation(async (id: string, p: { quantity: number }, opts?: { idempotencyKey?: string }) =>
    wire({ op: "update", id, ...p }, opts, () => {
      const it = items.get(id);
      if (!it) throw new Error(`no item ${id}`);
      bill((p as { proration_behavior?: string }).proration_behavior, [{ item: "rider", delta: p.quantity - (it.quantity ?? 0) }]);
      (it as { quantity: number }).quantity = p.quantity;
      return it;
    }),
  );
  itemDelSpy.mockImplementation(async (id: string, p?: { proration_behavior?: string }) => {
    bill(p?.proration_behavior, [{ item: "rider", delta: -(items.get(id)?.quantity ?? 0) }]);
    items.delete(id);
    return { id, deleted: true };
  });
  return {
    held,
    count: () => items.size,
    planQuantity: () => planQty,
    charges: () => [...charges],
    /** Every invoice Stripe cut at a write, with its lines; and the lines left pending for the next invoice. */
    invoices: () => invoices.map((lines) => [...lines]),
    pending: () => [...pending],
    /** Price one organisation on each item (minor units over the rest of the period). */
    priceUnits: (u: { plan: number; rider: number }) => {
      units = u;
    },
    /** Make the next keyed write go wrong this way. */
    fail: (f: WireFault) => faults.push(f),
    /** The `late` send finishes at Stripe now. */
    land: () => {
      if (!running) throw new Error("no send is running");
      running.land();
    },
  };
}

/** Every Stripe write the staff path made, in order, as (method, quantity, params). */
function stripeWrites(): {
  op: "create" | "update" | "del" | "subscription";
  quantity?: number;
  params: Record<string, unknown>;
  opts?: unknown;
}[] {
  const all: {
    op: "create" | "update" | "del" | "subscription";
    order: number;
    quantity?: number;
    params: Record<string, unknown>;
    opts?: unknown;
  }[] = [];
  itemCreateSpy.mock.calls.forEach((c, i) => {
    const p = c[0] as Record<string, unknown>;
    all.push({ op: "create", order: itemCreateSpy.mock.invocationCallOrder[i]!, quantity: p.quantity as number, params: p, opts: c[1] });
  });
  itemUpdateSpy.mock.calls.forEach((c, i) => {
    const p = c[1] as Record<string, unknown>;
    all.push({ op: "update", order: itemUpdateSpy.mock.invocationCallOrder[i]!, quantity: p.quantity as number, params: p, opts: c[2] });
  });
  itemDelSpy.mock.calls.forEach((c, i) => {
    all.push({ op: "del", order: itemDelSpy.mock.invocationCallOrder[i]!, params: (c[1] ?? {}) as Record<string, unknown> });
  });
  // A write of the subscription itself: the plan item's sync, its put-back, and the combined raise over the cap.
  subUpdateSpy.mock.calls.forEach((c, i) => {
    all.push({
      op: "subscription",
      order: subUpdateSpy.mock.invocationCallOrder[i]!,
      params: (c[1] ?? {}) as Record<string, unknown>,
      opts: c[2],
    });
  });
  return all
    .sort((a, b) => a.order - b.order)
    .map((w) => {
      const { order, ...rest } = w;
      void order;
      return rest;
    });
}

async function placesAudits(orgId: string) {
  return sql<{ id: string; actor_id: string; detail: Record<string, unknown>; xmin: string }[]>`
    select id, actor_id, detail, xmin::text as xmin from staff_audit_log
     where action = 'extra_org_places_set' and target_type = 'org' and target_id = ${orgId}
     order by chain_seq`;
}

async function placesEmails(auditIds: string[]) {
  if (auditIds.length === 0) return [];
  return sql<{ ref_id: string; recipient_user_id: string | null; transactional: boolean; xmin: string }[]>`
    select ref_id, recipient_user_id, transactional, xmin::text as xmin from email_outbox
     where kind = 'extra_org_places_changed' and ref_type = 'extra_org_places' and ref_id in ${sql(auditIds)}
     order by created_at, id`;
}

async function placesPaid(groupId: string): Promise<number> {
  const [row] = await sql<{ n: number }[]>`select extra_org_places_paid as n from subscriptions where id = ${groupId}`;
  return row!.n;
}

/** The billing period the paid mark belongs to (unix seconds), or null. */
async function placesPaidPeriod(groupId: string): Promise<number | null> {
  const [row] = await sql<{ p: string | null }[]>`
    select extract(epoch from extra_org_places_paid_period_start)::bigint::text as p from subscriptions where id = ${groupId}`;
  return row!.p === null ? null : Number(row!.p);
}

/** The raise kept on the group row for a retry, or null. */
async function raiseIntentOf(groupId: string): Promise<unknown> {
  const [row] = await sql<{ i: unknown }[]>`select extra_org_places_raise_intent as i from subscriptions where id = ${groupId}`;
  return row!.i;
}

/** The idempotency keys the staff path sent its rider raises under, in order. */
function raiseKeys(): string[] {
  return stripeWrites()
    .map((w) => (w.opts as { idempotencyKey?: string } | undefined)?.idempotencyKey)
    .filter((k): k is string => typeof k === "string");
}

/** The premise "this period has already been charged for `n` places": the mark, stamped with the period it was charged in. */
async function markPaid(groupId: string, n: number, periodStart = PERIOD_1): Promise<void> {
  await sql`update subscriptions set extra_org_places_paid = ${n}, extra_org_places_paid_period_start = to_timestamp(${periodStart})
             where id = ${groupId}`;
}

/** A paid invoice for the group's Stripe subscription, as the webhook delivers it: a plan line, and a line per rider item, each
 *  billing the period that starts at `periodStart` (the captured payloads' shape: the price with its lookup key, and the item it
 *  was cut from on `parent.subscription_item_details`). */
function paidInvoice(
  stripeSubId: string,
  reason: string,
  periodStart: number,
  riders: { itemId: string; quantity: number; lookupKey?: string | null; proration?: boolean }[],
  interval: "month" | "year" = "month",
): Stripe.Event {
  const line = (itemId: string, quantity: number, price: { id: string; lookup_key: string | null }, proration = false) => ({
    object: "line_item",
    quantity,
    period: { start: periodStart, end: periodStart + 2_678_400 },
    price,
    proration,
    parent: {
      type: "subscription_item_details",
      subscription_item_details: { proration, subscription: stripeSubId, subscription_item: itemId },
    },
  });
  return {
    id: `evt_${uniq()}`,
    type: "invoice.payment_succeeded",
    data: {
      object: {
        id: `in_${uniq()}`,
        billing_reason: reason,
        parent: { subscription_details: { subscription: stripeSubId } },
        lines: {
          data: [
            line("si_plan", 1, { id: `price_plan_${interval}`, lookup_key: interval === "year" ? "seazn_plan_annual" : "seazn_plan_monthly" }),
            ...riders.map((r) =>
              line(
                r.itemId,
                r.quantity,
                { id: `price_${r.itemId}`, lookup_key: r.lookupKey === undefined ? seedRider(interval).price.lookup_key : r.lookupKey },
                r.proration ?? false,
              ),
            ),
          ],
        },
      },
    },
  } as unknown as Stripe.Event;
}

async function payerOf(groupId: string): Promise<string> {
  const [row] = await sql<{ owner_user_id: string }[]>`select owner_user_id from subscriptions where id = ${groupId}`;
  return row!.owner_user_id;
}

/** A deferred trigger that fails the COMMIT of any transaction inserting a places audit row for `orgId`, so the failure lands after
 *  every statement — and after Stripe — has run. Returns its remover. */
async function failPlacesCommit(orgId: string): Promise<() => Promise<void>> {
  const fn = `t6_boom_${uniq()}`;
  await sql.unsafe(`create function ${fn}() returns trigger language plpgsql as $$ begin raise exception 'refused at commit'; end $$`);
  await sql.unsafe(
    `create constraint trigger ${fn} after insert on staff_audit_log deferrable initially deferred for each row ` +
      `when (new.action = 'extra_org_places_set' and new.target_id = '${orgId}') execute function ${fn}()`,
  );
  return async () => {
    await sql.unsafe(`drop trigger if exists ${fn} on staff_audit_log`);
    await sql.unsafe(`drop function if exists ${fn}()`);
  };
}

const REASON = "Agreed on a call: two more clubs this season";

describe("placesPaidThisPeriod — a paid mark counts only in the billing period it was charged in", () => {
  const at = (s: number) => new Date(s * 1000);
  const rows: [string, number, Date | null, number | null, number][] = [
    ["the same period", 3, at(PERIOD_1), PERIOD_1, 3],
    ["another period", 3, at(PERIOD_1), PERIOD_2, 0],
    ["no period stamped (every row before its first charge)", 3, null, PERIOD_1, 0],
    ["a bill that reports no period", 3, at(PERIOD_1), null, 0],
  ];
  it.each(rows)("%s", (_, mark, stamp, period, want) => {
    expect(placesPaidThisPeriod(mark, stamp, period)).toBe(want);
  });
});

describe.skipIf(!HAS_DB)("staff-set extra organisation places — staffSetExtraOrgPlaces", () => {
  let staffUserId: string;
  beforeAll(async () => {
    staffUserId = await makeUser();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it("a monthly raise prorates onto the next invoice, writes one audit row and one payer email in the SAME transaction, and sets the paid mark", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const stripe = statefulStripe(stripeSubId, "month");
    const nowMs = Date.UTC(2026, 10, 23, 12, 0, 0);

    const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs });

    expect(res).toEqual({ subscriptionId: walletId, previous: 0, extraOrgs: 2, charged: true, timing: "next_invoice" });
    const writes = stripeWrites();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      op: "create",
      quantity: 2,
      params: { proration_behavior: "create_prorations", proration_date: nowMs / 1000, metadata: { feature_key: "orgs.max_owned" } },
      opts: { idempotencyKey: `extra-org-places:${walletId}:0:2:${nowMs / 1000}` },
    });
    expect(writes[0]!.params).not.toHaveProperty("payment_behavior");
    // One organisation, within the plan's cap: nobody moves onto a paid place, so the plan item is not touched.
    expect(subUpdateSpy).not.toHaveBeenCalled();
    expect(stripe.held()).toBe(2);
    expect(await placesPaid(walletId)).toBe(2);
    // …for the period the plan item is in: a mark from any other period counts as unpaid.
    expect(await placesPaidPeriod(walletId)).toBe(PERIOD_1);

    const audits = await placesAudits(orgId);
    expect(audits).toHaveLength(1);
    expect(audits[0]!.actor_id).toBe(staffUserId);
    expect(audits[0]!.detail).toEqual({
      subscription_id: walletId,
      previous: 0,
      next: 2,
      interval: "month",
      price_minor: seedRider("month").price.unit_amount,
      currency: "usd",
      charged: true,
      reason: REASON,
    });
    const emails = await placesEmails(audits.map((a) => a.id));
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({ recipient_user_id: await payerOf(walletId), transactional: true });
    // One transaction: the email row and the audit row were written by the same one (a mutant that queues the email after the commit,
    // on the pool, writes it in another).
    expect(emails[0]!.xmin).toBe(audits[0]!.xmin);
    // The real writer's row reaches the org's Adjustments log (/admin/orgs/[id]) as an add-on change with its reason.
    const log = await adjustmentsForOrg(orgId);
    expect(log.map((e) => [e.action, e.category, e.reason])).toEqual([["extra_org_places_set", "addon", REASON]]);
  });

  it("a yearly raise is invoiced and charged at once, refusing an incomplete payment", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    statefulStripe(stripeSubId, "year");

    const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 1, reason: REASON });

    expect(res).toMatchObject({ charged: true, timing: "now", extraOrgs: 1 });
    const writes = stripeWrites();
    expect(writes).toHaveLength(1);
    expect(writes[0]!.params).toMatchObject({ proration_behavior: "always_invoice", payment_behavior: "error_if_incomplete" });
    expect(pricesListSpy).toHaveBeenCalledWith(expect.objectContaining({ lookup_keys: [seedRider("year").price.lookup_key] }));
    const [audit] = await placesAudits(orgId);
    expect(audit!.detail).toMatchObject({ interval: "year", price_minor: seedRider("year").price.unit_amount, charged: true });
    expect(await placesPaid(walletId)).toBe(1);
  });

  it("a yearly raise with a declining card is refused 409 card_declined: no audit row, no email, the paid mark unchanged", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const stripe = statefulStripe(stripeSubId, "year");
    itemCreateSpy.mockRejectedValueOnce(
      Object.assign(new Error("Your card was declined."), { type: "StripeCardError", statusCode: 402, code: "card_declined" }),
    );

    const err = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 1, reason: REASON }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 409, code: "card_declined" });
    expect(await placesAudits(orgId)).toEqual([]);
    expect(
      await sql`select 1 from email_outbox where kind = 'extra_org_places_changed' and recipient_user_id = ${await payerOf(walletId)}`,
    ).toHaveLength(0);
    expect(await placesPaid(walletId)).toBe(0);
    expect(stripe.held()).toBe(0);
  });

  it("a yearly raise the payer's bank wants confirmed is refused 409 authentication_required, not card_declined: nothing written (D9-3)", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const stripe = statefulStripe(stripeSubId, "year");
    // The sandbox's own answer for pm_card_authenticationRequired under error_if_incomplete (2026-11-23).
    itemCreateSpy.mockRejectedValueOnce(
      Object.assign(new Error("Payment for this subscription requires additional user action."), {
        type: "StripeCardError",
        statusCode: 402,
        code: "subscription_payment_intent_requires_action",
      }),
    );

    const err = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 1, reason: REASON }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 409, code: "authentication_required" });
    expect((err as HttpError).message).toBe(
      "The payer's bank asked to confirm this payment. Nothing was charged and the places were not changed. Ask the payer to confirm payments are possible from their device, or to use another card, then try again.",
    );
    expect(await placesAudits(orgId)).toEqual([]);
    expect(
      await sql`select 1 from email_outbox where kind = 'extra_org_places_changed' and recipient_user_id = ${await payerOf(walletId)}`,
    ).toHaveLength(0);
    expect(await placesPaid(walletId)).toBe(0);
    expect(stripe.held()).toBe(0);
  });

  it("SEQUENCE: a second identical staff set writes nothing — no Stripe write, still one audit row and one email", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    statefulStripe(stripeSubId, "month");
    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON });
    vi.clearAllMocks();
    statefulStripe(stripeSubId, "month", [{ id: "si_kept", quantity: 2 }]);

    const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON });

    expect(res).toEqual({ subscriptionId: walletId, previous: 2, extraOrgs: 2, charged: false, timing: "none" });
    expect(stripeWrites()).toEqual([]);
    const audits = await placesAudits(orgId);
    expect(audits).toHaveLength(1);
    expect(await placesEmails(audits.map((a) => a.id))).toHaveLength(1);
    expect(await placesPaid(walletId)).toBe(2);
  });

  it("SEQUENCE: lower then raise back in one period charges nothing — both writes 'none', two audit rows, two emails", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const stripe = statefulStripe(stripeSubId, "month", [{ id: "si_three", quantity: 3 }]);
    await markPaid(walletId, 3);

    const down = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 1, reason: REASON });
    const up = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 3, reason: REASON });

    expect(down).toMatchObject({ previous: 3, extraOrgs: 1, charged: false, timing: "none" });
    expect(up).toMatchObject({ previous: 1, extraOrgs: 3, charged: false, timing: "none" });
    const writes = stripeWrites();
    expect(writes.map((w) => [w.op, w.quantity, w.params.proration_behavior])).toEqual([
      ["update", 1, "none"],
      ["update", 3, "none"],
    ]);
    expect(stripe.held()).toBe(3);
    const audits = await placesAudits(orgId);
    expect(audits.map((a) => [a.detail.previous, a.detail.next, a.detail.charged])).toEqual([
      [3, 1, false],
      [1, 3, false],
    ]);
    expect(await placesEmails(audits.map((a) => a.id))).toHaveLength(2);
    expect(await placesPaid(walletId)).toBe(3);
  });

  it("SEQUENCE: a second staff change (raise 1 -> 2) charges only the new place", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    statefulStripe(stripeSubId, "month");
    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 1, reason: REASON, nowMs: 1_800_000_000_000 });
    expect(await placesPaid(walletId)).toBe(1);

    const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs: 1_800_000_600_000 });

    expect(res).toMatchObject({ previous: 1, extraOrgs: 2, charged: true, timing: "next_invoice" });
    const writes = stripeWrites();
    expect(writes).toHaveLength(2);
    // The second change resizes the ONE item from 1 to 2: Stripe prorates the difference, the one new place.
    expect(writes[1]).toMatchObject({
      op: "update",
      quantity: 2,
      params: { proration_behavior: "create_prorations", proration_date: 1_800_000_600 },
      opts: { idempotencyKey: `extra-org-places:${walletId}:1:2:1800000600` },
    });
    expect(await placesPaid(walletId)).toBe(2);
  });

  it("R1: a raise past places already paid this period restores those free first, then bills only the rest", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    statefulStripe(stripeSubId, "month", [{ id: "si_one", quantity: 1 }]);
    await markPaid(walletId, 2);

    const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 3, reason: REASON, nowMs: 1_800_000_000_000 });

    expect(res).toMatchObject({ previous: 1, extraOrgs: 3, charged: true });
    expect(stripeWrites()).toEqual([
      { op: "update", quantity: 2, params: { quantity: 2, proration_behavior: "none" }, opts: undefined },
      {
        op: "update",
        quantity: 3,
        params: { quantity: 3, proration_behavior: "create_prorations", proration_date: 1_800_000_000 },
        opts: { idempotencyKey: `extra-org-places:${walletId}:2:3:1800000000` },
      },
    ]);
    expect(await placesPaid(walletId)).toBe(3);
  });

  it("lowering to 0 deletes the rider with no refund, records it, and leaves the paid mark", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const stripe = statefulStripe(stripeSubId, "month", [{ id: "si_two", quantity: 2 }]);
    await markPaid(walletId, 2);

    const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 0, reason: REASON });

    expect(res).toMatchObject({ previous: 2, extraOrgs: 0, charged: false, timing: "none" });
    expect(stripeWrites()).toEqual([{ op: "del", params: { proration_behavior: "none" } }]);
    expect(stripe.count()).toBe(0);
    const audits = await placesAudits(orgId);
    expect(audits).toHaveLength(1);
    expect(await placesEmails(audits.map((a) => a.id))).toHaveLength(1);
    expect(await placesPaid(walletId)).toBe(2);
  });

  it("a reduction below the places in use is refused 423, with nothing written", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    // proBase + 3 live organisations stand on 3 riders.
    await addFillerOrgs(walletId, proBase + 2);
    statefulStripe(stripeSubId, "month", [{ id: "si_three", quantity: 3 }]);

    const err = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON }).catch((e: unknown) => e);

    expect(err).toMatchObject({ status: 423 });
    expect(stripeWrites()).toEqual([]);
    expect(await placesAudits(orgId)).toEqual([]);
  });

  it("refuses before Stripe: 422 a count out of range, 404 no such org, 409 a group with no live subscription or no rider", async () => {
    for (const bad of [-1, MAX_EXTRA_ORGS + 1, 1.5]) {
      await expect(staffSetExtraOrgPlaces({ staffUserId, orgId: randomUUID(), count: bad, reason: REASON })).rejects.toMatchObject({
        status: 422,
      });
    }
    await expect(staffSetExtraOrgPlaces({ staffUserId, orgId: randomUUID(), count: 1, reason: REASON })).rejects.toMatchObject({
      status: 404,
    });
    const community = await createOrgForUser(await makeUser(), `Org Addon Community ${uniq()}`);
    await expect(staffSetExtraOrgPlaces({ staffUserId, orgId: community.id, count: 1, reason: REASON })).rejects.toMatchObject({
      status: 409,
      message: "Extra organisations require an active paid subscription.",
    });
    const { orgId, walletId } = await makeGroupOrg("pro");
    await sql`update subscriptions set stripe_subscription_id = ${`sub_stripe_${uniq()}`}, plan_key = 'community' where id = ${walletId}`;
    await expect(staffSetExtraOrgPlaces({ staffUserId, orgId, count: 1, reason: REASON })).rejects.toMatchObject({
      status: 409,
      message: "Extra organisations are not available on the community plan.",
    });
    expect(retrieveSpy).not.toHaveBeenCalled();
  });

  it("a commit failure after a raise Stripe answered puts the rider back, keeps the places as paid, and reports it", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    vi.stubEnv("STAFF_ALERT_EMAIL", "staff-alerts@test.local");
    const stripe = statefulStripe(stripeSubId, "month");
    const restore = await failPlacesCommit(orgId);
    const logged = vi.spyOn(log, "error");
    let err: unknown;
    try {
      err = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON }).catch((e: unknown) => e);
    } finally {
      await restore();
    }

    expect(err).toMatchObject({ status: 502 });
    // The 502 says only "put back"; WHY the change failed must reach the log, or nobody can find out (found driving the real page,
    // where the cause was otherwise silent).
    const causes = logged.mock.calls.filter((c) => /refused at commit/.test(String((c[0] as { err?: Error })?.err?.message)));
    expect(causes, "the failure's own cause is logged once").toHaveLength(1);
    expect(causes[0]![0]).toMatchObject({ orgId, subscriptionId: walletId, outcome: "accepted", restored: true });
    // Raised, then put back with nothing refunded.
    expect(stripeWrites().map((w) => [w.op, w.params.proration_behavior])).toEqual([
      ["create", "create_prorations"],
      ["del", "none"],
    ]);
    expect(stripe.held()).toBe(0);
    expect(await placesAudits(orgId)).toEqual([]);
    // Nor is the payer told of a change that did not happen: the notice rolled back with the change.
    expect(
      await sql`select 1 from email_outbox where kind = 'extra_org_places_changed' and recipient_user_id = ${await payerOf(walletId)}`,
    ).toHaveLength(0);
    // Stripe billed the two places for this period: a retry re-adds them free.
    expect(await placesPaid(walletId)).toBe(2);
    // Put right, and still reported: the payer was
    // charged for places nothing records until staff save again.
    expect(await staffRows("staff_billing_raise_unrecorded", "subscription", walletId)).toHaveLength(1);
    const issues = vi.mocked(captureError).mock.calls.filter((c) => (c[1] as { route?: string })?.route === "admin-extra-org-places");
    expect(issues).toHaveLength(1);
    expect(issues[0]![1]).toMatchObject({ extra: expect.objectContaining({ outcome: "accepted", restored: true }) });

    vi.clearAllMocks();
    const retry = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON });
    expect(retry).toMatchObject({ charged: false, timing: "none" });
    expect(stripeWrites().map((w) => w.params.proration_behavior)).toEqual(["none"]);
  });

  // A 409 or a 429 is what stripe-node's re-send of the keyed raise is answered while the first send still runs at Stripe: it says
  // nothing about the first send, so it is an unknown outcome like a dropped answer (`isStripeRefusal`), never "refused".
  const UNANSWERED = [
    ["no answer", () => Object.assign(new Error("socket hang up"), { type: "StripeConnectionError" })],
    [
      "a 409 to the re-send",
      () => Object.assign(new Error("A request with this key is in progress."), { type: "StripeIdempotencyError", statusCode: 409 }),
    ],
    ["a 429 to the re-send", () => Object.assign(new Error("Lock timeout."), { type: "StripeRateLimitError", statusCode: 429 })],
  ] as const;
  it.each(UNANSWERED)("a raise answered with %s is an unknown outcome: 502, the rider is checked, kept for the retry, and a human is told", async (_, fail) => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    vi.stubEnv("STAFF_ALERT_EMAIL", "staff-alerts@test.local");
    const stripe = statefulStripe(stripeSubId, "month");
    itemCreateSpy.mockRejectedValueOnce(fail());

    const err = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON }).catch((e: unknown) => e);

    expect(err).toMatchObject({ status: 502 });
    // Never the refusal's copy: Stripe did not say it changed nothing.
    expect((err as Error).message).not.toMatch(/refused/);
    expect(stripe.held()).toBe(0);
    expect(await placesAudits(orgId)).toEqual([]);
    expect(await placesPaid(walletId)).toBe(0);
    const reported = vi
      .mocked(captureError)
      .mock.calls.filter((c) => (c[1] as { route?: string })?.route === "admin-extra-org-places");
    expect(reported).toHaveLength(1);
    expect(reported[0]![1]).toMatchObject({
      // Not found at Stripe, so it may still land: nothing is claimed put back, and the raise is kept for the retry.
      extra: expect.objectContaining({ subscriptionId: walletId, stripeSubscriptionId: stripeSubId, outcome: "unknown", restored: false }),
    });
    expect(await raiseIntentOf(walletId)).toMatchObject({ previous: 0, from: 0, to: 2 });
    const alerts = await staffRows("staff_billing_raise_unrecorded", "subscription", walletId);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.subject).toBe(`Unrecorded Stripe raise: a staff change of extra organisation places (group ${walletId})`);
  });

  // ---- An unknown outcome, then a retry -------------------------------------------

  const PLACES_ALERTS = () => "staff-alerts@test.local";
  const raiseIssues = () =>
    vi.mocked(captureError).mock.calls.filter((c) => (c[1] as { route?: string })?.route === "admin-extra-org-places");

  it("SEQUENCE apply, then drop the answer: the raise is found at Stripe, kept as paid and put back, and the retry charges nothing more", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    vi.stubEnv("STAFF_ALERT_EMAIL", PLACES_ALERTS());
    const stripe = statefulStripe(stripeSubId, "year");
    stripe.fail("drop");

    const err = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON }).catch((e: unknown) => e);

    expect(err).toMatchObject({ status: 502 });
    expect((err as Error).message).toBe(
      "Stripe billed the new places, but the change could not be saved, so it was put back. Save it again: they are not billed twice.",
    );
    // Stripe ran it: the card was charged once. It was found raised, so it was put back with nothing refunded…
    expect(stripe.charges()).toHaveLength(1);
    expect(stripe.held()).toBe(0);
    // …and the two places are this period's, paid: the retry is free. Nothing is kept for a retry to repeat.
    expect([await placesPaid(walletId), await placesPaidPeriod(walletId)]).toEqual([2, PERIOD_1]);
    expect(await raiseIntentOf(walletId)).toBeNull();
    expect(raiseIssues()).toHaveLength(1);
    expect(raiseIssues()[0]![1]).toMatchObject({ extra: expect.objectContaining({ outcome: "unknown", restored: true }) });
    expect(await staffRows("staff_billing_raise_unrecorded", "subscription", walletId)).toHaveLength(1);

    const retry = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON });

    expect(retry).toMatchObject({ previous: 0, extraOrgs: 2, charged: false, timing: "none" });
    expect(stripe.charges(), "charged once in all").toHaveLength(1);
    expect(stripe.held()).toBe(2);
  });

  it("SEQUENCE a raise still running at Stripe when its re-send is answered 409: nothing is claimed put back, it is kept, a retry repeats it under its own key, and once it lands the retry records it — charged once", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    vi.stubEnv("STAFF_ALERT_EMAIL", PLACES_ALERTS());
    const stripe = statefulStripe(stripeSubId, "year");
    const nowMs = (PERIOD_1 + 3_600) * 1000;
    stripe.fail("late");

    const err = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs }).catch((e: unknown) => e);

    expect(err).toMatchObject({ status: 502 });
    expect((err as Error).message).toBe(
      "Stripe did not confirm the change and may still apply it. Save the same number again: Stripe will not bill it twice.",
    );
    // The first send has not landed: nothing to put back, and nothing written over it (a write now would race it).
    expect(stripe.held()).toBe(0);
    expect(stripe.charges()).toEqual([]);
    expect(stripeWrites().map((w) => w.op)).toEqual(["create"]);
    // `restored` is not claimed while the first send may still land, and the alert says to check Stripe.
    expect(raiseIssues()[0]![1]).toMatchObject({ extra: expect.objectContaining({ outcome: "unknown", restored: false }) });
    expect(await staffRows("staff_billing_raise_unrecorded", "subscription", walletId)).toHaveLength(1);
    // The raise is kept for the retry: the same request, the same priced moment, so the same key.
    expect(await raiseIntentOf(walletId)).toEqual({ previous: 0, from: 0, to: 2, prorationDate: nowMs / 1000, periodStart: PERIOD_1 });

    // A retry while it still runs is the same request under the same key: answered 409 again, and one incident is one alert.
    const again = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs: nowMs + 60_000 }).catch(
      (e: unknown) => e,
    );
    expect(again).toMatchObject({ status: 502 });
    expect(raiseKeys()).toEqual([`extra-org-places:${walletId}:0:2:${nowMs / 1000}`, `extra-org-places:${walletId}:0:2:${nowMs / 1000}`]);
    expect(await staffRows("staff_billing_raise_unrecorded", "subscription", walletId)).toHaveLength(1);

    // It lands: Stripe charges the card, once.
    stripe.land();
    expect(stripe.charges()).toHaveLength(1);
    expect(stripe.held()).toBe(2);

    // The retry finds it landed and records it — the audit row, the payer's email, the paid mark — with no Stripe write.
    const writes = stripeWrites().length;
    const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs: nowMs + 120_000 });
    expect(res).toMatchObject({ previous: 0, extraOrgs: 2, charged: true, timing: "now" });
    expect(stripeWrites()).toHaveLength(writes);
    expect(stripe.charges(), "charged once in all").toHaveLength(1);
    expect([await placesPaid(walletId), await placesPaidPeriod(walletId)]).toEqual([2, PERIOD_1]);
    expect(await raiseIntentOf(walletId)).toBeNull();
    const audits = await placesAudits(orgId);
    expect(audits.map((a) => [a.detail.previous, a.detail.next, a.detail.charged])).toEqual([[0, 2, true]]);
    expect(await placesEmails(audits.map((a) => a.id))).toHaveLength(1);
  });

  it("SEQUENCE a raise lost before it reached Stripe: kept, and the retry sends the same request under the same key, which runs once", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const stripe = statefulStripe(stripeSubId, "month", [{ id: "si_one", quantity: 1 }]);
    const nowMs = (PERIOD_1 + 7_200) * 1000;
    stripe.fail("lost");

    const err = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 3, reason: REASON, nowMs }).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 502 });
    expect(await raiseIntentOf(walletId)).toEqual({ previous: 1, from: 1, to: 3, prorationDate: nowMs / 1000, periodStart: PERIOD_1 });

    const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 3, reason: REASON, nowMs: nowMs + 300_000 });

    expect(res).toMatchObject({ previous: 1, extraOrgs: 3, charged: true, timing: "next_invoice" });
    const key = `extra-org-places:${walletId}:1:3:${nowMs / 1000}`;
    expect(raiseKeys()).toEqual([key, key]);
    // Priced at the first attempt's moment too: the same parameters, or Stripe would refuse the key.
    expect(stripeWrites().map((w) => w.params.proration_date)).toEqual([nowMs / 1000, nowMs / 1000]);
    expect(stripe.charges()).toEqual([{ from: 1, to: 3, proration: "create_prorations", key }]);
    expect(await raiseIntentOf(walletId)).toBeNull();
    expect([await placesPaid(walletId), await placesPaidPeriod(walletId)]).toEqual([3, PERIOD_1]);
  });

  it("SEQUENCE a kept raise whose retry is declined is dropped: the next try, with a working card, is priced afresh under a new key", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const stripe = statefulStripe(stripeSubId, "year");
    const nowMs = (PERIOD_1 + 600) * 1000;
    stripe.fail("lost");
    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 1, reason: REASON, nowMs }).catch(() => undefined);
    expect(await raiseIntentOf(walletId)).not.toBeNull();

    itemCreateSpy.mockRejectedValueOnce(
      Object.assign(new Error("Your card was declined."), { type: "StripeCardError", statusCode: 402, code: "card_declined" }),
    );
    const declined = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 1, reason: REASON, nowMs: nowMs + 60_000 }).catch(
      (e: unknown) => e,
    );
    expect(declined).toMatchObject({ status: 409, code: "card_declined" });
    // Stripe keeps a declined answer under its key: kept, the raise would be declined again for a day after the card was fixed.
    expect(await raiseIntentOf(walletId)).toBeNull();

    const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 1, reason: REASON, nowMs: nowMs + 120_000 });
    expect(res).toMatchObject({ charged: true, timing: "now" });
    expect(raiseKeys().at(-1)).toBe(`extra-org-places:${walletId}:0:1:${nowMs / 1000 + 120}`);
    expect(stripe.charges()).toHaveLength(1);
  });

  it("SEQUENCE a kept raise that landed is recorded before a DIFFERENT count is applied: lowering then raising back charges those places once", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const stripe = statefulStripe(stripeSubId, "month");
    const nowMs = (PERIOD_1 + 3_600) * 1000;
    stripe.fail("late");
    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs }).catch(() => undefined);
    // PREMISE: kept, not landed, nothing recorded.
    expect(await raiseIntentOf(walletId)).toMatchObject({ to: 2 });
    expect(await placesPaid(walletId)).toBe(0);
    stripe.land();
    expect(stripe.charges()).toHaveLength(1);

    // Staff choose another number: the landed raise is recorded first (paid for this period), then the lowering applies.
    const lowered = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 1, reason: REASON, nowMs: nowMs + 60_000 });
    expect(lowered).toMatchObject({ previous: 2, extraOrgs: 1, charged: false });
    expect([await placesPaid(walletId), await placesPaidPeriod(walletId)]).toEqual([2, PERIOD_1]);
    expect(await raiseIntentOf(walletId)).toBeNull();

    // Back to 2 in the same period: those places were paid when the kept raise landed.
    const raised = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs: nowMs + 120_000 });
    expect(raised).toMatchObject({ previous: 1, extraOrgs: 2, charged: false });
    expect(stripe.charges(), "charged once in all").toHaveLength(1);
    expect(stripe.held()).toBe(2);
  });

  it("SEQUENCE a kept raise that landed is recorded even when the change that found it fails to commit: the places stay paid for", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    const stripe = statefulStripe(stripeSubId, "month");
    const nowMs = (PERIOD_1 + 3_600) * 1000;
    stripe.fail("late");
    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs }).catch(() => undefined);
    stripe.land();

    const restore = await failPlacesCommit(orgId);
    let err: unknown;
    try {
      err = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 1, reason: REASON, nowMs: nowMs + 60_000 }).catch((e: unknown) => e);
    } finally {
      await restore();
    }
    expect(err).toMatchObject({ status: 502 });
    expect([await placesPaid(walletId), await placesPaidPeriod(walletId)]).toEqual([2, PERIOD_1]);

    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 1, reason: REASON, nowMs: nowMs + 120_000 });
    const raised = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs: nowMs + 180_000 });
    expect(raised).toMatchObject({ previous: 1, extraOrgs: 2, charged: false });
    expect(stripe.charges(), "charged once in all").toHaveLength(1);
  });

  const STALE = [
    ["older than the key's life", (nowS: number) => ({ prorationDate: nowS - 24 * 3600, periodStart: PERIOD_1 })],
    ["from another period", (nowS: number) => ({ prorationDate: nowS - 60, periodStart: PERIOD_1 - 2_678_400 })],
  ] as const;
  it.each(STALE)("a kept raise %s is not repeated: the raise is priced now", async (_, at) => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    statefulStripe(stripeSubId, "month");
    const nowS = PERIOD_1 + 2 * 24 * 3600;
    await sql`update subscriptions set extra_org_places_raise_intent = ${sql.json({ previous: 0, from: 0, to: 2, ...at(nowS) })}
               where id = ${walletId}`;

    const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs: nowS * 1000 });

    expect(res).toMatchObject({ charged: true });
    expect(raiseKeys()).toEqual([`extra-org-places:${walletId}:0:2:${nowS}`]);
    expect(await raiseIntentOf(walletId)).toBeNull();
  });

  // ---- Organisations moving onto paid places leave the plan item --------------------------------------

  async function quantityPaidOf(groupId: string): Promise<number> {
    const [row] = await sql<{ n: number }[]>`select quantity_paid as n from subscriptions where id = ${groupId}`;
    return row!.n;
  }

  /** A group over its cap: proBase + 2 live organisations, all billed on the plan item and paid for. Caps are admission-only, so an
   *  override that expired, or a downgrade, leaves exactly this — the group a customer brings to support to put right. */
  async function overCapGroup() {
    const g = await makeBilledGroupOrg("pro");
    await addFillerOrgs(g.walletId, proBase + 1);
    await sql`update subscriptions set quantity_paid = ${proBase + 2} where id = ${g.walletId}`;
    return g;
  }

  /** The one write of the subscription that carries a raise over the cap: the plan item down, the rider up, billed by the
   *  bill's cadence, at the pinned moment, under the raise's own key. Read off the spy, so a raise sent as two writes has none. */
  function combinedRaises() {
    return subUpdateSpy.mock.calls
      .filter((c) => (c[2] as { idempotencyKey?: string } | undefined)?.idempotencyKey !== undefined)
      .map((c) => ({ params: c[1] as Record<string, unknown>, key: (c[2] as { idempotencyKey: string }).idempotencyKey }));
  }
  const NEW_RIDER = (quantity: number) => ({ price: expect.any(String), quantity, metadata: { feature_key: "orgs.max_owned" } });

  it("SEQUENCE over its cap, monthly: ONE update moves the plan item down and the rider up, prorated together, so the credit nets against the charge on the next invoice — none billed twice", async () => {
    const { orgId, walletId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "month", [], PERIOD_1, proBase + 2);
    const nowMs = (PERIOD_1 + 3_600) * 1000;

    const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs });

    expect(res).toMatchObject({ previous: 0, extraOrgs: 2, charged: true, timing: "next_invoice" });
    // The plan item bills the live organisations less those on PAID places — (proBase + 2) - 2.
    expect(stripe.planQuantity()).toBe(proBase);
    // One write carries both items, under the raise's key; nothing else touched Stripe.
    expect(stripeWrites().map((w) => w.op)).toEqual(["subscription"]);
    expect(combinedRaises()).toEqual([
      {
        params: {
          items: [{ id: "si_plan", quantity: proBase }, NEW_RIDER(2)],
          proration_behavior: "create_prorations",
          proration_date: nowMs / 1000,
          expand: ["latest_invoice"],
        },
        key: `extra-org-places:${walletId}:0:2:${nowMs / 1000}:plan:${proBase}`,
      },
    ]);
    // Both lines wait for the same next invoice: the two seats' credit beside the two places' charge.
    expect(stripe.invoices()).toEqual([]);
    expect(stripe.pending()).toEqual([
      { item: "plan", delta: -2 },
      { item: "rider", delta: 2 },
    ]);
    // Each organisation on exactly one item.
    expect(stripe.planQuantity() + stripe.held()).toBe(proBase + 2);
    // The credited seats are not paid slots to reuse (nor granted AI credits twice); the places are paid for this period.
    expect(await quantityPaidOf(walletId)).toBe(proBase);
    expect([await placesPaid(walletId), await placesPaidPeriod(walletId)]).toEqual([2, PERIOD_1]);

    // A second save of the same count moves nothing.
    subUpdateSpy.mockClear();
    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs: nowMs + 60_000 });
    expect(subUpdateSpy).not.toHaveBeenCalled();
  });

  it("over its cap, YEARLY: ONE update invoiced and charged at once, carrying the plan item's credit on the same invoice — the card pays the difference only", async () => {
    const { orgId, walletId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "year", [], PERIOD_1, proBase + 2);
    const nowMs = (PERIOD_1 + 3_600) * 1000;

    const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs });

    expect(res).toMatchObject({ previous: 0, extraOrgs: 2, charged: true, timing: "now" });
    expect(stripeWrites().map((w) => w.op)).toEqual(["subscription"]);
    expect(combinedRaises()).toEqual([
      {
        params: {
          items: [{ id: "si_plan", quantity: proBase }, NEW_RIDER(2)],
          proration_behavior: "always_invoice",
          payment_behavior: "error_if_incomplete",
          proration_date: nowMs / 1000,
          expand: ["latest_invoice"],
        },
        key: `extra-org-places:${walletId}:0:2:${nowMs / 1000}:plan:${proBase}`,
      },
    ]);
    // ONE invoice, cut at the click: the two places charged and the two plan seats credited on it. Nothing waits for the renewal.
    expect(stripe.invoices()).toEqual([
      [
        { item: "plan", delta: -2 },
        { item: "rider", delta: 2 },
      ],
    ]);
    expect(stripe.pending()).toEqual([]);
    expect(stripe.charges()).toHaveLength(1);
    expect(stripe.planQuantity()).toBe(proBase);
    expect(await quantityPaidOf(walletId)).toBe(proBase);
    expect([await placesPaid(walletId), await placesPaidPeriod(walletId)]).toEqual([2, PERIOD_1]);
  });

  /** What the payer's notice of this change was asked to say, and what it said. */
  async function payerNotice() {
    expect(placesEmailSpy, "premise: the payer's notice was rendered").toHaveBeenCalledTimes(1);
    return { args: placesEmailSpy.mock.calls[0]![0], text: (await placesEmailSpy.mock.results[0]!.value).text as string };
  }
  const CHARGED_NOW = "The added places were charged now, for the rest of the current billing period.";
  const NO_CHARGE_TODAY = /so there is no charge today\./;

  it("over its cap, YEARLY, the one invoice nets to nothing (a place priced as the seat it frees): the payer is told there is no charge today, never 'charged now'", async () => {
    const { orgId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "year", [], PERIOD_1, proBase + 2);

    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON });

    // PREMISE: Stripe cut one invoice, and its lines cancel out.
    expect(stripe.invoices()).toEqual([
      [
        { item: "plan", delta: -2 },
        { item: "rider", delta: 2 },
      ],
    ]);
    const notice = await payerNotice();
    expect(notice.args).toMatchObject({ timing: "now", invoiceTotalMinor: 0 });
    expect(notice.text).toMatch(NO_CHARGE_TODAY);
    expect(notice.text).not.toContain(CHARGED_NOW);
  });

  it("over its cap, YEARLY, the places cost more than the seats they free: the invoice charges the difference, and the payer is told it was charged now", async () => {
    const { orgId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "year", [], PERIOD_1, proBase + 2);
    stripe.priceUnits({ plan: 700, rider: 1000 });

    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON });

    const notice = await payerNotice();
    // 2 places at 1000, less 2 seats at 700.
    expect(notice.args).toMatchObject({ timing: "now", invoiceTotalMinor: 600 });
    expect(notice.text).toContain(CHARGED_NOW);
    expect(notice.text).not.toMatch(NO_CHARGE_TODAY);
  });

  const NEXT_INVOICE = "The added places are charged on your next invoice, for the rest of the current billing period.";
  const NEXT_INVOICE_ADDS_NOTHING = /so they add nothing to it\./;

  it("over its cap, MONTHLY, the places' charge and the seats' credit net to nothing on the next invoice: nothing is invoiced today, no invoice total is read, and the payer is told the places add nothing to it", async () => {
    const { orgId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "month", [], PERIOD_1, proBase + 2);

    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON });

    // PREMISE: the one update left both lines pending, and they cancel out. Nothing was invoiced.
    expect(stripe.invoices()).toEqual([]);
    expect(stripe.pending()).toEqual([
      { item: "plan", delta: -2 },
      { item: "rider", delta: 2 },
    ]);
    const notice = await payerNotice();
    expect(notice.args).toMatchObject({ timing: "next_invoice", invoiceTotalMinor: null, pendingNetMinor: 0 });
    expect(notice.text).toMatch(NEXT_INVOICE_ADDS_NOTHING);
    expect(notice.text).not.toContain(NEXT_INVOICE);
  });

  it("over its cap, MONTHLY, the places cost more than the seats they free: the next invoice grows by the difference, and the payer is told it is charged on the next invoice", async () => {
    const { orgId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "month", [], PERIOD_1, proBase + 2);
    stripe.priceUnits({ plan: 700, rider: 1000 });

    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON });

    const notice = await payerNotice();
    // 2 places at 1000, less 2 seats at 700.
    expect(notice.args).toMatchObject({ timing: "next_invoice", invoiceTotalMinor: null, pendingNetMinor: 600 });
    expect(notice.text).toContain(NEXT_INVOICE);
    expect(notice.text).not.toMatch(NEXT_INVOICE_ADDS_NOTHING);
  });

  it("over its cap, MONTHLY, the seats freed are worth MORE than the places: the next invoice only shrinks, and the payer is told the places add nothing to it", async () => {
    const { orgId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "month", [], PERIOD_1, proBase + 2);
    stripe.priceUnits({ plan: 1200, rider: 1000 });

    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON });

    const notice = await payerNotice();
    expect(notice.args).toMatchObject({ timing: "next_invoice", pendingNetMinor: -400 });
    expect(notice.text).toMatch(NEXT_INVOICE_ADDS_NOTHING);
  });

  it("over its cap, MONTHLY, the pending items cannot be read: the raise still goes through and the payer is told the plain timing, never that the places add nothing", async () => {
    const { orgId, walletId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "month", [], PERIOD_1, proBase + 2);
    invoiceItemsListSpy.mockImplementation(() => {
      throw new Error("Stripe is unreachable");
    });

    const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON });

    expect(res).toMatchObject({ previous: 0, extraOrgs: 2, charged: true });
    expect(stripe.pending()).toHaveLength(2);
    expect(await placesPaid(walletId)).toBe(2);
    const notice = await payerNotice();
    expect(notice.args).toMatchObject({ timing: "next_invoice", pendingNetMinor: null });
    expect(notice.text).toContain(NEXT_INVOICE);
    expect(notice.text).not.toMatch(NEXT_INVOICE_ADDS_NOTHING);
  });

  it("over its cap, MONTHLY, the list AFTER the update cannot be read: the raise still goes through and the payer is told the plain timing, never that the places add nothing", async () => {
    const { orgId, walletId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "month", [], PERIOD_1, proBase + 2);
    const answers = invoiceItemsListSpy.getMockImplementation()!;
    let reads = 0;
    invoiceItemsListSpy.mockImplementation((params) => {
      reads += 1;
      if (reads === 2) throw new Error("Stripe is unreachable");
      return answers(params);
    });

    const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON });

    // PREMISE: both reads were attempted, and it was the second that failed — the before-read in the test above never gets this far.
    expect(reads).toBe(2);
    expect(res).toMatchObject({ previous: 0, extraOrgs: 2, charged: true });
    expect(stripe.pending(), "the one update booked both lines").toHaveLength(2);
    expect(await placesPaid(walletId)).toBe(2);
    const notice = await payerNotice();
    expect(notice.args).toMatchObject({ timing: "next_invoice", pendingNetMinor: null });
    expect(notice.text).toContain(NEXT_INVOICE);
    expect(notice.text).not.toMatch(NEXT_INVOICE_ADDS_NOTHING);
  });

  it("over its cap, MONTHLY, the update books NO new pending item (Stripe answered it from its store): there is no net to read, and the payer is told the plain timing", async () => {
    const { orgId, walletId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "month", [], PERIOD_1, proBase + 2);
    // The same one pending item before and after the update: whatever it booked was already there.
    invoiceItemsListSpy.mockImplementation(() => ({
      async *[Symbol.asyncIterator]() {
        yield { id: "ii_already_pending", amount: 600 };
      },
    }));

    const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON });

    // PREMISE: both reads happened (the guard under test is the one after them), and the raise itself went through.
    expect(invoiceItemsListSpy).toHaveBeenCalledTimes(2);
    expect(res).toMatchObject({ previous: 0, extraOrgs: 2, charged: true });
    expect(stripe.pending()).toHaveLength(2);
    expect(await placesPaid(walletId)).toBe(2);
    const notice = await payerNotice();
    expect(notice.args).toMatchObject({ timing: "next_invoice", pendingNetMinor: null });
    expect(notice.text).toContain(NEXT_INVOICE);
    expect(notice.text).not.toMatch(NEXT_INVOICE_ADDS_NOTHING);
  });

  it("SEQUENCE over its cap, MONTHLY: a raise that landed after its attempt failed is only recorded by the retry, which sent and read nothing — the notice says the plain timing, never a net nobody measured", async () => {
    const { orgId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "month", [], PERIOD_1, proBase + 2);
    const nowMs = (PERIOD_1 + 3_600) * 1000;
    stripe.fail("late");

    const err = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs }).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 502 });
    expect(placesEmailSpy).not.toHaveBeenCalled();
    stripe.land();
    // PREMISE: the landed update left its two lines pending before the retry looks.
    expect(stripe.pending()).toHaveLength(2);

    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs: nowMs + 60_000 });

    const notice = await payerNotice();
    expect(notice.args).toMatchObject({ timing: "next_invoice", pendingNetMinor: null });
    expect(notice.text).toContain(NEXT_INVOICE);
    expect(stripe.pending()).toHaveLength(2);
  });

  it("SEQUENCE over its cap, MONTHLY: a second raise in the same period reads only the items ITS update booked — the first raise's pending lines are not counted again", async () => {
    // Three organisations over the cap, so a third place still frees a plan seat (the plan item never goes below the cap itself).
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    await addFillerOrgs(walletId, proBase + 2);
    await sql`update subscriptions set quantity_paid = ${proBase + 3} where id = ${walletId}`;
    const stripe = statefulStripe(stripeSubId, "month", [], PERIOD_1, proBase + 3);
    stripe.priceUnits({ plan: 700, rider: 1000 });
    const nowMs = (PERIOD_1 + 3_600) * 1000;

    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs });
    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 3, reason: REASON, nowMs: nowMs + 60_000 });

    // PREMISE: both raises left their lines pending, so the second one's read had the first's to tell apart: 2 places (+2000, -1400),
    // then one more (+1000, -700).
    expect(stripe.pending()).toEqual([
      { item: "plan", delta: -2 },
      { item: "rider", delta: 2 },
      { item: "plan", delta: -1 },
      { item: "rider", delta: 1 },
    ]);
    expect(placesEmailSpy).toHaveBeenCalledTimes(2);
    expect(placesEmailSpy.mock.calls.map((c) => (c[0] as { pendingNetMinor?: number | null }).pendingNetMinor)).toEqual([600, 300]);
  });

  it("MONTHLY, a raise that frees no plan seats (under its cap) has no net to read: the pending items are never listed and the notice keeps the plain timing", async () => {
    const { orgId, stripeSubId } = await makeBilledGroupOrg("pro");
    statefulStripe(stripeSubId, "month");

    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 1, reason: REASON });

    expect(invoiceItemsListSpy, "no plan credit rides on this raise, so there is no net to read").not.toHaveBeenCalled();
    const notice = await payerNotice();
    expect(notice.args).toMatchObject({ timing: "next_invoice", pendingNetMinor: null });
    expect(notice.text).not.toMatch(NEXT_INVOICE_ADDS_NOTHING);
  });

  it("over its cap, YEARLY, card declined: Stripe refuses the one update whole — both items unchanged, nothing invoiced, 409 card_declined", async () => {
    const { orgId, walletId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "year", [], PERIOD_1, proBase + 2);
    subUpdateSpy.mockRejectedValueOnce(
      Object.assign(new Error("Your card was declined."), { type: "StripeCardError", statusCode: 402, code: "card_declined" }),
    );

    const err = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON }).catch((e: unknown) => e);

    expect(err).toMatchObject({ status: 409, code: "card_declined" });
    // PREMISE: it was the combined update that was refused.
    expect(combinedRaises()).toHaveLength(1);
    expect(stripe.planQuantity()).toBe(proBase + 2);
    expect(stripe.held()).toBe(0);
    expect(stripe.invoices()).toEqual([]);
    expect(stripe.pending()).toEqual([]);
    // Nothing to put back: the failure path read both items where they were and wrote nothing more.
    expect(stripeWrites().map((w) => w.op)).toEqual(["subscription"]);
    expect(await quantityPaidOf(walletId)).toBe(proBase + 2);
    expect(await placesPaid(walletId)).toBe(0);
    expect(await raiseIntentOf(walletId)).toBeNull();
    expect(await placesAudits(orgId)).toEqual([]);
  });

  it("over its cap: a commit failure after the one update puts BOTH items back — the rider unbilled-down (its places kept as paid), the plan item prorated (its credit reversed)", async () => {
    const { orgId, walletId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "month", [], PERIOD_1, proBase + 2);
    const restore = await failPlacesCommit(orgId);
    let err: unknown;
    try {
      err = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON }).catch((e: unknown) => e);
    } finally {
      await restore();
    }

    expect(err).toMatchObject({ status: 502 });
    expect((err as Error).message).toBe(
      "Stripe billed the new places, but the change could not be saved, so it was put back. Save it again: they are not billed twice.",
    );
    // Both items back where they were.
    expect(stripe.planQuantity()).toBe(proBase + 2);
    expect(stripe.held()).toBe(0);
    // The combined raise, then the rider deleted unbilled and the plan item put back prorated.
    const writes = stripeWrites();
    expect(writes.map((w) => [w.op, w.params.proration_behavior])).toEqual([
      ["subscription", "create_prorations"],
      ["del", "none"],
      ["subscription", "create_prorations"],
    ]);
    expect(writes[2]!.params.items).toEqual([{ id: "si_plan", quantity: proBase + 2 }]);
    // On the next invoice: the plan item's credit and its reversal net to nothing; the places stay charged, once, and are recorded as
    // paid for this period, so saving again is free.
    const net = (item: "plan" | "rider") => stripe.pending().filter((l) => l.item === item).reduce((n, l) => n + l.delta, 0);
    expect([net("plan"), net("rider")]).toEqual([0, 2]);
    expect(raiseIssues().at(-1)![1]).toMatchObject({
      extra: expect.objectContaining({
        restored: true,
        items: {
          rider: { from: 0, to: 2, now: 0, back: true },
          plan: { from: proBase + 2, to: proBase, now: proBase + 2, back: true },
        },
      }),
    });
    expect([await placesPaid(walletId), await placesPaidPeriod(walletId)]).toEqual([2, PERIOD_1]);
    expect(await quantityPaidOf(walletId)).toBe(proBase + 2);
  });

  it("SEQUENCE over its cap: the one update still running when its re-send is answered 409 is kept whole, and the retry after it lands records it — the credited seats leave quantity_paid, nothing more is sent", async () => {
    const { orgId, walletId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "month", [], PERIOD_1, proBase + 2);
    const nowMs = (PERIOD_1 + 3_600) * 1000;
    stripe.fail("late");

    const err = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs }).catch((e: unknown) => e);

    expect(err).toMatchObject({ status: 502 });
    // Nothing written over it: neither item touched while it may still land.
    expect(stripeWrites().map((w) => w.op)).toEqual(["subscription"]);
    expect([stripe.planQuantity(), stripe.held()]).toEqual([proBase + 2, 0]);
    expect(await raiseIntentOf(walletId)).toEqual({
      previous: 0,
      from: 0,
      to: 2,
      prorationDate: nowMs / 1000,
      periodStart: PERIOD_1,
      plan: { from: proBase + 2, to: proBase },
    });

    stripe.land();
    expect([stripe.planQuantity(), stripe.held()]).toEqual([proBase, 2]);

    const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs: nowMs + 60_000 });

    expect(res).toMatchObject({ previous: 0, extraOrgs: 2, charged: true });
    expect(stripeWrites()).toHaveLength(1);
    expect(stripe.charges()).toHaveLength(1);
    expect(await quantityPaidOf(walletId)).toBe(proBase);
    expect([await placesPaid(walletId), await placesPaidPeriod(walletId)]).toEqual([2, PERIOD_1]);
    expect(await raiseIntentOf(walletId)).toBeNull();
  });

  it("over its cap, a plan item drifted BELOW its target is never raised by the places' charge: the rider is raised alone, and the group's sync puts the seats back unbilled", async () => {
    const { orgId, walletId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "month", [], PERIOD_1, proBase - 1);
    const nowMs = (PERIOD_1 + 3_600) * 1000;

    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs });

    expect(combinedRaises()).toEqual([]);
    expect(stripe.charges()).toEqual([
      { from: 0, to: 2, proration: "create_prorations", key: `extra-org-places:${walletId}:0:2:${nowMs / 1000}` },
    ]);
    // Back into seats this period paid for (quantity_paid): unbilled.
    expect(subUpdateSpy.mock.calls.map((c) => c[1])).toEqual([{ items: [{ id: "si_plan", quantity: proBase }], proration_behavior: "none" }]);
    expect(stripe.planQuantity()).toBe(proBase);
  });

  it("over its cap on a legacy per-unit plan price: refused before ANY Stripe write — never the places charged and then a plan item that cannot move", async () => {
    const { orgId, walletId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "year", [], PERIOD_1, proBase + 2, "per_unit");

    const err = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON }).catch((e: unknown) => e);

    expect(err).toMatchObject({ status: 503 });
    expect(stripeWrites()).toEqual([]);
    expect([stripe.planQuantity(), stripe.held()]).toEqual([proBase + 2, 0]);
    expect(await placesAudits(orgId)).toEqual([]);
    expect(await quantityPaidOf(walletId)).toBe(proBase + 2);
  });

  it("a kept raise sent with ANOTHER plan target is a different request: the raise is priced now, under its own key", async () => {
    const { orgId, walletId, stripeSubId } = await overCapGroup();
    statefulStripe(stripeSubId, "month", [], PERIOD_1, proBase + 2);
    const nowS = PERIOD_1 + 2 * 24 * 3600;
    // Kept when the group held one organisation more: the plan item was to go to proBase - 1, not proBase.
    await sql`update subscriptions set extra_org_places_raise_intent = ${sql.json({
      previous: 0,
      from: 0,
      to: 2,
      prorationDate: nowS - 60,
      periodStart: PERIOD_1,
      plan: { from: proBase + 2, to: proBase - 1 },
    })} where id = ${walletId}`;

    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON, nowMs: nowS * 1000 });

    expect(combinedRaises().map((r) => [r.key, r.params.proration_date])).toEqual([
      [`extra-org-places:${walletId}:0:2:${nowS}:plan:${proBase}`, nowS],
    ]);
  });

  /** The staff alert's arguments and text for this change's raise (it renders only with a staff address configured). */
  function raiseAlert() {
    expect(raiseAlertSpy, "premise: the staff alert was rendered").toHaveBeenCalledTimes(1);
    return { args: raiseAlertSpy.mock.calls[0]![0], text: raiseAlertSpy.mock.results[0]!.value.text as string };
  }

  it("over its cap: when the RIDER cannot be put back after a commit failure, the plan item is left where the raise put it — the two items still agree, and staff are told where each stands", async () => {
    const { orgId, walletId, stripeSubId } = await overCapGroup();
    vi.stubEnv("STAFF_ALERT_EMAIL", PLACES_ALERTS());
    const stripe = statefulStripe(stripeSubId, "month", [], PERIOD_1, proBase + 2);
    itemDelSpy.mockRejectedValueOnce(Object.assign(new Error("connection reset"), { type: "StripeConnectionError" }));
    const restore = await failPlacesCommit(orgId);
    let err: unknown;
    try {
      err = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON }).catch((e: unknown) => e);
    } finally {
      await restore();
    }

    // PREMISE: the rider's put-back was attempted, and failed.
    expect(itemDelSpy).toHaveBeenCalledTimes(1);
    expect(stripe.held()).toBe(2);
    // The plan item was NOT written back: putting it back alone would bill the moved organisations on both items.
    expect(stripeWrites().map((w) => w.op)).toEqual(["subscription", "del"]);
    expect(stripe.planQuantity()).toBe(proBase);
    expect(stripe.planQuantity() + stripe.held(), "each organisation on exactly one item").toBe(proBase + 2);
    expect((err as Error).message).toBe(
      "Stripe billed the new places, but the change could not be saved or put back. Staff have been alerted: check Stripe before saving again.",
    );
    const items = {
      rider: { from: 0, to: 2, now: 2, back: false },
      plan: { from: proBase + 2, to: proBase, now: proBase, back: null },
    };
    expect(raiseIssues().at(-1)![1]).toMatchObject({ extra: expect.objectContaining({ outcome: "accepted", restored: false, items }) });
    const alert = raiseAlert();
    expect(alert.args).toMatchObject({ restored: false, items });
    expect(alert.text).toContain(`rider: now 2 (the raise moved it 0 → 2; NOT put back)`);
    expect(alert.text).toContain(`plan item: now ${proBase} (the raise moved it ${proBase + 2} → ${proBase}; left where the raise put it)`);
    expect(await staffRows("staff_billing_raise_unrecorded", "subscription", walletId)).toHaveLength(1);
  });

  it("over its cap: when the plan item cannot be put back after a commit failure, nothing is claimed put back — staff are told to check Stripe", async () => {
    const { orgId, stripeSubId } = await overCapGroup();
    vi.stubEnv("STAFF_ALERT_EMAIL", PLACES_ALERTS());
    const stripe = statefulStripe(stripeSubId, "month", [], PERIOD_1, proBase + 2);
    const stateful = subUpdateSpy.getMockImplementation()!;
    let calls = 0;
    subUpdateSpy.mockImplementation(async (...args: Parameters<typeof stateful>) => {
      if (++calls === 2) throw Object.assign(new Error("connection reset"), { type: "StripeConnectionError" });
      return stateful(...args);
    });
    const restore = await failPlacesCommit(orgId);
    let err: unknown;
    try {
      err = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON }).catch((e: unknown) => e);
    } finally {
      await restore();
    }

    // PREMISE: the rider went back; the plan item's put-back was attempted and failed.
    expect(stripe.held()).toBe(0);
    expect(calls).toBe(2);
    expect(stripe.planQuantity()).toBe(proBase);
    expect((err as Error).message).toBe(
      "Stripe billed the new places, but the change could not be saved or put back. Staff have been alerted: check Stripe before saving again.",
    );
    const items = {
      rider: { from: 0, to: 2, now: 0, back: true },
      plan: { from: proBase + 2, to: proBase, now: proBase, back: false },
    };
    expect(raiseIssues().at(-1)![1]).toMatchObject({ extra: expect.objectContaining({ outcome: "accepted", restored: false, items }) });
    const alert = raiseAlert();
    expect(alert.args).toMatchObject({ restored: false, items });
    expect(alert.text).toContain(`rider: now 0 (the raise moved it 0 → 2; put back)`);
    expect(alert.text).toContain(`plan item: now ${proBase} (the raise moved it ${proBase + 2} → ${proBase}; could NOT be put back)`);
  });

  it("trialing, over its cap: the plan item follows the places with no proration — a trial bills nothing, so nothing is credited", async () => {
    const { orgId, walletId, stripeSubId } = await overCapGroup();
    await sql`update subscriptions set status = 'trialing' where id = ${walletId}`;
    const stripe = statefulStripe(stripeSubId, "month", [], PERIOD_1, proBase + 2);

    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON });

    expect(stripe.planQuantity()).toBe(proBase);
    expect(subUpdateSpy.mock.calls.map((c) => c[1])).toEqual([{ items: [{ id: "si_plan", quantity: proBase }], proration_behavior: "none" }]);
    // The trial-end invoice sets what is paid; nothing moves it mid-trial.
    expect(await quantityPaidOf(walletId)).toBe(proBase + 2);
  });

  it("a change that moves no organisation leaves a drifted plan item to the reconcile sweep: no credit is handed out", async () => {
    // One organisation, inside the plan's cap, on a plan item that has drifted to 3: the places move nobody.
    const { orgId, stripeSubId } = await makeBilledGroupOrg("pro");
    const stripe = statefulStripe(stripeSubId, "month", [], PERIOD_1, 3);

    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON });

    expect(stripe.held()).toBe(2);
    expect(subUpdateSpy).not.toHaveBeenCalled();
    expect(stripe.planQuantity()).toBe(3);
  });

  it("a credited sync never credits an upward move: re-adding into paid seats stays unprorated", async () => {
    // Over its cap with NO paid places, on a plan item drifted down to the base: the sync puts the seats back, into slots this period
    // has paid for (quantity_paid), so it bills nothing — and the credit option, which is for lowering only, must not turn it into a
    // prorated raise.
    const { walletId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "month", [], PERIOD_1, proBase);

    const res = await syncGroupQuantity(walletId, { creditLowering: true });

    expect(res).toMatchObject({ quantity: proBase + 2, charged: false, synced: true });
    expect(stripe.planQuantity()).toBe(proBase + 2);
    expect(subUpdateSpy.mock.calls.map((c) => c[1])).toEqual([
      { items: [{ id: "si_plan", quantity: proBase + 2 }], proration_behavior: "none" },
    ]);
    expect(await quantityPaidOf(walletId)).toBe(proBase + 2);
  });

  it("a STALE subscription event never drives the plan item: the places are re-read from Stripe before the plan item is re-synced", async () => {
    // After an over-cap staff raise: 2 paid places hold 2 organisations, the plan item was credited down to the base, and
    // quantity_paid with it.
    const { walletId, stripeSubId } = await overCapGroup();
    await sql`update subscriptions set quantity_paid = ${proBase} where id = ${walletId}`;
    const stripe = statefulStripe(stripeSubId, "month", [{ id: "si_paid", quantity: 2 }], PERIOD_1, proBase);
    const riderKey = seedRider("month").price.lookup_key;
    const event = (riders: Stripe.SubscriptionItem[]): Stripe.Event =>
      ({
        id: `evt_${uniq()}`,
        type: "customer.subscription.updated",
        data: {
          object: {
            id: stripeSubId,
            status: "active",
            customer: `cus_${uniq()}`,
            trial_end: null,
            cancel_at_period_end: false,
            metadata: { subscription_id: walletId },
            items: {
              data: [{ id: "si_plan", quantity: proBase, price: { recurring: { interval: "month", interval_count: 1 } } }, ...riders],
            },
          },
        },
      }) as unknown as Stripe.Event;
    await processStripeEvent(event([orgAddonItem("si_paid", riderKey, 2, { feature_key: "orgs.max_owned" })]));
    // PREMISE: converged — the places recorded, the plan item where it belongs, nothing written.
    expect(subUpdateSpy).not.toHaveBeenCalled();

    // An OLDER event arrives late (a redelivery, the stuck-event sweep): it still shows no rider.
    await processStripeEvent(event([]));

    // Stripe still holds the 2 places: the plan item is not raised (it would be a CHARGED raise, past quantity_paid).
    expect(subUpdateSpy).not.toHaveBeenCalled();
    expect(stripe.planQuantity()).toBe(proBase);
    expect(await quantityPaidOf(walletId)).toBe(proBase);
    // …and the places themselves are put back as Stripe holds them, not as the stale payload said.
    const [{ n }] = await sql<{ n: number }[]>`
      select coalesce(sum(qty), 0)::int as n from org_addons
       where wallet_id = ${walletId} and feature_key = 'orgs.max_owned' and stripe_item_id is not null and status = 'active'`;
    expect(n).toBe(2);
  });

  it("the org_addons webhook re-syncs the plan item when the paid places move, and a redelivery moves nothing", async () => {
    const { walletId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "month", [{ id: "si_paid", quantity: 2 }], PERIOD_1, proBase + 2);
    const event = (): Stripe.Event =>
      ({
        id: `evt_${uniq()}`,
        type: "customer.subscription.updated",
        data: {
          object: {
            id: stripeSubId,
            status: "active",
            customer: `cus_${uniq()}`,
            trial_end: null,
            cancel_at_period_end: false,
            metadata: { subscription_id: walletId },
            items: {
              data: [
                { id: "si_plan", quantity: proBase + 2, price: { recurring: { interval: "month", interval_count: 1 } } },
                orgAddonItem("si_paid", seedRider("month").price.lookup_key, 2, { feature_key: "orgs.max_owned" }),
              ],
            },
          },
        },
      }) as unknown as Stripe.Event;

    await processStripeEvent(event());

    expect(stripe.planQuantity()).toBe(proBase);
    expect(subUpdateSpy).toHaveBeenCalledTimes(1);
    // The ordinary sync's rule on this path: a lowering is never credited, so the seats stay paid slots this period (quantity_paid
    // keeps what the item held) and the next attach re-uses one free. Only the staff change credits (it charged the rider itself).
    expect(subUpdateSpy.mock.calls[0]![1]).toMatchObject({ proration_behavior: "none" });
    expect(await quantityPaidOf(walletId)).toBe(proBase + 2);

    subUpdateSpy.mockClear();
    retrieveSpy.mockClear();
    await processStripeEvent(event());
    expect(subUpdateSpy).not.toHaveBeenCalled();
    // Not even read: the places did not move, so the plan item is not re-synced.
    expect(retrieveSpy).not.toHaveBeenCalled();
  });

  /** A `customer.subscription.updated` for an over-cap group whose plan item bills `proBase + 2` and whose payload shows 2 paid places. */
  const placesEvent = (walletId: string, stripeSubId: string): Stripe.Event =>
    ({
      id: `evt_${uniq()}`,
      type: "customer.subscription.updated",
      data: {
        object: {
          id: stripeSubId,
          status: "active",
          customer: `cus_${uniq()}`,
          trial_end: null,
          cancel_at_period_end: false,
          metadata: { subscription_id: walletId },
          items: {
            data: [
              { id: "si_plan", quantity: proBase + 2, price: { recurring: { interval: "month", interval_count: 1 } } },
              orgAddonItem("si_paid", seedRider("month").price.lookup_key, 2, { feature_key: "orgs.max_owned" }),
            ],
          },
        },
      },
    }) as unknown as Stripe.Event;
  const processedAt = async (eventId: string): Promise<string | null> => {
    const [row] = await sql<{ processed_at: string | null }[]>`select processed_at from billing_events where id = ${eventId}`;
    expect(row, "premise: the ledger holds the event").toBeDefined();
    return row!.processed_at;
  };

  const paidPlacesOf = async (walletId: string): Promise<number> => {
    const [{ n }] = await sql<{ n: number }[]>`
      select coalesce(sum(qty), 0)::int as n from org_addons
       where wallet_id = ${walletId} and feature_key = 'orgs.max_owned' and stripe_item_id is not null and status = 'active'`;
    return n;
  };

  it("SEQUENCE: a failed Stripe re-read fails the event with nothing written from the payload's word — the ledger keeps it unprocessed, and the replay lands the places and the plan item", async () => {
    const { walletId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "month", [{ id: "si_paid", quantity: 2 }], PERIOD_1, proBase + 2);
    const answers = retrieveSpy.getMockImplementation()!;
    const event = placesEvent(walletId, stripeSubId);

    retrieveSpy.mockRejectedValue(new Error("stripe is unreachable"));
    await expect(runEvent(event)).rejects.toThrow("stripe is unreachable");

    // PREMISE: the payload does show places the group does not hold, and the read that decides them was attempted.
    expect(retrieveSpy).toHaveBeenCalledWith(stripeSubId);
    // Nothing was written on the payload's word: a replay re-pulls the SAME event, so a stale write left behind would find nothing left
    // to move and never read Stripe again.
    expect(await paidPlacesOf(walletId)).toBe(0);
    expect(await processedAt(event.id)).toBeNull();
    expect(subUpdateSpy).not.toHaveBeenCalled();
    expect(stripe.planQuantity()).toBe(proBase + 2);

    // The replay (the stuck-event sweep re-pulls the event once its lease has run out): Stripe answers, the places are written from
    // the read, and the plan item follows them.
    retrieveSpy.mockImplementation(answers);
    await sql`update billing_events set processing_started_at = now() - interval '11 minutes' where id = ${event.id}`;
    expect(await runEvent(event)).toBe(true);
    expect(await processedAt(event.id)).not.toBeNull();
    expect(await paidPlacesOf(walletId)).toBe(2);
    expect(stripe.planQuantity()).toBe(proBase);
  });

  it("a payload that moves no places is applied without a read of Stripe: a redelivery costs nothing", async () => {
    const { walletId, stripeSubId } = await overCapGroup();
    statefulStripe(stripeSubId, "month", [{ id: "si_paid", quantity: 2 }], PERIOD_1, proBase + 2);
    await processStripeEvent(placesEvent(walletId, stripeSubId));
    expect(await paidPlacesOf(walletId)).toBe(2);

    retrieveSpy.mockClear();
    retrieveSpy.mockRejectedValue(new Error("stripe is unreachable"));
    // Same places as org_addons already holds: nothing to decide, so a Stripe outage cannot fail it.
    await expect(processStripeEvent(placesEvent(walletId, stripeSubId))).resolves.toBeUndefined();
    expect(retrieveSpy).not.toHaveBeenCalled();
  });

  it("a failed plan-item re-sync after the re-read is still best-effort: the event is acked, and the failure is logged for the reconcile sweep", async () => {
    const { walletId, stripeSubId } = await overCapGroup();
    const stripe = statefulStripe(stripeSubId, "month", [{ id: "si_paid", quantity: 2 }], PERIOD_1, proBase + 2);
    const event = placesEvent(walletId, stripeSubId);
    const logged = vi.spyOn(log, "error").mockImplementation(() => {});
    subUpdateSpy.mockRejectedValueOnce(new Error("stripe refused the plan item"));

    expect(await runEvent(event)).toBe(true);

    // PREMISE: the plan item sync really was attempted, and failed.
    expect(subUpdateSpy).toHaveBeenCalledTimes(1);
    expect(stripe.planQuantity()).toBe(proBase + 2);
    expect(logged.mock.calls.some((c) => String(c[1]).includes("plan item re-sync after a places change failed"))).toBe(true);
    expect(await processedAt(event.id)).not.toBeNull();
    logged.mockRestore();
  });

  /** The same event as `placesEvent` with the bill in another state and the rider at another quantity (0 drops the item). */
  const placesEventOn = (walletId: string, stripeSubId: string, o: { status: string; interval: "month" | "year"; riderQty: number; planQty: number }): Stripe.Event =>
    ({
      id: `evt_${uniq()}`,
      type: "customer.subscription.updated",
      data: {
        object: {
          id: stripeSubId,
          status: o.status,
          customer: `cus_${uniq()}`,
          trial_end: null,
          cancel_at_period_end: false,
          metadata: { subscription_id: walletId },
          items: {
            data: [
              { id: "si_plan", quantity: o.planQty, price: { recurring: { interval: o.interval, interval_count: 1 } } },
              ...(o.riderQty > 0
                ? [orgAddonItem("si_paid", seedRider(o.interval).price.lookup_key, o.riderQty, { feature_key: "orgs.max_owned" })]
                : []),
            ],
          },
        },
      },
    }) as unknown as Stripe.Event;

  /** Two paid places landed by a real event, then the quantity_paid the plan item was last charged at (`proBase`), so that the places
   *  going away at Stripe makes the plan item need RAISING past what is paid for. */
  async function groupWhosePlacesAreAboutToGo(interval: "month" | "year") {
    const g = await overCapGroup();
    statefulStripe(g.stripeSubId, interval, [{ id: "si_paid", quantity: 2 }], PERIOD_1, proBase + 2);
    await processStripeEvent(placesEventOn(g.walletId, g.stripeSubId, { status: "active", interval, riderQty: 2, planQty: proBase + 2 }));
    expect(await paidPlacesOf(g.walletId), "premise: the places landed through the real handler").toBe(2);
    await sql`update subscriptions set quantity_paid = ${proBase} where id = ${g.walletId}`;
    // Stripe now: no rider, the plan item as the places left it.
    const stripe = statefulStripe(g.stripeSubId, interval, [], PERIOD_1, proBase);
    subUpdateSpy.mockClear();
    return { ...g, stripe };
  }

  it("the places-change resync of a healthy YEARLY group raises the plan item, invoiced at once — the pair of the skip below", async () => {
    const { walletId, stripeSubId, stripe } = await groupWhosePlacesAreAboutToGo("year");

    await processStripeEvent(placesEventOn(walletId, stripeSubId, { status: "active", interval: "year", riderQty: 0, planQty: proBase }));

    expect(await paidPlacesOf(walletId)).toBe(0);
    expect(stripe.planQuantity()).toBe(proBase + 2);
    expect(subUpdateSpy).toHaveBeenCalledTimes(1);
    expect(subUpdateSpy.mock.calls[0]![1]).toMatchObject({ proration_behavior: "always_invoice" });
    expect(await quantityPaidOf(walletId)).toBe(proBase + 2);
  });

  it.each([
    ["past_due", "past_due"],
    ["incomplete", "incomplete"],
  ] as const)("the places-change resync of a %s YEARLY group does not raise the plan item: nothing is invoiced, quantity_paid stays, the places still land", async (_, status) => {
    const { walletId, stripeSubId, stripe } = await groupWhosePlacesAreAboutToGo("year");
    const warned = vi.spyOn(log, "warn").mockImplementation(() => {});

    await processStripeEvent(placesEventOn(walletId, stripeSubId, { status, interval: "year", riderQty: 0, planQty: proBase }));

    // PREMISE: the event reached the plan item sync (the places did change), and the group was in the state under test.
    expect(await paidPlacesOf(walletId)).toBe(0);
    const [grp] = await sql<{ status: string }[]>`select status from subscriptions where id = ${walletId}`;
    expect(grp!.status).toBe(status);
    expect(warned.mock.calls.some((c) => String(c[1]).includes("raise skipped"))).toBe(true);
    expect(subUpdateSpy).not.toHaveBeenCalled();
    expect(stripe.invoices()).toEqual([]);
    expect(stripe.planQuantity()).toBe(proBase);
    expect(await quantityPaidOf(walletId)).toBe(proBase);
    warned.mockRestore();
  });

  it("the renewal records the places its own invoice billed for the new period; a mid-period invoice leaves the mark", async () => {
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    statefulStripe(stripeSubId, "month", [{ id: "si_one", quantity: 1 }], PERIOD_2);
    await markPaid(walletId, 3, PERIOD_1);
    await sql`update subscriptions set quantity_paid = 1 where id = ${walletId}`;

    // A proration invoice is paid mid-period: it bills no period's rider places, so the mark stands.
    await processStripeEvent(paidInvoice(stripeSubId, "subscription_update", PERIOD_1, []));
    expect([await placesPaid(walletId), await placesPaidPeriod(walletId)]).toEqual([3, PERIOD_1]);

    // The cycle invoice billed one place for the new period. It also carries last period's proration of a monthly raise
    // (`create_prorations` books it onto the next invoice, which is this one): that paid for last period, not this one.
    await processStripeEvent(
      paidInvoice(stripeSubId, "subscription_cycle", PERIOD_2, [
        { itemId: "si_one", quantity: 1 },
        { itemId: "si_one", quantity: 2, proration: true },
      ]),
    );
    expect([await placesPaid(walletId), await placesPaidPeriod(walletId)]).toEqual([1, PERIOD_2]);
  });

  it("SEQUENCE renewal window: a raise after the period turns over, before the renewal's invoice.payment_succeeded, is charged; the late renewal keeps it", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    // Last period staff raised to 3 and lowered to 1: the mark (3) belongs to that period.
    await markPaid(walletId, 3, PERIOD_1);
    // The period turns over. Stripe cut the cycle invoice for the 1 place held; its invoice.payment_succeeded has not arrived.
    statefulStripe(stripeSubId, "month", [{ id: "si_r", quantity: 1 }], PERIOD_2);

    const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 3, reason: REASON, nowMs: (PERIOD_2 + 600) * 1000 });

    // The two places above the 1 the renewal billed are this period's to pay for.
    expect(res).toMatchObject({ previous: 1, extraOrgs: 3, charged: true, timing: "next_invoice" });
    expect(stripeWrites().map((w) => [w.op, w.quantity, w.params.proration_behavior])).toEqual([["update", 3, "create_prorations"]]);
    expect([await placesPaid(walletId), await placesPaidPeriod(walletId)]).toEqual([3, PERIOD_2]);

    // The renewal's invoice.payment_succeeded lands late: it billed the 1 place held at the cut, and the 3 the raise paid for stand.
    await processStripeEvent(paidInvoice(stripeSubId, "subscription_cycle", PERIOD_2, [{ itemId: "si_r", quantity: 1 }]));
    expect([await placesPaid(walletId), await placesPaidPeriod(walletId)]).toEqual([3, PERIOD_2]);

    // So a lower-then-raise later in the period charges nothing.
    vi.clearAllMocks();
    statefulStripe(stripeSubId, "month", [{ id: "si_r", quantity: 3 }], PERIOD_2);
    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 1, reason: REASON });
    const back = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 3, reason: REASON });
    expect(back).toMatchObject({ charged: false, timing: "none" });
    expect(stripeWrites().map((w) => w.params.proration_behavior)).toEqual(["none", "none"]);
  });

  it("SEQUENCE renewal window: a lowering before the renewal's invoice.payment_succeeded does not shrink the mark — the invoice's lines say what was billed", async () => {
    const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    await markPaid(walletId, 3, PERIOD_1);
    // The period turns over with 3 places held: the cycle invoice bills 3. Staff lower to 1 before its invoice.payment_succeeded lands.
    statefulStripe(stripeSubId, "month", [{ id: "si_r", quantity: 3 }], PERIOD_2);
    await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 1, reason: REASON });

    await processStripeEvent(paidInvoice(stripeSubId, "subscription_cycle", PERIOD_2, [{ itemId: "si_r", quantity: 3 }]));
    // The invoice billed 3 for this period, though the rider holds 1 when the webhook lands (I-1 (b)).
    expect([await placesPaid(walletId), await placesPaidPeriod(walletId)]).toEqual([3, PERIOD_2]);

    vi.clearAllMocks();
    const back = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 3, reason: REASON });
    expect(back).toMatchObject({ previous: 1, extraOrgs: 3, charged: false, timing: "none" });
    expect(stripeWrites().map((w) => [w.quantity, w.params.proration_behavior])).toEqual([[3, "none"]]);
  });

  it("the renewal reads a rider line by its item when the line's price carries no lookup key (a drift replacement)", async () => {
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    // Stripe still holds the rider; its price lost the key to a replacement (`transfer_lookup_key`), so only the item says "rider".
    statefulStripe(stripeSubId, "month", [{ id: "si_drift", quantity: 2 }], PERIOD_2);
    await processStripeEvent(
      paidInvoice(stripeSubId, "subscription_cycle", PERIOD_2, [{ itemId: "si_drift", quantity: 2, lookupKey: null }]),
    );
    expect([await placesPaid(walletId), await placesPaidPeriod(walletId)]).toEqual([2, PERIOD_2]);
  });

  it("a late replay of an older period's renewal leaves the current period's mark", async () => {
    const { walletId, stripeSubId } = await makeBilledGroupOrg("pro");
    statefulStripe(stripeSubId, "month", [{ id: "si_r", quantity: 1 }], PERIOD_2);
    await markPaid(walletId, 3, PERIOD_2);
    await processStripeEvent(paidInvoice(stripeSubId, "subscription_cycle", PERIOD_1, [{ itemId: "si_r", quantity: 1 }]));
    expect([await placesPaid(walletId), await placesPaidPeriod(walletId)]).toEqual([3, PERIOD_2]);
  });

  const SWITCHES = [
    ["monthly to yearly", "month", "year", "always_invoice", "now"],
    ["yearly to monthly", "year", "month", "create_prorations", "next_invoice"],
  ] as const;
  it.each(SWITCHES)(
    "SEQUENCE a %s switch starts a new period: the old period's mark no longer makes a raise free",
    async (_, from, to, proration, timing) => {
      const { orgId, walletId, stripeSubId } = await makeBilledGroupOrg("pro");
      // Paid 3 this period on the old cycle, lowered to 1.
      statefulStripe(stripeSubId, from, [{ id: "si_old", quantity: 1 }], PERIOD_1);
      await markPaid(walletId, 3, PERIOD_1);
      // The switch re-anchors the bill (lib/billing-manage.ts): a new period starts now, the rider carried at 1 on the new cycle's price.
      statefulStripe(stripeSubId, to, [{ id: "si_new", quantity: 1 }], PERIOD_SWITCH);

      const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 3, reason: REASON });

      expect(res).toMatchObject({ previous: 1, extraOrgs: 3, charged: true, timing });
      expect(stripeWrites().map((w) => [w.op, w.quantity, w.params.proration_behavior])).toEqual([["update", 3, proration]]);
      expect([await placesPaid(walletId), await placesPaidPeriod(walletId)]).toEqual([3, PERIOD_SWITCH]);
    },
  );

  it("SEQUENCE cancel, then a new checkout onto the same group: the old subscription's mark pays for nothing on the new one", async () => {
    const { orgId, walletId } = await makeBilledGroupOrg("pro");
    await markPaid(walletId, 3, PERIOD_1);
    // The bill was cancelled and the payer checked out again: a new Stripe subscription on the same group row, in its own period.
    const fresh = `sub_stripe_${uniq()}`;
    await sql`update subscriptions set stripe_subscription_id = ${fresh}, status = 'active' where id = ${walletId}`;
    statefulStripe(fresh, "month", [], PERIOD_SWITCH);

    const res = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON });

    expect(res).toMatchObject({ previous: 0, extraOrgs: 2, charged: true, timing: "next_invoice" });
    expect(stripeWrites().map((w) => [w.op, w.quantity, w.params.proration_behavior])).toEqual([["create", 2, "create_prorations"]]);
    expect([await placesPaid(walletId), await placesPaidPeriod(walletId)]).toEqual([2, PERIOD_SWITCH]);
  });

  it("a bill whose plan item reports no current period refuses a raise before any Stripe write", async () => {
    const { orgId, stripeSubId } = await makeBilledGroupOrg("pro");
    statefulStripe(stripeSubId, "month", [{ id: "si_one", quantity: 1 }], null);

    const err = await staffSetExtraOrgPlaces({ staffUserId, orgId, count: 2, reason: REASON }).catch((e: unknown) => e);

    expect(err).toMatchObject({ status: 500 });
    expect(stripeWrites()).toEqual([]);
    expect(await placesAudits(orgId)).toEqual([]);
  });
});
