// A3 fix round 1 (M3): the competition SETTINGS page puts the Event Pass entry above the form with `mb-4` of its own. That margin used to sit on a
// <div> the page always drew, so when the entry said nothing (a paid plan, a viewer who cannot buy, and now a pass that is OFF SALE) an empty box
// still pushed the form down by 1rem. The margin now rides on `wrapperClassName`, a wrapper that exists only while the entry does.
//
// Same technique as settings-header-trial-promise.test.tsx: the page called directly, wrapped in the REAL CompetitionPassProvider, with the
// on-sale registry replaced by a mutable object so the REAL `onSale` reads the flipped switch. The form is a stub, so "no gap" is read straight
// off the markup: the form follows <main> with nothing between.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const reg = vi.hoisted(() => ({ registry: {} as Record<string, boolean> }));
const h = vi.hoisted(() => ({ trialUsedAt: null as string | null, row: undefined as undefined | Record<string, unknown> }));
vi.mock("@/config/on-sale.json", async (importOriginal) => {
  const actual = await importOriginal<{ default: Record<string, boolean> }>();
  Object.assign(reg.registry, actual.default);
  return { default: reg.registry };
});

vi.mock("@/server/page-auth", () => ({
  requireCompetitionPage: async () => ({
    auth: { orgId: "org-1" },
    org: { id: "org-1", name: "Riverside CC", slug: "riverside", branding: null },
    competition: { id: "comp-1", name: "Summer League", slug: "summer-league" },
    canEdit: true,
  }),
}));

vi.mock("@/server/usecases/competitions", () => ({
  // W4 T21: the settings page reads the open stages its Complete-competition warning lists.
  openStagesOf: async () => [],
  getCompetition: async () => ({
    id: "comp-1",
    org_id: "org-1",
    name: "Summer League",
    slug: "summer-league",
    description: null,
    starts_on: null,
    ends_on: null,
    visibility: "private",
    branding: null,
    status: "live",
    created_at: new Date().toISOString(),
    discoverable: false,
    discovery: null,
    frozen: false,
  }),
}));
vi.mock("@/server/usecases/divisions", () => ({ listDivisions: async () => [] }));
// `importOriginal` rather than a hand-written stub: this page reaches
// entitlements twice now — `hasFeature` directly, and `passLockReason` through
// lib/competition-wrapup's status nudge (v17 gap #362) — and a bare object mock
// turns the SECOND arrival into an "export is not defined" crash rather than a
// visible failure of the thing this test is about. Only `hasFeature` is
// overridden; the rest of the module stays real.
vi.mock("@/lib/entitlements", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/entitlements")>()),
  hasFeature: async () => false,
}));
// The pass's state and dates come from the page's OWN read of the row (fix round 2), so the row is the seam: each case below says what the pass
// is by the row it reads, and the provider above the page carries only what is not the row's (the plan).
vi.mock("@/server/usecases/event-pass", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/usecases/event-pass")>()),
  readPassRowOnce: async () => h.row,
}));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => "usd" }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
// The client form itself is not what this fix touches — stubbed so its own
// dependencies (a DictProvider context this render never mounts) cannot make
// an unrelated part of the tree the reason this test fails.
vi.mock("@/components/v2/competition-settings", () => ({
  CompetitionSettings: () => <div data-competition-settings-stub />,
}));
vi.mock("@/components/v2/archived-divisions", () => ({
  ArchivedDivisions: () => <div data-archived-divisions-stub />,
}));

// `withTenant`'s callback receives a tagged-template tx; the youth and
// fixture-aggregate queries this page also issues are answered generically so
// only the org→subscription trial read (v17 gap #354) needs a real branch.
vi.mock("@/lib/db", () => {
  const sql = (strings: TemplateStringsArray | unknown[]) => {
    if (!Array.isArray(strings) || !("raw" in strings)) return { __fragment: strings };
    const text = (strings as TemplateStringsArray).join(" ");
    if (text.includes("organizations"))
      return Promise.resolve([{ trial_used_at: h.trialUsedAt }]);
    // RS007/V380: the youth EXISTS query reads `d.youth` directly now
    // (settings/page.tsx dropped the jsonb `eligibility` recompute this
    // match used to key on) — "d.youth" is still unique to that query.
    if (text.includes("d.youth")) return Promise.resolve([{ youth: false }]);
    return Promise.resolve([{ total: 0, underway: 0, done: 0, scheduled: 0 }]);
  };
  return { sql, withTenant: async (_orgId: string, cb: (tx: typeof sql) => unknown) => cb(sql) };
});
vi.mock("@/lib/billing", () => ({
  checkoutTrialDays: (sub?: { trial_used_at: string | null }) => (sub?.trial_used_at ? 0 : 14),
}));

