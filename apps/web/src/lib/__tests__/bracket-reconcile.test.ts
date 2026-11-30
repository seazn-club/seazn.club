// W4 app-A Task 8 (FX-G2; spec 2026-11-04 §6.5): the shared position-keyed reconcile's PURE half — the planner that says
// whether a Generate over a bracket that already has lines changes nothing, places and vacates in place, or regenerates,
// and RB4-L4's choice of which bye a newcomer takes. The DB half (the surgeries and the driver) is
// server/usecases/__tests__/bracket-reconcile.test.ts.
//
// Expected values: a bracket's role keys come from the ENGINE's own bracket (`engineBracketRows`, pre-flight R9); the
// bye choice from the shared RB4-L4 oracle (`rb4-l4-oracle.ts`, controller ruling 3), never from the code under test.
import { describe, expect, it } from "vitest";
import {
  DOUBLE_ELIM_IDENTITY,
  KNOCKOUT_IDENTITY,
  chooseByeLine,
  doubleElimLines,
  knockoutLines,
  knockoutUpdateDrawOffered,
  RECONCILING_BRACKET_KINDS,
  isReconcilingBracketKind,
  planReconcile,
  type LineIdentity,
  type SeatRef,
} from "@/lib/bracket-reconcile";
import { generate } from "@/server/usecases/stages/generators";
import { ROOT_KNOCKOUT_KINDS } from "@/lib/open-entry-stages";
import { isStoredVoidLine } from "@/lib/bye-line";
import { matchesBegun, type MatchLineRow } from "@/lib/run-sheet-groups";
import { expectedDeRoles } from "./double-elim-roles";
import { engineBracketRows } from "./engine-bracket-rows";
import { engineLineDrawPosition, rb4L4ExpectedLine, type StoredByeLine } from "./rb4-l4-oracle";

interface Toy {
  id: string;
  k: string;
}
const TOY: LineIdentity<Toy> = { key: (l) => l.k };
const toys = (...keys: string[]): Toy[] => keys.map((k, i) => ({ id: `l${i}`, k }));
const roster = (active: string[], seated: [string, SeatRef][]) => ({ active: new Set(active), seated: new Map(seated) });
const seat = (lineId: string, s: "home" | "away"): SeatRef => ({ lineId, seat: s });

describe("planReconcile (toy identity)", () => {
  const ids = { existing: TOY, fresh: TOY };
  it("equal key sets and an equal roster: noop", () => {
    expect(planReconcile(toys("a", "b"), toys("b", "a"), ids, roster(["x", "y"], [["x", seat("l0", "home")], ["y", seat("l0", "away")]]))).toEqual({
      kind: "noop",
    });
  });
  it("equal key sets, a newcomer: in place, the newcomer to place", () => {
    expect(planReconcile(toys("a"), toys("a"), ids, roster(["x", "y", "z"], [["x", seat("l0", "home")], ["y", seat("l0", "away")]]))).toEqual({
      kind: "in_place",
      place: ["z"],
      vacate: [],
    });
  });
  it("equal key sets, a seated entrant no longer active: in place, that seat to vacate", () => {
    expect(planReconcile(toys("a"), toys("a"), ids, roster(["x"], [["x", seat("l0", "home")], ["y", seat("l0", "away")]]))).toEqual({
      kind: "in_place",
      place: [],
      vacate: [seat("l0", "away")],
    });
  });
  it("both at once, newcomers in the roster's own order (the draw's)", () => {
    expect(
      planReconcile(toys("a", "b"), toys("a", "b"), ids, roster(["w", "x", "v"], [["x", seat("l0", "home")], ["y", seat("l1", "away")]])),
    ).toEqual({ kind: "in_place", place: ["w", "v"], vacate: [seat("l1", "away")] });
  });
  it("a fresh set that grows, shrinks or differs: regenerate (the shape moved)", () => {
    const r = roster(["x"], [["x", seat("l0", "home")]]);
    let checked = 0;
    for (const [before, after] of [
      [["a"], ["a", "b"]],
      [["a", "b"], ["a"]],
      [["a", "b"], ["a", "c"]],
      [[], ["a"]],
    ] as const) {
      expect(planReconcile(toys(...before), toys(...after), ids, r), `${before} → ${after}`).toEqual({ kind: "regenerate" });
      checked++;
    }
    expect(checked).toBe(4);
  });
  it("a repeated key on either side is no identity: regenerate, never a guess", () => {
    const r = roster(["x"], [["x", seat("l0", "home")]]);
    expect(planReconcile(toys("a", "a"), toys("a"), ids, r)).toEqual({ kind: "regenerate" });
    expect(planReconcile(toys("a"), toys("a", "a"), ids, r)).toEqual({ kind: "regenerate" });
  });
});

