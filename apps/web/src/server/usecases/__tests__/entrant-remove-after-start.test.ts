// G5 #59 (P1, owner): "After the tournament starts a mistaken entrant can only be withdrawn or disqualified. Offer 'Remove, added
// by mistake' when they have no played match." Owner pick D1: only a league, a group or a Swiss opens up; a ladder, an americano
// or mexicano, a knockout and every other format stay Withdraw-only.
//
// Driven through the real use cases on a real database (the same `deleteEntrant` the route calls, the same read the Entrants tab
// asks): the READ the screen offers the button from (`removableEntrantIds`) and the WRITE are held to each other entrant by entrant,
// so the UI can never offer what the server then refuses.
//
// "Played" is the house predicate, not a new one: a league or group line is held by `fixtureStartedSql` (a result, any recorded
// evidence, an online game, a Match Day call) and a Swiss round by the Unpair guard (`swissRoundHasPlayedResult` or any evidence),
// because the delete unseats the whole round the entrant sits in. Expected pair sets come from the engine (`generateRoundRobin`),
// the board shapes from `swissBoardsForField`; the rows a state needs (a decided line, a forfeit) are written the way the ledger
// writes them, never read back from the code under test.
// single-sport: the rule reads fixtures and stages, never the sport; badminton is the real catalog's everyday one.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { generateRoundRobin } from "@seazn/engine/scheduling";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { swissBoardsForField } from "@/lib/swiss-shell";
import { ROUND_ROBIN_REFUSALS } from "@/lib/roundrobin-refusals";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants, deleteEntrant, patchEntrant } from "../entrants";
import { removableEntrantIds } from "../entrant-removal";
import { callFixtureToCourt, undoCall } from "../match-day-call";
import { startDivision } from "../schedule";
import { createStages, generateStageFixtures, lockSwissBoardAppends } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

interface Field {
  auth: AuthCtx;
  divisionId: string;
  stageId: string;
  /** Entrant ids in creation order (`P1`, `P2`, ...). */
  ids: string[];
}

async function seedDivision(n: number): Promise<{ auth: AuthCtx; divisionId: string; ids: string[] }> {
  const { auth } = await seedOrg("pro");
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "G5 remove " + randomUUID().slice(0, 6), visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + randomUUID().slice(0, 6),
    sport_key: "badminton",
    variant_key: "bwf",
    config: {},
  });
  const made = await createEntrants(
    auth,
    division.id,
    Array.from({ length: n }, (_, i) => ({ kind: "individual" as const, display_name: `P${i + 1}`, seed: i + 1, members: [] })),
  );
  return { auth, divisionId: division.id, ids: made.map((e) => e.id) };
}

/** A started division of `n` seeded entrants and one root stage of `kind`. A Swiss is minted and round 1 paired first, as Start finds it. */
async function started(kind: "league" | "swiss", n: number): Promise<Field> {
  const d = await seedDivision(n);
  const [stage] = await createStages(d.auth, d.divisionId, {
    seq: 1,
    kind,
    name: kind === "swiss" ? "Swiss" : "Table",
    config: kind === "swiss" ? { rounds: 3 } : {},
    progression: null,
  });
  await generateStageFixtures(d.auth, stage!.id);
  if (kind === "swiss") await generateStageFixtures(d.auth, stage!.id); // the first call mints the shells, the second seats round 1
  await startDivision(d.auth, d.divisionId);
  const [row] = await sql<{ status: string }[]>`select status from divisions where id = ${d.divisionId}`;
  expect(row?.status, "the division really started").toBe("active");
  return { ...d, stageId: stage!.id };
}

interface Row {
  id: string;
  ext_key: string | null;
  round_no: number;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  status: string;
}

async function rowsOf(stageId: string): Promise<Row[]> {
  return sql<Row[]>`
    select id, ext_key, round_no, home_entrant_id, away_entrant_id, status
    from fixtures where stage_id = ${stageId} order by round_no, seq_in_round, id`;
}

