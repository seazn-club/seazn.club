// The billing page's Pro offer under the Pro discount switch (discount switch spec 2026-12-13, Task 4).
//
// The upgrade section ("Upgrade to Pro": the Pro tile and its two buttons) is what a Community payer sees. While the `pro` switch is ON it
// shows the sale to a billing group that has never had Pro and ONLY to that group: the very predicate the checkout carries the coupon on
// (lib/discount-eligibility.ts), applied to the group row this page already reads (`select s.*`). A group that trialled, or that holds or
// held a subscription, sees today's price, today's buttons and no chip, whatever the switch says.
//
// Driven for real through react-dom/server (vitest runs `environment: "node"`), with the harness of page-fee-unread.test.tsx: every module
// the page talks to is mocked EXCEPT the dictionary, the formatter and the discount modules. The Pro buttons are recorded (their label is
// the claim) and render as plain buttons. Every figure is a literal from `_pro-sale-literals.ts` (Stripe's measured rule applied to the
// seed's Pro prices by hand). Another sport: N/A, a plan price has no sport input.
//
// Plan-billing-redesign PR 6, Task 9: the Pro card is a sale pill and TWO price tiles (yearly, monthly), each with its own buy button. A tile
// carries its price (on sale: the first-payment sentence); the buttons read "Start free trial" / "Go Pro", so what the buyer is told they
// pay is asserted on the TILE (`tileLine`), and the buttons are asserted as the labels the checkout is opened with.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PRO_FIRST_PAYMENT_AT_50, PRO_WAS_NOW_AT_50 } from "@/lib/__tests__/_pro-sale-literals";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";

type Group = { trial_used_at: string | null; stripe_subscription_id: string | null; status?: string };

