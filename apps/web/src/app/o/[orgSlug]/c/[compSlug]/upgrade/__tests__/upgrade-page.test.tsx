// The Event Pass upgrade page, rendered in each of its five states (spec D10).
//
// What was wrong. The page had three branches for five situations:
//
//   * a NON-OWNER got the full priced card with a sentence under it, which is a
//     price nobody will let them pay;
//   * the OWNED state was a dead-end green box — it confirmed the purchase and
//     offered nothing next: no receipt for the money taken, and no way to Pro, on the
//     one page a converting customer is already standing on;
//   * a buyer sent back here by the pass's OWN ceiling got that same "you're
//     all set" box while still blocked, with no explanation and no action;
//   * `isPro` was read from `subscriptions.plan_key` RAW, which gets a lapsed
//     staff comp and a past-grace past_due org backwards in both directions.
//
// Rendered through react-dom/server — vitest runs `environment: "node"` and
// this workspace has no jsdom (same pattern as pass-checkout-parity.test.tsx).
// Everything the page talks to is mocked EXCEPT the dictionary and the pure
// state/comparison modules: the assertions below are about copy and about which
// controls exist, so the real `en` strings have to be in play.
import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import stripePlans from "@/config/stripe-plans.json";
import { formatMinor } from "@/lib/currency";
import { PRO_FIRST_PAYMENT_AT_50, PRO_WAS_NOW_AT_50 } from "@/lib/__tests__/_pro-sale-literals";
import enUi2 from "@/dictionaries/en/ui.json";
import { PASS_FLOOR_SALE } from "@/lib/__tests__/_pass-sale-literals";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";

/**
 * The rung price the page actually renders, READ from the same seed it
 * reads rather than typed here.
 *
 * It used to be the literal `$29`, and W2's reprice (29 -> 15 -> 11.99) broke it TWICE in ways worth remembering: the POSITIVE
 * assertions failed loudly, but the NEGATIVE ones — "must not price
 * anything once a pass is held" — went silently VACUOUS. `not.toContain("$29")`
 * passes trivially on a page that has never heard of $29, so the guard stopped
 * guarding anything while still reporting green. A derived value cannot fail
 * that way in either direction.
 */
const rungPrice = (key: "event_pass"): string => {
  const rung = stripePlans.passes.find((r) => r.key === key);
  if (!rung) throw new Error(`stripe-plans.json has no ${key} rung to price`);
  // Formatted the way the PAGE formats it, not by dividing by 100 here. The
  // hand-rolled version carried `if (minor % 100 !== 0) throw` — a guard that
  // was correct for whole-dollar rungs and became a module-scope THROW the
  // moment charm pricing landed (event_pass is 1199). A throw at module scope
  // is the worst shape available: the file fails to COLLECT, so vitest reports
  // `numFailedTests: 0` for it and the whole suite goes silently missing from
  // the wave's counts rather than going red. `formatMinor` drops the decimals
  // on whole amounts and keeps them on fractional ones, which is exactly the
  // rule the page renders by.
  return formatMinor(rung.price.unit_amount, "usd");
};
const M_PRICE = rungPrice("event_pass");
/** The instant the forged ended passes ended: 11 Jan 2027, 10:05 UTC. */
const ENDED_AT = "2027-01-11T10:05:00.000Z";

const h = vi.hoisted(() => ({
  role: "owner" as string,
  planKey: "community" as string,
  // `pass_live` is the database's answer to "does this pass still APPLY" (v17
  // gap #301), asked in the query that reads the row.
  passRow: null as {
    purchased_at: string;
    stripe_payment_intent: string | null;
    pass_key: string;
    status: string;
    pass_live: boolean;
    // The two other columns of the pass's dates (plan C2b): has the clock started, and the instant the pass ends (the latest date while it
    // has not). The page reads them beside `pass_live` and finishes the dates line from them.
    pass_started: boolean;
    pass_at: string;
  } | null,
  // The organisation's zone as the query returns it. Null reads as UTC, the page's own fallback.
  orgTz: null as string | null,
  // `competition_has_play`, as `competitionHasPlay` answers it: the question the offer's wording asks.
  played: false as boolean,
  // The COMPETITION's own status, which since #376 is read whether or not a pass
  // row exists — the page LEFT JOINs the pass onto the competition, so it reaches
  // `passLockReason` for a competition that was never sold one. A `passRow`
  // (which carries it too, because it comes back on the same joined row)
  // overrides it.
  comp: { status: "live" },
  purchases: [] as unknown[],
  reconciled: [] as string[],
  // The org→group join the trial question reads. Null models an org with no
  // group row at all.
  subscriptionId: "sub-1" as string | null,
  // v17 gap #354: null means the org has not spent its one trial yet — the
  // same column `checkoutTrialDays` reads to decide the checkout's own
  // `trial_period_days`.
  trialUsedAt: null as string | null,
  // The group's `stripe_subscription_id`: the second column of the Pro sale's rule (discount switch, Task 4). A canceled group keeps its id.
  stripeSubscriptionId: null as string | null,
  // The Pro sale switch as `activeDiscounts()` returns it; `discountsFail` makes the read reject, as a database that is down would.
  discounts: { stream_credit_packs: null, pro: null, event_pass: null } as Record<
    "stream_credit_packs" | "pro" | "event_pass",
    { percent: number; couponId: string; months?: number } | null
  >,
  discountsFail: false,
  // How many times the page asked for the sale setting (the Event Pass ladder's read is counted beside the Go Pro card's).
  discountReads: 0,
  currency: "usd" as "usd" | "eur" | "gbp" | "inr",
  locale: "en",
  // v17 gap #326: an unresolved `pass_mint_refusals` row for this competition.
  passUnderReview: false as boolean,
  // ...and the read itself failing, which is what a deploy that runs ahead of
  // V342 looks like from here.
  passUnderReviewThrows: false as boolean,
  matrix: [
    { plan_key: "community", feature_key: "divisions.per_competition.max", bool_value: null, int_value: 2 },
    { plan_key: "event_pass", feature_key: "divisions.per_competition.max", bool_value: null, int_value: 10 },
    { plan_key: "event_pass_l", feature_key: "divisions.per_competition.max", bool_value: null, int_value: 20 },
    { plan_key: "pro", feature_key: "divisions.per_competition.max", bool_value: null, int_value: null },
    { plan_key: "community", feature_key: "entrants.per_division.max", bool_value: null, int_value: 32 },
    { plan_key: "event_pass", feature_key: "entrants.per_division.max", bool_value: null, int_value: 64 },
    // null = unlimited. The retired larger rung's rows stay in the table (they stay in the database until the contract migration) so a page
    // that read the wrong rung would show.
    { plan_key: "event_pass_l", feature_key: "entrants.per_division.max", bool_value: null, int_value: null },
    { plan_key: "pro", feature_key: "entrants.per_division.max", bool_value: null, int_value: 256 },
    // Pro's competitions cap: NULL (no cap) is the one state in which "no limit on how many competitions" is true (F2).
    { plan_key: "pro", feature_key: "competitions.max_active", bool_value: null, int_value: null },
    // scheduling.ai.runs_per_division.max retired (v17 Phase 2 Task 5, V322).
    { plan_key: "community", feature_key: "registration.fee_bps", bool_value: null, int_value: 800 },
    { plan_key: "event_pass", feature_key: "registration.fee_bps", bool_value: null, int_value: 250 },
    { plan_key: "event_pass_l", feature_key: "registration.fee_bps", bool_value: null, int_value: 250 },
    { plan_key: "pro", feature_key: "registration.fee_bps", bool_value: null, int_value: 200 },
    { plan_key: "community", feature_key: "realtime", bool_value: false, int_value: null },
    { plan_key: "event_pass", feature_key: "realtime", bool_value: true, int_value: null },
    { plan_key: "event_pass_l", feature_key: "realtime", bool_value: true, int_value: null },
    { plan_key: "pro", feature_key: "realtime", bool_value: true, int_value: null },
  ],
}));

// A3: the on-sale registry (config/on-sale.json) is the JSON module itself, replaced by a mutable object, so the REAL `onSale` reads a
// flipped switch. Every pre-existing case runs with the shipped values (all on); only the off-sale block at the foot flips one.
const reg = vi.hoisted(() => ({ registry: {} as Record<string, boolean> }));
vi.mock("@/config/on-sale.json", async (importOriginal) => {
  const actual = await importOriginal<{ default: Record<string, boolean> }>();
  Object.assign(reg.registry, actual.default);
  return { default: reg.registry };
});

vi.mock("@/server/page-auth", () => ({
  requireCompetitionPage: async () => ({
    org: { id: "org-1", name: "Riverside CC", slug: "riverside", role: h.role },
    competition: { id: "comp-1", name: "Summer League", slug: "summer-league" },
    canEdit: true,
  }),
}));

// postgres.js `sql` is BOTH a tagged template and a helper call (`sql(array)`
// builds the `in (…)` list), so the double writes both shapes.
vi.mock("@/lib/db", () => {
  const sql = (strings: TemplateStringsArray | unknown[], ...vals: unknown[]) => {
    if (!Array.isArray(strings) || !("raw" in strings)) return { __fragment: strings };
    const text = (strings as TemplateStringsArray).join(" ");
    // MODEL the join; do not assume it. The page LEFT JOINs the pass onto the
    // competition (#376), so the competition's own `status` comes back whether or
    // not a pass exists, with the pass columns null when it does not.
    //
    // The `left join` test is the load-bearing part. A double that hands back
    // one row whatever the query says cannot tell a LEFT JOIN from the INNER
    // JOIN this page used before #376 — and the INNER one is the whole defect,
    // because real Postgres returns NO row for a competition with no pass, so
    // `status` was never read and the sale could not be judged even
    // in principle. Reproduce that faithfully: an inner join plus no pass row
    // is an empty result, and every closed-state assertion here goes red if the
    // query ever regresses to it.
    if (text.includes("competition_passes")) {
      const leftJoined = /left\s+(?:outer\s+)?join/i.test(text);
      if (!leftJoined && h.passRow == null) return Promise.resolve([]);
      return Promise.resolve([
        {
          purchased_at: null,
          stripe_payment_intent: null,
          pass_key: null,
          pass_live: null,
          pass_started: null,
          pass_at: null,
          org_tz: h.orgTz,
          ...h.comp,
          ...(h.passRow ?? {}),
        },
      ]);
    }
    // MODEL the `where plan_key in (..) [and feature_key in (..)]` filters; do not hand back the whole fixture. A double that ignores
    // the lists cannot tell a page that asks for every feature it renders from one that dropped a key from `MATRIX_FEATURES`: the row
    // is "found" anyway, and the page's own list is exactly what that constant exists to keep honest. Three shapes reach this table:
    // the page's own read (`sql(planKeys)` and `sql(MATRIX_FEATURES)`: two fragments, filtered by both), the ladder read in
    // `rungsExceedingPlan` (one fragment of plans, every feature) and `passExceedsPlan` (two plans inlined as values, every
    // feature). Any other shape is a query this double has not been taught, so it throws rather than answering with the fixture.
    if (text.includes("plan_entitlements")) {
      const fragments = vals
        .filter((v): v is { __fragment: string[] } => typeof v === "object" && v !== null && "__fragment" in v)
        .map((v) => v.__fragment);
      const inlined = vals.filter((v): v is string => typeof v === "string");
      if (/feature_key\s+in/i.test(text)) {
        if (fragments.length !== 2) throw new Error(`plan_entitlements read with ${fragments.length} key lists; this double models exactly two (plans, features)`);
        const [planKeys, featureKeys] = fragments as [string[], string[]];
        return Promise.resolve(h.matrix.filter((r) => planKeys.includes(r.plan_key) && featureKeys.includes(r.feature_key)));
      }
      const planKeys = fragments.length === 1 ? fragments[0]! : inlined;
      if (planKeys.length === 0) throw new Error("plan_entitlements read with no plan keys; this double does not model an unfiltered read");
      return Promise.resolve(h.matrix.filter((r) => planKeys.includes(r.plan_key)));
    }
    if (text.includes("organizations"))
      return Promise.resolve(h.subscriptionId ? [{ trial_used_at: h.trialUsedAt, stripe_subscription_id: h.stripeSubscriptionId }] : []);
    void vals;
    return Promise.resolve([]);
  };
  return { sql };
});

