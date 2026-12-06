import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { seedSettingsOrg, releaseSettingsOrg, type SeededOrg } from "../settings-support";
import { orgGroupIdSql, setOrgSubscriptionSql } from "../helpers";
import { ORG_ADDON_RIDER_PLANS } from "../price-kit";
import { routes } from "../../src/lib/routes";

/**
 * W4 of the settings walkthrough programme — the Add-ons tab
 * (`/o/{slug}/settings/add-ons`, SPEC-6 §A5, v17 gap #293) and the route behind
 * it.
 *
 * STAFF-ONLY SINCE BILLING-GROUPS FIXES TASK 7: extra
 * organisation places are arranged by our team. The tab used to carry a
 * stepper that bought them; it now STATES how many places the bill holds and
 * links to the contact page, to every viewer alike, and
 * `POST /api/billing/extra-orgs` answers 401 to anyone but a superadmin. The
 * purchase steps this file used to drive (the stepper's bounds, its price
 * quote, its floor) went with the control; the floor itself is the staff
 * path's 423 now and is pinned in extra-org-addon.test.ts.
 *
 * What is left is what no unit test can see: WHICH note the page shows in each
 * group state on a real server, that no control survives anywhere on it, and
 * that the route refuses the customer at the wire. `apps/web` vitest is
 * `environment: "node"`; `add-ons-page.test.tsx` renders the component with
 * props handed to it, which proves the component and not the wiring.
 *
 * Reached with `routes.addOns(slug)`, NOT `settingsUrl(slug, "add-ons")`:
 * `add-ons` is a `SettingsNavKey` with its own route, and `settings/page.tsx`
 * falls an unrecognised `?tab=` back to "organization" SILENTLY.
 *
 * `mode: "default"`, matching settings-connect-gates.spec.ts: `fullyParallel`
 * would run `beforeAll` — and so `seedSettingsOrg` — once per worker against a
 * shared Pro user bounded to five owned orgs, and `serial` would skip every
 * test after the first red, which is the opposite of what a walkthrough is for.
 */
test.describe.configure({ mode: "default" });

/** Copy read from the dictionary the page renders from, never retyped — this
 *  folder's idiom (settings-org-tabs.spec.ts:60, settings-admin.spec.ts:11). */
const UI_EN: Record<string, string> = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../src/dictionaries/en/ui.json", import.meta.url)), "utf8"),
);

/** `t()`'s `{name}` interpolation. Throws on a missing key: a renamed key must
 *  red loudly here rather than resolve to a locator that matches nothing and
 *  times out three assertions later. */
function ui(key: string, vars: Record<string, string | number> = {}): string {
  const raw = UI_EN[key];
  if (raw === undefined) throw new Error(`missing en dictionary key: ${key}`);
  return raw.replace(/\{(\w+)\}/g, (_m, k: string) => String(vars[k] ?? `{${k}}`));
}

/** Budgets expressed in what each test does, never a flat literal beside a
 *  derived cost (AGENTS.md failure class 20). */
const NAV_MS = 20_000;
const API_MS = 6_000;
const budget = (navs: number, apis: number): number =>
  Math.max(60_000, 15_000 + navs * NAV_MS + apis * API_MS);

const READ_MS = 20_000;

/** The plan the beforeAll org is put on, and therefore the plan whose rider
 *  price every money assertion below is derived from. Named once so the seed
 *  lookups and the DB writes cannot drift apart. */
const PLAN = "pro";

let org: SeededOrg;

/**
 * Every org seeded INSIDE a test, registered at creation.
 *
 * A test-local `finally` is the fast path and not the guarantee: a Playwright
 * `test.setTimeout` does not unwind the test function, so on a timeout the
 * `finally` never runs — and a leaked seed permanently spends one of the shared
 * Pro user's five owner slots for the rest of the leg, which then 402s some
 * unrelated spec. This list is drained in `afterAll`, which DOES run.
 * `releaseSettingsOrg` is documented safe to call twice, so the two paths
 * cannot fight.
 */
const strays: SeededOrg[] = [];

/** Seed an org for one test and register it for the drain in the same breath —
 *  the two must never be separate statements, or a throw between them leaks. */
