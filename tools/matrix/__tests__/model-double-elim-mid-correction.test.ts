// W6 follow-up 2 (owner ruling 2026-12-02, Option B): a completed bracket whose deciding result is taken back STAYS complete - the signed mid-correction design
// (W4 T14, RB4-Q5, S3, W6 X-FR-6). The stored ranks stand until the bracket is decided again, `refreshCompletedBracketPlacementTx` rewrites them only then, and
// seeding from the stage is refused (SEEDING_SOURCE_INCOMPLETE, reason mid_correction) until then. The matrix sequence model used to read the take-back as a stale
// complete (a boardgame sequence, seed -213809260: Complete, then Void of GF1, red on model-de-seats-agree-with-ranks) because it kept the completion's champion and
// compared it with rows that no longer decide anyone. This file proves the model now reads the DESIGNED state, and still fails a stale-complete that has none of its
// history.
//
// What the single-stage cell can SEE of the design, and what it cannot (false premises of the brief, recorded where they are tested): the stage's status (`complete`),
// the line back in play, and the ranks the standings door serves. The seeding refusal is a DESTINATION stage's answer (stage-seeding.ts sourcesToTables) and the model
// drives single-stage rows only, so no model step can ask for it; the organiser's notice is that refusal's copy (seeding.sourceMidCorrection), raised only through it;
// and no reader carries a "not final" marker. So the model asserts what the product exposes: the status stays complete, the old ranks stand, and a stage with no
// decided history behind it is still red.
//
// State transitions under test (TEST-STRATEGY rule 1), empty cases FIRST: no rows, a stage that is not complete, a bracket never decided; the take-back after Complete (a
// WB champion, an LB champion), a SECOND step in the state, the correction that decides the bracket again (a moved champion, the reset it now owes, played), a withdrawal
// of a finalist while it stands, another sport (the registry), the stale-complete (a Complete the engine refuses), and four twin faults, each the bug one half of the
// design is there to catch.
import { SPORT_KEYS } from "../lib/catalogue.ts";
import { isTerminal, toObservedOutcome } from "../lib/observed.ts";
import { liveEntries } from "../lib/model/ledger-fold.ts";
import { MODEL_ENTRANTS, ModelViolation, checkStep, commandOf, newModelState } from "../lib/model/commands.ts";
import {
  DE_RESET_FORM_CHECK, DE_SEATS_RANKS_CHECK, DE_TITLE_CHECK, GRAND_FINAL_EXT_KEY, RESET_EXT_KEY, bracketDecided, doubleElimChecks, type DeRow, type DeView,
} from "../lib/model/double-elim.ts";
import { runCell, vacuityOf, type RunCellInput } from "../lib/model/run-cell.ts";
import { REPLAY_REACH_OWED, replayReachOwed, verdictOf } from "../model.ts";
import { loadRegressions, replayFences } from "../lib/scenario-catalogue.ts";
import type { AnyCommandKind, ModelState } from "../lib/model/state.ts";
import { offlineBuilderDefault } from "../lib/variants.ts";
import { describe, expect, it } from "vitest";
import { FakeDoubleElimDriver, type DoubleElimFakeOpts } from "./model-fake-double-elim.ts";

const SPORT = "generic";
const SEED = Number(process.env.MATRIX_FC_SEED ?? 20261202);

interface Cell { m: ModelState; d: FakeDoubleElimDriver }
async function fresh(opts: DoubleElimFakeOpts = {}, sport = SPORT): Promise<Cell> {
  const d = new FakeDoubleElimDriver(opts);
  const m = await newModelState({ driver: d, row: "double_elim", sport, variant: offlineBuilderDefault(sport), entrants: MODEL_ENTRANTS, tag: "t", doubleElim: true });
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
/** The model's open list (commands.ts `open`): seated, no event, not terminal - a Score(k) picks `open[k % length]`. */
const openKeys = (m: ModelState): string[] => [...m.fixtures.values()].filter((f) => f.home !== null && f.away !== null && f.ledger !== null && f.ledger.length === 0 && !isTerminal(f.status)).map((f) => f.extKey ?? "");
/** The lines Void(k) can pick (commands.ts withLive): a live event. */
const liveKeys = (m: ModelState): string[] => [...m.fixtures.values()].filter((f) => f.ledger !== null && liveEntries(f.ledger).length > 0).map((f) => f.extKey ?? "");
/** The lines Correct(k) can pick (commands.ts decided): seated, a ledger, decided, not ruled joint. */
const decidedKeys = (m: ModelState): string[] => [...m.fixtures.values()].filter((f) => f.home !== null && f.away !== null && f.ledger !== null && f.status === "decided" && f.jointAt !== true).map((f) => f.extKey ?? "");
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
const de = (c: Cell) => c.m.doubleElim!;
/** The ranks the standings door serves now, as a sorted list of [entrant, rank]. */
const served = async (c: Cell): Promise<[string, number][]> => (await c.d.standings("s1", null)).rows.map((r) => [r.entrantId, r.rank as number] as [string, number]).sort((a, b) => a[0].localeCompare(b[0]));
const rowOfFixture = (r: FakeDoubleElimDriver["fixtures"][number]): DeRow => ({
  id: r.id, extKey: r.ext_key ?? null, status: r.status, home: r.home_entrant_id, away: r.away_entrant_id, outcome: toObservedOutcome(r.outcome as Parameters<typeof toObservedOutcome>[0]),
  isFinal: r.is_final === true, jointAt: r.joint_winners_at != null, scheduledAt: r.scheduled_at ?? null, roundNo: r.round_no,
});
/** The view `doubleElimStep` builds, from the twin's stored rows and the model's memory. */
const viewOf = (c: Cell, over: Partial<DeView> = {}): DeView => ({
  rows: c.d.fixtures.map(rowOfFixture), entrants: c.m.entrants, resetOn: c.d.stage!.config.bracketReset === true, completed: c.m.completed, completion: de(c).completion, stale: false,
  decidedBefore: de(c).seenDecided, ...over,
});
const failing = (v: DeView): string[] => doubleElimChecks(v).checks.filter((x) => x.fails.length > 0).map((x) => x.id);
const evidenceOf = (v: DeView, id: string): string => doubleElimChecks(v).checks.find((x) => x.id === id)!.fails.join(" | ");
const checked = (v: DeView, id: string): number => doubleElimChecks(v).checks.find((x) => x.id === id)!.checked;
const violation = async (p: Promise<unknown>): Promise<ModelViolation> => {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e, "a ModelViolation").toBeInstanceOf(ModelViolation);
  return e as ModelViolation;
};
const GF = GRAND_FINAL_EXT_KEY;

