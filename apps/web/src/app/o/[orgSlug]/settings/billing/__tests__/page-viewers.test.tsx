// The billing page assembled, one viewer at a time (plan-billing-redesign PR 6, Task 14; Review Focus 1).
//
// The seam under test: the page reads who is looking, builds the four sections (`_sections/*`, the REAL ones) and lays them out: the summary on
// top, then two columns from `md` (left: Your plan, Who's on this bill; right: Payment and invoices, Event Pass), in ONE DOM whose order is the
// phone order. A viewer must meet no control they cannot use and lose none they have, so each viewer's control set is asserted by test id and
// anchor: the payer of a Pro plan, the owner of a Community organisation, a guest owner covered by another organisation's payer (who keeps
// "Your past invoices" and the passes the organisation bought, read-only: R3, R7), and a payer who is not a member (`viaPayer`, no rail).
// Driven through react-dom/server (vitest runs `environment: "node"`), with the harness of page-whos-on-bill.test.tsx: every module the page
// talks to is mocked EXCEPT the dictionary, the formatter, the summary, the invoice list, the pass section and the four sections themselves.
// The page's controls are marker stand-ins (a client control's own markup is invisible to node SSR); the old page's controls are compared with
// the new page's on the live DOM in e2e/mobile/billing-page.spec.ts (R8). Happy path only (owner 12-14). Another sport: N/A, a billing page
// has no sport input. Every control-set check counts what it checked: a viewer that checked nothing fails.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import enUi from "@/dictionaries/en/ui.json";

const dict = enUi as unknown as Dict;

const h = vi.hoisted(() => ({
  planKey: "pro",
  /** The viewer's role in the organisation. */
  role: "owner" as string,
  /** Who pays for the group: `u-1` is the viewer, anyone else makes the viewer a covered guest owner. */
  payerUserId: "u-1",
  /** A payer who is not a member of the organisation (the page draws no settings rail for them). */
  viaPayer: false,
  overview: null as unknown,
  /** The viewer's own invoices from when they paid for this group (`getFormerPayerInvoices` self-gates to [] for anyone else). */
  pastInvoices: [] as unknown[],
  /** The organisation's own pass purchases (local rows). */
  purchases: [] as { competitionId: string }[],
  /** The competitions the page's pass-candidate query answers. */
  candidates: [] as { id: string; name: string; slug: string }[],
  groups: [] as unknown[],
  /** The group panel is a client island that reads its listing in an effect, so on the server (and at load) it draws nothing. */
  panelEmpty: false,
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
          stripe_subscription_id: h.planKey === "pro" ? "sub_live" : null,
          current_period_end: "2026-12-28T10:00:00.000Z",
          has_payment_method: h.planKey === "pro",
        },
      ]);
    }
    if (q.includes("from competitions c")) return Promise.resolve(h.candidates);
    return Promise.resolve([]);
  },
}));
vi.mock("@/lib/billing", () => ({ reconcileCheckout: async () => undefined, hasLiveSubscription: () => h.planKey === "pro" }));
vi.mock("@/server/page-auth", () => ({
  requireBillingPage: async () => ({ org: { id: "org-1", slug: "riverside", role: h.role }, user: { id: "u-1" }, viaPayer: h.viaPayer }),
}));
vi.mock("@/server/usecases/billing-manage", () => ({
  getBillingOverview: async () => h.overview,
  getFormerPayerInvoices: async () => h.pastInvoices,
  getPassPurchases: async () => h.purchases,
}));
vi.mock("@/server/usecases/billing-groups-list", () => ({ listPayerGroups: async () => h.groups }));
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
  BillingDetailsCard: marker("billing-details"),
  CancelSubscriptionButton: marker("cancel"),
  CardsUnavailableNotice: stub(),
  PaymentMethodsManager: marker("cards"),
  PlanIntervalSwitcher: marker("interval"),
  PromoCodeLink: marker("promo"),
  ResumeSubscriptionButton: marker("resume"),
  RetryPaymentButton: marker("retry"),
}));
// The purchases list is drawn by its own suite; here it only has to say whether the section handed it any rows.
vi.mock("@/components/billing-pass-purchases", () => ({
  BillingPassPurchases: ({ rows }: { rows: unknown[] }) => (rows.length > 0 ? <section data-pass-purchases /> : null),
}));
vi.mock("@/components/analytics-track-mount", () => ({ TrackOnMount: stub() }));
vi.mock("@/components/powered-by-stripe", () => ({ PoweredByStripe: () => <span data-control="stripe-lockup" /> }));
vi.mock("@/components/ui/tip", () => ({ Tip: stub() }));
vi.mock("@/components/ui/console-link", () => ({
  default: ({ children, ...rest }: { children?: unknown }) => <a {...rest}>{children as never}</a>,
}));
vi.mock("@/components/operator-console", () => ({ OperatorConsole: stub() }));
vi.mock("@/components/incoming-transfer-offers", () => ({ IncomingTransferOffers: stub() }));
// The shell says whether the page asked it for the rail: `showNav={false}` is the payer who is not a member.
vi.mock("../../_components/settings-nav", () => ({
  SettingsShell: ({ children, showNav }: { children?: unknown; showNav?: boolean }) => <main data-show-nav={String(showNav)}>{children as never}</main>,
  navContext: async () => null,
}));
vi.mock("@/components/billing-group-panel", () => ({
  BillingGroupPanel: () => (h.panelEmpty ? null : <div data-testid="group-panel" />),
}));

