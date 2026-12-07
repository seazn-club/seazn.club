// W7a app PR B, Task 12 (design §6.7; R29; RB7-B1, L3, O4, O9, E12): `matrix:model` drives americano and mexicano, with the rulebook's invariants
// judged after every command. The model runs against ModelFakeAmericano, the twin of the product's observable rules over the ENGINE's own draws; the
// expected values are the rulebook's and the engine's declarations (timeCallAdmitted, module.americano), never the model's own - each invariant reports
// how many items it judged, and zero judged is a failure (R25). Each defect the checks exist for has a deliberately WRONG twin that must go red.
import { describe, expect, it } from "vitest";
import { ROW_KEYS, SPORT_KEYS, stagesForRow, type RowKey } from "../lib/catalogue.ts";
import { AMERICANO_CHECKS, AMERICANO_ACTIONS, MEXICANO_CHECKS, B1_ABSTAINED, B1_CHECK, B1_WITHHELD, B6_AFTER_START, B6_CHECK, COURTS_CHECK, JOIN_CHECK, L3_CHECK, LEAVE_CHECK, NEEDS_PERSON_CHECK, NEVER_IN_FIELD, NO_5XX_CHECK, SHAPE_EXACT_EIGHT, SHAPE_ONE_COURT_MEXICANO, SHAPE_SPARE, O4_CHECK, O9_CHECK, TIME_CHECK, b1Check, drawChecks, l3Check, newAmericanoModel, type AmRow } from "../lib/model/americano.ts";
import { AMERICANO_ENTRANTS, COMMAND_KINDS, americanoRun, commandOf, type AnyCommandKind, type ModelState } from "../lib/model/commands.ts";
import { runCell, vacuityOf } from "../lib/model/run-cell.ts";
import { MODEL_FAMILY_ROUTE, ModelUnsupported, americanoStageRules, modelRowRefusal, newModelState } from "../lib/model/state.ts";
import { RefusedCall, type EntrantRow, type GenerateOut } from "../lib/driver/types.ts";
import { ModelFakeDriver } from "./model-fake-driver.ts";
import { resolveSportCfg, sportModule } from "../lib/sport-cfg.ts";
import { offlineBuilderDefault } from "../lib/variants.ts";
import { ModelFakeAmericano } from "./model-fake-americano.ts";
import { appendFileSync } from "node:fs";

/** R26: the sports the engine declares an americano points entry for - the offered set, derived (never typed), asserted to be the five the design names. */
const OFFERED = SPORT_KEYS.filter((k) => sportModule(k).americano !== undefined);
const ROWS = ["americano", "mexicano"] as const;

