// The billing page's card section when the live read of the saved cards failed (plan-limits C6, point 3).
//
// `getBillingOverview` now answers with `cardsUnavailable: true` and an empty list instead of `null` when ONLY the card read fails.
// What the page does with it is the part a usecase test cannot see: the notice must replace the card list (an empty list reads as
// "no card on file", and a trial would open the add-card form on top of it), and the rest of the page, the billing details and the
// invoices, must still render from the same overview. The page is rendered for real through react-dom/server (vitest runs
// `environment: "node"`); the card manager, the notice, the details card and the invoice list are marker stand-ins so the markup says
// which of them the page chose, and every other module the page talks to is mocked as in page-fee-unread.test.tsx.
// Another sport: N/A, a card list has no sport input.
import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const h = vi.hoisted(() => ({
  planKey: "pro",
  status: "trialing",
  panelFee: undefined as unknown,
  overview: null as unknown,
  matrix: {} as Record<string, Record<string, { bool_value: boolean | null; int_value: number | null }>>,
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

// A tagged-template `sql`: the three reads the page makes, answered by what each selects.
vi.mock("@/lib/db", () => ({
  sql: (strings: TemplateStringsArray) => {
    const q = strings.join("?");
    if (q.includes("s.owner_user_id")) return Promise.resolve([{ owner_user_id: "u-1", payer_name: "Pat" }]);
    if (q.includes("from subscriptions s")) {
      return Promise.resolve([
        {
          id: "sub-1",
          org_id: "org-1",
          plan_key: h.planKey,
          status: h.status,
          trial_used_at: null,
          trial_end: null,
          cancel_at_period_end: false,
          stripe_subscription_id: null,
          current_period_end: null,
        },
      ]);
    }
    if (q.includes("org_members")) return Promise.resolve([{ members: 1 }]);
    return Promise.resolve([]);
  },
}));
vi.mock("@/lib/billing", () => ({
  reconcileCheckout: async () => undefined,
  // A trialing subscription is a live one: "no card" on it is the Add a card case (a plan with no live subscription is Downgrade, whatever its card).
  hasLiveSubscription: () => true,
}));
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
// `isPaidPlan` is the REAL one (an unknown plan key is Community there, not paid); the rest are the page's other reads, stubbed.
vi.mock("@/lib/entitlements", async (importOriginal) => {
  const { isPaidPlan } = await importOriginal<typeof import("@/lib/entitlements")>();
  return {
    getLimit: async () => null,
    isPaidPlan,
    isPlanLapsed: () => false,
    orgPlanKey: async () => h.planKey,
  };
});
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => "usd" }));
vi.mock("@/lib/pricing-matrix-server", () => ({
  loadPricingMatrix: async () => {
    return h.matrix;
  },
}));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
vi.mock("@/server/usecases/operator-allocation", () => ({ allocationConsole: async () => null }));
// `planFeeBps` is the only thing taken from the registrations barrel; the error class comes from the REAL fee-unread module.
vi.mock("@/server/usecases/registrations", () => ({
  planFeeBps: async () => 300,
}));

// `vi.mock` factories are hoisted above every top-level binding, so the shared stand-in is hoisted with them.
const { stub } = vi.hoisted(() => ({ stub: () => () => null }));
vi.mock("@/components/billing-banner", () => ({ BillingBanner: stub() }));
vi.mock("@/components/billing-actions", () => ({ UpgradeButton: stub(), DowngradeButton: stub() }));
vi.mock("@/components/billing-manage", () => ({
  BillingDetailsCard: () => <div data-stub="billing-details" />,
  CancelSubscriptionButton: stub(),
  CardsUnavailableNotice: () => <div data-stub="cards-unavailable" />,
  PaymentMethodsManager: (p: { methods: unknown[]; autoOpen?: boolean }) => (
    <div data-stub="cards" data-count={p.methods.length} data-auto-open={String(!!p.autoOpen)} />
  ),
  PlanIntervalSwitcher: stub(),
  PromoCodeLink: stub(),
  ResumeSubscriptionButton: stub(),
  RetryPaymentButton: stub(),
}));
vi.mock("@/components/billing-pass-purchases", () => ({ BillingPassPurchases: stub() }));
vi.mock("@/components/billing-pass-offer", () => ({ BillingPassOffer: stub() }));
vi.mock("@/components/billing-invoice-list", () => ({ InvoiceList: (p: { invoices: { id: string }[] }) => <div data-stub="invoices" data-ids={p.invoices.map((i) => i.id).join(",")} /> }));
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
// The group panel records what the page handed it: its own null handling is pinned by billing-group-detach-dialog.test.tsx.
vi.mock("@/components/billing-group-panel", () => ({
  BillingGroupPanel: (p: { communityFeeBps: unknown }) => {
    h.panelFee = p.communityFeeBps;
    return <div data-group-panel data-fee={String(p.communityFeeBps)} />;
  },
}));

