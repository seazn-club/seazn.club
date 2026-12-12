// P0 (staging match #1): the console locked every lineup editor the moment a match left "scheduled", and the pad (saved rows
// only) then had nobody to name. The rule is lib/lineup-late-save.ts's and the server's (`putLineup`); this file proves
// the console READS IT: which side's editor is open, the in-play note, the "Not saved yet" cue, and the pad's way into the
// Lineup panel (`ScorePad`'s `onOpenLineup`) — through the real console, over every sport that has a lineup editor.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ComponentProps, ReactElement } from "react";
import { builtinModules } from "@seazn/engine/sports";
import { FixtureConsole, type EventIn, type SideInfo } from "@/components/v2/fixture-console";
import { ScorePad } from "@/components/v2/scorepad/registry";
import { lineupCatalogFor } from "@/server/usecases/lineup-catalog";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/o/org/c/comp/d/div/f/1",
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("@/components/ui/confirm-provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui/confirm-provider")>()),
  useConfirm: () => async () => true,
}));

// Written from the R7 ruling (fixture-console-lineup-gate.test.tsx), not read back from `lineupEditorApplies`.
const NO_LINEUP = new Set(["boardgame", "carrom", "generic"]);

type ConsoleProps = ComponentProps<typeof FixtureConsole>;

const member = (i: number): SideInfo["members"][number] => ({
  person_id: `00000000-0000-0000-0000-00000000000${i}`,
  full_name: `Player ${i}`,
  squad_number: i,
  default_position_key: null,
  is_captain: false,
  roles: [],
});
const savedRow = (i: number): SideInfo["lineup"][number] => ({
  person_id: member(i).person_id,
  full_name: `Player ${i}`,
  slot: "starting",
  position_key: null,
  order_no: i,
  roles: [],
  role: "player",
  pair_order: null,
});
const side = (id: string, name: string, saved: boolean): SideInfo => ({
  id,
  name,
  kind: "team",
  members: [member(1), member(2)],
  lineup: saved ? [savedRow(1)] : [],
});

const event = (seq: number, type: string): EventIn => ({
  id: `ev-${seq}`,
  seq,
  type,
  payload: {},
  recorded_at: "2026-12-11T10:00:00.000Z",
  recorded_by: null,
  device_link_id: null,
  voids_event_id: null,
});

interface Shape {
  status?: string;
  events?: string[];
  homeSaved?: boolean;
  awaySaved?: boolean;
  canEdit?: boolean;
}

function consoleProps(sportKey: string, shape: Shape = {}): ConsoleProps {
  const mod = builtinModules.find((m) => m.key === sportKey)!;
  const catalog = lineupCatalogFor(mod, {});
  // The pad reads the module's PARSED config (its phase table lives on it): the schema's own defaults, never `{}`.
  const config = mod.configSchema.parse({}) as Record<string, unknown>;
  const status = shape.status ?? "in_play";
  const events = (shape.events ?? ["core.start"]).map((type, i) => event(i + 1, type));
  return {
    fixture: { id: "f1", status, scheduled_at: null, venue_name: null, court_name: null, round_no: 1 },
    sport: {
      key: mod.key,
      config,
      scorerLabel: mod.officialLabel.scorer,
      positionGroups: catalog.groups,
      roles: catalog.roles ?? [],
      lineupSize: catalog.lineup.size,
      benchMax: catalog.lineup.benchMax ?? 0,
    },
    home: side("e1", "Home", shape.homeSaved === true),
    away: side("e2", "Away", shape.awaySaved === true),
    initialState: { status, last_seq: events.length, summary: null, state: null, outcome: null },
    initialEvents: events,
    canEdit: shape.canEdit ?? true,
    canOrganise: true,
    stageKind: "league",
    viewerPlan: "community",
    scorePadV2: {
      moduleVersion: mod.version,
      resolvedConfig: config,
      initialEvents: [],
      entitlements: {},
      stageKind: "league",
      identity: { recordedBy: null, deviceLinkId: null },
    },
  } as unknown as ConsoleProps;
}

