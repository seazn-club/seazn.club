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
  // The key on the subscription ROW when it differs from the resolver's answer (a stray key the product does not know).
  rowPlanKey: undefined as string | undefined,
  panelFee: undefined as unknown,
  panelMounted: 0,
  // F2: the figure rows' source (`loadPricingMatrix`). `null` makes the read throw, the soft-fail path.
  matrix: {} as Record<string, Record<string, { bool_value: boolean | null; int_value: number | null }>> | null,
  matrixReads: 0,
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
          plan_key: h.rowPlanKey ?? h.planKey,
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
// The payer's group listing (Task 10): empty here, so the page reads a solo organisation; page-whos-on-bill.test.tsx drives real groups.
vi.mock("@/server/usecases/billing-groups-list", () => ({ listPayerGroups: async () => [] }));
vi.mock("@/server/usecases/credits-tab", () => ({ getCreditsTab: async () => ({ grantResetsInDays: 3 }) }));
vi.mock("@/server/usecases/entitlement-freeze", () => ({
  countActiveCompetitions: async () => 0,
  countPublicDashboards: async () => 0,
  countClubsAndTeams: async () => ({ clubs: 0, teams: 0 }),
  countMembers: async () => 1,
}));
vi.mock("@/lib/entitlements", () => ({
  getLimit: async () => null,
  // The one definition: Pro is paid; Community and every key the product does not know are not.
  isPaidPlan: (k: string) => k === "pro",
  isPlanLapsed: () => false,
  orgPlanKey: async () => h.planKey,
}));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => "usd" }));
vi.mock("@/lib/pricing-matrix-server", () => ({
  loadPricingMatrix: async () => {
    h.matrixReads += 1;
    if (h.matrix === null) throw new Error("matrix unreadable");
    return h.matrix;
  },
}));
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
  PromoCodeLink: stub(),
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
  h.rowPlanKey = undefined;
  h.panelFee = undefined;
  h.panelMounted = 0;
  h.matrix = {};
  h.matrixReads = 0;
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

  // PR 5 (E1a review M3). The page's `isPaid` was "the row's key is not community", so a row naming a key the product does not know (a pass
  // rung that landed on a subscription, a retired plan) read as PAID: the upgrade section vanished and a Downgrade offer stood in for it.
  // That key resolves Community everywhere else, so the page offers the upgrade, as it does for Community itself.
  it("a subscription row naming a plan the product does not know reads as Community: the upgrade section is there, and a Pro row has none", async () => {
    // The name the summary card prints (the card that carries `data-tour="billing-plan"`): the first big label inside it.
    const planName = (html: string) => /data-tour="billing-plan"[\s\S]*?<span class="text-xl font-bold text-slate-800">([^<]*)</.exec(html)?.[1];
    h.planKey = "community";
    h.rowPlanKey = "event_pass";
    const stray = await render();
    expect(stray, "the upgrade section renders for a stray key").toContain('id="upgrade"');
    // E1b review m5: and the card names the plan the product resolves it to, not the row's raw key in any casing.
    expect(planName(stray), "the summary reads Community for a stray key").toBe("Community");
    expect(stray, "the raw key is printed nowhere on the page").not.toMatch(/event[ _]pass/i);
    // The positive pair: a real Pro org's page has no upgrade section (so the assertion above is not a page that always renders it).
    h.planKey = "pro";
    h.rowPlanKey = undefined;
    const pro = await render();
    expect(pro, "a Pro row: no upgrade section").not.toContain('id="upgrade"');
    expect(planName(pro), "and its card names Pro (the pair: the name is not always Community)").toBe("Pro");
    // And Community itself, the control the stray key must read as.
    h.planKey = "community";
    expect(await render()).toContain('id="upgrade"');
  });

  it("only the unreadable-rate refusal is swallowed: any other failure reading a rate still fails the page", async () => {
    h.rates = { community: "boom", pro: 300 };
    await expect(render()).rejects.toThrow("connection terminated");
  });
});

