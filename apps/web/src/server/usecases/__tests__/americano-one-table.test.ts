// W7a app PR A Task 15 fix wave (review I1): ONE americano/mexicano table on every surface. The stored table of an americano stage
// (`standings_snapshots`) is written from the one standings function (`loadAmericanoStandings` -> `americanoStandings`), mapped onto the
// players' individual entrants - never the league fold of the per-round PAIR entrants it used to be. Every reader of the stored table
// reads it: the public Standings tab (`public_standings_v`), `GET /stages/{id}/standings` (`getStandings`), the Standings export
// (`buildDivisionDocModel`), the embed and the public API. Driven before the fix (2026-12-05, a 5-player americano, env w7a): the panel
// ranked Pad 4, Pad 2, Pad 5, Pad 3, Pad 1 by total; the stored table, the view, GET /standings and the export all listed EIGHT pair
// entrants ("Pad 1 / Pad 4" first on 4 league points). The news recap never reads an americano table (org-posts' own TABLE_KINDS is
// league/group/swiss), so it is no reader here.
//
// EXPECTED VALUES: the all-level case is worked by hand from the rulebook (L1, L4, L4a, B5): five players on one court, every match 20-20,
// each player sits one of the five rounds and plays four - points 80, credit 1 x 80/4 = 20, total 100, diff 0, won 0, so every player
// shares place 1. The divergent case asserts PARITY with the panel's table (whose values the Task 8/9 suites work by hand) and that the
// stored table differs from the league fold of the pairs it replaced.
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { americanoView } from "../americano";
import { recordAmericanoNoShow } from "../americano-off-script";
import { buildDivisionDocModel } from "../exports";
import { refoldAmericanoTableOf, scoreEvent } from "../scoring";
import { completeStage, generateStageFixtures, getStandings } from "../stages";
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

interface Stored {
  entrantId: string;
  rank?: number;
  points: number;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  level?: boolean;
  metrics: Record<string, number>;
}

/** The stored table's rows, in stored order. */
async function storedRows(stageId: string): Promise<Stored[]> {
  const snaps = await sql<{ pool_id: string | null; rows: Stored[] }[]>`select pool_id, rows from standings_snapshots where stage_id = ${stageId}`;
  expect(snaps.map((s) => s.pool_id), "one stored table, no pool").toEqual([null]);
  return snaps[0]!.rows;
}

/** entrant id -> { kind, person (its one member), display name }. */
async function entrantsOf(divisionId: string) {
  const rows = await sql<{ id: string; kind: string; display_name: string; persons: string[] }[]>`
    select e.id, e.kind, e.display_name, array(select em.person_id from entrant_members em where em.entrant_id = e.id) as persons
      from entrants e where e.division_id = ${divisionId}`;
  return new Map(rows.map((r) => [r.id, r]));
}

/** The panel's table as [person, place, total, won, games, diff]. */
async function panel(r: TruthRig) {
  return (await americanoView(r.auth, r.stageId)).leaderboard;
}

/** Stored rows as the panel's tuple, through each row's entrant's one member. Refuses a pair or a team. */
async function asPanel(r: TruthRig, rows: readonly Stored[]) {
  const ents = await entrantsOf(r.divisionId);
  return rows.map((row) => {
    const e = ents.get(row.entrantId);
    expect(e, `row ${row.entrantId} names an entrant of the division`).toBeDefined();
    expect([e!.kind, e!.persons.length], `row ${row.entrantId} is one player`).toEqual(["individual", 1]);
    return [e!.persons[0], row.rank, row.points, row.won, row.played, row.metrics.diff];
  });
}

async function playAll(r: TruthRig, scores: readonly (readonly [number, number])[]): Promise<number> {
  const fx = await fixturesOf(r.stageId);
  let i = 0;
  for (const f of fx) {
    const [h, a] = scores[i++ % scores.length]!;
    await playGeneric(r.auth, f.id, h, a);
  }
  return fx.length;
}

