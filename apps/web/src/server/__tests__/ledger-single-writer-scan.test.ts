// W6 app PR B Task 7, fix round 1 (I2). The owed-reset guard (X-DE-12) sits in ONE place, `appendEventInTx`, on the premise that every write to a fixture's
// ledger goes through that function - so no door can skip it. That premise was a read, never a test. This scan makes it one: outside tests and docs, an
// `insert into score_events` appears in `engine-db/append-event.ts` and nowhere else. A second writer (a new import path, a repair script, a SQL function) turns
// this red, and whoever adds it either routes it through the funnel or puts the guard on the new door on purpose.
//
// COUNTED, as TEST-STRATEGY.md asks: the scan reports how many files it read and how many inserts it found, and zero of either is a failure; the detector is
// proven on planted text first (a second writer in every spelling it must read), so a regex that stops matching cannot read as a clean tree.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import type * as TS from "typescript";
import { describe, expect, it } from "vitest";

// `typescript` through require, not import: vite's import analysis chokes on the 10 MB CJS bundle (the forfeit-vocabulary scan's note).
const ts: typeof TS = createRequire(import.meta.url)("typescript");

const ROOT = new URL("../../../../../", import.meta.url).pathname; // repo root from apps/web/src/server/__tests__
const SELF = new URL(import.meta.url).pathname.slice(ROOT.length);
/** The one file that may write the ledger. */
const FUNNEL = "apps/web/src/server/engine-db/append-event.ts";

/** Every tracked or untracked-but-not-ignored file that mentions the table, outside tests, specs, docs and this file. Pathspec excludes, not a typed list of
 *  directories: a writer in a NEW directory is read. `git grep` exits 1 for "no hits" (read as none); any other exit is a broken scan and throws. */
