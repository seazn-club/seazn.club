/**
 * `cron_gate()` (db/migration/deltas/V<n>__stream_cron_gate.sql): the database half of the cron Worker's work gate. The Worker
 * (apps/cron-worker) asks it ONE question a pass and runs a FAST job only when its key is true; the Worker's own tests are in
 * apps/cron-worker/test (they pin the keys, the shape of the SQL and the Worker's reading of the answer).
 *
 * Two layers, one file:
 *  1. STATIC (no database): the migration's text is held to the app's own declarations (state lists, output-input roles, playable
 *     statuses) and each arm to the app statement it mirrors, which must still be in the app.
 *  2. DATABASE (DATABASE_URL, a SUPERUSER): every case runs in a transaction that is ALWAYS rolled back, against the function
 *     installed from the migration FILE into a SANDBOX schema holding empty copies of the 11 tables it reads (same columns, defaults,
 *     CHECKs, row security; no foreign keys, no triggers). The sandbox is what makes the file safe on a database that other suites are
 *     using at the same moment: emptying the real tables inside a transaction would hold a row lock on every row of them, and
 *     leftovers of other files would be rows the function counts. Each arm gets a row that ALONE opens its job's key and a twin that
 *     must not; the sweeps run the real column universes, read out of the schema's own CHECK constraints and the app's own
 *     declarations. One test (the last) checks the real schema's function against the sandbox's, so what Flyway applied is the file.
 *
 * Another sport: N/A (no sport rules; the one sport-shaped input, the online-boards sweep, runs over the whole sport registry).
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectionOptions } from "@/lib/db";
import {
  ACTIVE_STATES, MIGRATION_FILE, OUTPUT_INPUT_ROLE, PLAYABLE_FIXTURE_STATUSES, RECORDING_LITERAL, RECORDING_SPREADS_TERMINAL, RECORDING_STATES,
  SWEEP_JOBS, TERMINAL_STATES, YOUTUBE_OPEN_STATES, app,
} from "./_cron-gate-declarations";

const HAS_DB = !!process.env.DATABASE_URL;
const SCHEMA = process.env.DB_SCHEMA ?? "seazn_club";
/** Where the function is installed for the cases: a schema of empty copies, private to the transaction that makes it. */
const SANDBOX = "cron_gate_sandbox";
/** The keys of the function's answer: the Worker's GATE_KEYS (apps/cron-worker/src/gate.ts). That package's test pins the SQL's keys to
 *  its own; this file pins the LIVE answer to the same four, so the two cannot drift apart without one of them failing. */
const GATE_KEYS = ["stream-tick", "external-play", "external-play-premint", "email-outbox"] as const;
type GateKey = (typeof GATE_KEYS)[number];

