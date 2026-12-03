// W6 app PR B, Task 14 (T6-i): a fast-check sequence model for double elimination. The model drives the twelve actions an organiser has on a double
// elimination (record a result, a walkover, withdraw, reinstate, correct, take a result back, declare joint winners, undo it, change the reset
// setting, Rebuild, add a late player, complete the stage) over the product's own doors, and after EVERY step judges the stored bracket against the
// REFERENCE (packages/reference: resetOwedRB6, placesRB6, loserDropsRB6, doubleElimFeeds, doubleElimDeadLines) - never against the product's own words.
// Driven DB-free through FakeDoubleElimDriver (model-fake-double-elim.ts), a self-contained twin whose seating is DERIVED from the ledgers in feed order.
//
// State transitions under test (TEST-STRATEGY rule 1), empty cases FIRST: the default command set is untouched when the flag is off; a division with no
// draw yet (Start not run) is judged by nothing and counted; GF1 unsettled (the reset "if needed"); GF1 won by the WB champion (the reset is void),
// by the LB champion (the reset is owed, seated, then played), ruled joint (the reset is void, the stage completes), walked over by a bye; the reset
// setting before and after GF1 settled, flipped both ways and set to what it is; a withdrawal and its reinstatement; a take-back and a correction
// across a started next match, the reset's own codes against every other next match's. Another sport: the cell sweeps the registry.
import { generateDoubleElim } from "@seazn/engine/scheduling";
import { SETTLED_FIXTURE_STATUSES } from "@seazn/engine/competition";
import { GF1_STATES, doubleElimDeadLines, resetOwedRB6, type Gf1State } from "@seazn/reference";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DOUBLE_ELIM_REFUSALS } from "../../../apps/web/src/lib/double-elim-refusals.ts";
import { GRAND_FINAL_EXT_KEY as PRODUCT_GF_KEY, RESET_EXT_KEY as PRODUCT_RESET_KEY, resetRowFormOrNull } from "../../../apps/web/src/lib/reset-row.ts";
import { SPORT_KEYS } from "../lib/catalogue.ts";
import { TERMINAL_STATUSES, isTerminal, toObservedOutcome } from "../lib/observed.ts";
import { engineFixtureStatus } from "../../../apps/web/src/lib/fixture-engine-status.ts";
import { JOINT_WINNERS_OPEN_STATUSES } from "../../../apps/web/src/lib/joint-winners.ts";
import type { StreamEvent } from "../lib/streams/types.ts";
import { liveEntries } from "../lib/model/ledger-fold.ts";
import {
  COMMAND_KINDS, MODEL_ENTRANTS, ModelViolation, OPT_IN_KINDS, RESET_SETTING_CHECK, checkStep, commandOf, forfeitVerdict, modelCommands, newModelState, undeclaredDivergences,
} from "../lib/model/commands.ts";
import {
  DE_DEAD_LINE_CHECK, DE_LB_FED_ONCE_CHECK, DE_RANKS_COVER_CHECK, DE_RESET_FORM_CHECK, DE_SEATS_RANKS_CHECK, DE_SHAPE_CHECK, DE_TITLE_CHECK, DOUBLE_ELIM_ACTIONS, DOUBLE_ELIM_BIAS,
  DOUBLE_ELIM_CHECKS, DOUBLE_ELIM_KINDS, DOUBLE_ELIM_RARE_STATES, DOUBLE_ELIM_UNREACHABLE_STATES, GRAND_FINAL_EXT_KEY, RESET_EXT_KEY, RESET_LOCK, declaredDivergences, doubleElimChecks, gf1StateOfView, layoutOf, resetFormOfRow, unexplainedDivergences, type DeRow, type DeView,
} from "../lib/model/double-elim.ts";
import { ABSTAIN_BOUND, runCell, vacuityOf, type RunCellInput } from "../lib/model/run-cell.ts";
import { NEXT_MATCH_LOCK, UNEXPECTED_REFUSAL, lastRoundReadDiverges, nextMatchLockOf, type AnyCommandKind, type ModelState } from "../lib/model/state.ts";
import { BRACKET_OF } from "../lib/scenarios/terminal-finals.ts";
import { offlineBuilderDefault } from "../lib/variants.ts";
import { FakeDoubleElimDriver, type DoubleElimFakeOpts } from "./model-fake-double-elim.ts";
import { declareJointRefusalsText, fixtureStatusesText, reinstateWaitingText, resetSettingLockText, startedRefusalResetText } from "./product-text.ts";

/** MATRIX_FC_SEED replays a CI red locally (model-settle.test.ts and forfeit-command.test.ts read the same variable). */
const SEED = Number(process.env.MATRIX_FC_SEED ?? 20261201);
const SPORT = "generic";

const deInput = (over: { opts?: DoubleElimFakeOpts; sport?: string; runs?: number; maxCommands?: number; seed?: number; bias?: RunCellInput["bias"]; entrants?: number } = {}): RunCellInput => {
  const sport = over.sport ?? SPORT;
  const variant = offlineBuilderDefault(sport);
  return {
    cell: `double_elim|${sport}`, row: "double_elim", sport, variant, doubleElim: true,
    newDriverState: async (n) => {
      const real = new FakeDoubleElimDriver(over.opts);
      return { real, model: await newModelState({ driver: real, row: "double_elim", sport, variant, entrants: over.entrants ?? MODEL_ENTRANTS, tag: `t${n}`, doubleElim: true }) };
    },
    runs: over.runs ?? 100, maxCommands: over.maxCommands ?? 40, seed: over.seed ?? SEED, fences: true, timeLimitMs: 120_000, regressions: [],
    ...(over.bias === undefined ? {} : { bias: over.bias }),
  };
};

