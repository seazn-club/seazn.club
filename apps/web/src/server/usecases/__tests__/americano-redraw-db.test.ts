// W7a app PR B Task 8 (X-AM-7; RB7-O5–O10, B1, B7, B9, A8, E13–E15): a running americano's field changes - a late arrival is seated by
// redrawing the rounds with no started match, an early leaver is redrawn out of them, and below four present the unplayed rounds are
// cancelled. Driven through the real doors only (createEntrants, patchEntrant's Reinstate, withdrawEntrantCascade, generateStageFixtures,
// scoreEvent); the rows are read back from the database.
//
// EXPECTED VALUES. Which rounds are kept is the rulebook's (O6: rounds with a started match stand; the redraw starts at the round after the
// last of them). What the redrawn rounds hold is the ENGINE's (`redrawAmericano`, called here with the stored history, the present field
// and the seed Generate recorded - the differential), never the driver's own reading. A joiner's baseline is B9's (the present field's
// fewest sit-outs), counted here from the stored rounds. No-show and abandon credits are O1 / O3's (present players of a no-show credited,
// the absentee not; game-out credits all four), read as the change in each player's `credits`.
//
// Differential: before Task 8 a late add seated nobody (the rounds stayed as Generate drew them) and a leaver's unplayed courts were
// expunged (2026-11-18): every test here is red on the old code.
import { afterAll, describe, expect, it } from "vitest";
import { redrawAmericano, type AmericanoHistoryRound, type AmericanoRound } from "@seazn/engine/scheduling";
import { builtinModules } from "@seazn/engine/sports";
import { sql, withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { AMERICANO_FIELD_CAP } from "@/lib/americano-engine-refusal";
import { AMERICANO_COURT_UNREADABLE_REASON } from "@/lib/americano-door";
import { americanoView } from "../americano";
import { writeLeave } from "../americano-presence";
import { createEntrants, deleteEntrant, patchEntrant } from "../entrants";
import { scoreEvent } from "../scoring";
import { completeStage, drawNextMexicanoRound, generateStageFixtures } from "../stages";
import { withCascadeLock, withdrawEntrantCascade } from "../withdrawal";
import { undoDivision } from "../history";
import { commitImport, createImport } from "../imports";
import { confirmRegistration, withdrawRegistrationPublic } from "../registrations";
import { ROUND_ROBIN_REFUSALS } from "@/lib/roundrobin-refusals";
import { seedRegistration } from "./_registration-fixtures";
import { fixturesOf, playGeneric, playRoundGeneric, truthRig, type TruthRig } from "./_americano-truth-rig";
import { seedOrg } from "./_seed";
import { americanoReinstateUnseated, readAmericanoLateJoin } from "../americano-roster";
import { callFixtureToCourt, undoCall } from "../match-day-call";
import { moveFixture, startDivision } from "../schedule";
import { mergePersons } from "../person-merge";
import { createOfficial, patchFixtureOfficials } from "../officials";

const HAS_DB = !!process.env.DATABASE_URL;
/** The drawn americano's redraw plan (T15 F10: the reader also answers "mexicano", which has none). */
const planOf = async (r: { auth: TruthRig["auth"]; divisionId: string }) => {
  const plan = await readAmericanoLateJoin(r.auth, r.divisionId);
  if (plan === "mexicano") throw new Error("expected an americano's plan");
  return plan;
};

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

interface Row {
  id: string;
  ext_key: string;
  round_no: number;
  seq_in_round: number;
  status: string;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  scheduled_at: Date | null;
  court_label: string | null;
  /** Abandoned by a withdrawal's expunge: no match any more (read from the ledger here, never through the product's probe). */
  expunged: boolean;
  home: string[];
  away: string[];
}

/** Every stored column a redraw could move, plus the two pairs' persons (sorted). */
async function rowsOf(stageId: string): Promise<Row[]> {
  return sql<Row[]>`
    select f.id, f.ext_key, f.round_no, f.seq_in_round, f.status, f.home_entrant_id, f.away_entrant_id, f.scheduled_at, f.court_label,
           (f.status = 'abandoned' and exists (select 1 from score_events a where a.fixture_id = f.id and a.type = 'core.abandon' and a.payload->>'expunge' = 'true')) as expunged,
           array(select em.person_id from entrant_members em where em.entrant_id = f.home_entrant_id order by em.person_id) as home,
           array(select em.person_id from entrant_members em where em.entrant_id = f.away_entrant_id order by em.person_id) as away
      from fixtures f where f.stage_id = ${stageId} order by f.round_no, f.seq_in_round`;
}

async function addLate(r: TruthRig, name: string): Promise<{ entrantId: string; personId: string; late: unknown }> {
  const [p] = await sql<{ id: string }[]>`
    insert into persons (org_id, full_name, consent) values (${r.auth.orgId}, ${name}, ${sql.json({})}) returning id`;
  const [row] = await createEntrants(r.auth, r.divisionId, [
    { kind: "individual", display_name: name, members: [{ person_id: p!.id, is_captain: false, roles: [] }] },
  ] as never);
  return { entrantId: row!.id, personId: p!.id, late: (row as { late_entry?: unknown }).late_entry };
}

async function presenceOf(stageId: string, personId: string) {
  return sql<{ joined_before_round: number; sit_out_baseline: number; left_after_round: number | null; returned_before_round: number | null }[]>`
    select joined_before_round, sit_out_baseline, left_after_round, returned_before_round from americano_presence
     where stage_id = ${stageId} and person_id = ${personId}`;
}

async function seedOfGenerate(stageId: string): Promise<number> {
  const [e] = await sql<{ seed: string | null }[]>`
    select (payload->>'draw_seed')::bigint as seed from division_events
     where type = 'fixtures_generated' and payload->>'stage_id' = ${stageId} and payload->>'reason' is distinct from 'americano_redraw'
     order by seq limit 1`;
  if (e?.seed == null) throw new Error("premise: Generate recorded a draw seed");
  return Number(e.seed);
}

/** The engine's own redraw of rounds `from`..`to` over the stored rounds before `from` (neither cancelled nor expunged): the
 *  differential every "what do the redrawn rounds hold" assertion reads. */
function engineRedraw(rows: Row[], present: string[], from: number, to: number, seed: number, sitOuts = new Map<string, number>(), courtCount = 2): AmericanoRound[] {
  const history: AmericanoHistoryRound[] = [];
  for (let r = 1; r < from; r++) {
    const matches = rows
      .filter((x) => x.round_no === r && x.status !== "cancelled" && !x.expunged)
      .map((x) => ({ team1: [x.home[0]!, x.home[1]!] as [string, string], team2: [x.away[0]!, x.away[1]!] as [string, string] }));
    if (matches.length > 0) history.push({ roundNo: r, matches });
  }
  return redrawAmericano({ players: [...present].sort(), courtCount, fromRound: from, toRound: to, history, sitOuts, drawSeed: seed });
}

const sortedPair = (p: readonly string[]) => [...p].sort().join(",");
/** The stored rounds from..to as the engine's shape: key -> [pair, pair] (each pair sorted). */
function storedShape(rows: Row[], from: number, to: number): Map<string, string[]> {
  return new Map(rows.filter((x) => x.round_no >= from && x.round_no <= to && x.status === "scheduled").map((x) => [x.ext_key, [sortedPair(x.home), sortedPair(x.away)]]));
}
function engineShape(rounds: AmericanoRound[]): Map<string, string[]> {
  return new Map(rounds.flatMap((r) => r.matches.map((m) => [m.id, [sortedPair(m.team1), sortedPair(m.team2)]] as const)));
}

function partnerRepeats(rows: Row[]): { partnerships: number; repeats: number } {
  const seen = new Map<string, number>();
  for (const x of rows) if (x.status !== "cancelled") for (const p of [x.home, x.away]) seen.set(sortedPair(p), (seen.get(sortedPair(p)) ?? 0) + 1);
  let partnerships = 0;
  let repeats = 0;
  for (const n of seen.values()) {
    partnerships += n;
    repeats += n - 1;
  }
  return { partnerships, repeats };
}

/** Persons seated on any court of round `r` (cancelled courts excluded). */
const seatedIn = (rows: Row[], r: number) => new Set(rows.filter((x) => x.round_no === r && x.status !== "cancelled").flatMap((x) => [...x.home, ...x.away]));

async function creditsOf(r: TruthRig): Promise<Map<string, number>> {
  return new Map((await americanoView(r.auth, r.stageId)).leaderboard.map((l) => [l.person_id, l.credits]));
}

async function eventTypes(fixtureId: string): Promise<{ type: string; payload: Record<string, unknown> }[]> {
  return sql<{ type: string; payload: Record<string, unknown> }[]>`select type, payload from score_events where fixture_id = ${fixtureId} order by seq`;
}

describe("W7a-B T8 late arrivals and early leavers redraw the unplayed rounds", () => {
  it.skipIf(!HAS_DB)("X-AM-7 RB7-O6 a late arrival before round 4 of 7 redraws rounds 4–7 only; rounds 1–3 untouched", async () => {
    // differential: observation 6 (americano-truth-observations): before Task 8 the 9th was added and seated in no round.
    const r = await truthRig({ players: 8, rounds: 7 });
    for (let n = 1; n <= 3; n++) expect(await playRoundGeneric(r, n), `premise: round ${n} has two courts`).toBe(2);
    const before = await rowsOf(r.stageId);
    const seed = await seedOfGenerate(r.stageId);
    const ninth = await addLate(r, "Late Nine");
    const after = await rowsOf(r.stageId);

    const kept = (rows: Row[]) => JSON.stringify(rows.filter((x) => x.round_no <= 3));
    expect(kept(after), "rounds 1–3 are byte-equal").toBe(kept(before));
    expect(ninth.late).toMatchObject({ format: "americano", mode: "americano", joined_before_round: 4, sit_out_baseline: 0, redrawn: { from_round: 4, to_round: 7 } });
    expect((await presenceOf(r.stageId, ninth.personId))[0]).toEqual({ joined_before_round: 4, sit_out_baseline: 0, left_after_round: null, returned_before_round: null });

    const present = [...r.persons, ninth.personId];
    const expected = engineRedraw(after, present, 4, 7, seed);
    expect(storedShape(after, 4, 7), "rounds 4–7 are the engine's redraw for the nine").toEqual(engineShape(expected));
    let rounds = 0;
    for (let n = 4; n <= 7; n++) {
      expect(seatedIn(after, n).size, `round ${n}: two courts of four distinct players`).toBe(8);
      rounds++;
    }
    expect(rounds).toBe(4);
    expect([4, 5, 6, 7].some((n) => seatedIn(after, n).has(ninth.personId)), "the ninth is seated").toBe(true);
    // A5's fewest repeats: 7 rounds x 4 pairs = 28 partnerships of the 36 the nine allow, so none need repeat.
    expect(partnerRepeats(after)).toEqual({ partnerships: 28, repeats: 0 });
  });

  it.skipIf(!HAS_DB)("R27 RB7-O6 a badminton late join redraws the unstarted rounds the same way (another sport)", async () => {
    // The redraw reads persons and pairs, never a sport module: a badminton session (its own scorer, rallies) seats a late 9th the same.
    const variant = Object.keys(builtinModules.find((m) => m.key === "badminton")!.variants)[0]!;
    const r = await truthRig({ sport: "badminton", variant, config: { entrants: { kinds: ["individual"], defaultKind: "individual" } }, players: 8, rounds: 5 });
    const r1 = (await rowsOf(r.stageId)).filter((x) => x.round_no === 1);
    await scoreEvent(r.auth, r1[0]!.id, { expected_seq: 0, type: "core.start", payload: {} });
    const before = await rowsOf(r.stageId);
    const seed = await seedOfGenerate(r.stageId);
    const ninth = await addLate(r, "Late Nine");
    expect(ninth.late).toMatchObject({ format: "americano", joined_before_round: 2, redrawn: { from_round: 2, to_round: 5 } });
    const after = await rowsOf(r.stageId);
    expect(JSON.stringify(after.filter((x) => x.round_no === 1)), "round 1 (started) stands").toBe(JSON.stringify(before.filter((x) => x.round_no === 1)));
    expect(storedShape(after, 2, 5)).toEqual(engineShape(engineRedraw(after, [...r.persons, ninth.personId], 2, 5, seed)));
    expect([2, 3, 4, 5].some((n) => seatedIn(after, n).has(ninth.personId))).toBe(true);
  });

  it.skipIf(!HAS_DB)("RB7-O6 a late joiner during a started round redraws only the rounds after it, slots kept", async () => {
    const r = await truthRig({ players: 8, rounds: 6 });
    await playRoundGeneric(r, 1);
    const r2 = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 2);
    await scoreEvent(r.auth, r2[0]!.id, { expected_seq: 0, type: "core.start", payload: {} });
    // Slots on the later rounds, so "kept" can be seen.
    await sql`update fixtures set scheduled_at = '2030-06-01T10:00:00Z'::timestamptz + (round_no * interval '1 hour'), court_label = 'Court ' || seq_in_round
               where stage_id = ${r.stageId} and round_no >= 3`;
    const before = await rowsOf(r.stageId);
    const ninth = await addLate(r, "Late Nine");
    const after = await rowsOf(r.stageId);

    expect(ninth.late).toMatchObject({ joined_before_round: 3, redrawn: { from_round: 3, to_round: 6 } });
    expect(JSON.stringify(after.filter((x) => x.round_no <= 2)), "round 2 is half started: it and round 1 stand").toBe(JSON.stringify(before.filter((x) => x.round_no <= 2)));
    let checked = 0;
    for (const x of after.filter((y) => y.round_no >= 3)) {
      const was = before.find((b) => b.ext_key === x.ext_key);
      expect(was, `${x.ext_key} was stored and is updated in place`).toBeDefined();
      expect([x.id, x.scheduled_at?.toISOString(), x.court_label], `${x.ext_key}: same row, same slot`).toEqual([was!.id, was!.scheduled_at?.toISOString(), was!.court_label]);
      checked++;
    }
    expect(checked, "rounds 3–6 hold two courts each").toBe(8);
    expect([3, 4, 5, 6].some((n) => seatedIn(after, n).has(ninth.personId))).toBe(true);
    expect([1, 2].some((n) => seatedIn(after, n).has(ninth.personId)), "never seated before they joined").toBe(false);
  });

  it.skipIf(!HAS_DB)("RB7-O6 a second late arrival before the same round is seated too", async () => {
    const r = await truthRig({ players: 8, rounds: 7 });
    for (let n = 1; n <= 3; n++) await playRoundGeneric(r, n);
    const seed = await seedOfGenerate(r.stageId);
    const ninth = await addLate(r, "Late Nine");
    const tenth = await addLate(r, "Late Ten");
    expect(tenth.late).toMatchObject({ joined_before_round: 4, redrawn: { from_round: 4, to_round: 7 } });
    const after = await rowsOf(r.stageId);
    for (const p of [ninth.personId, tenth.personId]) {
      expect((await presenceOf(r.stageId, p))[0]?.joined_before_round).toBe(4);
      expect([4, 5, 6, 7].some((n) => seatedIn(after, n).has(p)), `${p} is seated`).toBe(true);
    }
    // The second redraw reads the first's rounds as unstarted (nothing was played in between): the engine over all ten.
    const sitOuts = new Map<string, number>();
    expect(storedShape(after, 4, 7)).toEqual(engineShape(engineRedraw(after, [...r.persons, ninth.personId, tenth.personId], 4, 7, seed, sitOuts)));
  });

  it.skipIf(!HAS_DB)("RB7-B9 the joiner's baseline is the present minimum and B1 holds every later round", async () => {
    // Five players on one court: one sits each round, so after five rounds each has sat once - the present minimum is 1, not 0.
    const r = await truthRig({ players: 5, rounds: 8, stageConfig: { courtCount: 1 } });
    for (let n = 1; n <= 5; n++) await playRoundGeneric(r, n);
    const before = await rowsOf(r.stageId);
    const sat = new Map(r.persons.map((p) => [p, [1, 2, 3, 4, 5].filter((n) => !seatedIn(before, n).has(p)).length]));
    const minimum = Math.min(...sat.values());
    expect(minimum, "premise (B1 over rounds 1–5): everyone has sat once").toBe(1);
    const sixth = await addLate(r, "Late Six");
    expect(sixth.late).toMatchObject({ joined_before_round: 6, sit_out_baseline: minimum });
    expect((await presenceOf(r.stageId, sixth.personId))[0]?.sit_out_baseline).toBe(minimum);
    const after = await rowsOf(r.stageId);
    const rotation = new Map([...sat, [sixth.personId, minimum]]);
    let rounds = 0;
    for (let n = 6; n <= 8; n++) {
      const seated = seatedIn(after, n);
      expect(seated.size, `round ${n}: one court of four`).toBe(4);
      for (const p of rotation.keys()) if (!seated.has(p)) rotation.set(p, rotation.get(p)! + 1);
      const values = [...rotation.values()];
      expect(Math.max(...values) - Math.min(...values), `B1 after round ${n}: ${JSON.stringify(values)}`).toBeLessThanOrEqual(1);
      rounds++;
    }
    expect(rounds).toBe(3);
  });

  it.skipIf(!HAS_DB)("RB7-B7 the joiner's missed rounds are neither byes nor credited", async () => {
    const r = await truthRig({ players: 9, rounds: 6 });
    for (let n = 1; n <= 3; n++) await playRoundGeneric(r, n);
    const view0 = await americanoView(r.auth, r.stageId);
    const byes0 = view0.leaderboard.reduce((s, l) => s + l.byes, 0);
    expect(byes0, "premise: nine on two courts, one sits each played round").toBe(3);
    const tenth = await addLate(r, "Late Ten");
    const view1 = await americanoView(r.auth, r.stageId);
    const row = view1.leaderboard.find((l) => l.person_id === tenth.personId)!;
    expect([row.byes, row.credits, row.credit, row.points, row.games, row.total], "three missed rounds: no bye, no credit, nothing").toEqual([0, 0, 0, 0, 0, 0]);
    expect(view1.leaderboard.reduce((s, l) => s + l.byes, 0), "nobody else's byes move").toBe(byes0);
    expect(view1.field_changes).toContainEqual({ person_id: tenth.personId, joined_before_round: 4, left_after_round: null, returned_before_round: null });
  });

  it.skipIf(!HAS_DB)('RB7-O8 an early leaver after round 5 shows "left after round 5", keeps their points, rounds 6+ redrawn without them', async () => {
    const r = await truthRig({ players: 8, rounds: 7 });
    for (let n = 1; n <= 5; n++) await playRoundGeneric(r, n);
    const view0 = await americanoView(r.auth, r.stageId);
    const leaver = r.persons[0]!;
    const points0 = Object.fromEntries(view0.leaderboard.map((l) => [l.person_id, l.points]));
    const before = await rowsOf(r.stageId);
    const seed = await seedOfGenerate(r.stageId);

    const out = await withdrawEntrantCascade(r.auth, r.ids[0]!);
    expect(out).toMatchObject({ status: "withdrawn", policy: "none", walkovers: 0, voided: 0 });
    expect((await presenceOf(r.stageId, leaver))[0]?.left_after_round).toBe(5);
    const view1 = await americanoView(r.auth, r.stageId);
    expect(view1.field_changes).toContainEqual({ person_id: leaver, joined_before_round: 1, left_after_round: 5, returned_before_round: null });
    for (const l of view1.leaderboard) expect(l.points, `${l.name} keeps their points`).toBe(points0[l.person_id]);

    const after = await rowsOf(r.stageId);
    expect(JSON.stringify(after.filter((x) => x.round_no <= 5))).toBe(JSON.stringify(before.filter((x) => x.round_no <= 5)));
    const seven = r.persons.slice(1);
    expect(storedShape(after, 6, 7), "rounds 6–7: the engine's redraw for the seven").toEqual(engineShape(engineRedraw(after, seven, 6, 7, seed)));
    for (const n of [6, 7]) {
      expect(seatedIn(after, n).has(leaver), `round ${n}: the leaver is not seated`).toBe(false);
      expect(after.filter((x) => x.round_no === n).length, `round ${n}: seven fill one court`).toBe(1);
    }
  });

  it.skipIf(!HAS_DB)("RB7-O8 a leaver's left_after_round is written under app_user (RLS)", async () => {
    const r = await truthRig({ players: 8, rounds: 4 });
    await playRoundGeneric(r, 1);
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    const mine = await withTenant(r.auth.orgId, async (tx) => {
      const [who] = await tx<{ role: string; bypass: boolean }[]>`select current_user as role, (select rolbypassrls from pg_roles where rolname = current_user) as bypass`;
      const rows = await tx<{ left_after_round: number }[]>`select left_after_round from americano_presence where stage_id = ${r.stageId} and person_id = ${r.persons[0]!}`;
      return { who, rows };
    });
    expect(mine.who, "the tenant transaction is the app's RLS role").toEqual({ role: "app_user", bypass: false });
    expect(mine.rows).toEqual([{ left_after_round: 1 }]);
    const { auth: other } = await seedOrg("pro");
    const theirs = await withTenant(other.orgId, (tx) => tx`select 1 from americano_presence where stage_id = ${r.stageId}`);
    expect(theirs.length, "another org reads none of it").toBe(0);
  });

  it.skipIf(!HAS_DB)("RB7-O8 a leaver's unstarted court in a started round becomes a no-show: partner and opponents credited, the leaver 0", async () => {
    const r = await truthRig({ players: 8, rounds: 4 });
    await playRoundGeneric(r, 1);
    const leaver = r.persons[0]!;
    const r2 = (await rowsOf(r.stageId)).filter((x) => x.round_no === 2);
    const hers = r2.find((x) => [...x.home, ...x.away].includes(leaver))!;
    const other = r2.find((x) => x.id !== hers.id)!;
    await scoreEvent(r.auth, other.id, { expected_seq: 0, type: "core.start", payload: {} });
    const credits0 = await creditsOf(r);

    const out = await withdrawEntrantCascade(r.auth, r.ids[0]!);
    expect(out).toMatchObject({ policy: "walkover", walkovers: 1, voided: 0 });
    expect((await presenceOf(r.stageId, leaver))[0]?.left_after_round, "round 2 is started: she stayed for it").toBe(2);
    const [row] = await sql<{ status: string; id: string }[]>`select id, status from fixtures where id = ${hers.id}`;
    expect(row?.status, "her court is kept, as a no-show").toBe("forfeited");
    const absences = await sql<{ person_id: string }[]>`select person_id from fixture_absences where fixture_id = ${hers.id}`;
    expect(absences.map((a) => a.person_id)).toEqual([leaver]);
    const credits1 = await creditsOf(r);
    const others = [...hers.home, ...hers.away].filter((p) => p !== leaver);
    expect(others.length).toBe(3);
    for (const p of others) expect(credits1.get(p)! - credits0.get(p)!, `${p}: present at a no-show, credited`).toBe(1);
    expect(credits1.get(leaver)! - credits0.get(leaver)!, "the absentee is not credited").toBe(0);
    expect((await sql`select status from fixtures where id = ${other.id}`)[0]?.status, "the other court plays on").toBe("in_play");
  });

  it.skipIf(!HAS_DB)("RB7-O8 a leaver's in-play court is abandoned: game-out credits all four", async () => {
    const r = await truthRig({ players: 8, rounds: 4 });
    await playRoundGeneric(r, 1);
    const leaver = r.persons[0]!;
    const hers = (await rowsOf(r.stageId)).find((x) => x.round_no === 2 && [...x.home, ...x.away].includes(leaver))!;
    await scoreEvent(r.auth, hers.id, { expected_seq: 0, type: "core.start", payload: {} });
    const credits0 = await creditsOf(r);

    const out = await withdrawEntrantCascade(r.auth, r.ids[0]!);
    expect(out).toMatchObject({ policy: "none", walkovers: 0, voided: 1 });
    expect((await sql`select status from fixtures where id = ${hers.id}`)[0]?.status).toBe("abandoned");
    const abandons = (await eventTypes(hers.id)).filter((e) => e.type === "core.abandon");
    expect(abandons.map((a) => [a.payload.reason, a.payload.expunge ?? null]), "a game-out abandon, never an expunge").toEqual([["withdrew", null]]);
    const credits1 = await creditsOf(r);
    const four = [...hers.home, ...hers.away];
    for (const p of four) expect(credits1.get(p)! - credits0.get(p)!, `${p}: game-out credit`).toBe(1);
  });

  it.skipIf(!HAS_DB)("RB7-O8 RB7-T2 a leaver's time-called court keeps its recorded result: a real Time, through the scoring door", async () => {
    // A timed session: the court is still in play (5-3) when the scorer calls Time, so the result is the Time's own - nothing else decided it.
    const r = await truthRig({ players: 8, rounds: 4, stageConfig: { matchLength: "timed", roundMinutes: 12 } });
    await playRoundGeneric(r, 1);
    const leaver = r.persons[0]!;
    const hers = (await rowsOf(r.stageId)).find((x) => x.round_no === 2 && [...x.home, ...x.away].includes(leaver))!;
    const before = await americanoView(r.auth, r.stageId);
    await scoreEvent(r.auth, hers.id, { expected_seq: 0, type: "core.start", payload: {} });
    await scoreEvent(r.auth, hers.id, { expected_seq: 1, type: "generic.score", payload: { by: hers.home_entrant_id, points: 5 } });
    await scoreEvent(r.auth, hers.id, { expected_seq: 2, type: "generic.score", payload: { by: hers.away_entrant_id, points: 3 } });
    expect((await sql`select status from fixtures where id = ${hers.id}`)[0]?.status, "premise: in play until the Time").toBe("in_play");
    await scoreEvent(r.auth, hers.id, { expected_seq: 3, type: "core.time_called", payload: {} });
    const events0 = await eventTypes(hers.id);
    const [f0] = await sql<{ status: string; outcome: { winner?: string } | null }[]>`select status, outcome from fixtures where id = ${hers.id}`;
    expect([f0?.status, f0?.outcome?.winner], "premise: the Time decided it, the pair ahead won (T2)").toEqual(["decided", hers.home_entrant_id]);

    const out = await withdrawEntrantCascade(r.auth, r.ids[0]!);
    expect(out).toMatchObject({ walkovers: 0, voided: 0 });
    expect(await sql`select status, outcome from fixtures where id = ${hers.id}`).toEqual([f0]);
    expect(await eventTypes(hers.id), "nothing appended to its ledger").toEqual(events0);
    // All four keep the points as recorded at the Time: 5 to the home pair, 3 to the away pair.
    const after = await americanoView(r.auth, r.stageId);
    const points = (v: typeof after, person: string) => v.leaderboard.find((l) => l.person_id === person)!.points;
    let checked = 0;
    for (const [pair, banked] of [[hers.home, 5], [hers.away, 3]] as const) {
      for (const person of pair) {
        expect(points(after, person) - points(before, person), `${person}: banked at the Time`).toBe(banked);
        checked++;
      }
    }
    expect(checked).toBe(4);
  });

  it.skipIf(!HAS_DB)("RB7-A12 a game-out abandoned court is History: the redraw counts its partnerships (only an expunge or a cancel takes them out)", async () => {
    // As E15 below: for a few seeds the two histories draw the same rounds, so a rig that tells them apart is looked for. Every rig's
    // stored draw is asserted whatever its seed.
    let premiseHeld = false;
    let rigs = 0;
    for (let attempt = 0; attempt < 6 && !premiseHeld; attempt++) {
      const r = await truthRig({ players: 8, rounds: 5 });
      const r1 = (await rowsOf(r.stageId)).filter((x) => x.round_no === 1);
      await scoreEvent(r.auth, r1[0]!.id, { expected_seq: 0, type: "core.start", payload: {} });
      await scoreEvent(r.auth, r1[0]!.id, { expected_seq: 1, type: "core.abandon", payload: { reason: "rain" } });
      await playGeneric(r.auth, r1[1]!.id, 24, 18);
      const seed = await seedOfGenerate(r.stageId);
      const ninth = await addLate(r, "Late Nine");
      const after = await rowsOf(r.stageId);
      const court = after.find((x) => x.id === r1[0]!.id)!;
      expect([court.status, court.expunged], "premise: abandoned game-out, not expunged").toEqual(["abandoned", false]);
      const present = [...r.persons, ninth.personId];
      // RB7-B10: the abandoned credit counts as a sit-out for rotation - one for each of its four (O3), none for the rest; the joiner's is the
      // field's fewest, 0 (B9).
      const sitOuts = new Map([...court.home, ...court.away].map((p) => [p, 1] as const));
      expect(sitOuts.size, "premise: four credited").toBe(4);
      const withCourt = engineShape(engineRedraw(after, present, 2, 5, seed, sitOuts));
      expect(withCourt.size, "anti-vacuity: two courts in each of rounds 2-5").toBe(8);
      expect(storedShape(after, 2, 5), "history = both of round 1's courts").toEqual(withCourt);
      const without = engineShape(engineRedraw(after.map((x) => (x.id === court.id ? { ...x, expunged: true } : x)), present, 2, 5, seed, sitOuts));
      const key = (m: Map<string, string[]>) => JSON.stringify([...m].sort(([a], [b]) => a.localeCompare(b)));
      premiseHeld = key(without) !== key(withCourt);
      rigs++;
    }
    expect(premiseHeld, `premise: leaving the abandoned court out would draw something else (${rigs} rigs)`).toBe(true);
  });

  it.skipIf(!HAS_DB)("RB7-E15 a redraw does not treat a cancelled court's partnership as history", async () => {
    // The draw seed comes off the stage's id (a fresh uuid per rig), and for a few seeds the two histories happen to draw the same rounds -
    // the premise below then cannot see the difference (fix round 1: that flaked the test). A seed that tells them apart is looked for, a
    // few rigs at most; every rig's stored draw is still asserted to be the engine's no-history one.
    let premiseHeld = false;
    for (let attempt = 0; attempt < 6 && !premiseHeld; attempt++) {
      const r = await truthRig({ players: 8, rounds: 5 });
      const r1 = (await rowsOf(r.stageId)).filter((x) => x.round_no === 1);
      // No product door cancels one americano court: rigged by SQL (as a cancel_rest cancels one).
      await sql`update fixtures set status = 'cancelled' where id = ${r1[0]!.id}`;
      await playGeneric(r.auth, r1[1]!.id, 24, 18);
      const seed = await seedOfGenerate(r.stageId);
      const ninth = await addLate(r, "Late Nine");
      const after = await rowsOf(r.stageId);
      const present = [...r.persons, ninth.personId];
      // Round 1's cancelled court sat four players out of play: their rotation reads it as nothing (it is not a bye either: they were drawn).
      const withoutCancelled = engineShape(engineRedraw(after, present, 2, 5, seed));
      expect(storedShape(after, 2, 5), "history = round 1's played court only").toEqual(withoutCancelled);
      // Premise: counting the cancelled court as history would draw something else, so the assertion above can see the difference.
      const asHistory = after.map((x) => (x.status === "cancelled" ? { ...x, status: "decided" } : x));
      const key = (m: Map<string, string[]>) => JSON.stringify([...m].sort(([a], [b]) => a.localeCompare(b)));
      premiseHeld = key(engineShape(engineRedraw(asHistory, present, 2, 5, seed))) !== key(withoutCancelled);
    }
    expect(premiseHeld, "premise: for some seed the two histories draw differently").toBe(true);
  }, 240_000);

  it.skipIf(!HAS_DB)("RB7-O9 a redraw leaves no orphan pair entrant", async () => {
    const r = await truthRig({ players: 8, rounds: 6 });
    await playRoundGeneric(r, 1);
    const pairs0 = await sql<{ id: string }[]>`select id from entrants where division_id = ${r.divisionId} and kind = 'pair'`;
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    await addLate(r, "Late Nine");
    const pairs1 = await sql<{ id: string }[]>`select id from entrants where division_id = ${r.divisionId} and kind = 'pair'`;
    const gone = pairs0.filter((p) => !pairs1.some((q) => q.id === p.id));
    expect(gone.length, "premise: the redraws vacated pairs Generate minted").toBeGreaterThan(0);
    const orphans = await sql`
      select e.id from entrants e where e.division_id = ${r.divisionId} and e.kind = 'pair'
         and not exists (select 1 from fixtures f where f.home_entrant_id = e.id or f.away_entrant_id = e.id)`;
    expect(pairs1.length, "pairs remain to check").toBeGreaterThan(0);
    expect(orphans).toEqual([]);
  });

  it.skipIf(!HAS_DB)("RB7-E13 an americano that drops to three present cancels its unplayed rounds and can be completed", async () => {
    const r = await truthRig({ players: 4, rounds: 3, stageConfig: { courtCount: 1 } });
    await playRoundGeneric(r, 1);
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    const after = await rowsOf(r.stageId);
    expect(after.map((x) => [x.round_no, x.status])).toEqual([[1, "decided"], [2, "cancelled"], [3, "cancelled"]]);
    const [ev] = await sql<{ reason: string; ids: unknown }[]>`
      select payload->>'reason' as reason, payload->'fixture_ids' as ids from division_events
       where type = 'fixtures_generated' and payload->>'stage_id' = ${r.stageId} order by seq desc limit 1`;
    expect(ev).toEqual({ reason: "americano_redraw", ids: [] });
    expect((await completeStage(r.auth, r.stageId)).completed, "nothing left open: Complete goes through").toBe(true);
    // A second leave below four finds nothing left to cancel.
    await withdrawEntrantCascade(r.auth, r.ids[1]!);
    expect((await rowsOf(r.stageId)).map((x) => x.status)).toEqual(["decided", "cancelled", "cancelled"]);
  });

  it.skipIf(!HAS_DB)("RB7-O7 a mexicano late joiner sits in turn from the baseline", async () => {
    const r = await truthRig({ mode: "mexicano", players: 5, rounds: 9, stageConfig: { courtCount: 1 } });
    for (let n = 1; n <= 5; n++) {
      if (n > 1) expect((await generateStageFixtures(r.auth, r.stageId)).created, `round ${n} is drawn`).toBe(1);
      await playRoundGeneric(r, n);
    }
    const before = await rowsOf(r.stageId);
    const sat = new Map(r.persons.map((p) => [p, [1, 2, 3, 4, 5].filter((n) => !seatedIn(before, n).has(p)).length]));
    expect(Math.min(...sat.values()), "premise: each of the five has sat once").toBe(1);
    const sixth = await addLate(r, "Late Six");
    expect(sixth.late).toMatchObject({ mode: "mexicano", joined_before_round: 6, sit_out_baseline: 1, redrawn: null });
    expect(JSON.stringify(await rowsOf(r.stageId)), "a mexicano redraws nothing: its next draw reads the field").toBe(JSON.stringify(before));
    const rotation = new Map([...sat, [sixth.personId, 1]]);
    let rounds = 0;
    for (let n = 6; n <= 8; n++) {
      expect((await generateStageFixtures(r.auth, r.stageId)).created).toBe(1);
      const seated = seatedIn(await rowsOf(r.stageId), n);
      for (const p of rotation.keys()) if (!seated.has(p)) rotation.set(p, rotation.get(p)! + 1);
      const values = [...rotation.values()];
      expect(Math.max(...values) - Math.min(...values), `B1 after round ${n}: ${JSON.stringify(values)}`).toBeLessThanOrEqual(1);
      await playRoundGeneric(r, n);
      rounds++;
    }
    expect(rounds).toBe(3);
  });

  it.skipIf(!HAS_DB)("RB7-O5 a re-join returns: the original join stays, the gap is recorded (fix round 1, I5)", async () => {
    const r = await truthRig({ players: 8, rounds: 6 });
    await playRoundGeneric(r, 1);
    const p = r.persons[0]!;
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    expect((await presenceOf(r.stageId, p))[0]).toMatchObject({ joined_before_round: 1, left_after_round: 1 });
    await playRoundGeneric(r, 2);
    const out = await patchEntrant(r.auth, r.ids[0]!, { status: "registered" });
    expect((out as { late_entry?: unknown }).late_entry).toMatchObject({ format: "americano", joined_before_round: 3, redrawn: { from_round: 3, to_round: 6 } });
    const rows = await presenceOf(r.stageId, p);
    // I5 (controller ruling): the join stays 1, she left after round 1, missed round 2, and is back from round 3. Eight on two courts: nobody
    // sits, so the field's fewest sit-outs is 0 and the baseline stays 0.
    expect(rows, "one row: joined 1, left after 1, back from 3").toEqual([{ joined_before_round: 1, sit_out_baseline: 0, left_after_round: 1, returned_before_round: 3 }]);
    const after = await rowsOf(r.stageId);
    expect(seatedIn(after, 2).has(p), "round 2 was played without her").toBe(false);
    expect([3, 4, 5, 6].some((n) => seatedIn(after, n).has(p)), "seated again from round 3").toBe(true);
  });

  it.skipIf(!HAS_DB)("RB7-A8 a redraw reads the seed Generate recorded", async () => {
    const r = await truthRig({ players: 8, rounds: 5 });
    await playRoundGeneric(r, 1);
    // Another seed written over the one Generate recorded: the redraw must draw with THAT one, not one of its own.
    const seed = ((await seedOfGenerate(r.stageId)) + 7919) % 2 ** 32;
    await sql`update division_events set payload = jsonb_set(payload, '{draw_seed}', ${sql.json(seed)})
               where type = 'fixtures_generated' and payload->>'stage_id' = ${r.stageId}`;
    const ninth = await addLate(r, "Late Nine");
    const after = await rowsOf(r.stageId);
    const [ev] = await sql<{ seed: string }[]>`
      select (payload->>'draw_seed')::bigint as seed from division_events
       where type = 'fixtures_generated' and payload->>'reason' = 'americano_redraw' and payload->>'stage_id' = ${r.stageId}`;
    expect(Number(ev?.seed), "the redraw records the same seed").toBe(seed);
    expect(storedShape(after, 2, 5)).toEqual(engineShape(engineRedraw(after, [...r.persons, ninth.personId], 2, 5, seed)));
  });

  it.skipIf(!HAS_DB)("RB7-O10 a withdrawn player is never re-seated by a later redraw", async () => {
    const r = await truthRig({ players: 8, rounds: 6 });
    await playRoundGeneric(r, 1);
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    await playRoundGeneric(r, 2);
    await addLate(r, "Late Nine");
    await addLate(r, "Late Ten");
    const after = await rowsOf(r.stageId);
    let rounds = 0;
    for (let n = 2; n <= 6; n++) {
      expect(seatedIn(after, n).has(r.persons[0]!), `round ${n}`).toBe(false);
      rounds++;
    }
    expect(rounds).toBe(5);
  });

  it.skipIf(!HAS_DB)("RB7-E14 a 33rd player cannot join a started session", async () => {
    // Both modes: an americano's redraw would meet the engine's own cap too, a mexicano draws nothing at the add - the add's own refusal
    // is the only one that stops the 33rd entering a mexicano.
    let checked = 0;
    for (const mode of ["americano", "mexicano"] as const) {
      const r = await truthRig({ mode, players: 32, rounds: 2, stageConfig: { courtCount: 8 } });
      const before = await rowsOf(r.stageId);
      const err = await addLate(r, "Late 33").then(
        () => null,
        (e: unknown) => e,
      );
      expect(err, mode).toBeInstanceOf(HttpError);
      expect([(err as HttpError).status, (err as HttpError).code, (err as HttpError).extra], mode).toEqual([422, AMERICANO_FIELD_CAP, { players: 33, max: 32 }]);
      const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from entrants where division_id = ${r.divisionId} and kind = 'individual'`;
      expect(n, `${mode}: the add rolled back`).toBe(32);
      expect(await rowsOf(r.stageId), mode).toEqual(before);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it.skipIf(!HAS_DB)("RB7-O9 a Generate over a redrawn americano draws nothing (no court lands in a played round)", async () => {
    // Seven on two courts: one court a round. An 8th after round 1 makes the redraw add court 2 to rounds 2-4 - so a fresh draw of the
    // eight would hold a round-1 court 2 that is not stored, and a Generate that drew it would seat a played round twice.
    const r = await truthRig({ players: 7, rounds: 4 });
    expect(await playRoundGeneric(r, 1), "premise: round 1 holds one court").toBe(1);
    await addLate(r, "Late Eight");
    const before = await rowsOf(r.stageId);
    expect(before.map((x) => x.ext_key).filter((k) => k.endsWith("-c2")), "premise: the redraw added court 2 from round 2 on").toEqual(["am-r2-c2", "am-r3-c2", "am-r4-c2"]);
    expect((await generateStageFixtures(r.auth, r.stageId)).created).toBe(0);
    expect(await rowsOf(r.stageId)).toEqual(before);
  });

  it.skipIf(!HAS_DB)("V578 refuses a presence row that leaves before the round before joining (the CHECK, not only the reader)", async () => {
    const r = await truthRig({ players: 4, rounds: 2, stageConfig: { courtCount: 1 } });
    const person = r.persons[0]!;
    // The floor (left = joined - 1) is admitted ...
    await sql`update americano_presence set joined_before_round = 3, left_after_round = 2 where stage_id = ${r.stageId} and person_id = ${person}`;
    // ... one below it is refused by the table itself.
    const err = await sql`update americano_presence set left_after_round = 1 where stage_id = ${r.stageId} and person_id = ${person}`.then(
      () => null,
      (e: unknown) => e as { code?: string; constraint_name?: string },
    );
    expect([err?.code, err?.constraint_name]).toEqual(["23514", "americano_presence_leave_after_join"]);
    const err2 = await sql`
      insert into americano_presence (stage_id, person_id, org_id, joined_before_round, sit_out_baseline, left_after_round)
      select ${r.stageId}, ${r.persons[1]!}, org_id, 5, 0, 2 from stages where id = ${r.stageId}
      on conflict (stage_id, person_id) do update set joined_before_round = 5, left_after_round = 2`.then(
      () => null,
      (e: unknown) => e as { code?: string; constraint_name?: string },
    );
    expect([err2?.code, err2?.constraint_name]).toEqual(["23514", "americano_presence_leave_after_join"]);
    // Defect fix (ruling "candidate defect"): the writer never asks the table for a row below its floor. A leave before the round before
    // joining is NEVER-IN-FIELD, recorded at the floor (joined - 1); only input no door builds - a round that is no whole number from 0 -
    // is refused, by name (500 INTERNAL, reason americano_leave_round_invalid: an app defect), before anything is written.
    let refusedInputs = 0;
    for (const [left, joined] of [[-1, 1], [1.5, 1], [2, 0]] as const) {
      const err3 = await withTenant(r.auth.orgId, (tx) => writeLeave(tx, r.stageId, r.persons[2]!, left, joined)).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err3, `leave ${left} / join ${joined}: refused by name`).toBeInstanceOf(HttpError);
      expect([(err3 as HttpError).status, (err3 as HttpError).code, (err3 as HttpError).extra?.reason]).toEqual([500, "INTERNAL", "americano_leave_round_invalid"]);
      refusedInputs++;
    }
    expect(refusedInputs).toBe(3);
    expect((await presenceOf(r.stageId, r.persons[2]!))[0]?.left_after_round, "nothing written").toBeNull();
    // A stored join after the leave: recorded at the floor, never refused (person 0's row joins before round 3 - left after 2).
    await sql`update americano_presence set joined_before_round = 3, left_after_round = null where stage_id = ${r.stageId} and person_id = ${person}`;
    expect(await withTenant(r.auth.orgId, (tx) => writeLeave(tx, r.stageId, person, 0, 1)), "never in the field: left after the round before joining").toBe(2);
    expect((await presenceOf(r.stageId, person))[0]).toMatchObject({ joined_before_round: 3, left_after_round: 2 });
  });
});

// Task 8 fix round 1 (task-8-review.md I1-I5, controller rulings in progress.md). Expected values: the refusal is the table row's (code,
// status, sentence); which rounds stand and what a round seats is the rulebook's (O1, O8, O9, O10, B7, B9, E13) or the engine's declared
// court count (min(courts, floor(present / 4))); byes are counted here from the stored rounds by B7, never read back from the code.
async function refused(p: Promise<unknown>): Promise<HttpError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "refused").toBeInstanceOf(HttpError);
  return err as HttpError;
}

async function lastDivisionEvent(divisionId: string) {
  const [row] = await sql<{ type: string; payload: Record<string, unknown> }[]>`
    select type, payload from division_events where division_id = ${divisionId} order by seq desc limit 1`;
  return row;
}

const NOT_UNDOABLE = ROUND_ROBIN_REFUSALS.AMERICANO_REDRAW_NOT_UNDOABLE;

/** No person is seated twice in one round (the guard `americanoStandings` refuses the whole table on). Answers the rounds checked. */
function noDoubleSeat(rows: Row[]): number {
  const rounds = [...new Set(rows.map((x) => x.round_no))];
  for (const n of rounds) {
    const seated = rows.filter((x) => x.round_no === n && x.status !== "cancelled").flatMap((x) => [...x.home, ...x.away]);
    expect(new Set(seated).size, `round ${n}: ${seated.join(",")}`).toBe(seated.length);
  }
  return rounds.length;
}

async function personOfEntrant(entrantId: string): Promise<string> {
  const [m] = await sql<{ person_id: string }[]>`select person_id from entrant_members where entrant_id = ${entrantId}`;
  if (!m) throw new Error(`premise: entrant ${entrantId} has a member`);
  return m.person_id;
}

/** Each of `persons`' sit-outs over rounds 1..n (in the field and seated on no court), from the stored rows. */
function satOuts(rows: Row[], persons: readonly string[], n: number): Map<string, number> {
  return new Map(persons.map((p) => [p, Array.from({ length: n }, (_, i) => i + 1).filter((k) => !seatedIn(rows, k).has(p)).length]));
}

describe("W7a-B T8 fix round 1: undo barrier, mexicano open round, every door, a return keeps earned byes", () => {
  it.skipIf(!HAS_DB)("I1 Undo after a late add that redrew is refused by name, nothing moves, and the table still reads", async () => {
    const r = await truthRig({ players: 8, rounds: 5 });
    await playRoundGeneric(r, 1);
    await addLate(r, "Late Nine");
    expect(await lastDivisionEvent(r.divisionId), "the barrier is the redraw's last ledger row").toMatchObject({
      type: "americano_redraw",
      payload: { stage_id: r.stageId, kind: "patch", from_round: 2 },
    });
    const before = await rowsOf(r.stageId);
    const err = await refused(undoDivision(r.auth, r.divisionId));
    expect([err.status, err.code, err.message]).toEqual([NOT_UNDOABLE.status, "AMERICANO_REDRAW_NOT_UNDOABLE", NOT_UNDOABLE.en]);
    expect(await rowsOf(r.stageId), "the refused Undo moved nothing").toEqual(before);
    expect(noDoubleSeat(before)).toBe(5);
    expect((await americanoView(r.auth, r.stageId)).leaderboard.length, "the table reads: nine players").toBe(9);
  });

  it.skipIf(!HAS_DB)("I1 Undo after a leave that redrew, and after the Reinstate that redrew again, is refused by name", async () => {
    const r = await truthRig({ players: 9, rounds: 5 });
    await playRoundGeneric(r, 1);
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    const afterLeave = await rowsOf(r.stageId);
    expect((await refused(undoDivision(r.auth, r.divisionId))).code, "after the leave").toBe("AMERICANO_REDRAW_NOT_UNDOABLE");
    expect(await rowsOf(r.stageId)).toEqual(afterLeave);
    await patchEntrant(r.auth, r.ids[0]!, { status: "registered" });
    const afterReturn = await rowsOf(r.stageId);
    expect([2, 3, 4, 5].some((n) => seatedIn(afterReturn, n).has(r.persons[0]!)), "premise: the Reinstate redrew her back in").toBe(true);
    expect((await refused(undoDivision(r.auth, r.divisionId))).code, "after the Reinstate").toBe("AMERICANO_REDRAW_NOT_UNDOABLE");
    expect(await rowsOf(r.stageId)).toEqual(afterReturn);
    expect(noDoubleSeat(afterReturn)).toBe(5);
  });

  it.skipIf(!HAS_DB)("I2 RB7-O1 a mexicano leaver's open round is drawn again without her: nothing expunged, the three others play or sit", async () => {
    const r = await truthRig({ mode: "mexicano", players: 8, rounds: 9 });
    await playRoundGeneric(r, 1);
    expect((await generateStageFixtures(r.auth, r.stageId)).created, "premise: round 2 drawn, two courts").toBe(2);
    const before = await rowsOf(r.stageId);
    const leaver = r.persons[0]!;
    const court = before.find((x) => x.round_no === 2 && [...x.home, ...x.away].includes(leaver))!;
    const three = [...court.home, ...court.away].filter((p) => p !== leaver);
    expect(three.length, "premise: her court seats three others").toBe(3);
    const out = await withdrawEntrantCascade(r.auth, r.ids[0]!);
    const after = await rowsOf(r.stageId);
    const r2 = after.filter((x) => x.round_no === 2);
    expect(seatedIn(after, 2).has(leaver), "O9: she is in no row of the open round").toBe(false);
    expect(r2.length, "seven present on two courts: the engine seats min(2, floor(7/4)) courts").toBe(Math.min(2, Math.floor(7 / 4)));
    expect(r2.every((x) => x.status === "scheduled")).toBe(true);
    for (const x of r2) expect(await eventTypes(x.id), "no expunge: no score event at all").toEqual([]);
    expect([out.voided, out.policy], "the cascade expunged nothing").toEqual([0, "none"]);
    expect(after.filter((x) => x.round_no === 1), "round 1 untouched").toEqual(before.filter((x) => x.round_no === 1));
    expect((await presenceOf(r.stageId, leaver))[0]?.left_after_round, "she left after round 1").toBe(1);
    expect(await lastDivisionEvent(r.divisionId)).toMatchObject({ type: "americano_redraw", payload: { stage_id: r.stageId, kind: "redrawn", from_round: 2 } });
    expect((await refused(undoDivision(r.auth, r.divisionId))).code).toBe("AMERICANO_REDRAW_NOT_UNDOABLE");
    // O1: the three present players of her court are not left with nothing - each plays round 2 or sits it as a bye.
    await playRoundGeneric(r, 2);
    const played = await rowsOf(r.stageId);
    const byes = new Map((await americanoView(r.auth, r.stageId)).leaderboard.map((l) => [l.person_id, l.byes]));
    let checked = 0;
    for (const p of three) {
      expect(seatedIn(played, 2).has(p) || byes.get(p) === 1, `${p}: seated in round 2, or its bye`).toBe(true);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it.skipIf(!HAS_DB)("I3 RB7-O9/O10 a mexicano withdrawal before Start leaves her in no row of round 1, and locks nothing", async () => {
    const r = await truthRig({ mode: "mexicano", players: 8, rounds: 9, start: false });
    const leaver = r.persons[0]!;
    expect(seatedIn(await rowsOf(r.stageId), 1).has(leaver), "premise: round 1 seats her").toBe(true);
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    const after = await rowsOf(r.stageId);
    expect(seatedIn(after, 1).has(leaver), "she is in no row").toBe(false);
    expect(after.length, "seven present: one court").toBe(Math.min(2, Math.floor(7 / 4)));
    for (const x of after) expect(await eventTypes(x.id), "no score event: the format stays open (T6b)").toEqual([]);
    expect((await presenceOf(r.stageId, leaver))[0]).toMatchObject({ joined_before_round: 1, left_after_round: 0 });
  });

  it.skipIf(!HAS_DB)("I3 E13 a mexicano open round left with three present is cancelled, not redrawn", async () => {
    const r = await truthRig({ mode: "mexicano", players: 4, rounds: 9, stageConfig: { courtCount: 1 } });
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    const after = await rowsOf(r.stageId);
    expect(after.map((x) => [x.round_no, x.status]), "round 1's one court is cancelled").toEqual([[1, "cancelled"]]);
  });

  for (const mode of ["americano", "mexicano"] as const) {
    it.skipIf(!HAS_DB)(`I4 RB7-O5/B9 a registration confirm seats a late ${mode} player from the field's fewest sit-outs`, async () => {
      const r = await truthRig({ mode, players: 5, rounds: 8, stageConfig: { courtCount: 1 } });
      for (let n = 1; n <= 5; n++) {
        if (n > 1 && mode === "mexicano") expect((await generateStageFixtures(r.auth, r.stageId)).created).toBe(1);
        await playRoundGeneric(r, n);
      }
      const sat = satOuts(await rowsOf(r.stageId), r.persons, 5);
      const fewest = Math.min(...sat.values());
      expect(fewest, "premise: each of the five has sat once").toBe(1);
      const { registration } = await seedRegistration(r.competitionId, r.divisionId, { fee_cents: 0, currency: "eur", payment_method: "offline" }, {
        displayName: "Reg Six",
        players: [{ name: "Reg Six" }],
      });
      const confirmed = await confirmRegistration(r.auth, registration.id);
      expect(confirmed.status, "never refused").toBe("confirmed");
      const person = await personOfEntrant(confirmed.entrant_id!);
      expect((await presenceOf(r.stageId, person))[0], "B9: in from round 6, at the field's fewest").toMatchObject({ joined_before_round: 6, sit_out_baseline: fewest });
      await joinerRotates(r, mode, person, sat, 6, 8);
    });

    it.skipIf(!HAS_DB)(`I4 RB7-O5/B9/E14 an import commit seats a late ${mode} player from the field's fewest sit-outs`, async () => {
      const r = await truthRig({ mode, players: 5, rounds: 8, stageConfig: { courtCount: 1 } });
      for (let n = 1; n <= 5; n++) {
        if (n > 1 && mode === "mexicano") expect((await generateStageFixtures(r.auth, r.stageId)).created).toBe(1);
        await playRoundGeneric(r, n);
      }
      const sat = satOuts(await rowsOf(r.stageId), r.persons, 5);
      const fewest = Math.min(...sat.values());
      expect(fewest, "premise: each of the five has sat once").toBe(1);
      const [{ slug }] = await sql<{ slug: string }[]>`select slug from divisions where id = ${r.divisionId}`;
      const file = {
        filename: "import.csv",
        contentType: "text/csv",
        buffer: Buffer.from(["Club,Team,Player,DOB,Number,Position,Captain,Division", `Imp SC,Imp Six,Imp Six,1990-01-01,6,,,${slug}`].join("\r\n"), "utf8"),
      };
      const preview = await createImport(r.auth, file as never);
      expect(preview.plan.issues, "premise: the file plans clean").toEqual([]);
      await commitImport(r.auth, preview.importId, null);
      const [e] = await sql<{ id: string }[]>`select id from entrants where division_id = ${r.divisionId} and display_name = 'Imp Six'`;
      const person = await personOfEntrant(e!.id);
      expect((await presenceOf(r.stageId, person))[0], "B9: in from round 6, at the field's fewest").toMatchObject({ joined_before_round: 6, sit_out_baseline: fewest });
      await joinerRotates(r, mode, person, sat, 6, 8);
    });
  }

  it.skipIf(!HAS_DB)("I5 RB7-B7 a reinstated leaver keeps the bye she sat before leaving; the gap is missed; her credit does not move", async () => {
    // Five on one court: one sits each round. The round-1 sitter leaves after round 2, misses round 3, and is back from round 4.
    const r = await truthRig({ players: 5, rounds: 6, stageConfig: { courtCount: 1 } });
    await playRoundGeneric(r, 1);
    const rows1 = await rowsOf(r.stageId);
    const idx = r.persons.findIndex((p) => !seatedIn(rows1, 1).has(p));
    expect(idx, "premise: one of the five sat round 1").toBeGreaterThanOrEqual(0);
    const her = r.persons[idx]!;
    await playRoundGeneric(r, 2);
    await withdrawEntrantCascade(r.auth, r.ids[idx]!);
    await playRoundGeneric(r, 3);
    const rowOf = async () => (await americanoView(r.auth, r.stageId)).leaderboard.find((l) => l.person_id === her)!;
    const before = await rowOf();
    await patchEntrant(r.auth, r.ids[idx]!, { status: "registered" });
    expect((await presenceOf(r.stageId, her))[0], "joined 1 kept, left after 2, back from 4").toMatchObject({
      joined_before_round: 1,
      left_after_round: 2,
      returned_before_round: 4,
    });
    const after = await rowOf();
    const rows3 = await rowsOf(r.stageId);
    // B7: rounds 1 and 2 were hers (the bye she sat stands), round 3 she missed.
    const expectedByes = [1, 2].filter((n) => !seatedIn(rows3, n).has(her)).length;
    expect(expectedByes, "premise: she sat round 1").toBeGreaterThanOrEqual(1);
    expect(after.byes, "the earned bye stands").toBe(expectedByes);
    expect([after.byes, after.creditTenths, after.pointsTenths], "the Reinstate moves neither her byes nor her credit").toEqual([before.byes, before.creditTenths, before.pointsTenths]);
    expect(after.creditTenths, "average credit: her bye pays her average").toBeGreaterThan(0);
    // Round 4 is hers again: sat or played, it counts; round 3 never does.
    await playRoundGeneric(r, 4);
    const rows4 = await rowsOf(r.stageId);
    expect((await rowOf()).byes, "byes over rounds 1, 2 and 4 - never the gap").toBe([1, 2, 4].filter((n) => !seatedIn(rows4, n).has(her)).length);
  });

  it.skipIf(!HAS_DB)("I5 RB7-B9 a returning leaver is topped up to the field's fewest sit-outs, never paid her earned ones twice", async () => {
    // Five on one court for rounds 1-5: each sits once. She leaves after round 5; round 6 seats the four left (nobody sits); she is back
    // from round 7. B9: her rotation reaches the field's fewest (1) - and her own earned sit-out already is 1, so the baseline adds 0.
    const r = await truthRig({ players: 5, rounds: 8, stageConfig: { courtCount: 1 } });
    for (let n = 1; n <= 5; n++) await playRoundGeneric(r, n);
    const her = r.persons[0]!;
    const sat5 = satOuts(await rowsOf(r.stageId), r.persons, 5);
    expect([...sat5.values()], "premise: each of the five sat once").toEqual([1, 1, 1, 1, 1]);
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    await playRoundGeneric(r, 6);
    const others = r.persons.filter((p) => p !== her);
    const sat6 = satOuts(await rowsOf(r.stageId), others, 6);
    expect([...sat6.values()], "premise: round 6 seated the four left").toEqual([1, 1, 1, 1]);
    await patchEntrant(r.auth, r.ids[0]!, { status: "registered" });
    const fewest = Math.min(...sat6.values());
    const own = sat5.get(her)!;
    expect((await presenceOf(r.stageId, her))[0], "baseline = max(own, fewest) - own").toEqual({
      joined_before_round: 1,
      sit_out_baseline: Math.max(own, fewest) - own,
      left_after_round: 5,
      returned_before_round: 7,
    });
    await joinerRotates(r, "americano", her, sat6, 7, 8);
  });

  it.skipIf(!HAS_DB)("I5 a returned leaver leaving again: before a round of the return is played the return is undone exactly", async () => {
    const r = await truthRig({ players: 8, rounds: 6 });
    const her = r.persons[0]!;
    await playRoundGeneric(r, 1);
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    await playRoundGeneric(r, 2);
    await patchEntrant(r.auth, r.ids[0]!, { status: "registered" });
    expect((await presenceOf(r.stageId, her))[0], "premise: back from round 3").toMatchObject({ left_after_round: 1, returned_before_round: 3 });
    // Gone again before round 3 starts: the first leave stands exactly, as if she never came back.
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    expect((await presenceOf(r.stageId, her))[0]).toEqual({ joined_before_round: 1, sit_out_baseline: 0, left_after_round: 1, returned_before_round: null });
    const rows = await rowsOf(r.stageId);
    let checked = 0;
    for (const n of [2, 3, 4, 5, 6]) {
      expect(seatedIn(rows, n).has(her), `round ${n}`).toBe(false);
      checked++;
    }
    expect(checked).toBe(5);
    expect(noDoubleSeat(rows)).toBe(6);
  });

  it.skipIf(!HAS_DB)("I5 V578 refuses a return with no leave, or not after it (the CHECK, not only the reader)", async () => {
    const r = await truthRig({ players: 4, rounds: 2, stageConfig: { courtCount: 1 } });
    const attempt = (q: Promise<unknown>) =>
      q.then(
        () => null,
        (e: unknown) => e as { code?: string; constraint_name?: string },
      );
    const noLeave = await attempt(sql`update americano_presence set returned_before_round = 2 where stage_id = ${r.stageId} and person_id = ${r.persons[0]!}`);
    expect([noLeave?.code, noLeave?.constraint_name]).toEqual(["23514", "americano_presence_return_after_leave"]);
    const notAfter = await attempt(sql`update americano_presence set left_after_round = 2, returned_before_round = 2 where stage_id = ${r.stageId} and person_id = ${r.persons[1]!}`);
    expect([notAfter?.code, notAfter?.constraint_name]).toEqual(["23514", "americano_presence_return_after_leave"]);
    // The floor (back before the very next round) is admitted.
    await sql`update americano_presence set left_after_round = 1, returned_before_round = 2 where stage_id = ${r.stageId} and person_id = ${r.persons[2]!}`;
    expect((await presenceOf(r.stageId, r.persons[2]!))[0]).toMatchObject({ left_after_round: 1, returned_before_round: 2 });
  });
});

