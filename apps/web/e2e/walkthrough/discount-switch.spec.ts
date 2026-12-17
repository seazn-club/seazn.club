import { test, expect, type APIRequestContext, type Cookie, type Locator, type Page } from "@playwright/test";
import Stripe from "stripe";
import {
  activeOrg,
  apiJson,
  clearDiscountsSql,
  restoreDiscountsSql,
  setOwnerStaffRoleSql,
  snapshotDiscountsSql,
  withDb,
  type DiscountRowSnapshot,
} from "../helpers";
import { signInOwnAccount, signedInUserId } from "../own-account";
import { waitForHydration } from "../directory-kit";
import { PACK_PERCENT, PASS_PERCENT, PRO_PERCENT, chipText, en, isHalfCase, packPrices, passNow, proFirstLine } from "../discount-kit";
import { money, passMinor, salePayMinor } from "../price-kit";
import { DISCOUNT_PRODUCT_LABEL, type DiscountProduct } from "../../src/lib/discount-products";
import { STREAM_CREDIT_PACKS, streamPackAmountMinor } from "../../src/lib/stream-credit-packs";
import type { Currency } from "../../src/lib/currency";

// The discount switch, end to end, against the REAL Stripe sandbox (discount switch PR, Task 8; spec 2026-12-13).
//
// A staff superadmin switches a sale on through the REAL admin section (the confirm dialog accepted), a buyer opens the real checkout
// for the Event Pass, a Seazn credit pack and Pro, and the session is read back from Stripe itself:
//
//   ON   the session carries the sale coupon (`discounts`), has NO promotion-code box (`allow_promotion_codes` not true), and, for
//        the pass and the packs, `amount_total` is the list price less the discount and `total_details.amount_discount` is the
//        discount, both as STRIPE computed them. The expected figures come from the seed through `price-kit`'s `salePayMinor` (the
//        half-up rule, held against production by e2e-price-kit-parity.test.ts), never from the code under test, so a rounding drift
//        between what a buyer is shown and what Stripe charges is exactly what goes red here.
//   OFF  the next checkout is back to the promotion-code box, no coupon, the list price.
//
// The embedded Stripe page is checked too (its own iframe, read as visible text): the total the buyer is about to pay, and the box.
// Stripe's iframe wording is Stripe's to change, so each of those checks is a plain text probe (an amount from `price-kit`, and the
// words of the code box, `PROMO_BOX`) and sits AFTER the API check that proves the same fact, so a red on one of them with the API
// check green is Stripe's page and not the switch.
//
// WHAT IS NOT DONE, on purpose: no card is entered and nothing is paid. The completion webhook is the smoke suite's
// (scripts/smoke/suites/revshareSale.ts, the pass-session leg, and discountSwitch.ts), the card entry is event-pass.spec.ts's.
//
// SERIAL, in one file, and the heavy walkthrough leg (WALKTHROUGH_HEAVY in playwright.config.ts): the three sale rows are GLOBAL to the
// database, and each CI leg has its own database, so a leg with no other spec that buys a pass, a pack or Pro is the one place a sale
// can be switched on without changing another spec's price. Re-verified by grep when written: nothing else in the heavy leg
// (quick-match, rs007-money-matrix, the three overlay seams) opens one of these three checkouts or reads their prices.
//
// One account, signed in once (the login route is rate limited), its own and never the shared Pro user's: it is staff (superadmin) and
// the owner of its own community org with one unlisted competition, so the buyer and the admin are one person. The staff grant is
// cleared in `finally` and `afterAll`, and every test starts by clearing the sale rows.
test.describe.configure({ mode: "serial" });

const STRIPE_KEY = process.env.STRIPE_SECRET_KEY ?? "";
const REAL_KEY = /^(sk|rk)_test_/.test(STRIPE_KEY) && STRIPE_KEY !== "sk_test_ci_e2e_dummy";
const stripe = new Stripe(STRIPE_KEY || "sk_test_missing");

