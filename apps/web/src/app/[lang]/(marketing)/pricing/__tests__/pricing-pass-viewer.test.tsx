// /pricing's Event Pass ticket for each READER (plan-billing-redesign PR 6 Task 12; owner ruling B, 2026-12-14; controller ruling R5).
//
// The ticket used to tell a signed-in Pro reader that a pass "would sit dormant". That is false: a pass overlays any plan and takes the better
// value per axis (lib/entitlements.ts). A paid reader now gets the PITCH instead (the same sentence Plan & Billing prints, built by
// `lib/billing-pass-pitch.ts` from the plan table, never a second copy), and a button "Add a pass · {price}" that takes them to their own Plan &
// Billing pass section (the section that quotes the pitch and picks the competition the pass is bought for; `/dashboard` does neither). Only the reader Plan & Billing would
// offer a pass to (`canBuyPass`: the org's owner, who pays its bill) sees either. A Community reader keeps "Pick a competition"; a signed-out one
// keeps the signup link.
//
// Rendered through react-dom/server (vitest runs `environment: "node"`), with the viewer behind `@/lib/auth` and `orgPlanKey` as a mutable
// fixture; the dictionaries, the plan table's pivot and the pitch builders are REAL. Every expected word is read out of a dictionary and every
// figure out of the fixture table below, never from the code under test. Sport: not applicable (a marketing page).
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const h = vi.hoisted(() => ({
  /** The signed-in reader's resolved plan, their role in the active org and whether they pay its bill; null for a signed-out visitor. */
  viewer: null as null | { planKey: "community" | "pro"; role?: string; isPayer?: boolean },
  /** The currency the active organisation's subscription quotes (#21): what the app charges in, whatever the visitor's own guess. null: no subscription currency. */
  orgCurrency: null as "usd" | "eur" | null,
  rows: [] as { plan_key: string; feature_key: string; bool_value: boolean | null; int_value: number | null }[],
  /** The active organisation's competitions a pass could be bought for (the rows of `hasPassCandidate`'s query). */
  candidates: [{ one: 1 }] as { one: number }[],
  discounts: { stream_credit_packs: null, pro: null, event_pass: null } as Record<
    "stream_credit_packs" | "pro" | "event_pass",
    { percent: number; couponId: string; months?: number } | null
  >,
}));

vi.mock("@/lib/discount-read", () => ({ activeDiscounts: async () => h.discounts }));
// One `sql` for the plan table, the payer lookup (`isOrgPayer`) and the pass-candidate lookup (`hasPassCandidate`): told apart by the query's own text.
vi.mock("@/lib/db", () => ({
  sql: (strings: TemplateStringsArray) => {
    const q = strings.join("?");
    return Promise.resolve(
      q.includes("owner_user_id")
        ? h.viewer && h.viewer.isPayer !== false
          ? [{ owner_user_id: "user-1" }]
          : [{ owner_user_id: "someone-else" }]
        : q.includes("competition_passes")
          ? h.candidates
          : h.rows,
    );
  },
}));
// The visitor's own guess is dollars; a named organisation quotes its subscription's currency, as `lib/currency-server.ts` does.
vi.mock("@/lib/currency-server", () => ({
  orgSubscriptionCurrency: async (orgId: string) => (orgId === "org-1" ? h.orgCurrency : null),
  preferredCurrency: async (orgId: string | null) => (orgId === "org-1" ? h.orgCurrency ?? "usd" : "usd"),
}));
vi.mock("@/lib/auth", () => ({
  getCurrentUser: async () => (h.viewer ? { id: "user-1" } : null),
  getUserOrgs: async () => (h.viewer ? [{ id: "org-1", slug: "riverside", role: h.viewer.role ?? "owner" }] : []),
  getActiveOrgId: async () => (h.viewer ? "org-1" : null),
}));
// `isPaidPlan` stays the real one: the page asks the resolver's own verdict about the plan this returns.
vi.mock("@/lib/entitlements", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/entitlements")>()),
  orgPlanKey: async () => h.viewer?.planKey ?? "community",
}));
vi.mock("@/components/marketing/marketing-shell", () => ({
  MarketingShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/analytics-track-mount", () => ({ TrackOnMount: () => null }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
  usePathname: () => "/en/pricing",
  useSearchParams: () => new URLSearchParams(),
}));

