// W7b PR 1 T4: a confirmed ladder result moves the ladder by the rulebook (rulebook-W7-americano-mexicano-ladder.md §10).
//
// Every order below is written by hand from the RB7-D rows: the six players are P1 (seed 1) to P6, and "152346" reads
// the ladder top rung first. None is computed by the code under test. The results go through the product's own doors
// (`issueChallenge`, `scoreEvent`), so what is proven is the hook and not the module alone.
//
// Single sport (generic) for the order: it lives in the stage and no sport module reads it. RB7-D31 is the one row about
// a sport's own result, so it runs football.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql, withTenant } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants, deleteEntrant } from "../entrants";
import { completeStage, createStages, generateStageFixtures, getStandings, issueChallenge } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { LadderWriteRefused, appendLadderEvent, loadLadder, recordLadderMatch, recordLadderResult } from "../ladder";
import { ladderOrder } from "../../../../../../packages/reference/src/index.ts";
import { seedBracket } from "../../engine-db/__tests__/helpers/seed-bracket";
import { GENERIC_CONFIG, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

interface Rig {
  auth: AuthCtx;
  divisionId: string;
  stageId: string;
  /** Entrant ids by seed: `ids[0]` is P1. */
  ids: string[];
}

/** A ladder of `n` seeded players whose limits refuse nothing here (they are ladder-challenge-rules-w7b-ladder.test.ts's), running unless
 *  `start` is false. */
async function ladder(n = 6, { start = true }: { start?: boolean } = {}): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  await setOrgPlan(auth.orgId, "pro");
  await invalidateOrgEntitlements(auth.orgId);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Ladder hook " + randomUUID().slice(0, 6), visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG });
  const rows = await createEntrants(
    auth,
    division.id,
    Array.from({ length: n }, (_, i) => ({ kind: "individual" as const, display_name: `P${i + 1}`, seed: i + 1, members: [] })),
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "ladder" as never, name: "Club ladder", config: { challengeRange: 10, maxOpenSent: 10, maxOpenReceived: 10 } });
  await generateStageFixtures(auth, stage!.id);
  if (start) await startDivision(auth, division.id);
  return { auth, divisionId: division.id, stageId: stage!.id, ids: rows.map((r) => r.id) };
}

/** Entrant ids as seed digits, top rung first: "152346". */
const digits = (r: Rig, order: readonly string[]) => order.map((id) => String(r.ids.indexOf(id) + 1)).join("");

/** The stored order, as the panel and the API read it. */
async function stored(r: Rig): Promise<string> {
  const [row] = await sql<{ o: string[] | null }[]>`select config->'ladder_order' as o from stages where id = ${r.stageId}`;
  return row!.o === null ? "none" : digits(r, row!.o);
}

const nextSeq = async (fixtureId: string) =>
  (await sql<{ n: number }[]>`select coalesce(max(seq), 0)::int as n from score_events where fixture_id = ${fixtureId}`)[0]!.n;

const post = async (r: Rig, fixtureId: string, type: string, payload: unknown = {}) =>
  scoreEvent(r.auth, fixtureId, { expected_seq: await nextSeq(fixtureId), type, payload } as never);

/** `challenger` (home) challenges `target`; seeds, not rungs. */
const challenge = async (r: Rig, challenger: number, target: number) =>
  (await issueChallenge(r.auth, r.stageId, { challenger_id: r.ids[challenger - 1]!, opponent_id: r.ids[target - 1]! })).fixture_id;

/** The match is played to a result: who won, the challenger or the player challenged. */
async function play(r: Rig, fixtureId: string, won: "challenger" | "defender"): Promise<void> {
  if ((await nextSeq(fixtureId)) === 0) await post(r, fixtureId, "core.start");
  await post(r, fixtureId, "generic.result", won === "challenger" ? { p1Score: 21, p2Score: 11 } : { p1Score: 9, p2Score: 21 });
}

/** The organiser's undo of the newest standing event of the match. */
async function undo(r: Rig, fixtureId: string): Promise<void> {
  const [last] = await sql<{ id: string }[]>`
    select e.id from score_events e
     where e.fixture_id = ${fixtureId} and e.type <> 'core.void'
       and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.type = 'core.void' and v.payload->>'event_id' = e.id::text)
     order by e.seq desc limit 1`;
  await post(r, fixtureId, "core.void", { event_id: last!.id });
}

