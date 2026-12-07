// W7a app PR B Task 7 (X-AM-1 ... X-AM-5; RB7-A3–A6, A5a, A8, A9, B1, B2, B7, B9, E1, E3, E8, E14): Generate on the engine-12 americano
// draw, through the real doors, and V580 `americano_presence` - who is in the session's field, by round.
//
// EXPECTED VALUES are the rulebook's (rulebook-W7-americano-mexicano-ladder.md §2-§5) and the engine's own declarations
// (`AMERICANO_MAX_PLAYERS`), worked beside each case from the field, the courts and the rounds - never read back from the app's code:
//   - a round seats c* = min(courts, floor(players / 4)) courts (A9), so a session stores c* × R matches;
//   - the players a round does not seat sit (players − 4c*), and over a balanced session each sits the same number of rounds (B1, B2);
//   - a partnership is one pair on one side of one match; the cases below that the rulebook pins as repeat-free (A4 8/2/7, A3 9/2/9, A6 8/2/5,
//     A5a 12/2/11) count every partnership distinct.
// Who sits where is read from the STORED fixtures (their entrants' members), never from the draw function.
//
// R27: the empty case first (E1: 0 players), a second Generate and a Rebuild before Start (A8), another org (RLS), the stage deleted
// (B9 cleanup), a person merge, another sport (badminton 8/2/7).
import { afterAll, describe, expect, it } from "vitest";
import { AMERICANO_MAX_PLAYERS } from "@seazn/engine/scheduling";
import { sql, withTenant } from "@/lib/db";
import { AMERICANO_NEEDS_COURT_EN, AMERICANO_ROUNDS_INVALID_EN } from "@/lib/americano-setup-refusals";
import { v1 } from "@/server/api-v1/http";
import { CreateStages } from "@/server/api-v1/schemas";
import { americanoView } from "../americano";
import { createEntrants } from "../entrants";
import { mergePersons, reverseMerge } from "../person-merge";
import { startDivision } from "../schedule";
import { createStages, deleteStage, drawNextMexicanoRound, generateStageFixtures, rebuildStageFixtures } from "../stages";
import { putRegistrationSettings, publicRegistrationInfo } from "../registrations";
import { submitRegistrationGroup } from "../registration-submit";
import { SETTINGS_BASE, asOwner, rig as regRig, seedOrg as seedRegOrg, seedRegistration } from "./_registration-fixtures";
import { fixturesOf, playGeneric, playRoundGeneric, truthRig, type TruthRig } from "./_americano-truth-rig";
import { randomUUID } from "node:crypto";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

interface PresenceRead {
  person_id: string;
  joined_before_round: number;
  sit_out_baseline: number;
  left_after_round: number | null;
}
const presenceOf = (stageId: string) =>
  sql<PresenceRead[]>`
    select person_id, joined_before_round, sit_out_baseline, left_after_round from americano_presence where stage_id = ${stageId} order by person_id`;

/** Each stored match: its round and its two pairs (person ids, sorted), read off the entrants' members. */
interface Side {
  round: number;
  court: number;
  home: string[];
  away: string[];
}
async function sidesOf(stageId: string): Promise<Side[]> {
  return sql<Side[]>`
    select f.round_no as round, f.seq_in_round as court,
           array(select em.person_id from entrant_members em where em.entrant_id = f.home_entrant_id order by em.person_id) as home,
           array(select em.person_id from entrant_members em where em.entrant_id = f.away_entrant_id order by em.person_id) as away
      from fixtures f where f.stage_id = ${stageId} order by f.round_no, f.seq_in_round`;
}

/** The session's shape, counted off the stored matches: partnerships (distinct, repeated), and each player's sits and games. */
function shapeOf(sides: readonly Side[], players: readonly string[], rounds: number) {
  const partnerships = sides.flatMap((s) => [s.home.join("+"), s.away.join("+")]);
  const sits = new Map(players.map((p) => [p, 0]));
  const games = new Map(players.map((p) => [p, 0]));
  for (let r = 1; r <= rounds; r++) {
    const seated = new Set(sides.filter((s) => s.round === r).flatMap((s) => [...s.home, ...s.away]));
    for (const p of players) {
      if (seated.has(p)) games.set(p, games.get(p)! + 1);
      else sits.set(p, sits.get(p)! + 1);
    }
  }
  const sitsPerRound = Array.from({ length: rounds }, (_, i) => {
    const seated = new Set(sides.filter((s) => s.round === i + 1).flatMap((s) => [...s.home, ...s.away]));
    return players.filter((p) => !seated.has(p)).length;
  });
  return {
    matches: sides.length,
    partnerships: partnerships.length,
    distinct: new Set(partnerships).size,
    sits: [...new Set(sits.values())].sort(),
    games: [...new Set(games.values())].sort(),
    sitsPerRound: [...new Set(sitsPerRound)],
    everyPairTwo: sides.every((s) => s.home.length === 2 && s.away.length === 2),
  };
}

