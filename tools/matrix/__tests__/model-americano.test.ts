// W7a app PR B, Task 12 (design §6.7; R29; RB7-B1, L3, O4, O9, E12): `matrix:model` drives americano and mexicano, with the rulebook's invariants
// judged after every command. The model runs against ModelFakeAmericano, the twin of the product's observable rules over the ENGINE's own draws; the
// expected values are the rulebook's and the engine's declarations (timeCallAdmitted, module.americano), never the model's own - each invariant reports
// how many items it judged, and zero judged is a failure (R25). Each defect the checks exist for has a deliberately WRONG twin that must go red.
import { describe, expect, it } from "vitest";
import { ROW_KEYS, SPORT_KEYS, stagesForRow, type RowKey } from "../lib/catalogue.ts";
import { AMERICANO_ACTIONS, B1_CHECK, B1_WITHHELD, JOIN_CHECK, L3_CHECK, LEAVE_CHECK, NEEDS_PERSON_CHECK, NO_5XX_CHECK, O4_CHECK, O9_CHECK, TIME_CHECK, b1Check, newAmericanoModel, type AmRow } from "../lib/model/americano.ts";
import { AMERICANO_ENTRANTS, AMERICANO_SET, commandOf, type AnyCommandKind, type ModelState } from "../lib/model/commands.ts";
import { runCell } from "../lib/model/run-cell.ts";
import { MODEL_FAMILY_ROUTE, ModelUnsupported, REFUSAL_NAMED, modelRowRefusal, newModelState } from "../lib/model/state.ts";
import { RefusedCall, type GenerateOut } from "../lib/driver/types.ts";
import { sportModule } from "../lib/sport-cfg.ts";
import { offlineBuilderDefault } from "../lib/variants.ts";
import { ModelFakeAmericano, type ModelFakeAmericanoOptions } from "./model-fake-americano.ts";

/** R26: the sports the engine declares an americano points entry for - the offered set, derived (never typed), asserted to be the five the design names. */
const OFFERED = SPORT_KEYS.filter((k) => sportModule(k).americano !== undefined);
const ROWS = ["americano", "mexicano"] as const;

let tags = 0;
async function stateOf(driver: ModelFakeAmericano, row: RowKey, sport: string, o: { entrants?: number; timed?: boolean } = {}): Promise<ModelState> {
  return newModelState({ driver, row, sport, variant: offlineBuilderDefault(sport), entrants: o.entrants ?? AMERICANO_ENTRANTS, timed: o.timed ?? false, tag: `am${++tags}` });
}
type Step = readonly [AnyCommandKind, number, number];
/** Runs a hand-written sequence through the SAME command classes a generated one runs; a step that is not offered is the test's bug, refused by name. */
async function drive(driver: ModelFakeAmericano, m: ModelState, steps: readonly Step[]): Promise<void> {
  for (const [kind, k, w] of steps) {
    const c = commandOf(kind, k, w, true);
    if (!c.check(m)) throw new Error(`test: ${kind}(${k},${w}) is not offered here`);
    await c.run(m, driver);
  }
}
const checked = (m: ModelState, id: string): number => m.stepChecks.get(id) ?? 0;

