// What the app DECLARES, for cron-gate-migration.test.ts: the lists the SQL function `cron_gate()` (V570) copies. A test never types a
// state list of its own (docs/superpowers/TEST-STRATEGY.md: never derive an expected value from the code under test, or from a copy
// of it), so each list is read where the app declares it.
//
// IMPORTED where the declaring module is light (relay/domain/session.ts is pure). READ AS TEXT where it is not: youtube/end-step.ts and
// usecases/external-play/preflight.ts pull the database, Sentry and the whole usecase graph into a static test, and the two
// declarations that are not exported (RECORDING_STATES, ROLE_OF) cannot be imported at all. A reader that finds nothing THROWS, naming
// the declaration, so a moved declaration reds this suite instead of reading as an empty list.
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { ACTIVE_STATES as APP_ACTIVE_STATES, TERMINAL_STATES as APP_TERMINAL_STATES } from "@/server/relay/domain/session";
/** apps/web/src/server */
const SERVER = resolve(__dirname, "..");
const DELTAS = resolve(__dirname, "../../../../../db/migration/deltas");

/** The gate's migration, found by NAME and never by number (a rebase renumbers it; the repo's other migration pins do the same). */
export const MIGRATION_FILE: string = (() => {
  const hits = readdirSync(DELTAS).filter((f) => /^V\d+__stream_cron_gate\.sql$/.test(f));
  if (hits.length !== 1) throw new Error(`cron-gate declarations: expected exactly one V<n>__stream_cron_gate.sql in ${DELTAS}, found ${JSON.stringify(hits)}`);
  return join(DELTAS, hits[0]!);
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
