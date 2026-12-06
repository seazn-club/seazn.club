// Separate fix PR after W7a Task 6b [critical] (owner decision 2026-12-04, "Separate fix PR"): a LEAGUE or GROUP withdrawal before
// any play must not lock the stage's rules or the division's format - the defect Task 6b fixed for americano/mexicano.
//
// THE DEFECT (driven; T6b evidence/t6b-other-kinds-probe-head.json, "league withdrawn" / "group withdrawn"). Under half played (none),
// a round-robin withdrawal EXPUNGES (engine `withdrawTableEntrant`, EXPUNGES_EARLY_WITHDRAWAL league/group: true): the cascade writes
// `core.abandon {expunge: true}` on each of her unplayed lines (withdrawal.ts `expungeLine`), and every format/rules lock read that
// event as play. The same rig without the withdrawal stays open.
//
// THE DOORS (each lock's write half and the read half the division page renders from; one predicate behind both):
//   - the stage's rules: `putStageRules` (STAGE_FORMAT_LOCKED) / `formatLockedStageIds` (the stage-rules editor);
//   - the division's format: `replaceStages` (FORMAT_LOCKED) / `divisionFormatLocked` (the Format button);
//   - the division's rules: `patchDivision` (DIVISION_FORMAT_LOCKED) / `divisionLockedFields` (the settings form).
//
// AND THE SAVE THE UNLOCK ALLOWS (found driving this fix; evidence/wdlock-snapshot-probe-fix.json): the expunge is her line's FIRST
// event, so it froze the rules that stood at the withdrawal; a rules save now allowed after it, then a Reinstate (which voids the
// expunge), handed her lines back under the OLD rules while the stage played the new ones. A format save now re-freezes those lines
// (`expunged-line-refreeze.ts`).
//
// NOT CHANGED, pinned here: a KNOCKOUT withdrawal writes a walkover (`core.forfeit {withdrew}`), which decides the match and advances
// the opponent - a result - so it still locks every door; a SWISS withdrawal before play writes nothing and locks nothing.
//
// EXPECTED VALUES. "Open" is what the same doors answer on a rig with no withdrawal (the probe's control rows): rules saved, the Format
// change asking for its confirm (FORMAT_CHANGE_CONFIRM: fixtures exist, none played) and going through with it. "Locked" is the answer
// after a real start; the codes are quoted from lib/rule-errors.ts and the format-change refusals, never computed here.
//
// SPORTS. Generic `score` (team entrants) and badminton (individuals; R27 "another sport", and the variant change is badminton's).
// Every loop counts what it checked and a zero is a failure. Real Postgres; skipped without DATABASE_URL.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { withdrawTableEntrant } from "@seazn/engine/competition";
import { StageKind } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { sql, withTenant } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { withdrawalNotesFor } from "@/lib/table-withdrawal-note";
import { loadTableWithdrawals } from "@/server/public-site/table-withdrawals";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision, patchDivision } from "../divisions";
import { createEntrants, patchEntrant } from "../entrants";
import { EXPUNGED_BEFORE_PLAY_KINDS } from "@/lib/expunged-before-play-kinds";
import { ledgerCountsNothing } from "@/server/engine-db/append-event";
import { ledgerCountsNothingSql } from "../fixture-started-sql";
import { writeFixtureRulesOverride } from "../fixture-rules";
import { divisionLockedFields } from "../rule-locks";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { formatLockedStageIds, putStageRules } from "../stage-rules";
import { createStages, divisionFormatLocked, generateStageFixtures, previewReplaceStages, replaceStages } from "../stages";
import { tableReinstateOwed, withCascadeLock, withdrawEntrantCascade } from "../withdrawal";
import { GENERIC_CONFIG, seedOrg } from "./_seed";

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
type Sport = { label: string; sport: string; variant: string; config: Record<string, unknown>; entrant: "team" | "individual"; otherVariant?: string };
const SPORTS: Sport[] = [
  { label: "generic", sport: "generic", variant: "score", config: GENERIC_CONFIG, entrant: "team" },
  { label: "badminton", sport: "badminton", variant: BADMINTON_VARIANTS[0]!, config: {}, entrant: "individual", otherVariant: BADMINTON_VARIANTS[1] },
];
type Kind = { kind: "league" | "group" | "knockout" | "swiss"; config: Record<string, unknown>; players: number };
const LEAGUE: Kind = { kind: "league", config: {}, players: 6 };
const GROUP: Kind = { kind: "group", config: { groups: 2 }, players: 8 };
const KNOCKOUT: Kind = { kind: "knockout", config: {}, players: 8 };
const SWISS: Kind = { kind: "swiss", config: { rounds: 3 }, players: 8 };
/** The two kinds this fix opens: their withdrawal before play expunges (the engine's EXPUNGES_EARLY_WITHDRAWAL). */
const TABLES = [LEAGUE, GROUP];
const CASES = SPORTS.flatMap((s) => TABLES.map((k) => ({ s, k })));

interface Rig {
  auth: AuthCtx;
  divisionId: string;
  stageId: string;
  ids: string[];
}

/** A started division with one stage of `k`, fixtures generated, nothing played. */
async function rigOf(s: Sport, k: Kind): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  await setOrgPlan(auth.orgId, "pro");
  await invalidateOrgEntitlements(auth.orgId);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "LGW " + randomUUID().slice(0, 6), visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, {
    name: "D",
    slug: "d-" + randomUUID().slice(0, 6),
    sport_key: s.sport,
    variant_key: s.variant,
    config: s.config,
  } as never);
  const entrants = await createEntrants(
    auth,
    division.id,
    Array.from({ length: k.players }, (_, i) => ({ kind: s.entrant, display_name: `E${i + 1}`, seed: i + 1, members: [] })) as never,
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: k.kind as never, name: k.kind, config: k.config } as never);
  await generateStageFixtures(auth, stage!.id);
  await startDivision(auth, division.id);
  return { auth, divisionId: division.id, stageId: stage!.id, ids: entrants.map((e) => e.id) };
}

const bodyOf = (k: Kind) => [{ seq: 1, kind: k.kind as never, name: k.kind, config: k.config }];

async function outcome(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    const err = e as { status?: number; code?: string; message?: string };
    return `${err.status} ${err.code ?? err.message}`;
  }
}

/** The stage's ledger: matches the cascade expunged, starts by a scorer, and the cascade's walkovers. */
async function ledgerOf(stageId: string): Promise<{ expunged: number; starts: number; walkovers: number }> {
  const [row] = await sql<{ expunged: number; starts: number; walkovers: number }[]>`
    select (select count(*)::int from fixtures f where f.stage_id = ${stageId} and f.status = 'abandoned'
              and exists (select 1 from score_events e where e.fixture_id = f.id and e.type = 'core.abandon'
                            and e.payload -> 'expunge' = 'true'::jsonb)) as expunged,
           (select count(*)::int from score_events e join fixtures f on f.id = e.fixture_id
             where f.stage_id = ${stageId} and e.type = 'core.start') as starts,
           (select count(*)::int from score_events e join fixtures f on f.id = e.fixture_id
             where f.stage_id = ${stageId} and e.type = 'core.forfeit' and e.payload ->> 'reason' = 'withdrew') as walkovers`;
  return row!;
}

