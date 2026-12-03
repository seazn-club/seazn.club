// W6 app PR B, Task 8 (X-CH-10 <- RB6-C5; owner rulings 267, 305(b), 306(a); design §4.2 "Joint winners", call 7): a double elimination's DECIDING MATCH takes a joint ruling - the grand final (GF1) while its reset is not owed, or the reset once it is owed. Before this task three refusals stood in the way (the usecase's own `conditional` check, the shared predicate's `conditional` term and its whole-kind `stage_kind` term) and the W4 B5b N-1 test here pinned `JOINT_WINNERS_NOT_A_FINAL` on a seated, unplayed grand final. ONE clause of the shared predicate owns the rule now, read from the stored row alone: a reset is seated if and only if it is owed (Task 5's invariant, `settleReset`), so the predicate's own seat requirement is the "owed" test and takes no new input.
//
// EXPECTED VALUES come from the rulebook's oracle in `packages/reference` - `placesRB6` (a joint title is two 1sts and no 2nd), `resetOwedRB6`, `stageCompleteRB6` - and from rows this file reads BEFORE the step under test. Who the finalists are is read off the stored outcomes of the lanes' last lines, never from seat order.
//
// Sports: badminton carries the bracket cases (the predicate and the usecase read no sport field); the two sports that HOLD a level bracket line are their own named case (a joint ruling over a held line); and the declare / undo / owed-reset sequence runs over the WHOLE registry through the sport-blind door (`core.forfeit`).
//
// MB-012 (the last describe): a joint ruling on a stage that ALREADY completed - a final or an owed reset taken back under a complete stage - refreshes the stored places in the ruling's
// own transaction, as a score does (usecases/joint-winners.ts calls refreshCompletedBracketPlacementTx). It runs over a double elimination (a corrected GF1, a taken-back GF1, a taken-back reset, and the undo-then-declare sequence), every sport of the registry
// (walkovers, the sport-blind door) and a knockout (the other `PLACEMENT_REFRESH_KINDS` member).
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/joint-winners-double-elim.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

// `getPublicDivision` reads through the data cache; outside a Next request it is the function itself.
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));

import { builtinModules } from "@seazn/engine/sports";
import { forEachSportAsync } from "@seazn/engine/testkit";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { jointWinnersOffered } from "@/lib/joint-winners";
import { RESET_EXT_KEY, resetRowForm, resetRowFormOrNull, type ResetRowForm } from "@/lib/reset-row";
import { divisionTitle, type DivisionTitle } from "@/server/public-site/champion";
import { getPublicDivision } from "@/server/public-site/data";
import { refreshCompletedBracketPlacement } from "@/server/engine-db/competition";
import { declaredVariant, legacyAbandon, seedBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { fixtureRow, heldFootball, playBadminton, post, rowsOf, type FixtureRow } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import {
  GF1_STATES,
  bracketProgression,
  placesRB6,
  resetOwedRB6,
  stageCompleteRB6,
  type DoubleElimTitle,
  type Gf1State,
} from "../../../../../../packages/reference/src/index.ts";
import { declareJointWinners, undoJointWinners } from "../joint-winners";
import { completeStage, getStandings } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { writeEntrantPatch } from "../entrants";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

// ─── the rig ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const scene = (n = 4, reset = true) =>
  seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: n, stageConfig: { bracketReset: reset } });
type Scene = Awaited<ReturnType<typeof scene>>;

const byKey = (rows: readonly FixtureRow[], key: string): FixtureRow => {
  const r = rows.find((x) => x.ext_key === key);
  if (r === undefined) throw new Error(`rig: no line ${key}`);
  return r;
};
/** The highest-numbered line of a lane: the WB final / the LB final (rounds number sparsely, so the round, never the position). */
const laneFinal = (rows: readonly FixtureRow[], prefix: "wb-" | "lb-"): FixtureRow => {
  const lane = rows.filter((r) => r.ext_key?.startsWith(prefix));
  if (lane.length === 0) throw new Error(`rig: no ${prefix} lane`);
  return [...lane].sort((a, b) => b.round_no - a.round_no || b.seq_in_round - a.seq_in_round)[0]!;
};
const notGfOrReset = (r: FixtureRow) => r.ext_key !== "gf" && r.ext_key !== RESET_EXT_KEY;

