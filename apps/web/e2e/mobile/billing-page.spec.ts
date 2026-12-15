// Runs ONLY in the seven width projects (mobile-320/360/se/14/430, tablet-768/834 - MOBILE_SPECS in playwright.config.ts).
//
// The redesigned Plan & Billing page (plan-billing-redesign PR 6) at every phone and tablet width: the summary card per viewer, the four
// sections in their order and their columns, the control-set diff against the page this one replaced, the account menu's way in, the
// `#billing-group` deep link, and the signed-in /pricing pass column that sends a payer to `#event-pass`.
//
// NOT serial: every test makes its own organisation(s) and releases them in `finally`. The seven projects share ONE signed-in Pro payer and
// run side by side, so nothing here bends the shared organisation: each fixture is split onto a bill of its own first (a past-due state
// on the shared bill would change every other width's page mid-run).
//
// WHAT THE RIG CAN AND CANNOT DRAW. The CI rig has no Stripe: `getBillingOverview` answers null for a group with no `stripe_customer_id`,
// so `#payment-invoices` (the card, the billing details, the invoices, the promo link, the interval switch) is never on the page here, and a
// "Next charge" has no amount. Those pieces are walked against the real sandbox in e2e/walkthrough/settings-billing-panels.spec.ts. What
// IS drawn without Stripe, and is asserted below: the summary's facts that come from the database, the one action `summaryAction` names for
// a row with no card subscription, the sections that read local rows (Your plan, Who's on this bill, Event Pass), and the columns.
//
// Every sentence is read from en/ui.json (`en()`): a copy edit moves the assertion with it. The only typed strings are the old page's
// labels in OLD_CONTROLS (history, no longer in the dictionary) and "Keep Pro", which the component builds in code, not from a key.
import { test, expect, type Page } from "@playwright/test";
import {
  TAG,
  apiJson,
  expectNoHorizontalScroll,
  grantCompetitionPassSql,
  orgGroupIdSql,
  releaseSeededOrgSql,
  setOrgSubscriptionSql,
  splitOrgIntoOwnGroupSql,
  withDb,
} from "../helpers";
import { en, marketingLead } from "../discount-kit";
import { hitFloor, projectTag } from "./_shared";

const DAY_MS = 86_400_000;
const billingPath = (slug: string): string => `/o/${slug}/settings/billing`;
const widthOf = (page: Page): number => page.viewportSize()!.width;
/** Tailwind `md`: the two columns start here, and the account menu stops being a bottom sheet. */
const MD = 768;

/** The date the summary prints for an ISO instant: UTC and en, as `fmtDate` in components/billing-summary.tsx draws it. */
const summaryDate = (iso: string): string =>
  new Date(iso).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// ── fixtures ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Comp {
  id: string;
  slug: string;
  name: string;
}
interface Rig {
  orgId: string;
  slug: string;
  ownerId: string;
  /** A competition that holds an Event Pass (a local row, so the section draws without Stripe). */
  passed: Comp;
}

/** An organisation of the shared signed-in payer, with ONE competition that holds a pass: it makes `#event-pass` (the right column's content)
 *  exist for every viewer without Stripe, which is what lets the two-column assertion mean something. */
async function makeRig(page: Page, label: string): Promise<Rig> {
  const name = `Bill16 ${label} ${TAG}-${projectTag()}`;
  const made = await apiJson<{ id: string; slug: string }>(page.request, "/api/orgs", "POST", { name });
  expect(made.status, JSON.stringify(made.error)).toBeLessThan(300);
  const orgId = made.data!.id;
  const ownerId = await withDb(async (sql) => {
    const [row] = await sql<{ user_id: string }[]>`select user_id from org_members where org_id = ${orgId} and role = 'owner' limit 1`;
    if (!row) throw new Error(`organisation ${orgId} has no owner row`);
    return row.user_id;
  });
  const passed = await addCompetition(orgId, `${label}-passed`);
  await grantCompetitionPassSql(orgId, passed.id, "event_pass");
  return { orgId, slug: made.data!.slug, ownerId, passed };
}

/** A competition with no pass: the Community ticket and the paid pitch list it as a competition a pass could be bought for. */
async function addCompetition(orgId: string, label: string): Promise<Comp> {
  const tag = `${TAG}-${projectTag()}-${label}`.toLowerCase().replace(/[^a-z0-9-]/g, "-");
  const name = `Bill16 Cup ${label}`;
  const slug = `bill16-${tag}`;
  const id = await withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`
      insert into competitions (org_id, name, slug, visibility, branding, ends_on, status)
      values (${orgId}, ${name}, ${slug}, 'unlisted', ${sql.json({})}, ${"2099-12-31"}, 'draft')
      returning id`;
    return row!.id;
  });
  return { id, slug, name };
}