const lineOf = (rows: readonly Row[], a: string, b: string): Row => {
  const hit = rows.find((r) => (r.home_entrant_id === a && r.away_entrant_id === b) || (r.home_entrant_id === b && r.away_entrant_id === a));
  if (hit === undefined) throw new Error(`no line between ${a} and ${b}`);
  return hit;
};

/** A line a scorer finished: the status the fold writes, the way `fixtureHasResultSql` reads a result. */
async function decide(fixtureId: string): Promise<void> {
  await sql`update fixtures set status = 'decided' where id = ${fixtureId}`;
}

async function refusal(promise: Promise<unknown>): Promise<HttpError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof HttpError) return err;
    throw err;
  }
  throw new Error("expected the write to be refused");
}

const entrantExists = async (id: string): Promise<boolean> => (await sql`select 1 from entrants where id = ${id}`).length === 1;

/** The read and the write, held to each other for every entrant: what the tab offers is exactly what the delete accepts. Returns how many it
 *  walked. Each removal runs on its own copy of the field only when the caller does not need the state after it, so this one only READS. */
async function readIs(field: Field, expectRemovable: readonly string[]): Promise<number> {
  const offered = await removableEntrantIds(field.auth, field.divisionId);
  expect([...offered].sort(), "who the Entrants tab would offer Remove to").toEqual([...expectRemovable].sort());
  return field.ids.length;
}

describe.runIf(HAS_DB)("G5 #59 remove after Start: a league", () => {
  it("removes a never-played entrant with the lines drawn for them, leaves every other line (the decided one too), and the read agreed", async () => {
    const f = await started("league", 4);
    const [p1, p2, p3, p4] = f.ids as [string, string, string, string];
    const before = await rowsOf(f.stageId);
    const expectedLines = generateRoundRobin({ entrants: [...f.ids], config: {} }).fixtures.length;
    expect(before, "the league drew every pair once").toHaveLength(expectedLines);
    await decide(lineOf(before, p1, p2).id);

    // P1 and P2 have played; P3 and P4 have not.
    expect(await readIs(f, [p3, p4])).toBe(4);

    await deleteEntrant(f.auth, p4);

    expect(await entrantExists(p4), "the entrant is gone").toBe(false);
    const after = await rowsOf(f.stageId);
    // The pairs that stand are the engine's own, less the victim's.
    const expectedKept = generateRoundRobin({ entrants: [p1, p2, p3], config: {} }).fixtures.length;
    expect(after, "the three lines that did not involve P4").toHaveLength(expectedKept);
    expect(after.every((r) => r.home_entrant_id !== p4 && r.away_entrant_id !== p4), "no line names P4").toBe(true);
    expect(after.find((r) => r.id === lineOf(before, p1, p2).id)?.status, "the played line is untouched").toBe("decided");
    expect(new Set(after.map((r) => r.id)), "no line was re-created: every survivor is one of the drawn lines").toEqual(
      new Set(before.filter((r) => r.home_entrant_id !== p4 && r.away_entrant_id !== p4).map((r) => r.id)),
    );
    // The stored table was refolded for the three that remain: a row for each, none for the victim.
    const stored = await sql<{ rows: { entrantId?: string; entrant_id?: string }[] }[]>`select rows from standings_snapshots where stage_id = ${f.stageId}`;
    const tabled = stored.flatMap((r) => r.rows.map((x) => x.entrantId ?? x.entrant_id));
    expect([...tabled].sort(), "the stored table lists exactly P1, P2 and P3").toEqual([p1, p2, p3].sort());

    // And the read follows the field: P3 can still go, the two that played still cannot.
    expect(await removableEntrantIds(f.auth, f.divisionId)).toEqual(new Set([p3]));
  });

  it("refuses an entrant with a played line or a walkover: 409 ENTRANT_HAS_PLAYED, nothing changes, and the one who never played still goes", async () => {
    const f = await started("league", 6);
    const [p1, p2, p3, p4, p5] = f.ids as [string, string, string, string, string, string];
    const before = await rowsOf(f.stageId);
    // P1-P2: a decided line. P3-P4: a walkover recorded in play (a forfeit event on the ledger).
    await decide(lineOf(before, p1, p2).id);
    const walk = lineOf(before, p3, p4);
    await sql`insert into score_events (fixture_id, org_id, seq, type, payload) values (${walk.id}, ${f.auth.orgId}, 0, 'core.forfeit', '{}')`;

    // The two lines hold their four players; P5 and P6 sat on neither.
    expect(await readIs(f, [p5, f.ids[5]!])).toBe(6);

    const snapshot = await rowsOf(f.stageId);
    let refused = 0;
    for (const id of [p1, p2, p3, p4]) {
      const err = await refusal(deleteEntrant(f.auth, id));
      expect([err.status, err.code], `entrant ${id}`).toEqual([409, "ENTRANT_HAS_PLAYED"]);
      expect(err.message, "the sentence is the table row's, so every locale has it").toBe(ROUND_ROBIN_REFUSALS.ENTRANT_HAS_PLAYED.en);
      expect(await entrantExists(id)).toBe(true);
      refused++;
    }
    expect(refused, "every one of the four was walked").toBe(4);
    expect(await rowsOf(f.stageId), "no line moved").toEqual(snapshot);

    await deleteEntrant(f.auth, p5);
    expect(await entrantExists(p5)).toBe(false);
  });

  it("a withdrawn-then-reinstated entrant is held, and so are the opponents on the lines the withdrawal wrote to: the ledger remembers it", async () => {
    const f = await started("league", 4);
    const [p1, p2, p3, p4] = f.ids as [string, string, string, string];
    await withdrawEntrantCascade(f.auth, p3);
    await patchEntrant(f.auth, p3, { status: "registered" });
    const [{ n: ledgerRows }] = await sql<{ n: number }[]>`
      select count(*)::int as n from score_events se join fixtures fx on fx.id = se.fixture_id
       where fx.stage_id = ${f.stageId} and ${p3} in (fx.home_entrant_id, fx.away_entrant_id)`;
    expect(ledgerRows, "the withdrawal really wrote to P3's lines (else this case proves nothing)").toBeGreaterThan(0);

    // Every line of P3 holds the withdrawal's events, and P3 meets everybody: nobody is offered Remove.
    expect(await readIs(f, [])).toBe(4);
    const snapshot = await rowsOf(f.stageId);
    let refused = 0;
    for (const id of [p3, p1, p2, p4]) {
      const err = await refusal(deleteEntrant(f.auth, id));
      expect([err.status, err.code], `entrant ${id}`).toEqual([409, "ENTRANT_HAS_PLAYED"]);
      refused++;
    }
    expect(refused).toBe(4);
    expect(await rowsOf(f.stageId), "no line moved").toEqual(snapshot);
  });
});