const MIGRATION = readFileSync(MIGRATION_FILE, "utf8");
/** The migration with its comments stripped: what is left is the code (and the one `comment on` literal). */
const CODE = MIGRATION.replace(/^\s*--.*$/gm, "").replace(/comment on function[\s\S]*?;\s*$/m, "");
/** The code on one line, so a multi-line predicate matches on one pattern. */
const FLAT = CODE.replace(/\s+/g, " ");
const sqlList = (re: RegExp): string[] => {
  const m = re.exec(FLAT);
  expect(m, `${re} is in the migration`).not.toBeNull();
  return [...m![1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!);
};
/** The function's own body: everything before the grants (`revoke ... from public` is not a table read). */
const BODY = CODE.slice(0, CODE.indexOf("revoke all on function"));
/** Every table the function reads: the target of each from/join, qualified or not. An UNQUALIFIED name still counts, so the sandbox
 *  holds a table for it and the look-alike-schema case below, not a missing relation, is what reds it. */
const TABLES = [...new Set([...BODY.matchAll(/\b(?:from|join)\s+(?:\$\{flyway:defaultSchema\}\.)?([a-z_]+)\b/g)].map((m) => m[1]!))].filter((t) => t !== "pg_catalog").sort();

// ─── 1. STATIC ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe("cron_gate migration: the text against the app's declarations", () => {
  it("anti-vacuity: the app's declarations were read, and the function reads the 11 tables the Worker's four jobs need", () => {
    expect(ACTIVE_STATES.length).toBe(5);
    expect(TERMINAL_STATES.length).toBe(2);
    expect(YOUTUBE_OPEN_STATES.length).toBe(5);
    expect(RECORDING_STATES.length).toBe(4);
    expect(PLAYABLE_FIXTURE_STATUSES.length).toBe(2);
    expect(Object.keys(OUTPUT_INPUT_ROLE).sort()).toEqual(["composed", "passthrough"]);
    expect(TABLES).toEqual([
      "divisions", "email_outbox", "fixture_external_play", "fixture_stream_inputs", "fixture_stream_sessions", "fixture_video_meetings",
      "fixture_video_participants", "fixture_video_replays", "fixtures", "video_rooms_to_end", "youtube_broadcasts",
    ]);
  });

  it("the state lists in the SQL are the app's declarations, in the app's order", () => {
    expect(sqlList(/fixture_stream_sessions s where s\.state in \(([^)]*)\)/)).toEqual(ACTIVE_STATES);
    expect(sqlList(/b\.state in \(([^)]*)\)/)).toEqual(YOUTUBE_OPEN_STATES);
    expect(RECORDING_SPREADS_TERMINAL, "RECORDING_STATES still spreads TERMINAL_STATES").toBe(true);
    expect(sqlList(/s\.destination_kind = 'seazn' and s\.state in \(([^)]*)\)/)).toEqual(RECORDING_STATES);
    expect(RECORDING_LITERAL).toEqual(["live", "ending"]);
    expect(sqlList(/f\.status in \(([^)]*)\)/)).toEqual(PLAYABLE_FIXTURE_STATUSES);
  });

  it("a session's mode names its OUTPUT input's role in the SQL exactly as video/output-input.ts does", () => {
    const pairs = [...FLAT.matchAll(/s\.mode = '(\w+)' and i\.role = '(\w+)'/g)].map((m) => [m[1], m[2]]);
    expect(pairs.length).toBe(2);
    expect(Object.fromEntries(pairs)).toEqual(OUTPUT_INPUT_ROLE);
  });

  // The rule each arm mirrors is still stated in the app: a marker per arm, so a rewritten candidate query moves this test.
  const MARKERS: Record<string, [string, RegExp[]]> = {
    "sessions-active": ["usecases/stream-sessions/tick.ts", [/select id from fixture_stream_sessions where state in \$\{sql\(\[\.\.\.ACTIVE_STATES\]\)\}/]],
    "youtube-open-due": ["youtube/end-step.ts", [/b\.state in \$\{sql\(\[\.\.\.OPEN_STATES\]\)\} and \(b\.next_attempt_at is null or b\.next_attempt_at <= \$\{now\}\)/]],
    "seazn-lock": ["usecases/seazn-recordings.ts", [/s\.destination_kind = 'seazn' and \$\{outputInputMatch\(exec\)\} and i\.ingest_input_id is not null and i\.recordings_locked_at is null/]],
    "seazn-discovery": ["usecases/seazn-replays.ts", [/i\.ingest_input_id is not null and i\.replays_discovered_at is null and s\.state in \$\{exec\(\[\.\.\.TERMINAL_STATES\]\)\}/]],
    "replays-due": [
      "usecases/seazn-replays.ts",
      [/where next_attempt_at <= \$\{a\.now\} and \(state not in \('playable','deleted'\) or \(state = 'playable' and cf_deleted_at is null\) or \(state = 'deleted' and bunny_cleaned_at is null\)\)/],
    ],
    // the external-play sweep, one arm per candidate rule (the job -> arm table below is held exhaustive over SWEEP_JOBS)
    "bridge-unplayable": ["usecases/external-play/sweep/no-show.ts", [/from fixture_external_play ep join fixtures f on f\.id = ep\.fixture_id where ep\.status <> 'finished' and f\.status not in/]],
    "bridge-reconcile": ["usecases/external-play/sweep/reconcile.ts", [/where ep\.challenge_id is not null and \(ep\.status in \('ready', 'live'\) or \(ep\.status = 'needs_organiser'/]],
    "no-show-candidates": [
      "usecases/external-play/sweep/no-show.ts",
      [/where f\.status in \$\{sql\(PLAYABLE_STATUSES as string\[\]\)\} and \(ep\.fixture_id is null or \(ep\.status = 'pending' and ep\.challenge_id is null\)\)/],
    ],
    "mint-retry-candidates": [
      "usecases/external-play/sweep/mint-retry.ts",
      [/where f\.status in \$\{sql\(PLAYABLE_STATUSES as string\[\]\)\} and \(ep\.fixture_id is null or \(ep\.status = 'pending' and ep\.challenge_id is null and ep\.create_sent_at is null\)\)/],
    ],
    "bridge-strays": ["usecases/external-play/sweep/close-strays.ts", [/ep\.status = 'finished' and ep\.challenge_id is null and ep\.create_sent_at is not null and ep\.strays_closed_at is null/]],
    "teardown-open": ["usecases/external-play/sweep/teardown.ts", [/where m\.ended_at is null \$\{orgScope\(pass\)\} order by m\.created_at/]],
    "meetings-open": ["usecases/external-play/sweep/camera-evidence.ts", [/where m\.ended_at is not null and m\.camera_evidence_at is null/]],
    "arbiter-watches": ["usecases/external-play/sweep/arbiter-revoke.ts", [/where vp\.preset = 'arbiter' and vp\.removed_at is null/]],
    "rooms-to-end": ["usecases/external-play/sweep/teardown.ts", [/from video_rooms_to_end r where true/]],
    "online-boards": ["usecases/external-play/guard.ts", [/d\.sport_key = 'boardgame' and coalesce\(d\.config->>'onlinePlay', 'off'\) = 'lichess'/]],
    // the pre-mint pass's own rule, which the sweep's candidates do NOT share: a completed division is never pre-minted
    "premint-boards": ["usecases/external-play/premint.ts", [/and d\.status <> 'completed' and coalesce\(s\.camera_policy, d\.camera_policy, c\.camera_policy\) <> 'off'/]],
    "outbox-due": [
      "email-outbox/worker.ts",
      [/status = 'queued' and next_attempt_at <= now\(\)/, /status = 'sending' and lease_until < now\(\)/, /\(status = 'queued' or \(status = 'sending' and lease_until < now\(\)\)\) and expires_at <= now\(\)/],
    ],
  };
  // The bridge arm's two halves, as the migration says them: a row not finished (close_unplayable, reconcile, no_show and mint_retry
  // on a pending row), and a finished one that still owes its strays (close_strays).
  const BRIDGE_PENDING = /fixture_external_play ep where ep\.status <> 'finished' or \(/;
  const BRIDGE_STRAYS = /or \(ep\.status = 'finished' and ep\.challenge_id is null and ep\.create_sent_at is not null and ep\.strays_closed_at is null\)/;
  /** The same arm, as the migration says it (one fragment per arm that is not a state list, which the test above pins). */
  const SQL_ARMS: Record<string, RegExp> = {
    "youtube-open-due": /\(b\.next_attempt_at is null or b\.next_attempt_at <= now\(\)\)/,
    "seazn-lock": /\(i\.recordings_locked_at is null or i\.replays_discovered_at is null\)/,
    "seazn-discovery": /i\.ingest_input_id is not null/,
    "replays-due": /r\.next_attempt_at <= now\(\) and \(r\.state not in \('playable', 'deleted'\) or \(r\.state = 'playable' and r\.cf_deleted_at is null\) or \(r\.state = 'deleted' and r\.bunny_cleaned_at is null\)\)/,
    "bridge-unplayable": BRIDGE_PENDING,
    "bridge-reconcile": BRIDGE_PENDING,
    "no-show-candidates": BRIDGE_PENDING,
    "mint-retry-candidates": BRIDGE_PENDING,
    "bridge-strays": BRIDGE_STRAYS,
    "teardown-open": /fixture_video_meetings m where m\.ended_at is null or m\.camera_evidence_at is null/,
    "meetings-open": /m\.ended_at is null or m\.camera_evidence_at is null/,
    "arbiter-watches": /vp\.preset = 'arbiter' and vp\.removed_at is null/,
    "rooms-to-end": /from \$\{flyway:defaultSchema\}\.video_rooms_to_end\)/,
    // ONE scan of the online-play boardgame divisions with a playable fixture feeds both keys: ANY such division is external-play's,
    // and the not-completed ones are the pre-mint's (the premint rule is the only one of the two that asks the division's status)
    "online-boards": /select count\(\*\) > 0, coalesce\(bool_or\(d\.status <> 'completed'\), false\) into online_boards, premint_boards from \$\{flyway:defaultSchema\}\.divisions d where d\.sport_key = 'boardgame' and coalesce\(d\.config->>'onlinePlay', 'off'\) = 'lichess' and exists \(select 1 from \$\{flyway:defaultSchema\}\.fixtures f where f\.division_id = d\.id and f\.status in \(/,
    "premint-boards": /'external-play-premint', premint_boards,/,
    "outbox-due": /\(o\.status = 'queued' and o\.next_attempt_at <= now\(\)\) or \(o\.status = 'queued' and o\.expires_at <= now\(\)\) or \(o\.status = 'sending' and o\.lease_until < now\(\)\)/,
  };
  it("every arm names, in a marker, the app statement it mirrors, that statement is still in the app, and the arm is in the migration", () => {
    let checked = 0;
    for (const [arm, [file, res]] of Object.entries(MARKERS)) {
      for (const re of res) {
        expect(app(file), `${arm}: ${re}`).toMatch(re);
        checked++;
      }
      const sqlArm = SQL_ARMS[arm];
      if (sqlArm) {
        expect(FLAT, `${arm} in the migration`).toMatch(sqlArm);
        checked++;
      }
    }
    expect(checked, "statements checked (19 app statements, 16 migration fragments)").toBeGreaterThanOrEqual(35);
  });

  it("external-play and the pre-mint ask DIFFERENT things of a division's status: the sweep's candidates never name `completed`, the pre-mint's rule does, and so do the two keys", () => {
    // The positive half: the pre-mint rule names it (the marker above), so the negatives below are not vacuous.
    expect(app("usecases/external-play/premint.ts")).toMatch(/d\.status <> 'completed'/);
    // The sweep's three online-board candidate sources: no-show, mint retry (retryCandidates), and the guard's onlinePlayBoardWhere.
    for (const file of ["usecases/external-play/sweep/no-show.ts", "usecases/external-play/sweep/mint-retry.ts", "usecases/external-play/guard.ts"]) {
      expect(app(file), `${file} asks no completed-division question`).not.toMatch(/completed/);
    }
    // The migration: ONE use of the clause, as the pre-mint's aggregate; the external-play half is `count(*) > 0`.
    expect([...FLAT.matchAll(/d\.status <> 'completed'/g)].length, "the clause appears once, in premint_boards' aggregate").toBe(1);
    expect(FLAT).toMatch(/'external-play-premint', premint_boards,/);
    expect(FLAT).toMatch(/or online_boards, 'external-play-premint'/);
  });

  // I3 (review): every job of the external-play sweep has an arm in the gate that covers its candidates, so a job added to the sweep
  // without one reds HERE instead of stranding its work behind a closed gate. SWEEP_JOBS is the app's own list (read out of pass.ts); the
  // table is held equal to it in BOTH directions, so a new job with no row and a row for a removed job both red. Several jobs share an
  // arm (the bridge row's `<> 'finished'` serves four). `external-play`'s other work (the webhook and presence retention purges) is no
  // SWEEP_JOBS member: the hourly floor (the Worker's first slot of the hour) is what bounds it, as for the outbox's housekeeping.
  const SWEEP_ARMS: Record<string, readonly string[]> = {
    arbiter_revocation: ["arbiter-watches"],
    close_unplayable: ["bridge-unplayable"],
    no_show: ["no-show-candidates", "online-boards"],
    mint_retry: ["mint-retry-candidates", "online-boards"],
    teardown: ["teardown-open", "rooms-to-end"],
    reconcile: ["bridge-reconcile"],
    camera_evidence: ["meetings-open"],
    arbiter_revoke: ["arbiter-watches"],
    close_strays: ["bridge-strays"],
  };
  it("every job of the external-play sweep (SWEEP_JOBS) is covered by at least one arm whose app statement and SQL are both still there; the table is exhaustive and has no extra row", () => {
    expect(SWEEP_JOBS.length, "anti-vacuity: the app's sweep declares jobs (9 at the time of writing)").toBeGreaterThan(0);
    expect(Object.keys(SWEEP_ARMS).sort(), "one row per job, no more, no fewer").toEqual([...SWEEP_JOBS].sort());
    let arms = 0;
    for (const job of SWEEP_JOBS) {
      expect(SWEEP_ARMS[job].length, `${job} has an arm`).toBeGreaterThan(0);
      for (const arm of SWEEP_ARMS[job]) {
        expect(MARKERS[arm], `${job} -> ${arm}: the arm has an app marker`).toBeDefined();
        expect(SQL_ARMS[arm], `${job} -> ${arm}: the arm has its SQL`).toBeDefined();
        expect(FLAT, `${job} -> ${arm}: in the migration`).toMatch(SQL_ARMS[arm]!);
        arms++;
      }
    }
    expect(arms, `job -> arm pairs checked (${SWEEP_JOBS.length} jobs)`).toBeGreaterThanOrEqual(SWEEP_JOBS.length);
    // Every arm the table names is an arm of the sweep and no marker the sweep owns is orphaned: the arms used are exactly these.
    expect([...new Set(SWEEP_JOBS.flatMap((j) => SWEEP_ARMS[j]))].sort()).toEqual(
      ["arbiter-watches", "bridge-reconcile", "bridge-strays", "bridge-unplayable", "meetings-open", "mint-retry-candidates", "no-show-candidates", "online-boards", "rooms-to-end", "teardown-open"],
    );
  });
});

// ─── 2. DATABASE ────────────────────────────────────────────────────────────────────────────────────────────────────────────

type Tx = postgres.TransactionSql;
type Gate = Record<GateKey, boolean>;
const sql = HAS_DB ? postgres(process.env.DATABASE_URL!, { max: 1, ssl: connectionOptions(process.env.DATABASE_URL!).ssl, onnotice: () => {} }) : (undefined as never);

const uid = (): string => randomUUID();
const H = 3_600_000;
const PAST = new Date(Date.now() - H);
const FUTURE = new Date(Date.now() + H);
/** A timestamp as a case states it: absent, in the past, in the future, or EXACTLY the transaction's now() (the boundary). */
type When = Date | null | "now";
const at = (tx: Tx, w: When) => (w === "now" ? tx`now()` : w);
const WHENS: When[] = [null, PAST, FUTURE, "now"];

const ROLLBACK = new Error("rollback: the probes leave nothing behind");
const CASE_DONE = new Error("case done");

/** The function, from the FILE, installed in the transaction: what the tests judge is this text, not what a migrate once applied. */
const installFunction = (tx: Tx) => tx.unsafe(MIGRATION.replaceAll("${flyway:defaultSchema}", SANDBOX));

/**
 * A rolled-back transaction on an EMPTY gate: a sandbox schema of empty copies of the 11 tables (columns, defaults, CHECKs and indexes
 * of the real ones; no foreign keys, no triggers; the real tables' row security, enabled and forced where they are), the function
 * installed in it from the file, and the search path pointed at it so a seed names its table bare. Nothing outside the transaction is
 * touched, locked or read: another suite may be writing the real tables at this moment.
 */
async function onEmptyDb(fn: (tx: Tx) => Promise<void>): Promise<void> {
  try {
    await sql.begin("isolation level repeatable read", async (tx) => {
      await tx.unsafe(`create schema "${SANDBOX}"`);
      for (const t of TABLES) {
        await tx.unsafe(`create table "${SANDBOX}"."${t}" (like "${SCHEMA}"."${t}" including all)`);
        const [rls] = await tx.unsafe(`select relrowsecurity as enabled, relforcerowsecurity as forced from pg_class where oid = '"${SCHEMA}"."${t}"'::regclass`);
        if (rls!.enabled) await tx.unsafe(`alter table "${SANDBOX}"."${t}" enable row level security`);
        if (rls!.forced) await tx.unsafe(`alter table "${SANDBOX}"."${t}" force row level security`);
      }
      await tx.unsafe(`set local search_path = "${SANDBOX}"`);
      await installFunction(tx);
      await fn(tx);
      throw ROLLBACK;
    });
  } catch (e) {
    if (e !== ROLLBACK) throw e;
  }
}

/** Run `fn` in a savepoint that is always rolled back, so the next case starts from the same empty database. */
async function inCase<T>(tx: Tx, fn: (sp: Tx) => Promise<T>): Promise<T> {
  let out: { v: T } | undefined;
  try {
    await tx.savepoint(async (sp) => {
      out = { v: await fn(sp as Tx) };
      throw CASE_DONE;
    });
  } catch (e) {
    if (e !== CASE_DONE) throw e;
  }
  if (!out) throw new Error("a case ended without an answer");
  return out.v;
}

const COUNT_ALL = `select (${TABLES.map((t) => `(select count(*) from "${SANDBOX}"."${t}")`).join(" + ")})::int as n`;
const rowsIn = async (tx: Tx): Promise<number> => Number((await tx.unsafe(COUNT_ALL))[0]!.n);
async function callGate(tx: Tx): Promise<Gate> {
  const [r] = await tx.unsafe(`select "${SANDBOX}".cron_gate() as g`);
  const g = r!.g as Record<string, unknown>;
  expect(Object.keys(g).sort(), "the answer carries exactly the Worker's keys").toEqual([...GATE_KEYS].sort());
  for (const k of GATE_KEYS) expect(typeof g[k], `${k} is a boolean`).toBe("boolean");
  return g as Gate;
}
const opened = (g: Gate): GateKey[] => GATE_KEYS.filter((k) => g[k]).sort();

/** The values a CHECK (col = ANY (ARRAY[...])) admits: the schema's own declaration of a column's universe (read from the REAL table). */
async function universe(tx: Tx, table: string, col: string): Promise<string[]> {
  const rows = await tx.unsafe(`select pg_get_constraintdef(oid) as def from pg_constraint where contype = 'c' and conrelid = '"${SCHEMA}"."${table}"'::regclass`);
  const hits = rows
    .map((r) => new RegExp(`^CHECK \\(\\(${col} = ANY \\(ARRAY\\[(.*)\\]\\)\\)\\)$`).exec(String(r.def)))
    .filter((m): m is RegExpExecArray => m !== null);
  expect(hits.length, `exactly one CHECK lists ${table}.${col}`).toBe(1);
  const vals = [...hits[0]![1]!.matchAll(/'([^']+)'::text/g)].map((m) => m[1]!);
  expect(vals.length, `${table}.${col} universe`).toBeGreaterThan(1);
  return vals;
}

// ─── seeds: one helper per table; each names only what the gate reads ────────────────────────────────────────────────────────

async function seedSession(tx: Tx, o: { state: string; mode?: string; destination?: string | null }): Promise<string> {
  const [r] = await tx<{ id: string }[]>`
    insert into fixture_stream_sessions (org_id, mode, state, target_id, sport_key, competition_id, division_id, entitlement_via_override, created_by, destination_kind)
    values (${uid()}, ${o.mode ?? "composed"}, ${o.state}, ${uid()}, 'generic', ${uid()}, ${uid()}, true, ${uid()}, ${o.destination ?? null}) returning id`;
  return r!.id;
}
async function seedInput(tx: Tx, sessionId: string, o: { role: string; ingest?: string | null; locked?: When; discovered?: When }): Promise<void> {
  await tx`
    insert into fixture_stream_inputs (session_id, slot, role, ingest_input_id, recordings_locked_at, replays_discovered_at)
    values (${sessionId}, 0, ${o.role}, ${o.ingest === undefined ? "uid-" + uid() : o.ingest}, ${at(tx, o.locked ?? null)}, ${at(tx, o.discovered ?? null)})`;
}
async function seedBroadcast(tx: Tx, o: { state: string; next?: When }): Promise<void> {
  await tx`
    insert into youtube_broadcasts (org_id, connection_id, fixture_id, title, privacy, state, made_for_kids, next_attempt_at, reserved_until, completed_at, yt_broadcast_id)
    values (${uid()}, ${uid()}, ${uid()}, 't', 'unlisted', ${o.state}, false, ${at(tx, o.next ?? null)},
            ${o.state === "reserved" ? FUTURE : null}, ${o.state === "complete" ? PAST : null}, ${o.state === "complete" ? "yt-" + uid() : null})`;
}
async function seedReplay(tx: Tx, o: { state: string; next?: When; cfDeleted?: When; bunnyCleaned?: When }): Promise<void> {
  await tx`
    insert into fixture_video_replays (org_id, session_id, fixture_id, cf_video_id, recorded_at, part_no, state, bunny_video_id, verified_at, next_attempt_at, cf_deleted_at, bunny_cleaned_at)
    values (${uid()}, ${uid()}, ${uid()}, ${"cf-" + uid()}, ${PAST}, 1, ${o.state}, ${"bunny-" + uid()}, ${o.state === "playable" ? PAST : null},
            ${at(tx, o.next ?? "now")}, ${at(tx, o.cfDeleted ?? null)}, ${at(tx, o.bunnyCleaned ?? null)})`;
}
async function seedBridge(tx: Tx, o: { status: string; challenge?: boolean; sent?: When; strays?: When }): Promise<void> {
  await tx`
    insert into fixture_external_play (fixture_id, org_id, scheduled_at_basis, status, challenge_id, create_sent_at, strays_closed_at, strays_closed_reason, needs_reason)
    values (${uid()}, ${uid()}, ${PAST}, ${o.status}, ${o.challenge ? "game-" + uid() : null}, ${at(tx, o.sent ?? null)}, ${at(tx, o.strays ?? null)},
            ${o.strays ? "cancelled" : null}, ${o.status === "needs_organiser" ? "no_show_white" : null})`;
}
async function seedMeeting(tx: Tx, o: { ended: When; evidence: When }): Promise<void> {
  await tx`
    insert into fixture_video_meetings (fixture_id, org_id, meeting_id, side, ended_at, camera_evidence_at)
    values (${uid()}, ${uid()}, ${"m-" + uid()}, 'home', ${at(tx, o.ended)}, ${at(tx, o.evidence)})`;
}
async function seedParticipant(tx: Tx, o: { preset: string; removed?: When }): Promise<void> {
  await tx`
    insert into fixture_video_participants (fixture_id, preset, participant_id, side, removed_at)
    values (${uid()}, ${o.preset}, ${"p-" + uid()}, 'home', ${at(tx, o.removed ?? null)})`;
}
async function seedParkedRoom(tx: Tx): Promise<void> {
  await tx`insert into video_rooms_to_end (meeting_id, fixture_id, side, org_id) values (${"m-" + uid()}, ${uid()}, 'home', ${uid()})`;
}
async function seedBoard(tx: Tx, o: { fixture: string; division: string; sport: string; config: Record<string, unknown> }): Promise<void> {
  const [d] = await tx<{ id: string }[]>`
    insert into divisions (competition_id, org_id, name, slug, sport_key, variant_key, config, module_version, status)
    values (${uid()}, ${uid()}, 'd', ${"d-" + uid()}, ${o.sport}, 'standard', ${tx.json(o.config as never)}, '1', ${o.division}) returning id`;
  await tx`
    insert into fixtures (stage_id, division_id, org_id, round_no, seq_in_round, fixture_no, status)
    values (${uid()}, ${d!.id}, ${uid()}, 1, 1, 1, ${o.fixture})`;
}
async function seedMail(tx: Tx, o: { status: string; next: When; expires: When; lease?: When }): Promise<void> {
  await tx`
    insert into email_outbox (id, kind, ref_type, ref_id, recipient, subject, transactional, expires_at, status, next_attempt_at, lease_until)
    values (${uid()}, 'magic_link', 'test', ${uid()}, 'gate@test.local', 's', true, ${at(tx, o.expires)}, ${o.status}, ${at(tx, o.next)}, ${at(tx, o.lease ?? null)})`;
}

// ─── the cases ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Case {
  name: string;
  seed: (tx: Tx) => Promise<void>;
  /** EXACTLY the keys that must be true; every other key must be false. */
  open: GateKey[];
  /** True only for the case that seeds NOTHING on purpose (the empty database). Every other case must leave a row behind. */
  empty?: true;
}
const ST: GateKey = "stream-tick";
const EP: GateKey = "external-play";
const PM: GateKey = "external-play-premint";
const OB: GateKey = "email-outbox";
const ONLINE_BOARD = { fixture: "scheduled", division: "active", sport: "boardgame", config: { onlinePlay: "lichess" } };
/** A fixture status the schema has and the app does not call playable. The online-boards sweep ASSERTS both, so it is never assumed. */
const NOT_PLAYABLE = "decided";

/** The call, optionally from a caller whose search_path names a schema full of EMPTY look-alikes of every table the gate reads. */
async function judge(tx: Tx, c: Case, hostile: boolean): Promise<GateKey[]> {
  return inCase(tx, async (sp) => {
    await c.seed(sp);
    // A closed case proves nothing if its seed inserted nothing: every case but the explicitly empty one must have put a row in.
    if (!c.empty) expect(await rowsIn(sp), `${c.name}: the seed landed`).toBeGreaterThan(0);
    if (hostile) await sp.unsafe("set local search_path = hostile_gate_shadow, pg_catalog");
    return opened(await callGate(sp));
  });
}
async function runCases(cases: Case[], hostile = false): Promise<{ checked: number; open: number; closed: number }> {
  let checked = 0;
  let open = 0;
  let closed = 0;
  await onEmptyDb(async (tx) => {
    if (hostile) {
      await tx.unsafe("create schema hostile_gate_shadow");
      for (const t of TABLES) await tx.unsafe(`create table hostile_gate_shadow."${t}" (like "${SANDBOX}"."${t}")`);
    }
    expect(opened(await callGate(tx)), "PREMISE: the emptied database answers all-false").toEqual([]);
    for (const c of cases) {
      expect(await judge(tx, c, hostile), c.name).toEqual([...c.open].sort());
      checked++;
      if (c.open.length > 0) open++;
      else closed++;
    }
  });
  expect(checked, "cases checked").toBe(cases.length);
  expect(cases.length, "cases").toBeGreaterThan(0);
  return { checked, open, closed };
}

/** One row that ALONE opens its job's key, each with its twin that must not. Literal expectations: the table a reader checks first. */
const ALONE: Case[] = [
  { name: "stream-tick: an active session (pass 2)", seed: (tx) => seedSession(tx, { state: "live" }).then(() => undefined), open: [ST] },
  { name: "stream-tick: an open broadcast never backed off (pass 1)", seed: (tx) => seedBroadcast(tx, { state: "live" }), open: [ST] },
  { name: "stream-tick: a Seazn composed session's programme input, ended, not yet locked (pass 3)", seed: async (tx) => seedInput(tx, await seedSession(tx, { state: "completed", mode: "composed", destination: "seazn" }), { role: "programme" }), open: [ST] },
  { name: "stream-tick: a Seazn passthrough session's camera input, ended, not yet discovered (pass 4)", seed: async (tx) => seedInput(tx, await seedSession(tx, { state: "failed", mode: "passthrough", destination: "seazn" }), { role: "camera", locked: PAST }), open: [ST] },
  { name: "stream-tick: a replay due now, in flight (the mover)", seed: (tx) => seedReplay(tx, { state: "found" }), open: [ST] },
  { name: "external-play: a bridge row not finished", seed: (tx) => seedBridge(tx, { status: "ready" }), open: [EP] },
  { name: "external-play: a finished bridge row whose create was sent, no game, strays open (close_strays)", seed: (tx) => seedBridge(tx, { status: "finished", sent: PAST }), open: [EP] },
  // The schema holds camera evidence to an ended room (a CHECK), so a room not yet ended has no evidence either.
  { name: "external-play: a room not yet ended (teardown)", seed: (tx) => seedMeeting(tx, { ended: null, evidence: null }), open: [EP] },
  { name: "external-play: an ended room whose camera evidence is not yet read", seed: (tx) => seedMeeting(tx, { ended: PAST, evidence: null }), open: [EP] },
  { name: "external-play: an arbiter's watch not removed", seed: (tx) => seedParticipant(tx, { preset: "arbiter" }), open: [EP] },
  { name: "external-play: a parked room", seed: (tx) => seedParkedRoom(tx), open: [EP] },
  { name: "external-play AND its pre-mint: an online board (the no-show, the mint retry, the pre-mint)", seed: (tx) => seedBoard(tx, ONLINE_BOARD), open: [EP, PM] },
  { name: "email-outbox: a queued row due", seed: (tx) => seedMail(tx, { status: "queued", next: PAST, expires: FUTURE }), open: [OB] },
  { name: "email-outbox: a queued row past its expiry though its retry is in the future (the expiry write)", seed: (tx) => seedMail(tx, { status: "queued", next: FUTURE, expires: PAST }), open: [OB] },
  { name: "email-outbox: a sending row whose lease lapsed (the reclaim, and the exhausted end)", seed: (tx) => seedMail(tx, { status: "sending", next: FUTURE, expires: FUTURE, lease: PAST }), open: [OB] },
  { name: "all four at once: each key is its own", seed: async (tx) => { await seedSession(tx, { state: "ending" }); await seedBoard(tx, ONLINE_BOARD); await seedMail(tx, { status: "queued", next: PAST, expires: FUTURE }); }, open: [ST, EP, PM, OB] },
  { name: "two at once: an arbiter and a queued mail open external-play and email-outbox, not the pre-mint", seed: async (tx) => { await seedParticipant(tx, { preset: "arbiter" }); await seedMail(tx, { status: "queued", next: PAST, expires: FUTURE }); }, open: [EP, OB] },
  // the twins: a row of the same table that is NOT work
  { name: "twin: a completed session alone", seed: (tx) => seedSession(tx, { state: "completed" }).then(() => undefined), open: [] },
  { name: "twin: a broadcast backed off into the future", seed: (tx) => seedBroadcast(tx, { state: "live", next: FUTURE }), open: [] },
  { name: "twin: a Seazn programme input locked AND discovered", seed: async (tx) => seedInput(tx, await seedSession(tx, { state: "completed", mode: "composed", destination: "seazn" }), { role: "programme", locked: PAST, discovered: PAST }), open: [] },
  { name: "twin: a replay due, playable, its Cloudflare copy already deleted", seed: (tx) => seedReplay(tx, { state: "playable", cfDeleted: PAST }), open: [] },
  { name: "twin: a finished bridge row with its game", seed: (tx) => seedBridge(tx, { status: "finished", challenge: true, sent: PAST }), open: [] },
  { name: "twin: an ended, settled room", seed: (tx) => seedMeeting(tx, { ended: PAST, evidence: PAST }), open: [] },
  { name: "twin: an arbiter's watch already removed", seed: (tx) => seedParticipant(tx, { preset: "arbiter", removed: PAST }), open: [] },
  { name: "twin: a player's participant", seed: (tx) => seedParticipant(tx, { preset: "player" }), open: [] },
  // M1 (review): the two keys ask DIFFERENT things of a division's status. The sweep's no-show and mint retry (no-show.ts, mint-retry.ts) name no
  // division status, so a COMPLETED online division with a playable fixture is still external-play's; the pre-mint (premint.ts) never wants it.
  { name: "external-play but NOT the pre-mint: a playable fixture of a COMPLETED online division", seed: (tx) => seedBoard(tx, { ...ONLINE_BOARD, division: "completed" }), open: [EP] },
  // A fixture belongs to ITS division: a playable fixture of one division must not open another division's online board.
  { name: "twin: an online board whose only fixture is decided, beside a playable fixture of a division with online play off", seed: async (tx) => { await seedBoard(tx, { ...ONLINE_BOARD, fixture: NOT_PLAYABLE }); await seedBoard(tx, { ...ONLINE_BOARD, config: { onlinePlay: "off" } }); }, open: [] },
  { name: "twin: an online board whose only fixture is decided, beside a playable fixture of a COMPLETED division with online play off", seed: async (tx) => { await seedBoard(tx, { ...ONLINE_BOARD, fixture: NOT_PLAYABLE }); await seedBoard(tx, { ...ONLINE_BOARD, division: "completed", config: { onlinePlay: "off" } }); }, open: [] },
  { name: "pre-mint beside a completed one: an active online board and a completed online board both open external-play, only the first the pre-mint", seed: async (tx) => { await seedBoard(tx, ONLINE_BOARD); await seedBoard(tx, { ...ONLINE_BOARD, division: "completed" }); }, open: [EP, PM] },
  { name: "twin: a queued row not yet due and not expired", seed: (tx) => seedMail(tx, { status: "queued", next: FUTURE, expires: FUTURE }), open: [] },
  { name: "twin: a sending row whose lease is still held", seed: (tx) => seedMail(tx, { status: "sending", next: PAST, expires: PAST, lease: FUTURE }), open: [] },
  { name: "the empty database", seed: async () => undefined, open: [], empty: true },
];

/** A read-only look at the schema, in its own rolled-back transaction (no case state). */
async function peekSchema<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  let out: { v: T } | undefined;
  try {
    await sql.begin(async (tx) => {
      out = { v: await fn(tx) };
      throw ROLLBACK;
    });
  } catch (e) {
    if (e !== ROLLBACK) throw e;
  }
  if (!out) throw new Error("no answer");
  return out.v;
}