interface GroupRow {
  plan_key: string;
  status: string;
  trial_end: string | null;
  stripe_subscription_id: string | null;
  cancel_at_period_end: boolean;
  current_period_end: string | null;
}
/** Every column a state can touch, so one state never inherits the last one's leftovers. `trial_used_at` is cleared so Community's
 *  trial is still on offer (the summary's action reads "Start free trial", not "Go Pro"). */
async function writeGroup(groupId: string, row: GroupRow): Promise<void> {
  await withDb(async (sql) => {
    const res = await sql`
      update subscriptions set plan_key = ${row.plan_key}, status = ${row.status}, trial_end = ${row.trial_end},
             trial_used_at = null, stripe_subscription_id = ${row.stripe_subscription_id},
             cancel_at_period_end = ${row.cancel_at_period_end}, current_period_end = ${row.current_period_end}
       where id = ${groupId}`;
    if (res.count !== 1) throw new Error(`no billing group ${groupId}`);
  });
}
const COMMUNITY_ROW: GroupRow = {
  plan_key: "community",
  status: "active",
  trial_end: null,
  stripe_subscription_id: null,
  cancel_at_period_end: false,
  current_period_end: null,
};
const PRO_ACTIVE_ROW: GroupRow = { ...COMMUNITY_ROW, plan_key: "pro" };