describe.runIf(HAS_DB)("G5 #59 remove after Start: a Swiss", () => {
  const expectedKeys = (round: number, field: number): string[] => {
    const { boards, bye } = swissBoardsForField(field);
    return [...Array.from({ length: boards }, (_, i) => `sw-r${round}-b${i + 1}`), ...(bye ? [`sw-r${round}-bye`] : [])];
  };

  it("unseats the round the entrant sits in (nobody has played), deletes them, and Pair next draws it again for the smaller field", async () => {
    const f = await started("swiss", 6);
    const before = await rowsOf(f.stageId);
    const round1 = before.filter((r) => r.round_no === 1);
    expect(round1.map((r) => r.ext_key)).toEqual(expectedKeys(1, 6));
    expect(round1.every((r) => r.home_entrant_id !== null && r.away_entrant_id !== null), "round 1 is paired").toBe(true);
    // Round 1 is unplayed, so everybody is removable.
    expect(await readIs(f, f.ids)).toBe(6);

    const victim = round1[0]!.home_entrant_id!;
    await deleteEntrant(f.auth, victim);

    expect(await entrantExists(victim)).toBe(false);
    const cleared = (await rowsOf(f.stageId)).filter((r) => r.round_no === 1);
    expect(cleared.every((r) => r.home_entrant_id === null && r.away_entrant_id === null && r.status === "scheduled"), "round 1 is back on its shells, not half filled").toBe(true);

    await generateStageFixtures(f.auth, f.stageId);
    const repaired = (await rowsOf(f.stageId)).filter((r) => r.round_no === 1);
    expect(repaired.map((r) => r.ext_key), "round 1 is shaped for five").toEqual(expectedKeys(1, 5));
    const seated = repaired.flatMap((r) => [r.home_entrant_id, r.away_entrant_id]).filter((x): x is string => x !== null);
    expect(new Set(seated).size, "five distinct players seated").toBe(5);
    expect(seated).not.toContain(victim);
  });

  it("an odd field's bye holder goes like anybody else when nothing in the round was played", async () => {
    const f = await started("swiss", 5);
    const round1 = (await rowsOf(f.stageId)).filter((r) => r.round_no === 1);
    const bye = round1.find((r) => r.ext_key === "sw-r1-bye");
    expect(bye?.home_entrant_id, "an odd field seats a bye holder").toBeTruthy();
    const holder = bye!.home_entrant_id!;
    expect(await readIs(f, f.ids)).toBe(5);
    await deleteEntrant(f.auth, holder);
    expect(await entrantExists(holder)).toBe(false);
  });

  it("once any board of the round was played, nobody in that round can be removed - the unplayed ones and the bye holder included", async () => {
    const f = await started("swiss", 5);
    const round1 = (await rowsOf(f.stageId)).filter((r) => r.round_no === 1);
    const board = round1.find((r) => r.ext_key === "sw-r1-b1")!;
    await decide(board.id);
    // The whole round is held: removing one seat would unseat the pairings of boards that were played.
    expect(await readIs(f, [])).toBe(5);
    const snapshot = await rowsOf(f.stageId);
    let refused = 0;
    for (const id of f.ids) {
      const err = await refusal(deleteEntrant(f.auth, id));
      expect([err.status, err.code], `entrant ${id}`).toEqual([409, "ENTRANT_HAS_PLAYED"]);
      refused++;
    }
    expect(refused).toBe(5);
    expect(await rowsOf(f.stageId), "the round stands as it was").toEqual(snapshot);
  });

  it("a board with only recorded evidence (started, then voided: still scheduled) holds its round just the same", async () => {
    const f = await started("swiss", 6);
    const board = (await rowsOf(f.stageId)).find((r) => r.ext_key === "sw-r1-b1")!;
    const [start] = await sql<{ id: string }[]>`
      insert into score_events (fixture_id, org_id, seq, type, payload) values (${board.id}, ${f.auth.orgId}, 0, 'core.start', '{}') returning id`;
    await sql`insert into score_events (fixture_id, org_id, seq, type, payload) values (${board.id}, ${f.auth.orgId}, 1, 'core.void', ${sql.json({ event_id: start!.id } as never)})`;
    const [still] = await sql<{ status: string }[]>`select status from fixtures where id = ${board.id}`;
    expect(still?.status, "premise: nothing but the ledger says it was ever under way").toBe("scheduled");
    expect(await readIs(f, [])).toBe(6);
    const err = await refusal(deleteEntrant(f.auth, f.ids[5]!));
    expect([err.status, err.code]).toEqual([409, "ENTRANT_HAS_PLAYED"]);
  });
});

