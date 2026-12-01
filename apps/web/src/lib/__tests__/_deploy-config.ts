// The deploy-config walk and the e2e.yml Playwright-job reader, shared by every guard that keeps an e2e-only variable
// out of what ships and in every job that runs Playwright. NOT a test file. Moved verbatim from
// `components/public-site/match-centre/__tests__/settled-poll-override.test.ts` (per-sport overlay T2, N3), whose
// guard now imports it beside the e2e realtime bridge's.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

/** Repo root: up out of __tests__ / lib / src / web / apps. */
export const REPO_ROOT = resolve(import.meta.dirname, "../../../../..");
export const WORKFLOWS = join(REPO_ROOT, ".github/workflows");

/** Directories that hold no deploy config of ours (dependencies, build output, VCS, agent scratch). */
const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "dist", "build", "target", "coverage", ".turbo", "out"]);

/** Every Dockerfile and fly*.toml in the repo, found by walking it — not a hand list, so a new service is covered. */
export function deployFiles(): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 5) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || (entry.name.startsWith(".") && entry.name !== ".github")) continue;
        walk(join(dir, entry.name), depth + 1);
      } else if (/^Dockerfile/.test(entry.name) || /^fly.*\.toml$/.test(entry.name)) {
        found.push(join(dir, entry.name));
      }
    }
  };
  walk(REPO_ROOT, 0);
  return found.sort();
}

/** The workflows that DEPLOY — chosen by what they run (flyctl / fly deploy), not by their file names. */
export function deployWorkflows(): string[] {
  return readdirSync(WORKFLOWS)
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => join(WORKFLOWS, f))
    .filter((p) => /flyctl|fly deploy|superfly\//.test(readFileSync(p, "utf8")))
    .sort();
}

export const rel = (p: string) => relative(REPO_ROOT, p);

/** The deploy configs every "never ships" guard must have scanned (anti-vacuity). */
export const MUST_SCAN = ["Dockerfile", "fly.toml", "fly.stg.toml", ".github/workflows/prod.yml", ".github/workflows/stg.yml"];

export interface PlaywrightJob {
  name: string;
  /** The JOB-level env block's entry lines (`      KEY: value`), or null when the job has none. */
  env: string[] | null;
  /**
   * Where `env` came from: `"own"` (an inline block, or the block this job anchors with `&name`), `"alias"` (a
   * `env: *name` alias, resolved to the anchored job's entries), or null when the job has no env block at all.
   */
  envFrom: "own" | "alias" | null;
}

// A job-level key (`    env:` / `    steps:`) at four spaces, optionally declaring a YAML anchor (`&name`) or aliasing one
// (`*name`). e2e.yml's e2e-parallel anchors its `services`, `env` and `steps` and the e2e-specs job (#1340, a specs-only
// dispatch) aliases all three, so a Playwright job's env can be reached through an alias.
const jobKey = (key: string) => new RegExp(`^ {4}${key}:(?: &([\\w-]+)| \\*([\\w-]+))?$`);

/** The lines of a job-level block: everything after the key line until the next job-level key (indent 4, not a comment). */
function blockLines(body: string[], keyAt: number): string[] {
  const out: string[] = [];
  for (const l of body.slice(keyAt + 1)) {
    if (/^ {4}\S/.test(l) && !/^ {4}#/.test(l)) break;
    out.push(l);
  }
  return out;
}

/**
 * Every e2e.yml job that runs Playwright, with its job-level env block. A job that runs Playwright through an aliased
 * `steps: *name` counts too (its steps are the anchored job's), and an aliased `env: *name` is resolved to the anchored
 * entries: that is how the specs-only job is held to the same env guards as the job whose env it IS.
 */
export function e2ePlaywrightJobs(): PlaywrightJob[] {
  const lines = readFileSync(join(WORKFLOWS, "e2e.yml"), "utf8").split("\n");
  const jobsAt = lines.findIndex((l) => l === "jobs:");
  if (jobsAt < 0) throw new Error("e2e.yml has no jobs: block");
  const jobs: { name: string; body: string[] }[] = [];
  for (const line of lines.slice(jobsAt + 1)) {
    const header = /^ {2}([a-z0-9_-]+):\s*$/.exec(line);
    if (header) jobs.push({ name: header[1]!, body: [] });
    else if (/^\S/.test(line)) break; // a later top-level key ends the jobs block
    else jobs.at(-1)?.body.push(line);
  }

  /** The env entry lines of the block at `keyAt`: `      KEY: value` at six spaces, until the indent drops back. */
  const envEntries = (body: string[], keyAt: number): string[] => {
    const env: string[] = [];
    for (const l of body.slice(keyAt + 1)) {
      if (l.trim() === "" || /^ {6}#/.test(l)) continue;
      if (!/^ {6}\S/.test(l)) break;
      env.push(l);
    }
    return env;
  };

  // Pass 1: every anchored env block and steps block, by anchor name.
  const envAnchors = new Map<string, string[]>();
  const stepAnchors = new Map<string, string[]>();
  for (const job of jobs) {
    job.body.forEach((l, at) => {
      const e = jobKey("env").exec(l);
      if (e?.[1]) envAnchors.set(e[1], envEntries(job.body, at));
      const st = jobKey("steps").exec(l);
      if (st?.[1]) stepAnchors.set(st[1], blockLines(job.body, at));
    });
  }

  const PLAYWRIGHT_RUN = /^\s+run:.*playwright test/;
  return jobs
    .filter((j) => {
      if (j.body.some((l) => PLAYWRIGHT_RUN.test(l))) return true;
      const aliasedSteps = j.body.map((l) => jobKey("steps").exec(l)?.[2]).find(Boolean);
      return aliasedSteps !== undefined && (stepAnchors.get(aliasedSteps) ?? []).some((l) => PLAYWRIGHT_RUN.test(l));
    })
    .map((job) => {
      // The JOB-level env block: `    env:` at four spaces, its entries at six, until the indent drops back. An anchored
      // block (`    env: &name`) is the same block; an alias (`    env: *name`) is the anchored job's.
      const envAt = job.body.findIndex((l) => jobKey("env").test(l));
      if (envAt < 0) return { name: job.name, env: null, envFrom: null };
      const m = jobKey("env").exec(job.body[envAt]!)!;
      if (m[2]) {
        const aliased = envAnchors.get(m[2]);
        if (!aliased) throw new Error(`${job.name}: env aliases *${m[2]}, which no job anchors`);
        return { name: job.name, env: aliased, envFrom: "alias" as const };
      }
      return { name: job.name, env: envEntries(job.body, envAt), envFrom: "own" as const };
    });
}