/** Hand the organisation to ANOTHER user's bill: the signed-in owner then owns it but does not pay (a covered guest owner). */
async function coverByAnotherPayer(orgId: string): Promise<{ payerName: string }> {
  const payerName = `Bill16 Payer ${TAG}`;
  await withDb(async (sql) => {
    const [payer] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified)
      values (${`delivered+bill16-payer-${TAG}-${projectTag()}@resend.dev`}, ${payerName}, true) returning id`;
    const [group] = await sql<{ id: string }[]>`
      insert into subscriptions (owner_user_id, plan_key, status, quantity_paid)
      values (${payer!.id}, 'pro', 'active', 1) returning id`;
    await sql`update organizations set subscription_id = ${group!.id} where id = ${orgId}`;
  });
  return { payerName };
}

// ── what a page draws ─────────────────────────────────────────────────────────────────────────────────────────────────────

const ANCHORS = ["your-plan", "billing-group", "payment-invoices", "event-pass"] as const;

/** The section anchors that are on the page, in DOM order (the phone order). */
async function anchorsOnPage(page: Page): Promise<string[]> {
  return page.evaluate((ids) => {
    const present = ids.filter((id) => document.getElementById(id) !== null);
    return present.sort((a, b) =>
      document.getElementById(a)!.compareDocumentPosition(document.getElementById(b)!) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
  }, [...ANCHORS]);
}

/** Two columns from `md`, one below it, by the boxes and by the grid's own computed tracks. Returns how many assertions it made. */
async function expectColumns(page: Page, what: string): Promise<number> {
  const width = widthOf(page);
  const tracks = await page.getByTestId("billing-columns").evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
  expect(tracks, `${what}: the columns grid has ${width >= MD ? "two tracks" : "one track"} at ${width}px`).toBe(width >= MD ? 2 : 1);
  const left = await page.getByTestId("billing-col-left").boundingBox();
  const right = await page.getByTestId("billing-col-right").boundingBox();
  expect(left, `${what}: the left column has a box`).not.toBeNull();
  expect(right, `${what}: the right column is not empty, so it has a box (Event Pass is a local row)`).not.toBeNull();
  if (width >= MD) {
    expect(right!.x, `${what}: the right column sits beside the left`).toBeGreaterThanOrEqual(left!.x + left!.width - 1);
    expect(Math.abs(right!.y - left!.y), `${what}: the columns start on one line`).toBeLessThanOrEqual(2);
  } else {
    expect(right!.y, `${what}: the right column sits under the left`).toBeGreaterThanOrEqual(left!.y + left!.height - 1);
    expect(Math.abs(right!.x - left!.x), `${what}: one column, one left edge`).toBeLessThanOrEqual(2);
  }
  return 3;
}

async function openBilling(page: Page, slug: string): Promise<void> {
  await page.goto(billingPath(slug));
  await expect(page.getByTestId("billing-summary"), "the summary is on the page").toBeVisible({ timeout: 20_000 });
}

// ── 1. the summary, per viewer ────────────────────────────────────────────────────────────────────────────────────────────

interface StateCase {
  label: string;
  row: GroupRow;
  /** The ONE action in `billing-summary-cta`, or null where the state offers none. */
  cta: { role: "button" | "link"; name: string | RegExp } | null;
  /** The fact rows (`billing-summary-<id>`) that are drawn, and the ones that must not be. */
  facts: string[];
  absent: string[];
  /** Text a fact must carry, from the dictionary. */
  texts: [string, string][];
  alert: boolean;
}

test("the summary says each payer state's facts and carries its one action inside its card, in two columns from md, at this width", async ({ page }) => {
  test.setTimeout(240_000);
  const rig = await makeRig(page, "states");
  const inSixDays = new Date(Date.now() + 6 * DAY_MS).toISOString();
  const inTwentyDays = new Date(Date.now() + 20 * DAY_MS).toISOString();
  const fixtureSub = `sub_e2e_bill16_${TAG}_${projectTag()}`;
  // Each case reads from `summaryAction` / `summaryModel` (lib/billing-summary.ts) for a row with no card subscription behind it (the rig
  // has no Stripe): a paid plan with no LIVE subscription offers Downgrade, never "Add a card"; a failed payment with nothing to retry
  // has NO action (its only fix is the card section, which exists only when Stripe answered).
  const cases: StateCase[] = [
    {
      label: "Community",
      row: COMMUNITY_ROW,
      cta: { role: "button", name: en("billing.cta.startTrial") },
      facts: ["pay", "card", "orgs"],
      absent: ["next", "paid-by"],
      texts: [["pay", en("billing.summary.communityFree")], ["card", en("billing.summary.noneOnFile")]],
      alert: false,
    },
    {
      label: "active Pro with no Stripe subscription",
      row: PRO_ACTIVE_ROW,
      cta: { role: "button", name: en("billing.downgrade.button") },
      facts: ["pay", "next", "card", "orgs"],
      absent: ["paid-by"],
      texts: [["pay", en("billing.summary.nothing")], ["next", en("billing.summary.noSubscription")]],
      alert: false,
    },
    {
      label: "a trial with no card",
      row: { ...PRO_ACTIVE_ROW, status: "trialing", trial_end: inSixDays },
      cta: { role: "button", name: en("billing.downgrade.button") },
      facts: ["pay", "next", "card", "orgs"],
      absent: ["paid-by"],
      texts: [["card", en("billing.summary.noneOnFile")]],
      alert: false,
    },
    {
      label: "a subscription set to cancel",
      row: { ...PRO_ACTIVE_ROW, stripe_subscription_id: fixtureSub, cancel_at_period_end: true, current_period_end: inTwentyDays },
      // Typed: ResumeSubscriptionButton builds "Keep {plan}" in code, not from a dictionary key.
      cta: { role: "button", name: "Keep Pro" },
      facts: ["pay", "next", "card", "orgs"],
      absent: ["paid-by"],
      texts: [
        ["pay", en("billing.summary.nothingMore")],
        ["next", en("billing.proUntil", { plan: "Pro", date: summaryDate(inTwentyDays) })],
      ],
      alert: false,
    },
    {
      label: "past due",
      row: { ...PRO_ACTIVE_ROW, status: "past_due", stripe_subscription_id: fixtureSub },
      cta: null,
      facts: ["pay", "card", "orgs"],
      absent: ["next", "paid-by"],
      texts: [],
      alert: true,
    },
  ];
  let checked = 0;
  let columns = 0;
  try {
    await splitOrgIntoOwnGroupSql(rig.orgId);
    const groupId = await orgGroupIdSql(rig.orgId);
    for (const c of cases) {
      await writeGroup(groupId, c.row);
      await openBilling(page, rig.slug);
      const summary = page.getByTestId("billing-summary");
      const cta = summary.getByTestId("billing-summary-cta");

      // The ONE action: present with its name, or absent.
      if (c.cta) {
        await expect(cta, `${c.label}: the action wrapper`).toHaveCount(1);
        const control = c.cta.role === "link" ? cta.getByRole("link", { name: c.cta.name }) : cta.getByRole("button", { name: c.cta.name });
        await expect(control, `${c.label}: the action`).toHaveCount(1);
      } else {
        await expect(cta, `${c.label}: no action wrapper`).toHaveCount(0);
      }
      // Every `.btn` of the summary is inside the summary card, and there are exactly as many as the state's action count.
      const buttons = summary.locator(".btn");
      await expect(buttons, `${c.label}: the summary's buttons`).toHaveCount(c.cta ? 1 : 0);
      const card = (await summary.boundingBox())!;
      for (let i = 0; i < (c.cta ? 1 : 0); i += 1) {
        const b = (await buttons.nth(i).boundingBox())!;
        expect(b.x, `${c.label}: button ${i} starts inside the card`).toBeGreaterThanOrEqual(card.x - 0.5);
        expect(b.x + b.width, `${c.label}: button ${i} ends inside the card`).toBeLessThanOrEqual(card.x + card.width + 0.5);
        checked += 1;
      }

      for (const id of c.facts) await expect(summary.getByTestId(`billing-summary-${id}`), `${c.label}: the ${id} fact`).toHaveCount(1);
      for (const id of c.absent) await expect(summary.getByTestId(`billing-summary-${id}`), `${c.label}: no ${id} fact`).toHaveCount(0);
      for (const [id, text] of c.texts) await expect(summary.getByTestId(`billing-summary-${id}`), `${c.label}: the ${id} fact's words`).toContainText(text);
      await expect(summary.getByRole("alert"), `${c.label}: the failed-payment alert is ${c.alert ? "" : "not "}drawn`).toHaveCount(c.alert ? 1 : 0);
      if (c.alert) await expect(summary.getByRole("alert")).toContainText(en("billing.paymentFailed"));
      checked += c.facts.length + c.absent.length + c.texts.length + 2;

      // The four anchors that exist without Stripe, in the phone order; the payment section is Stripe's and must be absent here.
      expect(await anchorsOnPage(page), `${c.label}: Your plan, Who's on this bill, then Event Pass (no Stripe: no payment section)`).toEqual([
        "your-plan",
        "billing-group",
        "event-pass",
      ]);
      columns += await expectColumns(page, c.label);
      await expectNoHorizontalScroll(page);
      checked += 1;
    }
  } finally {
    // Back to a non-live community bill (a fixture subscription id must not outlive the test), then the slot returned.
    await setOrgSubscriptionSql(rig.orgId, { plan_key: "community", status: "active", stripe_subscription_id: null });
    await releaseSeededOrgSql(rig.orgId);
  }
  expect(checked, "anti-vacuity: every state's action, facts, anchors and scroll check ran").toBeGreaterThan(cases.length * 5);
  expect(columns, "anti-vacuity: the column geometry was measured in every state").toBe(cases.length * 3);
});