/** Play every seated, scheduled line `pick` accepts until none is left (home wins). */
async function playRows(auth: AuthCtx, stageId: string, pick: (r: FixtureRow) => boolean): Promise<number> {
  let played = 0;
  for (let guard = 0; guard < 80; guard++) {
    const next = (await rowsOf(stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null && pick(r));
    if (next === undefined) return played;
    await playBadminton(auth, next.id, true);
    played++;
  }
  throw new Error("rig: the bracket did not finish in 80 lines");
}
const playToGf1 = async (s: Scene): Promise<void> => {
  expect(await playRows(s.auth, s.stageId, notGfOrReset), "rig: lines played before GF1").toBeGreaterThan(0);
};

/** The two grand finalists as the rulebook names them: the WB champion won the WB final, the LB champion the LB final. */
async function champions(stageId: string): Promise<{ wb: string; lb: string }> {
  const rows = await rowsOf(stageId);
  const wb = laneFinal(rows, "wb-").outcome?.winner;
  const lb = laneFinal(rows, "lb-").outcome?.winner;
  if (wb === undefined || lb === undefined) throw new Error("rig: the lanes' last lines are not decided");
  return { wb, lb };
}
/** Decide GF1 by play for the WB champion or the LB champion - found by identity, never by which seat is home. */
async function decideGf1(s: Scene, who: "wb" | "lb"): Promise<void> {
  const gf = byKey(await rowsOf(s.stageId), "gf");
  const target = (await champions(s.stageId))[who];
  await playBadminton(s.auth, gf.id, gf.home_entrant_id === target);
}

/** A fixture's stored columns the ruling reads and writes. */
interface Stored {
  id: string;
  status: string;
  outcome: unknown;
  home: string | null;
  away: string | null;
  jointAt: Date | null;
  scheduledAt: string | null;
  courtId: string | null;
  venueId: string | null;
  locked: boolean;
}
const storedOf = async (id: string): Promise<Stored> =>
  (
    await sql<Stored[]>`
      select id, status, outcome, home_entrant_id as home, away_entrant_id as away, joint_winners_at as "jointAt",
             scheduled_at::text as "scheduledAt", court_id as "courtId", venue_id as "venueId", schedule_locked as locked
        from fixtures where id = ${id}`
  )[0]!;
const resetOf = async (stageId: string): Promise<Stored> => {
  const [r] = await sql<{ id: string }[]>`select id from fixtures where stage_id = ${stageId} and ext_key = ${RESET_EXT_KEY}`;
  if (r === undefined) throw new Error("rig: the stage has no gf-reset row");
  return storedOf(r.id);
};
const formOf = (r: Stored): ResetRowForm => resetRowForm({ status: r.status, outcome: r.outcome, home_entrant_id: r.home, away_entrant_id: r.away });
const stageStatus = async (id: string) => (await sql<{ status: string }[]>`select status from stages where id = ${id}`)[0]!.status;
const slotOf = (r: Stored) => [r.scheduledAt, r.courtId, r.venueId, r.locked] as const;
const NO_SLOT = [null, null, null, false] as const;

/** Give the reset a time, a venue and a court, pinned: the slot RB6-G8 lets an "if needed" row hold. */
async function giveSlot(s: Scene): Promise<Stored> {
  const [v] = await sql<{ id: string }[]>`insert into venues (org_id, name, address) values (${s.auth.orgId}, 'Main Arena', '12 Court Road') returning id`;
  const [c] = await sql<{ id: string }[]>`insert into courts (venue_id, org_id, name) values (${v!.id}, ${s.auth.orgId}, 'Court 1') returning id`;
  const reset = await resetOf(s.stageId);
  await sql`update fixtures set scheduled_at = '2031-01-15T10:00:00Z', court_id = ${c!.id}, venue_id = ${v!.id}, schedule_locked = true where id = ${reset.id}`;
  const given = await resetOf(s.stageId);
  expect(slotOf(given), "rig: the reset holds a slot").not.toEqual(NO_SLOT);
  return given;
}

/** The desk's own input to the predicate: the stored row, `joint_winners_at` an ISO instant or null (the fixture page hands the console exactly that). */
async function offeredOnRow(id: string): Promise<boolean> {
  const [f] = await sql<{ is_final: boolean; third_place: boolean; status: string; home_entrant_id: string | null; away_entrant_id: string | null; joint_winners_at: Date | null }[]>`
    select is_final, third_place, status, home_entrant_id, away_entrant_id, joint_winners_at from fixtures where id = ${id}`;
  return jointWinnersOffered({ ...f!, joint_winners_at: f!.joint_winners_at === null ? null : f!.joint_winners_at.toISOString() });
}

/** What the usecase answers: "accepted" (the ruling is WRITTEN), or the named refusal code. Any other failure is a defect, not an answer. */
async function declareAnswer(auth: AuthCtx, id: string): Promise<string> {
  try {
    await declareJointWinners(auth, id);
    return "accepted";
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string" && code.startsWith("JOINT_WINNERS_")) return code;
    throw err;
  }
}

/** The settleReset results the calls inside `run` produced, so a released slot is read where the product reports it (the spy sees every call site). */
async function settleResults(run: () => Promise<unknown>) {
  const spy = vi.spyOn(await import("@/server/engine-db/competition/reset-row"), "settleReset");
  const seen = spy.mock.results.length;
  try {
    await run();
    return (await Promise.all(spy.mock.results.slice(seen).map((x) => x.value))) as { releasedSlot: { fixtureId: string } | null }[];
  } finally {
    spy.mockRestore();
  }
}
const releasedBy = async (run: () => Promise<unknown>) => (await settleResults(run)).flatMap((r) => (r.releasedSlot === null ? [] : [r.releasedSlot]));

/** The rulebook's form of the reset row for a GF1 state, reset setting ON (RB6-G6, G11): "if needed" while GF1 is unsettled, owed or void once it is settled. */
const expectedForm = (state: Gf1State): ResetRowForm => (state === "unsettled" ? "if_needed" : resetOwedRB6("reset_if_needed", state) ? "owed" : "not_owed");

/** Every entrant's place, read from the stage's stored placement; asserted against the rulebook's `placesRB6` for the title, over the exits read from the stored lines. */
async function expectPlaces(s: Scene, title: DoubleElimTitle, label: string): Promise<number> {
  const rows = await rowsOf(s.stageId);
  const exits = rows
    .filter((r) => /^lb-r\d+-i\d+$/.test(r.ext_key ?? "") && r.status === "decided")
    .map((r) => ({ entrantId: r.outcome!.loser!, lbRound: Number(/^lb-r(\d+)-/.exec(r.ext_key!)![1]) + 1 }));
  const want = placesRB6({ title, exits });
  const got = ((await getStandings(s.auth, s.stageId)).rows as { entrantId: string; rank: number }[]).map((r) => [r.entrantId, r.rank] as const);
  expect(got.length, `${label}: one stored place per entrant (anti-vacuity)`).toBeGreaterThan(0);
  expect(new Map(got), `${label}: every place is the rulebook's`).toEqual(want);
  return got.length;
}

/** The public title as the live page, its OG card and the hub's Table tab read it. */
async function publicTitle(s: Scene): Promise<DivisionTitle | null> {
  const [slugs] = await sql<{ org: string; comp: string; div: string }[]>`
    select o.slug as org, c.slug as comp, d.slug as div from divisions d
      join competitions c on c.id = d.competition_id join organizations o on o.id = d.org_id where d.id = ${s.divisionId}`;
  await sql`update competitions set visibility = 'public' where id = ${s.competitionId}`;
  const data = await getPublicDivision(slugs!.org, slugs!.comp, slugs!.div);
  expect(data, "the public division reads").not.toBeNull();
  const t = divisionTitle(data!.stages, data!.fixtures, data!.standings, data!.pools);
  return t?.kind === "joint" ? { kind: "joint", winners: [...t.winners].sort() as [string, string] } : t;
}
const jointOf = (a: string, b: string): DivisionTitle => ({ kind: "joint", winners: [a, b].sort() as [string, string] });

// ─── X-CH-10 ───────────────────────────────────────────────────────────────────────────────────────────────────────────

describe("X-CH-10: a double elimination's deciding match takes a joint ruling", () => {
  it.skipIf(!HAS_DB)("X-CH-10 joint winners on a seated, unplayed grand final: accepted; the reset is not owed and is written void", async () => {
    // differential: today JOINT_WINNERS_NOT_A_FINAL (the old pinned test, W4 B5b N-1)
    const s = await scene(4);
    await playToGf1(s);
    const gf = byKey(await rowsOf(s.stageId), "gf");
    expect([gf.status, gf.home_entrant_id !== null, gf.away_entrant_id !== null], "premise: GF1 is seated and unplayed").toEqual(["scheduled", true, true]);
    expect(formOf(await resetOf(s.stageId)), "premise: the reset is 'if needed'").toBe(expectedForm("unsettled"));
    expect(await offeredOnRow(gf.id), "the desk offers the ruling on it").toBe(true);
    const ch = await champions(s.stageId);

    expect(await declareJointWinners(s.auth, gf.id)).toEqual({ fixture_id: gf.id, stage_completed: true });

    const ruled = await storedOf(gf.id);
    expect([ruled.status, ruled.outcome, ruled.jointAt !== null], "GF1 is stored decided with no outcome and the ruling").toEqual(["decided", null, true]);
    const reset = await resetOf(s.stageId);
    expect(formOf(reset), "the rulebook: a joint GF1 owes no reset, so it is the stored void").toBe(expectedForm("joint"));
    expect([reset.status, reset.outcome, reset.home, reset.away], "void: abandoned, no result, nobody seated").toEqual(["abandoned", null, null, null]);
    expect(stageCompleteRB6("reset_if_needed", "joint", "unplayed"), "oracle: the stage is complete").toBe(true);
    expect(await stageStatus(s.stageId), "the declaration completed the stage").toBe("complete");
    // both finalists rank 1st, nobody 2nd
    const placed = await expectPlaces(s, { kind: "joint", winners: [ch.wb, ch.lb] }, "joint GF1");
    expect(placed, "every entrant has a place").toBe(4);
    const ranks = ((await getStandings(s.auth, s.stageId)).rows as { entrantId: string; rank: number }[]).map((r) => r.rank).sort((a, b) => a - b);
    expect([ranks.filter((r) => r === 1).length, ranks.includes(2)], "two 1sts, no 2nd (RB6-R8)").toEqual([2, false]);
    expect(await publicTitle(s), "the public title names both").toEqual(jointOf(ch.wb, ch.lb));
    expect(await offeredOnRow(gf.id), "no longer offered").toBe(false);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-CH-10 undone on the grand final: the reset is 'if needed' again; declared and undone twice, and the slot is reported once per placement", async () => {
    // The slot's invariant: `releasedSlot` is non-null exactly when the reset row held a slot at that write, and an undo never gives a slot back.
    let valuesAsserted = 0;
    for (const replaceBeforeSecond of [false, true]) {
      const s = await scene(4);
      await playToGf1(s);
      const gf = byKey(await rowsOf(s.stageId), "gf");
      const given = await giveSlot(s);
      const label = replaceBeforeSecond ? "run 2 (re-placed before the second declaration)" : "run 1";

      // declaration 1: the void write gives the slot back, reported once
      expect(await releasedBy(() => declareJointWinners(s.auth, gf.id)), `${label}: declaration 1 reports the reset's slot`).toEqual([{ fixtureId: given.id }]);
      let reset = await resetOf(s.stageId);
      expect([formOf(reset), slotOf(reset)], `${label}: declared: void, no slot`).toEqual([expectedForm("joint"), NO_SLOT]);
      valuesAsserted++;

      // the undo: "if needed" again, unscheduled; it gives no slot back
      expect(await releasedBy(() => undoJointWinners(s.auth, gf.id)), `${label}: an undo never gives a slot back`).toEqual([]);
      reset = await resetOf(s.stageId);
      expect([formOf(reset), slotOf(reset), (await storedOf(gf.id)).status], `${label}: undone: 'if needed', unscheduled, GF1 open again`).toEqual([expectedForm("unsettled"), NO_SLOT, "scheduled"]);
      expect(await stageStatus(s.stageId), `${label}: the stage is active again`).toBe("active");
      expect(await offeredOnRow(gf.id), `${label}: offered again`).toBe(true);
      valuesAsserted++;

      // declaration 2
      const replaced = replaceBeforeSecond ? await giveSlot(s) : null;
      const second = await releasedBy(() => declareJointWinners(s.auth, gf.id));
      expect(second, `${label}: declaration 2 reports a slot exactly when the reset held one`).toEqual(replaced === null ? [] : [{ fixtureId: replaced.id }]);
      reset = await resetOf(s.stageId);
      expect([formOf(reset), slotOf(reset)], `${label}: declared again: void, no slot`).toEqual([expectedForm("joint"), NO_SLOT]);
      expect(await stageStatus(s.stageId), `${label}: complete again`).toBe("complete");
      valuesAsserted++;
    }
    expect(valuesAsserted, "2 runs x (declaration 1, undo, declaration 2) asserted").toBe(6);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-CH-10 joint winners on an owed reset through the server usecase: accepted, and it settles the stage", async () => {
    // differential: today the usecase's own `conditional` check refuses (NOT_A_FINAL), before it ever asks the predicate
    const s = await scene(4);
    await playToGf1(s);
    await decideGf1(s, "lb");
    const ch = await champions(s.stageId);
    const reset = await resetOf(s.stageId);
    expect(formOf(reset), "premise: the LB champion won GF1, so the reset is owed").toBe(expectedForm("lb_won"));
    expect(expectedForm("lb_won"), "oracle: owed").toBe("owed");
    expect(stageCompleteRB6("reset_if_needed", "lb_won", "unplayed"), "oracle: the stage waits on the owed reset").toBe(false);
    expect(await stageStatus(s.stageId), "premise: the stage is still active").toBe("active");
    const gfBefore = await storedOf(byKey(await rowsOf(s.stageId), "gf").id);
    expect(await offeredOnRow(reset.id), "the desk offers the ruling on the owed reset").toBe(true);

    expect(await declareJointWinners(s.auth, reset.id)).toEqual({ fixture_id: reset.id, stage_completed: true });

    const ruled = await storedOf(reset.id);
    expect([ruled.status, ruled.outcome, ruled.jointAt !== null, [ruled.home, ruled.away].sort()], "the reset is stored decided, no outcome, ruled, both finalists still seated").toEqual([
      "decided",
      null,
      true,
      [ch.lb, ch.wb].sort(),
    ]);
    expect(await storedOf(gfBefore.id), "GF1 is untouched").toEqual(gfBefore);
    expect(stageCompleteRB6("reset_if_needed", "lb_won", "decided"), "oracle: a decided reset completes the stage").toBe(true);
    expect(await stageStatus(s.stageId), "the declaration settled the stage").toBe("complete");
    await expectPlaces(s, { kind: "joint", winners: [ch.wb, ch.lb] }, "joint on the owed reset");
    expect(await publicTitle(s), "the public title names both finalists").toEqual(jointOf(ch.wb, ch.lb));
    expect(await offeredOnRow(reset.id), "no longer offered").toBe(false);

    // the undo: the reset is owed and open again, the stage active, no title
    expect(await undoJointWinners(s.auth, reset.id)).toEqual({ fixture_id: reset.id, status: "scheduled" });
    const back = await resetOf(s.stageId);
    expect([formOf(back), [back.home, back.away].sort(), back.jointAt], "undone: owed, both finalists seated, no ruling").toEqual(["owed", [ch.lb, ch.wb].sort(), null]);
    expect(await stageStatus(s.stageId), "undone: the stage waits again").toBe("active");
    expect(await publicTitle(s), "undone: no public title (the owed reset is open)").toBeNull();
    expect(await offeredOnRow(reset.id), "offered again").toBe(true);
    // ...and the reset can still be PLAYED: the ruling was a choice, not a lock
    await playBadminton(s.auth, reset.id, back.home === ch.lb);
    expect((await completeStage(s.auth, s.stageId)).completed || (await stageStatus(s.stageId)) === "complete", "a played reset completes the stage").toBe(true);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-CH-10 a LEGACY abandoned owed reset (an older build's abandon, both finalists still seated) takes the ruling: declared it completes with the rulebook's places, undone it is abandoned and seated again, a second declare is clean", async () => {
    // The funnel refuses this abandon now (RESET_OWED_NEEDS_A_RESULT), but rows an older build wrote still exist. `abandoned` is an open status of the predicate, so the ruling is
    // its way out too - and the Undo restores exactly what the ledger row kept.
    const s = await scene(4);
    await playToGf1(s);
    await decideGf1(s, "lb");
    const ch = await champions(s.stageId);
    const reset = await resetOf(s.stageId);
    await post(s.auth, reset.id, "core.start");
    await legacyAbandon(reset.id);
    const legacy = await resetOf(s.stageId);
    expect([legacy.status, legacy.outcome, [legacy.home, legacy.away].sort()], "premise: abandoned, no result, both finalists still seated").toEqual(["abandoned", null, [ch.wb, ch.lb].sort()]);
    const unreadable = (r: Stored) => resetRowFormOrNull({ status: r.status, outcome: r.outcome, home_entrant_id: r.home, away_entrant_id: r.away });
    expect(unreadable(legacy), "premise: an abandoned reset holding both finalists is none of the four stored forms (the readers answer 'unreadable'; the ruling must not need a form)").toBeNull();
    expect(await offeredOnRow(legacy.id), "the predicate offers it").toBe(true);
    const title = jointOf(ch.wb, ch.lb);
    const wantComplete = stageCompleteRB6("reset_if_needed", "lb_won", "settled");
    let checked = 0;
    for (const round of [1, 2]) {
      const done = await declareJointWinners(s.auth, legacy.id);
      expect(done.stage_completed, `declare ${round}: the rulebook completes the stage`).toBe(wantComplete);
      const ruled = await resetOf(s.stageId);
      expect([ruled.status, ruled.outcome, ruled.jointAt !== null, [ruled.home, ruled.away].sort()], `declare ${round}: decided, no result, ruled, finalists seated`).toEqual(["decided", null, true, [ch.wb, ch.lb].sort()]);
      expect(await stageStatus(s.stageId), `declare ${round}: the stage is complete`).toBe("complete");
      await expectPlaces(s, { kind: "joint", winners: [ch.wb, ch.lb] }, `declare ${round} on a legacy abandoned reset`);
      expect(await publicTitle(s), `declare ${round}: the public title is the joint pair`).toEqual(title);
      await undoJointWinners(s.auth, legacy.id);
      const back = await resetOf(s.stageId);
      expect([back.status, back.outcome, back.jointAt, [back.home, back.away].sort(), unreadable(back)], `undo ${round}: abandoned and seated again, exactly the legacy row`).toEqual(["abandoned", null, null, [ch.wb, ch.lb].sort(), null]);
      expect(await stageStatus(s.stageId), `undo ${round}: the stage runs again`).toBe("active");
      expect(await offeredOnRow(back.id), `undo ${round}: offered again`).toBe(true);
      checked++;
    }
    expect(checked, "declare/undo rounds asserted (the second declare is the clean re-do)").toBe(2);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-CH-10 an unseated reset is not offered and is refused: 'if needed' and not owed, each by JOINT_WINNERS_NOT_A_FINAL, nothing written", async () => {
    let cases = 0;
    for (const state of ["unsettled", "wb_won"] as const) {
      const s = await scene(4);
      await playToGf1(s);
      if (state === "wb_won") await decideGf1(s, "wb");
      const reset = await resetOf(s.stageId);
      expect(formOf(reset), `${state}: premise - the reset is ${expectedForm(state)}`).toBe(expectedForm(state));
      expect([reset.home, reset.away], `${state}: premise - nobody is seated on it`).toEqual([null, null]);
      expect(await offeredOnRow(reset.id), `${state}: the desk does not offer it`).toBe(false);
      expect(await declareAnswer(s.auth, reset.id), `${state}: the usecase refuses it`).toBe("JOINT_WINNERS_NOT_A_FINAL");
      expect(await resetOf(s.stageId), `${state}: the refusal wrote nothing`).toEqual(reset);
      cases++;
    }
    expect(cases, "'if needed' and not owed").toBe(2);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-CH-10 the predicate and the usecase agree on every reset form: 4 forms x {predicate, usecase} = 4 pairs, offered only when owed", async () => {
    const drive: Record<ResetRowForm, (s: Scene) => Promise<void>> = {
      if_needed: async () => undefined,
      owed: (s) => decideGf1(s, "lb"),
      not_owed: (s) => decideGf1(s, "wb"),
      played: async (s) => {
        await decideGf1(s, "lb");
        const reset = await resetOf(s.stageId);
        await playBadminton(s.auth, reset.id, true);
      },
    };
    let pairs = 0;
    for (const form of ["if_needed", "owed", "not_owed", "played"] as const) {
      const s = await scene(4);
      await playToGf1(s);
      await drive[form](s);
      const reset = await resetOf(s.stageId);
      expect(formOf(reset), `${form}: premise - the stored form`).toBe(form);
      const predicate = await offeredOnRow(reset.id);
      const usecase = (await declareAnswer(s.auth, reset.id)) === "accepted";
      expect(usecase, `${form}: the usecase answers what the predicate offers`).toBe(predicate);
      expect(predicate, `${form}: offered only while owed (a played reset has its result)`).toBe(form === "owed");
      pairs++;
    }
    expect(pairs, "pairs asserted").toBe(4);
  }, 900_000);

  it.skipIf(!HAS_DB)("X-CH-10 a decided grand final still answers JOINT_WINNERS_FINAL_DECIDED, whichever finalist won, and writes nothing", async () => {
    let cases = 0;
    for (const who of ["wb", "lb"] as const) {
      const s = await scene(4);
      await playToGf1(s);
      await decideGf1(s, who);
      const gf = byKey(await rowsOf(s.stageId), "gf");
      const before = { gf: await storedOf(gf.id), reset: await resetOf(s.stageId) };
      expect(before.gf.status, `${who}: premise - GF1 is decided`).toBe("decided");
      expect(await offeredOnRow(gf.id), `${who}: not offered`).toBe(false);
      expect(await declareAnswer(s.auth, gf.id), `${who}: the old pin kept`).toBe("JOINT_WINNERS_FINAL_DECIDED");
      expect({ gf: await storedOf(gf.id), reset: await resetOf(s.stageId) }, `${who}: nothing was written`).toEqual(before);
      cases++;
    }
    expect(cases).toBe(2);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-CH-10 not offered on a match that is not the deciding one: every other line of the bracket answers NOT_A_FINAL, seated or decided", async () => {
    const s = await scene(4);
    const rows = await sql<{ id: string; ext_key: string | null; is_final: boolean }[]>`select id, ext_key, is_final from fixtures where stage_id = ${s.stageId}`;
    expect(rows.filter((r) => r.is_final).map((r) => r.ext_key).sort(), "premise: the deciding matches are GF1 and the reset, nothing else").toEqual(["gf", RESET_EXT_KEY].sort());
    const others = (await rowsOf(s.stageId)).filter((r) => notGfOrReset(r) && r.home_entrant_id !== null && r.away_entrant_id !== null);
    expect(others.length, "premise: seated lines that are not final").toBeGreaterThan(0);
    let refused = 0;
    for (const line of others) {
      expect(await offeredOnRow(line.id), `${line.ext_key}: not offered`).toBe(false);
      expect(await declareAnswer(s.auth, line.id), `${line.ext_key}: seated, unplayed`).toBe("JOINT_WINNERS_NOT_A_FINAL");
      refused++;
    }
    await playToGf1(s);
    for (const line of await sql<{ id: string }[]>`select id from fixtures where stage_id = ${s.stageId} and ext_key not in ('gf', ${RESET_EXT_KEY}) and status = 'decided'`) {
      expect(await declareAnswer(s.auth, line.id), "a decided line: the structure is asked before the result").toBe("JOINT_WINNERS_NOT_A_FINAL");
      refused++;
    }
    expect(refused, "lines refused (anti-vacuity)").toBeGreaterThan(others.length);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-CH-10 the reset setting OFF: GF1 takes the ruling with no reset row to settle, and undo reopens it", async () => {
    const s = await scene(4, false);
    await playToGf1(s);
    const gf = byKey(await rowsOf(s.stageId), "gf");
    const noReset = async () => (await sql<{ n: number }[]>`select count(*)::int as n from fixtures where stage_id = ${s.stageId} and ext_key = ${RESET_EXT_KEY}`)[0]!.n;
    expect(await noReset(), "premise: the setting off has no reset row").toBe(0);
    const ch = await champions(s.stageId);
    expect(await declareJointWinners(s.auth, gf.id)).toEqual({ fixture_id: gf.id, stage_completed: true });
    expect(await noReset(), "no reset row appeared").toBe(0);
    expect(stageCompleteRB6("single_match", "joint", "unplayed"), "oracle: complete").toBe(true);
    await expectPlaces(s, { kind: "joint", winners: [ch.wb, ch.lb] }, "reset off");
    expect(await undoJointWinners(s.auth, gf.id)).toEqual({ fixture_id: gf.id, status: "scheduled" });
    expect([await noReset(), await stageStatus(s.stageId), (await storedOf(gf.id)).status]).toEqual([0, "active", "scheduled"]);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-CH-10 after a withdrawal: a finalist who leaves AFTER the ruling leaves the joint title and the void reset standing; before it, GF1 is a walkover and refuses the ruling", async () => {
    // (a) after the ruling
    const a = await scene(4);
    await playToGf1(a);
    const gfA = byKey(await rowsOf(a.stageId), "gf");
    const chA = await champions(a.stageId);
    await declareJointWinners(a.auth, gfA.id);
    await withdrawEntrantCascade(a.auth, chA.wb, {});
    const ruled = await storedOf(gfA.id);
    expect([ruled.status, ruled.outcome, ruled.jointAt !== null], "(a) no walkover rewrites a ruled final").toEqual(["decided", null, true]);
    expect(formOf(await resetOf(a.stageId)), "(a) the reset stays the stored void").toBe("not_owed");
    expect(await publicTitle(a), "(a) the title still names both").toEqual(jointOf(chA.wb, chA.lb));
    await expect(undoJointWinners(a.auth, gfA.id), "(a) the undo is refused until the finalist is back").rejects.toMatchObject({ code: "JOINT_WINNERS_UNDO_FINALIST_OUT" });

    // (b) before the ruling: one finalist out is a walkover (RB6-C2), so GF1 is no longer open to rule on
    const b = await scene(4);
    await playToGf1(b);
    const gfB = byKey(await rowsOf(b.stageId), "gf");
    const chB = await champions(b.stageId);
    await withdrawEntrantCascade(b.auth, chB.wb, {});
    expect((await storedOf(gfB.id)).status, "(b) premise: the walkover settled GF1").toBe("forfeited");
    expect(await declareAnswer(b.auth, gfB.id), "(b) refused as on any settled final").toBe("JOINT_WINNERS_FINAL_DECIDED");

    // (c) both finalists out through Withdraw: the vacant title (Task 5b), already settled
    const c = await scene(4);
    await playToGf1(c);
    const chC = await champions(c.stageId);
    await withdrawEntrantCascade(c.auth, chC.wb, {});
    await withdrawEntrantCascade(c.auth, chC.lb, {});
    const gfC = byKey(await rowsOf(c.stageId), "gf");
    expect([gfC.status, gfC.outcome], "(c) premise: GF1 is the vacant title's double walkover").toEqual(["forfeited", { kind: "double_walkover" }]);
    expect(await declareAnswer(c.auth, gfC.id), "(c) a vacant GF1 is refused as any settled final").toBe("JOINT_WINNERS_FINAL_DECIDED");

    // (d) both finalists out by a bare status flip leaves GF1 open: the ruling names the vacancy
    const d = await scene(4);
    await playToGf1(d);
    const chD = await champions(d.stageId);
    for (const id of [chD.wb, chD.lb]) await writeEntrantPatch(d.auth, id, { status: "withdrawn" });
    const gfD = byKey(await rowsOf(d.stageId), "gf");
    expect(gfD.status, "(d) premise: the bare flips left GF1 open").toBe("scheduled");
    expect(await declareAnswer(d.auth, gfD.id), "(d) both finalists out is a vacant title, not a joint one").toBe("JOINT_WINNERS_FINALISTS_OUT");

    // (e) the owed reset's opponent withdraws: the reset is a walkover (RB6-C3), no longer open to rule on
    const e = await scene(4);
    await playToGf1(e);
    await decideGf1(e, "lb");
    const chE = await champions(e.stageId);
    const owed = await resetOf(e.stageId);
    expect(formOf(owed), "(e) premise: owed").toBe("owed");
    await withdrawEntrantCascade(e.auth, chE.wb, {});
    expect((await resetOf(e.stageId)).status, "(e) premise: the withdrawal walked the reset over").toBe("forfeited");
    expect(await declareAnswer(e.auth, owed.id), "(e) refused as on any settled reset").toBe("JOINT_WINNERS_FINAL_DECIDED");
  }, 900_000);

  it("X-CH-10 the predicate's clause: a final that is not third place, with both seats, an open status and no ruling yet is offered; each missing condition is not", () => {
    const base = { is_final: true, third_place: false, status: "scheduled", home_entrant_id: "a", away_entrant_id: "b", joint_winners_at: null } as const;
    expect(jointWinnersOffered(base), "a seated, unplayed final (a knockout's, a grand final, an owed reset)").toBe(true);
    expect(jointWinnersOffered({ ...base, home_entrant_id: null, away_entrant_id: null }), "an unseated reset (void, or 'if needed')").toBe(false);
    expect(jointWinnersOffered({ ...base, home_entrant_id: null }), "one seat").toBe(false);
    expect(jointWinnersOffered({ ...base, is_final: false }), "not a deciding match").toBe(false);
    expect(jointWinnersOffered({ ...base, third_place: true }), "third place").toBe(false);
    expect(jointWinnersOffered({ ...base, status: "decided" }), "decided").toBe(false);
    expect(jointWinnersOffered({ ...base, joint_winners_at: "2030-01-01T00:00:00.000Z" }), "already ruled").toBe(false);
  });

  it.skipIf(!HAS_DB)("X-CH-10 another sport: a HELD grand final (cricket's abandon, football's level full time) takes the ruling, and the undo restores the held line", async () => {
    // single-sport reasons: only cricket (CK-KO-1) and football (X-BR-2) hold a level bracket line; every other sport decides it or cannot be held
    let held = 0;
    for (const sport of ["cricket", "football"] as const) {
      const m = builtinModules.find((x) => x.key === sport);
      expect(m, `${sport} is in the registry`).toBeDefined();
      // football's level full time is held only with the extra time and penalties off (`stageRules: {}`, W2c X-SR-6)
      const variant = sport === "football" ? "11-a-side" : Object.keys(m!.variants)[0]!;
      const s = await seedBracket({
        sport,
        variant: declaredVariant(sport, variant),
        stageKind: "double_elim",
        entrants: 4,
        stageConfig: { bracketReset: true },
        ...(sport === "football" ? { stageRules: {} } : {}),
      });
      for (let guard = 0; guard < 40; guard++) {
        const next = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null && notGfOrReset(r));
        if (next === undefined) break;
        await post(s.auth, next.id, "core.forfeit", { by: next.away_entrant_id!, reason: "walkover" });
      }
      const gf = byKey(await rowsOf(s.stageId), "gf");
      if (sport === "cricket") {
        await post(s.auth, gf.id, "core.start");
        await post(s.auth, gf.id, "core.abandon", { reason: "rain" });
      } else {
        await heldFootball(s.auth, gf.id);
      }
      const before = await fixtureRow(gf.id);
      expect(["abandoned", "needs_decision"], `${sport}: premise - GF1 is held, not decided`).toContain(before.status);
      expect(await offeredOnRow(gf.id), `${sport}: the held line is offered the ruling`).toBe(true);
      await declareJointWinners(s.auth, gf.id);
      expect(formOf(await resetOf(s.stageId)), `${sport}: the reset is void`).toBe("not_owed");
      expect(await stageStatus(s.stageId), `${sport}: the stage completed`).toBe("complete");
      const undone = await undoJointWinners(s.auth, gf.id);
      const back = await fixtureRow(gf.id);
      expect([undone.status, back.status, back.outcome], `${sport}: the held line is restored as it was`).toEqual([before.status, before.status, before.outcome]);
      expect(formOf(await resetOf(s.stageId)), `${sport}: the reset is 'if needed' again`).toBe("if_needed");
      held++;
    }
    expect(held, "both held sports driven").toBe(2);
  }, 900_000);

  it.skipIf(!HAS_DB)("X-CH-10 every sport: declare on GF1, undo, then declare on the owed reset, through the sport-blind door", async () => {
    let stepsChecked = 0;
    const sports = await forEachSportAsync(async ({ key, module: sportModule }) => {
      const variant = Object.keys(sportModule.variants)[0];
      if (variant === undefined) throw new Error(`${key} declares no variant`);
      const s = await seedBracket({ sport: key, variant: declaredVariant(key, variant), stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
      // every line before GF1 by a walkover of the away side (one loss, so the loser drops): sport-blind
      for (let guard = 0; guard < 40; guard++) {
        const next = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null && notGfOrReset(r));
        if (next === undefined) break;
        await post(s.auth, next.id, "core.forfeit", { by: next.away_entrant_id!, reason: "walkover" });
      }
      const ch = await champions(s.stageId);
      const gf = byKey(await rowsOf(s.stageId), "gf");
      // 1. declare on the seated, unplayed GF1: the reset is void and the stage completes
      expect(await declareJointWinners(s.auth, gf.id), `${key} step 1`).toEqual({ fixture_id: gf.id, stage_completed: true });
      expect(formOf(await resetOf(s.stageId)), `${key} step 1: void`).toBe(expectedForm("joint"));
      stepsChecked++;
      // 2. undone: "if needed", the stage active
      await undoJointWinners(s.auth, gf.id);
      expect([formOf(await resetOf(s.stageId)), await stageStatus(s.stageId)], `${key} step 2`).toEqual([expectedForm("unsettled"), "active"]);
      stepsChecked++;
      // 3. the WB champion forfeits GF1: the LB champion won, the reset is owed - and takes the ruling
      await post(s.auth, gf.id, "core.forfeit", { by: ch.wb, reason: "walkover" });
      const reset = await resetOf(s.stageId);
      expect(formOf(reset), `${key} step 3: owed`).toBe(expectedForm("lb_won"));
      expect(await declareJointWinners(s.auth, reset.id), `${key} step 3: the owed reset takes the ruling`).toEqual({ fixture_id: reset.id, stage_completed: true });
      expect(await stageStatus(s.stageId), `${key} step 3: complete`).toBe("complete");
      stepsChecked++;
    });
    expect(sports, "the registry's whole size").toBe(builtinModules.length);
    expect(stepsChecked, "steps checked: 3 per sport").toBe(builtinModules.length * 3);
  }, 3_600_000);

  it.skipIf(!HAS_DB)("X-CH-10 other kinds unchanged: a knockout's seated final is offered and ruled; its third-place match is refused", async () => {
    const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "knockout", entrants: 4, stageConfig: { thirdPlace: true } });
    for (const sf of (await rowsOf(s.stageId)).filter((r) => r.home_entrant_id && r.away_entrant_id)) await playBadminton(s.auth, sf.id, true);
    const lines = await sql<{ id: string; is_final: boolean; third_place: boolean }[]>`select id, is_final, third_place from fixtures where stage_id = ${s.stageId}`;
    const final = lines.find((l) => l.is_final && !l.third_place)!;
    const third = lines.find((l) => l.third_place)!;
    expect(await offeredOnRow(third.id), "the third-place match is not offered").toBe(false);
    expect(await declareAnswer(s.auth, third.id), "refused").toBe("JOINT_WINNERS_NOT_A_FINAL");
    expect(await offeredOnRow(final.id), "the final is offered").toBe(true);
    expect(await declareAnswer(s.auth, final.id), "ruled").toBe("accepted");
    expect((await storedOf(final.id)).jointAt, "stored").not.toBeNull();
  }, 600_000);

  it.skipIf(!HAS_DB)("X-CH-10 the ruling settles the reset in ITS OWN transaction: with the stage completion that follows it down, the reset is already the stored void and its slot already released", async () => {
    // The stage completion after the commit settles the reset too (Complete's own first step), so a ruling that skipped its own settle would still read right whenever the
    // completion runs. This is the test that cannot be rescued: the completion is made to fail, and the reset must still be what the ruling left it - never 'if needed'
    // under a ruled GF1 (a lost completion is logged and answered `stage_completed: false`).
    const s = await scene(4);
    await playToGf1(s);
    const gf = byKey(await rowsOf(s.stageId), "gf");
    const given = await giveSlot(s);
    const completion = vi.spyOn(await import("../stages"), "completeStage").mockRejectedValue(new Error("rig: the stage completion is down"));
    try {
      let answer: Awaited<ReturnType<typeof declareJointWinners>> | undefined;
      const released = await releasedBy(async () => {
        answer = await declareJointWinners(s.auth, gf.id);
      });
      expect(completion, "premise: the completion ran (and failed)").toHaveBeenCalledTimes(1);
      expect(answer, "the ruling stands, the lost completion is reported").toEqual({ fixture_id: gf.id, stage_completed: false });
      expect(await stageStatus(s.stageId), "the stage did not complete").toBe("active");
      const reset = await resetOf(s.stageId);
      expect(formOf(reset), "the reset is the stored void the ruling left it").toBe(expectedForm("joint"));
      expect(slotOf(reset), "its slot is gone").toEqual(NO_SLOT);
      expect(released, "the ruling's own settle reported the slot it gave back, once").toEqual([{ fixtureId: given.id }]);
      expect((await storedOf(gf.id)).jointAt, "GF1 is ruled").not.toBeNull();
    } finally {
      completion.mockRestore();
    }
  }, 600_000);

  it.skipIf(!HAS_DB)("X-CH-10 the ruling publishes the reset it moved: GF1's declare and undo name GF1 AND the reset, the ruling on the reset names the reset alone", async () => {
    // The public cache reads the reset's tile ('if needed' / void / owed) off its row, so a ruling that rewrote the row must name it in the same publication.
    const spy = vi.spyOn(await import("../schedule"), "afterScheduleWrite");
    try {
      const lastPublished = async (run: () => Promise<unknown>): Promise<string[]> => {
        const seen = spy.mock.calls.length;
        await run();
        const calls = spy.mock.calls.slice(seen);
        expect(calls.length, "the write published").toBeGreaterThan(0);
        return [...(calls.at(-1)![3] as string[])].sort();
      };
      let checked = 0;
      // on GF1
      const a = await scene(4);
      await playToGf1(a);
      const gfA = byKey(await rowsOf(a.stageId), "gf");
      const resetA = await resetOf(a.stageId);
      const both = [gfA.id, resetA.id].sort();
      expect(await lastPublished(() => declareJointWinners(a.auth, gfA.id)), "declared on GF1 (the reset is written void)").toEqual(both);
      checked++;
      expect(await lastPublished(() => undoJointWinners(a.auth, gfA.id)), "undone on GF1 (the reset is 'if needed' again)").toEqual(both);
      checked++;
      // on the owed reset: GF1 is untouched and is not named
      const b = await scene(4);
      await playToGf1(b);
      await decideGf1(b, "lb");
      const resetB = await resetOf(b.stageId);
      expect(formOf(resetB), "premise: the reset is owed").toBe("owed");
      expect(await lastPublished(() => declareJointWinners(b.auth, resetB.id)), "declared on the owed reset").toEqual([resetB.id]);
      checked++;
      expect(await lastPublished(() => undoJointWinners(b.auth, resetB.id)), "undone on the owed reset").toEqual([resetB.id]);
      checked++;
      expect(checked, "publications checked").toBe(4);
    } finally {
      spy.mockRestore();
    }
  }, 600_000);

  it("X-CH-10 the oracle's states: every GF1 state the rulebook names has a form for the reset (anti-vacuity for the expectations used above)", () => {
    const forms = GF1_STATES.map((st) => expectedForm(st));
    expect(forms.length, "states read").toBe(GF1_STATES.length);
    expect(new Set(forms), "'if needed', owed and void each occur").toEqual(new Set(["if_needed", "owed", "not_owed"]));
  });
});

