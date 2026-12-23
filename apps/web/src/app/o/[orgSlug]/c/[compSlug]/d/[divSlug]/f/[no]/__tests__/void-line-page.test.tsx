// W6 Task 14c (owner option C, staff half): the ORGANISER's match page of a stored VOID line (a double elimination's draw-dead line) says "No match" and
// mounts NO scoring console - no pad, no Stream, no Match rules, no status chip. The page is called directly and its element tree walked (no jsdom), as
// stream-mount.test.tsx does, so what is pinned is the page's REAL wiring: which seam answers a void line, and that every other line still gets the console.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";

const scene = vi.hoisted(() => ({
  canEdit: true, canScore: true, frozen: false, status: "scheduled", open: [] as string[], feedsNext: true, stageKind: null as string | null,
  homeId: "e-home" as string | null, awayId: "e-away" as string | null, outcome: null as unknown, role: "admin" as string | null, locale: "en", frozenIds: [] as string[],
  extKey: null as string | null,
}));
const spies = vi.hoisted(() => ({
  loader: vi.fn(), openStreams: vi.fn(), matchRules: vi.fn(),
  formatLines: vi.fn(async (_auth: unknown, ids: readonly string[]) => new Map(ids.map((i) => [i, `line of ${i}`]))),
  replays: vi.fn(), frozen: vi.fn(),
}));

vi.mock("@/server/page-auth", () => ({
  requireFixturePage: vi.fn(async () => ({
    auth: { orgId: "org-1", userId: "u-1", role: scene.role },
    fixtureId: "fx-7",
    canScore: scene.canScore,
    canEdit: scene.canEdit,
  })),
}));
vi.mock("@/server/usecases/fixtures", () => ({
  getFixture: vi.fn(async () => ({
    id: "fx-7",
    division_id: "div-1",
    status: scene.status,
    scheduled_at: "2026-09-30T10:00:00Z",
    home_entrant_id: scene.homeId,
    away_entrant_id: scene.awayId,
    outcome: scene.outcome,
    venue_name: null,
    court_name: null,
    round_no: 1,
    home_slot_label: null,
    away_slot_label: null,
    officials: null,
    ext_key: scene.extKey,
  })),
  getFixtureState: vi.fn(async () => ({ status: scene.status, last_seq: 0, summary: null, state: null, outcome: null })),
  listEvents: vi.fn(async () => []),
  eventRecorderNames: vi.fn(async () => ({})),
  getLineup: vi.fn(async () => ({ slots: [] })),
  loadFixturePadCfg: vi.fn(async () => ({ cfg: {}, stageKind: scene.stageKind })),
  fixtureFeedsNextMatch: vi.fn(async (_auth: unknown, id: string) => (id === "fx-7" ? scene.feedsNext : !scene.feedsNext)),
  loadFixtureMatchRules: spies.matchRules,
  fixtureFormatLines: spies.formatLines,
}));
vi.mock("@/server/usecases/divisions", () => ({
  getDivision: vi.fn(async () => ({
    id: "div-1",
    slug: "div-one",
    name: "Division One",
    // Single sport on purpose (Minor 4): the mount is sport-agnostic — `sportKey` only passes through to the loader and
    // the overlay themes, and no gate here reads it; generic, cricket and badminton drive the real mount in e2e.
    sport_key: "football",
    module_version: "1.0.0",
    config: {},
    competition_id: "comp-1",
  })),
}));
vi.mock("@/server/usecases/schedule", () => ({ getScheduleSettings: vi.fn(async () => ({ config: {}, tz: "Europe/London" })) }));
vi.mock("@/server/usecases/competitions", () => ({
  getCompetition: vi.fn(async () => ({ id: "comp-1", name: "Comp", slug: "comp", frozen: scene.frozen, visibility: "private" })),
}));
// The page reads the server's ONE departed vocabulary for the settle flag (loop-F tidy) — the real Set, never a restated
// list (departed-vocabulary-is-single-sourced.test.ts).
vi.mock("@/server/usecases/entrants", async (importOriginal) => ({
  DEPARTED_STATUSES: (await importOriginal<typeof import("@/server/usecases/entrants")>()).DEPARTED_STATUSES,
  getEntrant: vi.fn(async (_auth: unknown, id: string) => ({
    id,
    display_name: ({ "e-home": "Alpha Athletic", "e-away": "Bravo Rangers", "e-gone": "Charlie Gone" } as Record<string, string>)[id] ?? id,
    kind: "team",
    members: [],
  })),
}));
vi.mock("@/server/engine-db", () => ({
  resolveModule: vi.fn(() => ({ officialLabel: { scorer: "Scorer" } })),
}));
vi.mock("@/server/usecases/lineup-catalog", () => ({
  lineupCatalogFor: vi.fn(() => ({ groups: [], roles: [], lineup: { size: 11, benchMax: 5 } })),
}));
vi.mock("@/server/usecases/me", () => ({ listFixtureAvailability: vi.fn(async () => []) }));
vi.mock("@/server/usecases/discipline", () => ({ suspensionsForFixture: vi.fn(async () => []) }));
vi.mock("@/server/usecases/fidelity", () => ({ resolveScorePadBootstrap: vi.fn(async () => null) }));
vi.mock("@/lib/entitlements", () => ({
  hasFeature: vi.fn(async () => true),
  orgPlanKey: vi.fn(async () => "pro"),
}));
vi.mock("@/lib/db", () => ({ sql: () => Promise.resolve([]) }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: vi.fn(async () => scene.locale) }));
vi.mock("@/components/v2/checkin-qr", () => ({ CheckinQr: () => null }));
vi.mock("@/components/v2/fixture-officials-strip", () => ({ FixtureOfficialsStrip: () => null }));
vi.mock("@/components/v2/fixture-console", () => ({ FixtureConsole: () => null }));
vi.mock("@/server/stream-panel-context", () => ({ loadStreamPanelContext: spies.loader }));
vi.mock("@/server/usecases/stream-sessions", () => ({ openStreamStates: spies.openStreams }));
vi.mock("@/server/video/organiser-replays", () => ({ fixtureSeaznReplays: spies.replays }));
vi.mock("@/components/v2/fixture-replays-section", () => ({ FixtureReplaysSection: () => null }));
vi.mock("@/server/usecases/entitlement-freeze", () => ({ frozenMemberIds: spies.frozen }));