test("a covered guest owner sees who pays, no action, no card, and keeps the passes the organisation bought; the payment section draws nothing", async ({ page }) => {
  test.setTimeout(120_000);
  const rig = await makeRig(page, "covered");
  let checked = 0;
  try {
    const { payerName } = await coverByAnotherPayer(rig.orgId);
    await openBilling(page, rig.slug);
    const summary = page.getByTestId("billing-summary");

    // Who pays, and the covered note naming them (the model hides the payer's email and any instrument: the name only).
    await expect(summary.getByTestId("billing-summary-paid-by")).toContainText(payerName);
    await expect(summary).toContainText(en("billing.billedBy.named", { payer: payerName }));
    checked += 2;
    // Nothing the viewer could press: no action, no card fact, no organisation count (it is the payer's listing).
    await expect(summary.getByTestId("billing-summary-cta"), "no action for a viewer who does not pay").toHaveCount(0);
    await expect(summary.locator(".btn"), "no summary button").toHaveCount(0);
    for (const id of ["card", "orgs", "next"]) await expect(summary.getByTestId(`billing-summary-${id}`), `no ${id} fact`).toHaveCount(0);
    await expect(summary.getByRole("alert"), "a covered viewer is told nothing about a failed payment").toHaveCount(0);
    checked += 6;

    // R3: the organisation's own pass purchase is kept, read-only, with its competition's name. R7's "Your past invoices" needs a former
    // payer's Stripe invoices, so the rig cannot draw them; what it can prove is that the payment section draws NOTHING when there are none.
    const purchases = page.locator("[data-pass-purchases]");
    await expect(purchases, "R3: the past purchase is on the page").toBeVisible();
    await expect(purchases).toContainText(rig.passed.name);
    await expect(page.getByText(en("billing.pastInvoices.title")), "R7: no receipts to show, no frame for them").toHaveCount(0);
    await expect(page.locator("#payment-invoices"), "a section with nothing to show draws no root").toHaveCount(0);
    await expect(page.locator("[data-pass-offer]"), "a covered organisation is offered no pass").toHaveCount(0);
    checked += 5;

    expect(await anchorsOnPage(page), "Your plan, then Event Pass: no group section for a viewer who does not pay").toEqual(["your-plan", "event-pass"]);
    await expect(page.locator("#billing-group"), "the group section is the payer's").toHaveCount(0);
    await expectColumns(page, "covered");
    await expectNoHorizontalScroll(page);
    checked += 3;
  } finally {
    await releaseSeededOrgSql(rig.orgId);
  }
  expect(checked, "anti-vacuity: the covered guest's checks ran").toBe(16);
});

