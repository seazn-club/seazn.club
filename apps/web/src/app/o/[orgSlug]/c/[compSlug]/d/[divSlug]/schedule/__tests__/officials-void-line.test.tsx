// W6 Task 14c (owner option C): the OFFICIALS list drops a stored VOID line - nobody officiates a line that is never played, so the picker must not offer
// it ("Bye vs Bye") to appoint someone to. Driven through the real page (same no-jsdom, direct-invocation harness as officials-fixture-locale.test.tsx).
import { tenantRunningPrelude, type TenantOpts } from "@/lib/__tests__/_with-tenant-mock";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";

const spies = vi.hoisted(() => ({
  listOfficialsForConsole: vi.fn(),
  listOfficialBlackouts: vi.fn(),
  listOfficialBusyElsewhere: vi.fn(),
}));

const pageAuth = vi.hoisted(() => ({ requireDivisionPage: vi.fn() }));
// R116-4: the officials tab's fixture rows (both readers) and entrants, when a test sets them (null: the one TBD row
// below).
const scene = vi.hoisted(() => ({ rows: null as unknown[] | null, entrants: [] as { id: string; display_name: string }[] }));

// Configurable per-test — default (undefined) reads as "no switcher cookie",
// matching a first-time visitor; set to "es" to prove the locale actually
// drives the rendered text, not just that resolveLocale() no longer throws.
const localeCookie = vi.hoisted(() => ({ value: undefined as string | undefined }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "seazn_locale" && localeCookie.value ? { name, value: localeCookie.value } : undefined,
  }),
  headers: async () => ({ get: () => null }),
}));

const divisionPage = () => ({
  auth: { orgId: "org-1", userId: "user-1", role: "owner" },
  canEdit: true,
  division: { id: "div-1" },
  org: { id: "org-1", slug: "org", name: "Org One", role: "owner", timezone: "Europe/London" },
});

vi.mock("@/server/usecases/officials", () => spies);
vi.mock("@/server/page-auth", () => pageAuth);
vi.mock("@/server/usecases/divisions", () => ({
  getDivision: vi.fn(async () => ({
    id: "div-1", name: "Div One", slug: "div-one", status: "active", seq: 1,
    schedule_locked: false, sport_key: "badminton", officials_hide_names: false,
    competition_id: "comp-1",
  })),
}));
vi.mock("@/server/usecases/competitions", () => ({
  getCompetition: vi.fn(async () => ({
    id: "comp-1", frozen: false, starts_on: "2026-09-01", ends_on: "2026-09-30",
  })),
}));
vi.mock("@/server/usecases/stages", () => ({ listStages: vi.fn(async () => []) }));
// The one TBD fixture the officials tab has to pick a label for: both
// entrants unfilled, real V360/V361 slot.winner_group descriptors — the
// exact shape a KO final carries before the group stage decides who plays.
// Both readers return the SAME row. The board tab reads through the narrower
// listDivisionFixturesForBoard projection (F1 — it omits the five bracket
// round-role columns the board never renders) while the officials tab reads
// the full row; this test is about slot-label locale resolution, which both
// paths must do identically. Mocking only one leaves the page importing a
// name the factory does not export, which vitest rejects at module load.
// The row is repeated rather than lifted to a const: vi.mock is hoisted above
// every declaration in this file, so a factory closing over a const would
// throw on module load.
vi.mock("@/server/usecases/fixtures", () => ({
  listDivisionFixtures: vi.fn(async () => scene.rows ?? [
    {
      id: "fx-1",
      home_entrant_id: null,
      away_entrant_id: null,
      home_slot_label: { key: "slot.winner_group", params: { g: "A" } },
      away_slot_label: { key: "slot.winner_group", params: { g: "B" } },
      scheduled_at: null,
      status: "scheduled",
      officials: [],
    },
  ]),
  listDivisionFixturesForBoard: vi.fn(async () => scene.rows ?? [
    {
      id: "fx-1",
      home_entrant_id: null,
      away_entrant_id: null,
      home_slot_label: { key: "slot.winner_group", params: { g: "A" } },
      away_slot_label: { key: "slot.winner_group", params: { g: "B" } },
      scheduled_at: null,
      status: "scheduled",
      officials: [],
    },
  ]),
}));
vi.mock("@/server/usecases/entrants", () => ({ listEntrants: vi.fn(async () => scene.entrants) }));
vi.mock("@/server/usecases/schedule", () => ({
  getScheduleSettings: vi.fn(async () => ({ config: {}, tz: "Europe/London" })),
}));
vi.mock("@/lib/entitlements", () => ({
  hasFeature: vi.fn(async () => true),
  orgPlanKey: vi.fn(async () => "community"),
}));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: vi.fn(async () => "GBP") }));