const NAV_MS = 30_000;
const STRIPE_MS = 60_000;
/** Budget from the counts the test states (AGENTS.md class 20): every Stripe-touching step is a real network round trip. */
const budget = (c: { navs: number; sessions: number }): number => Math.max(120_000, c.navs * NAV_MS + c.sessions * STRIPE_MS);

interface Rig {
  userId: string;
  orgId: string;
  orgSlug: string;
  compId: string;
  compSlug: string;
  cookies: Cookie[];
}
let rig: Rig | null = null;

function requireRealKey(): void {
  const why = REAL_KEY ? null : `STRIPE_SECRET_KEY is ${STRIPE_KEY ? "the CI dummy / not a test key" : "unset"}`;
  // Skip LOUDLY, and never on CI: every walkthrough leg there has the real sandbox key, so a missing one is a broken leg, not a skip.
  if (why !== null && process.env.CI) throw new Error(`discount-switch: ${why}; the walkthrough legs must carry the sandbox key`);
  if (why !== null) console.warn(`::warning::discount-switch NOT RUN: ${why}`);
  test.skip(why !== null, `needs a real Stripe sandbox key: ${why}`);
}

/** The account every test here is signed in as: made once, restored by cookie afterwards (one magic-link login for the whole file). */
async function ensureRig(page: Page, request: APIRequestContext): Promise<Rig> {
  if (rig) {
    await page.context().clearCookies();
    await page.context().addCookies(rig.cookies);
    return rig;
  }
  const sharedUserId = await signedInUserId(request);
  const { userId, orgId } = await signInOwnAccount(page, "discount", sharedUserId);
  await apiJson(page.request, "/api/orgs/active", "POST", { org_id: orgId });
  const org = await activeOrg(page);
  expect(org.id, "the active org is the one just made").toBe(orgId);
  const comp = await apiJson<{ id: string; slug: string }>(page.request, "/api/v1/competitions", "POST", {
    name: `Discount Cup ${Date.now().toString(36)}`,
    // Inside the five-year competition date limit (P1 group 2, DATE_TOO_FAR), and far enough to stay in the future.
    ends_on: "2030-12-31",
    visibility: "unlisted",
  });
  expect(comp.status, "the competition the pass is bought for").toBe(201);
  rig = { userId, orgId, orgSlug: org.slug, compId: comp.data!.id, compSlug: comp.data!.slug, cookies: await page.context().cookies() };
  return rig;
}

// A developer's local database may hold a REAL sale and the real coupon it points at: keep the rows, and put them back after the last
// test. The Stripe coupons THIS file minted (sandbox only: REAL_KEY is a test key) are deleted, so the sandbox does not collect one per run.
let savedSales: DiscountRowSnapshot[] = [];
const mintedCoupons = new Set<string>();
test.beforeAll(async () => {
  savedSales = await snapshotDiscountsSql();
});
test.afterAll(async () => {
  await restoreDiscountsSql(savedSales);
  if (rig) await setOwnerStaffRoleSql(rig.orgId, null);
  if (REAL_KEY) {
    // A coupon already used by a session stays on that session; deleting only stops new redemptions. A delete that fails (already gone)
    // is not a test failure.
    for (const id of mintedCoupons) await stripe.coupons.del(id).catch(() => undefined);
  }
});

// ── The admin section, driven as staff does ────────────────────────────────────────────────────────────────────────────
interface StoredSale {
  on: boolean;
  percent: number;
  couponId: string | null;
}

async function storedSale(product: DiscountProduct): Promise<StoredSale | null> {
  return withDb(async (sql) => {
    const [row] = await sql<{ value: StoredSale }[]>`select value from platform_settings where key = ${`discount.${product}`}`;
    return row?.value ?? null;
  });
}

const isPut = (r: { url(): string; request(): { method(): string } }): boolean =>
  new URL(r.url()).pathname === "/api/admin/settings" && r.request().method() === "PUT";