/** A completed four-entrant bracket decided by `winner`, then its deciding match (GF1) taken back through the model's own Void: the designed state. */
async function takenBack(winner: "wb" | "lb" = "wb", opts: DoubleElimFakeOpts = {}, sport = SPORT): Promise<Cell> {
  const c = await fresh(opts, sport);
  await reachGf1(c, winner);
  await step(c, "Complete");
  expect(c.m.completed, "premise: the stage completed").toBe(true);
  await step(c, "Void", at(liveKeys(c.m), GF));
  return c;
}

describe("the mid-correction design: empty cases first - nothing to judge, a stage that is not complete, a bracket never decided", () => {
  it("no rows are not decided, and a view with no rows judges nothing and fails nothing even holding a decided history", () => {
    expect(bracketDecided([])).toBe(false);
    const none = doubleElimChecks({ rows: [], entrants: ["x1", "x2", "x3", "x4"], resetOn: true, completed: true, completion: { places: [{ entrantId: "x1", rank: 1 }] }, stale: false, decidedBefore: true, served: [] });
    expect(none.checks.map((x) => x.checked), "no rows, no draw to judge").toEqual(Array(none.checks.length).fill(0));
    expect(none.checks.flatMap((x) => x.fails)).toEqual([]);
  });

  it("a stage that does not read complete is never mid-correction: a line open and a decided history change nothing - the stored places are not asked of it", async () => {
    const c = await fresh();
    await reachGf1(c, null);
    expect(c.m.completed, "premise: not complete").toBe(false);
    const open = viewOf(c, { decidedBefore: true, served: [] });
    expect(failing(open), "not complete: nothing is mid-correction, the open line is play").toEqual([]);
    expect(de(c).reached.midCorrection, "the model reached no mid-correction state").toBe(false);
    expect([de(c).mid.steps, de(c).mid.judged, de(c).mid.unread, de(c).mid.redecided]).toEqual([0, 0, 0, 0]);
    expect(de(c).seenDecided, "nothing was decided yet").toBe(false);
  }, 60_000);

  it("a bracket decided and completed is NOT mid-correction: the model remembers it was decided and reads nothing it did not need to", async () => {
    const c = await fresh();
    await reachGf1(c, "wb");
    await step(c, "Complete");
    expect(bracketDecided(viewOf(c).rows)).toBe(true);
    expect(de(c).seenDecided).toBe(true);
    expect(de(c).reached.midCorrection).toBe(false);
    expect(de(c).mid.steps).toBe(0);
    expect(failing(viewOf(c))).toEqual([]);
  }, 60_000);
});

describe("the designed state: a completed bracket whose deciding match is taken back stays complete, its old ranks stand, and the model reads it as designed", () => {
  it("the WB champion won GF1, the stage completed, GF1 is voided: the model raises nothing; the stage reads complete, GF1 is back in play, the door serves the ranks it was decided with", async () => {
    const c = await fresh();
    await reachGf1(c, "wb");
    await step(c, "Complete");
    const decidedRanks = await served(c);
    expect(decidedRanks.length, "premise: every entrant ranked").toBe(c.m.entrants.length);
    const champion = winnerOf(c.d, GF);
    expect(decidedRanks.find(([, r]) => r === 1)?.[0], "premise: the champion holds rank 1").toBe(champion);
    await step(c, "Void", at(liveKeys(c.m), GF));
    // The designed state, as the product shows it: nothing reopened the stage, GF1 is a line in play, nobody is crowned by the rows.
    expect(c.d.stage!.status, "the stage stays complete").toBe("complete");
    expect(c.m.completed, "the model reads it from the stage").toBe(true);
    expect(["scheduled", "in_play"], "GF1 is back in play").toContain(rowOf(c.d, GF).status);
    expect(bracketDecided(viewOf(c).rows)).toBe(false);
    // The old ranks stand (the refresh writes only when the bracket is decided again): the door serves them unchanged.
    expect(await served(c), "the stored ranks stand").toEqual(decidedRanks);
    // The model counted it, and compared it.
    expect(de(c).reached.midCorrection).toBe(true);
    expect(de(c).mid.steps).toBe(1);
    expect(de(c).mid.judged, "the served ranks were compared with the ranks it was decided with").toBe(1);
    expect(de(c).mid.unread).toBe(0);
    // Complete is not offered again, and asked anyway the stage answers `already_complete` and writes nothing.
    expect(commandOf("Complete", 0, 0, false).check(c.m), "Complete is not offered on a stage that reads complete").toBe(false);
    const again = await c.d.completeStage();
    expect(again).toMatchObject({ completed: false, already_complete: true });
    expect(await served(c), "asking again changed nothing").toEqual(decidedRanks);
  }, 60_000);

  it("the LB champion won GF1 and the reset was played, then the RESET is voided: the same designed state, one match later", async () => {
    const c = await fresh();
    await reachGf1(c, "wb");
    await step(c, "Correct", at(decidedKeys(c.m), GF), 0); // w even = the away side: the LB champion now wins GF1, so the reset is owed
    const lb = winnerOf(c.d, GF);
    expect(rowOf(c.d, RESET_EXT_KEY).status, "premise: the reset is owed and seated").toBe("scheduled");
    await score(c, RESET_EXT_KEY, lb);
    expect(c.m.completed).toBe(false);
    await step(c, "Complete");
    const decidedRanks = await served(c);
    expect(decidedRanks.find(([, r]) => r === 1)?.[0], "premise: the reset's winner holds rank 1").toBe(winnerOf(c.d, RESET_EXT_KEY));
    await step(c, "Void", at(liveKeys(c.m), RESET_EXT_KEY));
    expect(c.d.stage!.status).toBe("complete");
    expect(rowOf(c.d, RESET_EXT_KEY).status, "the reset is a line in play again").not.toBe("decided");
    expect(await served(c), "the old ranks stand").toEqual(decidedRanks);
    expect(de(c).mid.judged).toBe(1);
  }, 60_000);

  it("a SECOND step in the state is judged again and agrees (a repeated read changes nothing; the counts add up)", async () => {
    const c = await takenBack();
    const ranks = await served(c);
    await checkStep(c.m, c.d);
    await checkStep(c.m, c.d);
    expect(de(c).mid.steps, "the Void's step and two more").toBe(3);
    expect(de(c).mid.judged).toBe(3);
    expect(await served(c)).toEqual(ranks);
    expect(c.d.stage!.status).toBe("complete");
  }, 60_000);

  it("after a WITHDRAWAL of an entrant who is out of the final the state is still the designed one: a departed entrant keeps the place she earned", async () => {
    const c = await takenBack();
    const ranks = await served(c);
    const out = c.m.entrants.find((e) => e !== rowOf(c.d, GF).home_entrant_id && e !== rowOf(c.d, GF).away_entrant_id)!;
    await c.d.withdraw(out);
    await checkStep(c.m, c.d);
    expect(c.d.stage!.status).toBe("complete");
    expect(await served(c), "the withdrawal rewrote nothing while GF1 is open").toEqual(ranks);
    expect(de(c).mid.steps).toBe(2);
    expect(de(c).mid.judged).toBe(2);
  }, 60_000);
});