describe("planReconcile (KNOCKOUT_IDENTITY over the engine's brackets)", () => {
  const ids = { existing: KNOCKOUT_IDENTITY, fresh: KNOCKOUT_IDENTITY };
  const lines = (n: number, thirdPlace: boolean) => knockoutLines(engineBracketRows(n, thirdPlace));
  const unchanged = roster(["x"], [["x", seat("l0", "home")]]);
  it("within a power of two the role keys agree (6 → 7, 7 → 6, 5 → 8), across one they do not (8 → 9, 9 → 8, 4 → 5), with or without a third place", () => {
    let checked = 0;
    let refused = 0;
    for (const thirdPlace of [false, true]) {
      for (const [from, to, same] of [
        [6, 7, true],
        [7, 6, true],
        [5, 8, true],
        [8, 9, false],
        [9, 8, false],
        [4, 5, false],
        [3, 2, false],
      ] as const) {
        // Engine 5.0.0 (X-TP-5): a third place needs two real semi-finals, so [3, 2] has none to draw with it - the engine
        // refuses (asserted below), and that pair is checked without a third place only.
        if (thirdPlace && (from < 4 || to < 4)) {
          refused++;
          continue;
        }
        // The premise, from the engine: the same size ⇔ the same number of lines.
        expect(lines(from, thirdPlace).length === lines(to, thirdPlace).length, `premise ${from} → ${to}`).toBe(same);
        const plan = planReconcile(lines(from, thirdPlace), lines(to, thirdPlace), ids, unchanged);
        expect(plan.kind, `${from} → ${to} third place ${thirdPlace}`).toBe(same ? "noop" : "regenerate");
        checked++;
      }
    }
    expect(checked).toBe(13);
    expect(refused, "anti-vacuity: the pair a third place cannot be drawn for was reached").toBe(1);
    for (const n of [2, 3]) {
      expect(() => engineBracketRows(n, true), `${n} entrants with a third place`).toThrow(/two real semi-finals/);
    }
  });
  it("knockoutLines keys each side against its own final, and an empty side is empty", () => {
    expect(knockoutLines([])).toEqual([]);
    const eight = knockoutLines(engineBracketRows(8, true));
    const final = eight.find((l) => KNOCKOUT_IDENTITY.key(l) === ":0:1");
    expect(final?.ext_key, "the final's role key is the engine's final").toBe(engineBracketRows(8, true).find((r) => r.isFinal)!.ext_key);
    expect(eight.filter((l) => KNOCKOUT_IDENTITY.key(l) === ":3p").length).toBe(1);
  });
});

