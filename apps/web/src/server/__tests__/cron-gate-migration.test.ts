/**
 * `cron_gate()` (db/migration/deltas/V<n>__stream_cron_gate*.sql): the database half of the cron Worker's work gate. The Worker
 * (apps/cron-worker) asks it ONE question a pass and runs a FAST job only when its key is true; the Worker's own tests are in
 * apps/cron-worker/test (they pin the keys, the shape of the SQL and the Worker's reading of the answer).
 *
 * The function was defined by V570 and tightened by V571 (a placeholder fixture, TBD vs TBD, no longer holds the external-play gate
 * open, and the pre-mint arm is the pre-mint pass's own candidate rule); V598 added the fifth key, the no-show close's. Every case judges the LATEST definition (`MIGRATION_FILE`, found
 * by name and ordered by version); V601 keeps the close away from a board that waits for an extra game and opens the same key for that game's
 * own time limit. V570's text is kept as a witness (`V570_FILE`) that the placeholder defect was real and is not live.
 *
 * Two layers, one file:
 *  1. STATIC (no database): the migration's text is held to the app's own declarations (state lists, output-input roles, playable
 *     statuses, the pre-mint's board rule conjunct by conjunct) and each arm to the app statement it mirrors, which must still be in the app.
 *  2. DATABASE (DATABASE_URL, a SUPERUSER): every case runs in a transaction that is ALWAYS rolled back, against the function
 *     installed from the migration FILE into a SANDBOX schema holding empty copies of the 16 tables it reads (same columns, defaults,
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
import { CAMERA_POLICIES } from "@/lib/camera-policy";
import { connectionOptions } from "@/lib/db";
import { EXTRA_GAME_CREATE_GIVE_UP_MS } from "@/lib/extra-games";
import { SWISS_BYE_SHELL_EXT_KEY_SQL_PATTERN, isSwissByeShellExtKey } from "@/lib/swiss-shell";
import {
  CHECKIN_BATCH_GAP_MS, CHECKIN_BATCH_SIZE, CHECKIN_EXTEND_MAX, CHECKIN_EXTEND_STEP_MS, DEADLINE_AFTER_MS, LINE_DEADLINE_GRACE_MS, NO_SHOW_CLOSE_AFTER_MS, NO_SHOW_CLOSE_WITHIN_MS,
  ROUND_WINDOW_SCAN_LOOKBACK_MS, boardAnchor, windowFor,
} from "@/server/external-play/window";
import { REAL_TABLE_KINDS } from "@/server/usecases/stages/types";
import {
  ACTIVE_STATES, GATE_MIGRATIONS, MIGRATION_FILE, ONLINE_DIVISION_CONJUNCTS, OUTPUT_INPUT_ROLE, PLAYABLE_FIXTURE_STATUSES, PREMINT_BOARD_CONJUNCTS,
  RECORDING_LITERAL, RECORDING_SPREADS_TERMINAL, RECORDING_STATES, SWEEP_JOBS, TERMINAL_STATES, V570_FILE, YOUTUBE_OPEN_STATES, app,
} from "./_cron-gate-declarations";

const HAS_DB = !!process.env.DATABASE_URL;
const SCHEMA = process.env.DB_SCHEMA ?? "seazn_club";
/** Where the function is installed for the cases: a schema of empty copies, private to the transaction that makes it. */
const SANDBOX = "cron_gate_sandbox";
/** The keys of the function's answer: the Worker's GATE_KEYS (apps/cron-worker/src/gate.ts). That package's test pins the SQL's keys to
 *  its own; this file pins the LIVE answer to the same five, so the two cannot drift apart without one of them failing. */
