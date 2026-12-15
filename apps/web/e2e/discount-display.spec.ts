import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import {
  apiJson,
  clearDiscountsSql,
  expectNoHorizontalScroll,
  overflowingIn,
  planCapSql,
  restoreDiscountsSql,
  setDiscountSql,
  snapshotDiscountsSql,
  type DiscountRowSnapshot,
} from "./helpers";
import {
  DESKTOP_WIDTH,
  MATRIX_WIDTHS,
  PACK_PERCENT,
  PASS_PERCENT,
  PRO_PERCENT,
  chipText,
  consentDismissed,
  en,
  inlineSaleText,
  marketingLead,
  packOfSize,
  packPrices,
  passList,
  passNow,
  proFirstLine,
  seedFreeRig,
  signInAs,
  type FreeRig,
} from "./discount-kit";
import { money, passMinor, proMinor, salePayMinor } from "./price-kit";

// DISPLAY ONLY: what every buyer surface draws while a sale is on, and that none of them draws it when it is off. It seeds the
// `discount.*` rows by SQL with a coupon id that exists nowhere (`setDiscountSql`), which is exactly what a page needs: pages read
// the row and the percent and never ask Stripe about the coupon. Nothing here opens a checkout (a fake coupon would be refused by
// Stripe); the real coupon, the real Checkout Session and the embedded Stripe page are walkthrough/discount-switch.spec.ts's.
//
// SERIAL, and in the `serial` project on purpose (SERIAL_SPECS in playwright.config.ts): the three rows are global to the database,
// so a spec that turns one on changes every pricing assertion running beside it. One worker, one file at a time, and every test
// clears the rows first and in `afterAll`.
//
// Every figure comes from price-kit (the seed), `salePayMinor` (the half-up rule, guarded against production by
// e2e-price-kit-parity.test.ts), the percents the kit derives from the band, and the dictionary. Three DIFFERENT percents, one per
// product, so a surface that read another product's switch draws a different number and the text match fails.
test.describe.configure({ mode: "serial" });

const NAV_MS = 20_000;
const ACT_MS = 5_000;
/** Budget from the counts the test states, never a flat number beside a derived cost (AGENTS.md class 20). */
const budget = (c: { navs: number; acts?: number }): number => Math.max(60_000, c.navs * NAV_MS + (c.acts ?? 0) * ACT_MS);

const SEED_COUPON = "co_e2e_seed";
const GENERIC = { sport_key: "generic", variant_key: "score", config: { points: { w: 3, d: 1, l: 0 }, progressScore: false } };

// A developer's local database may hold a REAL sale: keep it, start from none, and put it back after the last test (CI's is fresh).
let savedSales: DiscountRowSnapshot[] = [];
test.beforeAll(async () => {
  savedSales = await snapshotDiscountsSql();
  await clearDiscountsSql();
});
test.afterAll(async () => {
  await restoreDiscountsSql(savedSales);
});

/** A visitor with nothing stored: what the marketing pages show a stranger. */
async function visitor(browser: Browser): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  await consentDismissed(page);
  return { ctx, page };
}

/** A community owner with a competition of their own, signed in on a fresh context. */
async function owner(browser: Browser, label: string): Promise<{ ctx: BrowserContext; page: Page; rig: FreeRig }> {
  const rig = await seedFreeRig(label);
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  await consentDismissed(page);
  await signInAs(page, rig.ownerEmail);
  return { ctx, page, rig };
}

const passStubOnPricing = (page: Page): Locator => page.locator("[data-pass-stub]");
/** The home page's three ticket stubs. The pass's is the one with a chip and no Pro sale line; Pro's carries `[data-pro-sale]`. */
const homePassStub = (page: Page): Locator =>
  page.locator(".mk-stub").filter({ has: page.getByTestId("discount-chip") }).filter({ hasNot: page.locator("[data-pro-sale]") });
const homeProStub = (page: Page): Locator => page.locator(".mk-stub").filter({ has: page.locator("[data-pro-sale]") });
/** The pricing page's Pro card: the one box holding the annual toggle (`.last()` is the innermost if a wrapper is also a `.card`). */
const proCardOnPricing = (page: Page): Locator => page.locator("div.card:has([data-annual-toggle])").last();

