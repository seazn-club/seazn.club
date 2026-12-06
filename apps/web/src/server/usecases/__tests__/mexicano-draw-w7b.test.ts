// W7a app PR B Task 6 (X-MX-1 ... X-MX-5, X-AM-8 app side; RB7-M1–M4, B6 (326), B10, L4a (328), L6, O1, O7, E5, E6, E15 (327)): the
// mexicano draw, through the real doors (Generate, `drawNextMexicanoRound`), on the engine's ONE order and its `drawMexicanoRound`.
//
// EXPECTED VALUES are the rulebook's (rulebook-W7-americano-mexicano-ladder.md §5, §7, §8), hand-worked beside each case from the scores
// the test itself scripts (the order RB7-L1: points incl. credit, then diff, then matches won), or the reference family's mexicano model
// (`referenceMexicanoSeating`, written from the rulebook alone) - never the code under test. Who sits where is read from the stored
// fixtures. Where a place is shared, the rulebook leaves the split to the stored draw seed (L6), so those cases assert what holds for every
// seed (a set, a straddle) rather than one seed's answer.
//
// R27: the empty case first (E5: every player withdrawn), a second door press is PR A's (mexicano-next-round.test.ts RB7-M7), a withdrawn
// player is never in the draw (E6 case), another sport (badminton: E6).
import { afterAll, describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { drawMexicanoRound, type AmericanoRow } from "@seazn/engine/scheduling";
import en from "@/dictionaries/en/ui.json";
import { mexicanoDoor } from "@/lib/americano-door";
import { americanoErrorText } from "@/lib/americano-error";
import { americanoRowsOf, type StandingsRow } from "@/lib/americano-standings";
import { sql, withTenant } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";
import { stageActions, stageCounts } from "@/lib/stage-card/summaries";
import { POST as nextRoundRoute } from "@/app/api/v1/stages/[id]/next-round/route";
import { referenceMexicanoSeating } from "../../../../../../packages/reference/src/index.ts";
import { americanoView, mexicanoDrawInput } from "../americano";
import { recordAmericanoNoShow } from "../americano-off-script";
import { createApiKey } from "../api-keys";
import { createEntrants } from "../entrants";
import { drawNextMexicanoRound, generateStageFixtures, completeStage } from "../stages";
import { appendFixturesGenerated } from "../stages/helpers";
import { withdrawEntrantCascade } from "../withdrawal";
import { fixturesOf, playGeneric, truthRig, type TruthRig } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

const EN = en as Dict;
const msgEn = (key: MessageKey, vars?: Record<string, string | number>) => t(EN, key, vars);

interface Court {
  id: string;
  court: number;
  homeP: string[];
  awayP: string[];
}
async function membersOf(entrantId: string): Promise<string[]> {
  const rows = await sql<{ person_id: string }[]>`select person_id from entrant_members where entrant_id = ${entrantId} order by person_id`;
  return rows.map((r) => r.person_id);
}
async function courts(r: TruthRig, round: number): Promise<Court[]> {
  const out: Court[] = [];
  for (const f of (await fixturesOf(r.stageId)).filter((x) => x.round_no === round)) {
    out.push({ id: f.id, court: f.seq_in_round, homeP: await membersOf(f.home), awayP: await membersOf(f.away) });
  }
  return out;
}
/** A court's two pairs as sets, for an order-free comparison. */
const pairsOf = (c: Pick<Court, "homeP" | "awayP">) => [new Set(c.homeP), new Set(c.awayP)];
const samePairs = (c: Pick<Court, "homeP" | "awayP">, a: readonly string[], b: readonly string[]) =>
  (eq(c.homeP, a) && eq(c.awayP, b)) || (eq(c.homeP, b) && eq(c.awayP, a));
const eq = (x: readonly string[], y: readonly string[]) => x.length === y.length && x.every((p) => y.includes(p));
async function leaderboard(r: TruthRig): Promise<Map<string, StandingsRow>> {
  const view = await americanoView(r.auth, r.stageId);
  return new Map(view.leaderboard.map((row) => [row.person_id, row]));
}
/** The newest `fixtures_generated` row's recorded split runs (RB7-L6), or undefined when it records none. */
async function ledgerSplit(r: TruthRig): Promise<string[][] | undefined> {
  const [row] = await sql<{ split: string[][] | null }[]>`
    select payload -> 'split_by_draw_seed' as split from division_events
     where division_id = ${r.divisionId} and type = 'fixtures_generated' and payload ->> 'stage_id' = ${r.stageId}
     order by seq desc limit 1`;
  return row?.split ?? undefined;
}
async function fixtureCount(stageId: string): Promise<number> {
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from fixtures where stage_id = ${stageId}`;
  return n;
}
async function manageKey(r: TruthRig): Promise<string> {
  for (const feature of ["api.access", "api.write"]) {
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason)
      values (${r.auth.orgId}, ${feature}, true, 'W7a-B T6 test')
      on conflict (org_id, feature_key) do update set bool_value = true`;
  }
  await invalidateOrgEntitlements(r.auth.orgId);
  return (await createApiKey(r.auth, { name: "manager", scopes: ["manage"] })).secret;
}
/** Draw next round through the route, as the organiser's button posts it; the refusal as the organiser's screen reads it. */
async function pressDrawNext(r: TruthRig, secret: string): Promise<{ status: number; code?: string; extra: Record<string, unknown>; sentence: string | null }> {
  const res = await nextRoundRoute(
    new Request(`http://test.local/api/v1/stages/${r.stageId}/next-round`, { method: "POST", headers: { authorization: `Bearer ${secret}` } }),
    { params: Promise.resolve({ id: r.stageId }) },
  );
  const body = (await res.json()) as { error?: { code?: string } & Record<string, unknown> };
  const extra = { ...(body.error ?? {}) };
  return { status: res.status, code: body.error?.code, extra, sentence: body.error ? americanoErrorText({ code: body.error.code, extra }, msgEn) : null };
}
async function cardOf(stageId: string) {
  const rows = await sql<{ id: string; round_no: number | null; seq_in_round: number | null; status: string }[]>`
    select id, round_no, seq_in_round, status from fixtures where stage_id = ${stageId}`;
  const [s] = await sql<{ status: string }[]>`select status from stages where id = ${stageId}`;
  return stageActions({
    status: s!.status, ...stageCounts(rows), hasFixtures: rows.length > 0, adhoc: false, pairNext: false, canUnpair: false, updateDraw: false,
    mexicano: mexicanoDoor(rows),
  });
}
async function inputFor(r: TruthRig, players: readonly string[], roundNo: number, seeds: ReadonlyMap<string, number> = new Map()) {
  return withTenant(r.auth.orgId, (tx) => mexicanoDrawInput(tx, r.stageId, { players, roundNo, courtCount: 2, drawSeed: 7, seeds }));
}

