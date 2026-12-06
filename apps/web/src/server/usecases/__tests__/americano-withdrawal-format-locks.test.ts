// W7a app PR A, Task 6b [critical] (owner ruling 2026-12-04: defects in W7's own formats are fixed in this wave): an americano or
// mexicano withdrawal BEFORE round 1 must not lock the stage's rules or the division's format.
//
// THE DEFECT (driven; evidence/probe-evidence.log). The withdrawal cascade voids the withdrawn player's unplayed matches through the
// scoring ledger (`core.abandon {expunge: true}`), and every format lock reads "a snapshot or a score event" as play. So a withdrawal
// with no match played answered putStageRules 409 STAGE_FORMAT_LOCKED and replaceStages 409 FORMAT_LOCKED, and the division page
// greyed the Format button and the stage-rules editor, while the same rig without the withdrawal stayed open.
//
// THE DOORS. Each lock has a write half that refuses and a read half the division page renders from; both read one predicate, so both
// are asked here:
//   - the stage's rules: `putStageRules` (STAGE_FORMAT_LOCKED) / `formatLockedStageIds` (the stage-rules editor) - `lockedStageIdsAmong`;
//   - the division's format: `replaceStages` (FORMAT_LOCKED) / `divisionFormatLocked` (the Format button) - `formatResultSql`;
//   - the division's rules: `patchDivision` (DIVISION_FORMAT_LOCKED) / `divisionLockedFields` (the settings form) - `divisionRefusals`,
//     over `lockedStageIdsAmong`;
//   - the session settings: `patchAmericanoStage` (AMERICANO_SETTINGS_LOCKED; its own unlocked case is americano-settings.test.ts).
//
// EXPECTED VALUES. "Open" is what the same doors answer on a rig with no withdrawal (the control column of the probe): rules saved, the
// Format change asking for its confirm (FORMAT_CHANGE_CONFIRM: fixtures exist, none played) and going through with it. "Locked" is
// today's answer after a real start, the codes quoted from lib/rule-errors.ts and the format-change refusals, never computed here.
// A start is the real scorer's `core.start`; a withdrawal is the real cascade. Nothing is written by hand except the one off-ledger
// record (a suspension) the arm case needs, which is how the product's own discipline door stores one.
//
// SPORTS. Generic `score` and badminton (R27 "another sport"), americano and mexicano each; every loop counts what it checked and a
// zero is a failure. The variant change is badminton's alone (generic's other variant is win_loss, which RB7-R1 refuses for an
// americano by name - a different refusal from the lock).
//
// Real Postgres; skipped without DATABASE_URL.
import { afterAll, describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { sql, withTenant, type Tx } from "@/lib/db";
import { patchDivision } from "../divisions";
import { divisionLockedFields } from "../rule-locks";
import { formatLockedStageIds, putStageRules } from "../stage-rules";
import { divisionFormatLocked, patchAmericanoStage, previewReplaceStages, replaceStages } from "../stages";
import { scoreEvent } from "../scoring";
import { withCascadeLock, withdrawEntrantCascade } from "../withdrawal";
import { lockSwissBoardAppends } from "../stages";
import { expungedBeforePlaySql } from "../fixture-started-sql";
import { fixturesOf, truthRig, type TruthRig } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const BADMINTON = builtinModules.find((m) => m.key === "badminton")!;
const BADMINTON_VARIANTS = Object.keys(BADMINTON.variants);
type Sport = { label: string; sport: string; variant?: string; config?: Record<string, unknown>; otherVariant?: string };
const SPORTS: Sport[] = [
  { label: "generic", sport: "generic" },
  {
    label: "badminton",
    sport: "badminton",
    variant: BADMINTON_VARIANTS[0]!,
    config: { entrants: { kinds: ["individual"], defaultKind: "individual" } },
    otherVariant: BADMINTON_VARIANTS[1],
  },
];
const MODES = ["americano", "mexicano"] as const;
const CASES = SPORTS.flatMap((s) => MODES.map((mode) => ({ s, mode })));

const rigOf = (s: Sport, mode: (typeof MODES)[number]): Promise<TruthRig> =>
  truthRig({ sport: s.sport, variant: s.variant, config: s.config, players: 8, rounds: 3, mode });

const bodyOf = (mode: (typeof MODES)[number]) => [{ seq: 1, kind: "americano" as never, name: "Americano", config: { mode, courtCount: 2, rounds: 3 } }];

async function outcome(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    const err = e as { status?: number; code?: string; message?: string };
    return `${err.status} ${err.code ?? err.message}`;
  }
}