/** A venue and a court in the org: the room a Match Day call puts a board in. */
async function courtOf(orgId: string): Promise<string> {
  const [venue] = await sql<{ id: string }[]>`insert into venues (org_id, name) values (${orgId}, ${"Hall " + randomUUID().slice(0, 4)}) returning id`;
  const [court] = await sql<{ id: string }[]>`
    insert into courts (venue_id, org_id, name, tags) values (${venue!.id}, ${orgId}, 'Court 1', ${sql.array([])}) returning id`;
  return court!.id;
}

/** The bridge row an online round opens a board with: who was invited, no game behind it (`needs_organiser`, the state a board waits in). */
async function openOnline(f: Field, fixtureId: string): Promise<void> {
  await sql`
    insert into fixture_external_play (fixture_id, org_id, scheduled_at_basis, status, needs_reason)
    values (${fixtureId}, ${f.auth.orgId}, now(), 'needs_organiser', 'not_started')`;
}

/** Every entrant of the field refused by name, none removed, no row moved: returns how many it walked. */
async function everyoneHeld(f: Field): Promise<number> {
  const snapshot = await rowsOf(f.stageId);
  let refused = 0;
  for (const id of f.ids) {
    const err = await refusal(deleteEntrant(f.auth, id));
    expect([err.status, err.code], `entrant ${id}`).toEqual([409, "ENTRANT_HAS_PLAYED"]);
    expect(await entrantExists(id), `entrant ${id} is still there`).toBe(true);
    refused++;
  }
  expect(await rowsOf(f.stageId), "no line moved").toEqual(snapshot);
  return refused;
}

