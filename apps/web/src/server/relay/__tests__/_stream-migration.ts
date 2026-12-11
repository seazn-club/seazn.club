// The migration's text and table list, DERIVED from the file (never typed), shared by
// migration-shape.test.ts, rls-static.test.ts, telemetry.test.ts and stream-contract.test.ts. A
// missing file reads as "" and [] — never a module-scope throw — so a red run before the migration
// exists still COLLECTS and fails on its assertions (a module-scope throw collects zero tests and
// reads green).
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const DELTAS = resolve(import.meta.dirname, "../../../../../../db/migration/deltas");
const ALL_DELTAS = readdirSync(DELTAS).filter((f) => /^V\d+__.+\.sql$/.test(f));
const version = (f: string): number => Number(/^V(\d+)__/.exec(f)![1]);
const file = ALL_DELTAS.find((f) => /^V\d+__stream_sessions\.sql$/.test(f));

/** V410's own text: the eight stream tables' `create table` bodies live here and nowhere else. */
export const MIGRATION: string = file ? readFileSync(join(DELTAS, file), "utf8") : "";

// ---- The fold (capture QR v2 T3, A4) ---------------------------------------------------------
// V410 and EVERY later delta whose name says stream, capture, youtube or seazn, in VERSION order (numeric,
// so a V1000 would sort after V999 — a string sort would not). `youtube` joined with V479
// (YouTube Connect): its four tables take the stream pattern (enable + force RLS, no policy, no
// grant) and it alters org_stream_targets and fixture_stream_sessions, so the scans over this fold
// must read it. `seazn` joined with V541 (Seazn-hosted video) for the same reason: two stream-pattern
// tables, and it alters org_stream_targets, fixture_stream_inputs and fixture_stream_sessions. `event_pass_clock_and_credits` (the Event Pass's
// delta) joined by NAME because it alters org_stream_credits's bucket CHECK, and its file name says neither stream nor seazn (rls-static.test.ts sweeps the
// directory by content and reds a delta that touches a stream table and is not here). It also creates the sealed `reversed_payments`, which is no stream table.
// A later delta can re-declare a CHECK
// list (V430 drops V410's inline end_reason check and re-adds it under the same name), so a list
// read from V410 alone answers yesterday's question.
const FOLD_FROM = file ? version(file) : Number.POSITIVE_INFINITY;
/** The delta the fold admits for what it ALTERS (a stream table's CHECK), not for what it creates: its `create table` is the pass family's sealed table, so it is
 *  no stream table and STREAM_TABLES does not list it (rls-static.test.ts checks its sealing on its own). Named by file, like the rest of the fold. */
const ADMITTED_FOR_ALTERS = "event_pass_clock_and_credits";
/** The folded files' names, in version order — exported so a test can pin V410 and V430 BY NAME. */
export const STREAM_DELTA_FILES: readonly string[] = ALL_DELTAS
  .filter((f) => version(f) >= FOLD_FROM && (f === file || (/stream|capture|youtube|seazn/.test(f) || f.includes(ADMITTED_FOR_ALTERS))))
  .sort((a, b) => version(a) - version(b));
/** Anti-vacuity: how many delta files the fold read. Zero means the fold proved nothing. */
export const STREAM_DELTA_COUNT: number = STREAM_DELTA_FILES.length;
/** Each folded file's text, in version order. */
export const STREAM_DELTA_TEXTS: readonly string[] = STREAM_DELTA_FILES.map((f) => readFileSync(join(DELTAS, f), "utf8"));
/** Every folded file's text, concatenated in version order. */
export const STREAM_DELTAS: string = STREAM_DELTA_TEXTS.join("\n");

/** SQL, not prose: every `--` comment is stripped (no folded file has `--` inside a string literal). */
export const stripSqlComments = (sqlText: string): string => sqlText.replace(/--.*$/gm, "");

/** Every table the fold leaves standing — what it creates (V410's eight, V430's four, V437's two, V479's four, V525's one,
 *  V541's two …) less what a later folded delta drops (V573 dropped V558's `org_stream_defaults`), taken in version order so
 *  a table dropped and created again would count. A table a delta drops no longer exists, so a scan for its RLS reads nothing. */
export const STREAM_TABLES: string[] = (() => {
  const standing: string[] = [];
  for (const [i, text] of STREAM_DELTA_TEXTS.entries()) {
    const alterOnly = STREAM_DELTA_FILES[i]!.includes(ADMITTED_FOR_ALTERS);
    for (const m of stripSqlComments(text).matchAll(/^(create|drop) table (?:if exists )?(\w+)/gm)) {
      const name = m[2]!;
      if (m[1] === "create") {
        if (!alterOnly) standing.push(name);
      } else if (standing.includes(name)) standing.splice(standing.indexOf(name), 1);
    }
  }
  return standing;
})();