/** The stage's ledger: how many matches the cascade expunged, and how many were started by the scorer. */
async function ledgerOf(stageId: string): Promise<{ expunged: number; starts: number }> {
  const [row] = await sql<{ expunged: number; starts: number }[]>`
    select (select count(*)::int from fixtures f where f.stage_id = ${stageId} and f.status = 'abandoned'
              and exists (select 1 from score_events e where e.fixture_id = f.id and e.type = 'core.abandon'
                            and e.payload -> 'expunge' = 'true'::jsonb)) as expunged,
           (select count(*)::int from score_events e join fixtures f on f.id = e.fixture_id
             where f.stage_id = ${stageId} and e.type = 'core.start') as starts`;
  return row!;
}

/** Withdraw the first player before anything is played. App PR B Task 8 (RB7-O8): an americano REDRAWS its rounds without her, and since
 *  fix round 1 (I3) a mexicano draws its open round 1 again without her - no expunge, nothing written to the scoring ledger. */
async function withdrawBeforeRoundOne(r: TruthRig, label: string): Promise<void> {
  await withdrawEntrantCascade(r.auth, r.ids[0]!);
  const ledger = await ledgerOf(r.stageId);
  expect(ledger.expunged, `${label}: premise, the withdrawal redrew instead of expunging`).toBe(0);
  expect((await fixturesOf(r.stageId)).some((f) => f.people.includes(r.persons[0]!)), `${label}: premise, she is redrawn out`).toBe(false);
  expect(ledger.starts, `${label}: premise, nothing was started`).toBe(0);
}

/** The expunged-before-play shape itself. Since fix round 1 (I2/I3) no withdrawal writes it on an americano or mexicano (both redraw); a
 *  session the 2026-11-18 cascade wrote still holds it, so it is written here as that cascade wrote it - `core.abandon {reason: "withdrew",
 *  expunge: true}` under the cascade's own writer, through the real scorer - on the first player's round-1 court, nothing started. */
async function expungeBeforePlay(r: TruthRig, label: string): Promise<void> {
  const own = (await fixturesOf(r.stageId)).find((x) => x.round_no === 1 && x.people.includes(r.persons[0]!))!;
  await scoreEvent(r.auth, own.id, { expected_seq: 0, type: "core.abandon", payload: { reason: "withdrew", expunge: true } }, { writer: "withdrawal_cascade", autoAdvance: false });
  const ledger = await ledgerOf(r.stageId);
  expect(ledger.expunged, `${label}: premise, an expunged match`).toBeGreaterThan(0);
  expect(ledger.starts, `${label}: premise, nothing was started`).toBe(0);
}
/** The cases whose subject is an expunged match (`expungeBeforePlay`): both modes. */
const EXPUNGE_CASES = CASES;

/** A round-1 match that does not hold the withdrawn player (still scheduled), started through the real scorer. */
async function startAnotherRoundOneMatch(r: TruthRig): Promise<string> {
  const f = (await fixturesOf(r.stageId)).find((x) => x.round_no === 1 && x.status === "scheduled")!;
  await scoreEvent(r.auth, f.id, { expected_seq: 0, type: "core.start", payload: {} });
  return f.id;
}