/** B1/B9 for a late joiner over rounds from..to: drawn (a mexicano) and played round by round, every present player's rotation - the
 *  five's sit-outs so far, the joiner's from the baseline (the field's fewest) - stays within one after every round, and the joiner plays. */
async function joinerRotates(r: TruthRig, mode: "americano" | "mexicano", joiner: string, sat: Map<string, number>, from: number, to: number): Promise<void> {
  const rotation = new Map([...sat, [joiner, Math.min(...sat.values())]]);
  let rounds = 0;
  let joinerPlayed = 0;
  for (let n = from; n <= to; n++) {
    if (mode === "mexicano") expect((await generateStageFixtures(r.auth, r.stageId)).created, `round ${n} drawn`).toBe(1);
    const seated = seatedIn(await rowsOf(r.stageId), n);
    expect(seated.size, `round ${n} seats four`).toBe(4);
    if (seated.has(joiner)) joinerPlayed++;
    for (const p of rotation.keys()) if (!seated.has(p)) rotation.set(p, rotation.get(p)! + 1);
    const values = [...rotation.values()];
    expect(Math.max(...values) - Math.min(...values), `B1 after round ${n}: ${JSON.stringify(values)}`).toBeLessThanOrEqual(1);
    await playRoundGeneric(r, n);
    rounds++;
  }
  expect(rounds).toBe(to - from + 1);
  expect(joinerPlayed, "the joiner plays, never sits until caught up").toBeGreaterThan(0);
}