/** Withdraw the first entrant before anything is played; the premise is the defect's own shape (expunges, no start, no walkover). */
async function withdrawBeforePlay(r: Rig, label: string): Promise<void> {
  await withdrawEntrantCascade(r.auth, r.ids[0]!);
  const ledger = await ledgerOf(r.stageId);
  expect(ledger.expunged, `${label}: premise, the withdrawal expunged her lines`).toBeGreaterThan(0);
  expect([ledger.starts, ledger.walkovers], `${label}: premise, nothing started and nothing walked over`).toEqual([0, 0]);
}

/** A scheduled line of the stage, optionally one the first entrant is (or is not) on. */
async function scheduledLine(r: Rig, hers: boolean): Promise<string> {
  const [f] = await sql<{ id: string }[]>`
    select id from fixtures where stage_id = ${r.stageId} and status = 'scheduled'
       and home_entrant_id is not null and away_entrant_id is not null
       and (${r.ids[0]!} in (home_entrant_id, away_entrant_id)) = ${hers}
     order by round_no, id limit 1`;
  return f!.id;
}

/** A scorer's start, at the line's ledger tip (a Reinstated line already holds the expunge and its void). */
async function start(r: Rig, fixtureId: string): Promise<void> {
  const [{ seq }] = await sql<{ seq: number }[]>`select coalesce(max(seq), 0)::int as seq from score_events where fixture_id = ${fixtureId}`;
  await scoreEvent(r.auth, fixtureId, { expected_seq: seq, type: "core.start", payload: {} });
}

/** Every lock, read and write, as one row of outcomes. `replace` sends no token (the change without its confirm). */
async function locksOf(r: Rig, s: Sport, k: Kind) {
  return {
    formatLockedStageIds: (await formatLockedStageIds(r.auth, r.divisionId)).includes(r.stageId),
    divisionFormatLocked: await divisionFormatLocked(r.auth, r.divisionId),
    divisionLockedFields: (await divisionLockedFields(r.auth, r.divisionId)).length > 0,
    putStageRules: await outcome(putStageRules(r.auth, r.stageId, { rules: {} })),
    replaceStages: await outcome(replaceStages(r.auth, r.divisionId, bodyOf(k))),
    ...(s.otherVariant ? { patchDivisionVariant: await outcome(patchDivision(r.auth, r.divisionId, { variant_key: s.otherVariant } as never)) } : {}),
  };
}

const LOCKED = {
  formatLockedStageIds: true,
  divisionFormatLocked: true,
  divisionLockedFields: true,
  putStageRules: "409 STAGE_FORMAT_LOCKED",
  replaceStages: "409 FORMAT_LOCKED",
};
const lockedFor = (s: Sport) => ({ ...LOCKED, ...(s.otherVariant ? { patchDivisionVariant: "409 DIVISION_FORMAT_LOCKED" } : {}) });
const OPEN = {
  formatLockedStageIds: false,
  divisionFormatLocked: false,
  divisionLockedFields: false,
  putStageRules: "ok",
  replaceStages: "409 FORMAT_CHANGE_CONFIRM",
};

describe("a league or group withdrawal before any play leaves the format and the rules open", () => {
  it.skipIf(!HAS_DB)("a league or group withdrawal before any play leaves the stage's rules open (putStageRules, the stage-rules editor)", async () => {
    let checked = 0;
    for (const { s, k } of CASES) {
      const label = `${s.label} ${k.kind}`;
      const r = await rigOf(s, k);
      await withdrawBeforePlay(r, label);
      // differential: before this fix, true and 409 STAGE_FORMAT_LOCKED (t6b-other-kinds-probe-head.json, "withdrawn").
      expect((await formatLockedStageIds(r.auth, r.divisionId)).includes(r.stageId), `${label}: the editor is offered`).toBe(false);
      expect(await outcome(putStageRules(r.auth, r.stageId, { rules: {} })), `${label}: the rules save`).toBe("ok");
      checked++;
    }
    expect(checked).toBe(SPORTS.length * TABLES.length);
  }, 180_000);

  it.skipIf(!HAS_DB)("a league or group withdrawal before any play leaves the division's format changeable (replaceStages, the Format button)", async () => {
    let checked = 0;
    for (const { s, k } of CASES) {
      const label = `${s.label} ${k.kind}`;
      const r = await rigOf(s, k);
      await withdrawBeforePlay(r, label);
      // differential: before this fix, true and 409 FORMAT_LOCKED. Open = the control's answer: fixtures exist, so the change asks first.
      expect(await divisionFormatLocked(r.auth, r.divisionId), `${label}: the Format button`).toBe(false);
      expect(await outcome(replaceStages(r.auth, r.divisionId, bodyOf(k))), `${label}: without the confirm`).toBe("409 FORMAT_CHANGE_CONFIRM");
      // The confirm names no voided score (the expunges are none; nobody played - `formatChange.confirm.safe`), and goes through.
      const preview = await previewReplaceStages(r.auth, r.divisionId, bodyOf(k));
      expect(preview.fixtures, `${label}: the preview names the fixtures it clears`).toBeGreaterThan(0);
      expect(preview.voided_scores, `${label}: no voided score is named`).toBe(0);
      const created = await replaceStages(r.auth, r.divisionId, bodyOf(k), { clear: preview.token! });
      expect(created.length, label).toBe(1);
      const [{ n }] = await sql<{ n: number }[]>`
        select count(*)::int as n from fixtures f join stages st on st.id = f.stage_id where st.division_id = ${r.divisionId}`;
      expect(n, `${label}: the board was cleared`).toBe(0);
      checked++;
    }
    expect(checked).toBe(SPORTS.length * TABLES.length);
  }, 180_000);

  it.skipIf(!HAS_DB)("a league or group withdrawal before any play leaves the division's rules open (patchDivision, the settings form)", async () => {
    let checked = 0;
    let variantSaves = 0;
    for (const { s, k } of CASES) {
      const label = `${s.label} ${k.kind}`;
      const r = await rigOf(s, k);
      await withdrawBeforePlay(r, label);
      // differential: before this fix, 4 locked fields (t6b-other-kinds-probe-head.json).
      expect(await divisionLockedFields(r.auth, r.divisionId), `${label}: the settings form`).toEqual([]);
      checked++;
      if (s.otherVariant) {
        // differential: before this fix, 409 DIVISION_FORMAT_LOCKED naming the stage.
        const out = await patchDivision(r.auth, r.divisionId, { variant_key: s.otherVariant } as never);
        expect([out.variant_key, out.refused], `${label}: the variant change lands`).toEqual([s.otherVariant, []]);
        variantSaves++;
      }
    }
    expect(checked).toBe(SPORTS.length * TABLES.length);
    expect(variantSaves).toBe(TABLES.length);
  }, 180_000);

  it.skipIf(!HAS_DB)("after a format change that the unlock allowed, the withdrawal's ledger rows are inert: no footnote on the new table, and a Reinstate goes through", async () => {
    // The cascade left a `table_withdrawal` row (the footnote's) and one `table_withdrawal_line` row per expunged line, each naming the
    // OLD stage and fixtures, which the format change deletes. Every reader keys them by stage (the pages' `withdrawalNotesFor`, the
    // ranking's `stageTableWithdrawals`, Reinstate's `open` stages), so they must name nothing on the new board - and must not make
    // the Reinstate (which reads them) throw.
    let checked = 0;
    for (const { s, k } of CASES) {
      const label = `${s.label} ${k.kind}`;
      const r = await rigOf(s, k);
      await withdrawBeforePlay(r, label);
      const preview = await previewReplaceStages(r.auth, r.divisionId, bodyOf(k));
      const [created] = await replaceStages(r.auth, r.divisionId, bodyOf(k), { clear: preview.token! });
      await generateStageFixtures(r.auth, created!.id);
      const rows = await sql<{ home: string | null; away: string | null; pool_id: string | null }[]>`
        select home_entrant_id as home, away_entrant_id as away, pool_id from fixtures where stage_id = ${created!.id}`;
      expect(rows.length, `${label}: premise, the new stage has fixtures`).toBeGreaterThan(0);
      expect(rows.some((f) => f.home === r.ids[0] || f.away === r.ids[0]), `${label}: she is not drawn into the new table`).toBe(false);
      // The old footnote row is still in the ledger (append-only) ...
      const records = await loadTableWithdrawals(r.divisionId);
      expect(records.filter((x) => x.entrant_id === r.ids[0]).map((x) => x.stage_id), `${label}: premise, her row names the old stage`).toEqual([r.stageId]);
      // ... and prints under no table of the new stage: each pool's table (null = a league), listed or unlisted.
      const pools = [...new Set(rows.map((f) => f.pool_id))];
      const listed = [...new Set(rows.flatMap((f) => [f.home, f.away]).filter((x): x is string => x !== null))];
      const statuses = Object.fromEntries((await sql<{ id: string; status: string }[]>`
        select id, status from entrants where division_id = ${r.divisionId}`).map((e) => [e.id, e.status]));
      for (const pool of pools) {
        expect(withdrawalNotesFor(created!.id, listed, records, statuses, {}, pool), `${label}: no note on the new table (pool ${pool})`).toEqual([]);
      }
      // A Reinstate after the change: nothing of hers is owed on the new board, and the write lands (no throw over the orphaned rows).
      expect(await tableReinstateOwed(r.auth, r.ids[0]!, r.divisionId), `${label}: no reverse owed on the new board`).toBe(false);
      const back = await patchEntrant(r.auth, r.ids[0]!, { status: "registered" } as never);
      expect(back.status, `${label}: reinstated`).toBe("registered");
      checked++;
    }
    expect(checked).toBe(SPORTS.length * TABLES.length);
  }, 240_000);
});