describe("decided AGAIN: the correction that decides the bracket again refreshes its ranks, and the model reads them again (the old completion is not the stage's ranks any more)", () => {
  it("GF1 corrected to the LB champion: the reset it now owes keeps the stage mid-correction with the OLD ranks; once the reset is played the ranks move and the model judges the new ones", async () => {
    const c = await fresh();
    await reachGf1(c, "wb");
    await step(c, "Complete");
    const before = await served(c);
    const wbChampion = winnerOf(c.d, GF);
    await step(c, "Correct", at(decidedKeys(c.m), GF), 0);
    const lbChampion = winnerOf(c.d, GF);
    expect(lbChampion, "premise: the correction moved GF1's winner").not.toBe(wbChampion);
    // The reset is owed and unplayed: the bracket is not decided, the stage still reads complete, and the old ranks stand.
    expect(c.d.stage!.status).toBe("complete");
    expect(bracketDecided(viewOf(c).rows), "an owed reset is a line open").toBe(false);
    expect(await served(c), "nothing is rewritten while the reset is owed").toEqual(before);
    expect(de(c).reached.midCorrection).toBe(true);
    // Played: decided again, the ranks moved, the model reads and judges the refreshed ones.
    const redecided = de(c).mid.redecided;
    await score(c, RESET_EXT_KEY, lbChampion);
    expect(de(c).mid.redecided, "the model noticed the bracket was decided again").toBe(redecided + 1);
    expect(de(c).reached.redecided).toBe(true);
    const after = await served(c);
    expect(after, "the ranks moved").not.toEqual(before);
    expect(after.find(([, r]) => r === 1)?.[0], "the reset's winner holds rank 1").toBe(winnerOf(c.d, RESET_EXT_KEY));
    expect(de(c).completion!.places, "the model holds the refreshed ranks").toEqual(expect.arrayContaining(after.map(([entrantId, rank]) => ({ entrantId, rank }))));
  }, 60_000);

  it("GF1 corrected to the same winner moves nothing: no ranks moved, the model reads nothing again and raises nothing", async () => {
    const c = await fresh();
    await reachGf1(c, "wb");
    await step(c, "Complete");
    const before = await served(c);
    const wbChampion = winnerOf(c.d, GF);
    const home = rowOf(c.d, GF).home_entrant_id === wbChampion;
    await step(c, "Correct", at(decidedKeys(c.m), GF), home ? 1 : 0);
    expect(winnerOf(c.d, GF), "premise: the same winner").toBe(wbChampion);
    expect(await served(c)).toEqual(before);
    expect(de(c).mid.redecided, "same results as when it was decided: not decided AGAIN").toBe(0);
  }, 60_000);

  it("a finalist WITHDRAWS while GF1 is back in play: GF1 is walked over, the bracket is decided again, the refreshed ranks are judged against the reference", async () => {
    const c = await takenBack("wb");
    const gf = rowOf(c.d, GF);
    const leaver = gf.home_entrant_id!;
    const stays = gf.away_entrant_id!;
    const before = await served(c);
    await c.d.withdraw(leaver);
    await checkStep(c.m, c.d);
    expect(rowOf(c.d, GF).status, "GF1 was walked over to the finalist who stays").toBe("forfeited");
    expect(winnerOf(c.d, GF)).toBe(stays);
    expect(de(c).mid.redecided).toBe(1);
    const after = await served(c);
    expect(after.find(([, r]) => r === 1)?.[0], "the finalist who stays holds rank 1").toBe(stays);
    expect(after.length).toBe(before.length);
  }, 60_000);
});

