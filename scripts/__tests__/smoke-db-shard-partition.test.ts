// ci.yml splits src/server + src/lib across several DB jobs (six today: smoke-db,
// smoke-db-ad, smoke-db-app, smoke-db-outliers, smoke-db-st, smoke-db-usecases; a seventh,
// smoke-db-src-app, runs src/app and is pinned by the last describe below) by giving
// each an exclude-glob, USECASES_EXCLUDE, that drops every src/server/usecases test
// outside that job's own range of first letters (smoke-db-st: of first TWO letters,
// the `st*` files split off [s-z] on 2026-11-30). That split is only safe while the
// globs stay exhaustive (no file runs in no job) and disjoint (no file runs in
// two). Neither property is visible from reading any one job, and a file that
// runs in NO job is exactly the silent-coverage-loss failure the #339
// collection reconciliation exists to prevent — except the reconciliation
// cannot see it here, because each job reconciles only its own narrowed
// listing.
//
// So this test is the thing that sees it. It derives every glob, AND the paths
// each job hands vitest, from ci.yml rather than restating them, because a copy
// here would drift from the workflow and then prove a partition nobody runs.
//
// Concretely: each glob is a negated class, `[!a-d]*.test.*` — "every usecases
// test whose name does not start with my letters" — or a brace of them where a
// range is cut at a second letter (`{[!s-z]*,st*}.test.*` and `{[!s]*,s[!t]*}.test.*`).
// A new usecases test named with a leading digit, capital or underscore matches
// EVERY job's glob, so it runs in NONE. Today zero do. This is what fails when the
// first one appears; the opposite mistake (two jobs claiming a letter) fails it too.
//
// Why the split is cut with --exclude rather than --shard, which would need no
// globs and rebalance itself: vitest 4.1.9 honours `vitest run --shard` but
// SILENTLY IGNORES `vitest list --shard` (verified: 247 files for 1/2, for 2/2,
// and unsharded), and the reconciliation is built on `vitest list`.
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

// Resolved from THIS FILE, not cwd: a cwd-relative root reads whichever checkout
// the runner happens to sit in. In a worktree that is a different tree entirely,
// and the test would pass or fail on the wrong ci.yml.
const REPO_ROOT = join(import.meta.dirname, "../..");
const CI_YML = join(REPO_ROOT, ".github/workflows/ci.yml");
const USECASES = "src/server/usecases/";
/**
 * The one job that takes NO usecases letters (2026-11-26: smoke-db keeps src/lib and the rest of src/server, and
 * its old [a-d] letters moved to smoke-db-ad). Stated here, so a boundary typo that empties any OTHER job's share
 * is still a failure, and so is this job quietly taking letters back.
 */
const NO_USECASES = ["smoke-db"];
/**
 * The job cut by per-file TIME out of a heavier range (2026-11-30: the `st*` files, 58 of [s-z]'s 276 but 913s of its
 * 2205s), so far smaller in file COUNT on purpose. It is held to a share that is smaller than an even one rather than
 * counted into it: counting it drags the even share down and trips the tripwire on jobs that did not change.
 */
const CARVED_BY_TIME = ["smoke-db-st"];
/** The two jobs the [s-z] range is split between, and the one file whose solver assertion stays with the first. */
const SZ = "smoke-db-usecases";
const ST = "smoke-db-st";
const SOLVER_FILE = "schedule-solver-telemetry.test.ts";

interface DbJob {
  id: string;
  /** The job's USECASES_EXCLUDE value. */
  glob: string;
  /** The positional paths of the ONE run step that passes `--exclude "$USECASES_EXCLUDE"`. */
  runPaths: string[];
  /** The paths after `--` of the reconciliation call that passes the same exclude. */
  reconciledPaths: string[];
  /** The whole job, comment lines dropped and continuation lines joined. */
  live: string;
}

/**
 * Every job in ci.yml that declares USECASES_EXCLUDE, with what it runs.
 *
 * Regex rather than a YAML parse because no YAML library is a declared root
 * dependency, and toolchain.test.ts enforces that every dependency scripts/
 * imports is declared. The repo's other workflow-reading guards (toolchain and
 * db-suite-ci-wiring among them) all read the raw text the same way. Job keys
 * sit at exactly two spaces under `jobs:`; comment lines are dropped first so
 * prose that quotes a command cannot be mistaken for one.
 */