async function expectPassSaleOn(stub: Locator, percent: number): Promise<void> {
  await expect(stub.getByTestId("price-was"), "the struck list price").toHaveText(passList());
  await expect(stub.getByTestId("price-now"), "the price the buyer pays").toHaveText(passNow(percent));
  await expect(stub.getByTestId("discount-chip"), "the chip").toHaveText(chipText(percent));
}

async function expectNoSale(scope: Locator, what: string): Promise<void> {
  for (const id of ["discount-chip", "price-was"]) {
    await expect(scope.getByTestId(id), `${what}: no ${id} while the sale is off`).toHaveCount(0);
  }
}

test("Event Pass sale: the pricing ticket and the home stub draw it while it is on, and not before or after", async ({ browser }) => {
  test.setTimeout(budget({ navs: 10 }));
  await clearDiscountsSql();
  const { ctx, page } = await visitor(browser);
  try {
    // OFF first: the premise that the ticket is there at all (the pass is on sale), and that it carries the plain list price.
    await page.goto("/pricing");
    await expect(passStubOnPricing(page), "premise: the Event Pass ticket is on /pricing").toHaveCount(1);
    await expect(passStubOnPricing(page).locator("[data-pass-price]")).toContainText(passList());
    await expectNoSale(passStubOnPricing(page), "pricing ticket");
    await page.goto("/");
    await expect(page.locator(".mk-stub"), "premise: the home page has its ticket stubs").not.toHaveCount(0);
    await expectNoSale(page.locator(".mk-stub"), "home stubs");
    expect(await page.getByTestId("discount-chip").count(), "home: no chip anywhere while every sale is off").toBe(0);

    // ON for the pass alone.
    await setDiscountSql("event_pass", PASS_PERCENT, `${SEED_COUPON}_pass`);
    await page.goto("/pricing");
    await expectPassSaleOn(passStubOnPricing(page), PASS_PERCENT);
    await page.goto("/");
    await expect(homePassStub(page), "home: exactly one stub carries the pass sale").toHaveCount(1);
    await expectPassSaleOn(homePassStub(page), PASS_PERCENT);

    // ANOTHER PRODUCT: Pro's switch is still off, so Pro draws no sale on either page (a sale that leaked across products would).
    await expect(page.locator("[data-pro-sale]"), "home: the pass sale is not Pro's").toHaveCount(0);
    await page.goto("/pricing");
    await expect(page.locator("[data-pro-sale]"), "pricing: the pass sale is not Pro's").toHaveCount(0);
    await expect(proCardOnPricing(page).getByTestId("discount-chip")).toHaveCount(0);

    // AFTER A WITHDRAWAL: the rows are gone and both pages are back to the plain list price.
    const gone = await clearDiscountsSql();
    expect(gone, "the withdrawal removed the one row it seeded").toBe(1);
    await page.goto("/pricing");
    await expectNoSale(passStubOnPricing(page), "pricing ticket after the sale");
    await expect(passStubOnPricing(page).locator("[data-pass-price]")).toContainText(passList());
    await page.goto("/");
    expect(await page.getByTestId("discount-chip").count(), "home: no chip after the sale").toBe(0);
  } finally {
    await ctx.close();
    await clearDiscountsSql();
  }
});