/** The rulebook's courts in play (A9): as many as the field fills, at most the courts set. */
const cStar = (players: number, courts: number) => Math.min(courts, Math.floor(players / 4));

async function expectRefused(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("expected the statement to be refused");
}

/** The route's envelope for a usecase call: status and the error the client reads. */
async function routed(fn: () => Promise<unknown>) {
  const res = await v1(fn);
  const json = (await res.json()) as { error?: { code: string; message: string; field?: string; max?: number; entrants?: number } };
  return { status: res.status, error: json.error };
}

async function addPlayer(r: TruthRig, name: string, seed: number): Promise<{ person: string; entrant: string }> {
  const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${r.auth.orgId}, ${name}, ${sql.json({})}) returning id`;
  const [e] = await createEntrants(r.auth, r.divisionId, [
    { kind: "individual", display_name: name, seed, members: [{ person_id: p!.id, is_captain: false, roles: [] }] },
  ] as never);
  return { person: p!.id, entrant: e!.id };
}

/** A player in the field written by SQL, past every door (none of the add door's seating or presence). */
async function insertPlayer(r: TruthRig, name: string, seed: number): Promise<{ person: string; entrant: string }> {
  const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${r.auth.orgId}, ${name}, ${sql.json({})}) returning id`;
  const [e] = await sql<{ id: string }[]>`
    insert into entrants (org_id, division_id, kind, display_name, seed, status) values (${r.auth.orgId}, ${r.divisionId}, 'individual', ${name}, ${seed}, 'registered') returning id`;
  await sql`insert into entrant_members (entrant_id, person_id, org_id) values (${e!.id}, ${p!.id}, ${r.auth.orgId})`;
  return { person: p!.id, entrant: e!.id };
}