/** Switch `product` on at `percent` through the real card: type the percent, flip the switch, accept the confirm dialog. */
async function adminSwitchOn(page: Page, product: DiscountProduct, percent: number): Promise<StoredSale> {
  await page.goto("/admin/settings");
  const card = page.getByTestId(`admin-discount-${product}`);
  await expect(card, "the admin Discounts card is on /admin/settings").toBeVisible({ timeout: NAV_MS });
  await waitForHydration(card.getByRole("switch"));
  const label = DISCOUNT_PRODUCT_LABEL[product];
  await card.getByLabel(`Discount percent: ${label}`).fill(String(percent));
  // The confirm dialog's button is the admin component's own English ("Switch on"); admin copy is English-only by owner ruling.
  const [put] = await Promise.all([
    page.waitForResponse(isPut, { timeout: STRIPE_MS }),
    (async () => {
      await card.getByRole("switch", { name: `Discount on: ${label}` }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Switch on" }).click();
    })(),
  ]);
  // The row first, and its coupon noted for the sandbox clean-up before any assertion below can throw.
  const stored = await storedSale(product);
  if (stored?.couponId) mintedCoupons.add(stored.couponId);
  expect(put.status(), `PUT /api/admin/settings, ${product} on at ${percent}`).toBe(200);
  await expect(card.getByText(`On: ${percent}% off`), "the card says the sale is on").toBeVisible({ timeout: NAV_MS });
  expect(stored, `the ${product} row is stored`).toMatchObject({ on: true, percent });
  expect(stored!.couponId, "a Stripe coupon was minted for the sale").toMatch(/\S/);
  // The coupon as STRIPE holds it: the percent the staff member typed, and usable.
  const coupon = await stripe.coupons.retrieve(stored!.couponId!);
  expect(coupon.percent_off, "the Stripe coupon takes the typed percent off").toBe(percent);
  expect(coupon.valid, "the Stripe coupon is usable").toBe(true);
  return stored!;
}

/** Switch `product` off through the real card (no confirm on the way out). */
async function adminSwitchOff(page: Page, product: DiscountProduct): Promise<void> {
  await page.goto("/admin/settings");
  const card = page.getByTestId(`admin-discount-${product}`);
  await expect(card).toBeVisible({ timeout: NAV_MS });
  await waitForHydration(card.getByRole("switch"));
  const [put] = await Promise.all([
    page.waitForResponse(isPut, { timeout: STRIPE_MS }),
    card.getByRole("switch", { name: `Discount on: ${DISCOUNT_PRODUCT_LABEL[product]}` }).click(),
  ]);
  expect(put.status(), `PUT /api/admin/settings, ${product} off`).toBe(200);
  await expect(card.getByText("Off", { exact: true }), "the card says the sale is off").toBeVisible({ timeout: NAV_MS });
  expect(await storedSale(product), `the ${product} row is stored off`).toMatchObject({ on: false });
}

// ── The checkout, read back from Stripe ────────────────────────────────────────────────────────────────────────────────
/** Tap `act` and capture the session the route opened: the client secret names the session, which is then read from Stripe. */
async function openedBy(page: Page, path: string, act: () => Promise<void>): Promise<Stripe.Checkout.Session> {
  const [res] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === path && r.request().method() === "POST", { timeout: STRIPE_MS }),
    act(),
  ]);
  expect(res.status(), `${path} opened a checkout`).toBe(200);
  const secret = ((await res.json()) as { data?: { client_secret?: string } }).data?.client_secret ?? "";
  const id = secret.split("_secret_")[0]!;
  expect(id, "an embedded Checkout Session's client secret names its session").toMatch(/^cs_test_/);
  return stripe.checkout.sessions.retrieve(id);
}

/** The session through the API, as `openedBy` returns it, for a pack the test does not tap. */
async function openedByApi(page: Page, path: string, body: unknown): Promise<Stripe.Checkout.Session> {
  const res = await apiJson<{ client_secret?: string }>(page.request, path, "POST", body);
  expect(res.status, `${path} opened a checkout`).toBe(200);
  const id = (res.data?.client_secret ?? "").split("_secret_")[0]!;
  expect(id).toMatch(/^cs_test_/);
  return stripe.checkout.sessions.retrieve(id);
}