test("Pro sale: the public pricing card and the home stub say 'for new subscribers' and the first-payment line", async ({ browser }) => {
  test.setTimeout(budget({ navs: 6, acts: 4 }));
  await clearDiscountsSql();
  const { ctx, page } = await visitor(browser);
  try {
    // OFF: the Pro card carries no sale block.
    await page.goto("/pricing");
    await expect(page.locator("[data-annual-toggle]"), "premise: the Pro card is on /pricing").toHaveCount(1);
    await expect(page.locator("[data-pro-sale]")).toHaveCount(0);

    await setDiscountSql("pro", PRO_PERCENT, `${SEED_COUPON}_pro`);
    await page.goto("/pricing");
    const card = proCardOnPricing(page);
    await expect(card.locator("[data-pro-sale-audience]"), "the public page labels the discount for new subscribers").toHaveText(
      en("discount.newSubscribers"),
    );
    await expect(card.locator("[data-pro-sale-trial]"), "the card offers the trial, so it says the discount lands after it").toHaveText(
      en("discount.afterTrial"),
    );
    // The annual toggle is on by default: the headline and the line are the yearly ones.
    await expect(card.getByTestId("price-was")).toHaveText(money(proMinor("annual")));
    await expect(card.getByTestId("price-now")).toHaveText(money(salePayMinor(proMinor("annual"), PRO_PERCENT)));
    await expect(card.getByTestId("discount-chip")).toHaveText(chipText(PRO_PERCENT));
    // Task 12: every price carries its period. The yearly headline (the sale price's own box: `price-now` and the suffix beside it) says
    // "/yr", the dictionary's own word, and the monthly one below does not.
    await expect(card.getByTestId("price-now").locator("xpath=.."), "the yearly headline says /yr").toContainText(en("billing.perYr"));
    await expect(card.locator("[data-pro-sale-line]")).toHaveText(proFirstLine("annual", PRO_PERCENT));
    // ...and the toggle moves the line to the monthly one (a second state of the same card).
    await card.locator("[data-annual-toggle]").click();
    await expect(card.locator("[data-pro-sale-line]")).toHaveText(proFirstLine("monthly", PRO_PERCENT));
    await expect(card.getByTestId("price-now")).toHaveText(money(salePayMinor(proMinor("monthly"), PRO_PERCENT)));
    await expect(card.getByTestId("price-now").locator("xpath=.."), "the monthly headline does not say /yr").not.toContainText(en("billing.perYr"));
    // ANOTHER PRODUCT: the pass's switch is off, so its ticket is plain beside Pro's sale.
    await expectNoSale(passStubOnPricing(page), "pricing pass ticket while only Pro is on sale");

    await page.goto("/");
    await expect(homeProStub(page), "home: exactly one stub carries the Pro sale").toHaveCount(1);
    await expect(homeProStub(page).locator("[data-pro-sale-audience]")).toHaveText(en("discount.newSubscribers"));
    await expect(homeProStub(page).locator("[data-pro-sale-line]")).toHaveText(proFirstLine("monthly", PRO_PERCENT));
    await expect(homeProStub(page).getByTestId("price-now")).toHaveText(money(salePayMinor(proMinor("monthly"), PRO_PERCENT)));
    await expect(homePassStub(page), "home: the Pro sale is not the pass's").toHaveCount(0);

    await clearDiscountsSql();
    await page.goto("/pricing");
    await expect(page.locator("[data-pro-sale]"), "after the sale the Pro card is plain again").toHaveCount(0);
  } finally {
    await ctx.close();
    await clearDiscountsSql();
  }
});

test("Seazn pack sale: every tile on Settings → Credits draws it, scoped per tile, and another product's sale does not reach it", async ({ browser }) => {
  test.setTimeout(budget({ navs: 8, acts: 2 }) + 30_000);
  await clearDiscountsSql();
  const { ctx, page, rig } = await owner(browser, "packs");
  try {
    const url = `/o/${rig.orgSlug}/settings/credits`;
    const tiles = page.locator('[data-testid^="credits-stream-buy-pack-"]');
    const sizeOf = async (tile: Locator): Promise<number> =>
      Number((await tile.getAttribute("data-testid"))!.replace("credits-stream-buy-pack-", ""));

    // OFF, and a PASS sale on beside it: the tiles are plain either way (the pass's switch is not the packs').
    await page.goto(url);
    await expect(page.locator('[data-testid="credits-stream-buy"]'), "premise: the buy block is offered on this org's credits page").toBeVisible({ timeout: NAV_MS });
    const n = await tiles.count();
    expect(n, "anti-vacuity: the page has pack tiles").toBeGreaterThan(0);
    await setDiscountSql("event_pass", PASS_PERCENT, `${SEED_COUPON}_pass`);
    await page.reload();
    await expect(tiles).toHaveCount(n);
    for (let i = 0; i < n; i++) await expectNoSale(tiles.nth(i), `tile ${i} while only the pass is on sale`);

    // The packs' own switch: every tile, each scoped by ITS testid (the three tiles repeat the same price testids).
    await setDiscountSql("stream_credit_packs", PACK_PERCENT, `${SEED_COUPON}_packs`);
    await page.reload();
    await expect(tiles).toHaveCount(n);
    let drawn = 0;
    for (let i = 0; i < n; i++) {
      const tile = tiles.nth(i);
      const pack = packOfSize(await sizeOf(tile));
      const prices = packPrices(pack, PACK_PERCENT);
      if (!prices) continue; // a pack with no usd price quotes nothing (no chip, no crash): the table says which
      await expect(tile.getByTestId("price-was"), `pack ${pack.size}: the struck list price`).toHaveText(prices.list);
      await expect(tile.getByTestId("price-now"), `pack ${pack.size}: the price the buyer pays`).toHaveText(prices.now);
      await expect(tile.getByTestId("discount-chip"), `pack ${pack.size}: the packs' percent, not the pass's`).toHaveText(chipText(PACK_PERCENT));
      drawn++;
    }
    expect(drawn, "anti-vacuity: at least one tile was checked against the table").toBeGreaterThan(0);

    // AFTER A WITHDRAWAL: both rows gone, every tile plain again with its list price.
    expect(await clearDiscountsSql(), "the withdrawal removed both seeded rows").toBe(2);
    await page.reload();
    for (let i = 0; i < n; i++) {
      const tile = tiles.nth(i);
      await expectNoSale(tile, `tile ${i} after the sale`);
      const prices = packPrices(packOfSize(await sizeOf(tile)), PACK_PERCENT);
      if (prices) await expect(tile).toContainText(prices.list);
    }
  } finally {
    await ctx.close();
    await clearDiscountsSql();
  }
});