describe.skipIf(!HAS_DB)("cron_gate(): against a real database", () => {
  beforeAll(async () => {
    const [r] = await sql`select rolsuper from pg_roles where rolname = current_user`;
    if (r?.rolsuper !== true) throw new Error("cron-gate-migration.test.ts needs a SUPERUSER connection (create role, set role, alter function owner); the local and CI `postgres` is one");
  });
  afterAll(async () => {
    await sql.end();
  });

  it("each arm: a row that alone opens its job's key, its twin that does not, and the empty database", async () => {
    const r = await runCases(ALONE);
    expect(r.open, "open cases").toBeGreaterThanOrEqual(15);
    expect(r.closed, "closed cases (the pairs)").toBeGreaterThanOrEqual(10);
  });

  it("the same cases from a caller whose search_path is full of empty look-alike tables: the function names every table it reads", async () => {
    const r = await runCases(ALONE, true);
    expect(r.checked).toBe(ALONE.length);
  });

  it("stream-tick pass 2: every session state of the schema, active opens it and terminal does not (no other row exists)", async () => {
    const states = await peekSchema((tx) => universe(tx, "fixture_stream_sessions", "state"));
    expect([...ACTIVE_STATES, ...TERMINAL_STATES].sort(), "the app's active and terminal states are the schema's states").toEqual([...states].sort());
    const cases = states.map((s): Case => ({ name: `session ${s}`, seed: (tx) => seedSession(tx, { state: s }).then(() => undefined), open: ACTIVE_STATES.includes(s) ? [ST] : [] }));
    const r = await runCases(cases);
    expect(r.open).toBe(ACTIVE_STATES.length);
    expect(r.closed).toBe(TERMINAL_STATES.length);
  });

  it("stream-tick pass 1: every broadcast state x backoff (none, past, future, exactly now): open states open it unless backed off into the future", async () => {
    const states = await peekSchema((tx) => universe(tx, "youtube_broadcasts", "state"));
    for (const s of YOUTUBE_OPEN_STATES) expect(states, `${s} is a state of the schema`).toContain(s);
    expect(states.length, "the schema has states the end step never ends").toBeGreaterThan(YOUTUBE_OPEN_STATES.length);
    const cases: Case[] = [];
    for (const s of states) {
      for (const next of WHENS) {
        const due = next === null || next === "now" || next === PAST;
        cases.push({ name: `broadcast ${s}, next_attempt_at ${next === null ? "null" : next === "now" ? "now()" : next === PAST ? "past" : "future"}`, seed: (tx) => seedBroadcast(tx, { state: s, next }), open: YOUTUBE_OPEN_STATES.includes(s) && due ? [ST] : [] });
      }
    }
    const r = await runCases(cases);
    expect(r.open).toBe(YOUTUBE_OPEN_STATES.length * 3);
    expect(r.closed).toBeGreaterThan(0);
  });

  // One test per session state (the app's own two lists: pass 2 above pins them to the schema's), so each sweep stays well inside the
  // repo-wide 30 s test budget on a loaded runner instead of one test carrying all seven.
  describe.each([...ACTIVE_STATES, ...TERMINAL_STATES])("stream-tick passes 3 and 4, session state %s", (state) => {
    it("x mode x destination x input role x (locked, discovered) x ingest id", async () => {
      const modes = await peekSchema((tx) => universe(tx, "fixture_stream_sessions", "mode"));
      const kinds = await peekSchema((tx) => universe(tx, "org_stream_targets", "kind"));
      const roles = await peekSchema((tx) => universe(tx, "fixture_stream_inputs", "role"));
      expect(modes.sort()).toEqual(Object.keys(OUTPUT_INPUT_ROLE).sort());
      expect(kinds, "the schema's destination kinds include seazn").toContain("seazn");
      expect(kinds.length).toBeGreaterThan(1);
      for (const r of Object.values(OUTPUT_INPUT_ROLE)) expect(roles, `the output role ${r} is a role of the schema`).toContain(r);
      const cases: Case[] = [];
      for (const mode of modes) for (const kind of kinds) for (const role of roles) {
        for (const locked of [null, PAST] as When[]) for (const discovered of [null, PAST] as When[]) for (const ingest of ["uid-1", null]) {
          const seazn = kind === "seazn" && RECORDING_STATES.includes(state) && role === OUTPUT_INPUT_ROLE[mode] && ingest !== null && (locked === null || discovered === null);
          // A session in an ACTIVE state opens stream-tick by pass 2 whatever its input says; that is the other arm's witness, not this one's.
          const open = ACTIVE_STATES.includes(state) || seazn;
          cases.push({
            name: `${state} ${mode} -> ${kind}, ${role} input, locked ${locked ? "y" : "n"} discovered ${discovered ? "y" : "n"} ingest ${ingest ?? "none"}`,
            seed: async (tx) => seedInput(tx, await seedSession(tx, { state, mode, destination: kind }), { role, ingest, locked, discovered }),
            open: open ? [ST] : [],
          });
        }
      }
      const r = await runCases(cases);
      if (ACTIVE_STATES.includes(state)) {
        // pass 2 opens every one of these, so the Seazn arm is not what is witnessed here: nothing may be closed
        expect(r.closed, "an active session is open whatever its input says").toBe(0);
      } else {
        // the arm is witnessed where pass 2 is not: a terminal session of a Seazn destination with the output role and work left
        expect(cases.filter((c) => c.open.length > 0).length, "cases where ONLY the Seazn arm opens the key").toBeGreaterThan(0);
        expect(r.closed, "terminal sessions that are no work").toBeGreaterThan(0);
      }
    });
  });

  it("stream-tick pass 4's mover: replay state x due (past, future, exactly now) x Cloudflare copy deleted x replay-host copy cleaned", async () => {
    const states = await peekSchema((tx) => universe(tx, "fixture_video_replays", "state"));
    const cases: Case[] = [];
    for (const state of states) for (const next of [PAST, FUTURE, "now"] as When[]) for (const cf of [null, PAST] as When[]) for (const cleaned of [null, PAST] as When[]) {
      const due = next !== FUTURE;
      const todo = !["playable", "deleted"].includes(state) || (state === "playable" && cf === null) || (state === "deleted" && cleaned === null);
      cases.push({
        name: `replay ${state}, next ${next === "now" ? "now()" : next === PAST ? "past" : "future"}, cf copy ${cf ? "deleted" : "kept"}, host copy ${cleaned ? "cleaned" : "kept"}`,
        seed: (tx) => seedReplay(tx, { state, next, cfDeleted: cf, bunnyCleaned: cleaned }),
        open: due && todo ? [ST] : [],
      });
    }
    const r = await runCases(cases);
    expect(r.open).toBeGreaterThan(0);
    expect(r.closed).toBeGreaterThan(0);
  });

  it("external-play: bridge status x challenge x create sent x strays closed; a bridge row never opens the pre-mint", async () => {
    const statuses = await peekSchema((tx) => universe(tx, "fixture_external_play", "status"));
    expect(statuses).toContain("finished");
    const cases: Case[] = [];
    for (const status of statuses) for (const challenge of [false, true]) for (const sent of [null, PAST] as When[]) for (const strays of [null, PAST] as When[]) {
      const open = status !== "finished" || (!challenge && sent !== null && strays === null);
      cases.push({ name: `bridge ${status}, game ${challenge ? "yes" : "no"}, create ${sent ? "sent" : "unsent"}, strays ${strays ? "closed" : "open"}`, seed: (tx) => seedBridge(tx, { status, challenge, sent, strays }), open: open ? [EP] : [] });
    }
    const r = await runCases(cases);
    expect(r.open).toBeGreaterThan(0);
    expect(r.closed).toBeGreaterThan(0);
  });

  it("external-play: room ended x camera evidence (none, past, exactly now), participant preset x removed", async () => {
    const presets = await peekSchema((tx) => universe(tx, "fixture_video_participants", "preset"));
    expect(presets).toContain("arbiter");
    const cases: Case[] = [];
    for (const ended of WHENS) for (const evidence of WHENS) {
      if (evidence !== null && ended === null) continue; // the schema forbids camera evidence on a room that has not ended
      cases.push({ name: `room ended ${String(ended)}, evidence ${String(evidence)}`, seed: (tx) => seedMeeting(tx, { ended, evidence }), open: ended === null || evidence === null ? [EP] : [] });
    }
    for (const preset of presets) for (const removed of [null, PAST] as When[]) {
      if (removed !== null && preset !== "arbiter") continue; // the schema forbids a removed non-arbiter row
      cases.push({ name: `participant ${preset}, removed ${removed ? "y" : "n"}`, seed: (tx) => seedParticipant(tx, { preset, removed }), open: preset === "arbiter" && removed === null ? [EP] : [] });
    }
    const r = await runCases(cases);
    expect(r.open).toBeGreaterThan(0);
    expect(r.closed).toBeGreaterThan(0);
  });

  it("online boards: fixture status x division status x onlinePlay x sport (every sport of the registry): external-play, plus the pre-mint unless the division is completed, or neither", async () => {
    const fstatuses = await peekSchema((tx) => universe(tx, "fixtures", "status"));
    const dstatuses = await peekSchema((tx) => universe(tx, "divisions", "status"));
    const sports = await peekSchema(async (tx) => (await tx.unsafe(`select key from "${SCHEMA}".sports order by key`)).map((r) => String(r.key)));
    expect(sports.length, "the sport registry is seeded (db:apply + sync:sports)").toBeGreaterThanOrEqual(10);
    expect(sports).toContain("boardgame");
    for (const s of PLAYABLE_FIXTURE_STATUSES) expect(fstatuses).toContain(s);
    expect(fstatuses, "the status the cross-division twins use is a status of the schema").toContain(NOT_PLAYABLE);
    expect(PLAYABLE_FIXTURE_STATUSES, "...and is not one the app calls playable").not.toContain(NOT_PLAYABLE);
    const configs: [string, Record<string, unknown>][] = [["lichess", { onlinePlay: "lichess" }], ["off", { onlinePlay: "off" }], ["absent", {}]];
    const cases: Case[] = [];
    const board = (fixture: string, division: string, sport: string, cfg: Record<string, unknown>): Case["seed"] => (tx) => seedBoard(tx, { fixture, division, sport, config: cfg });
    expect(dstatuses, "the division status the two keys disagree on is a status of the schema").toContain("completed");
    for (const fixture of fstatuses) for (const division of dstatuses) for (const [label, cfg] of configs) {
      // external-play: a playable fixture of an online boardgame division, whatever the division's status; the pre-mint: not a completed one
      const ep = PLAYABLE_FIXTURE_STATUSES.includes(fixture) && label === "lichess";
      cases.push({ name: `boardgame ${label}: fixture ${fixture}, division ${division}`, seed: board(fixture, division, "boardgame", cfg), open: ep ? (division === "completed" ? [EP] : [EP, PM]) : [] });
    }
    for (const sport of sports) {
      cases.push({ name: `sport ${sport}: online play lichess, scheduled fixture, active division`, seed: board("scheduled", "active", sport, { onlinePlay: "lichess" }), open: sport === "boardgame" ? [EP, PM] : [] });
    }
    const r = await runCases(cases);
    expect(r.open, "cases that open external-play: every playable fixture x every division status, plus the one boardgame of the sport sweep").toBe(PLAYABLE_FIXTURE_STATUSES.length * dstatuses.length + 1);
    expect(cases.filter((c) => c.open.includes(EP)).length).toBe(r.open);
    expect(cases.filter((c) => c.open.includes(PM)).length, "...and the pre-mint's: the same without the completed division").toBe(PLAYABLE_FIXTURE_STATUSES.length * (dstatuses.length - 1) + 1);
    expect(cases.filter((c) => c.open.includes(EP) && !c.open.includes(PM)).length, "...so exactly the completed-division cases differ").toBe(PLAYABLE_FIXTURE_STATUSES.length);
    expect(r.closed).toBeGreaterThan(0);
  });

  it("email-outbox: status x retry x expiry x lease, each at past, future and EXACTLY now (<= on a due retry and an expiry, < on a lease)", async () => {
    const statuses = await peekSchema((tx) => universe(tx, "email_outbox", "status"));
    expect(statuses).toEqual(expect.arrayContaining(["queued", "sending"]));
    const cases: Case[] = [];
    for (const status of statuses) for (const next of [PAST, FUTURE, "now"] as When[]) for (const expires of [PAST, FUTURE, "now"] as When[]) {
      // the schema ties a lease to `sending` and to nothing else
      for (const lease of (status === "sending" ? [PAST, FUTURE, "now"] : [null]) as When[]) {
        const due = (w: When) => w === PAST || w === "now";
        const open = (status === "queued" && (due(next) || due(expires))) || (status === "sending" && lease === PAST);
        cases.push({ name: `mail ${status}, retry ${String(next === PAST ? "past" : next)}, expires ${String(expires === PAST ? "past" : expires)}, lease ${String(lease === PAST ? "past" : lease)}`, seed: (tx) => seedMail(tx, { status, next, expires, lease }), open: open ? [OB] : [] });
      }
    }
    const r = await runCases(cases);
    expect(r.open).toBeGreaterThan(0);
    expect(r.closed).toBeGreaterThan(0);
  });

  it("owner guard: an owner that is neither superuser nor BYPASSRLS makes the function REFUSE (a closed gate for ever is worse than an error); a BYPASSRLS owner is accepted", async () => {
    await onEmptyDb(async (tx) => {
      await tx.unsafe(`create role gate_plain nologin`);
      await tx.unsafe(`grant create, usage on schema "${SANDBOX}" to gate_plain`);
      await tx.unsafe(`grant select on "${SANDBOX}"."fixture_stream_sessions" to gate_plain`);

      // WHY the guard exists, witnessed rather than assumed: the tables are row-security forced with no policy for this role, so an owner
      // that does not bypass row security reads a row that is there as NOT there, and the gate would answer all-false for ever.
      const [real] = await tx.unsafe(`select relforcerowsecurity as forced from pg_class where oid = '"${SCHEMA}"."fixture_stream_sessions"'::regclass`);
      expect(real!.forced, "PREMISE: the real fixture_stream_sessions is FORCE row level security").toBe(true);
      await inCase(tx, async (sp) => {
        await seedSession(sp, { state: "live" });
        expect(Number((await sp.unsafe(`select count(*) as n from "${SANDBOX}"."fixture_stream_sessions"`))[0]!.n), "the superuser sees the row").toBe(1);
        await sp.unsafe(`set local role gate_plain`);
        expect(Number((await sp.unsafe(`select count(*) as n from "${SANDBOX}"."fixture_stream_sessions"`))[0]!.n), "a plain role WITH select on the table sees none of it").toBe(0);
      });

      await tx.unsafe(`alter function "${SANDBOX}".cron_gate() owner to gate_plain`);
      let refusal = "";
      try {
        await inCase(tx, (sp) => sp.unsafe(`select "${SANDBOX}".cron_gate()`));
      } catch (e) {
        refusal = `${(e as { code?: string }).code}:${(e as Error).message}`;
      }
      expect(refusal, "a plain owner is refused, by name").toMatch(/^42501:.*neither is a superuser nor bypasses row level security/);

      await tx.unsafe(`create role gate_bypass nologin bypassrls`);
      await tx.unsafe(`grant create, usage on schema "${SANDBOX}" to gate_bypass`);
      for (const t of TABLES) await tx.unsafe(`grant select on "${SANDBOX}"."${t}" to gate_bypass`);
      await tx.unsafe(`alter function "${SANDBOX}".cron_gate() owner to gate_bypass`);
      expect(opened(await callGate(tx)), "a BYPASSRLS owner is accepted and, on the empty database, answers all-false").toEqual([]);

      // The other accepting arm: a superuser that does NOT carry the BYPASSRLS attribute (`create role ... superuser` leaves it off).
      await tx.unsafe(`create role gate_super nologin superuser nobypassrls`);
      await tx.unsafe(`grant create, usage on schema "${SANDBOX}" to gate_super`);
      await tx.unsafe(`alter function "${SANDBOX}".cron_gate() owner to gate_super`);
      const [flags] = await tx.unsafe(`select rolsuper, rolbypassrls from pg_roles where rolname = 'gate_super'`);
      expect([flags!.rolsuper, flags!.rolbypassrls], "PREMISE: a superuser with no BYPASSRLS attribute").toEqual([true, false]);
      expect(opened(await callGate(tx)), "a superuser owner is accepted").toEqual([]);
    });
  });

  it("catalogue: SECURITY DEFINER, STABLE, search_path pinned empty, owner is the migrating role", async () => {
    await onEmptyDb(async (tx) => {
      const [p] = await tx.unsafe(
        `select prosecdef, provolatile, proconfig, pg_get_userbyid(proowner) as owner, current_user as me
           from pg_proc where proname = 'cron_gate' and pronamespace = '"${SANDBOX}"'::regnamespace`,
      );
      expect(p, "the function exists").toBeDefined();
      expect(p!.prosecdef).toBe(true);
      expect(p!.provolatile).toBe("s");
      expect(p!.proconfig).toEqual(['search_path=""']);
      expect(p!.owner).toBe(p!.me);
    });
  });

  it("grants (the Supabase roles created in the transaction, then this very file re-run): execute is service_role's alone, and the role path really works", async () => {
    await onEmptyDb(async (tx) => {
      for (const r of ["anon", "authenticated", "service_role"]) {
        await tx.unsafe(`do $$ begin if not exists (select from pg_roles where rolname = '${r}') then create role ${r} nologin; end if; end $$`);
      }
      await tx.unsafe(`create role gate_stranger nologin`);
      const me = String((await tx.unsafe(`select current_user as u`))[0]!.u);
      // Supabase hands a new function's EXECUTE to its API roles by default privilege; a plain Postgres does not. Reproduce that for the two
      // roles the file must take it back from (NOT service_role: its grant must come from the file, or deleting that grant would pass),
      // drop the function and let THIS FILE create it afresh, so its revokes have something to take back (and are not vacuously satisfied).
      await tx.unsafe(`alter default privileges for role ${me} in schema "${SANDBOX}" grant execute on functions to anon, authenticated`);
      // PREMISE: the default privilege is in force. A function made now (not the gate) is executable by both, so a gate that is NOT is the
      // file's doing, not the setup's.
      await tx.unsafe(`create function "${SANDBOX}".default_acl_probe() returns int language sql as 'select 1'`);
      for (const r of ["anon", "authenticated"]) {
        expect(Boolean((await tx.unsafe(`select has_function_privilege('${r}', '"${SANDBOX}".default_acl_probe()', 'execute') as ok`))[0]!.ok), `PREMISE: ${r} is handed EXECUTE on a new function`).toBe(true);
      }
      await tx.unsafe(`drop function "${SANDBOX}".cron_gate()`);
      await installFunction(tx); // the file again: now the guarded statements have roles to act on
      const fn = `"${SANDBOX}".cron_gate()`;
      const can = async (role: string): Promise<boolean> => Boolean((await tx.unsafe(`select has_function_privilege('${role}', '${fn}', 'execute') as ok`))[0]!.ok);
      const acl = async (): Promise<string[]> =>
        (await tx.unsafe(`select coalesce(nullif(a.grantee::regrole::text, '-'), 'PUBLIC') as who from pg_proc p, aclexplode(p.proacl) a where p.oid = '${fn}'::regprocedure`))
          .map((r) => String(r.who))
          .sort();
      expect(await can("service_role"), "service_role").toBe(true);
      for (const r of ["anon", "authenticated", "gate_stranger"]) expect(await can(r), r).toBe(false);
      expect(await acl(), "the whole ACL: the owner and service_role").toEqual([me, "service_role"].sort());

      // The revoke names no role: it is a loop over the function's OWN ACL. So a role it has never heard of, granted EXECUTE after the first
      // run, loses it on the next (a migration re-run, a hand fix) - and the guarded grants stay the same.
      await tx.unsafe(`grant execute on function ${fn} to gate_stranger`);
      expect(await can("gate_stranger"), "PREMISE: the stranger was granted").toBe(true);
      await installFunction(tx);
      expect(await can("gate_stranger"), "the file's re-run takes it back").toBe(false);
      expect(await can("service_role"), "and leaves service_role's grant alone").toBe(true);
      expect(await acl(), "the ACL again: the owner and service_role").toEqual([me, "service_role"].sort());

      // the path PostgREST takes: switch to the role, call. The stranger roles are given the schema so ONLY the function's own ACL can refuse them.
      await tx.unsafe(`grant usage on schema "${SANDBOX}" to anon, authenticated`);
      await inCase(tx, async (sp) => {
        await sp.unsafe(`set local role service_role`);
        expect(opened(await callGate(sp))).toEqual([]);
      });
      for (const role of ["anon", "authenticated"]) {
        let refusal = "";
        try {
          await inCase(tx, async (sp) => {
            await sp.unsafe(`set local role ${role}`);
            await sp.unsafe(`select ${fn}`);
          });
        } catch (e) {
          refusal = `${(e as { code?: string }).code}:${(e as Error).message}`;
        }
        expect(refusal, role).toMatch(/^42501:permission denied for function cron_gate/);
      }
    });
  });

  it("the function is the migration's: re-running the file is idempotent and the installed function answers the same", async () => {
    await onEmptyDb(async (tx) => {
      await installFunction(tx);
      await installFunction(tx);
      expect(opened(await callGate(tx))).toEqual([]);
    });
  });

  it("the migration as Flyway applied it: the real schema's cron_gate() is the file's definition, and it runs (its owner passes its own guard here)", async () => {
    await onEmptyDb(async (tx) => {
      const def = async (schema: string): Promise<string> => {
        const [r] = await tx.unsafe(`select pg_get_functiondef('"${schema}".cron_gate()'::regprocedure) as d`);
        return String(r!.d).replaceAll(`${schema}.`, "<schema>.");
      };
      const applied = await def(SCHEMA);
      expect(applied.length, "the applied definition was read").toBeGreaterThan(1000);
      expect(applied, "what db:apply left in the real schema is the file's text, schema for schema").toBe(await def(SANDBOX));
      // Called as migrated. The VALUES are not asserted: on a shared database another suite's rows are real rows to the real function.
      const [r] = await tx.unsafe(`select "${SCHEMA}".cron_gate() as g`);
      const g = r!.g as Record<string, unknown>;
      expect(Object.keys(g).sort(), "the live answer carries exactly the Worker's keys").toEqual([...GATE_KEYS].sort());
      for (const k of GATE_KEYS) expect(typeof g[k], `${k} is a boolean`).toBe("boolean");
    });
  });
});