// F2 (plan-limits): the panel's five FIGURE rows read the rows the resolver enforces, never a number typed into the dictionary. The
// fixture's figures are NOT today's catalogue (so a row that kept a typed "3 active competitions" / "256 entrants" cannot agree by
// luck), and each expected sentence is worked by hand from the dictionary's wording over those figures.
describe("the billing page's plan figure rows (F2)", () => {
  const cell = (int: number | null) => ({ bool_value: null, int_value: int });
  const matrixOf = (pro: { entrants: number | null }) => ({
    "competitions.max_active": { community: cell(7), pro: cell(null) },
    "divisions.per_competition.max": { community: cell(6), pro: cell(33) },
    "entrants.per_division.max": { community: cell(48), pro: cell(pro.entrants) },
    "dashboard.public.max": { community: cell(9), pro: cell(null) },
  });
  /** The page's HTML with React's text-node separators removed, so a sentence reads as one string. */
  const text = async () => (await render()).replace(/<!-- -->/g, "");

  it("prints the live caps in the dictionary's wording, for both plans", async () => {
    h.matrix = matrixOf({ entrants: 777 });
    const html = await text();
    for (const row of [
      "7 active competitions",
      "6 divisions, 48 teams or players each",
      "9 public dashboards",
      "Unlimited competitions, 33 divisions each",
      "777 teams or players per division",
    ]) {
      expect(html, row).toContain(`✓ ${row}`);
    }
    expect(html, "no placeholder leaks").not.toMatch(/\{(?:competitions|divisions|entrants|dashboards)\}/);
    // The typed figures of the old copy are gone: none of today's catalogue (3 / 4 / 64 / 2, 20, 256) is in these rows.
    expect(html).not.toContain("256 teams or players per division");
    expect(html).not.toContain("3 active competitions");
  });

  it("says the format's maximum, never a number or 'unlimited', for a NULL Pro entrants cell", async () => {
    h.matrix = matrixOf({ entrants: null });
    const html = await text();
    expect(html).toContain("✓ Entrants per division up to the format&#x27;s maximum");
    expect(html).not.toMatch(/Unlimited entrants/i);
    expect(html, "the capped Community rows still print").toContain("✓ 6 divisions, 48 teams or players each");
  });

  // F2-2: one meaning per state. A stored NULL entrants cap is "the format's maximum"; a MISSING row is a data fault and reads as a dash.
  // The two never share words, on either plan's row.
  it("reads a MISSING entrants row as a dash on both plans' rows, apart from the NULL words", async () => {
    const without = (plan: "community" | "pro") => {
      const m = matrixOf({ entrants: 777 });
      const cells = m["entrants.per_division.max"] as Record<string, ReturnType<typeof cell>>;
      delete cells[plan];
      return m;
    };
    h.matrix = without("pro");
    const proMissing = await text();
    expect(proMissing, "Pro's missing row: a dash in the entrants figure's place").toContain("✓ — teams or players per division");
    expect(proMissing, "…never the NULL sentence").not.toContain("up to the format");
    expect(proMissing, "Community's own row still prints its figures").toContain("✓ 6 divisions, 48 teams or players each");

    h.matrix = without("community");
    const communityMissing = await text();
    expect(communityMissing, "Community's missing row: the divisions figure survives, entrants is a dash").toContain("✓ 6 divisions, — teams or players each");
    expect(communityMissing).not.toContain("up to the format");

    // The NULL pair, on both plans: the format's maximum, and no dash.
    h.matrix = matrixOf({ entrants: null });
    const proNull = await text();
    expect(proNull).toContain("✓ Entrants per division up to the format&#x27;s maximum");
    expect(proNull).not.toContain("— teams or players per division");
    const nullCommunity = matrixOf({ entrants: 777 });
    (nullCommunity["entrants.per_division.max"] as Record<string, ReturnType<typeof cell>>).community = cell(null);
    h.matrix = nullCommunity;
    const communityNull = await text();
    expect(communityNull).toContain("✓ 6 divisions, entrants up to the format&#x27;s maximum");
    expect(communityNull).not.toContain("— teams or players each");
  });

  it("keeps Pro's divisions figure when competitions are capped, dropping only the 'unlimited' claim", async () => {
    h.matrix = { ...matrixOf({ entrants: 777 }), "competitions.max_active": { community: cell(7), pro: cell(50) } };
    const html = await text();
    expect(html).toContain("✓ 50 active competitions, 33 divisions each");
    expect(html).not.toMatch(/Unlimited competitions/);
  });

  it("drops a row it cannot build, never prints it wrong, and the page still renders (empty and unreadable matrix)", async () => {
    for (const matrix of [{}, null] as const) {
      h.matrix = matrix;
      const html = await text();
      expect(html, "the upgrade grid still renders").toContain('id="upgrade"');
      expect(html, "no figure row prints").not.toMatch(/✓ (?:\d+ active competitions|\d+ public dashboards|Unlimited competitions)/);
      // An EMPTY matrix has no entrants row: the one figure with a three-way reading says so, with a dash. A FAILED read draws no
      // figure rows at all.
      if (matrix === null) expect(html, "a failed read draws no figure row").not.toContain("teams or players per division");
      else expect(html, "an empty matrix is a missing row, which is a dash").toContain("✓ — teams or players per division");
      expect(html, "and no placeholder leaks").not.toMatch(/\{(?:competitions|divisions|entrants|dashboards)\}/);
      expect(h.panelMounted, "payment recovery's group panel is still mounted").toBeGreaterThan(0);
      h.panelMounted = 0;
    }
  });

  it("says 'unlimited' about competitions only while Pro's competitions row is NULL", async () => {
    h.matrix = { ...matrixOf({ entrants: 777 }), "competitions.max_active": { community: cell(7), pro: cell(50) } };
    const html = await text();
    expect(html, "a capped Pro competitions row must not read unlimited").not.toMatch(/Unlimited competitions/);
    expect(html, "Community's own cap row still prints").toContain("✓ 7 active competitions");
  });

  it("does not read the matrix for an org that is already on a paid plan (no upgrade panel to fill)", async () => {
    h.planKey = "pro";
    h.matrix = matrixOf({ entrants: 777 });
    const html = await text();
    expect(html).not.toContain("✓ 7 active competitions");
    expect(h.matrixReads, "no read for a panel nobody sees").toBe(0);
  });
});

// S2 (plan-limits PR 1 gate fix, moved with the plan into the summary card in plan-billing-redesign Task 7): the plan and its one action
// (Downgrade to Community, Add a card) share a row that must wrap, so on a phone the action ran past the card and the page scrolled sideways. The width is a browser's to measure
// (e2e/mobile/billing-panel.spec.ts, every state and language); this pins the two classes that measurement hangs on: the row wraps, and
// the plan's side may shrink so its note wraps inside the box it is given. Another sport: N/A.
describe("the summary card's plan and action row wraps (S2)", () => {
  it.each(["community", "pro"])("%s: the row that holds the plan and its action wraps, and the plan's side can shrink", async (plan) => {
    h.planKey = plan;
    const html = await render();
    const at = html.indexOf('data-tour="billing-plan"');
    expect(at, "anti-vacuity: the summary card is on the page").toBeGreaterThan(-1);
    expect(html.slice(at)).toMatch(/<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-3"><div class="min-w-0">/);
  });
});