interface Cell { m: ModelState; d: FakeDoubleElimDriver }
/** A fresh double elimination of `entrants`, reset ON as the builder's template stores it (or OFF: "single match"), not started. */
async function fresh(opts: DoubleElimFakeOpts = {}, over: { entrants?: number; sport?: string; resetOn?: boolean } = {}): Promise<Cell> {
  const sport = over.sport ?? SPORT;
  const d = new FakeDoubleElimDriver(opts);
  const m = await newModelState({ driver: d, row: "double_elim", sport, variant: offlineBuilderDefault(sport), entrants: over.entrants ?? MODEL_ENTRANTS, tag: "t", doubleElim: true });
  if (over.resetOn === false) {
    d.stage!.config = { ...d.stage!.config, bracketReset: false };
    m.stageConfig = { ...m.stageConfig, bracketReset: false };
  }
  return { m, d };
}
const step = async ({ m, d }: Cell, kind: AnyCommandKind, k = 0, w = 0): Promise<void> => {
  const c = commandOf(kind, k, w, false);
  expect(c.check(m), `${kind}(${k},${w}) is runnable here`).toBe(true);
  await c.run(m, d);
};
const rowOf = (d: FakeDoubleElimDriver, key: string) => {
  const f = d.fixtures.find((x) => x.ext_key === key);
  if (f === undefined) throw new Error(`test: no row ${key} (${d.fixtures.map((x) => x.ext_key).join(", ")})`);
  return f;
};
/** The model's open list (commands.ts `open`): seated, no event, not terminal - in the model's fixture order. A Score(k) picks `open[k % length]`. */
const openKeys = (m: ModelState): string[] => [...m.fixtures.values()].filter((f) => f.home !== null && f.away !== null && f.ledger !== null && f.ledger.length === 0 && !isTerminal(f.status)).map((f) => f.extKey ?? "");
const decidedKeys = (m: ModelState): string[] => [...m.fixtures.values()].filter((f) => f.home !== null && f.away !== null && f.ledger !== null && f.status === "decided" && f.jointAt !== true).map((f) => f.extKey ?? "");
/** The lines Void(k) can pick (commands.ts withLive): a live event, a voided one no longer counting. */
const liveKeys = (m: ModelState): string[] => [...m.fixtures.values()].filter((f) => f.ledger !== null && liveEntries(f.ledger).length > 0).map((f) => f.extKey ?? "");
const at = (keys: readonly string[], key: string): number => {
  const i = keys.indexOf(key);
  if (i < 0) throw new Error(`test: ${key} is not among [${keys.join(", ")}]`);
  return i;
};
const winnerOf = (d: FakeDoubleElimDriver, key: string): string => {
  const o = rowOf(d, key).outcome as { winner?: string } | null;
  if (o?.winner === undefined) throw new Error(`test: ${key} has no winner`);
  return o.winner;
};
/** Score the open fixture `key`, the `entrant` winning it (the home side when none is named). */
async function score(c: Cell, key: string, entrant?: string): Promise<void> {
  const f = rowOf(c.d, key);
  const side = entrant === undefined || f.home_entrant_id === entrant ? 0 : 1;
  if (entrant !== undefined) expect([f.home_entrant_id, f.away_entrant_id], `${key} seats ${entrant}`).toContain(entrant);
  await step(c, "Score", at(openKeys(c.m), key), side);
  expect(rowOf(c.d, key).status, `${key} was scored`).toBe("decided");
}
/** Four entrants, started, every line before GF1 played with the home side winning; GF1 then won by the WB champion ("wb") or the LB champion ("lb"). */
async function reachGf1(c: Cell, winner: "wb" | "lb" | null): Promise<void> {
  await step(c, "Start");
  for (const key of ["wb-r0-i0", "wb-r0-i1", "wb-r1-i0", "lb-r0-i0", "lb-r1-i0"]) await score(c, key);
  const gf = rowOf(c.d, GRAND_FINAL_EXT_KEY);
  expect([gf.home_entrant_id, gf.away_entrant_id].every((x) => x !== null), "GF1 is seated with both finalists").toBe(true);
  if (winner !== null) await score(c, GRAND_FINAL_EXT_KEY, winnerOf(c.d, winner === "wb" ? "wb-r1-i0" : "lb-r1-i0"));
}
const judged = (m: ModelState, id: string): number => m.stepChecks.get(id) ?? 0;
/** A stored row as the model's checks read it (what `doubleElimStep` builds from the wire). */
const rowOfFixture = (r: FakeDoubleElimDriver["fixtures"][number]): DeRow => ({
  id: r.id, extKey: r.ext_key ?? null, status: r.status, home: r.home_entrant_id, away: r.away_entrant_id, outcome: toObservedOutcome(r.outcome as Parameters<typeof toObservedOutcome>[0]),
  isFinal: r.is_final === true, jointAt: r.joint_winners_at != null, scheduledAt: r.scheduled_at ?? null, roundNo: r.round_no,
});
const violation = async (p: Promise<unknown>): Promise<ModelViolation> => {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e, "a ModelViolation").toBeInstanceOf(ModelViolation);
  return e as ModelViolation;
};
const kindsOf = (arbs: ReturnType<typeof modelCommands>) => arbs.map((a) => String(fc.sample(a, { seed: 1, numRuns: 1 })[0]).replace(/\(.*$/, ""));
const ids = (n: number) => Array.from({ length: n }, (_, i) => `x${i + 1}`);

describe("T6-i the double-elimination command set - opt-in, the default set untouched (empty case first)", () => {
  it("without the flag every set is what it was: COMMAND_KINDS (plus the W2 opt-ins only when asked); the four kinds are on their own flag, and OPT_IN_KINDS did not grow", () => {
    expect([...OPT_IN_KINDS], "pinned by model-settle.test.ts and forfeit-command.test.ts").toEqual(["Settle", "Forfeit"]);
    expect(kindsOf(modelCommands({ fences: true }))).toEqual([...COMMAND_KINDS]);
    expect(kindsOf(modelCommands({ fences: true, doubleElim: false }))).toEqual([...COMMAND_KINDS]);
    expect(kindsOf(modelCommands({ fences: true, settle: true, forfeit: true }))).toEqual([...COMMAND_KINDS, ...OPT_IN_KINDS]);
    expect(kindsOf(modelCommands({ fences: true, doubleElim: true }))).toEqual([...COMMAND_KINDS, ...DOUBLE_ELIM_KINDS]);
    expect(kindsOf(modelCommands({ fences: true, settle: true, forfeit: true, doubleElim: true }))).toEqual([...COMMAND_KINDS, ...OPT_IN_KINDS, ...DOUBLE_ELIM_KINDS]);
    for (const k of DOUBLE_ELIM_KINDS) expect(COMMAND_KINDS as readonly string[], `${k} is outside the default ten`).not.toContain(k);
  });

  it("the twelve actions are asserted: twelve distinct (action, kind) pairs, every kind a command the cell's set holds, and the weights name only kinds of the set", () => {
    expect(DOUBLE_ELIM_ACTIONS.length).toBe(12);
    expect(new Set(DOUBLE_ELIM_ACTIONS.map((a) => a.action)).size).toBe(12);
    expect(new Set(DOUBLE_ELIM_ACTIONS.map((a) => a.kind)).size, "one kind per action").toBe(12);
    const held = new Set(kindsOf(modelCommands({ fences: true, doubleElim: true })));
    for (const a of DOUBLE_ELIM_ACTIONS) expect(held, `'${a.action}' is driven by ${a.kind}`).toContain(a.kind);
    for (const k of Object.keys(DOUBLE_ELIM_BIAS)) expect(held, `bias names ${k}`).toContain(k);
    // The reset setting's w reaches all three of its draws: flip (0, 1) and set-to-what-it-is (2).
    const set = modelCommands({ fences: true, doubleElim: true }).at(-1)!;
    const ws = new Set(fc.sample(set, { seed: 3, numRuns: 400 }).map((c) => String(c).replace(/^SetReset\(\d+,(\d+)\)$/, "$1")));
    expect([...ws].sort()).toEqual(["0", "1", "2"]);
  });
});

describe("T6-i the model over a double elimination", () => {
  it("T6-i the model reaches the grand final", async () => {
    // single-sport: the bracket, its seating and the reach are the twin's and the model's, not a sport's; the sport sweep below runs the cell on every sport.
    const runs = 250;
    const biased = await runCell(deInput({ runs }));
    const uniform = await runCell(deInput({ runs, bias: null }));
    expect(biased.failure, "the correct twin raises nothing").toBeNull();
    expect(biased.vacuous, "every action, every check and both reaches are owed").toEqual([]);
    const reach = biased.doubleElim!;
    console.info(`T6-i reach over ${reach.runs} property runs (weights ${JSON.stringify(biased.bias)}): reached GF1 ${reach.gf1}, an owed reset ${reach.owedReset}, a completed stage ${reach.completed}, a joint ruling ${reach.joint}, reset OFF ${reach.resetOff}; uniform weights: GF1 ${uniform.doubleElim!.gf1}, owed reset ${uniform.doubleElim!.owedReset}`);
    expect(reach.runs, "the runs the counts are over").toBeGreaterThanOrEqual(runs);
    expect(reach.gf1, "sequences that reached GF1").toBeGreaterThan(0);
    expect(reach.owedReset, "sequences that reached an owed reset").toBeGreaterThan(0);
    expect(reach.completed).toBeGreaterThan(0);
    expect(reach.joint).toBeGreaterThan(0);
    expect(reach.resetOff).toBeGreaterThan(0);
    // The weights are what buys the reach: the same seed under uniform weights reaches less (both strictly, or the bias is decoration).
    expect(reach.gf1, "the weights buy GF1").toBeGreaterThan(uniform.doubleElim!.gf1);
    expect(reach.owedReset, "the weights buy an owed reset").toBeGreaterThan(uniform.doubleElim!.owedReset);
    expect(uniform.failure).toBeNull();
  }, 180_000);

  it("T6-i a fake product that seats a void reset is caught", async () => {
    // single-sport: the reset's seating is the bracket's, not a sport's.
    // The positive pair first: the WB champion wins GF1, so the reset is not owed - the correct twin stores the void line and the model judges it.
    const ok = await fresh();
    await reachGf1(ok, "wb");
    const reset = rowOf(ok.d, RESET_EXT_KEY);
    expect([reset.status, reset.home_entrant_id, reset.away_entrant_id, reset.outcome], "a void reset: abandoned, nobody seated, no outcome").toEqual(["abandoned", null, null, null]);
    expect(judged(ok.m, DE_RESET_FORM_CHECK), "the reset-form check judged the void reset").toBeGreaterThan(0);

    // The fault: after "WB champion wins GF1" the finalists stay seated in the reset. The model reports the invariant by name.
    const bad = await fresh({ seatsVoidReset: true });
    const v = await violation(reachGf1(bad, "wb"));
    expect(v.check).toBe(DE_RESET_FORM_CHECK);
    expect(v.evidence.join(" ")).toMatch(/wb_won/);
    expect(v.evidence.join(" ")).toMatch(/not owed/);

    // And the generator finds it by itself, without being told the sequence.
    const found = await runCell(deInput({ opts: { seatsVoidReset: true }, runs: 400 }));
    expect(found.failure?.check).toBe(DE_RESET_FORM_CHECK);
    expect(found.failure?.commands.at(-1), "the shrunk sequence ends on the step that seated the void reset").toMatch(/^Score\(/);
  }, 120_000);

  it("T6-i a fake product that awards the reset when GF1 is a bye is caught", async () => {
    // single-sport: the shape is the bracket's.
    // GF1 is a BYE when nobody can arrive on one side: three withdrawals empty both semis' losers' lines and the WB final's loser, so the WB champion
    // walks over GF1 alone (no loser) and no reset is owed (the reference's `bye_no_wb_champion`). The model's Withdraw withdraws once per sequence, so
    // the generator cannot make this shape; the three withdrawals go through the driver directly and the model judges the rows after them, as it does
    // after every step.
    const drive = async (opts: DoubleElimFakeOpts): Promise<Cell> => {
      const c = await fresh(opts);
      await step(c, "Start");
      for (const e of ["e4", "e2", "e3"]) await c.d.withdraw(e);
      return c;
    };
    const ok = await drive({});
    const gf = rowOf(ok.d, GRAND_FINAL_EXT_KEY);
    const out = gf.outcome as { kind: string; loser: string | null };
    expect([gf.status, out.kind, out.loser], "GF1: walked over by the WB champion, nobody beaten").toEqual(["forfeited", "award", null]);
    await checkStep(ok.m, ok.d);
    expect(judged(ok.m, DE_RESET_FORM_CHECK), "the reset's form was judged against the bye").toBeGreaterThan(0);
    expect(rowOf(ok.d, RESET_EXT_KEY).status, "the reset of a bye GF1 is the void line").toBe("abandoned");

    // The state the reference gives it: the WB champion's own solo walkover is `wb_won` (the WB champion won; no reset either way). RB6-F7's
    // `bye_no_wb_champion` is the OTHER bye - the LB champion unopposed over a vacant WB final - driven in the seven-state test below.
    expect(gf1StateOfView(ok.d.fixtures.map(rowOfFixture), MODEL_ENTRANTS, true), "the WB champion's solo walkover is not RB6-F7").toBe("wb_won");

    const bad = await drive({ awardsResetOnBye: true });
    expect(rowOf(bad.d, RESET_EXT_KEY).status, "the fault awards the reset").toBe("forfeited");
    const v = await violation(checkStep(bad.m, bad.d));
    expect(v.check).toBe(DE_RESET_FORM_CHECK);
    expect(v.evidence.join(" ")).toMatch(/wb_won/);
  }, 60_000);

  it("T6-i sequences and steps are counted, zero is a failure", async () => {
    // single-sport: the counts are the model's.
    const r = await runCell(deInput({ runs: 150 }));
    expect(r.failure).toBeNull();
    expect(r.doubleElim!.runs, "sequences").toBeGreaterThanOrEqual(150);
    expect(r.informativeSteps, "steps that judged something").toBeGreaterThan(0);
    // Every one of the twelve actions ran (the default set's from `counts`, the four added kinds' from `optInCounts`), and every check judged something.
    const ran = (kind: string): number => (r.counts as unknown as Record<string, { ran: number }>)[kind]?.ran ?? (r.optInCounts as unknown as Record<string, { ran: number }>)[kind]?.ran ?? 0;
    expect(DOUBLE_ELIM_ACTIONS.length).toBe(12);
    for (const a of DOUBLE_ELIM_ACTIONS) expect(ran(a.kind), `'${a.action}' (${a.kind}) ran`).toBeGreaterThan(0);
    expect(DOUBLE_ELIM_CHECKS.length).toBe(7);
    for (const id of DOUBLE_ELIM_CHECKS) expect(r.stepChecks[id] ?? 0, `${id} judged items`).toBeGreaterThan(0);
    expect(r.vacuous).toEqual([]);

    // Zero is a failure, one line each: the same report with one count zeroed.
    const input = (over: { optIn?: NonNullable<typeof r.optInCounts>; reach?: typeof r.doubleElim; counts?: typeof r.counts; stepChecks?: typeof r.stepChecks } = {}): Parameters<typeof vacuityOf>[0] => ({
      counts: over.counts ?? r.counts, stepChecks: over.stepChecks ?? r.stepChecks, foldParity: r.foldParity, informative: r.informativeSteps, stageKind: "double_elim", entrantKind: null,
      doubleElim: { optIn: over.optIn ?? r.optInCounts!, reach: over.reach ?? r.doubleElim! },
    });
    expect(vacuityOf(input())).toEqual([]);
    const zero = { ran: 0, accepted: 0, refused: 0, expected: 0, unexpected: 0 };
    let zeroed = 0;
    for (const a of DOUBLE_ELIM_ACTIONS) {
      const isDefault = (COMMAND_KINDS as readonly string[]).includes(a.kind);
      const lines = vacuityOf(isDefault ? input({ counts: { ...r.counts, [a.kind]: zero } }) : input({ optIn: { ...r.optInCounts!, [a.kind]: zero } }));
      expect(lines.some((l) => l.includes(a.action) || l.includes(`command ${a.kind} never ran`)), `${a.kind} zero is named: ${lines.join(" | ")}`).toBe(true);
      zeroed++;
    }
    expect(zeroed).toBe(12);
    for (const id of DOUBLE_ELIM_CHECKS) expect(vacuityOf(input({ stepChecks: { ...r.stepChecks, [id]: 0 } })).join(" | "), `${id} zero is named`).toContain(id);
    expect(vacuityOf(input({ reach: { ...r.doubleElim!, gf1: 0 } })).join(" | ")).toMatch(/no sequence reached the grand final/);
    expect(vacuityOf(input({ reach: { ...r.doubleElim!, owedReset: 0 } })).join(" | ")).toMatch(/no sequence reached an owed reset/);
    // A cell that ran no command at all (the empty sequence) is vacuous too, on every count.
    const empty = await runCell(deInput({ runs: 5, maxCommands: 0 }));
    expect(empty.vacuous.length, "an empty sequence proves nothing").toBeGreaterThan(0);
    expect(empty.vacuous.join(" | ")).toMatch(/no informative step|never ran/);
  }, 120_000);
});

describe("T6-i every check is killed by a fake that breaks exactly it", () => {
  const found = async (opts: DoubleElimFakeOpts, runs = 400) => runCell(deInput({ opts, runs }));

  it("a dead line that keeps its slot is caught (the draw's dead lines and the lines walked over by bye hold none)", async () => {
    // single-sport: a dated line is the bracket's.
    // Through the reference's own dead lines: five entrants draw byes, so the reference lists void lines at Start.
    const dead = doubleElimDeadLines(5).filter((l) => l.dead === 2);
    expect(dead.length, "five entrants draw at least one line with two dead seats").toBeGreaterThan(0);
    const ok = await fresh({}, { entrants: 5 });
    await step(ok, "Start");
    expect(judged(ok.m, DE_DEAD_LINE_CHECK), "the correct twin: the dead lines were judged").toBeGreaterThanOrEqual(dead.length);
    const bad = await fresh({ deadLineHoldsSlot: true }, { entrants: 5 });
    const v = await violation(step(bad, "Start"));
    expect(v.check).toBe(DE_DEAD_LINE_CHECK);
    // And by the generator: a withdrawal walks a line over by bye.
    expect((await found({ deadLineHoldsSlot: true })).failure?.check).toBe(DE_DEAD_LINE_CHECK);
  }, 60_000);

  it("a completion that ranks the champion twice and drops a place is caught by the places and by the cover check", async () => {
    // single-sport: the places are placesRB6's, not a sport's.
    const bad = await fresh({ duplicatePlace: true });
    await reachGf1(bad, "wb");
    expect(rowOf(bad.d, RESET_EXT_KEY).status).toBe("abandoned");
    const v = await violation(step(bad, "Complete"));
    expect([DE_SEATS_RANKS_CHECK, DE_RANKS_COVER_CHECK]).toContain(v.check);
    expect((await found({ duplicatePlace: true })).failure?.check).toBeDefined();
    const ok = await fresh();
    await reachGf1(ok, "wb");
    await step(ok, "Complete");
    expect(ok.m.completed).toBe(true);
    expect(judged(ok.m, DE_RANKS_COVER_CHECK), "the correct twin: the cover check judged every entrant").toBeGreaterThanOrEqual(MODEL_ENTRANTS);
  }, 60_000);

  it("a completion that carries no title is caught", async () => {
    // single-sport: the title is the rows'.
    const bad = await fresh({ noTitle: true });
    await reachGf1(bad, "lb");
    await score(bad, RESET_EXT_KEY);
    const v = await violation(step(bad, "Complete"));
    expect([DE_TITLE_CHECK, DE_SEATS_RANKS_CHECK]).toContain(v.check);
    expect(v.evidence.join(" ")).toMatch(/title/);
  }, 60_000);

  it("a reset setting accepted after GF1 settled (the lock is gone) is caught, by the lock's own check", async () => {
    // single-sport: the lock is the stage's.
    const bad = await fresh({ noResetLock: true });
    await reachGf1(bad, "wb");
    const v = await violation(step(bad, "SetReset", 0, 0));
    expect(v.check).toBe(RESET_SETTING_CHECK);
    expect((await found({ noResetLock: true })).failure?.check).toBe(RESET_SETTING_CHECK);
  }, 60_000);
});

describe("T6-i each check, run on the stored rows themselves, fails on a view broken exactly there and judges items on a clean one", () => {
  // The cell-level fakes above prove the generator FINDS a fault; these prove each of the seven checks, one at a time, by the rows alone - so a check whose
  // fake is also caught by a sibling (the places and the cover) is still killed on its own.
  const viewOf = (c: Cell, over: Partial<DeView> = {}): DeView => ({
    rows: c.d.fixtures.map((r) => ({
      id: r.id, extKey: r.ext_key ?? null, status: r.status, home: r.home_entrant_id, away: r.away_entrant_id, outcome: toObservedOutcome(r.outcome as Parameters<typeof toObservedOutcome>[0]),
      isFinal: r.is_final === true, jointAt: r.joint_winners_at != null, scheduledAt: r.scheduled_at ?? null, roundNo: r.round_no,
    })),
    entrants: c.m.entrants, resetOn: c.d.stage!.config.bracketReset === true, completed: c.m.completed, completion: c.m.doubleElim!.completion, stale: false, ...over,
  });
  const failing = (v: DeView): string[] => doubleElimChecks(v).checks.filter((x) => x.fails.length > 0).map((x) => x.id);
  const patched = (v: DeView, key: string, patch: Partial<DeRow>): DeView => ({ ...v, rows: v.rows.map((r) => (r.extKey === key ? { ...r, ...patch } : r)) });
  /** Four entrants, the WB champion wins GF1 (the reset is the void line), the stage completed through Complete: a clean, completed view. */
  const clean = async (): Promise<{ c: Cell; v: DeView }> => {
    const c = await fresh();
    await reachGf1(c, "wb");
    await step(c, "Complete");
    expect(c.m.completed).toBe(true);
    return { c, v: viewOf(c) };
  };

  it("empty case first: no rows judges nothing and fails nothing; a clean completed view fails nothing and EVERY check judged items", async () => {
    const none = doubleElimChecks({ rows: [], entrants: ids(4), resetOn: true, completed: false, completion: null, stale: false });
    expect(none.abstained).toBe(false);
    expect(none.checks.map((x) => x.id).sort()).toEqual([...DOUBLE_ELIM_CHECKS].sort());
    expect(none.checks.map((x) => x.checked), "nothing to judge, nothing counted").toEqual(Array(7).fill(0));
    expect(none.checks.flatMap((x) => x.fails)).toEqual([]);
    const { v } = await clean();
    const out = doubleElimChecks(v);
    expect(out.checks.flatMap((x) => x.fails), "the correct twin's rows").toEqual([]);
    for (const x of out.checks) expect(x.checked, `${x.id} judged items on a clean completed view`).toBeGreaterThan(0);
    expect(out.checks.length).toBe(7);
  }, 60_000);

  it("each of the seven checks fails on a view broken exactly there", async () => {
    const { c, v } = await clean();
    const gf = v.rows.find((r) => r.extKey === GRAND_FINAL_EXT_KEY)!;
    const lbWinnerRow = v.rows.find((r) => r.extKey === "lb-r0-i0")!;
    const lbLoser = lbWinnerRow.home === winnerOf(c.d, "lb-r0-i0") ? lbWinnerRow.away! : lbWinnerRow.home!;
    const wbChampion = winnerOf(c.d, "wb-r1-i0");
    const places = v.completion!.places!;
    const broken: [string, DeView][] = [
      [DE_RESET_FORM_CHECK, patched(v, RESET_EXT_KEY, { status: "scheduled", home: gf.home, away: gf.away })],
      [DE_LB_FED_ONCE_CHECK, patched(v, "lb-r1-i0", { home: wbChampion })],
      [DE_DEAD_LINE_CHECK, patched(v, RESET_EXT_KEY, { scheduledAt: "2026-12-02T10:00:00.000Z" })],
      [DE_SEATS_RANKS_CHECK, patched(v, "lb-r1-i0", { home: lbLoser })],
      [DE_TITLE_CHECK, patched(v, GRAND_FINAL_EXT_KEY, { status: "scheduled", outcome: null })],
      [DE_RANKS_COVER_CHECK, { ...v, completion: { ...v.completion!, places: [places[0], places[0], ...places.slice(2)] } }],
      [DE_SHAPE_CHECK, { ...v, rows: v.rows.filter((r) => r.extKey !== "lb-r0-i0") }],
    ];
    expect(broken.map(([id]) => id).sort(), "all seven checks are broken once").toEqual([...DOUBLE_ELIM_CHECKS].sort());
    for (const [id, view] of broken) expect(failing(view), `${id}: the broken view`).toContain(id);
    // The check that does NOT share a cause stays quiet: the dated void line, the unseated reset and the missing row each fail ONLY their own check.
    expect(failing(broken[2]![1])).toEqual([DE_DEAD_LINE_CHECK]);
    expect(failing(broken[6]![1])).toEqual([DE_SHAPE_CHECK]);
    expect(failing(broken[5]![1]).includes(DE_RANKS_COVER_CHECK)).toBe(true);
  }, 60_000);

  it("a stale draw (the roster grew since Start) is abstained from by the shape check, not failed - and a reset row the setting does not call for is a shape fault", async () => {
    const { v } = await clean();
    const cut: DeView = { ...v, rows: v.rows.filter((r) => r.extKey !== "lb-r0-i0") };
    expect(doubleElimChecks({ ...cut, stale: true }).abstained, "stale: the stored bracket is not expected to be the reference's yet").toBe(true);
    expect(failing({ ...cut, stale: true })).toEqual([]);
    expect(failing({ ...v, resetOn: false }), "the stage says OFF yet a reset row is stored").toContain(DE_SHAPE_CHECK);
    expect(failing({ ...v, rows: v.rows.filter((r) => r.extKey !== RESET_EXT_KEY) }), "the stage says ON yet no reset row is stored").toContain(DE_SHAPE_CHECK);
    expect(failing({ ...v, rows: v.rows.filter((r) => r.extKey !== RESET_EXT_KEY), resetOn: false }), "OFF with no reset row is the single-match shape").toEqual([]);
  }, 60_000);
});

describe("T6-i the reset row and its setting", () => {
  it("a reset row is `if_needed` before GF1 settles, void when the WB champion wins, seated and playable when the LB champion wins, and the reset setting follows GF1 (X-DE-9)", async () => {
    // single-sport: the reset is the bracket's.
    const c = await fresh();
    await step(c, "Start");
    const kind = (key: string) => resetFormOfRow({ status: rowOf(c.d, key).status, outcome: rowOf(c.d, key).outcome as DeRow["outcome"], home: rowOf(c.d, key).home_entrant_id, away: rowOf(c.d, key).away_entrant_id });
    expect(kind(RESET_EXT_KEY), "unsettled GF1").toBe("if_needed");
    // OFF removes the unplayed reset, ON puts the row back (usecases/stages/reset-setting.ts), and the model's shape check follows the stored setting.
    const rows = c.d.fixtures.length;
    await step(c, "SetReset", 0, 0);
    expect(c.m.stageConfig.bracketReset).toBe(false);
    expect(c.d.fixtures.length, "the reset row is gone").toBe(rows - 1);
    expect(c.d.fixtures.some((f) => f.ext_key === RESET_EXT_KEY)).toBe(false);
    await step(c, "SetReset", 0, 2);
    expect(c.m.stageConfig.bracketReset, "w: 2 sets it to what it is").toBe(false);
    await step(c, "SetReset", 0, 0);
    expect(c.m.stageConfig.bracketReset).toBe(true);
    expect(c.d.fixtures.length, "the reset row is back").toBe(rows);
    expect(kind(RESET_EXT_KEY)).toBe("if_needed");
    expect(c.m.counts.SetReset?.accepted).toBe(3);

    for (const key of ["wb-r0-i0", "wb-r0-i1", "wb-r1-i0", "lb-r0-i0", "lb-r1-i0"]) await score(c, key);
    await score(c, GRAND_FINAL_EXT_KEY, winnerOf(c.d, "lb-r1-i0"));
    expect(kind(RESET_EXT_KEY), "the LB champion won: the reset is owed and seated").toBe("owed");
    const owed = rowOf(c.d, RESET_EXT_KEY);
    expect(owed.home_entrant_id !== null && owed.away_entrant_id !== null).toBe(true);
    // The lock: GF1 holds a result, so the setting is refused by name and the model EXPECTED that refusal.
    await step(c, "SetReset", 0, 0);
    expect(c.m.counts.SetReset?.expected, "the locked setting was refused by name").toBe(1);
    expect(c.m.stageConfig.bracketReset, "a refused setting leaves the model's setting alone").toBe(true);
    await score(c, RESET_EXT_KEY);
    expect(kind(RESET_EXT_KEY)).toBe("played");
    expect(c.m.doubleElim!.reached.owedReset, "the reach saw an owed reset").toBe(true);
  }, 60_000);

  it("a joint ruling on GF1 voids the reset and lets the stage complete; its Undo reopens the stage; a finalist who left refuses the Undo by name until they are reinstated", async () => {
    // single-sport: the ruling is the stage's.
    const c = await fresh();
    await reachGf1(c, null);
    expect(c.d.stage!.status).toBe("active");
    await step(c, "DeclareJoint");
    const gf = rowOf(c.d, GRAND_FINAL_EXT_KEY);
    expect([gf.status, gf.outcome, gf.joint_winners_at !== null && gf.joint_winners_at !== undefined], "a joint ruling: decided, no outcome").toEqual(["decided", null, true]);
    expect(rowOf(c.d, RESET_EXT_KEY).status, "the ruling voids the reset").toBe("abandoned");
    // The ruling settled the last open line, so it completed the stage itself (the model reads the stage's status after every step).
    expect(c.d.stage!.status).toBe("complete");
    expect(c.m.completed).toBe(true);
    expect(commandOf("Complete", 0, 0, false).check(c.m), "nothing is left to complete").toBe(false);
    expect(judged(c.m, DE_TITLE_CHECK), "the title check judged the joint title").toBeGreaterThan(0);
    // A finalist leaves after the ruling: the Undo is refused by name, and the model expects exactly that refusal.
    const finalist = gf.home_entrant_id!;
    await step(c, "Withdraw", c.m.entrants.indexOf(finalist), 0);
    await step(c, "UndoJoint");
    expect(c.m.counts.UndoJoint?.expected, "the refused Undo").toBe(1);
    expect(rowOf(c.d, GRAND_FINAL_EXT_KEY).joint_winners_at, "the ruling stands").not.toBeNull();
    // Reinstated, the Undo is the organiser's again and it reopens the completed stage.
    await step(c, "Reinstate");
    expect(c.d.entrants.find((e) => e.id === finalist)!.status).toBe("registered");
    expect(c.m.withdrawn.has(finalist), "the model keeps the reinstated entrant out of the bracket (the product places nobody by itself)").toBe(true);
    expect(c.m.doubleElim!.reinstated.has(finalist)).toBe(true);
    expect(commandOf("Reinstate", 0, 0, false).check(c.m), "a second Reinstate has nobody to reinstate").toBe(false);
    await step(c, "UndoJoint");
    expect(rowOf(c.d, GRAND_FINAL_EXT_KEY).joint_winners_at ?? null).toBeNull();
    expect(c.m.completed, "the Undo reopened the stage").toBe(false);
    expect(c.m.doubleElim!.reached.joint).toBe(true);
  }, 60_000);

  it("the reset's own joint ruling is judged too: an owed reset ruled joint stands, and the stage completes on it", async () => {
    // single-sport: the ruling is the stage's.
    const c = await fresh();
    await reachGf1(c, "lb");
    await step(c, "DeclareJoint");
    const reset = rowOf(c.d, RESET_EXT_KEY);
    expect(reset.joint_winners_at, "the reset carries the ruling").not.toBeNull();
    expect(rowOf(c.d, GRAND_FINAL_EXT_KEY).joint_winners_at ?? null, "GF1 was played, so the ruling is the reset's alone").toBeNull();
    expect(c.m.completed, "the ruling settled the last open line and completed the stage").toBe(true);
    expect(judged(c.m, DE_TITLE_CHECK)).toBeGreaterThan(0);
  }, 60_000);
});

describe("carry 1 - the model understands the declared GF1 -> reset divergence, and Start starts BOTH rows", () => {
  it("empty case first: the divergence is what the ENGINE declares, read off its own generator - never typed - and a reset-less bracket declares none", () => {
    // single-sport: pure engine layout, no sport in it.
    let reads = 0;
    let withReset = 0;
    for (let n = 2; n <= 16; n++) {
      for (const resetOn of [false, true]) {
        const config = { bracketReset: resetOn };
        const laid = BRACKET_OF.double_elim!(ids(n), config).fixtures;
        const declared = declaredDivergences("double_elim", config, n);
        const gf1 = laid.filter((g) => g.isFinal === true && g.conditional !== true).map((g) => g.id);
        const opener = n === 2 ? laid.filter((g) => g.homeFrom === undefined && g.awayFrom === undefined).map((g) => g.id) : [];
        expect(declared, `n=${n} reset ${resetOn ? "on" : "off"}`).toEqual([...opener, ...(resetOn ? gf1 : [])]);
        if (resetOn) { expect(declared.length).toBeGreaterThan(0); withReset++; }
        // Nothing the model reads parts from the product's rule without the engine saying so.
        expect(undeclaredDivergences("double_elim", config, n), `n=${n} reset ${resetOn ? "on" : "off"}: no divergence the engine does not declare`).toEqual([]);
        expect(lastRoundReadDiverges("double_elim", config, n).diverges.sort()).toEqual([...declared].sort());
        reads++;
      }
    }
    expect(reads).toBe(30);
    expect(withReset, "the reset-ON shapes are among them").toBe(15);
    expect(declaredDivergences("knockout", {}, 4), "no other kind declares one").toEqual([]);
  });

  it("an undeclared divergence is still refused by name: the engine's reset marker removed leaves the GF1 split unexplained", () => {
    // single-sport: pure engine layout.
    const real = BRACKET_OF.double_elim!;
    // A generator that lays out the reset's bracket but no longer says which line is the conditional one: GF1 still feeds the reset with both lines.
    const unmarked: typeof BRACKET_OF = { ...BRACKET_OF, double_elim: (field, config) => { const b = real(field, config); return { ...b, fixtures: b.fixtures.map(({ conditional: _c, ...g }) => g) } as typeof b; } };
    const un = undeclaredDivergences("double_elim", { bracketReset: true }, 4, unmarked);
    expect(un, "the read still finds the divergence, the declaration no longer explains it").not.toEqual([]);
    expect(un).toEqual(lastRoundReadDiverges("double_elim", { bracketReset: true }, 4, unmarked).diverges);
    expect(unexplainedDivergences({ diverges: ["gf"] }, []), "nothing declared explains nothing").toEqual(["gf"]);
    expect(unexplainedDivergences({ diverges: ["gf"] }, ["gf"])).toEqual([]);
    expect(unexplainedDivergences({ diverges: [] }, ["gf"])).toEqual([]);
  });

  it("Start starts BOTH rows of the matrix at every field the model can draw: the reset-ON template row (it threw `lays out gf ...` before) and the single-match row", async () => {
    // single-sport: Start's shape guard reads the engine's layout, which no sport touches.
    let started = 0;
    let withReset = 0;
    for (const resetOn of [true, false]) {
      for (let n = 2; n <= 8; n++) {
        const c = await fresh({}, { entrants: n, resetOn });
        await step(c, "Start");
        expect(c.m.started, `n=${n} reset ${resetOn ? "ON" : "OFF"} started`).toBe(true);
        const keys = c.d.fixtures.map((f) => f.ext_key).sort();
        expect(keys, `n=${n} reset ${resetOn ? "ON" : "OFF"}: the stored bracket is the reference's`).toEqual([...layoutOf(n, resetOn)!.keys].sort());
        expect(keys.includes(RESET_EXT_KEY)).toBe(resetOn);
        expect(judged(c.m, DE_SHAPE_CHECK), "the shape was judged").toBeGreaterThan(0);
        started++;
        if (resetOn) withReset++;
      }
    }
    expect(started).toBe(14);
    expect(withReset).toBe(7);
  }, 60_000);

  it("the declared divergence is the product's rule in the model's X-DW-3: a double walkover on GF1 of a bracket WITH a reset is refused (GF1 feeds only the reset), on the WB final it is not", async () => {
    // single-sport: the rule is the bracket's (bracket-next-match.ts feedsNextMatch), not a sport's.
    const verdictOf = async (key: string, resetOn: boolean) => {
      const c = await fresh({}, { resetOn });
      await step(c, "Start");
      const f = c.m.fixtures.get(rowOf(c.d, key).id)!;
      return forfeitVerdict(c.m, f, "both", "walkover");
    };
    const on = await verdictOf(GRAND_FINAL_EXT_KEY, true);
    const off = await verdictOf(GRAND_FINAL_EXT_KEY, false);
    const wbFinal = await verdictOf("wb-r1-i0", true);
    expect(on, "reset ON: GF1 has no next match by the product's rule, though the reset sits in a later round").toEqual({ codes: ["DOUBLE_WALKOVER_NO_NEXT_MATCH"] });
    expect(off, "reset OFF: GF1 is the last round").toEqual({ codes: ["DOUBLE_WALKOVER_NO_NEXT_MATCH"] });
    expect(wbFinal, "the positive pair: the WB final feeds GF1").toEqual({ codes: null });
  });
});

describe("carry 2 - a started next match is refused by the MATCH's code: the reset its grand-final codes, every other NEXT_MATCH_STARTED", () => {
  it("nextMatchLockOf is the product's own: the key, the two codes and their statuses read from fed-seats.ts startedRefusal and the refusal table, and nothing else throws them", () => {
    // single-sport: product text.
    const text = startedRefusalResetText();
    expect(text.extKey, "the reset is told by its KEY").toBe(RESET_EXT_KEY);
    expect(text.extKey).toBe(PRODUCT_RESET_KEY);
    expect(GRAND_FINAL_EXT_KEY).toBe(PRODUCT_GF_KEY);
    expect(text.keyTests, "one `ext_key ===` test in startedRefusal").toBe(1);
    expect(text.refusalCalls, "the reset's two codes are the only doubleElimRefusal calls in startedRefusal").toBe(2);
    expect(text.codeSitesElsewhere, "no other site of fed-seats.ts throws either code").toBe(0);
    expect(text.jointField, "the joint test reads the row's joint_winners_at").toBe("joint_ruled");
    expect(RESET_LOCK.plain).toEqual({ code: text.plain, status: DOUBLE_ELIM_REFUSALS[text.plain as keyof typeof DOUBLE_ELIM_REFUSALS].status });
    expect(RESET_LOCK.joint).toEqual({ code: text.joint, status: DOUBLE_ELIM_REFUSALS[text.joint as keyof typeof DOUBLE_ELIM_REFUSALS].status });
    expect(RESET_LOCK.plain.code).not.toBe(RESET_LOCK.joint.code);

    // The model's answer, per match.
    expect(nextMatchLockOf({ extKey: RESET_EXT_KEY, jointAt: false })).toEqual(RESET_LOCK.plain);
    expect(nextMatchLockOf({ extKey: RESET_EXT_KEY })).toEqual(RESET_LOCK.plain);
    expect(nextMatchLockOf({ extKey: RESET_EXT_KEY, jointAt: true })).toEqual(RESET_LOCK.joint);
    for (const key of [GRAND_FINAL_EXT_KEY, "wb-r1-i0", "lb-r1-i0", null, undefined]) {
      expect(nextMatchLockOf({ extKey: key as string | null | undefined, jointAt: true }), `a started ${String(key)} is a plain next match, joint ruled or not`).toBe(NEXT_MATCH_LOCK);
    }
    expect(nextMatchLockOf(undefined), "a match the model does not hold is judged as every other").toBe(NEXT_MATCH_LOCK);
    expect(NEXT_MATCH_LOCK.code).toBe("NEXT_MATCH_STARTED");
  });

  it("the take-back of GF1 once the reset is played is refused GRAND_FINAL_WINNER_LOCKED and the model EXPECTS that code; of an earlier line behind a started next match, NEXT_MATCH_STARTED", async () => {
    // single-sport: the refusal is the bracket's.
    const c = await fresh();
    await reachGf1(c, "lb");
    await score(c, RESET_EXT_KEY);
    // Void(k): the last live event of the k-th line holding one. GF1's tip is the reset's lock.
    await step(c, "Void", at(liveKeys(c.m), GRAND_FINAL_EXT_KEY), 0);
    expect(c.m.counts.Void.expected, "GF1's take-back was refused by the reset's code, as expected").toBe(1);
    expect(c.m.counts.Void.unexpected).toBe(0);
    expect(rowOf(c.d, GRAND_FINAL_EXT_KEY).status, "a refused take-back changes nothing").toBe("decided");
    // The positive pair: an ordinary next match. wb-r0-i0's result is behind wb-r1-i0, which has been played.
    await step(c, "Void", at(liveKeys(c.m), "wb-r0-i0"), 0);
    expect(c.m.counts.Void.expected, "wb-r0-i0's take-back was refused NEXT_MATCH_STARTED, as expected").toBe(2);
    expect(c.m.counts.Void.unexpected).toBe(0);
    // Correct goes through the same lock.
    await step(c, "Correct", at(decidedKeys(c.m), GRAND_FINAL_EXT_KEY), 0);
    expect(c.m.counts.Correct?.expected, "GF1's correction was refused by the reset's code").toBe(1);
  }, 60_000);

  it("a started reset that holds a JOINT ruling answers the joint code, and the model expects it", async () => {
    // single-sport: the refusal is the bracket's.
    const c = await fresh();
    await reachGf1(c, "lb");
    await step(c, "DeclareJoint");
    expect(rowOf(c.d, RESET_EXT_KEY).joint_winners_at).not.toBeNull();
    await step(c, "Void", at(liveKeys(c.m), GRAND_FINAL_EXT_KEY), 0);
    expect(c.m.counts.Void.expected, "GF1's take-back was refused by the joint code, as expected").toBe(1);
    expect(c.m.counts.Void.unexpected).toBe(0);
  }, 60_000);

  it("the WRONG code is a defect either way: a started reset refused NEXT_MATCH_STARTED, and any other next match refused with the reset's code", async () => {
    // single-sport: the refusal is the bracket's.
    const wrongReset = await fresh({ wrongLockCode: "reset-gets-next-match" });
    await reachGf1(wrongReset, "lb");
    await score(wrongReset, RESET_EXT_KEY);
    const a = await violation(step(wrongReset, "Void", at(liveKeys(wrongReset.m), GRAND_FINAL_EXT_KEY), 0));
    expect(a.check).toBe(UNEXPECTED_REFUSAL);
    expect(a.evidence.join(" ")).toContain(RESET_LOCK.plain.code);
    expect(a.evidence.join(" ")).toContain(NEXT_MATCH_LOCK.code);

    const wrongNext = await fresh({ wrongLockCode: "next-match-gets-reset" });
    await reachGf1(wrongNext, "wb");
    const b = await violation(step(wrongNext, "Void", at(liveKeys(wrongNext.m), "wb-r0-i0"), 0));
    expect(b.check).toBe(UNEXPECTED_REFUSAL);
    expect(b.evidence.join(" ")).toContain(RESET_LOCK.plain.code);
    // The generator finds each by itself.
    expect((await runCell(deInput({ opts: { wrongLockCode: "reset-gets-next-match" }, runs: 400 }))).failure?.check).toBe(UNEXPECTED_REFUSAL);
    expect((await runCell(deInput({ opts: { wrongLockCode: "next-match-gets-reset" }, runs: 400 }))).failure?.check).toBe(UNEXPECTED_REFUSAL);
  }, 120_000);
});

describe("the model's mirrors of the product are pinned to it", () => {
  it("the reset row's form: resetFormOfRow answers what lib/reset-row.ts resetRowFormOrNull answers on every status x outcome x seats shape (all four forms among them)", () => {
    // single-sport: row shapes, no sport.
    const statuses = ["scheduled", "in_play", "needs_decision", "decided", "finalized", "forfeited", "abandoned", "cancelled", "walkover", "weird"];
    const outcomes: unknown[] = [null, { kind: "win", winner: "a", loser: "b", method: "regulation" }, { kind: "award", winner: "a", loser: "b", reason: "walkover" }];
    const seatings: [string | null, string | null][] = [[null, null], ["a", null], [null, "b"], ["a", "b"]];
    const forms = new Set<string | null>();
    let checked = 0;
    for (const status of statuses) for (const outcome of outcomes) for (const [home, away] of seatings) {
      const row: Pick<DeRow, "status" | "outcome" | "home" | "away"> = { status, outcome: outcome as DeRow["outcome"], home, away };
      const want = resetRowFormOrNull({ status, outcome, home_entrant_id: home, away_entrant_id: away });
      expect(resetFormOfRow(row), JSON.stringify(row)).toBe(want);
      forms.add(want);
      checked++;
    }
    expect(checked).toBe(statuses.length * outcomes.length * seatings.length);
    for (const f of ["if_needed", "owed", "not_owed", "played", null]) expect(forms, `the grid reaches ${String(f)}`).toContain(f);
  });

  it("the model's keys are the reference's and the engine's: layoutOf lists exactly the engine's fixture ids and the same two feeds on every fed line, for every field from 2 to 16, reset on and off", () => {
    // single-sport: pure layout.
    let lines = 0;
    let feedPairs = 0;
    for (let n = 2; n <= 16; n++) {
      for (const resetOn of [false, true]) {
        const layout = layoutOf(n, resetOn)!;
        const engine = generateDoubleElim({ entrants: ids(n), bracketReset: resetOn }).fixtures;
        expect([...layout.keys].sort(), `n=${n} reset ${resetOn ? "on" : "off"}: the keys`).toEqual(engine.map((g) => g.id).sort());
        for (const g of engine) {
          lines++;
          const want = [g.homeFrom, g.awayFrom].filter((x): x is NonNullable<typeof x> => x !== undefined).map((x) => `${x.fixtureId}:${x.side}`).sort();
          if (want.length === 0) continue;
          const feeds = layout.feeds.get(g.id);
          expect(feeds, `n=${n} ${g.id} has feeds in the reference`).toBeDefined();
          expect(feeds!.map((f) => `${f.key}:${f.side}`).sort(), `n=${n} reset ${resetOn ? "on" : "off"}: ${g.id}'s two feeds`).toEqual(want);
          feedPairs++;
        }
      }
    }
    expect(lines).toBeGreaterThan(0);
    expect(feedPairs, "fed lines compared").toBeGreaterThan(0);
  });

  it("the reference's dead lines are the twin's void lines at Start, for every field the model can draw (RB6-B1)", async () => {
    // single-sport: the draw is the bracket's.
    let voidLines = 0;
    let fields = 0;
    for (let n = 3; n <= 8; n++) {
      const c = await fresh({}, { entrants: n });
      await step(c, "Start");
      const stored = new Set(c.d.fixtures.filter((f) => f.status === "abandoned" && f.outcome === null && f.home_entrant_id === null && f.away_entrant_id === null && f.ext_key !== RESET_EXT_KEY).map((f) => f.ext_key));
      const want = new Set(doubleElimDeadLines(n).filter((l) => l.dead === 2).map((l) => `lb-r${l.round - 1}-i${l.game - 1}`));
      expect([...stored].sort(), `n=${n}: the void lines`).toEqual([...want].sort());
      voidLines += want.size;
      fields++;
    }
    expect(fields).toBe(6);
    expect(voidLines, "some field draws a void line").toBeGreaterThan(0);
  });
});

describe("a take-back sequence: a line whose only event was voided is no started line (the take-back of its source is the organiser's)", () => {
  it("score the WB final, take it back, then take back a semi-final it was seated from: both accepted, the model sees no started next match, the line reads as it did before its events", async () => {
    // single-sport: the sequence is the bracket's.
    const c = await fresh();
    await step(c, "Start");
    for (const key of ["wb-r0-i0", "wb-r0-i1", "wb-r1-i0"]) await score(c, key);
    // A played match holds more than one event (the pad writes the points, then the result): take the line back event by event until nothing is live.
    const takeBack = async (key: string): Promise<number> => {
      let taken = 0;
      for (; taken < 12 && liveKeys(c.m).includes(key); taken++) await step(c, "Void", at(liveKeys(c.m), key), 0);
      expect(liveKeys(c.m), `${key} was taken back to nothing live`).not.toContain(key);
      return taken;
    };
    const finalTaken = await takeBack("wb-r1-i0");
    expect(finalTaken, "the final held events").toBeGreaterThan(0);
    expect(c.m.counts.Void.accepted, "every take-back of the final was accepted (nothing it feeds has started)").toBe(finalTaken);
    const final = c.m.fixtures.get(rowOf(c.d, "wb-r1-i0").id)!;
    expect(final.ledger!.length, "the final still holds its events, every one voided").toBeGreaterThan(finalTaken);
    expect(liveEntries(final.ledger!).length, "and nothing live").toBe(0);
    // The line holds events yet none live: it is no started line, so a take-back of the semi-final that seats it is the organiser's.
    const semiTaken = await takeBack("wb-r0-i0");
    expect(semiTaken).toBeGreaterThan(0);
    expect(c.m.counts.Void.accepted, "the semi-final's take-backs: the line it seats holds no live event, so it has not started").toBe(finalTaken + semiTaken);
    expect(c.m.counts.Void.unexpected).toBe(0);
    expect(c.m.counts.Void.expected, "no take-back was refused").toBe(0);
    const row = rowOf(c.d, "wb-r1-i0");
    expect([row.home_entrant_id, row.away_entrant_id].filter((x) => x === null).length, "the final lost the seat the take-back released").toBe(1);
    expect(row.status, "and reads as before its events").toBe("scheduled");
    expect(judged(c.m, DE_LB_FED_ONCE_CHECK)).toBeGreaterThan(0);
  }, 60_000);
});

describe("a take-back sequence over the reset: an owed reset played and taken back, then GF1 corrected to the WB champion, voids the reset", () => {
  it("the reset row holds voided events and no live one; once GF1 is corrected to the WB champion the stored reset is the void line, and the model judged that form", async () => {
    // single-sport: the sequence is the bracket's.
    const c = await fresh();
    await reachGf1(c, "lb");
    await score(c, RESET_EXT_KEY);
    const takeBack = async (key: string): Promise<void> => {
      let taken = 0;
      for (; taken < 12 && liveKeys(c.m).includes(key); taken++) await step(c, "Void", at(liveKeys(c.m), key), 0);
      expect(taken, `${key} held events`).toBeGreaterThan(0);
      expect(liveKeys(c.m)).not.toContain(key);
    };
    await takeBack(RESET_EXT_KEY);
    expect(c.m.counts.Void.unexpected).toBe(0);
    expect(c.m.counts.Void.expected, "the reset was unstarted once its events were voided: GF1's take-back is not refused by the reset's code").toBe(0);
    const resetModel = c.m.fixtures.get(rowOf(c.d, RESET_EXT_KEY).id)!;
    expect(resetModel.ledger!.length, "the reset holds its voided events").toBeGreaterThan(0);
    expect(liveEntries(resetModel.ledger!).length).toBe(0);
    expect(rowOf(c.d, RESET_EXT_KEY).home_entrant_id, "still owed and seated").not.toBeNull();
    const before = judged(c.m, DE_RESET_FORM_CHECK);
    // Correct(k, w): an odd w records the HOME side as the winner - the WB champion sits home in GF1.
    await step(c, "Correct", at(decidedKeys(c.m), GRAND_FINAL_EXT_KEY), 1);
    expect(c.m.counts.Correct?.accepted, "the correction was accepted: the reset holds no live event").toBe(1);
    expect(rowOf(c.d, GRAND_FINAL_EXT_KEY).home_entrant_id, "the WB champion sits home").toBe(winnerOf(c.d, "wb-r1-i0"));
    expect(winnerOf(c.d, GRAND_FINAL_EXT_KEY)).toBe(winnerOf(c.d, "wb-r1-i0"));
    const reset = rowOf(c.d, RESET_EXT_KEY);
    expect([reset.status, reset.home_entrant_id, reset.away_entrant_id, reset.outcome], "the WB champion won: the reset is the void line again").toEqual(["abandoned", null, null, null]);
    expect(judged(c.m, DE_RESET_FORM_CHECK), "the form was judged after the re-win").toBeGreaterThan(before);
  }, 60_000);
});

describe("a withdrawn bye holder who never lost is placed by the walkover that names her (ruling 116, X-WD-3)", () => {
  it("five entrants, the first withdraws after her bye: the walkover over her seat names her, she exits there, and the completion's places are the reference's", async () => {
    // single-sport: the ruling is the bracket's.
    const c = await fresh({}, { entrants: 5 });
    await step(c, "Start");
    await step(c, "Withdraw", 0, 0);
    expect(c.d.entrants[0].status).toBe("withdrawn");
    // Play everything out: the walkover over her emptied seat is written when the other side ARRIVES, and the completion must place her.
    let scored = 0;
    for (; scored < 20 && openKeys(c.m).length > 0; scored++) await step(c, "Score", 0, 0);
    expect(scored, "something was played").toBeGreaterThan(0);
    expect(openKeys(c.m), "nothing is left open").toEqual([]);
    const named = c.d.fixtures.filter((f) => (f.outcome as { loser?: string | null; reason?: string } | null)?.reason === "withdrew" && (f.outcome as { loser: string }).loser === "e1");
    expect(named.length, "a walkover that names e1 as the one who left").toBeGreaterThan(0);
    expect(named.every((f) => f.home_entrant_id !== "e1" && f.away_entrant_id !== "e1"), "she is never seated in it (X-WD-3: the seat stays empty and dead)").toBe(true);
    await step(c, "Complete");
    expect(c.m.completed).toBe(true);
    expect(judged(c.m, DE_SEATS_RANKS_CHECK), "the places were compared").toBeGreaterThan(c.m.entrants.length);
  }, 60_000);
});

describe("every sport: the double-elimination cell is clean and owes nothing vacuous", () => {
  const SPORTS = SPORT_KEYS;
  const RUNS = 120;
  // The sweep's cost is its item count: one property run per sport per run. Derived, not flat (AGENTS.md class 20): a floor, a setup allowance and PER_RUN_MS a
  // run, set above the worst contended cost seen (13 s for 150 runs of the slowest sport under load) so the budget moves with the sport registry.
  const FLOOR_MS = 20_000;
  const SETUP_MS = 5_000;
  const PER_RUN_MS = 80;
  const BUDGET_MS = Math.max(FLOOR_MS, SETUP_MS + SPORTS.length * RUNS * PER_RUN_MS);
  it(`${SPORT_KEYS.length} sports x ${RUNS} runs: no failure, nothing vacuous, GF1 and an owed reset reached on each`, async () => {
    let cells = 0;
    let runs = 0;
    for (const sport of SPORTS) {
      const r = await runCell(deInput({ sport, runs: RUNS, seed: SEED + 1 }));
      expect(r.failure, `${sport}: ${JSON.stringify(r.failure?.evidence ?? null)}`).toBeNull();
      expect(r.vacuous, sport).toEqual([]);
      expect(r.doubleElim!.gf1, `${sport} reached GF1`).toBeGreaterThan(0);
      expect(r.doubleElim!.owedReset, `${sport} reached an owed reset`).toBeGreaterThan(0);
      runs += r.doubleElim!.runs;
      cells++;
    }
    expect(cells).toBe(SPORTS.length);
    expect(cells, "the sport registry is not empty").toBeGreaterThan(0);
    expect(runs).toBeGreaterThanOrEqual(cells * RUNS);
  }, BUDGET_MS);
});

// =====================================================================================================================================================
// Fix round 1 (review of 10f9ed02db: "the model has never met the product, and its checks cannot all fail").
// =====================================================================================================================================================

const DW: StreamEvent[] = [{ type: "core.forfeit", payload: { by: "both", reason: "walkover" } }];
const viewOfCell = (c: Cell, over: Partial<DeView> = {}): DeView => ({
  rows: c.d.fixtures.map(rowOfFixture), entrants: c.m.entrants, resetOn: c.d.stage!.config.bracketReset === true, completed: c.m.completed, completion: c.m.doubleElim!.completion, stale: false, ...over,
});
const failing = (v: DeView): string[] => doubleElimChecks(v).checks.filter((x) => x.fails.length > 0).map((x) => x.id);
const evidenceOf = (v: DeView, id: string): string => doubleElimChecks(v).checks.find((x) => x.id === id)!.fails.join(" | ");
const patchRow = (v: DeView, key: string, patch: Partial<DeRow>): DeView => ({ ...v, rows: v.rows.map((r) => (r.extKey === key ? { ...r, ...patch } : r)) });

/** Each of the reference's seven GF1 states, reached on four entrants. The two the generator cannot reach are driven through the driver (a double walkover is
 *  a `core.forfeit` by "both", which none of the twelve actions posts); the model judges the rows after them as it does after every step. */
const GF1_DRIVES: Record<Gf1State, (c: Cell) => Promise<void>> = {
  unsettled: (c) => step(c, "Start"),
  wb_won: (c) => reachGf1(c, "wb"),
  lb_won: (c) => reachGf1(c, "lb"),
  joint: async (c) => { await reachGf1(c, null); await step(c, "DeclareJoint"); },
  vacant: async (c) => {
    await reachGf1(c, null);
    await c.d.postStream(rowOf(c.d, GRAND_FINAL_EXT_KEY).id, DW);
    await checkStep(c.m, c.d);
  },
  walkover_over_out_finalist: async (c) => {
    await reachGf1(c, null);
    await c.d.withdraw(winnerOf(c.d, "wb-r1-i0"));
    await checkStep(c.m, c.d);
  },
  bye_no_wb_champion: async (c) => {
    // The WB final double-walked-over: no WB champion. Its loser edge delivers nothing, so the LB final's only entrant walks over by bye, and the
    // LB champion takes GF1 unopposed (RB6-F7: "the champion won it unopposed and nobody is its loser").
    await step(c, "Start");
    for (const key of ["wb-r0-i0", "wb-r0-i1", "lb-r0-i0"]) await score(c, key);
    await c.d.postStream(rowOf(c.d, "wb-r1-i0").id, DW);
    await checkStep(c.m, c.d);
  },
};

describe("fix round 1 / minor - the seven GF1 states, each driven and judged against the reference", () => {
  it("every state the reference names is reached on the twin, read back as that state, and its reset is the form the reference rules - zero driven is a failure", async () => {
    // single-sport: the states are the bracket's.
    expect(Object.keys(GF1_DRIVES).sort(), "one drive per reference state").toEqual([...GF1_STATES].sort());
    let driven = 0;
    for (const state of GF1_STATES) {
      const c = await fresh();
      await GF1_DRIVES[state](c);
      const rows = c.d.fixtures.map(rowOfFixture);
      expect(gf1StateOfView(rows, MODEL_ENTRANTS, true), `${state}: the stored rows read as ${state}`).toBe(state);
      expect(c.m.doubleElim!.gf1States.has(state), `${state}: the model counted the state it judged`).toBe(true);
      const form = resetFormOfRow(rowOfFixture(rowOf(c.d, RESET_EXT_KEY)));
      expect(form, `${state}: the reset's stored form`).toBe(state === "unsettled" ? "if_needed" : resetOwedRB6("reset_if_needed", state) ? "owed" : "not_owed");
      expect(judged(c.m, DE_RESET_FORM_CHECK), `${state}: the reset check judged the reset`).toBeGreaterThan(0);
      driven++;
    }
    expect(driven, "states driven").toBe(7);
    // The two shapes the model's own words got wrong: RB6-F7 is the LB champion's walkover of a vacant WB final, never the WB champion's solo walkover.
    const f7 = await fresh();
    await GF1_DRIVES.bye_no_wb_champion(f7);
    const gf = rowOf(f7.d, GRAND_FINAL_EXT_KEY);
    expect([gf.status, (gf.outcome as { kind: string; loser: string | null }).kind, (gf.outcome as { loser: string | null }).loser], "GF1: the LB champion unopposed").toEqual(["forfeited", "award", null]);
    expect(rowOf(f7.d, "wb-r1-i0").outcome, "the WB final was double-walked-over").toEqual({ kind: "double_walkover" });
  }, 120_000);

  it("a product that awards the reset after the LB champion walks over a vacant WB final (RB6-F7) is caught, and by that state's name", async () => {
    // single-sport: the shape is the bracket's.
    const bad = await fresh({ awardsResetOnBye: true });
    const v = await violation(GF1_DRIVES.bye_no_wb_champion(bad));
    expect(v.check).toBe(DE_RESET_FORM_CHECK);
    expect(v.evidence.join(" ")).toMatch(/bye_no_wb_champion/);
  }, 60_000);

  it("the generator reaches five of the seven by itself and neither of the two DOUBLE_ELIM_UNREACHABLE_STATES names - the list is checked in both directions", async () => {
    // single-sport: the reach is the generator's, not a sport's.
    const r = (await runCell(deInput({ runs: 250 }))).doubleElim!;
    let owed = 0;
    for (const g of GF1_STATES) {
      if (g in DOUBLE_ELIM_UNREACHABLE_STATES) expect(r.states[g], `${g} is listed as unreachable and a run reached it: take it off the list`).toBe(0);
      else { expect(r.states[g], `${g} is owed a reach`).toBeGreaterThan(0); owed++; }
    }
    expect(owed, "the states the generator is owed over 250 fixed-seed runs").toBe(GF1_STATES.length - Object.keys(DOUBLE_ELIM_UNREACHABLE_STATES).length);
    expect(Object.keys(DOUBLE_ELIM_RARE_STATES), "the rare one: owed here, not by a cell's vacuity lines").toEqual(["walkover_over_out_finalist"]);
    for (const g of Object.keys(DOUBLE_ELIM_RARE_STATES)) expect(g in DOUBLE_ELIM_UNREACHABLE_STATES, `${g} is rare, not unreachable`).toBe(false);
    expect(Object.keys(DOUBLE_ELIM_UNREACHABLE_STATES).sort(), "the two named").toEqual(["bye_no_wb_champion", "vacant"]);
    for (const [g, why] of Object.entries(DOUBLE_ELIM_UNREACHABLE_STATES)) expect(why.length, `${g} says why`).toBeGreaterThan(20);
    console.info(`fix round 1 reach by GF1 state over ${r.runs} runs: ${GF1_STATES.map((g) => `${g} ${r.states[g]}`).join(", ")}`);
  }, 180_000);
});

describe("fix round 1 / I-2 - the owed direction of the reset invariant fails, both ways", () => {
  const foundBy = (opts: DoubleElimFakeOpts, runs = 400) => runCell(deInput({ opts, runs }));

  it("an owed reset left as the stored void line is caught (the LB champion won GF1; both finalists went home)", async () => {
    // single-sport: the reset's form is the bracket's.
    const ok = await fresh();
    await reachGf1(ok, "lb");
    expect(resetFormOfRow(rowOfFixture(rowOf(ok.d, RESET_EXT_KEY))), "the positive pair: the correct twin seats it").toBe("owed");
    const bad = await fresh({ owedResetLeft: "void" });
    const v = await violation(reachGf1(bad, "lb"));
    expect(v.check).toBe(DE_RESET_FORM_CHECK);
    expect(v.evidence.join(" ")).toMatch(/lb_won/);
    expect(v.evidence.join(" ")).toMatch(/is owed and its form must be owed or played/);
    expect(v.evidence.join(" ")).toMatch(/is not_owed/);
    // W6 follow-up 2: a completed stage now STAYS complete through a Correct of GF1 (the signed mid-correction design), so the generator's first sequence to leave the
    // owed reset void is Complete -> Correct GF1 to the LB champion, where the bracket is decided again and its refreshed ranks are read: the places check, which orders
    // before the reset's form, reads the same owed reset and fails first. Either is the owed reset caught; the exact id for the sequence is pinned in
    // model-double-elim-mid-correction.test.ts, and the hand-driven pair above still names the reset's form.
    expect([DE_RESET_FORM_CHECK, DE_SEATS_RANKS_CHECK], "and the generator finds it by itself").toContain((await foundBy({ owedResetLeft: "void" })).failure?.check);
  }, 120_000);

  it("an owed reset left unseated (still the not-yet-owed `if_needed` row) is caught", async () => {
    // single-sport: the reset's form is the bracket's.
    const bad = await fresh({ owedResetLeft: "unseated" });
    const v = await violation(reachGf1(bad, "lb"));
    expect(v.check).toBe(DE_RESET_FORM_CHECK);
    expect(v.evidence.join(" ")).toMatch(/lb_won/);
    expect(v.evidence.join(" ")).toMatch(/is if_needed/);
    expect((await foundBy({ owedResetLeft: "unseated" })).failure?.check).toBe(DE_RESET_FORM_CHECK);
  }, 120_000);

  it("a joint ruling on GF1 that leaves the reset seated is caught (no loser, so no second match)", async () => {
    // single-sport: the ruling is the stage's.
    const ok = await fresh();
    await GF1_DRIVES.joint(ok);
    expect(rowOf(ok.d, RESET_EXT_KEY).status, "the positive pair: the ruling voids the reset").toBe("abandoned");
    const bad = await fresh({ jointLeavesResetSeated: true });
    const v = await violation(GF1_DRIVES.joint(bad));
    expect(v.check).toBe(DE_RESET_FORM_CHECK);
    expect(v.evidence.join(" ")).toMatch(/GF1 is joint, so the reset is not owed and its form must be not_owed/);
    expect((await foundBy({ jointLeavesResetSeated: true }, 600)).failure?.check, "and the generator finds it by itself").toBe(DE_RESET_FORM_CHECK);
  }, 180_000);

  it("a GF1 that is settled yet reads as none of the seven states is a NAMED failure, never a step that skips the judgment", async () => {
    // single-sport: the reading is the bracket's.
    const c = await fresh();
    await reachGf1(c, "lb");
    const v = viewOfCell(c);
    const stranger = patchRow(v, GRAND_FINAL_EXT_KEY, { outcome: { kind: "win", winner: "nobody-the-bracket-fed" } as DeRow["outcome"] });
    expect(gf1StateOfView(stranger.rows, MODEL_ENTRANTS, true), "premise: the stored GF1 reads as none of the seven").toBeNull();
    expect(failing(stranger), "terminal GF1, no state: a failure, and the reset check's").toContain(DE_RESET_FORM_CHECK);
    expect(evidenceOf(stranger, DE_RESET_FORM_CHECK)).toMatch(/reads as none of the reference's seven states/);
    expect(doubleElimChecks(stranger).checks.find((x) => x.id === DE_RESET_FORM_CHECK)!.checked, "judged, not abstained").toBe(1);
    // Joint with seats missing is the other way a settled GF1 can fail to read.
    const jointNoSeats = patchRow(v, GRAND_FINAL_EXT_KEY, { jointAt: true, outcome: null });
    expect(gf1StateOfView(jointNoSeats.rows, MODEL_ENTRANTS, true)).toBe("joint");
    // The control: the unbroken view names no such failure.
    expect(evidenceOf(v, DE_RESET_FORM_CHECK)).toBe("");
  }, 60_000);

  it("a played reset holds both finalists: a reset forfeited with one seat is a failure, and one played by two is not", async () => {
    // single-sport: the reset's seating is the bracket's.
    const c = await fresh();
    await reachGf1(c, "lb");
    const v = viewOfCell(c);
    const reset = v.rows.find((r) => r.extKey === RESET_EXT_KEY)!;
    expect(resetFormOfRow(reset), "premise: owed, both seated").toBe("owed");
    const oneSeat = patchRow(v, RESET_EXT_KEY, { status: "forfeited", away: null, outcome: { kind: "award", winner: reset.home!, loser: null, reason: "walkover" } as DeRow["outcome"] });
    expect(resetFormOfRow(oneSeat.rows.find((r) => r.extKey === RESET_EXT_KEY)!), "premise: stored as played").toBe("played");
    expect(evidenceOf(oneSeat, DE_RESET_FORM_CHECK)).toMatch(/a played reset holds both finalists/);
    const twoSeats = patchRow(v, RESET_EXT_KEY, { status: "decided", outcome: { kind: "win", winner: reset.home! } as DeRow["outcome"] });
    expect(evidenceOf(twoSeats, DE_RESET_FORM_CHECK), "played by two").toBe("");
    // Each other stored form against the state, one at a time: an unseated reset, a void one, a half-seated one - all wrong for an owed reset.
    const wrongs: [string, Partial<DeRow>, RegExp][] = [
      ["void", { status: "abandoned", home: null, away: null, outcome: null }, /is not_owed/],
      ["unseated", { home: null, away: null }, /is if_needed/],
      ["one seat only", { away: null }, /none of the four stored forms/],
    ];
    for (const [name, patch, re] of wrongs) expect(evidenceOf(patchRow(v, RESET_EXT_KEY, patch), DE_RESET_FORM_CHECK), name).toMatch(re);
  }, 60_000);
});

describe("fix round 1 / I-3 - every sub-guard has a view that breaks exactly it, and the abstentions are bounded", () => {
  const completedWbWon = async () => { const c = await fresh(); await reachGf1(c, "wb"); await step(c, "Complete"); return { c, v: viewOfCell(c) }; };

  it("the losers'-bracket check: one entrant on BOTH sides of a line is its own failure (the feeds alone do not see it)", async () => {
    // single-sport: the seating is the bracket's.
    const { c, v } = await completedWbWon();
    expect(evidenceOf(v, DE_LB_FED_ONCE_CHECK), "the unbroken view").toBe("");
    const wbLoser = (() => { const f = rowOf(c.d, "wb-r1-i0"); return f.home_entrant_id === winnerOf(c.d, "wb-r1-i0") ? f.away_entrant_id! : f.home_entrant_id!; })();
    const twice = patchRow(v, "lb-r1-i0", { home: wbLoser, away: wbLoser });
    const ev = evidenceOf(twice, DE_LB_FED_ONCE_CHECK);
    expect(ev).toMatch(/lb-r1-i0 seats \S+ on both sides/);
    expect(ev, "each seat IS fed (the WB final's loser): only the pairing is wrong").not.toMatch(/whom neither of its feeds/);
    // And the fake: a stored LB line that seats one entrant twice is found by the cell.
    const bad = await runCell(deInput({ opts: { sameEntrantTwice: true }, runs: 300 }));
    expect(bad.failure?.check).toBe(DE_LB_FED_ONCE_CHECK);
  }, 120_000);

  it("the dead-line check: two dead seats must be the stored void line, and a walked-over bye line holds no slot - each term of the guard alone", async () => {
    // single-sport: dated lines are the bracket's.
    const five = await fresh({}, { entrants: 5 });
    await step(five, "Start");
    const vFive = viewOfCell(five);
    const twoDead = doubleElimDeadLines(5).filter((l) => l.dead === 2);
    expect(twoDead.length, "premise: five entrants draw a line with two dead seats").toBeGreaterThan(0);
    const key = `lb-r${twoDead[0]!.round - 1}-i${twoDead[0]!.game - 1}`;
    expect(evidenceOf(vFive, DE_DEAD_LINE_CHECK), "the unbroken view").toBe("");
    expect(evidenceOf(patchRow(vFive, key, { status: "scheduled" }), DE_DEAD_LINE_CHECK)).toMatch(/has two dead seats yet is stored scheduled with 0 seat\(s\), not the stored void line/);
    // A walked-over bye line (X-WD-5: a departed loser's loser-edge seat): the LB line whose WB loser withdrew.
    const c = await fresh();
    await step(c, "Start");
    await c.d.withdraw("e4");
    await score(c, "wb-r0-i1");
    await checkStep(c.m, c.d);
    const v = viewOfCell(c);
    const walked = v.rows.find((r) => r.extKey === "lb-r0-i0")!;
    expect([walked.status, (walked.outcome as { kind: string; loser: unknown }).kind, (walked.outcome as { loser: unknown }).loser, walked.home !== null || walked.away !== null], "premise: walked over by bye, one seat").toEqual(["forfeited", "award", null, true]);
    expect(walked.scheduledAt, "the product released the slot (the twin's `byeShaped` line was never dated)").toBeNull();
    const dated = "2026-12-02T10:00:00.000Z";
    expect(evidenceOf(patchRow(v, "lb-r0-i0", { scheduledAt: dated }), DE_DEAD_LINE_CHECK), "the line holds a slot").toMatch(/lb-r0-i0 \(a line walked over by bye\) holds the slot/);
    // Each term alone: knocked out, the line is not a walked-over bye line, and holding a slot is no failure.
    const award = walked.outcome as { kind: "award"; winner: string; loser: string | null; reason: string };
    const knocked: [string, Partial<DeRow>][] = [
      ["not forfeited (decided)", { status: "decided" }],
      ["not an award (a win)", { outcome: { kind: "win", winner: award.winner } as DeRow["outcome"] }],
      ["a loser is named (a withdrew walkover keeps its slot, ruling 116)", { outcome: { ...award, loser: "e4", reason: "withdrew" } as DeRow["outcome"] }],
      ["two seats", { home: walked.home ?? walked.away, away: "e9" }],
    ];
    for (const [why, patch] of knocked) expect(evidenceOf(patchRow(v, "lb-r0-i0", { scheduledAt: dated, ...patch }), DE_DEAD_LINE_CHECK), `${why}: not judged as a walked-over bye`).not.toMatch(/walked over by bye/);
    // The scope, said out loud: the check owns the losers' bracket's lines; a winners' bracket draw bye is the generator's `award`, not judged here.
    const wbBye = await fresh({}, { entrants: 5 });
    await step(wbBye, "Start");
    const byeRow = viewOfCell(wbBye).rows.find((r) => r.extKey?.startsWith("wb-") && (r.outcome as { reason?: string } | null)?.reason === "bye")!;
    expect(byeRow, "premise: five entrants draw a WB bye").toBeDefined();
    expect(evidenceOf(patchRow(viewOfCell(wbBye), byeRow.extKey!, { scheduledAt: dated }), DE_DEAD_LINE_CHECK), "outside the check's scope").toBe("");
  }, 120_000);

  it("the title check: a completed stage holds no open line (each open status), and exactly one joint ruling at most", async () => {
    // single-sport: the completion is the stage's.
    const { v } = await completedWbWon();
    expect(evidenceOf(v, DE_TITLE_CHECK), "the unbroken view").toBe("");
    let judgedOpen = 0;
    for (const status of ["scheduled", "in_play", "needs_decision"]) {
      expect(evidenceOf(patchRow(v, "wb-r0-i0", { status }), DE_TITLE_CHECK), `a complete stage with a ${status} line`).toMatch(new RegExp(`wb-r0-i0 is still ${status}`));
      judgedOpen++;
    }
    expect(judgedOpen).toBe(3);
    for (const status of ["decided", "forfeited", "abandoned", "finalized"]) expect(evidenceOf(patchRow(v, "wb-r0-i0", { status }), DE_TITLE_CHECK), `${status} is no open line`).not.toMatch(/is still/);
    const two = { ...v, rows: v.rows.map((r) => (r.extKey === "wb-r0-i0" || r.extKey === "wb-r0-i1" ? { ...r, jointAt: true } : r)) };
    expect(evidenceOf(two, DE_TITLE_CHECK)).toMatch(/2 fixtures hold a joint ruling/);
    const one = { ...v, rows: v.rows.map((r) => (r.extKey === "wb-r0-i0" ? { ...r, jointAt: true } : r)) };
    expect(evidenceOf(one, DE_TITLE_CHECK), "one ruling is not this clause").not.toMatch(/fixtures hold a joint ruling/);
  }, 60_000);

  it("the shape check: a row stored twice, and a row with no ext_key, are each a fault - even with every reference key present", async () => {
    // single-sport: the shape is the bracket's.
    const { v } = await completedWbWon();
    expect(failing(v)).toEqual([]);
    const twin = { ...v, rows: [...v.rows, { ...v.rows[0]!, id: "copy" }] };
    expect(evidenceOf(twin, DE_SHAPE_CHECK)).toMatch(new RegExp(`\\(${v.rows.length + 1} rows, ${v.rows.length} keys\\)`));
    const bare = { ...v, rows: [...v.rows, { ...v.rows[0]!, id: "bare", extKey: null }] };
    expect(evidenceOf(bare, DE_SHAPE_CHECK)).toMatch(new RegExp(`\\(${v.rows.length + 1} rows, ${v.rows.length} keys\\)`));
    expect(await runCell(deInput({ opts: { duplicateRow: true }, runs: 100 })).then((r) => r.failure?.check), "the cell finds a duplicated row").toBe(DE_SHAPE_CHECK);
  }, 120_000);

  it("a stale draw is abstained from ONLY while the roster has grown or Start has not run - a started stage is judged, and the abstentions are counted", async () => {
    // single-sport: the abstention is the model's.
    // Started, no late entrant: the model judges the shape (a fake that stores a row twice is caught on the Start itself).
    const bad = await fresh({ duplicateRow: true });
    const v = await violation(step(bad, "Start"));
    expect(v.check).toBe(DE_SHAPE_CHECK);
    expect(bad.m.doubleElim!.abstained, "judged, not stood aside for").toBe(0);
    // Generated, not started, a player added: the roster grew since the draw, the shape is not the reference's yet, and the model stands aside - counted.
    const late = await fresh();
    await step(late, "Generate");
    await step(late, "AddEntrant");
    expect(late.m.entrants.length, "premise: the roster grew").toBe(MODEL_ENTRANTS + 1);
    expect(late.m.doubleElim!.abstained, "the stale draw was abstained from, and counted").toBeGreaterThan(0);
    expect(late.m.doubleElim!.judgedSteps, "of the steps read").toBeGreaterThanOrEqual(late.m.doubleElim!.abstained);
  }, 60_000);

  it("abstentions are bounded: every step abstained, or over the bound, is a named vacuity line; under it, none", async () => {
    // single-sport: the bound is the model's.
    const r = await runCell(deInput({ runs: 60 }));
    expect(r.failure).toBeNull();
    const reach = r.doubleElim!;
    expect(reach.steps, "the denominator is counted").toBeGreaterThan(0);
    expect(reach.abstained, "the correct twin abstains rarely").toBeLessThanOrEqual(reach.steps * ABSTAIN_BOUND);
    const base: Parameters<typeof vacuityOf>[0] = {
      counts: r.counts, stepChecks: r.stepChecks, foldParity: r.foldParity, informative: r.informativeSteps, stageKind: "double_elim", entrantKind: null,
      doubleElim: { optIn: r.optInCounts!, reach: { ...reach, abstained: 0 } },
    };
    const lines = (over: Partial<typeof reach>) => vacuityOf({ ...base, doubleElim: { optIn: r.optInCounts!, reach: { ...reach, abstained: 0, ...over } } }).filter((l) => /abstain/.test(l));
    expect(lines({ abstained: 0 }), "none abstained").toEqual([]);
    expect(lines({ steps: 100, abstained: 50 }), "exactly at the bound").toEqual([]);
    expect(lines({ steps: 100, abstained: 51 }).join(" | "), "just over the bound").toMatch(/abstained on 51 of 100 steps, over the 50% bound/);
    expect(lines({ steps: 100, abstained: 100 }).join(" | "), "every step").toMatch(/every double-elimination step abstained \(100 of 100\)/);
    expect(lines({ steps: 0, abstained: 0 }), "no steps read is the other lines' business (zero checks), not an abstention").toEqual([]);
  }, 120_000);
});

describe("fix round 1 / I-4 - the dead-line check judges lines that really hold a slot", () => {
  it("Start dates every line that waits for a match, one slot per round; a bye line and a stored void line get none, the void reset gives its slot back, a withdrew walkover keeps its own", async () => {
    // single-sport: the dating is the product's quick-start, not a sport's.
    const c = await fresh({}, { entrants: 5 });
    expect(c.m.doubleElim!.datesAtStart, "the model asked the product to date its lines").toBe(true);
    await step(c, "Start");
    const rows = c.d.fixtures;
    const waiting = rows.filter((f) => f.status === "scheduled");
    expect(waiting.length, "premise: lines wait for a match").toBeGreaterThan(0);
    const undated = waiting.filter((f) => f.scheduled_at == null);
    // The only waiting lines without a slot are bye-shaped (one side dead, the other still to come): never a line two entrants will play.
    for (const f of undated) expect(f.home_entrant_id === null && f.away_entrant_id === null, `${f.ext_key} undated`).toBe(true);
    expect(waiting.filter((f) => f.scheduled_at != null).length, "dated lines").toBeGreaterThan(0);
    expect(rows.filter((f) => f.status === "abandoned").every((f) => f.scheduled_at == null), "a stored void line holds no slot").toBe(true);
    expect(rows.filter((f) => f.status === "forfeited").every((f) => f.scheduled_at == null), "a draw bye holds no slot").toBe(true);
    // The reset waits with its slot until GF1 settles, then gives it back.
    const four = await fresh();
    await step(four, "Start");
    expect(rowOf(four.d, RESET_EXT_KEY).scheduled_at, "an `if_needed` reset is dated like any waiting line").not.toBeNull();
    for (const key of ["wb-r0-i0", "wb-r0-i1", "wb-r1-i0", "lb-r0-i0", "lb-r1-i0"]) await score(four, key);
    await score(four, GRAND_FINAL_EXT_KEY, winnerOf(four.d, "wb-r1-i0"));
    expect([rowOf(four.d, RESET_EXT_KEY).status, rowOf(four.d, RESET_EXT_KEY).scheduled_at], "the void reset gives its slot back").toEqual(["abandoned", null]);
    // A withdrew walkover keeps its slot (ruling 116: it is a match); the bye it hands the next line on does not.
    const w = await fresh();
    await step(w, "Start");
    await w.d.withdraw("e4");
    const withdrew = rowOf(w.d, "wb-r0-i0");
    expect([withdrew.status, (withdrew.outcome as { reason: string }).reason], "premise").toEqual(["forfeited", "withdrew"]);
    expect(withdrew.scheduled_at, "a withdrew walkover keeps the slot").not.toBeNull();
    await score(w, "wb-r0-i1");
    expect([rowOf(w.d, "lb-r0-i0").status, rowOf(w.d, "lb-r0-i0").scheduled_at], "a pure-bye walkover releases it").toEqual(["forfeited", null]);
  }, 120_000);

  it("a void reset that keeps its slot is caught (the lines the check reads are DATED now, not only the draw's)", async () => {
    // single-sport: the slot is the bracket's.
    const ok = await fresh();
    await reachGf1(ok, "wb");
    expect(judged(ok.m, DE_DEAD_LINE_CHECK), "the correct twin: the void reset was judged").toBeGreaterThan(0);
    const bad = await fresh({ deadLineHoldsSlot: true });
    const v = await violation(reachGf1(bad, "wb"));
    expect(v.check).toBe(DE_DEAD_LINE_CHECK);
    expect(v.evidence.join(" ")).toMatch(/gf-reset \(a stored void line\) holds the slot/);
    expect((await runCell(deInput({ opts: { deadLineHoldsSlot: true }, runs: 300 }))).failure?.check).toBe(DE_DEAD_LINE_CHECK);
  }, 120_000);

  it("dated lines are counted per cell, and none over a whole cell is a NAMED vacuity line - with the door absent, or present and unused", async () => {
    // single-sport: the dating is the cell's.
    const r = await runCell(deInput({ runs: 60 }));
    const reach = r.doubleElim!;
    expect(reach.datedRuns, "every run asked the product to date its lines").toBe(reach.runs);
    expect(reach.datedRowSteps, "and lines held slots").toBeGreaterThan(0);
    const input = (over: Partial<typeof reach>): Parameters<typeof vacuityOf>[0] => ({
      counts: r.counts, stepChecks: r.stepChecks, foldParity: r.foldParity, informative: r.informativeSteps, stageKind: "double_elim", entrantKind: null,
      doubleElim: { optIn: r.optInCounts!, reach: { ...reach, ...over } },
    });
    expect(vacuityOf(input({})).filter((l) => /dated/.test(l)), "the real counts").toEqual([]);
    expect(vacuityOf(input({ datedRowSteps: 0, datedRuns: 0 })).join(" | ")).toMatch(/no line was ever dated: the driver has no putScheduleSettings door/);
    expect(vacuityOf(input({ datedRowSteps: 0 })).join(" | ")).toMatch(/no step saw a dated line though \d+ run\(s\) set the division to date its lines/);
    // A driver with no schedule-settings door: nothing is dated, and the cell says so instead of reporting a clean dead-line check.
    const noDoor = await runCell({
      ...deInput({ runs: 20 }),
      newDriverState: async (n) => {
        const real = new FakeDoubleElimDriver();
        Object.defineProperty(real, "putScheduleSettings", { value: undefined });
        return { real, model: await newModelState({ driver: real, row: "double_elim", sport: SPORT, variant: offlineBuilderDefault(SPORT), entrants: MODEL_ENTRANTS, tag: `nd${n}`, doubleElim: true }) };
      },
    });
    expect(noDoor.doubleElim!.datedRowSteps).toBe(0);
    expect(noDoor.vacuous.join(" | ")).toMatch(/no line was ever dated/);
  }, 120_000);
});

describe("fix round 1 / I-5 - a stage a joint ruling completed is judged against the places the product served", () => {
  it("the ruling completes the stage, its places are read through the standings door and judged against the reference, and each re-completion is read afresh", async () => {
    // single-sport: the places are placesRB6's, not a sport's.
    const c = await fresh();
    await reachGf1(c, null);
    const before = judged(c.m, DE_SEATS_RANKS_CHECK);
    await step(c, "DeclareJoint");
    const ruling = c.m.doubleElim!.ruling;
    expect(c.m.completed, "the ruling completed the stage").toBe(true);
    expect([ruling.completions, ruling.judged, ruling.unserved], "read once, judged").toEqual([1, 1, 0]);
    expect(c.m.doubleElim!.completion?.places?.length, "the places the product served").toBe(MODEL_ENTRANTS);
    expect(c.m.doubleElim!.completion?.title, "the standings door carries no title: the rows' own is judged").toBeUndefined();
    expect(judged(c.m, DE_SEATS_RANKS_CHECK) - before, "the places check judged the served places (more than the exits alone)").toBeGreaterThan(MODEL_ENTRANTS);
    expect(judged(c.m, DE_RANKS_COVER_CHECK), "and the cover").toBeGreaterThanOrEqual(MODEL_ENTRANTS);
    // Undo reopens the stage; declaring again completes it again, and the second completion is read too.
    await step(c, "UndoJoint");
    expect(c.m.completed).toBe(false);
    expect(c.m.doubleElim!.completion, "the reopened stage holds no completion").toBeNull();
    await step(c, "DeclareJoint");
    expect([c.m.doubleElim!.ruling.completions, c.m.doubleElim!.ruling.judged], "two completions, both judged").toEqual([2, 2]);
  }, 60_000);

  it("a ruling whose completion serves a duplicated place is caught - the places the product served, not the ones the model remembers", async () => {
    // single-sport: the places are placesRB6's.
    const bad = await fresh({ duplicatePlace: true });
    await reachGf1(bad, null);
    const v = await violation(step(bad, "DeclareJoint"));
    expect([DE_SEATS_RANKS_CHECK, DE_RANKS_COVER_CHECK]).toContain(v.check);
    expect(bad.m.doubleElim!.ruling.judged, "judged, and it failed").toBe(1);
  }, 60_000);

  it("a standings door that serves no rank is counted UNSERVED - never counted as judged - and a cell with only those is a named vacuity line", async () => {
    // single-sport: the door is the product's.
    class Unserved extends FakeDoubleElimDriver {
      override standings(stageId: string, poolId: string | null): ReturnType<FakeDoubleElimDriver["standings"]> {
        return Promise.resolve({ stage_id: stageId, pool_id: poolId, rows: this.entrants.map((e) => ({ entrantId: e.id, rank: null })) });
      }
    }
    const d = new Unserved();
    const m = await newModelState({ driver: d, row: "double_elim", sport: SPORT, variant: offlineBuilderDefault(SPORT), entrants: MODEL_ENTRANTS, tag: "u", doubleElim: true });
    const c: Cell = { m, d };
    await reachGf1(c, null);
    await step(c, "DeclareJoint");
    expect([m.doubleElim!.ruling.completions, m.doubleElim!.ruling.judged, m.doubleElim!.ruling.unserved]).toEqual([1, 0, 1]);
    expect(m.doubleElim!.completion, "nothing served, nothing judged").toBeNull();
    const r = await runCell(deInput({ runs: 40 }));
    const reach = r.doubleElim!;
    const lines = vacuityOf({
      counts: r.counts, stepChecks: r.stepChecks, foldParity: r.foldParity, informative: r.informativeSteps, stageKind: "double_elim", entrantKind: null,
      doubleElim: { optIn: r.optInCounts!, reach: { ...reach, rulingCompletions: 3, rulingJudged: 0, rulingUnserved: 3 } },
    });
    expect(lines.join(" | ")).toMatch(/3 stage\(s\) were completed by a joint ruling and none had places the product served to judge \(3 unserved\)/);
  }, 120_000);

  it("the cell's own counts: the ruling completions the sequences met are judged (the correct twin serves every one)", async () => {
    // single-sport: the reach is the generator's.
    const r = (await runCell(deInput({ runs: 250 }))).doubleElim!;
    console.info(`fix round 1 ruling completions over ${r.runs} runs: ${r.rulingCompletions} (${r.rulingJudged} judged, ${r.rulingUnserved} unserved); dated line-steps ${r.datedRowSteps} in ${r.datedRuns} runs; shape abstained ${r.abstained} of ${r.steps} steps`);
    expect(r.rulingCompletions, "sequences that a joint ruling completed").toBeGreaterThan(0);
    expect(r.rulingJudged, "judged").toBe(r.rulingCompletions);
    expect(r.rulingUnserved, "the correct twin serves every one").toBe(0);
  }, 180_000);
});

describe("fix round 1 / minor - the twin's own guards, and the model's assumptions pinned to the product's text", () => {
  it("the twin's Rebuild refuses on a LIVE event only: a result voided away is no result (the started flag reads live entries, not the raw ledger)", async () => {
    // single-sport: the refusal is the stage's.
    const c = await fresh();
    await step(c, "Start");
    await score(c, "wb-r0-i0");
    const refused = await c.d.rebuild("s1").then(() => null, (e: unknown) => e);
    expect(refused, "a live result refuses a Rebuild").toMatchObject({ code: "STAGE_HAS_RESULTS" });
    while (liveKeys(c.m).includes("wb-r0-i0")) await step(c, "Void", at(liveKeys(c.m), "wb-r0-i0"));
    expect(c.d.ledgers.get(rowOf(c.d, "wb-r0-i0").id)!.length, "premise: the ledger still holds the voided entries").toBeGreaterThan(0);
    expect(liveEntries(c.d.ledgers.get(rowOf(c.d, "wb-r0-i0").id)!).length, "premise: none is live").toBe(0);
    await expect(c.d.rebuild("s1"), "nothing live: the Rebuild is the organiser's").resolves.toBeUndefined();
  }, 60_000);

  it("SetReset's lock is the product's: the model's settled set is the engine's settled set over the engine status, for every stored status", () => {
    // single-sport: the lock is the stage's.
    const lock = resetSettingLockText();
    expect(lock.returns, "patchDoubleElimStage refuses on exactly this predicate").toBe("SETTLED_FIXTURE_STATUSES.has(grandFinal.status)");
    expect(lock.callers, "and reads it once").toBeGreaterThan(0);
    const stored = fixtureStatusesText();
    expect(stored.length, "stored statuses read off the schemas").toBeGreaterThan(4);
    let checked = 0;
    for (const s of stored) {
      expect(TERMINAL_STATUSES.includes(s), `${s}: settled for the model iff the engine reads it as settled`).toBe(SETTLED_FIXTURE_STATUSES.has(engineFixtureStatus(s)));
      checked++;
    }
    expect(checked).toBe(stored.length);
  });

  it("Reinstate's answer on a started bracket is `waiting` (the product places nobody by itself) - the knockout late-entry result says so", () => {
    // single-sport: the answer is the bracket's.
    const t = reinstateWaitingText();
    expect(t.enumHasWaiting, "KnockoutLateEntryResult carries `waiting`").toBe(true);
    expect(t.reinstateNamed, "and its description names Reinstate as an automatic arrival held for one organiser tap").toBe(true);
  });

  it("DeclareJoint is must-accept on an unplayed final with both finalists seated: the product refuses it with exactly three knockout codes, none of which an open, seated final can meet", () => {
    // single-sport: the ruling is the stage's.
    const t = declareJointRefusalsText();
    expect(t.codes, "every refusal declareJointWinners can throw").toEqual(["JOINT_WINNERS_FINALISTS_OUT", "JOINT_WINNERS_FINAL_DECIDED", "JOINT_WINNERS_NOT_A_FINAL"]);
    expect(t.decided.length, "statuses it reads as already decided").toBeGreaterThan(0);
    for (const s of JOINT_WINNERS_OPEN_STATUSES) expect(t.decided, `an open status (${s}) is never decided`).not.toContain(s);
    // The model offers it only where the product's own predicate does (both finalists seated, an open status): the twin throws the same three, no fourth.
    expect(t.decided.sort()).toEqual(["decided", "finalized", "forfeited"]);
  });
});

describe("fix round 1 / the mutation sweep's survivors, each killed on its own", () => {
  it("an unsettled GF1 owes the `if_needed` reset and nothing else: a void reset before GF1 settles is a failure (the reset is not yet owed AND not yet void)", async () => {
    // single-sport: the reset's form is the bracket's.
    const c = await fresh();
    await step(c, "Start");
    const v = viewOfCell(c);
    expect(evidenceOf(v, DE_RESET_FORM_CHECK), "the unbroken view").toBe("");
    const early = patchRow(v, RESET_EXT_KEY, { status: "abandoned", home: null, away: null, outcome: null });
    expect(evidenceOf(early, DE_RESET_FORM_CHECK)).toMatch(/GF1 is unsettled, so the reset is not owed yet and its form must be if_needed - the stored reset \(abandoned, 0 of 2 seats\) is not_owed/);
    // And a not-owed reset (the WB champion won) may be neither seated nor still `if_needed`: both directions of the same rule.
    const won = await fresh();
    await reachGf1(won, "wb");
    const wv = viewOfCell(won);
    expect(evidenceOf(patchRow(wv, RESET_EXT_KEY, { status: "scheduled", home: null, away: null, outcome: null }), DE_RESET_FORM_CHECK), "a not-owed reset left `if_needed`").toMatch(/must be not_owed - the stored reset \(scheduled, 0 of 2 seats\) is if_needed/);
    const gf = wv.rows.find((r) => r.extKey === GRAND_FINAL_EXT_KEY)!;
    expect(evidenceOf(patchRow(wv, RESET_EXT_KEY, { status: "scheduled", home: gf.home, away: gf.away, outcome: null }), DE_RESET_FORM_CHECK), "a not-owed reset left seated").toMatch(/must be not_owed - the stored reset \(scheduled, 2 of 2 seats\) is owed/);
  }, 60_000);

  it("a walked-over bye line is an AWARD with no loser: a win that merely carries `loser: null` is not one (each term of the guard stands alone)", async () => {
    // single-sport: the shape is the bracket's.
    const c = await fresh();
    await step(c, "Start");
    await c.d.withdraw("e4");
    await score(c, "wb-r0-i1");
    await checkStep(c.m, c.d);
    const v = viewOfCell(c);
    const walked = v.rows.find((r) => r.extKey === "lb-r0-i0")!;
    const dated = "2026-12-02T10:00:00.000Z";
    const winner = (walked.outcome as { winner: string }).winner;
    expect(evidenceOf(patchRow(v, "lb-r0-i0", { scheduledAt: dated }), DE_DEAD_LINE_CHECK), "the award").toMatch(/walked over by bye/);
    const aWinWithNoLoser = { kind: "win", winner, loser: null } as unknown as DeRow["outcome"];
    expect(evidenceOf(patchRow(v, "lb-r0-i0", { scheduledAt: dated, outcome: aWinWithNoLoser }), DE_DEAD_LINE_CHECK), "a win is no walked-over bye").not.toMatch(/walked over by bye/);
  }, 60_000);

  it("the shape check stands aside while the roster has grown since the draw, and before Start; a STARTED stage with no new player is judged", async () => {
    // single-sport: the abstention is the model's.
    // The roster grew (a recorded late entrant) and the stored bracket is the old one: abstained, counted, never failed.
    const grown = await fresh({ duplicateRow: true });
    grown.m.lateEntry = true;
    await step(grown, "Start");
    expect(grown.m.doubleElim!.abstained, "late entrant: stood aside").toBeGreaterThan(0);
    // Generated, not started: the stage is a draft, the shape is not judged yet - and the first step after Start judges it.
    const draft = await fresh({ duplicateRow: true });
    await step(draft, "Generate");
    expect(draft.m.started, "premise: not started").toBe(false);
    expect(draft.m.doubleElim!.abstained, "a draft bracket: stood aside").toBeGreaterThan(0);
    const v = await violation(step(draft, "Start"));
    expect(v.check, "started: judged").toBe(DE_SHAPE_CHECK);
  }, 60_000);

  it("the per-state vacuity line names each state the generator is owed, and never one it cannot (or only rarely) reach", async () => {
    // single-sport: the vacuity lines are the model's.
    const r = await runCell(deInput({ runs: 60 }));
    const reach = r.doubleElim!;
    const allFive = Object.fromEntries(GF1_STATES.map((g) => [g, 5])) as typeof reach.states;
    const lines = (g: Gf1State | null) => vacuityOf({
      counts: r.counts, stepChecks: r.stepChecks, foldParity: r.foldParity, informative: r.informativeSteps, stageKind: "double_elim", entrantKind: null,
      doubleElim: { optIn: r.optInCounts!, reach: { ...reach, states: g === null ? allFive : { ...allFive, [g]: 0 } } },
    }).filter((l) => /GF1 state/.test(l));
    expect(lines(null), "every state reached").toEqual([]);
    let owed = 0;
    for (const g of GF1_STATES) {
      const l = lines(g).join(" | ");
      if (g in DOUBLE_ELIM_UNREACHABLE_STATES || g in DOUBLE_ELIM_RARE_STATES) { expect(l, `${g} is not owed by a cell`).toBe(""); continue; }
      expect(l, `${g} is owed`).toContain(`no sequence reached GF1 state ${g}`);
      owed++;
    }
    expect(owed, "owed: unsettled, wb_won, lb_won, joint").toBe(4);
  }, 120_000);
});