let tags = 0;
async function stateOf(driver: ModelFakeAmericano, row: RowKey, sport: string, o: { entrants?: number; timed?: boolean; courts?: number } = {}): Promise<ModelState> {
  return newModelState({ driver, row, sport, variant: offlineBuilderDefault(sport), entrants: o.entrants ?? AMERICANO_ENTRANTS, timed: o.timed ?? false, ...(o.courts !== undefined ? { courts: o.courts } : {}), tag: `am${++tags}` });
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
      newDriverState: async (_i, field) => ({ real: driver, model: await newModelState({ driver, row, sport, variant, entrants: americanoRun(field).entrants, timed: americanoRun(field).timed, ...(americanoRun(field).courts !== undefined ? { courts: americanoRun(field).courts } : {}), tag: `cell${++tags}-${++n}` }) }),
    });
    expect(report.failure).toBeNull();
    expect(report.vacuous).toEqual([]);
    const ran = { ...report.counts, ...report.optInCounts } as Record<string, { ran: number } | undefined>;
    for (const a of AMERICANO_ACTIONS) expect(ran[a.kind]?.ran ?? 0, `${a.action} (${a.kind}) ran`).toBeGreaterThan(0);
    for (const id of [B1_CHECK, B1_WITHHELD, B6_CHECK, B6_AFTER_START, COURTS_CHECK, SHAPE_SPARE, SHAPE_EXACT_EIGHT, O9_CHECK, TIME_CHECK, NO_5XX_CHECK, JOIN_CHECK, LEAVE_CHECK, NEEDS_PERSON_CHECK, ...(row === "mexicano" ? [L3_CHECK, O4_CHECK, SHAPE_ONE_COURT_MEXICANO] : [])]) {
      expect(report.stepChecks[id] ?? 0, `${id} judged items`).toBeGreaterThan(0);
    }
    // I2: B1's abstention is bounded by what it judged, and every draw after the first credit was judged by B6 instead.
    const judged = report.stepChecks[B1_CHECK] ?? 0;
    const abstained = report.stepChecks[B1_ABSTAINED] ?? 0;
    expect(abstained).toBeLessThanOrEqual(judged);
    // An americano draws EVERY round at Start, and B1 judges them all before any credit can exist, so its abstention is structurally 0 (the bound is the mexicano's); the
    // double in "the abstention bound is reachable" reaches the americano arm of the bound itself.
    if (row === "americano") expect(abstained, "an americano's rounds are all judged at Start").toBe(0);
    if (process.env.MATRIX_RATIO_FILE !== undefined) appendFileSync(process.env.MATRIX_RATIO_FILE, `${row} ${sport} B1 judged=${judged} abstained=${abstained} ratio=${(abstained / judged).toFixed(2)} B6=${report.stepChecks[B6_CHECK]} courts=${report.stepChecks[COURTS_CHECK]} L3=${report.stepChecks[L3_CHECK] ?? 0}\n`);
  });

  it("RB7-E12 a league cell carries no americano model: no model-am check is ever judged (the empty case)", async () => {
    const d = new ModelFakeDriver();
    const m = await newModelState({ driver: d, row: "league", sport: "badminton", variant: offlineBuilderDefault("badminton"), entrants: 4, tag: "lg" });
    await drive(d as never, m, [["Start", 0, 0], ["Score", 0, 0]]);
    expect(m.americano).toBeUndefined();
    expect([...m.stepChecks.keys()].filter((k) => k.startsWith("model-am"))).toEqual([]);
    expect(m.counts.Score.accepted).toBe(1);
  });
});