const dbJobs = (): DbJob[] => {
  const text = readFileSync(CI_YML, "utf8");
  const body = text.slice(text.indexOf("\njobs:"));
  const blocks = body.split(/\n(?= {2}[A-Za-z][\w-]*:\s*\n)/).slice(1);
  const jobs: DbJob[] = [];
  for (const block of blocks) {
    const id = /^ {2}([A-Za-z][\w-]*):/.exec(block)![1];
    const live = block
      .split("\n")
      .filter((l) => !/^\s*#/.test(l))
      .join("\n")
      // run: lines continue with a trailing backslash in the reconciliation
      .replace(/\\\n\s*/g, " ");
    const globs = [...live.matchAll(/^\s*USECASES_EXCLUDE:\s*"([^"]+)"\s*$/gm)].map((m) => m[1]);
    if (globs.length === 0) continue;
    expect(globs, `${id}: declares USECASES_EXCLUDE once`).toHaveLength(1);

    const runs = [...live.matchAll(/npm test --workspace apps\/web -- .*?--exclude "\$USECASES_EXCLUDE" ([^\n]+)$/gm)];
    expect(runs, `${id}: exactly one vitest run narrowed by USECASES_EXCLUDE`).toHaveLength(1);
    const recon = [
      ...live.matchAll(/check-vitest-collection\.ts .*?--exclude "\$USECASES_EXCLUDE" -- ([^\n]+)$/gm),
    ];
    expect(recon, `${id}: exactly one reconciliation narrowed by USECASES_EXCLUDE`).toHaveLength(1);

    const words = (s: string) => s.trim().split(/\s+/);
    jobs.push({ id, glob: globs[0], runPaths: words(runs[0][1]), reconciledPaths: words(recon[0][1]), live });
  }
  return jobs;
};

/**
 * `vitest list --filesOnly` for these paths, narrowed by these globs.
 *
 * Read the timeout situation before touching this file. These tests run in
 * ci.yml's "Repo-root scripts tests" step, which invokes the root vitest binary
 * from the REPO ROOT — where, as that step's own comment records, no
 * vitest.config.* is discovered. So no repo-wide `testTimeout` convention is in
 * force and vitest's 5s DEFAULT applies, not apps/web's 30s, while a single
 * `vitest list` spawn costs ~1-3s locally and more on a runner sharing four
 * cores with a Postgres and a Redis container.
 *
 * THE FIX IS THE `--testTimeout=30000` IN ci.yml, not anything here. It lives in
 * the workflow rather than as an inline `{ timeout }` because an inline value
 * silently overrides whatever the caller passes — the defect behind #363, where
 * someone hits a CI timeout, passes the flag, watches it fail identically, and
 * concludes the test hangs.
 *
 * What IS here: the listings are spawned CONCURRENTLY and memoised, so with
 * four jobs the partition test costs one listing's wall time plus contention
 * (five spawns), not five in series, and the balance test reuses them all.
 */
const listCache = new Map<string, Promise<Set<string>>>();
const run = promisify(execFile);
const listed = (paths: string[], excludes: string[]): Promise<Set<string>> => {
  const key = JSON.stringify([paths, excludes]);
  const hit = listCache.get(key);
  if (hit) return hit;
  const args = ["vitest", "list", "--filesOnly", ...excludes.flatMap((g) => ["--exclude", g]), ...paths];
  const p = run("npx", args, {
    cwd: join(REPO_ROOT, "apps/web"),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }).then(
    ({ stdout }) =>
      new Set(
        stdout
          .split("\n")
          .map((l) => l.trim())
          .filter((l) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(l))
          .map((l) => l.replace(/^.*?(apps\/web\/)?src\//, "src/")),
      ),
  );
  listCache.set(key, p);
  return p;
};

/** Each job's listing, keyed by job id, plus the un-narrowed listing of every path any job runs. */
const partition = async () => {
  const jobs = dbJobs();
  const universePaths = [...new Set(jobs.flatMap((j) => j.runPaths))].sort();
  const [full, ...perJob] = await Promise.all([
    listed(universePaths, []),
    ...jobs.map((j) => listed(j.runPaths, [j.glob])),
  ]);
  return { jobs, universePaths, full, perJob };
};

describe("ci.yml's DB-job partition of src/server + src/lib", () => {
  it("finds at least two DB jobs, each narrowing ONE run and ITS reconciliation by its own glob", () => {
    // Shape first, so the set comparisons below cannot quietly prove something
    // narrower: every job that declares a glob uses it in exactly one run, and
    // reconciles exactly the paths it ran (a reconciliation over other paths
    // would "pass" a run that dropped a tree).
    const jobs = dbJobs();
    expect(jobs.length, `DB jobs found: ${jobs.map((j) => j.id).join(", ")}`).toBeGreaterThanOrEqual(2);
    for (const j of jobs) {
      expect(j.reconciledPaths, `${j.id}: reconciles the paths it ran`).toEqual(j.runPaths);
      // `*.test.*` closes a plain glob; a brace of globs closes with `}.test.*` (the alternatives are bare patterns).
      expect(j.glob, `${j.id}: the .test.* anchor (a bare letter glob prunes whole DIRECTORIES)`).toMatch(
        /[*}]\.test\.\*$/,
      );
    }
    // The universe is src/server + src/lib: the paths the split was made over.
    expect([...new Set(jobs.flatMap((j) => j.runPaths))].sort()).toEqual(["src/lib", "src/server", "src/server/usecases"]);
  });

  it("puts every file under src/server + src/lib in exactly one DB job", async () => {
    const { jobs, full, perJob } = await partition();

    // Anti-vacuity: an empty listing would make every comparison below pass.
    expect(full.size, "files under src/server + src/lib").toBeGreaterThan(0);
    perJob.forEach((s, i) => expect(s.size, `${jobs[i].id}: files listed`).toBeGreaterThan(0));

    const owners = new Map<string, string[]>();
    for (const f of full) owners.set(f, []);
    perJob.forEach((s, i) => {
      for (const f of s) owners.set(f, [...(owners.get(f) ?? []), jobs[i].id]);
    });
    const twice = [...owners].filter(([, o]) => o.length > 1).map(([f, o]) => `${f}  (${o.join(", ")})`).sort();
    const nowhere = [...owners].filter(([, o]) => o.length === 0).map(([f]) => f).sort();
    const stray = [...owners.keys()].filter((f) => !full.has(f)).sort();

    expect(twice, `these files run in TWO OR MORE jobs, against different databases:\n  ${twice.join("\n  ")}`).toEqual(
      [],
    );
    expect(nowhere, `these files run in NO job — silent coverage loss:\n  ${nowhere.join("\n  ")}`).toEqual([]);
    expect(stray, `listed by a job but not under the paths any job runs:\n  ${stray.join("\n  ")}`).toEqual([]);

    // Exhaustive AND disjoint together mean the shares partition the whole. The
    // size identity is asserted separately so a failure says which property
    // broke rather than just "sets differ".
    const checked = perJob.reduce((n, s) => n + s.size, 0);
    expect(checked, `${checked} files across ${jobs.length} jobs vs ${full.size} in the tree`).toBe(full.size);
  });

  it("gives every DB job a share of usecases, none so lopsided that the split stops buying wall clock", async () => {
    // A count check, not a timing one — CI wall clock is not measurable from a
    // unit test, and the shares are uneven ON PURPOSE (smoke-db also carries
    // src/lib and the rest of src/server, smoke-db-outliers the DB-gated outliers).
    // The letters were picked from file counts weighted by a measured per-file
    // cost (ci.yml, header above smoke-db); the jobs now upload per-file timings
    // so the next move can use real ones.
    //
    // Deliberately loose. This must not fail on ordinary growth — it is a
    // tripwire for one job swallowing the work (a boundary typo, a deleted
    // job), not a balance gate. Its bound is 1.5x an even share.
    const { jobs, full, perJob } = await partition();
    const uc = [...full].filter((f) => f.startsWith(USECASES)).length;
    expect(uc, "usecases test files").toBeGreaterThan(0);
    const shares = perJob.map((s) => [...s].filter((f) => f.startsWith(USECASES)).length);
    expect(shares.reduce((a, b) => a + b, 0), "usecases files summed over the jobs").toBe(uc);

    const claiming = jobs.filter((j) => !NO_USECASES.includes(j.id));
    expect(jobs.length - claiming.length, "the jobs named as taking no usecases all exist").toBe(NO_USECASES.length);
    const carved = jobs.filter((j) => CARVED_BY_TIME.includes(j.id));
    expect(carved.length, "the jobs named as carved out by time all exist").toBe(CARVED_BY_TIME.length);
    const carvedFiles = carved.reduce((n, j) => n + shares[jobs.indexOf(j)], 0);
    expect(carvedFiles, "anti-vacuity: the carved-out jobs run usecases files").toBeGreaterThan(0);
    // The even share is over the jobs cut by LETTER; the carved-out ones are bounded by it below, not counted in it.
    const even = (uc - carvedFiles) / (claiming.length - carved.length);
    jobs.forEach((j, i) => {
      if (NO_USECASES.includes(j.id)) {
        expect(shares[i], `${j.id} takes no usecases letters`).toBe(0);
        return;
      }
      expect(shares[i], `${j.id}: usecases files`).toBeGreaterThan(0);
      if (CARVED_BY_TIME.includes(j.id)) {
        expect(shares[i], `${j.id} was carved out of a heavier range, so it must hold fewer files than an even share`).toBeLessThan(even);
        return;
      }
      // Headroom at the [st] carve (2026-11-30): even 210.25, bound ~315, [i-r] at 281, so ~34 new files there trip it.
      expect(
        shares[i],
        `${j.id} runs ${shares[i]} of ${uc} usecases files (even share ${even.toFixed(1)}). Recompute the boundary letters from a real run's per-file times (the DB jobs' vitest-results artifacts).`,
      ).toBeLessThan(even * 1.5);
    });
  });

  // ENV IS PRESERVED PER FILE (ci.yml, header above smoke-db). usecases [a-d] ran inside smoke-db until 2026-11-26,
  // so smoke-db-ad has to hand them the same process environment and the same database: a variable lost or gained in
  // the move changes which legs of a test run (a Stripe or AI-fixture gate skips, a date-boundary suite stops
  // crossing its boundary) with no test file changing and the job still green.
  it("gives usecases [a-d] the environment and the Postgres time zone they had inside smoke-db", () => {
    const jobs = dbJobs();
    const from = jobs.find((j) => j.id === "smoke-db");
    const to = jobs.find((j) => j.id === "smoke-db-ad");
    expect(from, "a smoke-db job").toBeDefined();
    expect(to, "a smoke-db-ad job").toBeDefined();

    const jobEnv = (live: string): string[] => {
      const block = /\n {4}env:\n((?: {6}.*\n|\s*\n)+)/.exec(live);
      expect(block, "a job-level env block").not.toBeNull();
      return block![1]
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l !== "" && !l.startsWith("USECASES_EXCLUDE:"))
        .sort();
    };
    const env = jobEnv(from!.live);
    expect(env.length, "anti-vacuity: variables compared").toBeGreaterThan(10);
    expect(jobEnv(to!.live)).toEqual(env);

    /** The step-level env of the one run step narrowed by the job's glob. */
    const runStepEnv = (live: string): string[] => {
      const step = live.split(/\n {6}- /).filter((s) => /npm test --workspace apps\/web -- .*--exclude "\$USECASES_EXCLUDE"/.test(s));
      expect(step, "the narrowed run step").toHaveLength(1);
      return step[0]
        .slice(step[0].indexOf("\n        env:\n"))
        .split("\n")
        .filter((l) => /^ {10}[A-Z_]+:/.test(l))
        .map((l) => l.trim())
        .sort();
    };
    const stepEnv = runStepEnv(from!.live);
    expect(stepEnv.length, "anti-vacuity: step variables compared").toBeGreaterThan(1);
    expect(runStepEnv(to!.live)).toEqual(stepEnv);

    for (const j of [from!, to!]) {
      expect(j.live, `${j.id}: the non-UTC session time zone`).toMatch(/\n {8}command: postgres -c timezone=Etc\/GMT-14\n/);
    }
  });
});

// smoke-db-st takes the `st*` usecases files out of smoke-db-usecases ([s-z]) on 2026-11-30: 58 files, 913s of [s-z]'s
// 2205s of per-file time. It is a copy of [s-z]'s job by design (the env is preserved per file), so this block pins both
// halves of that: the FILE SET differs exactly by the rule "starts with st", and everything else is identical.
describe("smoke-db-st: the `st*` usecases files, split off [s-z]", () => {
  const job = (id: string): DbJob => {
    const found = dbJobs().find((j) => j.id === id);
    expect(found, `a ${id} job`).toBeDefined();
    return found!;
  };
  const base = (f: string) => f.split("/").pop()!;

  it("runs exactly the usecases files whose name starts with st, and [s-z] runs none of them and keeps the rest", async () => {
    const { jobs, full, perJob } = await partition();
    const share = (id: string) => perJob[jobs.findIndex((j) => j.id === id)];
    const usecases = [...full].filter((f) => f.startsWith(USECASES));

    // The expected sets come from the file NAMES and the rule (st* | the rest of s-z), never from either job's glob:
    // a glob read back from ci.yml would prove only that ci.yml agrees with itself.
    const wantSt = usecases.filter((f) => base(f).startsWith("st")).sort();
    const wantSz = usecases.filter((f) => /^[s-z]/.test(base(f)) && !base(f).startsWith("st")).sort();
    expect(wantSt.length, "anti-vacuity: st* usecases files in the tree").toBeGreaterThan(0);
    expect(wantSz.length, "anti-vacuity: s-z usecases files outside st*").toBeGreaterThan(0);

    expect([...share(ST)].sort(), `${ST} runs every st* file and nothing else`).toEqual(wantSt);
    expect([...share(SZ)].sort(), `${SZ} runs every s-z file outside st* and nothing else`).toEqual(wantSz);

    // The solver assertion is about one file, which begins `sc`: it stays with [s-z], with its step.
    expect(
      wantSz.some((f) => base(f) === SOLVER_FILE),
      `${SOLVER_FILE} is in the tree and in ${SZ}`,
    ).toBe(true);
    expect(job(SZ).live, `${SZ} keeps the solver assertion`).toContain("- name: Assert the solver-dependent telemetry tests actually ran");
    expect(job(ST).live, `${ST} has no solver assertion (its file is not here)`).not.toContain(SOLVER_FILE);
  });

  // The two jobs are compared as TEXT with their own names normalised, because a field-by-field check lists only what
  // someone thought of: a lost service option or a dropped setup step is exactly what a copy loses.
  it("is a copy of [s-z]: same runner, condition, services, Postgres time zone, job env, and every setup step", () => {
    const sz = job(SZ);
    const st = job(ST);
    // `USECASES_EXCLUDE` and the job's id and display name are the three lines that SHOULD differ.
    const header = (live: string) =>
      live
        .split("\n    steps:\n")[0]
        .split("\n")
        .filter((l) => l.trim() !== "" && !/^ {2}[\w-]+:$/.test(l) && !/^ {4}name:/.test(l) && !/^ {6}USECASES_EXCLUDE:/.test(l));
    const szHeader = header(sz.live);
    expect(szHeader.length, "anti-vacuity: header lines compared").toBeGreaterThan(15);
    expect(header(st.live)).toEqual(szHeader);
    for (const j of [sz, st]) {
      expect(j.live, `${j.id}: needs changes`).toMatch(/\n {4}needs: changes\n/);
      expect(j.live, `${j.id}: the non-UTC session time zone`).toMatch(/\n {8}command: postgres -c timezone=Etc\/GMT-14\n/);
      expect(j.live, `${j.id}: skips on a content-only change`).toContain(
        "\n    if: needs.changes.outputs.code == 'true' && needs.changes.outputs.content != 'true'\n",
      );
    }

    /** Steps keyed by their first line, with this job's own names (container, secret, results file, range) normalised. */
    const steps = (j: DbJob) =>
      j.live
        .split(/\n {6}- /)
        .slice(1)
        .map((s) =>
          s
            .replace(/placement-(?:usecases|st)\b/g, "placement-X")
            .replace(/ci-(?:usecases|st)-secret/g, "ci-X-secret")
            .replace(/vitest-results-usecases(?:-st)?\.json/g, "vitest-results-X.json")
            .replace(/usecases \[(?:s-z|st)\]/g, "usecases [X]")
            .replace(/\n\s*\n/g, "\n")
            .trimEnd(),
        )
        // each job's own assertion differs by design and is exercised below
        .filter((s) => !s.startsWith("name: Assert the "));
    const szSteps = steps(sz);
    expect(szSteps.length, "anti-vacuity: steps compared").toBeGreaterThan(10);
    expect(steps(st).map((s) => s.split("\n")[0])).toEqual(szSteps.map((s) => s.split("\n")[0]));
    expect(steps(st)).toEqual(szSteps);
  });

  describe("its anti-vacuity step, run for real against stand-in vitest reports", () => {
    const STEP = "Assert the st share collected and ran";
    const RESULTS = "apps/web/vitest-results-usecases-st.json";
    const UC = "/runner/work/seazn.club/seazn.club/apps/web/src/server/usecases";

    /** The `node -e '...'` argument of the step, exactly as the runner would hand it to node. */
    const script = (): string => {
      const live = job(ST).live;
      const at = live.indexOf(`- name: ${STEP}\n`);
      expect(at, `a step named "${STEP}" in ${ST}`).toBeGreaterThan(-1);
      const open = live.indexOf("node -e '\n", at);
      const next = live.indexOf("\n      - ", at);
      expect(open, "the step runs a node -e script").toBeGreaterThan(-1);
      expect(next === -1 || open < next, "that script belongs to THIS step").toBe(true);
      const close = live.indexOf("\n          '\n", open);
      expect(close, "the script's closing quote").toBeGreaterThan(open);
      return live.slice(open + "node -e '\n".length, close);
    };

    const file = (name: string, statuses: string[]) => ({
      name: name.startsWith("/") ? name : `${UC}/__tests__/${name}`,
      status: statuses.includes("failed") ? "failed" : "passed",
      assertionResults: statuses.map((status, i) => ({ fullName: `case ${i}`, status })),
    });
    const report = (files: ReturnType<typeof file>[], over: Record<string, unknown> = {}) => ({
      numTotalTests: files.reduce((n, f) => n + f.assertionResults.length, 0),
      numPassedTests: files.reduce((n, f) => n + f.assertionResults.filter((a) => a.status === "passed").length, 0),
      numFailedTestSuites: files.filter((f) => f.status === "failed").length,
      testResults: files,
      ...over,
    });

    let ran = 0;
    /** Runs the step's script in a scratch checkout holding `json` (or no file when it is null). */
    const exec = (json: unknown | null): { status: number; out: string } => {
      const cwd = mkdtempSync(join(tmpdir(), "st-assert-"));
      if (json !== null) {
        mkdirSync(join(cwd, "apps/web"), { recursive: true });
        writeFileSync(join(cwd, RESULTS), JSON.stringify(json));
      }
      ran++;
      try {
        const out = execFileSync("node", ["-e", script()], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
        return { status: 0, out };
      } catch (err) {
        const e = err as { status?: number; stdout?: string; stderr?: string };
        return { status: e.status ?? -1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
      }
    };

    it("passes a share that collected and ran, including a nested st file", () => {
      const ok = report([
        file("stream-auto.test.ts", ["passed", "passed"]),
        file("stage-points.test.ts", ["passed", "skipped"]),
        file(`${UC}/billing/__tests__/stripe-x.test.ts`, ["passed"]),
      ]);
      const r = exec(ok);
      // The counts are the fixture's own, read off the report built above, not typed a second time.
      expect(ok.numTotalTests, "anti-vacuity: the fixture has a skipped test, so passed < total").toBeGreaterThan(ok.numPassedTests);
      expect(r.out).toContain(`usecases [st]: ${ok.numPassedTests}/${ok.numTotalTests} tests passed in ${ok.testResults.length} files`);
      expect(r.status).toBe(0);
    });

    it("fails a run that reported no tests, whether or not any file is listed", () => {
      const none = exec(report([]));
      expect(none.out).toContain("::error::the st run reported 0 files and 0 tests");
      expect(none.status).toBe(1);
      // A file that listed but ran nothing: 0 tests, one empty suite, and numFailedTestSuites held at 0 so ONLY the
      // zero-tests guard can catch it.
      const empty = exec(report([{ name: `${UC}/__tests__/stream-x.test.ts`, status: "passed", assertionResults: [] }]));
      expect(empty.out).toContain("1 files and 0 tests");
      expect(empty.status).toBe(1);
    });

    it("fails a suite that failed, and names the one that never collected", () => {
      const noCollect = file("stream-broken.test.ts", []);
      noCollect.status = "failed";
      const r = exec(report([file("stream-auto.test.ts", ["passed"]), noCollect]));
      expect(r.out).toContain("1 st suite(s) failed");
      expect(r.out).toContain("Never collected: ");
      expect(r.out).toContain("stream-broken.test.ts");
      expect(r.status).toBe(1);
      // A suite that collected and had a failing test: no uncollected file to name, still a red.
      const failing = exec(report([file("stream-auto.test.ts", ["passed", "failed"])]));
      expect(failing.out).toContain("1 st suite(s) failed");
      expect(failing.out).toContain("Never collected: none named");
      expect(failing.status).toBe(1);
    });

    it("fails a glob that let a non-st file in, including an st-named file outside usecases", () => {
      const leak = exec(report([file("stream-auto.test.ts", ["passed"]), file("schedule-solver-telemetry.test.ts", ["passed"])]));
      expect(leak.out).toContain("the st glob let non-st files in");
      expect(leak.out).toContain("schedule-solver-telemetry.test.ts");
      expect(leak.status).toBe(1);
      const elsewhere = exec(report([file("/runner/work/seazn.club/seazn.club/apps/web/src/server/lib/stream-x.test.ts", ["passed"])]));
      expect(elsewhere.out).toContain("the st glob let non-st files in");
      expect(elsewhere.status).toBe(1);
    });

    it("fails when the results file was never written", () => {
      const r = exec(null);
      expect(r.out).toContain("ENOENT");
      expect(r.status).not.toBe(0);
    });

    it("ran every case above through the real script", () => {
      // Anti-vacuity for the block: zero executions would leave every case above vacuously green.
      expect(ran, "executions of the step's script").toBeGreaterThanOrEqual(8);
    });
  });
});

// smoke-db-src-app takes the src/app suites out of smoke-db-app (2026-11-30): they were its second test step, 298-381s behind
// a 351-453s usecases [e-h] step. src/app is not cut by a glob (that tree is not split), so none of the blocks above sees it:
// this block is the one that does. It pins that the tree runs in exactly ONE job, that the job reconciles the very results file
// it wrote, and that the job is smoke-db-app's setup copied minus what src/app never used.
describe("smoke-db-src-app: the src/app suites, split off smoke-db-app", () => {
  const APP = "smoke-db-src-app";
  const EH = "smoke-db-app";

  interface LiveJob {
    id: string;
    /** The whole job, comment lines dropped and continuation lines joined (the reading `dbJobs` uses, for every job). */
    live: string;
  }
  const liveJobs = (): LiveJob[] => {
    const text = readFileSync(CI_YML, "utf8");
    const body = text.slice(text.indexOf("\njobs:"));
    return body
      .split(/\n(?= {2}[A-Za-z][\w-]*:\s*\n)/)
      .slice(1)
      .map((block) => ({
        id: /^ {2}([A-Za-z][\w-]*):/.exec(block)![1],
        live: block
          .split("\n")
          .filter((l) => !/^\s*#/.test(l))
          .join("\n")
          .replace(/\\\n\s*/g, " "),
      }));
  };
  const liveOf = (id: string): string => {
    const found = liveJobs().find((j) => j.id === id);
    expect(found, `a ${id} job`).toBeDefined();
    return found!.live;
  };
  /** The `src/...` words after `--` on every `npm test --workspace apps/web` line: what a job hands vitest to select. */
  const vitestPaths = (live: string): string[] =>
    [...live.matchAll(/npm test --workspace apps\/web -- ([^\n]+)$/gm)].flatMap((m) => m[1].split(/\s+/).filter((w) => /^src\//.test(w)));
  const runsSrcApp = (live: string): boolean => vitestPaths(live).some((p) => p === "src/app" || p.startsWith("src/app/"));
  /** A job's steps, each from its first line (`name: ...`) on, blank lines dropped. */
  const stepsOf = (live: string): string[] =>
    live
      .split(/\n {6}- /)
      .slice(1)
      .map((s) => s.replace(/\n\s*\n/g, "\n").trimEnd());
  const firstLine = (s: string) => s.split("\n")[0];

  it("runs src/app in exactly one job, and that job reconciles the results file it wrote, after the run", () => {
    const all = liveJobs();
    expect(all.length, "anti-vacuity: jobs read from ci.yml").toBeGreaterThan(15);
    const runners = all.filter((j) => runsSrcApp(j.live)).map((j) => j.id);
    // Zero runners is src/app running nowhere (a step deleted in the move); two is it running twice, against two databases.
    expect(runners, "the jobs that run src/app").toEqual([APP]);

    const live = liveOf(APP);
    const runs = [...live.matchAll(/npm test --workspace apps\/web -- ([^\n]+)$/gm)];
    expect(runs, `${APP}: exactly one vitest run`).toHaveLength(1);
    const out = /--outputFile=(\S+)/.exec(runs[0][1]);
    expect(out, `${APP}: the run writes a results file`).not.toBeNull();
    expect(vitestPaths(live), `${APP}: the run selects src/app and nothing else`).toEqual(["src/app"]);

    const recon = [...live.matchAll(/check-vitest-collection\.ts (.*?) -- ([^\n]+)$/gm)];
    expect(recon, `${APP}: exactly one reconciliation`).toHaveLength(1);
    expect(recon[0][2].trim(), "it reconciles the tree the run selected").toBe("src/app");
    expect(recon[0][1], "and the results file the run wrote, not another job's").toContain(`--results apps/web/${out![1]}`);
    expect(recon[0][1], "with no exclude: the tree is not split").not.toContain("--exclude");
    expect(live.indexOf("npm test --workspace"), "the reconciliation comes after the run").toBeLessThan(live.indexOf("check-vitest-collection.ts"));

    // The file is that job's alone: smoke-db-app must not keep a reconciliation over a file it no longer writes.
    expect(all.filter((j) => j.live.includes(out![1])).map((j) => j.id), `jobs that name ${out![1]}`).toEqual([APP]);
    expect(liveOf(EH), `${EH} no longer selects src/app`).not.toMatch(/\bsrc\/app\b/);
  });

  it("selects files that exist, all under src/app and none of them in the src/server + src/lib partition", async () => {
    const [{ full }, app] = await Promise.all([partition(), listed(["src/app"], [])]);
    expect(app.size, "anti-vacuity: src/app test files listed").toBeGreaterThan(0);
    expect(full.size, "anti-vacuity: src/server + src/lib files listed").toBeGreaterThan(0);
    expect([...app].filter((f) => !f.startsWith("src/app/")), "files `src/app` selects outside src/app/").toEqual([]);
    expect([...app].filter((f) => full.has(f)), "files that are in BOTH the src/app run and the usecases partition").toEqual([]);
  });

  it("is smoke-db-app's setup copied, minus the usecases pieces and the placement service src/app never used", async () => {
    const eh = liveOf(EH);
    const app = liveOf(APP);
    // `USECASES_EXCLUDE` (src/app has no glob) and the job's id and display name are the lines that SHOULD differ.
    const header = (live: string) =>
      live
        .split("\n    steps:\n")[0]
        .split("\n")
        .filter((l) => l.trim() !== "" && !/^ {2}[\w-]+:$/.test(l) && !/^ {4}name:/.test(l) && !/^ {6}USECASES_EXCLUDE:/.test(l));
    const ehHeader = header(eh);
    expect(ehHeader.length, "anti-vacuity: header lines compared").toBeGreaterThan(15);
    expect(header(app)).toEqual(ehHeader);
    for (const [id, live] of [[EH, eh], [APP, app]] as const) {
      expect(live, `${id}: needs changes`).toMatch(/\n {4}needs: changes\n/);
      expect(live, `${id}: the non-UTC session time zone`).toMatch(/\n {8}command: postgres -c timezone=Etc\/GMT-14\n/);
      expect(live, `${id}: skips on a content-only change`).toContain(
        "\n    if: needs.changes.outputs.code == 'true' && needs.changes.outputs.content != 'true'\n",
      );
    }

    // The bootstrap is identical step for step, up to and including the sport catalog sync.
    const ehSteps = stepsOf(eh);
    const appSteps = stepsOf(app);
    const syncAt = appSteps.findIndex((s) => firstLine(s) === "name: Sync sport catalog from the engine registry");
    expect(syncAt, "the bootstrap ends at the sport catalog sync").toBeGreaterThan(5);
    expect(appSteps.slice(0, syncAt + 1)).toEqual(ehSteps.slice(0, syncAt + 1));

    // What follows is exactly the run, its reconciliation and the two reporting steps: a lost or extra step is a red here.
    expect(appSteps.slice(syncAt + 1).map(firstLine)).toEqual([
      "name: Service-layer integration tests outside src/server (real Postgres)",
      "name: Vitest collection reconciliation",
      "name: Upload vitest results (per-file timing)",
      "name: Slowest test files (job summary)",
    ]);
    const named = (steps: string[], name: string) => steps.filter((s) => firstLine(s) === `name: ${name}`);
    for (const name of ["Upload vitest results (per-file timing)", "Slowest test files (job summary)"]) {
      expect(named(ehSteps, name), `${EH} has the "${name}" step`).toHaveLength(1);
      expect(named(appSteps, name), `${APP}'s "${name}" is ${EH}'s`).toEqual(named(ehSteps, name));
    }

    // ENV IS PRESERVED PER FILE: src/app ran with the job env alone. A step-level env block is a gained variable.
    const run = named(appSteps, "Service-layer integration tests outside src/server (real Postgres)")[0];
    expect(run, "the src/app run sets no variable of its own").not.toMatch(/^ {8}env:/m);

    // No placement service: none of its pieces, and nothing in the job's env or the run's names it...
    for (const word of ["PLACEMENT_SERVICE", "placement-service:ci", "placement-image.sh", "docker "]) {
      expect(app, `${APP} does not mention ${word}`).not.toContain(word);
    }
    // ...and no src/app test file reaches for the container itself (the client's default host is production, not localhost).
    const files = [...(await listed(["src/app"], []))];
    expect(files.length, "anti-vacuity: src/app files scanned").toBeGreaterThan(0);
    const naming = files.filter((f) => /PLACEMENT_SERVICE|50051/.test(readFileSync(join(REPO_ROOT, "apps/web", f), "utf8")));
    expect(naming, "src/app test files that name the placement service or its port (re-add the placement steps AND list this job in RUNNERS)").toEqual([]);
  });
});