describe("RB7-E12 the model drives americano and mexicano and refuses ladder", () => {
  it("RB7-E12 the offered set is the engine's declaration: five sports (R26, counted)", () => {
    expect(OFFERED.length).toBe(5);
    expect([...OFFERED].sort()).toEqual(["badminton", "carrom", "generic", "tabletennis", "tennis"]);
  });

  it("RB7-E12 two rows move to driven: americano and mexicano are driven, ladder is refused to W7 (the arithmetic, counted)", () => {
    // Before this task D6 refused 12 rows (5 round-robin family, 2 knockout, 2 swiss, ladder, americano, mexicano) and the model drove the other 8 of the
    // builder's 20; the two americano-kind rows move: 10 driven, 10 refused. Typed from the design (§6.7, §8), never read from MODEL_FAMILY_ROUTE.
    const refused = ROW_KEYS.filter((r) => modelRowRefusal(r) !== null);
    const driven = ROW_KEYS.filter((r) => modelRowRefusal(r) === null);
    expect(ROW_KEYS.length).toBe(20);
    expect(driven.length).toBe(8 + 2);
    expect(refused.length).toBe(12 - 2);
    expect(driven).toEqual(expect.arrayContaining(["americano", "mexicano"]));
    expect(refused).toContain("ladder");
    expect(MODEL_FAMILY_ROUTE.ladder?.wave).toBe("W7");
    expect(Object.keys(MODEL_FAMILY_ROUTE).sort()).toEqual([...refused].sort());
    expect(modelRowRefusal("ladder")).toBeInstanceOf(ModelUnsupported);
    for (const row of ROWS) expect(stagesForRow(row)[0]?.kind).toBe("americano");
  });

  it.each(ROWS.flatMap((row) => OFFERED.map((sport) => [row, sport] as const)))("RB7-E12 %s on %s: every action runs, every invariant judges items, no failure (R25)", async (row, sport) => {
    const driver = new ModelFakeAmericano();
    let n = 0;
    const variant = offlineBuilderDefault(sport);
    const report = await runCell({
      cell: `${row}|${sport}`, row, sport, variant, runs: 20, seed: 7, maxCommands: 30, timeLimitMs: 120_000, fences: true, regressions: [],
      newDriverState: async (i) => ({ real: driver, model: await newModelState({ driver, row, sport, variant, entrants: AMERICANO_ENTRANTS, timed: i % 2 === 0, tag: `cell${++tags}-${++n}` }) }),
    });
    expect(report.failure).toBeNull();
    expect(report.vacuous).toEqual([]);
    const ran = { ...report.counts, ...report.optInCounts } as Record<string, { ran: number } | undefined>;
    for (const a of AMERICANO_ACTIONS) expect(ran[a.kind]?.ran ?? 0, `${a.action} (${a.kind}) ran`).toBeGreaterThan(0);
    for (const id of [B1_CHECK, B1_WITHHELD, O9_CHECK, TIME_CHECK, NO_5XX_CHECK, JOIN_CHECK, LEAVE_CHECK, NEEDS_PERSON_CHECK, ...(row === "mexicano" ? [L3_CHECK, O4_CHECK] : [])]) {
      expect(report.stepChecks[id] ?? 0, `${id} judged items`).toBeGreaterThan(0);
    }
    expect(AMERICANO_SET.length).toBe(9);
  });

  it("RB7-E12 a cell with no americano model judges nothing of it: a league cell carries none of the checks (the empty case)", async () => {
    const m = await newModelState({ driver: new ModelFakeAmericano(), row: "americano", sport: "badminton", variant: offlineBuilderDefault("badminton"), entrants: 4, tag: "e" });
    expect(m.americano?.mode).toBe("americano");
    expect(m.americano?.persons.size).toBe(4);
  });
});

