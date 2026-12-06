// W7a app PR B, Task 1: the truth run BEFORE the engine 12.0.0 bump. Every `OBSERVED <n>` test drives the real usecases against
// today's code (engine ^11.2.0) and asserts what it DOES today - including today's defects (a defect asserted here is the
// "before" the Task that fixes it flips; Task 14 re-reads these rows). Nothing here is an expected-behaviour claim - except rows 3, 4
// and 5, which app PR B Task 2's bump (engine 12.0.0) flipped to the rulebook's counts (X-AM-1, X-AM-5, RB7-L6), and row 2, which app
// PR B Task 4 flipped to the rulebook's points (X-AM-9; RB7-S2, S4: badminton rally points, summed over both games).
//
// Expected values: a count taken from the field's own arithmetic (n players -> n*(n-1)/2 partner pairs, 4*courts seats a round),
// never from the code under test. The rest are OBSERVATIONS, said so in each title and comment.
//
// The panel's path mirrors `components/v2/americano-panel.tsx` scoreMatch: core.start with expected_seq = last_seq (:158-160), then
// `generic.result` {p1Score, p2Score} with the next seq (:164) - the same type and payload `panelScore` sends below.
// The last test asserts exactly TEN observations ran (anti-vacuity).
import { writeFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { drawMexicanoRound, type AmericanoRow } from "@seazn/engine/scheduling";
import { sql, withTenant } from "@/lib/db";
import { rulesFor } from "@/lib/match-rules";
import { ENGINE_HTTP } from "@/server/api-v1/http";
import { americanoView } from "../americano";
import { createEntrants } from "../entrants";
import { createFromTemplate } from "../templates";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { americanoDrawSeed, generateStageFixtures } from "../stages";
import { putStageRules } from "../stage-rules";
import { withdrawEntrantCascade } from "../withdrawal";
import { fixturesOf, playGeneric, truthRig, type TruthRig } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;
const OUT = process.env.TRUTH_B_OUT;
const OBS: Record<string, unknown> = {};
let ran = 0;

afterAll(async () => {
  if (OUT) writeFileSync(OUT, JSON.stringify(OBS, null, 2));
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

/** What a refused call answered: the HTTP status the API layer maps the code to, the code, the message. */
interface Said {
  ok: boolean;
  status?: number;
  code?: string;
  message?: string;
}
async function said(run: () => Promise<unknown>): Promise<Said> {
  try {
    await run();
    return { ok: true };
  } catch (e) {
    const err = e as { status?: number; code?: string; message?: string };
    const status = err.status ?? (err.code !== undefined ? (ENGINE_HTTP as Record<string, number>)[err.code] : undefined);
    return { ok: false, status, code: err.code, message: err.message };
  }
}

/** Every fixture of the stage with its two sides' persons (sorted), seed order of play. */
interface Sided {
  id: string;
  round_no: number;
  court: number;
  status: string;
  home: string[];
  away: string[];
}
async function sidedOf(stageId: string): Promise<Sided[]> {
  const rows = await sql<{ id: string; round_no: number; court: number; status: string; home: string[]; away: string[] }[]>`
    select f.id, f.round_no, f.seq_in_round as court, f.status,
           array(select em.person_id from entrant_members em where em.entrant_id = f.home_entrant_id order by em.person_id) as home,
           array(select em.person_id from entrant_members em where em.entrant_id = f.away_entrant_id order by em.person_id) as away
      from fixtures f where f.stage_id = ${stageId} order by f.round_no, f.seq_in_round`;
  return rows;
}

/** A variant the division is created on (the sport's standard one; generic's rig default is `score`). */
const STANDARD: Record<string, string> = { badminton: "bwf", carrom: "icf", generic: "score", tabletennis: "bo5", tennis: "tour" };
const pairKey = (p: string[]) => p.join("+");
function partnersOf(fx: readonly Sided[]): Set<string> {
  const s = new Set<string>();
  for (const f of fx) {
    if (f.home.length === 2) s.add(pairKey(f.home));
    if (f.away.length === 2) s.add(pairKey(f.away));
  }
  return s;
}
function gamesPerPerson(fx: readonly Sided[], persons: readonly string[]): number[] {
  return persons.map((p) => fx.filter((f) => f.home.includes(p) || f.away.includes(p)).length);
}

async function newPerson(r: TruthRig, name: string): Promise<string> {
  const [p] = await sql<{ id: string }[]>`
    insert into persons (org_id, full_name, consent) values (${r.auth.orgId}, ${name}, ${sql.json({})}) returning id`;
  return p!.id;
}
async function joinLate(r: TruthRig, name: string, seed: number): Promise<{ entrantId: string; personId: string }> {
  const personId = await newPerson(r, name);
  const [e] = await createEntrants(r.auth, r.divisionId, [
    { kind: "individual", display_name: name, seed, members: [{ person_id: personId, is_captain: false, roles: [] }] },
  ] as never);
  return { entrantId: e!.id, personId };
}

/** The panel's path (`americano-panel.tsx` scoreMatch): start the fixture, then post `generic.result`. */
async function panelScore(r: TruthRig, fixtureId: string, s1: number, s2: number) {
  const start = await said(() => scoreEvent(r.auth, fixtureId, { expected_seq: 0, type: "core.start", payload: {} }));
  const result = await said(() =>
    scoreEvent(r.auth, fixtureId, { expected_seq: 1, type: "generic.result", payload: { p1Score: s1, p2Score: s2 } }),
  );
  return { start, result };
}

describe("W7a PR B Task 1: the truth run before the 12.0.0 bump", () => {
  it.skipIf(!HAS_DB)("OBSERVED 1 (D1): a badminton americano court scored through the panel's path (core.start, generic.result)", async () => {
    const r = await truthRig({ sport: "badminton", variant: "bwf", mode: "americano", players: 8, rounds: 3 });
    const court1 = (await fixturesOf(r.stageId)).find((f) => f.round_no === 1 && f.seq_in_round === 1)!;
    const out = await panelScore(r, court1.id, 21, 15);
    const [fx] = await sql<{ status: string }[]>`select status from fixtures where id = ${court1.id}`;
    OBS["1"] = { ...out, fixtureStatusAfter: fx!.status };
    ran++;
    expect(out.start.ok, "the panel's start is accepted").toBe(true);
    expect(out.result.ok, "OBSERVED: generic.result on a badminton court is refused today").toBe(false);
    expect([out.result.status, out.result.code], "OBSERVED: a 422 INVALID_EVENT").toEqual([422, "INVALID_EVENT"]);
    expect(out.result.message, "OBSERVED: the event type is unknown to the sport").toContain("unknown event type");
    expect(fx!.status, "the court stays started, undecided").not.toBe("decided");
  });

  it.skipIf(!HAS_DB)("OBSERVED 2 (FX-G10): a badminton court decided on its own events: the leaderboard points and the panel's scores - app PR B Task 4: each sport's own points (X-AM-9)", async () => {
    const r = await truthRig({ sport: "badminton", variant: "bwf", mode: "americano", players: 8, rounds: 3 });
    const court1 = (await fixturesOf(r.stageId)).find((f) => f.round_no === 1 && f.seq_in_round === 1)!;
    await scoreEvent(r.auth, court1.id, { expected_seq: 0, type: "core.start", payload: {} });
    // Two games, 21-15 each (the home pair wins 2-0): the arithmetic below is this test's own.
    await scoreEvent(r.auth, court1.id, { expected_seq: 1, type: "badminton.game.summary", payload: { home: 21, away: 15 } });
    await scoreEvent(r.auth, court1.id, { expected_seq: 2, type: "badminton.game.summary", payload: { home: 21, away: 15 } });
    const [fx] = await sql<{ status: string }[]>`select status from fixtures where id = ${court1.id}`;
    const view = await americanoView(r.auth, r.stageId);
    const seated = (await sidedOf(r.stageId)).find((f) => f.id === court1.id)!;
    const rows = view.leaderboard.filter((x) => [...seated.home, ...seated.away].includes(x.person_id));
    const m = view.rounds[0]!.matches.find((x) => x.fixture_id === court1.id)!;
    OBS["2"] = {
      status: fx!.status,
      panelScores: [m.team1.score, m.team2.score],
      rows: rows.map((x) => ({ side: seated.home.includes(x.person_id) ? "home" : "away", points: x.points, total: x.total, won: x.won, games: x.games, diff: x.diff })),
    };
    ran++;
    expect(fx!.status, "premise: two games to 21 decide the court").toBe("decided");
    expect(rows.length, "premise: the court's four players are on the table").toBe(4);
    // Before app PR B Task 4 the table read `state.score`, which a badminton fold does not carry, so the court counted [0, 0, 0, 0] and
    // the panel showed [null, null]. Flipped to the rulebook (RB7-S2, S4): each player banks the pair's rally points over both games,
    // home 21 + 21 = 42, away 15 + 15 = 30 (this test's own arithmetic over the two summaries it typed).
    expect(rows.map((x) => [seated.home.includes(x.person_id) ? "home" : "away", x.points, x.diff]), "the pair's rally points, both games").toEqual(
      rows.map((x) => (seated.home.includes(x.person_id) ? ["home", 42, 12] : ["away", 30, -12])),
    );
    expect([m.team1.score, m.team2.score], "the panel shows the same points").toEqual([42, 30]);
  });

  it.skipIf(!HAS_DB)("OBSERVED 3 (FX-G8): distinct partner pairs of a generic 8/2/7 and 12/3/11 - engine 12.0.0: every pair once (X-AM-1)", async () => {
    const out: Record<string, unknown> = {};
    for (const [players, courts, rounds] of [[8, 2, 7], [12, 3, 11]] as const) {
      const r = await truthRig({ mode: "americano", players, rounds, stageConfig: { courtCount: courts }, start: false });
      const fx = await sidedOf(r.stageId);
      const distinct = partnersOf(fx).size;
      const everyone = (players * (players - 1)) / 2; // the field's own arithmetic: every pair of players once
      out[`${players}/${courts}/${rounds}`] = { fixtures: fx.length, distinctPairs: distinct, everyone };
      expect(fx.length, `premise: ${rounds} rounds of ${courts} courts drawn`).toBe(rounds * courts);
      // App PR B Task 2 (engine 12.0.0): the "before" (not every pair partnered) is gone. 8 and 12 are whist sizes and n-1 rounds on
      // n/4 courts is the whist (X-AM-1, RB7-A1): every pair partners exactly once - the rulebook's count, not an observation.
      expect(distinct, `X-AM-1 ${players}/${courts}/${rounds}: every pair partners once`).toBe(everyone);
    }
    OBS["3"] = out;
    ran++;
  });

  it.skipIf(!HAS_DB)("OBSERVED 4 (FX-G9): games per player of a generic 5/1/5 and 6/1/6 - engine 12.0.0: level (X-AM-5)", async () => {
    const out: Record<string, unknown> = {};
    for (const [players, rounds] of [[5, 5], [6, 6]] as const) {
      const r = await truthRig({ mode: "americano", players, rounds, stageConfig: { courtCount: 1 }, start: false });
      const fx = await sidedOf(r.stageId);
      const games = gamesPerPerson(fx, r.persons);
      out[`${players}/1/${rounds}`] = { games };
      expect(fx.length, `premise: ${rounds} single-court rounds`).toBe(rounds);
      expect(games.reduce((a, b) => a + b, 0), "each match seats four").toBe(4 * rounds);
      // One court seats four a round: the seats a player is owed over `rounds` rounds is 4*rounds/players, whole only if players | 4*rounds.
      // App PR B Task 2 (engine 12.0.0): the "before" (games not level, the pivot never sat) is gone. Sitters are the lowest rotation and
      // the spread never passes 1 (X-AM-5, RB7-B1/B2), and here players | 4*rounds (20/5, 24/6), so every player plays exactly that.
      expect(games, `X-AM-5 ${players}/1/${rounds}: every player plays 4*rounds/players`).toEqual(r.persons.map(() => (4 * rounds) / players));
    }
    OBS["4"] = out;
    ran++;
  });

  it.skipIf(!HAS_DB)("OBSERVED 5: a mexicano of 8, four players level across the court line after round 1: does the person id decide who takes court 1? - engine 12.0.0: the draw seed does (RB7-L6)", async () => {
    const trials: unknown[] = [];
    let byIdAsc = 0;
    let byIdDesc = 0;
    let bySeedAsc = 0;
    let bySeedDesc = 0;
    const N = 6;
    let engineSplit = 0;
    for (let t = 0; t < N; t++) {
      const r = await truthRig({ mode: "mexicano", players: 8, rounds: 3 });
      const fx1 = (await sidedOf(r.stageId)).filter((f) => f.round_no === 1);
      // Round 1 scores by pair: court 1 home 24 / away 22, court 2 home 22 / away 20 -> three score levels, the two 22-pairs
      // (four players) are level at the middle, straddling the line between courts 1 and 2 of round 2.
      const scores: [number, number][] = [[24, 22], [22, 20]];
      for (const f of fx1) {
        const [h, a] = scores[f.court - 1]!;
        await playGeneric(r.auth, f.id, h, a);
      }
      const level = [...fx1[0]!.away, ...fx1[1]!.home];
      await generateStageFixtures(r.auth, r.stageId);
      const round2 = (await sidedOf(r.stageId)).filter((f) => f.round_no === 2);
      const court1 = [...round2.find((f) => f.court === 1)!.home, ...round2.find((f) => f.court === 1)!.away];
      const inCourt1 = level.filter((p) => court1.includes(p)).sort();
      const sortedIds = [...level].sort();
      const seedOf = new Map(r.persons.map((p, i) => [p, i]));
      const bySeed = [...level].sort((a, b) => seedOf.get(a)! - seedOf.get(b)!);
      const eq = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
      const asc = sortedIds.slice(0, inCourt1.length).sort();
      const desc = sortedIds.slice(-inCourt1.length).sort();
      const sAsc = bySeed.slice(0, inCourt1.length).sort();
      const sDesc = bySeed.slice(-inCourt1.length).sort();
      if (eq(inCourt1, asc)) byIdAsc++;
      if (eq(inCourt1, desc)) byIdDesc++;
      if (eq(inCourt1, sAsc)) bySeedAsc++;
      if (eq(inCourt1, sDesc)) bySeedDesc++;
      // The engine's own round 2 for the hand-worked rows (one game each: the score typed above, the home pair winning) and round 1's
      // partnerships, at the seed the stage's Generate recorded.
      const handRow = (p: string): AmericanoRow => {
        const f = fx1.find((x) => [...x.home, ...x.away].includes(p))!;
        const [h, a] = scores[f.court - 1]!;
        const home = f.home.includes(p);
        return { playerId: p, pointsWon: home ? h : a, pointsConceded: home ? a : h, matchesWon: home ? 1 : 0, gamesPlayed: 1, byes: 0, rotation: 0 };
      };
      const drawSeed = await withTenant(r.auth.orgId, (tx) => americanoDrawSeed(tx, r.stageId));
      const want = drawMexicanoRound({
        roundNo: 2,
        courtCount: 2,
        rows: r.persons.map(handRow),
        credit: "average",
        partnerHistory: fx1.flatMap((f) => [f.home, f.away]).map((ps) => [ps[0]!, ps[1]!] as [string, string]),
        drawSeed,
      });
      const engineCourt1 = [...want.matches[0]!.team1, ...want.matches[0]!.team2];
      if (eq(inCourt1, level.filter((p) => engineCourt1.includes(p)).sort())) engineSplit++;
      trials.push({ levelCount: level.length, inCourt1: inCourt1.length, matchesLowestIds: eq(inCourt1, asc), matchesSeedOrder: eq(inCourt1, sAsc) });
      expect(level.length, "premise: four players are level").toBe(4);
    }
    OBS["5"] = { trials: N, byIdAsc, byIdDesc, bySeedAsc, bySeedDesc, engineSplit, detail: trials };
    ran++;
    // App PR B Task 2 (engine 12.0.0): the "before" (the person id alone filled court 1, in every trial) is gone. A shared place is split
    // by the stage's draw seed (RB7-L6, X-MX-2): court 1 holds exactly the level players the ENGINE's draw puts there for the hand-worked
    // rows and the stage's stored seed, in every trial.
    expect(engineSplit, "RB7-L6: the draw seed splits the level players, in every trial").toBe(N);
  });

  it.skipIf(!HAS_DB)("OBSERVED 6 (FX-G12): a 9th player added after round 1, then Generate: is the 9th seated? (americano, mexicano)", async () => {
    const out: Record<string, unknown> = {};
    // americano: every round is stored at the first Generate
    const a = await truthRig({ mode: "americano", players: 8, rounds: 5 });
    for (const f of (await fixturesOf(a.stageId)).filter((x) => x.round_no === 1)) await playGeneric(a.auth, f.id, 24, 18);
    const beforeA = (await sidedOf(a.stageId)).length;
    const late = await joinLate(a, "Late Nine", 9);
    const genA = await said(() => generateStageFixtures(a.auth, a.stageId));
    const afterA = await sidedOf(a.stageId);
    const seatedA = afterA.filter((f) => f.home.includes(late.personId) || f.away.includes(late.personId));
    out.americano = { fixturesBefore: beforeA, fixturesAfter: afterA.length, generate: genA, seatedRounds: seatedA.map((f) => f.round_no) };
    // mexicano: round 2 is drawn at the next Generate
    const m = await truthRig({ mode: "mexicano", players: 8, rounds: 5 });
    for (const f of (await fixturesOf(m.stageId)).filter((x) => x.round_no === 1)) await playGeneric(m.auth, f.id, 24, 18);
    const lateM = await joinLate(m, "Late Nine", 9);
    const genM = await said(() => generateStageFixtures(m.auth, m.stageId));
    const afterM = await sidedOf(m.stageId);
    const seatedM = afterM.filter((f) => f.home.includes(lateM.personId) || f.away.includes(lateM.personId));
    out.mexicano = { fixturesAfter: afterM.length, generate: genM, round2Fixtures: afterM.filter((f) => f.round_no === 2).length, seatedRounds: seatedM.map((f) => f.round_no) };
    OBS["6"] = out;
    ran++;
    expect(beforeA, "premise: five rounds of two courts").toBe(10);
    // App PR B Task 8 (X-AM-7, RB7-O6) answered this observation: the add itself redraws rounds 2-5 (in place: still two courts each), the
    // 9th is seated there and never in round 1, and the Generate after it draws nothing (a drawn americano's rounds move only by a redraw).
    expect(afterA.length, "americano: rounds 2-5 are redrawn in place").toBe(beforeA);
    expect(seatedA.length > 0 && seatedA.every((f) => f.round_no >= 2), "americano: the 9th is seated, from round 2 only").toBe(true);
    expect(genA.ok, "americano: the Generate after it draws nothing and is not refused").toBe(true);
    expect(genM.ok, "premise: the mexicano's round 2 is drawn").toBe(true);
    // Mexicano: nine players, two courts, so round 2 seats eight and one sits - the draw's own sitter (FX-G9), the 9th in the field from
    // round 2 at the present minimum (B9, Task 8's presence row). Who sits is the draw's; at most one round holds the 9th.
    expect(afterM.filter((f) => f.round_no === 2).length, "premise: round 2 holds both courts").toBe(2);
    expect(seatedM.length, "mexicano: the 9th plays round 2 or sits it").toBeLessThanOrEqual(1);
  });

  it.skipIf(!HAS_DB)("OBSERVED 7: a withdrawal after round 1 (americano and mexicano): what the cascade writes", async () => {
    const out: Record<string, unknown> = {};
    for (const mode of ["americano", "mexicano"] as const) {
      const r = await truthRig({ mode, players: 8, rounds: 4 });
      for (const f of (await fixturesOf(r.stageId)).filter((x) => x.round_no === 1)) await playGeneric(r.auth, f.id, 24, 18);
      if (mode === "mexicano") await generateStageFixtures(r.auth, r.stageId);
      const leaver = r.persons[0]!;
      const before = await sidedOf(r.stageId);
      const cascade = await withdrawEntrantCascade(r.auth, r.ids[0]!);
      const after = await sidedOf(r.stageId);
      const events = await sql<{ fixture_id: string; type: string; payload: Record<string, unknown> }[]>`
        select se.fixture_id, se.type, se.payload from score_events se join fixtures f on f.id = se.fixture_id
         where f.stage_id = ${r.stageId} and se.type like 'core.abandon%'`;
      const mine = after.filter((f) => f.home.includes(leaver) || f.away.includes(leaver));
      const others = after.filter((f) => !(f.home.includes(leaver) || f.away.includes(leaver)));
      out[mode] = {
        cascade: { policy: cascade.policy, walkovers: cascade.walkovers, voided: cascade.voided },
        fixturesBefore: before.length,
        leaverMatches: mine.map((f) => ({ round: f.round_no, court: f.court, status: f.status })),
        othersByStatus: others.reduce<Record<string, number>>((acc, f) => ((acc[f.status] = (acc[f.status] ?? 0) + 1), acc), {}),
        abandonEvents: events.map((e) => ({ type: e.type, expunge: (e.payload as { expunge?: boolean }).expunge ?? null })),
      };
      expect(before.length, `premise: ${mode} has matches drawn`).toBeGreaterThan(0);
      expect(mine.length, `premise: the leaver sits in at least one match`).toBeGreaterThan(0);
      // App PR B Task 8 (RB7-O8) replaced what this observed for an americano (an expunge of the leaver's unplayed courts): it redraws
      // rounds 2-4 without her (seven present: one court a round), nothing settled or expunged. A mexicano's round 2 is drawn with nothing
      // of it started, so she leaves after round 1, and since fix round 1 (I2; designer's call 314) that open round is drawn again without
      // her - seven present, one court - nothing expunged, so the three she would have played with play or sit it.
      const expected =
        mode === "americano"
          ? { cascade: { policy: "none", walkovers: 0, voided: 0 }, mine: [[1, "decided"]], events: [], others: { decided: 1, scheduled: 3 }, after: 2 + 3 }
          : { cascade: { policy: "none", walkovers: 0, voided: 0 }, mine: [[1, "decided"]], events: [], others: { decided: 1, scheduled: 1 }, after: 2 + 1 };
      expect({ policy: cascade.policy, walkovers: cascade.walkovers, voided: cascade.voided }, `${mode}: the cascade's report`).toEqual(expected.cascade);
      expect(mine.map((f) => [f.round_no, f.status]), `${mode}: the leaver's courts`).toEqual(expected.mine);
      expect(events.map((e) => [e.type, (e.payload as { expunge?: boolean }).expunge]), `${mode}: the abandons written`).toEqual(expected.events);
      expect(others.reduce<Record<string, number>>((acc, f) => ((acc[f.status] = (acc[f.status] ?? 0) + 1), acc), {}), `${mode}: the other courts`).toEqual(expected.others);
      expect(after.length, `${mode}: the courts after`).toBe(expected.after);
    }
    OBS["7"] = out;
    ran++;
  });

  it.skipIf(!HAS_DB)("OBSERVED 8: americano-night scored through the panel's path: refused? which code?", async () => {
    // The template path: a tennis doubles-noad-mtb10 division, twelve players, three courts, seven rounds.
    const { auth } = await (await import("./_seed")).seedOrg("pro");
    const made = await createFromTemplate(auth, {
      template_key: "americano-night",
      name: "Night " + Math.random().toString(36).slice(2, 8),
      ends_on: "2030-12-31",
      visibility: "private",
    });
    const div = made.divisions[0]!;
    const stage = div.stages[0]!;
    const have = await sql<{ n: number }[]>`select count(*)::int as n from entrants where division_id = ${div.id}`;
    const people: string[] = [];
    for (let i = 0; i < 12; i++) {
      const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${auth.orgId}, ${"Night " + (i + 1)}, ${sql.json({})}) returning id`;
      people.push(p!.id);
    }
    if (have[0]!.n === 0) {
      await createEntrants(auth, div.id, people.map((person_id, i) => ({ kind: "individual", display_name: `Night ${i + 1}`, seed: i + 1, members: [{ person_id, is_captain: false, roles: [] }] })) as never);
    }
    const gen = await said(() => generateStageFixtures(auth, stage.id));
    await startDivision(auth, div.id);
    const court1 = (await fixturesOf(stage.id)).find((f) => f.round_no === 1 && f.seq_in_round === 1)!;
    const rig = { auth } as TruthRig;
    const out = await panelScore(rig, court1.id, 21, 15);
    const [cfgRow] = await sql<{ config: Record<string, unknown> }[]>`select config from stages where id = ${stage.id}`;
    OBS["8"] = { entrantsFromTemplate: have[0]!.n, generate: gen, ...out, stageConfig: cfgRow!.config };
    ran++;
    expect(gen.ok, "premise: the template's stage draws").toBe(true);
    expect(out.start.ok, "the panel's start is accepted").toBe(true);
    expect(out.result.ok, "OBSERVED: the panel cannot score the shipped template").toBe(false);
    expect([out.result.status, out.result.code], "OBSERVED: a 422 INVALID_EVENT").toEqual([422, "INVALID_EVENT"]);
    expect(out.result.message, "OBSERVED: the event type is unknown to the sport").toContain("unknown event type");
  });

  it.skipIf(!HAS_DB)("OBSERVED 9 (329): the stage-rules editor and PUT {bestOf: 1} for every offered sport x {americano, mexicano} (10 cells)", async () => {
    const SHORT_SET = { gamesTo: 4, winBy: 2, tiebreakAt: 4, tiebreakTo: 5, tiebreakWinBy: 1 }; // tennis `short-sets` (engine tennis.ts)
    const sports = ["badminton", "carrom", "generic", "tabletennis", "tennis"];
    const cells: Record<string, unknown> = {};
    for (const sport of sports) {
      for (const mode of ["americano", "mexicano"] as const) {
        const r = await truthRig({ sport, variant: STANDARD[sport], mode, players: 8, rounds: 3, generate: false, start: false });
        const rules = sport === "tennis" ? { bestOf: 1, set: SHORT_SET, finalSet: "same" } : { bestOf: 1 };
        const put = await said(() => putStageRules(r.auth, r.stageId, { rules }));
        const [row] = await sql<{ rules: unknown }[]>`select config -> 'rules' as rules from stages where id = ${r.stageId}`;
        cells[`${sport}/${mode}`] = { editorFields: rulesFor(sport).map((f) => f.key), offersBestOf: rulesFor(sport).some((f) => f.key === "bestOf"), put, stored: row!.rules };
      }
    }
    OBS["9"] = cells;
    ran++;
    expect(Object.keys(cells).length, "ten cells: five offered sports x two kinds").toBe(10);
    const refused = Object.entries(cells).filter(([, c]) => !(c as { put: Said }).put.ok).map(([k, c]) => [k, (c as { put: Said }).put.code]);
    // OBSERVED: generic has no match-scope rule key (engine generic.ts), so {bestOf: 1} is UNKNOWN_RULE_KEY there, and only there.
    expect(refused.sort(), "OBSERVED: only the two generic cells are refused").toEqual([["generic/americano", "UNKNOWN_RULE_KEY"], ["generic/mexicano", "UNKNOWN_RULE_KEY"]]);
  });

  it.skipIf(!HAS_DB)("OBSERVED 10 (329): badminton americano with stage bestOf 1, court 1 scored 21-15 on its own events; tennis bestOf 1 with the short set and no finalSet", async () => {
    const out: Record<string, unknown> = {};
    const r = await truthRig({ sport: "badminton", variant: "bwf", mode: "americano", players: 8, rounds: 3, stageConfig: { rules: { bestOf: 1 } } });
    const court1 = (await fixturesOf(r.stageId)).find((f) => f.round_no === 1 && f.seq_in_round === 1)!;
    await scoreEvent(r.auth, court1.id, { expected_seq: 0, type: "core.start", payload: {} });
    await scoreEvent(r.auth, court1.id, { expected_seq: 1, type: "badminton.game.summary", payload: { home: 21, away: 15 } });
    const [fx] = await sql<{ status: string }[]>`select status from fixtures where id = ${court1.id}`;
    const view = await americanoView(r.auth, r.stageId);
    const seated = (await sidedOf(r.stageId)).find((f) => f.id === court1.id)!;
    const rows = view.leaderboard.filter((x) => [...seated.home, ...seated.away].includes(x.person_id));
    out.badminton = { statusAfterOneGame: fx!.status, points: rows.map((x) => x.points), totals: rows.map((x) => x.total) };

    const SHORT_SET = { gamesTo: 4, winBy: 2, tiebreakAt: 4, tiebreakTo: 5, tiebreakWinBy: 1 };
    const t = await truthRig({ sport: "tennis", variant: "doubles-noad-mtb10", mode: "americano", players: 8, rounds: 3, generate: false, start: false });
    const withoutFinal = await said(() => putStageRules(t.auth, t.stageId, { rules: { bestOf: 1, set: SHORT_SET } }));
    const withSame = await said(() => putStageRules(t.auth, t.stageId, { rules: { bestOf: 1, set: SHORT_SET, finalSet: "same" } }));
    out.tennisNoadMtb10 = { withoutFinalSet: withoutFinal, withFinalSetSame: withSame };
    OBS["10"] = out;
    ran++;
    expect(fx!.status, "OBSERVED: one game decides the court under stage bestOf 1").toBe("decided");
    expect(rows.length, "premise: four players on the court").toBe(4);
    expect(withoutFinal.ok, "OBSERVED: bestOf 1 + short set without finalSet is refused at write (TN-CF-1)").toBe(false);
    expect(withoutFinal.code).toBe("CONFIG_INVALID");
    expect(withSame.ok, "with finalSet same the pair is accepted").toBe(true);
  });

  it.skipIf(!HAS_DB)("OBSERVED 0 (anti-vacuity): all ten observations ran", () => {
    expect(ran, "ten OBSERVED rows ran").toBe(10);
  });
});