const GATE_KEYS = ["stream-tick", "external-play", "external-play-close", "external-play-premint", "email-outbox"] as const;
type GateKey = (typeof GATE_KEYS)[number];
/** What V570's own text answers: the fifth key is V601's. */
const V570_KEYS: readonly GateKey[] = GATE_KEYS.filter((k) => k !== "external-play-close");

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
/** Every occurrence of a list pattern (a list that appears in more than one arm is checked in each). */
const sqlLists = (re: RegExp): string[][] => {
  const all = [...FLAT.matchAll(new RegExp(re.source, "g"))];
  return all.map((m) => [...m[1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!));
};
/** An assignment of the function's body (`online_boards := exists ( ... );`), the expression alone, on one line. The two keys of the
 *  online-boards sweep are two statements now, so each arm is judged on its own text. */
const armOf = (variable: string): string => {
  const m = new RegExp(`${variable} := (exists \\(.*?\\));`).exec(FLAT);
  expect(m, `${variable} is assigned in the function`).not.toBeNull();
  return m![1]!;
};
/** The function's own body: everything before the grants (`revoke ... from public` is not a table read). */
const BODY = CODE.slice(0, CODE.indexOf("revoke all on function"));
/** Every table the function reads: the target of each from/join, qualified or not. An UNQUALIFIED name still counts, so the sandbox
 *  holds a table for it and the look-alike-schema case below, not a missing relation, is what reds it. */
const TABLES = [...new Set([...BODY.matchAll(/\b(?:from|join)\s+(?:\$\{flyway:defaultSchema\}\.)?([a-z_]+)\b/g)].map((m) => m[1]!))].filter((t) => t !== "pg_catalog").sort();

// ─── 1. STATIC ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe("cron_gate migration: the text against the app's declarations", () => {
  it("anti-vacuity: the app's declarations were read, and the function reads the 16 tables the Worker's five jobs need", () => {
    expect(ACTIVE_STATES.length).toBe(5);
    expect(TERMINAL_STATES.length).toBe(2);
    expect(YOUTUBE_OPEN_STATES.length).toBe(5);
    expect(RECORDING_STATES.length).toBe(4);
    expect(PLAYABLE_FIXTURE_STATUSES.length).toBe(2);
    expect(Object.keys(OUTPUT_INPUT_ROLE).sort()).toEqual(["composed", "passthrough"]);
    expect(ONLINE_DIVISION_CONJUNCTS.length, "the division half of the online-board rule: sport and onlinePlay").toBe(2);
    // started-or-paired, not completed, camera on, playable, not an unseated bye shell, round never opened, a live online package
    expect(PREMINT_BOARD_CONJUNCTS.length, "the pre-mint's own board rule, read out of premint.ts").toBe(7);
    // V570 asked 11 tables; V571's pre-mint arm is the pre-mint pass's own rule, which also reads the competition, its stages, the round
    // opens and the online package. V601's close arm added score_events, for ONE row of it: the board's own no-show, already in the ledger. A
    // board's played moves are still not what the gate reads (in_play is).
    expect(TABLES).toEqual([
      "competitions", "division_online_packages", "divisions", "email_outbox", "fixture_external_play", "fixture_stream_inputs",
      "fixture_stream_sessions", "fixture_video_meetings", "fixture_video_participants", "fixture_video_replays", "fixtures",
      "score_events", "stage_round_opens", "stages", "video_rooms_to_end", "youtube_broadcasts",
    ]);
  });

  it("the state lists in the SQL are the app's declarations, in the app's order", () => {
    expect(sqlList(/fixture_stream_sessions s where s\.state in \(([^)]*)\)/)).toEqual(ACTIVE_STATES);
    expect(sqlList(/b\.state in \(([^)]*)\)/)).toEqual(YOUTUBE_OPEN_STATES);
    expect(RECORDING_SPREADS_TERMINAL, "RECORDING_STATES still spreads TERMINAL_STATES").toBe(true);
    expect(sqlList(/s\.destination_kind = 'seazn' and s\.state in \(([^)]*)\)/)).toEqual(RECORDING_STATES);
    expect(RECORDING_LITERAL).toEqual(["live", "ending"]);
    // The playable list is asked in THREE places (the external-play arm, the pre-mint arm and the close arm); each carries the app's own list.
    const playable = sqlLists(/f\.status in \(([^)]*)\)/);
    expect(playable.length, "the playable list appears in all three online-board arms").toBe(3);
    for (const list of playable) expect(list).toEqual(PLAYABLE_FIXTURE_STATUSES);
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
      [/where f\.status in \$\{sql\(PLAYABLE_STATUSES as string\[\]\)\} and \(ep\.fixture_id is null or \(ep\.status = 'pending' and ep\.challenge_id is null and ep\.game_no = 1\)\)/],
    ],
    // the time limit of an extra game: the candidates' own rule, and the moment each is due
    "extra-game-time": [
      "usecases/external-play/sweep/extra-game-time.ts",
      [
        /ep\.ready_by \+ case when ep\.home_ready_at is not null and ep\.away_ready_at is not null then \$\{EXTRA_GAME_CREATE_GIVE_UP_MS\}::int else 0 end \* interval '1 millisecond' as due_at/,
        /where ep\.game_no > 1 and ep\.status = 'pending' and ep\.challenge_id is null \$\{orgScope\(pass\)\}\) waiting where due_at <= clock_timestamp\(\)/,
      ],
    ],
    // ...and the no-show close (sweep/close-pass.ts) asks the very same select, then the board's own window, then the guard
    "close-boards": [
      "usecases/external-play/sweep/no-show.ts",
      [
        /not exists \(select 1 from score_events se where se\.fixture_id = f\.id and se\.idempotency_key = \$\{NO_SHOW_KEY_PREFIX\} \|\| f\.id::text\)/,
        /const NO_SHOW_KEY_PREFIX = "extplay-noshow:";/,
      ],
    ],
    "close-boards-guard": ["usecases/external-play/guard.ts", [/and d\.status not in \('setup', 'scheduled'\)/]],
    "close-boards-rank": [
      "external-play/round-open.ts",
      [/select count\(\*\)::int from fixtures rk where rk\.stage_id = f\.stage_id and rk\.round_no = f\.round_no and \(rk\.seq_in_round, rk\.id\) < \(f\.seq_in_round, f\.id\)/],
    ],
    "mint-retry-candidates": [
      "usecases/external-play/sweep/mint-retry.ts",
      [/where f\.status in \$\{sql\(PLAYABLE_STATUSES as string\[\]\)\} and \(ep\.fixture_id is null or \(ep\.status = 'pending' and ep\.challenge_id is null and ep\.game_no = 1 and ep\.create_sent_at is null\)\)/],
    ],
    "bridge-strays": ["usecases/external-play/sweep/close-strays.ts", [/ep\.status = 'finished' and ep\.challenge_id is null and ep\.create_sent_at is not null and ep\.strays_closed_at is null/]],
    "teardown-open": ["usecases/external-play/sweep/teardown.ts", [/where m\.ended_at is null \$\{orgScope\(pass\)\} order by m\.created_at/]],
    "meetings-open": ["usecases/external-play/sweep/camera-evidence.ts", [/where m\.ended_at is not null and m\.camera_evidence_at is null/]],
    "arbiter-watches": ["usecases/external-play/sweep/arbiter-revoke.ts", [/where vp\.preset = 'arbiter' and vp\.removed_at is null/]],
    "rooms-to-end": ["usecases/external-play/sweep/teardown.ts", [/from video_rooms_to_end r where true/]],
    "online-boards": ["usecases/external-play/guard.ts", [/d\.sport_key = 'boardgame' and coalesce\(d\.config->>'onlinePlay', 'off'\) = 'lichess'/]],
    // A board of the sweep is a PAIRED one. The two candidate selects that read `fixtures` with no bridge row to start from: no-show's
    // (sweep/no-show.ts noShowCandidates) names no entrant, but its ACTION loads the board through the guard and returns on a board with
    // no pairing; the mint retry's stranded arm (sweep/mint-retry.ts retryCandidates) names both entrants itself. The guard is the one rule.
    "online-boards-paired": [
      "usecases/external-play/guard.ts",
      [/where f\.id = \$\{fixtureId\} and \$\{onlinePlayBoardWhere\(\)\} and f\.home_entrant_id is not null and f\.away_entrant_id is not null/],
    ],
    "mint-retry-paired": [
      "usecases/external-play/sweep/mint-retry.ts",
      [/and f\.home_entrant_id is not null and f\.away_entrant_id is not null and \$\{onlinePlayBoardWhere\(\)\}/],
    ],
    "no-show-paired": ["usecases/external-play/sweep/no-show.ts", [/const f = await loadOnlinePlayFixture\(c\.fixtureId\); if \(!f\) return;/]],
    // the pre-mint pass's own rule, which the sweep's candidates do NOT share: a completed division is never pre-minted. The migration repeats
    // EVERY conjunct of it (the test below reads them out of premint.ts); this marker pins the camera and the completed ones where they are said.
    "premint-boards": ["usecases/external-play/premint.ts", [/and d\.status <> 'completed' and coalesce\(s\.camera_policy, d\.camera_policy, c\.camera_policy\) <> 'off'/]],
    // a SIDE is wanted when it has no room on file, whatever that row is (premintCandidates)
    "premint-sides": ["usecases/external-play/premint.ts", [/not exists \(select 1 from fixture_video_meetings m where m\.fixture_id = b\.id and m\.side = sd\.side\)/]],
    // the camera ladder the pre-mint's rule spells in SQL: the nearest set level wins (stage, then division, then the competition)
    "camera-ladder": ["external-play/camera-policy.ts", [/return a\.stage \?\? a\.division \?\? a\.competition \?\? "off"/]],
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
    "extra-game-time": BRIDGE_PENDING,
    "close-boards": /not exists \(select 1 from \$\{flyway:defaultSchema\}\.score_events se where se\.fixture_id = f\.id and se\.idempotency_key = 'extplay-noshow:' \|\| f\.id::text\)/,
    "close-boards-guard": /and coalesce\(d\.config->>'onlinePlay', 'off'\) = 'lichess' and d\.status not in \('setup', 'scheduled'\) and f\.status in/,
    "close-boards-rank": /select count\(\*\)::int from \$\{flyway:defaultSchema\}\.fixtures rk where rk\.stage_id = f\.stage_id and rk\.round_no = f\.round_no and \(rk\.seq_in_round, rk\.id\) < \(f\.seq_in_round, f\.id\)/,
    "bridge-strays": BRIDGE_STRAYS,
    "teardown-open": /fixture_video_meetings m where m\.ended_at is null or m\.camera_evidence_at is null/,
    "meetings-open": /m\.ended_at is null or m\.camera_evidence_at is null/,
    "arbiter-watches": /vp\.preset = 'arbiter' and vp\.removed_at is null/,
    "rooms-to-end": /from \$\{flyway:defaultSchema\}\.video_rooms_to_end\)/,
    // external-play's online-boards half: a division of the online-play boardgame rule holding a PLAYABLE fixture with BOTH entrants set. No
    // division status, no start time, no round open: the sweep's selects ask none of them of a paired board (the tests below hold each).
    "online-boards": /online_boards := exists \(select 1 from \$\{flyway:defaultSchema\}\.divisions d where d\.sport_key = 'boardgame' and coalesce\(d\.config->>'onlinePlay', 'off'\) = 'lichess' and exists \(select 1 from \$\{flyway:defaultSchema\}\.fixtures f where f\.division_id = d\.id and f\.status in \('scheduled', 'in_play'\) and f\.home_entrant_id is not null and f\.away_entrant_id is not null\)\);/,
    // (the three `*-paired` markers above have no SQL fragment of their own: their migration half IS the arm above, and the tests below)
    // the pre-mint's own board rule, repeated conjunct by conjunct (the test below), and a side without a room
    "premint-boards": /'external-play-premint', premint_boards,/,
    "premint-sides": /\(not exists \(select 1 from \$\{flyway:defaultSchema\}\.fixture_video_meetings m where m\.fixture_id = f\.id and m\.side = 'home'\) or not exists \(select 1 from \$\{flyway:defaultSchema\}\.fixture_video_meetings m where m\.fixture_id = f\.id and m\.side = 'away'\)\)/,
    "outbox-due": /\(o\.status = 'queued' and o\.next_attempt_at <= now\(\)\) or \(o\.status = 'queued' and o\.expires_at <= now\(\)\) or \(o\.status = 'sending' and o\.lease_until < now\(\)\)/,
  };
  it("every arm names, in a marker, the app statement it mirrors, that statement is still in the app, and the arm is in the migration", () => {
    // Every fragment names a marker (one without one would never be read), and the number checked is the number DECLARED: counted from the two
    // tables, never typed, so adding an arm moves the expectation with it and a loop that skips a row cannot pass on a stale floor.
    for (const arm of Object.keys(SQL_ARMS)) expect(MARKERS[arm], `the SQL fragment "${arm}" has a marker, so it is read`).toBeDefined();
    const declaredApp = Object.values(MARKERS).reduce((n, [, res]) => n + res.length, 0);
    const declaredSql = Object.keys(SQL_ARMS).length;
    expect(declaredApp, "anti-vacuity: app statements are declared").toBeGreaterThan(0);
    expect(declaredSql, "anti-vacuity: migration fragments are declared").toBeGreaterThan(0);
    let checkedApp = 0;
    let checkedSql = 0;
    for (const [arm, [file, res]] of Object.entries(MARKERS)) {
      for (const re of res) {
        expect(app(file), `${arm}: ${re}`).toMatch(re);
        checkedApp++;
      }
      const sqlArm = SQL_ARMS[arm];
      if (sqlArm) {
        expect(FLAT, `${arm} in the migration`).toMatch(sqlArm);
        checkedSql++;
      }
    }
    expect({ checkedApp, checkedSql }, `statements checked (${declaredApp} app statements, ${declaredSql} migration fragments)`).toEqual({ checkedApp: declaredApp, checkedSql: declaredSql });
  });

  it("external-play and the pre-mint ask DIFFERENT things of a division's status: the sweep's candidates never name `completed`, the pre-mint's rule does, and so do the two keys", () => {
    // The positive half: the pre-mint rule names it (the marker above), so the negatives below are not vacuous.
    expect(app("usecases/external-play/premint.ts")).toMatch(/d\.status <> 'completed'/);
    // The sweep's three online-board candidate sources: no-show, mint retry (retryCandidates), and the guard's onlinePlayBoardWhere.
    for (const file of ["usecases/external-play/sweep/no-show.ts", "usecases/external-play/sweep/mint-retry.ts", "usecases/external-play/guard.ts"]) {
      expect(app(file), `${file} asks no completed-division question`).not.toMatch(/completed/);
    }
    // The migration: ONE use of the clause, in the pre-mint's arm; the external-play arm asks no division status at all.
    expect([...FLAT.matchAll(/d\.status <> 'completed'/g)].length, "the clause appears once, in the pre-mint's arm").toBe(1);
    expect(armOf("premint_boards")).toMatch(/d\.status <> 'completed'/);
    expect(armOf("online_boards"), "the external-play arm asks no division status").not.toMatch(/d\.status/);
    expect(FLAT).toMatch(/'external-play-premint', premint_boards,/);
    expect(FLAT).toMatch(/or online_boards, 'external-play-close', close_boards or close_tables or extra_games, 'external-play-premint'/);
  });

  // V571, the external-play arm. The per-select finding that licenses dropping a placeholder from it (and nothing else):
  //   no_show      sweep/no-show.ts noShowCandidates  reads fixtures (join stage_round_opens: an OPENED round) with no bridge row required; names no
  //                entrant, no start time. Its ACTION loads the board through the guard (loadOnlinePlayFixture: both entrants) and RETURNS on a
  //                board with no pairing (marker `no-show-paired`), so an unpaired fixture is selected and never acted on.
  //   mint_retry   sweep/mint-retry.ts retryCandidates  arm 1 (a throttled create) needs a bridge row's marker; arm 2 (stranded) names both entrants
  //                and the online-board rule itself (marker `mint-retry-paired`).
  //   every other job (close_unplayable, reconcile, close_strays; teardown, camera_evidence, arbiter_*; the parked rooms) starts from a bridge,
  //   a room, a participant or a parked row, never from a fixture alone (the markers above hold each statement where it is said).
  // No job's select asks a start time, a division status, or that the round be open of a PAIRED board; the arm asks none of them either.
  it("the external-play online-boards arm: the division half of the online-board rule, a playable fixture with BOTH entrants set, and nothing more", () => {
    const arm = armOf("online_boards");
    for (const c of ONLINE_DIVISION_CONJUNCTS) expect(arm, `the app's division rule: ${c}`).toContain(c);
    expect(arm).toContain(`f.status in (${PLAYABLE_FIXTURE_STATUSES.map((s) => `'${s}'`).join(", ")})`);
    expect(arm, "both seats set: a placeholder (TBD vs TBD) is no board").toContain("f.home_entrant_id is not null and f.away_entrant_id is not null");
    // A paired board is a board whether or not it has a time, its round is open, or it is scheduled or in play. Each of these would narrow it.
    for (const narrower of [/scheduled_at/, /stage_round_opens/, /\bd\.status\b/, /camera_policy/, /division_online_packages/, /fixture_video_meetings/, /\bstages\b/, /ext_key/]) {
      expect(arm, `the external-play arm does not ask ${narrower}`).not.toMatch(narrower);
    }
    // ...because no select of the sweep that reads a fixture alone asks it either (the positive pair: the guard's own SELECT does name the column,
    // so the matcher can see it).
    expect(app("usecases/external-play/guard.ts")).toMatch(/scheduled_at/);
    for (const file of ["usecases/external-play/sweep/no-show.ts", "usecases/external-play/sweep/mint-retry.ts"]) {
      expect(app(file), `${file}: a board needs no start time to be swept`).not.toMatch(/scheduled_at/);
    }
  });

  it("the pre-mint arm is the pre-mint pass's own candidate rule: the division half, every conjunct of premintBoardWhere, and a side with no room", () => {
    // Spelled as the app spells it, so the schema qualifier is the one difference and it is taken off.
    const arm = armOf("premint_boards").replaceAll("${flyway:defaultSchema}.", "");
    let checked = 0;
    for (const c of [...ONLINE_DIVISION_CONJUNCTS, ...PREMINT_BOARD_CONJUNCTS]) {
      expect(arm, `the pre-mint arm repeats the app's conjunct: ${c}`).toContain(c);
      checked++;
    }
    expect(checked, "conjuncts checked: 2 of the division half + 7 of premintBoardWhere").toBe(9);
    // the side rule (premintCandidates): a board is a candidate while EITHER side has no room on file, whatever that row is
    expect(arm).toMatch(/\(not exists \(select 1 from fixture_video_meetings m where m\.fixture_id = f\.id and m\.side = 'home'\) or not exists \(select 1 from fixture_video_meetings m where m\.fixture_id = f\.id and m\.side = 'away'\)\)/);
    // what the DATABASE cannot see, and therefore leaves out (a superset, never narrower): EXTERNAL_PLAY_PREMINT, the club's PostHog offer, a
    // billing freeze (frozenCompetitionIds), the open check-in window (EXTERNAL_PLAY_WINDOW_DEFER, an env flag: closing on it would strand
    // work wherever the flag is off), and the pass's call cap.
    expect(app("usecases/external-play/premint.ts")).toMatch(/EXTERNAL_PLAY_PREMINT !== "1"/);
    expect(app("external-play/round-open.ts")).toMatch(/EXTERNAL_PLAY_WINDOW_DEFER !== "0"/);
    expect(arm).not.toMatch(/now\(\)|frozen_at is null|window/i);
  });

  it("V571 changes ONLY the online-boards statement: the guard, the returned object and the grants are V570's, byte for byte (comments aside)", () => {
    const code = (file: string): string =>
      readFileSync(file, "utf8").replace(/^\s*--.*$/gm, "").replace(/comment on function[\s\S]*?;\s*$/m, "").replace(/\s+/g, " ");
    // The PAIR (V570, V571): V571 is the first redefinition after V570, whatever number a rebase gives it. A later V572 is another pair and
    // owes its own claim; comparing V570 with the LATEST would make this test false the day V572 touches anything else.
    expect(GATE_MIGRATIONS[0]!.file, "the family starts at the merged V570").toBe(V570_FILE);
    const v571 = GATE_MIGRATIONS[1]!;
    expect(v571.file, "V571 is a later file than V570").not.toBe(V570_FILE);
    expect(v571.version, "V571 is a later version than V570").toBeGreaterThan(GATE_MIGRATIONS[0]!.version);
    const older = code(V570_FILE);
    const latest = code(v571.file);
    expect(older, "the witness is a different file").not.toBe(latest);
    // head: the function's signature, declarations and the owner guard; tail: the returned object and everything after (the grants and the comment)
    const split = (c: string): { head: string; middle: string; tail: string } => {
      const guardEnd = c.indexOf("end if;") + "end if;".length;
      const ret = c.indexOf("return jsonb_build_object(");
      expect(guardEnd, "the owner guard is in the function").toBeGreaterThan("end if;".length);
      expect(ret, "the returned object is in the function").toBeGreaterThan(guardEnd);
      return { head: c.slice(0, guardEnd), middle: c.slice(guardEnd, ret), tail: c.slice(ret) };
    };
    const a = split(older);
    const b = split(latest);
    expect(b.head, "signature, declarations and the owner guard").toBe(a.head);
    expect(b.tail, "the returned object (every key's arm), the grants and the ACL loop").toBe(a.tail);
    expect(b.middle, "the one statement that moved").not.toBe(a.middle);
    expect(b.middle.length, "...and it is there").toBeGreaterThan(200);
  });

  // V601 (owner 2026-12-22: a board closes about 30 s after its check-in ends). The close arm copies window.ts in SQL, so its numbers are held
  // to window.ts here and its arithmetic, over real boards, in the database half below.
  it("the close arm: the online-board rule of a STARTED division, a paired playable board with no game on file, and window.ts's own numbers", () => {
    const arm = armOf("close_boards");
    for (const c of ONLINE_DIVISION_CONJUNCTS) expect(arm, `the app's division rule: ${c}`).toContain(c);
    expect(arm).toContain(`f.status in (${PLAYABLE_FIXTURE_STATUSES.map((s) => `'${s}'`).join(", ")})`);
    expect(arm).toContain("f.home_entrant_id is not null and f.away_entrant_id is not null");
    expect(arm, "no game on file, and not a wait for an extra game: the candidate select's own bridge rule").toContain("(ep.fixture_id is null or (ep.status = 'pending' and ep.challenge_id is null and ep.game_no = 1))");
    // the numbers, each where it is used, and no other number of any size (0 and 1 are the case's arms and the interval's unit)
    expect(arm, "DEADLINE_AFTER_MS, plus the board's extension").toContain(`(${DEADLINE_AFTER_MS} + coalesce(ep.checkin_extra_ms, 0) + case when o.staggered then ${CHECKIN_BATCH_GAP_MS} * (`);
    expect(arm, "CHECKIN_BATCH_SIZE").toContain(`(f.seq_in_round, f.id)) / ${CHECKIN_BATCH_SIZE}) else 0 end)`);
    expect(arm, "NO_SHOW_CLOSE_AFTER_MS to NO_SHOW_CLOSE_WITHIN_MS").toContain(`between interval '${NO_SHOW_CLOSE_AFTER_MS} milliseconds' and interval '${NO_SHOW_CLOSE_WITHIN_MS} milliseconds'`);
    expect(arm, "no deadline is before the stamp plus DEADLINE_AFTER_MS").toContain(`o.opened_at <= now() - interval '${DEADLINE_AFTER_MS} milliseconds'`);
    const oldest = ROUND_WINDOW_SCAN_LOOKBACK_MS + NO_SHOW_CLOSE_WITHIN_MS;
    expect(arm, "the oldest round a board that still counts can be in").toContain(`o.opened_at >= now() - interval '${oldest} milliseconds'`);
    const numbers = [...arm.matchAll(/\b\d+\b/g)].map((m) => Number(m[0])).filter((n) => n > 1);
    expect(numbers.sort((a, b) => a - b)).toEqual([CHECKIN_BATCH_SIZE, CHECKIN_BATCH_GAP_MS, DEADLINE_AFTER_MS, DEADLINE_AFTER_MS, NO_SHOW_CLOSE_AFTER_MS, NO_SHOW_CLOSE_WITHIN_MS, oldest].sort((a, b) => a - b));
    // the bound leaves room for what it must not cut off: a board the check-in line holds until its cap
    expect(NO_SHOW_CLOSE_WITHIN_MS).toBeGreaterThan(LINE_DEADLINE_GRACE_MS);
  });

  it("the owed-table arm: the stages stage-settle.ts stores, the no-show's own ledger key, not settled yet, for the close's own half an hour", () => {
    const arm = armOf("close_tables");
    expect(arm).toContain(`s.kind in (${[...REAL_TABLE_KINDS].map((k) => `'${k}'`).join(", ")})`);
    expect(arm).toContain("se.idempotency_key = 'extplay-noshow:' || f.id::text");
    expect(arm).toContain("ep.table_settled_at is null");
    expect(arm, "taken back: the void stored the table").toContain("v where v.fixture_id = se.fixture_id and v.voids_event_id = se.id)");
    expect(arm).toContain(`se.recorded_at >= now() - interval '${NO_SHOW_CLOSE_WITHIN_MS} milliseconds'`);
    expect(arm).toContain(`o.opened_at >= now() - interval '${ROUND_WINDOW_SCAN_LOOKBACK_MS + NO_SHOW_CLOSE_WITHIN_MS} milliseconds'`);
  });

  it("V601 changes ONLY the close: without its column, its two variables, their statements and its key the function is V571's, byte for byte (comments aside)", () => {
    const code = (file: string): string =>
      readFileSync(file, "utf8").replace(/^\s*--.*$/gm, "").replace(/comment on function[\s\S]*?;\s*$/m, "").replace(/\s+/g, " ").trim();
    const i = GATE_MIGRATIONS.findIndex((m) => m.file.endsWith("__stream_cron_gate_close_boards.sql"));
    expect(i, "the close's migration is a later member of the family").toBeGreaterThan(1);
    const close = code(GATE_MIGRATIONS[i]!.file);
    let rest = close;
    for (const own of [
      /^set local lock_timeout = '5s'; /, /^alter table \S+ add column if not exists table_settled_at timestamptz; /, /^comment on column .*?'; /,
      / close_boards boolean;/, / close_tables boolean;/, / close_boards := exists \(.*?\);/, / close_tables := exists \(.*?\);/,
      / 'external-play-close', close_boards or close_tables,/,
    ]) {
      expect(rest, `${own} is in V601`).toMatch(own);
      rest = rest.replace(own, "");
    }
    expect(rest).toBe(code(GATE_MIGRATIONS[i - 1]!.file));
  });

  it("the extra-game arm: a waiting extra game, due at its players' limit or at the server's, for the close's own half an hour, and no other number", () => {
    const arm = armOf("extra_games");
    expect(arm).toContain("where ep.game_no > 1 and ep.status = 'pending' and ep.challenge_id is null and now() - (ep.ready_by + case");
    expect(arm, "both ready: the server's time to make their game").toContain(
      `when ep.home_ready_at is not null and ep.away_ready_at is not null then interval '${EXTRA_GAME_CREATE_GIVE_UP_MS} milliseconds' else interval '0 milliseconds' end)`,
    );
    expect(arm, "for the half hour the close pass itself looks").toContain(`between interval '0 milliseconds' and interval '${NO_SHOW_CLOSE_WITHIN_MS} milliseconds'`);
    expect(app("usecases/external-play/sweep/close-pass.ts"), "the pass's own bound").toContain("(await dueExtraGames(pass)).filter((c) => c.overForMs <= NO_SHOW_CLOSE_WITHIN_MS)");
    const numbers = [...arm.matchAll(/\b\d+\b/g)].map((m) => Number(m[0])).filter((n) => n > 1);
    expect(numbers.sort((a, b) => a - b)).toEqual([EXTRA_GAME_CREATE_GIVE_UP_MS, NO_SHOW_CLOSE_WITHIN_MS].sort((a, b) => a - b));
  });

  it("V601 changes ONLY that: without its variable, its statement, its half of the key and the main-game conjunct the function is the one before it, byte for byte (comments aside)", () => {
    const code = (file: string): string =>
      readFileSync(file, "utf8").replace(/^\s*--.*$/gm, "").replace(/comment on function[\s\S]*?;\s*$/m, "").replace(/\s+/g, " ").trim();
    const i = GATE_MIGRATIONS.findIndex((m) => m.file.endsWith("__stream_cron_gate_extra_games.sql"));
    expect(i, "a later member of the family than the close").toBeGreaterThan(2);
    // What V598 did before its function, once: the column.
    const before = code(GATE_MIGRATIONS[i - 1]!.file);
    let rest = code(GATE_MIGRATIONS[i]!.file);
    for (const [own, was] of [
      [/ extra_games boolean;/, ""], [/ extra_games := exists \(.*?\);/, ""], [/ or extra_games,/, ","],
      [/ep\.challenge_id is null and ep\.game_no = 1\)/, "ep.challenge_id is null)"],
    ] as const) {
      expect([...rest.matchAll(new RegExp(own.source, "g"))].length, `${own} is in V601, once`).toBe(1);
      rest = rest.replace(own, was);
    }
    expect(rest).toBe(before.slice(before.indexOf("create or replace function")));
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
    extra_game_time: ["extra-game-time"],
    mint_retry: ["mint-retry-candidates", "online-boards"],
    teardown: ["teardown-open", "rooms-to-end"],
    reconcile: ["bridge-reconcile"],
    camera_evidence: ["meetings-open"],
    arbiter_revoke: ["arbiter-watches"],
    close_strays: ["bridge-strays"],
  };
  it("every job of the external-play sweep (SWEEP_JOBS) is covered by at least one arm whose app statement and SQL are both still there; the table is exhaustive and has no extra row", () => {
    expect(SWEEP_JOBS.length, "anti-vacuity: the app's sweep declares jobs (10 at the time of writing)").toBeGreaterThan(0);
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
      ["arbiter-watches", "bridge-reconcile", "bridge-strays", "bridge-unplayable", "extra-game-time", "meetings-open", "mint-retry-candidates", "no-show-candidates", "online-boards", "rooms-to-end", "teardown-open"],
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

/** The function, from the FILE (the latest definition unless a case hands another), installed in the transaction: what the tests judge is
 *  this text, not what a migrate once applied. */
const installFunction = (tx: Tx, text: string = MIGRATION) => tx.unsafe(text.replaceAll("${flyway:defaultSchema}", SANDBOX));

/**
 * A rolled-back transaction on an EMPTY gate: a sandbox schema of empty copies of the 16 tables (columns, defaults, CHECKs and indexes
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
async function callGate(tx: Tx, keys: readonly GateKey[] = GATE_KEYS): Promise<Gate> {
  const [r] = await tx.unsafe(`select "${SANDBOX}".cron_gate() as g`);
  const g = r!.g as Record<string, unknown>;
  expect(Object.keys(g).sort(), "the answer carries exactly the Worker's keys").toEqual([...keys].sort());
  for (const k of keys) expect(typeof g[k], `${k} is a boolean`).toBe("boolean");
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
/** A division as the pre-mint's rule reads it: the competition (its camera policy), the division (status, sport, config, camera policy), ONE
 *  stage, and the division's online package. Defaults make it a division the pre-mint WANTS (started, camera optional, package paid): a
 *  case changes exactly the one thing it is about. */
interface DivisionOpts {
  division?: string;
  sport?: string;
  config?: Record<string, unknown>;
  /** The competition's camera policy (the last level of the ladder: stage, then division, then competition). */
  camera?: string;
  divisionCamera?: string | null;
  stageCamera?: string | null;
  stageKind?: string;
  /** The live online package: paid or frozen are the two states that can open a round; `none` is no package row at all. */
  pkg?: "paid" | "frozen" | "unpaid" | "refunded" | "none";
}
interface Division {
  id: string;
  stageId: string;
  orgId: string;
}
async function seedDivision(tx: Tx, o: DivisionOpts = {}): Promise<Division> {
  const orgId = uid();
  const [c] = await tx<{ id: string }[]>`
    insert into competitions (org_id, name, slug, camera_policy) values (${orgId}, 'c', ${"c-" + uid()}, ${o.camera ?? "optional"}) returning id`;
  const [d] = await tx<{ id: string }[]>`
    insert into divisions (competition_id, org_id, name, slug, sport_key, variant_key, config, module_version, status, camera_policy)
    values (${c!.id}, ${orgId}, 'd', ${"d-" + uid()}, ${o.sport ?? "boardgame"}, 'standard', ${tx.json((o.config ?? { onlinePlay: "lichess" }) as never)}, '1', ${o.division ?? "active"}, ${o.divisionCamera ?? null})
    returning id`;
  const [s] = await tx<{ id: string }[]>`
    insert into stages (division_id, org_id, seq, kind, name, camera_policy) values (${d!.id}, ${orgId}, 1, ${o.stageKind ?? "swiss"}, 's', ${o.stageCamera ?? null}) returning id`;
  const pkg = o.pkg ?? "paid";
  if (pkg !== "none") {
    const paid = pkg === "paid" || pkg === "refunded";
    await tx`
      insert into division_online_packages (org_id, division_id, division_name, size, cameras_paid, credits_paid, paid_at, paid_by, frozen_at, refunded_at, credits_refunded)
      values (${orgId}, ${d!.id}, 'd', 16, ${paid ? false : null}, ${paid ? 16 : 0}, ${at(tx, paid ? "now" : null)}, ${paid ? uid() : null},
              ${at(tx, pkg === "frozen" ? "now" : null)}, ${at(tx, pkg === "refunded" ? "now" : null)}, ${pkg === "refunded" ? 16 : 0})`;
  }
  return { id: d!.id, stageId: s!.id, orgId };
}
interface FixtureOpts {
  /** The fixture's status. Default `scheduled`. */
  fixture?: string;
  /** Which seats are filled: both (a real pairing), none (a TBD-vs-TBD placeholder: 'Awaiting draw'), home only or away only. Default both. */
  seats?: "both" | "none" | "home" | "away";
  /** A start time. Default none: an online round has none until its open (the live shape), and a board needs none to be played. */
  at?: boolean;
  round?: number;
  /** The round's open (a `stage_round_opens` row): the round is OPEN and its window has started. */
  roundOpen?: boolean;
  extKey?: string | null;
  /** The sides that already have a room on file. Each is an ENDED, camera-settled room, so it asks nothing of external-play's rooms arms and
   *  only the pre-mint's own "a side with no room" is under test. */
  rooms?: ("home" | "away")[];
  /** The sides that have a room on file which is NOT yet ended (what the pre-mint pass leaves behind for a board until its round is played
   *  out): external-play's own room arm (teardown) is open on each, whatever the fixture is. */
  liveRooms?: ("home" | "away")[];
}
let fixtureNo = 0;
async function seedFixture(tx: Tx, d: Division, o: FixtureOpts = {}): Promise<string> {
  const seats = o.seats ?? "both";
  const round = o.round ?? 1;
  fixtureNo += 1;
  const [f] = await tx<{ id: string }[]>`
    insert into fixtures (stage_id, division_id, org_id, round_no, seq_in_round, fixture_no, status, home_entrant_id, away_entrant_id, scheduled_at, ext_key)
    values (${d.stageId}, ${d.id}, ${d.orgId}, ${round}, ${fixtureNo}, ${fixtureNo}, ${o.fixture ?? "scheduled"},
            ${seats === "none" || seats === "away" ? null : uid()}, ${seats === "both" || seats === "away" ? uid() : null}, ${o.at ? FUTURE : null}, ${o.extKey ?? null})
    returning id`;
  if (o.roundOpen) {
    await tx`insert into stage_round_opens (stage_id, org_id, round_no, opened_by) values (${d.stageId}, ${d.orgId}, ${round}, ${uid()}) on conflict (stage_id, round_no) do nothing`;
  }
  for (const side of o.rooms ?? []) {
    await tx`
      insert into fixture_video_meetings (fixture_id, org_id, meeting_id, side, ended_at, camera_evidence_at)
      values (${f!.id}, ${d.orgId}, ${"m-" + uid()}, ${side}, ${PAST}, ${PAST})`;
  }
  for (const side of o.liveRooms ?? []) {
    await tx`
      insert into fixture_video_meetings (fixture_id, org_id, meeting_id, side, ended_at, camera_evidence_at)
      values (${f!.id}, ${d.orgId}, ${"m-" + uid()}, ${side}, null, null)`;
  }
  return f!.id;
}
/** One board: a division (as `seedDivision` makes it) with ONE fixture. */
async function seedBoard(tx: Tx, o: DivisionOpts & FixtureOpts = {}): Promise<void> {
  await seedFixture(tx, await seedDivision(tx, o), o);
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
const CL: GateKey = "external-play-close";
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

// ─── V571: a placeholder is not a board; the pre-mint arm is the pre-mint's own rule ────────────────────────────────────────
//
// The two keys the online-boards scan feeds, and what each may ask (the findings, per candidate select, are in the migration's header):
//  - external-play: a board is a PAIRED playable fixture of an online division. Nothing else is asked of it: not a start time (an online
//    round has none until it is opened), not whether its round is open yet, not the division's status. A TBD-vs-TBD placeholder is no board:
//    the app cannot score it, finish it, mint it a game or rule a no-show on it.
//  - the pre-mint: premint.ts's own candidate rule. It DOES want a placeholder of a started division (an "unadopted" room, adopted by the
//    first claim on the paired board), until each side has a room; so a placeholder alone does open the pre-mint, by design, where the
//    division is started, the camera is on, the package is paid and its round has never been opened.
const SWISS_ROUND_2 = 2;
/** A bye shell the app itself calls one (premise-checked where it is used), and a board key it does not. */
const BYE_SHELL_KEY = "sw-r2-bye";
const BOARD_KEY = "sw-r2-b1";
const PAIRING: Case[] = [
  // ── external-play: a paired board is a board, with or without a time, round open or not, scheduled or in play
  { name: "a paired board, no start time, its round never opened: external-play and the pre-mint", seed: (tx) => seedBoard(tx, {}), open: [EP, PM] },
  { name: "a paired board WITH a start time: the same", seed: (tx) => seedBoard(tx, { at: true }), open: [EP, PM] },
  { name: "a paired board in play, no start time: the same", seed: (tx) => seedBoard(tx, { fixture: "in_play" }), open: [EP, PM] },
  { name: "a paired board of an OPEN round, no start time: external-play stays open (no-show, mint retry), the pre-mint is done with it", seed: (tx) => seedBoard(tx, { roundOpen: true }), open: [EP] },
  { name: "a paired in-play board of an OPEN round, no start time: external-play", seed: (tx) => seedBoard(tx, { roundOpen: true, fixture: "in_play" }), open: [EP] },
  { name: "a paired board of an open round WITH a start time: external-play", seed: (tx) => seedBoard(tx, { roundOpen: true, at: true }), open: [EP] },
  // ── external-play: a placeholder is NOT a board
  { name: "ONLY a TBD-vs-TBD placeholder (no entrants, no start time) of a started division, its camera off: nothing is open", seed: (tx) => seedBoard(tx, { seats: "none", camera: "off" }), open: [] },
  { name: "ONLY a TBD-vs-TBD placeholder, its camera ON, no room yet: external-play is CLOSED, the pre-mint's own rule still wants it (an unadopted room)", seed: (tx) => seedBoard(tx, { seats: "none" }), open: [PM] },
  { name: "that placeholder once both its rooms are made: nothing is open", seed: (tx) => seedBoard(tx, { seats: "none", rooms: ["home", "away"] }), open: [] },
  { name: "that placeholder with ONE room made: the other side is still wanted by the pre-mint", seed: (tx) => seedBoard(tx, { seats: "none", rooms: ["home"] }), open: [PM] },
  { name: "a paired board once both its rooms are made: external-play stays open, the pre-mint has nothing left", seed: (tx) => seedBoard(tx, { rooms: ["home", "away"] }), open: [EP] },
  { name: "a paired board with ONE room made: the pre-mint still wants the other side", seed: (tx) => seedBoard(tx, { rooms: ["away"] }), open: [EP, PM] },
  { name: "a placeholder in an in-play status (the app can still not score it): external-play closed", seed: (tx) => seedBoard(tx, { seats: "none", fixture: "in_play", camera: "off" }), open: [] },
  { name: "a board with ONE seat filled is no pairing: external-play closed (the pre-mint of a started division still wants it)", seed: (tx) => seedBoard(tx, { seats: "home" }), open: [PM] },
  // the other seat alone: a clause that asked only the AWAY seat would pass the case above, and one that asked only the HOME seat passes this one
  { name: "a board with only the AWAY seat filled (home empty) is no pairing either: external-play closed, the pre-mint wants it", seed: (tx) => seedBoard(tx, { seats: "away" }), open: [PM] },
  { name: "the same away-only board with the camera OFF: nothing is open", seed: (tx) => seedBoard(tx, { seats: "away", camera: "off" }), open: [] },
  // KNOWN LIMIT (documented in apps/cron-worker/README.md, left as is by the owner): a room the pre-mint pass made for a placeholder is unended until
  // its round is played out, and an unended room is external-play's OWN arm (teardown). So the key stays true through the ROOM arm, not through a board.
  { name: "KNOWN LIMIT: a placeholder whose pre-minted rooms (both sides) are not yet ended: external-play stays open (the room arm), the pre-mint has nothing left", seed: (tx) => seedBoard(tx, { seats: "none", liveRooms: ["home", "away"] }), open: [EP] },
  { name: "KNOWN LIMIT: a placeholder with ONE unended room: external-play (the room arm) and the pre-mint (the other side has none)", seed: (tx) => seedBoard(tx, { seats: "none", liveRooms: ["home"] }), open: [EP, PM] },
  // (its twin, the same placeholder once both rooms are ended and settled, is "that placeholder once both its rooms are made" above: nothing open)
  { name: "a placeholder of a division still in setup: nothing (the pre-mint serves only a started division, or a paired board)", seed: (tx) => seedBoard(tx, { seats: "none", division: "setup" }), open: [] },
  { name: "a paired board of a division still in setup: external-play and the pre-mint (the paired round-1 board a Swiss pairs before Start)", seed: (tx) => seedBoard(tx, { division: "setup" }), open: [EP, PM] },
  { name: "an unseated Swiss bye shell: the pre-mint refuses it, external-play never had it", seed: (tx) => seedBoard(tx, { seats: "none", extKey: BYE_SHELL_KEY }), open: [] },
  { name: "the same placeholder under a board key (not a bye shell): the pre-mint wants it", seed: (tx) => seedBoard(tx, { seats: "none", extKey: BOARD_KEY }), open: [PM] },
  { name: "a placeholder of a COMPLETED division: nothing", seed: (tx) => seedBoard(tx, { seats: "none", division: "completed" }), open: [] },
  // ── the pre-mint's package rule: a live package that is paid or frozen
  { name: "package paid: the pre-mint wants the paired board", seed: (tx) => seedBoard(tx, { pkg: "paid" }), open: [EP, PM] },
  { name: "package frozen (a round opened before, or the backfill's grandfathered row): the pre-mint wants it", seed: (tx) => seedBoard(tx, { pkg: "frozen" }), open: [EP, PM] },
  { name: "package unpaid, not frozen: the first open is refused, so the pre-mint makes no room; external-play is unaffected", seed: (tx) => seedBoard(tx, { pkg: "unpaid" }), open: [EP] },
  { name: "package refunded: no live package; external-play is unaffected", seed: (tx) => seedBoard(tx, { pkg: "refunded" }), open: [EP] },
  { name: "no package row at all (none after the migration): the pre-mint's open is refused too", seed: (tx) => seedBoard(tx, { pkg: "none" }), open: [EP] },
  // ── a Swiss division across its rounds (owner requirement 2026-12-05)
  {
    name: "Swiss, round 1 paired and OPEN (one in play, one scheduled, no start times): external-play open, the pre-mint done",
    seed: async (tx) => {
      const d = await seedDivision(tx, {});
      await seedFixture(tx, d, { fixture: "in_play", roundOpen: true });
      await seedFixture(tx, d, { fixture: "scheduled", roundOpen: true });
    },
    open: [EP],
  },
  {
    name: "the same division with round 1 FINISHED and only round 2's TBD-vs-TBD placeholders left (camera off, as a club without rooms): external-play CLOSED",
    seed: async (tx) => {
      const d = await seedDivision(tx, { camera: "off" });
      await seedFixture(tx, d, { fixture: NOT_PLAYABLE, roundOpen: true });
      await seedFixture(tx, d, { fixture: NOT_PLAYABLE, roundOpen: true });
      await seedFixture(tx, d, { seats: "none", round: SWISS_ROUND_2 });
      await seedFixture(tx, d, { seats: "none", round: SWISS_ROUND_2 });
    },
    open: [],
  },
  {
    name: "the same, camera ON and no rooms yet: external-play CLOSED, the pre-mint wants round 2's placeholders",
    seed: async (tx) => {
      const d = await seedDivision(tx, {});
      await seedFixture(tx, d, { fixture: NOT_PLAYABLE, roundOpen: true });
      await seedFixture(tx, d, { fixture: NOT_PLAYABLE, roundOpen: true });
      await seedFixture(tx, d, { seats: "none", round: SWISS_ROUND_2 });
      await seedFixture(tx, d, { seats: "none", round: SWISS_ROUND_2 });
    },
    open: [PM],
  },
  {
    name: "the same, round 2's rooms already made: nothing is open",
    seed: async (tx) => {
      const d = await seedDivision(tx, {});
      await seedFixture(tx, d, { fixture: NOT_PLAYABLE, roundOpen: true });
      await seedFixture(tx, d, { seats: "none", round: SWISS_ROUND_2, rooms: ["home", "away"] });
      await seedFixture(tx, d, { seats: "none", round: SWISS_ROUND_2, rooms: ["home", "away"] });
    },
    open: [],
  },
  {
    name: "round 1 still open with a paired board AND round 2's placeholders beside it: external-play (by round 1), the pre-mint (by round 2)",
    seed: async (tx) => {
      const d = await seedDivision(tx, {});
      await seedFixture(tx, d, { fixture: "in_play", roundOpen: true });
      await seedFixture(tx, d, { seats: "none", round: SWISS_ROUND_2 });
    },
    open: [EP, PM],
  },
  {
    name: "round 1 FINISHED, round 2 PAIRED but not opened yet (no start times): external-play stays open for it, and so does the pre-mint",
    seed: async (tx) => {
      const d = await seedDivision(tx, {});
      await seedFixture(tx, d, { fixture: NOT_PLAYABLE, roundOpen: true });
      await seedFixture(tx, d, { round: SWISS_ROUND_2 });
    },
    open: [EP, PM],
  },
  // ── the live stg shapes: a division of THREE unscheduled fixtures, one of them with score events (an in-play board)
  {
    name: "stg shape: three unscheduled fixtures, one paired and in play (it has score events), two TBD placeholders: external-play open",
    seed: async (tx) => {
      const d = await seedDivision(tx, { camera: "off" });
      await seedFixture(tx, d, { fixture: "in_play", roundOpen: true });
      await seedFixture(tx, d, { seats: "none", round: SWISS_ROUND_2 });
      await seedFixture(tx, d, { seats: "none", round: SWISS_ROUND_2 });
    },
    open: [EP],
  },
  {
    name: "stg shape: the same three once the one with events is decided: only placeholders remain, external-play CLOSED (V570 held it open for weeks)",
    seed: async (tx) => {
      const d = await seedDivision(tx, { camera: "off" });
      await seedFixture(tx, d, { fixture: NOT_PLAYABLE, roundOpen: true });
      await seedFixture(tx, d, { seats: "none", round: SWISS_ROUND_2 });
      await seedFixture(tx, d, { seats: "none", round: SWISS_ROUND_2 });
    },
    open: [],
  },
  // ── the status of the division is external-play's no business (V570's M1, kept), and a placeholder of a completed one is nothing
  { name: "a COMPLETED division with a paired playable fixture and no bridge row: external-play (the no-show and mint retry ask no division status), not the pre-mint", seed: (tx) => seedBoard(tx, { division: "completed" }), open: [EP] },
  { name: "a COMPLETED division with only a placeholder: nothing", seed: (tx) => seedBoard(tx, { division: "completed", seats: "none", camera: "off" }), open: [] },
  // ── another sport, and online play off: the division half of the rule, unchanged
  { name: "a paired playable fixture of a division with online play OFF: nothing", seed: (tx) => seedBoard(tx, { config: { onlinePlay: "off" } }), open: [] },
  { name: "a paired playable fixture of a division with NO onlinePlay key: nothing", seed: (tx) => seedBoard(tx, { config: {} }), open: [] },
];

// ─── V601: the no-show close ────────────────────────────────────────────────────────────────────────────────────────────────
//
// `external-play-close` is true only while the close pass (usecases/external-play/sweep/close-pass.ts) has a board to look at. What each case
// changes is ONE thing about a board whose check-in ended a minute ago.

interface CloseOpts extends DivisionOpts, FixtureOpts {
  /** How long ago the board's check-in ended (negative: it is still open). Default one minute. */
  overBy?: number;
  /** The board's zero-based place in its round: the boards ranked before it are seeded decided, so only this one can be wanted. */
  rank?: number;
  staggered?: boolean;
  extraMs?: number;
  /** The board's bridge row: its status, and a game on file. A row is also made whenever the check-in was extended. Default none. */
  bridge?: { status: string; challenge?: boolean };
  /** The board is on extra game 2 of a drawn knockout: its players' limit was this long ago (negative: still to come), and who was ready. */
  extra?: { limitAgo: number; ready?: "both" | "home" };
  /** An event of the board's ledger, by its idempotency key's prefix. */
  ledger?: "extplay-noshow:" | "pad:";
  /** How long ago that event was written. Default: just now. */
  ledgerAgo?: number;
  /** ...and a later event took it back. */
  voided?: boolean;
  /** The board's `table_settled_at` is set. */
  settled?: boolean;
  /** false: the round was never opened. */
  opened?: boolean;
}
/** The board, its round's stamp placed so that its check-in ended `overBy` ago BY window.ts: the stamp is `now - overBy - (deadline - stamp)`,
 *  read from `windowFor(boardAnchor(...))`. To the millisecond, as a JS Date holds an instant. */
async function seedCloseBoard(tx: Tx, o: CloseOpts = {}): Promise<{ openedAt: Date; now: Date }> {
  const d = await seedDivision(tx, o);
  const rank = o.rank ?? 0;
  if (rank > 0) {
    await tx`
      insert into fixtures (stage_id, division_id, org_id, round_no, seq_in_round, fixture_no, status, home_entrant_id, away_entrant_id)
      select ${d.stageId}, ${d.id}, ${d.orgId}, 1, g, g, ${NOT_PLAYABLE}, gen_random_uuid(), gen_random_uuid() from generate_series(1, ${rank}) g`;
  }
  const seats = o.seats ?? "both";
  const [f] = await tx<{ id: string }[]>`
    insert into fixtures (stage_id, division_id, org_id, round_no, seq_in_round, fixture_no, status, home_entrant_id, away_entrant_id)
    values (${d.stageId}, ${d.id}, ${d.orgId}, 1, ${rank + 1}, ${rank + 1}, ${o.fixture ?? "scheduled"},
            ${seats === "none" || seats === "away" ? null : uid()}, ${seats === "both" || seats === "away" ? uid() : null})
    returning id`;
  const [{ now }] = (await tx`select date_trunc('milliseconds', now()) as now`) as unknown as [{ now: Date }];
  const span = windowFor(boardAnchor(now, rank, o.staggered ?? false, o.extraMs ?? 0)).deadline.getTime() - now.getTime();
  const openedAt = new Date(now.getTime() - span - (o.overBy ?? 60_000));
  if (o.opened !== false) {
    await tx`insert into stage_round_opens (stage_id, org_id, round_no, opened_by, opened_at, staggered) values (${d.stageId}, ${d.orgId}, 1, ${uid()}, ${openedAt}, ${o.staggered ?? false})`;
  }
  if (o.bridge !== undefined || o.extraMs !== undefined) {
    const status = o.bridge?.status ?? "pending";
    await tx`
      insert into fixture_external_play (fixture_id, org_id, scheduled_at_basis, status, challenge_id, needs_reason, checkin_extra_ms, checkin_extensions)
      values (${f!.id}, ${d.orgId}, ${openedAt}, ${status}, ${o.bridge?.challenge ? "game-" + uid() : null}, ${status === "needs_organiser" ? "no_show_white" : null},
              ${o.extraMs ?? 0}, ${(o.extraMs ?? 0) / CHECKIN_EXTEND_STEP_MS})`;
  }
  if (o.ledger !== undefined) {
    await tx`
      insert into score_events (fixture_id, org_id, seq, type, payload, idempotency_key, recorded_at)
      values (${f!.id}, ${d.orgId}, 1, 'core.forfeit', '{}'::jsonb, ${o.ledger} || ${f!.id}::text, now() - ${o.ledgerAgo ?? 0} * interval '1 millisecond')`;
  }
  if (o.voided) {
    await tx`
      insert into score_events (fixture_id, org_id, seq, type, payload, voids_event_id)
      select fixture_id, org_id, 2, 'core.void', '{}'::jsonb, id from score_events where fixture_id = ${f!.id} and seq = 1`;
  }
  if (o.extra !== undefined) {
    const readyAt = tx`now() - ${o.extra.limitAgo + 60_000} * interval '1 millisecond'`;
    await tx`
      update fixture_external_play
         set game_no = 2, ready_by = now() - ${o.extra.limitAgo} * interval '1 millisecond',
             home_ready_at = ${o.extra.ready ? readyAt : null}, away_ready_at = ${o.extra.ready === "both" ? readyAt : null}
       where fixture_id = ${f!.id}`;
  }
  if (o.settled) await tx`update fixture_external_play set table_settled_at = now() where fixture_id = ${f!.id}`;
  return { openedAt, now };
}
const closeCase = (name: string, o: CloseOpts, open: GateKey[]): Case => ({ name, seed: (tx) => seedCloseBoard(tx, o).then(() => undefined), open });
const CLOSED: CloseOpts = { fixture: NOT_PLAYABLE, bridge: { status: "finished" }, ledger: "extplay-noshow:" };
const CLOSE: Case[] = [
  closeCase("check-in ended a minute ago, nobody closed it: the close (and the sweep behind it)", {}, [EP, CL]),
  closeCase("the same board with its round never opened: not the close", { opened: false }, [EP, PM]),
  closeCase("its round just opened, check-in still running", { overBy: -DEADLINE_AFTER_MS }, [EP]),
  closeCase("a bridge row with no game yet (every invited board has one)", { bridge: { status: "pending" } }, [EP, CL]),
  closeCase("a game on file under a pending row", { bridge: { status: "pending", challenge: true } }, [EP]),
  closeCase("a ready game", { bridge: { status: "ready", challenge: true } }, [EP]),
  closeCase("a live game", { bridge: { status: "live", challenge: true } }, [EP]),
  closeCase("ON HOLD for the organiser: the close leaves it alone, so it opens nothing of its own", { bridge: { status: "needs_organiser" } }, [EP]),
  closeCase("its no-show is in the ledger already (closed, or closed and then voided by the organiser)", { ledger: "extplay-noshow:" }, [EP]),
  closeCase("another write in its ledger is not the no-show", { ledger: "pad:" }, [EP, CL]),
  closeCase("no pairing", { seats: "none", camera: "off" }, []),
  closeCase("one seat filled", { seats: "home", camera: "off" }, []),
  closeCase("the other seat filled", { seats: "away", camera: "off" }, []),
  closeCase("online play switched off after the open: the organiser took the board back", { config: { onlinePlay: "off" } }, []),
  // For ever: a board the pass can never close (no owner to sign it, a clock Lichess has no word for) is the 5-minute sweep's after the bound.
  closeCase("still not closed a second before the bound", { overBy: NO_SHOW_CLOSE_WITHIN_MS - 1_000 }, [EP, CL]),
  closeCase("a millisecond past the bound: the sweep's alone", { overBy: NO_SHOW_CLOSE_WITHIN_MS + 1 }, [EP]),
  closeCase("a day later", { overBy: 24 * H }, [EP]),
  // Closed, and the stage's table not stored since: nothing is left to close, and the pass is still called. (Its bridge row, over: not the sweep's.)
  closeCase("closed, its table still owed", CLOSED, [CL]),
  closeCase("closed, its table stored", { ...CLOSED, settled: true }, []),
  closeCase("closed in a stage with no table", { ...CLOSED, stageKind: "knockout" }, []),
  closeCase("decided by another write, which stored the table itself", { ...CLOSED, ledger: "pad:" }, []),
  closeCase("closed, and taken back by the organiser: the void stored the table", { ...CLOSED, voided: true }, []),
  closeCase("owed to the last millisecond of the half hour", { ...CLOSED, ledgerAgo: NO_SHOW_CLOSE_WITHIN_MS }, [CL]),
  closeCase("owed for longer: the sweep's alone", { ...CLOSED, ledgerAgo: NO_SHOW_CLOSE_WITHIN_MS + 1 }, []),
];

// ─── V601: the time limit of an extra game ──────────────────────────────────────────────────────────────────────────────────
//
// The board of CLOSE's first case (its check-in ended a minute ago, so the main-game arm would want it), on extra game 2.
const WAITING = { status: "pending" };
const extraCase = (name: string, extra: NonNullable<CloseOpts["extra"]>, open: GateKey[], o: CloseOpts = {}): Case =>
  closeCase(name, { stageKind: "knockout", bridge: WAITING, ...o, extra }, open);
const EXTRA: Case[] = [
  extraCase("the players have time left: the 5-minute sweep only, however long ago the check-in ended", { limitAgo: -1 }, [EP]),
  extraCase("...with one of them ready", { limitAgo: -1, ready: "home" }, [EP]),
  extraCase("their limit, to the millisecond: nobody ready", { limitAgo: 0 }, [EP, CL]),
  extraCase("...or one of them", { limitAgo: 0, ready: "home" }, [EP, CL]),
  extraCase("both ready: the server still has time to make their game", { limitAgo: EXTRA_GAME_CREATE_GIVE_UP_MS - 1, ready: "both" }, [EP]),
  extraCase("both ready, and that time is over", { limitAgo: EXTRA_GAME_CREATE_GIVE_UP_MS, ready: "both" }, [EP, CL]),
  extraCase("still not settled at the end of the half hour", { limitAgo: NO_SHOW_CLOSE_WITHIN_MS }, [EP, CL]),
  extraCase("a millisecond later: the sweep's alone", { limitAgo: NO_SHOW_CLOSE_WITHIN_MS + 1 }, [EP]),
  extraCase("the match is decided and its board still waits (the server stopped between the two): the pass finishes it", { limitAgo: 0, ready: "home" }, [EP, CL], { fixture: NOT_PLAYABLE }),
  extraCase("the game was made", { limitAgo: 0, ready: "both" }, [EP], { bridge: { status: "ready", challenge: true } }),
  extraCase("the organiser was asked", { limitAgo: 0 }, [EP], { bridge: { status: "needs_organiser" } }),
  extraCase("settled: the board is closed", { limitAgo: 0, ready: "home" }, [], { fixture: NOT_PLAYABLE, bridge: { status: "finished" } }),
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
    const r = await runCases([...ALONE, ...PAIRING, ...CLOSE, ...EXTRA], true);
    expect(r.checked).toBe(ALONE.length + PAIRING.length + CLOSE.length + EXTRA.length);
  });

  it("V571: a placeholder is not a board for external-play; the pre-mint arm is the pre-mint's own rule (paired or not, round open or not, package, rooms, bye shell)", async () => {
    // premises of the seeds, from the app itself: the bye-shell key IS one by the app's rule and the board key is not (and the SQL pattern is its source)
    expect(isSwissByeShellExtKey(BYE_SHELL_KEY), "PREMISE: the bye-shell key is a bye shell").toBe(true);
    expect(isSwissByeShellExtKey(BOARD_KEY), "PREMISE: the board key is not").toBe(false);
    expect(new RegExp(SWISS_BYE_SHELL_EXT_KEY_SQL_PATTERN).test(BYE_SHELL_KEY)).toBe(true);
    expect(PLAYABLE_FIXTURE_STATUSES, "PREMISE: the cases' playable statuses are the app's").toEqual(expect.arrayContaining(["scheduled", "in_play"]));
    const r = await runCases(PAIRING);
    expect(r.checked).toBe(PAIRING.length);
    expect(r.open, "cases that open at least one key").toBeGreaterThanOrEqual(15);
    expect(r.closed, "cases that open none (the placeholders, the unpaired, the setup)").toBeGreaterThanOrEqual(8);
    expect(PAIRING.filter((c) => c.open.includes(EP)).length, "cases that open external-play").toBeGreaterThanOrEqual(15);
    expect(PAIRING.filter((c) => c.open.includes(PM)).length, "cases that open the pre-mint").toBeGreaterThanOrEqual(12);
    expect(PAIRING.filter((c) => c.open.includes(EP) && !c.open.includes(PM)).length, "external-play open and the pre-mint closed").toBeGreaterThanOrEqual(5);
    expect(PAIRING.filter((c) => c.open.includes(PM) && !c.open.includes(EP)).length, "the pre-mint open and external-play closed (a placeholder it wants)").toBeGreaterThanOrEqual(4);
  });

  it("V601, the close: only a paired board of an opened round, past its own check-in and with no game, no hold and no no-show yet - or a table still owed", async () => {
    const r = await runCases(CLOSE);
    expect(CLOSE.filter((c) => c.open.includes(CL)).length, "cases that open the close").toBeGreaterThanOrEqual(6);
    expect(CLOSE.filter((c) => !c.open.includes(CL)).length, "cases that do not").toBeGreaterThanOrEqual(10);
    expect(r.checked).toBe(CLOSE.length);
  });

  it("V601, an extra game: a waiting board opens the close from its own time limit, and never because its check-in is over", async () => {
    const r = await runCases(EXTRA);
    expect(r.checked).toBe(EXTRA.length);
    expect(EXTRA.filter((c) => c.open.includes(CL)).length, "cases that open the close").toBe(5);
  });

  it("V598 against window.ts: the key opens NO_SHOW_CLOSE_AFTER_MS after the board's own check-in ends, to the millisecond, over ranks, stagger and extensions", async () => {
    const pressesSeen = new Set<string>();
    let checked = 0;
    let open = 0;
    await onEmptyDb(async (tx) => {
      // the first and the last board of a batch, the first of the next, and a board two batches on
      for (const [i, rank] of [0, CHECKIN_BATCH_SIZE - 1, CHECKIN_BATCH_SIZE, 2 * CHECKIN_BATCH_SIZE].entries())
        for (const staggered of [false, true]) {
          // every number of extensions is met, once in a staggered round and once in one that is not
          const presses = (i + (staggered ? 1 : 0)) % (CHECKIN_EXTEND_MAX + 1);
          pressesSeen.add(`${presses}/${staggered}`);
          for (const overBy of [NO_SHOW_CLOSE_AFTER_MS - 1, NO_SHOW_CLOSE_AFTER_MS, NO_SHOW_CLOSE_WITHIN_MS - 1, NO_SHOW_CLOSE_WITHIN_MS + 1]) {
            const extraMs = presses * CHECKIN_EXTEND_STEP_MS;
            await inCase(tx, async (sp) => {
              const { openedAt, now } = await seedCloseBoard(sp, { rank, staggered, extraMs, overBy });
              const late = now.getTime() - windowFor(boardAnchor(openedAt, rank, staggered, extraMs)).deadline.getTime();
              expect(late, "PREMISE: the seed is where the case says").toBe(overBy);
              const want = late >= NO_SHOW_CLOSE_AFTER_MS && late <= NO_SHOW_CLOSE_WITHIN_MS;
              expect((await callGate(sp))[CL], `rank ${rank}, staggered ${staggered}, ${presses} extensions, ${overBy} ms after the deadline`).toBe(want);
              checked++;
              if (want) open++;
            });
          }
        }
    });
    expect(checked, "boards asked").toBe(4 * 2 * 4);
    expect(pressesSeen.size, "every number of extensions, staggered and not").toBe(2 * (CHECKIN_EXTEND_MAX + 1));
    expect(open, "boards the key opened for").toBe(checked / 2);
  });

  it("V601: every fixture status, every division status and every sport: the close is a started online division's playable board, no other", async () => {
    const fstatuses = await peekSchema((tx) => universe(tx, "fixtures", "status"));
    const dstatuses = await peekSchema((tx) => universe(tx, "divisions", "status"));
    const sports = await peekSchema(async (tx) => (await tx.unsafe(`select key from "${SCHEMA}".sports order by key`)).map((r) => String(r.key)));
    expect(sports.length, "the sport registry is seeded").toBeGreaterThanOrEqual(10);
    const notStarted = ["setup", "scheduled"];
    expect(dstatuses).toEqual(expect.arrayContaining(notStarted));
    let checked = 0;
    let open = 0;
    await onEmptyDb(async (tx) => {
      const ask = async (o: CloseOpts, want: boolean, name: string) => {
        const got = await inCase(tx, async (sp) => { await seedCloseBoard(sp, o); return (await callGate(sp))[CL]; });
        expect(got, name).toBe(want);
        checked++;
        if (want) open++;
      };
      for (const fixture of fstatuses) await ask({ fixture }, PLAYABLE_FIXTURE_STATUSES.includes(fixture), `fixture ${fixture}`);
      for (const division of dstatuses) await ask({ division }, !notStarted.includes(division), `division ${division}`);
      for (const sport of sports) await ask({ sport }, sport === "boardgame", `sport ${sport}`);
    });
    expect(checked).toBe(fstatuses.length + dstatuses.length + sports.length);
    expect(open).toBe(PLAYABLE_FIXTURE_STATUSES.length + (dstatuses.length - notStarted.length) + 1);
  });

  it("V571 against V570: the placeholder V570 held open is closed by the latest definition, and V570's text is not the live function", async () => {
    expect(MIGRATION_FILE, "the live definition is a later migration than V570").not.toBe(V570_FILE);
    expect(GATE_MIGRATIONS.map((m) => m.version), "the definitions are in version order").toEqual([...GATE_MIGRATIONS.map((m) => m.version)].sort((a, b) => a - b));
    const V570 = readFileSync(V570_FILE, "utf8");
    const placeholderOnly = (tx: Tx) => seedBoard(tx, { seats: "none", camera: "off" });
    await onEmptyDb(async (tx) => {
      const latest = await inCase(tx, async (sp) => {
        await placeholderOnly(sp);
        expect(await rowsIn(sp), "the placeholder landed").toBeGreaterThan(0);
        return opened(await callGate(sp));
      });
      expect(latest, "the latest definition: a TBD-vs-TBD placeholder opens nothing").toEqual([]);
      await installFunction(tx, V570); // create or replace, in the same sandbox: now the OLD text is what runs
      const old = await inCase(tx, async (sp) => {
        await placeholderOnly(sp);
        return opened(await callGate(sp, V570_KEYS));
      });
      expect(old, "V570, on the very same rows: external-play AND the pre-mint stay open on a placeholder (the defect, witnessed, not assumed)").toEqual([EP, PM].sort());
      // the same text, installed again, is the latest: the gap between the two answers is the function, not the sandbox
      await installFunction(tx);
      expect(await inCase(tx, async (sp) => { await placeholderOnly(sp); return opened(await callGate(sp)); })).toEqual([]);
    });
  });

  it("V571 pre-mint: the camera ladder (stage, then division, then competition: the nearest set level wins) x the app's policies", async () => {
    const [off, ...on] = CAMERA_POLICIES;
    expect(off, "PREMISE: the ladder's bottom rung is `off`").toBe("off");
    expect(on.length, "PREMISE: the ladder has rungs above off").toBeGreaterThan(0);
    const cases: Case[] = [];
    // the rule, as camera-policy.ts effectivePolicy declares it (held to the app by the `camera-ladder` marker): the nearest set level wins
    expect(app("external-play/camera-policy.ts")).toMatch(/return a\.stage \?\? a\.division \?\? a\.competition \?\? "off"/);
    for (const comp of CAMERA_POLICIES) for (const division of [null, ...CAMERA_POLICIES]) for (const stage of [null, ...CAMERA_POLICIES]) {
      const effective = stage ?? division ?? comp;
      cases.push({
        name: `camera: competition ${comp}, division ${division ?? "unset"}, stage ${stage ?? "unset"} -> ${effective}`,
        seed: (tx) => seedBoard(tx, { camera: comp, divisionCamera: division, stageCamera: stage }),
        open: effective === off ? [EP] : [EP, PM],
      });
    }
    const r = await runCases(cases);
    expect(r.checked).toBe(CAMERA_POLICIES.length * (CAMERA_POLICIES.length + 1) * (CAMERA_POLICIES.length + 1));
    expect(r.open, "cases where the camera is on: the pre-mint opens").toBeGreaterThan(0);
    expect(cases.filter((c) => !c.open.includes(PM)).length, "cases where the camera is off: only external-play").toBeGreaterThan(0);
    // an ORDERING differential: a lower level that is on must not rescue a higher one that is off, nor the reverse
    expect(cases.some((c) => c.name.startsWith("camera: competition required, division unset, stage off") && !c.open.includes(PM))).toBe(true);
    expect(cases.some((c) => c.name.startsWith("camera: competition off, division unset, stage required") && c.open.includes(PM))).toBe(true);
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
      expect(applied, "what db:apply left in the real schema is the LATEST file's text, schema for schema").toBe(await def(SANDBOX));
      // ...and not V570's: the two definitions differ, so this comparison could tell them apart (the sandbox gets V570's text, then the latest again)
      await installFunction(tx, readFileSync(V570_FILE, "utf8"));
      const v570 = await def(SANDBOX);
      expect(v570, "V570's definition is a different function from the latest").not.toBe(applied);
      expect(v570.length, "V570's definition was read").toBeGreaterThan(1000);
      await installFunction(tx);
      // Called as migrated. The VALUES are not asserted: on a shared database another suite's rows are real rows to the real function.
      const [r] = await tx.unsafe(`select "${SCHEMA}".cron_gate() as g`);
      const g = r!.g as Record<string, unknown>;
      expect(Object.keys(g).sort(), "the live answer carries exactly the Worker's keys").toEqual([...GATE_KEYS].sort());
      for (const k of GATE_KEYS) expect(typeof g[k], `${k} is a boolean`).toBe("boolean");
    });
  });
});