vi.mock("@/lib/entitlements", async (orig) => ({
  ...(await orig<typeof import("@/lib/entitlements")>()),
  orgPlanKey: async () => h.planKey,
}));
// `console.error` reaches no pager here — none of the sentry.*.config.ts files
// registers `captureConsoleIntegration` — so wrapping the refusal read would
// otherwise have traded a loud failure for an invisible one. Spied so that line
// is a behaviour rather than a decoration.
const sentryMock = vi.hoisted(() => ({ captureError: vi.fn() }));
vi.mock("@/lib/sentry", () => ({ captureError: sentryMock.captureError }));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => h.currency }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => h.locale }));
// The READ of the sale switches, at the seam the page imports it from (the real read and its strict decode are lib/__tests__/discount-settings.test.ts's).
vi.mock("@/lib/discount-read", () => ({
  activeDiscounts: async () => {
    h.discountReads++;
    if (h.discountsFail) throw new Error("the database is down");
    return h.discounts;
  },
}));
vi.mock("@/lib/billing", () => ({
  reconcilePassCheckout: async (_org: string, session: string) => {
    h.reconciled.push(session);
  },
  // v17 gap #326: a payment for this competition was taken and then refused by
  // the mint guard. Driven from the harness rather than through the `sql`
  // double, because the whole point of the row is that it is NOT a
  // `competition_passes` row and the double keys on table names.
  competitionHasRefusedPassPayment: async () => {
    if (h.passUnderReviewThrows) throw new Error("relation \"pass_mint_refusals\" does not exist");
    return h.passUnderReview;
  },
  // The real predicate (lib/billing.ts) — reproduced rather than imported so
  // this module stays fully mocked like every other export here, but matching
  // its exact shape: `sub?.trial_used_at ? 0 : 14`. v17 gap #354's fix reads
  // this SAME function, so a test that faked the answer a different way could
  // pass while the page called something else entirely.
  checkoutTrialDays: (sub?: { trial_used_at: string | null }) => (sub?.trial_used_at ? 0 : 14),
}));
vi.mock("@/server/usecases/billing-manage", () => ({ getPassPurchases: async () => h.purchases }));
// The real question is the database's `competition_has_play`, proven against real Postgres in event-pass-clock.test.ts; here it is driven.
vi.mock("@/server/usecases/event-pass", () => ({ competitionHasPlay: async () => h.played }));
// The picker is NOT mocked. Since v17 #294 it owns both prices, the buy
// button and the owner-only sentence, so a stand-in stub would make every
// assertion in this file about those things vacuous — the page would "contain
// the rung price" only because the stub was told to say so. Only Stripe.js is mocked
// (same two modules as pass-checkout-parity.test.tsx), which is all the real
// component actually needs a browser for.
vi.mock("@stripe/react-stripe-js", () => ({
  EmbeddedCheckoutProvider: (p: { children?: React.ReactNode }) => <div>{p.children}</div>,
  EmbeddedCheckout: () => <div data-stripe-embedded-checkout />,
}));
vi.mock("@/lib/stripe-browser", () => ({ stripePromise: Promise.resolve(null) }));
// The tip records the `vars` it was handed, as an attribute, so a test reads what the page filled in (the tip's own forwarding to
// `msg` is components/ui/__tests__/tip-vars.test.tsx).
vi.mock("@/components/ui/tip", () => ({
  Tip: (p: { id: string; vars?: Record<string, string | number> }) => <span data-tip={p.id} data-tip-vars={p.vars ? JSON.stringify(p.vars) : ""} />,
}));

import Page from "../page";
// Pure module (no db, no server-only) — the real rung list, so the paid-plan
// guard below covers every rung that exists rather than a copy of the list.
import { PASS_KEYS, RETIRED_PASS_KEYS } from "@/lib/currency";
import { rungsExceedingPlan } from "@/lib/pass-vs-plan";
import {
  heldRungName,
  offeredRungName,
  PASS_RUNG_SIZE_KEY,
  rungNamingRequired,
} from "@/lib/pass-ladder";
import { PASS_SAFETY_STOP_DAYS, PASS_WINDOW_DAYS } from "@/lib/event-pass-window";
import { t } from "@/lib/i18n-runtime";
import uiEn from "@/dictionaries/en/ui.json";

const RECEIPT = {
  competitionId: "comp-1",
  competitionName: "Summer League",
  competitionSlug: "summer-league",
  purchasedIso: "2026-07-10T09:00:00.000Z",
  amountMinor: 2900,
  currency: "usd",
  hostedInvoiceUrl: "https://invoice.stripe.com/i/acct_1/test_abc",
};

/** The page's text as a reader gets it: tags stripped, so a sentence set in several spans (the dates line is) compares whole. */
const plain = (html: string): string => html.replace(/<[^>]+>/g, "");

async function render(search: Record<string, string> = {}): Promise<string> {
  const el = await Page({
    params: Promise.resolve({ orgSlug: "riverside", compSlug: "summer-league" }),
    searchParams: Promise.resolve(search),
  });
  return renderToStaticMarkup(el);
}

beforeEach(() => {
  reg.registry.event_pass = true;
  h.role = "owner";
  h.planKey = "community";
  h.passRow = null;
  h.orgTz = null;
  h.played = false;
  h.comp = { status: "live" };
  h.purchases = [];
  h.reconciled = [];
  h.subscriptionId = "sub-1";
  h.trialUsedAt = null;
  h.stripeSubscriptionId = null;
  h.discounts = { stream_credit_packs: null, pro: null, event_pass: null };
  h.discountsFail = false;
  h.discountReads = 0;
  h.currency = "usd";
  h.locale = "en";
  h.passUnderReview = false;
  h.passUnderReviewThrows = false;
  sentryMock.captureError.mockClear();
});

/** A pass bought `days` ago that still applies, paid unless told otherwise, on a competition that is still running. */
function heldPass({
  days = 3,
  intent = "pi_live_1" as string | null,
  passKey = "event_pass",
} = {}) {
  h.passRow = {
    purchased_at: new Date(Date.now() - days * 86_400_000).toISOString(),
    stripe_payment_intent: intent,
    pass_key: passKey,
    status: "live",
    pass_live: true,
    // Running by default: the first match was `days` ago too, so the pass ends WINDOW days after it.
    pass_started: true,
    pass_at: new Date(Date.now() - days * 86_400_000 + PASS_WINDOW_DAYS * 86_400_000).toISOString(),
  };
  h.purchases = [{ ...RECEIPT, ...(intent ? {} : { amountMinor: null, currency: null, hostedInvoiceUrl: null }) }];
}