// B4 batch-fix (B4 I-1; RB7-B7, F13, RB7-O8): a RECORDED leave is authoritative - a bye the leaver sat while in the field stands, with its
// credit, even when it came after her last seat. PR A's derived bound ("last seat + 1") cut exactly that bye.
describe("W7a-B B4 batch-fix: a recorded leave keeps the byes sat while present", () => {
  /** B5 (rulebook): credit = sit-outs × own average (counted points ÷ counted games), half-up to one decimal - in whole tenths, integers only. */
  const creditTenthsOf = (byes: number, points: number, games: number) => (games === 0 ? 0 : Math.floor((byes * points * 20 + games) / (2 * games)));

  it.skipIf(!HAS_DB)("B4 I-1 RB7-O8 americano, odd field: she sits round 4, withdraws once it has started - that bye and its credit stand", async () => {
    // Five on one court: one sits each round, each once in five. She is round 4's sitter; round 4 starts; she withdraws (left after round 4).
    const r = await truthRig({ players: 5, rounds: 5, stageConfig: { courtCount: 1, byeCredit: "average" } });
    for (let n = 1; n <= 3; n++) await playRoundGeneric(r, n);
    const rows3 = await rowsOf(r.stageId);
    const idx = r.persons.findIndex((p) => !seatedIn(rows3, 4).has(p));
    expect(idx, "premise: one of the five sits round 4").toBeGreaterThanOrEqual(0);
    const her = r.persons[idx]!;
    const court4 = (await fixturesOf(r.stageId)).find((f) => f.round_no === 4)!;
    await scoreEvent(r.auth, court4.id, { expected_seq: 0, type: "core.start", payload: {} });
    await withdrawEntrantCascade(r.auth, r.ids[idx]!);
    expect((await presenceOf(r.stageId, her))[0]?.left_after_round, "premise: left after round 4 (round 4 had started)").toBe(4);
    await scoreEvent(r.auth, court4.id, { expected_seq: 1, type: "generic.result", payload: { p1Score: 24, p2Score: 18 } });
    await playRoundGeneric(r, 5);
    const rows = await rowsOf(r.stageId);
    const lastSeat = Math.max(...[1, 2, 3, 4, 5].filter((n) => seatedIn(rows, n).has(her)));
    expect(lastSeat, "premise: her last seat is before the round she sat").toBeLessThan(4);
    // Rounds 1-4 were hers (presence); round 5 is after the leave.
    const expectedByes = [1, 2, 3, 4].filter((n) => !seatedIn(rows, n).has(her)).length;
    expect(expectedByes, "premise: round 4's bye is among them").toBe(1);
    const row = (await americanoView(r.auth, r.stageId)).leaderboard.find((l) => l.person_id === her)!;
    expect(row.byes, "the bye sat while present stands").toBe(expectedByes);
    expect(row.creditTenths, "B5: byes × her average, half-up").toBe(creditTenthsOf(expectedByes, row.points, row.games));
    expect(row.creditTenths, "premise: her average is not zero").toBeGreaterThan(0);
  });

  it.skipIf(!HAS_DB)("B4 I-1 RB7-O8 mexicano, odd field: she sits round 2, withdraws with round 3 drawn - round 2's bye stands", async () => {
    const r = await truthRig({ mode: "mexicano", players: 5, rounds: 4, stageConfig: { courtCount: 1, byeCredit: "average" } });
    await playRoundGeneric(r, 1);
    await generateStageFixtures(r.auth, r.stageId);
    await playRoundGeneric(r, 2);
    const rows2 = await rowsOf(r.stageId);
    const idx = r.persons.findIndex((p) => !seatedIn(rows2, 2).has(p));
    expect(idx, "premise: one of the five sat round 2").toBeGreaterThanOrEqual(0);
    const her = r.persons[idx]!;
    expect(seatedIn(rows2, 1).has(her), "premise: she played round 1 (her last seat), then sat round 2").toBe(true);
    await generateStageFixtures(r.auth, r.stageId);
    await withdrawEntrantCascade(r.auth, r.ids[idx]!);
    expect((await presenceOf(r.stageId, her))[0]?.left_after_round, "premise: left after round 2 (round 3 open, redrawn without her)").toBe(2);
    await playRoundGeneric(r, 3);
    const rows = await rowsOf(r.stageId);
    expect(seatedIn(rows, 3).has(her), "premise: round 3 was drawn again without her").toBe(false);
    const expectedByes = [1, 2].filter((n) => !seatedIn(rows, n).has(her)).length;
    const row = (await americanoView(r.auth, r.stageId)).leaderboard.find((l) => l.person_id === her)!;
    expect(row.byes, "the bye sat while present stands").toBe(expectedByes);
    expect(row.creditTenths, "B5: byes × her average, half-up").toBe(creditTenthsOf(expectedByes, row.points, row.games));
    expect(row.creditTenths, "premise: her average is not zero").toBeGreaterThan(0);
  });
});

