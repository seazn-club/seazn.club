// The billing page's Event Pass offer under the Event Pass sale (discount switch spec 2026-12-13, Task 3c).
//
// "Event Pass" on the billing page is `<BillingPassOffer>`: a card under the usage meter that names the pass's "from" price twice (the note and
// the per-competition link). The price crosses to it as a finished string, so the page decides what it says: while the `event_pass` switch is on
// the pass checkout charges the sale, so the string is the buyer's price with the dictionary's "N% off" (a string slot cannot hold the
// struck-through component). Driven for real through react-dom/server with the harness of page-pro-sale.test.tsx: every module the page talks to is
// mocked EXCEPT the dictionary, the formatter, the discount modules and the offer itself, whose rendered text is the claim. Every figure is a
// literal from `_pass-sale-literals.ts`. Another sport: N/A, a pass price has no sport input.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PASS_FLOOR_SALE, PASS_FLOOR_SALE_AT_50 } from "@/lib/__tests__/_pass-sale-literals";
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";

const h = vi.hoisted(() => ({
  currency: "usd" as "usd" | "eur" | "gbp" | "inr",
  locale: "en",
  planKey: "community",
  /** The viewer's role in the organisation: the pass is bought by its owner, whoever pays for the group. */
  role: "owner" as string,
  /** The competitions the page's candidate query returns (the ones a pass would do something for). */
  candidates: [{ id: "c-1", name: "Summer League", slug: "summer-league" }] as { id: string; name: string; slug: string }[],
  discounts: { stream_credit_packs: null, pro: null, event_pass: null } as Record<
    "stream_credit_packs" | "pro" | "event_pass",
    { percent: number; couponId: string; months?: number } | null
  >,
  discountsFail: false,
  /** How many times the page asked for the sale setting: the offer's own read is the only one it makes while the Pro tile is not drawn. */
  reads: 0,
  /** Who pays for the group: the viewer (`u-1`), or another organisation's payer, which makes the viewer a covered guest owner. */
  payerId: "u-1",
  /** The plan table the page reads (`loadPricingMatrix`): empty unless a test gives the pass an advantage. */
  matrix: {} as Record<string, Record<string, { bool_value: boolean | null; int_value: number | null }>>,
  /** The organisation's own pass purchases (local rows). */
  purchases: [] as { competitionId: string }[],
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/lib/db", () => ({
  sql: (strings: TemplateStringsArray) => {
    const q = strings.join("?");
    if (q.includes("s.owner_user_id")) return Promise.resolve([{ owner_user_id: h.payerId, payer_name: "Pat" }]);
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
    if (q.includes("from competitions c")) return Promise.resolve(h.candidates);
    if (q.includes("org_members")) return Promise.resolve([{ members: 1 }]);
    return Promise.resolve([]);
  },
}));
vi.mock("@/lib/billing", () => ({
  reconcileCheckout: async () => undefined,
  hasLiveSubscription: () => false,
}));
vi.mock("@/server/page-auth", () => ({
  requireBillingPage: async () => ({ org: { id: "org-1", slug: "riverside", role: h.role }, user: { id: "u-1" }, viaPayer: false }),
}));
vi.mock("@/server/usecases/billing-manage", () => ({
  getBillingOverview: async () => null,
  getFormerPayerInvoices: async () => [],
  getPassPurchases: async () => h.purchases,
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
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => h.currency }));
vi.mock("@/lib/pricing-matrix-server", () => ({ loadPricingMatrix: async () => h.matrix }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => h.locale }));
vi.mock("@/server/usecases/operator-allocation", () => ({ allocationConsole: async () => null }));
vi.mock("@/server/usecases/registrations", () => ({ planFeeBps: async (plan: string) => (plan === "pro" ? 300 : 500) }));
// The READ of the sale switches, at the seam the page imports it from (the real read and its strict decode are lib/__tests__/discount-settings.test.ts's).
vi.mock("@/lib/discount-read", () => ({
  activeDiscounts: async () => {
    h.reads++;
    if (h.discountsFail) throw new Error("the database is down");
    return h.discounts;
  },
}));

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
// The purchases list is drawn by its own suite; here it only has to say whether the section handed it any rows.
vi.mock("@/components/billing-pass-purchases", () => ({
  BillingPassPurchases: ({ rows }: { rows: unknown[] }) => (rows.length > 0 ? <section data-pass-purchases /> : null),
}));
vi.mock("@/components/billing-invoice-list", () => ({ InvoiceList: stub() }));
vi.mock("@/components/analytics-track-mount", () => ({ TrackOnMount: stub() }));
vi.mock("@/components/powered-by-stripe", () => ({ PoweredByStripe: stub() }));
vi.mock("@/components/ui/tip", () => ({ Tip: stub() }));
vi.mock("@/components/ui/console-link", () => ({ default: ({ children, href }: { children?: unknown; href?: string }) => <a href={href}>{children as never}</a> }));
vi.mock("@/components/operator-console", () => ({ OperatorConsole: stub() }));
vi.mock("@/components/incoming-transfer-offers", () => ({ IncomingTransferOffers: stub() }));
vi.mock("../../_components/settings-nav", () => ({
  SettingsShell: ({ children }: { children?: unknown }) => <main>{children as never}</main>,
  navContext: async () => null,
}));
vi.mock("@/components/billing-group-panel", () => ({ BillingGroupPanel: stub() }));