describe.runIf(HAS_DB)("G5 #59 remove after Start: online games and Match Day calls hold a round the way a played board does (final review C1)", () => {
  it("a Swiss board opened for online play holds its whole round: the unplayed boards and the bye holder too; with the game row gone the round is free again", async () => {
    const f = await started("swiss", 5);
    const round1 = (await rowsOf(f.stageId)).filter((r) => r.round_no === 1);
    const board = round1.find((r) => r.ext_key === "sw-r1-b1")!;
    expect(await readIs(f, f.ids), "premise: nothing recorded, everybody is removable").toBe(5);

    await openOnline(f, board.id);

    expect(await readIs(f, []), "the tab offers Remove to nobody").toBe(5);
    expect(await everyoneHeld(f), "every one of the five was walked").toBe(5);

    // The sequence: the invite row goes (a re-armed or voided board), and the round is a free one again.
    await sql`delete from fixture_external_play where fixture_id = ${board.id}`;
    expect(await readIs(f, f.ids)).toBe(5);
    await deleteEntrant(f.auth, round1.find((r) => r.ext_key === "sw-r1-bye")!.home_entrant_id!);
  });

  it("a Swiss board a Match Day call holds holds its whole round; Undo call frees it", async () => {
    const f = await started("swiss", 6);
    const board = (await rowsOf(f.stageId)).find((r) => r.ext_key === "sw-r1-b2")!;
    const court = await courtOf(f.auth.orgId);
    await callFixtureToCourt(f.auth, board.id, court);
    const [live] = await sql<{ n: number }[]>`select count(*)::int as n from fixture_calls where fixture_id = ${board.id}`;
    expect(live!.n, "premise: the call row stands").toBe(1);

    expect(await readIs(f, []), "the tab offers Remove to nobody").toBe(6);
    expect(await everyoneHeld(f), "every one of the six was walked").toBe(6);

    await undoCall(f.auth, board.id);
    expect(await readIs(f, f.ids), "the call is gone: everybody is removable again").toBe(6);
    await deleteEntrant(f.auth, f.ids[0]!);
    expect(await entrantExists(f.ids[0]!)).toBe(false);
  });

  it("a league line with an online game or a live call holds its two players and nobody else", async () => {
    const f = await started("league", 6);
    const [p1, p2, p3, p4, p5, p6] = f.ids as [string, string, string, string, string, string];
    const rows = await rowsOf(f.stageId);
    await openOnline(f, lineOf(rows, p1, p2).id);
    const court = await courtOf(f.auth.orgId);
    await callFixtureToCourt(f.auth, lineOf(rows, p3, p4).id, court);
    // P1-P2 and P3-P4 are held; P5 and P6 sit on neither line.
    expect(await readIs(f, [p5, p6])).toBe(6);
    let refused = 0;
    for (const id of [p1, p2, p3, p4]) {
      const err = await refusal(deleteEntrant(f.auth, id));
      expect([err.status, err.code], `entrant ${id}`).toEqual([409, "ENTRANT_HAS_PLAYED"]);
      refused++;
    }
    expect(refused).toBe(4);
    await deleteEntrant(f.auth, p5);
    expect(await entrantExists(p5)).toBe(false);
  });
});