const tx = () => Promise.resolve([]);
vi.mock("@/lib/db", () => ({
  sql: () => Promise.resolve([]),
  withTenant: (_orgId: string, fn: (t: unknown) => unknown, opts?: TenantOpts) => tenantRunningPrelude(tx, fn, opts),
  statementCount: () => 0,
}));

// The division header's own reads (discipline, seed proposals, Start's field): the header is shared with the division page, and not
// what this file tests.
vi.mock("@/server/division-chrome", () => ({
  readDisciplineOffer: vi.fn(async () => ({ rules: null, available: false, gated: false })),
  loadDivisionChrome: vi.fn(async () => ({
    disciplineAvailable: false,
    bansToReview: 0,
    pendingSeedProposals: 0,
    activeEntrants: 0,
    courts: 0,
    entrantKind: "individual",
  })),
}));

import DivisionSchedulePage from "../page";
import { OfficialsPanel } from "@/components/v2/officials-panel";

function find(node: ReactNode, type: unknown): ReactElement | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = find(child as ReactNode, type);
      if (hit) return hit;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  if (node.type === type) return node;
  return find((node.props as { children?: ReactNode }).children, type);
}

const renderOfficialsTab = () =>
  DivisionSchedulePage({
    params: Promise.resolve({ orgSlug: "org", compSlug: "comp", divSlug: "div" }),
    searchParams: Promise.resolve({ tab: "officials" }),
  });

describe("W6 the officials picker leaves a void line out", () => {
  beforeEach(() => {
    spies.listOfficialsForConsole.mockReset().mockResolvedValue([]);
    spies.listOfficialBlackouts.mockReset().mockResolvedValue([]);
    spies.listOfficialBusyElsewhere.mockReset().mockResolvedValue([]);
    pageAuth.requireDivisionPage.mockReset().mockResolvedValue(divisionPage());
    localeCookie.value = undefined;
  });

  it("W6 a seated line, a bye and the void line in: the picker lists the first two and not the void line", async () => {
    const BYE = { key: "bracket.slot.bye", params: {} };
    const row = (id: string, home: string | null, away: string | null, status: string, outcome: unknown) => ({
      id, home_entrant_id: home, away_entrant_id: away, home_slot_label: home === null ? BYE : null, away_slot_label: away === null ? BYE : null,
      scheduled_at: null, status, outcome, officials: [],
    });
    scene.entrants = [{ id: "e-a", display_name: "Ants" }, { id: "e-b", display_name: "Bees" }];
    scene.rows = [
      row("f-real", "e-a", "e-b", "scheduled", null),
      row("f-bye", "e-a", null, "forfeited", { kind: "award", winner: "e-a", loser: null, reason: "bye" }),
      row("f-void", null, null, "abandoned", null),
      // The pair: a recorded abandon that still holds its seats is a match, and stays.
      row("f-abandoned", "e-a", "e-b", "abandoned", null),
    ];
    try {
      const panel = find(await renderOfficialsTab(), OfficialsPanel);
      const ids = (panel!.props as { fixtures: { id: string }[] }).fixtures.map((f) => f.id);
      expect(ids.length, "anti-vacuity: the picker lists lines").toBeGreaterThan(0);
      expect(ids).toEqual(["f-real", "f-bye", "f-abandoned"]);
    } finally {
      scene.rows = null;
      scene.entrants = [];
    }
  });

  it("W6 the empty case: a division whose only line is void lists nothing", async () => {
    scene.rows = [{ id: "f-void", home_entrant_id: null, away_entrant_id: null, home_slot_label: null, away_slot_label: null, scheduled_at: null, status: "abandoned", outcome: null, officials: [] }];
    try {
      const panel = find(await renderOfficialsTab(), OfficialsPanel);
      expect((panel!.props as { fixtures: unknown[] }).fixtures).toEqual([]);
    } finally {
      scene.rows = null;
    }
  });
});