describe("W7a-B T7: Generate draws the engine-12 americano and records round 1's field (V580)", () => {
  it.skipIf(!HAS_DB)("RB7-E1 Generate on 0 players writes no presence row and answers STAGE_NOT_READY", async () => {
    const r = await truthRig({ players: 0, generate: false, start: false });
    const got = await routed(() => generateStageFixtures(r.auth, r.stageId));
    expect([got.status, got.error?.code]).toEqual([422, "STAGE_NOT_READY"]);
    expect(got.error).toMatchObject({ reason: "americano_too_few_players", players: 0 });
    expect(await presenceOf(r.stageId)).toEqual([]);
    expect(await sidesOf(r.stageId)).toEqual([]);
  });

  it.skipIf(!HAS_DB)("X-AM-1 RB7-A4 8/2/7: 14 rows, 28 distinct partner pairs, 0 byes; round 1's field is the eight, from round 1", async () => {
    // 8 players on 2 courts seat everyone (c* = 2): 7 rounds × 2 = 14 matches, 28 partnerships = C(8,2) = 28, every one distinct
    // (each player partners each other player exactly once, A4), nobody sits.
    const r = await truthRig({ players: 8, rounds: 7, start: false });
    const shape = shapeOf(await sidesOf(r.stageId), r.persons, 7);
    expect(shape).toEqual({ matches: 14, partnerships: 28, distinct: 28, sits: [0], games: [7], sitsPerRound: [0], everyPairTwo: true });
    // V580: Generate wrote round 1's field - the eight, each {joined_before_round 1, baseline 0, never left}.
    expect(await presenceOf(r.stageId)).toEqual(
      [...r.persons].sort().map((person_id) => ({ person_id, joined_before_round: 1, sit_out_baseline: 0, left_after_round: null })),
    );
  });

  it.skipIf(!HAS_DB)("RB7-A3 9/2/9: 36 pairs, each sits once", async () => {
    // differential: observation 3 - nine players on two courts: 8 seated, 1 sits a round; 9 rounds × 4 = 36 partnerships = C(9,2), all
    // distinct, and the nine sits fall one to each player.
    const r = await truthRig({ players: 9, rounds: 9, start: false });
    const shape = shapeOf(await sidesOf(r.stageId), r.persons, 9);
    expect(shape).toEqual({ matches: 18, partnerships: 36, distinct: 36, sits: [1], games: [8], sitsPerRound: [1], everyPairTwo: true });
    expect((await presenceOf(r.stageId)).length, "the sitter of round 1 is in its field too").toBe(9);
  });

  it.skipIf(!HAS_DB)("X-AM-2 RB7-A6 8/2/5: 20 pairs, 0 repeats", async () => {
    const r = await truthRig({ players: 8, rounds: 5, start: false });
    const shape = shapeOf(await sidesOf(r.stageId), r.persons, 5);
    expect([shape.matches, shape.partnerships, shape.distinct]).toEqual([10, 20, 20]);
  });

  it.skipIf(!HAS_DB)("X-AM-3 RB7-A5a 12/2/11: 4 sit out each round, 0 repeat partners", async () => {
    // 12 players, 2 courts: 8 seated, 12 − 8 = 4 sit each round; 11 rounds × 4 = 44 partnerships ≤ C(12,2) = 66, so none repeats.
    const r = await truthRig({ players: 12, rounds: 11, start: false });
    const shape = shapeOf(await sidesOf(r.stageId), r.persons, 11);
    expect([shape.matches, shape.sitsPerRound, shape.partnerships, shape.distinct]).toEqual([22, [4], 44, 44]);
  });

  it.skipIf(!HAS_DB)("X-AM-5 RB7-B1 B2 6/1/6 each sits twice; 5/1/5 each plays 4", async () => {
    // differential: observation 4 - one court seats four. Six players, six rounds: 2 sit a round, 12 sits ⇒ 2 each (B1, B2), 4 games each.
    // Five players, five rounds: 1 sits a round ⇒ 1 each ⇒ 5 − 1 = 4 games each.
    const six = await truthRig({ players: 6, rounds: 6, start: false, stageConfig: { courtCount: 1 } });
    const s6 = shapeOf(await sidesOf(six.stageId), six.persons, 6);
    expect([s6.matches, s6.sitsPerRound, s6.sits, s6.games]).toEqual([6, [2], [2], [4]]);
    const five = await truthRig({ players: 5, rounds: 5, start: false, stageConfig: { courtCount: 1 } });
    const s5 = shapeOf(await sidesOf(five.stageId), five.persons, 5);
    expect([s5.matches, s5.sitsPerRound, s5.sits, s5.games]).toEqual([5, [1], [1], [4]]);
    expect([(await presenceOf(six.stageId)).length, (await presenceOf(five.stageId)).length]).toEqual([6, 5]);
  });

  it.skipIf(!HAS_DB)("RB7-A9 Σ rows = c* × R, c* = min(courts, floor(players / 4)) - including courts the field cannot fill", async () => {
    const cases: [players: number, courts: number, rounds: number][] = [
      [8, 2, 3],
      [7, 2, 3], // c* = 1: the second court has no four
      [12, 4, 2], // c* = 3 of 4 courts set
      [4, 1, 2],
    ];
    let checked = 0;
    for (const [players, courtCount, rounds] of cases) {
      const r = await truthRig({ players, rounds, start: false, stageConfig: { courtCount } });
      expect((await sidesOf(r.stageId)).length, `${players}/${courtCount}/${rounds}`).toBe(cStar(players, courtCount) * rounds);
      checked++;
    }
    expect(checked).toBe(cases.length);
  });

  it.skipIf(!HAS_DB)("badminton 8/2/7: the same session on another sport (pairs, no byes, round 1's field recorded)", async () => {
    const r = await truthRig({ players: 8, rounds: 7, start: false, sport: "badminton", variant: "bwf" });
    const shape = shapeOf(await sidesOf(r.stageId), r.persons, 7);
    expect([shape.matches, shape.distinct, shape.sitsPerRound]).toEqual([14, 28, [0]]);
    expect((await presenceOf(r.stageId)).length).toBe(8);
  });

  it.skipIf(!HAS_DB)("RB7-A8 Generate twice before Start stores the same draw, and the second writes no field over the first", async () => {
    const r = await truthRig({ players: 9, rounds: 3, start: false });
    const first = await sidesOf(r.stageId);
    const stamps = () => sql<{ person_id: string; updated_at: Date }[]>`select person_id, updated_at from americano_presence where stage_id = ${r.stageId} order by person_id`;
    const field = await presenceOf(r.stageId);
    const written = await stamps();
    expect(first.length, "premise: drawn").toBe(cStar(9, 2) * 3);
    expect(field.length, "premise: round 1's field recorded").toBe(9);
    await generateStageFixtures(r.auth, r.stageId);
    expect(await sidesOf(r.stageId), "a second Generate stores the same draw").toEqual(first);
    expect(await presenceOf(r.stageId), "and the same field").toEqual(field);
    expect(await stamps(), "not rewritten: the rounds stored were drawn with the first field").toEqual(written);
    // Rebuild is not an americano's (STAGE_NOT_ROOT): round 1 is drawn once, so its field is written once.
    const rebuild = await routed(() => rebuildStageFixtures(r.auth, r.stageId));
    expect([rebuild.status, rebuild.error?.code]).toEqual([422, "STAGE_NOT_ROOT"]);
    expect(await stamps()).toEqual(written);
  });
});

