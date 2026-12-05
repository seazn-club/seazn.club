// Per-sport overlay groups 1-2 G3u, the DB half (R40 "Sponsors at breaks", premise P23) — what an UNDO does to the
// `sponsor_assignments` row a break's sponsor hangs on, for every group 1/2 sport that declares natural breaks, on both page
// paths (`host=phone` first: the phone reads the base tables through the relay door, the browser source the public view), through
// the REAL loader over a ledger written by the real `scoreEvent`.
//
// "P23" is the PLAN'S premise number, not a SQLSTATE: neither host writes `sponsor_airings` on a read (the phone and the
// compositor report airtime through their own writers), so an undone break's assignment is DELETED by `deleteUndoneUnaired`
// (`sponsors/assign.ts`), and only an assignment with an airing row is KEPT. There is no foreign key from the assignment to the
// ledger event, so nothing is refused by the database when the event it names is voided: the row simply goes (or stays).
//
// Per row, on each host, on a fresh fixture (sponsors on, `busy`, so a minor break takes a card as well):
//   1. the ledger reaches a break (the subject: an HT whistle, a period advance, a set / game-winning point) behind one
//      neighbour that is NOT undone; one read writes the rotation's assignments. The subject's moment id
//      (`sponsorMomentId(seq, kind)`, kind = one the sport DECLARES) is in the plan and has its row;
//   2. the subject is undone through `scoreEvent`: the next read serves a plan WITHOUT it and the table holds every OTHER row
//      exactly as before (the neighbour's sponsor and position unmoved) — one row gone, not more — and `sponsor_airings` stays empty;
//   3. a second read changes nothing (no resurrection, no new row);
//   4. the re-recorded subject is a NEW moment: exactly one new row, taking the position the undone row freed (assign.ts: max + 1
//      over what remains), the undone id never returns;
//   5. the fallback: with that re-record undone and the fold unavailable (the fixture's away entrant gone, so `loadFoldInputs`
//      refuses), the read says `fellBack: ["fold"]` and DELETES NOTHING (no replay ran, so no break is proven gone — R3); the
//      next read that folds deletes it.
// And once, for the break that AIRED: undone, its assignment is KEPT beside its one airing row (proof of play) and never counted
// twice — the pair that makes "deleted" a decision rather than a default.
//
// Every expectation is read off the ledger, the engine's declared kinds and the table before the undo — nothing is typed.
// `ran` pins rows × hosts EXACTLY (anti-vacuity: zero is a failure).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

import { builtinModules } from "@seazn/engine/sports";
import postgres from "postgres";
import { connectionOptions, sql, type Tx } from "@/lib/db";
import { RelayAiring } from "@/server/api-v1/schemas";
import { SIGNAL_SPONSOR_END, SIGNAL_SPONSOR_START, sponsorQueueLines } from "@/lib/overlay-compositor";
import { sponsorMoments } from "@/lib/overlay-moments";
import { sponsorMomentId, type SponsorPlan } from "@/lib/sponsor-plan";
import { rows as undoRows, SET_SPORTS } from "@/components/overlay/__tests__/undo-rows";
import { sponsorRotationLockKey } from "@/server/sponsors/assign";
import { recordAirings } from "@/server/sponsors/airings";
import { rigTarget, rigUser } from "@/server/relay/__tests__/_session-rig";
import type { FoldEnvelope } from "@/server/engine-db/fold";
import { newLedger, type LedgerRig } from "./_ledgers";
import { readAt, tipOf, type Rig } from "./_db-fixture";
import { HOST_DOORS, replay, seedMirror, type Mirror } from "./_db-replay";

const HAS_DB = !!process.env.DATABASE_URL;

