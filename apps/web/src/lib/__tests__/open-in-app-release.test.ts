// The release switch for the "Open in app" buttons (plan 2026-11-25, Tasks 4 and 6). The buttons were held back to STAGING
// until the phone release that handles /app/* links was on Play; the owner turned them on in PRODUCTION on 2026-12-05
// (that release is out, and production's assetlinks.json names the Play signing keys: lib/assetlinks.ts).
// `NEXT_PUBLIC_*` is baked at BUILD time, so the switch is a build arg: "1" in fly.stg.toml AND fly.toml, declared and
// exported by the Dockerfile (docker silently drops an undeclared build arg).
//
// Both ends of that seam are run, not read: each deploy workflow's own "Read app name and build args" step is executed
// against the repo's own fly config, and what it hands `docker build` is what is asserted. (A line the step's reader skips,
// such as one with a trailing comment, would sit in the toml and never reach the bundle; a reader of the toml alone would
// see it.)
//
// CI's e2e builds with it too, in every job that runs Playwright, so the button specs there run against a real bundle.
//
// Pure: no DB, no network; runs in every unit job and cannot self-skip.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openInAppEnabled } from "../open-in-app";

const REPO_ROOT = resolve(import.meta.dirname, "../../../../..");
const read = (file: string) => readFileSync(resolve(REPO_ROOT, file), "utf8");
const FLAG = "NEXT_PUBLIC_OPEN_IN_APP";

/** The [build.args] section of a fly config, as `KEY = "value"` pairs. */
function buildArgs(file: string): Map<string, string> {
  const section = read(file).split(/^\s*\[build\.args\]\s*$/m)[1] ?? "";
  const body = section.split(/^\s*\[/m)[0] ?? "";
  return new Map([...body.matchAll(/^\s*([A-Z0-9_]+)\s*=\s*"([^"]*)"/gm)].map((m) => [m[1]!, m[2]!]));
}

/** What a deploy workflow's "Read app name and build args" step hands `docker build`: the step's own script, run in the repo
 *  root against the real fly config, and its GITHUB_OUTPUT read back (`app=…`, then `args<<FLYARGS … FLYARGS`). */
function workflowBuildArgs(workflow: string): { app: string; args: Map<string, string> } {
  const text = read(workflow);
  const step = text.indexOf("- name: Read app name and build args");
  expect(step, `${workflow}: the build-args step`).toBeGreaterThanOrEqual(0);
  const script = /node -e '\n([\s\S]*?)\n\s*'\n/.exec(text.slice(step))?.[1];
  expect(script, `${workflow}: the step's node script`).toBeTruthy();
  const dir = mkdtempSync(join(tmpdir(), "flycfg-"));
  const out = join(dir, "github-output.txt");
  try {
    execFileSync(process.execPath, ["-e", script!], { cwd: REPO_ROOT, env: { ...process.env, GITHUB_OUTPUT: out }, stdio: "pipe" });
    const output = readFileSync(out, "utf8");
    const app = /^app=(.*)$/m.exec(output)?.[1];
    const block = /^args<<FLYARGS\n([\s\S]*?)\nFLYARGS$/m.exec(output)?.[1];
    expect(app, `${workflow}: names the app`).toBeTruthy();
    expect(block, `${workflow}: hands docker build args`).toBeTruthy();
    return {
      app: app!,
      args: new Map(block!.split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)] as const)),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("openInAppEnabled", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    [undefined, false],
    ["", false],
    ["0", false],
    ["true", false],
    ["1", true],
  ])("NEXT_PUBLIC_OPEN_IN_APP=%j → %j (only the literal \"1\" turns it on)", (value, on) => {
    vi.stubEnv(FLAG, value as string);
    expect(openInAppEnabled()).toBe(on);
  });
});