describe("not owned — the owner", () => {
  it("offers the pass at its price, with a way to buy it", async () => {
    const html = await render();
    expect(html).toContain("data-pass-ticket");
    expect(html).toContain(M_PRICE);
    expect(html).toContain("data-pass-buy");
    expect(html).toContain("Buy the pass");
  });

  it("says before the purchase that the pass's credits expire with it, and no longer once the pass is held", async () => {
    const note = "The pass comes with AI credits and Seazn credits, given once. They expire when the pass ends.";
    expect(await render()).toContain(note);
    heldPass();
    expect(await render()).not.toContain(note);
  });

  it("offers exactly the rungs on sale, priced, with the entry rung pre-selected", async () => {
    // v17 #294, narrowed to one rung. The default matters beyond taste: event-pass.spec.ts clicks [data-pass-buy]
    // straight through to Stripe without touching the picker, so whatever is
    // pre-selected here is what that real-money suite buys.
    //
    // ENUMERATED from the radio inputs the picker actually rendered, not
    // asserted absent: a page that rendered no ladder at all passes an absence check just as well.
    const html = await render();
    const offered = [...html.matchAll(/<input[^>]*name="pass-rung"[^>]*value="([^"]+)"/g)].map(
      (m) => m[1]!,
    );
    expect(offered).toEqual([...PASS_KEYS]);
    expect(html).toContain(M_PRICE);
    expect(html).toContain('checked="" value="event_pass"');
    // The buy button names a size only while more than one is on sale
    // (`rungNamingRequired`, the same rule /pricing's stub and this page's
    // comparison header follow). DERIVED from PASS_KEYS, never typed:
    // a second rung coming back asserts the letter is BACK rather than
    // needing to be remembered as one more place that ruling touches.
    //
    // Both directions, because the one-rung arm's positive is weak on its own:
    // "Buy the pass — M" also contains "Buy the pass", so the plain assertion
    // passes in the very state this exists to forbid.
    const SIZE_M = t(uiEn, PASS_RUNG_SIZE_KEY.event_pass);
    if (rungNamingRequired(PASS_KEYS.length)) {
      expect(html).toContain(`Buy the pass — ${SIZE_M}`);
      expect(html).toContain(`data-pass-rung-stamp="event_pass"`);
    } else {
      expect(html).toContain("Buy the pass");
      expect(html).not.toContain(`Buy the pass — ${SIZE_M}`);
      // The class stamp goes with the button's letter, and its absence needs
      // its own probe: a mutation sweep restored the unconditional stamp and
      // all 84 tests stayed green. Anchored on `="` per the repo's React
      // serialisation trap, and on the ATTRIBUTE rather than the letter it
      // prints — "M" is one character and matches half the page.
      expect(html).not.toContain("data-pass-rung-stamp=");
    }
    // …and the retired rung is nowhere in the picker.
    for (const retired of RETIRED_PASS_KEYS) expect(offered).not.toContain(retired);
    expect(RETIRED_PASS_KEYS.length).toBeGreaterThan(0);
    expect(offered.length, "anti-vacuity: the picker rendered a rung").toBeGreaterThan(0);
  });

  it("compares the rung on sale against free and Pro, from the live matrix", async () => {
    const html = await render();
    const columns = [...html.matchAll(/data-compare-col="([^"]+)"/g)].map((m) => m[1]!);
    // The positive: free, the rung on sale, and Pro.
    expect(columns).toContain("community");
    expect(columns).toContain("pro");
    for (const sellable of PASS_KEYS) expect(columns).toContain(sellable);
    // The column header follows the buy button's rule: plain "Event Pass"
    // while one rung sells, "Event Pass M" while two do. The negative is the
    // load-bearing half — `toContain("Event Pass")` is satisfied by
    // "Event Pass M", so on its own it cannot witness the letter returning.
    expect(html).toContain(offeredRungName(uiEn, "event_pass", PASS_KEYS.length));
    if (!rungNamingRequired(PASS_KEYS.length)) {
      expect(html).not.toContain(`Event Pass ${t(uiEn, PASS_RUNG_SIZE_KEY.event_pass)}`);
    }
    // M's own figures from the fixture matrix: 10 divisions, 64 entrants.
    expect(html).toContain(">10<");
    // …and no column for a rung nobody can buy. A comparison column IS an
    // offer: it is where a reader checks the case for spending the money.
    for (const retired of RETIRED_PASS_KEYS) expect(columns).not.toContain(retired);
    expect(html).not.toContain("Event Pass L");
  });

  it("names the real limits rather than a hardcoded claim", async () => {
    // The dictionary used to promise "32 entrants per division (Free: 16)"
    // while the matrix granted 64 against Community's 32 — undersold by half
    // and wrong about the free plan, in four languages. Every figure now comes
    // from plan_entitlements.
    const html = await render();
    expect(html).toContain("Teams or players per division");
    expect(html).toContain(">32<");
    expect(html).toContain(">64<");
    expect(html).toContain(">256<");
    expect(html).not.toContain("Free: 16");
  });

  it("renders Pro's absent division cap as unlimited, not as a blank", async () => {
    expect(await render()).toContain("Unlimited");
  });

  // F2 (plan-limits): V577 made Pro's and the pass's entrants cap NULL. NULL there is "the format's own maximum", not "unlimited" (the
  // same NULL on the divisions row IS unlimited), and F1's pricing matrix already says so; this table said "Unlimited" for both.
  it("F2: a NULL entrants cell reads \"Format maximum\" on the entrants row, while a NULL divisions cell still reads \"Unlimited\"", async () => {
    const saved = h.matrix.map((r) => ({ ...r }));
    try {
      for (const r of h.matrix) {
        if (r.feature_key === "entrants.per_division.max" && (r.plan_key === "event_pass" || r.plan_key === "pro")) r.int_value = null;
      }
      const html = await render();
      const rowOf = (label: string): string => {
        const at = html.indexOf(`>${label}<`);
        expect(at, `the table has a "${label}" row`).toBeGreaterThan(-1);
        return html.slice(at, html.indexOf("</tr>", at));
      };
      const entrants = rowOf(uiEn["upgrade.limit.entrants"]);
      const divisions = rowOf(uiEn["upgrade.limit.divisions"]);
      expect((entrants.match(/Format maximum/g) ?? []).length, "the pass and Pro columns both say it").toBe(2);
      expect(entrants, "Community's finite cap is still its number").toContain(">32<");
      expect(entrants, "the entrants row never says Unlimited").not.toContain("Unlimited");
      expect(divisions, "the divisions row keeps its word for NULL (Pro)").toContain("Unlimited");
      // The WHOLE page, not just the table row: the ladder radios above the table read the same NULL cell and used to call it
      // "Unlimited entrants" while the table said "Format maximum" (F2-2, one meaning per state).
      expect(html, "no surface on the page calls a NULL entrants cap unlimited").not.toMatch(/Unlimited entrants/i);
      expect(html, "premise: the ladder radios are on the page").toContain('type="radio"');
      const ladderMax = uiEn["upgrade.ladder.entrantsFormatMax"].replace(/'/g, "&#x27;");
      expect(html, "the pass's ladder line uses the table's meaning").toContain(ladderMax);
    } finally {
      h.matrix.splice(0, h.matrix.length, ...saved);
    }
  });

  // F2-2: a MISSING row is a data fault and reads as a dash, apart from a stored NULL ("Format maximum") and a number.
  it("F2-2: a MISSING entrants row reads as a dash on the table and the ladder, never as Format maximum, and the NULL state still does", async () => {
    const saved = h.matrix.map((r) => ({ ...r }));
    try {
      for (let i = h.matrix.length - 1; i >= 0; i--) {
        const r = h.matrix[i];
        if (r.feature_key === "entrants.per_division.max" && (r.plan_key === "event_pass" || r.plan_key === "pro")) h.matrix.splice(i, 1);
      }
      const html = await render();
      const rowOf = (label: string): string => {
        const at = html.indexOf(`>${label}<`);
        expect(at, `the table has a "${label}" row`).toBeGreaterThan(-1);
        return html.slice(at, html.indexOf("</tr>", at));
      };
      const entrants = rowOf(uiEn["upgrade.limit.entrants"]);
      expect(entrants, "Community's row is untouched").toContain(">32<");
      expect((entrants.match(new RegExp(uiEn["upgrade.compare.unavailable"], "g")) ?? []).length, "the pass and Pro cells each carry the dash").toBeGreaterThanOrEqual(2);
      expect((entrants.match(/—/g) ?? []).length, "two dash cells").toBe(2);
      expect(entrants, "a missing row is not the stored-NULL words").not.toContain("Format maximum");
      expect(entrants).not.toContain("Unlimited");
      expect(html).not.toMatch(/Unlimited entrants/i);
      expect(html, "the ladder line is the dash line").toContain(uiEn["upgrade.ladder.entrantsMissing"]);
      expect(html, "…and not the NULL line").not.toContain(uiEn["upgrade.ladder.entrantsFormatMax"].replace(/'/g, "&#x27;"));
    } finally {
      h.matrix.splice(0, h.matrix.length, ...saved);
    }
    // The pair: restored rows bring the numbers back, so the dashes above were the missing rows' doing.
    const back = await render();
    expect(back).toContain(">64<");
    expect(back).not.toContain(uiEn["upgrade.ladder.entrantsMissing"]);
  });
});

// F2 (plan-limits): the Event Pass tip beside the buy link quotes the pass's card rate against Community's. Both come from the matrix
// the comparison table prints, never from the dictionary. The fixture's rates (250 and 800 bps) are not today's catalogue, and each
// expected figure is worked by hand: 250 / 100 = 2.5, 800 / 100 = 8.
describe("the Event Pass tip's fees come from the matrix (F2)", () => {
  const tipVars = (html: string): Record<string, string> | null => {
    const m = /data-tip="billing\.event-pass" data-tip-vars="([^"]*)"/.exec(html);
    expect(m, "the tip is on the page").not.toBeNull();
    return m![1] ? JSON.parse(m![1].replace(/&quot;/g, '"')) : null;
  };
  const setFee = (plan: string, value: number | null) => {
    const row = h.matrix.find((r) => r.plan_key === plan && r.feature_key === "registration.fee_bps");
    expect(row, `the fixture has a ${plan} fee row`).toBeDefined();
    row!.int_value = value;
  };
  const restore = () => {
    setFee("community", 800);
    setFee("event_pass", 250);
  };

  it("hands the tip the pass rate and Community's rate as the percent numbers", async () => {
    // `window` is the pass's length of time (the tip says "for {window} from its first match"), from the constant in event-pass-window.ts.
    expect(tipVars(await render())).toEqual({ passFee: "2.5", fee: "8", window: `${PASS_WINDOW_DAYS} days` });
  });

  it("follows the rows: change both rates and the tip's figures change with them", async () => {
    try {
      setFee("community", 500);
      setFee("event_pass", 300);
      expect(tipVars(await render())).toEqual({ passFee: "3", fee: "5", window: `${PASS_WINDOW_DAYS} days` });
    } finally {
      restore();
    }
  });

  it("drops the tip, never a half-filled one, when either rate cannot be read as a rate", async () => {
    for (const [plan, bad] of [["event_pass", null], ["community", null], ["event_pass", 0], ["community", 10_001]] as const) {
      try {
        setFee(plan, bad);
        expect(await render(), `${plan} fee ${String(bad)}`).not.toContain('data-tip="billing.event-pass"');
      } finally {
        restore();
      }
    }
    // The positive pair: restored rows bring the tip back, so the drops above were the rates' doing.
    expect(await render()).toContain('data-tip="billing.event-pass"');
  });
});

describe("not owned — a non-owner", () => {
  it("explains instead of offering a checkout nobody would let them reach", async () => {
    h.role = "admin";
    const html = await render();
    expect(html).toContain("Only the organization owner can purchase upgrades.");
    expect(html).not.toContain("data-pass-buy");
  });

  it("still shows the price and what it buys", async () => {
    // U4 is "owner-only message, no checkout", not "no information": an admin's
    // next move is to take a number to whoever can spend it.
    h.role = "admin";
    const html = await render();
    expect(html).toContain(M_PRICE);
    expect(html).toContain("Teams or players per division");
  });
});

