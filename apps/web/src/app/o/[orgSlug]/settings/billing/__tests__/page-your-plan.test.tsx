// "Your plan" on the billing page, mounted for real (plan-billing-redesign PR 6, Task 9; addendum 2026-12-14 section 2.3).
//
// The seam under test: the page reads the subscription and the Stripe overview, and decides from Stripe's upcoming invoice whether the
// discount is still to come: ONE predicate (`discountUnspent`) shows its line, with the invoice's date, and hides the promo link, or the
// reverse. This drives the real page through react-dom/server (vitest runs `environment: "node"`), with the harness of page-summary.test.tsx:
// every module the page talks to is mocked EXCEPT the dictionary, the discount line and the lib. The page's controls are marker stand-ins.
// Happy path only (owner 12-14). Another sport: N/A, a billing page has no sport input.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const h = vi.hoisted(() => ({
  planKey: "pro",
  status: "active",
  live: true,
  /** `subscriptions.has_payment_method`: a staff comp has none. */
  card: true,
  cancelAtPeriodEnd: false,
  /** Who looks: the payer of the group, or the owner of an organisation inside someone else's. */
  payerUserId: "u-1",
  overview: null as unknown,
  trialEnd: null as string | null,
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/lib/db", () => ({
  sql: (strings: TemplateStringsArray) => {
    const q = strings.join("?");
    if (q.includes("s.owner_user_id")) return Promise.resolve([{ owner_user_id: h.payerUserId, payer_name: "Priya Nair" }]);
    if (q.includes("from subscriptions s")) {
      return Promise.resolve([
        {
          id: "sub-1",
          org_id: "org-1",
          plan_key: h.planKey,
          status: h.status,
          trial_used_at: null,
          trial_end: h.trialEnd,
          cancel_at_period_end: h.cancelAtPeriodEnd,
          stripe_subscription_id: h.live ? "sub_live" : null,
          current_period_end: "2026-12-28T10:00:00.000Z",
          has_payment_method: h.card,
        },
      ]);
    }
    if (q.includes("org_members")) return Promise.resolve([{ members: 1 }]);
    return Promise.resolve([]);
  },
}));
vi.mock("@/lib/billing", () => ({ reconcileCheckout: async () => undefined, hasLiveSubscription: () => h.live }));
vi.mock("@/server/page-auth", () => ({
  requireBillingPage: async () => ({ org: { id: "org-1", slug: "riverside", role: "owner" }, user: { id: "u-1" }, viaPayer: false }),
}));
vi.mock("@/server/usecases/billing-manage", () => ({
  getBillingOverview: async () => h.overview,
  getFormerPayerInvoices: async () => [],
  getPassPurchases: async () => [],
}));
// The payer's group listing (Task 10): empty here, so the page reads a solo organisation; page-whos-on-bill.test.tsx drives real groups.
vi.mock("@/server/usecases/billing-groups-list", () => ({ listPayerGroups: async () => [] }));
vi.mock("@/server/usecases/credits-tab", () => ({ getCreditsTab: async () => ({ grantResetsInDays: 3 }) }));
vi.mock("@/server/usecases/entitlement-freeze", () => ({
  countActiveCompetitions: async () => 0,
  countPublicDashboards: async () => 0,
  countClubsAndTeams: async () => ({ clubs: 0, teams: 0 }),
  countMembers: async () => 1,
}));
vi.mock("@/lib/entitlements", async (importOriginal) => {
  const { isPaidPlan } = await importOriginal<typeof import("@/lib/entitlements")>();
  return { getLimit: async () => null, isPaidPlan, isPlanLapsed: () => false, orgPlanKey: async () => h.planKey };
});
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => "usd" }));
vi.mock("@/lib/pricing-matrix-server", () => ({ loadPricingMatrix: async () => ({}) }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
vi.mock("@/server/usecases/operator-allocation", () => ({ allocationConsole: async () => null }));
vi.mock("@/server/usecases/registrations", () => ({ planFeeBps: async () => 300 }));
vi.mock("@/lib/discount-read", () => ({ activeDiscounts: async () => ({ stream_credit_packs: null, pro: null, event_pass: null }) }));

const { stub, marker } = vi.hoisted(() => ({
  stub: () => () => null,
  marker: (name: string) => () => <button data-control={name} />,
}));
vi.mock("@/components/billing-banner", () => ({ BillingBanner: stub() }));
vi.mock("@/components/billing-actions", () => ({
  UpgradeButton: (p: { lime?: boolean }) => <button data-control={p.lime ? "summary-upgrade" : "upgrade"} />,
  DowngradeButton: marker("downgrade"),
}));
vi.mock("@/components/billing-manage", () => ({
  BillingDetailsCard: stub(),
  CancelSubscriptionButton: marker("cancel"),
  CardsUnavailableNotice: stub(),
  PaymentMethodsManager: stub(),
  PlanIntervalSwitcher: marker("interval"),
  PromoCodeLink: marker("promo"),
  ResumeSubscriptionButton: marker("resume"),
  RetryPaymentButton: marker("retry"),
}));
vi.mock("@/components/billing-pass-section", () => ({ BillingPassSection: stub() }));
vi.mock("@/components/billing-invoice-list", () => ({ InvoiceList: stub() }));
vi.mock("@/components/analytics-track-mount", () => ({ TrackOnMount: stub() }));
vi.mock("@/components/powered-by-stripe", () => ({ PoweredByStripe: stub() }));
vi.mock("@/components/ui/tip", () => ({ Tip: stub() }));
vi.mock("@/components/ui/console-link", () => ({ default: ({ children }: { children?: unknown }) => <a>{children as never}</a> }));
vi.mock("@/components/operator-console", () => ({ OperatorConsole: stub() }));
vi.mock("@/components/incoming-transfer-offers", () => ({ IncomingTransferOffers: stub() }));
vi.mock("../../_components/settings-nav", () => ({
  SettingsShell: ({ children }: { children?: unknown }) => <main>{children as never}</main>,
  navContext: async () => null,
}));
vi.mock("@/components/billing-group-panel", () => ({ BillingGroupPanel: stub() }));

import BillingPage from "../page";

const render = async (): Promise<string> => {
  const tree = await BillingPage({ params: Promise.resolve({ orgSlug: "riverside" }), searchParams: Promise.resolve({}) });
  return renderToStaticMarkup(tree).replace(/&amp;/g, "&");
};
const controls = (html: string): string[] => [...html.matchAll(/data-control="([^"]+)"/g)].map((m) => m[1]!);
const overview = (over: Record<string, unknown> = {}) => ({
  paymentMethods: [{ id: "pm_1", brand: "visa", last4: "4242", expMonth: 8, expYear: 2028, isDefault: true, copyIds: ["pm_1"] }],
  cardsUnavailable: false,
  invoices: [],
  creditMinor: 0,
  currency: "usd",
  interval: "monthly",
  hasOpenInvoice: false,
  billingName: null,
  billingAddress: null,
  taxIds: [],
  discount: null,
  upcoming: { amountMinor: 2248, listMinor: 2248, recurringMinor: 2248, exTaxMinor: 2248, taxMinor: 0, discountMinor: 0, currency: "usd" },
  ...over,
});

import { discountSummary } from "@/lib/billing-manage";
import { t } from "@/lib/i18n-runtime";
import enUi from "@/dictionaries/en/ui.json";

const coupon = (c: Record<string, unknown>) =>
  discountSummary([{ id: "di_1", source: { type: "coupon", coupon: { id: "co_1", name: "Pro sale", ...c } }, promotion_code: null }]);
/** The same Stripe numbers as lib/__tests__/billing-manage.test.ts: a 35 percent sale on a 128.99 list invoice reads 83.84, with 45.15 off. */
const CARRIES = { amountMinor: 8384, listMinor: 12899, recurringMinor: 12899, exTaxMinor: 8384, taxMinor: 0, discountMinor: 4515, currency: "usd" };
const SPENT = { amountMinor: 12899, listMinor: 12899, recurringMinor: 12899, exTaxMinor: 12899, taxMinor: 0, discountMinor: 0, currency: "usd" };
const yourPlan = (html: string): string => html.slice(html.indexOf('id="your-plan"'), html.indexOf('id="billing-group"') > 0 ? html.indexOf('id="billing-group"') : undefined);

beforeEach(() => {
  h.planKey = "pro";
  h.status = "active";
  h.live = true;
  h.card = true;
  h.cancelAtPeriodEnd = false;
  h.payerUserId = "u-1";
  h.trialEnd = null;
  h.overview = overview();
});

describe("Your plan: the discount line and the promo link are one decision, from Stripe's upcoming invoice", () => {
  it("an unspent discount: the line says the percent and the invoice's date, and the promo link is NOT offered", async () => {
    h.overview = overview({ discount: coupon({ percent_off: 35, duration: "once" }), upcoming: CARRIES });
    const plan = yourPlan(await render());
    expect(plan).toContain(t(enUi, "billing.yourPlan"));
    expect(plan).toContain('data-testid="discount-line"');
    expect(plan).toContain(t(enUi, "billing.discount.lineFirst", { percent: 35, date: "Dec 28, 2026" }));
    expect(controls(plan), "the plan's own controls are still there").toEqual(expect.arrayContaining(["cancel", "interval"]));
    expect(controls(plan), "a discount to come: no promo link").not.toContain("promo");
  });

  it("a SPENT discount (still attached, but the next invoice no longer carries it): no line, and no promo link either, since a code would replace it", async () => {
    h.overview = overview({ discount: coupon({ percent_off: 35, duration: "once" }), upcoming: SPENT });
    const plan = yourPlan(await render());
    expect(plan).not.toContain('data-testid="discount-line"');
    expect(controls(plan)).not.toContain("promo");
  });

  // I3 (final review): a payer who cancels has no upcoming invoice, so "is the discount still to come" cannot be answered and the old gate let the
  // promo link back in over the 35 percent sale; a code then REPLACED it. The gate is the discount itself.
  it("a cancelling payer who still carries the sale discount is not offered a promo code", async () => {
    h.cancelAtPeriodEnd = true;
    h.overview = overview({ discount: coupon({ percent_off: 35, duration: "once" }), upcoming: null });
    const plan = yourPlan(await render());
    expect(plan, "the plan card is drawn (Stripe answered), so a promo link COULD have been").toContain(t(enUi, "billing.yourPlan"));
    expect(controls(plan)).not.toContain("promo");
  });

  it("no discount at all: the promo link, once, and no line; with Stripe unable to say what is next, nothing is announced", async () => {
    h.overview = overview({ discount: null });
    let plan = yourPlan(await render());
    expect(plan).not.toContain('data-testid="discount-line"');
    expect(controls(plan).filter((c) => c === "promo")).toHaveLength(1);
    h.overview = overview({ discount: coupon({ percent_off: 35, duration: "once" }), upcoming: null });
    plan = yourPlan(await render());
    expect(plan).not.toContain('data-testid="discount-line"');
  });

  it("an amount coupon says the amount the next invoice takes off", async () => {
    h.overview = overview({ discount: coupon({ amount_off: 4515, currency: "usd", duration: "once" }), upcoming: CARRIES });
    expect(yourPlan(await render())).toContain(t(enUi, "billing.discount.lineAmount", { amount: "$45.15", date: "Dec 28, 2026" }));
  });

  it("a trial: the discount lands on the trial's end, not the row's period end", async () => {
    h.status = "trialing";
    h.trialEnd = "2026-12-21T10:00:00.000Z";
    h.overview = overview({ discount: coupon({ percent_off: 35, duration: "once" }), upcoming: CARRIES });
    expect(yourPlan(await render())).toContain(t(enUi, "billing.discount.lineFirst", { percent: 35, date: "Dec 21, 2026" }));
  });

  it("the price line is Stripe's list amount per period, with its suffix from the dictionary", async () => {
    const plan = yourPlan(await render());
    const price = /data-testid="your-plan-price"[^>]*>[\s\S]*?<b[^>]*>([^<]*)<\/b>/.exec(plan);
    expect(price?.[1]).toBe(`$22.48${enUi["billing.perMo"]}`);
  });

  // I1 + I2 (final review): the price line is what the plan recurs at, not the subtotal with a proration in it, and a taxed invoice says "plus tax".
  it("the price line is the recurring amount, not the invoice subtotal with a pending proration, and says plus tax on a taxed invoice", async () => {
    h.overview = overview({
      upcoming: { amountMinor: 4497, listMinor: 3748, recurringMinor: 2998, exTaxMinor: 3748, taxMinor: 749, discountMinor: 0, currency: "usd" },
    });
    const plan = yourPlan(await render());
    const price = /data-testid="your-plan-price"[^>]*>[\s\S]*?<b[^>]*>([^<]*)<\/b>/.exec(plan);
    expect(price?.[1]).toBe(`$29.98${enUi["billing.perMo"]} ${enUi["billing.summary.plusTax"]}`);
  });

  it("with no Stripe read (no customer yet): Cancel is still there, and there is no promo link and no line", async () => {
    h.overview = null;
    const plan = yourPlan(await render());
    expect(controls(plan)).toContain("cancel");
    expect(controls(plan)).not.toContain("promo");
    expect(plan).not.toContain('data-testid="discount-line"');
  });
});
