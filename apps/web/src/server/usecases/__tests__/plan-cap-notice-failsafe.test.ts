// The organiser's plan-limit notice is a courtesy beside the roster, never a gate (plan limits PR 2, task B4, and the B3 fix round's rule
// for the desk): a read that fails hides the notice and never breaks the desk. No database here: every dependency is a stand-in the test
// can make fail, and each case names the one read that fails.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  limit: { cap: 32, communityFigure: 32 } as { cap: number | null; communityFigure: number | null } | null,
  tenantFails: false,
  feeFails: false,
  proFails: false,
  override: null as unknown,
  warns: [] as unknown[][],
  errors: [] as unknown[][],
  tenantCalls: 0,
}));

vi.mock("server-only", () => ({}));
vi.mock("../builder-entrant-limit", () => ({ readBuilderEntrantLimit: async () => state.limit }));
vi.mock("@/server/logger", () => ({
  log: { warn: (...a: unknown[]) => void state.warns.push(a), error: (...a: unknown[]) => void state.errors.push(a), info: () => undefined },
}));
vi.mock("@/lib/entitlements", () => ({ overrideRow: async () => state.override }));
vi.mock("../registrations/helpers", () => ({
  feeBpsFor: async () => {
    if (state.feeFails) throw new Error("fee_rate_unread");
    return 500;
  },
  planFeeBps: async () => {
    if (state.proFails) throw new Error("fee_rate_unread");
    return 300;
  },
}));
vi.mock("../registrations/format-max", () => ({ divisionFormatMaxes: async (_db: unknown, ids: string[]) => new Map(ids.map((id) => [id, 4096])) }));
vi.mock("@/server/external-play/online-entrant-cap", async (orig) => ({
  ...(await orig<typeof import("@/server/external-play/online-entrant-cap")>()),
  onlineHeldSql: () => "held-sql",
  sizeForDoor: async () => null,
}));
/** A transaction whose tagged queries answer by what they read: the fact rows, the competition's rate lock, the organisation's currency. A
 *  fragment (`tx\`d.id\``) and a list helper (`tx([...])`) are only embedded in a query, so they answer a marker. */
vi.mock("@/lib/db", () => ({
  withTenant: async (_org: string, fn: (tx: unknown) => Promise<unknown>) => {
    state.tenantCalls++;
    if (state.tenantFails) throw new Error("connection reset");
    const tx = (first: unknown) => {
      if (!(Array.isArray(first) && "raw" in first)) return "list";
      const text = (first as unknown as string[]).join("?");
      if (text.includes("from divisions d")) return [{ id: "d1", held: 26, waiting: 0, paid: 0, capacity: null, fee_cents: 1250, payment_method: "stripe", enabled: true }];
      if (text.includes("from competitions")) return [{ fee_bps: null }];
      if (text.includes("from organizations")) return [{ currency: "gbp" }];
      return "fragment";
    };
    return fn(tx);
  },
}));

import { planCapNoticesFor } from "../plan-cap-notice";

const ask = () =>
  planCapNoticesFor({ orgId: "o1", competitionId: "c1", viewerPlan: "community", divisions: [{ id: "d1", status: "setup", online: false }] });

beforeEach(() => {
  state.limit = { cap: 32, communityFigure: 32 };
  state.tenantFails = false;
  state.feeFails = false;
  state.proFails = false;
  state.override = null;
  state.warns.length = 0;
  state.errors.length = 0;
  state.tenantCalls = 0;
});

describe("a failed read hides the notice and never breaks the desk", () => {
  it("the empty case: no divisions, nothing is read", async () => {
    const out = await planCapNoticesFor({ orgId: "o1", competitionId: "c1", viewerPlan: "community", divisions: [] });
    expect(out.size).toBe(0);
    expect(state.tenantCalls, "nothing was asked of the database").toBe(0);
  });

  it("the limit could not be read: an empty map, and the database is not asked", async () => {
    state.limit = null;
    expect((await ask()).size).toBe(0);
    expect(state.tenantCalls).toBe(0);
  });

  it("the facts could not be read: an empty map (never a throw), and the failure is logged once", async () => {
    state.tenantFails = true;
    await expect(ask()).resolves.toEqual(new Map());
    expect(state.errors.length, "logged").toBe(1);
  });

  it("the premise: with every read answering, the same division has its line (so the cases above are about the failure)", async () => {
    const out = await ask();
    expect(out.get("d1")?.notice.limit.kind).toBe("near");
  });

  it("a card rate that cannot be read hides only the saving: the near line stays", async () => {
    state.feeFails = true;
    const out = await ask();
    const limit = out.get("d1")?.notice.limit;
    expect(limit).toMatchObject({ kind: "near", held: 26, cap: 32, saving: null });
    expect(state.warns.length, "the unreadable rate is logged").toBe(1);
  });

  it("Pro's rate that cannot be read hides only the saving too", async () => {
    state.proFails = true;
    expect((await ask()).get("d1")?.notice.limit).toMatchObject({ kind: "near", saving: null });
    expect(state.warns.length).toBe(1);
  });

  it("the premise for the two cases above: with both rates read, the near line carries its saving", async () => {
    const limit = (await ask()).get("d1")?.notice.limit;
    expect(limit).toMatchObject({ kind: "near", saving: { fromBps: 500, toBps: 300, savingMinor: Math.round((1250 * 32 * 200) / 10_000) } });
  });
});
