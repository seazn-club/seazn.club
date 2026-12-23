/**
 * `cron_gate()` (db/migration/deltas/V<n>__stream_cron_gate*.sql: V570 defined it, later deltas of the family redefine it, and the NEWEST
 * is the live one), the part a Worker test can hold WITHOUT a database and without importing `apps/web`: the SHAPE of the newest
 * definition's text, and its keys against the Worker's.
 *
 * Everything that needs the database, or the app's own declarations (the state lists, the output-input roles, the statement each arm
 * mirrors, a row that alone opens each job's key), is in `apps/web/src/server/__tests__/cron-gate-migration.test.ts`: that is the
 * path CI's `smoke-db` job collects, and this package's CI step (the `gates` job, and the stg and prod deploys) has no database.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { GATE_KEYS } from "../src/gate";
import { JOBS } from "../src/schedule";

/** `db/migration`, in the nearest ancestor that holds it. */
function findMigrationDir(): string {
  let d = import.meta.dirname;
  for (let i = 0; i < 8; i++, d = dirname(d)) {
    try {
      readdirSync(join(d, "db/migration/deltas"));
      return join(d, "db/migration");
    } catch {
      continue;
    }
  }
  throw new Error("gate-sql: db/migration/deltas was not found above " + import.meta.dirname);
}
const MIGRATION_DIR = findMigrationDir();

/** The `cron_gate()` family, found by NAME and never by number (a rebase renumbers an unmerged one): `V<n>__stream_cron_gate*.sql`, oldest
 *  first. V570 defined the function; every later member redefines it (`create or replace`), so the LAST is the live definition. The word
 *  `stream` stays in every name (apps/web relay/__tests__/rls-static.test.ts folds deltas by it). */
const FAMILY = readdirSync(join(MIGRATION_DIR, "deltas"))
  .map((n) => /^V(\d+)__stream_cron_gate(?:_[a-z_]+)?\.sql$/.exec(n))
  .filter((m): m is RegExpExecArray => m !== null)
  .map((m) => ({ version: Number(m[1]), name: m[0], file: join(MIGRATION_DIR, "deltas", m[0]) }))
  .sort((a, b) => a.version - b.version);
if (FAMILY.length === 0) throw new Error("gate-sql: no V<n>__stream_cron_gate*.sql in db/migration/deltas");
const LATEST = FAMILY[FAMILY.length - 1]!;

/** A migration with its comments stripped: what is left is the code (and the one `comment on` literal). */
const codeOf = (text: string): string => text.replace(/^\s*--.*$/gm, "").replace(/comment on function[\s\S]*?;\s*$/m, "");
/** The function's own body: its `create` up to the grants (whose `revoke ... from public` is not a table read). */
const bodyOf = (code: string): string => code.slice(code.indexOf("create or replace function"), code.indexOf("revoke all on function"));
/** Every table a function body reads, as the migration names them (every schema-qualified name but the function itself). */
const tablesOf = (body: string): string[] => [...new Set([...body.matchAll(/\$\{flyway:defaultSchema\}\.(\w+)/g)].map((m) => m[1]!))].filter((t) => t !== "cron_gate").sort();

const MIGRATION = readFileSync(LATEST.file, "utf8");
const CODE = codeOf(MIGRATION);
const BODY = bodyOf(CODE);
/** What stands before the function: the column V598's owed-table arm reads, or nothing. */
const PREAMBLE = CODE.slice(0, CODE.indexOf("create or replace function"));
/** The grants: everything from the first revoke on. */
const GRANTS = CODE.slice(CODE.indexOf("revoke all on function"));
const TABLES = tablesOf(BODY);

