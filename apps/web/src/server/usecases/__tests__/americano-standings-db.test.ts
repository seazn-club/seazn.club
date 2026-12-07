// W7a app PR A Task 9 (RB7-L3 both halves, O1, O3, O4, O13 reader, E7, E11, E15, L1 carry-over, M5 no cap; FX-G11): ONE standings predicate,
// wired. The loader (`loadAmericanoStandings`, usecases/americano.ts) reads the fixtures, the ledger's walkover side, the standing absences
// and the roster in one statement and hands them to `americanoStandings` (lib/americano-standings.ts, Task 8). The panel's view, the carry-over's
// seeding (`americanoPlacementTables`) and the mexicano draw's input (`mexicanoDrawInput`, the draw's real path) all read its rows; the mexicano door waits on
// `roundIsTerminal` over the highest round and has no round cap; `unsettledCount` (Finish, auto-advance) reads an americano abandon as
// terminal (G1, through `rowAwaitsSettle`'s one settle predicate).
//
// EXPECTED VALUES are worked by hand from the scores each test types and from the rulebook (global constraints "The rules stated once"):
// counted = decided or finalized; a walkover's absentees get nothing and the other seated persons one credit; an ordinary game-out abandon one
// credit to each of the four; a cancelled court nobody; credit = sit-outs × own average, half-up to one decimal. Who sits where is read from
// the stored fixture rows (`entrant_members` of the two pair entrants), never from the code under test. The draw's seating is checked against
// the engine's own `drawMexicanoRound` (12.0.0) fed the HAND-WORKED rows, with the stage's stored draw seed.
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { EngineError } from "@seazn/engine/core";
import { creditedPoints, drawMexicanoRound, type AmericanoRow } from "@seazn/engine/scheduling";
import { builtinModules } from "@seazn/engine/sports";
import { forEachSportAsync } from "@seazn/engine/testkit";
import { sql, withTenant } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { PAIR_MINTING_STAGE_KINDS } from "@/lib/chess-individual-only-rule";
import { PAIR_ROUND_KIND, liveStageCfg } from "@/lib/stage-decider-off";
import { SETTLE_REFUSAL_REASON } from "@/lib/settle-refusal-reason";
import { stageOpenCount } from "@/server/engine-db/stage-open-count";
import { POST as noShowRoute } from "@/app/api/v1/fixtures/[id]/no-show/route";
import { createApiKey } from "../api-keys";
import { americanoView, loadAmericanoStandings, mexicanoDrawInput } from "../americano";
import { recordAmericanoNoShow, standingAbsences } from "../americano-off-script";
import { createEntrants } from "../entrants";
import { mergePersons } from "../person-merge";
import { finalizeFixture, scoreEvent } from "../scoring";
import { americanoDrawSeed, americanoPlacementTables, completeStage, createStages, drawNextMexicanoRound, generateStageFixtures, refoldStageTable } from "../stages";
import { recomputeStandings } from "@/server/engine-db/competition/standings";
import { AMERICANO_COURT_UNREADABLE_REASON } from "@/lib/americano-door";
import { putStageRules } from "../stage-rules";
import { startDivision } from "../schedule";
import { withdrawEntrantCascade } from "../withdrawal";
import { fixturesOf, playGeneric, truthRig, type TruthFx, type TruthRig } from "./_americano-truth-rig";
import { ruleRefusalOf } from "./_pair-format-cells";
import { GENERIC_CONFIG } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

/** A fixture with its two pairs' persons, from the stored members. */
interface Court extends TruthFx {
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
    out.push({ ...f, homeP: await membersOf(f.home), awayP: await membersOf(f.away) });
  }
  return out;
}
async function statusOf(fixtureId: string): Promise<string> {
  const [f] = await sql<{ status: string }[]>`select status from fixtures where id = ${fixtureId}`;
  return f!.status;
}
async function seqOf(fixtureId: string): Promise<number> {
  const [{ s }] = await sql<{ s: number }[]>`select coalesce(max(seq), 0)::int as s from score_events where fixture_id = ${fixtureId}`;
  return s;
}
/** The organiser's Abandon (game-out): a started match, abandoned. */
async function abandon(r: TruthRig, fixtureId: string): Promise<void> {
  await scoreEvent(r.auth, fixtureId, { expected_seq: 0, type: "core.start", payload: {} });
  await scoreEvent(r.auth, fixtureId, { expected_seq: 1, type: "core.abandon", payload: { reason: "rain" } });
}
/** The table rows by person, through the panel's read (`americanoView`). */
async function tableOf(r: TruthRig) {
  const view = await americanoView(r.auth, r.stageId);
  return { view, by: new Map(view.leaderboard.map((row) => [row.person_id, row])) };
}
async function loaded(r: TruthRig) {
  return withTenant(r.auth.orgId, (tx) => loadAmericanoStandings(tx, r.stageId));
}
/** The draw's input as production builds it (stages/generators.ts americanoGen -> `mexicanoDrawInput`, engine 12.0.0: the table's rows
 *  of the present players, in field order, and the History rule's partnerships) - for the round after the highest drawn (app PR B Task 6:
 *  the input is the whole round's; only its rows are read here). */