describe("a joint ruling on the owed reset of a taken-back final: decided again, the stored ranks refresh (MB-012, FIXED in the product)", () => {
  // Found driving the mid-correction state live (seazn-env w6tb, 2026-12-03, generic, four entrants): Complete -> Correct GF1 to the LB champion -> DeclareJoint on the owed
  // reset. The stage stayed `complete`, the reset came back decided with joint_winners_at set, and the standings door still served the OLD ranks (1st, 2nd, 3rd, 4th: the
  // finalists NOT level on 1st), because the rank refresh ran from scoring.ts only and the joint path ended in completeStage, which answers `already_complete`. Fixed in the
  // product (usecases/joint-winners.ts calls refreshCompletedBracketPlacementTx in the ruling's own transaction), so the faithful twin refreshes too: the same sequence is quiet.
  it("the faithful twin mirrors the fixed product: the stage stays complete, the reset is ruled joint, the stored ranks move and both finalists are level on 1st - quiet", async () => {
    const c = await fresh();
    await reachGf1(c, "wb");
    await step(c, "Complete");
    const before = await served(c);
    await step(c, "Correct", at(decidedKeys(c.m), GF), 0);
    expect(rowOf(c.d, RESET_EXT_KEY).status, "premise: the reset is owed and open").toBe("scheduled");
    expect(c.d.stage!.status, "premise: the take-back left the stage complete").toBe("complete");
    expect(await served(c), "premise: the old ranks stand while the reset is open").toEqual(before);
    await step(c, "DeclareJoint");
    expect(rowOf(c.d, RESET_EXT_KEY).joint_winners_at, "the ruling was written").not.toBeNull();
    expect(c.d.stage!.status, "still complete").toBe("complete");
    expect(de(c).mid.redecided, "the bracket was decided AGAIN and the model read the refreshed ranks").toBe(1);
    const ranks = await served(c);
    expect(ranks, "the stored ranks moved").not.toEqual(before);
    expect(ranks.filter(([, r]) => r === 1).length, "both finalists are level on 1st").toBe(2);
    expect(failing(viewOf(c))).toEqual([]);
  }, 60_000);

  it("the model keeps its teeth: a twin that leaves the ranks standing on a joint ruling (the product before the fix, jointKeepsPlaces) goes red on seats-ranks, naming an entrant", async () => {
    const c = await fresh({ jointKeepsPlaces: true });
    await reachGf1(c, "wb");
    await step(c, "Complete");
    const before = await served(c);
    await step(c, "Correct", at(decidedKeys(c.m), GF), 0);
    const v = await violation(step(c, "DeclareJoint"));
    expect(rowOf(c.d, RESET_EXT_KEY).joint_winners_at, "the ruling was written").not.toBeNull();
    expect(await served(c), "the fault twin's stored ranks did not move on the ruling").toEqual(before);
    expect(v.check).toBe(DE_SEATS_RANKS_CHECK);
    expect(v.evidence.join(" | "), "the stale ranks are named, not a generic failure").toMatch(/is ranked \d+(st|nd|rd|th), the exit rounds place them \d+(st|nd|rd|th)/);
  }, 60_000);

  it("the same ruling on a stage that was never complete is quiet: the complete-and-taken-back history is what makes the ranks stale, not the ruling", async () => {
    const c = await fresh();
    await reachGf1(c, null);
    await step(c, "DeclareJoint");
    expect(c.m.completed, "premise: the ruling completed the stage").toBe(true);
    expect(failing(viewOf(c)), "a joint ruling that completes the stage ranks the finalists level, and the twin serves that").toEqual([]);
  }, 60_000);
});

describe("another sport: the same designed state in every sport of the registry", () => {
  it(`${SPORT_KEYS.length} sports: Complete, then take GF1 back - the model reads the designed state in each, and judges the ranks it served`, async () => {
    let sports = 0;
    let compared = 0;
    for (const sport of SPORT_KEYS) {
      const c = await takenBack("wb", {}, sport);
      expect(c.d.stage!.status, `${sport}: the stage stays complete`).toBe("complete");
      expect(de(c).reached.midCorrection, `${sport}: reached`).toBe(true);
      expect(de(c).mid.judged, `${sport}: the served ranks were compared`).toBeGreaterThan(0);
      compared += de(c).mid.judged;
      sports++;
    }
    expect(sports, "the sport registry is not empty").toBeGreaterThan(0);
    expect(sports).toBe(SPORT_KEYS.length);
    expect(compared, "anti-vacuity: comparisons were made").toBeGreaterThanOrEqual(sports);
  }, 120_000);
});

describe("a stale-complete WITHOUT the designed state is still red", () => {
  it("the engine refuses a Complete while a line is open; a twin that accepts it leaves a complete stage with an open line and NO decided history - red, on the title check", async () => {
    const ok = await fresh();
    await reachGf1(ok, null);
    await step(ok, "Complete");
    expect(ok.m.completed, "the positive pair: the correct twin refuses (STAGE_NOT_READY) and the stage stays open").toBe(false);
    expect(ok.d.stage!.status).toBe("active");

    const bad = await fresh({ completesUndecided: true });
    await reachGf1(bad, null);
    const v = await violation(step(bad, "Complete"));
    // The first failing check is the seats/ranks one (the completion's places are not the rows'); the check that names the stale-complete is the title one.
    expect([DE_SEATS_RANKS_CHECK, DE_TITLE_CHECK]).toContain(v.check);
    expect(bad.d.stage!.status, "the stage reads complete").toBe("complete");
    expect(bad.m.doubleElim!.seenDecided, "and was never decided: no history").toBe(false);
    const view = viewOf(bad);
    expect(failing(view)).toContain(DE_TITLE_CHECK);
    expect(failing(view), "the places the stage completed with are not the rows' either: the reference check still runs on a stale-complete").toContain(DE_SEATS_RANKS_CHECK);
    expect(de(bad).reached.midCorrection, "a stale-complete is not counted as the designed state").toBe(false);
    expect(de(bad).mid.steps).toBe(0);
    expect(evidenceOf(view, DE_TITLE_CHECK)).toMatch(/the stage is complete and [\w, -]+ is still (scheduled|in_play|needs_decision)/);
    // The same view WITH a decided history is the designed state: the open line stops being a fault - that is the guard, both directions.
    expect(failing(viewOf(bad, { decidedBefore: true })), "with a history the open line is the take-back").not.toContain(DE_TITLE_CHECK);
  }, 60_000);

  it("a take-back through a stage the model never saw decided is red too: a stage first read complete with GF1 open (a Complete the model did not see decided)", async () => {
    const c = await fresh();
    await reachGf1(c, "wb");
    await step(c, "Complete");
    await step(c, "Void", at(liveKeys(c.m), GF));
    const mem = viewOf(c);
    expect(failing(mem), "premise: designed state, quiet").toEqual([]);
    // Forget the history (a model that missed the decided step): the same stored rows are now a stale-complete.
    expect(failing({ ...mem, decidedBefore: false })).toEqual(expect.arrayContaining([DE_TITLE_CHECK]));
  }, 60_000);
});

