// Sponsor airtime, Task 3 (plan 2026-11-30-sponsor-airtime-web.md; spec §14, §6.2.3, §6.5): the delta's columns, its
// per-kind facts check, the tombstone trigger's null-path guard (P2, D6), the live-window function (P6) and the seal it
// must leave intact. Its view's rule table lives beside this in airtime-credited-view.test.ts.
//
// Expected values are the plan's and spec's literals (§14's column list, P2's per-kind rule, D6's null→path move) or a
// declared constant (CAPTURE_SPONSOR_PROOF_ON_AIR_MAX_MS, AIRING_HOLD_MS), never read back from the migration. The delta is
// found by SUFFIX (`__sponsor_airtime_proof.sql`), never its number, which moves at dispatch.
//
// Sport-agnostic: no sport sweep. Airings, frames and the live window carry no sport.
//
// Real Postgres required for everything past the file checks (skipped without DATABASE_URL like every DB suite under
// src/server). Rows are written on the privileged `sql` client (the relay heartbeat and the frame upload write there);
// the window is read through `withTenant`, which drops to app_user.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, withTenant, type Tx } from "@/lib/db";
import { CAPTURE_SPONSOR_PROOF_ON_AIR_MAX_MS } from "@/server/api-v1/capture-schemas";
import { AIRING_HOLD_MS } from "@/server/sponsors/airings";
import { STREAM_DELTA_FILES } from "@/server/relay/__tests__/_stream-migration";
import { streamRig, type StreamRig } from "@/server/relay/__tests__/_session-rig";

const HAS_DB = !!process.env.DATABASE_URL;

const DELTAS_DIR = resolve(__dirname, "../../../../../../db/migration/deltas");
const DELTA = /^V\d+__sponsor_airtime_proof\.sql$/;
const MATCHES = readdirSync(DELTAS_DIR).filter((f) => DELTA.test(f));
/** The repo's self-naming header shape (migration-header-truth.test.ts `selfNamed`): `-- V566 — description`. */
const SELF_NAMED = /^--\s*V(\d+)\s*[—–-]\s/;
const fileVersion = (name: string): string => /^V(\d+)__/.exec(name)![1]!;

const uniq = () => randomUUID().slice(0, 8);
const refusedBy = (constraint: string) => ({ code: "23514", constraint_name: constraint });

afterAll(async () => {
  if (!HAS_DB) return;
  await sql.end();
});

describe("the sponsor airtime delta is found by suffix, names itself truthfully, and stays out of the fold", () => {
  it("finds exactly one sponsor_airtime_proof delta, and its line 1 names its own version", () => {
    expect(MATCHES, "exactly one delta by suffix").toHaveLength(1);
    const name = MATCHES[0]!;
    const first = readFileSync(resolve(DELTAS_DIR, name), "utf8").split("\n").find((l) => l.trim() !== "");
    const claimed = first ? SELF_NAMED.exec(first.trim())?.[1] ?? null : null;
    expect(claimed, `line 1 of ${name}: ${JSON.stringify(first)}`).not.toBeNull();
    expect(claimed).toBe(fileVersion(name));
  });

  it("the fold does not read it (m5, R2-6): STREAM_DELTA_FILES, the fold itself, holds V410 and not this delta", () => {
    expect(MATCHES, "the delta exists").toHaveLength(1);
    // The positive twin first: a fold that read nothing would hold no file at all, and "does not contain" would pass.
    expect(STREAM_DELTA_FILES.some((f) => /^V\d+__stream_sessions\.sql$/.test(f)), "the fold reads V410").toBe(true);
    expect(STREAM_DELTA_FILES).not.toContain(MATCHES[0]!);
  });
});

// ---- rig ----------------------------------------------------------------------------------------------------------
type PhoneFacts = { capturedAt: Date; inVideoAtCapture: boolean; onAirMs: number; inVideoMs: number };
type FrameRow = { session: string; moment?: string; org: string; kind?: string; path: string | null; facts?: PhoneFacts | null };

/** A frame row as the writer would put it. `kind` omitted = the column's default (an existing writer's insert). */
function insertFrame(exec: Tx | typeof sql, r: FrameRow) {
  const moment = r.moment ?? `m-${uniq()}`;
  const f = r.facts ?? null;
  if (r.kind === undefined && f === null) {
    return exec`insert into sponsor_airing_frames (session_id, moment_id, org_id, path) values (${r.session}, ${moment}, ${r.org}, ${r.path})`;
  }
  return exec`
    insert into sponsor_airing_frames (session_id, moment_id, org_id, path, kind, captured_at, in_video_at_capture, on_air_ms, in_video_ms)
    values (${r.session}, ${moment}, ${r.org}, ${r.path}, ${r.kind ?? "compositor"}, ${f?.capturedAt ?? null},
            ${f?.inVideoAtCapture ?? null}, ${f?.onAirMs ?? null}, ${f?.inVideoMs ?? null})`;
}

