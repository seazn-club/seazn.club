// The e2e realtime bridge's two flags reach e2e and nothing that ships (per-sport overlay T2, N3).
//
//  - `E2E_REALTIME_BRIDGE=1` turns on the server's bus tap and the bridge route; `NEXT_PUBLIC_E2E_REALTIME_BRIDGE=1` is
//    baked into the overlay's bundle and swaps its socket for the bridge stream. In a deployed build either would be
//    wrong (the second would leave every overlay on a route that answers 404 off the flag), so NO Dockerfile, fly*.toml
//    or deploying workflow may name either.
//  - Every e2e.yml job that runs Playwright sets BOTH, exactly "1", at JOB level: the build bakes the public one in and
//    the server reads the other; a job without them runs the overlay with no channel at all (CI has no Realtime).
//    `E2E_REQUIRE_REALTIME` is never set job-wide (N2): the pad's own specs use the kit on the real transport.
//    The specs-only job (`e2e-specs`, #1340) has no env of its own: it aliases e2e-parallel's `&e2e_env`, so it is held to
//    this through the alias, and the test says so out loud rather than counting it silently.
// Pure: no DB, no network.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { MUST_SCAN, deployFiles, deployWorkflows, e2ePlaywrightJobs, rel } from "./_deploy-config";

const FLAGS = ["E2E_REALTIME_BRIDGE", "NEXT_PUBLIC_E2E_REALTIME_BRIDGE"] as const;

describe("the e2e realtime bridge's flags reach e2e and nothing that ships", () => {
  it("neither bridge flag in any Dockerfile*, fly*.toml or flyctl workflow", () => {
    const files = [...deployFiles(), ...deployWorkflows()];
    const names = files.map(rel);
    for (const must of MUST_SCAN) expect(names, `the scan covers ${must}`).toContain(must);
    expect(files.length, "files scanned").toBeGreaterThan(0);
    // `E2E_REALTIME_BRIDGE` is a substring of the public name, so one test catches both spellings.
    const offenders = files.filter((p) => readFileSync(p, "utf8").includes(FLAGS[0])).map(rel);
    expect(offenders, `${files.length} deploy configs scanned; none may name a bridge flag`).toEqual([]);
  });

  it("every Playwright job in e2e.yml sets both, exactly \"1\", at job level, and none sets E2E_REQUIRE_REALTIME", () => {
    const jobs = e2ePlaywrightJobs();
    expect(jobs.map((j) => j.name), "jobs counted: the four full jobs and the specs-only one").toHaveLength(5);
    // The specs-only job inherits e2e-parallel's env by alias, so the flags reach it only while that alias holds.
    const specs = jobs.find((j) => j.name === "e2e-specs");
    expect(specs?.envFrom, "e2e-specs's env is an alias of e2e-parallel's anchored block").toBe("alias");
    expect(jobs.find((j) => j.name === "e2e-parallel")?.env, "the alias resolves to e2e-parallel's own entries").toEqual(specs?.env);
    let checked = 0;
    for (const job of jobs) {
      expect(job.env, `${job.name}: has a job-level env block`).not.toBeNull();
      for (const flag of FLAGS) {
        const entry = job.env!.map((l) => new RegExp(`^ {6}${flag}: "([^"]*)"$`).exec(l)).find(Boolean);
        expect(entry?.[1], `${job.name}: ${flag}`).toBe("1");
        checked += 1;
      }
      expect(job.env!.some((l) => /^\s+E2E_REQUIRE_REALTIME:/.test(l)), `${job.name}: no job-wide E2E_REQUIRE_REALTIME`).toBe(false);
    }
    expect(checked, "5 jobs × 2 flags").toBe(10);
  });
});