describe("W7a-B T6: the mexicano draw's edges (RB7-E5, E6, E15)", () => {
  it.skipIf(!HAS_DB)("RB7-E5 a mexicano whose players all withdrew shows no players left and offers Finish", async () => {
    // Empty first (R13): round 1 played, then every player withdraws. The door is refused by name with 0 players; the organiser's screen
    // reads the dictionary's "no players left" sentence (the code's own copy, never the server's English); the table freezes; Finish stays.
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    for (const c of await courts(r, 1)) await playGeneric(r.auth, c.id, 21, 15);
    const frozen = [...(await leaderboard(r)).values()].map((x) => [x.person_id, x.place, x.points, x.total]);
    for (const id of r.ids) await withdrawEntrantCascade(r.auth, id);
    const before = await fixtureCount(r.stageId);
    const got = await pressDrawNext(r, await manageKey(r));
    expect([got.status, got.code, got.extra.reason, got.extra.players]).toEqual([422, "STAGE_NOT_READY", "americano_too_few_players", 0]);
    expect(got.sentence).toBe(EN["americano.err.noPlayers"]);
    expect(got.sentence, "RB7-E5's own words").toMatch(/no players left/);
    expect(await fixtureCount(r.stageId), "nothing drawn").toBe(before);
    expect([...(await leaderboard(r)).values()].map((x) => [x.person_id, x.place, x.points, x.total]), "the table freezes").toEqual(frozen);
    expect((await cardOf(r.stageId)).secondary, "Finish is offered").toContainEqual({ action: "complete", enabled: true });
    expect((await completeStage(r.auth, r.stageId)).completed).toBe(true);
  }, 180_000);

  it.skipIf(!HAS_DB)("X-MX-5 RB7-E6 a mexicano of 3 present players is refused by name at Draw next round", async () => {
    // Another sport (R27): a badminton mexicano, round 1 settled by walkovers (a no-show per court). One withdraws: the seven left are
    // drawn and the leaver is in no court (R27: a withdrawn player is not in the draw's rows). Four more withdraw: three present, refused
    // by name with the count; nothing is written; Finish is offered.
    const badminton = builtinModules.find((m) => m.key === "badminton")!;
    const r = await truthRig({ mode: "mexicano", rounds: 7, sport: badminton.key, variant: Object.keys(badminton.variants)[0]!, config: { entrants: { kinds: ["individual"], defaultKind: "individual" } } });
    for (const c of await courts(r, 1)) await recordAmericanoNoShow(r.auth, c.id, [c.homeP[0]!]);
    await withdrawEntrantCascade(r.auth, r.ids[7]!);
    expect((await drawNextMexicanoRound(r.auth, r.stageId)).created, "seven present: one court").toBe(1);
    const round2 = await courts(r, 2);
    expect(round2.flatMap((c) => [...c.homeP, ...c.awayP]), "the leaver is not drawn").not.toContain(r.persons[7]);
    for (const c of round2) await recordAmericanoNoShow(r.auth, c.id, [c.homeP[0]!]);
    for (const id of r.ids.slice(3, 7)) await withdrawEntrantCascade(r.auth, id);
    const before = await fixtureCount(r.stageId);
    const got = await pressDrawNext(r, await manageKey(r));
    expect([got.status, got.code, got.extra.reason, got.extra.players]).toEqual([422, "STAGE_NOT_READY", "americano_too_few_players", 3]);
    expect(got.sentence).toBe(msgEn("americano.err.tooFewPlayers", { players: 3 }));
    expect(await fixtureCount(r.stageId), "nothing drawn").toBe(before);
    expect((await cardOf(r.stageId)).secondary, "Finish is offered").toContainEqual({ action: "complete", enabled: true });
  }, 240_000);

  it.skipIf(!HAS_DB)("RB7-E15 ruling 327 a cancelled court is no sit-out and the next round draws", async () => {
    // Five players on one court: round 1 seats seeds 1-4 and the fifth seed sits (M1, B6). The court is cancelled (no organiser door
    // cancels an americano court; the stored state is written directly, as PR A's E15 case does). 327: nobody is credited and nobody sat -
    // the four keep 0 byes and 0 credits, the fifth seed 1 bye. The round is finished, so the next draws; the fifth seed has the most
    // sit-outs and so plays (B1: nobody sits twice before everyone has sat once).
    const r = await truthRig({ mode: "mexicano", players: 5, rounds: 7, stageConfig: { courtCount: 1 } });
    const [c1] = await courts(r, 1);
    expect(new Set([...c1!.homeP, ...c1!.awayP]), "premise: seeds 1-4 play round 1").toEqual(new Set(r.persons.slice(0, 4)));
    await sql`update fixtures set status = 'cancelled' where id = ${c1!.id}`;
    const by = await leaderboard(r);
    expect(r.persons.map((p) => [by.get(p)!.byes, by.get(p)!.credits, by.get(p)!.games]), "no credit, no sit-out, no game").toEqual([[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [1, 0, 0]]);
    expect((await drawNextMexicanoRound(r.auth, r.stageId)).created, "the next round draws").toBe(1);
    const [d1] = await courts(r, 2);
    expect([...d1!.homeP, ...d1!.awayP], "the fifth seed plays round 2").toContain(r.persons[4]);
  }, 120_000);
});

describe("W7a-B T6: the order on the courts (X-MX-2, X-MX-3; RB7-M1–M4, E15, O1)", () => {
  it.skipIf(!HAS_DB)("X-MX-1 RB7-M1 round 1 follows entrant seeds when set; without seeds, the stored draw seed", async () => {
    // Seeds 1..8 (the rig's): places = seeds; court 1 = seeds 1-4 as 1+4 v 2+3 (M2, M3), court 2 = seeds 5-8 as 5+8 v 6+7.
    const seeded = await truthRig({ mode: "mexicano", rounds: 7 });
    const s = seeded.persons;
    const [a, b] = await courts(seeded, 1);
    expect(samePairs(a!, [s[0]!, s[3]!], [s[1]!, s[2]!]), "court 1: seeds 1+4 v 2+3").toBe(true);
    expect(samePairs(b!, [s[4]!, s[7]!], [s[5]!, s[6]!]), "court 2: seeds 5+8 v 6+7").toBe(true);
    // The input reads the seeds in round 1 only (M1: later rounds have a table).
    const seeds = new Map(s.map((p, i) => [p, i + 1]));
    expect((await inputFor(seeded, s, 1, seeds)).seeds, "round 1 carries the seeds").toEqual(seeds);
    expect("seeds" in (await inputFor(seeded, s, 2, seeds)), "round 2 carries none").toBe(false);

    // No seeds: round 1 is the engine's draw at the stage's STORED seed (RB7-A8: the one Generate recorded on its ledger row) over the
    // field at 0 - so it is the seed's draw, not the seeds'.
    const free = await truthRig({ mode: "mexicano", rounds: 7, generate: false, start: false });
    await sql`update entrants set seed = null where division_id = ${free.divisionId}`;
    await generateStageFixtures(free.auth, free.stageId);
    const [{ seed }] = await sql<{ seed: number }[]>`
      select payload -> 'draw_seed' as seed from division_events
       where division_id = ${free.divisionId} and type = 'fixtures_generated' order by seq desc limit 1`;
    const zero = (p: string): AmericanoRow => ({ playerId: p, pointsWon: 0, pointsConceded: 0, matchesWon: 0, gamesPlayed: 0, byes: 0, rotation: 0 });
    const want = drawMexicanoRound({ roundNo: 1, courtCount: 2, rows: free.persons.map(zero), credit: "average", partnerHistory: [], drawSeed: seed! });
    const got = await courts(free, 1);
    expect(got.length).toBe(2);
    let courtsChecked = 0;
    for (const [i, m] of want.matches.entries()) {
      expect(samePairs(got[i]!, m.team1, m.team2), `court ${i + 1} is the stored seed's`).toBe(true);
      courtsChecked++;
    }
    expect(courtsChecked).toBe(2);
  }, 120_000);

  /**
   * The scripted session the next cases share (generic, 8 players, 2 courts, seeds 1..8). Hand-worked:
   *  round 1 (by seed, M1): court 1 seeds 1+4 21-20 seeds 2+3; court 2 seeds 5+8 21-5 seeds 6+7. So
   *    BW (seeds 5, 8) 21 for / 5 against (+16, won 1); NW (seeds 1, 4) 21 / 20 (+1, won 1); NL (2, 3) 20 / 21 (−1); BL (6, 7) 5 / 21 (−16).
   *  round 2 (M2): places 1-4 = BW, NW (court 1), 5-8 = NL, BL (court 2); each court 1+4 v 2+3 crosses its two tied pairs (M3, no repeat):
   *    court 1 = (P∈BW, Q∈NW) v (R∈BW, S∈NW), court 2 = (T∈NL, U∈BL) v (V∈NL, W∈BL) - which of a tied pair is which is the seed's (L6), so
   *    the names are read off the stored round.
   *  round 2 played: court 1 home 10-21 away; court 2 home 10-15 away. Totals (for/against, diff, won):
   *    R 42/15 +27 2; S 42/30 +12 2; V 35/31 +4 1; P 31/26 +5 1 | Q 31/41 −10 1; T 30/36 −6 0; W 20/31 −11 1; U 15/36 −21 0.
   *    Every key distinct, so round 3's places are R, S, V, P, Q, T, W, U whatever the seed.
   */
  async function scripted(): Promise<{ r: TruthRig; P: string; Q: string; R: string; S: string; T: string; U: string; V: string; W: string }> {
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    const s = r.persons;
    const [c1, c2] = await courts(r, 1);
    expect(samePairs(c1!, [s[0]!, s[3]!], [s[1]!, s[2]!]) && samePairs(c2!, [s[4]!, s[7]!], [s[5]!, s[6]!]), "premise: round 1 by seed").toBe(true);
    await playGeneric(r.auth, c1!.id, 21, 20);
    await playGeneric(r.auth, c2!.id, 21, 5);
    expect((await drawNextMexicanoRound(r.auth, r.stageId)).created).toBe(2);
    const [d1, d2] = await courts(r, 2);
    const BW = [s[4]!, s[7]!];
    const NL = [s[1]!, s[2]!];
    const pick = (pair: string[], from: string[]) => pair.find((p) => from.includes(p))!;
    const other = (pair: string[], from: string[]) => pair.find((p) => !from.includes(p))!;
    const g = { r, P: pick(d1!.homeP, BW), Q: other(d1!.homeP, BW), R: pick(d1!.awayP, BW), S: other(d1!.awayP, BW), T: pick(d2!.homeP, NL), U: other(d2!.homeP, NL), V: pick(d2!.awayP, NL), W: other(d2!.awayP, NL) };
    expect(new Set(Object.values(g).filter((x): x is string => typeof x === "string")).size, "premise: eight distinct players").toBe(8);
    await playGeneric(r.auth, d1!.id, 10, 21);
    await playGeneric(r.auth, d2!.id, 10, 15);
    return g;
  }

  it.skipIf(!HAS_DB)("X-MX-2 RB7-M2 places 1–4 play court 1 and 5–8 court 2 after round 1", async () => {
    // differential: PR A ranked the draw by its own comparator; the engine's order seats the same courts (L1) - pin.
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    const s = r.persons;
    const [c1, c2] = await courts(r, 1);
    await playGeneric(r.auth, c1!.id, 21, 20);
    await playGeneric(r.auth, c2!.id, 21, 5);
    // Places after round 1 (hand-worked above): seeds 5, 8 (21, +16) 1=; seeds 1, 4 (21, +1) 3=; seeds 2, 3 (20) 5=; seeds 6, 7 (5) 7=.
    const by = await leaderboard(r);
    expect(s.map((p) => by.get(p)!.place)).toEqual([3, 5, 5, 3, 1, 7, 7, 1]);
    expect((await drawNextMexicanoRound(r.auth, r.stageId)).created).toBe(2);
    const [d1, d2] = await courts(r, 2);
    expect(new Set([...d1!.homeP, ...d1!.awayP]), "court 1 = places 1-4").toEqual(new Set([s[4], s[7], s[0], s[3]]));
    expect(new Set([...d2!.homeP, ...d2!.awayP]), "court 2 = places 5-8").toEqual(new Set([s[1], s[2], s[5], s[6]]));
    // M3: 1+4 v 2+3 crosses the two tied pairs of each court - every pair holds one of each.
    let pairs = 0;
    for (const [court, top] of [[d1!, [s[4]!, s[7]!]], [d2!, [s[1]!, s[2]!]]] as const) {
      for (const pair of [court.homeP, court.awayP]) {
        expect(pair.filter((p) => top.includes(p)).length, `court ${court.court}: one of ${top} per pair`).toBe(1);
        pairs++;
      }
    }
    expect(pairs).toBe(4);
  }, 120_000);

  it.skipIf(!HAS_DB)("X-MX-3 RB7-M3 M4 a court whose 1+4 v 2+3 repeats a partnership plays 1+3 v 2+4", async () => {
    const { r, P, Q, R, S, T, U, V, W } = await scripted();
    const by = await leaderboard(r);
    expect([R, S, V, P, Q, T, W, U].map((p) => by.get(p)!.place), "the hand-worked places, none shared").toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect((await drawNextMexicanoRound(r.auth, r.stageId)).created).toBe(2);
    const [e1, e2] = await courts(r, 3);
    // Court 1 = R, S, V, P. 1+4 = R+P partnered in round 1 (both seeds 5/8): a repeat. 1+3 v 2+4 = R+V v S+P repeats nothing (M4).
    expect(samePairs(e1!, [R, V], [S, P]), `court 1 ${JSON.stringify(pairsOf(e1!).map((x) => [...x]))}`).toBe(true);
    // Court 2 = Q, T, W, U: 1+4 v 2+3 = Q+U v T+W repeats nothing - it stands (M3).
    expect(samePairs(e2!, [Q, U], [T, W])).toBe(true);
    // The rulebook model agrees, from the same strict order and the two earlier rounds' partnerships.
    const ref = referenceMexicanoSeating({
      places: [R, S, V, P, Q, T, W, U], rotation: new Map([R, S, V, P, Q, T, W, U].map((p) => [p, 0])), courts: 2,
      history: [[P, R], [Q, S], [T, V], [U, W], [P, Q], [R, S], [T, U], [V, W]],
    });
    expect(ref.courts.map((c) => [[...c.team1].sort(), [...c.team2].sort()])).toEqual([[[R, V].sort(), [S, P].sort()], [[Q, U].sort(), [T, W].sort()]]);
  }, 180_000);

  it.skipIf(!HAS_DB)("RB7-E15 a cancelled court's partnership is not repeat history", async () => {
    // The scripted session to round 3 (above), whose court 2 (Q+U v T+W) is cancelled and court 1 played 21-15: the top four gain at least
    // 15 each (R 57+, S 57+, V 50+, P 46+ against Q's 31), so places 5-8 are Q, T, W, U again in the same order. The same four play
    // 1+4 v 2+3 - Q+U v T+W - again: the cancelled court's pairs never played (call 27), so it is no repeat.
    const { r, Q, T, U, W } = await scripted();
    expect((await drawNextMexicanoRound(r.auth, r.stageId)).created).toBe(2);
    const [e1, e2] = await courts(r, 3);
    expect(samePairs(e2!, [Q, U], [T, W]), "premise: round 3 court 2 is Q+U v T+W").toBe(true);
    await sql`update fixtures set status = 'cancelled' where id = ${e2!.id}`;
    await playGeneric(r.auth, e1!.id, 21, 15);
    expect((await drawNextMexicanoRound(r.auth, r.stageId)).created).toBe(2);
    const [, f2] = await courts(r, 4);
    expect(samePairs(f2!, [Q, U], [T, W]), `court 2 ${JSON.stringify(pairsOf(f2!).map((x) => [...x]))}`).toBe(true);
    // And the input the draw read: the cancelled court's partnerships are absent, the played rounds' present (counted).
    const history = (await inputFor(r, r.persons, 4)).partnerHistory.map(([a, b]) => [a, b].sort().join("+"));
    expect(history.filter((k) => k === [Q, U].sort().join("+") || k === [T, W].sort().join("+"))).toEqual([]);
    expect(history.length, "rounds 1 and 2 (four pairs each) and round 3's court 1 (two)").toBe(10);
  }, 180_000);

  it.skipIf(!HAS_DB)("RB7-O1 a no-show court's partnership is history", async () => {
    // Round 1: court 1 is a walkover (seed 1 absent: a no-show), court 2 is played. The History rule counts every drawn fixture that is not
    // cancelled or expunged, whatever its status: the no-show court's two partnerships are history beside the played court's two.
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    const [c1, c2] = await courts(r, 1);
    await recordAmericanoNoShow(r.auth, c1!.id, [r.persons[0]!]);
    await playGeneric(r.auth, c2!.id, 21, 15);
    const key = (ps: readonly string[]) => [...ps].sort().join("+");
    const history = (await inputFor(r, r.persons, 2)).partnerHistory.map((pair) => key(pair)).sort();
    expect(history).toEqual([key(c1!.homeP), key(c1!.awayP), key(c2!.homeP), key(c2!.awayP)].sort());
    expect(history.length).toBe(4);
  }, 120_000);

  it.skipIf(!HAS_DB)("X-MX-2 RB7-B6 ruling 326 of five on one court, fewer sit-outs plays even when placed fifth; among equal sit-outs the lowest placed sits", async () => {
    // byeCredit "none", so a credit moves the rotation and never the points (B10 shown apart from the table).
    // Round 1 (seeds): seeds 1+4 21-15 seeds 2+3; seed 5 sits. Places: seeds 1, 4 (21) 1=; seeds 2, 3 (15) 3=; seed 5 (0, one bye) 5th.
    const r = await truthRig({ mode: "mexicano", players: 5, rounds: 7, stageConfig: { courtCount: 1, byeCredit: "none" } });
    const s = r.persons;
    const [c1] = await courts(r, 1);
    expect(samePairs(c1!, [s[0]!, s[3]!], [s[1]!, s[2]!]), "premise: round 1 by seed, seed 5 sits").toBe(true);
    await playGeneric(r.auth, c1!.id, 21, 15);
    expect((await leaderboard(r)).get(s[4]!)!.place, "seed 5 is placed fifth").toBe(5);
    expect((await drawNextMexicanoRound(r.auth, r.stageId)).created).toBe(1);
    const [d1] = await courts(r, 2);
    const seated2 = [...d1!.homeP, ...d1!.awayP];
    // 326: seed 5 has the most sit-outs (1), so plays though placed fifth; the four at 0 sit-outs give one sitter, the LOWEST placed: one
    // of seeds 2, 3 (who share place 3: which of them is the draw seed's, L6).
    expect(seated2, "fifth-placed seed 5 plays").toContain(s[4]);
    const sat2 = s.filter((p) => !seated2.includes(p));
    expect(sat2.length).toBe(1);
    expect([s[1], s[2]], "the sitter is lowest placed among equal sit-outs").toContain(sat2[0]);
    // B10: a credited sit-out counts for rotation. Round 2 is a no-show of the round-1 leader on court (home pair's first); the other three
    // seated are credited (with "none", no points). Rotation now: the absentee 0; the three credited 1; the round-2 sitter 1; seed 5 1 (its
    // bye). So round 3's sitter is the absentee - by rotation, whatever the places (byes alone would make three players 0 and sit the
    // lowest placed of them instead).
    const absentee = d1!.homeP.find((p) => p === s[0] || p === s[3]) ?? d1!.homeP[0]!;
    await recordAmericanoNoShow(r.auth, d1!.id, [absentee]);
    const by = await leaderboard(r);
    expect(seated2.filter((p) => p !== absentee).map((p) => by.get(p)!.credits), "three credited").toEqual([1, 1, 1]);
    expect((await drawNextMexicanoRound(r.auth, r.stageId)).created).toBe(1);
    const [e1] = await courts(r, 3);
    const seated3 = [...e1!.homeP, ...e1!.awayP];
    expect(s.filter((p) => !seated3.includes(p)), "the fewest sit-outs (0) sits").toEqual([absentee]);
  }, 180_000);

  it.skipIf(!HAS_DB)("X-MX-4 RB7-L6 a shared place at the court boundary is split by the draw seed and labelled", async () => {
    // Round 1: court 1 seeds 1+4 21-15 seeds 2+3; court 2 seeds 5+8 15-15 seeds 6+7 (generic records a level score). Places:
    // seeds 1, 4 (21, +6, won 1) 1=; seeds 5-8 (15, 0, won 0) 3= - places 3 to 6, across the court-1/court-2 boundary; seeds 2, 3 (15, −6) 7=.
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    const s = r.persons;
    const [c1, c2] = await courts(r, 1);
    await playGeneric(r.auth, c1!.id, 21, 15);
    await playGeneric(r.auth, c2!.id, 15, 15);
    const level = [s[4]!, s[5]!, s[6]!, s[7]!];
    const before = await leaderboard(r);
    expect(level.map((p) => [before.get(p)!.place, before.get(p)!.shared, before.get(p)!.split]), "3=, not yet split").toEqual(level.map(() => [3, true, false]));
    expect((await drawNextMexicanoRound(r.auth, r.stageId)).created).toBe(2);
    const [d1, d2] = await courts(r, 2);
    // The straddle: two of the level four fill court 1's places 3-4, the other two court 2's places 5-6 - which two is the seed's.
    expect(level.filter((p) => [...d1!.homeP, ...d1!.awayP].includes(p)).length, "two on court 1").toBe(2);
    expect(level.filter((p) => [...d2!.homeP, ...d2!.awayP].includes(p)).length, "two on court 2").toBe(2);
    // Recorded on the draw's ledger row, and labelled on the table while the place is still shared.
    const runs = (await ledgerSplit(r)) ?? [];
    expect(runs.some((run) => run.length === 4 && level.every((p) => run.includes(p))), JSON.stringify(runs)).toBe(true);
    const after = await leaderboard(r);
    expect(level.map((p) => [after.get(p)!.place, after.get(p)!.split]), "labelled").toEqual(level.map(() => [3, true]));
  }, 120_000);

  it.skipIf(!HAS_DB)("RB7-L6 a stored split that is not a list of runs of player ids is refused by name, never read as no split", async () => {
    // The ledger is append-only: a malformed row is appended through the real appender (as any writer would), never edited in.
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    expect((await leaderboard(r)).size, "premise: the table reads before").toBe(8);
    await withTenant(r.auth.orgId, (tx) => appendFixturesGenerated(tx, r.divisionId, { stage_id: r.stageId, fixture_ids: [], split_by_draw_seed: [[r.persons[0], 1]] }));
    await expect(americanoView(r.auth, r.stageId)).rejects.toThrow(/split_by_draw_seed is not a list of runs of player ids/);
  }, 120_000);

  it.skipIf(!HAS_DB)("RB7-O7 a late joiner is seated at the next draw by 0 points", async () => {
    // Seven players, two courts: one court can be filled (c* = 1), seeds 5-7 sit round 1; seeds 1+4 21-15 seeds 2+3. An eighth player joins
    // after round 1: included at the next draw at 0 points (O7) and with no bye for the round they missed (B7). Round 2 fills two courts:
    // places 5-8 are the four at 0 (seeds 5-7, the joiner) - court 2.
    const r = await truthRig({ mode: "mexicano", players: 7, rounds: 7 });
    const s = r.persons;
    const [c1] = await courts(r, 1);
    expect(new Set([...c1!.homeP, ...c1!.awayP]), "premise: seeds 1-4 play").toEqual(new Set(s.slice(0, 4)));
    await playGeneric(r.auth, c1!.id, 21, 15);
    const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${r.auth.orgId}, 'Late Joiner', ${sql.json({})}) returning id`;
    await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: "Late Joiner", members: [{ person_id: p!.id, is_captain: false, roles: [] }] } as never]);
    const joiner = p!.id;
    const by = await leaderboard(r);
    expect([by.get(joiner)!.points, by.get(joiner)!.byes, by.get(joiner)!.place], "on the table at 0, no bye, with the 0s").toEqual([0, 0, 5]);
    const row = (await inputFor(r, [...s, joiner], 2)).rows.find((x) => x.playerId === joiner);
    expect(row, "in the draw's rows").toEqual({ playerId: joiner, pointsWon: 0, pointsConceded: 0, matchesWon: 0, gamesPlayed: 0, byes: 0, rotation: 0 });
    expect((await drawNextMexicanoRound(r.auth, r.stageId)).created).toBe(2);
    const [, d2] = await courts(r, 2);
    expect(new Set([...d2!.homeP, ...d2!.awayP]), "court 2: the four at 0").toEqual(new Set([s[4], s[5], s[6], joiner]));
  }, 120_000);
});

describe("W7a-B T6: the seating's shared place is the table's (X-AM-8 RB7-L4a)", () => {
  it("X-AM-8 RB7-L4a the mexicano seating treats 26.25 and 26.2857 as a shared place", () => {
    // single-sport: none - pure, the app's row mapping (`americanoRowsOf`, the one the DB draw reads) handed to the engine's draw. Ada 21
    // over 4 games with 1 bye (26.25), Bea 23 over 7 with 1 bye (26.2857…): both 26.3, equal diff and wins - one shared place (328). The
    // order of a shared place is the draw seed's (L6), so over seeds 1-20 both orders occur; an order by the exact credit would put Bea
    // first every time. (A DB stage reaching 4 games + 1 bye against 7 + 1 needs eight rounds and a late join; the DB cases above prove
    // the mapping is the one the door reads.)
    const tallied = (person_id: string, name: string, points: number, games: number, byes: number, diff: number): StandingsRow => ({
      person_id, name, place: 0, shared: false, split: false, points, credit: 0, total: 0, pointsTenths: 0, creditTenths: 0, diff, won: 2, drawn: 0, games, byes, credits: 0,
    });
    const rows = americanoRowsOf([tallied("ada", "Ada", 21, 4, 1, 0), tallied("bea", "Bea", 23, 7, 1, 0), tallied("cy", "Cy", 12, 4, 1, -9), tallied("dee", "Dee", 10, 4, 1, -9)], new Map());
    let adaFirst = 0;
    let beaFirst = 0;
    let splitRuns = 0;
    for (let drawSeed = 1; drawSeed <= 20; drawSeed++) {
      const round = drawMexicanoRound({ roundNo: 5, courtCount: 1, rows, credit: "average", partnerHistory: [], drawSeed });
      // p1 partners p4 (1+4 v 2+3, no history): the one of Ada / Bea placed first is on team 1.
      if (round.matches[0]!.team1.includes("ada")) adaFirst++;
      else beaFirst++;
      if (round.splitByDrawSeed.some((run) => run.length === 2 && run.includes("ada") && run.includes("bea"))) splitRuns++;
    }
    expect(adaFirst + beaFirst).toBe(20);
    expect(adaFirst, "Ada placed first at some seed").toBeGreaterThan(0);
    expect(beaFirst, "Bea placed first at some seed").toBeGreaterThan(0);
    expect(splitRuns, "every seed reports the split").toBe(20);
  });
});
