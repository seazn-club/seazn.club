// A pass of no-shows stores each stage's table once (sweep/stage-settle.ts), after its last board, and tells the division then. Here: how often and
// in what order, over a REAL Swiss round, and that a table owed by a pass that stopped is stored by the next one with nothing left to close.
//
// EXPECTED TABLES are the engine's own fold of what is in the database when they are asked for (`rankedStageStandings`), never the pass's.
//
// Single-sport by construction: online play exists only for `boardgame` (guard.ts `d.sport_key = 'boardgame'`).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DeliverMessage } from "@/server/email-outbox/transport";
import { stubOutboxEnv, type SentInvite } from "@/server/usecases/__tests__/_invite-mail";

const mail = vi.hoisted(() => ({ sent: [] as SentInvite[], fail: new Set<string>() }));
vi.mock("@/lib/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email")>();
  const h = await import("@/server/usecases/__tests__/_invite-mail");
  return { ...actual, externalPlayInviteEmail: h.renderInviteForTest };
});
vi.mock("@/server/email-outbox/transport", async () => {
  const h = await import("@/server/usecases/__tests__/_invite-mail");
  return { deliver: (msg: DeliverMessage) => h.deliverForTest(mail, msg) };
});
vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));

/** What happened, in order: `closed <fixture>`, `fold`, and every topic pushed (a division's private twin apart). */
const seen = vi.hoisted(() => ({
  log: [] as string[],
  beforeForfeit: null as null | ((fixtureId: string) => Promise<void>),
  beforeFold: null as null | (() => Promise<void>),
}));
vi.mock("@/server/usecases/scoring", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/usecases/scoring")>();
  return {
    ...real,
    scoreEvent: async (...args: Parameters<typeof real.scoreEvent>) => {
      if ((args[2] as { type: string }).type !== "core.forfeit") return real.scoreEvent(...args);
      await seen.beforeForfeit?.(args[1]);
      const out = await real.scoreEvent(...args);
      seen.log.push(`closed ${args[1]}`);
      return out;
    },
  };
});
vi.mock("@/server/engine-db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/engine-db")>();
  return {
    ...real,
    recomputeStandings: async (...args: Parameters<typeof real.recomputeStandings>) => {
      const hook = seen.beforeFold;
      seen.beforeFold = null;
      await hook?.();
      const rows = await real.recomputeStandings(...args);
      seen.log.push("fold");
      return rows;
    },
  };
});
vi.mock("@/lib/realtime", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/realtime")>();
  return {
    ...real,
    broadcast: async (messages: Parameters<typeof real.broadcast>[0]) => {
      for (const m of messages) if (!(m.private && m.topic.startsWith("division:"))) seen.log.push(m.topic);
    },
  };
});

import { sql } from "@/lib/db";
import { rankedStageStandings } from "@/server/engine-db/competition";
import { DEADLINE_AFTER_MS, NO_SHOW_CLOSE_WITHIN_MS } from "@/server/external-play/window";
import { log as logger } from "@/server/logger";
import { getFixtureState } from "@/server/usecases/fixtures";
import { stampFixtureCheckIn } from "@/server/usecases/me";
import { scoreEvent } from "@/server/usecases/scoring";
import { completeStage, generateStageFixtures } from "@/server/usecases/stages";
import { NO_PRUNE, NO_WINDOW, seedOnlineSwiss, type SeedOnlineSwissResult } from "@/server/usecases/__tests__/_external-play-seed";
import { openRound } from "../open-round";
import { NO_SHOW_CLOSE_BUDGET_MS, closeNoShows, sweepExternalPlay, type NoShowCloseDeps } from "../sweep";

const HAS_DB = !!process.env.DATABASE_URL;

