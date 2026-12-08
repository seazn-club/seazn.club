// W7a app PR A Task 7 (RB7-O13, O1 writer half): the per-player absent mark on a fixture (`fixture_absences`, V576) and the americano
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
import { afterAll, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { EngineError } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { forEachSportAsync } from "@seazn/engine/testkit";
import { sql, withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { cascadeLockKey } from "../withdrawal-cascade-lock";
import { recordAmericanoNoShow, standingAbsences } from "../americano-off-script";
import { mergePersons, reverseMerge } from "../person-merge";
import { captureServer } from "@/lib/posthog-server";
import { EVENTS } from "@/lib/analytics-events";
import { finalizeFixture, scoreEvent } from "../scoring";
import { createStages, deleteStage, generateStageFixtures } from "../stages";
import { createEntrants } from "../entrants";
import { startDivision } from "../schedule";
import { withdrawEntrantCascade } from "../withdrawal";
import { fixturesOf, playGeneric, truthRig, type TruthFx, type TruthRig } from "./_americano-truth-rig";
import { ruleRefusalOf } from "./_pair-format-cells";
import { createDivision } from "../divisions";
import { GENERIC_CONFIG } from "./_seed";

// The activation funnel's capture is observed, never sent (m1: a no-show that is a fixture's first result is counted as a scorer's is).
vi.mock("@/lib/posthog-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/posthog-server")>()),
  captureServer: vi.fn().mockResolvedValue(undefined),
}));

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

/** The forfeit event(s) a fixture's rows name (V576 `forfeit_event_id`). */
async function stampsOf(fixtureId: string): Promise<string[]> {
  const rows = await sql<{ e: string }[]>`select distinct forfeit_event_id as e from fixture_absences where fixture_id = ${fixtureId}`;
  return rows.map((r) => r.e);
}