describe("the release switch", () => {
  // Staging and production, each its own fly config, deploy workflow, app and base URL: the expected values are the ones
  // each environment declares for itself, never copied from the other.
  const ENVIRONMENTS = [
    { name: "staging", toml: "fly.stg.toml", workflow: ".github/workflows/stg.yml", app: "seazn-club-stg", baseUrl: "https://stg.seaznsports.com" },
    { name: "production", toml: "fly.toml", workflow: ".github/workflows/prod.yml", app: "seazn-club-prod", baseUrl: "https://seaznsports.com" },
  ] as const;

  it.each(ENVIRONMENTS)("$name's fly config builds with the flag on", ({ toml, baseUrl }) => {
    const args = buildArgs(toml);
    // Anti-vacuity: the same reader sees the environment's other build args.
    expect(args.size).toBeGreaterThan(5);
    expect(args.get("NEXT_PUBLIC_BASE_URL")).toBe(baseUrl);
    expect(args.get(FLAG)).toBe("1");
  });

  it.each(ENVIRONMENTS)("$name's deploy workflow hands `docker build` the flag, by running its own build-args step", ({ toml, workflow, app, baseUrl }) => {
    const handed = workflowBuildArgs(workflow);
    expect(handed.app).toBe(app);
    expect(handed.args.size, "the step reads the config's args (anti-vacuity)").toBeGreaterThan(5);
    expect(handed.args.get("NEXT_PUBLIC_BASE_URL")).toBe(baseUrl);
    expect(handed.args.get(FLAG)).toBe("1");
    // Nothing the config declares for the flag is lost on the way: what docker is handed is what the config says.
    expect(handed.args.get(FLAG)).toBe(buildArgs(toml).get(FLAG));
  });

  it("no deploying workflow sets it past the fly config", () => {
    let checked = 0;
    for (const file of [".github/workflows/prod.yml", ".github/workflows/stg.yml"]) {
      expect(read(file), file).not.toContain(FLAG);
      checked += 1;
    }
    expect(checked).toBe(2);
  });

  it("the Dockerfile declares and exports it, and gives it no default", () => {
    const dockerfile = read("Dockerfile");
    expect(dockerfile).toMatch(new RegExp(`^ARG ${FLAG}$`, "m"));
    expect(dockerfile).toMatch(new RegExp(`^ENV ${FLAG}=\\$${FLAG}$`, "m"));
  });

  it("every e2e.yml job that runs Playwright builds and runs with it, at JOB level — counted", () => {
    const lines = read(".github/workflows/e2e.yml").split("\n");
    const jobsAt = lines.findIndex((l) => l === "jobs:");
    expect(jobsAt).toBeGreaterThanOrEqual(0);
    const jobs: { name: string; body: string[] }[] = [];
    for (const line of lines.slice(jobsAt + 1)) {
      const header = /^ {2}([a-z0-9_-]+):\s*$/.exec(line);
      if (header) jobs.push({ name: header[1]!, body: [] });
      else if (/^\S/.test(line)) break;
      else jobs.at(-1)?.body.push(line);
    }
    const playwrightJobs = jobs.filter((j) => j.body.some((l) => /^\s+run:.*playwright test/.test(l)));
    expect(playwrightJobs.length).toBeGreaterThan(0);
    let checked = 0;
    for (const job of playwrightJobs) {
      const envAt = job.body.findIndex((l) => l === "    env:" || l === "    env: &e2e_env");
      expect(envAt, `${job.name}: a job-level env block`).toBeGreaterThanOrEqual(0);
      const env: string[] = [];
      for (const l of job.body.slice(envAt + 1)) {
        if (l.trim() === "" || /^ {6}#/.test(l)) continue;
        if (!/^ {6}\S/.test(l)) break;
        env.push(l);
      }
      expect(env, job.name).toContain(`      ${FLAG}: "1"`);
      checked += 1;
    }
    expect(checked).toBe(playwrightJobs.length);
    // And no step overrides it back off.
    expect(read(".github/workflows/e2e.yml").match(new RegExp(`${FLAG}:`, "g"))).toHaveLength(playwrightJobs.length);
  });
});