describe("R25 the cell's own vacuity lines (vacuityOf, americano arm)", () => {
  const one = { ran: 1, accepted: 1, refused: 0, expected: 0, unexpected: 0 };
  const covered = (mexicano: boolean, over: Record<string, number> = {}, skipKinds: readonly string[] = []) => ({
    counts: Object.fromEntries(COMMAND_KINDS.map((k) => [k, one])) as never,
    stepChecks: { ...Object.fromEntries([...AMERICANO_CHECKS, ...(mexicano ? MEXICANO_CHECKS : [])].map((id) => [id, 3])), [B1_ABSTAINED]: 1, ...over },
    foldParity: 2, informative: 4, stageKind: "americano", entrantKind: "individual",
    americano: { optIn: Object.fromEntries(AMERICANO_ACTIONS.filter((a) => !skipKinds.includes(a.kind)).map((a) => [a.kind, one])), mexicano },
  });
  it("empty case first: a covered cell is vacuous on nothing, americano and mexicano", () => {
    expect(vacuityOf(covered(false))).toEqual([]);
    expect(vacuityOf(covered(true))).toEqual([]);
  });
  it("RB7-B6 RB7-B1 a cell that owes B6 only at Start, no shape, or one shape unhit is a named line each (round 2 fix: after-Start draw, spare court, exact eight, one-court mexicano)", () => {
    expect(vacuityOf(covered(false, { [B6_AFTER_START]: 0 }))).toEqual([`step check ${B6_AFTER_START} checked zero items`]);
    expect(vacuityOf(covered(false, { [SHAPE_SPARE]: 0 }))).toEqual([`step check ${SHAPE_SPARE} checked zero items`]);
    expect(vacuityOf(covered(false, { [SHAPE_EXACT_EIGHT]: 0 }))).toEqual([`step check ${SHAPE_EXACT_EIGHT} checked zero items`]);
    expect(vacuityOf(covered(true, { [SHAPE_ONE_COURT_MEXICANO]: 0 }))).toEqual([`step check ${SHAPE_ONE_COURT_MEXICANO} checked zero items`]);
    expect(vacuityOf(covered(false, { [SHAPE_ONE_COURT_MEXICANO]: 0 }))).toEqual([]); // an americano owes no one-court mexicano
  });
  it("RB7-B1 the abstention bound is reachable on an americano: a round first seen already credited is stood aside from and counted (the double), and the vacuity line fires", () => {
    const am = newAmericanoModel({ mode: "americano", timed: false, courtCount: 1 });
    for (const p of ["a", "b", "c", "d"]) { am.joinedBefore.set(p, 1); am.baseline.set(p, 0); }
    // A constructed run: round 1 is played clean (judged), rounds 2 and 3 are first seen already credited (stood aside from): judged 1, abstained 2.
    const row = (round: number, status: string, credited: string[]): AmRow => ({ id: `r${round}`, round, court: 1, persons: ["a", "b", "c", "d"], status, started: true, credited });
    const [judged, , abstained] = b1Check(am, [row(1, "decided", []), row(2, "forfeited", ["a", "b"]), row(3, "forfeited", ["a", "b"])]);
    expect([judged!.checked, abstained!.checked], "the double's own counts").toEqual([1, 2]);
    expect(vacuityOf(covered(false, { [B1_CHECK]: judged!.checked, [B1_ABSTAINED]: abstained!.checked }))).toEqual([`${B1_CHECK} stood aside from 2 round(s) and judged only 1: the abstention outweighs the judgement`]);
  });
  it("RB7-B1 I2 the abstention outweighing the judgement is a named vacuity line, equal is not (the bound)", () => {
    expect(vacuityOf(covered(false, { [B1_ABSTAINED]: 4 }))).toEqual([`${B1_CHECK} stood aside from 4 round(s) and judged only 3: the abstention outweighs the judgement`]);
    expect(vacuityOf(covered(false, { [B1_ABSTAINED]: 3 }))).toEqual([]);
  });
  it("RB7-B6 RB7-L3 a draw check, the courts check, or the mexicano's comparisons judging zero is a line each; an action that never ran is one too", () => {
    expect(vacuityOf(covered(false, { [B6_CHECK]: 0 }))).toEqual([`step check ${B6_CHECK} checked zero items`]);
    expect(vacuityOf(covered(false, { [COURTS_CHECK]: 0 }))).toEqual([`step check ${COURTS_CHECK} checked zero items`]);
    expect(vacuityOf(covered(true, { [L3_CHECK]: 0 }))).toEqual([`step check ${L3_CHECK} checked zero items`]);
    expect(vacuityOf(covered(false, { [L3_CHECK]: 0 }))).toEqual([]); // an americano owes no L3
    expect(vacuityOf(covered(false, {}, ["AmWithdraw"]))).toEqual(["americano action 'withdraw' (AmWithdraw) never ran"]);
  });
});