import PricingPage from "../page";
import enMarketing from "@/dictionaries/en/marketing.json";
import enUi from "@/dictionaries/en/ui.json";
import esMarketing from "@/dictionaries/es/marketing.json";
import esUi from "@/dictionaries/es/ui.json";
import { PASS_FLOOR_SALE_AT_50 } from "@/lib/__tests__/_pass-sale-literals";
import { t } from "@/lib/i18n-runtime";
import { routes } from "@/lib/routes";
import type { Dict } from "@/lib/i18n-constants";

type Row = (typeof h.rows)[number];
const row = (plan_key: string, feature_key: string, int_value: number | null, bool_value: boolean | null = null): Row => ({
  plan_key,
  feature_key,
  bool_value,
  int_value,
});

/** The plan table the page renders from: the pass beats Pro on size (15 divisions of 128 against 10 of 64) and on the card fee (2.5% against
 *  3%, and a LOWER fee is the better one). Courts and own-channel cells are left out, so those two phrases are not in the sentence. */
const TABLE: Row[] = [
  row("community", "divisions.per_competition.max", 4),
  row("event_pass", "divisions.per_competition.max", 15),
  row("pro", "divisions.per_competition.max", 10),
  row("community", "entrants.per_division.max", 16),
  row("event_pass", "entrants.per_division.max", 128),
  row("pro", "entrants.per_division.max", 64),
  row("community", "registration.fee_bps", 500),
  row("event_pass", "registration.fee_bps", 250),
  row("pro", "registration.fee_bps", 300),
];
const cellOf = (plan: string, feature: string, rows: Row[] = TABLE): number => {
  const found = rows.find((r) => r.plan_key === plan && r.feature_key === feature);
  if (found?.int_value == null) throw new Error(`fixture has no numeric ${plan}/${feature} cell`);
  return found.int_value;
};
/** TABLE plus the two axes it leaves out: the pass streams 8 courts at once against Pro's 4, and waives the credit a stream to your own channel
 *  costs (Pro's cell is not true). The pass then beats Pro on all four axes. */
const ALL_AXES: Row[] = [
  ...TABLE,
  row("community", "streaming.courts_at_once.max", 1),
  row("event_pass", "streaming.courts_at_once.max", 8),
  row("pro", "streaming.courts_at_once.max", 4),
  row("community", "streaming.own_channel_free", null, false),
  row("event_pass", "streaming.own_channel_free", null, true),
  row("pro", "streaming.own_channel_free", null, false),
];
/** The same table with the pass's cells set to Pro's: it beats Pro nowhere. */
const PASS_BEATS_NOTHING: Row[] = TABLE.map((r) =>
  r.plan_key === "event_pass" ? { ...r, int_value: cellOf("pro", r.feature_key) } : r,
);

const render = async (rows: Row[], lang = "en"): Promise<string> => {
  h.rows = rows;
  return renderToStaticMarkup(await PricingPage({ params: Promise.resolve({ lang }) }));
};
/** The one element carrying `attr`, as `[opening tag, inner text]`. */
const anchorOf = (markup: string, attr: string): { href: string | null; text: string } | null => {
  const m = new RegExp(`<a\\b[^>]*${attr}[^>]*>([\\s\\S]*?)</a>`).exec(markup);
  if (!m) return null;
  return { href: /href="([^"]*)"/.exec(m[0])?.[1] ?? null, text: m[1]!.replace(/<[^>]*>/g, "").replace(/&#x27;|&#39;/g, "'") };
};
const pitchOf = (markup: string): string | null => {
  const m = /<p\b[^>]*data-pass-pitch[^>]*>([\s\S]*?)<\/p>/.exec(markup);
  return m ? m[1]!.replace(/<[^>]*>/g, "").replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, " ").trim() : null;
};

/** The sentence a Pro reader is pitched on TABLE, worked from the dictionary's own templates and the fixture's figures: the size, then the fee. */
const PITCH_EN = (() => {
  const size = t(enUi as unknown as Dict, "billing.pitch.size", { divisions: cellOf("event_pass", "divisions.per_competition.max"), entrants: cellOf("event_pass", "entrants.per_division.max") });
  const fee = t(enUi as unknown as Dict, "billing.pitch.fee", { fee: String(cellOf("event_pass", "registration.fee_bps") / 100) });
  return t(enUi as unknown as Dict, "billing.pitch.lead", { list: `${size} and ${fee}` });
})();

/** The comparison rows under the pitch, as `[axis, the row's words in reading order]`. */
const rowsOf = (markup: string): [string, string][] =>
  [...markup.matchAll(/<li\b[^>]*data-pass-pitch-row="([^"]*)"[^>]*>([\s\S]*?)<\/li>/g)].map((m) => [
    m[1]!,
    m[2]!.replace(/<[^>]*>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, " ").trim(),
  ]);