import BillingPage from "../page";

const render = async (): Promise<string> => {
  const tree = await BillingPage({ params: Promise.resolve({ orgSlug: "riverside" }), searchParams: Promise.resolve({}) });
  return renderToStaticMarkup(tree).replace(/&amp;/g, "&");
};

const invoice = (n: number) => ({
  id: `in_${n}`,
  number: `A-${n}`,
  createdIso: `2026-0${n}-01T00:00:00.000Z`,
  totalMinor: 2248,
  currency: "usd",
  status: "paid",
  hostedUrl: `https://s/${n}`,
  pdfUrl: `https://s/${n}.pdf`,
  isOpen: false,
});
const overview = (invoices: unknown[]) => ({
  paymentMethods: [{ id: "pm_1", brand: "visa", last4: "4242", expMonth: 8, expYear: 2028, isDefault: true, copyIds: ["pm_1"] }],
  cardsUnavailable: false,
  invoices,
  creditMinor: 0,
  currency: "usd",
  interval: "monthly",
  hasOpenInvoice: false,
  billingName: null,
  billingAddress: null,
  taxIds: [],
  discount: null,
  upcoming: { amountMinor: 2248, recurringMinor: 2248, exTaxMinor: 2248, taxMinor: 0, discountMinor: 0, currency: "usd" },
});
/** A Pro bill of two organisations the viewer pays for. */
const bill = () => ({
  id: "sub-1",
  plan_key: "pro",
  status: "active",
  quantity_paid: 2,
  max_orgs: 5,
  has_live_subscription: true,
  accepts_orgs: true,
  ride_out_available: true,
  next_attach_on_paid_place: false,
  orgs: [1, 2].map((i) => ({ id: `org-${i}`, name: `Club ${i}`, slug: `club-${i}`, status: "active", owner_user_id: "u-1", owner_name: "Priya Nair", owners: [{ id: "u-1", name: "Priya Nair" }] })),
});

const has = (html: string, needle: string) => html.includes(needle);
const controls = (html: string): string[] => [...html.matchAll(/data-control="([^"]+)"/g)].map((m) => m[1]!);
/** The markup of one of the two column wrappers, from its opening tag to the next column (or the end). */
const column = (html: string, side: "left" | "right"): string => {
  const at = html.indexOf(`data-testid="billing-col-${side}"`);
  expect(at, `the ${side} column is on the page`).toBeGreaterThan(-1);
  const next = side === "left" ? html.indexOf('data-testid="billing-col-right"', at) : html.length;
  return html.slice(at, next);
};

/** What each viewer's control-set check looked at: anti-vacuity, a viewer that checked nothing fails (the last test). */
const checked: Record<string, number> = {};
function expectSet(viewer: string, html: string, present: string[], absent: string[]) {
  for (const needle of present) expect(has(html, needle), `${viewer}: has ${needle}`).toBe(true);
  for (const needle of absent) expect(has(html, needle), `${viewer}: has no ${needle}`).toBe(false);
  checked[viewer] = (checked[viewer] ?? 0) + present.length + absent.length;
}

beforeEach(() => {
  h.planKey = "pro";
  h.role = "owner";
  h.payerUserId = "u-1";
  h.viaPayer = false;
  h.overview = overview([1, 2, 3, 4, 5].map(invoice));
  h.pastInvoices = [];
  h.purchases = [];
  h.candidates = [];
  h.groups = [bill()];
});