/** The withdrawn player's OWN round-1 match, started before she withdraws: the cascade expunges it and it keeps its core.start. */
async function startOwnMatchThenWithdraw(r: TruthRig): Promise<void> {
  const own = (await fixturesOf(r.stageId)).find((x) => x.round_no === 1 && x.people.includes(r.persons[0]!))!;
  await scoreEvent(r.auth, own.id, { expected_seq: 0, type: "core.start", payload: {} });
  await withdrawEntrantCascade(r.auth, r.ids[0]!);
  const [{ status }] = await sql<{ status: string }[]>`select status from fixtures where id = ${own.id}`;
  expect(status, "premise: the started match was expunged by the withdrawal").toBe("abandoned");
}

/** Every lock, read and write, as one row of outcomes. `replace` sends no token (the change without its confirm). */
async function locksOf(r: TruthRig, s: Sport, mode: (typeof MODES)[number]) {
  return {
    formatLockedStageIds: (await formatLockedStageIds(r.auth, r.divisionId)).includes(r.stageId),
    divisionFormatLocked: await divisionFormatLocked(r.auth, r.divisionId),
    divisionLockedFields: (await divisionLockedFields(r.auth, r.divisionId)).length > 0,
    putStageRules: await outcome(putStageRules(r.auth, r.stageId, { rules: {} })),
    replaceStages: await outcome(replaceStages(r.auth, r.divisionId, bodyOf(mode))),
    patchAmericanoStage: await outcome(patchAmericanoStage(r.auth, r.stageId, { byeCredit: "none" })),
    ...(s.otherVariant ? { patchDivisionVariant: await outcome(patchDivision(r.auth, r.divisionId, { variant_key: s.otherVariant } as never)) } : {}),
  };
}

const LOCKED = {
  formatLockedStageIds: true,
  divisionFormatLocked: true,
  divisionLockedFields: true,
  putStageRules: "409 STAGE_FORMAT_LOCKED",
  replaceStages: "409 FORMAT_LOCKED",
  patchAmericanoStage: "409 AMERICANO_SETTINGS_LOCKED",
};
const lockedFor = (s: Sport) => ({ ...LOCKED, ...(s.otherVariant ? { patchDivisionVariant: "409 DIVISION_FORMAT_LOCKED" } : {}) });