/** The standing result is taken back and the other one entered. */
async function correct(r: Rig, fixtureId: string, won: "challenger" | "defender"): Promise<void> {
  await undo(r, fixtureId);
  await play(r, fixtureId, won);
}

/** The stored standings, as seeds; "none" when nothing is stored. An id that is no player's reads "0". */
async function table(r: Rig): Promise<string> {
  const [snap] = await sql<{ rows: { entrantId: string }[] }[]>`
    select rows from standings_snapshots where stage_id = ${r.stageId} and pool_id is null`;
  return snap === undefined ? "none" : digits(r, snap.rows.map((x) => x.entrantId));
}

/** What a failed hook leaves: the match is decided and the ladder never heard of it. */
async function loseResult(r: Rig, fixtureId: string): Promise<void> {
  await sql`delete from ladder_events where fixture_id = ${fixtureId}`;
}

interface LogRow {
  seq: number;
  kind: string;
  payload: Record<string, unknown>;
}
const logOf = (r: Rig, fixtureId?: string) =>
  sql<LogRow[]>`select seq::int as seq, kind, payload from ladder_events
                 where stage_id = ${r.stageId} ${fixtureId === undefined ? sql`` : sql`and fixture_id = ${fixtureId}`} order by seq`;

describe("W7b T4: a ladder result moves the ladder by the rulebook", () => {
  it.skipIf(!HAS_DB)("RB7-D1: rung 5 beats rung 2 and takes it; 2, 3 and 4 drop one", async () => {
    const r = await ladder();
    await play(r, await challenge(r, 5, 2), "challenger");
    expect(await stored(r)).toBe("152346");
  });

  it.skipIf(!HAS_DB)("RB7-D1: a walkover is a win: the player challenged does not turn up, and the challenger takes the rung", async () => {
    const r = await ladder();
    const fx = await challenge(r, 5, 2);
    await post(r, fx, "core.forfeit", { by: r.ids[1]!, reason: "walkover" });
    expect(await stored(r)).toBe("152346");
  });

  it.skipIf(!HAS_DB)("RB7-D2: the player challenged wins, and nobody moves", async () => {
    const r = await ladder();
    const fx = await challenge(r, 5, 2);
    await play(r, fx, "defender");
    expect(await stored(r)).toBe("123456");
    expect((await logOf(r, fx)).map((e) => e.payload.outcome), "the result is on the log").toEqual(["defender"]);
  });

  // T4b: the match is decided as a draw, not held for the organiser, so there is no winner to settle: a wrong score is taken back and
  // the right one entered. Every sport that can end level: ladder-level-result-w7b-ladder.test.ts.
  it.skipIf(!HAS_DB)("RB7-D31: a level result in a sport that allows one is a draw on the log, and nobody moves", async () => {
    const s = await seedBracket({ sport: "football", variant: "11-a-side", stageKind: "ladder", entrants: 6 });
    const ids = await sql<{ id: string }[]>`select id from entrants where division_id = ${s.divisionId} order by seed`;
    const r: Rig = { auth: s.auth, divisionId: s.divisionId, stageId: s.stageId, ids: ids.map((e) => e.id) };
    const fx = await challenge(r, 5, 2);
    await post(r, fx, "core.start");
    await post(r, fx, "football.period", { phase: "HT" });
    await post(r, fx, "football.period", { phase: "FT" });
    const drawn = await logOf(r, fx);
    expect(drawn.map((e) => e.payload.outcome)).toEqual(["draw"]);
    expect(await stored(r)).toBe("123456");

    // The challenger's goal had been left out: the same row says so.
    await undo(r, fx);
    await post(r, fx, "football.goal", { by: r.ids[4]! });
    await post(r, fx, "football.period", { phase: "FT" });
    expect((await logOf(r, fx)).map((e) => [e.seq, e.payload.outcome])).toEqual([[drawn[0]!.seq, "challenger"]]);
    expect(await stored(r)).toBe("152346");
  });

  it.skipIf(!HAS_DB)("RB7-D4: correcting the first result re-derives the later one, once and for all", async () => {
    const r = await ladder();
    const first = await challenge(r, 5, 2);
    await play(r, first, "challenger"); // 1 5 2 3 4 6
    const second = await challenge(r, 3, 5);
    await play(r, second, "challenger"); // 3 takes rung 2: 1 3 5 2 4 6
    expect(await stored(r)).toBe("135246");
    const [before] = await logOf(r, first);

    // 2 really won the first. Then 3 (rung 3) challenged 5 (rung 5) from ABOVE, which moves nobody (RB7-D5).
    await correct(r, first, "defender");
    expect(await stored(r)).toBe("123456");

    await correct(r, first, "defender"); // the same correction again
    expect(await stored(r)).toBe("123456");
    const rows = await logOf(r, first);
    expect(rows, "one row for the match, corrected in place").toHaveLength(1);
    expect(rows[0]!.seq).toBe(before!.seq);
  });

  it.skipIf(!HAS_DB)("RB7-D4: a result taken back leaves the ladder as if it was never played, and comes back in its own place", async () => {
    const r = await ladder();
    const first = await challenge(r, 5, 2);
    await play(r, first, "challenger"); // 1 5 2 3 4 6
    const second = await challenge(r, 6, 4);
    await play(r, second, "challenger"); // 1 5 2 3 6 4
    expect(await stored(r)).toBe("152364");
    const [before] = await logOf(r, first);

    await undo(r, first); // only 6 over 4 is left
    expect(await stored(r)).toBe("123645");

    await play(r, first, "challenger");
    expect(await stored(r)).toBe("152364");
    const rows = await logOf(r, first);
    expect(rows.map((e) => e.seq), "the same row, at its first seq").toEqual([before!.seq]);
  });

  it.skipIf(!HAS_DB)("RB7-D5: a challenger who already stands above the player challenged moves nobody", async () => {
    const r = await ladder();
    const late = await challenge(r, 5, 3); // issued at rung 5 against rung 3
    await play(r, await challenge(r, 5, 2), "challenger"); // meanwhile 5 climbs: 1 5 2 3 4 6
    await play(r, late, "challenger");
    expect(await stored(r)).toBe("152346");
  });

  it.skipIf(!HAS_DB)("RB7-D22: a newcomer joins the bottom rung, as an event the replay keeps", async () => {
    const r = await ladder();
    await play(r, await challenge(r, 5, 2), "challenger");
    const [late] = await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: "P7", seed: 7, members: [] }]);
    r.ids.push(late!.id);
    expect(await stored(r)).toBe("1523467");
    expect((await logOf(r)).filter((e) => e.kind === "join").map((e) => e.payload)).toEqual([{ entrant: late!.id }]);
  });

  it.skipIf(!HAS_DB)("RB7-D3, RB7-D6: a ladder with no log starts it from the seeds", async () => {
    const r = await ladder();
    expect(await logOf(r), "premise: nothing on the log before the first challenge").toHaveLength(0);
    await play(r, await challenge(r, 5, 2), "challenger");
    const [start] = await logOf(r);
    expect(start!.kind).toBe("start");
    expect(digits(r, start!.payload.order as string[])).toBe("123456");
  });

  it.skipIf(!HAS_DB)("RB7-D3: a ladder with a stored order and no log starts from that order, not from the seeds", async () => {
    const r = await ladder();
    const kept = [3, 1, 2, 4, 6, 5].map((s) => r.ids[s - 1]!);
    await sql`update stages set config = config || ${sql.json({ ladder_order: kept })} where id = ${r.stageId}`;
    await play(r, await challenge(r, 5, 1), "challenger"); // rung 6 takes rung 2
    const [start] = await logOf(r);
    expect(digits(r, start!.payload.order as string[])).toBe("312465");
    expect(await stored(r)).toBe("351246");
  });

  it.skipIf(!HAS_DB)("RB7-D28: a result stores the standings, and they are the rungs", async () => {
    const r = await ladder();
    await play(r, await challenge(r, 5, 2), "challenger");
    const [snap] = await sql<{ rows: { entrantId: string; rank: number }[] }[]>`
      select rows from standings_snapshots where stage_id = ${r.stageId} and pool_id is null`;
    expect(digits(r, snap!.rows.map((x) => x.entrantId))).toBe("152346");
    expect(snap!.rows.map((x) => x.rank)).toEqual([1, 2, 3, 4, 5, 6]);
    const read = await getStandings(r.auth, r.stageId);
    expect(digits(r, (read.rows as { entrantId: string }[]).map((x) => x.entrantId)), "the API reads the same").toBe("152346");
  });

  it.skipIf(!HAS_DB)("RB7-D28: reading a ladder nobody has challenged on answers its rungs and stores nothing", async () => {
    const r = await ladder();
    const read = await getStandings(r.auth, r.stageId);
    expect(digits(r, (read.rows as { entrantId: string }[]).map((x) => x.entrantId))).toBe("123456");
    const [{ n }] = await sql<{ n: number }[]>`
      select ((select count(*) from standings_snapshots where stage_id = ${r.stageId}) + (select count(*) from ladder_events where stage_id = ${r.stageId}))::int as n`;
    expect(n, "a read neither stores a table nor starts the log").toBe(0);
  });

  it.skipIf(!HAS_DB)("a ladder stays open: with auto-progress on and every challenge played, it does not complete itself", async () => {
    const r = await ladder();
    await sql`update divisions set auto_progress = true where id = ${r.divisionId}`;
    await play(r, await challenge(r, 5, 2), "challenger");
    const [row] = await sql<{ stage: string; division: string; open: number }[]>`
      select s.status as stage, d.status as division,
             (select count(*)::int from fixtures f where f.stage_id = s.id and f.status = 'scheduled') as open
        from stages s join divisions d on d.id = s.division_id where s.id = ${r.stageId}`;
    expect(row!.open, "premise: nothing left to play").toBe(0);
    expect([row!.stage, row!.division]).toEqual(["active", "active"]);
  });

  it.skipIf(!HAS_DB)("a played challenge is closed, and open again when its result is taken back", async () => {
    const r = await ladder();
    const fx = await challenge(r, 5, 2);
    const row = async () =>
      (await sql<{ status: string; closed: boolean }[]>`select status, closed_at is not null as closed from ladder_challenges where fixture_id = ${fx}`)[0]!;
    await play(r, fx, "challenger");
    expect(await row()).toEqual({ status: "played", closed: true });
    await undo(r, fx);
    expect(await row()).toEqual({ status: "open", closed: false });
  });

  it.skipIf(!HAS_DB)("the reference model (packages/reference, model 5) reads the same ladder from the same log", async () => {
    const r = await ladder();
    await play(r, await challenge(r, 5, 2), "challenger");
    await play(r, await challenge(r, 6, 4), "defender");
    const third = await challenge(r, 4, 1);
    await play(r, third, "challenger");
    await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: "P7", seed: 7, members: [] }]).then(([e]) => r.ids.push(e!.id));
    await play(r, await challenge(r, 7, 3), "challenger");
    await correct(r, third, "defender");

    // The script above as the rulebook states it, by seed: the corrected third match keeps its place in the log.
    const expected = ladderOrder(
      ["1", "2", "3", "4", "5", "6"],
      [
        { kind: "result", challenger: "5", defender: "2", outcome: "challenger" },
        { kind: "result", challenger: "6", defender: "4", outcome: "defender" },
        { kind: "result", challenger: "4", defender: "1", outcome: "defender" },
        { kind: "join", entrant: "7" },
        { kind: "result", challenger: "7", defender: "3", outcome: "challenger" },
      ],
    );
    expect(expected.join("")).toBe("1527346");
    expect(await stored(r)).toBe(expected.join(""));
  });
});

