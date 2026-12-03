/**
 * `cron_gate()` (db/migration/deltas/V<n>__stream_cron_gate.sql), the part a Worker test can hold WITHOUT a database and without
 * importing `apps/web`: the SHAPE of the migration's text, and its keys against the Worker's.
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

/** The migration, found by NAME and never by number (a rebase renumbers it) in the nearest ancestor that holds db/migration/deltas. */
function findMigration(): string {
  let d = import.meta.dirname;
  for (let i = 0; i < 8; i++, d = dirname(d)) {
    let names: string[];
    try {
      names = readdirSync(join(d, "db/migration/deltas"));
    } catch {
      continue;
    }
    const hits = names.filter((n) => /^V\d+__stream_cron_gate\.sql$/.test(n));
    if (hits.length !== 1) throw new Error(`gate-sql: expected exactly one V<n>__stream_cron_gate.sql in ${d}/db/migration/deltas, found ${JSON.stringify(hits)}`);
    return join(d, "db/migration/deltas", hits[0]!);
  }
  throw new Error("gate-sql: db/migration/deltas was not found above " + import.meta.dirname);
}

const MIGRATION = readFileSync(findMigration(), "utf8");
/** The migration with its comments stripped: what is left is the code (and the one `comment on` literal). */
const CODE = MIGRATION.replace(/^\s*--.*$/gm, "").replace(/comment on function[\s\S]*?;\s*$/m, "");
/** The function's own body: everything before the grants (whose `revoke ... from public` is not a table read). */
const BODY = CODE.slice(0, CODE.indexOf("revoke all on function"));
/** The grants: everything from the first revoke on. */
const GRANTS = CODE.slice(CODE.indexOf("revoke all on function"));
/** Every table the function reads, as the migration names them. */
const TABLES = [...new Set([...BODY.matchAll(/\$\{flyway:defaultSchema\}\.(\w+)/g)].map((m) => m[1]!))].filter((t) => t !== "cron_gate").sort();

describe("cron_gate migration: the shape of the text (the database half is apps/web/src/server/__tests__/cron-gate-migration.test.ts)", () => {
  it("anti-vacuity: the function body and the grants were cut out of the file, and the function reads the 11 tables the Worker's four jobs need", () => {
    expect(BODY.length, "the body").toBeGreaterThan(1000);
    expect(GRANTS.length, "the grants").toBeGreaterThan(300);
    expect(BODY + GRANTS, "the two halves are the whole of the code").toBe(CODE);
    expect(TABLES).toEqual([
      "divisions", "email_outbox", "fixture_external_play", "fixture_stream_inputs", "fixture_stream_sessions", "fixture_video_meetings",
      "fixture_video_participants", "fixture_video_replays", "fixtures", "video_rooms_to_end", "youtube_broadcasts",
    ]);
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
    expect(froms.length, "from/join targets found").toBe(13);
    for (const t of froms) expect(t, `unqualified ${t}`).toMatch(/^(\$\{flyway:defaultSchema\}\.\w+|pg_catalog\.pg_roles)\)?$/);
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
    expect(gated.length, "gated rows").toBe(4);
    for (const j of gated) expect(j.gate, `${j.id} is gated by its own id`).toBe(j.id);
    expect(gated.map((j) => j.id).sort()).toEqual([...GATE_KEYS].sort());
  });
});