async function seedStray(
  request: APIRequestContext,
  opts: { plan?: "community" | "pro"; label?: string },
): Promise<SeededOrg> {
  const seeded = await seedSettingsOrg(request, opts);
  strays.push(seeded);
  return seeded;
}

// ---------------------------------------------------------------------------
// State the product itself has no path to set
// ---------------------------------------------------------------------------

/**
 * A short-lived direct connection, the same shape settings-connect-gates.spec.ts
 * and registration-connect.spec.ts open. Deliberately NOT `src/lib/db`:
 * importing it drags the app's whole DB/auth graph into the Playwright process.
 */
async function withDb<T>(fn: (sql: import("postgres").Sql) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL required");
  const { default: postgres } = await import("postgres");
  const sql = postgres(url, { connection: { search_path: "seazn_club" }, ssl: false });
  try {
    return await fn(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

/**
 * The plan key whose `orgs.max_owned` is NULL — unlimited (W8 F1).
 *
 * READ from `plan_entitlements` rather than typed, so a matrix change moves
 * this test with it instead of leaving it asserting yesterday's plan name
 * (AGENTS.md failure class 19). Throws when nothing is unlimited: the branch
 * under test would then be unreachable, and a test that quietly passed on an
 * unreachable branch is worse than a red one.
 */
async function unlimitedOrgCapPlan(): Promise<string> {
  return withDb(async (sql) => {
    const rows = await sql<{ plan_key: string }[]>`
      select plan_key from plan_entitlements
       where feature_key = 'orgs.max_owned' and int_value is null
       order by plan_key`;
    const plan = rows[0]?.plan_key;
    if (!plan) throw new Error("no plan grants an unlimited orgs.max_owned");
    return plan;
  });
}

/**
 * Give the group a live paid subscription WITHOUT Stripe.
 *
 * `hasLiveSubscription` (lib/subscription-status.ts) is `stripe_subscription_id
 * IS NOT NULL` **and** a status in the live set — two columns, not one — and
 * `seedSettingsOrg`'s Pro flip moves neither, so a freshly seeded Pro org has
 * no live subscription at all. That is a real product state (the plan row says
 * Pro, checkout was never completed), and the page has its own branch for it,
 * which is why the first test asserts that branch before this runs.
 *
 * The id is a fixture, and it is never dereferenced: the page reads only the
 * two columns, and the route refuses the customer before it reads anything.
 */
async function makeGroupLive(seeded: SeededOrg, planKey = PLAN): Promise<void> {
  await setOrgSubscriptionSql(seeded.orgId, {
    plan_key: planKey,
    status: "active",
    stripe_subscription_id: `sub_e2e_addons_${seeded.orgId.slice(0, 8)}`,
  });
}

/**
 * Put the group into a state where it ALREADY HOLDS places — the only way this
 * file can witness a real `extraOrgCount` rather than a zero that could not
 * have come out any other way.
 *
 * `walletIdFor` is `coalesce(subscription_id, id)`, so the rows are keyed on
 * the billing GROUP, and `target_org_id`/`target_competition_id` must be null —
 * that is exactly what `getAddOnsTab` filters on to keep a seat or a
 * competition-scoped grant out of this count. `status: 'active'`, not
 * 'granted': a granted comp counts toward capacity but is not a place the bill
 * pays for, and the note states paid places.
 */
async function seedRiders(orgId: string, qty: number): Promise<void> {
  const groupId = await orgGroupIdSql(orgId);
  await withDb(async (sql) => {
    await sql`
      insert into org_addons
        (wallet_id, target_org_id, target_competition_id, feature_key, delta_each, qty, status)
      values (${groupId}, null, null, 'orgs.max_owned', 1, ${qty}, 'active')`;
  });
}

/** Undo {@link seedRiders}. Idempotent, and run both in the test's own
 *  `finally` (so the tests that follow see a clean group) and again in
 *  `afterAll` (so a timeout cannot leave the rows behind). */
async function clearRiderFixtures(orgId: string): Promise<void> {
  const groupId = await orgGroupIdSql(orgId);
  await withDb(async (sql) => {
    await sql`delete from org_addons where wallet_id = ${groupId}`;
  });
}

/**
 * `POST /api/billing/extra-orgs`, naming the org in the header the product's
 * own client seams stamp (`x-seazn-org`, lib/org-scope.ts).
 *
 * Not `apiJson`: it sets no such header, so the call would land on whatever org
 * the shared cookie jar last pointed at — and `seedSettingsOrg` moves that
 * cookie on every seed, so the target would depend on test order. It also types
 * `error` as an object, while `handler`'s error branch answers a bare
 * `{ ok: false, error: "<string>" }`.
 */
async function postExtraOrgs(
  request: APIRequestContext,
  slug: string,
  body: unknown,
): Promise<{ status: number; error: string }> {
  const res = await request.fetch("/api/billing/extra-orgs", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-seazn-org": slug },
    data: body,
  });
  const json = (await res.json().catch(() => ({}))) as { error?: unknown };
  return { status: res.status(), error: typeof json.error === "string" ? json.error : "" };
}

// ---------------------------------------------------------------------------
// Page furniture
// ---------------------------------------------------------------------------

/** The page's control the purchase used to ship: its number field. Asserted ABSENT on every state below. */
const countField = (page: Page) => page.locator("[data-extra-org-count]");

/** The staff-only note for a bill holding `n` places, read from the dictionary. */
const staffNote = (page: Page, n: number) => page.getByText(ui("addOns.extraOrgs.staffOnly", { n }), { exact: true });

/** The contact link the note offers: `contactHref("more-orgs")`. */
const CONTACT_HREF = "/contact?topic=more-orgs";
const contactLink = (page: Page) => page.locator(`main a[href="${CONTACT_HREF}"]`);

/** No control on the tab: the purchase field is gone, and no input or form inside the settings content replaced it. Buttons are not
 *  counted: the page's own Tip trigger is one. */
async function expectNoControl(page: Page): Promise<void> {
  await expect(countField(page), "the purchase control's field is gone").toHaveCount(0);
  await expect(page.locator("main input, main form"), "…and no field or form replaced it").toHaveCount(0);
}

test.beforeAll(async ({ browser }) => {
  const ctx = await browser.newContext();
  try {
    org = await seedSettingsOrg(ctx.request, { plan: PLAN, label: "W4-addons" });
  } finally {
    await ctx.close();
  }
});

test.afterAll(async ({ browser }) => {
  // EVERY release lives here, never only in a `finally` inside a test: a
  // Playwright `test.setTimeout` does not unwind the test function, so a
  // `finally` there never runs and a leaked seed spends one of the shared Pro
  // user's five owner slots for the rest of the leg.
  const ctx = await browser.newContext();
  try {
    // The rider fixtures first — they are rows this file wrote by hand, and
    // nothing else deletes them (`org_addons.wallet_id` is plain text with no
    // FK, so dropping the organisation would orphan rather than cascade them).
    // Swallowed: the RELEASES below are the obligation, and one DB blip here
    // must not skip them.
    try {
      if (org) await clearRiderFixtures(org.orgId);
    } catch {
      // the releases are still owed
    }
    // Drained one at a time, each guarded, so one failure cannot strand the
    // rest. Every one of these is idempotent.
    for (const stray of strays.splice(0)) {
      try {
        await releaseSettingsOrg(ctx.request, stray);
      } catch {
        // best effort; the next stray still gets its turn
      }
    }
    if (org) await releaseSettingsOrg(ctx.request, org);
  } finally {
    await ctx.close();
  }
});

// ---------------------------------------------------------------------------

test("the extra-organisation control is gone; the staff-only note is shown", async ({
  page,
}: {
  page: Page;
}) => {
  test.setTimeout(budget(2, 0));

  // ARM ONE: Pro by plan row, but checkout never completed. The page says so
  // and offers nothing — no note about places on a bill that cannot hold one.
  await page.goto(routes.addOns(org.slug));
  await expect(
    page.getByText(ui("addOns.noLiveSubscription")),
    "a Pro plan row without a live subscription must be said in words",
  ).toBeVisible({ timeout: READ_MS });
  await expect(staffNote(page, 0), "no places note before there is a bill to hold them").toHaveCount(0);
  await expectNoControl(page);

  // ARM TWO: the same org, now billed. The note states the places the bill
  // holds (none yet) and links to the contact page — and nothing can be bought.
  await makeGroupLive(org);
  await page.reload();
  await expect(staffNote(page, 0), "a billed Pro group is told places are arranged by our team").toBeVisible({
    timeout: READ_MS,
  });
  await expect(contactLink(page), "…with one way to ask for more: the contact page").toHaveCount(1);
  await expect(contactLink(page)).toHaveText(ui("upgrade.contactUs"));
  await expect(page.getByText(ui("addOns.noLiveSubscription")), "…and the no-subscription notice is gone").toHaveCount(0);
  await expectNoControl(page);
});

test("the contact link opens the contact page with the more-organisations topic chosen", async ({
  page,
}: {
  page: Page;
}) => {
  test.setTimeout(budget(2, 0));

  await makeGroupLive(org);
  await page.goto(routes.addOns(org.slug));
  await expect(contactLink(page)).toBeVisible({ timeout: READ_MS });
  await contactLink(page).click();
  // The proxy rewrites the unprefixed path to /<locale>/contact, keeping the query.
  await expect(page, "the link lands on the contact page with its topic").toHaveURL(/\/contact\?topic=more-orgs$/, {
    timeout: NAV_MS,
  });
});

test("the payer's own POST to the places route is refused 401, before the body is read", async ({
  request,
}: {
  request: APIRequestContext;
}) => {
  test.setTimeout(budget(0, 3));

  // `request` is the shared Pro user's session — the payer of this bill, the
  // one person who could buy a place before places became staff-only. A malformed body would be
  // 422 if it were read, so the junk bodies' 401 is what shows the gate runs
  // first. What the refusal leaves on the bill is read back from a REAL Stripe
  // subscription in admin-extra-org-places.spec.ts: this bill's subscription
  // id is a fixture, and the route never writes org_addons (the webhook does).
  await makeGroupLive(org);
  for (const body of [{ count: 1, reason: "e2e payer" }, { count: 1 }, { count: "junk" }]) {
    const refused = await postExtraOrgs(request, org.slug, body);
    expect(refused.status, `${JSON.stringify(body)}: staff-only, refused before the body is read`).toBe(401);
  }
});

test("a community group is told to upgrade, offered no control, and refused 401 at the route", async ({
  page,
  request,
}: {
  page: Page;
  request: APIRequestContext;
}) => {
  test.setTimeout(budget(1, 1));

  // Anti-vacuity, derived from the seed rather than typed: if community ever
  // gained a rider SKU this case would silently stop testing the branch it is
  // named for.
  expect(
    ORG_ADDON_RIDER_PLANS,
    "community must have no rider SKU, or this case no longer applies",
  ).not.toContain("community");

  const community = await seedStray(request, { plan: "community", label: "W4-addons-nosub" });
  try {
    const refused = await postExtraOrgs(request, community.slug, { count: 1, reason: "e2e community" });
    expect(refused.status, "the route is staff-only for a community owner too").toBe(401);

    // Community hits the FIRST branch of the page's ladder (no places on this
    // plan), which is why the copy is the community notice rather than the
    // staff-only one.
    await page.goto(routes.addOns(community.slug));
    await expect(page.getByText(ui("addOns.communityNotice"))).toBeVisible({ timeout: READ_MS });
    await expect(staffNote(page, 0), "no places note on a plan that cannot hold one").toHaveCount(0);
    await expectNoControl(page);
  } finally {
    await releaseSettingsOrg(request, community);
  }
});

/**
 * W8 F1. An UNLIMITED cap is not a Community cap, and the ladder used to
 * conflate them.
 *
 * The plan that sets `orgs.max_owned` to NULL (V393 gave `enterprise` the
 * design doc's "∞") ALSO has no rider SKU in `stripe-plans.json` — nothing to
 * add to a group that already has no ceiling — so `getAddOnsTab` answers
 * `orgCap: null` AND `addonAvailable: false`. Both arms of that pair used to
 * land on the same first branch as Community, so the page told an unlimited
 * customer to "Upgrade to buy past the Community limit" one line under a
 * summary that had just said their plan sets no limit.
 *
 * WHICH ARM the ladder picks is pinned in `add-ons-page.test.tsx`. What it
 * cannot see is the rest of the stack: the plan matrix, `getAddOnsTab` (mocked
 * there), the dictionary reaching a real page, and the copy landing on a real
 * screen. This case drives all of that against a live database and a built
 * server, and reads the unlimited plan key out of `plan_entitlements` rather
 * than typing it.
 */
test("a group whose plan has no organisation limit is told it has nothing to add, not to upgrade", async ({
  page,
  request,
}: {
  page: Page;
  request: APIRequestContext;
}) => {
  test.setTimeout(budget(1, 0));

  const plan = await unlimitedOrgCapPlan();
  // Anti-vacuity, derived from the seed rather than typed: if that plan ever
  // gained a rider SKU it would stop failing `addonAvailable`, and this case
  // would no longer be standing on the branch it is named for.
  expect(
    ORG_ADDON_RIDER_PLANS,
    `${plan} must have no rider SKU, or this case no longer applies`,
  ).not.toContain(plan);

  const unlimited = await seedStray(request, { plan: "community", label: "W8-addons-unlimited" });
  try {
    // Staff-set plan: SQL is the only writer there is. Live subscription too,
    // so the branch under test must win ahead of BOTH the community notice and
    // the no-subscription one.
    await setOrgSubscriptionSql(unlimited.orgId, {
      plan_key: plan,
      status: "active",
      stripe_subscription_id: `sub_e2e_addons_unl_${unlimited.orgId.slice(0, 8)}`,
    });

    await page.goto(routes.addOns(unlimited.slug));

    // The summary the notice has to agree with, asserted FIRST, in the singular
    // at a count of one and never the plural (W8 F2) — both halves, because the
    // positive alone would pass on a page that rendered both.
    const capOne = ui("addOns.cap.summaryUnlimited.one", { count: 1 });
    const capOther = ui("addOns.cap.summaryUnlimited.other", { count: 1 });
    expect(capOne, "the singular and plural forms must actually differ").not.toBe(capOther);
    await expect(
      page.getByText(capOne),
      "the group really is on the unlimited plan, and its one organisation is counted in the singular",
    ).toBeVisible({ timeout: READ_MS });
    await expect(
      page.getByText(capOther),
      "…never the plural form at a count of one, which is what a flat key rendered",
    ).toHaveCount(0);

    await expect(
      page.getByText(ui("addOns.unlimitedNotice")),
      "…so the page says there is nothing here to add",
    ).toBeVisible({ timeout: READ_MS });
    await expect(
      page.getByText(ui("addOns.communityNotice")),
      "…and never the Community upsell, which has nothing to sell a group with no ceiling",
    ).toHaveCount(0);
    await expect(staffNote(page, 0), "…nor the places note: a place cannot raise a cap that is already unlimited").toHaveCount(0);
    await expectNoControl(page);
  } finally {
    await releaseSettingsOrg(request, unlimited);
  }
});

/**
 * LAST IN THE FILE ON PURPOSE. It is the only test that writes place rows onto
 * the shared org, and `mode: "default"` runs tests in declaration order — so if
 * its cleanup were ever skipped (a `test.setTimeout` does not unwind the
 * function), no later test can inherit the mess. `afterAll` clears the rows
 * regardless.
 */
test("a group that already holds places is told how many it holds, and still offered no control", async ({
  page,
}: {
  page: Page;
}) => {
  test.setTimeout(budget(1, 0));

  await makeGroupLive(org);
  await seedRiders(org.orgId, 2);
  try {
    await page.goto(routes.addOns(org.slug));
    // A value that could NOT have arrived by default: everywhere else in this
    // file the bill holds nothing, so "0" is what an unwired note would also say.
    await expect(staffNote(page, 2), "the note states the places the bill is billed for").toBeVisible({
      timeout: READ_MS,
    });
    await expect(staffNote(page, 0), "…not a zero that could have come out by default").toHaveCount(0);
    await expect(contactLink(page)).toHaveCount(1);
    await expectNoControl(page);
  } finally {
    // Fast path; `afterAll` is the guarantee.
    await clearRiderFixtures(org.orgId);
  }
});