describe("a rules save the unlock allows moves the expunged lines too, so a Reinstate plays them under the stage's rules", () => {
  // The expunge is her line's FIRST event, so it froze the rules that stood at the withdrawal (append-event.ts). Now that the save
  // is allowed, a Reinstate that voids the expunge must not hand her lines back under the OLD frozen rules while the rest of the
  // stage plays the new ones (driven before the fix: a league moved to 11-point games, her reinstated lines still played to 21;
  // evidence/wdlock-snapshot-probe-fix.json). Expected value: what a line nobody touched freezes when it starts AFTER the save -
  // the product's own freeze, never a cfg computed here. Badminton only: its variants and stage rules move cfg keys a match
  // folds (setTo, cap); generic's other variant is win_loss, a different scoring mode rather than a rules change.
  const DOORS = {
    "the division's variant": (r: Rig) => patchDivision(r.auth, r.divisionId, { variant_key: "short" } as never),
    "the stage's rules": (r: Rig) => putStageRules(r.auth, r.stageId, { rules: { setTo: 11, finalSetTo: 11, cap: 15 } } as never),
  };
  const snapshotOf = async (id: string) => (await sql<{ s: unknown }[]>`select config_snapshot as s from fixtures where id = ${id}`)[0]!.s;

  it.skipIf(!HAS_DB)("a rules save after a league or group withdrawal before any play re-freezes her expunged lines onto the new rules, and a Reinstate plays them under those", async () => {
    const s = SPORTS.find((x) => x.sport === "badminton")!;
    let checked = 0;
    for (const k of TABLES) {
      for (const [door, save] of Object.entries(DOORS)) {
        const label = `${k.kind}, ${door}`;
        const r = await rigOf(s, k);
        await withdrawBeforePlay(r, label);
        const hers = await herLineIds(r);
        expect(hers.length, `${label}: premise, she has expunged lines`).toBeGreaterThan(0);
        const frozenAtWithdrawal = await snapshotOf(hers[0]!);
        await save(r);
        // The save moved the rules (premise): a line nobody touched, started now, freezes something else than the withdrawal froze.
        const other = await scheduledLine(r, false);
        await start(r, other);
        const stageRulesNow = await snapshotOf(other);
        expect(stageRulesNow, `${label}: premise, the save moved what a match plays`).not.toEqual(frozenAtWithdrawal);
        // Every expunged line of hers now carries the stage's rules, and is still an expunged line (abandoned, no outcome).
        const after = await sql<{ id: string; status: string; outcome: unknown; s: unknown }[]>`
          select id, status, outcome, config_snapshot as s from fixtures where id in ${sql(hers)}`;
        expect(after.map((f) => [f.status, f.outcome]), `${label}: still expunged`).toEqual(hers.map(() => ["abandoned", null]));
        for (const f of after) expect(f.s, `${label}: line ${f.id} re-frozen`).toEqual(stageRulesNow);
        // Reinstate (voids the expunges): her lines come back unstarted (fix round 1: un-frozen), and the first one she plays
        // freezes the rules the stage plays.
        await patchEntrant(r.auth, r.ids[0]!, { status: "registered" } as never);
        const back = await sql<{ status: string; s: unknown }[]>`select status, config_snapshot as s from fixtures where id in ${sql(hers)}`;
        expect(back.map((f) => [f.status, f.s]), `${label}: her lines are back, nothing frozen`).toEqual(hers.map(() => ["scheduled", null]));
        const own = await scheduledLine(r, true);
        await start(r, own);
        expect(await snapshotOf(own), `${label}: her first start plays the stage's rules`).toEqual(stageRulesNow);
        checked++;
      }
    }
    expect(checked).toBe(TABLES.length * Object.keys(DOORS).length);
  }, 240_000);

  it.skipIf(!HAS_DB)("a second rules save after a league or group withdrawal before any play still goes through (the re-freeze leaves the lines expunged-before-play)", async () => {
    // R27 "a second call": the re-freeze refolds each line; were it to move a line off the expunged shape (its status, its
    // outcome), the stage would read as started and the next save would be refused.
    const s = SPORTS.find((x) => x.sport === "badminton")!;
    let checked = 0;
    for (const k of TABLES) {
      const r = await rigOf(s, k);
      await withdrawBeforePlay(r, k.kind);
      await DOORS["the stage's rules"](r);
      expect(await outcome(DOORS["the division's variant"](r)), `${k.kind}: the second save`).toBe("ok");
      expect(await outcome(putStageRules(r.auth, r.stageId, { rules: {} })), `${k.kind}: a third save`).toBe("ok");
      expect((await formatLockedStageIds(r.auth, r.divisionId)).includes(r.stageId), `${k.kind}: still open`).toBe(false);
      checked++;
    }
    expect(checked).toBe(TABLES.length);
  }, 180_000);

  it.skipIf(!HAS_DB)("a rules save that moves nothing re-freezes nothing: her expunged lines keep their snapshot and version", async () => {
    // Fix round 1 (M-5): the re-freeze's own no-op. The second save re-sends the rules the first one stored, so no line resolves to
    // anything new; a re-freeze that wrote anyway would bump every line's version and refuse every pad loaded on them.
    const s = SPORTS.find((x) => x.sport === "badminton")!;
    let checked = 0;
    for (const k of TABLES) {
      const r = await rigOf(s, k);
      await withdrawBeforePlay(r, k.kind);
      await DOORS["the stage's rules"](r);
      const hers = await herLineIds(r);
      const read = () => sql<{ id: string; s: unknown; v: number }[]>`
        select id, config_snapshot as s, rules_version as v from fixtures where id in ${sql(hers)} order by id`;
      const before = await read();
      expect(before.every((f) => f.s !== null && f.v > 0), `${k.kind}: premise, the first save re-froze her lines`).toBe(true);
      await DOORS["the stage's rules"](r);
      expect(await read(), `${k.kind}: the same save again`).toEqual(before);
      checked += hers.length;
    }
    expect(checked).toBeGreaterThan(0);
  }, 120_000);

  it.skipIf(!HAS_DB)("a save that would leave her expunged line's own format invalid is refused by name, as on a line nobody touched", async () => {
    // Fix round 1 (I-1): `refuseInvalidatedOverrides` asked only lines with nothing frozen, and her expunge froze one, so her
    // line's own format escaped the guard and the re-freeze then threw (an unnamed 500) or stored a format no door writes.
    // Expected value: the guard's own answer on the same rig with no withdrawal (the control), never a code typed here.
    // The match caps its sets (a match key) below what the save sets: the engine's own refusal (cap must be >= the set target).
    const s: Sport = { ...SPORTS.find((x) => x.sport === "badminton")!, variant: "short" };
    const short = BADMINTON.configSchema.parse(BADMINTON.variants.short) as { setTo: number; cap: number | null };
    const capOwn = (short.cap ?? short.setTo) + 1;
    const outgrown = { ...(BADMINTON.variants.short as object), setTo: capOwn + 1, finalSetTo: capOwn + 1, cap: capOwn + 4 };
    expect(BADMINTON.configSchema.safeParse({ ...outgrown, cap: capOwn }).success, "premise: the engine refuses the mix").toBe(false);
    const saves = {
      "the division's config": (r: Rig) => patchDivision(r.auth, r.divisionId, { config: outgrown } as never),
      "the stage's rules": (r: Rig) => putStageRules(r.auth, r.stageId, { rules: { setTo: capOwn + 1, finalSetTo: capOwn + 1, cap: capOwn + 4 } } as never),
    };
    const refusal = async (r: Rig, save: (r: Rig) => Promise<unknown>) => {
      const err = (await save(r).then(() => null, (e: unknown) => e)) as { status?: number; code?: string; extra?: { fixture_id?: string } } | null;
      return err === null ? "ok" : `${err.status} ${err.code} ${err.extra?.fixture_id}`;
    };
    let checked = 0;
    for (const k of TABLES) {
      for (const [door, save] of Object.entries(saves)) {
        const label = `${k.kind}, ${door}`;
        const control = await rigOf(s, k);
        const ctlLine = await scheduledLine(control, true);
        await writeFixtureRulesOverride(control.auth, [ctlLine], { cap: capOwn });
        const expected = await refusal(control, save);
        expect(expected, `${label}: premise, the guard refuses the save on an untouched line`).toMatch(
          new RegExp(`^(422 CONFIG_INVALID|409 FIXTURE_OWN_FORMAT_NO_LONGER_FITS) ${ctlLine}$`),
        );
        const r = await rigOf(s, k);
        const own = await scheduledLine(r, true);
        await writeFixtureRulesOverride(r.auth, [own], { cap: capOwn });
        await withdrawBeforePlay(r, label);
        const [row] = await sql<{ s: unknown; status: string }[]>`select config_snapshot as s, status from fixtures where id = ${own}`;
        expect([row!.s !== null, row!.status], `${label}: premise, her expunge froze her line`).toEqual([true, "abandoned"]);
        const before = await sql`select config from divisions where id = ${r.divisionId}`;
        const stageBefore = await sql`select config from stages where id = ${r.stageId}`;
        expect(await refusal(r, save), label).toBe(expected.replace(ctlLine, own));
        expect(await sql`select config from divisions where id = ${r.divisionId}`, `${label}: the division is unchanged`).toEqual(before);
        expect(await sql`select config from stages where id = ${r.stageId}`, `${label}: the stage is unchanged`).toEqual(stageBefore);
        checked++;
      }
    }
    expect(checked).toBe(TABLES.length * Object.keys(saves).length);
  }, 240_000);

  it.skipIf(!HAS_DB)("the re-freeze writes what a freeze writes - a division config stored before a schema default existed is not filled in", async () => {
    // A freeze stores the resolution AS STORED, without the schema's defaults (fixture-cfg.ts, "stored" form); the fold fills
    // them. A badminton division stored before `records` existed (the stg crash class, fixture-cfg.ts) is that legacy row, written
    // here by hand because no door writes one any more. Expected: what the line nobody touched freezes when it starts after the save.
    const s = SPORTS.find((x) => x.sport === "badminton")!;
    let checked = 0;
    for (const k of TABLES) {
      const label = k.kind;
      const r = await rigOf(s, k);
      await sql`update divisions set config = config - 'records' where id = ${r.divisionId}`;
      await withdrawBeforePlay(r, label);
      await DOORS["the stage's rules"](r);
      const other = await scheduledLine(r, false);
      await start(r, other);
      const stageRulesNow = (await snapshotOf(other)) as Record<string, unknown>;
      expect("records" in stageRulesNow, `${label}: premise, the freeze stores no default the division lacks`).toBe(false);
      const hers = await herLineIds(r);
      for (const id of hers) expect(await snapshotOf(id), `${label}: line ${id}`).toEqual(stageRulesNow);
      checked += hers.length;
    }
    expect(checked).toBeGreaterThan(0);
  }, 180_000);

  it.skipIf(!HAS_DB)("a rules save re-freezes only expunged lines: a started match keeps its snapshot", async () => {
    // The re-freeze reads the save's whole scope through the expunged-before-play predicate; every other frozen line keeps its
    // snapshot, as `bumpMovedRules` always left it. Reachable: a played knockout does not refuse a division's table key ("a
    // knockout has no table to protect", rule-locks.ts), and generic's points are in what its matches resolve to.
    const s = SPORTS.find((x) => x.sport === "generic")!;
    const r = await rigOf(s, KNOCKOUT);
    const line = await scheduledLine(r, true);
    await start(r, line);
    const before = await sql<{ s: unknown; v: number }[]>`select config_snapshot as s, rules_version as v from fixtures where id = ${line}`;
    expect(before[0]!.s, "premise: the start froze its cfg").not.toBeNull();
    const out = await patchDivision(r.auth, r.divisionId, { config: { ...GENERIC_CONFIG, points: { w: 2, d: 1, l: 0 } } } as never);
    expect(out.refused, "premise: the save went through").toEqual([]);
    const [{ moved }] = await sql<{ moved: boolean }[]>`
      select exists (select 1 from fixtures where stage_id = ${r.stageId} and config_snapshot is null and rules_version > 0) as moved`;
    expect(moved, "premise: the save moved what an unstarted match resolves to").toBe(true);
    const after = await sql<{ s: unknown; v: number }[]>`select config_snapshot as s, rules_version as v from fixtures where id = ${line}`;
    expect(after, "the started match keeps its snapshot and version").toEqual(before);
  }, 60_000);
});