// ── 2. the control-set diff (R8) ──────────────────────────────────────────────────────────────────────────────────────────

/** One interactive control as the live page draws it, outside the group panel (that component moved verbatim and is covered by
 *  billing-groups.spec.ts; its per-row buttons repeat by design). */
interface Ctl {
  role: "button" | "link";
  name: string;
  href: string | null;
}

async function liveControls(page: Page): Promise<Ctl[]> {
  return page.evaluate(() => {
    const root = document.querySelector('[data-testid="billing-columns"]')!.parentElement!;
    const panels = Array.from(root.querySelectorAll('[data-testid="billing-group-panel"]'));
    const norm = (s: string): string => s.replace(/\s+/g, " ").trim();
    const out: { role: "button" | "link"; name: string; href: string | null }[] = [];
    for (const el of Array.from(root.querySelectorAll<HTMLElement>("a[href], button, [role=button]"))) {
      if (panels.some((p) => p.contains(el))) continue;
      if (el.getClientRects().length === 0) continue;
      const isLink = el.tagName === "A";
      out.push({ role: isLink ? "link" : "button", name: norm(el.getAttribute("aria-label") ?? el.textContent ?? ""), href: isLink ? el.getAttribute("href") : null });
    }
    return out;
  });
}

interface Pred {
  role: "button" | "link";
  name?: RegExp;
  href?: RegExp;
}
const matches = (c: Ctl, p: Pred): boolean => c.role === p.role && (!p.name || p.name.test(c.name)) && (!p.href || (c.href !== null && p.href.test(c.href)));
const countOf = (all: Ctl[], p: Pred): number => all.filter((c) => matches(c, p)).length;
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A control the OLD page drew for a viewer. `kept`: the same control is on the page exactly once (R8: each control once). `moved`: the old
 * one is gone and `now` is on the page exactly once, with the reason a reviewer can check.
 */
type OldControl =
  | { id: string; old: Pred; fate: "kept" }
  | { id: string; old: Pred; fate: "moved"; now: Pred; because: string };

// The list below was read from the page as it stood at origin/main d1e8f418ee (the commit this programme branched from):
//   git show d1e8f418ee:apps/web/src/app/o/[orgSlug]/settings/billing/page.tsx
//   git show d1e8f418ee:apps/web/src/dictionaries/en/ui.json          (the old labels below that are no longer in the dictionary)
// For the rig's viewers (no Stripe: no card, no invoices, no interval switch, no promo, no Cancel) the old page drew these controls outside
// the group panel. EXCEPTIONS, each named with the task that made it:
//  - the AI-credits pointer card (`billing.credits.link`, "Manage AI credits", href ?kind=ai) is GONE. Task 8 folded it into the Usage card as
//    ONE "Manage credits" link on the Seazn side (?kind=stream), the side the Credits tab leads with; the AI side is one tap away on the tab.
//  - the Pro card's two buttons "Start free trial — {price}" and "or {price} monthly" (`billing.orMonthly`) are GONE. Task 14 gave each
//    interval a tile with its own button, named for its interval ("Start free trial, yearly" / ", monthly"), and Task 7 put the lime
//    "Start free trial" in the summary as the state's one action (that one is NEW, so it is counted under `added`, not here).
//  - Downgrade (a paid plan with no live Stripe subscription) was in the plan card; it is the summary's action now. Same label, still once.
const OLD_CREDITS_POINTER: Pred = { role: "link", href: /\/settings\/credits\?kind=ai$/ };
const creditsMovedTo = (slug: string): Pred => ({ role: "link", name: new RegExp(`^${esc(en("billing.credits.manage"))}$`), href: new RegExp(`^/o/${esc(slug)}/settings/credits\\?kind=stream$`) });
const TASK8 = "Task 8: one Manage credits link inside the Usage card, opening the Seazn side";
const downgrade: OldControl = { id: "Downgrade to Community", old: { role: "button", name: new RegExp(`^${esc(en("billing.downgrade.button"))}$`) }, fate: "kept" };
const competitionLink = (rig: Rig): OldControl => ({
  id: `link to ${rig.passed.name}`,
  old: { role: "link", href: new RegExp(`^/o/${esc(rig.slug)}/c/${esc(rig.passed.slug)}$`) },
  fate: "kept",
});