/** One lineup editor's markup per side, in document order: the text between one `lineup-editor` section and the next. */
function editorsOf(html: string): { home: string; away: string } {
  const parts = html.split('data-testid="lineup-editor"');
  expect(parts.length, "two editors in the DOM (both stay mounted)").toBe(3);
  return { home: parts[1]!, away: parts[2]! };
}
const editable = (editorHtml: string) => editorHtml.includes("Save lineup");
const cue = (editorHtml: string) => editorHtml.includes('data-testid="lineup-unsaved"');
const lateNote = (editorHtml: string) => editorHtml.includes('data-testid="lineup-late-note"');

const SPORTS_WITH_EDITOR = builtinModules.filter((m) => !NO_LINEUP.has(m.key));
const render = (sport: string, shape?: Shape) => renderToStaticMarkup(<FixtureConsole {...consoleProps(sport, shape)} />);

describe("the console's lineup editors read the late-save rule (every sport that has an editor)", () => {
  it("sweeps a real set of sports (anti-vacuity)", () => {
    expect(SPORTS_WITH_EDITOR.length).toBeGreaterThanOrEqual(7);
  });

  it("IN PLAY, nobody has saved, only the start on the ledger: both editors are open, say 'Not saved yet' and carry the one-chance note", () => {
    for (const mod of SPORTS_WITH_EDITOR) {
      const { home, away } = editorsOf(render(mod.key));
      for (const [name, html] of [["home", home], ["away", away]] as const) {
        expect(editable(html), `${mod.key} ${name}: Save is offered`).toBe(true);
        expect(cue(html), `${mod.key} ${name}: not saved yet`).toBe(true);
        expect(lateNote(html), `${mod.key} ${name}: the note`).toBe(true);
      }
    }
  });

  it("a toss on the ledger before the start does not close them", () => {
    const toss = SPORTS_WITH_EDITOR.map((m) => ({ key: m.key, toss: Object.keys((m as { eventSchemas?: Record<string, unknown> }).eventSchemas ?? {}).find((k) => /\.toss$/.test(k)) })).filter((s) => s.toss !== undefined);
    expect(toss.length, "sports with a toss swept (cricket, tennis)").toBeGreaterThanOrEqual(2);
    for (const s of toss) {
      const { home, away } = editorsOf(render(s.key, { events: [s.toss!, "core.start"] }));
      expect(editable(home) && editable(away), `${s.key} after ${s.toss}`).toBe(true);
    }
  });

  it("IN PLAY, home's lineup is on file: home is read-only (no Save, no cue, no note), away still open (the second side only)", () => {
    for (const mod of SPORTS_WITH_EDITOR) {
      const { home, away } = editorsOf(render(mod.key, { homeSaved: true }));
      expect(editable(home), `${mod.key} home locked`).toBe(false);
      expect(cue(home) || lateNote(home), `${mod.key} home: nothing to prompt`).toBe(false);
      expect(editable(away), `${mod.key} away open`).toBe(true);
      expect(cue(away) && lateNote(away), `${mod.key} away: cue and note`).toBe(true);
    }
  });

  it("IN PLAY with play on the ledger: neither side can add a lineup", () => {
    for (const mod of SPORTS_WITH_EDITOR) {
      const played = Object.keys((mod as { eventSchemas?: Record<string, unknown> }).eventSchemas ?? {}).find((k) => !/\.toss$/.test(k))!;
      const { home, away } = editorsOf(render(mod.key, { events: ["core.start", played] }));
      expect(editable(home) || editable(away), `${mod.key} after ${played}`).toBe(false);
      expect(cue(home) || cue(away) || lateNote(home) || lateNote(away), `${mod.key}: no prompts either`).toBe(false);
    }
  });

  it("SCHEDULED is the rule it always was: both open (with the cue, and no in-play note)", () => {
    for (const mod of SPORTS_WITH_EDITOR) {
      const { home, away } = editorsOf(render(mod.key, { status: "scheduled", events: [] }));
      expect(editable(home) && editable(away), `${mod.key}`).toBe(true);
      expect(cue(home) && cue(away), `${mod.key}: nothing is saved yet`).toBe(true);
      expect(lateNote(home) || lateNote(away), `${mod.key}: not in play, no note`).toBe(false);
    }
  });

  it("a decided match, and a viewer who may not score, never get an open editor", () => {
    for (const mod of SPORTS_WITH_EDITOR) {
      const done = editorsOf(render(mod.key, { status: "finalized", events: ["core.start", "core.finalize"] }));
      expect(editable(done.home) || editable(done.away), `${mod.key} finalized`).toBe(false);
      const viewer = editorsOf(render(mod.key, { canEdit: false }));
      expect(editable(viewer.home) || editable(viewer.away), `${mod.key} viewer`).toBe(false);
      expect(cue(viewer.home) || cue(viewer.away), `${mod.key} viewer: no draft, no cue`).toBe(false);
    }
  });
});