/** Every line of the first entrant in the stage. */
async function herLineIds(r: Rig): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    select id from fixtures where stage_id = ${r.stageId} and ${r.ids[0]!} in (home_entrant_id, away_entrant_id) order by id`;
  return rows.map((x) => x.id);
}

describe("a Reinstate after a league or group withdrawal before any play hands her lines back unstarted", () => {
  // Fix round 1 (the review's Reinstate re-lock). Reinstate VOIDS the expunges (withdrawal.ts `takeBackLines`), and a void is an
  // event: before this round her lines read as started again and every door locked, though nobody had played. Expected values:
  // OPEN as above (the control's answers), and what a line nobody touched freezes when it starts after the same save.
  const MOVE: Record<string, (r: Rig) => Promise<unknown>> = {
    generic: (r) => patchDivision(r.auth, r.divisionId, { config: { ...GENERIC_CONFIG, points: { w: 2, d: 1, l: 0 } } } as never),
    badminton: (r) => putStageRules(r.auth, r.stageId, { rules: { setTo: 11, finalSetTo: 11, cap: 15 } } as never),
  };
  const openFor = (s: Sport) => ({ ...OPEN, ...(s.otherVariant ? { patchDivisionVariant: "ok" } : {}) });
  const reinstate = async (r: Rig) => {
    await patchEntrant(r.auth, r.ids[0]!, { status: "registered" } as never);
    expect(await tableReinstateOwed(r.auth, r.ids[0]!, r.divisionId), "nothing is owed after the Reinstate").toBe(false);
  };
  const linesOf = async (r: Rig) =>
    sql<{ id: string; status: string; s: unknown }[]>`
      select id, status, config_snapshot as s from fixtures where id in ${sql(await herLineIds(r))} order by id`;

  it.skipIf(!HAS_DB)("withdraw before any play, Reinstate: every door is open, her lines are unstarted, and her first start freezes the rules saved after", async () => {
    let checked = 0;
    for (const { s, k } of CASES) {
      const label = `${s.label} ${k.kind}`;
      const r = await rigOf(s, k);
      await withdrawBeforePlay(r, label);
      const versions = async () =>
        (await sql<{ v: number }[]>`select rules_version as v from fixtures where id in ${sql(await herLineIds(r))} order by id`).map((f) => f.v);
      const v0 = await versions();
      await reinstate(r);
      // The line's format now comes from the division, not its snapshot: a pad loaded on it before is refused and reloads.
      expect(await versions(), `${label}: each line's version moved by one`).toEqual(v0.map((v) => v + 1));
      const [{ voids }] = await sql<{ voids: number }[]>`
        select count(*)::int as voids from score_events e join fixtures f on f.id = e.fixture_id
         where f.stage_id = ${r.stageId} and e.type = 'core.void'`;
      expect(voids, `${label}: premise, the Reinstate voided her expunges`).toBeGreaterThan(0);
      // differential: before this round, every door locked (lockedFor) - the void is an event.
      expect(await locksOf(r, s, k), `${label}: after the Reinstate`).toEqual(openFor(s));
      expect((await linesOf(r)).map((f) => [f.status, f.s]), `${label}: unstarted, nothing frozen`).toEqual(
        (await linesOf(r)).map(() => ["scheduled", null]),
      );
      // The footnote is gone with the withdrawal: nothing prints under her stage's tables (m7).
      const records = await loadTableWithdrawals(r.divisionId);
      const rows = await sql<{ home: string | null; away: string | null; pool_id: string | null }[]>`
        select home_entrant_id as home, away_entrant_id as away, pool_id from fixtures where stage_id = ${r.stageId}`;
      const listed = [...new Set(rows.flatMap((f) => [f.home, f.away]).filter((x): x is string => x !== null))];
      const statuses = Object.fromEntries((await sql<{ id: string; status: string }[]>`
        select id, status from entrants where division_id = ${r.divisionId}`).map((e) => [e.id, e.status]));
      for (const pool of [...new Set(rows.map((f) => f.pool_id))]) {
        expect(withdrawalNotesFor(r.stageId, listed, records, statuses, {}, pool), `${label}: no note (pool ${pool})`).toEqual([]);
      }

      // A second withdrawal before any play (R27 "a second call"): expunged again, frozen again (the expunge is the first event
      // that counts), and every door still open.
      await withdrawEntrantCascade(r.auth, r.ids[0]!);
      expect((await linesOf(r)).every((f) => f.status === "abandoned" && f.s !== null), `${label}: expunged and frozen again`).toBe(true);
      expect((await formatLockedStageIds(r.auth, r.divisionId)).includes(r.stageId), `${label}: still open after the second withdrawal`).toBe(false);
      await reinstate(r);

      // A save after the Reinstate, then her first start: it freezes what a line nobody touched freezes when it starts now.
      await MOVE[s.label]!(r);
      const other = await scheduledLine(r, false);
      await start(r, other);
      const own = await scheduledLine(r, true);
      await start(r, own);
      const [o, h] = await Promise.all([other, own].map(async (id) => (await sql<{ s: unknown }[]>`select config_snapshot as s from fixtures where id = ${id}`)[0]!.s));
      expect(h, `${label}: premise, her start froze a cfg`).not.toBeNull();
      expect(h, `${label}: her first start plays the stage's rules`).toEqual(o);
      // And a real start locks, as ever (the variant is not asked again: it already stands, so a re-send would move nothing).
      expect((await formatLockedStageIds(r.auth, r.divisionId)).includes(r.stageId), `${label}: locked after her start`).toBe(true);
      expect(await outcome(putStageRules(r.auth, r.stageId, { rules: {} })), `${label}: after her start`).toBe(LOCKED.putStageRules);
      checked++;
    }
    expect(checked).toBe(SPORTS.length * TABLES.length);
  }, 300_000);
});

