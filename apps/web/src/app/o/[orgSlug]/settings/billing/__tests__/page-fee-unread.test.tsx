// The billing page quotes card rates in two places, both read from `registration.fee_bps` through `planFeeBps`:
//   * the upgrade comparison's two entry-fee rows ("(5%)" for Community, "(3%)" for Pro), and
//   * the group panel's past-due remove dialog (Community's rate, handed down as `communityFeeBps`).
// A plan row that cannot be read makes `planFeeBps` throw `FeeRateUnreadError` (a checkout must refuse by name). This page only
// QUOTES the rate and also hosts payment recovery (retry payment, the group panel), so it must never 500 over a sentence about a
// fee: the line is hidden and everything else renders (A2b fix round 1, M1).
//
// The page is driven for real through react-dom/server (vitest runs `environment: "node"`); every module it talks to is
// mocked EXCEPT `fee-unread.ts` (the real `FeeRateUnreadError` and the real `feeBpsOrNull`), the dictionary and the formatter.
// The rate rows are the fixture's `h.rates`, with the numbers worked by hand in each case: bps / 100.
// Another sport: N/A, the rate has no sport input.
import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { FeeRateUnreadError } from "@/server/usecases/registrations/fee-unread";

const h = vi.hoisted(() => ({
  // plan key -> the stored rate; a missing key or a non-number is a row the reader refuses.
  rates: {} as Record<string, number | "unread" | "boom">,
  planKey: "community",
  panelFee: undefined as unknown,
  panelMounted: 0,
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
          status: "active",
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
  billingCtaLabel: () => "",
  hasLiveSubscription: () => false,
}));
vi.mock("@/server/page-auth", () => ({
  requireBillingPage: async () => ({ org: { id: "org-1", slug: "riverside", role: "owner" }, user: { id: "u-1" }, viaPayer: false }),
}));
vi.mock("@/server/usecases/billing-manage", () => ({
  getBillingOverview: async () => null,
  getFormerPayerInvoices: async () => [],
  getPassPurchases: async () => [],
}));
vi.mock("@/server/usecases/credits-tab", () => ({ getCreditsTab: async () => ({ grantResetsInDays: 3 }) }));
vi.mock("@/server/usecases/entitlement-freeze", () => ({ countActiveCompetitions: async () => 0, countPublicDashboards: async () => 0 }));
vi.mock("@/lib/entitlements", () => ({
  getLimit: async () => null,
  isPaidPlan: (k: string) => k !== "community",
  isPlanLapsed: () => false,
  orgPlanKey: async () => h.planKey,
}));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => "usd" }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
vi.mock("@/server/usecases/operator-allocation", () => ({ allocationConsole: async () => null }));
// `planFeeBps` is the only thing taken from the registrations barrel; the error class comes from the REAL fee-unread module.
vi.mock("@/server/usecases/registrations", () => ({
  planFeeBps: async (plan: string) => {
    const v = h.rates[plan];
    if (v === "boom") throw new Error("connection terminated");
    if (typeof v !== "number") throw new FeeRateUnreadError();
    return v;
  },
}));

// `vi.mock` factories are hoisted above every top-level binding, so the shared stand-in is hoisted with them.
const { stub } = vi.hoisted(() => ({ stub: () => () => null }));
vi.mock("@/components/billing-banner", () => ({ BillingBanner: stub() }));
vi.mock("@/components/billing-actions", () => ({ UpgradeButton: stub(), DowngradeButton: stub() }));
vi.mock("@/components/billing-manage", () => ({
  BillingDetailsCard: stub(),
  CancelSubscriptionButton: stub(),
  PaymentMethodsManager: stub(),
  PlanIntervalSwitcher: stub(),
  PromoCodeBox: stub(),
  ResumeSubscriptionButton: stub(),
  RetryPaymentButton: stub(),
}));
vi.mock("@/components/billing-pass-purchases", () => ({ BillingPassPurchases: stub() }));
vi.mock("@/components/billing-pass-offer", () => ({ BillingPassOffer: stub() }));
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
// The group panel records what the page handed it: its own null handling is pinned by billing-group-detach-dialog.test.tsx.
vi.mock("@/components/billing-group-panel", () => ({
  BillingGroupPanel: (p: { communityFeeBps: unknown }) => {
    h.panelMounted += 1;
    h.panelFee = p.communityFeeBps;
    return <div data-group-panel data-fee={String(p.communityFeeBps)} />;
  },
}));

import BillingPage from "../page";

const render = async (): Promise<string> => {
  const tree = await BillingPage({ params: Promise.resolve({ orgSlug: "riverside" }), searchParams: Promise.resolve({}) });
  return renderToStaticMarkup(tree).replace(/&amp;/g, "&");
};

beforeEach(() => {
  h.rates = { community: 500, pro: 300 };
  h.planKey = "community";
  h.panelFee = undefined;
  h.panelMounted = 0;
});

describe("the billing page's quoted card rates (A2b fix round 1, M1)", () => {
  it("quotes both plans' rates from the rows and hands Community's to the group panel (the positive pair)", async () => {
    const html = await render();
    // 500 / 100 = 5 and 300 / 100 = 3, the two rows above.
    expect(html).toContain("Online registration & entry fees (5%)");
    expect(html).toContain("Online registration + entry fees (3%)");
    expect(h.panelMounted, "the group panel is mounted").toBe(1);
    expect(h.panelFee, "and gets Community's 500 bps").toBe(500);
  });

  it("an unreadable Community row hides ITS line and the panel's fee, and the page still renders", async () => {
    h.rates = { pro: 300, community: "unread" };
    const html = await render();
    expect(html, "the page rendered (the plan card is there)").toContain('data-tour="billing-plan"');
    expect(html, "Community's fee line is gone").not.toContain("Online registration & entry fees");
    expect(html, "Pro's line, whose row reads, stays").toContain("Online registration + entry fees (3%)");
    expect(html, "the rest of the Community column stays").toContain('id="upgrade"');
    expect(h.panelMounted, "payment recovery's group panel is still mounted").toBe(1);
    expect(h.panelFee, "with no rate to quote").toBeNull();
  });

  it("an unreadable Pro row hides Pro's line only", async () => {
    h.rates = { community: 500, pro: "unread" };
    const html = await render();
    expect(html).toContain("Online registration & entry fees (5%)");
    expect(html).not.toContain("Online registration + entry fees");
    expect(html).toContain('id="upgrade"');
  });

  it("with BOTH rows unreadable the whole upgrade grid and the panel still render, just without a rate", async () => {
    h.rates = {};
    const html = await render();
    expect(html).toContain('id="upgrade"');
    expect(html).not.toMatch(/entry fees \(/);
    expect(html, "no placeholder leaks").not.toMatch(/\{fee\}/);
    expect(h.panelMounted).toBe(1);
    expect(h.panelFee).toBeNull();
  });

  it("only the unreadable-rate refusal is swallowed: any other failure reading a rate still fails the page", async () => {
    h.rates = { community: "boom", pro: 300 };
    await expect(render()).rejects.toThrow("connection terminated");
  });
});
