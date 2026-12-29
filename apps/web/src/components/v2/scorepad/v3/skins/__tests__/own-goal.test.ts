// The own goal, once for football, hockey and ice hockey.
//
// THE RULE. The scorer taps the team that GETS the goal, then says it was an own goal: the goal stays with the team
// tapped. The engine records an own goal the other way round: `by` is the side whose player put it in, and the goal is
// credited to the opponent of `by` (football.ts and the period kernel, `applyGoal`). So the entry's `by` has to become the
// other side, and whoever was named from the tapped side no longer holds.
//
// Everything below goes through the pad's own parts: the real tile's payload, the real dock (`dockFor`, what the host
// renders), and the engine's fold with the last entry strict, which is how the server appends one. The expected score is
// the rule above, never the skin's answer.
import { describe, expect, it } from "vitest";
import { foldMatch, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import type { AnySportModule } from "@seazn/engine/sport";
import { football } from "@seazn/engine/sports/football";
import { makeEnvelope } from "@seazn/engine/testkit";
import * as footballFold from "../../__tests__/_football-fold";
import * as periodFold from "../../__tests__/_period-fold";
import { dockController } from "../../detail-dock";
import { dockFor, softCommitPlan, squadStateOf } from "../../pad-host";
import type { DockChip, DockSpec, PadHostView, SkinDefV3 } from "../../types";
import { footballSkinV3 } from "../football";
import { hockeySkinV3 } from "../hockey";
import { icehockeySkinV3 } from "../icehockey";
import { goalFor, ownGoalPayload } from "../own-goal";

type Side = "home" | "away";
type Payload = Record<string, unknown>;
type Entry = { readonly type: string; readonly payload: Payload; readonly voids?: string };

const T = (key: string, vars?: Record<string, string | number>): string => (vars === undefined ? key : `${key}(${JSON.stringify(vars)})`);
const OTHER: Record<Side, Side> = { home: "away", away: "home" };
const ENTRANT: Record<Side, string> = { home: "H", away: "A" };
const START: Entry = { type: "core.start", payload: {} };

interface Sport {
  readonly key: "football" | "hockey" | "icehockey";
  readonly module: AnySportModule;
  readonly skin: SkinDefV3<PadHostView>;
  readonly cfg: unknown;
  readonly lineups: LineupPair;
  /** The payload field that names the player, and the prefix of the chips that set it. */
  readonly person: "scorer" | "person";
}

const footballCfg = footballFold.footballCfg();
const hockeyCfg = periodFold.periodCfg(periodFold.hockey as AnySportModule);
const icehockeyCfg = periodFold.periodCfg(periodFold.icehockey as AnySportModule);
const SPORTS: readonly Sport[] = [
  { key: "football", module: football as AnySportModule, skin: footballSkinV3(T), cfg: footballCfg, lineups: footballFold.lineupsFor(footballCfg), person: "scorer" },
  { key: "hockey", module: periodFold.hockey as AnySportModule, skin: hockeySkinV3(T), cfg: hockeyCfg, lineups: periodFold.lineupsFor(periodFold.hockey as AnySportModule, hockeyCfg), person: "person" },
  { key: "icehockey", module: periodFold.icehockey as AnySportModule, skin: icehockeySkinV3(T), cfg: icehockeyCfg, lineups: periodFold.lineupsFor(periodFold.icehockey as AnySportModule, icehockeyCfg), person: "person" },
];
const FOOTBALL = SPORTS[0]!;
const HOCKEY = SPORTS[1]!;
const ICE = SPORTS[2]!;

const EMPTY_LINEUPS: LineupPair = { home: { entrantId: "H", slots: [] }, away: { entrantId: "A", slots: [] } };

/** The whole ledger folded as the server appends its last entry: strict from that one. Throws where the server refuses. */
function fold(sport: Sport, entries: readonly Entry[], lineups: LineupPair): { goals: Record<Side, number> } {
  const envelopes: EventEnvelope[] = entries.map((e, i) => makeEnvelope(i, { type: e.type, payload: e.payload }, e.voids));
  return foldMatch(sport.module as never, sport.cfg as never, lineups, envelopes, { strictFromSeq: entries.length - 1 }) as unknown as {
    goals: Record<Side, number>;
  };
}

function viewOf(sport: Sport, entries: readonly Entry[], lineups: LineupPair, band: number): PadHostView {
  const state = fold(sport, entries, lineups);
  return {
    cfg: sport.cfg,
    state,
    summary: (sport.module as { summary(s: unknown): unknown }).summary(state),
    phase: "live",
    band: band as PadHostView["band"],
    entitlements: {},
    personNames: {},
    squads: squadStateOf(state, lineups),
    events: [],
    contextOverrides: {},
    stageKind: null,
    canOrganise: true,
    entrantNames: {},
  };
}

/** The goal tile's own entry for a side. */
function tapGoal(sport: Sport, view: PadHostView, side: Side): Entry {
  const tile = sport.skin.tiles(view).find((x) => x.id === `goal-${side}`);
  if (tile === undefined || !("event" in tile.action)) throw new Error(`${sport.key}: no goal-${side} tile`);
  return { type: tile.action.event.type, payload: tile.action.event.payload as Payload };
}

function dockOf(sport: Sport, view: PadHostView, entry: Entry): DockSpec {
  const dock = dockFor(sport.skin, entry.type, view, entry.payload);
  if (dock === null) throw new Error(`${sport.key}: no dock for ${JSON.stringify(entry.payload)}`);
  return dock;
}

function chipOf(dock: DockSpec, id: string): DockChip {
  const chip = dock.chips.find((c) => c.id === id);
  if (chip === undefined) throw new Error(`no chip "${id}" among ${dock.chips.map((c) => c.id).join(", ")}`);
  return chip;
}

const answer = (sport: Sport, view: PadHostView, entry: Entry, chipId: string): Entry => ({
  ...entry,
  payload: chipOf(dockOf(sport, view, entry), chipId).mutate(entry.payload),
});

/** The players the dock offers for the goal, by the chips that name one. */
const offered = (sport: Sport, dock: DockSpec): string[] =>
  dock.chips.filter((c) => c.id.startsWith(`${sport.person}:`)).map((c) => c.id.slice(sport.person.length + 1));

/** The players a team sheet starts: the ones on the pitch at the whistle. */
const starters = (lineups: LineupPair, side: Side): string[] => lineups[side].slots.filter((s) => s.slot === "starting").map((s) => s.personId);

const goalsFor = (side: Side, n: number, against = 0): Record<Side, number> =>
  side === "home" ? { home: n, away: against } : { home: against, away: n };

describe("ownGoalPayload", () => {
  const SIDES = { home: "H", away: "A" };
  const AT = { period: "H1", elapsed: 90 };

  it("turns `by` to the other side and sets the flag, from either side, keeping the rest", () => {
    expect(ownGoalPayload({ by: "H" }, SIDES, { ownGoal: true }, ["scorer"])).toEqual({ by: "A", ownGoal: true });
    expect(ownGoalPayload({ by: "A", at: AT }, SIDES, { kind: "og" }, [])).toEqual({ by: "H", at: AT, kind: "og" });
  });

  it("drops the player already named: they play for the other team now", () => {
    expect(ownGoalPayload({ by: "H", scorer: "H-9" }, SIDES, { ownGoal: true }, ["scorer"])).toEqual({ by: "A", ownGoal: true });
  });

  it("refuses an entry whose `by` is neither side, by name", () => {
    expect(() => ownGoalPayload({ by: "X" }, SIDES, {}, [])).toThrow(/by/);
    expect(() => ownGoalPayload({}, SIDES, { ownGoal: true }, [])).toThrow(/by/);
  });

  it("leaves an entry that is an own goal already alone: a second answer never turns it back", () => {
    const once = ownGoalPayload({ by: "H" }, SIDES, { ownGoal: true }, ["scorer"]);
    const named = { ...once, scorer: "A-9" };
    expect(ownGoalPayload(named, SIDES, { ownGoal: true }, ["scorer"])).toEqual({ by: "A", ownGoal: true, scorer: "A-9" });
  });

  it("does not change the entry it is given", () => {
    const tapped = { by: "H", scorer: "H-9" };
    ownGoalPayload(tapped, SIDES, { ownGoal: true }, ["scorer"]);
    expect(tapped).toEqual({ by: "H", scorer: "H-9" });
  });
});

describe("Goal, then Own goal: the goal stays with the team tapped", () => {
  const CASES = SPORTS.flatMap((sport) =>
    (["home", "away"] as const).flatMap((side) =>
      ([0, 2] as const).flatMap((band) => [true, false].map((lineup) => ({ sport, side, band, lineup, name: sport.key, sheet: lineup ? "with line-ups" : "without line-ups" }))),
    ),
  );
  let checked = 0;

  it.each(CASES)("$name, $side tapped, band $band, $sheet", ({ sport, side, band, lineup }) => {
    const lineups = lineup ? sport.lineups : EMPTY_LINEUPS;
    const view = viewOf(sport, [START], lineups, band);
    const own = answer(sport, view, tapGoal(sport, view, side), "ownGoal");

    expect(fold(sport, [START, own], lineups).goals, `${JSON.stringify(own.payload)} credits the wrong team`).toEqual(goalsFor(side, 1));
    // Who put it in: the OTHER team's players on the pitch, at the band that asks for a name, where there is a team sheet.
    const names = offered(sport, dockOf(sport, view, own));
    expect([...names].sort()).toEqual(band >= 2 && lineup ? [...starters(lineups, OTHER[side])].sort() : []);
    if (band >= 2 && lineup) expect(names.length, "anti-vacuity: a team sheet with nobody on the pitch").toBeGreaterThan(0);
    checked += 1;
  });

  it("checked 24 cases: three sports, both sides, bands 0 and 2, with and without line-ups", () => {
    expect(checked).toBe(24);
  });
});

describe("the sequences around an own goal", () => {
  it("own goal, then Undo: nothing is left of it, and the next goal counts as tapped", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      for (const side of ["home", "away"] as const) {
        const view = viewOf(sport, [START], sport.lineups, 2);
        const own = answer(sport, view, tapGoal(sport, view, side), "ownGoal");
        // `e-1` is the own goal: `makeEnvelope` names an entry by its place in the ledger.
        const undone: Entry[] = [START, own, { type: "core.void", payload: {}, voids: "e-1" }];
        expect(fold(sport, undone, sport.lineups).goals, `${sport.key}/${side}: after Undo`).toEqual({ home: 0, away: 0 });
        const again = answer(sport, view, tapGoal(sport, view, side), "ownGoal");
        expect(fold(sport, [...undone, again], sport.lineups).goals, `${sport.key}/${side}: own goal again`).toEqual(goalsFor(side, 1));
        checked += 1;
      }
    }
    expect(checked).toBe(6);
  });

  it("own goal, then a normal goal of either team: one each, or two for the team tapped twice", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      for (const side of ["home", "away"] as const) {
        for (const next of ["home", "away"] as const) {
          const own = answer(sport, viewOf(sport, [START], sport.lineups, 2), tapGoal(sport, viewOf(sport, [START], sport.lineups, 2), side), "ownGoal");
          const view = viewOf(sport, [START, own], sport.lineups, 2);
          const tapped = tapGoal(sport, view, next);
          // Hockey cannot send a goal without its type (FIH ranks on field goals): the dock's own first answer completes it.
          const goal = dockOf(sport, view, tapped).requires === undefined ? tapped : answer(sport, view, tapped, "kind:fg");
          expect(fold(sport, [START, own, goal], sport.lineups).goals, `${sport.key}: own goal ${side}, goal ${next}`).toEqual(
            side === next ? goalsFor(side, 2) : { home: 1, away: 1 },
          );
          checked += 1;
        }
      }
    }
    expect(checked).toBe(12);
  });

  it("a scorer named first is dropped, and the player then picked is one of the other team: never a refused goal", () => {
    let checked = 0;
    // Hockey asks for the goal's type before it asks for a name, so its own goal can never follow a name.
    for (const sport of [FOOTBALL, ICE]) {
      for (const side of ["home", "away"] as const) {
        const view = viewOf(sport, [START], sport.lineups, 2);
        const tapped = tapGoal(sport, view, side);
        const named = answer(sport, view, tapped, `${sport.person}:${starters(sport.lineups, side)[1]!}`);
        const assisted = answer(sport, view, named, `assist:${starters(sport.lineups, side)[2]!}`);
        const own = answer(sport, view, assisted, "ownGoal");
        for (const field of [sport.person, "assist", "assists"]) expect(own.payload, `${sport.key}/${side}`).not.toHaveProperty(field);
        const culprit = starters(sport.lineups, OTHER[side])[0]!;
        const done = answer(sport, view, own, `${sport.person}:${culprit}`);
        expect(done.payload[sport.person]).toBe(culprit);
        expect(fold(sport, [START, done], sport.lineups).goals, `${sport.key}/${side}`).toEqual(goalsFor(side, 1));
        checked += 1;
      }
    }
    expect(checked).toBe(4);
  });

  it("whatever else the panel offers after Own goal, a tap on it leaves the goal with the team tapped", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      for (const side of ["home", "away"] as const) {
        const view = viewOf(sport, [START], sport.lineups, 2);
        const own = answer(sport, view, tapGoal(sport, view, side), "ownGoal");
        // The panel as a stored own goal opens it again (the Partial badge): a new panel, so no answer is ticked, and Own goal
        // itself can be tapped a second time.
        for (const chip of dockOf(sport, view, own).chips) {
          const after = { ...own, payload: chip.mutate(own.payload) };
          expect(fold(sport, [START, after], sport.lineups).goals, `${sport.key}/${side}: Own goal, then ${chip.id}`).toEqual(goalsFor(side, 1));
          checked += 1;
        }
      }
    }
    // Every sport offers at least its players, so three sports and two sides are far more than this.
    expect(checked).toBeGreaterThan(30);
  });

  it("football: an own goal is no penalty. One said first is dropped, and the panel does not offer it after", () => {
    const view = viewOf(FOOTBALL, [START], FOOTBALL.lineups, 2);
    const penalty = answer(FOOTBALL, view, tapGoal(FOOTBALL, view, "home"), "penalty");
    expect(penalty.payload, "premise: the penalty was said").toEqual({ by: ENTRANT.home, penalty: true });
    const own = answer(FOOTBALL, view, penalty, "ownGoal");
    expect(own.payload).toEqual({ by: ENTRANT.away, ownGoal: true });
    expect(dockOf(FOOTBALL, view, own).chips.map((c) => c.id)).not.toContain("penalty");
  });

  it("ice hockey: a power-play goal said to be an own goal is an own goal, and the panel asks its kind no more", () => {
    const view = viewOf(ICE, [START], ICE.lineups, 2);
    const powerPlay = answer(ICE, view, tapGoal(ICE, view, "home"), "kind:pp");
    const own = answer(ICE, view, powerPlay, "ownGoal");
    expect(own.payload).toEqual({ by: ENTRANT.away, kind: "og" });
    expect(dockOf(ICE, view, own).chips.filter((c) => c.id.startsWith("kind:"))).toEqual([]);
  });

  it("ice hockey: Empty net, then Own goal: an own goal has no empty net, and it stays with the team tapped", () => {
    // Only there can Empty net come first: field hockey asks for the goal's type before it offers it, and football has none.
    let checked = 0;
    for (const side of ["home", "away"] as const) {
      const view = viewOf(ICE, [START], ICE.lineups, 2);
      const emptyNet = answer(ICE, view, tapGoal(ICE, view, side), "emptyNet");
      expect(emptyNet.payload, "premise: the empty net was said").toEqual({ by: ENTRANT[side], emptyNet: true });
      const own = answer(ICE, view, emptyNet, "ownGoal");
      expect(own.payload, side).toEqual({ by: ENTRANT[OTHER[side]], kind: "og" });
      expect(fold(ICE, [START, own], ICE.lineups).goals, side).toEqual(goalsFor(side, 1));
      checked += 1;
    }
    expect(checked).toBe(2);
  });

  it.each([
    // What is said first, so that Empty net is there to begin with: field hockey asks for the type, ice hockey does not.
    ["hockey", "kind:fg"],
    ["icehockey", null],
  ] as const)("%s: Own goal, then no Empty net: the panel does not offer it, with and without line-ups", (key, first) => {
    const sport = SPORTS.find((one) => one.key === key)!;
    let checked = 0;
    for (const side of ["home", "away"] as const) {
      for (const [band, lineups] of [[2, sport.lineups], [2, EMPTY_LINEUPS], [0, sport.lineups]] as const) {
        const view = viewOf(sport, [START], lineups, band);
        const tapped = tapGoal(sport, view, side);
        const goal = first === null ? tapped : answer(sport, view, tapped, first);
        expect(dockOf(sport, view, goal).chips.map((c) => c.id), "the pair: a goal of the team's own is offered it").toContain("emptyNet");
        const own = answer(sport, view, tapped, "ownGoal");
        expect(dockOf(sport, view, own).chips.map((c) => c.id), `${side}, band ${band}`).not.toContain("emptyNet");
        checked += 1;
      }
    }
    expect(checked).toBe(6);
  });

  it("field hockey: an own goal with nobody to name has nothing left to ask, so it goes out at once", () => {
    const view = viewOf(HOCKEY, [START], EMPTY_LINEUPS, 2);
    const own = answer(HOCKEY, view, tapGoal(HOCKEY, view, "home"), "ownGoal");
    expect(softCommitPlan(dockFor(HOCKEY.skin, own.type, view, own.payload), own.payload)).toBe("send");
    // The pair: with a line-up it waits for the player's name.
    const named = viewOf(HOCKEY, [START], HOCKEY.lineups, 2);
    expect(softCommitPlan(dockFor(HOCKEY.skin, own.type, named, own.payload), own.payload)).toBe("hold");
  });

  it.each([["hockey", ["person"]], ["icehockey", ["ownGoal", "person"]]] as const)(
    "%s: an own goal with its player named: the panel shows the answer it was given, never a question with none",
    async (key, answered) => {
      const sport = SPORTS.find((one) => one.key === key)!;
      let checked = 0;
      for (const side of ["home", "away"] as const) {
        const theirs = starters(sport.lineups, OTHER[side]);
        const view = { ...viewOf(sport, [START], sport.lineups, 2), personNames: { [theirs[0]!]: "J. Smith" } };
        const tapped = tapGoal(sport, view, side);
        // Field hockey asks for the type first, and holds the goal after that. Ice hockey holds the goal as it is tapped.
        let held = key === "hockey" ? answer(sport, view, tapped, "ownGoal") : tapped;
        const panel = dockController(dockOf(sport, view, held), "held", {
          mutateHeld: async (_, change) => {
            held = { ...held, payload: change(held.payload) };
            return true;
          },
          releaseHeld: async () => {},
        })!;
        const press = async (id: string) => {
          await panel.tapChip(id);
          panel.setSpec(dockOf(sport, view, held));
        };
        if (key === "icehockey") await press("ownGoal");
        expect(panel.chips.map(({ chip }) => chip.id).filter((id) => id.startsWith("person:")), "premise: it asks who").toEqual(theirs.map((id) => `person:${id}`));
        await press(`person:${theirs[0]!}`);
        expect(panel.chips.map(({ chip, selected }) => [chip.id, chip.labelText, selected])).toEqual(
          answered.map((id) => (id === "person" ? [`person:${theirs[0]!}`, "J. Smith", true] : [id, undefined, true])),
        );
        const saved = { by: ENTRANT[OTHER[side]], kind: "og", person: theirs[0]! };
        expect(held.payload, "what is saved").toEqual(saved);
        // The answer says the same again, should it ever be pressed.
        expect(chipOf(dockOf(sport, view, held), `person:${theirs[0]!}`).mutate(held.payload)).toEqual(saved);
        expect(fold(sport, [START, held], sport.lineups).goals).toEqual(goalsFor(side, 1));
        checked += 1;
      }
      expect(checked).toBe(2);
    },
  );

  it("the list of entries names the team a goal counts for first, an own goal's too, then who put it in", () => {
    // `scorepad.attribution.<side>` is the side's name on a real screen (the host turns it into the team).
    let checked = 0;
    for (const sport of SPORTS) {
      const view = viewOf(sport, [START], sport.lineups, 2);
      const say = (entry: Entry, person: string): string[] =>
        String(
          sport.skin.activityDetail!({
            t: T,
            eventType: entry.type,
            payload: entry.payload,
            personNames: { [person]: "J. Smith" },
            cfg: view.cfg,
            state: view.state,
          } as never) ?? "",
        ).split(" · ");
      for (const side of ["home", "away"] as const) {
        const tapped = tapGoal(sport, view, side);
        const mine = starters(sport.lineups, side)[0]!;
        const theirs = starters(sport.lineups, OTHER[side])[0]!;
        const own = answer(sport, view, tapped, "ownGoal");
        const goal = { ...tapped, payload: { ...tapped.payload, [sport.person]: mine } };
        const ownNamed = { ...own, payload: { ...own.payload, [sport.person]: theirs } };
        expect(say(goal, mine), `${sport.key}/${side}: a goal`).toEqual([`scorepad.attribution.${side}`, "J. Smith"]);
        const words = say(ownNamed, theirs);
        expect(words.slice(0, 2), `${sport.key}/${side}: an own goal`).toEqual([`scorepad.attribution.${side}`, "J. Smith"]);
        expect(words[2], `${sport.key}/${side}: it says own goal`).toMatch(/ownGoal$/);
        checked += 2;
      }
      // No side to name, and never a raw id.
      expect(say({ type: tapGoal(sport, view, "home").type, payload: { by: "someone-else" } }, "nobody")).toEqual([""]);
    }
    expect(checked).toBe(12);
  });

  it("the empty case: an entry whose side is not known offers no Own goal, and every other answer still stands", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const view = viewOf(sport, [START], sport.lineups, 2);
      const type = tapGoal(sport, view, "home").type;
      for (const payload of [{ by: "someone-else" }, {}] as Payload[]) {
        const chips = dockOf(sport, view, { type, payload }).chips;
        expect(chips.map((c) => c.id), `${sport.key} ${JSON.stringify(payload)}`).not.toContain("ownGoal");
        expect(chips.length, `${sport.key}: the panel is not empty`).toBeGreaterThan(0);
        checked += 1;
      }
    }
    expect(checked).toBe(6);
  });
});