describe("W7a T6b an americano withdrawal before round 1 leaves the format and the rules open", () => {
  it.skipIf(!HAS_DB)("W7a T6b an americano withdrawal before round 1 leaves the stage's rules open (putStageRules, the stage-rules editor)", async () => {
    let checked = 0;
    for (const { s, mode } of CASES) {
      const label = `${s.label} ${mode}`;
      const r = await rigOf(s, mode);
      await withdrawBeforeRoundOne(r, label);
      // differential: before T6b, true and 409 STAGE_FORMAT_LOCKED (probe-evidence.log, "withdrawn").
      expect((await formatLockedStageIds(r.auth, r.divisionId)).includes(r.stageId), `${label}: the editor is offered`).toBe(false);
      expect(await outcome(putStageRules(r.auth, r.stageId, { rules: {} })), `${label}: the rules save`).toBe("ok");
      checked++;
    }
    expect(checked).toBe(SPORTS.length * MODES.length);
  }, 120_000);

  it.skipIf(!HAS_DB)("W7a T6b an americano withdrawal before round 1 leaves the division's format changeable (replaceStages, the Format button)", async () => {
    let checked = 0;
    for (const { s, mode } of CASES) {
      const label = `${s.label} ${mode}`;
      const r = await rigOf(s, mode);
      await withdrawBeforeRoundOne(r, label);
      // differential: before T6b, true and 409 FORMAT_LOCKED. Open = the control's answer: fixtures exist, so the change asks first.
      expect(await divisionFormatLocked(r.auth, r.divisionId), `${label}: the Format button`).toBe(false);
      expect(await outcome(replaceStages(r.auth, r.divisionId, bodyOf(mode))), `${label}: without the confirm`).toBe("409 FORMAT_CHANGE_CONFIRM");
      // And the confirm goes through: the cleared board (its expunged matches included) is replaced. An unlock that then failed on
      // the clear would be a worse dead end than the lock.
      const preview = await previewReplaceStages(r.auth, r.divisionId, bodyOf(mode));
      expect(preview.fixtures, `${label}: the preview names the fixtures it clears`).toBeGreaterThan(0);
      // Fix round 1 (I1): the expunges are no voided scores, and nobody played - the confirm must say the plain "nothing has been
      // played" (`formatChange.confirm.safe`, picked when this is 0), not "N voided scores will be deleted". differential: 3 before.
      expect(preview.voided_scores, `${label}: no voided score is named`).toBe(0);
      const created = await replaceStages(r.auth, r.divisionId, bodyOf(mode), { clear: preview.token! });
      expect(created.length, label).toBe(1);
      const [{ n }] = await sql<{ n: number }[]>`
        select count(*)::int as n from fixtures f join stages st on st.id = f.stage_id where st.division_id = ${r.divisionId}`;
      expect(n, `${label}: the board was cleared`).toBe(0);
      checked++;
    }
    expect(checked).toBe(SPORTS.length * MODES.length);
  }, 120_000);

  it.skipIf(!HAS_DB)("W7a T6b an americano withdrawal before round 1 leaves the division's rules open (patchDivision, the settings form)", async () => {
    let checked = 0;
    let variantSaves = 0;
    for (const { s, mode } of CASES) {
      const label = `${s.label} ${mode}`;
      const r = await rigOf(s, mode);
      await withdrawBeforeRoundOne(r, label);
      // Every field the sport declares, asked as "what if it changed" (`divisionLockedFields`): none is locked.
      expect(await divisionLockedFields(r.auth, r.divisionId), `${label}: the settings form`).toEqual([]);
      checked++;
      if (s.otherVariant) {
        // differential: before T6b, 409 DIVISION_FORMAT_LOCKED naming the americano stage.
        const out = await patchDivision(r.auth, r.divisionId, { variant_key: s.otherVariant } as never);
        expect([out.variant_key, out.refused], `${label}: the variant change lands`).toEqual([s.otherVariant, []]);
        variantSaves++;
      }
    }
    expect(checked).toBe(SPORTS.length * MODES.length);
    expect(variantSaves).toBe(MODES.length);
  }, 120_000);
});

describe("a rules save after an americano withdrawal before round 1 re-freezes the expunged matches and leaves them expunged", () => {
  it.skipIf(!HAS_DB)("the expunged matches stay abandoned with no outcome and carry the new rules", async () => {
    // League/group fix, fix round 1 (M-6): the re-freeze (expunged-line-refreeze.ts) runs over every kind the predicate opens, the
    // americano's too; its refold must not move an expunged match off its shape (abandoned, no outcome - nobody is credited) or
    // the next save would find the stage started. Expected rules: what a match nobody touched freezes when it starts after the save.
    const s = SPORTS.find((x) => x.sport === "badminton")!;
    let checked = 0;
    for (const mode of MODES) {
      const label = `${s.label} ${mode}`;
      const r = await rigOf(s, mode);
      await expungeBeforePlay(r, label);
      const expunged = async () =>
        sql<{ id: string; status: string; outcome: unknown; s: unknown }[]>`
          select f.id, f.status, f.outcome, f.config_snapshot as s from fixtures f
           where f.stage_id = ${r.stageId}
             and exists (select 1 from score_events e where e.fixture_id = f.id and e.type = 'core.abandon' and e.payload -> 'expunge' = 'true'::jsonb)
           order by f.id`;
      const before = await expunged();
      expect(before.length, `${label}: premise, expunged matches`).toBeGreaterThan(0);
      expect(await outcome(putStageRules(r.auth, r.stageId, { rules: { setTo: 11, finalSetTo: 11, cap: 15 } } as never)), `${label}: the save`).toBe("ok");
      const other = await startAnotherRoundOneMatch(r);
      const [{ s: now }] = await sql<{ s: unknown }[]>`select config_snapshot as s from fixtures where id = ${other}`;
      expect(before.every((f) => JSON.stringify(f.s) !== JSON.stringify(now)), `${label}: premise, the save moved the rules`).toBe(true);
      const after = await expunged();
      expect(after.map((f) => [f.id, f.status, f.outcome]), `${label}: still expunged`).toEqual(before.map((f) => [f.id, "abandoned", null]));
      for (const f of after) expect(f.s, `${label}: ${f.id} carries the new rules`).toEqual(now);
      checked += after.length;
    }
    expect(checked).toBeGreaterThan(0);
  }, 120_000);
});