describe("RB7-B1 the rotation is even, and a skewed twin goes red", () => {
  it("RB7-B1 the engine's draw is even over ten players: judged rounds, and some player sat (control)", async () => {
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
    const row = (round: number, persons: string[]): AmRow => ({ id: `r${round}`, round, court: 1, persons, status: "decided", started: true, credited: [] });
    const evenRounds = [row(1, ["a", "b", "c", "d"]), row(2, ["b", "c", "d", "e"])]; // e sat, then a sat: spread 1
    expect(b1Check(am, evenRounds)[0]).toMatchObject({ checked: 2, fails: [] });
    const skew = [row(1, ["a", "b", "c", "d"]), row(2, ["a", "b", "c", "d"])]; // e sat twice, the rest never: spread 2
    expect(b1Check(am, skew)[0]!.fails.length).toBe(1);
    expect(b1Check(am, [])[0]).toMatchObject({ checked: 0, fails: [] });
  });

  it("RB7-B1 B10 a credit is a sit-out: b1Check stands aside from the first credited round, named, and B6 judges the draws instead (counted)", () => {
    const am = newAmericanoModel({ mode: "americano", timed: false, courtCount: 1 });
    for (const p of ["a", "b", "c", "d", "e"]) { am.joinedBefore.set(p, 1); am.baseline.set(p, 0); }
    const row = (round: number, persons: string[], credited: string[] = [], status = "decided"): AmRow => ({ id: `r${round}`, round, court: 1, persons, status, started: true, credited });
    const rows = [row(1, ["a", "b", "c", "d"]), row(2, ["a", "b", "c", "d"], ["a", "b"], "forfeited")];
    const [judged, , abstained] = b1Check(am, rows);
    expect([judged!.checked, abstained!.checked]).toEqual([1, 1]); // round 1 judged, round 2 (credited) stood aside
  });

  it("RB7-B9 a late joiner's baseline is the present field's fewest rotation: five players, one court, five rounds terminal, every player has sat once, so the joiner's baseline is 1 (hand count, RB7-B2)", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "americano", "badminton", { entrants: 5 });
    // 5 players on 1 court: one sits each round, five rounds seat each player out once (RB7-B2). Score all five (one court each), then add a person before round 6.
    await drive(driver, m, [["Start", 0, 0], ...Array.from({ length: 5 }, () => ["Score", 0, 0] as Step), ["AmLateJoin", 0, 0]]);
    const joiner = [...m.americano!.joinedBefore].find(([, r]) => r > 1);
    expect(joiner?.[1]).toBe(6);
    expect(m.americano!.baseline.get(joiner![0])).toBe(1);
    expect(driver.presence.get(joiner![0])?.baseline).toBe(1);
    expect(checked(m, JOIN_CHECK)).toBe(1);
  });

  it("RB7-B9 the same field with nothing played yet: the joiner's baseline is 0, never carried over (the other value)", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "americano", "badminton", { entrants: 5 });
    await drive(driver, m, [["Start", 0, 0], ["AmLateJoin", 0, 0]]);
    const joiner = [...m.americano!.joinedBefore].find(([, r]) => r > 1);
    expect(joiner).toBeUndefined(); // before any started match the joiner joins round 1: part of the starting field
    expect([...m.americano!.baseline.values()].every((b) => b === 0)).toBe(true);
  });
});