describe("W7a-B T7: the field by round (RB7-B7, B9) - the table and the mexicano draw read V580", () => {
  it.skipIf(!HAS_DB)("RB7-B7 a person absent from round 1 has no bye before joined_before_round", async () => {
    // 8 players, 2 courts, 3 rounds, all drawn at Generate (one instant). After Start, Ida and Jon are written into the field by SQL and
    // seated in no round (app PR B Task 8: the add door now seats a late player by a redraw and writes their row, americano-redraw-db;
    // this pins the READER over rows the door does not write). Ida's presence row says she is in the field from round 3; Jon has none.
    // Ida: rounds 1-2 missed (neither a bye nor a credit), round 3 sat ⇒ 1 bye.
    // Jon: no row ⇒ read by time (PR A's reading): he joined after every round's draw ⇒ in the field from round 4 ⇒ 0 byes.
    // differential: by time alone Ida reads 0 byes, as Jon does.
    const r = await truthRig({ players: 8, rounds: 3 });
    const ida = await insertPlayer(r, "Ida", 9);
    const jon = await insertPlayer(r, "Jon", 10);
    await sql`
      insert into americano_presence (stage_id, person_id, org_id, joined_before_round, sit_out_baseline)
      values (${r.stageId}, ${ida.person}, ${r.auth.orgId}, 3, 0)`;
    for (let n = 1; n <= 3; n++) expect(await playRoundGeneric(r, n), `round ${n} played`).toBe(2);
    const rows = new Map((await americanoView(r.auth, r.stageId)).leaderboard.map((x) => [x.person_id, x]));
    expect([rows.get(ida.person)!.byes, rows.get(ida.person)!.games]).toEqual([1, 0]);
    expect([rows.get(jon.person)!.byes, rows.get(jon.person)!.games]).toEqual([0, 0]);
    // The eight on time sat nothing (8 on 2 courts).
    expect(r.persons.map((p) => rows.get(p)!.byes)).toEqual(Array(8).fill(0));
  });

  it.skipIf(!HAS_DB)("RB7-B9 a stored sit-out baseline changes who the mexicano draw sits (the draw reads presence)", async () => {
    // Mexicano, 5 players, 1 court: round 1 seats four, one sits. Round 1 is played 21-15 (the home pair wins).
    // Without a baseline the next sitter is among the four who played (fewest sit-outs), the lowest placed (RB7-M2) - a loser, never a
    // winner. Give the other winner and both losers a baseline of 3 (B9: a joiner's baseline counts as sits): the one winner left at
    // rotation 0 has the fewest and SITS round 2. differential: with no presence read, that winner plays round 2.
    const r = await truthRig({ mode: "mexicano", players: 5, rounds: 5, stageConfig: { courtCount: 1 } });
    const [c1] = (await sidesOf(r.stageId)).filter((s) => s.round === 1);
    const [f1] = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 1);
    const homeMembers = (await sql<{ person_id: string }[]>`select person_id from entrant_members where entrant_id = ${f1!.home}`).map((x) => x.person_id);
    expect([...homeMembers].sort(), "premise: the home side is the pair read").toEqual(c1!.home);
    await playGeneric(r.auth, f1!.id, 21, 15);
    const [w1, w2] = c1!.home;
    expect((await presenceOf(r.stageId)).length, "premise: Generate recorded round 1's five").toBe(5);
    const updated = await sql`
      update americano_presence set sit_out_baseline = 3 where stage_id = ${r.stageId} and person_id in ${sql([w2!, ...c1!.away])} returning person_id`;
    expect(updated.length).toBe(3);
    expect((await drawNextMexicanoRound(r.auth, r.stageId)).created, "round 2 drawn").toBe(1);
    const [c2] = (await sidesOf(r.stageId)).filter((s) => s.round === 2);
    const seated2 = [...c2!.home, ...c2!.away];
    expect(seated2, `the winner at rotation 0 (${w1}) sits round 2`).not.toContain(w1);
    expect([...seated2].sort(), "the other four play").toEqual(r.persons.filter((p) => p !== w1).sort());
  });

  it.skipIf(!HAS_DB)("RB7-B9 deleting the stage removes its presence rows (and only its own)", async () => {
    const r = await truthRig({ players: 8, rounds: 2, start: false });
    const other = await truthRig({ players: 8, rounds: 2, start: false });
    expect((await presenceOf(r.stageId)).length, "premise").toBe(8);
    await deleteStage(r.auth, r.stageId);
    expect(await presenceOf(r.stageId)).toEqual([]);
    expect((await presenceOf(other.stageId)).length, "another stage's rows stand").toBe(8);
  });

  it.skipIf(!HAS_DB)("a person merge carries the presence row to the survivor, and its reversal puts it back", async () => {
    const r = await truthRig({ players: 8, rounds: 2, start: false });
    const absorbed = r.persons[0]!;
    await sql`update americano_presence set sit_out_baseline = 2 where stage_id = ${r.stageId} and person_id = ${absorbed}`;
    const [s] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${r.auth.orgId}, 'Pad 1', ${sql.json({})}) returning id`;
    const survivor = s!.id;
    const merged = await mergePersons(r.auth, survivor, absorbed, { confirmedBy: r.auth.userId! });
    const after = await presenceOf(r.stageId);
    expect(after.find((p) => p.person_id === survivor), "the row moved, values kept").toEqual({ person_id: survivor, joined_before_round: 1, sit_out_baseline: 2, left_after_round: null });
    expect(after.some((p) => p.person_id === absorbed)).toBe(false);
    expect(after.length).toBe(8);
    await reverseMerge(r.auth, merged.merge_id, { confirmedBy: r.auth.userId! });
    const back = await presenceOf(r.stageId);
    expect(back.find((p) => p.person_id === absorbed)).toEqual({ person_id: absorbed, joined_before_round: 1, sit_out_baseline: 2, left_after_round: null });
    expect(back.some((p) => p.person_id === survivor)).toBe(false);
  });
});

describe("W7a-B T7: RB7-B9 another org cannot select/insert/update/delete presence (RLS)", () => {
  async function pair() {
    const v = await truthRig({ players: 4, rounds: 1, start: false });
    const o = await truthRig({ players: 4, rounds: 1, start: false });
    return { v, o };
  }

  it.skipIf(!HAS_DB)("select: their own org reads its rows; another org reads none of the victim's", async () => {
    const { v, o } = await pair();
    const mine = await withTenant(v.auth.orgId, (tx) => tx`select person_id from americano_presence where stage_id = ${v.stageId}`);
    expect(mine.length, "positive control").toBe(4);
    const theirs = await withTenant(o.auth.orgId, (tx) => tx`select person_id from americano_presence where stage_id = ${v.stageId}`);
    expect(theirs.length).toBe(0);
    const all = await withTenant(o.auth.orgId, (tx) => tx<{ stage_id: string }[]>`select stage_id from americano_presence`);
    expect(new Set(all.map((x) => x.stage_id)), "a bare read sees only its own").toEqual(new Set([o.stageId]));
  });

  it.skipIf(!HAS_DB)("insert: an all-own row is admitted; the victim's stage, person or org id is refused, one conjunct at a time", async () => {
    const { v, o } = await pair();
    const insert = (stageId: string, personId: string, orgId: string) =>
      withTenant(o.auth.orgId, (tx) => tx`
        insert into americano_presence (stage_id, person_id, org_id, joined_before_round) values (${stageId}, ${personId}, ${orgId}, 2)`);
    const [own] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${o.auth.orgId}, 'Late', ${sql.json({})}) returning id`;
    const [victimPerson] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${v.auth.orgId}, 'Victim late', ${sql.json({})}) returning id`;
    await insert(o.stageId, own!.id, o.auth.orgId);
    expect((await presenceOf(o.stageId)).length, "premise: an all-own insert is admitted").toBe(5);
    const refusals: [string, () => Promise<unknown>][] = [
      ["victim stage + victim person, own org id", () => insert(v.stageId, victimPerson!.id, o.auth.orgId)],
      ["own stage + own person under the VICTIM's org id (org conjunct)", () => insert(o.stageId, own!.id, v.auth.orgId)],
      ["VICTIM stage + own person, own org id (stage conjunct)", () => insert(v.stageId, own!.id, o.auth.orgId)],
      ["own stage + VICTIM person, own org id (person conjunct)", () => insert(o.stageId, victimPerson!.id, o.auth.orgId)],
    ];
    let checked = 0;
    for (const [label, attempt] of refusals) {
      expect(String(await expectRefused(attempt())), label).toMatch(/row-level security/);
      checked++;
    }
    expect(checked).toBe(4);
    expect((await presenceOf(v.stageId)).length, "the victim's field untouched").toBe(4);
  });

  it.skipIf(!HAS_DB)("update: their own org updates its row; another org's update reaches none of the victim's, nor moves its own onto them", async () => {
    const { v, o } = await pair();
    // Positive control: the org's own update lands (the update policy admits it).
    const own = await withTenant(o.auth.orgId, (tx) => tx`update americano_presence set sit_out_baseline = 1 where stage_id = ${o.stageId} returning person_id`);
    expect(own.length, "positive control: an own update").toBe(4);
    const hit = await withTenant(o.auth.orgId, (tx) => tx`update americano_presence set sit_out_baseline = 9 where stage_id = ${v.stageId} returning person_id`);
    expect(hit.length).toBe(0);
    // Bare (no WHERE, no RETURNING): only the UPDATE policy's USING stands between it and the victim's rows.
    await withTenant(o.auth.orgId, (tx) => tx`update americano_presence set sit_out_baseline = 7`);
    expect((await presenceOf(v.stageId)).map((p) => p.sit_out_baseline), "the victim's rows unchanged").toEqual([0, 0, 0, 0]);
    expect((await presenceOf(o.stageId)).map((p) => p.sit_out_baseline), "their own took it").toEqual([7, 7, 7, 7]);
    // WITH CHECK: their own row moved onto the victim's org or stage is refused.
    const onto = o.persons[0]!;
    const toOrg = await expectRefused(withTenant(o.auth.orgId, (tx) => tx`update americano_presence set org_id = ${v.auth.orgId} where person_id = ${onto}`));
    expect(String(toOrg), "org conjunct").toMatch(/row-level security/);
    const toStage = await expectRefused(withTenant(o.auth.orgId, (tx) => tx`update americano_presence set stage_id = ${v.stageId} where person_id = ${onto}`));
    expect(String(toStage), "stage conjunct").toMatch(/row-level security|foreign key/);
  });

  it.skipIf(!HAS_DB)("delete: another org's delete removes none of the victim's rows; a bare delete takes only its own", async () => {
    const { v, o } = await pair();
    const hit = await withTenant(o.auth.orgId, (tx) => tx`delete from americano_presence where stage_id = ${v.stageId} returning person_id`);
    expect(hit.length).toBe(0);
    await withTenant(o.auth.orgId, (tx) => tx`delete from americano_presence`);
    expect((await presenceOf(o.stageId)).length, "their own rows went (positive control)").toBe(0);
    expect((await presenceOf(v.stageId)).length, "the victim's stand").toBe(4);
  });
});

describe("W7a-B T7: setup refused by name before the engine (RB7-E3, E8, E14)", () => {
  async function emptyDivision() {
    const r = await truthRig({ players: 0, generate: false, start: false });
    return r;
  }
  const americano = (config: Record<string, unknown>) => ({ seq: 2, kind: "americano", name: "Session", progression: null, config: { mode: "americano", ...config } });

  it.skipIf(!HAS_DB)("RB7-E3 courtCount 0 refused at create AMERICANO_NEEDS_COURT", async () => {
    const r = await emptyDivision();
    let checked = 0;
    for (const mode of ["americano", "mexicano"]) {
      const got = await routed(() => createStages(r.auth, r.divisionId, CreateStages.parse(americano({ mode, courtCount: 0, rounds: 5 }))));
      expect([got.status, got.error?.code, got.error?.message, got.error?.field], mode).toEqual([422, "AMERICANO_NEEDS_COURT", AMERICANO_NEEDS_COURT_EN, "config.courtCount"]);
      checked++;
    }
    expect(checked).toBe(2);
    expect((await sql`select id from stages where division_id = ${r.divisionId}`).length, "nothing written beyond the rig's own stage").toBe(1);
  });

  it.skipIf(!HAS_DB)("RB7-E8 rounds 0 refused AMERICANO_ROUNDS_INVALID; a Swiss's rounds 0 stays the generic VALIDATION", async () => {
    const r = await emptyDivision();
    const got = await routed(() => createStages(r.auth, r.divisionId, CreateStages.parse(americano({ courtCount: 2, rounds: 0 }))));
    expect([got.status, got.error?.code, got.error?.message, got.error?.field]).toEqual([422, "AMERICANO_ROUNDS_INVALID", AMERICANO_ROUNDS_INVALID_EN, "config.rounds"]);
    // Both at once: the court is named first (the engine's own order, americano_needs_court before round_range_invalid).
    const both = await routed(() => createStages(r.auth, r.divisionId, CreateStages.parse(americano({ courtCount: 0, rounds: 0 }))));
    expect(both.error?.code).toBe("AMERICANO_NEEDS_COURT");
    const swiss = await routed(() => createStages(r.auth, r.divisionId, CreateStages.parse({ seq: 2, kind: "swiss", name: "S", progression: null, config: { rounds: 0 } })));
    expect([swiss.status, swiss.error?.code], "the americano's names are its own").toEqual([400, "VALIDATION"]);
    // A valid americano still creates (positive control).
    const ok = await routed(() => createStages(r.auth, r.divisionId, CreateStages.parse(americano({ courtCount: 1, rounds: 1 }))));
    expect(ok.status, JSON.stringify(ok.error)).toBeLessThan(300);
  });

  it.skipIf(!HAS_DB)("RB7-E14 a 33rd entrant cannot Generate (FORMAT_TOO_MANY_ENTRANTS, before the engine), nor be created over", async () => {
    expect(AMERICANO_MAX_PLAYERS, "premise: the engine's cap").toBe(32);
    const r = await truthRig({ players: AMERICANO_MAX_PLAYERS, generate: false, start: false, stageConfig: { courtCount: 8, rounds: 2 } });
    await addPlayer(r, "Player 33", 33);
    const gen = await routed(() => generateStageFixtures(r.auth, r.stageId));
    expect([gen.status, gen.error?.code, gen.error?.max, gen.error?.entrants]).toEqual([422, "FORMAT_TOO_MANY_ENTRANTS", 32, 33]);
    // App PR B Task 10 (Task 7 m-6): each door names the americano, so the screen says the split-the-field guidance.
    expect((gen.error as { kind?: string } | undefined)?.kind, "Generate names the americano").toBe("americano");
    expect(await sidesOf(r.stageId), "nothing drawn").toEqual([]);
    expect(await presenceOf(r.stageId), "no field recorded").toEqual([]);
    // Start refuses the same field.
    const start = await routed(() => startDivision(r.auth, r.divisionId));
    expect([start.status, start.error?.code]).toEqual([422, "FORMAT_TOO_MANY_ENTRANTS"]);
    expect((start.error as { kind?: string } | undefined)?.kind, "Start names the americano").toBe("americano");
    // And an americano cannot be created as the format of a division of 33 players (the create door; the rig builds the roster first).
    const create = await routed(() => truthRig({ players: AMERICANO_MAX_PLAYERS + 1, generate: false, start: false }));
    expect([create.status, create.error?.code, create.error?.max, create.error?.entrants]).toEqual([422, "FORMAT_TOO_MANY_ENTRANTS", 32, 33]);
    expect((create.error as { kind?: string } | undefined)?.kind, "the create door names the americano").toBe("americano");
  });

  it.skipIf(!HAS_DB)("RB7-E14 the minted pairs are not players: 20 players Generate and Start though players + pairs pass 32", async () => {
    const r = await truthRig({ players: 20, rounds: 7, start: false });
    const [row] = await sql<{ pairs: number }[]>`select count(*)::int as pairs from entrants where division_id = ${r.divisionId} and kind = 'pair'`;
    expect(20 + row!.pairs, "premise: players and minted pairs together are past the cap").toBeGreaterThan(AMERICANO_MAX_PLAYERS);
    const start = await routed(() => startDivision(r.auth, r.divisionId));
    expect(start.status, JSON.stringify(start.error)).toBeLessThan(300);
  });

  it.skipIf(!HAS_DB)("RB7-E14 registration stops at 32: sign-up number 32 takes a place, number 33 waits", async () => {
    const { orgId, orgSlug, ownerId } = await seedRegOrg("pro");
    const owner = asOwner(orgId, ownerId);
    const { competition, division } = await regRig(owner);
    await createStages(owner, division.id, { seq: 1, name: "Session", progression: null, kind: "americano", config: { mode: "americano", courtCount: 2, rounds: 7 } } as never);
    await putRegistrationSettings(owner, division.id, { ...SETTINGS_BASE, payment_method: "offline", fee_cents: 0, capacity: null });
    const fees = { fee_cents: 0, currency: "gbp", payment_method: "offline" as const };
    for (let i = 0; i < AMERICANO_MAX_PLAYERS - 1; i++) await seedRegistration(competition.id, division.id, fees, { status: "confirmed", displayName: `Holder ${i + 1}` });
    const remaining = async () => (await publicRegistrationInfo(orgSlug, competition.slug)).divisions.find((d) => d.division_id === division.id)!.remaining;
    expect(await remaining(), "one place before the 32nd").toBe(1);
    const signUp = async () =>
      (
        await submitRegistrationGroup(
          { orgSlug, compSlug: competition.slug },
          {
            contact: { name: "Late Rep", email: `rep-${randomUUID().slice(0, 8)}@test.local` },
            privacy_consent: true,
            entries: [{ division_id: division.id, entrant_kind: "individual", players: [{ full_name: "Late Player" }], answers: {} }],
          },
        )
      ).entries[0]!.status;
    expect(["pending", "confirmed"], "sign-up number 32 takes a place").toContain(await signUp());
    expect(await remaining()).toBe(0);
    expect(await signUp(), "sign-up number 33").toBe("waitlisted");
  });
});

// App PR B Task 10 fix round 1 (I-3; closes T7's C1): the builder's drafts carry the courts the plan picked (as many as the players fill),
// never the template's fixed 2 - and Generate draws every round on them.
describe("W7a-B T10 I-3 Generate draws on the courts the builder picked", () => {
  const KNOBS = { qualified: 4, swissRounds: 5, poolCount: 2, legs: 1, standingsCarry: "none", thirdPlace: "shared", bracketReset: true } as const;
  const draftConfig = async (players: number, picked: number) => {
    const { formatStagesFor } = await import("@/lib/division-builder/format-choice");
    const [draft] = formatStagesFor("americano", KNOBS as never, players, picked);
    return draft!.config as Record<string, unknown>;
  };

  it.skipIf(!HAS_DB)("I-3 32 players on 8 picked courts: every round draws 8 courts; 12 on 6 picked: 3 (the players fill no more)", async () => {
    const cases: [players: number, picked: number, courts: number][] = [
      [32, 8, 8],
      [12, 6, 3],
      [12, 3, 3],
      [9, 1, 1],
    ];
    let checked = 0;
    for (const [players, picked, courts] of cases) {
      const config = await draftConfig(players, picked);
      expect(config.courtCount, `${players}/${picked}: the draft`).toBe(courts);
      const r = await truthRig({ players, rounds: 2, start: false, stageConfig: { courtCount: config.courtCount } });
      expect((await sql<{ c: Record<string, unknown> }[]>`select config as c from stages where id = ${r.stageId}`)[0]!.c.courtCount, "stored").toBe(courts);
      const fx = await fixturesOf(r.stageId);
      const perRound = [1, 2].map((round) => fx.filter((f) => f.round_no === round).length);
      expect(perRound, `${players} players, ${picked} picked: ${courts} courts a round`).toEqual([courts, courts]);
      checked++;
    }
    expect(checked).toBe(cases.length);
  });
});