describe("W7a T6b after a real start every lock holds exactly as before", () => {
  it.skipIf(!HAS_DB)("W7a T6b a withdrawal after round 1 started locks every door (the withdrawn player's started match, expunged, still counts)", async () => {
    let checked = 0;
    for (const { s, mode } of CASES) {
      const r = await rigOf(s, mode);
      await startOwnMatchThenWithdraw(r);
      // The ONLY started evidence left is the expunged match: it keeps its core.start, so it is play, not an expunge-before-play.
      expect((await ledgerOf(r.stageId)).starts, "premise: one start, on the expunged match").toBe(1);
      expect(await locksOf(r, s, mode), `${s.label} ${mode}`).toEqual(lockedFor(s));
      checked++;
    }
    expect(checked).toBe(SPORTS.length * MODES.length);
  }, 120_000);

  it.skipIf(!HAS_DB)("W7a T6b a start after an americano withdrawal before round 1 locks every door", async () => {
    let checked = 0;
    for (const { s, mode } of CASES) {
      const label = `${s.label} ${mode}`;
      const r = await rigOf(s, mode);
      await withdrawBeforeRoundOne(r, label);
      await startAnotherRoundOneMatch(r);
      expect(await locksOf(r, s, mode), label).toEqual(lockedFor(s));
      checked++;
    }
    expect(checked).toBe(SPORTS.length * MODES.length);
  }, 120_000);

  it.skipIf(!HAS_DB)("W7a T6b an expunged match that also holds an off-ledger record (a suspension, an online game) still counts as started at every door", async () => {
    // T6 review: the expunge-only shape reads score_events alone; a match the cascade expunged that ALSO carries one of the started
    // predicate's other arms is evidence of play the ledger does not hold, and must still lock. Two arms, one from each list the
    // shared predicate reuses: a suspension (`fixtureRecordsSql`: report, mark, suspension) and an online game
    // (`startedBeyondResultSql`: online game, live call). The live call cannot sit on this shape - `liveCallSql` holds only on a
    // `scheduled` match and an expunged one is `abandoned` - so the online game is that list's reachable witness; written by hand,
    // since an americano has no online play (a mutant dropping that list would otherwise survive).
    const ARMS = {
      suspension: (r: TruthRig, fixtureId: string) => sql`
        insert into suspensions (org_id, division_id, person_id, fixture_id, status, source, reason, matches_total, matches_served)
        values (${r.auth.orgId}, ${r.divisionId}, ${r.persons[1]!}, ${fixtureId}, 'active', 'manual', 'violent conduct', 1, 0)`,
      "online game": (r: TruthRig, fixtureId: string) => sql`
        insert into fixture_external_play (fixture_id, org_id, scheduled_at_basis) values (${fixtureId}, ${r.auth.orgId}, now())`,
    };
    let checked = 0;
    for (const [arm, write] of Object.entries(ARMS)) {
      for (const { s, mode } of EXPUNGE_CASES) {
        const label = `${arm}: ${s.label} ${mode}`;
        const r = await rigOf(s, mode);
        await expungeBeforePlay(r, label);
        const [expunged] = await sql<{ id: string }[]>`
          select f.id from fixtures f where f.stage_id = ${r.stageId} and f.status = 'abandoned' order by f.round_no, f.seq_in_round limit 1`;
        await write(r, expunged!.id);
        expect(await locksOf(r, s, mode), label).toEqual(lockedFor(s));
        checked++;
      }
    }
    expect(checked).toBe(Object.keys(ARMS).length * EXPUNGE_CASES.length);
  }, 180_000);
});