import BillingPage from "../page";

const render = async (): Promise<string> => {
  const tree = await BillingPage({ params: Promise.resolve({ orgSlug: "riverside" }), searchParams: Promise.resolve({}) });
  return renderToStaticMarkup(tree).replace(/&amp;/g, "&");
};

const overview = (over: Record<string, unknown>) => ({
  paymentMethods: [],
  cardsUnavailable: false,
  invoices: [{ id: "in_1", isOpen: false }],
  creditMinor: 0,
  currency: "usd",
  interval: null,
  hasOpenInvoice: false,
  billingName: "Bea Billing",
  billingAddress: null,
  taxIds: [],
  discount: null,
  ...over,
});
const ONE_CARD = [{ id: "pm_1", brand: "visa", last4: "4242", expMonth: 12, expYear: 2030, isDefault: true, copyIds: ["pm_1"] }];

beforeEach(() => {
  h.planKey = "pro";
  h.status = "trialing";
  h.matrix = {};
  h.overview = null;
});

describe("the billing page when the saved cards could not be read", () => {
  it("shows the notice IN PLACE of the card list, and still shows the billing details and the invoices", async () => {
    h.overview = overview({ cardsUnavailable: true });
    const html = await render();
    expect(html).toContain('id="payment-methods"');
    expect(html, "the notice").toContain('data-stub="cards-unavailable"');
    expect(html, "not the card manager: an empty list there says 'no card on file' and opens the add-card form").not.toContain('data-stub="cards"');
    expect(html, "billing details come from the same overview").toContain('data-stub="billing-details"');
    expect(html, "and so do the invoices").toContain('data-ids="in_1"');
  });

  it("the summary does not claim a card is on file (the cards are unknown, the mirror says none) and keeps the way to add one", async () => {
    h.overview = overview({ cardsUnavailable: true });
    const html = await render();
    expect(html).not.toContain("Card on file");
    expect(html, "the card fact reads from the mirror").toContain("None on file");
    // The one summary action is the add-card link to the payment section (Task 7: it replaced the old trial header's link).
    expect(html).toMatch(/<div data-testid="billing-summary-cta"[^>]*><a href="#payment-methods"[^>]*>Add a card<\/a><\/div>/);
  });

  it("positive pair: with the cards read, the manager shows them and there is no notice", async () => {
    h.overview = overview({ paymentMethods: ONE_CARD });
    const html = await render();
    expect(html).toContain('data-stub="cards" data-count="1"');
    expect(html).not.toContain('data-stub="cards-unavailable"');
    expect(html, "a card on file: the summary's card fact names it").toContain("Visa ending 4242");
  });

  it("empty: a customer with no cards that were READ gets the manager (open to add one on a trial), not the notice", async () => {
    h.overview = overview({ paymentMethods: [] });
    const html = await render();
    expect(html).toContain('data-stub="cards" data-count="0" data-auto-open="true"');
    expect(html).not.toContain('data-stub="cards-unavailable"');
  });

  it("an active (not trialing) subscription with unreadable cards: the notice, and still no manager", async () => {
    h.status = "active";
    h.overview = overview({ cardsUnavailable: true });
    const html = await render();
    expect(html).toContain('data-stub="cards-unavailable"');
    expect(html).not.toContain('data-stub="cards"');
  });
});