// W7a app PR B Task 10 (R24 pick 6 "A"; Task 8 m3): the Entrants tab says which rounds an add redraws BEFORE it is saved. Its read
// (`readAmericanoLateJoin`) is the writer's own rule, so the notice and the add's own answer (`late_entry.redrawn`) name the same rounds -
// and when every round has started the notice says none are left, as the writer admits the player with `redrawn: null`.
describe("W7a-B T10 the late-join notice names what the add redraws", () => {
  it.skipIf(!HAS_DB)("RB7-O6 the notice's rounds are the add's redrawn rounds (round 1 started: rounds 2–5)", async () => {
    const r = await truthRig({ players: 8, rounds: 5 });
    const [first] = await fixturesOf(r.stageId);
    await scoreEvent(r.auth, first!.id, { expected_seq: 0, type: "core.start", payload: {} });
    const plan = await planOf(r);
    expect(plan, "rounds 2–5 will be redrawn, round 1 stays").toEqual({ firstRound: 2, lastRound: 5 });
    const { late, personId } = await addLate(r, "Ivy Moreno");
    expect((late as { redrawn: unknown }).redrawn, "the add redraws exactly the rounds the notice named").toEqual({ from_round: plan!.firstRound, to_round: plan!.lastRound });
    // Fix round 1, I-2 (the positive control): a join into a round of the night IS a field change - "joined round 2".
    const view = await americanoView(r.auth, r.stageId);
    expect(view.field_changes.filter((c) => c.person_id === personId).map((c) => c.joined_before_round), "her field change names round 2").toEqual([2]);
  });

  it.skipIf(!HAS_DB)("Task 8 m3: every round started - the notice has no rounds left to redraw, and the add redraws none", async () => {
    const r = await truthRig({ players: 8, rounds: 2 });
    const fx = await fixturesOf(r.stageId);
    for (const round of [1, 2]) {
      const f = fx.find((x) => x.round_no === round)!;
      await scoreEvent(r.auth, f.id, { expected_seq: 0, type: "core.start", payload: {} });
    }
    const plan = await planOf(r);
    expect(plan, "past the last round: nothing to redraw").toEqual({ firstRound: 3, lastRound: 2 });
    const { late, personId } = await addLate(r, "Ivy Moreno");
    expect((late as { redrawn: unknown }).redrawn).toBeNull();
    // Fix round 1, I-2: the writer's answer is unchanged (she joins before round 3, which is no round of this night: nothing redrawn), and
    // her presence row keeps that so the table credits her no bye. The table reads her as in the field with no game and no bye - and the
    // view names no field change for her, so no "joined round 3" chip on a 2-round night.
    expect((late as { joined_before_round: number }).joined_before_round, "the writer's answer (T8 m3)").toBe(3);
    expect((await presenceOf(r.stageId, personId)).map((p) => p.joined_before_round), "her presence row").toEqual([3]);
    const view = await americanoView(r.auth, r.stageId);
    const row = view.leaderboard.find((l) => l.person_id === personId);
    expect(row, "table.persons holds her: she is in the field").toBeDefined();
    expect([row!.games, row!.byes, row!.points], "no game, no bye, no points - no round read for her").toEqual([0, 0, 0]);
    expect(view.planned_rounds, "premise: a night of 2 rounds").toBe(2);
    expect(view.field_changes.filter((c) => c.person_id === personId), "no field change: round 3 is no round of the night").toEqual([]);
  });

  // Fix round 2 (m5, ruling "Task 10 m5"): once the night has started, an add the session cannot seat (no person: a name alone) is refused
  // by name - nothing written - instead of a player who sits out every round unsaid. Before Start the add stands as it always did.
  it.skipIf(!HAS_DB)("m5: a name-only add after Start is 422 AMERICANO_LATE_ENTRY_NEEDS_PERSON and writes no entrant; before Start it is unchanged", async () => {
    const nameOnly = (r: TruthRig, name: string) =>
      createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: name, members: [] }] as never);
    const countNamed = async (r: TruthRig, name: string) =>
      (await sql<{ n: number }[]>`select count(*)::int as n from entrants where division_id = ${r.divisionId} and display_name = ${name}`)[0]!.n;
    let checked = 0;
    for (const mode of ["americano", "mexicano"] as const) {
      const started = await truthRig({ mode, players: 8, rounds: 5 });
      const before = (await rowsOf(started.stageId)).length;
      const e = await nameOnly(started, "Walk-in Wes").then(() => null, (err: unknown) => err as HttpError);
      expect([e?.status, e?.code], `${mode}: refused by name`).toEqual([422, "AMERICANO_LATE_ENTRY_NEEDS_PERSON"]);
      expect(await countNamed(started, "Walk-in Wes"), `${mode}: no entrant written`).toBe(0);
      expect((await rowsOf(started.stageId)).length, `${mode}: no round redrawn`).toBe(before);
      // Positive control: the same night seats a person-backed add.
      const { late } = await addLate(started, "Ivy Moreno");
      expect((late as { format?: string } | undefined)?.format, `${mode}: a person is seated`).toBe("americano");
      checked++;
    }
    // Before Start (drawn, not started): unchanged - the name-only add is written, seated nowhere, no late answer.
    const drawn = await truthRig({ players: 8, rounds: 5, start: false });
    const [row] = await nameOnly(drawn, "Walk-in Wes");
    expect(row, "before Start: the entrant is written").toBeDefined();
    expect((row as { late_entry?: unknown }).late_entry ?? null, "before Start: no late answer").toBeNull();
    expect(await countNamed(drawn, "Walk-in Wes")).toBe(1);
    expect(checked).toBe(2);
  });

  // T15 F10 (review m-13): a drawn mexicano redraws nothing, so it has no plan, but its form still owes the "pick one person" hint: an add it
  // cannot seat is refused after Start there too (the m5 case above). differential: today null, so the form said nothing.
  it.skipIf(!HAS_DB)("a drawn mexicano has no redraw plan but is named; a division with no drawn session has neither", async () => {
    const mex = await truthRig({ mode: "mexicano", players: 8, rounds: 5 });
    expect(await readAmericanoLateJoin(mex.auth, mex.divisionId)).toBe("mexicano");
    const undrawn = await truthRig({ players: 8, rounds: 5, generate: false, start: false });
    expect(await readAmericanoLateJoin(undrawn.auth, undrawn.divisionId)).toBeNull();
    const undrawnMex = await truthRig({ mode: "mexicano", players: 8, rounds: 5, generate: false, start: false });
    expect(await readAmericanoLateJoin(undrawnMex.auth, undrawnMex.divisionId)).toBeNull();
  });

  it.skipIf(!HAS_DB)("m-13 a Reinstate the session cannot seat says so after Start (both modes); before Start, and for a player it seats, it does not", async () => {
    // differential: today the reply is the bare entrant, so a name with no person came back to the list and sat every round out, unsaid.
    const said = (reply: unknown) => (reply as { americano_unseated?: string }).americano_unseated;
    let checked = 0;
    for (const mode of ["americano", "mexicano"] as const) {
      const r = await truthRig({ mode, players: 8, rounds: 5, start: false });
      const [wes] = (await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: "Walk-in Wes", members: [] }] as never)) as { id: string }[];
      await patchEntrant(r.auth, wes!.id, { status: "withdrawn" });
      expect(said(await patchEntrant(r.auth, wes!.id, { status: "registered" })), `${mode}: before Start`).toBeUndefined();
      await patchEntrant(r.auth, wes!.id, { status: "withdrawn" });
      await startDivision(r.auth, r.divisionId);
      const back = await patchEntrant(r.auth, wes!.id, { status: "registered" });
      expect([said(back), (back as { status: string }).status], `${mode}: after Start he is back on the list, and the reply says he is not seated`).toEqual([
        "AMERICANO_LATE_ENTRY_NEEDS_PERSON", "registered",
      ]);
      // The reader's own answer, asked alone: the PATCH asks it only when nobody was seated, so the reply cannot tell "no person" from "always".
      const unseated = (id: string) => withTenant(r.auth.orgId, (tx) => americanoReinstateUnseated(tx, r.divisionId, id));
      expect([await unseated(wes!.id), await unseated(r.ids[1]!)], `${mode}: the name with no person, not the player with one`).toEqual([true, false]);
      // A patch that reinstates nobody says nothing, and a player with a person is seated (positive control).
      expect(said(await patchEntrant(r.auth, wes!.id, { display_name: "Wes" })), `${mode}: a rename`).toBeUndefined();
      await withdrawEntrantCascade(r.auth, r.ids[0]!);
      const seated = await patchEntrant(r.auth, r.ids[0]!, { status: "registered" });
      expect([said(seated), (seated as { late_entry?: { format?: string } }).late_entry?.format], `${mode}: a person is seated`).toEqual([undefined, "americano"]);
      checked++;
    }
    expect(checked).toBe(2);
  });
});