describe("chooseByeLine — RB4-L4 (the lowest-seeded holder's bye, ties by the later draw position)", () => {
  /** The candidates as the server reads them, the draw position from the engine (the oracle's own reader). */
  const candidates = (size: number, lines: StoredByeLine[]) =>
    lines.map((l) => ({ lineId: l.lineId, holderId: l.holderId, drawPosition: engineLineDrawPosition(size, l.seq) }));

  it("two unseeded holders: the LATER draw position — not the first bye (the differential case)", () => {
    // A field of six in a bracket of eight: the byes sit on round-1 lines 1 and 4 (the engine's fold).
    const stored: StoredByeLine[] = [
      { lineId: "L1", holderId: "a", seq: 1 },
      { lineId: "L4", holderId: "b", seq: 4 },
    ];
    const seeds = new Map<string, number | null>([["a", null], ["b", null]]);
    const want = rb4L4ExpectedLine(stored, seeds, 4);
    expect(want, "premise: the oracle's answer is not the first bye").toBe("L4");
    expect(chooseByeLine(candidates(8, stored), seeds)).toBe(want);
  });

  it("a seeded and an unseeded holder: the unseeded one's line, whatever the draw position", () => {
    const stored: StoredByeLine[] = [
      { lineId: "L1", holderId: "a", seq: 1 },
      { lineId: "L4", holderId: "b", seq: 4 },
    ];
    const seeds = new Map<string, number | null>([["a", null], ["b", 2]]);
    const want = rb4L4ExpectedLine(stored, seeds, 4);
    expect(want, "premise: the seed outranks the draw position here").toBe("L1");
    expect(chooseByeLine(candidates(8, stored), seeds)).toBe(want);
  });

  it("two seeded holders: the larger seed number; every shape of a field of five agrees with the oracle", () => {
    let checked = 0;
    const stored: StoredByeLine[] = [
      { lineId: "L1", holderId: "a", seq: 1 },
      { lineId: "L3", holderId: "c", seq: 3 },
      { lineId: "L4", holderId: "b", seq: 4 },
    ];
    for (const seedA of [null, 1, 2, 3])
      for (const seedB of [null, 1, 2, 3])
        for (const seedC of [null, 1, 2, 3]) {
          const seeds = new Map<string, number | null>([["a", seedA], ["b", seedB], ["c", seedC]]);
          expect(chooseByeLine(candidates(8, stored), seeds), JSON.stringify([...seeds])).toBe(rb4L4ExpectedLine(stored, seeds, 4));
          checked++;
        }
    expect(checked, "anti-vacuity: seed combinations judged").toBe(64);
  });

  it("no bye line left: null; a holder with no seed given is refused by name (a caller's bug, never a guess)", () => {
    expect(chooseByeLine([], new Map())).toBeNull();
    expect(() => chooseByeLine([{ lineId: "L1", holderId: "ghost", drawPosition: 1 }], new Map())).toThrow(/ghost/);
  });
});

// W4 B2 fix round 1 (item 6, controller ruling): before the DIVISION starts, a ROOT knockout with lines whose active roster
// differs from its seats offers Generate ("Update draw"); once the division has started it is hidden (D8-1). Stated from the
// ruling: each condition is flipped on its own from the one offering state, and each flip hides it.
describe("knockoutUpdateDrawOffered", () => {
  const offering: Parameters<typeof knockoutUpdateDrawOffered>[0] = {
    stage: { kind: "knockout", progression: null, config: { thirdPlace: false } },
    divisionStatus: "setup",
    fixtureCount: 7,
    matchesBegun: 0,
    rosterDrifted: true,
  };
  it("a root knockout with lines, before Start, whose roster moved: offered", () => {
    expect(knockoutUpdateDrawOffered(offering)).toBe(true);
  });
  it("each condition flipped alone hides it (another kind, a fed stage, a fed field, a started division, no lines, no drift)", () => {
    const flips: [string, typeof offering][] = [
      ["a league", { ...offering, stage: { ...offering.stage, kind: "league" } }],
      ["a stepladder (a late-entry kind with no reconcile)", { ...offering, stage: { ...offering.stage, kind: "stepladder" } }],
      ["a page playoff (a late-entry kind with no reconcile)", { ...offering, stage: { ...offering.stage, kind: "page_playoff" } }],
      ["a knockout fed by an earlier stage", { ...offering, stage: { ...offering.stage, progression: { from: "s0" } as never } }],
      ["a knockout with a stored qualified field", { ...offering, stage: { ...offering.stage, config: { qualified: ["a", "b"] } } }],
      ["a division in play", { ...offering, divisionStatus: "active" }],
      ["a finished division", { ...offering, divisionStatus: "completed" }],
      ["a division status the panel does not know", { ...offering, divisionStatus: undefined as never }],
      ["no lines yet (a first Generate is the ordinary one)", { ...offering, fixtureCount: 0 }],
      ["the roster unchanged", { ...offering, rosterDrifted: false }],
      ["a real match (byes out) already begun", { ...offering, matchesBegun: 1 }],
    ];
    let checked = 0;
    for (const [why, input] of flips) {
      expect(knockoutUpdateDrawOffered(input), why).toBe(false);
      checked++;
    }
    expect(checked).toBe(11);
  });

  // W6 Task 12b (review I1): a double elimination reconciles like a knockout, so Update draw is offered for one; the same flips hide it.
  it("W6 a root double elimination with lines, before Start, whose roster moved: offered; each condition flipped alone hides it", () => {
    const de: typeof offering = { ...offering, stage: { kind: "double_elim", progression: null, config: {} }, fixtureCount: 14 };
    expect(knockoutUpdateDrawOffered(de), "differential: today false for every kind but a knockout").toBe(true);
    const flips: [string, typeof de][] = [
      ["fed by an earlier stage", { ...de, stage: { ...de.stage, progression: { from: "s0" } as never } }],
      ["a stored qualified field (RB6-L1: a fed bracket is closed)", { ...de, stage: { ...de.stage, config: { qualified: ["a", "b"] } } }],
      ["a division in play", { ...de, divisionStatus: "active" }],
      ["no lines yet", { ...de, fixtureCount: 0 }],
      ["the roster unchanged", { ...de, rosterDrifted: false }],
      ["a real match already begun", { ...de, matchesBegun: 1 }],
    ];
    for (const [why, input] of flips) expect(knockoutUpdateDrawOffered(input), why).toBe(false);
    expect(flips.length, "anti-vacuity").toBe(6);
  });
});