test("UpgradeGate card and the pass buy page quote the sale; off, they quote the list price", async ({ browser }) => {
  // The gate is the one a community organiser meets at the division cap, so the rig fills the cap through the API first.
  const cap = await planCapSql("divisions.per_competition.max", "community");
  if (typeof cap !== "number") throw new Error(`divisions.per_competition.max must be a finite cap for community, got ${String(cap)}`);
  test.setTimeout(budget({ navs: 6, acts: cap + 6 }) + 30_000);
  await clearDiscountsSql();
  const { ctx, page, rig } = await owner(browser, "gate");
  try {
    for (let n = 1; n <= cap; n++) {
      const d = await apiJson(page.request, `/api/v1/competitions/${rig.compId}/divisions`, "POST", { name: `Division ${n}`, ...GENERIC });
      expect(d.status, `division ${n} of ${cap} on a community competition`).toBe(201);
    }
    const bitten = await apiJson(page.request, `/api/v1/competitions/${rig.compId}/divisions`, "POST", { name: `Division ${cap + 1}`, ...GENERIC });
    expect(bitten.status, "premise: the cap bites").toBe(402);

    const openGate = async (): Promise<Locator> => {
      await page.goto(`/o/${rig.orgSlug}/c/${rig.compSlug}/d/new`);
      await page.getByPlaceholder("U16 Boys T20").fill("Gate Trigger");
      await page.getByRole("button", { name: "Review", exact: true }).click();
      await page.getByRole("button", { name: "Create division" }).click();
      const gate = page.locator('[data-pass-gate][data-feature="divisions.per_competition.max"]');
      await expect(gate).toBeVisible({ timeout: 30_000 });
      return gate;
    };

    // OFF: the list price in the CTA, no chip words.
    let gate = await openGate();
    await expect(gate.locator("[data-pass-cta]")).toContainText(passList());
    await expect(gate.locator("[data-pass-cta]")).not.toContainText(chipText(PASS_PERCENT));

    // ON: the CTA quotes what the checkout charges, with the chip words beside it.
    await setDiscountSql("event_pass", PASS_PERCENT, `${SEED_COUPON}_pass`);
    gate = await openGate();
    await expect(gate.locator("[data-pass-cta]"), "the card's price is the sale price with the chip's words").toContainText(
      inlineSaleText(passMinor("event_pass"), PASS_PERCENT),
    );
    const href = await gate.locator("[data-pass-cta]").getAttribute("href");
    expect(href, "the CTA leads to this competition's upgrade page").toMatch(new RegExp(`/c/${rig.compSlug}/upgrade(\\?|$)`));

    // The page that CTA opens quotes the same sale.
    await page.goto(href!);
    await expect(page.locator("[data-pass-ticket]")).toContainText(passNow(PASS_PERCENT));
    await expect(page.locator("[data-pass-ticket]")).toContainText(chipText(PASS_PERCENT));

    // ANOTHER PRODUCT: only Pro on sale leaves the pass's offer at the list price.
    await clearDiscountsSql();
    await setDiscountSql("pro", PRO_PERCENT, `${SEED_COUPON}_pro`);
    await page.goto(href!);
    await expect(page.locator("[data-pass-ticket]")).toContainText(passList());
    await expect(page.locator("[data-pass-ticket]")).not.toContainText(chipText(PASS_PERCENT));
  } finally {
    await ctx.close();
    await clearDiscountsSql();
  }
});