/** Backends waiting on a lock `pid` holds. */
async function waitersOn(pid: number): Promise<number[]> {
  const rows = await sql<{ pid: number }[]>`select pid from pg_locks where not granted and ${pid} = any(pg_blocking_pids(pid))`;
  return [...new Set(rows.map((x) => x.pid))];
}
/** A bounded poll on database state - it proves a wait, it never stands in for one. */
async function until(what: string, done: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await new Promise((res) => setTimeout(res, 25));
  }
}
/** Run `p` to its end, as "ok" or its refusal - never letting a rejection go unobserved while the test waits elsewhere. */
const settle = (p: Promise<unknown>) => outcome(p);

describe("a Reinstate's un-freeze beside a first tap, a save and her own tap - two real connections each, no deadlock", () => {
  it.skipIf(!HAS_DB)("the Reinstate waits for a first tap in flight, her tap and a save wait for the Reinstate, and every one finishes", async () => {
    // Fix round 1: the un-freeze takes `division-config:` EXCLUSIVE after `division:` and her lines' `fixture:` locks (void-lines.ts).
    // Driven: a first tap on another line is held mid-flight (its `fixture:` lock, then `division-config:` SHARED, as append-event.ts
    // takes them); the Reinstate parks behind it; her own first tap (behind the Reinstate's `fixture:` lock) and a rules save (behind
    // its `division:` lock) are launched meanwhile. Postgres refuses a deadlock (40P01) rather than hang, so every one finishing is
    // the proof. Expected snapshot: what a line nobody touched freezes when it starts after everything settled - whichever of her tap
    // and the save went first (the save after her tap finds the stage started and is refused, the tap after the save freezes it).
    const s = SPORTS.find((x) => x.sport === "badminton")!;
    const r = await rigOf(s, LEAGUE);
    await withdrawBeforePlay(r, "league");
    const hers = await herLineIds(r);
    const other = await scheduledLine(r, false);
    let reinstate!: Promise<string>;
    let herTap!: Promise<string>;
    let save!: Promise<string>;
    await withTenant(r.auth.orgId, async (holder) => {
      await holder`select pg_advisory_xact_lock(hashtext(${"fixture:" + other}))`;
      await holder`select pg_advisory_xact_lock_shared(hashtext(${"division-config:" + r.divisionId}))`;
      const [{ pid }] = await holder<{ pid: number }[]>`select pg_backend_pid() as pid`;
      reinstate = settle(patchEntrant(r.auth, r.ids[0]!, { status: "registered" } as never));
      await until("the Reinstate parks behind the first tap", async () => (await waitersOn(pid)).length === 1);
      const [rp] = await waitersOn(pid);
      // Her lines are still frozen: the Reinstate's voids are written, uncommitted, and it waits for the exclusive lock.
      expect((await sql<{ n: number }[]>`select count(*)::int as n from fixtures where id in ${sql(hers)} and config_snapshot is null`)[0]!.n).toBe(0);
      const own = hers[0]!;
      herTap = settle(scoreEvent(r.auth, own, { expected_seq: 2, type: "core.start", payload: {} }));
      save = settle(putStageRules(r.auth, r.stageId, { rules: { setTo: 11, finalSetTo: 11, cap: 15 } } as never));
      await until("her tap and the save park behind the Reinstate", async () => (await waitersOn(rp!)).length === 2);
    });
    expect(await reinstate, "the Reinstate").toBe("ok");
    const [tap, saved] = await Promise.all([herTap, save]);
    expect(tap, "her tap").toBe("ok");
    expect(["ok", LOCKED.putStageRules], "the save: through, or refused because her tap started the stage first").toContain(saved);
    await start(r, other);
    const [{ o }] = await sql<{ o: unknown }[]>`select config_snapshot as o from fixtures where id = ${other}`;
    const [{ h }] = await sql<{ h: unknown }[]>`select config_snapshot as h from fixtures where id = ${hers[0]!}`;
    expect(h, "her tap froze a cfg").not.toBeNull();
    expect(h, "her tap froze what the stage plays").toEqual(o);
  }, 60_000);
});