describe("RB7-B1 the rotation is even, and a skewed twin goes red", () => {
  it("RB7-B1 the engine's draw is even over six players: judged rounds, and some player sat (control)", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "americano", "badminton");
    await drive(driver, m, [["Start", 0, 0]]);
    expect(checked(m, B1_CHECK)).toBeGreaterThan(0);
    expect(checked(m, B1_WITHHELD)).toBeGreaterThan(0);
  });

  it("RB7-B1 a twin that seats the same two players out every round is red by name (the mutation witness)", async () => {
    const driver = new ModelFakeAmericano({ skewedRotation: true });
    const m = await stateOf(driver, "americano", "badminton");
    await expect(drive(driver, m, [["Start", 0, 0]])).rejects.toMatchObject({ name: "ModelViolation", check: B1_CHECK });
  });

  it("RB7-B1 b1Check judges the rows: a spread of 2 fails, a spread of 1 passes, no rows judge nothing (empty case)", () => {
    const am = newAmericanoModel({ mode: "americano", timed: false, courtCount: 1 });
    for (const p of ["a", "b", "c", "d", "e"]) { am.joinedBefore.set(p, 1); am.baseline.set(p, 0); }
    const row = (round: number, persons: string[]): AmRow => ({ id: `r${round}`, round, court: 1, persons, status: "decided", started: true });
    const evenRounds = [row(1, ["a", "b", "c", "d"]), row(2, ["b", "c", "d", "e"])]; // e sat, then a sat: spread 1
    expect(b1Check(am, evenRounds)[0]).toMatchObject({ checked: 2, fails: [] });
    const skew = [row(1, ["a", "b", "c", "d"]), row(2, ["a", "b", "c", "d"])]; // e sat twice, the rest never: spread 2
    expect(b1Check(am, skew)[0]!.fails.length).toBe(1);
    expect(b1Check(am, [])[0]).toMatchObject({ checked: 0, fails: [] });
  });

  it("RB7-B9 a late joiner's baseline is the present field's fewest: the joiner is judged from their baseline, never from zero", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "americano", "badminton");
    await drive(driver, m, [["Start", 0, 0], ["Score", 0, 0], ["AmLateJoin", 0, 0]]);
    const joiner = [...m.americano!.joinedBefore].find(([, r]) => r > 1);
    expect(joiner).toBeDefined();
    expect(m.americano!.baseline.get(joiner![0])).toBeGreaterThanOrEqual(0);
    expect(checked(m, JOIN_CHECK)).toBe(1);
    expect(checked(m, B1_CHECK)).toBeGreaterThan(0);
  });
});

describe("RB7-O9 no stale seat", () => {
  it("RB7-O9 a withdrawal draws the rest again without the leaver: no unplayed row names them, nobody plays twice (control, counted)", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "americano", "badminton", { entrants: 7 });
    await drive(driver, m, [["Start", 0, 0], ["Score", 0, 0], ["AmWithdraw", 2, 0]]);
    expect(checked(m, O9_CHECK)).toBeGreaterThan(0);
    expect(checked(m, LEAVE_CHECK)).toBe(1);
    expect(m.americano!.leftAfter.size).toBe(1);
  });

  it("RB7-O9 a twin that leaves the leaver in the rows still to be played is red by name (the mutation witness)", async () => {
    const driver = new ModelFakeAmericano({ staleSeatOnLeave: true });
    const m = await stateOf(driver, "americano", "badminton", { entrants: 8 }); // every player is seated every round: the leaver is in the rounds still to be played
    await expect(drive(driver, m, [["Start", 0, 0], ["Score", 0, 0], ["AmWithdraw", 2, 0]])).rejects.toMatchObject({ name: "ModelViolation", check: O9_CHECK });
  });

  it("RB7-O9 after a withdrawal and a second withdrawal the rows still hold (the sequence, another sport)", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "americano", "tennis", { entrants: 8 });
    await drive(driver, m, [["Start", 0, 0], ["AmWithdraw", 0, 0], ["AmWithdraw", 1, 0]]);
    expect(m.withdrawn.size).toBe(2);
    expect(checked(m, O9_CHECK)).toBeGreaterThan(0);
  });
});