const h = vi.hoisted(() => ({
  currency: "usd" as "usd" | "eur" | "gbp" | "inr",
  locale: "en",
  planKey: "community",
  /** The billing group's row as `select s.*` returns it: the two columns the rule reads, plus the status the page shows. */
  group: { trial_used_at: null, stripe_subscription_id: null, status: "active" } as {
    trial_used_at: string | null;
    stripe_subscription_id: string | null;
    status?: string;
  },
  discounts: { stream_credit_packs: null, pro: null, event_pass: null } as Record<
    "stream_credit_packs" | "pro" | "event_pass",
    { percent: number; couponId: string; months?: number } | null
  >,
  discountsFail: false,
  /** Every Pro checkout button the page rendered in the upgrade section: what it says is the claim. */
  buttons: [] as { interval: string; label: string; ariaLabel?: string; ghost?: boolean; lime?: boolean }[],
  /** The summary card's own lime button (Task 7): its label never carries a price, so it is kept apart from the offer's two. */
  summaryButtons: [] as { interval: string; label: string; ariaLabel?: string; lime?: boolean }[],
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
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
          status: h.group.status ?? "active",
          trial_used_at: h.group.trial_used_at,
          trial_end: null,
          cancel_at_period_end: false,
          stripe_subscription_id: h.group.stripe_subscription_id,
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
vi.mock("@/lib/pricing-matrix-server", () => ({ loadPricingMatrix: async () => ({}) }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => h.locale }));
vi.mock("@/server/usecases/operator-allocation", () => ({ allocationConsole: async () => null }));
vi.mock("@/server/usecases/registrations", () => ({ planFeeBps: async (plan: string) => (plan === "pro" ? 300 : 500) }));
// The READ of the sale switches, at the seam the page imports it from (the real read and its strict decode are lib/__tests__/discount-settings.test.ts's).
vi.mock("@/lib/discount-read", () => ({
  activeDiscounts: async () => {
    if (h.discountsFail) throw new Error("the database is down");
    return h.discounts;
  },
}));

const { stub } = vi.hoisted(() => ({ stub: () => () => null }));
vi.mock("@/components/billing-banner", () => ({ BillingBanner: stub() }));
vi.mock("@/components/billing-actions", () => ({
  UpgradeButton: (p: { interval: string; label: string; ariaLabel?: string; ghost?: boolean; lime?: boolean }) => {
    (p.lime ? h.summaryButtons : h.buttons).push(p);
    return <button data-pro-button={p.interval} aria-label={p.ariaLabel}>{p.label}</button>;
  },
  DowngradeButton: stub(),
}));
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
vi.mock("@/components/billing-group-panel", () => ({ BillingGroupPanel: stub() }));

import BillingPage from "../page";

const UI: Record<string, Record<string, string>> = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as Record<string, Record<string, string>>;

const render = async (): Promise<string> => {
  h.buttons.length = 0;
  h.summaryButtons.length = 0;
  const tree = await BillingPage({ params: Promise.resolve({ orgSlug: "riverside" }), searchParams: Promise.resolve({}) });
  return renderToStaticMarkup(tree)
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&#39;/g, "'");
};
const proOn = (percent = 50, months = 1) => {
  h.discounts = { stream_credit_packs: null, pro: { percent, couponId: "co_pro", months }, event_pass: null };
};
const proOff = () => {
  h.discounts = { stream_credit_packs: null, pro: null, event_pass: null };
};
const NEVER: Group = { trial_used_at: null, stripe_subscription_id: null };
/** The Pro card: from its test id to the end of the upgrade section. */
const proTile = (html: string): string => {
  const at = html.indexOf('data-testid="pro-card"');
  if (at < 0) throw new Error("the Pro card is not on the page");
  return html.slice(at, html.indexOf("</section>", at));
};
/** What a Pro tile tells the buyer it costs: its price paragraph, tags stripped (the sale's first-payment sentence, or the list price with its suffix). */
const tileLine = (html: string, interval: "annual" | "monthly"): string => textOf(html, `data-testid="pro-tile-${interval}-price"`);
const textOf = (html: string, attr: string): string => {
  const m = new RegExp(`<(\\w+)[^>]*${attr}[^>]*>([\\s\\S]*?)</\\1>`).exec(html);
  if (!m) throw new Error(`nothing carries ${attr}`);
  return m[2]!.replace(/<[^>]*>/g, "");
};

beforeEach(() => {
  h.currency = "usd";
  h.locale = "en";
  h.planKey = "community";
  h.group = { ...NEVER, status: "active" };
  proOff();
  h.discountsFail = false;
});
afterEach(() => {
  h.buttons.length = 0;
  h.summaryButtons.length = 0;
});

describe("the billing page's Pro offer: the switch off, and the shapes that never see a sale", () => {
  it("OFF: two list-price tiles, each priced per period, and plain buy buttons; no chip, no strike and no after-trial line", async () => {
    const html = await render();
    expect(tileLine(html, "annual")).toBe("$128.99/yr");
    expect(tileLine(html, "monthly")).toBe("$14.99/mo");
    // The yearly tile keeps its monthly equivalent and the saving.
    expect(proTile(html)).toContain(`$10.75${enUi["billing.perMoBilledYearly"]}`);
    expect(proTile(html)).toContain(enUi["billing.annualSaves"]);
    expect(h.buttons.map((b) => [b.interval, b.label, b.ariaLabel, !!b.lime]), "one buy button per tile, purple (only the summary's is lime), named by its tile").toEqual([
      ["annual", "Start free trial", "Start free trial, yearly", false],
      ["monthly", "Start free trial", "Start free trial, monthly", false],
    ]);
    // The summary's own CTA is the lime button (Task 7).
    expect(h.summaryButtons.map((b) => b.label), "the summary's one action for Community").toEqual(["Start free trial"]);
    for (const probe of ['data-testid="discount-chip"', 'data-testid="price-was"', "<s ", "pro-sale-trial", "data-pro-sale-line"]) {
      expect(html, probe).not.toContain(probe);
    }
  });

  // A group that has had Pro sees today's price WHATEVER the switch says: each shape is compared with the same group while the switch is
  // OFF, so the page is exactly the page it was. A predicate reading one field only would pass the other shape's cells.
  const RETURNING: [string, Group][] = [
    ["trialled and never subscribed", { trial_used_at: "2026-11-02T10:00:00Z", stripe_subscription_id: null }],
    ["the lapsed customer: a canceled subscription, trial_used_at null", { trial_used_at: null, stripe_subscription_id: "sub_old", status: "canceled" }],
    ["trialled, subscribed, canceled", { trial_used_at: "2026-11-02T10:00:00Z", stripe_subscription_id: "sub_old", status: "canceled" }],
  ];
  it("a group that has had Pro sees today's page with the sale ON: every returning shape, the same markup as with the switch off", async () => {
    let checked = 0;
    for (const [name, group] of RETURNING) {
      h.group = group;
      proOff();
      const off = await render();
      const offButtons = h.buttons.map((b) => b.label);
      proOn(50);
      const on = await render();
      expect(on, name).toBe(off);
      expect(h.buttons.map((b) => b.label), `${name}: the buttons say what they said`).toEqual(offButtons);
      expect(on, `${name}: no chip`).not.toContain('data-testid="discount-chip"');
      expect(offButtons.length, `${name}: the Pro buttons were rendered`).toBe(2);
      checked++;
    }
    expect(checked).toBe(RETURNING.length);
    expect(checked).toBe(3);
  });

  it("a Pro group has no upgrade section, so no sale is drawn anywhere (the sale belongs to the offer)", async () => {
    h.planKey = "pro";
    proOn(50);
    const html = await render();
    expect(html).not.toContain('id="upgrade"');
    expect(html).not.toContain('data-testid="discount-chip"');
  });
});

describe("the billing page's Pro offer: a group that has never had Pro, sale ON", () => {
  it("the card says the sale once (the chip and who it is for), and each tile says its first payment and the return to the list price", async () => {
    proOn(50);
    const html = await render();
    const card = proTile(html);
    expect(textOf(card, 'data-testid="discount-chip"')).toBe("50% off");
    expect(card).toContain(enUi["discount.newSubscribers"]);
    expect(tileLine(html, "monthly")).toBe("$7.49 for your first month, then $14.99/mo");
    expect(tileLine(html, "annual")).toBe("$64.49 for your first year, then $128.99/yr");
  });

  // "$7.49/mo" read as a recurring price, and it is the first payment only. On sale a tile carries the sentence that says what is paid first
  // and what follows, and the card's after-trial line says when the discount lands.
  it("on sale both tiles carry a sale line, and the after-trial line follows the tiles", async () => {
    proOn(50);
    const html = await render();
    const card = proTile(html);
    expect(card.match(/data-pro-sale-line/g)?.length, "one sale line per tile").toBe(2);
    expect(card.indexOf("data-pro-sale-line")).toBeLessThan(card.indexOf("pro-sale-trial"));
    expect(textOf(card, 'data-testid="pro-sale-trial"')).toBe("The discount applies to your first payment, after your trial.");
  });

  // The summary's CTA and the two tiles all say "Start free trial" (or "Go Pro"): a screen reader listing buttons must hear three different ones.
  // The tiles say which interval they buy in their accessible name, and the name still STARTS with the visible text (WCAG 2.5.3, label in name).
  it("the three buy buttons have three distinct accessible names in every language, trial or returning, each tile's still opening with its visible text", async () => {
    let checked = 0;
    for (const lang of ["en", "es", "fr", "nl"]) {
      for (const returning of [false, true]) {
        h.locale = lang;
        h.group = returning ? { trial_used_at: "2026-11-02T10:00:00Z", stripe_subscription_id: "sub_old", status: "canceled" } : { ...NEVER, status: "active" };
        await render();
        const all = [...h.summaryButtons, ...h.buttons];
        const names = all.map((b) => b.ariaLabel ?? b.label);
        expect(all.length, `${lang} ${returning ? "returning" : "trial"}: summary CTA plus two tiles`).toBe(3);
        expect(new Set(names).size, `${lang} ${returning ? "returning" : "trial"}: ${names.join(" | ")}`).toBe(3);
        for (const tile of h.buttons) expect(tile.ariaLabel!.startsWith(tile.label), `${lang}: "${tile.ariaLabel}" opens with "${tile.label}"`).toBe(true);
        const d = UI[lang]!;
        expect(h.buttons.map((b) => b.ariaLabel), `${lang}: from the dictionary`).toEqual(
          returning ? [d["billing.cta.goProYearly"], d["billing.cta.goProMonthly"]] : [d["billing.cta.startTrialYearly"], d["billing.cta.startTrialMonthly"]],
        );
        checked++;
      }
    }
    expect(checked, "four languages x trial and returning").toBe(8);
  });

  it("a returning group has no sale: its tiles keep the list prices with their suffixes, and carry no sale line", async () => {
    proOn(50);
    h.group = { trial_used_at: "2026-11-02T10:00:00Z", stripe_subscription_id: "sub_old", status: "canceled" };
    const html = await render();
    expect(tileLine(html, "monthly")).toBe("$14.99/mo");
    expect(tileLine(html, "annual")).toBe("$128.99/yr");
    expect(proTile(html)).not.toContain("data-pro-sale-line");
    expect(proTile(html)).not.toContain("pro-sale-trial");
  });

  it("the tiles carry the first payment, then the full price (the sentences the owner asked for), the buttons keep the trial wording, and the trial copy stays", async () => {
    proOn(50);
    const html = await render();
    expect(tileLine(html, "annual")).toBe("$64.49 for your first year, then $128.99/yr");
    expect(tileLine(html, "monthly")).toBe("$7.49 for your first month, then $14.99/mo");
    expect(h.buttons.map((b) => b.label)).toEqual(["Start free trial", "Start free trial"]);
    // The card still offers the trial, and says the discount lands after it.
    expect(textOf(html, 'data-testid="pro-sale-trial"')).toBe("The discount applies to your first payment, after your trial.");
    expect(html).toContain(enUi["billing.trialCopy.available"]);
  });

  it("every currency x both intervals: the tiles' sentences and the monthly was/now are the figures Stripe's rule gives", async () => {
    let checked = 0;
    for (const currency of ["usd", "eur", "gbp", "inr"] as const) {
      h.currency = currency;
      proOn(50);
      const html = await render();
      for (const [c, interval, sentence] of PRO_FIRST_PAYMENT_AT_50.filter(([c]) => c === currency)) {
        const line = tileLine(html, interval === "annual" ? "annual" : "monthly");
        expect(line, `${c} ${interval}: ${line}`).toBe(sentence);
        checked++;
      }
      // The monthly tile's figures are the literal authority's: the sale price leads, the list price follows.
      const [was, now] = PRO_WAS_NOW_AT_50[currency].monthly;
      const monthly = tileLine(html, "monthly");
      expect(monthly.startsWith(now), `${currency} tile now: ${monthly}`).toBe(true);
      expect(monthly.includes(was), `${currency} tile was: ${monthly}`).toBe(true);
    }
    expect(checked).toBe(8);
  });

  it("every language: the chip and the sentences come from that language's dictionary (four distinct tile sentences)", async () => {
    const seen = new Set<string>();
    for (const lang of ["en", "es", "fr", "nl"]) {
      h.locale = lang;
      proOn(50);
      const html = await render();
      const d = UI[lang]!;
      const year = d["discount.proFirstYear"]!.replace("{first}", "$64.49").replace("{then}", "$128.99");
      const month = d["discount.proFirstMonth"]!.replace("{first}", "$7.49").replace("{then}", "$14.99");
      expect(tileLine(html, "annual"), `${lang} annual`).toBe(year);
      expect(tileLine(html, "monthly"), `${lang} monthly`).toBe(month);
      expect(textOf(proTile(html), 'data-testid="discount-chip"'), `${lang} chip`).toBe(d["discount.chip"]!.replace("{percent}", "50"));
      expect(textOf(html, 'data-testid="pro-sale-trial"'), `${lang} after trial`).toBe(d["discount.afterTrial"]);
      expect(html, `${lang}: no raw key`).not.toMatch(/discount\.[a-zA-Z]+/);
      seen.add(tileLine(html, "monthly"));
    }
    expect(seen.size, "four languages, four sentences").toBe(4);
  });

  it("the sequence: on, then off, is exactly the OFF page; a failed read is the list price with the page standing", async () => {
    const before = await render();
    proOn(50);
    const during = await render();
    proOff();
    expect(await render()).toBe(before);
    expect(during).not.toBe(before);
    proOn(50);
    h.discountsFail = true;
    const failed = await render();
    expect(failed).toBe(before);
    expect(tileLine(failed, "monthly")).toBe("$14.99/mo");
  });

  // The sale's length (Task 3): staff set months, so the monthly tile says "your first 3 monthly payments", the yearly tile still says
  // "your first year", and the trial line names both. The words come from the dictionary's templates over the figures the table above pins.
  it("a three-month sale: the monthly tile names the count, the yearly tile keeps its first year, the trial line names both", async () => {
    proOn(50, 3);
    const html = await render();
    expect(tileLine(html, "monthly")).toBe("$7.49 for your first 3 monthly payments, then $14.99/mo");
    expect(tileLine(html, "annual")).toBe("$64.49 for your first year, then $128.99/yr");
    expect(textOf(html, 'data-testid="pro-sale-trial"')).toBe(
      "The discount applies after your trial: to your first year if you pay yearly, or to your first 3 monthly payments.",
    );
  });

  it("a three-month sale reads in every language from that language's dictionary (the count is in each sentence)", async () => {
    let checked = 0;
    for (const lang of ["en", "es", "fr", "nl"]) {
      h.locale = lang;
      proOn(50, 3);
      const html = await render();
      const d = UI[lang]!;
      const month = d["discount.proFirstMonths"]!.replace("{first}", "$7.49").replace("{n}", "3").replace("{then}", "$14.99");
      expect(tileLine(html, "monthly"), `${lang} monthly`).toBe(month);
      expect(textOf(html, 'data-testid="pro-sale-trial"'), `${lang} after trial`).toBe(d["discount.afterTrialMonths"]!.replace("{n}", "3"));
      expect(html, `${lang}: no raw key`).not.toMatch(/discount\.[a-zA-Z]+/);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("another product's switch (the pass, the packs) does not put Pro on sale", async () => {
    h.discounts = {
      stream_credit_packs: { percent: 50, couponId: "co_packs" },
      pro: null,
      event_pass: { percent: 50, couponId: "co_pass" },
    };
    const html = await render();
    expect(proTile(html)).not.toContain('data-testid="discount-chip"');
    expect(tileLine(html, "monthly")).toBe("$14.99/mo");
  });

  it("the percent is the stored one: 5 and 90 draw their own first-month prices (1499: 5 percent pays 1424, 90 percent pays 150)", async () => {
    proOn(5);
    expect(tileLine(await render(), "monthly")).toBe("$14.24 for your first month, then $14.99/mo");
    proOn(90);
    expect(tileLine(await render(), "monthly")).toBe("$1.50 for your first month, then $14.99/mo");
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