async function drawInput(r: TruthRig, players: readonly string[]) {
  const roundNo = Math.max(0, ...(await fixturesOf(r.stageId)).map((f) => f.round_no)) + 1;
  return withTenant(r.auth.orgId, (tx) => mexicanoDrawInput(tx, r.stageId, { players, roundNo, courtCount: 2, drawSeed: 1, seeds: new Map() }));
}
/** A row's credited total as the ENGINE counts it (`creditedPoints`, the one rounding, ruling 328), in tenths. */
const tenthsOf = (row: AmericanoRow) => creditedPoints(row, "average").pointsTenths;
async function roundCount(r: TruthRig, round: number): Promise<number> {
  return (await fixturesOf(r.stageId)).filter((f) => f.round_no === round).length;
}
/** A `manage` API key for the rig's org (the organiser's door the no-show route asks for). */
async function manageKey(r: TruthRig): Promise<string> {
  for (const feature of ["api.access", "api.write"]) {
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason)
      values (${r.auth.orgId}, ${feature}, true, 'W7a T9 test')
      on conflict (org_id, feature_key) do update set bool_value = true`;
  }
  await invalidateOrgEntitlements(r.auth.orgId);
  return (await createApiKey(r.auth, { name: "manager", scopes: ["manage"] })).secret;
}
/** Each person's hand-worked points: the score their pair typed. */
function credit(points: Map<string, number>, court: Court, home: number, away: number): void {
  for (const p of court.homeP) points.set(p, (points.get(p) ?? 0) + home);
  for (const p of court.awayP) points.set(p, (points.get(p) ?? 0) + away);
}

describe("W7a Task 9: the mexicano door waits on the one terminal set, and never on a terminal court", () => {
  it.skipIf(!HAS_DB)("RB7-O4 a forfeited court does not block round three", async () => {
    // differential: today created 0 - the old wait held every round behind any fixture not `decided` (a walkover is `forfeited`).
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    for (const c of await courts(r, 1)) await playGeneric(r.auth, c.id, 24, 18);
    expect((await generateStageFixtures(r.auth, r.stageId)).created, "premise: round 2 is drawn").toBe(2);
    const [c1, c2] = await courts(r, 2);
    await playGeneric(r.auth, c1!.id, 24, 18);
    await recordAmericanoNoShow(r.auth, c2!.id, [c2!.homeP[0]!]);
    expect(await statusOf(c2!.id), "premise: the court is forfeited").toBe("forfeited");
    const out = await generateStageFixtures(r.auth, r.stageId);
    expect(out.created, "round 3 is drawn").toBe(2);
    expect(await roundCount(r, 3)).toBe(2);
  });

  it.skipIf(!HAS_DB)("RB7-O4 a finalized court and an abandoned court each let the next round draw", async () => {
    // differential: today created 0 - `finalized` and `abandoned` are not `decided`.
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    const [c1, c2] = await courts(r, 1);
    await playGeneric(r.auth, c1!.id, 24, 18);
    await finalizeFixture(r.auth, c1!.id, await seqOf(c1!.id));
    await abandon(r, c2!.id);
    expect([await statusOf(c1!.id), await statusOf(c2!.id)], "premise").toEqual(["finalized", "abandoned"]);
    expect((await generateStageFixtures(r.auth, r.stageId)).created).toBe(2);
    expect(await roundCount(r, 2)).toBe(2);
  });

  it.skipIf(!HAS_DB)("RB7-E15 a cancelled court lets the next round draw", async () => {
    // differential: today created 0. No organiser door cancels an americano court today (OWNER 327 states the reading); the stored state is
    // written directly, as the engine's own cancel writes it.
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    const [c1, c2] = await courts(r, 1);
    await playGeneric(r.auth, c1!.id, 24, 18);
    await sql`update fixtures set status = 'cancelled' where id = ${c2!.id}`;
    expect((await generateStageFixtures(r.auth, r.stageId)).created).toBe(2);
    // E15: a cancelled court credits nobody and is not a sit-out for the four it seats.
    const { by } = await tableOf(r);
    for (const p of [...c2!.homeP, ...c2!.awayP]) expect([by.get(p)!.credits, by.get(p)!.byes, by.get(p)!.total], p).toEqual([0, 0, 0]);
    for (const p of c1!.homeP) expect(by.get(p)!.total).toBe(24);
  });

  it.skipIf(!HAS_DB)("RB7-E7 a round where every match was forfeited or abandoned draws the next round normally", async () => {
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    const [c1, c2] = await courts(r, 1);
    await recordAmericanoNoShow(r.auth, c1!.id, [c1!.awayP[1]!]);
    await abandon(r, c2!.id);
    const out = await generateStageFixtures(r.auth, r.stageId);
    expect(out.created).toBe(2);
    const seated = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 2).flatMap((f) => f.people);
    expect(new Set(seated), "every one of the eight is seated once in round 2").toEqual(new Set(r.persons));
    expect(seated.length).toBe(8);
  });

  it.skipIf(!HAS_DB)("RB7-M5 mexicano is open-ended: round 8 draws on a stage stored with rounds 7", async () => {
    // differential: today 0 - the old door stopped at `config.rounds`.
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    for (let round = 1; round <= 7; round++) {
      const cs = await courts(r, round);
      expect(cs.length, `premise: round ${round} holds two courts`).toBe(2);
      await playGeneric(r.auth, cs[0]!.id, 21, 10 + round);
      await playGeneric(r.auth, cs[1]!.id, 15 + round, 21);
      const out = await generateStageFixtures(r.auth, r.stageId);
      expect(out.created, `round ${round + 1} is drawn`).toBe(2);
    }
    expect(await roundCount(r, 8)).toBe(2);
  }, 240_000);
});

describe("W7a Task 9: Finish's open count reads the same terminal set (O3, G1)", () => {
  it.skipIf(!HAS_DB)("RB7-O3 after a game-out abandon the round counts as settled for stageOpenCount and Complete", async () => {
    // differential: today open 1, refused - the table arm of the settle offer held an abandon that decided nobody.
    const r = await truthRig({ mode: "americano", rounds: 1 });
    const [c1, c2] = await courts(r, 1);
    await playGeneric(r.auth, c1!.id, 24, 18);
    await abandon(r, c2!.id);
    expect(await withTenant(r.auth.orgId, (tx) => stageOpenCount(tx, r.stageId, "americano")), "open").toBe(0);
    expect(await withTenant(r.auth.orgId, (tx) => stageOpenCount(tx, r.stageId, "americano", { roundNo: 1 })), "round 1 open").toBe(0);
    const done = await completeStage(r.auth, r.stageId);
    expect(done.completed === true || done.already_complete === true, JSON.stringify(done)).toBe(true);
    const [s] = await sql<{ status: string }[]>`select status from stages where id = ${r.stageId}`;
    expect(s!.status).toBe("complete");
  });

  it.skipIf(!HAS_DB)("RB7-O3 an americano abandon is never settled: core.settle is refused by name and the four keep their credits", async () => {
    // G1 (Task 8 review): a settle would make the abandon `decided` and the four credits one counted game.
    const r = await truthRig({ mode: "americano", rounds: 2 });
    const [c1, c2] = await courts(r, 1);
    await playGeneric(r.auth, c1!.id, 24, 18);
    await abandon(r, c2!.id);
    let err: unknown;
    try {
      await scoreEvent(r.auth, c2!.id, { expected_seq: 2, type: "core.settle", payload: { winner: c2!.home, method: "organiser" } });
    } catch (e) {
      err = e;
    }
    expect(EngineError.is(err), String(err)).toBe(true);
    expect([(err as EngineError).code, ((err as EngineError).data as { reason?: unknown }).reason]).toEqual([
      "SETTLE_NOT_APPLICABLE",
      SETTLE_REFUSAL_REASON.pairRoundAbandon,
    ]);
    expect(await statusOf(c2!.id), "nothing written").toBe("abandoned");
    expect(await seqOf(c2!.id)).toBe(2);
    const { by } = await tableOf(r);
    for (const p of [...c2!.homeP, ...c2!.awayP]) expect([by.get(p)!.credits, by.get(p)!.games], p).toEqual([1, 0]);
  });
});

describe("W7a Task 9: the table and the draw count the same results (L3)", () => {
  it.skipIf(!HAS_DB)("RB7-L3 the draw and the table count the same results: a finalized match moves both", async () => {
    // differential: the old draw read `status = 'decided'`, so a finalized court's points were 0 to it while the table held them.
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    const [c1, c2] = await courts(r, 1);
    const hand = new Map<string, number>();
    await playGeneric(r.auth, c1!.id, 24, 18);
    credit(hand, c1!, 24, 18);
    await playGeneric(r.auth, c2!.id, 30, 10);
    credit(hand, c2!, 30, 10);
    await finalizeFixture(r.auth, c2!.id, await seqOf(c2!.id));
    expect(await statusOf(c2!.id), "premise").toBe("finalized");

    const rows = await loaded(r);
    for (const p of r.persons) expect(rows.find((x) => x.person_id === p)!.total, `table total ${p}`).toBe(hand.get(p));
    const input = await drawInput(r, r.persons);
    expect(input.rows.map((x) => [x.playerId, tenthsOf(x)]), "draw input = the table's total").toEqual(r.persons.map((p) => [p, 10 * hand.get(p)!]));

    await generateStageFixtures(r.auth, r.stageId);
    // The hand-worked rows: one counted game each, its points won and conceded, a match won by each home pair (24-18, 30-10), no sit-out;
    // the History rule's partnerships are round 1's four pairs. The seed is the stage's stored one (RB7-A8: Generate recorded it).
    const handRow = (p: string): AmericanoRow => {
      const c = [c1!, c2!].find((x) => [...x.homeP, ...x.awayP].includes(p))!;
      const home = c.homeP.includes(p);
      const [h, a] = c === c1 ? [24, 18] : [30, 10];
      return { playerId: p, pointsWon: home ? h : a, pointsConceded: home ? a : h, matchesWon: home ? 1 : 0, gamesPlayed: 1, byes: 0, rotation: 0 };
    };
    const drawSeed = await withTenant(r.auth.orgId, (tx) => americanoDrawSeed(tx, r.stageId));
    const partnerHistory = [c1!, c2!].flatMap((c) => [c.homeP, c.awayP]).map((ps) => [ps[0]!, ps[1]!] as [string, string]);
    const want = drawMexicanoRound({ roundNo: 2, courtCount: 2, rows: r.persons.map(handRow), credit: "average", partnerHistory, drawSeed });
    const got = await courts(r, 2);
    const asPairs = (cs: { team1: string[]; team2: string[] }[]) => cs.map((m) => [[...m.team1].sort(), [...m.team2].sort()]);
    expect(asPairs(got.map((c) => ({ team1: c.homeP, team2: c.awayP }))), "seated as the engine pairs the hand-worked totals").toEqual(
      asPairs(want.matches.map((m) => ({ team1: [...m.team1], team2: [...m.team2] }))),
    );
    // The court-1 quartet differs from the decided-only reading's (c1's four on top): the finalized court moved the draw.
    const top = new Set([...c2!.homeP, ...c1!.homeP]);
    expect(new Set([...got[0]!.homeP, ...got[0]!.awayP])).toEqual(top);
  });

  it.skipIf(!HAS_DB)("RB7-O1 a no-show recorded through the route: absentee 0, partner and opponents credited, on the table and in the draw input", async () => {
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    const hand = new Map<string, number>();
    const [a1, a2] = await courts(r, 1);
    await playGeneric(r.auth, a1!.id, 24, 18);
    credit(hand, a1!, 24, 18);
    await playGeneric(r.auth, a2!.id, 30, 10);
    credit(hand, a2!, 30, 10);
    await generateStageFixtures(r.auth, r.stageId);
    const [b1, b2] = await courts(r, 2);
    const absentee = b1!.homeP[0]!;
    const secret = await manageKey(r);
    const res = await noShowRoute(
      new Request(`http://test.local/api/v1/fixtures/${b1!.id}/no-show`, {
        method: "POST",
        headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
        body: JSON.stringify({ absent: [absentee] }),
      }),
      { params: Promise.resolve({ id: b1!.id }) },
    );
    expect(res.status, await res.clone().text()).toBe(200);
    await playGeneric(r.auth, b2!.id, 20, 20);
    credit(hand, b2!, 20, 20);

    // By hand: everyone has one counted game from round 1 (own average = round-1 points); round 2's walkover gives the absentee nothing and
    // the other three one credit (credit = 1 × own average); court 2's 20-20 is a second counted game, no credit.
    const { by } = await tableOf(r);
    const want = new Map<string, number>();
    for (const p of r.persons) {
      const pts = hand.get(p)!;
      const credited = [...b1!.homeP, ...b1!.awayP].includes(p) && p !== absentee;
      want.set(p, credited ? pts + pts : pts);
    }
    // Matches won (I2): round 1's two home pairs (24-18, 30-10); the walkover awards no match won and the 20-20 is level.
    for (const p of r.persons) expect(by.get(p)!.won, `won ${p}`).toBe([...a1!.homeP, ...a2!.homeP].includes(p) ? 1 : 0);
    expect(by.get(absentee)!.credits, "the absentee gets nothing").toBe(0);
    expect(by.get(b1!.homeP[1]!)!.credits, "the partner is present: one credit").toBe(1);
    for (const p of b1!.awayP) expect(by.get(p)!.credits, "the opponents: one credit each").toBe(1);
    for (const p of r.persons) expect(by.get(p)!.total, `total ${p}`).toBe(want.get(p));
    const input = await drawInput(r, r.persons);
    expect(input.rows.map((x) => [x.playerId, tenthsOf(x)]), "the draw reads the same totals").toEqual(r.persons.map((p) => [p, 10 * want.get(p)!]));
  });

  it.skipIf(!HAS_DB)("RB7-O3 the organiser's Abandon (game-out) credits all four on the table", async () => {
    const r = await truthRig({ mode: "americano", rounds: 2 });
    const hand = new Map<string, number>();
    const [a1, a2] = await courts(r, 1);
    await playGeneric(r.auth, a1!.id, 21, 14);
    credit(hand, a1!, 21, 14);
    await playGeneric(r.auth, a2!.id, 17, 21);
    credit(hand, a2!, 17, 21);
    const [b1, b2] = await courts(r, 2);
    await abandon(r, b1!.id);
    await playGeneric(r.auth, b2!.id, 21, 19);
    credit(hand, b2!, 21, 19);
    const { by } = await tableOf(r);
    const four = [...b1!.homeP, ...b1!.awayP];
    for (const p of r.persons) {
      const row = by.get(p)!;
      const pts = hand.get(p)!;
      if (four.includes(p)) expect([row.credits, row.games, row.points, row.credit, row.total], p).toEqual([1, 1, pts, pts, 2 * pts]);
      else expect([row.credits, row.games, row.total], p).toEqual([0, 2, pts]);
    }
    // Matches won (I2), by hand from the scores typed: a1's home pair (21-14), a2's away pair (17-21) and b2's home pair (21-19) won;
    // the abandoned court awards nobody a match.
    const winners = [...a1!.homeP, ...a2!.awayP, ...b2!.homeP];
    for (const p of r.persons) expect(by.get(p)!.won, `won ${p}`).toBe(winners.filter((w) => w === p).length);
    expect(winners.length, "anti-vacuity: six wins handed out").toBe(6);
  });

  it.skipIf(!HAS_DB)("RB7-O13 a no-show undone to scheduled leaves its absence rows unread", async () => {
    const r = await truthRig({ mode: "americano", rounds: 1 });
    const [c1] = await courts(r, 1);
    await recordAmericanoNoShow(r.auth, c1!.id, [c1!.homeP[0]!]);
    const [forfeit] = await sql<{ id: string; seq: number }[]>`select id, seq from score_events where fixture_id = ${c1!.id} and type = 'core.forfeit'`;
    await scoreEvent(r.auth, c1!.id, { expected_seq: forfeit!.seq, type: "core.void", payload: { event_id: forfeit!.id } });
    expect(await statusOf(c1!.id), "premise: undone to scheduled").toBe("scheduled");
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from fixture_absences where fixture_id = ${c1!.id}`;
    expect(n, "premise: the rows stay").toBe(1);
    const { by } = await tableOf(r);
    for (const p of [...c1!.homeP, ...c1!.awayP]) expect([by.get(p)!.credits, by.get(p)!.total], p).toEqual([0, 0]);
    // The rule's two halves, one at a time: above, the undo voids the forfeit AND reopens the match. Here the forfeit stays active and only
    // the status leaves the read set (written directly: no door does it alone) - the rows are still unread, by the status half by itself.
    const [, c2] = await courts(r, 1);
    await recordAmericanoNoShow(r.auth, c2!.id, [c2!.awayP[0]!]);
    expect((await withTenant(r.auth.orgId, (tx) => standingAbsences(tx, [c2!.id]))).get(c2!.id), "premise: read while forfeited").toEqual([c2!.awayP[0]!]);
    await sql`update fixtures set status = 'in_play' where id = ${c2!.id}`;
    expect((await withTenant(r.auth.orgId, (tx) => standingAbsences(tx, [c2!.id]))).has(c2!.id), "unread off the read statuses").toBe(false);
  });

  it.skipIf(!HAS_DB)("RB7-O13 the loader reads statuses, the ledger and the absences in one statement (one snapshot, n3)", async () => {
    const r = await truthRig({ mode: "americano", rounds: 1 });
    const [c1] = await courts(r, 1);
    await recordAmericanoNoShow(r.auth, c1!.id, [c1!.homeP[0]!]);
    const queries: string[] = [];
    const client = postgres(process.env.DATABASE_URL!, {
      max: 1,
      connection: { search_path: process.env.DB_SCHEMA ?? "seazn_club" },
      debug: (_c, q) => void queries.push(q),
    });
    try {
      const rows = await client.begin(async (tx) => {
        // As `withTenant` opens its transaction; only what the loader sends is counted.
        await tx`select set_config('app.current_org', ${r.auth.orgId}, true)`;
        await tx`set local role app_user`;
        queries.length = 0;
        return loadAmericanoStandings(tx as never, r.stageId);
      });
      expect(rows.length, "premise: the loader read the table").toBe(8);
    } finally {
      await client.end();
    }
    const reads = queries.filter((q) => !/^\s*(begin|commit)/i.test(q));
    expect(reads.length, reads.join("\n---\n")).toBe(1);
    expect(reads[0], "the one statement reads the absences").toMatch(/fixture_absences/);
    expect(reads[0], "and the fixtures' statuses").toMatch(/from fixtures f/);
  });

  it.skipIf(!HAS_DB)("RB7-O13 a same-side no-show re-recorded after the last round moves the table and the carry-over (read live)", async () => {
    // Task 7 m4: a rows-only re-record runs no onDecided, so nothing frozen is refreshed - the table and the carry-over must read live.
    const r = await truthRig({ mode: "americano", rounds: 1 });
    const [c1, c2] = await courts(r, 1);
    await playGeneric(r.auth, c2!.id, 24, 18);
    await recordAmericanoNoShow(r.auth, c1!.id, [c1!.homeP[0]!]);
    const ledger = await seqOf(c1!.id);
    await recordAmericanoNoShow(r.auth, c1!.id, [c1!.homeP[1]!]);
    expect(await seqOf(c1!.id), "premise: a rows-only re-record (the ledger did not move)").toBe(ledger);
    const { by } = await tableOf(r);
    expect([by.get(c1!.homeP[0]!)!.credits, by.get(c1!.homeP[1]!)!.credits], "the new absentee holds no credit, the old one does").toEqual([1, 0]);
    // The carry-over reads the same live rows: the person whose credit moved is seeded where the table now ranks them.
    const tables = await withTenant(r.auth.orgId, (tx) => americanoPlacementTables(tx, r.stageId, r.divisionId));
    const entrantOf = new Map(r.persons.map((p, i) => [p, r.ids[i]!]));
    const live = (await loaded(r)).map((row) => entrantOf.get(row.person_id)!);
    expect(tables[0]!.rows.map((x) => x.entrantId)).toEqual(live);
  });
});

describe("W7a Task 9: the carry-over seeds in the table's order (L1)", () => {
  it.skipIf(!HAS_DB)("RB7-L1 the carry-over seeds the next stage in the table's order, shared place split by name, withdrawn players not seeded", async () => {
    const r = await truthRig({ mode: "americano", rounds: 1, generate: false, start: false });
    const [ko] = await createStages(r.auth, r.divisionId, [
      {
        seq: 2,
        kind: "knockout",
        name: "KO",
        config: {},
        progression: { sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 4 }] }], placement: "rank_order", timing: "on_complete" },
      },
    ]);
    await generateStageFixtures(r.auth, r.stageId);
    await startDivision(r.auth, r.divisionId);
    const nameOf = new Map(r.persons.map((p, i) => [p, `Pad ${i + 1}`]));
    const [c1, c2] = await courts(r, 1);
    const minName = (ps: string[]) => ps.map((p) => nameOf.get(p)!).sort()[0]!;
    // The court whose home pair sorts LATER by name gets the better diff (+6 against +4), so the table's order differs from by-name order.
    const [better, worse] = minName(c1!.homeP) > minName(c2!.homeP) ? [c1!, c2!] : [c2!, c1!];
    await playGeneric(r.auth, better.id, 24, 18);
    await playGeneric(r.auth, worse.id, 24, 20);
    // Withdraw one of the best pair: they are not seeded, and their partner keeps the top place.
    const leaver = better.homeP[0]!;
    await withdrawEntrantCascade(r.auth, r.ids[r.persons.indexOf(leaver)]!);
    const byName = (ps: string[]) => [...ps].sort((a, b) => nameOf.get(a)!.localeCompare(nameOf.get(b)!, "en"));
    // By hand: 24 (+6) the better home pair; 24 (+4) the worse home pair, shared, split by name; then 20, then 18.
    const order = [...byName(better.homeP), ...byName(worse.homeP), ...byName(worse.awayP), ...byName(better.awayP)].filter((p) => p !== leaver);
    const done = await completeStage(r.auth, r.stageId);
    expect(done.qualified?.stage_id).toBe(ko!.id);
    const entrantOf = new Map(r.persons.map((p, i) => [p, r.ids[i]!]));
    expect(done.qualified?.entrants).toEqual(order.slice(0, 4).map((p) => entrantOf.get(p)));
    // differential: the old reading ranked points then name, so the worse pair (earlier names) was seeded first.
    expect(order[0], "premise: the table's first differs from the by-name first of the 24s").not.toBe(byName([...better.homeP, ...worse.homeP].filter((p) => p !== leaver))[0]);
  });

  it.skipIf(!HAS_DB)("RB7-E11 a leaver keeps a bye drawn before a seat they played, and (B4 I-1) a bye sat while present after their last seat", async () => {
    // No withdrawal time is stored (controller ruling 2026-12-04): the leave is derived as a lower bound - the draw of the first round
    // drawn after the last round that seats them on a court not expunged. Rulebook (Task 8): a bye counts when drawn before the leave.
    // Kept: an americano draws every round at once, so a sit-out drawn with (or before) a seat they then played is provably theirs.
    const am = await truthRig({ mode: "americano", rounds: 2, players: 9 });
    const seatedIn = async (r: TruthRig, round: number) => new Set((await courts(r, round)).flatMap((c) => [...c.homeP, ...c.awayP]));
    const a1 = await seatedIn(am, 1);
    const a2 = await seatedIn(am, 2);
    const kept = am.persons.find((p) => !a1.has(p))!;
    expect([a1.size, a2.has(kept)], "premise: one sits round 1 and is seated in round 2").toEqual([8, true]);
    for (const round of [1, 2]) for (const c of await courts(am, round)) await playGeneric(am.auth, c.id, 21, 15);
    await withdrawEntrantCascade(am.auth, am.ids[am.persons.indexOf(kept)]!);
    const k = (await tableOf(am)).by.get(kept)!;
    expect([k.byes, k.games], "the round-1 bye, drawn with the round-2 seat they played: kept").toEqual([1, 1]);

    // B4 batch-fix (ruling B4 I-1; RB7-B7): a mexicano draws round by round, and PR A's derived leave read a sit-out after the last seat
    // as having already left. The leave is now RECORDED (left after round 2: round 3 was not drawn), and it is authoritative - round 2 was
    // theirs, so the bye they sat in it stands.
    const mx = await truthRig({ mode: "mexicano", rounds: 7, players: 9 });
    const m1 = await seatedIn(mx, 1);
    for (const c of await courts(mx, 1)) await playGeneric(mx.auth, c.id, 21, 15);
    await generateStageFixtures(mx.auth, mx.stageId);
    const m2 = await seatedIn(mx, 2);
    const dropped = mx.persons.find((p) => !m2.has(p))!;
    expect(m2.size, "premise: one sits round 2").toBe(8);
    for (const c of await courts(mx, 2)) await playGeneric(mx.auth, c.id, 21, 15);
    await withdrawEntrantCascade(mx.auth, mx.ids[mx.persons.indexOf(dropped)]!);
    await generateStageFixtures(mx.auth, mx.stageId);
    expect(await roundCount(mx, 3), "premise: round 3 drawn without them").toBe(2);
    const d = (await tableOf(mx)).by.get(dropped)!;
    const [rec] = await sql<{ left_after_round: number | null }[]>`
      select left_after_round from americano_presence where stage_id = ${mx.stageId} and person_id = ${dropped}`;
    expect(rec?.left_after_round, "premise: the leave is recorded after round 2").toBe(2);
    // Byes: rounds 1-2 (in the field) not seated in - round 2, and round 1 if they sat it too. Games: round 1 if they played it.
    expect([d.byes, d.games], "the bye sat while present stands").toEqual([m1.has(dropped) ? 1 : 2, m1.has(dropped) ? 1 : 0]);
    // I1 (Task 9 review): an americano draws every round at once, so the time cannot tell a round before the leave from one after
    // it - the leave is read by round. Nine players, five rounds: one who played round 1 and sits out a LATER round withdraws after
    // round 1; that later sit-out is not a bye (they had left). By hand: 0 byes, 1 game.
    const up = await truthRig({ mode: "americano", rounds: 5, players: 9 });
    const u1 = await seatedIn(up, 1);
    let later: { p: string; round: number } | undefined;
    for (let round = 2; round <= 5 && later === undefined; round++) {
      const seated = await seatedIn(up, round);
      const p = up.persons.find((x) => u1.has(x) && !seated.has(x));
      if (p !== undefined) later = { p, round };
    }
    expect(later, "premise: someone seated in round 1 sits out a later round").toBeDefined();
    for (const c of await courts(up, 1)) await playGeneric(up.auth, c.id, 21, 15);
    await withdrawEntrantCascade(up.auth, up.ids[up.persons.indexOf(later!.p)]!);
    // Every court still standing is played, so every round is terminal and its sit-outs are byes.
    for (let round = 2; round <= 5; round++) for (const c of await courts(up, round)) if ((await statusOf(c.id)) === "scheduled") await playGeneric(up.auth, c.id, 21, 15);
    const l = (await tableOf(up)).by.get(later!.p)!;
    expect([l.byes, l.games], `round ${later!.round}'s sit-out came after they left`).toEqual([0, 1]);
    // The ones who stayed keep their byes: every other person's byes = the terminal rounds that do not seat them (by the stored rows).
    let stayed = 0;
    const final = (await tableOf(up)).by;
    for (const p of up.persons.filter((x) => x !== later!.p)) {
      let sat = 0;
      for (let round = 1; round <= 5; round++) if (!(await seatedIn(up, round)).has(p)) sat++;
      expect(final.get(p)!.byes, `byes ${p}`).toBe(sat);
      stayed++;
    }
    expect(stayed).toBe(8);
  }, 240_000);

  it.skipIf(!HAS_DB)("RB7-E11 the view after Generate lists every player at 0", async () => {
    // differential: today [] - the old leaderboard joined decided/finalized fixtures only.
    const r = await truthRig({ mode: "americano", rounds: 3 });
    const { view } = await tableOf(r);
    expect(view.leaderboard.length).toBe(8);
    expect(new Set(view.leaderboard.map((x) => x.person_id))).toEqual(new Set(r.persons));
    for (const row of view.leaderboard) expect([row.place, row.shared, row.total, row.games, row.byes]).toEqual([1, true, 0, 0, 0]);
    expect(view.settings).toEqual({ byeCredit: "average", matchLength: "game_out", roundMinutes: null });
  });
});