// STALE SALE (plan & billing redesign, Task 5). The competition layout renders the Pro sale ONCE, and a layout is kept while a visitor moves
// between the pages below it, so what it drew can be older than the visit: a sale switched off since kept being quoted by the paywall, a price
// the checkout no longer charges. The provider now asks `GET /api/billing/sale-percents?org=<slug>` on mount and on every navigation and shows
// that answer over the layout's. Both halves are proven through the real producer and consumer: the real route (switched with `setDiscountSql`),
// the real provider, and the gate card a community owner meets at the division cap.
const GATE = '[data-pass-gate][data-feature="divisions.per_competition.max"]';

/** Fill the community division cap through the API, so the next create meets the gate. Returns the cap it filled. */
async function fillDivisionCap(page: Page, rig: FreeRig): Promise<number> {
  const cap = await planCapSql("divisions.per_competition.max", "community");
  if (typeof cap !== "number") throw new Error(`divisions.per_competition.max must be a finite cap for community, got ${String(cap)}`);
  for (let n = 1; n <= cap; n++) {
    const d = await apiJson(page.request, `/api/v1/competitions/${rig.compId}/divisions`, "POST", { name: `Division ${n}`, ...GENERIC });
    expect(d.status, `division ${n} of ${cap} on a community competition`).toBe(201);
  }
  return cap;
}

/** On the new-division form: submit one more division and return the gate card the cap raises. */
async function meetGate(page: Page): Promise<Locator> {
  await page.getByPlaceholder("U16 Boys T20").fill("Gate Trigger");
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByRole("button", { name: "Create division" }).click();
  const gate = page.locator(GATE);
  await expect(gate).toBeVisible({ timeout: 30_000 });
  return gate;
}

test("stale sale: a sale switched off after the competition layout rendered is not quoted on the next page inside it", async ({ browser }) => {
  const cap = await planCapSql("divisions.per_competition.max", "community");
  if (typeof cap !== "number") throw new Error(`divisions.per_competition.max must be a finite cap for community, got ${String(cap)}`);
  test.setTimeout(budget({ navs: 8, acts: cap + 10 }) + 30_000);
  await clearDiscountsSql();
  const { ctx, page, rig } = await owner(browser, "stale");
  try {
    await fillDivisionCap(page, rig);
    const home = `/o/${rig.orgSlug}/c/${rig.compSlug}`;
    const terms = async () =>
      (await apiJson<{ pro_percent: number | null; pro_months: number | null; pass_percent: number | null }>(page.request, `/api/billing/sale-percents?org=${rig.orgSlug}`)).data;

    // The route itself reads per request: ON, then OFF, with nothing cached between.
    await setDiscountSql("pro", PRO_PERCENT, `${SEED_COUPON}_pro`);
    expect((await terms())?.pro_percent, "the route quotes the Pro sale while it is on").toBe(PRO_PERCENT);

    // First arrival is a HARD load of the competition's home, so the layout renders with the sale ON; every move after it is soft (a marker
    // that lives only as long as this document proves no reload happened).
    await page.goto(home);
    await page.evaluate(() => {
      (window as unknown as { __staleSale?: number }).__staleSale = 1;
    });
    const intoNewDivision = async (): Promise<Locator> => {
      // The competition is at its division cap, so its "Add division" is a disabled button (#30) and there is no link to tap. The move stays SOFT
      // (no reload, which is what this test is about) through the app router's own push, which Next exposes on `window.next.router`.
      await expect(page.getByTestId("desk-add-division").first(), "premise: at the cap the add control is off").toBeDisabled();
      await page.evaluate((to) => (window as unknown as { next: { router: { push: (href: string) => void } } }).next.router.push(to), `${home}/d/new`);
      await page.waitForURL((u) => u.pathname === `${home}/d/new`, { timeout: NAV_MS });
      return meetGate(page);
    };

    let gate = await intoNewDivision();
    await expect(gate.locator("[data-pro-sale-trial]"), "the sale is quoted while it is on").toHaveCount(1);

    // Switched off behind the visitor's back, then a soft navigation inside the competition: back to its home, and on to the form again.
    await clearDiscountsSql();
    expect((await terms())?.pro_percent, "the route reads the switch again: no sale now").toBeNull();
    await page.goBack();
    await page.waitForURL((u) => u.pathname === home, { timeout: NAV_MS });
    gate = await intoNewDivision();
    await expect(gate.locator("[data-pro-sale-trial]"), "the sale is no longer quoted after it was switched off").toHaveCount(0);
    await expect(gate.locator("[data-pass-cta]"), "the pass's own button is still there").toBeVisible();
    expect(
      await page.evaluate(() => (window as unknown as { __staleSale?: number }).__staleSale),
      "anti-vacuity: every move was soft, the layout was never re-rendered by a reload",
    ).toBe(1);
  } finally {
    await ctx.close();
    await clearDiscountsSql();
  }
});