describe("RB7-B6 every draw after a credit is judged, and skewed draws are red", () => {
  const afterCredit: readonly Step[] = [["Start", 0, 0], ["Walkover", 0, 0], ["AmLateJoin", 0, 0]];

  it("RB7-B6 RB7-B10 the redraw after a credited court seats the lowest rotation out: judged, green (control, counted)", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "americano", "badminton");
    await drive(driver, m, afterCredit.slice(0, 2));
    const before = checked(m, B6_CHECK);
    await drive(driver, m, afterCredit.slice(2));
    expect(checked(m, B6_CHECK)).toBeGreaterThan(before); // the redraw's rounds were judged, not skipped
    expect(checked(m, COURTS_CHECK)).toBeGreaterThan(0);
  });

  it("RB7-B6 a twin whose redraw reads the rotation backwards (the highest sits) is red by name after a credit (the mutation witness)", async () => {
    const driver = new ModelFakeAmericano({ skewedRedraw: true });
    const m = await stateOf(driver, "americano", "badminton");
    await expect(drive(driver, m, afterCredit)).rejects.toMatchObject({ name: "ModelViolation", check: B6_CHECK });
  });

  it("RB7-B6 a twin whose mexicano draw seats the players who have sat the most out is red by name (the mutation witness)", async () => {
    const driver = new ModelFakeAmericano({ skewedMexicanoSitters: true });
    const m = await stateOf(driver, "mexicano", "badminton");
    await expect(drive(driver, m, [["Start", 0, 0], ["Walkover", 0, 0], ["Score", 0, 0], ["AmDrawNext", 0, 0]])).rejects.toMatchObject({ name: "ModelViolation", check: B6_CHECK });
  });

  it("RB7-B6 the mexicano draw after a round holds the lowest rotation out: judged, green (control)", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "mexicano", "badminton");
    await drive(driver, m, [["Start", 0, 0], ["Score", 0, 0], ["Score", 0, 0]]);
    const before = checked(m, B6_CHECK);
    await drive(driver, m, [["AmDrawNext", 0, 0]]);
    expect(checked(m, B6_CHECK)).toBe(before + 1);
  });

  it("RB7-B6 drawChecks judges a round once per draw: the same seats again judge nothing (the second call)", () => {
    const am = newAmericanoModel({ mode: "americano", timed: false, courtCount: 1 });
    for (const p of ["a", "b", "c", "d", "e"]) { am.joinedBefore.set(p, 1); am.baseline.set(p, 0); }
    const rows: AmRow[] = [{ id: "r1", round: 1, court: 1, persons: ["a", "b", "c", "d"], status: "scheduled", started: false, credited: [] }];
    expect(drawChecks(am, rows)[0]).toMatchObject({ checked: 1, fails: [] });
    expect(drawChecks(am, rows)[0]).toMatchObject({ checked: 0, fails: [] });
    expect(drawChecks(am, [])[0]).toMatchObject({ checked: 0, fails: [] });
  });

  it("ruling 334 a round that seats the wrong number of courts is red: 10 present and courtCount 2 draw two courts, one is a failure (courts)", () => {
    const am = newAmericanoModel({ mode: "americano", timed: false, courtCount: 2 });
    for (let i = 1; i <= 10; i++) { am.joinedBefore.set(`p${i}`, 1); am.baseline.set(`p${i}`, 0); }
    const one: AmRow[] = [{ id: "r1", round: 1, court: 1, persons: ["p1", "p2", "p3", "p4"], status: "scheduled", started: false, credited: [] }];
    const [, courts] = drawChecks(am, one);
    expect(courts).toMatchObject({ checked: 1 });
    expect(courts!.fails.length).toBe(1);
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

  it("RB7-O9 RB7-O8 a mexicano leave while the newest round is OPEN is recorded after the round before it (hand: round 1 open, so left after 0), and that round is drawn again without her (control)", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "mexicano", "badminton");
    await drive(driver, m, [["Start", 0, 0], ["AmWithdraw", 2, 0]]);
    expect([...m.americano!.leftAfter.values()]).toEqual([0]);
    const leaver = [...m.americano!.leftAfter.keys()][0]!;
    expect([...m.fixtures.values()].filter((f) => f.round === 1).every((f) => !driver.personsOf(f.home!).concat(driver.personsOf(f.away!)).includes(leaver))).toBe(true);
    expect(checked(m, O9_CHECK)).toBeGreaterThan(0);
  });

  it("RB7-O9 a mexicano twin that leaves her in the open round is red by name (the mutation witness)", async () => {
    const driver = new ModelFakeAmericano({ staleMexicanoOpenRound: true });
    const m = await stateOf(driver, "mexicano", "badminton");
    await expect(drive(driver, m, [["Start", 0, 0], ["AmWithdraw", 2, 0]])).rejects.toMatchObject({ name: "ModelViolation", check: O9_CHECK });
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

  it("RB7-L3 the draw reads the table: two courts are ONE comparison (court 1 holds places at or above court 2's), counted as one (control, eight players)", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "mexicano", "badminton", { entrants: 8 });
    await drive(driver, m, [["Start", 0, 0], ["Score", 0, 0], ["Score", 0, 1], ["AmDrawNext", 0, 0]]);
    expect(checked(m, L3_CHECK)).toBe(1);
  });

  it("RB7-L3 a one-court draw compares nothing, so it judges ZERO items (five players, one court: the door is O4's, the table is not L3's to judge)", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "mexicano", "badminton", { entrants: 5 });
    await drive(driver, m, [["Start", 0, 0], ["Score", 0, 0], ["AmDrawNext", 0, 0]]);
    expect(checked(m, L3_CHECK)).toBe(0);
    expect(checked(m, O4_CHECK)).toBe(1);
  });

  it("RB7-L3 l3Check counts comparisons: three courts are two, a table with a missing player fails, a single court is zero (the pure function)", () => {
    const row = (id: string, court: number, persons: string[]): AmRow => ({ id, round: 2, court, persons, status: "scheduled", started: false, credited: [] });
    const table = new Map(Array.from({ length: 12 }, (_, i) => [`p${i + 1}`, i + 1] as const));
    const three = [row("a", 1, ["p1", "p2", "p3", "p4"]), row("b", 2, ["p5", "p6", "p7", "p8"]), row("c", 3, ["p9", "p10", "p11", "p12"])];
    expect(l3Check(three, table)).toMatchObject({ checked: 2, fails: [] });
    expect(l3Check([three[0]!], table)).toMatchObject({ checked: 0, fails: [] });
    const swapped = [row("a", 1, ["p5", "p6", "p7", "p8"]), row("b", 2, ["p1", "p2", "p3", "p4"])];
    expect(l3Check(swapped, table).fails.length).toBe(1);
    expect(l3Check([row("a", 1, ["p1", "zz", "p3", "p4"]), row("b", 2, ["p5", "p6", "p7", "p8"])], table).fails.length).toBeGreaterThan(0);
  });

  it("RB7-L3 a twin whose draw seats the table upside down is red by name (the mutation witness)", async () => {
    const driver = new ModelFakeAmericano({ drawReadsTableBackwards: true });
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

  it("RB7-T2 R4 a twin that lets the engine's raw ALREADY_DECIDED reach the organiser after a Time is red by name: only TIME_CALLED_NOT_OFFERED time_called is the answer (the mutation witness)", async () => {
    const driver = new ModelFakeAmericano({ rawTimeRefusal: true });
    const m = await stateOf(driver, "americano", "badminton", { timed: true });
    await drive(driver, m, [["Start", 0, 0], ["AmTime", 0, 0]]);
    await expect(drive(driver, m, [["AmTime", 0, 1]])).rejects.toMatchObject({ name: "ModelViolation", check: TIME_CHECK });
    const second = new ModelFakeAmericano({ rawTimeRefusal: true });
    const m2 = await stateOf(second, "americano", "badminton", { timed: true });
    await drive(second, m2, [["Start", 0, 0], ["AmTime", 0, 0]]);
    await expect(drive(second, m2, [["AmTime", 0, 0]])).rejects.toMatchObject({ name: "ModelViolation", check: TIME_CHECK });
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

describe("RB7-O8 a leave before the round before the person's own join (the defect, fixed: never-in-field)", () => {
  it("a mexicano joiner withdrawn while the newest round is still open is accepted (no 5xx, counted) and recorded never-in-field: left after the round before joining, the open round not redrawn", async () => {
    // Round 1 is drawn and unstarted (open), so a person added now joins before round 2 (RB7-O7). Leaving while it is open reads "after round 0" (markAmericanoLeave:
    // open round - 1), before the round before joining (1). It was a plain Error, a 500 (confirmed live by americano-redraw-db.test.ts, red before the fix); the ruling
    // records it NEVER-IN-FIELD: left after round 1 = joined - 1, zero rounds in the field, no redraw owed, no chip.
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "mexicano", "badminton");
    await drive(driver, m, [["Start", 0, 0], ["AmLateJoin", 0, 0]]);
    const joiner = m.entrants[m.entrants.length - 1]!;
    expect(m.entrants.indexOf(joiner)).toBe(AMERICANO_ENTRANTS); // the joiner is the newest entrant: AmWithdraw's k picks the active list by index
    const round1 = driver.rowsOfRound(1).map((f) => f.id);
    const before = checked(m, NO_5XX_CHECK);
    await drive(driver, m, [["AmWithdraw", AMERICANO_ENTRANTS, 0]]);
    expect(checked(m, NO_5XX_CHECK), "the withdrawal's answer reached the no-5xx item").toBe(before + 1);
    expect(checked(m, NEVER_IN_FIELD), "the never-in-field sequence was reached, once, and answered clean").toBe(1);
    const person = m.americano!.persons.get(joiner)!;
    const view = await driver.americanoView(m.stageId);
    expect(view.field_changes?.filter((c) => c.person_id === person), "no chip: never in the field").toEqual([]);
    // Ruling "defect I-2": a departed person never in the field is off the table (the product's `americanoStandings`, called); everyone of the night still is.
    expect(view.leaderboard.map((r) => r.person_id), "she is not ranked").not.toContain(person);
    expect(view.leaderboard.length, "anti-vacuity: the night's field is ranked").toBe(AMERICANO_ENTRANTS);
    expect(driver.rowsOfRound(1).map((f) => f.id), "no redraw owed: round 1 never held her").toEqual(round1);
  });
});

describe("ruling 334 the field shapes a cell reaches on purpose, each counted (0 is a failure)", () => {
  it.each([
    ["a spare court: six players, courtCount 2 posted, c* = 1", "americano", { entrants: 6, courts: 2 }, SHAPE_SPARE],
    ["an exact eight: two courts, nobody sits", "americano", { entrants: 8 }, SHAPE_EXACT_EIGHT],
    ["a one-court mexicano: six players, one court", "mexicano", { entrants: 6 }, SHAPE_ONE_COURT_MEXICANO],
  ] as readonly (readonly [string, "americano" | "mexicano", { entrants: number; courts?: number }, string])[])("%s", async (_name, row, o, id) => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, row, "badminton", o);
    expect(checked(m, id), "nothing hit before Start").toBe(0);
    await drive(driver, m, [["Start", 0, 0]]);
    expect(checked(m, id), `${id} hit by Start's draw`).toBeGreaterThan(0);
    // The posted count is the unclamped one for a spare court, and clamped to floor(n/4) otherwise (unconditionally).
    expect(m.americano!.courtCount).toBe(o.courts ?? Math.max(1, Math.min(2, Math.floor(o.entrants / 4))));
  });
  it("the courts clamp is unconditional: an untimed cell on a sport whose cfg has no bestOf (no rules posted) still posts min(c, floor(n/4))", async () => {
    const bare = OFFERED.filter((k) => americanoStageRules(resolveSportCfg(k, offlineBuilderDefault(k))) === undefined);
    expect(bare.length, "the sports with no bestOf the clamp must hold on").toBeGreaterThan(0);
    for (const sport of bare) {
      const m = await stateOf(new ModelFakeAmericano(), "americano", sport, { entrants: 6 });
      expect(m.americano!.courtCount, sport).toBe(1);
    }
  });
  it("the other shapes are not hit by a shape they are not: ten players on two courts hit none of the three", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "americano", "badminton");
    await drive(driver, m, [["Start", 0, 0]]);
    for (const id of [SHAPE_SPARE, SHAPE_EXACT_EIGHT, SHAPE_ONE_COURT_MEXICANO]) expect(checked(m, id), id).toBe(0);
  });
  it("B6 after Start: Start's draw owes none, a redraw (a withdrawal before play) owes one", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "americano", "badminton");
    await drive(driver, m, [["Start", 0, 0]]);
    expect(checked(m, B6_AFTER_START), "Start alone").toBe(0);
    await drive(driver, m, [["AmWithdraw", 0, 0]]);
    expect(checked(m, B6_AFTER_START), "the redraw").toBeGreaterThan(0);
  });
});

