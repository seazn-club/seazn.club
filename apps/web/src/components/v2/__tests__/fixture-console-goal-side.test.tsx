// P2 #195: the match page's Activity list said "Goal recorded" without saying which team scored. The console builds its
// own ledger rows (`activityDetail`, fixture-console.tsx) from the sport's skin, so the side's NAME (G9 #110) has to reach
// that resolver too, not only the pad's. Driven through the real console and the real football skin, on a real fold.
// Football's goal, and every line of the two hockeys, which the pad's own last line says the same way (period-pair.test.ts).
import { describe, expect, it, vi } from "vitest";
import { createElement, type ComponentProps, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { foldMatch } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { DictProvider } from "@/components/i18n/dict-provider";
import en from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { FixtureConsole, type EventIn, type SideInfo, type SportInfo } from "@/components/v2/fixture-console";
import { ScorePad } from "@/components/v2/scorepad/registry";
import { ActivityPanel, type ActivityDetailResolver } from "@/components/v2/scorepad/v3/activity";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return { ...actual, apiV1: vi.fn(() => new Promise(() => {})) };
});

const football = builtinModules.find((m) => m.key === "football")!;
const CFG = football.configSchema.parse((football.variants as Record<string, unknown> | undefined)?.["11-a-side"] ?? {});
const PAIR = defaultLineupPair(football.positions);
const HOME_ID = PAIR.home.entrantId;
const AWAY_ID = PAIR.away.entrantId;
const STATE = foldMatch(football, CFG, PAIR, [
  makeEnvelope(1, { type: "core.start", payload: {} }),
  makeEnvelope(2, { type: "football.goal", payload: { by: HOME_ID } }),
]);
const sport: SportInfo = { key: "football", config: CFG, scorerLabel: "Referee", positionGroups: [], roles: [], lineupSize: 0, benchMax: 0 };
const side = (id: string, name: string): SideInfo => ({ id, name, kind: "team", members: [], lineup: [] });
const row = (seq: number, type: string, payload: Record<string, unknown>): EventIn => ({
  id: `ev-${seq}`,
  seq,
  type,
  payload,
  recorded_at: "2026-12-22T10:00:00.000Z",
  recorded_by: null,
  voids_event_id: null,
  device_link_id: null,
});

describe("P2 #195: the console's goal line names the team that scored", () => {
  it("by the side's name, for either side, and for an own goal the side it counts for", () => {
    const island = renderIsland(FixtureConsole, {
      fixture: { id: "f1", status: "in_play", scheduled_at: null, venue_name: null, court_name: null, round_no: 1 },
      sport,
      home: side(HOME_ID, "TEST Red Lions"),
      away: side(AWAY_ID, "Blue Hawks"),
      initialState: { status: "in_play", last_seq: 2, summary: { headline: "1 — 0" }, state: STATE, outcome: null },
      initialEvents: [row(1, "core.start", {}), row(2, "football.goal", { by: HOME_ID })],
      canEdit: true,
      canOrganise: true,
      stageKind: null,
      viewerPlan: "community" as const,
    });
    const panel = island.tree().find((e: ReactElement) => e.type === ActivityPanel);
    expect(panel, "premise: the console renders its Activity list").toBeDefined();
    const resolve = propsOf(panel!).resolveDetail as ActivityDetailResolver;
    expect(resolve("football.goal", { by: HOME_ID }, [])).toBe("TEST Red Lions");
    expect(resolve("football.goal", { by: AWAY_ID }, [])).toBe("Blue Hawks");
    expect(resolve("football.goal", { by: HOME_ID, ownGoal: true }, [])).toContain("Blue Hawks");
  });
});

