// The billing page's "Who's on this bill" section, mounted for real (plan-billing-redesign PR 6, Task 10; Review Focus 3).
//
// The seam under test: the page asks the group listing (`listPayerGroups`, the route's own query) for the payer's groups, takes the one
// whose id is this organisation's subscription, builds the organisation facts from it (`orgFacts`, the real one) and hands the SAME facts
// to the summary card ("3 of 5 organisations") and to the line under the group panel ("2 places left. Need more than 5? Contact us"). It is
// driven through react-dom/server (vitest runs `environment: "node"`), with the harness of page-usage.test.tsx: every module the page talks
// to is mocked EXCEPT the dictionaries, the group view lib and the line. The group panel is a client island that fetches in an effect, so
// node SSR cannot print its counts: the stand-in renders only the footer slot the page hands it, which is where the line lives, and the
// panel's own derivation from `orgFacts` is pinned in lib/__tests__/billing-group-view.test.ts. Happy path only (owner 12-14). Another
// sport: N/A, a billing page has no sport input.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { groupView, type ViewGroup } from "@/lib/billing-group-view";
import { contactHref } from "@/lib/contact";
import { plural, t } from "@/lib/i18n-runtime";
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
  /** Who looks: the payer of the group, or the owner of an organisation inside someone else's. */
  payerUserId: "u-1",
  /** What the group listing answers for the viewer; an Error makes the listing itself fail. */
  groups: [] as unknown[] | Error,
  /** The page's `log.error` calls (the swallowed listing read is logged, never silent). */
  logged: [] as unknown[][],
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
  getBillingOverview: async () => null,
  getFormerPayerInvoices: async () => [],
  getPassPurchases: async () => [],
}));
vi.mock("@/server/usecases/billing-groups-list", () => ({
  listPayerGroups: async () => {
    if (h.groups instanceof Error) throw h.groups;
    return h.groups;
  },
}));
vi.mock("@/server/logger", () => ({ log: { error: (...a: unknown[]) => void h.logged.push(a), warn: () => undefined, info: () => undefined } }));
vi.mock("@/server/usecases/credits-tab", () => ({ getCreditsTab: async () => ({ grantResetsInDays: 3 }) }));
vi.mock("@/server/usecases/entitlement-freeze", () => ({
  countActiveCompetitions: async () => 0,
  countPublicDashboards: async () => 0,
  countClubsAndTeams: async () => ({ clubs: 0, teams: 0 }),
  countMembers: async () => 0,
}));
vi.mock("@/lib/entitlements", async (importOriginal) => {
  const { isPaidPlan } = await importOriginal<typeof import("@/lib/entitlements")>();
  return { getLimit: async () => null, isPaidPlan, isPlanLapsed: () => false, orgPlanKey: async () => h.planKey };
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
// The panel draws nothing here but the footer slot the page hands it (the line) and the plan key it was given, which is where the page's own
// part of the section lives.
vi.mock("@/components/billing-group-panel", () => ({
  BillingGroupPanel: ({ footer, planKey }: { footer?: unknown; planKey?: string }) => (
    <div data-testid="group-panel" data-plan-key={planKey}>
      {footer as never}
    </div>
  ),
}));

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
const between = (html: string, from: string, to: string): string => {
  const at = html.indexOf(from);
  expect(at, `${from} is on the page`).toBeGreaterThan(-1);
  return html.slice(at, html.indexOf(to, at));
};

/** A Pro bill that holds `n` of `max` organisations: the fixture every figure below is counted from. */
const bill = (n: number, max: number | null): ViewGroup => ({
  id: "sub-1",
  plan_key: "pro",
  status: "active",
  quantity_paid: n,
  max_orgs: max,
  has_live_subscription: true,
  accepts_orgs: true,
  ride_out_available: true,
  next_attach_on_paid_place: false,
  orgs: Array.from({ length: n }, (_, i) => ({
    id: `org-${i + 1}`,
    name: `Club ${i + 1}`,
    slug: `club-${i + 1}`,
    status: "active",
    owner_user_id: "u-1",
    owner_name: "Priya Nair",
  })),
});

beforeEach(() => {
  h.locale = "en";
  h.planKey = "pro";
  h.payerUserId = "u-1";
  h.groups = [];
  h.logged = [];
});

describe("the billing page prints the organisation numbers from one group, in the summary and in the line under the panel", () => {
  for (const locale of ["en", "es", "fr", "nl"] as const) {
    it(`${locale}: three organisations on a bill of five read "3 of 5" in the summary and two places left in the line, and a fourth moves both`, async () => {
      h.locale = locale;
      const dict = dictOf(locale);

      h.groups = [bill(3, 5)];
      const three = await render();
      const summaryThree = plain(between(three, 'data-testid="billing-summary-orgs"', "</div>"));
      const lineThree = plain(between(three, 'data-testid="group-panel"', "</div>"));
      expect(summaryThree).toContain(t(dict, "billing.summary.orgsOf", { count: 3, max: 5 }));
      expect(lineThree).toContain(plural(dict, "billing.group.placesLeft", 2, locale));
      expect(lineThree).toContain(t(dict, "billing.group.needMore", { max: 5 }));
      expect(three.split(`href="${contactHref("more-orgs")}"`).length - 1, "ONE Contact link on the page, in the line").toBe(1);

      h.groups = [bill(4, 5)];
      const four = await render();
      expect(plain(between(four, 'data-testid="billing-summary-orgs"', "</div>"))).toContain(t(dict, "billing.summary.orgsOf", { count: 4, max: 5 }));
      expect(plain(between(four, 'data-testid="group-panel"', "</div>"))).toContain(plural(dict, "billing.group.placesLeft", 1, locale));
    });
  }

  it("a full Pro bill is told to use the Contact link, and the page draws that link under the list", async () => {
    // The sentence the panel prints is chosen by `groupView`; the page must draw what it points at whenever the key is `atCapAddOn`.
    const full = bill(5, 5);
    const view = groupView({ groups: [full], offers: [], subscriptionId: "sub-1", currentUserId: "u-1" });
    expect(view?.atCapKey, "anti-vacuity: this fixture is the add-on variant").toBe("billing.group.atCapAddOn");

    h.groups = [full];
    const html = await render();
    expect(between(html, 'data-testid="group-panel"', "</div>")).toContain(`href="${contactHref("more-orgs")}"`);
  });

  it("a CLOSED bill reads as a count, not as a cap: no \"3 of 3\" in the summary, no places left, no Contact link", async () => {
    // The listing's `max_orgs` for a bill that takes no organisation is the count it holds. Printed as a cap it said "3 of 3 organisations"
    // and "0 places left. Need more than 3?" for a bill that cannot take another whatever its plan.
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      h.locale = locale;
      const dict = dictOf(locale);
      h.groups = [{ ...bill(3, 3), accepts_orgs: false, has_live_subscription: false }];
      const html = await render();
      const summary = plain(between(html, 'data-testid="billing-summary-orgs"', "</div>"));
      expect(summary, `${locale}: the summary names the count`).toContain(plural(dict, "billing.summary.orgs", 3, locale));
      expect(summary, `${locale}: and no cap`).not.toContain(t(dict, "billing.summary.orgsOf", { count: 3, max: 3 }));
      const line = plain(between(html, 'data-testid="group-panel"', "</div>"));
      expect(line, `${locale}: the line only counts`).toContain(plural(dict, "billing.group.orgsOnBill", 3, locale));
      expect(line, `${locale}: no places figure`).not.toContain(plural(dict, "billing.group.placesLeft", 0, locale));
      expect(line, `${locale}: no need-more question`).not.toContain(t(dict, "billing.group.needMore", { max: 3 }));
      expect(html.split(`href="${contactHref("more-orgs")}"`).length - 1, `${locale}: no Contact link`).toBe(0);
    }
  });

  it("while the cap is reduced the page draws no places-left line, and the panel gets the page's plan key", async () => {
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      h.locale = locale;
      const dict = dictOf(locale);
      h.groups = [{ ...bill(3, 1), cap_reduced: true }];
      const reduced = await render();
      expect(reduced, `${locale}: the premise: the panel is drawn`).toContain('data-testid="group-panel"');
      expect(reduced, `${locale}: no places-left line on a paused bill`).not.toContain('data-testid="billing-orgs-line"');
      expect(reduced, `${locale}: and no Contact link`).not.toContain(`href="${contactHref("more-orgs")}"`);
      // The positive pair: the same bill with the cap intact draws the line (so the absence above is the flag's doing).
      h.groups = [{ ...bill(3, 5), cap_reduced: false }];
      const healthy = await render();
      expect(healthy, `${locale}: the line on a healthy bill`).toContain('data-testid="billing-orgs-line"');
      expect(plain(between(healthy, 'data-testid="group-panel"', "</div></div>")), `${locale}: its places-left words`).toContain(plural(dict, "billing.group.placesLeft", 2, locale));
      // The tip beside the heading and this line are decided from one plan key: the page's.
      expect(healthy, `${locale}: the panel is handed the page's plan key`).toContain('data-plan-key="pro"');
    }
  });

  it("a listing that cannot be read draws no organisation figure, still renders the page, and is logged", async () => {
    h.groups = new Error("listing failed");
    const html = await render();
    expect(html, "the page rendered").toContain('data-testid="billing-summary"');
    expect(html, "no guessed organisation figure").not.toContain('data-testid="billing-summary-orgs"');
    expect(h.logged, "the swallow is logged once, with the event name staff search for").toHaveLength(1);
    expect(JSON.stringify(h.logged[0])).toContain("billing_payer_groups_failed");
  });
});