describe("each viewer meets the controls their state has, and none it does not", () => {
  it("a payer of a Pro plan: the summary's one action, the card, the bill, the plan's controls and the pass purchases", async () => {
    h.purchases = [{ competitionId: "c-1" }];
    const html = await render();
    expectSet(
      "payer Pro",
      html,
      [
        'data-testid="billing-summary"',
        'href="#your-plan"', // the summary's one action: Change plan
        'id="your-plan"',
        'id="billing-group"',
        'id="payment-invoices"',
        'id="payment-methods"',
        'id="event-pass"',
        'data-control="interval"',
        'data-control="cancel"',
        'data-control="cards"',
        'data-control="billing-details"',
        'data-control="stripe-lockup"',
        'data-testid="group-panel"',
        "data-pass-purchases",
        'data-testid="invoices-all"',
        `>${t(dict, "billing.invoices")}<`,
      ],
      ['id="upgrade"', 'data-control="summary-upgrade"', t(dict, "billing.pastInvoices.title"), "data-pass-offer"],
    );
    expect(controls(html).filter((c) => c === "cancel"), "Cancel exists once").toHaveLength(1);
  });

  it("a Community owner: the Upgrade card and the lime button, and no card, bill or invoice section", async () => {
    h.planKey = "community";
    h.overview = null;
    h.groups = [];
    const html = await render();
    expectSet(
      "Community owner",
      html,
      ['data-testid="billing-summary"', 'id="your-plan"', 'id="upgrade"', 'data-control="summary-upgrade"', 'data-testid="pro-card"'],
      ['id="payment-methods"', 'id="payment-invoices"', 'id="event-pass"', 'data-control="cards"', 'data-control="cancel"', 'data-control="interval"', ">Your plan<"],
    );
  });

  it("a Community owner with a competition a pass could be bought for is offered it, in Event Pass (the positive pair of the covered guest below)", async () => {
    h.planKey = "community";
    h.overview = null;
    h.groups = [];
    h.candidates = [{ id: "c-1", name: "Summer League", slug: "summer-league" }];
    expectSet("Community owner (pass)", await render(), ['id="event-pass"', "data-pass-offer"], []);
  });

  it("a guest owner covered by another organisation's payer: no payer control, no offer; Your past invoices and the passes bought stay (R3, R7)", async () => {
    h.payerUserId = "u-other";
    h.overview = null;
    h.groups = [];
    h.pastInvoices = [invoice(1), invoice(2)];
    h.purchases = [{ competitionId: "c-9" }];
    h.candidates = [{ id: "c-1", name: "Summer League", slug: "summer-league" }];
    const html = await render();
    expectSet(
      "covered guest owner",
      html,
      [
        'data-testid="billing-summary"',
        'id="your-plan"',
        'id="payment-invoices"',
        t(dict, "billing.pastInvoices.title"),
        t(dict, "billing.pastInvoices.note"),
        'id="event-pass"',
        "data-pass-purchases",
      ],
      [
        'id="payment-methods"',
        'id="upgrade"',
        'id="billing-group"',
        "data-pass-offer",
        'data-testid="invoices-all"',
        'data-control="cards"',
        'data-control="billing-details"',
        'data-control="stripe-lockup"',
        'data-control="cancel"',
        'data-control="interval"',
        'data-control="resume"',
        'data-control="retry"',
        'data-control="downgrade"',
        'data-control="upgrade"',
        'data-control="summary-upgrade"',
        `>${t(dict, "billing.invoices")}<`,
      ],
    );
  });

  // m9 (final review): a plain member of a covered organisation read "You pay: Nothing". The page tells them the organisation is billed by someone
  // else, and still never names who (only a guest owner is told that).
  it("a plain member of a covered organisation is told it is billed by someone else, without the payer's name and without 'You pay'", async () => {
    h.payerUserId = "u-other";
    h.role = "member";
    h.overview = null;
    h.groups = [];
    const html = await render();
    expectSet("covered member", html, [t(dict, "billing.billedBy.unnamed")], ['data-testid="billing-summary-pay"', "Priya Nair", t(dict, "billing.billedBy.named", { payer: "Priya Nair" })]);
  });

  // The same member on a Community bill: nobody pays for a free plan, so the page must not say someone else does.
  it("a plain member of an organisation on a Community bill is told nobody pays, not that someone else does", async () => {
    h.planKey = "community";
    h.payerUserId = "u-other";
    h.role = "member";
    h.overview = null;
    h.groups = [];
    const html = await render();
    expectSet("community covered member", html, [t(dict, "billing.billedBy.community")], [t(dict, "billing.billedBy.unnamed"), t(dict, "billing.billedBy.note"), "Priya Nair"]);
    expect(t(dict, "billing.billedBy.community"), "premise: the key is not the paid sentence").not.toBe(t(dict, "billing.billedBy.unnamed"));
  });

  it("a payer who is not a member of the organisation keeps the page and loses the rail (showNav is false)", async () => {
    h.viaPayer = true;
    h.role = "viewer";
    const html = await render();
    expectSet("viaPayer non-member", html, ['data-show-nav="false"', 'id="payment-methods"', 'id="billing-group"', 'data-control="cancel"'], ['data-testid="settings-rail"']);
    h.viaPayer = false;
    h.role = "owner";
    expectSet("payer Pro (rail)", await render(), ['data-show-nav="true"'], []);
  });
});