describe.runIf(HAS_DB)("G5 #59 remove after Start: a Swiss first event on another board while the gate waits is met by name (final review m2)", () => {
  it("the gate takes every board of the round the entrant sits in, so a first event on a board that does not seat them is seen, and the answer is ENTRANT_HAS_PLAYED, never the unseat's English STAGE_NOT_READY", async () => {
    const f = await started("swiss", 6);
    const round1 = (await rowsOf(f.stageId)).filter((r) => r.round_no === 1);
    const mine = round1.find((r) => r.ext_key === "sw-r1-b1")!;
    const other = round1.find((r) => r.ext_key === "sw-r1-b2")!;
    const victim = mine.home_entrant_id!;
    expect([other.home_entrant_id, other.away_entrant_id], "premise: the other board does not seat the victim").not.toContain(victim);

    // A scorer's first event on the OTHER board, in flight: it holds that board's append lock and has not committed.
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let held!: () => void;
    const isHeld = new Promise<void>((r) => (held = r));
    const scorer = sql.begin(async (tx) => {
      await lockSwissBoardAppends(tx, [other.id]);
      await tx`insert into score_events (fixture_id, org_id, seq, type, payload) values (${other.id}, ${f.auth.orgId}, 0, 'core.start', '{}')`;
      held();
      await released;
    });
    await isHeld;

    let done = false;
    const running = refusal(deleteEntrant(f.auth, victim)).finally(() => (done = true));
    let waiting = false;
    while (!done && !waiting) {
      const [{ n }] = await sql<{ n: number }[]>`
        select count(*)::int as n from pg_locks
         where locktype = 'advisory' and not granted and objid = hashtext(${"fixture:" + other.id})::oid`;
      waiting = n > 0;
      if (!waiting) await new Promise((r) => setTimeout(r, 25));
    }
    release();
    await scorer;
    const err = await running;
    expect(waiting, "the delete waited on the other board's append lock").toBe(true);
    expect([err.status, err.code], "the named refusal, not the unseat's English one").toEqual([409, "ENTRANT_HAS_PLAYED"]);
    expect(err.message).toBe(ROUND_ROBIN_REFUSALS.ENTRANT_HAS_PLAYED.en);
    expect(await entrantExists(victim)).toBe(true);
    expect((await rowsOf(f.stageId)).filter((r) => r.round_no === 1).every((r) => r.home_entrant_id !== null), "the round stands paired").toBe(true);
  });
});

describe.runIf(HAS_DB)("G5 #59 remove after Start: only an ACTIVE division, only a row still in the field (final review m3)", () => {
  it("a scheduled or a completed division offers nobody and refuses as before (ENTRANT_DIVISION_STARTED); active again, the same entrant is removable", async () => {
    const f = await started("league", 4);
    expect(await readIs(f, f.ids), "premise: active, nothing played").toBe(4);
    let checked = 0;
    for (const status of ["completed", "scheduled"] as const) {
      await sql`update divisions set status = ${status} where id = ${f.divisionId}`;
      expect(await removableEntrantIds(f.auth, f.divisionId), `${status}: nobody is offered Remove`).toEqual(new Set());
      const err = await refusal(deleteEntrant(f.auth, f.ids[0]!));
      expect([err.status, err.code], status).toEqual([409, "ENTRANT_DIVISION_STARTED"]);
      expect(await entrantExists(f.ids[0]!), status).toBe(true);
      checked++;
    }
    expect(checked, "both statuses were walked").toBe(2);
    await sql`update divisions set status = 'active' where id = ${f.divisionId}`;
    expect(await readIs(f, f.ids)).toBe(4);
    await deleteEntrant(f.auth, f.ids[0]!);
    expect(await entrantExists(f.ids[0]!)).toBe(false);
  });

  it("a withdrawn or disqualified row is not offered Remove and the delete refuses it (ENTRANT_DIVISION_STARTED); an entrant still in the field goes", async () => {
    const f = await started("swiss", 6);
    const round1 = (await rowsOf(f.stageId)).filter((r) => r.round_no === 1);
    // Set on the row, the way the status column reads: no line, no event - the departed row the read used to offer Remove to.
    const [gone, dq, stays] = [round1[0]!.home_entrant_id!, round1[1]!.home_entrant_id!, round1[2]!.home_entrant_id!];
    await sql`update entrants set status = 'withdrawn' where id = ${gone}`;
    await sql`update entrants set status = 'disqualified' where id = ${dq}`;
    const events = await sql<{ n: number }[]>`
      select count(*)::int as n from score_events se join fixtures fx on fx.id = se.fixture_id where fx.stage_id = ${f.stageId}`;
    expect(events[0]!.n, "premise: nothing is recorded on the round").toBe(0);

    const offered = await removableEntrantIds(f.auth, f.divisionId);
    expect([...offered].sort(), "the four still in the field, not the two who left").toEqual(f.ids.filter((id) => id !== gone && id !== dq).sort());
    let refused = 0;
    for (const id of [gone, dq]) {
      const err = await refusal(deleteEntrant(f.auth, id));
      expect([err.status, err.code], `entrant ${id}`).toEqual([409, "ENTRANT_DIVISION_STARTED"]);
      expect(await entrantExists(id)).toBe(true);
      refused++;
    }
    expect(refused).toBe(2);
    await deleteEntrant(f.auth, stays);
    expect(await entrantExists(stays)).toBe(false);
  });
});