type Round = SeedOnlineSwissResult & { boards: { id: string; home: string; away: string }[]; opened: Date };
/** Round 1 of a Swiss of `n` boards, opened through the real action, every check-in over for a minute (or `overBy`). */
async function endedRound(n: number, { rounds = 3, overBy = 60_000 } = {}): Promise<Round> {
  const s = await seedOnlineSwiss({ players: 2 * n, rounds });
  const opened = new Date(Date.now() - DEADLINE_AFTER_MS - overBy);
  expect(await openRound({ stageId: s.stageId, roundNo: 1, actorUserId: s.ownerUserId }, { now: opened }), "PREMISE: opened").toMatchObject({ opened: true });
  const boards = await sql<Round["boards"]>`
    select id, home_entrant_id as home, away_entrant_id as away from fixtures where stage_id = ${s.stageId} and round_no = 1 order by id`;
  expect(boards, "PREMISE: every board is paired").toHaveLength(n);
  await quiet();
  seen.log.length = 0;
  return { ...s, boards, opened };
}
const close = (r: Round, deps: NoShowCloseDeps = {}) => closeNoShows({ serialise: false, orgIds: [r.orgId], ...deps });

/** Until nothing has been pushed for a while: the pushes wait for a cache delete and are not awaited by the write. */
async function quiet(): Promise<void> {
  for (let n = -1; n !== seen.log.length; ) {
    n = seen.log.length;
    await new Promise((res) => setTimeout(res, 400));
  }
}
/** `log` since the last look, after the last push. */
async function taken(): Promise<string[]> {
  await quiet();
  return seen.log.splice(0);
}
const count = (log: string[], what: string) => log.filter((l) => l === what).length;

const owed = async (r: Round) =>
  (await sql<{ n: number }[]>`
    select count(*)::int as n from fixture_external_play ep join fixtures f on f.id = ep.fixture_id
      join score_events se on se.fixture_id = f.id and se.idempotency_key = 'extplay-noshow:' || f.id::text
     where f.stage_id = ${r.stageId} and ep.table_settled_at is null`)[0]!.n;
/** A pass that closes every board and dies before it stores the table. */
async function killedBeforeTheFold(r: Round): Promise<void> {
  let dead: Promise<unknown> = Promise.resolve();
  const reached = new Promise<void>((res) => {
    seen.beforeFold = () => {
      res();
      return new Promise(() => {}); // never comes back
    };
  });
  dead = close(r);
  await Promise.race([reached, dead]);
  expect(await owed(r), "PREMISE: every board closed, the table not stored").toBe(r.boards.length);
}

type Row = { entrantId: string; played: number; won: number };
/** The stored table is the engine's fold of the results on file, with `results` boards in it. */
async function expectStoredTable(r: Round, results: number): Promise<Row[]> {
  const [snap] = await sql<{ rows: Row[] }[]>`select rows from standings_snapshots where stage_id = ${r.stageId} and pool_id is null`;
  const engine = JSON.parse(JSON.stringify(await sql.begin((tx) => rankedStageStandings(tx, r.stageId)))) as Row[];
  expect(engine.reduce((n, e) => n + e.played, 0), "PREMISE: two entries a result").toBe(2 * results);
  expect(engine).toHaveLength(r.players.length);
  expect(snap!.rows).toEqual(engine);
  return snap!.rows;
}

beforeEach(() => {
  stubOutboxEnv();
  mail.sent.length = 0;
  seen.log.length = 0;
  seen.beforeForfeit = null;
  seen.beforeFold = null;
});