describe("owned", () => {
  it("signals the pass is active", async () => {
    heldPass();
    const html = await render();
    // pricing-v3.spec.ts waits on this hook after a purchase — it is a live
    // e2e contract, not decoration.
    expect(html).toContain("data-pass-active");
    expect(html).toContain("Event Pass active");
  });

  it("names the pass that was bought, plainly", async () => {
    heldPass({ passKey: "event_pass" });
    const html = await render();
    expect(html).toContain(heldRungName(uiEn, "event_pass"));
    expect(html).not.toContain("Event Pass L");
    expect(html).not.toContain("Event Pass M");
  });

  it("shows a row the old app wrote for the retired larger rung as the one pass, never as a rung that is not sold", async () => {
    // A pass row can still name the retired rung for a short while after the change (a purchase the old app recorded in the window
    // between the migration and the deploy, before the migration repoints it). The page reads the name and the key of what is sold.
    heldPass({ passKey: "event_pass_l" });
    const html = await render();
    expect(html).toContain("data-pass-active");
    expect(html).toContain('data-pass-held-rung="event_pass"');
    expect(html).not.toContain('data-pass-held-rung="event_pass_l"');
    expect(html).toContain(heldRungName(uiEn, "event_pass"));
    expect(html).not.toContain("Event Pass L");
  });

  it.each([...PASS_KEYS])("stamps the held rung's KEY on the seal for %s", async (passKey) => {
    // `data-pass-held-rung` was a VALUELESS flag here while the dashboard seal
    // and <CompetitionPassEntry> both carry the key as a value — so
    // `[data-pass-held-rung="event_pass"]`, the selector those two teach, hit
    // nothing on this page. A selector that cannot match is worse than a
    // missing one: it reads as a passing check.
    heldPass({ passKey });
    expect(await render()).toContain(`data-pass-held-rung="${passKey}"`);
  });

  it("drops the other rung's column once a pass is held", async () => {
    // There is no M->L upgrade path (#294 Q3, deferred), so a second pass
    // column here would advertise a purchase the product cannot complete —
    // and it must never price anything on a page where a pass is already held.
    //
    // Still asserted with one rung: this rule is about the HELD state, and the
    // day a second rung is on sale again it is the only thing standing between
    // an owner and a second sale for one competition.
    heldPass();
    const html = await render();
    // The HELD column, named by the hold-side rule: M is the only rung on
    // sale, so it reads plain "Event Pass" — the letter would appear only
    // after purchase, naming a size the buy button never showed.
    expect(html).toContain(heldRungName(uiEn, "event_pass"));
    expect(html).not.toContain("Event Pass L");
    // The load-bearing negative: "Event Pass" is a prefix of "Event Pass M",
    // so the positive above passes in both states on its own.
    expect(html).not.toContain(`Event Pass ${t(uiEn, PASS_RUNG_SIZE_KEY.event_pass)}`);
    expect(html).not.toContain(M_PRICE);
  });

  it("links the receipt for the money that was taken", async () => {
    heldPass();
    const html = await render();
    expect(html).toContain("data-pass-receipt");
    expect(html).toContain(RECEIPT.hostedInvoiceUrl);
    expect(html).toContain("View receipt");
  });

  it("offers the step after the pass", async () => {
    // The whole defect in the old owned state: a green box that confirmed the
    // purchase and offered nothing next.
    heldPass();
    const html = await render();
    expect(html).toContain("Running more than this one?");
    expect(html).toContain("/o/riverside/settings/billing");
  });

  it("never re-sells the pass it just confirmed", async () => {
    heldPass();
    const html = await render();
    expect(html).not.toContain("data-pass-buy");
    expect(html).not.toContain(M_PRICE);
  });

  it("says nothing was charged for a pass nobody paid for", async () => {
    // A staff grant has a null `stripe_payment_intent`: there is no receipt to
    // link, and the page says why rather than linking a dead one.
    heldPass({ intent: null });
    const html = await render();
    expect(html).toContain("nothing was charged");
    expect(html).not.toContain("data-pass-receipt");
  });

  it("explains a missing receipt rather than linking a dead one", async () => {
    // A paid pass whose Stripe read failed keeps its row and loses its money
    // columns (getPassPurchases degrades, never drops). A "View receipt" link
    // to nowhere is worse than the sentence that says why there isn't one.
    heldPass();
    h.purchases = [{ ...RECEIPT, amountMinor: null, currency: null, hostedInvoiceUrl: null }];
    const html = await render();
    expect(html).not.toContain("data-pass-receipt");
    expect(html).toContain("The receipt is still being prepared.");
  });
});

describe("owned, at the pass's ceiling", () => {
  it("says the pass has run out on a key it does cover", async () => {
    heldPass();
    const html = await render({ feature: "entrants.per_division.max" });
    expect(html).toContain("The Event Pass stops here");
    expect(html).toContain("You’ve used everything the Event Pass includes here.");
  });

  it("says a Pro-only key was never on the pass", async () => {
    heldPass();
    const html = await render({ feature: "scheduling.board" });
    expect(html).toContain("This one is not included in the Event Pass.");
  });

  it("picks out the limit that blocked them", async () => {
    heldPass();
    expect(await render({ feature: "entrants.per_division.max" })).toContain("data-ceiling-row");
  });

  it("sells only Pro, and never the pass again", async () => {
    heldPass();
    const html = await render({ feature: "entrants.per_division.max" });
    expect(html).not.toContain("data-pass-buy");
    expect(html).not.toContain(M_PRICE);
    expect(html).toContain('href="/o/riverside/settings/billing"');
  });
});

describe("already on a paid plan", () => {
  it("offers no pass, at no price, in any form, to a plan that covers them all", async () => {
    // THE regression this state exists to prevent (f70b8e52): every boolean the
    // pass lifts is already true on a paid plan, and the pass's entrants and
    // divisions can sit UNDER Pro's — so an offer here sells a customer strictly
    // less than they hold.
    //
    // Asserted on PRO in the fixture where the pass sits UNDER Pro (64 entrants against Pro's 256), so no rung beats it. Pro is a plan
    // the pass CAN exceed (#327, the test further down moves one figure and the offer returns); the product has no plan that covers a
    // pass whatever its figures are since plan limits PR 5, so this is the fixture that makes the state, not a second tier.
    h.planKey = "pro";
    const html = await render();
    expect(html).not.toContain("data-pass-buy");
    expect(html).not.toContain("data-pass-cta");
    expect(html).not.toContain("data-pass-ticket");
    expect(html).not.toContain(M_PRICE);
  });

  it("compares against the plan the org actually has", async () => {
    h.planKey = "pro";
    const html = await render();
    expect(html).toContain('data-compare-col="pro"');
    // No pass column either: a pass column beside their plan is the quiet
    // version of the same sale.
    //
    // Asserted on the column's PLAN KEY, and on EVERY rung. This guard used to
    // read `not.toContain("Event Pass</th>")`, which the M/L rename
    // ("Event Pass" → "Event Pass M") made vacuous without touching this line —
    // `event_pass` could be put back into `columns` and the whole suite stayed
    // green. Matching the key instead makes a renamed heading irrelevant, and
    // sweeping PASS_KEYS means a second rung is covered the day it is added.
    for (const rung of PASS_KEYS) {
      expect(html).not.toContain(`data-compare-col="${rung}"`);
    }
    // And the reader's own view of the same fact, scoped to the table head so
    // it cannot be satisfied by the "your plan already covers everything an
    // Event Pass adds" sentence that PlanPanel renders elsewhere on this page.
    const head = html.slice(html.indexOf("<thead"), html.indexOf("</thead>"));
    expect(head).not.toContain("Event Pass");
    expect(head).toContain('data-compare-col="pro"');
  });

  it("keeps a pass the org bought before it upgraded", async () => {
    // U15 — the pass is bought outright and survives a downgrade. Silence here
    // would read as if the pass price had been absorbed by the subscription.
    h.planKey = "pro";
    heldPass();
    const html = await render();
    expect(html).toContain("data-pass-dormant");
    expect(html).not.toContain("data-pass-buy");
  });

  it("still says the pass is moot where the plan really is a superset", async () => {
    // In this fixture Pro caps nothing the pass lifts, so the panel — and its sentence —
    // survive #327 unchanged. This is the case that keeps "paid orgs may now buy
    // passes" from being the reading of that change.
    h.planKey = "pro";
    const html = await render();
    expect(html).toContain("already includes every Event Pass feature");
    // …and says it about FEATURES only. Pro is not a superset of the pass any
    // more (v17 #294): Pro caps a division at 256 entrants, a pass can cap it
    // at nothing at all, so "covers everything an Event Pass adds" — what this
    // panel said until this fix — is false to a reader who was about to buy one.
    expect(html).not.toMatch(/covers everything/i);
  });

  // v17 gap #327 — a Pro organiser with one division over 256 entrants had no
  // self-serve path: refused at the checkout, and told here that their plan
  // already covered it. #327 opened the gate for a pass that genuinely exceeds
  // Pro. In THIS fixture the pass (64 entrants, 10 divisions) sits under Pro's
  // (256 entrants, no division cap) and its fee is higher, so a Pro org is
  // offered nothing; the case after it moves one figure and the offer returns.
  it("offers a Pro org nothing while the pass lifts nothing Pro lacks", async () => {
    h.planKey = "pro";
    const html = await render();
    expect(html).not.toContain("data-pass-buy");
    expect(html).not.toContain("data-pass-ticket");
    expect(html).not.toContain(M_PRICE);
    // No pass column either — a column is where a reader checks the case for
    // spending, so it is the quiet half of the same offer.
    for (const rung of PASS_KEYS) {
      expect(html).not.toContain(`data-compare-col="${rung}"`);
    }
  });

  it("keeps the #327 rule itself alive: the same Pro org IS offered the pass once the pass lifts something Pro lacks", async () => {
    // The rule is a fact about `plan_entitlements`, read live. Moving the pass's entrants cap to none (above Pro's 256) is the only
    // change; the org, the plan and the page are the same as the case above, so the offer returning is the rule and nothing else.
    const row = h.matrix.find((r) => r.plan_key === "event_pass" && r.feature_key === "entrants.per_division.max")!;
    expect(row.int_value, "premise: the fixture's pass cap sits under Pro's").toBe(64);
    const beatsBefore = await rungsExceedingPlan(PASS_KEYS, "pro");
    expect(beatsBefore, "premise: nothing sold beats Pro in the fixture").toEqual([]);
    row.int_value = null;
    try {
      h.planKey = "pro";
      expect(await rungsExceedingPlan(PASS_KEYS, "pro")).toEqual([...PASS_KEYS]);
      const html = await render();
      expect(html).toContain("data-pass-buy");
      expect(html).toContain(M_PRICE);
    } finally {
      row.int_value = 64;
    }
  });

  it("does not push a Pro org toward Pro", async () => {
    // ProNext's whole content is "go Pro next"; a subscriber already has it.
    h.planKey = "pro";
    const html = await render();
    expect(html).not.toContain("data-pass-cta");
  });
});

