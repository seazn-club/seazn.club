// P2 #352: the undo control's tooltip read "Void badminton.game.summary (seq 2)" — the engine's raw event key. Both
// undo controls (the device pad's "Void my last entry" and the console's "Void last entry") now name the entry in the
// ledger's own words. Swept over every event type the engine declares (core + each module's padSpec), never a typed list.
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { CORE_EVENT_SCHEMAS } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { DeviceScorePad, type PadEventIn } from "@/components/v2/device-score-pad";
import { FixtureConsole, type EventIn, type SideInfo, type SportInfo } from "@/components/v2/fixture-console";
import { ActivityPanel } from "@/components/v2/scorepad/v3/activity";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { EVENT_KEY } from "@/lib/scoring-vocab";
import en from "@/dictionaries/en/ui.json";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  // Nothing in this file waits on the network: a read never answers, so the seeded ledger is what the controls read.
  return { ...actual, apiV1: vi.fn(() => new Promise(() => {})) };
});

interface TieredModule {
  key: string;
  configSchema: { parse: (cfg: unknown) => unknown };
  padSpec?: (cfg: unknown) => { fidelity: Record<string, unknown> };
  variants: Record<string, unknown>;
}

/** Every event type the engine declares — the same derivation `event-copy.test.ts` uses (core schemas + every module's
 *  padSpec), so a type a wave adds is swept here with no edit. */
function declaredEventTypes(): string[] {
  const out = new Set<string>(Object.keys(CORE_EVENT_SCHEMAS));
  for (const m of builtinModules as unknown as TieredModule[]) {
    let cfg: unknown;
    for (const c of [{}, ...Object.values(m.variants ?? {})]) {
      try {
        cfg = m.configSchema.parse(c);
        break;
      } catch {
        continue;
      }
    }
    for (const t of Object.keys(m.padSpec?.(cfg)?.fidelity ?? {})) out.add(t);
  }
  return [...out].sort();
}

/** Everything but a void can be undone (both controls skip voids and voided rows). */
const UNDOABLE = declaredEventTypes().filter((t) => t !== "core.void");
const LINK = "link-mine";
const side = (id: string, name: string): SideInfo => ({ id, name, members: [], lineup: [] });
const sportOf = (type: string): SportInfo => ({
  key: type.startsWith("core.") ? "football" : type.split(".")[0]!,
  config: {},
  scorerLabel: "Referee",
  positionGroups: [],
  roles: [],
  lineupSize: 0,
  benchMax: 0,
});
const row = (type: string): PadEventIn & EventIn => ({
  id: "ev-1",
  seq: 2,
  type,
  payload: {},
  recorded_at: "2026-12-22T10:00:00.000Z",
  recorded_by: null,
  voids_event_id: null,
  device_link_id: LINK,
});
const live = { status: "in_play", last_seq: 2, summary: null, state: {}, outcome: null };

function padTitle(type: string): string {
  const island = renderIsland(DeviceScorePad, {
    token: "dl_test",
    deviceLinkId: LINK,
    fixture: { id: "f1", round_no: 1, venue: null, court_label: null, competition_name: "Cup", division_name: "Open" },
    sport: sportOf(type),
    home: side("h", "Red Lions"),
    away: side("a", "Blue Hawks"),
    initialState: live,
    initialEvents: [row(type)],
  });
  const button = island.tree().find((e) => e.type === "button" && propsOf(e)["data-testid"] === "device-void-mine");
  if (!button) throw new Error(`${type}: the pad offered no undo`);
  return String(propsOf(button).title);
}

/** Depth-first through children: the console puts its undo in the ledger panel's `footer` prop. */
function deepFind(node: unknown, pred: (el: ReactElement) => boolean): ReactElement | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const hit = deepFind(n, pred);
      if (hit) return hit;
    }
    return null;
  }
  if (node === null || typeof node !== "object" || !("type" in node)) return null;
  const el = node as ReactElement;
  if (pred(el)) return el;
  return deepFind((propsOf(el) as { children?: unknown }).children, pred);
}

function consoleTitle(type: string): string {
  const island = renderIsland(FixtureConsole, {
    fixture: { id: "f1", status: "in_play", scheduled_at: null, venue_name: null, court_name: null, round_no: 1 },
    sport: sportOf(type),
    home: side("h", "Red Lions"),
    away: side("a", "Blue Hawks"),
    initialState: live,
    initialEvents: [{ ...row(type), device_link_id: null }],
    canEdit: true,
    canOrganise: true,
    stageKind: null,
    viewerPlan: "community" as const,
  });
  const tree = island.tree();
  const titled = (e: ReactElement) => e.type === "button" && propsOf(e).title !== undefined;
  const panel = tree.find((e) => e.type === ActivityPanel);
  const button = tree.find(titled) ?? (panel ? deepFind(propsOf(panel).footer, titled) : null);
  if (!button) throw new Error(`${type}: the console offered no Void last entry`);
  return String(propsOf(button).title);
}

describe("P2 #352: the undo tooltip names the entry in plain words, never its raw event key", () => {
  it("every undoable event type the engine declares, on the device pad and the console", () => {
    let checked = 0;
    for (const type of UNDOABLE) {
      // The entry's name, straight from the dictionary (the ledger's badge for this type).
      const name = (en as Record<string, string>)[EVENT_KEY[type]!];
      expect(name, `${type} has a name in the dictionary`).toBeTruthy();
      for (const [where, title] of [
        ["pad", padTitle(type)],
        ["console", consoleTitle(type)],
      ] as const) {
        expect(title, `${where} ${type}`).not.toContain(type);
        expect(title, `${where} ${type}`).toContain(name);
        checked += 1;
      }
    }
    expect(UNDOABLE.length, "anti-vacuity: the engine declares more than the core types").toBeGreaterThan(Object.keys(CORE_EVENT_SCHEMAS).length);
    expect(checked).toBe(UNDOABLE.length * 2);
  });
});