// Defect fix (Task 12's model, ruling "candidate defect", progress.md): a late joiner withdrawn before the round they joined before was
// played. RB7-O7 puts a mexicano joiner in the field from the NEXT draw (highest drawn + 1); the leave (RB7-O8) is the round before the open
// one. So a joiner withdrawn while the newest round is still open leaves before the round before joining - and the writer threw a plain
// Error (an unnamed 500). Ruling: such a leave is NEVER-IN-FIELD - `left_after_round` = joined - 1 (zero rounds in the field: no redraw
// owed, no bye, no "left after round N" chip), never a 5xx. Expected values: the join round is O7's (next draw) or O6's (first unstarted
// round); the leave is the ruling's (joined - 1); byes are B7's, counted here from the stored rows and the presence the ruling names.
describe("W7a-B defect: a joiner withdrawn before entering the field leaves cleanly (ruling: never-in-field)", () => {
  const redrawsOf = async (stageId: string) =>
    (await sql<{ n: number }[]>`select count(*)::int as n from division_events where type = 'americano_redraw' and payload->>'stage_id' = ${stageId}`)[0]!.n;
  const rowOf = async (r: TruthRig, person: string) => (await americanoView(r.auth, r.stageId)).leaderboard.find((l) => l.person_id === person)!;
  const changeOf = async (r: TruthRig, person: string) => (await americanoView(r.auth, r.stageId)).field_changes.filter((c) => c.person_id === person);
  /** The stored public table's entrants (`standings_snapshots`, written by `americanoStoredTable` on every refold). */
  const storedEntrants = async (stageId: string) =>
    (await sql<{ rows: { entrantId: string }[] }[]>`select rows from standings_snapshots where stage_id = ${stageId} and pool_id is null`)[0]?.rows.map((x) => x.entrantId) ?? [];
  // Ruling "defect I-2": a person withdrawn without ever entering the field is off the americano/mexicano table - the organiser's panel and the
  // stored public table - as a withdrawal before the draw is; the rest of the night is ranked on both (anti-vacuity: `ranked` rows each).
  const offTable = async (r: TruthRig, person: string, entrantId: string, ranked: number, label: string) => {
    const board = (await americanoView(r.auth, r.stageId)).leaderboard;
    expect(board.map((l) => l.person_id), `${label}: not on the panel's table`).not.toContain(person);
    expect(board.length, `${label}: the rest of the night is ranked on the panel`).toBe(ranked);
    const stored = await storedEntrants(r.stageId);
    expect(stored, `${label}: not in the stored public table`).not.toContain(entrantId);
    expect(stored.length, `${label}: the rest of the night is in the stored table`).toBe(ranked);
    return board;
  };
  /** B1 for everyone else: each in-field player's byes on the table are the rounds they sat (from the stored rows), and they differ by at most one. */
  const byesHold = (board: { person_id: string; byes: number }[], sat: Map<string, number>) => {
    expect(Object.fromEntries(board.map((l) => [l.person_id, l.byes])), "byes on the table = rounds sat").toEqual(Object.fromEntries(sat));
    const b = [...sat.values()];
    expect(Math.max(...b) - Math.min(...b), "B1: the byes spread by at most one").toBeLessThanOrEqual(1);
  };

  it.skipIf(!HAS_DB)("RB7-O8 RB7-O7 mexicano: a joiner withdrawn while round 1 is open leaves never-in-field - no 500, nothing redrawn, no chip, no bye", async () => {
    // differential: today the withdrawal throws a plain Error (leave after round 0, before the round before joining, 1) - an unnamed 500.
    const r = await truthRig({ mode: "mexicano", players: 5, rounds: 9, stageConfig: { courtCount: 1, byeCredit: "average" } });
    const before = await rowsOf(r.stageId);
    expect(before.map((x) => [x.round_no, x.status]), "premise: round 1 drawn on one court, open").toEqual([[1, "scheduled"]]);
    const late = await addLate(r, "Late Six");
    expect(late.late, "O7: a mexicano joiner joins at the next draw").toMatchObject({ mode: "mexicano", joined_before_round: 2, redrawn: null });
    const redraws = await redrawsOf(r.stageId);
    const out = await withdrawEntrantCascade(r.auth, late.entrantId);
    expect([out.walkovers, out.voided, out.policy], "nothing to settle: she was on no court").toEqual([0, 0, "none"]);
    // B9: the baseline is the present field's fewest sit-outs (round 1 drawn: four seated, one sitting - the fewest is 0).
    const fewest = Math.min(...satOuts(before, r.persons, 1).values());
    expect(await presenceOf(r.stageId, late.personId), "never in the field: left after the round before joining").toEqual([
      { joined_before_round: 2, sit_out_baseline: fewest, left_after_round: 1, returned_before_round: null },
    ]);
    expect(await rowsOf(r.stageId), "no redraw owed: round 1 never held her").toEqual(before);
    expect(await redrawsOf(r.stageId), "no redraw barrier").toBe(redraws);
    expect(await changeOf(r, late.personId), "no field change: no 'left after round N' chip, no 'joined' chip").toEqual([]);
    // The next draw and the table exclude her: rounds 1 and 2 seat her nowhere and neither is a bye (B7: never in the field).
    await playRoundGeneric(r, 1);
    expect((await generateStageFixtures(r.auth, r.stageId)).created, "round 2: five present on one court").toBe(1);
    expect(seatedIn(await rowsOf(r.stageId), 2).has(late.personId), "the next draw does not seat her").toBe(false);
    await playRoundGeneric(r, 2);
    // I-2: off the panel's table and the stored one; the five are ranked, their byes the rounds they sat (B1).
    const board = await offTable(r, late.personId, late.entrantId, 5, "never in the field");
    const sat = satOuts(await rowsOf(r.stageId), r.persons, 2);
    expect([...sat.values()].reduce((a, b) => a + b, 0), "premise: the five shared two sit-outs").toBe(2);
    byesHold(board, sat);
  });

  it.skipIf(!HAS_DB)("RB7-O8 RB7-O6 americano: a joiner withdrawn after the call that set her join round was undone leaves never-in-field - no 500", async () => {
    // The started predicate's one arm that can turn back is a Match Day call (Undo call). Round 2's court is called (started), the joiner is
    // seated from round 3 (O6), the call is undone - round 2 is unstarted again, so the leave reads "after round 1", before joining (3).
    // differential: today the withdrawal throws a plain Error - an unnamed 500.
    const r = await truthRig({ players: 8, rounds: 5 });
    await playRoundGeneric(r, 1);
    const called = (await fixturesOf(r.stageId)).find((f) => f.round_no === 2)!;
    const [venue] = await sql<{ id: string }[]>`insert into venues (org_id, name) values (${r.auth.orgId}, 'Club') returning id`;
    const [court] = await sql<{ id: string }[]>`insert into courts (org_id, venue_id, name) values (${r.auth.orgId}, ${venue!.id}, 'Court 1') returning id`;
    await sql`update fixtures set court_id = ${court!.id}, venue_id = ${venue!.id} where id = ${called.id}`;
    await callFixtureToCourt(r.auth, called.id, court!.id);
    const late = await addLate(r, "Late Nine");
    expect(late.late, "O6: seated from round 3, round 2 holds a started (called) court").toMatchObject({ joined_before_round: 3, redrawn: { from_round: 3, to_round: 5 } });
    const seatedAfterAdd = await rowsOf(r.stageId);
    expect([3, 4, 5].some((n) => seatedIn(seatedAfterAdd, n).has(late.personId)), "premise: the add seated her in rounds 3-5").toBe(true);
    expect(seatedIn(seatedAfterAdd, 2).has(late.personId), "premise: round 2 (called) does not seat her").toBe(false);
    await undoCall(r.auth, called.id);
    expect((await planOf(r))?.firstRound, "premise: round 2 is unstarted again").toBe(2);
    const out = await withdrawEntrantCascade(r.auth, late.entrantId);
    expect([out.walkovers, out.voided], "nothing to settle: she was on no court of rounds 1-2").toEqual([0, 0]);
    expect((await presenceOf(r.stageId, late.personId))[0], "never in the field").toMatchObject({ joined_before_round: 3, left_after_round: 2, returned_before_round: null });
    const rows = await rowsOf(r.stageId);
    let checked = 0;
    for (const n of [1, 2, 3, 4, 5]) {
      expect(seatedIn(rows, n).has(late.personId), `round ${n} seats her nowhere`).toBe(false);
      checked++;
    }
    expect(checked).toBe(5);
    expect(noDoubleSeat(rows)).toBe(5);
    expect(await changeOf(r, late.personId), "no field change").toEqual([]);
    await playRoundGeneric(r, 2);
    // I-2: off both tables; the eight are ranked, two rounds on two courts: nobody sat.
    const board = await offTable(r, late.personId, late.entrantId, 8, "never in the field");
    byesHold(board, satOuts(await rowsOf(r.stageId), r.persons, 2));
  });

  // Review m-3: the started predicate's call arm turns back a second way - a board move of the called match ends the call (`liveCallSql`:
  // still on the court and at the time the call put it). The court is placed and moved by the schedule board's own door (`moveFixture`).
  it.skipIf(!HAS_DB)("RB7-O8 RB7-O6 americano: a joiner withdrawn after the board moved the called match that set her join round leaves never-in-field - no 500", async () => {
    const r = await truthRig({ players: 8, rounds: 5 });
    await playRoundGeneric(r, 1);
    const called = (await fixturesOf(r.stageId)).find((f) => f.round_no === 2)!;
    const [venue] = await sql<{ id: string }[]>`insert into venues (org_id, name) values (${r.auth.orgId}, 'Club') returning id`;
    const [court] = await sql<{ id: string }[]>`insert into courts (org_id, venue_id, name) values (${r.auth.orgId}, ${venue!.id}, 'Court 1') returning id`;
    const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
    await moveFixture(r.auth, called.id, { scheduled_at: at(30), court_id: court!.id });
    await callFixtureToCourt(r.auth, called.id, court!.id);
    const late = await addLate(r, "Late Nine");
    expect(late.late, "premise: O6 - seated from round 3, round 2 holds a called court").toMatchObject({ joined_before_round: 3, redrawn: { from_round: 3, to_round: 5 } });
    // The board moves the called match to a later time: the call no longer holds, so round 2 is unstarted again.
    await moveFixture(r.auth, called.id, { scheduled_at: at(240), court_id: court!.id });
    expect((await planOf(r))?.firstRound, "premise: the move ended the call - round 2 is unstarted again").toBe(2);
    const out = await withdrawEntrantCascade(r.auth, late.entrantId);
    expect([out.walkovers, out.voided], "nothing to settle: she was on no court of rounds 1-2").toEqual([0, 0]);
    expect((await presenceOf(r.stageId, late.personId))[0], "never in the field").toMatchObject({ joined_before_round: 3, left_after_round: 2, returned_before_round: null });
    const rows = await rowsOf(r.stageId);
    expect([1, 2, 3, 4, 5].filter((n) => seatedIn(rows, n).has(late.personId)), "no round seats her").toEqual([]);
    expect(noDoubleSeat(rows)).toBe(5);
    expect(await changeOf(r, late.personId), "no field change").toEqual([]);
    await playRoundGeneric(r, 2);
    const board = await offTable(r, late.personId, late.entrantId, 8, "never in the field (board move)");
    byesHold(board, satOuts(await rowsOf(r.stageId), r.persons, 2)); // re-review d-3
  });

  // Review m-1: the clamp's premise - a joiner who PLAYED a round left after it, never before (the clamp cannot fire for her: her leave is
  // at least that round, and she stays on the table with it).
  it.skipIf(!HAS_DB)("RB7-O8 a joiner who played round N and then left records a leave after round N or later - and stays on the table", async () => {
    let checked = 0;
    for (const mode of ["americano", "mexicano"] as const) {
      const r = mode === "americano"
        ? await truthRig({ players: 9, rounds: 5 })
        : await truthRig({ mode: "mexicano", players: 5, rounds: 9, stageConfig: { courtCount: 1, byeCredit: "average" } });
      if (mode === "americano") await playRoundGeneric(r, 1);
      const late = await addLate(r, "Late Played");
      const joined = (await presenceOf(r.stageId, late.personId))[0]!.joined_before_round;
      expect(joined, `${mode}: premise - she joins before round 2`).toBe(2);
      if (mode === "mexicano") {
        await playRoundGeneric(r, 1);
        expect((await generateStageFixtures(r.auth, r.stageId)).created).toBe(1);
      }
      // Play from her join until a round seats her; a mexicano draws each next round, an americano's are all drawn.
      let played = 0;
      for (let n = joined; played === 0 && n <= 5; n++) {
        if (mode === "mexicano" && n > joined) expect((await generateStageFixtures(r.auth, r.stageId)).created).toBe(1);
        await playRoundGeneric(r, n);
        if (seatedIn(await rowsOf(r.stageId), n).has(late.personId)) played = n;
      }
      expect(played, `${mode}: premise - she played a round`).toBeGreaterThanOrEqual(joined);
      await withdrawEntrantCascade(r.auth, late.entrantId);
      const left = (await presenceOf(r.stageId, late.personId))[0]!.left_after_round!;
      expect(left, `${mode}: the leave is after the round she played, or later`).toBeGreaterThanOrEqual(played);
      const row = (await americanoView(r.auth, r.stageId)).leaderboard.find((l) => l.person_id === late.personId);
      expect(row?.games, `${mode}: she is on the table with her game`).toBe(1);
      checked++;
    }
    expect(checked).toBe(2);
  });

  // The sequence (TEST-STRATEGY R27): the same joiner withdrawn once her first round is played (a normal leave), withdrawn and reinstated
  // (before and after the next draw), and a leaver before round 1 - each read through the doors, the next draw and the table.
  it.skipIf(!HAS_DB)("RB7-O8 mexicano: a joiner withdrawn after her first round was played leaves after it - chip shown, the next draws exclude her, her bye stands", async () => {
    const r = await truthRig({ mode: "mexicano", players: 5, rounds: 9, stageConfig: { courtCount: 1, byeCredit: "average" } });
    const late = await addLate(r, "Late Six");
    expect(late.late, "premise: joins before round 2").toMatchObject({ joined_before_round: 2 });
    await playRoundGeneric(r, 1);
    expect((await generateStageFixtures(r.auth, r.stageId)).created, "round 2 drawn with her in the field").toBe(1);
    await playRoundGeneric(r, 2);
    expect((await generateStageFixtures(r.auth, r.stageId)).created, "round 3 drawn, open").toBe(1);
    const rows2 = await rowsOf(r.stageId);
    const satRound2 = seatedIn(rows2, 2).has(late.personId) ? 0 : 1;
    await withdrawEntrantCascade(r.auth, late.entrantId);
    // O8: round 3 is open, so she leaves after round 2 - the round she played or sat, not before joining.
    expect((await presenceOf(r.stageId, late.personId))[0]).toMatchObject({ joined_before_round: 2, left_after_round: 2, returned_before_round: null });
    expect(await changeOf(r, late.personId), "the chips: joined round 2, left after round 2").toEqual([
      { person_id: late.personId, joined_before_round: 2, left_after_round: 2, returned_before_round: null },
    ]);
    expect(seatedIn(await rowsOf(r.stageId), 3).has(late.personId), "round 3 (open) holds her nowhere").toBe(false);
    await playRoundGeneric(r, 3);
    expect((await generateStageFixtures(r.auth, r.stageId)).created).toBe(1);
    expect(seatedIn(await rowsOf(r.stageId), 4).has(late.personId), "the next draw excludes her").toBe(false);
    const row = await rowOf(r, late.personId);
    // B7: round 1 missed (before joining); round 2 hers (a bye if she sat it); rounds 3-4 after the leave. B4 I-1: a recorded leave keeps it.
    expect(row.byes, "byes over round 2 only").toBe(satRound2);
    expect(row.games, "she played round 2 or sat it").toBe(1 - satRound2);
  });

  it.skipIf(!HAS_DB)("RB7-O5 mexicano: a joiner withdrawn before her first round and reinstated is a joiner again - before the next draw, and after it", async () => {
    let checked = 0;
    for (const when of ["round 1 still open", "round 2 drawn"] as const) {
      const r = await truthRig({ mode: "mexicano", players: 5, rounds: 9, stageConfig: { courtCount: 1, byeCredit: "average" } });
      const late = await addLate(r, "Late Six");
      await withdrawEntrantCascade(r.auth, late.entrantId);
      expect((await presenceOf(r.stageId, late.personId))[0], `${when}: premise - never in the field`).toMatchObject({ joined_before_round: 2, left_after_round: 1 });
      if (when === "round 2 drawn") {
        await playRoundGeneric(r, 1);
        expect((await generateStageFixtures(r.auth, r.stageId)).created).toBe(1);
        expect(seatedIn(await rowsOf(r.stageId), 2).has(late.personId), "premise: round 2 drawn without her").toBe(false);
      }
      const back = (await patchEntrant(r.auth, late.entrantId, { status: "registered" })) as { late_entry?: { joined_before_round?: number } };
      // O7: a mexicano joiner joins at the next draw - round 2 while round 1 is the newest, round 3 once round 2 is drawn.
      const join = when === "round 1 still open" ? 2 : 3;
      expect(back.late_entry?.joined_before_round, `${when}: the Reinstate's join round`).toBe(join);
      // Never in the field, so nothing to return to: a plain join from that round - no leave, no gap, no "left after round N" chip.
      expect((await presenceOf(r.stageId, late.personId))[0], `${when}: a join`).toMatchObject({ joined_before_round: join, left_after_round: null, returned_before_round: null });
      expect(await changeOf(r, late.personId), `${when}: only the joined chip`).toEqual([
        { person_id: late.personId, joined_before_round: join, left_after_round: null, returned_before_round: null },
      ]);
      // In the field from `join`: that draw seats her, or she sits it as a bye (B1/B6, the engine's choice) - either counts as hers.
      for (let n = when === "round 1 still open" ? 1 : 2; n < join; n++) await playRoundGeneric(r, n);
      expect((await generateStageFixtures(r.auth, r.stageId)).created, `${when}: round ${join} drawn`).toBe(1);
      await playRoundGeneric(r, join);
      const seated = seatedIn(await rowsOf(r.stageId), join).has(late.personId);
      const row = await rowOf(r, late.personId);
      expect([row.games, row.byes], `${when}: round ${join} is hers - played, or a bye; no earlier round is`).toEqual(seated ? [1, 0] : [0, 1]);
      checked++;
    }
    expect(checked).toBe(2);
  });

  // Every leave door (re-review 1 of Task 12: "Disqualify doors same 500; the registrant's own withdrawal swallows the throw and leaves P in
  // the field"). Each reaches `markAmericanoLeave` through the one cascade. The in-match disqualification (withdrawal.ts, a forfeit `by`
  // a seated side) and a pair's dissolve (entrants.ts, a pair entrant) cannot name a never-in-field individual joiner: she holds no court.
  const DOORS = ["the organiser's Withdraw", "the organiser's Disqualify", "the registrant's own withdrawal"] as const;
  for (const door of DOORS) {
    it.skipIf(!HAS_DB)(`RB7-O8 mexicano: a joiner gone through ${door} while round 1 is open leaves the field - no 500, out of the table's byes and the next draw`, async () => {
      // differential: today the organiser's doors answer an unnamed 500, and the registrant's swallows the throw (logged): her registration is
      // withdrawn, her entrant stays in the field, and the next draw seats her.
      const r = await truthRig({ mode: "mexicano", players: 5, rounds: 9, stageConfig: { courtCount: 1, byeCredit: "average" } });
      let entrantId: string;
      let personId: string;
      let token: string | null = null;
      let registrationId: string | null = null;
      if (door === "the registrant's own withdrawal") {
        const { registration, access_token } = await seedRegistration(r.competitionId, r.divisionId, { fee_cents: 0, currency: "eur", payment_method: "offline" }, {
          displayName: "Reg Six",
          players: [{ name: "Reg Six" }],
        });
        const confirmed = await confirmRegistration(r.auth, registration.id);
        expect(confirmed.status, "premise: confirmed").toBe("confirmed");
        [entrantId, personId, token, registrationId] = [confirmed.entrant_id!, await personOfEntrant(confirmed.entrant_id!), access_token, registration.id];
      } else {
        const late = await addLate(r, "Late Six");
        [entrantId, personId] = [late.entrantId, late.personId];
      }
      expect((await presenceOf(r.stageId, personId))[0], "premise: O7 - she joins at the next draw").toMatchObject({ joined_before_round: 2, left_after_round: null });
      const status = door === "the organiser's Disqualify" ? "disqualified" : "withdrawn";
      if (door === "the organiser's Withdraw") await withdrawEntrantCascade(r.auth, entrantId);
      else if (door === "the organiser's Disqualify") await patchEntrant(r.auth, entrantId, { status: "disqualified" });
      else await withdrawRegistrationPublic(registrationId!, token!);
      const [entrant] = await sql<{ status: string }[]>`select status from entrants where id = ${entrantId}`;
      expect(entrant?.status, "she is out of the field").toBe(status);
      expect((await presenceOf(r.stageId, personId))[0], "never in the field").toMatchObject({ joined_before_round: 2, left_after_round: 1, returned_before_round: null });
      expect(await changeOf(r, personId), "no chip").toEqual([]);
      await playRoundGeneric(r, 1);
      expect((await generateStageFixtures(r.auth, r.stageId)).created).toBe(1);
      expect(seatedIn(await rowsOf(r.stageId), 2).has(personId), "the next draw does not seat her").toBe(false);
      await playRoundGeneric(r, 2);
      // I-2: off the panel's table and the stored one; the five are ranked with the rounds they sat (B1).
      const board = await offTable(r, personId, entrantId, 5, door);
      byesHold(board, satOuts(await rowsOf(r.stageId), r.persons, 2));
    });
  }

  it.skipIf(!HAS_DB)("RB7-O8 a leaver before round 1 was in no round: no 'left after round 0' chip (the same never-in-field rule)", async () => {
    let checked = 0;
    for (const mode of ["americano", "mexicano"] as const) {
      const r = await truthRig({ mode, players: 8, rounds: 5, start: false });
      await withdrawEntrantCascade(r.auth, r.ids[0]!);
      expect((await presenceOf(r.stageId, r.persons[0]!))[0], `${mode}: premise - left after round 0`).toMatchObject({ joined_before_round: 1, left_after_round: 0 });
      expect(await changeOf(r, r.persons[0]!), `${mode}: no field change`).toEqual([]);
      // I-2: a withdrawal before Start, after the draw, is off the table too (the panel, and the stored table once the night is played).
      expect((await americanoView(r.auth, r.stageId)).leaderboard.map((l) => l.person_id), `${mode}: not on the panel's table`).not.toContain(r.persons[0]!);
      // Re-review d-2, d-3: the night played - round 1 seats seven on one court, three sit - she is off both tables, and the seven's byes
      // are the rounds they sat (B1).
      await startDivision(r.auth, r.divisionId);
      await playRoundGeneric(r, 1);
      const board = await offTable(r, r.persons[0]!, r.ids[0]!, 7, `${mode}: pre-Start leaver, round 1 played`);
      const sat = satOuts(await rowsOf(r.stageId), r.persons.slice(1), 1);
      expect([...sat.values()].reduce((a, b) => a + b, 0), `${mode}: premise - three of the seven sat round 1`).toBe(3);
      byesHold(board, sat);
      checked++;
    }
    expect(checked).toBe(2);
  });

  // Re-review d-1: before Generate no round is drawn, so the table has no leave time for a withdrawal (`derivedLeave` is null with no draws);
  // she was never in the field all the same, and is off the table as a withdrawal after the draw is.
  it.skipIf(!HAS_DB)("RB7-O8 a withdrawal before Generate is off the table before any round is drawn, and after", async () => {
    let checked = 0;
    for (const mode of ["americano", "mexicano"] as const) {
      const r = await truthRig({ mode, players: 8, rounds: 5, generate: false, start: false });
      await withdrawEntrantCascade(r.auth, r.ids[0]!);
      expect(await presenceOf(r.stageId, r.persons[0]!), `${mode}: premise - no presence row (no round drawn)`).toEqual([]);
      const before = (await americanoView(r.auth, r.stageId)).leaderboard.map((l) => l.person_id);
      expect(before, `${mode}: not on the panel's table before Generate`).not.toContain(r.persons[0]!);
      expect(before.length, `${mode}: the seven are listed`).toBe(7);
      expect((await generateStageFixtures(r.auth, r.stageId)).created, `${mode}: round 1 drawn for seven`).toBeGreaterThan(0);
      expect((await americanoView(r.auth, r.stageId)).leaderboard.map((l) => l.person_id), `${mode}: nor after it`).not.toContain(r.persons[0]!);
      checked++;
    }
    expect(checked).toBe(2);
  });
});