const OLD_CONTROLS = {
  "payer on Pro": (rig: Rig): OldControl[] => [
    downgrade,
    competitionLink(rig),
    { id: "Manage AI credits", old: OLD_CREDITS_POINTER, fate: "moved", now: creditsMovedTo(rig.slug), because: TASK8 },
  ],
  "owner on Community": (rig: Rig, open: Comp): OldControl[] => [
    {
      id: "Start free trial — {price}",
      old: { role: "button", name: new RegExp(`^${esc(en("billing.cta.startTrial"))} — `) },
      fate: "moved",
      now: { role: "button", name: new RegExp(`^${esc(en("billing.cta.startTrialYearly"))}$`) },
      because: "Task 14: the yearly tile's own button, named for its interval",
    },
    {
      id: "or {price} monthly",
      old: { role: "button", name: /^or .+ monthly$/ },
      fate: "moved",
      now: { role: "button", name: new RegExp(`^${esc(en("billing.cta.startTrialMonthly"))}$`) },
      because: "Task 14: the monthly tile's own button, named for its interval",
    },
    competitionLink(rig),
    { id: `pass offer for ${open.name}`, old: { role: "link", href: new RegExp(`^/o/${esc(rig.slug)}/c/${esc(open.slug)}/upgrade$`) }, fate: "kept" },
    { id: "Manage AI credits", old: OLD_CREDITS_POINTER, fate: "moved", now: creditsMovedTo(rig.slug), because: TASK8 },
  ],
  "covered guest owner": (rig: Rig): OldControl[] => [
    competitionLink(rig),
    { id: "Manage AI credits", old: OLD_CREDITS_POINTER, fate: "moved", now: creditsMovedTo(rig.slug), because: TASK8 },
  ],
  "payer who is not a member (viaPayer)": (rig: Rig): OldControl[] => [
    downgrade,
    { id: "Manage AI credits", old: OLD_CREDITS_POINTER, fate: "moved", now: creditsMovedTo(rig.slug), because: TASK8 },
  ],
} as const;

/** Check one viewer's live controls against the old list. Returns how many old controls it checked. */
function diffControls(viewer: string, live: Ctl[], old: OldControl[]): number {
  expect(old.length, `${viewer}: the old list is not empty`).toBeGreaterThan(0);
  expect(live.length, `${viewer}: the live page has controls`).toBeGreaterThan(0);
  for (const o of old) {
    if (o.fate === "kept") {
      expect(countOf(live, o.old), `${viewer}: "${o.id}" is on the page exactly once`).toBe(1);
    } else {
      expect(countOf(live, o.old), `${viewer}: the old "${o.id}" is gone (${o.because})`).toBe(0);
      expect(countOf(live, o.now), `${viewer}: "${o.id}" now lives in one place (${o.because})`).toBe(1);
    }
  }
  // R8's other half: no control is drawn twice (the same role, name and target), so no action is offered in two places.
  const seen = new Map<string, number>();
  for (const c of live) seen.set(`${c.role}|${c.name}|${c.href ?? ""}`, (seen.get(`${c.role}|${c.name}|${c.href ?? ""}`) ?? 0) + 1);
  const twice = [...seen].filter(([, n]) => n > 1).map(([k]) => k);
  expect(twice, `${viewer}: no control appears twice outside the group panel`).toEqual([]);
  return old.length;
}