import Page from "../page";
import { CompetitionPassProvider } from "@/components/competition-pass-provider";
import { passRowOf, type PassRowKind } from "../../__tests__/_pass-row";

beforeEach(() => {
  reg.registry.event_pass = true;
});

/** The pass a case is about, as the two facts the page reads: whether a pass is held and why it (or the sale) stopped, if it did. */
type ProviderProps = { passKey: "event_pass" | null; lockReason?: "terminal" | null; paidPlan?: boolean };
const kindOf = ({ passKey, lockReason }: ProviderProps): PassRowKind =>
  passKey === null ? (lockReason ? "closed" : "none") : lockReason ? "ended" : "waiting";
async function render(provider: ProviderProps): Promise<string> {
  h.row = passRowOf(kindOf(provider));
  const el = await Page({ params: Promise.resolve({ orgSlug: "riverside", compSlug: "summer-league" }) });
  // The layout's own answer is deliberately the opposite of the page's: whatever it carried, the page's read is what is drawn.
  return renderToStaticMarkup(
    <CompetitionPassProvider passKey={provider.passKey === null ? "event_pass" : null} paidPlan={provider.paidPlan}>
      {el}
    </CompetitionPassProvider>,
  );
}
/** What sits between <main> and the form: the pass entry's slot. Empty means the form starts the page. */
const slotAboveForm = (html: string): string => {
  const m = /<main[^>]*>([\s\S]*?)<div data-competition-settings-stub/.exec(html);
  if (m === null) throw new Error("the settings form is not on the page: every probe on its slot would pass vacuously");
  return m[1]!;
};

describe("the settings page's pass entry slot (A3, M3)", () => {
  it("an entry that says something sits in the mb-4 wrapper: the buy chip, a held pass, a closed link and an ended card (4 checked)", async () => {
    const cases: [string, ProviderProps, string][] = [
      ["buy chip", { passKey: null }, "data-pass-entry"],
      ["held pass", { passKey: "event_pass" }, "data-pass-held"],
      ["closed link", { passKey: null, lockReason: "terminal" }, "data-pass-closed"],
      ["ended card", { passKey: "event_pass", lockReason: "terminal" }, "data-pass-ended"],
    ];
    let checked = 0;
    for (const [name, provider, marker] of cases) {
      const slot = slotAboveForm(await render(provider));
      expect(slot, `${name}: the entry is drawn`).toContain(marker);
      expect(slot, `${name}: inside the mb-4 wrapper`).toMatch(/^\s*<div class="mb-4">/);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("an entry that says nothing leaves NO wrapper: a paid plan, and a pass that is off sale (the form starts the page)", async () => {
    const paid = slotAboveForm(await render({ passKey: null, paidPlan: true }));
    expect(paid.trim(), "a paid plan: nothing above the form").toBe("");
    expect(paid).not.toContain("mb-4");
    reg.registry.event_pass = false;
    const off = slotAboveForm(await render({ passKey: null }));
    expect(off.trim(), "off sale: nothing above the form").toBe("");
    expect(off).not.toContain("mb-4");
  });

  it("off sale takes away only the SALE: a held or ended pass is a fact about the competition and keeps its wrapper", async () => {
    reg.registry.event_pass = false;
    expect(slotAboveForm(await render({ passKey: "event_pass" }))).toContain("data-pass-held");
    expect(slotAboveForm(await render({ passKey: "event_pass", lockReason: "terminal" }))).toContain("data-pass-ended");
  });
});