describe("W7b T4: the ladder's log and its table repair themselves", () => {
  it.skipIf(!HAS_DB)("a result the log missed is put on it by the next result, in the order the matches were decided", async () => {
    const r = await ladder();
    const lost = await challenge(r, 5, 2);
    const next = await challenge(r, 3, 2); // issued while 2 stands on rung 2
    await play(r, lost, "challenger");
    await loseResult(r, lost);
    // 5 takes rung 2: 1 5 2 3 4 6. Then 3 takes rung 3 from 2: 1 5 3 2 4 6. The second result alone would give 1 3 2 4 5 6.
    await play(r, next, "challenger");
    expect(await stored(r)).toBe("153246");
    expect((await logOf(r)).map((e) => [e.kind, e.payload.challenger])).toEqual([["start", undefined], ["result", r.ids[4]], ["result", r.ids[2]]]);

    // A correction whose hook failed leaves the event of the result it replaced: here the log says 2 held off 5, and the match says 5 won.
    await sql`update ladder_events set payload = payload || '{"outcome": "defender"}'::jsonb where fixture_id = ${lost}`;
    const { order } = await withTenant(r.auth.orgId, (tx) => loadLadder(tx, r.stageId));
    expect(digits(r, order)).toBe("153246");
  });

  it.skipIf(!HAS_DB)("RB7-D3: two results that reach the log late are put on it in the order they were decided, whichever is recorded first", async () => {
    const r = await ladder();
    const one = await challenge(r, 5, 2);
    const two = await challenge(r, 3, 2);
    await play(r, one, "challenger"); // 1 5 2 3 4 6
    await play(r, two, "challenger"); // 1 5 3 2 4 6
    await loseResult(r, one);
    await loseResult(r, two);
    await withTenant(r.auth.orgId, (tx) => recordLadderMatch(tx, one, null));
    expect(await stored(r)).toBe("153246");
  });

  it.skipIf(!HAS_DB)("Finish ranks a result the log missed", async () => {
    const r = await ladder();
    const lost = await challenge(r, 5, 2);
    await play(r, lost, "challenger");
    await loseResult(r, lost);
    await sql`update stages set config = config || ${sql.json({ ladder_order: r.ids })} where id = ${r.stageId}`; // the cache never moved either
    await completeStage(r.auth, r.stageId);
    expect(await table(r)).toBe("152346");
  });

  it.skipIf(!HAS_DB)("a finished ladder's table is its final order: a leaver keeps their rung and a joiner gets none, whatever is corrected later", async () => {
    const r = await ladder();
    await play(r, await challenge(r, 5, 2), "challenger"); // 1 5 2 3 4 6
    const last = await challenge(r, 6, 5);
    await play(r, last, "challenger"); // 1 6 5 2 3 4
    expect((await completeStage(r.auth, r.stageId)).completed).toBe(true);
    expect(await table(r), "premise: the final order").toBe("165234");
    await withdrawEntrantCascade(r.auth, r.ids[5]!);
    await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: "P7", seed: 7, members: [] }]).then(([e]) => r.ids.push(e!.id));

    await correct(r, last, "challenger"); // another score, the same winner
    expect([await table(r), await stored(r)]).toEqual(["165234", "165234"]);
    await correct(r, last, "defender"); // 5 had held 6 off after all: 6 is back on the last rung
    expect([await table(r), await stored(r)]).toEqual(["152346", "152346"]);
  });

  // The log is damaged by hand, as nothing in the product can: a placement on rung 1.5 is refused by the writer.
  it.skipIf(!HAS_DB)("a log that cannot be replayed does not lose the score: it is saved, the order stays, and the mended log takes it", async () => {
    const r = await ladder();
    const fx = await challenge(r, 5, 2);
    const [bad] = await sql<{ id: string }[]>`
      insert into ladder_events (stage_id, org_id, seq, kind, payload)
      values (${r.stageId}, ${r.auth.orgId}, 1, 'place', ${sql.json({ entrant: r.ids[5]!, rung: 1.5 })}) returning id`;
    await play(r, fx, "challenger");
    const [match] = await sql<{ status: string }[]>`select status from fixtures where id = ${fx}`;
    expect([match!.status, await stored(r)]).toEqual(["decided", "123456"]);

    await sql`delete from ladder_events where id = ${bad!.id}`;
    await withTenant(r.auth.orgId, (tx) => loadLadder(tx, r.stageId));
    expect(await stored(r)).toBe("152346");
  });

  it.skipIf(!HAS_DB)("a league table stored for a running ladder is not answered: the read answers the rungs, and stores them", async () => {
    const r = await ladder();
    await play(r, await challenge(r, 5, 2), "challenger");
    // What a read stored before the standings were the rungs: the two who played, by points.
    const league = [r.ids[4]!, r.ids[1]!].map((entrantId, i) => ({ entrantId, rank: i + 1, played: 1, won: 1 - i, drawn: 0, lost: i, points: 3 * (1 - i), metrics: {} }));
    await sql`update standings_snapshots set rows = ${sql.json(league)} where stage_id = ${r.stageId}`;
    expect(await table(r), "premise: four players are missing").toBe("52");
    const read = await getStandings(r.auth, r.stageId);
    expect(digits(r, (read.rows as { entrantId: string }[]).map((x) => x.entrantId))).toBe("152346");
    expect(await table(r)).toBe("152346");
  });

  it.skipIf(!HAS_DB)("a player deleted before Start leaves the stored table", async () => {
    const r = await ladder(6, { start: false });
    await challenge(r, 5, 2);
    await getStandings(r.auth, r.stageId);
    expect(await table(r), "premise: a table is stored before Start").toBe("123456");
    await deleteEntrant(r.auth, r.ids[5]!);
    expect(await table(r)).toBe("12345");
  });

  it.skipIf(!HAS_DB)("a player who left is not in the table the next result stores", async () => {
    const r = await ladder();
    await play(r, await challenge(r, 5, 2), "challenger"); // 1 5 2 3 4 6
    await withdrawEntrantCascade(r.auth, r.ids[2]!);
    await play(r, await challenge(r, 6, 4), "challenger"); // 1 5 2 3 6 4, and 3 has left
    expect(await table(r)).toBe("15264");
  });

  it.skipIf(!HAS_DB)("a ladder older than its log does not start with a player who has left", async () => {
    const r = await ladder();
    const kept = [3, 1, 2, 4, 6, 5].map((s) => r.ids[s - 1]!);
    await sql`update stages set config = config || ${sql.json({ ladder_order: kept })} where id = ${r.stageId}`;
    await withdrawEntrantCascade(r.auth, r.ids[1]!);
    await challenge(r, 5, 1);
    const [start] = await logOf(r);
    expect(digits(r, start!.payload.order as string[])).toBe("31465");
  });
});