describe("no 5xx covers every command", () => {
  it("a draw answered 500 is a violation of the no-5xx item by name, never a skip", async () => {
    class Broken extends ModelFakeAmericano {
      override nextRound(): Promise<GenerateOut> { return Promise.reject(new RefusedCall("POST", "/api/v1/stages/s1/next-round", 500, "INTERNAL", "boom")); }
    }
    const driver = new Broken();
    const m = await stateOf(driver, "mexicano", "badminton", { entrants: 8 });
    await drive(driver, m, [["Start", 0, 0], ["Walkover", 0, 0], ["AmAbandon", 0, 1]]);
    await expect(drive(driver, m, [["AmDrawNext", 0, 0]])).rejects.toMatchObject({ name: "ModelViolation", check: NO_5XX_CHECK });
  });

  it("a late add answered 500 is red too: the item reads every command's status, not only the draw's", async () => {
    class Broken extends ModelFakeAmericano {
      override addEntrants(d: string, es: Parameters<ModelFakeAmericano["addEntrants"]>[1]): Promise<EntrantRow[]> {
        return this.stage?.status === "active" ? Promise.reject(new RefusedCall("POST", "/api/v1/divisions/d1/entrants", 502, "BAD_GATEWAY", "boom")) : super.addEntrants(d, es);
      }
    }
    const driver = new Broken();
    const m = await stateOf(driver, "americano", "badminton");
    await expect(drive(driver, m, [["Start", 0, 0], ["AmLateJoin", 0, 0]])).rejects.toMatchObject({ name: "ModelViolation", check: NO_5XX_CHECK });
  });

  it("every command of a run reaches the item: one per answer (accepted or refused as expected), counted", async () => {
    const driver = new ModelFakeAmericano();
    const m = await stateOf(driver, "americano", "badminton");
    const steps: readonly Step[] = [["Start", 0, 0], ["Score", 0, 0], ["Walkover", 0, 0], ["AmAbandon", 0, 0], ["AmTime", 0, 0], ["AmLateJoin", 0, 0], ["AmWithdraw", 0, 0], ["Complete", 0, 0]];
    await drive(driver, m, steps);
    expect(checked(m, NO_5XX_CHECK)).toBe(steps.length);
  });
});

