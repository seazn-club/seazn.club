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
import { sql } from "@/lib/db";
import { patchDivision } from "../divisions";
import { divisionLockedFields } from "../rule-locks";
import { formatLockedStageIds, putStageRules } from "../stage-rules";
import { divisionFormatLocked, patchAmericanoStage, previewReplaceStages, replaceStages } from "../stages";
import { scoreEvent } from "../scoring";
import { withdrawEntrantCascade } from "../withdrawal";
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

/** Withdraw the first player before anything is played; the premise is the defect's own shape (expunges, no start). */
async function withdrawBeforeRoundOne(r: TruthRig, label: string): Promise<void> {
  await withdrawEntrantCascade(r.auth, r.ids[0]!);
  const ledger = await ledgerOf(r.stageId);
  expect(ledger.expunged, `${label}: premise, the withdrawal expunged a match`).toBeGreaterThan(0);
  expect(ledger.starts, `${label}: premise, nothing was started`).toBe(0);
}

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
      for (const { s, mode } of CASES) {
        const label = `${arm}: ${s.label} ${mode}`;
        const r = await rigOf(s, mode);
        await withdrawBeforeRoundOne(r, label);
        const [expunged] = await sql<{ id: string }[]>`
          select f.id from fixtures f where f.stage_id = ${r.stageId} and f.status = 'abandoned' order by f.round_no, f.seq_in_round limit 1`;
        await write(r, expunged!.id);
        expect(await locksOf(r, s, mode), label).toEqual(lockedFor(s));
        checked++;
      }
    }
    expect(checked).toBe(Object.keys(ARMS).length * SPORTS.length * MODES.length);
  }, 180_000);
});
