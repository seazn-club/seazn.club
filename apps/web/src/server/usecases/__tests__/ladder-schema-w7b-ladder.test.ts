// W7b PR 1 T3 (RB7-D3; rulebook-W7-americano-mexicano-ladder.md §10): the tables a ladder's order is replayed from.
//
// RB7-D3 derives the order from "the starting order plus a replay of confirmed events in confirmation order". That only holds if the log
// itself cannot be ambiguous: ONE starting order per ladder, ONE event per match (a corrected result edits its row, D4), and no event
// or challenge of a kind the replay does not know. The database refuses each of those, whoever writes. The last case runs the
// migration's own backfill, read from its file, as the app's tenant role for the organisation seeded here (the idiom of
// w3-migration.test.ts): row security shows it that organisation's ladders alone, so it can meet no other test's rows. It is rolled back.
//
// Refusals are read as Postgres's own SQLSTATE (23505 unique_violation, 23514 check_violation) and the constraint that raised it.
//
// Single sport (generic): neither table holds anything a sport module reads.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { connectionOptions, sql, withTenant } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { GENERIC_CONFIG, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";
/** insufficient_privilege: what a row-security policy raises. */
const RLS_REFUSAL = "42501";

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
  /** Four entrants in seed order. */
  ids: string[];
}

/** Stages and matches are written by SQL: the subject is what the tables accept, never which door writes them. */
async function insertLadder(divisionId: string, seq: number, config: Record<string, unknown> = {}): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into stages (division_id, org_id, seq, kind, name, config)
    select ${divisionId}, d.org_id, ${seq}, 'ladder', ${"Ladder " + seq}, ${sql.json(config as never)} from divisions d where d.id = ${divisionId}
    returning id`;
  return row!.id;
}

async function insertMatch(r: Rig, n: number, challenger: string, defender: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into fixtures (stage_id, division_id, round_no, seq_in_round, home_entrant_id, away_entrant_id, ext_key, status)
    values (${r.stageId}, ${r.divisionId}, ${n}, 1, ${challenger}, ${defender}, ${"ch-" + n}, 'scheduled') returning id`;
  return row!.id;
}

async function rig(): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const comp = await createCompetition(auth, {
    ends_on: "2030-12-31",
    name: "Ladder " + randomUUID().slice(0, 6),
    visibility: "private",
    branding: {},
  });
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open",
    sport_key: "generic",
    variant_key: "score",
    config: GENERIC_CONFIG,
  });
  const entrants = await createEntrants(
    auth,
    division.id,
    ["A", "B", "C", "D"].map((display_name, i) => ({ kind: "individual" as const, display_name, seed: i + 1, members: [] })),
  );
  return { auth, divisionId: division.id, stageId: await insertLadder(division.id, 1), ids: entrants.map((e) => e.id) };
}

interface EventInput {
  seq: number;
  kind: string;
  payload: Record<string, unknown>;
  fixtureId?: string;
}

/** One event, written the way the app writes: on the tenant pool, as app_user, under the policies. */
const addEvent = (r: Rig, e: EventInput, orgId = r.auth.orgId) =>
  withTenant(orgId, (tx) =>
    tx`insert into ladder_events (stage_id, org_id, seq, kind, payload, fixture_id)
       values (${r.stageId}, ${orgId}, ${e.seq}, ${e.kind}, ${tx.json(e.payload as never)}, ${e.fixtureId ?? null})`,
  );

/** The stored log, in replay order. `seq` is a bigint, which the client hands back as a string, hence the cast. */
const logOf = (stageId: string) =>
  sql<{ seq: number; kind: string; payload: Record<string, unknown> }[]>`
    select seq::int as seq, kind, payload from ladder_events where stage_id = ${stageId} order by seq`;

/** A challenge of rung 2 on rung 1 for `fixtureId`, on the tenant pool; `over` changes what the case is about. */
const addChallenge = (
  r: Rig,
  fixtureId: string,
  over: { status?: string; closed?: boolean; rungs?: [challenger: number, defender: number]; orgId?: string } = {},
) => {
  const [challengerRung, defenderRung] = over.rungs ?? [2, 1];
  const orgId = over.orgId ?? r.auth.orgId;
  return withTenant(orgId, (tx) =>
    tx`insert into ladder_challenges (stage_id, org_id, fixture_id, challenger_entrant_id, defender_entrant_id,
                                      challenger_rung_at_issue, defender_rung_at_issue, reply_due_at, status, closed_at)
       values (${r.stageId}, ${orgId}, ${fixtureId}, ${r.ids[1]!}, ${r.ids[0]!}, ${challengerRung}, ${defenderRung},
               now() + interval '3 days', ${over.status ?? "open"}, ${over.closed ? new Date() : null})`,
  );
};

