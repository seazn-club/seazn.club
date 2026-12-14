// The V577 migration harness (plan 2026-12-06, "Migration tests find files by suffix"): a SCRATCH schema migrated by the real
// Flyway to the migration just before V577, seeded the way the database looked before it, then taken through V577 itself.
// Built by Task A2a; reused by C2 (the pass clock backfill), D4 (the chess package rate) and E2 (the legacy-plan repoint).
//
// Why Flyway and not a copy of the live tables: the live schema is already AFTER V577 (its columns, its rows), so "before"
// cannot be rebuilt from it without un-applying the file by hand, and a hand un-apply is a second copy of the migration that
// can drift from it. Here the "before" is what Flyway leaves at the previous version, and the "after" is what Flyway does with
// the file, placeholders and all. Seeds are real rows with their real parents: every foreign key is live (m8).
//
// What it costs: one Flyway run of every earlier migration into the scratch schema (about 8 s on a quiet machine; the callers
// give `beforeAll` minutes, not seconds, for a loaded one), and one more for V577. The scratch schema has a random name, so
// two suites using the harness at once never meet, and `close()` drops it.
//
// The file is found by its SUFFIX, never by its number (m3): whichever branch merges second renumbers, and no test moves.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import postgres from "postgres";
import { connectionOptions } from "@/lib/db";

const run = promisify(execFile);

/** The repository root, from apps/web/src/server/__tests__. */
const REPO = resolve(__dirname, "../../../../..");
const MIGRATIONS = join(REPO, "db/migration");
/** The suffix that names V577 whatever its number becomes. */
export const V577_SUFFIX = "__plan_limits_and_streaming_credits.sql";

interface MigrationFile {
  version: number;
  path: string;
}

/** Every versioned migration Flyway would read (db/flyway.toml: `locations = ["filesystem:db/migration"]`, recursive). */
function migrationFiles(): MigrationFile[] {
  const out: MigrationFile[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else {
        const m = /^V(\d+)__.+\.sql$/.exec(name);
        if (m) out.push({ version: Number(m[1]), path: p });
      }
    }
  };
  walk(MIGRATIONS);
  return out;
}

/** The file whose name ends with `suffix`, its version, and the version just before it, all from the tree. Throws unless exactly
 *  one file carries the suffix and an earlier migration exists, so a renamed or duplicated file fails loudly instead of testing the
 *  wrong one. */
export function migrationLocation(suffix: string): { file: string; version: number; previous: number; migrations: number } {
  const all = migrationFiles();
  const hits = all.filter((f) => f.path.endsWith(suffix));
  if (hits.length !== 1) throw new Error(`expected exactly one *${suffix}, found ${hits.length}`);
  const { path, version } = hits[0]!;
  const earlier = all.filter((f) => f.version < version).map((f) => f.version);
  if (earlier.length === 0) throw new Error(`no migration precedes V${version}`);
  return { file: path, version, previous: Math.max(...earlier), migrations: all.length };
}

/** V577's file and version, and the version just before it. */
export function v577Location(): { file: string; version: number; previous: number; migrations: number } {
  return migrationLocation(V577_SUFFIX);
}

export interface MigrationScratch {
  /** The scratch schema's name. */
  schema: string;
  /** A one-connection client whose search path is the scratch schema: seeds and reads name their tables bare. */
  db: postgres.Sql;
  /** The migration version the scratch schema is at right now. */
  version(): Promise<number>;
  /** Take the scratch schema through the migration under test (and nothing after it). Returns the `raise notice` lines it printed. */
  apply(): Promise<string[]>;
  /** Drop the scratch schema and close the client. Safe to call twice. */
  close(): Promise<void>;
}

export interface V577Scratch extends MigrationScratch {
  /** Take the scratch schema through V577 (and nothing after it). Returns the `raise notice` lines V577 printed. */
  applyV577(): Promise<string[]>;
}

/** The failure a migration meets when a catalogue lookup over EVERY schema (`pg_get_constraintdef(oid)` across `pg_constraint`, as V209
 *  and others do) reaches a relation another session has just dropped: Postgres says XX000 "could not open relation with OID <n>". The
 *  scratch schemas of the suites that use this harness are such relations, and so are the schemas other suites create and drop in the
 *  same database, so two suites running side by side can collide. It is nothing about the migration. */
export const DROPPED_UNDER_US = /could not open relation with OID \d+/;

/** How many runs one migrate gets when it keeps meeting a concurrent drop. The collision is a window of milliseconds in one lookup, so a
 *  run that meets it twice running is already rare; six is a bound, not an expectation. */