const couponsOn = (s: Stripe.Checkout.Session): string[] =>
  (s.discounts ?? []).flatMap((d) => (d.coupon === null ? [] : [typeof d.coupon === "string" ? d.coupon : d.coupon.id]));

/** The session carries NO sale: the promotion-code box on, no coupon, no discount. */
function expectNoSale(s: Stripe.Checkout.Session, what: string): void {
  expect(s.allow_promotion_codes, `${what}: the promotion-code box is on`).toBe(true);
  expect(couponsOn(s), `${what}: no coupon on the session`).toEqual([]);
  expect(s.total_details?.amount_discount ?? 0, `${what}: nothing discounted`).toBe(0);
}

/** The session carries the sale: the coupon, no code box. A payment session also prices it exactly as `salePayMinor` says. */
function expectSale(s: Stripe.Checkout.Session, what: string, couponId: string): void {
  expect(couponsOn(s), `${what}: the session carries the sale coupon`).toEqual([couponId]);
  expect(s.allow_promotion_codes, `${what}: no promotion-code box beside a sale`).not.toBe(true);
}

function expectPriced(s: Stripe.Checkout.Session, what: string, listMinor: number, percent: number): void {
  const pay = salePayMinor(listMinor, percent);
  expect(s.amount_subtotal, `${what}: Stripe's subtotal is the list price`).toBe(listMinor);
  expect(s.amount_total, `${what}: Stripe's total is the list price less ${percent}% (half-up), the price shown`).toBe(pay);
  expect(s.total_details?.amount_discount, `${what}: Stripe's own discount line`).toBe(listMinor - pay);
}

const sessionCurrency = (s: Stripe.Checkout.Session): Currency => {
  expect(s.currency, "the session has a currency").toBeTruthy();
  return s.currency as Currency;
};

/** The body text of the embedded checkout's own frame. */
const checkoutBody = (page: Page): Locator => page.frameLocator('iframe[src*="stripe.com"]').first().locator("body");

// THE FRAME'S WORDING IS STRIPE'S, and it was first guessed: the code box was written as "promotion code" and Stripe's page says
// "Add code" (CI run 49327604391 read the frame as "Test ModeSeazn Sports Event Pass$29.99Add codeView details…"). Every proof of the
// sale (the coupon, the code box, the amounts) is made against the Checkout Session read back from the API; these probes only add
// "and the buyer's page says so too". So they are SOFT (a miss is recorded and fails the test at its end, it does not abort the
// steps after it), and once one has missed the rest are skipped, so a frame that does not read as expected costs one wait and not one
// per probe. They are never what a green or a red on the sale itself rests on.
const frameExpect = expect.configure({ soft: true });
/** A soft probe has already missed in this test (hard failures throw, so any recorded error is a soft one). */
const frameProbeMissed = (): boolean => test.info().errors.length > 0;

async function expectFrameShows(page: Page, ...texts: (string | RegExp)[]): Promise<void> {
  if (frameProbeMissed()) return;
  await frameExpect(page.locator('iframe[src*="stripe.com"]').first(), "Stripe's embedded checkout frame mounts").toBeVisible({ timeout: STRIPE_MS });
  for (const text of texts) {
    if (frameProbeMissed()) return;
    await frameExpect(checkoutBody(page), `Stripe's page shows ${String(text)}`).toContainText(text, { timeout: STRIPE_MS });
  }
}

/**
 * A negative probe with its positive pair: the frame has rendered `rendered` (a total, or the plan's name, read from the API, so the
 * frame is not simply empty) and still has no code box.
 */
async function expectFrameLacksCodeBox(page: Page, rendered: string): Promise<void> {
  await expectFrameShows(page, rendered);
  if (frameProbeMissed()) return;
  await frameExpect(checkoutBody(page), "Stripe's page has no promotion-code box beside a sale").not.toContainText(PROMO_BOX);
}