/** The database's own refusal: its SQLSTATE and the constraint that raised it. */
async function refusal(p: Promise<unknown>): Promise<{ code?: string; constraint?: string }> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e as { code?: string; constraint_name?: string },
  );
  if (!err) throw new Error("expected the database to refuse the row");
  return { code: err.code, constraint: err.constraint_name };
}

describe("W7b T3: the ladder's log and its challenges refuse what a replay could not read", () => {
  it.skipIf(!HAS_DB)("RB7-D3 a second `start` for one ladder is refused, at seq 0 and at any other", async () => {
    const r = await rig();
    await addEvent(r, { seq: 0, kind: "start", payload: { order: r.ids } });

    const reversed = { order: [...r.ids].reverse() };
    expect(await refusal(addEvent(r, { seq: 0, kind: "start", payload: reversed }))).toEqual({
      code: UNIQUE_VIOLATION,
      constraint: "ladder_events_stage_id_seq_key",
    });
    expect(await refusal(addEvent(r, { seq: 1, kind: "start", payload: reversed }))).toEqual({
      code: CHECK_VIOLATION,
      constraint: "ladder_events_start_is_first",
    });
    expect(await logOf(r.stageId), "the first starting order stands alone").toEqual([{ seq: 0, kind: "start", payload: { order: r.ids } }]);
  });

  it.skipIf(!HAS_DB)("RB7-D3 RB7-D4 a second `result` for one match is refused; its own row is edited and keeps its place in the log", async () => {
    const r = await rig();
    const [a, b, c] = r.ids as [string, string, string, string];
    const first = await insertMatch(r, 1, b, a);
    const second = await insertMatch(r, 2, c, b);
    await addEvent(r, { seq: 0, kind: "start", payload: { order: r.ids } });
    await addEvent(r, { seq: 1, kind: "result", payload: { challenger: b, defender: a, outcome: "challenger" }, fixtureId: first });
    await addEvent(r, { seq: 2, kind: "result", payload: { challenger: c, defender: b, outcome: "defender" }, fixtureId: second });

    const corrected = { challenger: b, defender: a, outcome: "defender" };
    expect(await refusal(addEvent(r, { seq: 3, kind: "result", payload: corrected, fixtureId: first }))).toEqual({
      code: UNIQUE_VIOLATION,
      constraint: "ladder_events_fixture_id_key",
    });
    await withTenant(r.auth.orgId, (tx) => tx`update ladder_events set payload = ${tx.json(corrected as never)} where fixture_id = ${first}`);
    expect((await logOf(r.stageId)).map((e) => [e.seq, e.kind, e.payload.outcome])).toEqual([
      [0, "start", undefined],
      [1, "result", "defender"],
      [2, "result", "defender"],
    ]);
  });

  it.skipIf(!HAS_DB)("RB7-D3 an unknown event `kind` and an unknown challenge `status` are refused", async () => {
    const r = await rig();
    const [a, b] = r.ids as [string, string, string, string];
    const fixtureId = await insertMatch(r, 1, b, a);
    await addEvent(r, { seq: 0, kind: "start", payload: { order: r.ids } });
    expect(await refusal(addEvent(r, { seq: 1, kind: "promote", payload: { entrant: a } }))).toEqual({
      code: CHECK_VIOLATION,
      constraint: "ladder_events_kind_check",
    });

    // `closed` so that only the status is wrong (an unfinished one would also break the closed_at rule).
    expect(await refusal(addChallenge(r, fixtureId, { status: "paused", closed: true }))).toEqual({
      code: CHECK_VIOLATION,
      constraint: "ladder_challenges_status_check",
    });
    await addChallenge(r, fixtureId);
    expect(await refusal(addChallenge(r, fixtureId)), "one challenge per match").toEqual({
      code: UNIQUE_VIOLATION,
      constraint: "ladder_challenges_fixture_id_key",
    });
  });

  it.skipIf(!HAS_DB)("RB7-D3 a `result` must name its match, and no other kind may", async () => {
    const r = await rig();
    const [a, b] = r.ids as [string, string, string, string];
    const fixtureId = await insertMatch(r, 1, b, a);
    const wrong: EventInput[] = [
      { seq: 1, kind: "result", payload: { challenger: b, defender: a, outcome: "challenger" } },
      { seq: 0, kind: "start", payload: { order: r.ids }, fixtureId },
      { seq: 1, kind: "place", payload: { entrant: a, rung: 2 }, fixtureId },
      { seq: 1, kind: "join", payload: { entrant: a }, fixtureId },
      { seq: 1, kind: "leave", payload: { entrant: a }, fixtureId },
    ];
    for (const e of wrong) {
      expect(await refusal(addEvent(r, e)), e.kind).toEqual({ code: CHECK_VIOLATION, constraint: "ladder_events_match_is_a_result" });
    }
    expect(new Set(wrong.map((e) => e.kind)).size, "every kind was tried").toBe(5);
    expect(await logOf(r.stageId)).toEqual([]);
  });

  it.skipIf(!HAS_DB)("RB7-D14 a challenge goes up: the challenger's rung number must be the larger", async () => {
    const r = await rig();
    const fixtureId = await insertMatch(r, 1, r.ids[1]!, r.ids[0]!);
    for (const rungs of [[1, 2], [2, 2]] as [number, number][]) {
      expect(await refusal(addChallenge(r, fixtureId, { rungs })), rungs.join(" on ")).toEqual({
        code: CHECK_VIOLATION,
        constraint: "ladder_challenges_goes_up",
      });
    }
    await addChallenge(r, fixtureId, { rungs: [2, 1] });
  });

  it.skipIf(!HAS_DB)("RB7-D15 RB7-D18 a challenge has no `closed_at` exactly while it is open or accepted", async () => {
    const r = await rig();
    const fixtureId = await insertMatch(r, 1, r.ids[1]!, r.ids[0]!);
    await addChallenge(r, fixtureId);
    // The rule's own table: the two statuses a challenge waits in, and the three it ends in.
    const over: Record<string, boolean> = { open: false, accepted: false, played: true, cancelled: true, walkover: true };
    let checked = 0;
    for (const [status, isOver] of Object.entries(over)) {
      const setTo = (closedAt: Date | null) =>
        withTenant(r.auth.orgId, (tx) => tx`update ladder_challenges set status = ${status}, closed_at = ${closedAt} where fixture_id = ${fixtureId}`);
      expect(await refusal(setTo(isOver ? null : new Date())), status).toEqual({
        code: CHECK_VIOLATION,
        constraint: "ladder_challenges_closed_when_over",
      });
      expect((await setTo(isOver ? new Date() : null)).count, `${status}, the right way round`).toBe(1);
      checked++;
    }
    expect(checked).toBe(5);
  });

  it.skipIf(!HAS_DB)("RB7-D3 another organisation reads neither the ladder's log nor its challenges, and cannot write onto either", async () => {
    const r = await rig();
    const { auth: other } = await seedOrg("pro");
    await addEvent(r, { seq: 0, kind: "start", payload: { order: r.ids } });

    const fixtureId = await insertMatch(r, 1, r.ids[1]!, r.ids[0]!);
    await addChallenge(r, fixtureId);

    const seenBy = (orgId: string) =>
      withTenant(orgId, async (tx) => [
        (await tx`select 1 from ladder_events where stage_id = ${r.stageId}`).length,
        (await tx`select 1 from ladder_challenges where stage_id = ${r.stageId}`).length,
      ]);
    expect(await seenBy(r.auth.orgId)).toEqual([1, 1]);
    expect(await seenBy(other.orgId)).toEqual([0, 0]);
    // Each row carries the other organisation's OWN id, so only the checks on the stage, the match and the entrants stop it. The second match has
    // no challenge yet, so the unique key is not what refuses.
    const second = await insertMatch(r, 2, r.ids[1]!, r.ids[0]!);
    expect((await refusal(addEvent(r, { seq: 1, kind: "join", payload: { entrant: r.ids[0] } }, other.orgId))).code).toBe(RLS_REFUSAL);
    expect((await refusal(addChallenge(r, second, { orgId: other.orgId }))).code).toBe(RLS_REFUSAL);
  });

  it.skipIf(!HAS_DB)("RB7-D3 RB7-D24 the backfill: log and cache agree on the live entrants, each once; no empty start; a second run changes nothing", async () => {
    const dir = resolve(__dirname, "../../../../../../db/migration/deltas");
    const files = readdirSync(dir).filter((f) => /^V\d+__w7b_ladder_events\.sql$/.test(f));
    expect(files, "the migration, found by name so that a renumber does not break this").toHaveLength(1);
    const blocks = readFileSync(join(dir, files[0]!), "utf8").match(/^do \$\$[\s\S]*?^\$\$;/gm) ?? [];
    expect(blocks, "the file's one data block").toHaveLength(1);

    const r = await rig(); // its own ladder was never challenged: no stored order
    const [a, b, c, d] = r.ids as [string, string, string, string];
    await insertMatch(r, 1, b, a);
    await sql`update entrants set status = 'withdrawn' where id = ${b}`;
    await sql`update entrants set status = 'disqualified' where id = ${c}`;
    const deleted = randomUUID(); // an id the order still holds and no entrant row does
    // d and b are repeated: each id keeps its FIRST place, so d stays above a.
    const mixed = await insertLadder(r.divisionId, 2, { challengeRange: 5, ladder_order: [d, b, deleted, a, d, c, b] });
    const everyoneLeft = await insertLadder(r.divisionId, 3, { ladder_order: [b, c] });
    const empty = await insertLadder(r.divisionId, 4, { ladder_order: [] });
    const clean = await insertLadder(r.divisionId, 5, { ladder_order: [a, d] });
    const started = await insertLadder(r.divisionId, 6, { ladder_order: [a, d] });
    await sql`insert into ladder_events (stage_id, org_id, seq, kind, payload) values (${started}, ${r.auth.orgId}, 0, 'start', ${sql.json({ order: [d, a] })})`;

    const { first, second, notices } = await backfillOnce(r.auth.orgId, blocks[0]!);
    const want: Ladder[] = [
      { id: r.stageId, config: {}, log: null },
      { id: mixed, config: { challengeRange: 5, ladder_order: [d, a] }, log: [[0, "start", { order: [d, a] }]] },
      { id: everyoneLeft, config: { ladder_order: [] }, log: null },
      { id: empty, config: { ladder_order: [] }, log: null },
      { id: clean, config: { ladder_order: [a, d] }, log: [[0, "start", { order: [a, d] }]] },
      { id: started, config: { ladder_order: [a, d] }, log: [[0, "start", { order: [d, a] }]] }, // it had its start: neither side is touched
    ];
    expect(first).toEqual(want);
    expect(second, "a second run").toEqual(want);
    // Counted by hand off the six ladders above: five had no event; mixed and clean start; the rig's own has no order; everyoneLeft and empty have
    // nobody live; mixed and everyoneLeft are rewritten; b and c left, on two ladders each; d and b are repeated once each; one match.
    expect(notices.map((n) => (n.match(/\d+(?= )/g) ?? []).map(Number))).toEqual([[5, 2], [1, 2], [2], [4, 1, 2], [1]]);
  });
});

