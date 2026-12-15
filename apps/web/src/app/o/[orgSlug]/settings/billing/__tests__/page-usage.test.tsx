// The billing page's five usage bars, mounted for real (plan-billing-redesign PR 6, Task 8).
//
// The seam under test: the page reads the five counts and the five limits, builds the rows (`usageRows`, the real one), and hands them and the
// Seazn-credits address to `BillingUsageBars` (the real one). It is driven through react-dom/server (vitest runs `environment: "node"`), with
// the harness of page-summary.test.tsx: every module the page talks to is mocked EXCEPT the dictionaries, the usage lib and its component.
// The limits and counts below are the HARNESS's (`getLimit` and the counters read them), and the expected figures are read back from the same
// place, never typed twice. Happy path only (owner 12-14). Another sport: N/A, a billing page has no sport input.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { USAGE_KEYS } from "@/lib/billing-usage";
import { routes } from "@/lib/routes";
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";

const UI = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as unknown as Record<"en" | "es" | "fr" | "nl", Dict>;
const dictOf = (l: keyof typeof UI): Dict => ({ ...(enUi as unknown as Dict), ...UI[l] }) as Dict;

const h = vi.hoisted(() => ({
  locale: "en",
  planKey: "pro",
  overview: null as unknown,
  /** Who looks: the payer of the group, or the owner of an organisation inside someone else's. */
  payerUserId: "u-1",
  /** What `getLimit` answers per plan row (null is no limit). */
  limits: {
    "competitions.max_active": 2,
    "dashboard.public.max": null as number | null,
    "members.max": 10,
    "teams.max": 100,
    "clubs.max": 5,
  } as Record<string, number | null>,
  /** What the counters answer. */
  counts: { competitions: 1, dashboards: 4, members: 9, teams: 38, clubs: 5 },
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
          status: "active",
          trial_used_at: null,
          trial_end: null,
          cancel_at_period_end: false,
          stripe_subscription_id: "sub_live",
          current_period_end: "2026-12-28T10:00:00.000Z",
          has_payment_method: true,
        },
      ]);
    }
    return Promise.resolve([]);
  },
}));
vi.mock("@/lib/billing", () => ({ reconcileCheckout: async () => undefined, hasLiveSubscription: () => true }));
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
  countActiveCompetitions: async () => h.counts.competitions,
  countPublicDashboards: async () => h.counts.dashboards,
  countClubsAndTeams: async () => ({ clubs: h.counts.clubs, teams: h.counts.teams }),
  countMembers: async () => h.counts.members,
}));
vi.mock("@/lib/entitlements", async (importOriginal) => {
  const { isPaidPlan } = await importOriginal<typeof import("@/lib/entitlements")>();
  return { getLimit: async (_org: string, key: string) => h.limits[key] ?? null, isPaidPlan, isPlanLapsed: () => false, orgPlanKey: async () => h.planKey };
});
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => "usd" }));
vi.mock("@/lib/pricing-matrix-server", () => ({ loadPricingMatrix: async () => ({}) }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => h.locale }));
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
vi.mock("@/components/billing-pass-purchases", () => ({ BillingPassPurchases: stub() }));
vi.mock("@/components/billing-pass-offer", () => ({ BillingPassOffer: stub() }));
vi.mock("@/components/billing-invoice-list", () => ({ InvoiceList: stub() }));
vi.mock("@/components/analytics-track-mount", () => ({ TrackOnMount: stub() }));
vi.mock("@/components/powered-by-stripe", () => ({ PoweredByStripe: stub() }));
vi.mock("@/components/ui/tip", () => ({ Tip: stub() }));
vi.mock("@/components/ui/console-link", () => ({
  default: ({ children, ...rest }: { children?: unknown }) => <a {...rest}>{children as never}</a>,
}));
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
const plain = (html: string) =>
  html
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
const rowText = (html: string, key: string): string => {
  const at = html.indexOf(`data-testid="billing-usage-${key}"`);
  expect(at, `the ${key} bar is drawn`).toBeGreaterThan(-1);
  return plain(html.slice(at, html.indexOf("</li>", at)));
};

/** Each bar's plan row and the harness count behind it. */
const METERS = {
  competitions: { limit: "competitions.max_active", count: () => h.counts.competitions },
  dashboards: { limit: "dashboard.public.max", count: () => h.counts.dashboards },
  members: { limit: "members.max", count: () => h.counts.members },
  teams: { limit: "teams.max", count: () => h.counts.teams },
  clubs: { limit: "clubs.max", count: () => h.counts.clubs },
} as const;

beforeEach(() => {
  h.locale = "en";
  h.planKey = "pro";
  h.payerUserId = "u-1";
  h.overview = null;
});

describe("the billing page draws five usage bars from the counts and limits it reads, and one Manage credits link", () => {
  for (const locale of ["en", "es", "fr", "nl"] as const) {
    it(`${locale}: each bar shows the harness's count against the harness's limit, in the builder's order, with the link on Seazn credits`, async () => {
      h.locale = locale;
      const dict = dictOf(locale);
      const html = await render();

      expect(USAGE_KEYS.length, "anti-vacuity: five meters").toBe(5);
      const at = USAGE_KEYS.map((k) => html.indexOf(`data-testid="billing-usage-${k}"`));
      expect(at.every((i) => i > -1), "all five bars are on the page").toBe(true);
      expect([...at].sort((a, b) => a - b), "in order").toEqual(at);

      for (const key of USAGE_KEYS) {
        const limit = h.limits[METERS[key].limit];
        const current = METERS[key].count();
        const text = rowText(html, key);
        expect(text).toContain(t(dict, `billing.usage.${key}` as never));
        expect(text).toContain(
          limit === null ? `${current} · ${t(dict, "billing.usage.noLimit")}` : t(dict, "billing.usage.of", { current, limit }),
        );
      }

      const creditsLinks = [...html.matchAll(/href="([^"]*\/settings\/credits[^"]*)"/g)].map((m) => m[1]);
      expect(creditsLinks, "ONE credits link on the page, and it opens Seazn credits").toEqual([routes.creditsStream("riverside")]);
      expect(plain(html)).toContain(t(dict, "billing.credits.manage"));
    });
  }

  it("a covered guest owner (someone else pays) still sees every meter: they are read-only information", async () => {
    h.payerUserId = "u-9";
    const html = await render();
    expect(USAGE_KEYS.map((k) => html.includes(`data-testid="billing-usage-${k}"`))).toEqual([true, true, true, true, true]);
    expect(html).toContain('data-testid="billing-usage-credits"');
  });

  it("a bar at its cap is amber and the rest are not", async () => {
    const html = await render();
    // The harness sets clubs 5 of 5 and nothing else within 90 percent of its cap.
    const tone = (key: string) => new RegExp(`data-testid="billing-usage-${key}" data-tone="(ok|near)"`).exec(html)?.[1];
    expect(USAGE_KEYS.map(tone)).toEqual(["ok", "ok", "near", "ok", "near"]);
  });
});