import BillingPage from "../page";

const UI = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as unknown as Record<string, Dict>;

const render = async (): Promise<string> => {
  const tree = await BillingPage({ params: Promise.resolve({ orgSlug: "riverside" }), searchParams: Promise.resolve({}) });
  return renderToStaticMarkup(tree).replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/<!-- -->/g, "");
};
const passOn = (percent = 50) => {
  h.discounts = { stream_credit_packs: null, pro: null, event_pass: { percent, couponId: "co_pass" } };
};
const passOff = () => {
  h.discounts = { stream_credit_packs: null, pro: null, event_pass: null };
};
/** The offer card the page drew, or null when it drew none. */
const offerOf = (html: string): string | null => {
  const at = html.indexOf("<section data-pass-offer");
  return at < 0 ? null : html.slice(at, html.indexOf("</section>", at));
};
/** The sentence and the per-competition link the offer prints, as a person reads them. */
const noteOf = (offer: string) => /<p class="mt-1[^"]*">([^<]*)<\/p>/.exec(offer)![1]!;
const linkOf = (offer: string) => /<a href="[^"]*upgrade[^"]*"[^>]*>([^<]*)<\/a>/.exec(offer)![1]!.replace(/\s*→$/, "");
const WINDOW = (lang: string) => ({ en: "30 days", es: "30 días", fr: "30 jours", nl: "30 dagen" })[lang]!;

beforeEach(() => {
  h.currency = "usd";
  h.locale = "en";
  h.planKey = "community";
  h.role = "owner";
  h.candidates = [{ id: "c-1", name: "Summer League", slug: "summer-league" }];
  passOff();
  h.discountsFail = false;
  h.reads = 0;
  h.payerId = "u-1";
  h.matrix = {};
  h.purchases = [];
});

describe("the billing page's Event Pass offer under the Event Pass sale", () => {
  it("OFF: today's offer, from the list price in the note and in the link, with no chip words", async () => {
    const offer = offerOf(await render())!;
    expect(offer, "premise: the offer is drawn").toContain("data-pass-offer");
    expect(linkOf(offer)).toBe(t(UI.en!, "billing.pitch.cta", { price: "$29.99" }));
    expect(noteOf(offer)).toContain("From $29.99 once");
    expect(offer).not.toContain("% off");
  });

  it("ON at 50 percent: the note and the link both quote the buyer's price with the chip words, never the list price", async () => {
    passOn(50);
    const offer = offerOf(await render())!;
    expect(linkOf(offer)).toBe(t(UI.en!, "billing.pitch.cta", { price: "$14.99 (50% off)" }));
    expect(noteOf(offer)).toContain("From $14.99 (50% off) once");
    expect(offer, "the list price is gone from the offer").not.toContain("$29.99");
  });

  it("the percent is the stored one (5, 33, 50 and 90 each print their own price)", async () => {
    let checked = 0;
    for (const row of PASS_FLOOR_SALE.filter((r) => r.currency === "usd")) {
      passOn(row.percent);
      const offer = offerOf(await render())!;
      expect(linkOf(offer), `${row.percent}%: ${row.why}`).toBe(t(UI.en!, "billing.pitch.cta", { price: `${row.pay} (${row.percent}% off)` }));
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("every currency prices the sale from that currency's own list price", async () => {
    passOn(50);
    let checked = 0;
    for (const currency of ["usd", "eur", "gbp", "inr"] as const) {
      h.currency = currency;
      const row = PASS_FLOOR_SALE_AT_50[currency];
      expect(linkOf(offerOf(await render())!), `${currency}: ${row.why}`).toBe(t(UI.en!, "billing.pitch.cta", { price: `${row.pay} (50% off)` }));
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("every language says the chip in its own words, in the note and the link (four distinct links)", async () => {
    passOn(50);
    // A Community plan that is capped: the note keeps its "stops counting against your limit" clause (a Pro viewer's does not, below).
    h.matrix = { "competitions.max_active": { community: { bool_value: null, int_value: 3 } } };
    const seen = new Set<string>();
    for (const lang of ["en", "es", "fr", "nl"] as const) {
      h.locale = lang;
      const dict = UI[lang]!;
      const price = `$14.99 (${t(dict, "discount.chip", { percent: 50 })})`;
      const offer = offerOf(await render())!;
      expect(linkOf(offer), lang).toBe(t(dict, "billing.pitch.cta", { price }));
      expect(noteOf(offer), lang).toBe(t(dict, "billing.passOffer.note", { price, window: WINDOW(lang) }));
      seen.add(linkOf(offer));
    }
    expect(seen.size).toBe(4);
  });

  it("the sale is the Event Pass's own: a sale on Pro or on the Seazn packs leaves the offer at the list price", async () => {
    h.discounts = { stream_credit_packs: { percent: 30, couponId: "co_p" }, pro: { percent: 30, couponId: "co_x", months: 1 }, event_pass: null };
    const offer = offerOf(await render())!;
    expect(linkOf(offer)).toBe(t(UI.en!, "billing.pitch.cta", { price: "$29.99" }));
    expect(offer).not.toContain("% off");
  });

  it("a setting that cannot be read is 'no sale': the page still renders and the offer is the list price", async () => {
    passOn(50);
    h.discountsFail = true;
    const offer = offerOf(await render())!;
    expect(linkOf(offer)).toBe(t(UI.en!, "billing.pitch.cta", { price: "$29.99" }));
  });

  it("no offer, no pass read: a paid plan, a viewer who is not the owner, and an organisation with no competition to pass draw none, and the pass sale is not read for them", async () => {
    passOn(50);
    h.planKey = "pro";
    expect(offerOf(await render()), "a paid plan").toBeNull();
    h.planKey = "community";
    h.role = "admin";
    expect(offerOf(await render()), "not the owner").toBeNull();
    h.role = "owner";
    h.candidates = [];
    expect(offerOf(await render()), "no competition to pass").toBeNull();
    // The Pro tile's own read is the only one a community payer page makes; with the pass offer absent it must be the SAME count as with the
    // offer on (one read for the Pro tile), so the offer adds exactly one read of its own and an absent offer adds none.
    h.reads = 0;
    await render();
    const withoutOffer = h.reads;
    h.candidates = [{ id: "c-1", name: "Summer League", slug: "summer-league" }];
    h.reads = 0;
    expect(offerOf(await render())).not.toBeNull();
    expect(h.reads, "the offer reads the sale once").toBe(withoutOffer + 1);
  });

  it("the sequence: on, off again, on again: the offer follows the setting each render", async () => {
    passOn(50);
    expect(linkOf(offerOf(await render())!)).toContain("(50% off)");
    passOff();
    expect(linkOf(offerOf(await render())!)).not.toContain("% off");
    passOn(50);
    expect(linkOf(offerOf(await render())!)).toContain("(50% off)");
  });
});

// The mocked `@/lib/entitlements` carries the REAL `isPaidPlan` (final review m7). The mock used to say `k !== "community"`, which reads an unknown
// plan key as paid where the code reads it as Community (`knownPlanKey(k) === "pro"`, lib/plan-keys.ts), so this page's paid / not-paid branch was
// being driven by a rule the product does not have. The shapes below are the ones it has to tell apart: the paid plan, Community, and a key no plan
// carries (a retired or stray `plans` row).
describe("the entitlements mock's isPaidPlan is the product's own", () => {
  it("pro is paid; community and a key that names no plan are not (checked = 3 keys)", async () => {
    const { isPaidPlan } = await import("@/lib/entitlements");
    const verdicts = (["pro", "community", "no_such_plan"] as const).map((k) => [k, isPaidPlan(k)] as const);
    expect(verdicts).toEqual([
      ["pro", true],
      ["community", false],
      ["no_such_plan", false],
    ]);
  });
});

// The section's two viewers and the owner who is covered (PR 6 Task 11), driven through the real page and the real section. The plan table is a
// fixture where the pass beats Pro on every axis the pitch names; every number the markup prints is the fixture's.
describe("the billing page's Event Pass section (Task 11)", () => {
  const cell = (int: number | null) => ({ bool_value: null, int_value: int });
  const flag = (b: boolean) => ({ bool_value: b, int_value: null });
  const PASS_BEATS_PRO = {
    "divisions.per_competition.max": { event_pass: cell(18), pro: cell(11), community: cell(2) },
    "entrants.per_division.max": { event_pass: cell(160), pro: cell(70), community: cell(16) },
    "streaming.courts_at_once.max": { event_pass: cell(9), pro: cell(5), community: cell(1) },
    "streaming.own_channel_free": { event_pass: flag(true), pro: flag(false), community: flag(false) },
    "registration.fee_bps": { event_pass: cell(225), pro: cell(300), community: cell(500) },
    "streaming.credits.monthly": { event_pass: cell(12), pro: cell(100), community: cell(3) },
    // Community is capped; Pro is not (NULL): a pass lifts a competition out of a count only Community has.
    "competitions.max_active": { community: cell(3), pro: cell(null) },
  };
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  it("a Community owner is shown the ticket, with the pass's own figures and no pitch sentence", async () => {
    h.matrix = PASS_BEATS_PRO;
    const html = await render();
    expect(html).toContain('<section id="event-pass"');
    expect(html).toContain('data-pass-lead="ticket"');
    expect(text(html)).toContain("18 divisions × 160 teams or players");
    expect(text(html)).toContain("+12 Seazn credits, one-time");
    expect(html).not.toContain('data-pass-lead="pitch"');
    // Community's cell is a number, so the note keeps the clause about the active-competition limit.
    expect(text(html)).toContain(t(UI.en!, "billing.passOffer.note", { price: "$29.99", window: WINDOW("en") }));
  });

  it("a Pro owner is pitched the axes where the pass beats Pro, derived from the table, with the sale price on the button", async () => {
    h.matrix = PASS_BEATS_PRO;
    h.planKey = "pro";
    passOn(50);
    const html = await render();
    expect(text(html)).toContain(
      "Bigger event coming up? Add a pass to one competition: 18 divisions × 160 teams or players, 9 courts streaming at once, unlimited streams to your own channel (YouTube) and a 2.25% registration fee.",
    );
    expect(html).not.toContain('data-pass-lead="ticket"');
    expect(text(html)).toContain("Add a pass · $14.99 (50% off)");
    // Pro's cell is NULL (no limit): the note says the price and the window and does not promise to lift a limit Pro does not have.
    const slots = { price: "$14.99 (50% off)", window: WINDOW("en") };
    expect(text(html)).toContain(t(UI.en!, "billing.passOffer.noteUncapped", slots));
    expect(text(html)).not.toContain(t(UI.en!, "billing.passOffer.note", slots));
  });

  it("a covered owner keeps the past purchases, read-only, and is offered no pass", async () => {
    h.matrix = PASS_BEATS_PRO;
    h.payerId = "u-someone-else";
    h.purchases = [{ competitionId: "c-9" }];
    const html = await render();
    expect(html).toContain('<section id="event-pass"');
    expect(html).toContain("data-pass-purchases");
    expect(html).not.toContain("data-pass-offer");
  });
});