describe.skipIf(!HAS_DB)("a pass's no-shows and the stage's table", () => {
  it("four boards: one fold, after the last of them, and only then one word to the division; each board tells its own page", async () => {
    const r = await endedRound(4);
    const present = r.players.find((p) => p.entrantId === r.boards[1]!.home)!;
    await stampFixtureCheckIn(present.personId, r.boards[1]!.id, r.orgId, { at: new Date(r.opened.getTime() + 60_000) });
    expect(await close(r)).toMatchObject({ scanned: 4, noShows: 4, failed: 0 });
    const log = await taken();
    expect(count(log, "fold")).toBe(1);
    expect(count(log, `division:${r.divisionId}`)).toBe(1);
    expect(log.indexOf("fold")).toBeGreaterThan(Math.max(...r.boards.map((b) => log.indexOf(`closed ${b.id}`))));
    expect(log.indexOf(`division:${r.divisionId}`)).toBeGreaterThan(log.indexOf("fold"));
    for (const b of r.boards) expect([count(log, `closed ${b.id}`), count(log, `fixture:${b.id}`)], "each board, and its own page").toEqual([1, 1]);
    const rows = await expectStoredTable(r, 4);
    expect(rows.filter((x) => x.won > 0).map((x) => x.entrantId), "the one player who came").toEqual([present.entrantId]);
    // Nothing owed: the next pass folds nothing and tells nobody.
    expect(await close(r)).toMatchObject({ scanned: 0, failed: 0 });
    expect(await taken()).toEqual([]);
  });

  it("the 5-minute sweep does the same", async () => {
    const r = await endedRound(3);
    expect(await sweepExternalPlay({ ...NO_PRUNE, ...NO_WINDOW, serialise: false, orgIds: [r.orgId], endMeeting: async () => undefined })).toMatchObject({ noShows: 3, failed: 0 });
    const log = await taken();
    expect([count(log, "fold"), count(log, `division:${r.divisionId}`)]).toEqual([1, 1]);
    await expectStoredTable(r, 3);
  });

  it("a pass whose time runs out stores what it closed, and so does each pass after it", async () => {
    const r = await endedRound(3);
    for (const [closed, deferred] of [[1, 2], [2, 1], [3, 0]] as const) {
      let looks = 0;
      expect(await close(r, { wallClock: () => ++looks * NO_SHOW_CLOSE_BUDGET_MS * 0.6 })).toMatchObject({ noShows: 1, deferred, failed: 0 });
      expect(count(await taken(), "fold"), `${closed} closed`).toBe(1);
      await expectStoredTable(r, closed);
    }
  });

  it("a board that cannot be closed leaves the others' table stored, and joins it when it is closed", async () => {
    const r = await endedRound(3);
    seen.beforeForfeit = async (id) => {
      if (id === r.boards[1]!.id) throw new Error("refused");
    };
    expect(await close(r)).toMatchObject({ noShows: 2, failed: 1 });
    expect(count(await taken(), "fold")).toBe(1);
    await expectStoredTable(r, 2);
    seen.beforeForfeit = null;
    expect(await close(r)).toMatchObject({ noShows: 1, failed: 0 });
    expect(count(await taken(), "fold")).toBe(1);
    await expectStoredTable(r, 3);
  });

  it("a process killed before the fold: the next pass finds no board to close, stores the table and tells the division", async () => {
    const r = await endedRound(3);
    await killedBeforeTheFold(r);
    expect(count(await taken(), `division:${r.divisionId}`), "nobody is sent to an old table").toBe(0);
    expect(await close(r)).toMatchObject({ scanned: 0, noShows: 0, failed: 0 });
    const log = await taken();
    expect([count(log, "fold"), count(log, `division:${r.divisionId}`)]).toEqual([1, 1]);
    await expectStoredTable(r, 3);
  });

  it("a fold that fails is the pass's `failed`, tells nobody, and is done by the next pass", async () => {
    const r = await endedRound(2);
    seen.beforeFold = async () => {
      throw new Error("the connection dropped");
    };
    expect(await close(r)).toMatchObject({ noShows: 2, failed: 1, failures: [{ job: "no_show", code: "Error" }] });
    expect(count(await taken(), `division:${r.divisionId}`)).toBe(0);
    expect(await close(r)).toMatchObject({ scanned: 0, failed: 0 });
    expect(count(await taken(), `division:${r.divisionId}`)).toBe(1);
    await expectStoredTable(r, 2);
  });

  it("a table that can never be stored is given up after 25 minutes, while the gate still calls for it, with one error, and owes nothing from then on", async () => {
    const r = await endedRound(2);
    const errors = vi.spyOn(logger, "error");
    const given = () => errors.mock.calls.filter(([o]) => (o as { event?: string }).event === "no_show_table_not_stored").length;
    const failing = () => {
      seen.beforeFold = async () => {
        throw new Error("the table cannot be read");
      };
    };
    const start = Date.now();
    failing();
    expect(await close(r)).toMatchObject({ noShows: 2, failed: 1 });
    failing();
    expect(await close(r, { now: new Date(start + 24 * 60_000) })).toMatchObject({ scanned: 0, failed: 1 });
    expect([given(), await owed(r)], "still tried").toEqual([0, 2]);
    failing();
    const late = new Date(Date.now() + 26 * 60_000);
    expect(late.getTime() - Date.now(), "PREMISE: the gate still calls").toBeLessThan(NO_SHOW_CLOSE_WITHIN_MS);
    expect(await close(r, { now: late })).toMatchObject({ failed: 1 });
    expect([given(), await owed(r)], "given up").toEqual([1, 0]);
    seen.beforeFold = null;
    expect(await close(r, { now: late })).toMatchObject({ failed: 0 });
    expect(given()).toBe(1);
    errors.mockRestore();
  });

  it("no-shows written before the mark existed: folded once more and marked, only marked in a completed stage, and not looked for at all in a round opened days ago", async () => {
    for (const [overBy, folds, completed] of [[60_000, 1, false], [60_000, 0, true], [2 * 24 * 60 * 60_000, 0, false]] as const) {
      const r = await endedRound(2, { overBy, rounds: completed ? 1 : 3 });
      // The old app's write: the same event and key, its table stored with it.
      for (const b of r.boards) {
        await scoreEvent(r.owner, b.id, { expected_seq: (await getFixtureState(r.owner, b.id)).last_seq, type: "core.forfeit", payload: { by: "both", reason: "walkover" }, idempotency_key: `extplay-noshow:${b.id}` });
      }
      expect([count(await taken(), "fold"), await owed(r)], "PREMISE: its own folds, no mark").toEqual([2, 2]);
      if (completed) await completeStage(r.owner, r.stageId);
      await taken();
      expect(await close(r)).toMatchObject({ scanned: 0, failed: 0 });
      expect(count(await taken(), "fold")).toBe(folds);
      expect(await close(r)).toMatchObject({ scanned: 0, failed: 0 });
      expect(await taken(), "nothing for ever").toEqual([]);
      await expectStoredTable(r, 2);
    }
  });

  it("a no-show taken back before its table was stored: the void stores the table, and that board owes nothing", async () => {
    const r = await endedRound(2);
    await killedBeforeTheFold(r);
    const [back, other] = r.boards as [Round["boards"][0], Round["boards"][0]];
    const [event] = await sql<{ id: string; seq: number }[]>`select id, seq from score_events where fixture_id = ${back.id} and type = 'core.forfeit'`;
    await scoreEvent(r.owner, back.id, { expected_seq: event!.seq, type: "core.void", payload: { event_id: event!.id } });
    await expectStoredTable(r, 1);
    await taken();
    expect(await close(r)).toMatchObject({ noShows: 0, failed: 0 });
    expect(count(await taken(), "fold"), "the other board's").toBe(1);
    await expectStoredTable(r, 1);
    const marks = await sql<{ id: string; settled: boolean }[]>`
      select fixture_id as id, table_settled_at is not null as settled from fixture_external_play where fixture_id in ${sql([back.id, other.id])}`;
    expect(new Map(marks.map((m) => [m.id, m.settled]))).toEqual(new Map([[back.id, false], [other.id, true]]));
    expect(await close(r)).toMatchObject({ failed: 0 });
    expect(await taken(), "and nothing is asked of either again").toEqual([]);
  });

  it("while the table is owed the next round pairs, on the results and not on the stored table", async () => {
    const r = await endedRound(2);
    const came = r.players.find((p) => p.entrantId === r.boards[1]!.away)!;
    await stampFixtureCheckIn(came.personId, r.boards[1]!.id, r.orgId, { at: new Date(r.opened.getTime() + 60_000) });
    await killedBeforeTheFold(r);
    await generateStageFixtures(r.owner, r.stageId);
    const next = await sql<{ home: string | null; away: string | null }[]>`
      select home_entrant_id as home, away_entrant_id as away from fixtures where stage_id = ${r.stageId} and round_no = 2`;
    expect(new Set(next.flatMap((f) => [f.home, f.away])), "all four, paired").toEqual(new Set(r.players.map((p) => p.entrantId)));
    const rows = await expectStoredTable(r, 2);
    expect(rows.filter((x) => x.won > 0).map((x) => x.entrantId)).toEqual([came.entrantId]);
  });

  it("while the table is owed the stage completes on its results, and the late pass leaves that table alone", async () => {
    const r = await endedRound(2, { rounds: 1 });
    await killedBeforeTheFold(r);
    await completeStage(r.owner, r.stageId);
    const final = await expectStoredTable(r, 2);
    await taken();
    expect(await close(r)).toMatchObject({ scanned: 0, failed: 0 });
    expect(await taken(), "told once, and nothing seeded from the final table is told of a change").toEqual([`division:${r.divisionId}`]);
    expect(await expectStoredTable(r, 2)).toEqual(final);
    expect(await owed(r)).toBe(0);
  });

  it("a result entered by hand while the pass is at another board is in the final table", async () => {
    const r = await endedRound(3);
    const [first, , byHand] = r.boards as [Round["boards"][0], Round["boards"][0], Round["boards"][0]];
    seen.beforeForfeit = async (id) => {
      if (id !== first.id) return;
      seen.beforeForfeit = null;
      const { last_seq } = await getFixtureState(r.owner, byHand.id);
      await scoreEvent(r.owner, byHand.id, { expected_seq: last_seq, type: "core.start", payload: {}, idempotency_key: `${byHand.id}-s` });
      await scoreEvent(r.owner, byHand.id, { expected_seq: last_seq + 1, type: "boardgame.result", payload: { winner: byHand.away }, idempotency_key: `${byHand.id}-r` });
    };
    expect(await close(r)).toMatchObject({ scanned: 3, noShows: 2, failed: 0 });
    const rows = await expectStoredTable(r, 3);
    expect(rows.filter((x) => x.won > 0).map((x) => x.entrantId)).toEqual([byHand.away]);
    const log = await taken();
    expect(count(log, "fold"), "the organiser's own, and the pass's").toBe(2);
  });

  it("the stage's last round: closing its last board completes the stage, which stores the table", async () => {
    const r = await endedRound(2, { rounds: 1 });
    await sql`update divisions set auto_progress = true where id = ${r.divisionId}`;
    expect(await close(r)).toMatchObject({ noShows: 2, failed: 0 });
    const [stage] = await sql<{ status: string }[]>`select status from stages where id = ${r.stageId}`;
    expect(stage!.status).toBe("complete");
    const log = await taken();
    expect(count(log, "fold"), "the completion stored the table from every board, and it is not folded again").toBe(0);
    expect(count(log, `division:${r.divisionId}`)).toBe(1);
    expect(await owed(r)).toBe(0);
    await expectStoredTable(r, 2);
  });

  it("a stage already marked complete with boards still open keeps a table per board: its completion is not coming to store it", async () => {
    const r = await endedRound(2);
    await sql`update stages set status = 'complete' where id = ${r.stageId}`;
    expect(await close(r)).toMatchObject({ noShows: 2, failed: 0 });
    expect(count(await taken(), "fold")).toBe(2);
    await expectStoredTable(r, 2);
  });

  it("boards whose invite never made them a bridge row owe their table like any other", async () => {
    const r = await endedRound(2);
    await sql`delete from fixture_external_play where fixture_id in ${sql(r.boards.map((b) => b.id))}`;
    expect(await close(r)).toMatchObject({ noShows: 2, failed: 0 });
    expect(count(await taken(), "fold")).toBe(1);
    await expectStoredTable(r, 2);
    expect(await owed(r)).toBe(0);
  });

  it("a division that writes its own news keeps a table per board: the recap of a round reads it", async () => {
    const r = await endedRound(2);
    await sql`update divisions set auto_posts = true where id = ${r.divisionId}`;
    expect(await close(r)).toMatchObject({ noShows: 2, failed: 0 });
    const log = await taken();
    const [a, b] = r.boards.map((x) => log.indexOf(`closed ${x.id}`)) as [number, number];
    expect(log.slice(0, a), "the first board's own").toContain("fold");
    expect(log.slice(a + 1, b), "the second's").toContain("fold");
    await expectStoredTable(r, 2);
  });
});