const facts = (onAirMs: number, inVideoMs: number): PhoneFacts => ({ capturedAt: new Date("2026-06-01T12:00:08Z"), inVideoAtCapture: true, onAirMs, inVideoMs });
const framePath = (org: string) => `${org}/${uniq()}/${uniq()}.jpg`;

async function sessionWith(rig: StreamRig, fixtureId: string, state: string, liveAt: Date | null, endedAt: Date | null): Promise<string> {
  const id = await rig.session(fixtureId, state);
  await sql`update fixture_stream_sessions set live_at = ${liveAt}, ended_at = ${endedAt} where id = ${id}`;
  return id;
}

describe.skipIf(!HAS_DB)("the sponsor airtime delta — columns, checks, the tombstone guard", () => {
  let a: StreamRig;
  let ended: string;

  beforeAll(async () => {
    a = await streamRig({ fixtures: 2 });
    ended = await sessionWith(a, a.fixtureIds[0]!, "completed", new Date("2026-06-01T12:00:00Z"), new Date("2026-06-01T13:00:00Z"));
  });

  it("the new columns are §14's, and an existing writer's rows read writer compositor and kind compositor, nothing else written (count reported)", async () => {
    // [table, column] → [data_type, is_nullable, column_default], from §14 and P2 (path nullable, for phone rows only).
    const declared: [string, string, [string, string, string | null]][] = [
      ["sponsor_airings", "writer", ["text", "NO", "'compositor'::text"]],
      ["sponsor_airings", "hold_ms", ["integer", "YES", null]],
      ["sponsor_airing_frames", "kind", ["text", "NO", "'compositor'::text"]],
      ["sponsor_airing_frames", "captured_at", ["timestamp with time zone", "YES", null]],
      ["sponsor_airing_frames", "in_video_at_capture", ["boolean", "YES", null]],
      ["sponsor_airing_frames", "on_air_ms", ["integer", "YES", null]],
      ["sponsor_airing_frames", "in_video_ms", ["integer", "YES", null]],
      ["sponsor_airing_frames", "path", ["text", "YES", null]],
    ];
    const cols = await sql<{ table_name: string; column_name: string; data_type: string; is_nullable: string; column_default: string | null }[]>`
      select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns
       where table_schema = current_schema() and table_name in ('sponsor_airings', 'sponsor_airing_frames')`;
    let checked = 0;
    for (const [table, column, want] of declared) {
      const c = cols.find((x) => x.table_name === table && x.column_name === column);
      expect(c, `${table}.${column} exists`).toBeDefined();
      expect([c!.data_type, c!.is_nullable, c!.column_default], `${table}.${column}`).toEqual(want);
      checked++;
    }
    expect(checked, "columns checked").toBe(8);

    // An existing writer names none of the new columns (V492's insert, the compositor's heartbeat and frame upload).
    const moment = `m-${uniq()}`;
    const path = framePath(a.orgId);
    const [airing] = await sql<{ writer: string; hold_ms: number | null; ended_at: Date | null }[]>`
      insert into sponsor_airings (org_id, sponsor_name, fixture_id, session_id, moment_id, source, break_kind, style, started_at)
      values (${a.orgId}, 'Acme', ${a.fixtureIds[0]!}, ${ended}, ${moment}, 'rotation', 'over_end', 'lower_third', ${new Date("2026-06-01T12:00:05Z")})
      returning writer, hold_ms, ended_at`;
    expect(airing).toEqual({ writer: "compositor", hold_ms: null, ended_at: null });
    await insertFrame(sql, { session: ended, moment, org: a.orgId, path });
    const [frame] = await sql<Record<string, unknown>[]>`
      select kind, path, captured_at, in_video_at_capture, on_air_ms, in_video_ms from sponsor_airing_frames
       where session_id = ${ended} and moment_id = ${moment}`;
    expect(frame).toEqual({ kind: "compositor", path, captured_at: null, in_video_at_capture: null, on_air_ms: null, in_video_ms: null });
  });

  it("writer is compositor | phone and hold_ms is positive: each refusal names its constraint beside its admitted twin (count reported)", async () => {
    const insert = (writer: string, holdMs: number | null) => sql`
      insert into sponsor_airings (org_id, sponsor_name, fixture_id, session_id, moment_id, source, break_kind, style, started_at, writer, hold_ms)
      values (${a.orgId}, 'Acme', ${a.fixtureIds[0]!}, ${ended}, ${`m-${uniq()}`}, 'rotation', 'over_end', 'lower_third',
              ${new Date("2026-06-01T12:00:05Z")}, ${writer}, ${holdMs})`;
    const rows: { name: string; run: () => Promise<unknown>; refused: string | null }[] = [
      { name: "writer phone", run: () => insert("phone", AIRING_HOLD_MS.lower_third), refused: null },
      { name: "writer compositor", run: () => insert("compositor", AIRING_HOLD_MS.banner), refused: null },
      { name: "writer page", run: () => insert("page", AIRING_HOLD_MS.lower_third), refused: "sponsor_airings_writer_check" },
      { name: "hold_ms 1 (the smallest positive)", run: () => insert("phone", 1), refused: null },
      { name: "hold_ms 0", run: () => insert("phone", 0), refused: "sponsor_airings_hold_ms_check" },
      { name: "hold_ms null (a row written before the delta)", run: () => insert("compositor", null), refused: null },
    ];
    let checked = 0;
    for (const r of rows) {
      if (r.refused) await expect(r.run(), r.name).rejects.toMatchObject(refusedBy(r.refused));
      else await expect(r.run(), r.name).resolves.toBeDefined();
      checked++;
    }
    expect(checked, "rows checked").toBe(6);
  });

  it("the per-kind facts check (P2, D7): a compositor frame needs a path and no phone facts; a phone frame needs its facts, in bounds, and may have no path (count reported)", async () => {
    const MAX = CAPTURE_SPONSOR_PROOF_ON_AIR_MAX_MS;
    const org = a.orgId;
    const KIND_FACTS = "sponsor_airing_frames_kind_facts_check";
    const rows: { name: string; row: FrameRow; refused: string | null }[] = [
      { name: "compositor with a path", row: { session: ended, org, kind: "compositor", path: framePath(org) }, refused: null },
      { name: "compositor with no path", row: { session: ended, org, kind: "compositor", path: null }, refused: KIND_FACTS },
      { name: "compositor carrying phone facts", row: { session: ended, org, kind: "compositor", path: framePath(org), facts: facts(8_000, 5_000) }, refused: KIND_FACTS },
      { name: "phone with a path", row: { session: ended, org, kind: "phone", path: framePath(org), facts: facts(8_000, 5_000) }, refused: null },
      { name: "phone with no path (a failed capture, image null)", row: { session: ended, org, kind: "phone", path: null, facts: facts(8_000, 5_000) }, refused: null },
      { name: "phone with no facts", row: { session: ended, org, kind: "phone", path: framePath(org) }, refused: KIND_FACTS },
      { name: "phone, in_video_ms over on_air_ms", row: { session: ended, org, kind: "phone", path: null, facts: facts(5_000, 5_001) }, refused: KIND_FACTS },
      { name: "phone, in_video_ms equal to on_air_ms", row: { session: ended, org, kind: "phone", path: null, facts: facts(5_000, 5_000) }, refused: null },
      { name: "phone, in_video_ms 0 (not in the video)", row: { session: ended, org, kind: "phone", path: null, facts: facts(5_000, 0) }, refused: null },
      { name: "phone, on_air_ms at its cap", row: { session: ended, org, kind: "phone", path: null, facts: facts(MAX, MAX) }, refused: null },
      { name: "phone, on_air_ms past its cap", row: { session: ended, org, kind: "phone", path: null, facts: facts(MAX + 1, 0) }, refused: KIND_FACTS },
      { name: "phone, negative on_air_ms", row: { session: ended, org, kind: "phone", path: null, facts: facts(-1, 0) }, refused: KIND_FACTS },
      { name: "kind page", row: { session: ended, org, kind: "page", path: framePath(org) }, refused: "sponsor_airing_frames_kind_check" },
    ];
    let checked = 0;
    for (const r of rows) {
      if (r.refused) await expect(insertFrame(sql, r.row), r.name).rejects.toMatchObject(refusedBy(r.refused));
      else await expect(insertFrame(sql, r.row), r.name).resolves.toBeDefined();
      checked++;
    }
    expect(checked, "rows checked").toBe(13);
  });

  /** Tombstones written in THIS transaction: the table's `deleted_at` is the writer's `now()`, one instant per transaction,
   *  so a concurrent suite's tombstones never count here. */
  const tombstonedNow = (tx: Tx) => tx<{ path: string }[]>`select path from sponsor_frame_tombstones where deleted_at = now() order by path`;

  it("a null-path phone row deletes and tombstones nothing; a pathed row's delete (either kind) still tombstones its path", async () => {
    const nullPath = await sql.begin(async (tx) => {
      const moment = `m-${uniq()}`;
      await insertFrame(tx, { session: ended, moment, org: a.orgId, kind: "phone", path: null, facts: facts(8_000, 0) });
      const gone = await tx`delete from sponsor_airing_frames where session_id = ${ended} and moment_id = ${moment} returning moment_id`;
      return { deleted: gone.length, tombstones: await tombstonedNow(tx) };
    });
    expect(nullPath).toEqual({ deleted: 1, tombstones: [] });

    const phonePath = framePath(a.orgId);
    const compositorPath = framePath(a.orgId);
    const pathed = await sql.begin(async (tx) => {
      const m1 = `m-${uniq()}`;
      const m2 = `m-${uniq()}`;
      await insertFrame(tx, { session: ended, moment: m1, org: a.orgId, kind: "phone", path: phonePath, facts: facts(8_000, 5_000) });
      await insertFrame(tx, { session: ended, moment: m2, org: a.orgId, kind: "compositor", path: compositorPath });
      const gone = await tx`delete from sponsor_airing_frames where session_id = ${ended} and moment_id in (${m1}, ${m2}) returning moment_id`;
      return { deleted: gone.length, tombstones: (await tombstonedNow(tx)).map((t) => t.path) };
    });
    expect(pathed).toEqual({ deleted: 2, tombstones: [phonePath, compositorPath].sort() });
  });

  it("a null→path move (D6: the row claimed first, its path set once stored) tombstones nothing; a path→path move still tombstones the old path", async () => {
    const moment = `m-${uniq()}`;
    const first = framePath(a.orgId);
    const second = framePath(a.orgId);
    const claimed = await sql.begin(async (tx) => {
      await insertFrame(tx, { session: ended, moment, org: a.orgId, kind: "phone", path: null, facts: facts(8_000, 5_000) });
      const set = await tx`update sponsor_airing_frames set path = ${first} where session_id = ${ended} and moment_id = ${moment} and path is null returning path`;
      return { set: set.length, tombstones: await tombstonedNow(tx) };
    });
    expect(claimed).toEqual({ set: 1, tombstones: [] });

    const moved = await sql.begin(async (tx) => {
      const set = await tx`update sponsor_airing_frames set path = ${second} where session_id = ${ended} and moment_id = ${moment} returning path`;
      return { set: set.length, tombstones: (await tombstonedNow(tx)).map((t) => t.path) };
    });
    expect(moved).toEqual({ set: 1, tombstones: [first] });
  });
});