/**
 * The code box in Stripe's embedded page. ONE pattern for both directions: the sale-off probes expect it, and the sale-on probe
 * (`expectFrameLacksCodeBox`) expects its absence, so the two can never drift onto different words. "Add code" is what the page
 * prints today (measured, run 49327604391); "promotion code" is the wording this probe first guessed, kept because the page may still
 * use it in another state or language, and it is the API's own name for the box (`allow_promotion_codes`).
 */
const PROMO_BOX = /add code|promotion code/i;

// ── 1 · The Event Pass ─────────────────────────────────────────────────────────────────────────────────────────────────
test("the Event Pass: off it has the code box, staff switch it on through the section, the checkout carries the coupon at the shown price, and switching off brings the box back", async ({
  page,
  request,
}) => {
  requireRealKey();
  test.setTimeout(budget({ navs: 12, sessions: 5 }));
  await clearDiscountsSql();
  const r = await ensureRig(page, request);
  await setOwnerStaffRoleSql(r.orgId, "superadmin");
  const upgrade = `/o/${r.orgSlug}/c/${r.compSlug}/upgrade`;
  const buy = async (): Promise<Stripe.Checkout.Session> => {
    await page.goto(upgrade);
    await expect(page.locator("[data-pass-ticket]")).toBeVisible({ timeout: NAV_MS });
    await waitForHydration(page.locator("[data-pass-buy]"));
    return openedBy(page, "/api/billing/pass-checkout", () => page.locator("[data-pass-buy]").click());
  };
  try {
    // OFF: today's checkout, the code box.
    const before = await buy();
    const cur = sessionCurrency(before);
    const list = passMinor("event_pass", cur);
    expectNoSale(before, "pass, sale off");
    expect(before.amount_total, "pass, sale off: the list price").toBe(list);
    await expectFrameShows(page, money(list, cur), PROMO_BOX);

    // ON, through the real section.
    const stored = await adminSwitchOn(page, "event_pass", PASS_PERCENT);
    // The buy page quotes the sale before any click...
    await page.goto(upgrade);
    await expect(page.locator("[data-pass-ticket]")).toContainText(passNow(PASS_PERCENT));
    await expect(page.locator("[data-pass-ticket]")).toContainText(chipText(PASS_PERCENT));
    // ...and the checkout opened from it carries the coupon at that very price, Stripe's own arithmetic.
    const on = await buy();
    expectSale(on, "pass, sale on", stored.couponId!);
    expectPriced(on, "pass, sale on", list, PASS_PERCENT);
    expect(on.id, "a sale is a NEW session, never the box-bearing one replayed").not.toBe(before.id);
    await expectFrameLacksCodeBox(page, money(salePayMinor(list, PASS_PERCENT), cur));

    // OFF again.
    await adminSwitchOff(page, "event_pass");
    const after = await buy();
    expectNoSale(after, "pass, sale off again");
    expect(after.amount_total, "pass, sale off again: back to the list price").toBe(list);
    await expectFrameShows(page, money(list, cur), PROMO_BOX);
    await page.goto(upgrade);
    await expect(page.locator("[data-pass-ticket]")).not.toContainText(chipText(PASS_PERCENT));
  } finally {
    await setOwnerStaffRoleSql(r.orgId, null);
    await clearDiscountsSql();
  }
});

