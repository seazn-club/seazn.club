// The billing page's summary card, mounted for real (plan-billing-redesign PR 6, Task 7).
//
// The seam under test: the page reads the subscription, the overview and the viewer, builds the summary model (`summaryModel`, the real
// one), asks it for the ONE action, builds that action's real control and hands it to the card. This drives all of it through
// react-dom/server (vitest runs `environment: "node"`), with the harness of page-pro-sale.test.tsx: every module the page talks to is mocked
// EXCEPT the dictionary, the summary's lib and its component. The page's controls are marker stand-ins, so the markup says WHICH control
// the page built and WHERE (the summary's CTA wrapper, or Your plan), and each must exist exactly once. Happy path only (owner 12-14).
// Another sport: N/A, a billing page has no sport input.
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
          trial_end: null,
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
  PromoCodeLink: stub(),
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
/** The controls inside the summary's CTA wrapper, and the ones after it (Your plan and the rest of the page). */
const split = (html: string) => {
  const at = html.indexOf('data-testid="billing-summary-cta"');
  const close = at < 0 ? -1 : html.indexOf("</div>", at);
  return { inCta: at < 0 ? [] : controls(html.slice(at, close)), elsewhere: controls(at < 0 ? html : html.slice(0, at) + html.slice(close)) };
};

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

beforeEach(() => {
  h.planKey = "pro";
  h.status = "active";
  h.live = true;
  h.card = true;
  h.cancelAtPeriodEnd = false;
  h.payerUserId = "u-1";
  h.overview = overview();
});

describe("the billing page mounts the summary card with the real action for the state, and each control exists once", () => {
  it("an active payer: the summary carries Change plan (an anchor to Your plan); Your plan keeps Cancel and the interval switch", async () => {
    const html = await render();
    expect(html.match(/data-tour="billing-plan"/g)?.length, "the tour's anchor is on the summary, once").toBe(1);
    expect(html.indexOf('data-testid="billing-summary"'), "the summary is above Your plan").toBeLessThan(html.indexOf('id="your-plan"'));
    expect(html).toContain('<a href="#your-plan" class="btn btn-ghost">Change plan</a>');
    expect(html).toContain("$22.48 on Dec 28, 2026");
    const { inCta, elsewhere } = split(html);
    expect(inCta, "the anchor is the summary's action, no button").toEqual([]);
    expect(elsewhere.sort()).toEqual(["cancel", "interval"]);
  });

  it("a cancelling payer: Keep Pro is in the summary and NOT also in Your plan", async () => {
    h.cancelAtPeriodEnd = true;
    const { inCta, elsewhere } = split(await render());
    expect(inCta).toEqual(["resume"]);
    expect(elsewhere, "Resume exists once on the page").not.toContain("resume");
    expect(elsewhere, "and Cancel is not offered on a plan that is already cancelling").not.toContain("cancel");
  });

  it("a past-due payer with an open invoice: Retry payment is in the summary, once, with the failed-payment sentence", async () => {
    h.status = "past_due";
    h.overview = overview({ hasOpenInvoice: true });
    const html = await render();
    const { inCta, elsewhere } = split(html);
    expect(inCta).toEqual(["retry"]);
    expect(elsewhere).not.toContain("retry");
    expect(html).toContain("Your last payment failed.");
  });

  it("a Pro plan with no card subscription: Downgrade is in the summary and NOT also in Your plan", async () => {
    h.live = false;
    h.overview = overview({ upcoming: null });
    const { inCta, elsewhere } = split(await render());
    expect(inCta).toEqual(["downgrade"]);
    expect(elsewhere).not.toContain("downgrade");
  });

  it("a staff comp with NO card: Downgrade in the summary (never a dead Add a card anchor), and no renewal is printed", async () => {
    h.live = false;
    h.card = false;
    h.overview = null;
    const html = await render();
    const { inCta, elsewhere } = split(html);
    expect(inCta).toEqual(["downgrade"]);
    expect(elsewhere).not.toContain("downgrade");
    expect(html, "no anchor to a payment section this page does not draw").not.toContain('href="#payment-methods"');
    expect(html).not.toContain("Renews");
  });

  it("a past-due plan with nothing open to retry: Update card when the payment section is drawn, no action when it is not", async () => {
    h.status = "past_due";
    expect(await render()).toMatch(/<div data-testid="billing-summary-cta"[^>]*><a href="#payment-methods"[^>]*>Update card<\/a><\/div>/);
    h.overview = null;
    const html = await render();
    expect(html).not.toContain('data-testid="billing-summary-cta"');
    expect(html, "the failed-payment sentence prints either way").toContain("Your last payment failed.");
  });

  it("Community: the lime Start free trial button is the summary's action, and there is no plan card (the section's meters stay)", async () => {
    h.planKey = "community";
    h.live = false;
    h.overview = null;
    const html = await render();
    const { inCta } = split(html);
    expect(inCta).toEqual(["summary-upgrade"]);
    // `#your-plan` is the section's root (the usage meters are for every viewer); the plan CARD is the one headed "Your plan".
    expect(html).not.toContain(">Your plan<");
    expect(html).toContain('id="your-plan"');
  });

  it("a guest owner (someone else pays): who pays, no control in the summary, and no plan card", async () => {
    h.payerUserId = "u-9";
    h.overview = null;
    const html = await render();
    expect(html).toContain("Priya Nair");
    expect(html).not.toContain('data-testid="billing-summary-cta"');
    expect(html).not.toContain(">Your plan<");
    expect(html).toContain('id="your-plan"');
    expect(controls(html), "no payer control reaches a viewer who does not pay").toEqual([]);
  });
});