// The match page has two lists built apart from each other: the pad's own (a scoring link's page) and the console's. Both
// say the team, the shirt number and the minute, from the same line-up rows.
describe("the console's row and the pad's line are the same sentence", () => {
  // `defaultLineupPair` is the engine's own valid team; the rows below are it, as the page loader sends them.
  const NAMED: Readonly<Record<string, readonly [name: string, number: number | null]>> = {
    [PAIR.home.slots[3]!.personId]: ["Silva", 9],
    [PAIR.home.slots[4]!.personId]: ["Hughes", 10],
    [PAIR.away.slots[3]!.personId]: ["Park", null],
  };
  const [SILVA, HUGHES, PARK] = Object.keys(NAMED) as [string, string, string];
  const team = (pair: typeof PAIR.home, name: string): SideInfo => ({
    id: pair.entrantId,
    name,
    kind: "team",
    members: pair.slots.map(({ personId }) => ({
      person_id: personId, full_name: NAMED[personId]?.[0] ?? personId, squad_number: NAMED[personId]?.[1] ?? null,
      default_position_key: null, is_captain: false, roles: [],
    })),
    lineup: pair.slots.map((slot) => ({
      person_id: slot.personId, full_name: NAMED[slot.personId]?.[0] ?? slot.personId, squad_number: NAMED[slot.personId]?.[1] ?? null,
      slot: slot.slot, position_key: slot.positionKey ?? null, order_no: slot.orderNo, roles: [],
    })),
  });
  const HOME = team(PAIR.home, "Westbrook FC");
  const AWAY = team(PAIR.away, "Eastfield United");
  const LEDGER: readonly [type: string, payload: Record<string, unknown>][] = [
    ["core.start", {}],
    ["football.goal", { by: HOME_ID, scorer: SILVA, assist: HUGHES, at: { period: "H1", elapsed: 1390 } }],
    ["football.card", { by: AWAY_ID, color: "yellow", person: PARK, at: { period: "H1", elapsed: 2250 } }],
    ["football.goal", { by: HOME_ID, at: { period: "H1", elapsed: 2825 } }],
  ];
  /** Newest first, as both lists are. */
  const SAID = [
    "Goal recorded — Westbrook FC 45+3′",
    "Card shown — Eastfield United · Yellow card · Park 38′",
    "Goal recorded — Westbrook FC · #9 Silva 24′ · assist #10 Hughes",
  ];
  const envelopes = LEDGER.map(([type, payload], i) => makeEnvelope(i + 1, { type, payload }));
  const inEnglish = (el: ReactElement): string =>
    renderToStaticMarkup(createElement(DictProvider, { dict: en as unknown as Dict, locale: "en" } as ComponentProps<typeof DictProvider>, el));
  const captions = (html: string): string[] =>
    [...html.matchAll(/data-role="v3-activity-caption"[^>]*>([^<]*)</g)].map((m) => m[1]!).filter((text) => text.includes(" — "));

  it("team, shirt number and minute, on both", () => {
    const island = renderIsland(FixtureConsole, {
      fixture: { id: "f1", status: "in_play", scheduled_at: null, venue_name: null, court_name: null, round_no: 1 },
      sport,
      home: HOME,
      away: AWAY,
      initialState: { status: "in_play", last_seq: 4, summary: { headline: "2 — 0" }, state: foldMatch(football, CFG, PAIR, envelopes), outcome: null },
      initialEvents: LEDGER.map(([type, payload], i) => row(i + 1, type, payload)),
      canEdit: true,
      canOrganise: true,
      stageKind: null,
      viewerPlan: "community" as const,
    });
    const panel = island.tree().find((e: ReactElement) => e.type === ActivityPanel)!;
    const pad = inEnglish(
      createElement(ScorePad, {
        fixtureId: "f1", sportKey: "football", moduleVersion: football.version, resolvedConfig: CFG, home: HOME, away: AWAY,
        initialEvents: envelopes, auth: { kind: "device_link", token: "dl_test" }, identity: { recordedBy: null, deviceLinkId: "dl-1" },
        entitlements: {}, stageKind: "league", rulesVersion: 1, canOrganise: false,
      }),
    );
    expect(captions(pad), "the pad's own list").toEqual(SAID);
    expect(captions(inEnglish(panel)), "the console's list").toEqual(SAID);
    expect(/data-role="v3-ribbon"[\s\S]*?<span[^>]*>([^<]*)</.exec(pad)?.[1], "the pad's last line").toBe(SAID[0]);
  });
});