// ── 2 · The Seazn credit packs ─────────────────────────────────────────────────────────────────────────────────────────
test("the Seazn credit packs: every pack's checkout carries the coupon at Stripe's own half-up price, the tile shows it, and off brings the code box back", async ({
  page,
  request,
}) => {
  requireRealKey();
  test.setTimeout(budget({ navs: 10, sessions: 2 + STREAM_CREDIT_PACKS.length }));
  await clearDiscountsSql();
  const r = await ensureRig(page, request);
  await setOwnerStaffRoleSql(r.orgId, "superadmin");
  const credits = `/o/${r.orgSlug}/settings/credits`;
  const popular = STREAM_CREDIT_PACKS.find((p) => p.popular) ?? STREAM_CREDIT_PACKS[0]!;
  const tile = (size: number): Locator => page.getByTestId(`credits-stream-buy-pack-${size}`);
  const tapPopular = async (): Promise<Stripe.Checkout.Session> => {
    await page.goto(credits);
    await expect(tile(popular.size)).toBeVisible({ timeout: NAV_MS });
    await waitForHydration(tile(popular.size));
    return openedBy(page, "/api/billing/relay-checkout", () => tile(popular.size).click());
  };
  try {
    await apiJson(page.request, "/api/orgs/active", "POST", { org_id: r.orgId });
    // OFF: the tile is plain, and the checkout has the code box.
    const before = await tapPopular();
    const cur = sessionCurrency(before);
    expectNoSale(before, `pack ${popular.size}, sale off`);
    await expect(tile(popular.size).getByTestId("discount-chip")).toHaveCount(0);
    await expectFrameShows(page, PROMO_BOX);

    // ON through the real section.
    const stored = await adminSwitchOn(page, "stream_credit_packs", PACK_PERCENT);
    // Every tile quotes the sale, scoped to its own testid (the three tiles repeat the price testids).
    await page.goto(credits);
    let tiles = 0;
    for (const pack of STREAM_CREDIT_PACKS) {
      const shown = packPrices(pack, PACK_PERCENT);
      if (!shown) continue;
      await expect(tile(pack.size).getByTestId("price-was"), `pack ${pack.size}: the struck list price`).toHaveText(shown.list);
      await expect(tile(pack.size).getByTestId("price-now"), `pack ${pack.size}: the sale price`).toHaveText(shown.now);
      await expect(tile(pack.size).getByTestId("discount-chip")).toHaveText(chipText(PACK_PERCENT));
      tiles++;
    }
    expect(tiles, "anti-vacuity: at least one tile was checked").toBeGreaterThan(0);

    // The tapped pack through the UI: coupon, price, Stripe's page.
    const tapped = await tapPopular();
    const popularList = streamPackAmountMinor(popular, cur);
    expect(popularList, `the seed prices the ${popular.size} pack in ${cur}`).toBeDefined();
    expectSale(tapped, `pack ${popular.size}, sale on`, stored.couponId!);
    expectPriced(tapped, `pack ${popular.size}, sale on`, popularList!, PACK_PERCENT);
    expect(tapped.id, "a sale is a new session").not.toBe(before.id);
    await expectFrameLacksCodeBox(page, money(salePayMinor(popularList!, PACK_PERCENT), cur));

    // EVERY pack, through the route: Stripe's rounding against `salePayMinor` on each list price. PACK_PERCENT is DERIVED to land on an
    // exact half for at least one of them (discount-percents.ts; 48, 24 and 72 can never), so this is where Stripe's charge and the
    // shown price could part, and the number of halves hit is asserted below, not assumed.
    let priced = 0;
    let halves = 0;
    for (const pack of STREAM_CREDIT_PACKS) {
      const list = streamPackAmountMinor(pack, cur);
      if (list === undefined) continue;
      const s = await openedByApi(page, "/api/billing/relay-checkout", { orgId: r.orgId, pack: pack.size, returnTo: "settings" });
      expectSale(s, `pack ${pack.size}, sale on`, stored.couponId!);
      expectPriced(s, `pack ${pack.size}, sale on`, list, PACK_PERCENT);
      expect(s.metadata, `pack ${pack.size}: the session is for the pack asked for`).toMatchObject({ kind: "stream_credits", org_id: r.orgId, pack: String(pack.size) });
      priced++;
      if (isHalfCase(list, PACK_PERCENT)) halves++;
    }
    expect(priced, "anti-vacuity: every pack with a price in the session's currency was checked against Stripe").toBeGreaterThan(0);
    expect(
      halves,
      `of ${priced} packs checked against Stripe in ${cur}, how many sat on an exact half at ${PACK_PERCENT}% (the percent is derived from the USD prices; any other currency needs its own)`,
    ).toBeGreaterThan(0);

    // OFF again.
    await adminSwitchOff(page, "stream_credit_packs");
    const after = await tapPopular();
    expectNoSale(after, `pack ${popular.size}, sale off again`);
    await expect(tile(popular.size).getByTestId("discount-chip")).toHaveCount(0);
    await expectFrameShows(page, PROMO_BOX);
  } finally {
    await setOwnerStaffRoleSql(r.orgId, null);
    await clearDiscountsSql();
  }
});