describe.skipIf(!HAS_DB)("sponsor_live_window — the seal's one sanctioned reader", () => {
  it("is plpgsql, stable, security definer with search_path pinned, returns tstzrange, with no PUBLIC execute and app_user may execute", async () => {
    const fns = await sql<{ prosecdef: boolean; provolatile: string; lanname: string; rettype: string; proconfig: string[] | null; grantees: string[] | null }[]>`
      select p.prosecdef, p.provolatile::text as provolatile, l.lanname, p.prorettype::regtype::text as rettype, p.proconfig,
             (select array_agg(case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee)::text end order by 1)
                from aclexplode(p.proacl) x where x.privilege_type = 'EXECUTE') as grantees
        from pg_proc p join pg_language l on l.oid = p.prolang
       where p.proname = 'sponsor_live_window' and p.pronamespace = current_schema()::regnamespace`;
    expect(fns, "exactly one sponsor_live_window").toHaveLength(1);
    const fn = fns[0]!;
    const [schema] = await sql<{ s: string }[]>`select current_schema() as s`;
    expect({ definer: fn.prosecdef, volatility: fn.provolatile, language: fn.lanname, returns: fn.rettype, config: fn.proconfig })
      .toEqual({ definer: true, volatility: "s", language: "plpgsql", returns: "tstzrange", config: [`search_path=${schema!.s}, pg_temp`] });
    // A NULL ACL means "PUBLIC may execute" (the default), so the ACL must exist and name no PUBLIC entry.
    expect(fn.grantees, "an explicit ACL").not.toBeNull();
    expect(fn.grantees, "no PUBLIC execute").not.toContain("PUBLIC");
    expect(fn.grantees, "app_user may execute").toContain("app_user");
    const [priv] = await sql<{ yes: boolean }[]>`
      select has_function_privilege('app_user', 'sponsor_live_window(uuid)'::regprocedure, 'execute') as yes`;
    expect(priv!.yes).toBe(true);
  });

  it("app_user still has no privilege on fixture_stream_sessions (the seal holds; count reported)", async () => {
    let checked = 0;
    for (const privilege of ["select", "insert", "update", "delete"]) {
      const [r] = await sql<{ has: boolean }[]>`select has_table_privilege('app_user', 'fixture_stream_sessions', ${privilege}) as has`;
      expect(r!.has, privilege).toBe(false);
      checked++;
    }
    expect(checked, "privileges checked").toBe(4);
  });

  type WindowRead = { none: boolean; empty: boolean | null; lo: string | null; hi: string | null; hiInf: boolean | null };
  const readWindow = async (tx: Tx, sessionId: string): Promise<WindowRead> => {
    const [r] = await tx<{ none: boolean; empty: boolean | null; lo: Date | null; hi: Date | null; hi_inf: boolean | null }[]>`
      select w is null as none, isempty(w) as empty, lower(w) as lo, upper(w) as hi, upper_inf(w) as hi_inf
        from (select sponsor_live_window(${sessionId}::uuid) as w) x`;
    return { none: r!.none, empty: r!.empty, lo: r!.lo?.toISOString() ?? null, hi: r!.hi?.toISOString() ?? null, hiInf: r!.hi_inf };
  };
  /** app_user with NO tenant set: the role a read would have if a caller forgot `withTenant`'s org. */
  const readWithoutTenant = (sessionId: string) => sql.begin(async (tx) => {
    await tx`set local role app_user`;
    return readWindow(tx, sessionId);
  });
  const NONE: WindowRead = { none: true, empty: null, lo: null, hi: null, hiInf: null };

  it("the window: live → [live_at, ∞); ended → [live_at, ended_at); never live, another org, no tenant, no such session → null; ended before live_at → empty (count reported)", async () => {
    const a = await streamRig({ fixtures: 2 });
    const b = await streamRig({ fixtures: 1 });
    const L = new Date("2026-06-01T12:00:00Z");
    const E = new Date("2026-06-01T13:00:00Z");
    const live = await sessionWith(a, a.fixtureIds[0]!, "live", L, null);
    const endedS = await sessionWith(a, a.fixtureIds[1]!, "completed", L, E);
    const neverLive = await sessionWith(a, a.fixtureIds[1]!, "failed", null, null);
    const inverted = await sessionWith(a, a.fixtureIds[1]!, "completed", L, new Date(L.getTime() - 1_000));
    const foreign = await sessionWith(b, b.fixtureIds[0]!, "live", L, null);

    const rows: { name: string; read: () => Promise<WindowRead>; want: WindowRead }[] = [
      { name: "live", read: () => withTenant(a.orgId, (tx) => readWindow(tx, live)), want: { none: false, empty: false, lo: L.toISOString(), hi: null, hiInf: true } },
      { name: "ended", read: () => withTenant(a.orgId, (tx) => readWindow(tx, endedS)), want: { none: false, empty: false, lo: L.toISOString(), hi: E.toISOString(), hiInf: false } },
      { name: "never live", read: () => withTenant(a.orgId, (tx) => readWindow(tx, neverLive)), want: NONE },
      // The same session read by its own org first: the null below is the org check, not a missing session.
      { name: "another org's session, read by its own org", read: () => withTenant(b.orgId, (tx) => readWindow(tx, foreign)), want: { none: false, empty: false, lo: L.toISOString(), hi: null, hiInf: true } },
      { name: "another org's session", read: () => withTenant(a.orgId, (tx) => readWindow(tx, foreign)), want: NONE },
      { name: "no tenant (the live session above)", read: () => readWithoutTenant(live), want: NONE },
      { name: "no such session", read: () => withTenant(a.orgId, (tx) => readWindow(tx, randomUUID())), want: NONE },
      { name: "ended before live_at", read: () => withTenant(a.orgId, (tx) => readWindow(tx, inverted)), want: { none: false, empty: true, lo: null, hi: null, hiInf: false } },
    ];
    let checked = 0;
    for (const r of rows) {
      expect(await r.read(), r.name).toEqual(r.want);
      checked++;
    }
    expect(checked, "rows checked").toBe(8);
  });
});