test("no control the old page gave a viewer is lost or doubled: payer on Pro, owner on Community, covered guest owner, payer who is not a member", async ({ page }) => {
  test.setTimeout(240_000);
  const counts: Record<string, number> = {};
  const rigs: Rig[] = [];
  try {
    // payer on Pro: a paid plan with no live Stripe subscription (the rig has none), whose action is Downgrade
    const pro = await makeRig(page, "cs-pro");
    rigs.push(pro);
    await splitOrgIntoOwnGroupSql(pro.orgId);
    await setOrgSubscriptionSql(pro.orgId, { plan_key: "pro", status: "active", stripe_subscription_id: null });
    await openBilling(page, pro.slug);
    counts["payer on Pro"] = diffControls("payer on Pro", await liveControls(page), OLD_CONTROLS["payer on Pro"](pro));

    // owner on Community, with a competition a pass could still be bought for
    const community = await makeRig(page, "cs-community");
    rigs.push(community);
    await splitOrgIntoOwnGroupSql(community.orgId);
    const open = await addCompetition(community.orgId, "cs-open");
    await openBilling(page, community.slug);
    counts["owner on Community"] = diffControls("owner on Community", await liveControls(page), OLD_CONTROLS["owner on Community"](community, open));

    // covered guest owner
    const covered = await makeRig(page, "cs-covered");
    rigs.push(covered);
    await coverByAnotherPayer(covered.orgId);
    await openBilling(page, covered.slug);
    counts["covered guest owner"] = diffControls("covered guest owner", await liveControls(page), OLD_CONTROLS["covered guest owner"](covered));

    // payer who is not a member: the signed-in user pays for the bill but holds no seat in the organisation
    const via = await makeRig(page, "cs-via");
    rigs.push(via);
    await splitOrgIntoOwnGroupSql(via.orgId);
    await setOrgSubscriptionSql(via.orgId, { plan_key: "pro", status: "active", stripe_subscription_id: null });
    await withDb(async (sql) => {
      await sql`delete from org_members where org_id = ${via.orgId} and user_id = ${via.ownerId}`;
    });
    await openBilling(page, via.slug);
    // The old page's competition link is a MEMBER's (passes are the owner's to read), so a non-member never had it: not in the list.
    counts["payer who is not a member (viaPayer)"] = diffControls(
      "payer who is not a member (viaPayer)",
      await liveControls(page),
      OLD_CONTROLS["payer who is not a member (viaPayer)"](via),
    );
    await expect(page.getByTestId("billing-group-panel"), "the payer's group panel is on the page").toBeVisible({ timeout: 20_000 });
    await expectNoHorizontalScroll(page);
  } finally {
    for (const r of rigs) await releaseSeededOrgSql(r.orgId);
  }
  // Reported per viewer: how many old controls were found and checked (a zero would be a vacuous pass).
  test.info().annotations.push({ type: "control-set", description: JSON.stringify(counts) });
  expect(Object.keys(counts), "all four viewers were diffed").toHaveLength(4);
  for (const [viewer, n] of Object.entries(counts)) expect(n, `${viewer}: old controls checked`).toBeGreaterThan(0);
});

// ── 3. the way in: the account menu, and the deep link ────────────────────────────────────────────────────────────────────

test("the account menu's Plan & Billing row is tappable and opens the page with its rail tab marked current, at this width", async ({ page }) => {
  test.setTimeout(90_000);
  const rig = await makeRig(page, "menu");
  try {
    await splitOrgIntoOwnGroupSql(rig.orgId);
    const active = await apiJson(page.request, "/api/orgs/active", "POST", { org_id: rig.orgId });
    expect(active.status).toBeLessThan(300);
    await page.goto(`/o/${rig.slug}`);
    const trigger = page.locator("header.app-gantry").getByTestId("account-menu-trigger");
    await expect(trigger).toBeVisible({ timeout: 20_000 });
    await trigger.click();
    const row = page.getByTestId("account-menu-billing");
    await expect(row, "the menu row").toBeVisible();
    await expect(row).toHaveText(en("payments.planBilling"));
    // On a phone the menu is a bottom sheet: the row is hit-tested at both edges and its centre (`elementFromPoint`), so a scrim or
    // a neighbour sitting over it is a failure, and it carries the 44 px floor. From md it is a dropdown of denser rows.
    await hitFloor(row, `account menu row at ${widthOf(page)}px`, widthOf(page) < MD ? 44 : 1);
    await row.click();
    await page.waitForURL((u) => u.pathname === billingPath(rig.slug), { timeout: 20_000 });
    await expect(page.getByTestId("billing-summary")).toBeVisible({ timeout: 20_000 });
    const current = page.locator('nav a[aria-current="page"]');
    await expect(current, "exactly one rail tab is current").toHaveCount(1);
    await expect(current).toHaveText(en("payments.planBilling"));
    await expectNoHorizontalScroll(page);
  } finally {
    await releaseSeededOrgSql(rig.orgId);
  }
});