describe("N-1 the field (shape and clock) is part of the generated case: replays and shrinks keep it", () => {
  const stateFor = (driver: ModelFakeAmericano, field: number): Promise<ModelState> => newModelState({
    driver, row: "americano", sport: "badminton", variant: offlineBuilderDefault("badminton"), entrants: americanoRun(field).entrants, timed: americanoRun(field).timed,
    ...(americanoRun(field).courts !== undefined ? { courts: americanoRun(field).courts } : {}), tag: `n1-${++tags}`,
  });
  const cellOf = (fields: number[], built: ModelState[], over: Partial<Parameters<typeof runCell>[0]> = {}) => {
    const driver = new ModelFakeAmericano();
    return runCell({
      cell: "americano|badminton", row: "americano", sport: "badminton", variant: offlineBuilderDefault("badminton"), runs: 20, seed: 7, maxCommands: 30, timeLimitMs: 120_000, fences: true, regressions: [], ...over,
      newDriverState: async (_n, field) => {
        fields.push(field);
        const model = await stateFor(driver, field);
        built.push(model);
        return { real: driver, model };
      },
    });
  };

  it("every one of the four shapes and both clocks is drawn at the default 20 runs, and the counted shape checks hold (seed 7)", async () => {
    const fields: number[] = [];
    const report = await cellOf(fields, []);
    expect(report.failure).toBeNull();
    expect(new Set(fields.map((f) => f % 4)), "shapes drawn").toEqual(new Set([0, 1, 2, 3]));
    expect(new Set(fields.map((f) => f >= 4)), "clocks drawn").toEqual(new Set([true, false]));
    for (const id of [SHAPE_SPARE, SHAPE_EXACT_EIGHT]) expect(report.stepChecks[id] ?? 0, id).toBeGreaterThan(0);
  });

  it("a replay (seed and path of one run, runs 1) rebuilds exactly that run's field: a recorded 6-player, 1-court, untimed case", async () => {
    const fields: number[] = [];
    await cellOf(fields, []);
    const at = fields.indexOf(3); // shape 3 (six players, one court), game-out clock
    expect(at, "an untimed one-court case was drawn").toBeGreaterThanOrEqual(0);
    const replayed: number[] = [];
    const built: ModelState[] = [];
    await cellOf(replayed, built, { runs: 1, path: String(at) });
    expect(replayed).toEqual([3]);
    expect([built[0]!.entrants.length, built[0]!.americano!.courtCount, built[0]!.americano!.timed]).toEqual([6, 1, false]);
  });

  it("a shrink keeps the shape: every shrink attempt of a failing case runs on the failing run's field", async () => {
    // Every Start is answered by a crash, so the case fails at its first command and fast-check shrinks the commands around it.
    class Crashing extends ModelFakeAmericano {
      override start(): ReturnType<ModelFakeAmericano["start"]> { return Promise.reject(new Error("a failing case")); }
    }
    const broken = new Crashing();
    let fields: number[] = [];
    for (let seed = 1; seed < 40; seed++) {
      fields = [];
      await runCell({
        cell: "americano|badminton", row: "americano", sport: "badminton", variant: offlineBuilderDefault("badminton"), runs: 20, seed, maxCommands: 30, timeLimitMs: 120_000, fences: true, regressions: [],
        newDriverState: async (_n, field) => { fields.push(field); return { real: broken, model: await stateFor(broken, field) }; },
      });
      if (fields[0] !== 0) break;
    }
    expect(fields[0], "a seed whose failing field is not the shrink target's smallest").not.toBe(0);
    expect(fields.length, "the case was shrunk (re-executed)").toBeGreaterThan(1);
    expect(new Set(fields).size, "one field across every attempt").toBe(1);
  });
});