describe("the history is per completion: a stage that is reopened forgets it was decided, and a bracket is decided only with a line settled and a title", () => {
  it("joint winners ruled (the stage completes) and then undone (the stage reopens): the model forgets the history, so a Complete the engine should refuse is a stale-complete again", async () => {
    const c = await fresh({ completesUndecided: true });
    await reachGf1(c, null);
    await step(c, "DeclareJoint");
    expect(c.m.completed, "premise: the ruling completed the stage").toBe(true);
    expect(de(c).seenDecided, "decided by a joint ruling: no result to take back, only UndoJoint, which reopens the stage").toBe(false);
    await step(c, "UndoJoint");
    expect(c.d.stage!.status, "premise: the undo reopened the stage (joint-winners.ts reopenCompletedStage)").toBe("active");
    expect(c.m.completed).toBe(false);
    expect(de(c).seenDecided, "reopened: the history is gone").toBe(false);
    expect(de(c).decidedKey).toBeNull();
    const v = await violation(step(c, "Complete"));
    expect([DE_SEATS_RANKS_CHECK, DE_TITLE_CHECK]).toContain(v.check);
    expect(failing(viewOf(c))).toContain(DE_TITLE_CHECK);
  }, 60_000);

  it("a twin whose UndoJoint leaves the stage complete is RED: the joint title was never a result to take back, the product reopens the stage (joint-winners.ts), so an open final under a complete stage is a stale-complete, not the designed state", async () => {
    const c = await fresh({ undoJointKeepsComplete: true });
    await reachGf1(c, null);
    await step(c, "DeclareJoint");
    expect(c.m.completed, "premise: the ruling completed the stage").toBe(true);
    expect(rowOf(c.d, GF).joint_winners_at, "premise: the final carries the ruling").not.toBeNull();
    const v = await violation(step(c, "UndoJoint"));
    expect(rowOf(c.d, GF).joint_winners_at, "the undo was applied").toBeNull();
    expect(c.d.stage!.status, "the faulty twin kept the stage complete").toBe("complete");
    expect([DE_SEATS_RANKS_CHECK, DE_TITLE_CHECK], "red at the UndoJoint step, in the checks a stale-complete fails").toContain(v.check);
    expect(failing(viewOf(c)), "the open final under a complete stage fails the title check").toContain(DE_TITLE_CHECK);
    expect(de(c).reached.midCorrection, "never counted as the designed state").toBe(false);
    expect(de(c).mid.steps).toBe(0);
  }, 60_000);

  it("the same ruling undone on the faithful twin: the stage reopens, the model forgets the history and is quiet - and the final is a line in play again, not a take-back", async () => {
    const c = await fresh();
    await reachGf1(c, null);
    await step(c, "DeclareJoint");
    await step(c, "UndoJoint");
    expect(c.d.stage!.status, "the product reopens (joint-winners.ts reopenCompletedStage)").toBe("active");
    expect(c.m.completed).toBe(false);
    expect([de(c).seenDecided, de(c).decidedKey, de(c).reached.midCorrection]).toEqual([false, null, false]);
  }, 60_000);

  it("a joint ruling is not a decided HISTORY: a stage a joint ruling completed has nothing to take back (the only way out is UndoJoint, which reopens it), so a line open under it is never the designed state - even after an earlier result decided it", async () => {
    const c = await fresh({ undoJointKeepsComplete: true });
    await reachGf1(c, "wb");
    await step(c, "Complete");
    expect(de(c).seenDecided, "premise: decided by a result - a take-back could follow").toBe(true);
    await step(c, "Correct", at(decidedKeys(c.m), GF), 0);
    // The reset is owed: the stage is mid-correction. A joint ruling on it decides the bracket again and the product refreshes the stored ranks (MB-012, fixed), so the
    // ruling is quiet; the history the model holds afterwards must NOT be the old result's.
    await step(c, "DeclareJoint");
    expect(de(c).seenDecided, "the last decided read was a joint ruling: not a result a take-back can follow").toBe(false);
    const v = await violation(step(c, "UndoJoint"));
    expect([DE_SEATS_RANKS_CHECK, DE_TITLE_CHECK], "red at the undo as well: the stage must reopen, and a twin that does not is a stale-complete").toContain(v.check);
  }, 60_000);

  it("a line other than a final taken back in a complete stage is still the designed state (live-confirmed 2026-12-03: GF1 voided until scheduled, then the LB final voided; the stage stayed complete): the exemption is not limited to GF1 and the reset", async () => {
    const c = await fresh();
    await reachGf1(c, "wb");
    await step(c, "Complete");
    await step(c, "Void", at(liveKeys(c.m), GF));
    await step(c, "Void", at(liveKeys(c.m), GF));
    expect(rowOf(c.d, GF).status, "premise: GF1 is scheduled again (nothing started behind the LB final)").toBe("scheduled");
    await step(c, "Void", at(liveKeys(c.m), "lb-r1-i0"));
    expect(["in_play", "scheduled"], "premise: the LB final is open").toContain(rowOf(c.d, "lb-r1-i0").status);
    expect(c.d.stage!.status, "the stage stays complete").toBe("complete");
    expect(de(c).reached.midCorrection).toBe(true);
    expect(failing(viewOf(c)), "quiet: a non-final open line in a complete stage with a decided history").toEqual([]);
  }, 60_000);

  it("bracketDecided asks both halves: no line open AND a title - each alone is not decided", async () => {
    const c = await fresh();
    await reachGf1(c, "wb");
    const decided = viewOf(c).rows;
    expect(bracketDecided(decided), "the positive pair").toBe(true);
    const gf = decided.find((r) => r.extKey === GF)!;
    // a line open
    expect(bracketDecided(decided.map((r) => (r.extKey === GF ? { ...r, status: "scheduled", outcome: null } : r))), "GF1 open").toBe(false);
    // every line settled and nobody crowned: GF1 stored as a void line (no result, nothing open) - there is no title to read
    const voided = decided.map((r) => (r.extKey === GF ? { ...r, status: "abandoned", outcome: null, home: null, away: null } : r));
    expect(voided.some((r) => ["scheduled", "in_play", "needs_decision"].includes(r.status)), "premise: no line is open").toBe(false);
    expect(bracketDecided(voided), "no title").toBe(false);
    expect(gf.status, "premise: GF1 was decided").toBe("decided");
  }, 60_000);
});