describe("returning from checkout", () => {
  it("reconciles the session before deciding which state to render", async () => {
    // The pass must lift gates before any webhook lands, and this read is what
    // picks the state the buyer lands in.
    await render({ checkout: "success", session_id: "cs_test_1" });
    expect(h.reconciled).toEqual(["cs_test_1"]);
  });

  it("does not reconcile without a session id", async () => {
    await render({ checkout: "success" });
    expect(h.reconciled).toEqual([]);
  });

  // v17 gap #326: the mint guard took the money and refused to issue the pass.
  // Before this the page said NOTHING — it rendered its ordinary offer, buy
  // button and all, to someone we were already holding money from, and the
  // route's 409 only arrived after they had clicked and agreed to pay again.
  it("tells a buyer whose payment was refused what happened to their money", async () => {
    h.passUnderReview = true;
    const html = await render();
    expect(html).toContain("Your payment for this competition went through");
    // Apostrophe-free substrings on purpose: renderToStaticMarkup escapes `'`
    // to `&#x27;`, so asserting on "don't pay again" would fail for the
    // encoding rather than for the copy.
    expect(html).toContain("will refund you or issue the right pass");
  });

  it("says none of that on an ordinary offer", async () => {
    // The discriminator. A banner rendered unconditionally would tell every
    // browsing owner that we were holding money we had never taken.
    const html = await render();
    expect(html).not.toContain("Your payment for this competition went through");
  });

  // It must survive the WEBHOOK-only case too: a buyer who closed the tab never
  // comes back through `?checkout=success`, so a notice driven off the reconcile
  // return value alone would never be shown to them.
  it("shows it on a plain visit, not only on the return from checkout", async () => {
    h.passUnderReview = true;
    const html = await render();
    expect(h.reconciled).toEqual([]);
    expect(html).toContain("Your payment for this competition went through");
  });

  // The state the alert email's OWN remedy walks staff into (#326 review round
  // 2). It says "record the pass at the rung actually paid for", and clearing
  // `pass_mint_refusals.resolved_at` is a separate manual step with no UI — so
  // "pass granted, refusal still open" is the expected intermediate state of the
  // documented fix, not an exotic one. Ungated, the page would tell a customer
  // who has just been made whole that we are holding their money and will refund
  // them, printed directly above their live pass ticket.
  it("stops saying it the moment the pass exists, even with the refusal unresolved", async () => {
    h.passUnderReview = true;
    heldPass();
    const html = await render();
    expect(html).not.toContain("Your payment for this competition went through");
    expect(html).not.toContain("will refund you or issue the right pass");
    // ...and the assertion is not vacuous because the page really is in the
    // owned state: the ticket it renders instead is the one that says so.
    expect(html).toContain("Event Pass active");
  });

  // The page is a READ surface that never touched this table before, so a
  // deploy landing ahead of V342 would 500 it outright — hence the catch. It
  // defaults to FALSE: on a read failure we do not know WHO an unresolved
  // refusal belongs to, and `upgrade.passUnderReview` is a claim about a
  // specific person's money. Showing it to everyone is the same defect the
  // `!pass` conjunct removed, at greater scale — and the window this catch
  // exists for (a deploy ahead of V342) is exactly when it would fire for every
  // viewer of every competition.
  it("claims nothing about anyone's money when the refusal read fails", async () => {
    h.passUnderReviewThrows = true;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const html = await render();
      expect(html).not.toContain("Your payment for this competition went through");
      // ...and the page still RENDERS rather than 500ing, which is what the
      // catch is for. Not vacuous: the ordinary offer is on screen.
      expect(html).toContain("Buy the pass");
      // Never silent — an unreadable brake is an incident of its own, and with
      // the banner gone this is the ONLY signal that it happened. The log alone
      // pages nobody (no captureConsoleIntegration is registered), so Sentry has
      // to be told explicitly.
      expect(errors).toHaveBeenCalled();
      expect(sentryMock.captureError).toHaveBeenCalledTimes(1);
      expect(sentryMock.captureError.mock.calls[0]![1]).toMatchObject({
        route: "upgrade/page",
        extra: { read: "pass_mint_refusals" },
      });
    } finally {
      errors.mockRestore();
    }
  });

  it("still shows the notice when the read SUCCEEDS and says there is a refusal", async () => {
    // The discriminator for the default above: returning a constant `false`
    // would pass that test while never warning the one buyer who needs it.
    h.passUnderReview = true;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const html = await render();
      expect(html).toContain("Your payment for this competition went through");
      expect(errors).not.toHaveBeenCalled();
      // ...and a successful read is not an incident.
      expect(sentryMock.captureError).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });

  it("still says it when the refusal is open and NO pass exists", async () => {
    // The discriminator for the conjunct above: without this, gating the banner
    // on something permanently false would pass that test.
    h.passUnderReview = true;
    h.passRow = null;
    const html = await render();
    expect(html).toContain("Your payment for this competition went through");
  });
});