/** The absences that COUNT (the reading rule), through the one reader Task 9 uses. */
async function counted(r: { auth: { orgId: string } }, fixtureId: string): Promise<string[]> {
  return (await withTenant(r.auth.orgId, (tx) => standingAbsences(tx, [fixtureId]))).get(fixtureId) ?? [];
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
      expect(await stampsOf(fx.id), `${key}: the rows name the walkover they belong to`).toEqual([forfeits[0]!.id]);
      expect(await counted(r, fx.id), key).toEqual([lone]);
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
    expect(await stampsOf(fx.id), "the rows name the new walkover, not the voided one").toEqual([activeForfeits(ledger)[0]!.id]);
    expect(await statusOf(fx.id)).toBe("forfeited");
    // A third call on the same pair: the set changes, the forfeit already says the same - no new ledger row.
    const third = await recordAmericanoNoShow(r.auth, fx.id, away);
    expect(third.absent.slice().sort()).toEqual(away);
    expect(await absencesOf(fx.id)).toEqual(away);
    expect((await ledgerOf(fx.id)).length).toBe(ledger.length);
    expect(await stampsOf(fx.id), "a same-side re-record names the standing walkover").toEqual([activeForfeits(ledger)[0]!.id]);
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

  it.skipIf(!HAS_DB)("RB7-O13 after a withdrawal the leaver's abandoned match is refused NO_SHOW_ALREADY_SETTLED", async () => {
    // R27, as app PR B Task 8 left it (RB7-O8): a withdrawal no longer expunges the leaver's unplayed matches (the rounds with no started
    // match are redrawn without them); their court IN PLAY is abandoned (game-out), and a no-show on it is a settled match.
    const r = await truthRig({ rounds: 1 });
    const { fx, home } = await firstMatch(r);
    const leaver = r.ids[r.persons.indexOf(home[0]!)]!;
    await scoreEvent(r.auth, fx.id, { expected_seq: 0, type: "core.start", payload: {} });
    await withdrawEntrantCascade(r.auth, leaver);
    expect(await statusOf(fx.id), "premise: the withdrawal abandoned the leaver's match in play").toBe("abandoned");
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

  it.skipIf(!HAS_DB)("RB7-O13 a no-show undone and forfeited again by the scorer leaves its old rows unread", async () => {
    // Review I4: the rows outlive an Undo (the engine's core.void of the walkover). If the scorer then forfeits the match again - a
    // walkover by the OTHER pair, a retirement - the fixture reads `forfeited` once more, and rows read by status alone would credit the
    // old absentees against the new forfeit. The rows name their walkover; it is voided; they do not count.
    // single-sport (generic): the rule reads the ledger and the table, which no sport varies.
    const r = await truthRig({ rounds: 1 });
    const { fx, home, away } = await firstMatch(r);
    await recordAmericanoNoShow(r.auth, fx.id, [home[0]!]);
    const first = activeForfeits(await ledgerOf(fx.id))[0]!;
    expect(await counted(r, fx.id), "premise: the no-show counts").toEqual([home[0]!]);
    // The scorer's Undo of the walkover.
    await scoreEvent(r.auth, fx.id, { expected_seq: first.seq, type: "core.void", payload: { event_id: first.id } });
    expect(await statusOf(fx.id)).toBe("scheduled");
    expect(await absencesOf(fx.id), "the rows stay").toEqual([home[0]!]);
    expect(await counted(r, fx.id), "undone: unread").toEqual([]);
    // The scorer records a walkover by the AWAY pair: forfeited again, and the old rows (home's absentee) must not count.
    await scoreEvent(r.auth, fx.id, { expected_seq: first.seq + 1, type: "core.forfeit", payload: { by: fx.away, reason: "walkover" } });
    expect(await statusOf(fx.id)).toBe("forfeited");
    expect(await absencesOf(fx.id), "the stale rows are still stored").toEqual([home[0]!]);
    expect(await stampsOf(fx.id)).toEqual([first.id]);
    expect(await counted(r, fx.id), "they name a voided walkover: they do not count against the scorer's").toEqual([]);
    // A no-show on the same (away) side now keeps the scorer's walkover and re-stamps the set to it.
    const scorers = activeForfeits(await ledgerOf(fx.id))[0]!;
    await recordAmericanoNoShow(r.auth, fx.id, [away[1]!]);
    expect(activeForfeits(await ledgerOf(fx.id)).map((e) => e.id), "no new walkover").toEqual([scorers.id]);
    expect(await stampsOf(fx.id)).toEqual([scorers.id]);
    expect(await counted(r, fx.id)).toEqual([away[1]!]);
  });

  it.skipIf(!HAS_DB)("RB7-O13 a finalized no-show still counts, and a re-record on it is refused", async () => {
    // A finalize locks the forfeit, it does not undo it: the rows still name the standing walkover.
    // single-sport (generic): the rule reads the ledger and the table, which no sport varies.
    const r = await truthRig({ rounds: 1 });
    const { fx, home } = await firstMatch(r);
    await recordAmericanoNoShow(r.auth, fx.id, [home[0]!]);
    const walkover = activeForfeits(await ledgerOf(fx.id))[0]!;
    await finalizeFixture(r.auth, fx.id, walkover.seq);
    expect(await statusOf(fx.id), "premise").toBe("finalized");
    expect(await counted(r, fx.id)).toEqual([home[0]!]);
    // A re-record on the finalized match is refused (settled), and the set stands.
    await expectRefused(recordAmericanoNoShow(r.auth, fx.id, [home[1]!]));
    expect(await counted(r, fx.id)).toEqual([home[0]!]);
  });

  it.skipIf(!HAS_DB)("RB7-O13 a retirement after an undone no-show leaves the old rows unread", async () => {
    // single-sport (badminton): a retirement needs play recorded, which generic cannot hold undecided.
    const r = await truthRig({ sport: "badminton", variant: BADMINTON_VARIANT, rounds: 1 });
    const { fx, home } = await firstMatch(r);
    await recordAmericanoNoShow(r.auth, fx.id, [home[0]!]);
    const first = activeForfeits(await ledgerOf(fx.id))[0]!;
    await scoreEvent(r.auth, fx.id, { expected_seq: first.seq, type: "core.void", payload: { event_id: first.id } });
    await scoreEvent(r.auth, fx.id, { expected_seq: first.seq + 1, type: "core.start", payload: {} });
    await scoreEvent(r.auth, fx.id, { expected_seq: first.seq + 2, type: "badminton.rally", payload: { wonBy: fx.away } });
    await scoreEvent(r.auth, fx.id, { expected_seq: first.seq + 3, type: "core.forfeit", payload: { by: fx.home, reason: "retired" } });
    expect(await statusOf(fx.id), "premise: forfeited again, by a retirement").toBe("forfeited");
    expect(await absencesOf(fx.id)).toEqual([home[0]!]);
    expect(await counted(r, fx.id)).toEqual([]);
  });

  it.skipIf(!HAS_DB)("RB7-O13 an absence row that fails takes the walkover back with it (one transaction)", async () => {
    // F3: no window in which the walkover stands without its rows. A trigger refuses the row of one person; the whole no-show must
    // roll back - no walkover on the ledger, the match still scheduled. The trigger is scoped to that one person id and dropped after.
    const r = await truthRig({ rounds: 1 });
    const { fx, home } = await firstMatch(r);
    const poisoned = home[0]!;
    const name = "t7_poison_" + poisoned.replace(/-/g, "").slice(0, 12);
    await sql.unsafe(`
      create function ${name}() returns trigger language plpgsql as $$
      begin
        if new.person_id = '${poisoned}'::uuid then raise exception 'T7 test: the absence row is refused'; end if;
        return new;
      end $$;
      create trigger ${name} before insert on fixture_absences for each row execute function ${name}();`);
    try {
      const err = await expectRefused(recordAmericanoNoShow(r.auth, fx.id, [poisoned]));
      expect(String(err)).toMatch(/the absence row is refused/);
    } finally {
      await sql.unsafe(`drop trigger ${name} on fixture_absences; drop function ${name}();`);
    }
    expect(await ledgerOf(fx.id), "no walkover stands without its rows").toEqual([]);
    expect(await statusOf(fx.id)).toBe("scheduled");
    expect(await absencesOf(fx.id)).toEqual([]);
  });

  it.skipIf(!HAS_DB)("RB7-O13 a no-show that is the match's first result enters the activation funnel once", async () => {
    // Review m1: the writer appends inside its own transaction, so it owes appendEvent's after-commit RESULT_ENTERED capture itself.
    const r = await truthRig({ rounds: 1 });
    const { fx, home, away } = await firstMatch(r);
    const capturedFor = () =>
      vi.mocked(captureServer).mock.calls.map((c) => c[0]).filter((e) => (e.properties as { fixture_id?: string } | undefined)?.fixture_id === fx.id);
    await recordAmericanoNoShow(r.auth, fx.id, [home[0]!]);
    expect(capturedFor()).toEqual([
      {
        event: EVENTS.RESULT_ENTERED,
        distinctId: r.auth.userId,
        orgId: r.auth.orgId,
        properties: { sport_key: "generic", status: "forfeited", fixture_id: fx.id, source: "organiser" },
      },
    ]);
    // A same-side re-record decides nothing new: no second capture.
    await recordAmericanoNoShow(r.auth, fx.id, home);
    expect(capturedFor().length).toBe(1);
    // A side change voids and re-decides: the fixture goes back to no result and is decided again, as a scorer's undo and walkover is.
    await recordAmericanoNoShow(r.auth, fx.id, [away[0]!]);
    expect(capturedFor().length).toBe(2);
  });

  it.skipIf(!HAS_DB)("RB7-O13 a person merge moves the absence to the survivor and its undo restores it; two absentees of one match are never merged", async () => {
    // Review m2: fixture_absences carries a person_id, so a merge repoints it (person-merge.ts DEPENDENT_TABLES).
    const r = await truthRig({ rounds: 1 });
    const { fx, home, away } = await firstMatch(r);
    await recordAmericanoNoShow(r.auth, fx.id, [home[0]!, home[1]!, away[0]!]);
    const stamp = (await stampsOf(fx.id))[0]!;
    // W7a Task 9 (T8 review Q4): two persons seated in one round are two people - the merge is refused by name and nothing moves (it would
    // seat one person twice in the round, which the standings refuse to tally). So "both absent on one match" never reaches the merge.
    let err: unknown;
    try {
      await mergePersons(r.auth, home[0]!, home[1]!, { confirmedBy: r.auth.userId! });
    } catch (e) {
      err = e;
    }
    expect((err as { code?: string }).code, String(err)).toBe("MERGE_SEATED_TOGETHER");
    expect(await absencesOf(fx.id)).toEqual([home[0]!, home[1]!, away[0]!].sort());
    // away[0] absorbed into a person who was not absent: the row moves to the survivor, keeping its forfeit.
    const [fresh] = await sql<{ id: string }[]>`
      insert into persons (org_id, full_name, consent) values (${r.auth.orgId}, 'Survivor', ${sql.json({})}) returning id`;
    const moved = await mergePersons(r.auth, fresh!.id, away[0]!, { confirmedBy: r.auth.userId! });
    expect(await absencesOf(fx.id)).toEqual([home[0]!, home[1]!, fresh!.id].sort());
    expect(await stampsOf(fx.id)).toEqual([stamp]);
    // Undo the merge: the set is the one recorded.
    await reverseMerge(r.auth, moved.merge_id, { confirmedBy: r.auth.userId! });
    expect(await absencesOf(fx.id)).toEqual([home[0]!, home[1]!, away[0]!].sort());
    expect(await counted(r, fx.id)).toEqual([home[0]!, home[1]!, away[0]!].sort());
  });

  it.skipIf(!HAS_DB)("RB7-O13 an undo of a merge after the stage was deleted is not refused: the absences of a vanished match are not put back (fix wave item 11)", async () => {
    // The snapshot holds the absence rows the merge moved; the stage delete cascaded the fixture and the forfeit event away. Re-inserting
    // them broke the foreign keys and refused the whole undo, which Art. 16 says has no expiry.
    const r = await truthRig({ rounds: 1 });
    const { fx, away } = await firstMatch(r);
    await recordAmericanoNoShow(r.auth, fx.id, [away[0]!]);
    const [fresh] = await sql<{ id: string }[]>`
      insert into persons (org_id, full_name, consent) values (${r.auth.orgId}, 'Survivor', ${sql.json({})}) returning id`;
    const moved = await mergePersons(r.auth, fresh!.id, away[0]!, { confirmedBy: r.auth.userId! });
    expect(await absencesOf(fx.id), "premise: the merge moved the absence").toEqual([fresh!.id]);
    await deleteStage(r.auth, r.stageId);
    expect(await absencesOf(fx.id), "premise: the absence went with its match").toEqual([]);
    await reverseMerge(r.auth, moved.merge_id, { confirmedBy: r.auth.userId! });
    const [{ merged_into }] = await sql<{ merged_into: string | null }[]>`select merged_into from persons where id = ${away[0]!}`;
    expect(merged_into, "the undo landed: the absorbed person is a person again").toBeNull();
    expect(await absencesOf(fx.id), "nothing was put back for a match that no longer exists").toEqual([]);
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
    const victimEvent = activeForfeits(await ledgerOf(fx.id))[0]!.id;
    // The other org holds its own americano, its own no-show and so its own fixture, persons and forfeit event.
    const o = await truthRig({ rounds: 1 });
    const other = o.auth;
    const om = await firstMatch(o);
    await recordAmericanoNoShow(other, om.fx.id, [om.home[0]!]);
    const ownEvent = activeForfeits(await ledgerOf(om.fx.id))[0]!.id;
    const ownSecond = (await fixturesOf(o.stageId)).find((f) => f.round_no === 1 && f.id !== om.fx.id)!;

    // Their own org reads the row; the other org reads nothing.
    const mine = await withTenant(r.auth.orgId, (tx) => tx<{ person_id: string }[]>`select person_id from fixture_absences where fixture_id = ${fx.id}`);
    expect(mine.map((x) => x.person_id)).toEqual([home[0]!]);
    const theirs = await withTenant(other.orgId, (tx) => tx`select person_id from fixture_absences where fixture_id = ${fx.id}`);
    expect(theirs.length).toBe(0);
    // Their delete touches nothing of the victim's.
    const deleted = await withTenant(other.orgId, (tx) => tx`delete from fixture_absences where fixture_id = ${fx.id} returning person_id`);
    expect(deleted.length).toBe(0);
    expect(await absencesOf(fx.id)).toEqual([home[0]!]);
    // A bare delete (no WHERE, no RETURNING) reads no row, so only the DELETE policy stands between it and the table (Postgres applies
    // the SELECT policy only to a delete that reads its rows) - the case that proves the delete policy on its own. It takes their own
    // row (the positive control) and never the victim's.
    await withTenant(other.orgId, (tx) => tx`delete from fixture_absences`);
    expect(await absencesOf(om.fx.id), "their own row went").toEqual([]);
    expect(await absencesOf(fx.id)).toEqual([home[0]!]);

    // Inserts as the other org. Positive control first: their own fixture, person and event under their own org id is admitted, so each
    // refusal below is the one conjunct it varies (V576's insert check: org id, fixture visible, person visible, event on that fixture).
    const insert = (fixtureId: string, personId: string, orgId: string, eventId: string) =>
      withTenant(other.orgId, (tx) => tx`
        insert into fixture_absences (fixture_id, person_id, org_id, forfeit_event_id) values (${fixtureId}, ${personId}, ${orgId}, ${eventId})`);
    await insert(om.fx.id, om.away[0]!, other.orgId, ownEvent);
    expect(await absencesOf(om.fx.id), "premise: an all-own insert is admitted").toEqual([om.away[0]!]);
    const refusals: [string, () => Promise<unknown>][] = [
      ["victim fixture + victim person, own org id", () => insert(fx.id, away[0]!, other.orgId, victimEvent)],
      ["victim fixture + victim person, victim org id", () => insert(fx.id, away[0]!, r.auth.orgId, victimEvent)],
      ["own fixture + own person + own event under the VICTIM's org id (org conjunct)", () => insert(om.fx.id, om.home[1]!, r.auth.orgId, ownEvent)],
      ["VICTIM fixture + own person under own org id (fixture conjunct)", () => insert(fx.id, om.home[1]!, other.orgId, ownEvent)],
      ["own fixture + VICTIM person under own org id (person conjunct)", () => insert(om.fx.id, home[1]!, other.orgId, ownEvent)],
      ["own fixture + own person + the VICTIM's event (event conjunct)", () => insert(om.fx.id, om.home[1]!, other.orgId, victimEvent)],
    ];
    for (const [label, attempt] of refusals) {
      const err = await expectRefused(attempt());
      expect(String(err), label).toMatch(/row-level security/);
    }
    // The fixture conjunct on its own: every event the other org can see is on one of its own fixtures, so the event conjunct refuses a
    // victim fixture first. Only a ledger row carrying the wrong org (written privileged - trg_set_org fills org_id only when absent)
    // gets past it; the fixture conjunct still refuses the victim fixture.
    const [forged] = await sql<{ id: string }[]>`
      insert into score_events (fixture_id, org_id, seq, type, payload)
      values (${fx.id}, ${other.orgId}, 9999, 'core.note', ${sql.json({})}) returning id`;
    try {
      const err = await expectRefused(insert(fx.id, om.home[1]!, other.orgId, forged!.id));
      expect(String(err), "VICTIM fixture via a mis-orged ledger row (fixture conjunct alone)").toMatch(/row-level security/);
    } finally {
      await sql`delete from score_events where id = ${forged!.id}`;
    }
    // The event conjunct also asks the event be ON the row's fixture: their own event against their own other fixture is refused.
    const wrongFixture = await expectRefused(insert(ownSecond.id, (await membersOf(ownSecond.home))[0]!, other.orgId, ownEvent));
    expect(String(wrongFixture), "an event of another fixture").toMatch(/row-level security/);
    expect(await absencesOf(fx.id)).toEqual([home[0]!]);
    expect(await absencesOf(om.fx.id)).toEqual([om.away[0]!]);
    // And the writer, called as the other org, cannot reach the fixture.
    const writer = await expectRefused(recordAmericanoNoShow(other, fx.id, [away[0]!]));
    expect((writer as HttpError).status).toBe(404);
    expect(await absencesOf(fx.id)).toEqual([home[0]!]);
  });
});