const quoted = (list: string): string[] => [...list.matchAll(/'([^']+)'/g)].map((x) => x[1]!);
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every `in (…)` CHECK list one file declares for `table.column`, in source order. Two forms:
 *   - INLINE, unnamed, on the column's own line: `end_reason text null check (end_reason in (…))`
 *     inside `create table <table> (`, or the same on an `alter table <table> add column`;
 *   - NAMED: `alter table <table> … add constraint <name> check (<column> in (…))`. */
function checkListsIn(sqlText: string, table: string, column: string): { at: number; values: string[] }[] {
  const text = stripSqlComments(sqlText);
  const col = esc(column);
  const found: { at: number; values: string[] }[] = [];
  const inline = new RegExp(`(?:^|\\n|,)\\s*(?:add column\\s+(?:if not exists\\s+)?)?${col}\\s+text\\b[^,;]*?check \\(${col} in \\(([^)]*)\\)\\)`, "g");
  for (const m of text.matchAll(/create table (\w+) \(([\s\S]*?)\n\);/g)) {
    if (m[1] !== table) continue;
    const bodyAt = m.index! + m[0].indexOf("(") + 1;
    for (const c of m[2]!.matchAll(inline)) found.push({ at: bodyAt + c.index!, values: quoted(c[1]!) });
  }
  const named = new RegExp(`add constraint \\w+\\s+check \\(${col} in \\(([^)]*)\\)\\)`, "g");
  for (const m of text.matchAll(/alter table (?:only\s+)?(\w+)\b([^;]*);/g)) {
    if (m[1] !== table) continue;
    const bodyAt = m.index! + m[0].length - m[2]!.length - 1;
    for (const c of m[2]!.matchAll(inline)) found.push({ at: bodyAt + c.index!, values: quoted(c[1]!) });
    for (const c of m[2]!.matchAll(named)) found.push({ at: bodyAt + c.index!, values: quoted(c[1]!) });
  }
  return found.sort((a, b) => a.at - b.at);
}

/** The CHECK list `table.column` holds after `sources` (default: the whole fold) — the LAST
 *  definition in version order wins, and within one file the last in source order. Empty when no
 *  folded file declares one: the empty case, never a default. */
export function lastCheckList(table: string, column: string, sources: readonly string[] = STREAM_DELTA_TEXTS): string[] {
  let last: string[] = [];
  for (const text of sources) {
    const lists = checkListsIn(text, table, column);
    if (lists.length > 0) last = lists[lists.length - 1]!.values;
  }
  return last;
}

/** Tables whose tenant-role policy or grant the stream pattern does not refuse: the pass table's clock (V582 gives `app_user` one column and one policy
 *  on it). Excused only while the statement names no stream table. */
const TENANT_TABLES_EXCUSED = ["competition_passes"] as const;

/**
 * Every `create policy` and every `grant … to app_user` in `sqlText`, sorted into the ones the fold's claim refuses and the ones it excuses. The claim:
 * a stream table has no policy and no grant to the tenant role. A statement is excused only if it names an excused tenant table AND no stream table
 * (`streamTables`, plus any `fixture_stream_*` / `org_stream_*` name); every other policy or grant is `offending`, even one that names no table.
 * Statements are split at `;` after the `--` comments are stripped, so a commented-out policy is nothing and a grant over two lines is one statement.
 */
export function streamPolicyAndGrantFaults(sqlText: string, streamTables: readonly string[]): { offending: string[]; excused: string[] } {
  const named = (statement: string, tables: readonly string[]): boolean => tables.some((t) => new RegExp(`\\b${esc(t)}\\b`).test(statement));
  const offending: string[] = [];
  const excused: string[] = [];
  for (const statement of stripSqlComments(sqlText).split(";")) {
    if (!/\bcreate\s+policy\b/i.test(statement) && !/\bgrant\b[\s\S]*\bto\s+app_user\b/i.test(statement)) continue;
    const touchesStream = named(statement, streamTables) || /\b(?:fixture_stream_|org_stream_)\w*/.test(statement);
    (named(statement, TENANT_TABLES_EXCUSED) && !touchesStream ? excused : offending).push(statement);
  }
  return { offending, excused };
}

/** One folded file's text by its version, for the ordering differential ("" when absent). */
export function deltaText(v: number): string {
  const i = STREAM_DELTA_FILES.findIndex((f) => version(f) === v);
  return i === -1 ? "" : STREAM_DELTA_TEXTS[i]!;
}