beforeAll(() => {
  vi.stubEnv("REALTIME_PUBLISH", "off");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

// ---------------------------------------------------------------------------------------------------------------------
// The rows: a break-opening SUBJECT behind a NEIGHBOUR that stays.
// ---------------------------------------------------------------------------------------------------------------------
interface BreakRow {
  sport: string;
  label: string;
  /** The break kind the subject opens — asserted to be one the sport DECLARES. */
  kind: string;
  make(): LedgerRig;
  neighbour(rig: LedgerRig): FoldEnvelope;
  /** The break-opening event. Stateless: callable again after its void. */
  subject(rig: LedgerRig): FoldEnvelope;
  /** Set where NO neighbour break can stand inside the planner's window, with the reason: the row then proves the delete alone. */
  alone?: string;
}
const FIRST = { hockey: "Q1", icehockey: "P1" } as const;
const periodRig = (key: keyof typeof FIRST): LedgerRig => {
  const rig = key === "hockey" ? newLedger("hockey", { variant: "fih-shootout" }) : newLedger("icehockey", { variant: "iihf" });
  rig.add("core.start", {});
  rig.add(`${key}.clock`, { running: true, at: { period: FIRST[key], elapsed: 0 } });
  return rig;
};
const periodGoal = (key: keyof typeof FIRST) => (rig: LedgerRig) =>
  key === "hockey"
    ? rig.add("hockey.goal", { by: rig.away, person: "A-p4", kind: "fg", at: { period: FIRST[key], elapsed: 60 } })
    : rig.add("icehockey.goal", { by: rig.away, person: "A-p4", at: { period: FIRST[key], elapsed: 60 } });
/** The engine's own next whistle (`nextAdvance`), so no phase name is typed. */
const advance = (key: keyof typeof FIRST) => (rig: LedgerRig) => {
  const d = rig.summary().detail as { nextAdvance: string };
  return rig.add(`${key}.period.advance`, { to: d.nextAdvance });
};

const GROUP1: readonly BreakRow[] = [
  {
    sport: "football",
    label: "football: the half-time whistle behind a goal",
    kind: "half_time",
    make: () => {
      const rig = newLedger("football");
      rig.add("core.start", {});
      rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
      return rig;
    },
    neighbour: (rig) => rig.add("football.goal", { by: rig.away, scorer: "A-p4", at: { period: "H1", elapsed: 60 } }),
    subject: (rig) => rig.add("football.period", { phase: "HT" }),
  },
  { sport: "hockey", label: "hockey: the quarter-end whistle behind a goal", kind: "quarter_end", make: () => periodRig("hockey"), neighbour: periodGoal("hockey"), subject: advance("hockey") },
  { sport: "icehockey", label: "ice hockey: the period-end whistle behind a goal", kind: "period_end", make: () => periodRig("icehockey"), neighbour: periodGoal("icehockey"), subject: advance("icehockey") },
];

/** Group 2: the registry's set / game-winning point (the same rows as the undo envelope), the sport's one declared MAJOR kind. */
const majorKindOf = (sport: string): string => {
  const kinds = builtinModules.find((m) => m.key === sport)?.naturalBreaks?.kinds.filter((k) => k.size === "major") ?? [];
  if (kinds.length !== 1) throw new Error(`premise: ${sport} declares ${kinds.length} major break kinds, the row needs exactly one`);
  return kinds[0]!.kind;
};
/** A sport whose only break before its first set end is a TIMEOUT (volleyball, badminton, table tennis: `<key>.timeout { by }`):
 *  the neighbour that must survive the undo. Tennis has its changeovers from the points themselves. */
const hasTimeout = (sport: string): boolean => builtinModules.find((m) => m.key === sport)?.eventSchemas !== undefined && `${sport}.timeout` in (builtinModules.find((m) => m.key === sport)!.eventSchemas as Record<string, unknown>);
const GROUP2: readonly BreakRow[] = undoRows()
  .filter((r) => r.group === 2 && r.kind === "setWon")
  .map((r): BreakRow =>
    r.sport === "badminton"
      ? {
          sport: r.sport,
          label: "badminton: the point that wins the game (alone)",
          kind: majorKindOf(r.sport),
          make: () => r.make(true),
          neighbour: r.neighbour,
          subject: r.rec,
          // BWF play has no timeouts (the kernel: "only the interval at 11 and the interval between games"); the interval opens at
          // 11, ten points before a 21-point game ends, and the planner assigns only breaks inside the 8-event window — so the
          // game-winning point's break is the only one the table can hold here.
          alone: "badminton has no timeout event and its 11-point interval is outside the planner's window at game end",
        }
      : hasTimeout(r.sport)
      ? {
          sport: r.sport,
          label: `${r.sport}: the point that wins the set / game, behind a timeout`,
          kind: majorKindOf(r.sport),
          // one point short of the set's last: the timeout is the neighbour, the next point (the set-winning one) the subject
          make: () => r.make(false),
          neighbour: (rig: LedgerRig) => rig.add(`${r.sport}.timeout`, { by: rig.home }),
          subject: r.rec,
        }
      : {
          sport: r.sport,
          label: `${r.sport}: the point that wins the set / game`,
          kind: majorKindOf(r.sport),
          make: () => r.make(true),
          neighbour: r.neighbour,
          subject: r.rec,
        },
  );
const ROWS: readonly BreakRow[] = [...GROUP1, ...GROUP2];

// ---------------------------------------------------------------------------------------------------------------------
// Seeding sponsors, reading the tables.
// ---------------------------------------------------------------------------------------------------------------------
async function rotationOn(orgId: string, name: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into sponsors (org_id, name, url, tier, on_stream) values (${orgId}, ${name}, ${"https://example.com/" + encodeURIComponent(name)}, 'partner', true) returning id`;
  await sql`insert into sponsor_stream_settings (org_id, enabled, frequency) values (${orgId}, true, 'busy')`;
  return row!.id;
}
interface AssignmentRow { moment_id: string; sponsor_id: string | null; position: number | null; source: string; seq: number }
const assignmentsOf = (r: Rig) => sql<AssignmentRow[]>`
  select moment_id, sponsor_id, position, source, seq from sponsor_assignments where fixture_id = ${r.fixtureId} order by seq, moment_id`;
const airingCount = async (r: Rig) => (await sql<{ n: number }[]>`select count(*)::int as n from sponsor_airings where fixture_id = ${r.fixtureId}`)[0]!.n;
const planIds = (plan: SponsorPlan | null | undefined): string[] => (plan?.airings ?? []).map((a) => a.momentId).sort();
const idsOf = (rows: readonly AssignmentRow[]) => rows.map((x) => x.moment_id).sort();


/** Proof of play for a break: the page's own queue line, S8's own writer, on a live session of this fixture. */
async function airBreak(r: Rig, plan: SponsorPlan | null | undefined, seq: number, kind: string): Promise<void> {
  const moment = sponsorMoments(plan ?? null).find((x) => x.seq === seq && x.sponsor?.breakKind === kind);
  expect(moment, "premise: the plan queues the break").toBeDefined();
  const on = sponsorQueueLines(null, { current: moment!, phase: "hold", cutShort: [] }, new Date().toISOString());
  expect(on.lines).toHaveLength(1);
  const [session] = await sql<{ id: string }[]>`
    insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by, sport_key, competition_id, division_id, entitlement_via_override)
    select f.id, ${r.auth.orgId}, 'passthrough', 'live', ${await rigTarget(r.auth.orgId)}, ${await rigUser()}, d.sport_key, d.competition_id, f.division_id, true
      from fixtures f join divisions d on d.id = f.division_id where f.id = ${r.fixtureId} returning id`;
  const line = on.lines[0]!;
  const space = line.indexOf(" ");
  const signal = line.slice(0, space);
  expect([SIGNAL_SPONSOR_START, SIGNAL_SPONSOR_END]).toContain(signal);
  const item = RelayAiring.parse({ kind: signal === SIGNAL_SPONSOR_START ? "start" : "end", ...(JSON.parse(line.slice(space + 1)) as object) });
  const wrote = await sql.begin((tx: Tx) => recordAirings(tx, { sessionId: session!.id, orgId: r.auth.orgId, fixtureId: r.fixtureId }, [item], new Date()));
  expect(wrote).toMatchObject({ written: 1, refused: 0 });
}

const ran: string[] = [];
const T = 240_000;

describe.skipIf(!HAS_DB)("G3u DB: an undone break's sponsor assignment, per sport and host (P23)", () => {
  for (const row of ROWS) {
    for (const { host, door } of HOST_DOORS) {
      it(`${row.label} — ${host} (${door} door): the undone break's row goes alone, the next read changes nothing, the redo takes the freed position, a fold fallback deletes nothing`, async () => {
        const kinds = builtinModules.find((m) => m.key === row.sport)?.naturalBreaks?.kinds.map((k) => k.kind) ?? [];
        expect(kinds, `premise: ${row.sport} declares ${row.kind}`).toContain(row.kind);
        const rig = row.make();
        const m: Mirror = await seedMirror(rig);
        const r = m.db;
        await rotationOn(r.auth.orgId, `Harbourside ${r.suffix}`);
        await replay(m);
        row.neighbour(rig);
        await replay(m);
        const subj = row.subject(rig);
        const [S] = await replay(m);
        const subjectId = sponsorMomentId(S!.seq, row.kind);
        const [d0] = await sql<{ away_entrant_id: string }[]>`select away_entrant_id from fixtures where id = ${r.fixtureId}`;

        // --- 1. the read writes the rotation's assignments ----------------------------------------------------------
        const first = await readAt(r, door);
        expect(first.fellBack, "a KNOWN read").toBeUndefined();
        expect(planIds(first.sponsorPlan), "the plan serves the subject's break").toContain(subjectId);
        const before = await assignmentsOf(r);
        expect(idsOf(before), "the table holds exactly the plan's breaks").toEqual(planIds(first.sponsorPlan));
        const subjectRow = before.find((x) => x.moment_id === subjectId);
        expect(subjectRow, "the subject's row exists").toBeDefined();
        if (row.alone === undefined) expect(before.length, "the subject has company (a row that must survive its undo)").toBeGreaterThan(1);
        else expect(before.map((x) => x.moment_id), `alone, by declaration: ${row.alone}`).toEqual([subjectId]);
        expect(await airingCount(r), "a read writes no airing (P23)").toBe(0);

        // --- 2. the undo ---------------------------------------------------------------------------------------------
        rig.voidOf(subj);
        const [V] = await replay(m);
        expect(V!.seq).toBe(S!.seq + 1);
        const after = await readAt(r, door);
        expect(after.fellBack).toBeUndefined();
        expect(planIds(after.sponsorPlan), "the plan lost the subject's break and nothing else").toEqual(planIds(first.sponsorPlan).filter((id) => id !== subjectId));
        const rowsAfter = await assignmentsOf(r);
        expect(rowsAfter, "ONE row gone; every other row exactly as it was").toEqual(before.filter((x) => x.moment_id !== subjectId));
        expect(await airingCount(r), "no airing was ever written").toBe(0);

        // --- 3. a second read: no resurrection -----------------------------------------------------------------------
        await readAt(r, door);
        expect(await assignmentsOf(r), "the second read changes nothing").toEqual(rowsAfter);

        // --- 4. the redo ---------------------------------------------------------------------------------------------
        const subj2 = row.subject(rig);
        const [S2] = await replay(m);
        expect(S2!.seq, "a new, later seq").toBeGreaterThan(S!.seq);
        const redoId = sponsorMomentId(S2!.seq, row.kind);
        expect(redoId).not.toBe(subjectId);
        const redone = await readAt(r, door);
        const rowsRedo = await assignmentsOf(r);
        expect(rowsRedo.filter((x) => !rowsAfter.some((y) => y.moment_id === x.moment_id)).map((x) => x.moment_id), "exactly ONE new row, the redo's own").toEqual([redoId]);
        expect(rowsRedo.map((x) => x.moment_id), "the undone id never returns").not.toContain(subjectId);
        expect(rowsRedo.find((x) => x.moment_id === redoId)!.position, "the redo takes the position the undo freed (max + 1 over what remains)").toBe(subjectRow!.position);
        expect(planIds(redone.sponsorPlan)).toContain(redoId);

        // --- 5. the fallback: an unproven absence deletes nothing ----------------------------------------------------
        rig.voidOf(subj2);
        await replay(m);
        const tip = await tipOf(r);
        await sql`update fixtures set away_entrant_id = null where id = ${r.fixtureId}`;
        try {
          const down = await readAt(r, door);
          expect(down.fellBack, "the fold fell back: no replay ran").toContain("fold");
          expect(await assignmentsOf(r), "an unproven absence deletes nothing (R3)").toEqual(rowsRedo);
        } finally {
          await sql`update fixtures set away_entrant_id = ${d0!.away_entrant_id} where id = ${r.fixtureId}`;
        }
        expect(await tipOf(r)).toBe(tip);
        const known = await readAt(r, door);
        expect(known.fellBack, "the next read folds").toBeUndefined();
        expect(await assignmentsOf(r), "…and deletes the redo's undone row, only").toEqual(rowsRedo.filter((x) => x.moment_id !== redoId));
        ran.push(`${row.sport}:${host}`);
      }, T);
    }
  }

  // THE PAIR: an aired break's assignment is kept.
  it("football: an undone break that AIRED keeps its assignment beside its one airing (proof of play), and a re-read never counts it twice", async () => {
    const row = ROWS.find((x) => x.sport === "football")!;
    const rig = row.make();
    const m = await seedMirror(rig);
    const r = m.db;
    await rotationOn(r.auth.orgId, `Harbourside ${r.suffix}`);
    await replay(m);
    const subj = row.subject(rig);
    const [S] = await replay(m);
    const id = sponsorMomentId(S!.seq, row.kind);
    const plan = (await readAt(r, "relay")).sponsorPlan;
    expect(planIds(plan)).toContain(id);
    await airBreak(r, plan, S!.seq, row.kind);
    const aired = await assignmentsOf(r);
    expect(aired.map((x) => x.moment_id)).toContain(id);

    rig.voidOf(subj);
    await replay(m);
    for (const door of ["relay", "public"] as const) await readAt(r, door);
    expect(await assignmentsOf(r), "KEPT: it aired, so its row is proof of play").toEqual(aired);
    expect(await airingCount(r), "one airing, never counted twice").toBe(1);
    ran.push("aired:football");
  }, T);

  // THE RACE: the delete's OWN guard. The outer plan read (`deletable`) already skips an aired row, so the guard inside the delete
  // (`not exists (select 1 from sponsor_airings ...)`) only matters when an airing lands AFTER that read and before the delete: the
  // loader's write transaction is parked on the rotation's advisory lock (held here by a second client), the airing is recorded
  // meanwhile, the lock is released. The row must survive.
  it("football: an airing recorded while the loader waits for the rotation lock still keeps the undone break's assignment (the delete's own guard)", async () => {
    const row = ROWS.find((x) => x.sport === "football")!;
    const rig = row.make();
    const m = await seedMirror(rig);
    const r = m.db;
    await rotationOn(r.auth.orgId, `Harbourside ${r.suffix}`);
    await replay(m);
    const subj = row.subject(rig);
    const [S] = await replay(m);
    const id = sponsorMomentId(S!.seq, row.kind);
    const plan = (await readAt(r, "relay")).sponsorPlan;
    expect(planIds(plan)).toContain(id);
    rig.voidOf(subj);
    await replay(m);

    const url = process.env.DATABASE_URL!;
    const { ssl, schema } = connectionOptions(url);
    const holder = postgres(url, { max: 1, ssl, connection: { search_path: schema } });
    let release: () => void = () => {};
    const gate = new Promise<void>((res) => (release = res));
    let held: () => void = () => {};
    const placed = new Promise<void>((res) => (held = res));
    const STOP = new Error("release the rotation lock");
    const holding = holder
      .begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(hashtext(${sponsorRotationLockKey(r.auth.orgId)}))`;
        held();
        await gate;
        throw STOP;
      })
      .catch((e: unknown) => {
        if (e !== STOP) throw e;
      });
    try {
      await placed;
      const reading = readAt(r, "relay").then((w) => ({ w }));
      // the loader's transaction is parked on the lock (its plan read already saw the undone row UNAIRED)
      let parked = false;
      for (let i = 0; i < 200 && !parked; i++) {
        const [q] = await sql<{ n: number }[]>`
          select count(*)::int as n from pg_stat_activity
           where wait_event_type = 'Lock' and wait_event = 'advisory' and pid <> pg_backend_pid()`;
        parked = q!.n > 0;
        if (!parked) await new Promise((res) => setTimeout(res, 25));
      }
      expect(parked, "premise: the loader waits on the rotation lock").toBe(true);
      expect(idsOf(await assignmentsOf(r)), "premise: the row is still there, undone and unaired").toContain(id);
      expect(await airingCount(r)).toBe(0);
      await airBreak(r, plan, S!.seq, row.kind);
      release();
      const done = await reading;
      expect(done.w.fellBack, "a KNOWN read").toBeUndefined();
    } finally {
      release();
      await holding;
      await holder.end({ timeout: 5 });
    }
    expect(idsOf(await assignmentsOf(r)), "KEPT: it aired before the delete ran").toContain(id);
    expect(await airingCount(r)).toBe(1);
    ran.push("race:football");
  }, T);

  it("the rows owned are the rows covered (anti-vacuity): every sport x host ran, and the aired pair ran", () => {
    expect(ROWS.length, "rows owned").toBeGreaterThan(0);
    expect(new Set(ROWS.map((x) => x.sport)).size, "one row per sport").toBe(ROWS.length);
    // every set sport the registry owns is a row here
    for (const s of SET_SPORTS) expect(ROWS.map((x) => x.sport), `${s.key} is owned`).toContain(s.key);
    for (const x of ROWS) for (const { host } of HOST_DOORS) expect(ran, `${x.sport}:${host}`).toContain(`${x.sport}:${host}`);
    expect(ran).toContain("aired:football");
    expect(ran).toContain("race:football");
    expect(ran.length, "rows x hosts, plus the pair and the race").toBe(ROWS.length * HOST_DOORS.length + 2);
  });
});