describe("W7a T15 I1: one americano table on every surface", () => {
  it.skipIf(!HAS_DB)("RB7-L1 a completed americano's stored table is the panel's table: individual players, place, total (every reader)", async () => {
    // differential: before the fix the stored table held 8 pair entrants ranked by league points.
    const r = await truthRig({ mode: "americano", players: 5, rounds: 5 });
    await sql`update competitions set visibility = 'public' where id = ${r.competitionId}`;
    expect(await playAll(r, [[24, 18], [10, 30], [21, 20], [5, 27], [16, 16]]), "premise: five courts played").toBe(5);
    const done = await completeStage(r.auth, r.stageId);
    expect(done.completed, JSON.stringify(done)).toBe(true);

    const table = await panel(r);
    expect(table.length, "premise: five players on the panel").toBe(5);
    expect(table.some((x) => x.credit > 0), "premise: a bye credit is in the totals").toBe(true);
    const expected = table.map((x) => [x.person_id, x.place, x.total, x.won, x.games, x.diff]);

    const stored = await storedRows(r.stageId);
    expect(await asPanel(r, stored), "the stored table").toEqual(expected);
    const pub = await sql<{ rows: Stored[] }[]>`select rows from public_standings_v where division_id = ${r.divisionId}`;
    expect(pub.length, "the public view serves one table").toBe(1);
    expect(await asPanel(r, pub[0]!.rows), "the public Standings tab's read").toEqual(expected);
    const api = await getStandings(r.auth, r.stageId);
    expect(await asPanel(r, api.rows as Stored[]), "GET /stages/{id}/standings").toEqual(expected);

    // The export prints the stored table: its rows in the panel's order, each named by the player's entrant.
    const ents = await entrantsOf(r.divisionId);
    const nameOf = new Map([...ents.values()].filter((e) => e.kind === "individual").map((e) => [e.persons[0]!, e.display_name]));
    const doc = await buildDivisionDocModel(r.auth, r.divisionId, "standings", { printedAt: "2026-12-05T09:00:00.000Z" });
    const printed = doc.sections.flatMap((s) => s.table?.rows ?? []).map((row) => [row[0], row[1]]);
    expect(printed, "the Standings export").toEqual(table.map((x) => [x.place, nameOf.get(x.person_id)]));

    // The completion event names the players in the same places.
    const [ev] = await sql<{ payload: { places: { entrantId: string; rank: number }[] } }[]>`
      select payload from division_events where division_id = ${r.divisionId} and type = 'stage_completed' order by seq desc limit 1`;
    expect(ev, "premise: the completion is on the ledger").toBeDefined();
    expect(ev!.payload.places.map((p) => [ents.get(p.entrantId)?.persons[0], p.rank]), "stage_completed places").toEqual(table.map((x) => [x.person_id, x.place]));
  }, 120_000);

  it.skipIf(!HAS_DB)("RB7-L4 every match level: the stored table shares place 1 among all five, each at a total of 100 (hand-worked)", async () => {
    // By hand, per player seated on g of the five courts (read from the stored rows): points 20g, sit-outs 5 - g, credit (5 - g) x 20g/g
    // = 100 - 20g, so total 100, diff 0, no win, g level results - one shared place for all five, whoever the draw benched.
    const r = await truthRig({ mode: "americano", players: 5, rounds: 5 });
    expect(await playAll(r, [[20, 20]]), "premise: five courts").toBe(5);
    expect((await completeStage(r.auth, r.stageId)).completed).toBe(true);
    const seats = new Map<string, number>();
    for (const f of await fixturesOf(r.stageId)) for (const p of f.people) seats.set(p, (seats.get(p) ?? 0) + 1);
    expect([...seats.values()].reduce((a, b) => a + b, 0), "premise: twenty seats").toBe(20);
    const stored = await storedRows(r.stageId);
    expect(stored.length, "five players, no pair").toBe(5);
    const ents = await entrantsOf(r.divisionId);
    expect(new Set(stored.map((x) => ents.get(x.entrantId)!.persons[0])), "each player once").toEqual(new Set(r.persons));
    for (const row of stored) {
      const g = seats.get(ents.get(row.entrantId)!.persons[0]!) ?? 0;
      expect([row.rank, row.points, row.played, row.won, row.drawn, row.lost, row.metrics.for, row.metrics.diff, row.level ?? false], row.entrantId).toEqual([
        1, 100, g, 0, g, 0, 20 * g, 0, false,
      ]);
    }
  }, 120_000);

  it.skipIf(!HAS_DB)("RB7-L1 a mexicano finished after three rounds: the stored table is the panel's table", async () => {
    const r = await truthRig({ mode: "mexicano", players: 5, rounds: 3 });
    const scores: [number, number][] = [[24, 10], [12, 21], [18, 18]];
    for (let round = 1; round <= 3; round++) {
      const court = (await fixturesOf(r.stageId)).filter((f) => f.round_no === round);
      expect(court.length, `premise: round ${round} holds one court`).toBe(1);
      await playGeneric(r.auth, court[0]!.id, scores[round - 1]![0], scores[round - 1]![1]);
      if (round < 3) expect((await generateStageFixtures(r.auth, r.stageId)).created, `round ${round + 1} drawn`).toBe(1);
    }
    expect((await completeStage(r.auth, r.stageId)).completed).toBe(true);
    const table = await panel(r);
    expect(table.some((x) => x.credit > 0), "premise: a bye credit is in the totals").toBe(true);
    expect(await asPanel(r, await storedRows(r.stageId))).toEqual(table.map((x) => [x.person_id, x.place, x.total, x.won, x.games, x.diff]));
  }, 120_000);

  it.skipIf(!HAS_DB)("RB7-E11 nothing counted yet: the stored table lists every player, level, no place first", async () => {
    // Empty case: drawn, nothing played. A level table is no table to the export and the recap (`isLevelTable`).
    const r = await truthRig({ mode: "americano", players: 5, rounds: 5 });
    const api = await getStandings(r.auth, r.stageId);
    const rows = api.rows as Stored[];
    expect(rows.length, "every player is on the table").toBe(5);
    const ents = await entrantsOf(r.divisionId);
    for (const row of rows) {
      expect([ents.get(row.entrantId)?.kind, row.level, row.played, row.points], row.entrantId).toEqual(["individual", true, 0, 0]);
    }
    await expect(buildDivisionDocModel(r.auth, r.divisionId, "standings", { printedAt: "2026-12-05T09:00:00.000Z" })).rejects.toMatchObject({
      code: "STANDINGS_NOT_AVAILABLE",
    });
  }, 120_000);

  it.skipIf(!HAS_DB)("W7a T15 round 2 the stored table follows the session mid-way: after a result, a no-show, an abandon, a cancel and a withdrawal", async () => {
    // The review's scenario: a GET /standings on a miss stores the table before play (here: level, every player); without a refold
    // on each write it then stayed that way until Finish while the panel moved on. After EACH write, the stored table, the public
    // view and GET /standings equal the panel's table (whose values the Task 8/9 suites work by hand).
    const r = await truthRig({ mode: "americano", players: 5, rounds: 6 });
    await sql`update competitions set visibility = 'public' where id = ${r.competitionId}`;
    const courts = await fixturesOf(r.stageId);
    expect(courts.map((c) => c.round_no), "premise: six courts, one a round").toEqual([1, 2, 3, 4, 5, 6]);
    expect((await getStandings(r.auth, r.stageId)).rows.length, "premise: a GET stored the level table before play").toBe(5);
    let checked = 0;
    const parity = async (after: string) => {
      const want = (await panel(r)).map((x) => [x.person_id, x.place, x.total, x.won, x.games, x.diff]);
      expect(await asPanel(r, await storedRows(r.stageId)), `${after}: the stored table`).toEqual(want);
      const [pub] = await sql<{ rows: Stored[] }[]>`select rows from public_standings_v where division_id = ${r.divisionId}`;
      expect(await asPanel(r, pub!.rows), `${after}: the public Standings tab's read`).toEqual(want);
      expect(await asPanel(r, (await getStandings(r.auth, r.stageId)).rows as Stored[]), `${after}: GET /standings`).toEqual(want);
      checked++;
    };

    await playGeneric(r.auth, courts[0]!.id, 24, 18);
    await parity("a result");
    await playGeneric(r.auth, courts[1]!.id, 21, 15);
    await parity("a second result");
    // A no-show: the absent player gets nothing, the other three a credit (L4a) - the table moves without a counted game.
    await recordAmericanoNoShow(r.auth, courts[2]!.id, [courts[2]!.people[0]!]);
    await parity("a no-show");
    // An abandon: started, then abandoned - each of the four credited, no outcome.
    await scoreEvent(r.auth, courts[3]!.id, { expected_seq: 0, type: "core.start", payload: {} });
    await scoreEvent(r.auth, courts[3]!.id, { expected_seq: 1, type: "core.abandon", payload: { reason: "rain" } });
    expect((await fixturesOf(r.stageId))[3]!.status, "premise").toBe("abandoned");
    await parity("an abandon");
    // A cancel: no product path cancels an americano court in PR A (the one `cancelled` writer is the quick-match skip, a league's),
    // so it is SQL-seeded; it credits nobody, and the table it leaves is the one the next write stores.
    await sql`update fixtures set status = 'cancelled' where id = ${courts[4]!.id}`;
    await playGeneric(r.auth, courts[5]!.id, 10, 21);
    await parity("a cancel, then a result");
    // A withdrawal. Every court is settled, so the cascade writes no fixture - only her presence row (left after round 6, the last) and her
    // status. B4 batch-fix (B4 I-1; RB7-B7, F13): a RECORDED leave is authoritative - she was in the field for every round, so a sit-out
    // after her last seat was sat while present and its bye and credit stand (PR A's derived "last seat + 1" bound no longer cuts it).
    // The leaver: one who has played and sat out a round after her last seat.
    const lastSeat = (p: string) => Math.max(0, ...courts.filter((c) => c.people.includes(p)).map((c) => c.round_no!));
    const before = await panel(r);
    const leaver = r.persons.find((p) => before.find((x) => x.person_id === p)!.games > 0 && lastSeat(p) < 6);
    expect(leaver, `premise: a player who played and sat out after her last seat: ${JSON.stringify(courts.map((c) => c.people))}`).toBeDefined();
    await withdrawEntrantCascade(r.auth, r.ids[r.persons.indexOf(leaver!)]!);
    const totalOf = (rows: Awaited<ReturnType<typeof panel>>) => rows.find((x) => x.person_id === leaver)!.total;
    const rowOf = (rows: Awaited<ReturnType<typeof panel>>) => rows.find((x) => x.person_id === leaver)!;
    const after = await panel(r);
    expect(rowOf(before).byes, "premise: she has sat out").toBeGreaterThan(0);
    const [rec] = await sql<{ left_after_round: number | null }[]>`
      select left_after_round from americano_presence where stage_id = ${r.stageId} and person_id = ${leaver!}`;
    expect(rec?.left_after_round, "premise: the leave is recorded after round 6, the last").toBe(6);
    expect([rowOf(after).byes, rowOf(after).credit, totalOf(after)], "B7: the byes she sat while present, and their credit, stand").toEqual([
      rowOf(before).byes,
      rowOf(before).credit,
      totalOf(before),
    ]);
    await parity("a withdrawal");
    expect(checked, "anti-vacuity: every write checked").toBe(6);
  }, 120_000);
});

describe("W7a T15 round 3 (m-r2a) the abandon's americano refold never rejects", () => {
  it.skipIf(!HAS_DB)("W7a T15 m-r2a a stage read that THROWS (after the abandon committed) is logged, never thrown into the request", async () => {
    const r = await truthRig({ players: 4, rounds: 1 });
    // A malformed fixture id makes the stage read itself throw (invalid uuid) - the read the fix moved inside the best-effort try.
    let threw: unknown = null;
    await refoldAmericanoTableOf(r.auth, "not-a-uuid", "result").catch((e: unknown) => {
      threw = e;
    });
    expect(threw, "the read's failure must not reach the caller (a 500 that skips the idempotency write)").toBeNull();
    // Premise: that read really does throw on this id (else the test proves nothing).
    await expect(sql`select 1 from fixtures where id = ${"not-a-uuid"}`).rejects.toThrow();
  });
});