describe("each half of the design has a twin fault that breaks exactly it, and the model's own check kills it", () => {
  it("the stored ranks DRIFT while a line is open (the first two ranks swap): the old ranks must stand - red on the seats/ranks check", async () => {
    const c = await fresh({ midCorrectionDriftsPlaces: true });
    await reachGf1(c, "wb");
    await step(c, "Complete");
    const v = await violation(step(c, "Void", at(liveKeys(c.m), GF)));
    expect(v.check).toBe(DE_SEATS_RANKS_CHECK);
    expect(v.evidence.join(" ")).toMatch(/mid-correction[\s\S]*the old ranks must stand/);
  }, 60_000);

  it("the door serves NO ranks while a line is open: red, and named - the ranks it was decided with must stand", async () => {
    const c = await fresh({ midCorrectionServesNothing: true });
    await reachGf1(c, "wb");
    await step(c, "Complete");
    const v = await violation(step(c, "Void", at(liveKeys(c.m), GF)));
    expect(v.check).toBe(DE_SEATS_RANKS_CHECK);
    expect(v.evidence.join(" ")).toMatch(/serves no ranks/);
  }, 60_000);

  it("the stored ranks are NEVER refreshed once the bracket is decided again (X-FR-6 gone): the model reads the served ranks and judges them against the rows - red", async () => {
    const c = await fresh({ neverRefreshesPlaces: true });
    await reachGf1(c, "wb");
    await step(c, "Complete");
    await step(c, "Correct", at(decidedKeys(c.m), GF), 0);
    const lb = winnerOf(c.d, GF);
    const v = await violation(score(c, RESET_EXT_KEY, lb));
    expect(v.check).toBe(DE_SEATS_RANKS_CHECK);
    expect(v.evidence.join(" ")).toMatch(/ranked 1st|ranked 2nd|ranks/);
  }, 60_000);

  it("an OWED reset left as the stored void line, found after Complete and a Correct of GF1 to the LB champion: the bracket reads decided again and the places check - which reads the same owed reset - names it", async () => {
    const ok = await fresh();
    await reachGf1(ok, "wb");
    await step(ok, "Complete");
    await step(ok, "Correct", at(decidedKeys(ok.m), GF), 0);
    expect(rowOf(ok.d, RESET_EXT_KEY).status, "the positive pair: the correct twin seats the owed reset, so the stage is mid-correction").toBe("scheduled");
    const bad = await fresh({ owedResetLeft: "void" });
    await reachGf1(bad, "wb");
    await step(bad, "Complete");
    const v = await violation(step(bad, "Correct", at(decidedKeys(bad.m), GF), 0));
    expect(v.check).toBe(DE_SEATS_RANKS_CHECK);
    expect(bad.m.doubleElim!.mid.redecided, "the bracket read decided again").toBe(1);
    expect(failing(viewOf(bad)), "and the reset's own form fails beside it").toContain(DE_RESET_FORM_CHECK);
  }, 60_000);

  it("the view-level pairs: each branch of the stand comparison fails on exactly its own break, and the unbroken view is quiet and judged items", async () => {
    const c = await takenBack();
    const base = viewOf(c, { served: await served(c).then((rows) => rows.map(([entrantId, rank]) => ({ entrantId, rank }))) });
    expect(failing(base), "the unbroken view").toEqual([]);
    expect(checked(base, DE_SEATS_RANKS_CHECK), "the stand comparison judged every rank").toBeGreaterThanOrEqual(c.m.entrants.length);
    const rows = base.served!;
    const mutated: [string, DeView, RegExp][] = [
      ["a rank differs", { ...base, served: rows.map((p, i) => (i === 0 ? { ...p, rank: p.rank + 1 } : p)) }, /the old ranks must stand/],
      ["an entrant is missing", { ...base, served: rows.slice(1) }, /serves \d+ ranks/],
      ["an entrant unranked and another added", { ...base, served: [{ entrantId: "ghost", rank: 1 }, ...rows.slice(1)] }, /serves no rank/],
      ["one rank more than it was decided with (every old rank is still there)", { ...base, served: [...rows, { entrantId: "ghost", rank: rows.length + 1 }] }, /serves \d+ ranks, the ranks it was decided with are \d+/],
      ["the door served none", { ...base, served: null }, /serves no ranks/],
    ];
    let judged = 0;
    for (const [name, view, re] of mutated) {
      expect(failing(view), name).toEqual([DE_SEATS_RANKS_CHECK]);
      expect(evidenceOf(view, DE_SEATS_RANKS_CHECK), name).toMatch(re);
      judged++;
    }
    expect(judged).toBe(5);
    // Not read (undefined): nothing is compared, nothing is failed - and the count says so.
    const unread = { ...base };
    delete (unread as { served?: unknown }).served;
    expect(failing(unread)).toEqual([]);
    expect(checked(unread, DE_SEATS_RANKS_CHECK), "an unread door judges nothing").toBeLessThan(checked(base, DE_SEATS_RANKS_CHECK));
    // No decided history: the stand comparison is not asked (the stage is a stale-complete, the title check's).
    expect(failing({ ...base, decidedBefore: false })).toContain(DE_TITLE_CHECK);
  }, 60_000);
});