// Whose goal it is, against the engine: the team whose goals go up by one when it takes the entry.
describe("which team a goal counts for", () => {
  const FLAG = { football: { ownGoal: true }, hockey: { kind: "og" }, icehockey: { kind: "og" } } as const;
  const SIDES = ["home", "away"] as const;
  const kindsOf = (sport: Sport): readonly Payload[] =>
    sport.key === "football" ? [{}, { penalty: true }, FLAG.football] : (sport.cfg as { goalKinds: readonly string[] }).goalKinds.map((kind) => ({ kind }));
  const ROWS = SPORTS.flatMap((sport) => SIDES.flatMap((side) => kindsOf(sport).map((given) => ({ sport, name: sport.key, side, given }))));

  it.each(ROWS)("$name, by $side, $given", ({ sport, side, given }) => {
    const entry: Entry = { type: `${sport.key}.goal`, payload: { by: ENTRANT[side], ...given } };
    const [before, after] = [[START], [START, entry]].map((entries) => fold(sport, entries, EMPTY_LINEUPS).goals);
    const [credited, ...rest] = SIDES.filter((one) => after![one] === before![one] + 1);
    expect(rest, "rig: one team has one goal more").toEqual([]);
    expect(goalFor(entry.payload, FLAG[sport.key], side, OTHER[side])).toBe(credited);
    // What the phone pad's offer of a goal goes by. Football offers none.
    expect(sport.skin.phoneAddsTo?.(entry, { home: "H", away: "A" })).toBe(sport.key === "football" ? undefined : ENTRANT[credited!]);
  });

  it("covers every way to score in every sport that has an own goal, an own goal for each side among them", () => {
    expect(ROWS.length).toBeGreaterThanOrEqual(SPORTS.length * 4);
    for (const { key } of SPORTS) expect(ROWS.filter(({ name, given }) => name === key && Object.entries(FLAG[key]).every(([field, value]) => given[field] === value))).toHaveLength(2);
  });

  it("no other entry is a goal, and neither is one by nobody in the match", () => {
    for (const { key, skin } of [HOCKEY, ICE]) {
      for (const type of ["shot", "set_piece", "suspension.start"]) expect(skin.phoneAddsTo!({ type: `${key}.${type}`, payload: { by: "H", kind: "ps", outcome: "scored" } }, { home: "H", away: "A" }), type).toBeNull();
      expect(skin.phoneAddsTo!({ type: `${key}.goal`, payload: { by: "X" } }, { home: "H", away: "A" })).toBeNull();
    }
  });
});