describe.runIf(HAS_DB)("G5 #59 remove after Start: the formats D1 does not open stay Withdraw-only", () => {
  /** A started division whose only stage is `kind` (rules unchanged from before: `ENTRANT_DIVISION_STARTED`). */
  async function startedOther(kind: "knockout" | "ladder"): Promise<Field | null> {
    const d = await seedDivision(4);
    const [stage] = await createStages(d.auth, d.divisionId, { seq: 1, kind, name: kind, config: {}, progression: null });
    await generateStageFixtures(d.auth, stage!.id).catch(() => undefined);
    await sql`update divisions set status = 'active' where id = ${d.divisionId}`;
    return { ...d, stageId: stage!.id };
  }

  it("a knockout, a ladder, and a division with no stage at all refuse as before, and the read offers nobody", async () => {
    let checked = 0;
    for (const kind of ["knockout", "ladder"] as const) {
      const f = (await startedOther(kind))!;
      expect(await readIs(f, []), `${kind}: nobody is offered Remove`).toBe(4);
      const err = await refusal(deleteEntrant(f.auth, f.ids[0]!));
      expect([err.status, err.code], kind).toEqual([409, "ENTRANT_DIVISION_STARTED"]);
      expect(await entrantExists(f.ids[0]!), kind).toBe(true);
      checked++;
    }
    // No stage: the empty set of stages must not read as "every stage is open".
    const bare = await seedDivision(2);
    await sql`update divisions set status = 'active' where id = ${bare.divisionId}`;
    expect(await removableEntrantIds(bare.auth, bare.divisionId)).toEqual(new Set());
    const err = await refusal(deleteEntrant(bare.auth, bare.ids[0]!));
    expect([err.status, err.code], "no stage").toEqual([409, "ENTRANT_DIVISION_STARTED"]);
    checked++;
    expect(checked, "two formats and the empty division").toBe(3);
  });

  it("a league that feeds another stage is not opened up: only a root league, group or Swiss is", async () => {
    const d = await seedDivision(4);
    const [first] = await createStages(d.auth, d.divisionId, { seq: 1, kind: "league", name: "Table", config: {}, progression: null });
    await createStages(d.auth, d.divisionId, {
      seq: 2,
      kind: "league",
      name: "Super",
      config: {},
      progression: { sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 4 }] }], placement: "rank_order", timing: "setup" },
    });
    await generateStageFixtures(d.auth, first!.id);
    await sql`update divisions set status = 'active' where id = ${d.divisionId}`;
    expect(await removableEntrantIds(d.auth, d.divisionId), "nobody, though no line was played").toEqual(new Set());
    const err = await refusal(deleteEntrant(d.auth, d.ids[0]!));
    expect([err.status, err.code]).toEqual([409, "ENTRANT_DIVISION_STARTED"]);
  });
});