describe("a void of the expunge on the console leaves no frozen playable line for a save to move (fix round 2)", () => {
  // The re-review's race on 09e66e9308: a person voids the cascade's expunge on the console, which left the line FROZEN and
  // playable; the widened predicate read it as unstarted, so a format save was allowed over it and re-froze it without its
  // `fixture:` lock, while a first tap on a frozen line takes no `division-config:` lock. Driven on two real connections: the
  // tap is held mid-flight (parked on the line's row, which a holder locks), the save is launched, the holder lets go. Expected:
  // the started match keeps the snapshot it started under - the rules that stood before the save (what the withdrawal froze,
  // the live rules then) - and the save, finding the stage started, is refused, as a save after any start is.
  it.skipIf(!HAS_DB)("a first tap in flight on a console-voided line and a rules save: the started match keeps its snapshot, the save is refused", async () => {
    const s = SPORTS.find((x) => x.sport === "badminton")!;
    let checked = 0;
    for (const k of TABLES) {
      const label = k.kind;
      const r = await rigOf(s, k);
      await withdrawBeforePlay(r, label);
      const own = (await herLineIds(r))[0]!;
      const [{ a }] = await sql<{ a: unknown }[]>`select config_snapshot as a from fixtures where id = ${own}`;
      expect(a, `${label}: premise, the expunge froze the rules then`).not.toBeNull();
      const [x] = await sql<{ id: string; seq: number }[]>`
        select id, seq from score_events where fixture_id = ${own} and type = 'core.abandon' and payload -> 'expunge' = 'true'::jsonb`;
      await scoreEvent(r.auth, own, { expected_seq: x!.seq, type: "core.void", payload: { event_id: x!.id } } as never);
      const [{ status }] = await sql<{ status: string }[]>`select status from fixtures where id = ${own}`;
      expect(status, `${label}: premise, the void put the line back to play`).toBe("scheduled");
      let tap!: Promise<string>;
      let save!: Promise<string>;
      await withTenant(r.auth.orgId, async (holder) => {
        await holder`select 1 from fixtures where id = ${own} for update`;
        const [{ pid }] = await holder<{ pid: number }[]>`select pg_backend_pid() as pid`;
        tap = settle(scoreEvent(r.auth, own, { expected_seq: x!.seq + 1, type: "core.start", payload: {} }));
        await until(`${label}: the tap parks on the line's row`, async () => (await waitersOn(pid)).length === 1);
        save = settle(putStageRules(r.auth, r.stageId, { rules: { setTo: 11, finalSetTo: 11, cap: 15 } } as never));
        await until(`${label}: the save is waiting too`, async () => {
          const [{ n }] = await sql<{ n: number }[]>`select count(distinct pid)::int as n from pg_locks where not granted`;
          return n >= 2;
        });
      });
      expect(await tap, `${label}: the tap`).toBe("ok");
      const [{ h }] = await sql<{ h: unknown }[]>`select config_snapshot as h from fixtures where id = ${own}`;
      // differential: on 09e66e9308 the save went through and moved the started match to 11-point games (red-first evidence).
      expect(h, `${label}: the started match keeps the rules it started under`).toEqual(a);
      expect(await save, `${label}: the save finds the stage started`).toBe(LOCKED.putStageRules);
      checked++;
    }
    expect(checked).toBe(TABLES.length);
  }, 120_000);

  it.skipIf(!HAS_DB)("a void of the expunge un-freezes its line, and waits for a format save in flight to do it", async () => {
    // The un-freeze takes `division-config:` EXCLUSIVE after the line's `fixture:` lock (append-event.ts). Held here as a save holds
    // it (from before its refusal read to its commit); the console's void must park behind it, then un-freeze the line.
    const s = SPORTS.find((x) => x.sport === "badminton")!;
    const r = await rigOf(s, LEAGUE);
    await withdrawBeforePlay(r, "league");
    const own = (await herLineIds(r))[0]!;
    const [x] = await sql<{ id: string; seq: number }[]>`
      select id, seq from score_events where fixture_id = ${own} and type = 'core.abandon' and payload -> 'expunge' = 'true'::jsonb`;
    const [{ v0 }] = await sql<{ v0: number }[]>`select rules_version as v0 from fixtures where id = ${own}`;
    let voided!: Promise<string>;
    let parked = 0;
    await withTenant(r.auth.orgId, async (holder) => {
      await holder`select pg_advisory_xact_lock(hashtext(${"division-config:" + r.divisionId}))`;
      const [{ pid }] = await holder<{ pid: number }[]>`select pg_backend_pid() as pid`;
      voided = settle(scoreEvent(r.auth, own, { expected_seq: x!.seq, type: "core.void", payload: { event_id: x!.id } } as never));
      await until("the void parks behind the save", async () => (await waitersOn(pid)).length === 1);
      parked = (await waitersOn(pid)).length;
      const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from score_events where fixture_id = ${own}`;
      expect(n, "nothing written while it waits").toBe(1);
    });
    expect(parked).toBe(1);
    expect(await voided).toBe("ok");
    const [row] = await sql<{ status: string; s: unknown; v: number }[]>`
      select status, config_snapshot as s, rules_version as v from fixtures where id = ${own}`;
    expect([row!.status, row!.s, row!.v], "back to play, nothing frozen, version moved").toEqual(["scheduled", null, v0 + 1]);
  }, 60_000);

  it.skipIf(!HAS_DB)("a line handed back FROZEN (a Reinstate before the un-freeze existed) still counts as started: every rules door stays locked and its snapshot stands", async () => {
    // The predicate's `config_snapshot is null or abandoned` clause. No door writes this shape any more; production rows written by
    // a Reinstate before this fix are it, so it is written here by hand: the Reinstate, then the withdrawal's snapshot put back.
    const s = SPORTS.find((x) => x.sport === "badminton")!;
    let checked = 0;
    for (const k of TABLES) {
      const label = k.kind;
      const r = await rigOf(s, k);
      await withdrawBeforePlay(r, label);
      const hers = await herLineIds(r);
      const frozen = await sql<{ id: string; s: unknown }[]>`select id, config_snapshot as s from fixtures where id in ${sql(hers)} order by id`;
      await patchEntrant(r.auth, r.ids[0]!, { status: "registered" } as never);
      for (const f of frozen) await sql`update fixtures set config_snapshot = ${sql.json(f.s as never)}, config_snapshot_at = now() where id = ${f.id}`;
      expect((await formatLockedStageIds(r.auth, r.divisionId)).includes(r.stageId), `${label}: the editor`).toBe(true);
      expect(await outcome(putStageRules(r.auth, r.stageId, { rules: { setTo: 11, finalSetTo: 11, cap: 15 } } as never)), label).toBe(
        LOCKED.putStageRules,
      );
      const after = await sql<{ id: string; s: unknown }[]>`select id, config_snapshot as s from fixtures where id in ${sql(hers)} order by id`;
      expect(after, `${label}: every snapshot stands`).toEqual(frozen);
      checked++;
    }
    expect(checked).toBe(TABLES.length);
  }, 120_000);

  it.skipIf(!HAS_DB)("an expunged line takes no start: the only frozen lines a save re-freezes are ones no tap can begin", async () => {
    // The re-freeze's assertion (expunged-line-refreeze.ts) rests on this: it holds no `fixture:` lock, which is safe only because
    // the frozen lines it re-freezes are abandoned by a standing expunge, and the engine refuses a start there.
    const s = SPORTS.find((x) => x.sport === "badminton")!;
    const r = await rigOf(s, LEAGUE);
    await withdrawBeforePlay(r, "league");
    const own = (await herLineIds(r))[0]!;
    expect(await outcome(scoreEvent(r.auth, own, { expected_seq: 1, type: "core.start", payload: {} }))).not.toBe("ok");
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from score_events where fixture_id = ${own}`;
    expect(n, "nothing was appended").toBe(1);
  }, 60_000);
});

describe("ledgerCountsNothing (the append path, JS) and ledgerCountsNothingSql (the predicate's ledger half) agree on every shape", () => {
  it.skipIf(!HAS_DB)("empty, expunge, expunge + its void, expunge + a void of another event, start, start + its void, forfeit, abandon without expunge", async () => {
    // Fix round 2 (the re-review's minor): two definitions of one ledger shape, one per layer (engine-db cannot import a usecase).
    // Each shape is written as raw ledger rows on its own line of a real league, in a transaction rolled back after the read; the
    // expected value of each is the reading the ruling states ("only expunges and voids of expunges"), typed per row, and BOTH
    // implementations must answer it.
    const s = SPORTS.find((x) => x.sport === "generic")!;
    const r = await rigOf(s, LEAGUE);
    type Row = { id: string; type: string; payload: Record<string, unknown>; voids_event_id: string | null };
    const ev = (type: string, payload: Record<string, unknown> = {}, voids: Row | null = null): Row => ({
      id: randomUUID(),
      type,
      payload: voids ? { event_id: voids.id } : payload,
      voids_event_id: voids?.id ?? null,
    });
    const shapes: { name: string; rows: () => Row[]; countsNothing: boolean }[] = [
      { name: "empty", rows: () => [], countsNothing: true },
      { name: "expunge", rows: () => [ev("core.abandon", { reason: "withdrew", expunge: true })], countsNothing: true },
      {
        name: "expunge + void of the expunge",
        rows: () => {
          const x = ev("core.abandon", { reason: "withdrew", expunge: true });
          return [x, ev("core.void", {}, x)];
        },
        countsNothing: true,
      },
      {
        name: "expunge + void of another event",
        rows: () => {
          const st = ev("core.start");
          return [st, ev("core.abandon", { reason: "withdrew", expunge: true }), ev("core.void", {}, st)];
        },
        countsNothing: false,
      },
      { name: "start", rows: () => [ev("core.start")], countsNothing: false },
      {
        name: "start + void of the start",
        rows: () => {
          const st = ev("core.start");
          return [st, ev("core.void", {}, st)];
        },
        countsNothing: false,
      },
      { name: "forfeit", rows: () => [ev("core.forfeit", { reason: "withdrew" })], countsNothing: false },
      { name: "abandon without expunge", rows: () => [ev("core.abandon", { reason: "weather" })], countsNothing: false },
    ];
    const lines = (await sql<{ id: string }[]>`select id from fixtures where stage_id = ${r.stageId} order by id`).map((f) => f.id);
    expect(lines.length, "premise: a line per shape").toBeGreaterThanOrEqual(shapes.length);
    const ROLLBACK = new Error("roll back the hand-written ledgers");
    const seen: { name: string; js: boolean; sql: boolean; expected: boolean }[] = [];
    await withTenant(r.auth.orgId, async (tx) => {
      for (const [i, shape] of shapes.entries()) {
        const line = lines[i]!;
        const rows = shape.rows();
        for (const [n, row] of rows.entries()) {
          await tx`
            insert into score_events (id, fixture_id, org_id, seq, type, payload, voids_event_id)
            values (${row.id}, ${line}, ${r.auth.orgId}, ${n + 1}, ${row.type}, ${tx.json(row.payload as never)}, ${row.voids_event_id})`;
        }
        const [{ v }] = await tx<{ v: boolean }[]>`select ${ledgerCountsNothingSql(tx, "f")} as v from fixtures f where f.id = ${line}`;
        seen.push({ name: shape.name, js: ledgerCountsNothing(rows), sql: v, expected: shape.countsNothing });
      }
      throw ROLLBACK;
    }).catch((e: unknown) => {
      if (e !== ROLLBACK) throw e;
    });
    expect(seen.length).toBe(shapes.length);
    for (const x of seen) expect(`${x.name}: js=${x.js} sql=${x.sql}`).toBe(`${x.name}: js=${x.expected} sql=${x.expected}`);
  }, 60_000);
});

describe("the kinds whose expunged-before-play line does not lock are the engine's own", () => {
  it("every table kind whose withdrawal before any play EXPUNGES (the engine's `withdrawTableEntrant`), and americano", () => {
    // Fix round 1 (M-4): EXPUNGED_BEFORE_PLAY_KINDS is typed in fixture-started-sql.ts (it cannot import withdrawal.ts without a
    // cycle), so it is pinned here to the engine's own rule (EXPUNGES_EARLY_WITHDRAWAL, not exported): every stage kind the engine
    // declares, asked what a withdrawal with nothing played does. Americano is added by name: its cascade expunges every unplayed
    // match of the leaver (withdrawal.ts, W7a), outside `withdrawTableEntrant`.
    const kinds = StageKind.options;
    expect(kinds.length).toBeGreaterThan(0);
    const expunging = kinds.filter((kind) => {
      const out = withdrawTableEntrant({ id: "s", kind } as never, "a" as never, { played: [], pending: [{ id: "f", opponent: "b" as never }] });
      return (out.events[0] as { mode?: string } | undefined)?.mode === "expunge";
    });
    expect(expunging.length, "premise: some table kind expunges").toBeGreaterThan(0);
    expect([...EXPUNGED_BEFORE_PLAY_KINDS].sort()).toEqual([...expunging, "americano"].sort());
  });
});

describe("after a real start every league or group lock holds exactly as before", () => {
  it.skipIf(!HAS_DB)("a league or group withdrawal after her own line started locks every door (the started line, expunged, still counts)", async () => {
    let checked = 0;
    for (const { s, k } of CASES) {
      const label = `${s.label} ${k.kind}`;
      const r = await rigOf(s, k);
      const own = await scheduledLine(r, true);
      await start(r, own);
      await withdrawEntrantCascade(r.auth, r.ids[0]!);
      const [{ status }] = await sql<{ status: string }[]>`select status from fixtures where id = ${own}`;
      expect(status, `${label}: premise, her started line was expunged`).toBe("abandoned");
      expect((await ledgerOf(r.stageId)).starts, `${label}: premise, the only start is on the expunged line`).toBe(1);
      expect(await locksOf(r, s, k), label).toEqual(lockedFor(s));
      checked++;
    }
    expect(checked).toBe(SPORTS.length * TABLES.length);
  }, 180_000);

  it.skipIf(!HAS_DB)("a start after a league or group withdrawal before any play locks every door", async () => {
    let checked = 0;
    for (const { s, k } of CASES) {
      const label = `${s.label} ${k.kind}`;
      const r = await rigOf(s, k);
      await withdrawBeforePlay(r, label);
      await start(r, await scheduledLine(r, false));
      expect(await locksOf(r, s, k), label).toEqual(lockedFor(s));
      checked++;
    }
    expect(checked).toBe(SPORTS.length * TABLES.length);
  }, 180_000);
});

describe("knockout and swiss withdrawals before any play are unchanged", () => {
  it.skipIf(!HAS_DB)("a knockout withdrawal before any play still locks every door (its walkover decides the match: a result)", async () => {
    let checked = 0;
    for (const s of SPORTS) {
      const label = `${s.label} knockout`;
      const r = await rigOf(s, KNOCKOUT);
      await withdrawEntrantCascade(r.auth, r.ids[0]!);
      const ledger = await ledgerOf(r.stageId);
      expect([ledger.walkovers, ledger.expunged, ledger.starts], `${label}: premise, one walkover, no expunge, no start`).toEqual([1, 0, 0]);
      expect(await locksOf(r, s, KNOCKOUT), label).toEqual(lockedFor(s));
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  }, 120_000);

  it.skipIf(!HAS_DB)("a knockout line expunged before play (written through the cascade's own writer) still locks every door - the kind scope, not the shape, keeps it", async () => {
    // No product door expunges a knockout line today (its withdrawal walks over), so the shape alone would never reach one. Were a
    // writer ever to, the kind scope keeps the knockout's lock: the expunge is appended through the real append path under the only
    // writer that may record one (`withdrawal_cascade`, PF-2), on a line nobody started.
    let checked = 0;
    for (const s of SPORTS) {
      const label = `${s.label} knockout`;
      const r = await rigOf(s, KNOCKOUT);
      const line = await scheduledLine(r, true);
      await scoreEvent(r.auth, line, { expected_seq: 0, type: "core.abandon", payload: { reason: "withdrew", expunge: true } } as never, {
        writer: "withdrawal_cascade",
        autoAdvance: false,
      });
      const ledger = await ledgerOf(r.stageId);
      expect([ledger.expunged, ledger.starts, ledger.walkovers], `${label}: premise, one expunge-only line`).toEqual([1, 0, 0]);
      expect(await locksOf(r, s, KNOCKOUT), label).toEqual(lockedFor(s));
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  }, 120_000);

  it.skipIf(!HAS_DB)("a swiss withdrawal before any play locks nothing, as before", async () => {
    let checked = 0;
    for (const s of SPORTS) {
      const label = `${s.label} swiss`;
      const r = await rigOf(s, SWISS);
      await withdrawEntrantCascade(r.auth, r.ids[0]!);
      // The variant change, asked last, is a save the open stage takes (badminton only).
      expect(await locksOf(r, s, SWISS), label).toEqual({ ...OPEN, ...(s.otherVariant ? { patchDivisionVariant: "ok" } : {}) });
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  }, 120_000);
});

describe("the Format change's FORMAT_WITHDRAWAL_RUNNING refusal (W7a T6b, kind-blind) covers the league and group this fix opens", () => {
  it.skipIf(!HAS_DB)("a Format change while a league or group withdrawal cascade still runs is refused by name and clears nothing", async () => {
    // Before this fix a league/group cascade's first expunge locked the format (FORMAT_LOCKED), so nothing could clear the boards it
    // was still settling. The unlock reopens that window for these kinds too; main's guard (`withdrawalCascadeRunning`, asked by
    // replaceStages under `division:`) is kind-blind, so it closes it with no second guard. Held open here on the cascade's REAL row
    // for a second entrant, after a first withdrawal already expunged (the doors' state mid-run). Differential: before this fix the
    // answer was 409 FORMAT_LOCKED.
    let checked = 0;
    for (const { s, k } of CASES) {
      const label = `${s.label} ${k.kind}`;
      const r = await rigOf(s, k);
      await withdrawBeforePlay(r, label);
      const [{ n: boards }] = await sql<{ n: number }[]>`select count(*)::int as n from fixtures where stage_id = ${r.stageId}`;
      expect(boards, `${label}: premise, boards to clear`).toBeGreaterThan(0);
      // The confirm's token, taken BEFORE the run holds its row: a replace without one always rolls back (the confirm is asked after
      // the delete), so only a confirmed replace can witness "nothing cleared" - with the guard off it deletes the boards.
      const { token } = await previewReplaceStages(r.auth, r.divisionId, bodyOf(k));
      expect(token, `${label}: premise, the preview names boards to clear`).not.toBeNull();
      const during = await withCascadeLock(r.auth.orgId, r.divisionId, r.ids[1]!, async () => ({
        preview: await outcome(previewReplaceStages(r.auth, r.divisionId, bodyOf(k))),
        replace: await outcome(replaceStages(r.auth, r.divisionId, bodyOf(k), { clear: token! })),
      }));
      const [{ n: after }] = await sql<{ n: number }[]>`select count(*)::int as n from fixtures where stage_id = ${r.stageId}`;
      expect(after, `${label}: nothing cleared`).toBe(boards);
      expect(during, label).toEqual({ preview: "409 FORMAT_WITHDRAWAL_RUNNING", replace: "409 FORMAT_WITHDRAWAL_RUNNING" });
      // Once the run has let go: without the token the confirm is asked, and the same token then clears.
      expect(await outcome(replaceStages(r.auth, r.divisionId, bodyOf(k))), `${label}: once the run lets go`).toBe("409 FORMAT_CHANGE_CONFIRM");
      expect(await outcome(replaceStages(r.auth, r.divisionId, bodyOf(k), { clear: token! })), `${label}: confirmed`).toBe("ok");
      const [{ n: cleared }] = await sql<{ n: number }[]>`select count(*)::int as n from fixtures where stage_id = ${r.stageId}`;
      expect(cleared, `${label}: cleared after the run`).toBe(0);
      checked++;
    }
    expect(checked).toBe(CASES.length);
  }, 240_000);
});