// W6 Task 12b: the ONE list of kinds whose root bracket reconciles, read by Generate's branch, Start's roster_drift, the drift read and the desk.
describe("W6 isReconcilingBracketKind", () => {
  it("names the knockout and the double elimination, and no other stage kind", () => {
    expect([...RECONCILING_BRACKET_KINDS].sort()).toEqual(["double_elim", "knockout"]);
    const others = ["league", "group", "swiss", "stepladder", "page_playoff", "ladder", "americano", "chess_match"];
    for (const kind of RECONCILING_BRACKET_KINDS) expect(isReconcilingBracketKind(kind), kind).toBe(true);
    for (const kind of others) expect(isReconcilingBracketKind(kind), kind).toBe(false);
    expect(others.length, "anti-vacuity").toBeGreaterThan(0);
  });
  it("every reconciling kind is a root knockout kind for late entry (a reconcile that late entry did not know would be a silent hole)", () => {
    expect(RECONCILING_BRACKET_KINDS.length, "anti-vacuity").toBeGreaterThan(0);
    for (const kind of RECONCILING_BRACKET_KINDS) expect(ROOT_KNOCKOUT_KINDS, kind).toContain(kind);
  });
});

// W6 Task 12b (review I1): the desk's "has a match begun" count must not read a stored void line as one.
describe("W6 matchesBegun and isStoredVoidLine", () => {
  const line = (over: Partial<MatchLineRow>): MatchLineRow => ({
    status: "scheduled", outcome: null, home_entrant_id: "a", away_entrant_id: "b", home_slot_label: null, away_slot_label: null, ext_key: "wb-r0-i0", ...over,
  });
  const VOID = { status: "abandoned", outcome: null, home_entrant_id: null, away_entrant_id: null, ext_key: "lb-r0-i1" } as const;
  it("a draw-dead void line is not a begun match; a played, a live, and a result-bearing abandoned one are", () => {
    const rows = [
      line({}), // a match still to play
      line({ ...VOID }), // the void line
      line({ status: "decided", outcome: { kind: "result" } as never }),
      line({ status: "in_play" }),
      line({ status: "abandoned", outcome: { kind: "result" } as never }), // an abandon that carries a result
      line({ status: "abandoned", outcome: null, home_entrant_id: "a", away_entrant_id: "b" }), // an abandon with seats: someone started it
    ];
    expect(matchesBegun(rows), "differential: today the void line counted too (4 + 1)").toBe(4);
    expect(matchesBegun([line({ ...VOID })]), "a stage with only a void line").toBe(0);
    expect(matchesBegun([]), "the empty stage").toBe(0);
  });
  it("isStoredVoidLine reads exactly: abandoned, no outcome, nobody on it", () => {
    expect(isStoredVoidLine(VOID)).toBe(true);
    const flips: Record<string, Partial<Parameters<typeof isStoredVoidLine>[0]>> = {
      "a scheduled line": { status: "scheduled" },
      "an outcome": { outcome: { kind: "award" } },
      "a home seat": { home_entrant_id: "a" },
      "an away seat": { away_entrant_id: "b" },
    };
    for (const [why, over] of Object.entries(flips)) expect(isStoredVoidLine({ ...VOID, ...over }), why).toBe(false);
    expect(Object.keys(flips).length, "anti-vacuity").toBe(4);
  });
});