describe("the reach counts and the cell: how many mid-correction states a sequence reached is counted, and a reached one that was never judged is a named vacuity line", () => {
  const WEIGHTS = { Start: 3, Score: 10, Complete: 6, Void: 6 } as const;
  const cell = (opts: DoubleElimFakeOpts, sport: string, runs: number): RunCellInput => {
    const variant = offlineBuilderDefault(sport);
    return {
      cell: `double_elim|${sport}`, row: "double_elim", sport, variant, doubleElim: true,
      newDriverState: async (n) => {
        const real = new FakeDoubleElimDriver(opts);
        return { real, model: await newModelState({ driver: real, row: "double_elim", sport, variant, entrants: MODEL_ENTRANTS, tag: `t${n}`, doubleElim: true }) };
      },
      runs, maxCommands: 40, seed: SEED, fences: true, timeLimitMs: 120_000, regressions: [], bias: WEIGHTS,
    };
  };

  it("the generator, weighted toward Complete and Void, reaches the state on the correct twin in every sport, judges its ranks, raises nothing - and zero reached would be a failure here", async () => {
    let sports = 0;
    let reached = 0;
    let judged = 0;
    for (const sport of SPORT_KEYS) {
      const r = await runCell(cell({}, sport, 80));
      expect(r.failure, `${sport}: ${JSON.stringify(r.failure?.evidence ?? null)}`).toBeNull();
      const reach = r.doubleElim!;
      expect(reach.midCorrection, `${sport}: no run reached a mid-correction state in ${reach.runs} runs`).toBeGreaterThan(0);
      expect(reach.midJudged, `${sport}: reached and never judged`).toBeGreaterThan(0);
      expect(reach.midSteps).toBeGreaterThanOrEqual(reach.midJudged);
      reached += reach.midCorrection;
      judged += reach.midJudged;
      sports++;
    }
    expect(sports).toBe(SPORT_KEYS.length);
    expect(reached, "anti-vacuity: states reached").toBeGreaterThan(0);
    expect(judged, "anti-vacuity: comparisons made").toBeGreaterThan(0);
    console.info(`mid-correction over ${sports} sports x 80 runs: ${reached} runs reached it, ${judged} step(s) compared the served ranks`);
  }, 600_000);

  it("the generator finds the three faults it can reach by itself (the fourth - ranks never refreshed - needs a Correct of GF1 AFTER Complete, one run in hundreds: the hand-driven pair above owns it)", async () => {
    const found: Record<string, string | undefined> = {};
    for (const [name, opts] of Object.entries({
      drift: { midCorrectionDriftsPlaces: true }, servesNothing: { midCorrectionServesNothing: true }, staleComplete: { completesUndecided: true },
    } as Record<string, DoubleElimFakeOpts>)) {
      found[name] = (await runCell(cell(opts, SPORT, 200))).failure?.check;
    }
    expect(Object.keys(found).length, "anti-vacuity: three faults run").toBe(3);
    expect(found.drift).toBe(DE_SEATS_RANKS_CHECK);
    expect(found.servesNothing).toBe(DE_SEATS_RANKS_CHECK);
    expect([DE_SEATS_RANKS_CHECK, DE_TITLE_CHECK]).toContain(found.staleComplete);
  }, 300_000);

  it("vacuityOf: a state reached and never judged is one named line; reached and judged is none; not reached is none (it is a rare state - owed by this file, not by a cell)", async () => {
    const r = await runCell(cell({}, SPORT, 80));
    const reach = r.doubleElim!;
    const input = (over: Partial<typeof reach>): Parameters<typeof vacuityOf>[0] => ({
      counts: r.counts, stepChecks: r.stepChecks, foldParity: r.foldParity, informative: r.informativeSteps, stageKind: "double_elim", entrantKind: null,
      doubleElim: { optIn: r.optInCounts!, reach: { ...reach, ...over } },
    });
    expect(reach.midCorrection, "premise: this cell reached it").toBeGreaterThan(0);
    const lines = (over: Partial<typeof reach>) => vacuityOf(input(over)).filter((l) => /line back in play/.test(l));
    expect(lines({}), "reached and judged").toEqual([]);
    expect(lines({ midJudged: 0, midUnread: 3 }), "reached and never judged").toHaveLength(1);
    expect(lines({ midJudged: 0, midUnread: 3 })[0]).toMatch(/3 step\(s\) had none in hand/);
    expect(lines({ midCorrection: 0, midJudged: 0, midSteps: 0 }), "not reached: a rare state, not owed by a cell").toEqual([]);
  }, 120_000);
});

describe("decided AGAIN with a door that serves nothing: red for a result, counted for a title that may be served level", () => {
  it("a twin whose door serves nothing once the correction decided the bracket again is RED on seats-ranks, naming the missing ranks - the faithful twin is quiet on the same sequence", async () => {
    for (const [name, opts, expectRed] of [["faithful", {}, false], ["door serves nothing once redecided", { redecidedServesNothing: true }, true]] as const) {
      const c = await fresh(opts);
      await reachGf1(c, "wb");
      await step(c, "Complete");
      await step(c, "Correct", at(decidedKeys(c.m), GF), 0);
      const lbChampion = winnerOf(c.d, GF);
      const red = await score(c, RESET_EXT_KEY, lbChampion).then(() => null, (e: unknown) => e);
      if (!expectRed) {
        expect(red, `${name}: quiet`).toBeNull();
        expect(de(c).mid.redecided, `${name}: anti-vacuity - the bracket WAS decided again`).toBe(1);
        expect(de(c).mid.redecidedUnserved).toBe(0);
      } else {
        expect(red, `${name}: a ModelViolation`).toBeInstanceOf(ModelViolation);
        expect((red as ModelViolation).check).toBe(DE_SEATS_RANKS_CHECK);
        expect((red as ModelViolation).evidence.join(" | ")).toMatch(/decided again by a result and the standings door serves no ranks/);
        expect(de(c).mid.redecidedUnserved, "counted as well").toBe(1);
      }
    }
  }, 60_000);

  it("a re-decided JOINT title whose door serves nothing is COUNTED, not red (a level table may be served rank: null): the same fault twin, the ruling instead of a score", async () => {
    const c = await fresh({ redecidedServesNothing: true });
    await reachGf1(c, "wb");
    await step(c, "Complete");
    await step(c, "Correct", at(decidedKeys(c.m), GF), 0);
    await step(c, "DeclareJoint");
    expect(rowOf(c.d, RESET_EXT_KEY).joint_winners_at, "premise: the joint ruling decided the bracket again").not.toBeNull();
    expect(de(c).mid.redecided, "anti-vacuity: the model read the ranks again").toBe(1);
    expect(de(c).mid.redecidedUnserved, "the door served none: counted").toBe(1);
    expect(failing(viewOf(c)), "and quiet: only a result's title is asked to be served").toEqual([]);
  }, 60_000);

  it("the view: a re-decided champion with no ranks fails; the flag absent or false fails nothing (a joint or vacant title is only counted - it may be served level)", async () => {
    const c = await fresh();
    await reachGf1(c, "wb");
    await step(c, "Complete");
    const view = viewOf(c);
    expect(view.rows.length, "anti-vacuity: a real drawn, decided bracket was judged").toBeGreaterThan(0);
    expect(failing({ ...view, redecidedUnserved: true })).toContain(DE_SEATS_RANKS_CHECK);
    expect(failing({ ...view, redecidedUnserved: false })).toEqual([]);
    expect(failing(view), "absent").toEqual([]);
  }, 60_000);
});