const MIGRATE_ATTEMPTS = 6;

/** A pause that grows with the attempt it follows and is spread by chance, so two suites that collided do not collide again in step. */
const migrateDelayMs = (after: number): number => 500 * after + Math.floor(Math.random() * 1000);

/**
 * Run `attempt` again when, and only when, it failed on `DROPPED_UNDER_US` - at most `attempts` runs in all - and say so each time. Every
 * other failure is thrown at once, and a collision that never clears is thrown (its last failure) after the bound. Safe for Flyway: the
 * script that met the collision is rolled back as a whole, and the next `migrate` continues from the last version that applied.
 */
export async function retryOnConcurrentDrop<T>(
  attempt: () => Promise<T>,
  opts: { attempts?: number; delayMs?: (after: number) => number; log?: (line: string) => void } = {},
): Promise<T> {
  const attempts = opts.attempts ?? MIGRATE_ATTEMPTS;
  const delayMs = opts.delayMs ?? migrateDelayMs;
  const log = opts.log ?? ((line: string) => console.warn(line));
  for (let n = 1; ; n++) {
    try {
      return await attempt();
    } catch (err) {
      const e = err as { message?: string; stdout?: string; stderr?: string };
      const text = `${e.message ?? ""}\n${e.stdout ?? ""}\n${e.stderr ?? ""}`;
      if (n >= attempts || !DROPPED_UNDER_US.test(text)) throw err;
      log(`[migration harness] a migration met a relation dropped by a concurrent suite (XX000); running it again, ${n}/${attempts} done`);
      await new Promise<void>((resolve) => setTimeout(resolve, delayMs(n)));
    }
  }
}

async function flyway(schema: string, target: number): Promise<string> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("the V577 harness needs DATABASE_URL");
  const { stdout, stderr } = await retryOnConcurrentDrop(() =>
    run("bash", [join(REPO, "scripts/flyway.sh"), "migrate", `-target=${target}`], {
      cwd: REPO,
      env: { ...process.env, DATABASE_URL: url, DB_SCHEMA: schema },
      maxBuffer: 64 * 1024 * 1024,
    }),
  );
  return `${stdout}\n${stderr}`;
}

/**
 * A scratch schema at the migration just before the one whose file name ends with `suffix`. Refuses a database that has Supabase's
 * `realtime.messages`: several earlier migrations (V403, V452, V537, V554-V556) create or replace policies on that SHARED table, so
 * a scratch run there would rewrite objects outside its own schema. The test databases (seazn-env, CI's Postgres service) have no
 * such table.
 */
export async function openMigrationScratch(suffix: string): Promise<MigrationScratch> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("the migration harness needs DATABASE_URL");
  const { version: target, previous } = migrationLocation(suffix);
  const schema = `v577h_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const opts = connectionOptions(url);
  const db = postgres(url, { max: 1, ssl: opts.ssl, connection: { search_path: schema }, onnotice: () => {} });
  const [{ shared }] = await db<{ shared: boolean }[]>`select to_regclass('realtime.messages') is not null as shared`;
  if (shared) {
    await db.end();
    throw new Error("the migration harness refuses a database with realtime.messages: earlier migrations rewrite its policies");
  }
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    try {
      await db.unsafe(`drop schema if exists "${schema}" cascade`);
    } finally {
      await db.end();
    }
  };
  const version = async () => {
    const [row] = await db.unsafe<{ v: number | null }[]>(
      `select max(version::int) as v from "${schema}".flyway_schema_history where success and version is not null`,
    );
    return row?.v ?? 0;
  };
  try {
    await flyway(schema, previous);
    const at = await version();
    if (at !== previous) throw new Error(`the scratch schema is at V${at}, expected V${previous}`);
  } catch (err) {
    await close();
    throw err;
  }
  return {
    schema,
    db,
    version,
    async apply() {
      const out = await flyway(schema, target);
      const at = await version();
      if (at !== target) throw new Error(`V${target} did not apply: the scratch schema is at V${at}\n${out}`);
      // Flyway prints a server notice as `DB: <message>`.
      return out
        .split("\n")
        .map((l) => /^DB:\s*(.*)$/.exec(l.trim())?.[1])
        .filter((l): l is string => l !== undefined);
    },
    close,
  };
}

/** A scratch schema at the migration before V577. */
export async function openV577Scratch(): Promise<V577Scratch> {
  const scratch = await openMigrationScratch(V577_SUFFIX);
  return { ...scratch, applyV577: scratch.apply };
}