import { renderToStaticMarkup } from "react-dom/server";
import FixturePage from "../page";
import { FixtureConsole } from "@/components/v2/fixture-console";
import { PlayersChangedGate } from "@/components/v2/players-changed-gate";
import ui from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";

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
const render = async () =>
  FixturePage({ params: Promise.resolve({ orgSlug: "org", compSlug: "comp", divSlug: "div-one", no: "7" }), searchParams: Promise.resolve({}) }) as Promise<ReactNode>;

beforeEach(() => {
  Object.assign(scene, {
    canEdit: true, canScore: true, frozen: false, status: "scheduled", open: [], feedsNext: true, stageKind: null, homeId: "e-home", awayId: "e-away",
    outcome: null, role: "admin", locale: "en", frozenIds: [], extKey: null,
  });
  spies.loader.mockReset();
  spies.loader.mockImplementation(async () => ({ entitled: true, relayEntitled: true, relayDisabled: false, orgId: "org-1", streamBalance: 2 }));
  spies.openStreams.mockReset();
  spies.openStreams.mockImplementation(async () => ({}));
  spies.matchRules.mockReset();
  spies.matchRules.mockImplementation(async () => null);
  spies.replays.mockReset();
  spies.replays.mockImplementation(async () => []);
  spies.frozen.mockReset();
  spies.frozen.mockImplementation(async () => new Set());
});

