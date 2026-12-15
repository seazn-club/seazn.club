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
  buttons: [] as { interval: string; label: string; ghost?: boolean }[],
  /** The summary card's own lime button (Task 7): its label never carries a price, so it is kept apart from the offer's two. */
  summaryButtons: [] as { interval: string; label: string; lime?: boolean }[],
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
  UpgradeButton: (p: { interval: string; label: string; ghost?: boolean; lime?: boolean }) => {
    (p.lime ? h.summaryButtons : h.buttons).push(p);
    return <button data-pro-button={p.interval}>{p.label}</button>;
  },
  DowngradeButton: stub(),
}));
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
const buttonLabel = (interval: "annual" | "monthly") => h.buttons.find((b) => b.interval === interval)?.label;
/** The Pro tile's price paragraph: the first `text-2xl` price after the Pro heading. */
const proTile = (html: string): string => {
  const at = html.indexOf('<p class="mb-1 font-semibold text-purple-700">Pro</p>');
  if (at < 0) throw new Error("the Pro tile is not on the page");
  return html.slice(at, html.indexOf("</ul>", at));
};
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
  it("OFF: today's tile and today's two buttons, with no chip, no strike and no after-trial line", async () => {
    const html = await render();
    expect(proTile(html)).toContain('<p class="text-2xl font-bold text-slate-800">$14.99<span class="text-base font-normal text-slate-500">/mo</span></p>');
    expect(buttonLabel("annual")).toBe("Start free trial — $10.75/mo billed yearly");
    expect(buttonLabel("monthly")).toBe("or $14.99 monthly");
    // The summary's own CTA is the lime button (Task 7), and it carries no price: the price lines live on the Pro tile.
    expect(h.summaryButtons.map((b) => b.label), "the summary's one action for Community").toEqual(["Start free trial"]);
    for (const probe of ['data-testid="discount-chip"', 'data-testid="price-was"', "<s ", "pro-sale-trial"]) {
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
  it("the tile shows the struck list price, the first-month price and the chip", async () => {
    proOn(50);
    const tile = proTile(await render());
    expect(textOf(tile, 'data-testid="price-was"')).toBe("$14.99");
    expect(textOf(tile, 'data-testid="price-now"')).toBe("$7.49");
    expect(textOf(tile, 'data-testid="discount-chip"')).toBe("50% off");
  });

  // "$7.49/mo" under the headline read as a recurring price, and it is the first payment only. On sale the headline drops its "/mo", and the
  // two lines directly under it say what is paid first, what follows, and that the discount lands after the trial.
  const HEADLINE = /<p class="text-2xl font-bold text-slate-800 \[&_s\]:text-slate-600">([\s\S]*?)<\/p>/;

  it("the headline carries no '/mo' on sale; the first-payment sentence and the after-trial line follow it directly, in that order", async () => {
    proOn(50);
    const tile = proTile(await render());
    const headline = HEADLINE.exec(tile);
    expect(headline, "premise: the sale headline is found").not.toBeNull();
    expect(headline![1]!.replace(/<[^>]*>/g, ""), "the struck price, the sale price and the chip, never a per-month suffix").not.toContain("/mo");
    const after = tile.slice(headline!.index + headline![0].length);
    expect(after.startsWith('<p data-pro-sale-line="true" class="mt-1 text-sm font-medium text-slate-700">$7.49 for your first month, then $14.99/mo</p>')).toBe(true);
    expect(after).toMatch(
      /^<p data-pro-sale-line="true"[^>]*>[^<]*<\/p><p data-testid="pro-sale-trial" class="text-xs text-slate-600">The discount applies to your first payment, after your trial\.<\/p>/,
    );
  });

  it("a returning group has no sale headline, so no sentence under it: the OFF headline keeps its '/mo' and the sentence is absent", async () => {
    proOn(50);
    h.group = { trial_used_at: "2026-11-02T10:00:00Z", stripe_subscription_id: "sub_old", status: "canceled" };
    const tile = proTile(await render());
    expect(tile).toContain('<p class="text-2xl font-bold text-slate-800">$14.99<span class="text-base font-normal text-slate-500">/mo</span></p>');
    expect(tile).not.toContain("data-pro-sale-line");
    expect(tile).not.toContain("pro-sale-trial");
  });

  it("the two buttons carry the first payment, then the full price (the sentences the owner asked for), and the trial wording stays", async () => {
    proOn(50);
    const html = await render();
    expect(buttonLabel("annual")).toBe("Start free trial — $64.49 for your first year, then $128.99/yr");
    expect(buttonLabel("monthly")).toBe("$7.49 for your first month, then $14.99/mo");
    // The card still offers the trial, and says the discount lands after it.
    expect(textOf(html, 'data-testid="pro-sale-trial"')).toBe("The discount applies to your first payment, after your trial.");
    expect(html).toContain(enUi["billing.trialCopy.available"]);
  });

  it("every currency x both intervals: the button sentences and the tile's was/now are the figures Stripe's rule gives", async () => {
    let checked = 0;
    for (const currency of ["usd", "eur", "gbp", "inr"] as const) {
      h.currency = currency;
      proOn(50);
      const html = await render();
      const tile = proTile(html);
      for (const [c, interval, sentence] of PRO_FIRST_PAYMENT_AT_50.filter(([c]) => c === currency)) {
        const label = buttonLabel(interval === "annual" ? "annual" : "monthly")!;
        expect(label.endsWith(sentence), `${c} ${interval}: ${label}`).toBe(true);
        checked++;
      }
      const [was, now] = PRO_WAS_NOW_AT_50[currency].monthly;
      expect(textOf(tile, 'data-testid="price-was"'), `${currency} tile was`).toBe(was);
      expect(textOf(tile, 'data-testid="price-now"'), `${currency} tile now`).toBe(now);
    }
    expect(checked).toBe(8);
  });

  it("every language: the chip and the sentences come from that language's dictionary (four distinct button labels)", async () => {
    const seen = new Set<string>();
    for (const lang of ["en", "es", "fr", "nl"]) {
      h.locale = lang;
      proOn(50);
      const html = await render();
      const d = UI[lang]!;
      const year = d["discount.proFirstYear"]!.replace("{first}", "$64.49").replace("{then}", "$128.99");
      const month = d["discount.proFirstMonth"]!.replace("{first}", "$7.49").replace("{then}", "$14.99");
      expect(buttonLabel("annual")!.endsWith(year), `${lang} annual: ${buttonLabel("annual")}`).toBe(true);
      expect(buttonLabel("monthly"), `${lang} monthly`).toBe(month);
      expect(textOf(proTile(html), 'data-testid="discount-chip"'), `${lang} chip`).toBe(d["discount.chip"]!.replace("{percent}", "50"));
      expect(textOf(html, 'data-testid="pro-sale-trial"'), `${lang} after trial`).toBe(d["discount.afterTrial"]);
      expect(html, `${lang}: no raw key`).not.toMatch(/discount\.[a-zA-Z]+/);
      seen.add(buttonLabel("monthly")!);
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
    expect(buttonLabel("monthly")).toBe("or $14.99 monthly");
  });

  // The sale's length (Task 3): staff set months, so the monthly tile and button say "your first 3 monthly payments", the yearly button still
  // says "your first year", and the trial line names both. The words come from the dictionary's templates over the figures the table above pins.
  it("a three-month sale: the tile and the monthly button name the count, the yearly button keeps its first year, the trial line names both", async () => {
    proOn(50, 3);
    const html = await render();
    expect(textOf(proTile(html), "data-pro-sale-line")).toBe("$7.49 for your first 3 monthly payments, then $14.99/mo");
    expect(buttonLabel("monthly")).toBe("$7.49 for your first 3 monthly payments, then $14.99/mo");
    expect(buttonLabel("annual")).toBe("Start free trial — $64.49 for your first year, then $128.99/yr");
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
      expect(buttonLabel("monthly"), `${lang} monthly`).toBe(month);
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
    expect(buttonLabel("monthly")).toBe("or $14.99 monthly");
  });

  it("the percent is the stored one: 5 and 90 draw their own first-month prices (1499: 5 percent pays 1424, 90 percent pays 150)", async () => {
    proOn(5);
    await render();
    expect(buttonLabel("monthly")).toBe("$14.24 for your first month, then $14.99/mo");
    proOn(90);
    await render();
    expect(buttonLabel("monthly")).toBe("$1.50 for your first month, then $14.99/mo");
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