describe("the pad's way into the Lineup panel — through the real console and the real ScorePad element", () => {
  type Island = ReturnType<typeof renderIsland<ConsoleProps>>;
  const padOf = (island: Island): ReactElement => {
    const pad = island.tree().find((el) => el.type === ScorePad);
    expect(pad, "the console mounted the pad").toBeDefined();
    return pad!;
  };
  const showing = (island: Island) =>
    island
      .tree()
      .filter((el) => typeof el.type === "function" && typeof propsOf(el).panel === "string" && typeof propsOf(el).closeLabel === "string" && propsOf(el).hidden !== true)
      .map((el) => propsOf(el).panel as string);

  // single-sport: cricket is the sport of the bug, and the console's wiring is sport-free (the sweep above covers the rule).
  it("while a lineup can still be saved the pad is handed `onOpenLineup`; calling it opens the Lineup panel, and again keeps it open", () => {
    const island = renderIsland(FixtureConsole, consoleProps("cricket"));
    const open = propsOf(padOf(island)).onOpenLineup as (() => void) | undefined;
    expect(typeof open, "the pad has a way to the editor").toBe("function");
    expect(showing(island), "nothing open on arrival").toEqual([]);
    open!();
    expect(showing(island)).toEqual(["lineup"]);
    (propsOf(padOf(island)).onOpenLineup as () => void)();
    expect(showing(island), "asking twice does not toggle it shut").toEqual(["lineup"]);
  });

  it("with another panel open, it moves to the Lineup panel (one panel at a time)", () => {
    const island = renderIsland(FixtureConsole, consoleProps("cricket"));
    const rules = island.tree().find((el) => typeof el.type === "function" && propsOf(el).panel === "actions" && typeof propsOf(el).onClick === "function");
    (propsOf(rules!).onClick as () => void)();
    expect(showing(island)).toEqual(["actions"]);
    (propsOf(padOf(island)).onOpenLineup as () => void)();
    expect(showing(island)).toEqual(["lineup"]);
  });

  it("no way to offer: every lineup on file, play on the ledger, a decided match or a viewer: the pad gets NO handler (the negatives)", () => {
    const cases: [string, Shape][] = [
      ["both lineups saved", { homeSaved: true, awaySaved: true }],
      ["play on the ledger", { events: ["core.start", "cricket.ball"] }],
    ];
    for (const [name, shape] of cases) {
      const island = renderIsland(FixtureConsole, consoleProps("cricket", shape));
      expect(propsOf(padOf(island)).onOpenLineup, name).toBeUndefined();
    }
    // A viewer who may not score is not given a pad at all: there is nothing to hand a handler to.
    const viewer = renderIsland(FixtureConsole, consoleProps("cricket", { canEdit: false }));
    expect(viewer.tree().some((el) => el.type === ScorePad), "viewer: no pad").toBe(false);
  });

  it("one side saved, one not: the handler is still there (the side with nothing is the way out)", () => {
    const island = renderIsland(FixtureConsole, consoleProps("cricket", { homeSaved: true }));
    expect(typeof propsOf(padOf(island)).onOpenLineup).toBe("function");
  });
});
