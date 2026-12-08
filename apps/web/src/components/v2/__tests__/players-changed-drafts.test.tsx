// W7a app PR B, pad gate review M-3: the organiser's console is mounted afresh when its match gets other players. What they had typed into Lineup and Match
// rules and not saved is still theirs: it comes back, with its panel, or the notice says it could not. The real gate, the real editors, the real console.
import { afterEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ComponentProps, type ReactNode } from "react";
import { moduleFor } from "@/lib/rule-scope";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { FixtureConsole, type SideInfo } from "@/components/v2/fixture-console";
import { LineupEditor } from "@/components/v2/lineup-editor";
import { MatchRulesBlock, type MatchRulesBlockProps } from "@/components/v2/match-rules-block";
import { PlayersChangedGate } from "@/components/v2/players-changed-gate";

vi.mock("next/navigation", () => ({ useRouter: () => ROUTER, usePathname: () => "/", useSearchParams: () => new URLSearchParams("") }));
const ROUTER = { refresh: vi.fn(), push: vi.fn() };

const CHECK = "The players in this match have changed. Check the names before you score.";
const DROPPED = "The lineup you had not saved for Ajax is gone: they no longer play this match.";
const undo: (() => void)[] = [];
afterEach(() => {
  for (const f of undo.splice(0)) f();
});

/** The gate as the match page mounts it. What it hands down is routed by hand at every render: the harness renders one component at a time. */
function openGate() {
  const at = (home: string | null, fixtureId = "m1", away = "away") => ({ fixtureId, home, away, children: "CONSOLE" as ReactNode });
  const island = renderIsland(PlayersChangedGate, at("ajax"));
  const route = () => {
    for (const e of island.tree()) {
      if (!("value" in propsOf(e)) || !isValidElement(e)) continue;
      const context = e.type as unknown as { _currentValue: unknown };
      const before = context._currentValue;
      context._currentValue = propsOf(e).value;
      undo.push(() => void (context._currentValue = before));
    }
  };
  route();
  return {
    /** The page comes back with `home` in the match: the screens under the gate leave, and the next ones are mounted under what it hands down now. */
    become: (home: string | null, fixtureId?: string, away?: string) => (island.rerender(at(home, fixtureId, away)), route()),
    says: () => {
      const notice = island.tree().find((e) => propsOf(e)["data-testid"] === "players-changed");
      return notice === undefined ? null : textOf(propsOf(notice).children as ReactNode).replace("Got it", "").trim();
    },
    dismiss: () => (propsOf(island.tree().find((e) => e.type === "button")!).onClick as () => void)(),
  };
}

const person = (n: number) => ({ person_id: `p${n}`, full_name: `Player ${n}`, squad_number: n, default_position_key: null, is_captain: false, roles: [] });
const side = (id: string, name: string): SideInfo => ({ id, name, kind: "team", members: [person(1), person(2), person(3)], lineup: [] });
const AJAX = side("ajax", "Ajax");

function openLineup(of: SideInfo = AJAX, fixtureId = "m1") {
  const dirty: boolean[] = [];
  const island = renderIsland(LineupEditor, {
    fixtureId, side: of, positionGroups: [], roles: [], lineupSize: 2, canEdit: true, onSaved: () => {}, onDirtyChange: (d: boolean) => void dirty.push(d),
  });
  const rows = () => island.tree().filter((e) => typeof propsOf(e).onAction === "function");
  return {
    names: () => rows().map((e) => (propsOf(e).s as { full_name: string }).full_name),
    removeFirst: () => (propsOf(rows()[0]!).onAction as (a: unknown) => void)({ type: "remove" }),
    dirty: () => dirty.at(-1),
    leave: () => island.unmount(),
  };
}
const ALL = ["Player 1", "Player 2", "Player 3"];

describe("an unsaved lineup", () => {
  it("is there again when the other side changed, still unsaved, in the same match or its court's new one", () => {
    for (const next of ["m1", "m2"]) {
      const gate = openGate();
      const before = openLineup(side("away", "Feyenoord"));
      expect(before.names(), "premise").toEqual(ALL);
      before.removeFirst();
      gate.become("psv", next);
      before.leave();
      const after = openLineup(side("away", "Feyenoord"), next);
      expect([after.names(), after.dirty(), gate.says()]).toEqual([["Player 2", "Player 3"], true, CHECK]);
    }
    const gate = openGate();
    const before = openLineup();
    before.removeFirst();
    gate.become("ajax", "m1", "psv");
    before.leave();
    expect([openLineup().names(), gate.says()], "the home side's, when the away side changed").toEqual([["Player 2", "Player 3"], CHECK]);
  });

  it("of the side that left is gone, and the notice says whose, once", () => {
    const gate = openGate();
    const before = openLineup();
    before.removeFirst();
    gate.become("psv");
    before.leave();
    expect(gate.says()).toBe(`${CHECK} ${DROPPED}`);
    expect(openLineup(side("psv", "PSV")).names(), "the new side starts from its own").toEqual(ALL);
    gate.dismiss();
    gate.become("twente");
    expect(gate.says(), "a later change does not say it again").toBe(CHECK);
    gate.become("ajax", "m2");
    expect(openLineup(AJAX, "m2").names(), "nor does it bring the draft back").toEqual(ALL);
  });

  it("of a side whose place is empty now is said too, though nobody has come in yet", () => {
    const gate = openGate();
    const before = openLineup();
    before.removeFirst();
    gate.become(null);
    before.leave();
    expect(gate.says()).toBe(`${CHECK} ${DROPPED}`);
  });

  it("nobody touched, or thrown away by the organiser, is not brought back", () => {
    const gate = openGate();
    openLineup().leave();
    const edited = openLineup();
    edited.removeFirst();
    edited.leave();
    expect(openLineup().names(), "Discard mounts the editor afresh on the same players: from the saved lineup").toEqual(ALL);
    gate.become("psv");
    expect(gate.says()).toBe(CHECK);
  });
});