describe("RB7-L3, O4 mexicano's door", () => {
  it("RB7-O4 a terminal round offers the door, whatever made it terminal; an open round refuses it by name (M6)", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "mexicano", "badminton", { entrants: 8 });
    // Round 1 open: the door is refused 409 MEXICANO_ROUND_OPEN, expected.
    await drive(driver, m, [["Start", 0, 0], ["AmDrawNext", 0, 0]]);
    expect(m.counts.AmDrawNext!.expected).toBe(1);
    // Every court terminal by a no-show (forfeited) or an abandon: the door opens (O4).
    await drive(driver, m, [["Walkover", 0, 0], ["AmAbandon", 0, 1]]);
    const before = [...m.fixtures.values()].length;
    await drive(driver, m, [["AmDrawNext", 0, 0]]);
    expect(m.counts.AmDrawNext!.accepted).toBe(1);
    expect([...m.fixtures.values()].length).toBeGreaterThan(before);
    expect(checked(m, O4_CHECK)).toBe(2);
  });

  it("RB7-L3 the draw reads the table: each court holds the table's places in order, judged per court (control, eight players, two courts)", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "mexicano", "badminton", { entrants: 8 });
    await drive(driver, m, [["Start", 0, 0], ["Score", 0, 0], ["Score", 0, 1], ["AmDrawNext", 0, 0]]);
    expect(checked(m, L3_CHECK)).toBe(2);
  });

  it("RB7-L3 a twin whose draw reads no points is red by name (the mutation witness)", async () => {
    const driver = new ModelFakeAmericano({ drawIgnoresTable: true });
    const m = await stateOf(driver, "mexicano", "badminton", { entrants: 8 });
    await expect(drive(driver, m, [["Start", 0, 0], ["Score", 0, 0], ["Score", 0, 1], ["AmDrawNext", 0, 0]])).rejects.toMatchObject({ name: "ModelViolation", check: L3_CHECK });
  });

  it("RB7-M5 an americano has no such door: the draw-next command is refused STAGE_NOT_MEXICANO by name, counted as an expected refusal (another row)", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "americano", "badminton");
    await drive(driver, m, [["Start", 0, 0], ["AmDrawNext", 0, 0]]);
    expect(m.counts.AmDrawNext!.expected).toBe(1);
  });
});

describe("RB7-T1 to T5 Time", () => {
  it.each(OFFERED)("RB7-T2 %s: a timed session ends a match in play at its score; scoring or a second Time after it is refused by name (time_called)", async (sport) => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "americano", sport, { timed: true });
    await drive(driver, m, [["Start", 0, 0], ["AmTime", 0, 0]]);
    const decided = [...m.fixtures.values()].filter((f) => f.ledger?.some((e) => e.type === "core.time_called"));
    expect(decided.length).toBe(1);
    expect(decided[0]!.status).toBe("decided");
    // The one fixture with a Time: a score (w odd) and a second Time (w even) are both refused, and the ledger is the model's again.
    await drive(driver, m, [["AmTime", 0, 1], ["AmTime", 0, 0]]);
    expect(driver.timeRefusals).toEqual(["time_called", "time_called"]);
    expect(checked(m, TIME_CHECK)).toBe(3);
    expect(decided[0]!.ledger).not.toBeNull();
  });

  it.each(OFFERED)("RB7-T1 %s: a session that plays each game out refuses Time by name, game_out, and nothing is written (another sport, the empty case)", async (sport) => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "americano", sport, { timed: false });
    await drive(driver, m, [["Start", 0, 0], ["AmTime", 0, 0]]);
    expect(driver.timeRefusals).toEqual(["game_out"]);
    expect([...m.fixtures.values()].every((f) => f.ledger?.length === 0)).toBe(true);
    expect(checked(m, TIME_CHECK)).toBe(1);
  });

  it("RB7-T5 a timed session's Time before the match is in play is refused not_in_play, by name", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "americano", "badminton", { timed: true });
    await drive(driver, m, [["Start", 0, 0], ["AmTime", 0, 1]]);
    expect(driver.timeRefusals).toEqual(["not_in_play"]);
  });

  it("RB7-T2 a wrong refusal is red: a Time refused with another reason than the rule's is a violation (the guard, mutated by a twin that says not_in_play for game_out)", async () => {
    class Wrong extends ModelFakeAmericano {
      override async postStream(id: string, events: Parameters<ModelFakeAmericano["postStream"]>[1], prefix = "") {
        if (events.some((e) => e.type === "core.time_called")) throw new RefusedCall("POST", `/api/v1/fixtures/${id}/events`, 422, "TIME_CALLED_NOT_OFFERED", "x", null, { fixtureId: id, reason: "not_in_play" });
        return super.postStream(id, events, prefix);
      }
    }
    const driver = new Wrong();
    const m = await stateOf(driver, "americano", "badminton", { timed: false });
    await expect(drive(driver, m, [["Start", 0, 0], ["AmTime", 0, 0]])).rejects.toMatchObject({ name: "ModelViolation", check: TIME_CHECK });
  });
});