describe("the console's list says a hockey entry as the pad's last line does", () => {
  const NAMES = { h1: "Silva", h2: "Hughes", a1: "Costa", a2: "Reid" };
  const people = (ids: readonly (keyof typeof NAMES)[]) =>
    ids.map((id) => ({ person_id: id, full_name: NAMES[id], squad_number: null, default_position_key: null, is_captain: false, roles: [] }));

  /** The console's words after the dash, on a match of `key` folded by the engine up to `ledger`. */
  function consoleOf(key: "hockey" | "icehockey", ledger: readonly [string, Record<string, unknown>][]) {
    const sportModule = builtinModules.find((m) => m.key === key)!;
    const cfg = sportModule.configSchema.parse({});
    const pair = defaultLineupPair(sportModule.positions);
    const state = foldMatch(sportModule, cfg, pair, ledger.map(([type, payload], i) => makeEnvelope(i + 1, { type, payload })));
    const island = renderIsland(FixtureConsole, {
      fixture: { id: "f1", status: "in_play", scheduled_at: null, venue_name: null, court_name: null, round_no: 1 },
      sport: { ...sport, key, config: cfg },
      home: { ...side(pair.home.entrantId, "Westbrook"), members: people(["h1", "h2"]) },
      away: { ...side(pair.away.entrantId, "Eastfield"), members: people(["a1", "a2"]) },
      initialState: { status: "in_play", last_seq: ledger.length, summary: { headline: "0 — 0" }, state, outcome: null },
      initialEvents: ledger.map(([type, payload], i) => row(i + 1, type, payload)),
      canEdit: true,
      canOrganise: true,
      stageKind: null,
      viewerPlan: "community" as const,
    });
    const panel = island.tree().find((e: ReactElement) => e.type === ActivityPanel);
    expect(panel, "premise: the console renders its Activity list").toBeDefined();
    return { read: propsOf(panel!).resolveDetail as ActivityDetailResolver, H: pair.home.entrantId, A: pair.away.entrantId };
  }

  it("the team first, then what was recorded, for both sports", () => {
    let checked = 0;
    const field = consoleOf("hockey", [["core.start", {}]]);
    const ice = consoleOf("icehockey", [["core.start", {}]]);
    // Two matches after the end of play: this one is won, and that one is level, so overtime has begun.
    const whistles = (key: string, ...to: readonly string[]) => to.map((label): [string, Record<string, unknown>] => [`${key}.period.advance`, { to: label }]);
    const won = consoleOf("hockey", [["core.start", {}], ["hockey.goal", { by: field.H, kind: "fg" }], ...whistles("hockey", "Q2", "Q3", "Q4", "FT")]);
    const level = consoleOf("icehockey", [["core.start", {}], ...whistles("icehockey", "P2", "P3", "FT")]);
    for (const [{ read }, type, payload, says] of [
      [field, "hockey.goal", { by: field.H, person: "h1", kind: "pc" }, "Westbrook · Silva · Penalty corner"],
      [field, "hockey.goal", { by: field.A, person: "a1", kind: "og" }, "Westbrook · Costa · Own goal"],
      [field, "hockey.suspension.start", { by: field.A, class: "green", person: "a2" }, "Eastfield · Green card · Reid"],
      [field, "hockey.suspension.end", { by: field.A, class: "green", person: "a2" }, "Eastfield · Green card · Reid"],
      [field, "hockey.set_piece", { by: field.H, kind: "stroke", outcome: "scored" }, "Westbrook · Penalty stroke · Scored"],
      [field, "hockey.shot", { by: field.H, outcome: "saved", person: "h2" }, "Westbrook · Saved · Hughes"],
      [field, "hockey.shootout.attempt", { by: field.H, scored: false, void: true }, "Westbrook · Retake"],
      [field, "hockey.period.advance", { to: "Q3", at: { period: "Q2", elapsed: 900 } }, { line: "2nd quarter ended" }],
      [won, "hockey.period.advance", { to: "FT", at: { period: "Q4", elapsed: 900 } }, { line: "4th quarter ended", detail: "Full time" }],
      [ice, "icehockey.goal", { by: ice.H, person: "h1", assists: ["h2"], kind: "pp" }, "Westbrook · Silva · assists Hughes · Power play"],
      [ice, "icehockey.suspension.start", { by: ice.A, class: "minor", person: "a2" }, "Eastfield · Minor · Reid"],
      [ice, "icehockey.suspension.end", { by: ice.A, class: "minor", person: "a2" }, "Eastfield · Minor · Reid"],
      [ice, "icehockey.set_piece", { by: ice.H, kind: "ps", outcome: "saved", person: "h2" }, "Westbrook · Saved · Hughes"],
      [ice, "icehockey.shot", { by: ice.H, outcome: "saved", person: "h2" }, "Westbrook · Saved · Hughes"],
      [ice, "icehockey.shootout.attempt", { by: ice.H, scored: true, person: "h1" }, "Westbrook · Scored · Silva"],
      [level, "icehockey.period.advance", { to: "FT", at: { period: "P3", elapsed: 1200 } }, { line: "3rd period ended", detail: "Overtime" }],
    ] as const) {
      expect(read(type, payload, []), `${type} ${JSON.stringify(payload)}`).toEqual(says);
      checked += 1;
    }
    expect(checked).toBe(16);
  });
});
