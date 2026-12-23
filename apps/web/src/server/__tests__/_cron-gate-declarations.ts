// What the app DECLARES, for cron-gate-migration.test.ts: the lists the SQL function `cron_gate()` (V570, tightened by V571, the close added by V598) copies. A test never types a
// state list of its own (docs/superpowers/TEST-STRATEGY.md: never derive an expected value from the code under test, or from a copy
// of it), so each list is read where the app declares it.
//
// IMPORTED where the declaring module is light (relay/domain/session.ts is pure). READ AS TEXT where it is not: youtube/end-step.ts and
// usecases/external-play/preflight.ts pull the database, Sentry and the whole usecase graph into a static test, and the two
// declarations that are not exported (RECORDING_STATES, ROLE_OF) cannot be imported at all. A reader that finds nothing THROWS, naming
// the declaration, so a moved declaration reds this suite instead of reading as an empty list.
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { SWISS_BYE_SHELL_EXT_KEY_SQL_PATTERN } from "@/lib/swiss-shell";
import { ACTIVE_STATES as APP_ACTIVE_STATES, TERMINAL_STATES as APP_TERMINAL_STATES } from "@/server/relay/domain/session";
/** apps/web/src/server */
const SERVER = resolve(__dirname, "..");
const DELTAS = resolve(__dirname, "../../../../../db/migration/deltas");

/** Every migration that (re)defines `cron_gate()`, found by NAME (`V<n>__stream_cron_gate*.sql`: the word `stream` is what puts a delta in
 *  relay/__tests__/rls-static.test.ts's fold) and ordered by version, oldest first. A rebase renumbers the unmerged ones, so no number is
 *  typed here beyond the merged V570's own name. The LAST is the live definition (`create or replace`), the one every case judges. */
export const GATE_MIGRATIONS: readonly { version: number; file: string }[] = (() => {
  const hits = readdirSync(DELTAS)
    .map((f) => /^V(\d+)__stream_cron_gate(?:_[a-z_]+)?\.sql$/.exec(f))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ version: Number(m[1]), file: join(DELTAS, m[0]) }))
    .sort((a, b) => a.version - b.version);
  if (hits.length < 2) throw new Error(`cron-gate declarations: expected V570's stream_cron_gate and at least one later redefinition in ${DELTAS}, found ${JSON.stringify(hits)}`);
  return hits;
})();
/** The live definition of `cron_gate()`: the newest of GATE_MIGRATIONS. */
export const MIGRATION_FILE: string = GATE_MIGRATIONS[GATE_MIGRATIONS.length - 1]!.file;
/** V570 as merged and applied on stg: the gate that held an online-chess division open on a placeholder. It is immutable (merged), so it is named. */
export const V570_FILE: string = (() => {
  const hit = GATE_MIGRATIONS.find((m) => m.file.endsWith("V570__stream_cron_gate.sql"));
  if (!hit) throw new Error("cron-gate declarations: V570__stream_cron_gate.sql is not among the gate's migrations");
  return hit.file;
})();

/** An app source file under src/server, whitespace collapsed so a multi-line statement matches on one line. */
export const app = (rel: string): string => readFileSync(join(SERVER, rel), "utf8").replace(/\s+/g, " ");

const stringsIn = (list: string): string[] => [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
function declared(rel: string, re: RegExp): string[] {
  const m = re.exec(app(rel));
  if (!m) throw new Error(`cron-gate declarations: ${rel}: ${re} not found - the app's declaration moved; move this reader with it`);
  return stringsIn(m[1]!);
}

/** relay/domain/session.ts ACTIVE_STATES: what `tickOpenSessions` ticks. Imported. */
export const ACTIVE_STATES: readonly string[] = [...APP_ACTIVE_STATES];
/** relay/domain/session.ts TERMINAL_STATES. Imported. */
export const TERMINAL_STATES: readonly string[] = [...APP_TERMINAL_STATES];
/** youtube/end-step.ts OPEN_STATES: the broadcasts the end step may still have to end. */
export const YOUTUBE_OPEN_STATES: readonly string[] = declared("youtube/end-step.ts", /export const OPEN_STATES = \[([^\]]*)\] as const/);
/** usecases/seazn-recordings.ts RECORDING_STATES' literal head; the file spreads TERMINAL_STATES after it (checked by the test). */
export const RECORDING_LITERAL: readonly string[] = declared("usecases/seazn-recordings.ts", /const RECORDING_STATES: readonly SessionState\[\] = \[([^\]]*)\]/);
export const RECORDING_SPREADS_TERMINAL: boolean = /RECORDING_STATES: readonly SessionState\[\] = \["live", "ending", \.\.\.TERMINAL_STATES\]/.test(app("usecases/seazn-recordings.ts"));
/** The sessions whose OUTPUT input the Seazn lock lists: the literal head, then every terminal state. */
export const RECORDING_STATES: readonly string[] = [...RECORDING_LITERAL, ...TERMINAL_STATES];