const badminton = moduleFor("badminton")!;
const stage = badminton.configSchema.parse(Object.values(badminton.variants)[0]) as Record<string, unknown>;
function openRules(over: Partial<MatchRulesBlockProps> = {}) {
  const props: MatchRulesBlockProps = {
    fixtureId: "m1", sportKey: "badminton", stageKind: "league", variant: null, stageLine: "", stageResolved: stage, effective: stage, effectiveLine: "", override: null,
    state: "unstarted", cancelled: false, ...over,
  };
  const body = MatchRulesBlock(props);
  const island = renderIsland(body.type as (p: MatchRulesBlockProps) => ReactNode, body.props as MatchRulesBlockProps);
  const bestOf = () => island.tree().find((e) => (propsOf(e).field as { key?: string } | undefined)?.key === "bestOf");
  const byId = (id: string) => island.tree().find((e) => propsOf(e)["data-testid"] === id);
  return {
    bestOf: () => (bestOf() === undefined ? null : propsOf(bestOf()!).value),
    type: (v: string) => (propsOf(bestOf()!).onEdit as (v: string) => void)(v),
    click: (id: string) => (propsOf(byId(id)!).onClick as () => void)(),
    canSave: () => propsOf(byId("match-rules-save")!).disabled === false,
    leave: () => island.unmount(),
  };
}

describe("an unsaved match format", () => {
  it("is there again, still unsaved, in the same match or its court's new one", () => {
    const gate = openGate();
    const before = openRules();
    expect(before.bestOf(), "premise: not the value typed below").not.toBe("1");
    before.type("1");
    gate.become("psv", "m2");
    before.leave();
    const after = openRules({ fixtureId: "m2" });
    expect([after.bestOf(), after.canSave(), gate.says()]).toEqual(["1", true, CHECK]);
  });

  it("a correction of a live match comes back open", () => {
    const gate = openGate();
    const before = openRules({ state: "live" });
    before.click("match-rules-correct");
    before.type("1");
    gate.become("psv");
    before.leave();
    expect(openRules({ state: "live" }).bestOf()).toBe("1");
  });

  it("typed over another format, or for a match in another state, is not brought back; nor is one nobody changed, or one taken back", () => {
    const opened = openRules().bestOf();
    for (const [over, act] of [
      [{ stageResolved: { ...stage, bestOf: 5 }, effective: stage }, "1"], [{ state: "locked" }, "1"], [{}, null], [{}, "back"],
    ] as const) {
      const gate = openGate();
      const before = openRules();
      if (act !== null) before.type("1");
      if (act === "back") before.type(String(opened));
      gate.become("psv");
      before.leave();
      const after = openRules(over as Partial<MatchRulesBlockProps>);
      expect(after.bestOf(), JSON.stringify([Object.keys(over), act])).toBe("state" in over ? null : opened);
    }
  });

  it("a form nobody touched opens at the new match's own format", () => {
    const gate = openGate();
    const before = openRules();
    gate.become("psv", "m2");
    before.leave();
    const after = openRules({ fixtureId: "m2", override: { bestOf: 1 }, effective: { ...stage, bestOf: 1 } });
    expect([after.bestOf(), after.canSave()]).toEqual(["1", false]);
  });

  it("a new answer for the same players still re-seeds the form", () => {
    openGate();
    const before = openRules();
    const opened = before.bestOf();
    before.type("1");
    before.leave();
    expect(openRules().bestOf()).toBe(opened);
  });
});

describe("the panel the organiser had open", () => {
  type P = ComponentProps<typeof FixtureConsole>;
  const open = () => {
    const island = renderIsland(FixtureConsole, {
      fixture: { id: "m1", status: "scheduled", scheduled_at: null, venue_name: null, court_name: null, round_no: 1 },
      sport: { key: "football", config: {}, scorerLabel: "Scorer", positionGroups: [], roles: [], lineupSize: 11, benchMax: 5 },
      home: AJAX, away: side("away", "Feyenoord"), initialState: { status: "scheduled", last_seq: 0, summary: null, state: null, outcome: null }, initialEvents: [],
      canEdit: true, canOrganise: true, stageKind: "league", deviceHandover: true, stream: { mode: "stop-only" }, matchFormatLine: "2 x 45", viewerPlan: "community",
    } as P);
    const panels = () => island.tree().filter((e) => typeof e.type === "function" && typeof propsOf(e).panel === "string");
    return {
      press: (key: string) => {
        const button = panels().find((e) => propsOf(e).panel === key && propsOf(e).closeLabel === undefined)!;
        ((propsOf(button).onClick ?? propsOf(button).onToggle) as () => void)();
      },
      shown: () => panels().filter((e) => typeof propsOf(e).closeLabel === "string" && propsOf(e).hidden !== true).map((e) => propsOf(e).panel),
      leave: () => island.unmount(),
    };
  };

  it.each([["lineup", ["lineup"]], ["rules", ["rules"]], ["handover", []], ["actions", []]])("%s: opens again as %j", (key, shown) => {
    const gate = openGate();
    const before = open();
    before.press(key);
    expect(before.shown(), "premise").toEqual([key]);
    gate.become("psv");
    before.leave();
    expect(open().shown()).toEqual(shown);
  });
});
