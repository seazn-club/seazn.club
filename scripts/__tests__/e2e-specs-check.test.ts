// scripts/e2e-specs-check.mjs: the three guards behind e2e.yml's `specs` dispatch input. The first job of each is to
// refuse a run that proves nothing (a typo, a project that does not select the file, a file that only skipped), so
// the empty and wrong cases come first. The Playwright JSON is read from the REAL producer (`--list --reporter=json`)
// for the list mode, since a fixture on both ends proves the fixture; the report statuses (expected / unexpected /
// flaky / skipped) are Playwright's own words and are built by hand, because a real run needs a server.
// Single-sport reason: no sport is involved — this is CI plumbing.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error — a plain .mjs script with no declaration file
import { judge, namedFiles, testsOf } from "../e2e-specs-check.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const WEB = join(REPO, "apps", "web");
const SCRIPT = join(REPO, "scripts", "e2e-specs-check.mjs");
// One real, parallel-project spec to name. It is asserted to exist rather than assumed (a rename says so here).
const SPEC = "e2e/sitemap.spec.ts";

const test = (file: string, status: string, project = "parallel") => ({ file, tests: [{ status, projectName: project }] });
const report = (...specs: ReturnType<typeof test>[]) => ({ suites: [{ specs }] });

describe("e2e-specs-check: which words name a spec", () => {
  it("premise: the spec the tests name exists", () => {
    expect(existsSync(join(WEB, SPEC)), `${SPEC} moved: name another parallel-project spec`).toBe(true);
  });

  it("refuses an empty input, a flag, a glob, a traversal, a wrong suffix, a missing file", () => {
    const refused = ["", "   ", "-g foo", "--grep=x", "e2e/*.spec.ts", "e2e/../package.json", "apps/web/" + SPEC, "e2e/helpers.ts", "e2e/nope-not-here.spec.ts", `${SPEC} -g x`];
    let checked = 0;
    for (const raw of refused) {
      expect(() => namedFiles(raw), JSON.stringify(raw)).toThrow();
      checked++;
    }
    expect(checked).toBe(refused.length);
  });

  it("takes a real file, once, however it is spaced", () => {
    expect(namedFiles(` ${SPEC}\n${SPEC}  `)).toEqual([SPEC]);
  });
});

describe("e2e-specs-check: judging a report against the named files", () => {
  const named = ["e2e/a.spec.ts", "e2e/mobile/b.spec.ts"];

  it("passes when every named file has a test, and a run needs one that was not skipped", () => {
    const r = report(test("a.spec.ts", "expected"), test("mobile/b.spec.ts", "flaky"));
    expect(judge(named, r, { ran: true }).problems).toEqual([]);
    expect(judge(named, r, { ran: true }).rows.map((x: { tests: number }) => x.tests)).toEqual([1, 1]);
  });

  it("an empty report is a failure, and the setup project's tests do not fill it", () => {
    for (const r of [{ suites: [] }, report(test("auth.setup.ts", "expected", "setup"))]) {
      expect(testsOf(r)).toEqual([]);
      expect(judge(named, r, { ran: false }).problems.length).toBeGreaterThan(0);
    }
  });

  it("names the file nothing was selected from, and the file nobody named", () => {
    const { problems } = judge(named, report(test("a.spec.ts", "expected"), test("extra.spec.ts", "expected")), { ran: true });
    expect(problems.some((p: string) => p.includes("e2e/mobile/b.spec.ts") && p.includes("no test selected"))).toBe(true);
    expect(problems.some((p: string) => p.includes("extra.spec.ts") && p.includes("not named"))).toBe(true);
  });

  it("a file whose tests all skipped is listed (selected) but did not RUN", () => {
    const r = report(test("a.spec.ts", "skipped"), test("mobile/b.spec.ts", "expected"));
    expect(judge(named, r, { ran: false }).problems).toEqual([]);
    expect(judge(named, r, { ran: true }).problems).toEqual(["e2e/a.spec.ts: all 1 test(s) skipped, none ran"]);
  });

  it("a failed test is still a test that ran (the verdict is Playwright's, this guard is only about vacuity)", () => {
    const r = report(test("a.spec.ts", "unexpected"), test("mobile/b.spec.ts", "expected"));
    expect(judge(named, r, { ran: true }).problems).toEqual([]);
  });
});

describe("e2e-specs-check: against Playwright's own `--list --reporter=json`", () => {
  const list = (project: string) => {
    const r = spawnSync(join(WEB, "node_modules", ".bin", "playwright"), ["test", "--list", "--reporter=json", `--project=${project}`, SPEC], {
      cwd: WEB,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    // A project that selects none of the files makes Playwright exit 1 and print no report at all.
    return r.stdout.trim() === "" ? {} : JSON.parse(r.stdout);
  };

  it("the project that selects the file passes; one that does not selects only setup and fails", () => {
    const ok = judge([SPEC], list("parallel"), { ran: false });
    expect(ok.problems).toEqual([]);
    expect(ok.rows[0].tests, "anti-vacuity: tests the real list holds for the file").toBeGreaterThan(0);
    // A real list reports every test "skipped": the run-mode judge must refuse it, which is the guard reading real statuses.
    expect(judge([SPEC], list("parallel"), { ran: true }).problems.length).toBeGreaterThan(0);
    expect(judge([SPEC], list("mobile-320"), { ran: false }).problems.length).toBeGreaterThan(0);
  }, 60_000);
});

describe("e2e-specs-check: the CLI a workflow step runs", () => {
  const run = (specs: string, ...args: string[]) =>
    spawnSync("node", [SCRIPT, ...args], { env: { ...process.env, SPECS: specs, GITHUB_STEP_SUMMARY: "" }, encoding: "utf8" });

  it("`files` exits 0 for a real file and 1, with an ::error::, for a typo", () => {
    expect(run(SPEC, "files").status).toBe(0);
    const bad = run("e2e/nope-not-here.spec.ts", "files");
    expect(bad.status).toBe(1);
    expect(bad.stdout).toContain("::error::specs:");
  });
});