describe("the layout: the sections sit in two columns from md, in one DOM whose order is the phone order", () => {
  it("the grid is two columns from md; plan then bill on the left, payment then pass on the right, and the markup order is that order", async () => {
    h.purchases = [{ competitionId: "c-1" }];
    const html = await render();
    const grid = html.match(/<div[^>]*data-testid="billing-columns"[^>]*>/)?.[0] ?? "";
    expect(grid, "the grid wrapper is on the page").not.toBe("");
    expect(grid).toContain("md:grid-cols-2");
    expect(grid, "a lone column takes the whole width").toContain("md:has-[&gt;[data-testid=billing-col-right]:empty]:grid-cols-1");
    expect(grid, "while the upgrade card is drawn the page is one column, so Event Pass sits under it").toContain("md:has-[#upgrade]:grid-cols-1");
    const left = column(html, "left");
    const right = column(html, "right");
    const order = (s: string, ids: string[]) => ids.map((id) => s.indexOf(`id="${id}"`));
    const l = order(left, ["your-plan", "billing-group"]);
    const r = order(right, ["payment-invoices", "payment-methods", "event-pass"]);
    expect(l.every((i) => i > -1) && r.every((i) => i > -1), "all four sections are drawn for this viewer").toBe(true);
    expect([...l].sort((a, b) => a - b), "left: Your plan then Who's on this bill").toEqual(l);
    expect([...r].sort((a, b) => a - b), "right: Payment and invoices (its card inside) then Event Pass").toEqual(r);
    // One DOM: the page's own source order is the phone order, so the four anchors appear plan, bill, payment, pass.
    const dom = ["your-plan", "billing-group", "payment-methods", "event-pass"].map((id) => html.indexOf(`id="${id}"`));
    expect(dom.every((i) => i > -1)).toBe(true);
    expect([...dom].sort((a, b) => a - b)).toEqual(dom);
    expect(html.indexOf('data-testid="billing-summary"'), "the summary is above the columns").toBeLessThan(html.indexOf('data-testid="billing-columns"'));
    checked.layout = (checked.layout ?? 0) + 3 + 2 + dom.length + 1;
  });

  it("the #billing-group anchor keeps a zero-height box while the panel draws nothing, so an address with that hash can scroll to it", async () => {
    h.panelEmpty = true;
    const html = await render();
    h.panelEmpty = false;
    const root = html.match(/<section id="billing-group"[^>]*class="([^"]*)"[^>]*>(.*?)<\/section>/s);
    expect(root, "the section root is on the page for a payer").not.toBeNull();
    expect(root![2], "and holds nothing at load").toBe("");
    const cls = root![1]!.split(/\s+/);
    expect(cls, "kept in layout at no height, its gap above cancelled").toEqual(expect.arrayContaining(["empty:h-0", "empty:-mt-6"]));
    expect(cls, "display: none would make the anchor unreachable").not.toContain("empty:hidden");
    checked.layout = (checked.layout ?? 0) + 3;
  });

  it("a covered viewer with no past invoice and no purchase has an empty right column that renders nothing (and hides)", async () => {
    h.payerUserId = "u-other";
    h.overview = null;
    h.groups = [];
    const html = await render();
    const right = html.match(/<div[^>]*data-testid="billing-col-right"[^>]*>(.*?)<\/div>/s);
    expect(right, "the right column wrapper is drawn").not.toBeNull();
    expect(right![1], "and holds nothing").toBe("");
    expect(right![0]).toContain("empty:hidden");
    checked.layout = (checked.layout ?? 0) + 3;
  });
});

afterAll(() => {
  // Anti-vacuity: every viewer asserted a control set, and a viewer with none counted is a viewer that was never looked at.
  for (const viewer of ["payer Pro", "payer Pro (rail)", "Community owner", "Community owner (pass)", "covered guest owner", "viaPayer non-member", "layout"]) {
    expect(checked[viewer] ?? 0, `${viewer}: checked something`).toBeGreaterThan(0);
  }
});