/** video/output-input.ts ROLE_OF: a session's mode names the role of its OUTPUT input. */
export const OUTPUT_INPUT_ROLE: Readonly<Record<string, string>> = (() => {
  const m = /const ROLE_OF: Record<StreamMode, OutputInputRole> = \{ composed: "(\w+)", passthrough: "(\w+)" \}/.exec(app("video/output-input.ts"));
  if (!m) throw new Error("cron-gate declarations: video/output-input.ts ROLE_OF not found");
  return { composed: m[1]!, passthrough: m[2]! };
})();

/** usecases/external-play/sweep/pass.ts SWEEP_JOBS: every job the external-play sweep runs, in the app's order. READ AS TEXT, not imported:
 *  pass.ts pulls the sweep's whole usecase graph (a vendor SDK, the scheduler package, the database) into a static test. The test holds a
 *  job -> arm table exhaustive over it, and the reader throws when the declaration moves. */
export const SWEEP_JOBS: readonly string[] = declared("usecases/external-play/sweep/pass.ts", /export const SWEEP_JOBS = \[([^\]]*)\] as const/);

/** usecases/external-play/preflight.ts isPlayableFixtureStatus: the fixture statuses a board can still be played in. */
export const PLAYABLE_FIXTURE_STATUSES: readonly string[] = (() => {
  const m = /export function isPlayableFixtureStatus\(status: string\): boolean \{ return ([^}]*);/.exec(app("usecases/external-play/preflight.ts"));
  if (!m) throw new Error("cron-gate declarations: isPlayableFixtureStatus not found");
  return [...m[1]!.matchAll(/status === "(\w+)"/g)].map((x) => x[1]!);
})();

/** `text` split at its top-level ` and `s (an ` and ` inside a parenthesis is part of its conjunct), the leading `and ` of a fragment dropped. */
function conjunctsOf(text: string): string[] {
  const t = text.trim().replace(/^and /, "");
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (depth === 0 && t.startsWith(" and ", i)) {
      out.push(cur.trim());
      cur = "";
      i += 4;
      continue;
    }
    cur += ch;
  }
  out.push(cur.trim());
  if (depth !== 0 || out.some((c) => c === "")) throw new Error(`cron-gate declarations: cannot split into conjuncts: ${text}`);
  return out;
}

/** A conjunct of the app's `sql` template as the migration spells it: the two interpolations the pre-mint's rule carries are replaced by
 *  what they hold (the app's own playable list, the app's own bye-shell pattern). Any other `${` is a declaration this reader does not know. */
function asSql(conjunct: string): string {
  // A FUNCTION replacement: a string one reads `$'` (the end of the bye-shell pattern) as "the text after the match".
  const out = conjunct
    .replace("${sql(PLAYABLE_STATUSES as string[])}", () => `(${PLAYABLE_FIXTURE_STATUSES.map((s) => `'${s}'`).join(", ")})`)
    .replace("${SWISS_BYE_SHELL_EXT_KEY_SQL_PATTERN}", () => `'${SWISS_BYE_SHELL_EXT_KEY_SQL_PATTERN}'`);
  if (out.includes("${")) throw new Error(`cron-gate declarations: a conjunct carries an interpolation this reader does not resolve: ${out}`);
  return out;
}

/** usecases/external-play/guard.ts onlinePlayDivisionWhere(): the DIVISION half of the online-board rule (the pre-mint asks it alone), as conjuncts. */
export const ONLINE_DIVISION_CONJUNCTS: readonly string[] = (() => {
  const m = /export function onlinePlayDivisionWhere\(\) \{ return sql`([^`]*)`;/.exec(app("usecases/external-play/guard.ts"));
  if (!m) throw new Error("cron-gate declarations: guard.ts onlinePlayDivisionWhere not found");
  return conjunctsOf(m[1]!).map(asSql);
})();

/** usecases/external-play/premint.ts premintBoardWhere(): the pre-mint's own board rule, conjunct by conjunct and spelled as the migration spells it,
 *  after the division half it takes from onlinePlayDivisionWhere. The gate's pre-mint arm repeats every one of them; the test holds it to this list. */
export const PREMINT_BOARD_CONJUNCTS: readonly string[] = (() => {
  const m = /export function premintBoardWhere\(\) \{ return sql`\$\{onlinePlayDivisionWhere\(\)\} ([^`]*)`;/.exec(app("usecases/external-play/premint.ts"));
  if (!m) throw new Error("cron-gate declarations: premint.ts premintBoardWhere not found");
  return conjunctsOf(m[1]!).map(asSql);
})();