test("stale sale: the answer the client fetches replaces the sale the server painted first", async ({ browser }) => {
  const cap = await planCapSql("divisions.per_competition.max", "community");
  if (typeof cap !== "number") throw new Error(`divisions.per_competition.max must be a finite cap for community, got ${String(cap)}`);
  test.setTimeout(budget({ navs: 6, acts: cap + 10 }) + 30_000);
  await clearDiscountsSql();
  const { ctx, page, rig } = await owner(browser, "fetch");
  try {
    await fillDivisionCap(page, rig);
    await setDiscountSql("pro", PRO_PERCENT, `${SEED_COUPON}_pro`);
    const form = `/o/${rig.orgSlug}/c/${rig.compSlug}/d/new`;

    // POSITIVE PAIR: with the real route and the sale on, the gate quotes it (the first paint and the answer agree).
    await page.goto(form);
    await expect(
      (await meetGate(page)).locator("[data-pro-sale-trial]"),
      "premise: the sale is on, so the gate quotes it",
    ).toHaveCount(1);

    // The server's first paint STILL says sale (the row is on), but the answer the client fetches says there is none: the fetched one wins.
    let asked = 0;
    await page.route("**/api/billing/sale-percents*", async (route) => {
      asked += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, data: { pro_percent: null, pro_months: null, pass_percent: null } }),
      });
    });
    await page.goto(form);
    const gate = await meetGate(page);
    await expect(gate.locator("[data-pro-sale-trial]"), "the fetched answer (no sale) replaces the layout's percent").toHaveCount(0);
    expect(asked, "anti-vacuity: the page asked the route, and was answered by the test").toBeGreaterThan(0);
  } finally {
    await ctx.close();
    await clearDiscountsSql();
  }
});