// W6 app PR A Task 12 (MB-007, MB-010): the double elimination's line identity is its LANE ROLE - the one Rebuild carries slots by - so the
// planner answers noop / in place for a roster change in the same frame and regenerate for a frame that moved. Rows are the app's own stored
// numbering (`generate` through `bracketToGen`); expected role keys come from the stored `ext_key` alone (`expectedDeRoles`), never from the key
// function under test. single-sport: none - a bracket's shape reads no sport field.
describe("W6 double elimination reconcile identity", () => {
  const deRows = (n: number) =>
    generate("double_elim", { bracketReset: false }, Array.from({ length: n }, (_, i) => ({ id: `e${i + 1}`, seed: i + 1 })) as never, new Map()).map((g) => ({
      pool_id: null as string | null,
      round_no: g.roundNo,
      seq_in_round: g.seqInRound,
      ext_key: g.extKey,
    }));
  const idsOf = { existing: DOUBLE_ELIM_IDENTITY, fresh: DOUBLE_ELIM_IDENTITY };

  it("W6 the empty case first: no lines stamp to no lines", () => {
    expect(doubleElimLines([])).toEqual([]);
  });

  it("W6 every line's identity is its stored lane role", () => {
    let checked = 0;
    for (const n of [2, 3, 4, 5, 8, 9, 16]) {
      const rows = deRows(n);
      const want = expectedDeRoles(rows);
      for (const l of doubleElimLines(rows)) {
        expect(DOUBLE_ELIM_IDENTITY.key(l), `n=${n} ${l.ext_key}`).toBe(want.get(l.ext_key!));
        checked++;
      }
    }
    expect(checked, "anti-vacuity: lines keyed").toBeGreaterThan(40);
  });

  it("W6 a roster change inside one frame is in place; a frame that moved is regenerate; an unchanged roster is noop", () => {
    const seatedAll = (n: number): [string, SeatRef][] => Array.from({ length: n }, (_, i) => [`e${i + 1}`, { lineId: "l", seat: "home" as const }]);
    const active = (n: number) => new Set(Array.from({ length: n }, (_, i) => `e${i + 1}`));
    let checked = 0;
    // 5 -> 6, 5 -> 7, 3 -> 4 and 7 -> 8 stay in their frame (8, 8, 4, 8); 4 -> 5, 2 -> 3, 8 -> 9, 16 -> 17 do not.
    for (const [from, to, kind] of [
      [5, 6, "in_place"],
      [5, 7, "in_place"],
      [3, 4, "in_place"],
      [7, 8, "in_place"],
      [4, 5, "regenerate"],
      [2, 3, "regenerate"],
      [8, 9, "regenerate"],
      [16, 17, "regenerate"],
      [5, 5, "noop"],
    ] as const) {
      const plan = planReconcile(doubleElimLines(deRows(from)), doubleElimLines(deRows(to)), idsOf, { active: active(to), seated: new Map(seatedAll(from)) });
      expect(plan.kind, `${from} -> ${to}`).toBe(kind);
      checked++;
    }
    expect(checked, "anti-vacuity: every case driven").toBe(9);
  });
});