describe("W7a T6b the shared predicate's alias guard", () => {
  it.skipIf(!HAS_DB)("W7a T6b expungedBeforePlaySql refuses an outer alias its own subqueries declare", () => {
    // Fix round 1 (m4): an outer fixtures row named like one of the predicate's inner aliases would be shadowed inside that subquery.
    // Read off the predicate's SQL as written (its stage, event, report, mark, suspension and online-game subqueries, and the live
    // call's `fc`/`g` that `fixtureCalledSql` guards itself) - typed here, not imported, so dropping one from the guard reds.
    const OWNED = ["xs", "e", "mr", "om", "s", "x", "fc", "g"];
    let checked = 0;
    for (const alias of OWNED) {
      expect(() => expungedBeforePlaySql(sql as never, alias), alias).toThrow(/alias/);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
    expect(() => expungedBeforePlaySql(sql as never, "f"), "an alias it does not own is accepted").not.toThrow();
  });
});

// ─── fix round 1 (m5): the unlock opened a race - two real connections ─────────────────────────────────────────────────────────────────

/** Backends waiting on a lock `pid` holds. */
async function waitersOn(pid: number): Promise<number[]> {
  const rows = await sql<{ pid: number }[]>`select pid from pg_locks where not granted and ${pid} = any(pg_blocking_pids(pid))`;
  return [...new Set(rows.map((x) => x.pid))];
}
/** A bounded poll on database state — it proves a wait, it never stands in for one. */
async function until(what: string, done: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await new Promise((res) => setTimeout(res, 25));
  }
}
/** Launch `run` while the holder `tx` is open; resolve once it is parked behind the holder, or once it finished without waiting. */
async function launchBehind<T>(holder: Tx, what: string, run: () => Promise<T>) {
  const [held] = await holder<{ pid: number }[]>`select pg_backend_pid() as pid`;
  let settled = false;
  const p = run();
  p.then(
    () => (settled = true),
    () => (settled = true),
  );
  await until(what, async () => settled || (await waitersOn(held!.pid)).length === 1);
  return { p, settled, waiters: (await waitersOn(held!.pid)).length };
}
const entrantStatus = async (id: string) => (await sql<{ status: string }[]>`select status from entrants where id = ${id}`)[0]!.status;
const boardCount = async (divisionId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from fixtures f join stages st on st.id = f.stage_id where st.division_id = ${divisionId}`)[0]!.n;

describe("W7a T6b a Format change and a withdrawal cascade never interleave", () => {
  it.skipIf(!HAS_DB)("W7a T6b a Format change is refused FORMAT_WITHDRAWAL_RUNNING while a withdrawal cascade runs in the division", async () => {
    // The cascade is many transactions and holds its per-entrant row (`withCascadeLock`) for the whole run; the change, on its own
    // connection, must not clear the boards that run is settling. Held open here on the cascade's REAL row.
    const r = await rigOf(SPORTS[0]!, "americano");
    const boards = await boardCount(r.divisionId);
    expect(boards, "premise: a board to clear").toBeGreaterThan(0);
    // The confirm's token, taken BEFORE the run holds its row: a replace without one always rolls back (the confirm is asked after
    // the delete), so only a confirmed replace can witness "nothing cleared" - with the guard off it deletes the boards.
    const { token } = await previewReplaceStages(r.auth, r.divisionId, bodyOf("americano"));
    expect(token, "premise: the preview names boards to clear").not.toBeNull();
    const during = await withCascadeLock(r.auth.orgId, r.divisionId, r.ids[0]!, async () => ({
      preview: await outcome(previewReplaceStages(r.auth, r.divisionId, bodyOf("americano"))),
      replace: await outcome(replaceStages(r.auth, r.divisionId, bodyOf("americano"), { clear: token! })),
    }));
    expect(await boardCount(r.divisionId), "nothing cleared").toBe(boards);
    expect(during).toEqual({ preview: "409 FORMAT_WITHDRAWAL_RUNNING", replace: "409 FORMAT_WITHDRAWAL_RUNNING" });
    // Once the run has let go, the change asks for its confirm and goes through with the same token, as before.
    expect(await outcome(replaceStages(r.auth, r.divisionId, bodyOf("americano")))).toBe("409 FORMAT_CHANGE_CONFIRM");
    await replaceStages(r.auth, r.divisionId, bodyOf("americano"), { clear: token! });
    expect(await boardCount(r.divisionId), "cleared after the run").toBe(0);
  }, 60_000);

  it.skipIf(!HAS_DB)("W7a T6b a withdrawal started while a Format change holds the division waits for it, then settles the board it left", async () => {
    // The other order: the change holds `division:` and every board's append lock (as replaceStages does before its read) and clears
    // the boards; a withdrawal launched meanwhile must park BEFORE it reads or writes anything, then run on the board as the change
    // left it. Were it to start (its row taken, the old boards read), its first settle would park on a board's append lock and then
    // meet a deleted fixture: the run dies and her status is never written.
    const r = await rigOf(SPORTS[0]!, "americano");
    const boardIds = (await fixturesOf(r.stageId)).map((f) => f.id);
    expect(boardIds.length, "premise: boards to clear").toBeGreaterThan(0);
    let parked!: Awaited<ReturnType<typeof launchBehind>>;
    await withTenant(r.auth.orgId, async (holder) => {
      await holder`select pg_advisory_xact_lock(hashtext(${"division:" + r.divisionId}))`;
      await lockSwissBoardAppends(holder, boardIds);
      parked = await launchBehind(holder, "the withdrawal parks behind the Format change", () => withdrawEntrantCascade(r.auth, r.ids[0]!));
      expect((await ledgerOf(r.stageId)).expunged, "the parked run wrote nothing").toBe(0);
      await holder`delete from fixtures where id in ${holder(boardIds)}`;
    });
    expect(parked.settled, "the withdrawal waited for the change in flight").toBe(false);
    expect(parked.waiters).toBe(1);
    await parked.p;
    expect(await entrantStatus(r.ids[0]!), "the run finished and wrote her status").toBe("withdrawn");
    expect(await boardCount(r.divisionId)).toBe(0);
  }, 60_000);
});

// ─── Task 15 fix wave (review m1, m5): the predicate's NULL-safe expunge test and its kind scope ────────────────────────────────────────

/** A league of `n` generic individuals, drawn and started, nothing played (the same real usecases the americano rig drives). */
async function leagueRig(n: number) {
  const { seedOrg } = await import("./_seed");
  const { setOrgPlan } = await import("@/lib/__tests__/_billing-group");
  const { invalidateOrgEntitlements } = await import("@/lib/entitlements");
  const { createCompetition } = await import("../competitions");
  const { createDivision } = await import("../divisions");
  const { createEntrants } = await import("../entrants");
  const { createStages, generateStageFixtures } = await import("../stages");
  const { startDivision } = await import("../schedule");
  const { GENERIC_CONFIG } = await import("./_seed");
  const { auth } = await seedOrg("pro");
  await setOrgPlan(auth.orgId, "pro");
  await invalidateOrgEntitlements(auth.orgId);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "M5 league", visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "League", slug: `m5-${Date.now()}`, sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG } as never);
  const persons: string[] = [];
  for (let i = 0; i < n; i++) {
    const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${auth.orgId}, ${"League " + (i + 1)}, ${sql.json({})}) returning id`;
    persons.push(p!.id);
  }
  const rows = await createEntrants(
    auth,
    division.id,
    persons.map((person_id, i) => ({ kind: "individual" as const, display_name: `L${i + 1}`, seed: i + 1, members: [{ person_id, is_captain: false, roles: [] }] })),
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league" as never, name: "League", config: {} });
  await generateStageFixtures(auth, stage!.id);
  await startDivision(auth, division.id);
  return { auth, divisionId: division.id, stageId: stage!.id, ids: rows.map((x) => x.id) };
}