describe("the MB-011 replay owes the mid-correction state: a quiet replay that never reached it is VACUOUS (a replay is exempt from the cell's coverage lines, so this binds it)", () => {
  const mb = loadRegressions().find((r) => r.id === "MB-011")!;
  const replay = async (over: Partial<typeof mb> = {}, opts: DoubleElimFakeOpts = {}) => {
    const r = { ...mb, ...over };
    const variant = r.variant;
    return runCell({
      cell: r.cell, row: "double_elim", sport: "boardgame", variant, doubleElim: true,
      newDriverState: async (n) => {
        const real = new FakeDoubleElimDriver(opts);
        return { real, model: await newModelState({ driver: real, row: "double_elim", sport: "boardgame", variant, entrants: MODEL_ENTRANTS, tag: `r${n}`, doubleElim: true }) };
      },
      runs: 1, maxCommands: r.maxCommands, seed: r.seed, ...(r.path === undefined ? {} : { path: r.path }), ...(r.replayPath === null ? {} : { replayPath: r.replayPath }),
      fences: replayFences(r), timeLimitMs: 120_000, regressions: loadRegressions(),
    });
  };

  it("the case is on the table and owes exactly the mid-correction reach", () => {
    expect(mb, "MB-011 is committed").toBeDefined();
    expect(mb.status).toBe("fixed");
    expect([...REPLAY_REACH_OWED.keys()], "MB-011 and MB-012 owe a reach, no other case").toEqual(["MB-011", "MB-012"]);
  });

  it("the committed MB-011 replay on the twin reaches the state exactly once, is quiet, and owes nothing - the pin the cell's vacuity cannot give", async () => {
    const rep = await replay();
    expect(rep.failure, JSON.stringify(rep.failure?.evidence ?? null)).toBeNull();
    expect(rep.doubleElim!.midCorrection, "the replay walks a path that REACHES the mid-correction state").toBe(1);
    expect(rep.doubleElim!.midJudged, "and judged the ranks there").toBeGreaterThan(0);
    expect(replayReachOwed(mb, rep)).toEqual([]);
    expect(verdictOf(rep, mb)).toBe("ok");
  }, 120_000);

  it("a replay that reaches nothing is VACUOUS with the case named; a failing replay, another case and no replay owe nothing here", async () => {
    const real = await replay();
    const none = { ...real, doubleElim: { ...real.doubleElim!, midCorrection: 0 } };
    const lines = replayReachOwed(mb, none);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^MB-011's replay never reached a completed stage with a line back in play/);
    expect(verdictOf(none, mb), "a quiet replay with zero reach is vacuous").toBe("vacuous");
    expect(verdictOf(real, mb), "the same replay with the reach is ok").toBe("ok");
    // Owed nothing: a replay that failed (its own verdict), another case, a cell with no replay, a report with no double-elimination reach to read (named, not passed).
    expect(replayReachOwed(mb, { ...none, failure: { check: "model-de-seats-agree-with-ranks", seed: 1, path: "", replayPath: null, commands: [], evidence: [], said: null, known: null, ambiguous: [] } })).toEqual([]);
    expect(replayReachOwed({ id: "MB-010" }, none)).toEqual([]);
    expect(replayReachOwed(null, none)).toEqual([]);
    expect(replayReachOwed(mb, { failure: null }).join(" ")).toMatch(/ran without a double-elimination reach to read/);
  }, 120_000);

  it("a replay that drifted off its committed path (another seed, no path: one ordinary run) reaches nothing on the real runCell and is vacuous end to end", async () => {
    const drifted = await replay({ seed: mb.seed + 1, path: undefined, replayPath: null } as Partial<typeof mb>);
    expect(drifted.failure, "premise: the drifted replay is quiet on the faithful twin").toBeNull();
    expect(drifted.doubleElim!.midCorrection, "premise: it never got to the state").toBe(0);
    expect(verdictOf(drifted, mb)).toBe("vacuous");
  }, 120_000);
});

describe("the MB-012 replay owes a joint ruling over a taken-back bracket: a quiet replay that never reached it is VACUOUS (the case is fixed in the product, so the replay is quiet by design)", () => {
  const mb = loadRegressions().find((r) => r.id === "MB-012")!;
  const replay = async () => {
    const variant = mb.variant;
    return runCell({
      cell: mb.cell, row: "double_elim", sport: "tabletennis", variant, doubleElim: true,
      newDriverState: async (n) => {
        const real = new FakeDoubleElimDriver();
        return { real, model: await newModelState({ driver: real, row: "double_elim", sport: "tabletennis", variant, entrants: MODEL_ENTRANTS, tag: `r${n}`, doubleElim: true }) };
      },
      runs: 1, maxCommands: mb.maxCommands, seed: mb.seed, ...(mb.path === undefined ? {} : { path: mb.path }), ...(mb.replayPath === null ? {} : { replayPath: mb.replayPath }),
      fences: replayFences(mb), timeLimitMs: 120_000, regressions: loadRegressions(),
    });
  };

  it("the committed MB-012 replay on the faithful twin is quiet, reaches a line back in play, a joint ruling and a bracket decided again, and owes nothing", async () => {
    expect(mb, "MB-012 is committed").toBeDefined();
    expect(mb.status).toBe("fixed");
    const rep = await replay();
    expect(rep.failure, JSON.stringify(rep.failure?.evidence ?? null)).toBeNull();
    // the counts are summed over the executions the replay path makes (several, one per shrink step it walks), so they are asserted reached, not counted
    for (const k of ["midCorrection", "joint", "redecided"] as const) expect(rep.doubleElim![k], `the replay reached ${k}`).toBeGreaterThan(0);
    expect(replayReachOwed(mb, rep)).toEqual([]);
    expect(verdictOf(rep, mb)).toBe("ok");
  }, 120_000);

  it("each of the three reaches binds: a quiet replay that reached two of them is VACUOUS with the case named, and the real one is ok", async () => {
    const real = await replay();
    let bound = 0;
    for (const lacking of ["midCorrection", "joint", "redecided"] as const) {
      const none = { ...real, doubleElim: { ...real.doubleElim!, [lacking]: 0 } };
      const lines = replayReachOwed(mb, none);
      expect(lines, `without ${lacking}`).toHaveLength(1);
      expect(lines[0], `without ${lacking}`).toMatch(/^MB-012's replay never reached a joint ruling that decided a completed stage's taken-back bracket again/);
      expect(verdictOf(none, mb), `without ${lacking}: a quiet replay with a reach missing is vacuous`).toBe("vacuous");
      bound++;
    }
    expect(bound, "all three counters were zeroed in turn").toBe(3);
    expect(verdictOf(real, mb), "the same replay with every reach is ok").toBe("ok");
  }, 120_000);
});