interface Ladder {
  id: string;
  config: Record<string, unknown>;
  /** The whole log as [seq, kind, payload], null when it is empty. */
  log: unknown[] | null;
}

/** Runs the migration's data block twice as `orgId`'s tenant role, in a transaction that is always rolled back: every ladder that role can
 *  see after each run, in stage order, and the notices of the first run. Its own client, because only a client's owner hears its notices. */
async function backfillOnce(orgId: string, block: string): Promise<{ first: Ladder[]; second: Ladder[]; notices: string[] }> {
  const url = process.env.DATABASE_URL!;
  const heard: string[] = [];
  const { ssl, schema } = connectionOptions(url);
  const client = postgres(url, { max: 1, ssl, connection: { search_path: schema }, onnotice: (n) => heard.push(String(n.message)) });
  const rollback = new Error("rollback");
  let out: { first: Ladder[]; second: Ladder[]; notices: string[] } | undefined;
  try {
    await client.begin(async (tx) => {
      await tx`select set_config('app.current_org', ${orgId}, true)`;
      await tx`set local role app_user`;
      const read = async (): Promise<Ladder[]> => [
        ...(await tx<Ladder[]>`
          select s.id, s.config,
                 (select jsonb_agg(jsonb_build_array(e.seq, e.kind, e.payload) order by e.seq) from ladder_events e where e.stage_id = s.id) as log
            from stages s where s.kind = 'ladder' order by s.seq`),
      ];
      await tx.unsafe(block);
      const first = await read();
      const notices = [...heard];
      await tx.unsafe(block);
      out = { first, second: await read(), notices };
      throw rollback;
    });
  } catch (e) {
    if (e !== rollback) throw e;
  } finally {
    await client.end();
  }
  return out!;
}