// Review M6. "Bought 14 Oct" and "Granted 14 Oct" were written with `toLocaleDateString(locale)`: the SERVER's zone, where every other date
// on this page is the organisation's. A purchase late in the evening in Auckland read as the day before. The fixed instant below is
// 11:00 UTC on 14 Oct 2026, which is already 15 Oct (01:00) in Kiritimati (+14) and still 14 Oct (04:00) in Los Angeles (-7): a server in
// either zone would get one of them wrong.
describe("the day it was bought or granted is the organisation's day", () => {
  const BOUGHT_AT = "2026-10-14T11:00:00.000Z";
  const dayOf = (html: string, key: "upgrade.owned.bought" | "upgrade.owned.granted") =>
    plain(html).includes(t(uiEn, key, { date: "15 Oct 2026" })) ? "15 Oct" : plain(html).includes(t(uiEn, key, { date: "14 Oct 2026" })) ? "14 Oct" : "none";

  it("bought and granted both name the day in the organisation's zone, in either direction from UTC", async () => {
    let checked = 0;
    for (const [intent, key] of [["pi_live_1", "upgrade.owned.bought"], [null, "upgrade.owned.granted"]] as const) {
      for (const [tz, expected] of [["Pacific/Kiritimati", "15 Oct"], ["America/Los_Angeles", "14 Oct"], ["UTC", "14 Oct"]] as const) {
        heldPass({ intent });
        h.passRow = { ...h.passRow!, purchased_at: BOUGHT_AT };
        h.orgTz = tz;
        expect(dayOf(await render(), key), `${key} in ${tz}`).toBe(expected);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: both kinds in all three zones").toBe(6);
  });
});

describe("ended — the pass is on the record but has stopped applying", () => {
  // v17 gap #301. The resolver stops honouring a pass when its window is over,
  // and the page must say so rather than keep the floodlit "active" stub on a
  // pass that is lifting nothing.
  // The pass's own ended line, the owner's sentence of 2026-12-08, word for word: ENDED_AT is 11 Jan 2027.
  const EXPIRED_COPY = "Nothing is deleted. The pass ended on 11 Jan 2027, so your plan’s limits apply again.";

  /** A pass whose window is over, on a competition that is still running unless told otherwise. */
  function endedPass(status = "live") {
    h.passRow = {
      purchased_at: new Date(Date.now() - 91 * 86_400_000).toISOString(),
      stripe_payment_intent: "pi_live_1",
      pass_key: "event_pass",
      status,
      pass_live: false,
      pass_started: true,
      pass_at: ENDED_AT,
    };
    h.purchases = [RECEIPT];
  }

  it("shows the ended marker instead of active, and never re-sells the pass", async () => {
    endedPass();
    const html = await render();
    expect(html).toContain("data-pass-ended");
    expect(html).not.toContain("data-pass-active");
    expect(html).not.toContain("data-pass-buy");
    expect(html).not.toContain(M_PRICE);
    expect(html).not.toContain("Event Pass active");
  });

  it("says when it ended and that nothing is deleted, whatever the competition's status", async () => {
    let checked = 0;
    for (const status of ["live", "completed"]) {
      endedPass(status);
      const html = await render();
      expect(plain(html), status).toContain(EXPIRED_COPY);
      expect(html, status).toContain('data-pass-line-phase="ended"');
      checked++;
    }
    expect(checked, "anti-vacuity: both statuses were checked").toBe(2);
  });

  it("names the day in the organisation's zone, not the server's", async () => {
    // 10:05 UTC on 11 Jan is 00:05 on 12 Jan in Kiritimati (+14), the first zone to reach the next day.
    endedPass();
    h.orgTz = "Pacific/Kiritimati";
    expect(plain(await render())).toContain("The pass ended on 12 Jan 2027,");
  });

  it("does not wear the console's floodlit 'this is on' eyebrow", async () => {
    // `.app-eyebrow` is the lime-ticked LIVE-fixture device. On this stub it
    // would contradict the words inside it, and the badge is read before the
    // prose. `app-eyebrow justify-center` belongs to exactly one element in
    // the page — the ACTIVE stub's title — so its absence is specifically
    // about this stub rather than about the page's other eyebrows.
    endedPass();
    expect(await render()).not.toContain("app-eyebrow justify-center");
    // …and not vacuous: the active state really does carry it.
    heldPass();
    expect(await render()).toContain("app-eyebrow justify-center");
  });

  it("still shows the receipt and the rung — nothing bought is deleted", async () => {
    endedPass();
    const html = await render();
    expect(html).toContain("data-pass-receipt");
    expect(html).toContain('data-pass-held-rung="event_pass"');
  });

  it("does not tell an ended pass it still applies", async () => {
    // `upgrade.owned.nextBody` opens "The pass stays with this competition
    // whatever you do next" — reassurance that it keeps working, which is the
    // exact opposite of what the ticket above this card has just said. Two
    // claims about one purchase, pointing opposite ways, on one screen.
    endedPass();
    const html = await render();
    expect(html).toContain(t(uiEn, "pass.entry.ended.nextBody", { org: "Riverside CC" }));
    expect(html).not.toContain(t(uiEn, "upgrade.owned.nextBody", { org: "Riverside CC" }));
    // Not vacuous: the still-active state genuinely does use that sentence.
    heldPass();
    expect(await render()).toContain(t(uiEn, "upgrade.owned.nextBody", { org: "Riverside CC" }));
  });

  // F2 (plan-limits, m2): "no limit on how many competitions you run at once" is a claim about Pro's `competitions.max_active`. It is
  // said only while that cell is a stored NULL, the way the billing panel's "Unlimited competitions" row is; a capped or missing cell
  // gets the sentence without the claim.
  it("says Pro has no limit on competitions only while the row is NULL", async () => {
    const noLimit = t(uiEn, "upgrade.owned.nextBody", { org: "Riverside CC" });
    const withoutClaim = t(uiEn, "upgrade.owned.nextBodyCapped", { org: "Riverside CC" });
    expect(noLimit).toMatch(/no limit on how many competitions/);
    expect(withoutClaim, "the guarded variant makes no such claim").not.toMatch(/no limit|unlimited/i);
    heldPass();
    const saved = h.matrix.map((r) => ({ ...r }));
    const setPro = (value: number | null | "missing") => {
      h.matrix.splice(0, h.matrix.length, ...saved.filter((r) => !(r.plan_key === "pro" && r.feature_key === "competitions.max_active")));
      if (value !== "missing") h.matrix.push({ plan_key: "pro", feature_key: "competitions.max_active", bool_value: null, int_value: value });
    };
    try {
      setPro(null);
      const open = await render();
      expect(open, "NULL: the claim is true and is made").toContain(noLimit);
      expect(open).not.toContain(withoutClaim);
      for (const capped of [50, "missing"] as const) {
        setPro(capped);
        const html = await render();
        expect(html, `Pro competitions ${String(capped)}: no claim`).not.toMatch(/no limit on how many competitions/);
        expect(html, `Pro competitions ${String(capped)}: the guarded sentence`).toContain(withoutClaim);
      }
    } finally {
      h.matrix.splice(0, h.matrix.length, ...saved);
    }
  });

  it("offers Create the next edition alongside Go Pro", async () => {
    // The pass cannot be bought again for THIS competition, but the next
    // edition is a different competition and can have its own. It is the only
    // honest yes left on the page.
    endedPass();
    const html = await render();
    expect(html).toContain("data-pass-next-edition");
    expect(html).toContain("/o/riverside/c/new");
  });

  it("takes precedence over the ceiling — the real reason is expiry, not a usage ceiling", async () => {
    endedPass();
    const html = await render({ feature: "entrants.per_division.max" });
    expect(html).toContain("data-pass-ended");
    expect(plain(html)).toContain(EXPIRED_COPY);
    expect(html).not.toContain(t(uiEn, "upgrade.ceiling.title"));
  });

  it("a finished competition whose pass still applies keeps the active story", async () => {
    heldPass();
    h.passRow!.status = "completed";
    const html = await render();
    expect(html).toContain("data-pass-active");
    expect(html).not.toContain("data-pass-ended");
  });
});

describe("closed — the competition is over, and nothing was ever bought (#376)", () => {
  // The state the page had no branch for. `passLockReason` was asked only when
  // a pass row existed, so a competition that finished without ever being sold
  // one fell straight through to the ordinary offer: a priced ticket and a Buy
  // button that
  // `POST /api/billing/pass-checkout` answers with 410 Gone. The page was
  // taking a customer to a checkout the product refuses.
  //
  // It is NOT the `ended` state. That card is built around a purchase — rung
  // name, purchase date, receipt stub — and every one of those would be
  // invented here.
  const CLOSED_TERMINAL = t(uiEn, "upgrade.closed.reasonTerminal");

  /** A finished competition, with no pass row of any kind. */
  function closedComp(status = "completed") {
    h.passRow = null;
    h.comp = { status };
  }

  it("renders its own panel, and no checkout control anywhere", async () => {
    closedComp();
    const html = await render();
    // Anchored on `="`, not on the bare attribute: React serialises an omitted
    // prop as "$undefined", so `toContain("data-pass-closed-panel")` would pass
    // in both states and prove nothing.
    expect(html).toContain('data-pass-closed-panel="');
    expect(html).not.toContain("data-pass-buy");
    expect(html).not.toContain("data-pass-ticket");
    expect(html).not.toContain(M_PRICE);
  });

  it("invents no purchase — no rung, no bought-on date, no receipt", async () => {
    // The whole reason this is not the `ended` ticket. Nothing was ever sold
    // for this competition, so a stub carrying a rung name and a date would be
    // three fabricated facts on the one page that exists to explain what the
    // org has and has not bought.
    closedComp();
    const html = await render();
    expect(html).not.toContain("data-pass-ended");
    expect(html).not.toContain("data-pass-active");
    expect(html).not.toContain("data-pass-held-rung");
    expect(html).not.toContain("data-pass-receipt");
  });

  it("does not say a pass has stopped applying, because none ever did", async () => {
    // The ended line is a statement about a purchase ("The pass ended on …"), and there was none. The closed sentence is read from the
    // dictionary, so a hardcoded literal, a typo'd key and a reworded string all fail.
    closedComp();
    const html = await render();
    expect(html).toContain(CLOSED_TERMINAL);
    expect(html).not.toContain("The pass ended on");
    expect(html).not.toContain("data-pass-line");
  });

  it.each(["completed", "archived"])("names the reason and points at next season on a %s competition", async (status) => {
    closedComp(status);
    const html = await render();
    expect(html).toContain(CLOSED_TERMINAL);
    expect(html).toContain('data-pass-closed-reason="terminal"');
    expect(html).toContain('href="/o/riverside/c/new"');
  });

  it("drops both pass columns from the comparison table", async () => {
    // The table is the page's SECOND offer surface. A closed competition that
    // still advertised an M and an L column would be recommending, in
    // figures, the purchase the panel above it has just refused.
    closedComp();
    const html = await render();
    for (const rung of PASS_KEYS) {
      expect(html).not.toContain(`data-compare-col="${rung}"`);
    }
    // Not vacuous: the table is on screen and still compares the two things
    // this org can actually choose between.
    expect(html).toContain('data-compare-col="community"');
    expect(html).toContain('data-compare-col="pro"');
  });

  it("shows the panel to a non-owner too, without the action they cannot take", async () => {
    // Same split the priced ticket makes: everyone is told what is true, and
    // only the person who can act gets the control.
    h.role = "admin";
    closedComp();
    const html = await render();
    expect(html).toContain('data-pass-closed-panel="');
    expect(html).toContain(CLOSED_TERMINAL);
    expect(html).not.toContain("data-pass-closed-link");
  });

  it("leaves a HELD pass on a finished competition in the ended state, not this one", async () => {
    // `hasPass` is the whole difference between the two. A competition that was
    // sold a pass and then finished has a purchase to report — rung, date and
    // receipt are all real — so it keeps the ticket.
    h.passRow = {
      purchased_at: new Date(Date.now() - 20 * 86_400_000).toISOString(),
      stripe_payment_intent: "pi_live_1",
      pass_key: "event_pass",
      status: "completed",
      pass_live: false,
      pass_started: true,
      pass_at: ENDED_AT,
    };
    h.purchases = [RECEIPT];
    const html = await render();
    expect(html).toContain("data-pass-ended");
    expect(html).not.toContain("data-pass-closed-panel");
  });
});

describe("the Go Pro trial promise (v17 gap #354)", () => {
  // `upgrade.proCard.cta` reads "Go Pro — 14-day free trial" and is rendered
  // regardless of pass state (offer, owned, ceiling, ended) — every one of
  // them renders <ProNext>. An org that already spent its one trial
  // (`trial_used_at`, V304/#190) must never see that clause: the checkout
  // itself decides via `checkoutTrialDays(sub)`, and this is the SAME read,
  // not a second guess at it. Exercised on the "ended" state because that is
  // the one W8 mounted onto orgs with a payment history — raising the odds
  // the trial is already spent well above the baseline — but the CTA is the
  // same element regardless of which pass state put it on screen.
  function endedPass() {
    h.passRow = {
      purchased_at: new Date(Date.now() - 20 * 86_400_000).toISOString(),
      stripe_payment_intent: "pi_live_1",
      pass_key: "event_pass",
      status: "completed",
      pass_live: false,
      pass_started: true,
      pass_at: ENDED_AT,
    };
    h.purchases = [RECEIPT];
  }

  it("still promises the trial for an org that has not spent it", async () => {
    endedPass();
    h.trialUsedAt = null;
    const html = await render();
    expect(html).toContain(t(uiEn, "upgrade.proCard.cta"));
  });

  it("drops the trial clause once trial_used_at is set", async () => {
    endedPass();
    h.trialUsedAt = "2026-01-01T00:00:00.000Z";
    const html = await render();
    expect(html).not.toContain(t(uiEn, "upgrade.proCard.cta"));
    expect(html).toContain(`${t(uiEn, "upgrade.proCard.ctaNoTrial")} →`);
    expect(html).not.toContain("free trial");
  });
});

// A3: the Event Pass is off sale (config/on-sale.json). A competition that holds NO pass gets the off-sale panel INSTEAD of the
// ticket: no price, no picker, no buy control, no pass column — the checkout answers this sale with 409 not_on_sale — while the plan
// card stays (a plan is a different sale). A held pass keeps every state it had: switching a sellable off never takes away what was bought.
describe("the Event Pass is off sale (A3)", () => {
  const offSale = () => {
    reg.registry.event_pass = false;
  };
  const passColumns = (html: string) =>
    [...html.matchAll(/data-compare-col="([^"]+)"/g)].map((m) => m[1]!).filter((c) => (PASS_KEYS as readonly string[]).includes(c));
  const TITLE = t(uiEn, "upgrade.offSale.title");
  const BODY = t(uiEn, "upgrade.offSale.body");

  it("no pass held: the panel, not the ticket (and, on sale, the ticket and its price and column ARE there)", async () => {
    const on = await render();
    expect(on, "PREMISE: on sale the ticket prices the pass").toContain("data-pass-ticket");
    expect(on).toContain(M_PRICE);
    expect(on).not.toContain("data-pass-off-sale-panel");
    expect(passColumns(on).length, "PREMISE: on sale a pass column is compared").toBeGreaterThan(0);
    offSale();
    const html = await render();
    expect(html).toContain("data-pass-off-sale-panel");
    expect(html).toContain(TITLE);
    expect(html).toContain(BODY);
    for (const gone of ["data-pass-ticket", "data-pass-buy", "pass-rung", "data-pass-closed-panel", "data-plan-covered"]) {
      expect(html, gone).not.toContain(gone);
    }
    expect(html).not.toContain(M_PRICE);
    expect(passColumns(html), "no pass column in the comparison").toEqual([]);
    expect(html).toContain('data-compare-col="community"');
    expect(html).toContain('data-compare-col="pro"');
    expect(html, "the plan card is a different sale and stays").toContain(t(uiEn, "upgrade.proCard.title"));
  });

  it("it is the panel for a non-owner too, and it beats the 'closed' state", async () => {
    offSale();
    h.role = "admin";
    expect(await render(), "non-owner").toContain("data-pass-off-sale-panel");
    h.role = "owner";
    for (const status of ["completed", "archived"]) {
      h.comp = { status };
      const html = await render();
      expect(html, status).toContain("data-pass-off-sale-panel");
      expect(html, status).not.toContain("data-pass-closed-panel");
    }
  });

  it("a HELD pass keeps its own story: owned, with its receipt and no off-sale panel", async () => {
    heldPass();
    const on = await render();
    expect(on, "PREMISE: on sale the held pass is the active ticket").toContain("data-pass-ticket");
    offSale();
    const html = await render();
    expect(html).not.toContain("data-pass-off-sale-panel");
    expect(html).toContain("data-pass-ticket");
    expect(html).toContain(t(uiEn, "upgrade.owned.receipt"));
  });

  it("an ENDED pass keeps the ended card, off sale exactly as on sale", async () => {
    h.passRow = {
      purchased_at: new Date(Date.now() - 20 * 86_400_000).toISOString(),
      stripe_payment_intent: "pi_live_1",
      pass_key: "event_pass",
      status: "completed",
      pass_live: false,
      pass_started: true,
      pass_at: ENDED_AT,
    };
    h.purchases = [RECEIPT];
    const on = await render();
    expect(on, "PREMISE: on sale the ended card").toContain('data-pass-ended="');
    offSale();
    const html = await render();
    expect(html).toContain('data-pass-ended="');
    expect(html).not.toContain("data-pass-off-sale-panel");
  });

  it("a paid plan is the plan panel, no pass anywhere, off sale as on", async () => {
    h.planKey = "pro";
    const on = await render();
    expect(on, "PREMISE: on sale a paid plan gets the plan panel").toContain("data-plan-covered");
    offSale();
    const html = await render();
    expect(html).toContain("data-plan-covered");
    expect(html).not.toContain("data-pass-off-sale-panel");
  });
});

// Plan-limits PR 1 gate fix (S1): below md the comparison is a stack (the row's label on a line of its own, the plans in equal columns
// under it) instead of a table whose columns were sized by their longest word and ran past the edge at 320. The widths themselves are
// a browser's to measure (e2e/mobile/setup-fixture.spec.ts, and a capture at 320 in en, es, fr and nl); this block holds what the
// markup must carry for that to work. Static markup cannot see a cascade, so each assertion is about the DOM the layout hangs on.
describe("the comparison below md is one table, stacked by classes, with its roles named", () => {
  // The comparison's own table: the one holding the plan columns.
  const comparison = (html: string): string => {
    const m = /<table[^>]*>[\s\S]*?<\/table>/.exec(html);
    if (!m) throw new Error("the page draws no comparison table");
    return m[0];
  };
  const count = (haystack: string, needle: RegExp): number => (haystack.match(needle) ?? []).length;

  it("is one table, with the column count on it for the grid to read", async () => {
    const html = await render();
    expect(count(html, /<table\b/g), "one table in the DOM, not a second phone copy").toBe(1);
    const table = comparison(html);
    const columns = count(table, /data-compare-col="/g);
    expect(columns, "anti-vacuity: the plan columns the page compares").toBeGreaterThanOrEqual(3);
    expect(table, "the grid's column count is the plans' count").toMatch(new RegExp(`<table[^>]*style="--cols:${columns}"`));
    // The box around it holds the sr-only spans of its cells (absolute, so otherwise they sit at the cell's own x and push the page).
    expect(html).toMatch(/<div class="relative mt-3 overflow-x-auto"[^>]*role="region"/);
  });

  it("every part of the table names its own role, so a changed display cannot drop it", async () => {
    const table = comparison(await render());
    const rows = count(table, /<tr\b/g);
    const bodyRows = count(table, /<th scope="row"/g);
    expect(rows, "anti-vacuity: a header row and the figure rows").toBeGreaterThanOrEqual(6);
    expect(bodyRows, "every body row carries its label").toBe(rows - 1);
    expect(count(table, /<table[^>]*\brole="table"/g), "the table").toBe(1);
    expect(count(table, /<(?:thead|tbody)[^>]*\brole="rowgroup"/g), "the header and the body groups").toBe(2);
    expect(count(table, /<tr[^>]*\brole="row"/g), "every row").toBe(rows);
    expect(count(table, /<th[^>]*\brole="columnheader"/g), "every column header").toBe(count(table, /<th scope="col"/g));
    expect(count(table, /<th[^>]*\brole="rowheader"/g), "every row header").toBe(bodyRows);
    expect(count(table, /<td[^>]*\brole="cell"/g), "every cell").toBe(count(table, /<td\b/g));
  });

  it("stacks every row below md with its label across the top, and shows the plan's name above each figure for the eye only", async () => {
    const table = comparison(await render());
    const rows = count(table, /<tr\b/g);
    const columns = count(table, /data-compare-col="/g);
    const stacked = "max-md:grid max-md:[grid-template-columns:repeat(var(--cols),minmax(0,1fr))]";
    expect(count(table, new RegExp(`<tr[^>]*${stacked.replace(/[[\]()]/g, "\\$&")}`, "g")), "every row is a grid below md").toBe(rows);
    expect(count(table, /<th scope="row"[^>]*max-md:col-span-full/g), "every row label spans all the plan columns").toBe(rows - 1);
    // A figure far down the list is still under its plan: the name is printed in every cell, hidden from a screen reader and from md up.
    const names = [...table.matchAll(/<span aria-hidden="true" data-plan-name="true" class="[^"]*\bmd:hidden\b[^"]*">([^<]*)<\/span>/g)].map((m) => m[1]!);
    expect(names.length, "a plan name above every figure: (rows - 1 label rows + the 'applies to' row) x plans").toBe((rows - 1) * columns);
    const heads = [...table.matchAll(/data-compare-col="[^"]*"[^>]*>([^<]*)<\/th>/g)].map((m) => m[1]!);
    expect(heads.length, "the headers read").toBe(columns);
    for (const name of names) expect(heads, `"${name}" is one of the column headers`).toContain(name);
  });
});

// ===========================================================================
// Plan C2b — when the 30 days start, and the pass's dates on the owned page.
//
// The sentences are the owner's, approved on 2026-12-08, typed here word for word with the figures read from lib/event-pass-window.ts.
// Before any match the offer says the 30 days start at the first match; once matches have been played it says they start when you buy.
// ===========================================================================
describe("the offer says when the 30 days start", () => {
  const BEFORE = `One payment upgrades this competition for ${PASS_WINDOW_DAYS} days, starting at its first match. No subscription. The pass ends ${PASS_SAFETY_STOP_DAYS} days after you buy it at the latest.`;
  const AFTER = `One payment upgrades this competition for ${PASS_WINDOW_DAYS} days. Matches have already been played here, so the ${PASS_WINDOW_DAYS} days start when you buy. No subscription.`;

  it("before any match: the 30 days start at the first match, and the pass ends 90 days after the purchase at the latest", async () => {
    h.played = false;
    const html = await render();
    expect(html).toContain(BEFORE);
    expect(html).not.toContain(AFTER);
  });

  it("when matches have already been played: the 30 days start when you buy", async () => {
    h.played = true;
    const html = await render();
    expect(html).toContain(AFTER);
    expect(html).not.toContain(BEFORE);
  });

  it("carries no un-substituted placeholder either way, and shows no dates line (there is no pass yet)", async () => {
    let checked = 0;
    for (const played of [false, true]) {
      h.played = played;
      const html = await render();
      expect(html, `played=${played}`).not.toMatch(/\{window\}|\{stop\}/);
      expect(html, `played=${played}`).not.toContain("data-pass-line");
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("does not ask the question where nothing is offered: a held pass reads the owned sentence whatever the matches say", async () => {
    heldPass();
    h.played = true;
    const html = await render();
    expect(html).toContain("This competition is upgraded until the pass ends — divisions, entrants, formats, fees, branding and exports are all unlocked here.");
    expect(html).not.toContain(AFTER);
    expect(html).not.toContain(BEFORE);
  });
});

describe("the owned and ended pass show the same dates line as the competition page", () => {
  const strongOf = (html: string) => [...html.matchAll(/<b class="[^"]*">([^<]*)<\/b>/g)].map((m) => m[1]);

  it("running: Ends, the date and time in ink", async () => {
    heldPass({ days: 3 });
    h.passRow!.pass_at = "2027-01-11T10:05:00.000Z";
    const html = await render();
    expect(html).toContain('data-pass-line-phase="running"');
    expect(strongOf(html)).toContain("11 Jan 2027, 10:05");
    expect(html).not.toContain("data-pass-line-soon");
  });

  it("the last days: amber, and the sentence that nothing is deleted when it ends", async () => {
    heldPass({ days: 3 });
    h.passRow!.pass_at = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const html = await render();
    expect(html).toContain('data-pass-line-soon="true"');
    expect(plain(html)).toContain(". Nothing is deleted when it ends.");
    expect(html).toContain("text-amber-800");
  });

  it("before the first match: the clock waits, and the latest end is named", async () => {
    heldPass({ days: 3 });
    h.passRow!.pass_started = false;
    h.passRow!.pass_at = "2027-03-08T09:00:00.000Z";
    const html = await render();
    expect(html).toContain('data-pass-line-phase="waiting"');
    expect(plain(html)).toContain(`Your ${PASS_WINDOW_DAYS} days start at the first match. The pass ends 8 Mar 2027 at the latest.`);
  });

  it("is absent where there is no pass: no dates are invented", async () => {
    expect(await render()).not.toContain("data-pass-line");
  });
});


// ── The discount switch, option A (Task 4): the "Go Pro" card under the Pro sale. ───────────────────────────────────────────────────
//
// The card ("Go Pro — 14-day free trial") shows the sale to a billing group that has never had Pro, and to no other: the predicate the
// checkout route applies, over the group row this page reads (`trial_used_at` and `stripe_subscription_id`). The page reads the group
// and the switch for real; only the switch's READ is faked, at the seam. Each figure is a literal from `_pro-sale-literals.ts`.
describe("the Go Pro card under the Pro discount switch (option A)", () => {
  const UI: Record<string, Record<string, string>> = { en: enUi2, es: esUi, fr: frUi, nl: nlUi } as Record<string, Record<string, string>>;
  const proOn = (percent = 50, months = 1) => {
    h.discounts = { stream_credit_packs: null, pro: { percent, couponId: "co_pro", months }, event_pass: null };
  };
  const SALE_PROBES = ['data-testid="discount-chip"', 'data-testid="price-was"', "data-pro-sale-line"];
  const cardOf = (html: string, dict: Record<string, string> = uiEn as Record<string, string>): string => {
    const at = html.indexOf(dict["upgrade.proCard.title"]!);
    if (at < 0) throw new Error("the Pro card is not on the page");
    return html.slice(at, html.indexOf("</section>", at));
  };
  const textOf = (html: string, attr: string): string => {
    const m = new RegExp(`<(\\w+)[^>]*${attr}[^>]*>([\\s\\S]*?)</\\1>`).exec(html);
    if (!m) throw new Error(`nothing carries ${attr}`);
    return m[2]!.replace(/<[^>]*>/g, "").replace(/&#x27;|&#39;/g, "'");
  };

  it("OFF: the card is today's card, with no sale line, chip or strike", async () => {
    const card = cardOf(await render());
    for (const probe of SALE_PROBES) expect(card, probe).not.toContain(probe);
    expect(card).toContain("$14.99");
  });

  it("never had Pro, ON at 50 percent: the struck price, the first-month sentence, the chip, and the after-trial note", async () => {
    proOn(50);
    const card = cardOf(await render());
    expect(textOf(card, 'data-testid="price-was"')).toBe("$14.99");
    expect(textOf(card, 'data-testid="price-now"')).toBe("$7.49");
    expect(textOf(card, 'data-testid="discount-chip"')).toBe("50% off");
    expect(textOf(card, "data-pro-sale-line")).toBe("$7.49 for your first month, then $14.99/mo The discount applies to your first payment, after your trial.");
    expect(card, "the CTA still sells the trial").toContain(t(uiEn, "upgrade.proCard.cta"));
  });

  it("a three-month sale: the monthly sentence names the count and the after-trial note names both the yearly and the monthly case", async () => {
    proOn(50, 3);
    const card = cardOf(await render());
    expect(textOf(card, "data-pro-sale-line")).toBe(
      "$7.49 for your first 3 monthly payments, then $14.99/mo The discount applies after your trial: to your first year if you pay yearly, or to your first 3 monthly payments.",
    );
  });

  // The rule is "never had Pro": each way of having had it is its own cell, compared with the same group while the switch is OFF, so the
  // page is exactly the page it was. A predicate reading one column only fails the other shape's row.
  const RETURNING: [string, { trial: string | null; sub: string | null }][] = [
    ["trialled, never subscribed", { trial: "2026-01-01T00:00:00.000Z", sub: null }],
    ["the lapsed customer: a canceled subscription, no trial stamp", { trial: null, sub: "sub_old" }],
    ["trialled, subscribed, canceled", { trial: "2026-01-01T00:00:00.000Z", sub: "sub_old" }],
  ];
  it("a group that has had Pro sees today's card with the sale ON: each returning shape is byte-identical to its own OFF page", async () => {
    let checked = 0;
    for (const [name, g] of RETURNING) {
      h.trialUsedAt = g.trial;
      h.stripeSubscriptionId = g.sub;
      h.discounts = { stream_credit_packs: null, pro: null, event_pass: null };
      const off = await render();
      proOn(50);
      const on = await render();
      expect(on, name).toBe(off);
      for (const probe of SALE_PROBES) expect(cardOf(on), `${name}: ${probe}`).not.toContain(probe);
      expect(cardOf(on), `${name}: the card is on the page`).toContain("$14.99");
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("a trial-less group that has never subscribed (an unreadable trial stamp) is not promised the trial line", async () => {
    // eligible needs BOTH columns null; here only the subscription id is set, so no sale and no after-trial sentence.
    h.stripeSubscriptionId = "sub_x";
    proOn(50);
    expect(cardOf(await render())).not.toContain("data-pro-sale-line");
  });

  it("the sequence: on, then off again, is exactly the OFF page; a failed read is the OFF page too", async () => {
    const before = await render();
    proOn(50);
    const during = await render();
    h.discounts = { stream_credit_packs: null, pro: null, event_pass: null };
    expect(await render()).toBe(before);
    expect(during).not.toBe(before);
    proOn(50);
    h.discountsFail = true;
    expect(await render()).toBe(before);
  });

  it("another product's switch does not put the card on sale", async () => {
    h.discounts = { stream_credit_packs: { percent: 50, couponId: "c1" }, pro: null, event_pass: { percent: 50, couponId: "c2" } };
    const card = cardOf(await render());
    for (const probe of SALE_PROBES) expect(card, probe).not.toContain(probe);
  });

  it("a paid plan has no card, so no Pro sale is drawn or read anywhere on the page", async () => {
    h.planKey = "pro";
    proOn(50);
    const html = await render();
    expect(html).not.toContain(t(uiEn, "upgrade.proCard.title"));
    for (const probe of SALE_PROBES) expect(html, probe).not.toContain(probe);
  });

  it("every currency: the sentence and was/now are Stripe's rule applied to the seed (4 cells)", async () => {
    let checked = 0;
    for (const currency of ["usd", "eur", "gbp", "inr"] as const) {
      h.currency = currency;
      proOn(50);
      const card = cardOf(await render());
      const sentence = PRO_FIRST_PAYMENT_AT_50.find(([c, i]) => c === currency && i === "monthly")![2];
      expect(textOf(card, "data-pro-sale-line").startsWith(sentence), `${currency}: ${textOf(card, "data-pro-sale-line")}`).toBe(true);
      const [was, now] = PRO_WAS_NOW_AT_50[currency].monthly;
      expect(textOf(card, 'data-testid="price-was"'), `${currency} was`).toBe(was);
      expect(textOf(card, 'data-testid="price-now"'), `${currency} now`).toBe(now);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("every language: the chip, the sentence and the after-trial note are that language's own (four distinct sentences)", async () => {
    const seen = new Set<string>();
    for (const lang of ["en", "es", "fr", "nl"]) {
      h.locale = lang;
      proOn(50);
      const d = UI[lang]!;
      const card = cardOf(await render(), d);
      const line = textOf(card, "data-pro-sale-line");
      expect(line.startsWith(d["discount.proFirstMonth"]!.replace("{first}", "$7.49").replace("{then}", "$14.99")), `${lang}: ${line}`).toBe(true);
      expect(line.endsWith(d["discount.afterTrial"]!), `${lang} after-trial`).toBe(true);
      expect(textOf(card, 'data-testid="discount-chip"')).toBe(d["discount.chip"]!.replace("{percent}", "50"));
      expect(card, `${lang}: no raw key`).not.toMatch(/discount\.[a-zA-Z]+/);
      seen.add(line);
    }
    expect(seen.size).toBe(4);
  });

  it("the after-trial note is only said where a trial comes first; the page asks the trial question of the SAME column the CTA does", async () => {
    // never had Pro implies trial available (both read trial_used_at), so this pins the two stay in step: no trial stamp => the CTA sells the trial.
    proOn(50);
    const card = cardOf(await render());
    expect(card.includes(t(uiEn, "upgrade.proCard.cta"))).toBe(card.includes(t(uiEn, "discount.afterTrial")));
  });
});

// The Event Pass ladder under the Event Pass sale (discount switch spec 2026-12-13, Task 3c). This is the page where the buyer commits, so the rung's
// price is drawn in option A and read fresh on every visit through the REAL `passSalePercent` over a doubled setting read at the page's own import
// path. The seam is driven page-to-checkout-button: the page reads, hands the percent to the ticket, the ticket to the shell, the shell to the ladder.
describe("the Event Pass ladder under the Event Pass sale (Task 3c)", () => {
  const UI: Record<string, Record<string, string>> = { en: enUi2, es: esUi, fr: frUi, nl: nlUi } as Record<string, Record<string, string>>;
  const passOn = (percent = 50) => {
    h.discounts = { stream_credit_packs: null, pro: null, event_pass: { percent, couponId: "co_pass" } };
  };
  /** The rung's row on the ticket: the radio's label, from its opening tag to its close. */
  const rungOf = (html: string): string => {
    const at = html.indexOf('data-pass-rung="event_pass"');
    if (at < 0) throw new Error("the ladder is not on the page");
    return html.slice(at, html.indexOf("</label>", at));
  };
  const textOf = (html: string, attr: string): string | null => {
    const m = new RegExp(`<(\\w+)[^>]*${attr}[^>]*>([\\s\\S]*?)</\\1>`).exec(html);
    return m === null ? null : m[2]!.replace(/<[^>]*>/g, "").replace(/&#x27;|&#39;/g, "'");
  };

  it("OFF: the rung is today's plain price, with no strike, no chip and no sale words", async () => {
    const rung = rungOf(await render());
    expect(rung).toContain(M_PRICE);
    for (const probe of ['data-testid="price-was"', 'data-testid="price-now"', 'data-testid="discount-chip"']) expect(rung, probe).not.toContain(probe);
  });

  it("ON at 50 percent: the struck list price, the buyer's price and the chip, and the buy button is still the one button", async () => {
    passOn(50);
    const html = await render();
    const rung = rungOf(html);
    expect(textOf(rung, 'data-testid="price-was"')).toBe("$29.99");
    expect(textOf(rung, 'data-testid="price-now"')).toBe("$14.99");
    expect(textOf(rung, 'data-testid="discount-chip"')).toBe("50% off");
    expect(html.match(/data-pass-buy(?![-\w])/g), "one buy button").toHaveLength(1);
  });

  it("a reader who cannot buy still sees the sale price (a non-owner takes the number to whoever can spend it)", async () => {
    passOn(50);
    h.role = "editor";
    const html = await render();
    expect(html, "premise: no buy button for this reader").not.toMatch(/data-pass-buy(?![-\w])/);
    expect(textOf(rungOf(html), 'data-testid="price-now"')).toBe("$14.99");
  });

  it("every worked row: each percent and each currency prints its own figures", async () => {
    let checked = 0;
    for (const row of PASS_FLOOR_SALE) {
      h.currency = row.currency;
      passOn(row.percent);
      const rung = rungOf(await render());
      expect(textOf(rung, 'data-testid="price-was"'), `${row.currency} ${row.percent}%: list`).toBe(row.list);
      expect(textOf(rung, 'data-testid="price-now"'), `${row.currency} ${row.percent}%: ${row.why}`).toBe(row.pay);
      expect(textOf(rung, 'data-testid="discount-chip"')).toBe(`${row.percent}% off`);
      checked++;
    }
    expect(checked).toBe(7);
  });

  it("every language says the chip in its own words (four distinct chips)", async () => {
    passOn(50);
    const seen = new Set<string>();
    for (const lang of ["en", "es", "fr", "nl"] as const) {
      h.locale = lang;
      const chip = textOf(rungOf(await render()), 'data-testid="discount-chip"')!;
      expect(chip, lang).toBe(t(UI[lang] as never, "discount.chip", { percent: 50 }));
      seen.add(chip);
    }
    expect(seen.size).toBe(4);
  });

  it("the sale is the Event Pass's own: a sale on Pro or on the Seazn packs leaves the rung at the list price", async () => {
    h.discounts = { stream_credit_packs: { percent: 30, couponId: "co_p" }, pro: { percent: 30, couponId: "co_x", months: 1 }, event_pass: null };
    const rung = rungOf(await render());
    expect(rung).toContain(M_PRICE);
    expect(rung).not.toContain('data-testid="discount-chip"');
  });

  it("the sequence: on, then off again, is exactly the OFF page; a failed read is the OFF page too", async () => {
    const before = await render();
    passOn(50);
    const during = await render();
    h.discounts = { stream_credit_packs: null, pro: null, event_pass: null };
    expect(await render()).toBe(before);
    expect(during).not.toBe(before);
    passOn(50);
    h.discountsFail = true;
    expect(await render()).toBe(before);
  });

  it("no ladder, no pass read: a held, ended or closed pass and a paid plan are the same page with the sale on, and read the setting one time fewer than the offer does", async () => {
    // Every state reads the setting once for the Go Pro card (not on a paid plan); the OFFER reads it once more, for the ladder.
    passOn(50);
    await render();
    const offerReads = h.discountReads;
    const offerCard = await render();
    expect(offerCard).toContain('data-testid="discount-chip"');
    h.discountReads = 0;
    heldPass();
    const held = await render();
    expect(held, "a held pass has no ladder").not.toContain('data-pass-rung="event_pass"');
    expect(h.discountReads, "a held pass reads the setting for the Go Pro card only").toBe(offerReads - 1);
  });
});