describe("W7b T4: the ladder module refuses what no ladder can hold", () => {
  it.skipIf(!HAS_DB)("a second join, an absent player's leave or placement, and a rung off the ladder are refused by reason", async () => {
    const r = await ladder(3);
    const reasons: string[] = [];
    const attempt = (event: Parameters<typeof appendLadderEvent>[2]) =>
      withTenant(r.auth.orgId, (tx) => appendLadderEvent(tx, r.stageId, event)).catch((e: unknown) => {
        if (!(e instanceof LadderWriteRefused)) throw e;
        reasons.push(e.reason);
      });
    await attempt({ kind: "join", entrant: r.ids[0]! });
    await attempt({ kind: "leave", entrant: randomUUID() });
    await attempt({ kind: "place", entrant: randomUUID(), rung: 1 });
    await attempt({ kind: "place", entrant: r.ids[0]!, rung: 0 });
    await attempt({ kind: "place", entrant: r.ids[0]!, rung: 4 });
    await attempt({ kind: "place", entrant: r.ids[0]!, rung: 1.5 });
    expect(reasons).toEqual(["already_on_ladder", "not_on_ladder", "not_on_ladder", "rung_out_of_range", "rung_out_of_range", "rung_out_of_range"]);
    // The positive pair: a placement on the ladder is written and replayed (RB7-D23).
    await withTenant(r.auth.orgId, (tx) => appendLadderEvent(tx, r.stageId, { kind: "place", entrant: r.ids[2]!, rung: 1 }));
    expect(await stored(r)).toBe("312");
  });

  it.skipIf(!HAS_DB)("a result recorded twice is one event, and an undo of a match with no event writes none", async () => {
    const r = await ladder();
    const fixtureId = await challenge(r, 5, 2);
    const at = { stageId: r.stageId, fixtureId, challenger: r.ids[4]!, defender: r.ids[1]! };
    await withTenant(r.auth.orgId, (tx) => recordLadderResult(tx, { ...at, voided: true }));
    expect(await logOf(r, fixtureId)).toHaveLength(0);
    await play(r, fixtureId, "challenger");
    await withTenant(r.auth.orgId, (tx) => recordLadderResult(tx, { ...at, outcome: "challenger" }));
    const order = await withTenant(r.auth.orgId, (tx) => recordLadderResult(tx, { ...at, outcome: "challenger" }));
    expect(digits(r, order)).toBe("152346");
    expect(await logOf(r, fixtureId)).toHaveLength(1);
    const { events } = await withTenant(r.auth.orgId, (tx) => loadLadder(tx, r.stageId));
    expect(events).toEqual([{ kind: "result", challenger: at.challenger, defender: at.defender, outcome: "challenger" }]);
  });
});
