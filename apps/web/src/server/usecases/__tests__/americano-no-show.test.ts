// W7a app PR A Task 7 (RB7-O13, O1 writer half): the per-player absent mark on a fixture (`fixture_absences`, V571) and the americano
// no-show writer (`recordAmericanoNoShow`, usecases/americano-off-script.ts).
//
// What the rulebook says (rulebook-W7-americano-mexicano-ladder.md, O1 / O13; global constraints "Off-script credit"):
//   - a no-show names the PERSONS absent; one row per person; the match is forfeited as a walkover by the pair holding them, or by
//     "both" when both pairs hold one;
//   - with rows, only the listed persons are absent - a lone absentee's partner is PRESENT (O1); so a forfeit must never exist without
//     its rows (pre-flight F3: one transaction, rows and forfeit together, and a refused forfeit writes no row);
//   - "settled" for the 409 is decided / finalized / cancelled, and an expunged (abandoned) match after a withdrawal (R27); a match
//     forfeited by an earlier no-show is NOT settled - a re-record replaces the set (F3).
//
// EXPECTED VALUES. Who is seated where, and which pair holds a person, are read from the fixture's own rows (`entrant_members` of its home
// and away entrants) - the stored truth, never the writer's own reading. The forfeit's shape (`core.forfeit {by, reason: "walkover"}`)
// is the engine's declared payload (CORE_EVENT_SCHEMAS). The offered sports are the registry's, filtered by the product's pair-format
// rule (`ruleRefusalOf`), never a typed list.
//
// Differential: today (before Task 7) there is no writer and no table - every test here is red on `relation "fixture_absences" does
// not exist` or the missing module.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { EngineError } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { forEachSportAsync } from "@seazn/engine/testkit";
import { sql, withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { cascadeLockKey } from "../withdrawal-cascade-lock";
import { recordAmericanoNoShow } from "../americano-off-script";
import { scoreEvent } from "../scoring";
import { createStages, deleteStage, generateStageFixtures } from "../stages";
import { createEntrants } from "../entrants";
import { startDivision } from "../schedule";
import { withdrawEntrantCascade } from "../withdrawal";
import { fixturesOf, playGeneric, truthRig, type TruthFx, type TruthRig } from "./_americano-truth-rig";
import { ruleRefusalOf } from "./_pair-format-cells";
import { createDivision } from "../divisions";
import { GENERIC_CONFIG, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

/** The persons of an entrant, from the stored members (the truth the writer must agree with). */
async function membersOf(entrantId: string): Promise<string[]> {
  const rows = await sql<{ person_id: string }[]>`select person_id from entrant_members where entrant_id = ${entrantId} order by person_id`;
  return rows.map((r) => r.person_id);
}

async function absencesOf(fixtureId: string): Promise<string[]> {
  const rows = await sql<{ person_id: string }[]>`select person_id from fixture_absences where fixture_id = ${fixtureId} order by person_id`;
  return rows.map((r) => r.person_id);
}

interface LedgerRow {
  id: string;
  seq: number;
  type: string;
  payload: Record<string, unknown>;
  voids_event_id: string | null;
}
async function ledgerOf(fixtureId: string): Promise<LedgerRow[]> {
  return sql<LedgerRow[]>`select id, seq, type, payload, voids_event_id from score_events where fixture_id = ${fixtureId} order by seq`;
}
/** The forfeits that stand (not voided), oldest first. */
function activeForfeits(ledger: readonly LedgerRow[]): LedgerRow[] {
  const voided = new Set(ledger.map((e) => e.voids_event_id).filter((x): x is string => x !== null));
  return ledger.filter((e) => e.type === "core.forfeit" && !voided.has(e.id));
}

async function statusOf(fixtureId: string): Promise<string> {
  const [f] = await sql<{ status: string }[]>`select status from fixtures where id = ${fixtureId}`;
  return f!.status;
}

/** A round-1 match and its two pairs' persons. */
async function firstMatch(r: TruthRig): Promise<{ fx: TruthFx; home: string[]; away: string[] }> {
  const fx = (await fixturesOf(r.stageId)).find((f) => f.round_no === 1)!;
  return { fx, home: await membersOf(fx.home), away: await membersOf(fx.away) };
}

/** The variant a sweep plays each sport on: generic's score variant (the one americano needs), else the module's first declared one. */
function sweepVariant(m: { key: string; variants: Record<string, unknown> }): string {
  return m.key === "generic" ? "score" : Object.keys(m.variants)[0]!;
}
const BADMINTON_VARIANT = sweepVariant(builtinModules.find((m) => m.key === "badminton")!);

async function expectRefused(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (err) {
    return err;
  }
  throw new Error("expected a refusal, the call answered");
}

describe("RB7-O13 the americano no-show writer (W7a app PR A Task 7)", () => {
  it.skipIf(!HAS_DB)("RB7-O13 a no-show stores one absence row per absent person and forfeits the fixture (walkover)", async () => {
    // Sport sweep: a forfeit is sport-independent, so every sport the product offers americano on is asked (R26).
    const swept: string[] = [];
    const refused: string[] = [];
    const checked = await forEachSportAsync(async ({ key, module: m }) => {
      const variant = sweepVariant(m);
      if (ruleRefusalOf(m, variant, "americano") !== null) {
        refused.push(key);
        return;
      }
      const r = await truthRig({ sport: key, variant, rounds: 1 });
      const { fx, home, away } = await firstMatch(r);
      expect([home.length, away.length], `${key}: premise, two persons a pair`).toEqual([2, 2]);
      const lone = home[0]!;
      const out = await recordAmericanoNoShow(r.auth, fx.id, [lone]);
      expect(out, key).toEqual({ fixture_id: fx.id, status: "forfeited", absent: [lone] });
      expect(await statusOf(fx.id), key).toBe("forfeited");
      // O1: the lone absentee's partner is present - only the listed person has a row.
      expect(await absencesOf(fx.id), key).toEqual([lone]);
      const forfeits = activeForfeits(await ledgerOf(fx.id));
      expect(forfeits.map((e) => e.payload), key).toEqual([{ by: fx.home, reason: "walkover" }]);
      const [stored] = await sql<{ outcome: { kind: string; winner?: string; loser?: string } }[]>`select outcome from fixtures where id = ${fx.id}`;
      expect([stored!.outcome.kind, stored!.outcome.winner, stored!.outcome.loser], key).toEqual(["award", fx.away, fx.home]);
      // Both persons of the away pair absent: still one pair, by the away pair, two rows (a second match of the round).
      const second = (await fixturesOf(r.stageId)).find((f) => f.round_no === 1 && f.id !== fx.id)!;
      const secondAway = await membersOf(second.away);
      const both = await recordAmericanoNoShow(r.auth, second.id, secondAway);
      expect(both.absent.slice().sort(), key).toEqual(secondAway);
      expect(await absencesOf(second.id), key).toEqual(secondAway);
      expect(activeForfeits(await ledgerOf(second.id)).map((e) => e.payload), key).toEqual([{ by: second.away, reason: "walkover" }]);
      swept.push(key);
    });
    expect(checked, "the registry holds sports").toBeGreaterThan(0);
    expect(swept.length + refused.length, "every sport was either swept or refused by the rule").toBe(checked);
    expect(swept.length, `anti-vacuity: at least one offered sport (refused: ${refused.join(", ")})`).toBeGreaterThan(0);
    expect(swept, "generic score is offered").toContain("generic");
  });

  it.skipIf(!HAS_DB)('RB7-O13 both pairs holding an absentee forfeit by "both"', async () => {
    const swept: string[] = [];
    await forEachSportAsync(async ({ key, module: m }) => {
      const variant = sweepVariant(m);
      if (ruleRefusalOf(m, variant, "americano") !== null) return;
      const r = await truthRig({ sport: key, variant, rounds: 1 });
      const { fx, home, away } = await firstMatch(r);
      const absent = [away[1]!, home[0]!];
      const out = await recordAmericanoNoShow(r.auth, fx.id, absent);
      expect(out.status, key).toBe("forfeited");
      expect(await absencesOf(fx.id), key).toEqual([...absent].sort());
      expect(activeForfeits(await ledgerOf(fx.id)).map((e) => e.payload), key).toEqual([{ by: "both", reason: "walkover" }]);
      expect(await statusOf(fx.id), key).toBe("forfeited");
      swept.push(key);
    });
    expect(swept.length, "anti-vacuity: at least one offered sport").toBeGreaterThan(0);
  });

  it.skipIf(!HAS_DB)("RB7-O13 a person not seated in the fixture is refused; nothing is stored", async () => {
    // single-sport (generic): the seat check reads entrant_members, which no sport varies.
    const r = await truthRig({ rounds: 1 });
    const { fx, home } = await firstMatch(r);
    const other = (await fixturesOf(r.stageId)).find((f) => f.round_no === 1 && f.id !== fx.id)!;
    const elsewhere = (await membersOf(other.home))[0]!;
    expect(home, "premise: the other match's player is not on this one").not.toContain(elsewhere);
    const ledgerBefore = await ledgerOf(fx.id);
    for (const absent of [[elsewhere], [home[0]!, elsewhere], [randomUUID()]]) {
      const err = await expectRefused(recordAmericanoNoShow(r.auth, fx.id, absent));
      expect(err, JSON.stringify(absent)).toBeInstanceOf(HttpError);
      expect([(err as HttpError).status, (err as HttpError).code]).toEqual([422, "NO_SHOW_PERSON_NOT_SEATED"]);
    }
    expect(await absencesOf(fx.id)).toEqual([]);
    expect(await statusOf(fx.id)).toBe("scheduled");
    expect(await ledgerOf(fx.id)).toEqual(ledgerBefore);
  });

  it.skipIf(!HAS_DB)("RB7-O13 a refused forfeit stores no absence row", async () => {
    // (a) the engine refuses a walkover once play is recorded (ruling 112): badminton, a rally after the Start. Single-sport: generic has
    // no in-play event that leaves the match undecided, so the in-play refusal needs a rally sport.
    const r = await truthRig({ sport: "badminton", variant: BADMINTON_VARIANT, rounds: 1 });
    const { fx, home } = await firstMatch(r);
    await scoreEvent(r.auth, fx.id, { expected_seq: 0, type: "core.start", payload: {} });
    await scoreEvent(r.auth, fx.id, { expected_seq: 1, type: "badminton.rally", payload: { wonBy: fx.home } });
    const inPlay = await expectRefused(recordAmericanoNoShow(r.auth, fx.id, [home[0]!]));
    expect(inPlay, String(inPlay)).toBeInstanceOf(EngineError);
    expect((inPlay as EngineError).code).toBe("FORFEIT_REASON_WRONG_PHASE");
    expect(await absencesOf(fx.id)).toEqual([]);
    expect((await ledgerOf(fx.id)).map((e) => e.type)).toEqual(["core.start", "badminton.rally"]);

    // (b) before the division's Start scoring is closed (Task 1 observation 2a: the forfeit is refused WRONG_PHASE).
    const early = await truthRig({ rounds: 1, start: false });
    const m = await firstMatch(early);
    const closed = await expectRefused(recordAmericanoNoShow(early.auth, m.fx.id, [m.home[0]!]));
    expect(closed, String(closed)).toBeInstanceOf(EngineError);
    expect((closed as EngineError).code).toBe("WRONG_PHASE");
    expect(await absencesOf(m.fx.id)).toEqual([]);
    expect(await statusOf(m.fx.id)).toBe("scheduled");
    expect(await ledgerOf(m.fx.id)).toEqual([]);
  });

  it.skipIf(!HAS_DB)("RB7-O13 a re-record before settlement replaces the set", async () => {
    // single-sport (generic): the replace is a ledger and table operation no sport varies; the sweep above covers the forfeit per sport.
    const r = await truthRig({ rounds: 1 });
    const { fx, home, away } = await firstMatch(r);
    await recordAmericanoNoShow(r.auth, fx.id, [home[0]!]);
    // A second call naming the other pair: the set is replaced and the forfeit moves to the away pair (the first is voided, never two).
    const again = await recordAmericanoNoShow(r.auth, fx.id, [away[0]!]);
    expect(again).toEqual({ fixture_id: fx.id, status: "forfeited", absent: [away[0]!] });
    expect(await absencesOf(fx.id)).toEqual([away[0]!]);
    const ledger = await ledgerOf(fx.id);
    expect(activeForfeits(ledger).map((e) => e.payload)).toEqual([{ by: fx.away, reason: "walkover" }]);
    expect(ledger.map((e) => e.type)).toEqual(["core.forfeit", "core.void", "core.forfeit"]);
    expect(await statusOf(fx.id)).toBe("forfeited");
    // A third call on the same pair: the set changes, the forfeit already says the same - no new ledger row.
    const third = await recordAmericanoNoShow(r.auth, fx.id, away);
    expect(third.absent.slice().sort()).toEqual(away);
    expect(await absencesOf(fx.id)).toEqual(away);
    expect((await ledgerOf(fx.id)).length).toBe(ledger.length);
    // And to both pairs: the away walkover is voided, one double walkover stands.
    await recordAmericanoNoShow(r.auth, fx.id, [home[1]!, away[1]!]);
    expect(await absencesOf(fx.id)).toEqual([home[1]!, away[1]!].sort());
    expect(activeForfeits(await ledgerOf(fx.id)).map((e) => e.payload)).toEqual([{ by: "both", reason: "walkover" }]);
  });

  it.skipIf(!HAS_DB)("RB7-O13 a no-show on a decided fixture is refused NO_SHOW_ALREADY_SETTLED", async () => {
    // single-sport (generic): the refusal reads the fixture's status, which no sport varies.
    const r = await truthRig({ rounds: 1 });
    const [a, b] = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 1);
    await playGeneric(r.auth, a!.id, 24, 18);
    const settled = async (fixtureId: string, absent: string) => {
      const before = await ledgerOf(fixtureId);
      const err = await expectRefused(recordAmericanoNoShow(r.auth, fixtureId, [absent]));
      expect(err, String(err)).toBeInstanceOf(HttpError);
      expect([(err as HttpError).status, (err as HttpError).code]).toEqual([409, "NO_SHOW_ALREADY_SETTLED"]);
      expect(await absencesOf(fixtureId)).toEqual([]);
      expect(await ledgerOf(fixtureId)).toEqual(before);
    };
    expect(await statusOf(a!.id)).toBe("decided");
    await settled(a!.id, (await membersOf(a!.home))[0]!);
    // finalized
    await scoreEvent(r.auth, a!.id, { expected_seq: 2, type: "core.finalize", payload: {} });
    expect(await statusOf(a!.id)).toBe("finalized");
    await settled(a!.id, (await membersOf(a!.home))[0]!);
    // cancelled (RB7-E15: a cancelled court is finished)
    await sql`update fixtures set status = 'cancelled' where id = ${b!.id}`;
    await settled(b!.id, (await membersOf(b!.home))[0]!);
  });

  it.skipIf(!HAS_DB)("RB7-O13 a forfeit the scorer recorded for another reason is settled, not a no-show to replace", async () => {
    // single-sport (badminton): a retirement needs play recorded, which generic cannot hold undecided.
    const r = await truthRig({ sport: "badminton", variant: BADMINTON_VARIANT, rounds: 1 });
    const { fx, home } = await firstMatch(r);
    await scoreEvent(r.auth, fx.id, { expected_seq: 0, type: "core.start", payload: {} });
    await scoreEvent(r.auth, fx.id, { expected_seq: 1, type: "badminton.rally", payload: { wonBy: fx.home } });
    await scoreEvent(r.auth, fx.id, { expected_seq: 2, type: "core.forfeit", payload: { by: fx.home, reason: "retired" } });
    expect(await statusOf(fx.id), "premise: a retirement forfeits the match").toBe("forfeited");
    const before = await ledgerOf(fx.id);
    const err = await expectRefused(recordAmericanoNoShow(r.auth, fx.id, [home[0]!]));
    expect([(err as HttpError).status, (err as HttpError).code]).toEqual([409, "NO_SHOW_ALREADY_SETTLED"]);
    expect(await absencesOf(fx.id)).toEqual([]);
    expect(await ledgerOf(fx.id)).toEqual(before);
  });

  it.skipIf(!HAS_DB)("RB7-O13 after a withdrawal the leaver's expunged match is refused NO_SHOW_ALREADY_SETTLED", async () => {
    // R27: after a withdrawal the leaver's unplayed matches are expunged first (abandoned), so a no-show on one is a settled match.
    const r = await truthRig({ rounds: 1 });
    const { fx, home } = await firstMatch(r);
    const leaver = r.ids[r.persons.indexOf(home[0]!)]!;
    await withdrawEntrantCascade(r.auth, leaver);
    expect(await statusOf(fx.id), "premise: the withdrawal expunged the leaver's match").toBe("abandoned");
    const before = await ledgerOf(fx.id);
    const err = await expectRefused(recordAmericanoNoShow(r.auth, fx.id, [home[1]!]));
    expect([(err as HttpError).status, (err as HttpError).code]).toEqual([409, "NO_SHOW_ALREADY_SETTLED"]);
    expect(await absencesOf(fx.id)).toEqual([]);
    expect(await ledgerOf(fx.id)).toEqual(before);
  });

  it.skipIf(!HAS_DB)("RB7-O13 a no-show while a withdrawal is running is refused NO_SHOW_WITHDRAWAL_RUNNING", async () => {
    // The cascade holds its lock row for its whole run (withdrawal-cascade-lock.ts) and plans the leaver's matches from what it read:
    // a forfeit written under it would meet the cascade's expunge. Refused under `division:` while a live row stands.
    const r = await truthRig({ rounds: 1 });
    const { fx, home } = await firstMatch(r);
    await sql`
      insert into import_locks (division_id, import_id, org_id, holder, expires_at)
      values (${r.divisionId}, ${cascadeLockKey(r.ids[0]!)}, ${r.auth.orgId}, ${randomUUID()}, now() + interval '10 minutes')`;
    const err = await expectRefused(recordAmericanoNoShow(r.auth, fx.id, [home[0]!]));
    expect([(err as HttpError).status, (err as HttpError).code]).toEqual([409, "NO_SHOW_WITHDRAWAL_RUNNING"]);
    expect(await absencesOf(fx.id)).toEqual([]);
    expect(await statusOf(fx.id)).toBe("scheduled");
    // An expired row (a crashed run) no longer counts.
    await sql`update import_locks set expires_at = now() - interval '1 minute' where division_id = ${r.divisionId}`;
    expect((await recordAmericanoNoShow(r.auth, fx.id, [home[0]!])).status).toBe("forfeited");
  });

  it.skipIf(!HAS_DB)("RB7-O13 an empty, duplicated or oversized list is refused 400; nothing is stored", async () => {
    const r = await truthRig({ rounds: 1 });
    const { fx, home, away } = await firstMatch(r);
    for (const absent of [[], [home[0]!, home[0]!], [...home, ...away, randomUUID()], ["not-a-uuid"]]) {
      const err = await expectRefused(recordAmericanoNoShow(r.auth, fx.id, absent));
      expect(err, JSON.stringify(absent)).toBeInstanceOf(ZodError);
    }
    expect(await absencesOf(fx.id)).toEqual([]);
    expect(await ledgerOf(fx.id)).toEqual([]);
  });

  it.skipIf(!HAS_DB)("RB7-O13 a no-show on a fixture of another kind of stage is refused NO_SHOW_NOT_AMERICANO", async () => {
    const r = await truthRig({ rounds: 1, start: false });
    // A league in a second division of the same org: four individuals, generated and started.
    const { auth } = r;
    const div = await createDivision(auth, r.competitionId, {
      name: "League",
      slug: "league-" + randomUUID().slice(0, 6),
      sport_key: "generic",
      variant_key: "score",
      config: GENERIC_CONFIG,
    } as never);
    const persons: string[] = [];
    for (let i = 0; i < 4; i++) {
      const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${auth.orgId}, ${"L " + i}, ${sql.json({})}) returning id`;
      persons.push(p!.id);
    }
    await createEntrants(auth, div!.id, persons.map((person_id, i) => ({ kind: "individual" as const, display_name: `L${i}`, seed: i + 1, members: [{ person_id, is_captain: false, roles: [] }] })));
    const [stage] = await createStages(auth, div!.id, { seq: 1, kind: "league" as never, name: "League", config: {} });
    await generateStageFixtures(auth, stage!.id);
    await startDivision(auth, div!.id);
    const [lf] = await sql<{ id: string; home_entrant_id: string }[]>`select id, home_entrant_id from fixtures where stage_id = ${stage!.id} order by round_no, seq_in_round limit 1`;
    const err = await expectRefused(recordAmericanoNoShow(auth, lf!.id, await membersOf(lf!.home_entrant_id)));
    expect([(err as HttpError).status, (err as HttpError).code]).toEqual([422, "NO_SHOW_NOT_AMERICANO"]);
    expect(await absencesOf(lf!.id)).toEqual([]);
    expect(await ledgerOf(lf!.id)).toEqual([]);
  });

  it.skipIf(!HAS_DB)("RB7-O13 deleting the stage removes its absences", async () => {
    const r = await truthRig({ rounds: 1 });
    const { fx, home } = await firstMatch(r);
    await recordAmericanoNoShow(r.auth, fx.id, [home[0]!]);
    expect(await absencesOf(fx.id), "premise: a row was stored").toEqual([home[0]!]);
    await deleteStage(r.auth, r.stageId);
    expect((await sql`select 1 from fixtures where id = ${fx.id}`).length, "premise: the stage's fixtures went with it").toBe(0);
    expect(await absencesOf(fx.id)).toEqual([]);
  });

  it.skipIf(!HAS_DB)("RB7-O13 another org cannot read or write a fixture's absences (RLS)", async () => {
    const r = await truthRig({ rounds: 1 });
    const { fx, home, away } = await firstMatch(r);
    await recordAmericanoNoShow(r.auth, fx.id, [home[0]!]);
    const { auth: other } = await seedOrg("pro");
    // Their own org reads the row; the other org reads nothing.
    const mine = await withTenant(r.auth.orgId, (tx) => tx<{ person_id: string }[]>`select person_id from fixture_absences where fixture_id = ${fx.id}`);
    expect(mine.map((x) => x.person_id)).toEqual([home[0]!]);
    const theirs = await withTenant(other.orgId, (tx) => tx`select person_id from fixture_absences where fixture_id = ${fx.id}`);
    expect(theirs.length).toBe(0);
    // Their delete touches nothing.
    const deleted = await withTenant(other.orgId, (tx) => tx`delete from fixture_absences where fixture_id = ${fx.id} returning person_id`);
    expect(deleted.length).toBe(0);
    expect(await absencesOf(fx.id)).toEqual([home[0]!]);
    // A bare delete (no WHERE, no RETURNING) reads no row, so only the DELETE policy stands between it and the table (Postgres applies
    // the SELECT policy only to a delete that reads its rows) - the case that proves the delete policy on its own.
    await withTenant(other.orgId, (tx) => tx`delete from fixture_absences`);
    expect(await absencesOf(fx.id)).toEqual([home[0]!]);
    // Their insert is refused - under their own org id (the fixture is not theirs) and under the victim's.
    for (const orgId of [other.orgId, r.auth.orgId]) {
      const err = await expectRefused(
        withTenant(other.orgId, (tx) => tx`insert into fixture_absences (fixture_id, person_id, org_id) values (${fx.id}, ${away[0]!}, ${orgId})`),
      );
      expect(String(err), orgId).toMatch(/row-level security/);
    }
    expect(await absencesOf(fx.id)).toEqual([home[0]!]);
    // And the writer, called as the other org, cannot reach the fixture.
    const writer = await expectRefused(recordAmericanoNoShow(other, fx.id, [away[0]!]));
    expect((writer as HttpError).status).toBe(404);
    expect(await absencesOf(fx.id)).toEqual([home[0]!]);
  });
});