describe("W7a Task 9: abandonPolicy share on a pair round (G2)", () => {
  it.skipIf(!HAS_DB)("RB7-O3 an americano stage ignores abandonPolicy share inherited from its division: the abandon stays a four-credit abandon", async () => {
    // G2 (Task 8 review): `share` turns an abandon into a decided draw at the running score - a counted game. A share the stage
    // inherits (its league siblings need it) is ignored on a pair round; one set in the stage's OWN rules is refused at save (below).
    expect(PAIR_MINTING_STAGE_KINDS, "the literal in stage-decider-off.ts is the pair-minting kind set").toEqual([PAIR_ROUND_KIND]);
    const shared = { ...GENERIC_CONFIG, abandonPolicy: "share" };
    // single-sport: the control reads one module's own live-config path (a league sharing the abandon policy); the module is an input, not the claim
    expect((liveStageCfg(shared, { kind: "league", config: {} }, builtinModules.find((m) => m.key === "generic")! as never) as { abandonPolicy?: string }).abandonPolicy, "control: a league keeps sharing").toBe("share");
    const r = await truthRig({ mode: "americano", rounds: 1, config: shared });
    const [c1] = await courts(r, 1);
    await abandon(r, c1!.id);
    expect(await statusOf(c1!.id)).toBe("abandoned");
    const [f] = await sql<{ outcome: unknown }[]>`select outcome from fixtures where id = ${c1!.id}`;
    expect(f!.outcome).toBeNull();
    const { by } = await tableOf(r);
    for (const p of [...c1!.homeP, ...c1!.awayP]) expect([by.get(p)!.credits, by.get(p)!.games], p).toEqual([1, 0]);
  });

  it.skipIf(!HAS_DB)("RB7-O3 abandonPolicy share in an americano stage's OWN rules is refused at save, on create and on the rules PUT; replay saves and a league takes share", async () => {
    // Task 9 fix round 1 (m2): never ignored silently where the organiser typed it - refused on the field, CONFIG_INVALID.
    const refusal = async (p: Promise<unknown>) => {
      try {
        await p;
        return null;
      } catch (e) {
        const err = e as { code?: string; data?: { issues?: { path?: unknown[] }[] }; extra?: { issues?: { path?: unknown[] }[] } };
        return { code: err.code, path: (err.data ?? err.extra)?.issues?.[0]?.path };
      }
    };
    const r = await truthRig({ mode: "americano", rounds: 1, generate: false, start: false });
    const americano = (seq: number, rules: Record<string, unknown>) => ({ seq, kind: "americano", name: `A${seq}`, config: { mode: "americano", courtCount: 2, rounds: 1, rules } }) as never;
    expect(await refusal(createStages(r.auth, r.divisionId, americano(2, { abandonPolicy: "share" }))), "create").toEqual({ code: "CONFIG_INVALID", path: ["abandonPolicy"] });
    expect(await refusal(putStageRules(r.auth, r.stageId, { rules: { abandonPolicy: "share" } })), "rules PUT").toEqual({ code: "CONFIG_INVALID", path: ["abandonPolicy"] });
    const [{ config }] = await sql<{ config: { rules?: unknown } }[]>`select config from stages where id = ${r.stageId}`;
    expect(config.rules, "nothing written").toBeUndefined();
    expect(await refusal(putStageRules(r.auth, r.stageId, { rules: { abandonPolicy: "replay" } })), "replay saves").toBeNull();
    expect(await refusal(createStages(r.auth, r.divisionId, { seq: 3, kind: "league" as never, name: "L", config: { rules: { abandonPolicy: "share" } } })), "a league takes share").toBeNull();
  });
});