function filesMentioningLedger(): string[] {
  try {
    return execFileSync(
      "git",
      [
        "grep",
        "--untracked",
        "-l",
        "-a",
        "-i",
        "-e",
        "score_events",
        "--",
        ".",
        ":(exclude,glob)**/__tests__/**",
        ":(exclude,glob)**/*.test.ts",
        ":(exclude,glob)**/*.test.tsx",
        ":(exclude,glob)**/*.spec.ts",
        ":(exclude,glob)apps/web/e2e/**",
        ":(exclude,glob)**/node_modules/**",
        ":(exclude)docs",
        ":(exclude).superpowers",
        ":(exclude).claude",
        ":(exclude,glob)**/*.md",
        `:(exclude)${SELF}`,
      ],
      { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    )
      .split("\n")
      .filter(Boolean);
  } catch (e) {
    if ((e as { status?: number }).status === 1) return [];
    throw e;
  }
}

/** The code with every comment removed, through the TypeScript printer (a parser: a `//` inside a SQL string is not a comment). Non-TS files are read as they are. */
const printer = ts.createPrinter({ removeComments: true });
function code(path: string, text: string): string {
  if (!/\.(ts|tsx|mts|cts)$/.test(path)) return text;
  const kind = path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return printer.printFile(ts.createSourceFile(path, text, ts.ScriptTarget.Latest, false, kind));
}

/** The writes to the ledger table a text holds: `insert into [schema.]["]score_events`, any case, any whitespace (a newline included), and a `copy` into it. */
const WRITE = /\b(?:insert\s+into|copy)\s+(?:"?[a-z_][a-z0-9_]*"?\s*\.\s*)?"?score_events\b/gi;
function ledgerWritesIn(path: string, text: string): number {
  return [...code(path, text).matchAll(WRITE)].length;
}

describe("the ledger has one writer: only append-event.ts inserts into score_events outside tests (the premise of the owed-reset funnel guard)", () => {
  it("the detector reads a second writer in every spelling it must, and nothing in prose or a comment", () => {
    const spellings = [
      "await tx`insert into score_events (id) values (${id})`;",
      "await sql`INSERT   INTO   score_events (id) values (1)`;",
      "await sql`insert\n  into\n  score_events (id) values (1)`;",
      "await sql`insert into seazn_club.score_events (id) values (1)`;",
      'await sql`insert into "score_events" (id) values (1)`;',
      "await sql`insert into public.\"score_events\" (id) values (1)`;",
      "await sql`copy score_events from stdin`;",
    ];
    let planted = 0;
    for (const text of spellings) {
      expect(ledgerWritesIn("zz-fake-writer.ts", text), `a writer spelled ${JSON.stringify(text)} is read`).toBe(1);
      planted++;
    }
    expect(planted, "spellings planted").toBe(spellings.length);
    // not writes: a comment, a read, a delete, a different table that shares a prefix
    for (const text of [
      "// insert into score_events is only ever done by the funnel\nconst x = 1;",
      "/* insert into score_events */ const y = 2;",
      "await sql`select * from score_events where fixture_id = ${id}`;",
      "await sql`delete from score_events where id = ${id}`;",
      "await sql`insert into score_events_archive (id) values (1)`;",
    ]) {
      expect(ledgerWritesIn("zz-not-a-writer.ts", text), `not a write: ${JSON.stringify(text)}`).toBe(0);
    }
  });

  it("outside tests and docs, the funnel is the only file that inserts into score_events (counted: files read, inserts found)", () => {
    const files = filesMentioningLedger();
    expect(files.length, "files that mention the ledger table outside tests (a zero here is a broken scan)").toBeGreaterThan(0);
    expect(files, "the funnel itself is among them").toContain(FUNNEL);
    const writers = new Map<string, number>();
    let read = 0;
    for (const file of files) {
      const n = ledgerWritesIn(file, readFileSync(`${ROOT}${file}`, "utf8"));
      read++;
      if (n > 0) writers.set(file, n);
    }
    expect(read, "files read").toBe(files.length);
    expect(writers.get(FUNNEL) ?? 0, "the funnel inserts (the correction's void and the candidate): a floor, so a regex that stops reading fails").toBeGreaterThan(0);
    expect([...writers.keys()], "no other file writes the ledger - route a new writer through appendEventInTx, or guard its door on purpose").toEqual([FUNNEL]);
  });
});

// W6 app PR B Task 8 (X-CH-10, ruling 305(b)). The funnel's guard refuses a result-less settle of an owed reset (X-DE-12: no abandon, void, cancel or "No result"),
// and names the organiser's ways out: a result, a walkover, the vacant title - and JOINT WINNERS. Joint winners is the one result-less settle that is not a ledger
// write: it stores the final `decided` with no outcome and `joint_winners_at` set (V499), and it never reaches the funnel, so the scan above cannot see it. It is the
// DECLARED EXCEPTION, and this scan makes it declared: outside tests, `usecases/joint-winners.ts` is the only file that sets that column, so a second way to settle a
// match without a result turns this red and whoever adds it either routes it through the funnel guard or names it here on purpose. (The usecase itself is proven
// to settle an owed reset and to hand the reset row back to `settleReset`: `usecases/__tests__/joint-winners-double-elim.test.ts`,
// `double-elim-owed-reset-refusals.test.ts`.)
const JOINT_WRITER = "apps/web/src/server/usecases/joint-winners.ts";

/** Every tracked or untracked-but-not-ignored file that mentions the column, outside tests, specs and docs. Same pathspec as the ledger scan. */
function filesMentioningJointColumn(): string[] {
  try {
    return execFileSync(
      "git",
      [
        "grep", "--untracked", "-l", "-a", "-i", "-e", "joint_winners_at", "--", ".",
        ":(exclude,glob)**/__tests__/**", ":(exclude,glob)**/*.test.ts", ":(exclude,glob)**/*.test.tsx", ":(exclude,glob)**/*.spec.ts",
        ":(exclude,glob)apps/web/e2e/**", ":(exclude,glob)**/node_modules/**", ":(exclude)docs", ":(exclude).superpowers", ":(exclude).claude",
        ":(exclude,glob)**/*.md", ":(exclude,glob)**/*.json", `:(exclude)${SELF}`,
      ],
      { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    )
      .split("\n")
      .filter(Boolean);
  } catch (e) {
    if ((e as { status?: number }).status === 1) return [];
    throw e;
  }
}

/** A SET of the column to a value that is not null (`joint_winners_at = now()`, `= ${at}`): the ruling being written. A clear (`= null`), a comparison
 *  (`=== null`, `== null`), a `where ... is null` test and a select of the column are not. */
const JOINT_SET = /\bjoint_winners_at\s*=(?![=>])(?!\s*null\b)/gi;
/** A `.sql` file's `--` comments are prose (the migration that adds the column describes the write); everything else goes through the TypeScript printer. */
const withoutSqlComments = (path: string, text: string): string => (path.endsWith(".sql") ? text.replace(/--.*$/gm, "") : code(path, text));
const jointSetsIn = (path: string, text: string): number => [...withoutSqlComments(path, text).matchAll(JOINT_SET)].length;

describe("joint winners is the one declared non-ledger way to settle a match without a result (the exception to the owed-reset funnel guard)", () => {
  it("the detector reads a second setter in every spelling it must, and nothing in a comment, a clear, a test or a select", () => {
    const sets = [
      "await tx`update fixtures set status = 'decided', outcome = null, joint_winners_at = now() where id = ${id}`;",
      "await sql`update fixtures set joint_winners_at=${at} where id = ${id}`;",
      "await sql`update fixtures set JOINT_WINNERS_AT\n  =\n  now() where id = ${id}`;",
    ];
    let planted = 0;
    for (const text of sets) {
      expect(jointSetsIn("zz-fake-setter.ts", text), `a setter spelled ${JSON.stringify(text)} is read`).toBe(1);
      planted++;
    }
    expect(planted, "spellings planted").toBe(sets.length);
    expect(jointSetsIn("zz-fake-function.sql", "update fixtures set joint_winners_at = now() where id = 1;"), "a setter in a SQL file is read").toBe(1);
    expect(jointSetsIn("zz-note.sql", "-- the ruling is stored as joint_winners_at = <when>\nalter table fixtures add column x int;"), "a SQL comment is not a setter").toBe(0);
    for (const text of [
      "// joint_winners_at = now() is only ever written by the joint-winners usecase\nconst x = 1;",
      "await tx`update fixtures set status = 'scheduled', joint_winners_at = null where id = ${id}`;",
      "await sql`select id from fixtures where joint_winners_at is not null`;",
      "await sql`select joint_winners_at from fixtures where id = ${id}`;",
      "if (f.joint_winners_at === null) throw new Error('x');",
      "const at = f.joint_winners_at == null ? null : iso(f.joint_winners_at);",
    ]) {
      expect(jointSetsIn("zz-not-a-setter.ts", text), `not a setter: ${JSON.stringify(text)}`).toBe(0);
    }
  });

  it("outside tests and docs, only usecases/joint-winners.ts sets joint_winners_at (counted: files read, setters found)", () => {
    const files = filesMentioningJointColumn();
    expect(files.length, "files that mention the column outside tests (a zero here is a broken scan)").toBeGreaterThan(0);
    expect(files, "the declared writer is among them").toContain(JOINT_WRITER);
    const setters = new Map<string, number>();
    let read = 0;
    for (const file of files) {
      const n = jointSetsIn(file, readFileSync(`${ROOT}${file}`, "utf8"));
      read++;
      if (n > 0) setters.set(file, n);
    }
    expect(read, "files read").toBe(files.length);
    expect(setters.get(JOINT_WRITER) ?? 0, "the usecase sets it (a floor, so a regex that stops reading fails)").toBeGreaterThan(0);
    expect([...setters.keys()], "no other file rules a final joint - a new result-less settle must pass the owed-reset guard or be named here").toEqual([JOINT_WRITER]);
  });
});