test("a sale on every product fits at all seven widths: no horizontal scroll, nothing clipped on the pass ticket, the stubs or the Pro card", async ({ browser }) => {
  const pages = 3; // /pricing, / and the pass upgrade page, once per width (the seven matrix widths and the desktop one)
  test.setTimeout(budget({ navs: pages * (MATRIX_WIDTHS.length + 1) + 3 }));
  await clearDiscountsSql();
  const { ctx, page, rig } = await owner(browser, "widths");
  try {
    await setDiscountSql("event_pass", PASS_PERCENT, `${SEED_COUPON}_pass`);
    await setDiscountSql("pro", PRO_PERCENT, `${SEED_COUPON}_pro`);
    await setDiscountSql("stream_credit_packs", PACK_PERCENT, `${SEED_COUPON}_packs`);

    let measured = 0;
    // A scrolling rail is not clipped content: `overflowingIn` splits on the computed overflow-x, so `clipped` is the defect list and
    // `scrollable` (a reachable overflow) is allowed. The ticket sits in an `overflow-hidden` article, so a pass price that did not fit
    // would be CUT OFF rather than scrolled, which a "no horizontal scroll" check alone cannot see. The first element of `target` is
    // tagged and scanned by its tag (`querySelector` returns the first match of a selector, which is not always the one meant).
    const scan = async (target: Locator, what: string, width: number) => {
      // VISIBLE, not merely attached: a box with `display:none` has no geometry, so a scan of it finds nothing to clip and passes.
      await expect(target.first(), `${what} is visible on the page at ${width}px`).toBeVisible();
      const tag = `ds-${measured}`;
      await target.first().evaluate((el, t) => el.setAttribute("data-ds-scan", t), tag);
      const found = await overflowingIn(page, `[data-ds-scan="${tag}"]`, "*", `${what} is not on the page at ${width}`);
      expect(found.clipped, `${what} at ${width}px has clipped content`).toEqual([]);
      measured++;
    };
    const worth = marketingLead("en", "pricing.streams.worth");
    expect(worth, "premise: the dictionary's 'worth' lead-in is a word").toMatch(/\w/);

    // The two comparison rows the owner's streaming copy lives in (their `data-pricing-accordion-row` values are the matrix row keys).
    const ACCORDION_STREAM_ROWS = ["pricing.matrix.streaming.own_channel_free", "pricing.matrix.streaming.credits.monthly"];
    const scansAt: number[] = [];
    const regimes = new Map<number, "table" | "accordion">();
    for (const width of [...MATRIX_WIDTHS, DESKTOP_WIDTH]) {
      const before = measured;
      await page.setViewportSize({ width, height: 900 });

      await page.goto("/pricing");
      await expect(passStubOnPricing(page).getByTestId("discount-chip")).toBeVisible();
      await expectNoHorizontalScroll(page);
      await scan(passStubOnPricing(page), "the pricing pass stub", width);
      await scan(proCardOnPricing(page), "the Pro card", width);
      await scan(page.locator("div.card.pr-tear-top"), "the Community card", width);
      // The streaming rows the owner added (2026-12-14): the stub's own-channel line, and the credit lines that say what they are worth
      // (the pass stub's, Pro's and Community's). Each must exist, say "worth", and sit inside a box the scans above passed, so a row that
      // was hidden or dropped cannot make the scans vacuous.
      const ownChannel = page.locator("[data-pass-stub-own-channel]");
      await expect(ownChannel, `the stacked own-channel row is on the stub at ${width}px`).toHaveCount(1);
      await scan(ownChannel, "the own-channel row", width);
      for (const [what, line] of [
        ["pass stub", passStubOnPricing(page).locator("p", { hasText: worth })],
        ["Pro card", proCardOnPricing(page).locator("p", { hasText: worth })],
        ["Community card", page.locator("div.card.pr-tear-top p", { hasText: worth })],
      ] as const) {
        await expect(line.first(), `the ${what} credit line says what its credits are worth, at ${width}px`).toBeVisible();
        await scan(line, `the ${what} 'worth' line`, width);
      }
      // The comparison: a real table from the `md` breakpoint (its streaming rows sit in a `.scroll-x` rail: reachable, never cut off),
      // a per-plan accordion below it, where the table is `display:none` and has no geometry to scan. Whichever the width shows is the
      // one scanned, and EXACTLY ONE of them must be showing, so a width that shows neither cannot pass by scanning nothing. The
      // accordion's plans are closed on load: each is opened so its two streaming rows (the own-channel one and the credits one,
      // whose "worth" line is the long one) are rendered before they are measured.
      const tableShown = await page.locator("[data-pricing-matrix]").isVisible();
      expect(tableShown !== (await page.locator("[data-pricing-accordion]").isVisible()), `at ${width}px exactly one of the comparison table and the accordion is showing`).toBe(true);
      if (tableShown) {
        regimes.set(width, "table");
        await scan(page.locator("[data-pricing-matrix]"), "the comparison table", width);
      } else {
        regimes.set(width, "accordion");
        const plans = page.locator("[data-pricing-accordion-plan]");
        const planCount = await plans.count();
        expect(planCount, `the accordion lists the plans at ${width}px`).toBeGreaterThan(0);
        for (let i = 0; i < planCount; i++) {
          const plan = plans.nth(i);
          await plan.evaluate((el) => {
            (el as HTMLDetailsElement).open = true;
          });
          for (const row of ACCORDION_STREAM_ROWS) {
            await scan(plan.locator(`[data-pricing-accordion-row="${row}"]`), `the accordion's ${row} row, plan ${i}`, width);
          }
        }
      }

      await page.goto("/");
      await expect(homePassStub(page)).toHaveCount(1);
      await expectNoHorizontalScroll(page);
      const stubs = page.locator(".mk-stub");
      const stubCount = await stubs.count();
      expect(stubCount, `home at ${width}px: anti-vacuity, the stubs were found`).toBeGreaterThan(0);
      for (let i = 0; i < stubCount; i++) await scan(stubs.nth(i), `home stub ${i}`, width);
      await scan(homePassStub(page), "the home pass stub", width);

      await page.goto(`/o/${rig.orgSlug}/c/${rig.compSlug}/upgrade`);
      await expect(page.locator("[data-pass-ticket]")).toBeVisible({ timeout: NAV_MS });
      await expectNoHorizontalScroll(page);
      await scan(page.locator("[data-pass-ticket]"), "the pass upgrade ticket", width);
      scansAt.push(measured - before);
    }
    // Anti-vacuity: every width ran the same, non-empty set of scans (a width that skipped one would read as fewer).
    expect(scansAt, "one scan count per width").toHaveLength(MATRIX_WIDTHS.length + 1);
    expect(scansAt[0], "the first width scanned something").toBeGreaterThan(0);
    // The table and the accordion are different sets of scans, so "the same scans" holds WITHIN a regime; and both regimes must have been
    // met, or the run proved one of them only (the matrix widths straddle the breakpoint, so a run that met one lost a width).
    const widths = [...MATRIX_WIDTHS, DESKTOP_WIDTH];
    for (const regime of ["table", "accordion"] as const) {
      const counts = widths.flatMap((w, i) => (regimes.get(w) === regime ? [scansAt[i]!] : []));
      expect(counts.length, `anti-vacuity: at least one width showed the ${regime}`).toBeGreaterThan(0);
      expect(new Set(counts).size, `every ${regime} width ran the same scans: ${counts.join(", ")}`).toBe(1);
    }
  } finally {
    await ctx.close();
    await clearDiscountsSql();
  }
});