describe("W6 the organiser's match page of a void line", () => {
  it("W6 says No match in the reader's language and mounts no console, no stream read and no match rules", async () => {
    Object.assign(scene, { status: "abandoned", homeId: null, awayId: null, outcome: null });
    const tree = await render();
    expect(find(tree, FixtureConsole), "no scoring console").toBeNull();
    const html = renderToStaticMarkup(tree as never);
    expect(html).toContain('data-testid="void-line-match"');
    expect(html).toContain(ui["schedule.voidLine"]);
    expect(html, "no status chip").not.toContain("badge");
    expect(spies.loader, "no stream context read").not.toHaveBeenCalled();
    expect(spies.matchRules, "no match rules read").not.toHaveBeenCalled();
  });

  it("W6 every locale reads its own sentence", async () => {
    Object.assign(scene, { status: "abandoned", homeId: null, awayId: null, outcome: null });
    const dicts = { en: ui, es: uiEs, fr: uiFr, nl: uiNl } as Record<string, Record<string, string>>;
    let checked = 0;
    for (const [locale, d] of Object.entries(dicts)) {
      scene.locale = locale;
      const html = renderToStaticMarkup((await render()) as never);
      expect(html, locale).toContain(d["schedule.voidLine"]!);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("W6 the pair: every other shape - seated, a recorded abandon with a seat, one seat empty - still mounts the console", async () => {
    const shapes: Record<string, Partial<typeof scene>> = {
      seated: {},
      "abandoned with seats": { status: "abandoned" },
      "abandoned, one seat empty": { status: "abandoned", awayId: null },
      "abandoned with a result": { status: "abandoned", homeId: null, awayId: null, outcome: { kind: "draw" } },
    };
    let checked = 0;
    for (const [name, o] of Object.entries(shapes)) {
      Object.assign(scene, { status: "scheduled", homeId: "e-home", awayId: "e-away", outcome: null, ...o });
      // W7a app PR B fix round 4 (item 7): inside the gate that loads new players, which is told the match and the two entrants the page loaded.
      const gate = find(await render(), PlayersChangedGate);
      expect([gate && find(gate, FixtureConsole) !== null, (({ fixtureId, home, away }) => [fixtureId, home, away])(gate!.props as Record<string, unknown>)], name)
        .toEqual([true, ["fx-7", scene.homeId, scene.awayId]]);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("W6 the way back: a member's arrow is desktop only (the breadcrumb goes back on a phone) and points at the fixtures tab; a non-member's shows at every width and points at their officiating", async () => {
    Object.assign(scene, { status: "abandoned", homeId: null, awayId: null, outcome: null });
    const member = renderToStaticMarkup((await render()) as never);
    expect(member).toContain('href="/o/org/c/comp/d/div-one?tab=fixtures"');
    expect(member).toMatch(/max-md:hidden/);
    scene.role = null;
    const guest = renderToStaticMarkup((await render()) as never);
    expect(guest).toContain('href="/me?tab=officiating"');
    expect(guest).not.toMatch(/max-md:hidden/);
  });
});

// W6 app PR B Task 11 fix round 1 (M1): the direct URL of the reset nobody owes (PR A's stored void line, told by its `ext_key`) titled itself "No match: both places are empty in the draw" - the
// draw-dead line's sentence - while the run sheet's row already reads "Not needed". It now reads the same word; the draw-dead line keeps its own sentence.
// Sport-free by construction: the title is chosen by the stored columns (ext_key, status, outcome, seats); the page's only sport use is the console it does not mount for a void line.
describe("W6 T11 fix round 1 (M1) - the organiser's match page of the unneeded reset", () => {
  const VOID = { status: "abandoned", homeId: null, awayId: null, outcome: null } as const;
  const title = async () => (renderToStaticMarkup((await render()) as never).match(/<h1[^>]*>(.*?)<\/h1>/) ?? [])[1];

  it("says 'Not needed' in every locale, and never the draw-dead line's 'No match' sentence", async () => {
    Object.assign(scene, VOID, { extKey: "gf-reset" });
    const dicts = { en: ui, es: uiEs, fr: uiFr, nl: uiNl } as Record<string, Record<string, string>>;
    let checked = 0;
    for (const [locale, d] of Object.entries(dicts)) {
      scene.locale = locale;
      expect(await title(), locale).toBe(d["fixture.status.notNeeded"]);
      expect(await title(), locale).not.toBe(d["schedule.voidLine"]);
      checked++;
    }
    expect(checked, "anti-vacuity: four locales").toBe(4);
  });

  it("the pair: a void line that is NOT the reset (a draw-dead one) keeps its own sentence, and the page still mounts no console for either", async () => {
    Object.assign(scene, VOID, { extKey: "lb-r0-i0" });
    expect(await title()).toBe(ui["schedule.voidLine"]);
    Object.assign(scene, VOID, { extKey: null });
    expect(await title(), "no key at all").toBe(ui["schedule.voidLine"]);
    Object.assign(scene, VOID, { extKey: "gf-reset" });
    expect(find(await render(), FixtureConsole), "the unneeded reset mounts no console").toBeNull();
  });

  it("the sequence: the reset that IS owed (both finalists seated) is an ordinary match - the console, not the title", async () => {
    Object.assign(scene, { status: "scheduled", homeId: "e-home", awayId: "e-away", outcome: null, extKey: "gf-reset" });
    expect(find(await render(), FixtureConsole)).not.toBeNull();
  });
});