describe("W7a T15 fix wave: expungedBeforePlaySql reads only a TRUE expunge, and its kind scope", () => {
  it.skipIf(!HAS_DB)("W7a T15 m1 an expunge plus a core.abandon WITHOUT an `expunge` key still locks the rules and the format (NULL is not an expunge)", async () => {
    // NO PRODUCT PATH at engine 11.2.0 (review m1): after a no-result abandon the engine accepts only a void or a settle
    // (@seazn/engine dist/core/phase-tokens.js), and the cascade never expunges an abandoned no-result line (withdrawal.ts X-AB-5), so the
    // ledger below is SQL-seeded - the shape a raw or imported ledger can hold. The key-less abandon is "an event of another type than
    // the expunge" and must keep the lock: before the fix `e.payload -> 'expunge' = 'true'` was NULL for it, `not NULL` skipped it,
    // and the match read as expunged-before-play.
    // Since fix round 1 (I3) no withdrawal writes the expunge (both modes redraw): the stored shape (`expungeBeforePlay`).
    const r = await rigOf(SPORTS[0]!, "mexicano");
    await expungeBeforePlay(r, "generic mexicano");
    const open = await locksOf(r, SPORTS[0]!, "mexicano");
    expect([open.putStageRules, open.replaceStages], "premise: the expunge alone leaves the doors open").toEqual(["ok", "409 FORMAT_CHANGE_CONFIRM"]);
    const [target] = await sql<{ id: string; seq: number }[]>`
      select f.id, (select max(e.seq)::int from score_events e where e.fixture_id = f.id) as seq
        from fixtures f where f.stage_id = ${r.stageId} and f.status = 'abandoned' order by f.round_no, f.seq_in_round limit 1`;
    expect(target, "premise: an expunged match").toBeDefined();
    await sql`
      insert into score_events (fixture_id, seq, type, payload, recorded_at)
      values (${target!.id}, ${target!.seq + 1}, 'core.abandon', ${sql.json({ reason: "rain" })}, now())`;
    const [{ keyless }] = await sql<{ keyless: number }[]>`
      select count(*)::int as keyless from score_events where fixture_id = ${target!.id} and type = 'core.abandon' and not (payload ? 'expunge')`;
    expect(keyless, "premise: one abandon carries no expunge key").toBe(1);
    // differential: before the fix, "ok" and "409 FORMAT_CHANGE_CONFIRM".
    expect(await outcome(putStageRules(r.auth, r.stageId, { rules: {} })), "the stage's rules").toBe(LOCKED.putStageRules);
    expect(await outcome(replaceStages(r.auth, r.divisionId, bodyOf("mexicano"))), "the division's format").toBe(LOCKED.replaceStages);
  }, 120_000);

  it.skipIf(!HAS_DB)("W7a T15 m5, revised by the league/group fix: a LEAGUE withdrawal before any play leaves the stage rules and the format open", async () => {
    // T15 pinned the americano-only scope here ("lane B decides other kinds"). The league/group fix widens the one predicate to
    // `EXPUNGED_BEFORE_PLAY_KINDS` (americano, league, group) on purpose, so this pin flips to the open answer an americano gives.
    // The kind clause stays no equivalent mutant: table-withdrawal-format-locks.test.ts keeps a knockout expunge-only line locked
    // (adding knockout reds it) and pins the kind list to the engine's own `withdrawTableEntrant`.
    const l = await leagueRig(4);
    await withdrawEntrantCascade(l.auth, l.ids[0]!);
    const ledger = await ledgerOf(l.stageId);
    expect(ledger.expunged, "premise: the league withdrawal expunged a match").toBeGreaterThan(0);
    expect(ledger.starts, "premise: nothing was started").toBe(0);
    // differential: before the league/group fix, STAGE_FORMAT_LOCKED and FORMAT_LOCKED (`LOCKED`).
    expect(await outcome(putStageRules(l.auth, l.stageId, { rules: {} })), "the stage's rules").toBe("ok");
    expect(await outcome(replaceStages(l.auth, l.divisionId, [{ seq: 1, kind: "league" as never, name: "League", config: {} }])), "the division's format").toBe(
      "409 FORMAT_CHANGE_CONFIRM",
    );
  }, 120_000);
});