const ui = enUi as unknown as Dict;
const pct = (bps: number) => t(ui, "billing.pitch.row.percent", { fee: String(bps / 100) });
/** One row's words: label, the pass's figure with its caption, then Pro's figure with its caption. */
const rowWords = (label: string, pass: string, plan: string) =>
  `${label} ✓ ${pass} ${t(ui, "billing.pitch.row.withPass")} ${plan} ${t(ui, "billing.pitch.row.onPlan", { plan: "Pro" })}`;
const size = (divisions: number, entrants: number) => t(ui, "billing.pitch.size", { divisions, entrants });

afterEach(() => {
  h.viewer = null;
  h.orgCurrency = null;
  h.candidates = [{ one: 1 }];
  h.discounts = { stream_credit_packs: null, pro: null, event_pass: null };
});

// #21: the ticket's price is quoted in the currency the APP quotes, so a reader who pays in euros is not shown dollars on the page that sells them the pass.
describe("/pricing prices the pass in the viewer's organisation's currency", () => {
  it("a signed-in Pro reader whose organisation pays in euros is quoted euros, and a signed-out visitor the guess", async () => {
    h.viewer = { planKey: "pro" };
    h.orgCurrency = "eur";
    const cta = anchorOf(await render(TABLE), 'data-pass-column-cta="console"');
    expect(cta?.text, "the button names the euro price").toBe(t(enUi as unknown as Dict, "billing.pitch.cta", { price: PASS_FLOOR_SALE_AT_50.eur.list }));
    expect(cta?.text, "and not the dollar one").not.toContain(PASS_FLOOR_SALE_AT_50.usd.list);
    h.viewer = null;
    const anonymous = anchorOf(await render(TABLE), 'data-pass-column-cta="signup"');
    expect(anonymous, "premise: the signed-out ticket is drawn").not.toBeNull();
    expect(await render(TABLE)).toContain(PASS_FLOOR_SALE_AT_50.usd.list);
    expect(await render(TABLE), "the signed-out page quotes no euro price").not.toContain(PASS_FLOOR_SALE_AT_50.eur.list);
  });

  // I2 (review): the switcher writes a cookie, and an organisation's subscription currency wins over it everywhere a price is charged, so it did
  // nothing for a viewer whose organisation had one. That viewer gets a line naming the currency; every other visitor keeps the switcher.
  it("a reader whose organisation's subscription fixed the currency gets the line instead of the switcher; anyone else keeps the switcher", async () => {
    h.viewer = { planKey: "pro" };
    h.orgCurrency = "eur";
    const fixed = await render(TABLE);
    expect(fixed).toContain('data-testid="pricing-currency-fixed"');
    // The markup escapes the apostrophe in "organisation's".
    expect(fixed).toContain(t(enMarketing as unknown as Dict, "pricing.currency.orgFixed", { currency: "EUR" }).replace(/'/g, "&#x27;"));
    expect(fixed, "no switcher beside it").not.toContain("<select");
    h.orgCurrency = null;
    const free = await render(TABLE);
    expect(free, "a signed-in reader with no subscription currency keeps the switcher").toContain("<select");
    expect(free).not.toContain("pricing-currency-fixed");
    h.viewer = null;
    const anonymous = await render(TABLE);
    expect(anonymous, "and so does a signed-out visitor").toContain("<select");
    expect(anonymous).not.toContain("pricing-currency-fixed");
  });
});

describe("/pricing's Event Pass ticket for a signed-in Pro reader", () => {
  it("pitches the pass with the sentence Plan & Billing prints, and offers 'Add a pass' with the pass's price, to their Plan & Billing pass section", async () => {
    h.viewer = { planKey: "pro" };
    const markup = await render(TABLE);
    expect(pitchOf(markup), "the pitch is on the ticket").toBe(PITCH_EN);
    const cta = anchorOf(markup, 'data-pass-column-cta="console"');
    expect(cta, "the column's button is there").not.toBeNull();
    expect(cta!.text).toBe(t(enUi as unknown as Dict, "billing.pitch.cta", { price: PASS_FLOOR_SALE_AT_50.usd.list }));
    expect(cta!.href, "their own bill's pass section, where the pitch and the choice of competition live").toBe(`${routes.billing("riverside")}#event-pass`);
    expect(anchorOf(markup, 'data-pass-cta-repeat="console"')?.text, "the phone-only repeat says the same").toBe(cta!.text);
    expect(anchorOf(markup, 'data-pass-cta-repeat="console"')?.href, "and goes to the same place").toBe(cta!.href);
  });

  // m3 (final review): the pass section on Plan & Billing draws only with a competition to buy for, so "Add a pass" for an owner with none landed on
  // a page with no pass on it. That owner is sent to make the competition the pass is bought for.
  it("a Pro owner with no competition a pass could be bought for is sent to create one, not to a pass section that is not drawn", async () => {
    h.viewer = { planKey: "pro" };
    h.candidates = [];
    const markup = await render(TABLE);
    const cta = anchorOf(markup, 'data-pass-column-cta="console"');
    expect(cta, "the button is still offered").not.toBeNull();
    expect(cta!.href).toBe(routes.competitionNew("riverside"));
    expect(anchorOf(markup, 'data-pass-cta-repeat="console"')?.href, "and so is the phone repeat").toBe(routes.competitionNew("riverside"));
  });

  it("lists one comparison row per axis the pass beats Pro on, each with the pass's figure and Pro's, read from the plan table", async () => {
    h.viewer = { planKey: "pro" };
    // Two axes beat Pro on TABLE: the size and the fee, in the sentence's order.
    expect(rowsOf(await render(TABLE))).toEqual([
      [
        "size",
        rowWords(
          t(ui, "billing.pitch.row.size"),
          size(cellOf("event_pass", "divisions.per_competition.max"), cellOf("event_pass", "entrants.per_division.max")),
          size(cellOf("pro", "divisions.per_competition.max"), cellOf("pro", "entrants.per_division.max")),
        ),
      ],
      ["fee", rowWords(t(ui, "billing.pitch.row.fee"), pct(cellOf("event_pass", "registration.fee_bps")), pct(cellOf("pro", "registration.fee_bps")))],
    ]);
    // All four on ALL_AXES: one row each, in the sentence's order, and the own-channel row's Pro side is the engine's one credit a stream.
    const all = rowsOf(await render(ALL_AXES));
    expect(all.map(([id]) => id)).toEqual(["size", "courts", "ownChannel", "fee"]);
    expect(all[1]![1]).toBe(
      rowWords(
        t(ui, "billing.pitch.row.courts"),
        String(cellOf("event_pass", "streaming.courts_at_once.max", ALL_AXES)),
        String(cellOf("pro", "streaming.courts_at_once.max", ALL_AXES)),
      ),
    );
    expect(all[2]![1]).toBe(
      rowWords(
        t(ui, "billing.pitch.row.ownChannel"),
        t(ui, "billing.pitch.row.ownChannelPass"),
        t(ui, "billing.pitch.row.ownChannelPlan.one", { count: 1 }),
      ),
    );
  });

  it("the pitch replaces the seven bullets, which are written against Community's 5% and would misquote a Pro reader's 3%", async () => {
    const community = await render(TABLE); // signed out: the ticket every visitor sees, bullets included
    const bullets = (markup: string) => (markup.match(/<li class="flex gap-2.5">/g) ?? []).length;
    expect(bullets(community), "premise: the ticket carries its bullets for a visitor").toBeGreaterThan(0);
    h.viewer = { planKey: "pro" };
    const pro = await render(TABLE);
    expect(pitchOf(pro), "premise: this reader is pitched").toBe(PITCH_EN);
    expect(bullets(pro)).toBe(0);
    expect(rowsOf(community), "a visitor's ticket has no comparison rows").toEqual([]);
  });

  it("on the Event Pass sale the button's price is the buyer's price with its chip words, from the same helper as the ticket", async () => {
    h.viewer = { planKey: "pro" };
    h.discounts = { stream_credit_packs: null, pro: null, event_pass: { percent: 50, couponId: "coupon_pass" } };
    const cta = anchorOf(await render(TABLE), 'data-pass-column-cta="console"')!;
    const chip = t(enUi as unknown as Dict, "discount.chip", { percent: 50 });
    expect(cta.text).toBe(t(enUi as unknown as Dict, "billing.pitch.cta", { price: `${PASS_FLOOR_SALE_AT_50.usd.pay} (${chip})` }));
  });

  it("says it in the reader's language: the Spanish page carries the Spanish pitch and button, from the Spanish dictionary", async () => {
    h.viewer = { planKey: "pro" };
    const markup = await render(TABLE, "es");
    const size = t(esUi as unknown as Dict, "billing.pitch.size", { divisions: cellOf("event_pass", "divisions.per_competition.max"), entrants: cellOf("event_pass", "entrants.per_division.max") });
    const [lead] = (esUi as Record<string, string>)["billing.pitch.lead"]!.split("{list}");
    expect(pitchOf(markup)!.startsWith(lead!.trim()), "the Spanish pitch opens with its own lead").toBe(true);
    expect(pitchOf(markup)).toContain(size);
    expect(anchorOf(markup, 'data-pass-column-cta="console"')!.text).toBe(t(esUi as unknown as Dict, "billing.pitch.cta", { price: PASS_FLOOR_SALE_AT_50.usd.list }));
    expect(enUi["billing.pitch.cta"], "four languages, not one copied").not.toBe(esUi["billing.pitch.cta"]);
  });

  it("the pass beats Pro nowhere: no pitch and no 'Add a pass', because a pass that adds nothing is not sold", async () => {
    h.viewer = { planKey: "pro" };
    const markup = await render(PASS_BEATS_NOTHING);
    expect(markup, "premise: the ticket is on the page").toContain("data-pass-stub");
    expect(pitchOf(markup)).toBeNull();
    expect(anchorOf(markup, "data-pass-column-cta")).toBeNull();
  });
});

describe("/pricing's Event Pass ticket for a Pro reader Plan & Billing would not offer a pass to", () => {
  // `canBuyPass` (lib/pass-offerable.ts) is the one predicate: the org's owner who pays its bill. Each case flips ONE of its two conditions.
  const cases: { why: string; viewer: { planKey: "pro"; role: string; isPayer: boolean } }[] = [
    { why: "a member who is not the owner", viewer: { planKey: "pro", role: "admin", isPayer: true } },
    { why: "an owner whose bill another organisation's group pays (a covered club)", viewer: { planKey: "pro", role: "owner", isPayer: false } },
  ];
  it.each(cases)("$why: no pitch and no button, and the ticket head reads as it does for a visitor", async ({ viewer }) => {
    h.viewer = viewer;
    const markup = await render(TABLE);
    expect(markup, "premise: the ticket is on the page").toContain("data-pass-stub");
    expect(pitchOf(markup)).toBeNull();
    expect(anchorOf(markup, "data-pass-column-cta")).toBeNull();
    expect(markup, "the visitor's ticket head: the pass-versus-Pro line").toContain("data-pass-vs-pro");
  });
});

describe("/pricing's Event Pass ticket bullets for a Pro reader who cannot buy", () => {
  // m4 (final review): the pass's fee bullet is written against Community ("2.5% ..., not 5%"). A Pro reader is shown the bullets when they are
  // not pitched (a member who is not the owner), and that comparison is false for them: their own fee is 3%.
  const communityFee = (bps: number) => t(enMarketing as unknown as Dict, "pricing.pass.f4", { fee: String(cellOf("event_pass", "registration.fee_bps") / 100), communityFee: String(bps / 100) });
  const feeBullet = communityFee(cellOf("community", "registration.fee_bps"));

  it("a visitor's ticket carries the fee bullet, and a Pro member who cannot buy is shown the other bullets without it", async () => {
    const visitor = await render(TABLE);
    expect(visitor, "premise: the visitor's ticket has the Community-framed fee bullet").toContain(feeBullet);
    h.viewer = { planKey: "pro", role: "admin", isPayer: true };
    const pro = await render(TABLE);
    expect(pro, "the ticket's other bullets are still there").toContain(t(enMarketing as unknown as Dict, "pricing.pass.f3"));
    expect(pro).not.toContain(feeBullet);
  });
});

describe("/pricing's Event Pass ticket for the other readers", () => {
  it("a signed-in Community reader keeps 'Pick a competition' and the console hand-off, and is not pitched", async () => {
    h.viewer = { planKey: "community" };
    const markup = await render(TABLE);
    const cta = anchorOf(markup, 'data-pass-column-cta="console"')!;
    expect(cta.text).toBe(enMarketing["pricing.pass.ctaSignedIn"]);
    expect(cta.href).toBe("/dashboard");
    expect(pitchOf(markup)).toBeNull();
  });

  it("a signed-out visitor keeps the signup link", async () => {
    const cta = anchorOf(await render(TABLE), 'data-pass-column-cta="signup"')!;
    expect(cta.text).toBe(enMarketing["pricing.pass.cta"]);
    expect(cta.href).toBe("/login?tab=signup");
    expect(esMarketing["pricing.pass.cta"]).not.toBe(enMarketing["pricing.pass.cta"]);
  });
});