describe("W7a Task 9: the roster is per person (T8 review Q4)", () => {
  it.skipIf(!HAS_DB)("RB7-E11 a person merge never seats or tallies one person twice: merging two players of one round is refused, a merged late entrant reads once", async () => {
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    const [c1] = await courts(r, 1);
    // (a) Two persons seated in one round are two people: refused by name, nothing moves.
    let err: unknown;
    try {
      await mergePersons(r.auth, c1!.homeP[0]!, c1!.awayP[0]!, { confirmedBy: r.auth.userId! });
    } catch (e) {
      err = e;
    }
    expect((err as { code?: string }).code, String(err)).toBe("MERGE_SEATED_TOGETHER");
    const [{ m }] = await sql<{ m: string | null }[]>`select merged_into as m from persons where id = ${c1!.awayP[0]!}`;
    expect(m).toBeNull();
    // (b) A late entrant never seated, merged into a seated player: the survivor now holds two individual entrants of the division.
    const [late] = await sql<{ id: string }[]>`
      insert into persons (org_id, full_name, consent) values (${r.auth.orgId}, ${"Late " + randomUUID().slice(0, 4)}, ${sql.json({})}) returning id`;
    await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: "Late", seed: 9, members: [{ person_id: late!.id, is_captain: false, roles: [] }] }] as never);
    const survivor = r.persons[0]!;
    await mergePersons(r.auth, survivor, late!.id, { confirmedBy: r.auth.userId! });
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from entrants e join entrant_members em on em.entrant_id = e.id
       where e.division_id = ${r.divisionId} and e.kind = 'individual' and em.person_id = ${survivor} and e.status in ('registered', 'confirmed')`;
    expect(n, "premise: the survivor holds two active individual entrants").toBe(2);
    const { view } = await tableOf(r);
    expect(view.leaderboard.filter((x) => x.person_id === survivor).length, "one row").toBe(1);
    expect(view.leaderboard.length).toBe(8);
    for (const c of await courts(r, 1)) await playGeneric(r.auth, c.id, 24, 18);
    expect((await generateStageFixtures(r.auth, r.stageId)).created).toBe(2);
    const seated = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 2).flatMap((f) => f.people);
    expect(seated.length).toBe(8);
    expect(new Set(seated).size, "each person seated once").toBe(8);
  });
});

describe("W7a Task 9 fix round 1: one field rule, and a merge that waits for the draw", () => {
  it.skipIf(!HAS_DB)("RB7-R1 a team of several in an americano division is refused at Generate by name; the table and the carry-over read one-person entrants only (m1)", async () => {
    const r = await truthRig({ mode: "americano", rounds: 1, generate: false, start: false });
    const members: string[] = [];
    for (const n of ["Tea", "Tim"]) {
      const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${r.auth.orgId}, ${n}, ${sql.json({})}) returning id`;
      members.push(p!.id);
    }
    // A team of two, stored directly (as one stored before its division was narrowed). A one-person team plays as its person
    // (withdrawal-americano.test.ts "an americano over TEAM entrants"): the rule is one member, one player.
    const [team] = await sql<{ id: string }[]>`
      insert into entrants (division_id, org_id, kind, display_name, status) values (${r.divisionId}, ${r.auth.orgId}, 'team', 'Team T', 'registered') returning id`;
    for (const m of members) await sql`insert into entrant_members (entrant_id, person_id, org_id) values (${team!.id}, ${m}, ${r.auth.orgId})`;
    let err: unknown;
    try {
      await generateStageFixtures(r.auth, r.stageId);
    } catch (e) {
      err = e;
    }
    expect([(err as { code?: string }).code, (err as { extra?: { entrant_ids?: string[] } }).extra?.entrant_ids], String(err)).toEqual(["AMERICANO_TEAM_ENTRANT", [team!.id]]);
    expect((await fixturesOf(r.stageId)).length, "nothing drawn").toBe(0);
    // The table's field is the one-person entrants: the team's two members are not on it.
    const rows = await loaded(r);
    expect(rows.map((x) => x.person_id).sort()).toEqual([...r.persons].sort());
    // Withdrawn, the team no longer stops the draw; the carry-over seeds each individual once, never the team.
    await sql`update entrants set status = 'withdrawn' where id = ${team!.id}`;
    expect((await generateStageFixtures(r.auth, r.stageId)).created).toBe(2);
    const tables = await withTenant(r.auth.orgId, (tx) => americanoPlacementTables(tx, r.stageId, r.divisionId));
    const seeded = tables[0]!.rows.map((x) => x.entrantId);
    expect(new Set(seeded).size, "one seed per entrant").toBe(seeded.length);
    expect([...seeded].sort()).toEqual([...r.ids].sort());
  });

  it.skipIf(!HAS_DB)("RB7-E11 a person merge waits for a draw in flight on the division (the division lock), so the co-seat check sees the round it draws (m4)", async () => {
    // A draw holds `division:` while it seats a round. The merge takes the same lock before it reads who sits together, so a round
    // committed in between is seen and refused, never seated under it. Proved with a second connection holding the lock.
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    const [late] = await sql<{ id: string }[]>`
      insert into persons (org_id, full_name, consent) values (${r.auth.orgId}, ${"Late " + randomUUID().slice(0, 4)}, ${sql.json({})}) returning id`;
    await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: "Late", seed: 9, members: [{ person_id: late!.id, is_captain: false, roles: [] }] }] as never);
    const holder = postgres(process.env.DATABASE_URL!, { max: 1, connection: { search_path: process.env.DB_SCHEMA ?? "seazn_club" } });
    let release!: () => void;
    const released = new Promise<void>((res) => (release = res));
    let held!: () => void;
    const isHeld = new Promise<void>((res) => (held = res));
    const holding = holder.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${"division:" + r.divisionId}))`;
      held();
      await released;
    });
    try {
      await isHeld;
      let done = false;
      const merging = mergePersons(r.auth, r.persons[0]!, late!.id, { confirmedBy: r.auth.userId! }).then((m) => {
        done = true;
        return m;
      });
      await new Promise((res) => setTimeout(res, 1500));
      expect(done, "the merge waits while the division's lock is held").toBe(false);
      release();
      await holding;
      await merging;
      expect(done).toBe(true);
    } finally {
      release();
      await holding.catch(() => undefined);
      await holder.end();
    }
  });
});

describe("W7a PR B Task 4: the loader reads each counted court's folded state (X-AM-9, RB7-S2)", () => {
  it.skipIf(!HAS_DB)("X-AM-9 RB7-S2 B4 I-2 a counted court with no folded state is named on its court and counts nothing - never read as 0-0, never the whole table refused", async () => {
    // Assumption made a guard: a decided or finalized fixture was folded, so its state is stored. One without is a broken read. B4 batch-fix
    // (ruling B4 I-2): it degrades ALONE - named on its court (AMERICANO_COURT_UNREADABLE), no points and no game for its four, and no bye
    // either (they were seated) - while the table, the panel and every other court stay readable.
    const r = await truthRig({ mode: "americano", rounds: 1 });
    const [c1, c2] = await courts(r, 1);
    await playGeneric(r.auth, c1!.id, 24, 18);
    await playGeneric(r.auth, c2!.id, 21, 15);
    expect((await loaded(r)).filter((x) => x.points === 24).length, "premise: the court counts").toBe(2);
    await sql`delete from match_states where fixture_id = ${c1!.id}`;
    expect(await statusOf(c1!.id), "premise: still decided").toBe("decided");
    const rows = await loaded(r);
    const four = [...c1!.homeP, ...c1!.awayP];
    expect(rows.filter((x) => four.includes(x.person_id)).map((x) => [x.points, x.games, x.byes]), "the unreadable court counts nothing, not 0-0").toEqual(four.map(() => [0, 0, 0]));
    expect(rows.filter((x) => x.points === 21).length, "the other court still counts").toBe(2);
    const view = await americanoView(r.auth, r.stageId);
    const named = view.rounds.flatMap((x) => x.matches).map((m) => [m.fixture_id, m.unreadable]);
    expect(named.sort(), "named on its court only").toEqual([[c1!.id, "AMERICANO_COURT_UNREADABLE"], [c2!.id, null]].sort());
  });

  it.skipIf(!HAS_DB)("B4 D-5 an unreadable court refuses the mexicano draw by name and leaves the stored table as last written", async () => {
    // T15 F1 (review I1): the panel degrades one unreadable court alone (above), but the STORED table (the public Standings tab, GET
    // /standings), the completion's places and the next mexicano round must never be computed without that court's points. Each refuses
    // by name, STAGE_NOT_READY `americano_court_unreadable` naming the fixture, and the best-effort refold keeps the last good snapshot.
    // differential: today the refold stores the short table (c1's four at 0) and Draw next round seats round 2 on it.
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    const [c1, c2] = await courts(r, 1);
    await playGeneric(r.auth, c1!.id, 24, 18);
    await playGeneric(r.auth, c2!.id, 21, 15);
    const stored = async () => {
      const rows = await sql<{ rows: { entrantId: string; points: number }[] }[]>`select rows from standings_snapshots where stage_id = ${r.stageId}`;
      return rows.map((x) => x.rows.map((row) => [row.entrantId, row.points] as const).sort());
    };
    const before = await stored();
    // The hand-worked totals: each player banks their pair's score (24, 18, 21, 15 twice each).
    expect(before.length, "premise: one stored table").toBe(1);
    expect(before[0]!.map(([, p]) => p).sort((a, b) => a - b), "premise: the refold stored every court").toEqual([15, 15, 18, 18, 21, 21, 24, 24]);
    await sql`delete from match_states where fixture_id = ${c1!.id}`;
    const named = { code: "STAGE_NOT_READY", extra: { reason: AMERICANO_COURT_UNREADABLE_REASON, fixture_id: c1!.id, round: 1 } };
    await expect(recomputeStandings(r.auth.orgId, r.stageId), "the refold refuses by name").rejects.toMatchObject(named);
    await refoldStageTable(r.auth.orgId, { id: r.stageId, kind: "americano" }, "skip");
    expect(await stored(), "the stored table is as last written").toEqual(before);
    await expect(drawNextMexicanoRound(r.auth, r.stageId), "Draw next round refuses by name").rejects.toMatchObject(named);
    expect(await roundCount(r, 2), "nothing drawn").toBe(0);
    await expect(completeStage(r.auth, r.stageId), "Finish refuses by name: no places from a short table").rejects.toMatchObject(named);
    const [{ status }] = await sql<{ status: string }[]>`select status from stages where id = ${r.stageId}`;
    expect(status, "not completed").not.toBe("complete");
  });
});

describe("W7a Task 9: the counted predicate is sport-independent (L3, E12)", () => {
  it.skipIf(!HAS_DB)("RB7-L3 the counted predicate is sport-independent: a walkover moves the table and its finalize keeps it, in every sport offered americano", async () => {
    // Per sport: a no-show's walkover credits the present (O1) and a finalize of it is still read (finalized is in the one set). The counted
    // half (points) is swept per sport in americano-points-sports.test.ts (app PR B Task 4: the engine's per-sport points table); here a
    // walkover banks nobody points in any sport (X-AM-9 RB7-S2) - asserted, not assumed.
    const swept: string[] = [];
    const refused: string[] = [];
    const checked = await forEachSportAsync(async ({ key, module: m }) => {
      const variant = key === "generic" ? "score" : Object.keys(m.variants)[0]!;
      if (ruleRefusalOf(m, variant, "americano") !== null) {
        refused.push(key);
        return;
      }
      const r = await truthRig({ sport: key, variant, mode: "americano", rounds: 1 });
      const [c1] = await courts(r, 1);
      const before = await loaded(r);
      expect(before.every((x) => x.credits === 0 && x.total === 0), `${key}: nothing credited yet`).toBe(true);
      await recordAmericanoNoShow(r.auth, c1!.id, [c1!.homeP[0]!]);
      const credits = async () => new Map((await loaded(r)).map((x) => [x.person_id, x.credits]));
      const after = await credits();
      expect([...c1!.homeP, ...c1!.awayP].map((p) => after.get(p)), `${key}: the walkover moved the table`).toEqual([0, ...c1!.homeP.slice(1).map(() => 1), ...c1!.awayP.map(() => 1)]);
      await finalizeFixture(r.auth, c1!.id, await seqOf(c1!.id));
      expect(await statusOf(c1!.id), key).toBe("finalized");
      expect(await credits(), `${key}: the finalized walkover is still read`).toEqual(after);
      expect((await loaded(r)).every((x) => x.points === 0), `${key}: a walkover banks no points`).toBe(true);
      swept.push(key);
    });
    expect(checked, "the registry holds sports").toBeGreaterThan(0);
    expect(swept.length + refused.length, "every sport swept or refused by the rule").toBe(checked);
    expect(swept.length, `checked >= 5 (refused: ${refused.join(", ")})`).toBeGreaterThanOrEqual(5);
    expect(swept).toContain("generic");
  }, 600_000);

  it("RB7-E12 the sport sweep enumerates every sport the product offers americano on, and the count is the registry less the refused", async () => {
    const offered: string[] = [];
    const refused: string[] = [];
    const checked = await forEachSportAsync(async ({ key, module: m }) => {
      const variant = key === "generic" ? "score" : Object.keys(m.variants)[0]!;
      (ruleRefusalOf(m, variant, "americano") === null ? offered : refused).push(key);
    });
    expect(checked).toBeGreaterThan(0);
    expect(offered.length + refused.length).toBe(checked);
    expect(offered.length, "anti-vacuity").toBeGreaterThanOrEqual(5);
    expect(refused, "chess and the team sports are refused").toContain("boardgame");
  });
});