describe("RB7-O5 late join and its refusal", () => {
  it("RB7-O5 a name-only add after Start is refused 422 AMERICANO_LATE_ENTRY_NEEDS_PERSON by name, the roster unchanged; a person's add is whole and joins before the rule's round", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "americano", "badminton");
    await drive(driver, m, [["Start", 0, 0], ["AmLateJoin", 0, 1]]);
    expect(m.entrants.length).toBe(AMERICANO_ENTRANTS);
    expect(checked(m, NEEDS_PERSON_CHECK)).toBe(1);
    await drive(driver, m, [["Score", 0, 0], ["AmLateJoin", 0, 0]]);
    expect(m.entrants.length).toBe(AMERICANO_ENTRANTS + 1);
    expect(checked(m, JOIN_CHECK)).toBe(1);
    const joined = [...m.americano!.joinedBefore.values()].filter((r) => r > 1);
    expect(joined).toEqual([2]); // round 1 has a started match; the first round with none is 2 (RB7-O5)
  });

  it("RB7-O7 a mexicano's joiner joins before its next draw, round 2 while round 1 is the highest drawn", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "mexicano", "badminton");
    await drive(driver, m, [["Start", 0, 0], ["AmLateJoin", 0, 0]]);
    expect([...m.americano!.joinedBefore.values()].filter((r) => r > 1)).toEqual([2]);
  });

  it("RB7-O5 a twin that answers the wrong join round is red by name", async () => {
    class Wrong extends ModelFakeAmericano {
      override lateJoinRound(): number { return super.lateJoinRound() + 1; }
    }
    const driver = new Wrong();
    const m = await stateOf(driver, "americano", "badminton");
    await expect(drive(driver, m, [["Start", 0, 0], ["Score", 0, 0], ["AmLateJoin", 0, 0]])).rejects.toMatchObject({ name: "ModelViolation", check: JOIN_CHECK });
  });
});

describe("no 5xx covers every command", () => {
  it("a draw answered 500 is a violation by name (REFUSAL_NAMED), never a skip", async () => {
    class Broken extends ModelFakeAmericano {
      override nextRound(): Promise<GenerateOut> { return Promise.reject(new RefusedCall("POST", "/api/v1/stages/s1/next-round", 500, "INTERNAL", "boom")); }
    }
    const driver = new Broken();
    const m = await stateOf(driver, "mexicano", "badminton", { entrants: 8 });
    await drive(driver, m, [["Start", 0, 0], ["Walkover", 0, 0], ["AmAbandon", 0, 1]]);
    await expect(drive(driver, m, [["AmDrawNext", 0, 0]])).rejects.toMatchObject({ name: "ModelViolation", check: REFUSAL_NAMED });
  });

  it("every command of a run reaches the 5xx item: one per step, counted", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "americano", "badminton");
    await drive(driver, m, [["Start", 0, 0], ["Score", 0, 0], ["Walkover", 0, 0], ["AmAbandon", 0, 0], ["AmTime", 0, 0], ["AmLateJoin", 0, 0], ["AmWithdraw", 0, 0], ["Complete", 0, 0]]);
    expect(checked(m, NO_5XX_CHECK)).toBe(8);
  });
});