// ─── MB-012 ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// A bracket that COMPLETED stores its places once; a correction after completion rewrites them when the bracket is decided again (`refreshCompletedBracketPlacementTx`, W4 T14 /
// W6 X-FR-6), and until now only a score did (usecases/scoring.ts). A joint ruling decides the line too - and on a stage that is already complete its own completion answers
// `already_complete` and writes nothing, so a taken-back final ruled joint kept the OLD champion's places (matrix case MB-012). EXPECTED VALUES: the rulebook's `placesRB6` (double
// elimination) and `bracketProgression.ranks` (knockout), fed the exits read off the stored lines BEFORE the ruling, never the product's own ranks.
describe("MB-012: a joint ruling on a stage that already completed refreshes its stored places", () => {
  /** Take a line's decision back: every live event, newest first, as a scorer's Undo does. */
  async function takeBack(auth: AuthCtx, fixtureId: string): Promise<void> {
    const live = await sql<{ id: string }[]>`
      select e.id from score_events e
       where e.fixture_id = ${fixtureId} and e.type <> 'core.void'
         and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)
       order by e.seq desc`;
    expect(live.length, "rig: the line holds live events to take back").toBeGreaterThan(0);
    for (const e of live) await post(auth, fixtureId, "core.void", { event_id: e.id });
  }

  /** The places the stage's stored placement serves (the standings door). */
  async function storedPlaces(s: Scene): Promise<Map<string, number>> {
    const rows = (await getStandings(s.auth, s.stageId)).rows as { entrantId: string; rank: number }[];
    expect(rows.length, "anti-vacuity: the stored places have rows").toBeGreaterThan(0);
    return new Map(rows.map((r) => [r.entrantId, r.rank] as const));
  }

  /** The rulebook's places for a title, over the exits read off the stored lines (a played line or a walkover both send their loser out). */
  async function rulebookPlaces(s: Scene, title: DoubleElimTitle): Promise<ReadonlyMap<string, number>> {
    const lbLines = (await rowsOf(s.stageId)).filter((r) => /^lb-r\d+-i\d+$/.test(r.ext_key ?? "") && (r.status === "decided" || r.status === "forfeited"));
    expect(lbLines.length, "anti-vacuity: the losers' bracket has settled lines to read exits from").toBeGreaterThan(0);
    const exits = lbLines.map((r) => {
      if (r.outcome?.loser == null) throw new Error(`rig: ${r.ext_key} is settled with no loser`);
      return { entrantId: r.outcome.loser, lbRound: Number(/^lb-r(\d+)-/.exec(r.ext_key!)![1]) + 1 };
    });
    return placesRB6({ title, exits });
  }

  /** Both finalists level on 1st, and nobody 2nd (RB6-R8). */
  const expectLevelOnFirst = (places: ReadonlyMap<string, number>, label: string): void => {
    const ranks = [...places.values()];
    expect([ranks.filter((r) => r === 1).length, ranks.includes(2)], `${label}: two 1sts, no 2nd`).toEqual([2, false]);
  };

  /** The state MB-012 names: WB champion won GF1, the stage Completed; GF1 then CORRECTED to the LB champion (taken back and re-scored), so the reset is owed and open
   *  while the stage stays complete and its OLD places stand. */
  async function completedThenCorrected() {
    const s = await scene(4);
    await playToGf1(s);
    await decideGf1(s, "wb");
    const ch = await champions(s.stageId);
    expect((await completeStage(s.auth, s.stageId)).completed, "premise: Complete").toBe(true);
    const old = await storedPlaces(s);
    expect(old, "premise: the stored places are the WB champion's title").toEqual(await rulebookPlaces(s, { kind: "champion", champion: ch.wb, runnerUp: ch.lb }));
    const gf = byKey(await rowsOf(s.stageId), "gf");
    await takeBack(s.auth, gf.id);
    await playBadminton(s.auth, gf.id, gf.home_entrant_id === ch.lb);
    const reset = await resetOf(s.stageId);
    expect(formOf(reset), "premise: the LB champion won the corrected GF1, so the reset is owed").toBe(expectedForm("lb_won"));
    expect(await stageStatus(s.stageId), "premise: the correction left the stage complete").toBe("complete");
    expect(await storedPlaces(s), "premise: the old places stand while the reset is open").toEqual(old);
    return { s, ch, old, reset };
  }

  it.skipIf(!HAS_DB)("MB-012 Complete, Correct GF1, then a joint ruling on the owed reset: the stored places are the joint title's (rulebook), not the old champion's; a second refresh writes nothing", async () => {
    const { s, ch, old, reset } = await completedThenCorrected();

    await declareJointWinners(s.auth, reset.id);

    expect((await storedOf(reset.id)).jointAt, "the ruling was written").not.toBeNull();
    expect(await stageStatus(s.stageId), "the stage is still complete").toBe("complete");
    const want = await rulebookPlaces(s, { kind: "joint", winners: [ch.wb, ch.lb] });
    expectLevelOnFirst(want, "oracle");
    expect(want, "premise: the joint title moves the places (a differential: the old ones are not these)").not.toEqual(old);
    expect(await storedPlaces(s), "the stored places are the joint title's").toEqual(want);
    expect(await publicTitle(s), "the public title names both finalists").toEqual(jointOf(ch.wb, ch.lb));
    // the sequence's second step: the places are the rulebook's now, so a repeat refresh has nothing to write
    expect(await refreshCompletedBracketPlacement(s.auth.orgId, s.stageId), "nothing left to move").toBe(false);
  }, 600_000);

  it.skipIf(!HAS_DB)("MB-012 sequence: ruled joint on a completed stage, undone (the stage reopens, its places go), ruled again (it completes afresh) - joint places each time", async () => {
    const { s, ch, reset } = await completedThenCorrected();
    const want = await rulebookPlaces(s, { kind: "joint", winners: [ch.wb, ch.lb] });
    const snapshotRows = async () => (await sql<{ n: number }[]>`select count(*)::int as n from standings_snapshots where stage_id = ${s.stageId} and pool_id is null`)[0]!.n;

    await declareJointWinners(s.auth, reset.id);
    expect(await storedPlaces(s), "declared on the completed stage").toEqual(want);

    await undoJointWinners(s.auth, reset.id);
    expect([await stageStatus(s.stageId), await snapshotRows(), formOf(await resetOf(s.stageId))], "undone: the stage is active, no stored places, the reset is owed again").toEqual(["active", 0, "owed"]);

    await declareJointWinners(s.auth, reset.id);
    expect(await stageStatus(s.stageId), "ruled again: the stage completed afresh").toBe("complete");
    expect(await storedPlaces(s), "ruled again: the joint places").toEqual(want);
  }, 600_000);

  it.skipIf(!HAS_DB)("MB-012 the other histories that leave a complete stage with a line open: GF1 taken back and ruled joint; the played reset taken back and ruled joint", async () => {
    let checked = 0;
    // (a) WB champion won GF1, Complete, GF1 taken back (the reset is 'if needed' again), the ruling goes on GF1
    const a = await scene(4);
    await playToGf1(a);
    await decideGf1(a, "wb");
    const chA = await champions(a.stageId);
    await completeStage(a.auth, a.stageId);
    const gfA = byKey(await rowsOf(a.stageId), "gf");
    await takeBack(a.auth, gfA.id);
    expect([await stageStatus(a.stageId), formOf(await resetOf(a.stageId))], "(a) premise: complete with GF1 open, the reset 'if needed'").toEqual(["complete", "if_needed"]);
    const oldA = await storedPlaces(a);
    await declareJointWinners(a.auth, gfA.id);
    const wantA = await rulebookPlaces(a, { kind: "joint", winners: [chA.wb, chA.lb] });
    expect(wantA, "(a) differential").not.toEqual(oldA);
    expect(await storedPlaces(a), "(a) the joint places").toEqual(wantA);
    expect(formOf(await resetOf(a.stageId)), "(a) the reset is void").toBe(expectedForm("joint"));
    checked++;
    // (b) the LB champion won GF1, the reset was PLAYED and the stage Completed; the reset is taken back, the ruling goes on it
    const b = await scene(4);
    await playToGf1(b);
    await decideGf1(b, "lb");
    const chB = await champions(b.stageId);
    const resetB = await resetOf(b.stageId);
    await playBadminton(b.auth, resetB.id, resetB.home === chB.lb);
    await completeStage(b.auth, b.stageId);
    const resetWinner = (await fixtureRow(resetB.id)).outcome!.winner!;
    const oldB = await storedPlaces(b);
    expect(oldB, "(b) premise: the stored places are the reset winner's title").toEqual(
      await rulebookPlaces(b, { kind: "champion", champion: resetWinner, runnerUp: resetWinner === chB.wb ? chB.lb : chB.wb }),
    );
    await takeBack(b.auth, resetB.id);
    expect([await stageStatus(b.stageId), formOf(await resetOf(b.stageId))], "(b) premise: complete with the owed reset open again").toEqual(["complete", "owed"]);
    await declareJointWinners(b.auth, resetB.id);
    const wantB = await rulebookPlaces(b, { kind: "joint", winners: [chB.wb, chB.lb] });
    expect(wantB, "(b) differential").not.toEqual(oldB);
    expect(await storedPlaces(b), "(b) the joint places").toEqual(wantB);
    checked++;
    expect(checked, "both histories driven").toBe(2);
  }, 900_000);

  it.skipIf(!HAS_DB)("MB-012 every sport: Complete, Correct GF1 (a walkover), then the joint ruling on the owed reset, through the sport-blind door", async () => {
    let checked = 0;
    const sports = await forEachSportAsync(async ({ key, module: sportModule }) => {
      const variant = Object.keys(sportModule.variants)[0];
      if (variant === undefined) throw new Error(`${key} declares no variant`);
      const s = await seedBracket({ sport: key, variant: declaredVariant(key, variant), stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
      for (let guard = 0; guard < 40; guard++) {
        const next = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null && notGfOrReset(r));
        if (next === undefined) break;
        await post(s.auth, next.id, "core.forfeit", { by: next.away_entrant_id!, reason: "walkover" });
      }
      const ch = await champions(s.stageId);
      const gf = byKey(await rowsOf(s.stageId), "gf");
      // the LB champion walks GF1 over to the WB champion: the WB champion is the title, the stage Completes
      await post(s.auth, gf.id, "core.forfeit", { by: ch.lb, reason: "walkover" });
      expect((await completeStage(s.auth, s.stageId)).completed, `${key}: premise: Complete`).toBe(true);
      const old = await storedPlaces(s);
      expect(old, `${key}: premise: the stored places are the WB champion's`).toEqual(await rulebookPlaces(s, { kind: "champion", champion: ch.wb, runnerUp: ch.lb }));
      // Correct: the walkover taken back, the WB champion walks it over instead - the reset is owed
      await takeBack(s.auth, gf.id);
      await post(s.auth, gf.id, "core.forfeit", { by: ch.wb, reason: "walkover" });
      const reset = await resetOf(s.stageId);
      expect([formOf(reset), await stageStatus(s.stageId)], `${key}: premise: owed, the stage still complete`).toEqual([expectedForm("lb_won"), "complete"]);
      await declareJointWinners(s.auth, reset.id);
      const want = await rulebookPlaces(s, { kind: "joint", winners: [ch.wb, ch.lb] });
      expect(want, `${key}: differential`).not.toEqual(old);
      expect(await storedPlaces(s), `${key}: the joint places`).toEqual(want);
      checked++;
    });
    expect(sports, "the registry's whole size").toBe(builtinModules.length);
    expect(checked, "one full sequence per sport").toBe(builtinModules.length);
  }, 3_600_000);

  it.skipIf(!HAS_DB)("MB-012 another kind: a completed KNOCKOUT whose final was taken back and ruled joint serves [1, 1, 3, 3] (rulebook), not the old champion's [1, 2, 3, 3]", async () => {
    // the refresh is the stage kinds' `PLACEMENT_REFRESH_KINDS`; a knockout is the other member
    const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "knockout", entrants: 4 });
    const semis = (await rowsOf(s.stageId)).filter((r) => r.home_entrant_id && r.away_entrant_id);
    expect(semis, "rig: two seated semis").toHaveLength(2);
    for (const sf of semis) await playBadminton(s.auth, sf.id, true);
    const semiLosers = (await rowsOf(s.stageId)).filter((r) => semis.some((m) => m.id === r.id)).map((r) => r.outcome!.loser!);
    const final = (await sql<{ id: string }[]>`select id from fixtures where stage_id = ${s.stageId} and is_final and not third_place`)[0]!;
    const seated = await fixtureRow(final.id);
    const [home, away] = [seated.home_entrant_id!, seated.away_entrant_id!];
    await playBadminton(s.auth, final.id, true);
    expect((await completeStage(s.auth, s.stageId)).completed, "premise: Complete").toBe(true);
    const asRanks = (list: readonly { entrant: string; rank: number }[]) => new Map(list.map((p) => [p.entrant, p.rank] as const));
    const champion = bracketProgression.ranks({ thirdPlace: "shared", title: { kind: "champion", champion: home, runnerUp: away }, semiLosers, others: [] });
    expect(await storedPlaces(s), "premise: the stored places are the home finalist's title").toEqual(asRanks(champion));
    await takeBack(s.auth, final.id);
    expect(await stageStatus(s.stageId), "premise: the final is open under a complete stage").toBe("complete");

    await declareJointWinners(s.auth, final.id);

    const want = asRanks(bracketProgression.ranks({ thirdPlace: "shared", title: { kind: "joint", winners: [home, away] }, semiLosers, others: [] }));
    expect([...want.values()].sort(), "oracle: two 1sts, two 3rds").toEqual([1, 1, 3, 3]);
    expect(await storedPlaces(s), "the joint places").toEqual(want);
  }, 600_000);
});