// ── 3 · Pro ────────────────────────────────────────────────────────────────────────────────────────────────────────────
test("Pro: the billing page says the first payment, the checkout carries the coupon and no code box, and off brings the box back", async ({ page, request }) => {
  requireRealKey();
  test.setTimeout(budget({ navs: 9, sessions: 3 }));
  await clearDiscountsSql();
  const r = await ensureRig(page, request);
  await setOwnerStaffRoleSql(r.orgId, "superadmin");
  const billing = `/o/${r.orgSlug}/settings/billing`;
  // The monthly tile's own buy button: the tile says the first payment, the button carries the trial / Go Pro wording (Task 9).
  const monthlyButton = (): Locator => page.getByTestId("pro-tile-monthly").getByRole("button");
  try {
    await apiJson(page.request, "/api/orgs/active", "POST", { org_id: r.orgId });
    // OFF: no sale line on the Pro tile, and a Pro checkout (opened with the body the button sends) has the code box.
    await page.goto(billing);
    await expect(page.locator("[data-pro-sale-line]"), "premise: the Pro upgrade tile is on the billing page, with no sale line").toHaveCount(0);
    await expect(page.getByRole("button", { name: /\S/ }).first()).toBeVisible({ timeout: NAV_MS });
    const off = await openedByApi(page, "/api/billing/checkout", { plan_key: "pro", interval: "monthly" });
    expectNoSale(off, "Pro, sale off");
    expect(off.mode, "Pro is a subscription checkout").toBe("subscription");

    // ON through the real section: each tile says what the FIRST payment is, and its button opens the checkout.
    const on = await adminSwitchOn(page, "pro", PRO_PERCENT);
    await page.goto(billing);
    await expect(page.getByTestId("pro-tile-monthly-price"), "the monthly tile's first-payment line").toHaveText(proFirstLine("monthly", PRO_PERCENT));
    await expect(page.getByTestId("pro-sale-trial"), "the discount lands after the trial").toHaveText(en("discount.afterTrial"));
    await expect(page.getByTestId("pro-tile-annual-price"), "the annual tile says it").toHaveText(proFirstLine("annual", PRO_PERCENT));
    await waitForHydration(monthlyButton());
    const s = await openedBy(page, "/api/billing/checkout", () => monthlyButton().click());
    expectSale(s, "Pro, sale on", on.couponId!);
    expect(s.mode, "Pro is a subscription checkout").toBe("subscription");
    expect(s.id, "a sale is a new session").not.toBe(off.id);
    // The trial comes first, so nothing is due today and Stripe reports no discount on the session itself (Task 0's measurement).
    expect(s.amount_total, "nothing is due today on a trial").toBe(0);
    // Nothing is due today, so the frame has no total to name: the pair is the plan itself, as Stripe's own line item calls it.
    const lines = await stripe.checkout.sessions.listLineItems(s.id, { limit: 1 });
    const planName = lines.data[0]?.description ?? "";
    expect(planName, "Stripe names the line the Pro checkout sells").toMatch(/\S/);
    await expectFrameLacksCodeBox(page, planName);

    // OFF once more: the code box is back, on a session of its own.
    await adminSwitchOff(page, "pro");
    const again = await openedByApi(page, "/api/billing/checkout", { plan_key: "pro", interval: "monthly" });
    expectNoSale(again, "Pro, sale off once more");
    await page.goto(billing);
    await expect(page.locator("[data-pro-sale-line]")).toHaveCount(0);
  } finally {
    await setOwnerStaffRoleSql(r.orgId, null);
    await clearDiscountsSql();
  }
});
