// The settled-poll override (`NEXT_PUBLIC_E2E_SETTLED_POLL_MS`, use-live-fixture.ts) exists for ONE consumer: CI's
// e2e, which runs the overlay on the poll path (stub Supabase) and would otherwise wait out a 60 s settled tick on
// every undo step. Two halves, both read from the files that decide them:
//
//  1. NO deploy config sets it. A NEXT_PUBLIC_* value is baked into the client bundle at build time, so one line in a
//     Dockerfile, a fly*.toml or a deploying workflow would ship the e2e interval to every spectator — a settled page
//     polling twelve times as often as designed, the exact load the window exists to bound. The clamp keeps it at or
//     above 5 s, but 5 s is still not what ships.
//  2. EVERY e2e.yml job that runs Playwright sets it at JOB level, to a value the clamp accepts. Job level is what
//     reaches both the build (the bundle) and the runner (the spec's budgets); a job without it builds and measures
//     at the shipped 60 s, which is correct but slow — and a value the clamp rejects is the same thing silently.
//
// Pure: no DB, no network; runs in every unit job and cannot self-skip.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { DEFAULT_SETTLED_POLL_MS, SETTLED_POLL_MS_ENV_VAR, resolveSettledPollMs } from "../use-live-fixture";
import { MUST_SCAN, deployFiles, deployWorkflows, e2ePlaywrightJobs, rel } from "@/lib/__tests__/_deploy-config";

describe("the settled-poll override reaches e2e and nothing that ships", () => {
  it("no Dockerfile, fly*.toml or deploying workflow names NEXT_PUBLIC_E2E_SETTLED_POLL_MS", () => {
    const files = [...deployFiles(), ...deployWorkflows()];
    const names = files.map(rel);
    // Anti-vacuity: the scan found the configs that actually build and ship the app.
    for (const must of MUST_SCAN) {
      expect(names, `the scan covers ${must}`).toContain(must);
    }
    const offenders = files.filter((p) => readFileSync(p, "utf8").includes(SETTLED_POLL_MS_ENV_VAR)).map(rel);
    expect(offenders, `${files.length} deploy configs scanned; none may set the e2e interval`).toEqual([]);
  });

  it("every e2e.yml job that runs Playwright sets it at JOB level, to a value the clamp takes and shorter than what ships", () => {
    const playwrightJobs = e2ePlaywrightJobs();
    expect(playwrightJobs.length, "anti-vacuity: e2e.yml has Playwright jobs").toBeGreaterThan(0);
    for (const job of playwrightJobs) {
      expect(job.env, `${job.name}: has a job-level env block`).not.toBeNull();
      const env = job.env!;
      const entry = env.map((l) => new RegExp(`^ {6}${SETTLED_POLL_MS_ENV_VAR}: "([^"]*)"$`).exec(l)).find(Boolean);
      expect(entry, `${job.name}: sets ${SETTLED_POLL_MS_ENV_VAR} in its job-level env`).toBeTruthy();
      const raw = entry![1]!;
      expect(resolveSettledPollMs(raw), `${job.name}: "${raw}" is taken by the clamp, not a silent fallback`).toBe(Number(raw));
      expect(Number(raw), `${job.name}: shorter than the shipped interval, or it buys nothing`).toBeLessThan(DEFAULT_SETTLED_POLL_MS);
    }
  });
});