test("the #billing-group address lands on the group section, in view, once the panel has drawn, at this width", async ({ page }) => {
  test.setTimeout(90_000);
  const rig = await makeRig(page, "deeplink");
  try {
    await splitOrgIntoOwnGroupSql(rig.orgId);
    await page.goto(`${billingPath(rig.slug)}#billing-group`);
    // The root is empty at load and the panel fills it in an effect, so the check waits for the panel and THEN asks where the section is.
    await expect(page.getByTestId("billing-group-panel")).toBeVisible({ timeout: 20_000 });
    await expect
      .poll(
        async () =>
          page.locator("#billing-group").evaluate((el) => {
            const r = el.getBoundingClientRect();
            return r.top < window.innerHeight && r.bottom > 0;
          }),
        { message: "#billing-group is in the viewport after the panel drew", timeout: 10_000 },
      )
      .toBe(true);
    await expectNoHorizontalScroll(page);
  } finally {
    await releaseSeededOrgSql(rig.orgId);
  }
});

// ── 4. /pricing, signed in ────────────────────────────────────────────────────────────────────────────────────────────────

test("/pricing sends a Pro owner to Add a pass on Plan & Billing, and keeps Pick a competition for Community, at this width", async ({ page }) => {
  test.setTimeout(150_000);
  const pro = await makeRig(page, "pricing-pro");
  const community = await makeRig(page, "pricing-community");
  let checked = 0;
  try {
    // A competition no pass covers yet, so Event Pass has an offer to draw where the pitch lands.
    await addCompetition(pro.orgId, "pricing-open");
    await splitOrgIntoOwnGroupSql(pro.orgId);
    await setOrgSubscriptionSql(pro.orgId, { plan_key: "pro", status: "active", stripe_subscription_id: null });
    await splitOrgIntoOwnGroupSql(community.orgId);

    // PRO owner: the pitch sentence, its comparison rows, and "Add a pass · {price}" leading to the pass section of the billing page.
    expect((await apiJson(page.request, "/api/orgs/active", "POST", { org_id: pro.orgId })).status).toBeLessThan(300);
    await page.goto("/pricing");
    await expect(page.locator("[data-pass-pitch]"), "a Pro reader is pitched the axes where the pass beats Pro").toHaveCount(1);
    const rows = page.locator("[data-pass-pitch-row]");
    expect(await rows.count(), "anti-vacuity: the pitch has comparison rows").toBeGreaterThan(0);
    await expect(page.locator("[data-pass-pitch-rows]")).toBeVisible();
    const lead = en("billing.pitch.cta", { price: "\u0000" }).split("\u0000")[0]!;
    const cta = page.locator("[data-pass-column-cta]");
    await expect(cta, "one pass button").toHaveCount(1);
    await expect(cta).toHaveText(new RegExp(`^${esc(lead)}\\S`));
    await expect(cta).toHaveAttribute("href", `${billingPath(pro.slug)}#event-pass`);
    checked += 5;
    await cta.click();
    await page.waitForURL((u) => u.pathname === billingPath(pro.slug) && u.hash === "#event-pass", { timeout: 20_000 });
    await expect(page.locator("#event-pass"), "the address lands on a section that exists").toBeAttached({ timeout: 20_000 });
    checked += 2;

    // COMMUNITY owner: no pitch, the competition list's own words.
    expect((await apiJson(page.request, "/api/orgs/active", "POST", { org_id: community.orgId })).status).toBeLessThan(300);
    await page.goto("/pricing");
    const comCta = page.locator("[data-pass-column-cta]");
    await expect(comCta).toHaveCount(1);
    await expect(comCta).toHaveText(marketingLead("en", "pricing.pass.ctaSignedIn"));
    await expect(page.locator("[data-pass-pitch]"), "Community is not pitched").toHaveCount(0);
    checked += 3;
    await expectNoHorizontalScroll(page);
  } finally {
    await releaseSeededOrgSql(pro.orgId);
    await releaseSeededOrgSql(community.orgId);
  }
  expect(checked, "anti-vacuity: both readers were checked").toBe(10);
});
