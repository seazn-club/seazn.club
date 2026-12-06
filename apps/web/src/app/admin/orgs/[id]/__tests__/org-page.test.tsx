// /admin/orgs/[id], rendered once (F2 of plan-limits; /admin is verified at 1280 and gets one happy path, owner 2026-12-06).
//
// What it proves: the page copes with the catalogue V577 left behind. The card fee is stored in BASIS POINTS (250 = 2.5%), and Pro's and
// the pass's entrants cap is NULL, so an override row for `entrants.per_division.max` carries `int_value: null`. The page must print the
// org's fee as the percent a person reads (`staffFeeRateLabel`), hand the plan panel the NULL-valued override intact, and not throw.
// Every collaborator is a stand-in recording its props: the real panels are client components with their own suites, and the page's job
// is what it reads and hands down.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const h = vi.hoisted(() => ({
  feeBps: 250 as number | null,
  panelProps: null as null | { overrides: { feature_key: string; int_value: number | null }[] },
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/lib/db", () => ({
  sql: (strings: TemplateStringsArray) => {
    const q = strings.join("?");
    if (q.includes("from organizations where id")) {
      return Promise.resolve([{ id: "org-1", name: "Riverside CC", slug: "riverside", status: "active", created_at: "2026-01-01T00:00:00Z", deleted_at: null }]);
    }
    if (q.includes("from org_entitlement_overrides")) {
      return Promise.resolve([
        { feature_key: "entrants.per_division.max", bool_value: null, int_value: null, expires_at: null, reason: "deal" },
        { feature_key: "registration.fee_bps", bool_value: null, int_value: 250, expires_at: null, reason: null },
      ]);
    }
    if (q.includes("count(*)::int as n from organizations")) return Promise.resolve([{ n: 1 }]);
    return Promise.resolve([]);
  },
}));
vi.mock("@/server/usecases/admin-plan", () => ({
  planPanel: async () => ({ plan_key: "pro", status: "active", source: "stripe", stripe_customer_id: null }),
  cardsForCustomer: async () => [],
}));
vi.mock("@/server/usecases/extra-orgs", () => ({ MAX_EXTRA_ORGS: 10, getExtraOrgPlaces: async () => 0 }));
vi.mock("@/server/logger", () => ({ log: { warn: () => {} } }));
vi.mock("@/lib/entitlements", () => ({ getLimit: async () => h.feeBps, hasFeature: async () => true }));
vi.mock("@/lib/admin", () => ({ requireStaff: async () => ({ staff_role: "superadmin" }) }));
vi.mock("@/lib/credits", () => ({ walletIdFor: async () => "wallet-1", balance: async () => 40 }));
vi.mock("@/server/usecases/admin-adjustments-log", () => ({ adjustmentsForOrg: async () => [] }));
vi.mock("@/server/usecases/admin-stream-credits", () => ({
  STREAM_CREDIT_ADJUST_MAX: 100,
  STREAM_CREDIT_LEDGER_LIMIT: 20,
  streamCreditsForOrg: async () => ({ balance: 5, rows: [] }),
}));
vi.mock("@/server/usecases/stream-credits", () => ({ STAFF_NOTE_MAX: 200 }));
vi.mock("@/server/usecases/seazn-cost", () => ({ SEAZN_STAFF_SESSIONS_LIMIT: 50, seaznVideoForOrg: async () => [] }));
vi.mock("@/server/usecases/admin-divisions", () => ({ slotConsumingDivisions: async () => [] }));

const { stub } = vi.hoisted(() => ({ stub: () => () => null }));
vi.mock("@/components/ui/console-link", () => ({ default: ({ children }: { children?: unknown }) => <a>{children as never}</a> }));
vi.mock("@/components/admin-org-actions", () => ({ AdminOrgActions: stub() }));
vi.mock("@/components/admin-plan-panel", () => ({
  AdminPlanPanel: (p: { overrides: { feature_key: string; int_value: number | null }[] }) => {
    h.panelProps = p;
    return <div data-plan-panel />;
  },
}));
vi.mock("@/components/admin-extra-org-places", () => ({ AdminExtraOrgPlaces: stub() }));
vi.mock("@/components/admin-credits-panel", () => ({ AdminCreditsPanel: stub() }));
vi.mock("@/components/admin-stream-credits-panel", () => ({ AdminStreamCreditsPanel: stub() }));
vi.mock("@/components/admin-seazn-video-panel", () => ({ AdminSeaznVideoPanel: stub() }));
vi.mock("@/components/admin-discovery-actions", () => ({ AdminDiscoveryActions: stub() }));
vi.mock("../slot-waiver-button", () => ({ SlotWaiverButton: stub() }));

import AdminOrgPage from "../page";

const render = async () => renderToStaticMarkup(await AdminOrgPage({ params: Promise.resolve({ id: "org-1" }) }));

describe("/admin/orgs/[id] on the V577 catalogue", () => {
  it("prints the bps fee as a percent, hands the plan panel the NULL entrants override intact, and renders", async () => {
    h.panelProps = null;
    const html = await render();
    expect(html).toContain("Riverside CC");
    // 250 bps = 2.5%, worked by hand: 250 / 10 000.
    expect(html).toContain("Entry-fee platform cut for this org:");
    expect(html).toContain(">2.5%<");
    expect(h.panelProps, "the plan panel was mounted").not.toBeNull();
    const entrants = h.panelProps!.overrides.find((o) => o.feature_key === "entrants.per_division.max");
    expect(entrants, "the override row reached the panel").toBeDefined();
    expect(entrants!.int_value, "NULL stays NULL (a present row with no cap), never 0").toBeNull();
    expect(h.panelProps!.overrides.find((o) => o.feature_key === "registration.fee_bps")!.int_value).toBe(250);
    // And an unreadable rate is a finding for staff, never a throw on the page where it is fixed.
    h.feeBps = null;
    expect(await render()).toContain("unreadable, card checkout refuses (fee_rate_unread)");
    h.feeBps = 250;
  });
});