const seatedInAny = (rows: Row[], p: string) => [...new Set(rows.map((x) => x.round_no))].some((n) => seatedIn(rows, n).has(p));

/** The stored presence row, every column (T15 F4: the earlier gaps and the baseline a return raised from). */
async function stintsOf(stageId: string, personId: string) {
  const [row] = await sql<{ joined_before_round: number; sit_out_baseline: number; left_after_round: number | null; returned_before_round: number | null;
                            earlier_gaps: [number, number][]; baseline_before_return: number | null }[]>`
    select joined_before_round, sit_out_baseline, left_after_round, returned_before_round, earlier_gaps, baseline_before_return
      from americano_presence where stage_id = ${stageId} and person_id = ${personId}`;
  return row;
}
const byesOf = async (r: TruthRig, person: string) => (await americanoView(r.auth, r.stageId)).leaderboard.find((l) => l.person_id === person)!.byes;

describe("T15 F4 presence stints and departures (review I5, I7)", () => {
  it.skipIf(!HAS_DB)("I5 RB7-O8 a bare PATCH withdrawn after Start records her leave and redraws the unplayed rounds without her", async () => {
    // differential: today the bare flip records no leave and she stays seated in rounds 2-6.
    const r = await truthRig({ players: 8, rounds: 6 });
    await playRoundGeneric(r, 1);
    const her = r.persons[0]!;
    expect(seatedIn(await rowsOf(r.stageId), 2).has(her) || seatedIn(await rowsOf(r.stageId), 3).has(her), "premise: she is seated in an unplayed round").toBe(true);
    await patchEntrant(r.auth, r.ids[0]!, { status: "withdrawn" });
    expect(await stintsOf(r.stageId, her), "O8: out after round 1").toMatchObject({ left_after_round: 1, returned_before_round: null });
    const rows = await rowsOf(r.stageId);
    let checked = 0;
    for (const n of [2, 3, 4, 5, 6]) {
      expect(seatedIn(rows, n).has(her), `round ${n}`).toBe(false);
      checked++;
    }
    expect(checked).toBe(5);
    const [e] = await sql<{ status: string }[]>`select status from entrants where id = ${r.ids[0]!}`;
    expect(e?.status).toBe("withdrawn");
    // Before Start the PATCH stays the plain flip of a division with no drawn session (another door, the empty case): nothing to record.
    const before = await truthRig({ players: 8, rounds: 3, generate: false, start: false });
    await patchEntrant(before.auth, before.ids[0]!, { status: "withdrawn" });
    expect(await stintsOf(before.stageId, before.persons[0]!), "no session drawn: no presence row").toBeUndefined();
  });

  it.skipIf(!HAS_DB)("I7 RB7-B7 leave, return, play, leave again: stint 1's bye stands, the gap stays missed", async () => {
    // Five on one court: one sits each round. She sits round 1, leaves after round 2, misses round 3, is back from round 4, plays round 4,
    // leaves after it. Her byes are the rounds of her two stints (1-2 and 4) she sat. differential: today the second leave rewrites her
    // join to round 4, so round 1's bye becomes a missed round.
    const r = await truthRig({ players: 5, rounds: 8, stageConfig: { courtCount: 1 } });
    await playRoundGeneric(r, 1);
    const rows1 = await rowsOf(r.stageId);
    const at = r.persons.findIndex((p) => !seatedIn(rows1, 1).has(p));
    expect(at, "premise: one of the five sat round 1").toBeGreaterThanOrEqual(0);
    const her = r.persons[at]!;
    await playRoundGeneric(r, 2);
    await withdrawEntrantCascade(r.auth, r.ids[at]!);
    await playRoundGeneric(r, 3);
    await patchEntrant(r.auth, r.ids[at]!, { status: "registered" });
    expect(await stintsOf(r.stageId, her), "premise: back from round 4").toMatchObject({ left_after_round: 2, returned_before_round: 4 });
    await playRoundGeneric(r, 4);
    await withdrawEntrantCascade(r.auth, r.ids[at]!);
    expect(await stintsOf(r.stageId, her), "both gaps kept: out 2-4, out after 4").toMatchObject({
      joined_before_round: 1, left_after_round: 4, returned_before_round: null, earlier_gaps: [[2, 4]],
    });
    await playRoundGeneric(r, 5);
    const rows = await rowsOf(r.stageId);
    const want = [1, 2, 4].filter((n) => !seatedIn(rows, n).has(her)).length;
    expect(want, "premise: round 1's bye is one of them").toBeGreaterThanOrEqual(1);
    expect(await byesOf(r, her), "byes over rounds 1, 2 and 4 - never 3 or 5").toBe(want);
  });

  it.skipIf(!HAS_DB)("I7 N3 RB7-B9 a return undone before a round of it is played restores the baseline it raised", async () => {
    // Five on one court, rounds 1-4: four different players sit once each; she is the one who has not sat. She leaves after round 4; round 5
    // seats the four left. Back before round 6 her rotation (0) is topped up to the field's fewest (1): baseline 1. Gone again before round 6
    // starts: the return is undone, and so is the baseline it raised. differential: today the raised baseline stays.
    const r = await truthRig({ players: 5, rounds: 8, stageConfig: { courtCount: 1 } });
    for (let n = 1; n <= 4; n++) await playRoundGeneric(r, n);
    const sat4 = satOuts(await rowsOf(r.stageId), r.persons, 4);
    const at = r.persons.findIndex((p) => sat4.get(p) === 0);
    expect(at, "premise: one of the five has not sat in rounds 1-4").toBeGreaterThanOrEqual(0);
    const her = r.persons[at]!;
    await withdrawEntrantCascade(r.auth, r.ids[at]!);
    await playRoundGeneric(r, 5);
    await patchEntrant(r.auth, r.ids[at]!, { status: "registered" });
    expect(await stintsOf(r.stageId, her), "premise: the return raised her baseline").toMatchObject({ sit_out_baseline: 1, left_after_round: 4, returned_before_round: 6 });
    await withdrawEntrantCascade(r.auth, r.ids[at]!);
    expect(await stintsOf(r.stageId, her), "the first leave exactly, baseline back").toEqual({
      joined_before_round: 1, sit_out_baseline: 0, left_after_round: 4, returned_before_round: null, earlier_gaps: [], baseline_before_return: null,
    });
  });

  it.skipIf(!HAS_DB)("I7 RB7-E11 a person merge of a returned row keeps the gap: the rounds she missed are never byes", async () => {
    // She leaves after round 1 and is back from round 3 (round 2 missed). A record of the same human added after every round started
    // (in the field from round 5, never seated) is merged into her. differential: today the merge clears her gap, so round 2 - on no
    // court of which she sat - is paid as a bye.
    const r = await truthRig({ players: 8, rounds: 4 });
    const her = r.persons[0]!;
    await playRoundGeneric(r, 1);
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    await playRoundGeneric(r, 2);
    await patchEntrant(r.auth, r.ids[0]!, { status: "registered" });
    await playRoundGeneric(r, 3);
    await playRoundGeneric(r, 4);
    const before = await byesOf(r, her);
    expect(await stintsOf(r.stageId, her), "premise: the gap").toMatchObject({ left_after_round: 1, returned_before_round: 3 });
    const late = await addLate(r, "Her Again");
    expect(await stintsOf(r.stageId, late.personId), "premise: in the field after the night").toMatchObject({ joined_before_round: 5 });
    await mergePersons(r.auth, her, late.personId, { confirmedBy: r.auth.userId! });
    expect(await stintsOf(r.stageId, her), "the union of the two fields: the gap stays").toMatchObject({
      joined_before_round: 1, left_after_round: 1, returned_before_round: 3, earlier_gaps: [],
    });
    expect(await stintsOf(r.stageId, late.personId), "the absorbed row is gone").toBeUndefined();
    expect(await byesOf(r, her), "the merge pays no bye for the gap").toBe(before);
    expect(seatedIn(await rowsOf(r.stageId), 2).has(her), "premise: round 2 seated her nowhere").toBe(false);
  });
});