describe("cron_gate migration: the shape of the text (the database half is apps/web/src/server/__tests__/cron-gate-migration.test.ts)", () => {
  it("anti-vacuity: the function body and the grants were cut out of the NEWEST definition, and it still reads every table V570's did", () => {
    expect(BODY.length, "the body").toBeGreaterThan(1000);
    expect(GRANTS.length, "the grants").toBeGreaterThan(300);
    expect(PREAMBLE + BODY + GRANTS, "the three parts are the whole of the code").toBe(CODE);
    expect(PREAMBLE, "before the function: a lock limit and one column, and no other statement").toMatch(
      /^\s*(set local lock_timeout = '5s';\s*alter table \$\{flyway:defaultSchema\}\.fixture_external_play add column if not exists table_settled_at timestamptz;\s*comment on column \S+ is\s*'[^']*(''[^']*)*';\s*)?$/,
    );
    expect(FAMILY[0]!.name, "the family starts at the merged V570").toMatch(/^V570__stream_cron_gate\.sql$/);
    // The tables are not typed here: V570's own are read from V570's text, and a later definition may add (the pre-mint arm reads the
    // competition, its stages, the round opens and the online package) but must not stop reading what the first four jobs needed.
    const first = tablesOf(bodyOf(codeOf(readFileSync(FAMILY[0]!.file, "utf8"))));
    expect(first.length, "V570's tables were read").toBeGreaterThan(0);
    for (const t of first) expect(TABLES, `the newest definition (${LATEST.name}) still reads ${t}`).toContain(t);
    expect(TABLES.length, "the newest definition's tables").toBeGreaterThanOrEqual(first.length);
  });

  it("the NEWEST definition of cron_gate() is the one this file reads: no later delta redefines it under a name outside the family", () => {
    // Every migration under db/migration at or past the family's first version, whatever its name, that (re)defines the function.
    const all = (readdirSync(MIGRATION_DIR, { recursive: true }) as string[])
      .map((rel) => ({ rel, m: /(?:^|\/)V(\d+)__[^/]*\.sql$/.exec(rel) }))
      .filter((x): x is { rel: string; m: RegExpExecArray } => x.m !== null)
      .map((x) => ({ rel: x.rel, version: Number(x.m[1]) }))
      .filter((x) => x.version >= FAMILY[0]!.version);
    expect(all.length, "anti-vacuity: migrations at or past V570 were scanned").toBeGreaterThanOrEqual(FAMILY.length);
    const definers = all.filter((x) => /create or replace function \$\{flyway:defaultSchema\}\.cron_gate\(\)/.test(readFileSync(join(MIGRATION_DIR, x.rel), "utf8")));
    // positive pair: every member of the family IS a definer, so the scan can see one
    for (const f of FAMILY) expect(definers.map((d) => d.rel), `${f.name} defines cron_gate()`).toContain(`deltas/${f.name}`);
    const newest = definers.reduce((a, b) => (b.version > a.version ? b : a));
    expect(`${MIGRATION_DIR}/${newest.rel}`, "the newest definer of cron_gate() is the file this test reads").toBe(LATEST.file);
  });

  it("is a read: SECURITY DEFINER, STABLE, search_path pinned empty, and not one write statement in the body", () => {
    expect(BODY).toMatch(/create or replace function \$\{flyway:defaultSchema\}\.cron_gate\(\) returns jsonb\s+language plpgsql stable security definer\s+set search_path = ''/);
    // `execute` is not a write in the grants (a revoke loop uses it), but the BODY has none: it never builds a statement.
    expect(BODY).not.toMatch(/\b(insert|update|delete|truncate|merge|alter|drop|create (table|index|schema|role)|perform|execute|grant|revoke)\b/i);
    // the one write-shaped thing outside the body: a revoke built from the function's own ACL, and nothing else executed
    const executes = [...GRANTS.matchAll(/\bexecute\b(?!\s+on function)\s+(.{0,200})/gi)].map((m) => m[1]!);
    expect(executes.length, "execute statements in the grants").toBe(1);
    expect(executes[0]).toMatch(/^pg_catalog\.format\('revoke all on function \$\{flyway:defaultSchema\}\.cron_gate\(\) from %I', other_grantee\)/);
  });

  it("every table it reads is schema-qualified (an empty search_path resolves nothing else)", () => {
    const froms = [...BODY.matchAll(/\b(?:from|join)\s+(\S+)/g)].map((m) => m[1]!);
    // Not a typed count: a table may be read in several arms, so the count only has to be at least one per table the function names, and
    // the tables a from/join names must be EXACTLY the tables the body names anywhere (a table reached some other way, or one named
    // without its schema, would make the two differ).
    expect(froms.length, "from/join targets found").toBeGreaterThanOrEqual(TABLES.length);
    for (const t of froms) expect(t, `unqualified ${t}`).toMatch(/^(\$\{flyway:defaultSchema\}\.\w+|pg_catalog\.pg_roles)\)?$/);
    const fromTables = [...new Set(froms.map((t) => /^\$\{flyway:defaultSchema\}\.(\w+)/.exec(t)?.[1]).filter((t): t is string => t !== undefined))].sort();
    expect(fromTables, "the tables a from/join reads are the tables the body names").toEqual(TABLES);
  });

  it("execute goes to service_role only: public is revoked, every other grantee is revoked from the function's own ACL, and the one role named is guarded (a plain Postgres has none)", () => {
    expect(GRANTS).toMatch(/^revoke all on function \$\{flyway:defaultSchema\}\.cron_gate\(\) from public;/);
    const grants = [...GRANTS.matchAll(/\bgrant\s+(.+?)\s+to\s+(\w+)/gi)].map((m) => m[2]);
    expect(grants.length, "grants found").toBe(2);
    expect(new Set(grants)).toEqual(new Set(["service_role"]));
    // the revoke is a loop over the function's own ACL, so it names no role: not the Supabase API roles (the migration-wide
    // realtime-role sweep refuses a file that does), not any other
    expect(CODE).not.toMatch(/\b(anon|authenticated)\b/);
    expect(GRANTS).toMatch(/pg_catalog\.aclexplode\(p\.proacl\)/);
    expect(GRANTS).toMatch(/a\.grantee <> 0\s+and a\.grantee <> p\.proowner\s+and a\.grantee is distinct from \(select r\.oid from pg_catalog\.pg_roles r where r\.rolname = 'service_role'\)/);
    // the two grants are inside the pg_roles guard
    const guard = /if exists \(select from pg_catalog\.pg_roles where rolname = 'service_role'\) then([\s\S]*?)end if;/.exec(GRANTS);
    expect(guard, "the service_role guard").not.toBeNull();
    expect([...guard![1]!.matchAll(/\bgrant\s+.+?\s+to\s+service_role/gi)].length, "both grants are inside it").toBe(2);
  });

  it("answers exactly the gated jobs' ids as keys: the Worker's GATE_KEYS, and the rows of the schedule that carry a gate", () => {
    const keys = [...CODE.matchAll(/^\s{4}'([a-z-]+)',/gm)].map((m) => m[1]!);
    expect(keys.sort()).toEqual([...GATE_KEYS].sort());
    const gated = JOBS.filter((j) => j.gate !== undefined);
    expect(gated.length, "gated rows").toBe(5);
    for (const j of gated) expect(j.gate, `${j.id} is gated by its own id`).toBe(j.id);
    expect(gated.map((j) => j.id).sort()).toEqual([...GATE_KEYS].sort());
  });
});