for (const locale of ["fr", "es"] as const) {
  test(`${locale}: the credits sheet at 768 and the billing pass offer at 320 hold the sale without clipping`, async ({ browser }, testInfo) => {
    test.setTimeout(budget({ navs: 4, acts: 2 }) + 30_000);
    await clearDiscountsSql();
    const { ctx, page, rig } = await owner(browser, `loc-${locale}`);
    try {
      await ctx.addCookies([{ name: "seazn_locale", value: locale, url: new URL(page.url()).origin }]);
      await setDiscountSql("stream_credit_packs", PACK_PERCENT, `${SEED_COUPON}_packs`);
      await setDiscountSql("event_pass", PASS_PERCENT, `${SEED_COUPON}_pass`);

      // The credits sheet: three tiles side by side at 768, each with a nowrap chip that could poke out of its tile.
      await page.setViewportSize({ width: 768, height: 1000 });
      await page.goto(`/o/${rig.orgSlug}/settings/credits`);
      await expect(page.locator('[data-testid="credits-stream-buy"]')).toBeVisible({ timeout: NAV_MS });
      await expect(page.locator('[data-testid="credits-stream-buy"]').getByTestId("discount-chip").first(), `${locale}: the chip draws, in ${locale}`).toHaveText(
        chipText(PACK_PERCENT, locale),
      );
      const sheet = await overflowingIn(page, '[data-testid="credits-stream-buy"]', "*", `the ${locale} credits sheet is not on the page`);
      expect(sheet.clipped, `${locale}: the credits sheet at 768 has clipped content`).toEqual([]);
      await expectNoHorizontalScroll(page);
      await testInfo.attach(`credits-${locale}-768`, { body: await page.screenshot(), contentType: "image/png" });

      // The billing page's pass offer: its CTA carries the price AND the chip words, and wraps inside a 320 card.
      await page.setViewportSize({ width: 320, height: 800 });
      await page.goto(`/o/${rig.orgSlug}/settings/billing`);
      const offer = page.locator("[data-pass-offer]");
      await expect(offer, `premise: the billing page offers this community org a pass`).toBeVisible({ timeout: NAV_MS });
      await expect(offer, `${locale}: the offer quotes the sale, in ${locale}`).toContainText(chipText(PASS_PERCENT, locale));
      const found = await overflowingIn(page, "[data-pass-offer]", "*", `the ${locale} pass offer is not on the page`);
      expect(found.clipped, `${locale}: the billing pass offer at 320 has clipped content`).toEqual([]);
      await expectNoHorizontalScroll(page);
      await testInfo.attach(`billing-offer-${locale}-320`, { body: await page.screenshot(), contentType: "image/png" });
    } finally {
      await ctx.close();
      await clearDiscountsSql();
    }
  });
}