describe("T15 F5 below four present, the leaver's stayed-round court is a no-show before the rest is cancelled (review I6)", () => {
  it.skipIf(!HAS_DB)("I6 RB7-O8 RB7-E13 OWNER 314: her unstarted court in a started round is a no-show crediting three; the later rounds are cancelled", async () => {
    // Eight on two courts. Round 2 is started by court A, finished; court B (hers) has not started. Court A's four withdraw (their round-2
    // court stands; the rounds after it are redrawn for the four left). Then she withdraws: three present, so the rounds after round 2 are
    // cancelled (E13) - but round 2 is one she stayed for, and her court in it is a no-show: the other three credited (314).
    // differential: today `cancel_rest` cancels her round-2 court first, so the cascade finds it cancelled and credits nobody (E15).
    const r = await truthRig({ players: 8, rounds: 4 });
    await playRoundGeneric(r, 1);
    const r2 = (await rowsOf(r.stageId)).filter((x) => x.round_no === 2);
    expect(r2.length, "premise: two courts in round 2").toBe(2);
    const [courtA, courtB] = r2 as [Row, Row];
    await playGeneric(r.auth, courtA.id, 24, 18);
    const leaversA = [...courtA.home, ...courtA.away];
    let left = 0;
    for (const p of leaversA) {
      await withdrawEntrantCascade(r.auth, r.ids[r.persons.indexOf(p)]!);
      left++;
    }
    expect(left).toBe(4);
    expect((await sql<{ status: string }[]>`select status from fixtures where id = ${courtB.id}`)[0]?.status, "premise: her court still scheduled").toBe("scheduled");
    const her = courtB.home[0]!;
    const credits0 = await creditsOf(r);
    await withdrawEntrantCascade(r.auth, r.ids[r.persons.indexOf(her)]!);
    expect((await presenceOf(r.stageId, her))[0]?.left_after_round, "round 2 is started: she stayed for it").toBe(2);
    const [row] = await sql<{ status: string }[]>`select status from fixtures where id = ${courtB.id}`;
    expect(row?.status, "her court is a no-show, not cancelled").toBe("forfeited");
    const credits1 = await creditsOf(r);
    const others = [...courtB.home, ...courtB.away].filter((p) => p !== her);
    expect(others.length).toBe(3);
    for (const p of others) expect(credits1.get(p)! - credits0.get(p)!, `${p}: present at a no-show, credited`).toBe(1);
    expect(credits1.get(her)! - credits0.get(her)!, "the absentee is not credited").toBe(0);
    const later = (await rowsOf(r.stageId)).filter((x) => x.round_no > 2);
    expect(later.length, "premise: rounds 3-4 hold rows").toBeGreaterThan(0);
    expect(later.every((x) => x.status === "cancelled"), JSON.stringify(later.map((x) => [x.round_no, x.status]))).toBe(true);
    expect((await completeStage(r.auth, r.stageId)).completed, "nothing left open: Complete goes through").toBe(true);
  });
});

/** Every slot column a schedule writes on a fixture (Auto-schedule, a drag, a lock, the officials' assignment). */
async function slotsOf(stageId: string, round: number) {
  return sql<{ seq_in_round: number; at: string | null; venue: string | null; court_label: string | null; schedule_source: string | null; schedule_locked: boolean; officials: unknown }[]>`
    select seq_in_round, to_json(scheduled_at) #>> '{}' as at, venue, court_label, schedule_source, schedule_locked, officials
      from fixtures where stage_id = ${stageId} and round_no = ${round} order by seq_in_round`;
}
async function slotRound(stageId: string, round: number): Promise<void> {
  await sql`
    update fixtures set scheduled_at = timestamptz '2030-06-01 10:00+00' + seq_in_round * interval '15 minutes', venue = 'Hall',
                        court_label = 'Court ' || seq_in_round, schedule_source = 'auto', schedule_locked = (seq_in_round = 1)
     where stage_id = ${stageId} and round_no = ${round}`;
}

describe("T15 F6 the mexicano's open round (review I8, m-15, m-16, m-17)", () => {
  it.skipIf(!HAS_DB)("I8 RB7-O8 an open-round redraw keeps its slots, court by court", async () => {
    // differential: today the redraw deletes the round and inserts it with no time and no court.
    const r = await truthRig({ mode: "mexicano", players: 9, rounds: 9 });
    await playRoundGeneric(r, 1);
    expect((await generateStageFixtures(r.auth, r.stageId)).created, "premise: round 2 drawn, two courts").toBe(2);
    await slotRound(r.stageId, 2);
    const before = await slotsOf(r.stageId, 2);
    expect(before.map((x) => [x.court_label, x.schedule_locked]), "premise: both courts slotted").toEqual([["Court 1", true], ["Court 2", false]]);
    const leaver = (await rowsOf(r.stageId)).find((x) => x.round_no === 2)!.home[0]!;
    await withdrawEntrantCascade(r.auth, r.ids[r.persons.indexOf(leaver)]!);
    expect(seatedIn(await rowsOf(r.stageId), 2).has(leaver), "premise: the round was drawn again without her").toBe(false);
    expect(await slotsOf(r.stageId, 2), "eight present: still two courts, each at its time").toEqual(before);
    // A second redraw, down to one court: the court that stays keeps its slot.
    const next = (await rowsOf(r.stageId)).find((x) => x.round_no === 2)!.home[0]!;
    await withdrawEntrantCascade(r.auth, r.ids[r.persons.indexOf(next)]!);
    expect(await slotsOf(r.stageId, 2)).toEqual(before.slice(0, 1));
  });

  it.skipIf(!HAS_DB)("m-15 RB7-L6 an open round cancelled below four present takes its split label with it", async () => {
    const r = await truthRig({ mode: "mexicano", players: 4, rounds: 9, stageConfig: { courtCount: 1 } });
    await playRoundGeneric(r, 1);
    expect((await generateStageFixtures(r.auth, r.stageId)).created, "premise: round 2 drawn").toBe(1);
    const split = async () => (await americanoView(r.auth, r.stageId)).leaderboard.filter((l) => l.split).length;
    expect(await split(), "premise: round 2's draw split the two shared places (two winners, two losers)").toBe(4);
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    expect((await rowsOf(r.stageId)).filter((x) => x.round_no === 2).map((x) => x.status), "premise: cancelled").toEqual(["cancelled"]);
    expect(await split(), "no standing draw split anyone").toBe(0);
  });

  it.skipIf(!HAS_DB)("m-16 RB7-M4 Draw next round refuses by name an earlier court whose side is not two players, and draws nothing", async () => {
    // differential: today the side is dropped from the partner history without a word, and the draw may pair the two again.
    const r = await truthRig({ mode: "mexicano", players: 8, rounds: 9 });
    await playRoundGeneric(r, 1);
    const [c1] = (await rowsOf(r.stageId)).filter((x) => x.round_no === 1);
    await sql`delete from entrant_members where entrant_id = ${c1!.home_entrant_id} and person_id = ${c1!.home[0]!}`;
    const err = await refused(drawNextMexicanoRound(r.auth, r.stageId));
    expect([err.status, err.code, err.extra]).toEqual([422, "STAGE_NOT_READY", { stage_id: r.stageId, reason: AMERICANO_COURT_UNREADABLE_REASON, fixture_id: c1!.id, round: 1 }]);
    expect((await rowsOf(r.stageId)).filter((x) => x.round_no === 2), "nothing drawn").toEqual([]);
  });

  it.skipIf(!HAS_DB)("m-17 RB7-O7 a player added after Generate and before Start is drawn into round 1", async () => {
    // differential: today they join before round 2 and sit round 1 out, though nobody has played.
    const r = await truthRig({ mode: "mexicano", players: 7, rounds: 9, start: false });
    expect((await rowsOf(r.stageId)).map((x) => x.round_no), "premise: seven present, one court").toEqual([1]);
    await slotRound(r.stageId, 1);
    const slot = await slotsOf(r.stageId, 1);
    expect((await americanoView(r.auth, r.stageId)).late_join_round, "the view names the round the writer uses").toBe(1);
    const eighth = await addLate(r, "Eve");
    expect(eighth.late).toMatchObject({ mode: "mexicano", joined_before_round: 1, sit_out_baseline: 0, redrawn: { from_round: 1, to_round: 1 } });
    const rows = await rowsOf(r.stageId);
    expect([rows.length, seatedIn(rows, 1).size, seatedIn(rows, 1).has(eighth.personId)], "eight present: two courts, all seated").toEqual([2, 8, true]);
    const slots = await slotsOf(r.stageId, 1);
    expect(slots[0], "court 1 keeps its slot").toEqual(slot[0]);
    expect([slots[1]!.at, slots[1]!.court_label], "the court the joiner made is not scheduled yet").toEqual([null, null]);
    expect(await lastDivisionEvent(r.divisionId)).toMatchObject({ type: "americano_redraw", payload: { kind: "redrawn", from_round: 1 } });
    // Another door, the same window: withdrawn and reinstated before Start - back in round 1.
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    expect(seatedIn(await rowsOf(r.stageId), 1).has(r.persons[0]!), "premise: gone from round 1").toBe(false);
    await patchEntrant(r.auth, r.ids[0]!, { status: "registered" });
    expect(seatedIn(await rowsOf(r.stageId), 1).has(r.persons[0]!)).toBe(true);
    expect((await presenceOf(r.stageId, r.persons[0]!))[0]).toMatchObject({ joined_before_round: 1, left_after_round: null });
    // After Start the rule is O7's next draw: round 1 stays as drawn.
    await startDivision(r.auth, r.divisionId);
    const drawn = await rowsOf(r.stageId);
    expect((await americanoView(r.auth, r.stageId)).late_join_round).toBe(2);
    const ninth = await addLate(r, "Zed");
    expect(ninth.late).toMatchObject({ joined_before_round: 2, redrawn: null });
    expect(await rowsOf(r.stageId)).toEqual(drawn);
  });
});

/** A round's officials by court, from the TABLE (the write source) and from the fixture's read cache. */
async function officialsOf(stageId: string, round: number) {
  const rows = await sql<{ court: number; name: string; role: string; locked: boolean; source: string; response: string; responded: boolean }[]>`
    select f.seq_in_round as court, o.display_name as name, fo.role_key as role, fo.locked, fo.source, fo.response, fo.responded_at is not null as responded
      from fixture_officials fo join fixtures f on f.id = fo.fixture_id join officials o on o.id = fo.official_id
     where f.stage_id = ${stageId} and f.round_no = ${round} order by f.seq_in_round, fo.role_key, o.display_name`;
  const cache = await sql<{ court: number; officials: { name: string; role: string; locked: boolean; response: string }[] | null }[]>`
    select seq_in_round as court, officials from fixtures where stage_id = ${stageId} and round_no = ${round} order by seq_in_round`;
  return { rows: [...rows], cache: cache.flatMap((c) => (c.officials ?? []).map((o) => ({ court: c.court, name: o.name, role: o.role, locked: o.locked, response: o.response }))) };
}

describe("T15 fix round 2: the mexicano's open round keeps its officials, its stream and its own format (re-review B-1, O-2)", () => {
  it.skipIf(!HAS_DB)("B-1 RB7-O8 an open-round redraw carries the court's officials, the table and its cache alike, and drops one who now plays there", async () => {
    // differential: today the delete takes fixture_officials with the fixture, and the cache alone is copied: the court lists a referee nobody assigned.
    const r = await truthRig({ mode: "mexicano", players: 9, rounds: 9 });
    await playRoundGeneric(r, 1);
    await generateStageFixtures(r.auth, r.stageId);
    const round2 = (await rowsOf(r.stageId)).filter((x) => x.round_no === 2);
    expect(round2.length, "premise: two courts").toBe(2);
    const sitter = r.persons.find((p) => !seatedIn(round2, 2).has(p))!;
    const referee = await createOfficial(r.auth, { display_name: "Ref One", role_keys: ["referee"] });
    const spare = await createOfficial(r.auth, { display_name: "Sitter", role_keys: ["scorer"], person_id: sitter });
    const team = await createOfficial(r.auth, { display_name: "Sitter's entry", role_keys: ["judge"], entrant_id: r.ids[r.persons.indexOf(sitter)]! });
    for (const c of round2) {
      await patchFixtureOfficials(r.auth, c.id, {
        set: [
          ...(c.seq_in_round === 1 ? [{ official_id: referee.id, role_key: "referee", locked: true }] : []),
          { official_id: spare.id, role_key: "scorer", locked: false },
          { official_id: team.id, role_key: "judge", locked: false },
        ],
      });
    }
    await sql`update fixture_officials set response = 'accepted', responded_at = now() where official_id = ${referee.id}`;
    const before = await officialsOf(r.stageId, 2);
    expect(before.rows.map((x) => [x.court, x.name]), "premise: five real assignments").toEqual([[1, "Sitter's entry"], [1, "Ref One"], [1, "Sitter"], [2, "Sitter's entry"], [2, "Sitter"]]);
    const leaver = round2[0]!.home[0]!;
    await withdrawEntrantCascade(r.auth, r.ids[r.persons.indexOf(leaver)]!);
    const after = (await rowsOf(r.stageId)).filter((x) => x.round_no === 2);
    expect(after.map((x) => x.id).some((id) => round2.some((o) => o.id === id)), "premise: the round was drawn again").toBe(false);
    expect(seatedIn(after, 2).has(sitter), "premise: eight present, so the sitter is seated now").toBe(true);
    const got = await officialsOf(r.stageId, 2);
    expect(got.rows, "the courts' own officials, as they stood, less the one who plays in the round now (no times: its courts play at once)").toEqual(before.rows.filter((x) => !x.name.startsWith("Sitter")));
    expect(got.rows.find((x) => x.name === "Ref One"), "the referee's answer and pin stand").toMatchObject({ court: 1, locked: true, response: "accepted", responded: true });
    expect(got.cache, "the cache says what the table says").toEqual(got.rows.map(({ court, name, role, locked, response }) => ({ court, name, role, locked, response })));
  });

  it.skipIf(!HAS_DB)("B-1 an official who now plays on ANOTHER court of the round is dropped when the two courts' times overlap, in both modes; kept when they do not", async () => {
    // The product's own rule: "reffing while playing is a hard overlap" (the engine's assignOfficials), over [start, start + the division's
    // match length). Court 1 is at 18:00; 30-minute matches; court 2 starts 20, 30 (back to back: no overlap) or 60 minutes later, or untimed.
    // differential: today only an official who plays on the very court is dropped, and an americano's in-place redraw drops nobody.
    let checked = 0;
    for (const mode of ["mexicano", "americano"] as const) {
      for (const [second, overlaps] of [["18:20", true], ["18:30", false], ["19:00", false], [null, true]] as const) {
        const r = await truthRig({ mode, players: 9, rounds: 2 });
        await playRoundGeneric(r, 1);
        if (mode === "mexicano") await generateStageFixtures(r.auth, r.stageId);
        await sql`insert into schedule_settings (division_id, config) values (${r.divisionId}, '{"matchMinutes":30}'::jsonb)
                  on conflict (division_id) do update set config = schedule_settings.config || '{"matchMinutes":30}'::jsonb`;
        const at = (hm: string | null) => (hm === null ? null : `2027-01-09T${hm}:00Z`);
        await sql`update fixtures set scheduled_at = case seq_in_round when 1 then ${at("18:00")}::timestamptz else ${at(second)}::timestamptz end
                   where stage_id = ${r.stageId} and round_no = 2`;
        const round2 = (await rowsOf(r.stageId)).filter((x) => x.round_no === 2);
        expect(round2.length, "premise: two courts").toBe(2);
        const sitter = r.persons.find((p) => !seatedIn(round2, 2).has(p))!;
        const spare = await createOfficial(r.auth, { display_name: "Sitter", role_keys: ["scorer"], person_id: sitter });
        const ref = await createOfficial(r.auth, { display_name: "Ref One", role_keys: ["referee"] });
        for (const c of round2) {
          await patchFixtureOfficials(r.auth, c.id, { set: [{ official_id: ref.id, role_key: "referee", locked: false }, { official_id: spare.id, role_key: "scorer", locked: true }] });
        }
        await withdrawEntrantCascade(r.auth, r.ids[r.persons.indexOf(round2[0]!.home[0]!)]!);
        const hers = (await rowsOf(r.stageId)).find((x) => x.round_no === 2 && [...x.home, ...x.away].includes(sitter));
        expect(hers, `${mode}: premise - eight present, so she plays now`).toBeDefined();
        const got = await officialsOf(r.stageId, 2);
        const want = overlaps ? [] : [1, 2].filter((c) => c !== hers!.seq_in_round);
        expect(got.rows.filter((x) => x.name === "Sitter").map((x) => x.court), `${mode}: court 2 at ${second ?? "no time"}`).toEqual(want);
        expect(got.rows.filter((x) => x.name === "Ref One").map((x) => x.court), `${mode}: the other official stands`).toEqual([1, 2]);
        expect(got.cache, `${mode}: the cache says what the table says`).toEqual(got.rows.map(({ court, name, role, locked, response }) => ({ court, name, role, locked, response })));
        checked++;
      }
    }
    expect(checked).toBe(8);
  });

  it.skipIf(!HAS_DB)("O-2 RB7-O8 an open-round redraw keeps each court's stream link and its own match format, as an americano's redraw does", async () => {
    let checked = 0;
    for (const mode of ["mexicano", "americano"] as const) {
      const r = await truthRig({ mode, players: 9, rounds: 3 });
      await playRoundGeneric(r, 1);
      if (mode === "mexicano") await generateStageFixtures(r.auth, r.stageId);
      await sql`update fixtures set stream_url = 'https://example.com/court-' || seq_in_round, rules_override = jsonb_build_object('court', seq_in_round)
                 where stage_id = ${r.stageId} and round_no = 2`;
      const kept = () => sql<{ seq_in_round: number; stream_url: string | null; rules_override: unknown }[]>`
        select seq_in_round, stream_url, rules_override from fixtures where stage_id = ${r.stageId} and round_no = 2 order by seq_in_round`;
      const before = [...(await kept())];
      expect(before.length, "premise: two courts").toBe(2);
      const leaver = (await rowsOf(r.stageId)).find((x) => x.round_no === 2)!.home[0]!;
      await withdrawEntrantCascade(r.auth, r.ids[r.persons.indexOf(leaver)]!);
      expect(seatedIn(await rowsOf(r.stageId), 2).has(leaver), "premise: drawn again without her").toBe(false);
      expect([...(await kept())], mode).toEqual(before);
      checked++;
    }
    expect(checked).toBe(2);
  });
});

describe("T15 fix round 2: presence over an undone call and a return with no gap (re-review B-2, B-9)", () => {
  it.skipIf(!HAS_DB)("B-2 RB7-O8 a leave before the round her last return began (the call that started it undone) reopens that gap", async () => {
    // She is out after round 2 and back before round 4. Round 4 counts as started only through a live Match Day call; she is withdrawn while
    // it stands, the call is undone, she is reinstated and leaves again: round 4 never began, so she is out since round 2.
    // differential: today that last leave is recorded after round 3, before the return at 4, and the table's reader throws (an unnamed 500).
    const r = await truthRig({ players: 9, rounds: 6 });
    const her = r.persons[0]!;
    await playRoundGeneric(r, 1);
    await playRoundGeneric(r, 2);
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    await playRoundGeneric(r, 3);
    await patchEntrant(r.auth, r.ids[0]!, { status: "registered" });
    expect(await stintsOf(r.stageId, her), "premise: back before round 4").toMatchObject({ left_after_round: 2, returned_before_round: 4 });
    const called = (await rowsOf(r.stageId)).find((x) => x.round_no === 4)!;
    const [venue] = await sql<{ id: string }[]>`insert into venues (org_id, name) values (${r.auth.orgId}, 'Club') returning id`;
    const [court] = await sql<{ id: string }[]>`insert into courts (org_id, venue_id, name) values (${r.auth.orgId}, ${venue!.id}, 'Court 1') returning id`;
    await sql`update fixtures set court_id = ${court!.id}, venue_id = ${venue!.id} where id = ${called.id}`;
    await callFixtureToCourt(r.auth, called.id, court!.id);
    await patchEntrant(r.auth, r.ids[0]!, { status: "withdrawn" });
    expect(await stintsOf(r.stageId, her), "premise: the second leave kept both stints").toMatchObject({ left_after_round: 4, earlier_gaps: [[2, 4]] });
    await undoCall(r.auth, called.id);
    await patchEntrant(r.auth, r.ids[0]!, { status: "registered" });
    expect(await stintsOf(r.stageId, her), "premise: no gap, the leave cleared").toMatchObject({ left_after_round: null, earlier_gaps: [[2, 4]] });
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    expect(await stintsOf(r.stageId, her), "nothing of the return was played: out after round 2").toMatchObject({
      joined_before_round: 1, left_after_round: 2, returned_before_round: null, earlier_gaps: [],
    });
    const rows = await rowsOf(r.stageId);
    for (const n of [4, 5, 6]) expect(seatedIn(rows, n).has(her), `round ${n}`).toBe(false);
    expect((await americanoView(r.auth, r.stageId)).leaderboard.length, "the table reads").toBe(9);
    // And back once more: the gap is one gap, from round 2.
    await patchEntrant(r.auth, r.ids[0]!, { status: "registered" });
    expect(await stintsOf(r.stageId, her)).toMatchObject({ left_after_round: 2, returned_before_round: 4, earlier_gaps: [] });
  });

  it.skipIf(!HAS_DB)("B-9 RB7-B9 a return before another round is played missed nothing: her baseline is what it was", async () => {
    // Five on one court, rounds 1-4: she is the one who has not sat. Out after round 4 and back before round 5: she missed no round, so her
    // rotation is still her own (0) and round 5's seat out is hers. differential: today the return raises her baseline to the field's fewest (1).
    const r = await truthRig({ players: 5, rounds: 8, stageConfig: { courtCount: 1 } });
    for (let n = 1; n <= 4; n++) await playRoundGeneric(r, n);
    const sat4 = satOuts(await rowsOf(r.stageId), r.persons, 4);
    const at = r.persons.findIndex((p) => sat4.get(p) === 0);
    expect(at, "premise: one of the five has not sat in rounds 1-4").toBeGreaterThanOrEqual(0);
    const her = r.persons[at]!;
    const before = await stintsOf(r.stageId, her);
    await withdrawEntrantCascade(r.auth, r.ids[at]!);
    expect(await stintsOf(r.stageId, her), "premise: the leave is recorded").toMatchObject({ left_after_round: 4 });
    await patchEntrant(r.auth, r.ids[at]!, { status: "registered" });
    expect(await stintsOf(r.stageId, her), "as if she had never left").toEqual(before);
    expect(seatedIn(await rowsOf(r.stageId), 5).has(her), "RB7-B1: round 5's sit-out is the one who has not sat").toBe(false);
  });
});

describe("T15 fix round 2: every door out between Generate and Start (re-review O-1) and the bare PATCH's order (B-3)", () => {
  // A drawn americano or mexicano is never regenerated, at Start or by Generate, so each door that takes a player out of the field before Start
  // must draw the rounds again without her. `withdrawEntrantCascade` did; these two wrote the entrant alone.
  const DOORS = ["the registrant's own withdrawal", "the organiser's Delete"] as const;
  for (const door of DOORS) {
    it.skipIf(!HAS_DB)(`O-1 RB7-O8 ${door} after Generate and before Start draws every round again without her, in both modes`, async () => {
      // differential: today her entrant goes and her pairs stay: she is seated on Saturday though she withdrew on Friday.
      let checked = 0;
      for (const mode of ["americano", "mexicano"] as const) {
        const r = await truthRig({ mode, players: 8, rounds: 4, generate: false, start: false });
        const { registration, access_token } = await seedRegistration(r.competitionId, r.divisionId, { fee_cents: 0, currency: "eur", payment_method: "offline" }, {
          displayName: "Reg Nine",
          players: [{ name: "Reg Nine" }],
        });
        const entrantId = (await confirmRegistration(r.auth, registration.id)).entrant_id!;
        const her = await personOfEntrant(entrantId);
        await generateStageFixtures(r.auth, r.stageId);
        // The draw decides who sits round 1; a mexicano has drawn no other round. Someone seated must leave, so take the seat out of the draw's hands.
        const drawn = await rowsOf(r.stageId);
        const everywhere = [...new Set(drawn.map((x) => x.round_no))].some((n) => seatedIn(drawn, n).has(her));
        if (!everywhere) {
          const [c] = drawn;
          await sql`update entrant_members set person_id = ${her} where entrant_id = ${c!.home_entrant_id} and person_id = ${c!.home[0]!}`;
        }
        expect(seatedInAny(await rowsOf(r.stageId), her), `${mode}: premise - she is seated`).toBe(true);
        const barriers = async () => Number((await sql<{ n: string }[]>`select count(*) as n from division_events where division_id = ${r.divisionId} and type = 'americano_redraw'`)[0]!.n);
        expect(await barriers(), `${mode}: premise - never redrawn`).toBe(0);
        if (door === "the organiser's Delete") await deleteEntrant(r.auth, entrantId);
        else await withdrawRegistrationPublic(registration.id, access_token);
        expect(seatedInAny(await rowsOf(r.stageId), her), `${mode}: seated nowhere`).toBe(false);
        expect((await presenceOf(r.stageId, her))[0], `${mode}: left before round 1`).toMatchObject({ joined_before_round: 1, left_after_round: 0 });
        expect(await barriers(), `${mode}: one redraw`).toBe(1);
        // A second call changes nothing.
        if (door !== "the organiser's Delete") await withdrawRegistrationPublic(registration.id, access_token);
        expect(await barriers(), `${mode}: still one`).toBe(1);
        await startDivision(r.auth, r.divisionId);
        const rows = await rowsOf(r.stageId);
        expect([seatedInAny(rows, her), seatedIn(rows, 1).size], `${mode}: the night starts with the eight on two courts`).toEqual([false, 8]);
        expect((await americanoView(r.auth, r.stageId)).leaderboard.map((l) => l.person_id), `${mode}: off the table`).not.toContain(her);
        checked++;
      }
      expect(checked).toBe(2);
    });
  }

  it.skipIf(!HAS_DB)("B-3 a bare withdrawn whose other field is refused changes nothing: no leave, no redraw, still in the field", async () => {
    // differential: today the leave and the redraw commit first, then the roster is refused: active, recorded as left, seated nowhere.
    const r = await truthRig({ players: 8, rounds: 4 });
    await playRoundGeneric(r, 1);
    const before = await rowsOf(r.stageId);
    const err = await refused(patchEntrant(r.auth, r.ids[0]!, { status: "withdrawn", members: [{ person_id: r.persons[1]!, is_captain: false, roles: [] }] }));
    // T15 fix round 2: a started session's entry keeps its player, so the roster is refused by that name before the person is looked for elsewhere.
    expect([err.status, err.code], "premise: the other field is what is refused").toEqual([422, "AMERICANO_ROSTER_LOCKED"]);
    expect(await rowsOf(r.stageId), "the rounds stand").toEqual(before);
    expect((await presenceOf(r.stageId, r.persons[0]!))[0]).toMatchObject({ left_after_round: null });
    const [e] = await sql<{ status: string }[]>`select status from entrants where id = ${r.ids[0]!}`;
    expect(["registered", "confirmed"]).toContain(e!.status);
    // The same body with a field that is taken: both land.
    await patchEntrant(r.auth, r.ids[0]!, { status: "withdrawn", display_name: "Gone Home" });
    const [after] = await sql<{ status: string; display_name: string }[]>`select status, display_name from entrants where id = ${r.ids[0]!}`;
    expect([after!.status, after!.display_name, seatedIn(await rowsOf(r.stageId), 2).has(r.persons[0]!)]).toEqual(["withdrawn", "Gone Home", false]);
  });

  it.skipIf(!HAS_DB)("B-3 a bare withdrawn waits for a live withdrawal or Reinstate of the same player (the cascade lock)", async () => {
    const r = await truthRig({ players: 8, rounds: 4 });
    await playRoundGeneric(r, 1);
    let release!: () => void;
    const held = new Promise<void>((res) => (release = res));
    let entered!: () => void;
    const inside = new Promise<void>((res) => (entered = res));
    const holder = withCascadeLock(r.auth.orgId, r.divisionId, r.ids[0]!, async () => {
      entered();
      await held;
    });
    await inside;
    const order: string[] = [];
    const patch = patchEntrant(r.auth, r.ids[0]!, { status: "withdrawn" }).then(() => order.push("patched"));
    await new Promise((res) => setTimeout(res, 1_500));
    const during = (await presenceOf(r.stageId, r.persons[0]!))[0];
    order.push("released");
    release();
    await Promise.all([holder, patch]);
    expect(order, "the PATCH finished only after the holder let go").toEqual(["released", "patched"]);
    expect(during, "nothing written while the lock was held").toMatchObject({ left_after_round: null });
    expect((await presenceOf(r.stageId, r.persons[0]!))[0], "then the leave").toMatchObject({ left_after_round: 1 });
  });

  it.skipIf(!HAS_DB)("B-3 two bare withdrawns at once record one leave and draw once, in both modes", async () => {
    // A mexicano's open round has no "already so" answer: a second redraw deletes and draws its courts again. Both PATCHes read her in the
    // field before either holds the lock (the lock is held here until they have), so only the read UNDER it tells the second she is gone.
    let checked = 0;
    for (const mode of ["americano", "mexicano"] as const) {
      const r = await truthRig({ mode, players: 9, rounds: 4 });
      await playRoundGeneric(r, 1);
      if (mode === "mexicano") await generateStageFixtures(r.auth, r.stageId);
      const drawn = await rowsOf(r.stageId);
      const seat = r.persons.findIndex((p) => seatedIn(drawn, 2).has(p));
      const redraws = async () => Number((await sql<{ n: string }[]>`select count(*) as n from division_events where division_id = ${r.divisionId} and type = 'americano_redraw'`)[0]!.n);
      let release!: () => void;
      const held = new Promise<void>((res) => (release = res));
      let entered!: () => void;
      const inside = new Promise<void>((res) => (entered = res));
      const holder = withCascadeLock(r.auth.orgId, r.divisionId, r.ids[seat]!, async () => {
        entered();
        await held;
      });
      await inside;
      const both = [0, 1].map(() => patchEntrant(r.auth, r.ids[seat]!, { status: "withdrawn" }));
      await new Promise((res) => setTimeout(res, 1_000));
      expect(await redraws(), `${mode}: premise - both wait`).toBe(0);
      release();
      await Promise.all([holder, ...both]);
      expect(await redraws(), `${mode}: one redraw for the two`).toBe(1);
      expect((await presenceOf(r.stageId, r.persons[seat]!))[0], mode).toMatchObject({ left_after_round: 1 });
      checked++;
    }
    expect(checked).toBe(2);
  });
});
