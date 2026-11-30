// The replay join image's CI (docker/replay-join/README.md; owner, 2026-11-30: "yes add the workflow"). replayJoinConfig
// (relay/config.ts) turns the join on only when the web app holds BOTH REPLAY_JOIN_IMAGE and REPLAY_JOIN_APP, so CI's whole
// job is to build the image, push it under a commit sha, and stage exactly those two secrets before the web deploy applies
// them, and to do nothing at all (but say so) while the owner has not named a join app.
//
// Two groups. The action's two scripts EXECUTED (a refusal that only reads well is not a refusal), with curl shimmed; and
// the workflows' text, since nothing else runs them before main: the step sits in stg.yml's and prod.yml's deploy job
// BEFORE the deploy (that ordering is the no-race design, and those files may not use `needs:`), it reads the right
// variable per deployment, it pushes a sha tag and never `latest`, it stages and never deploys, restarts or creates an
// app, and every action is pinned the way stg.yml pins its own. Read from the files: no YAML parser at the repo root.
//
// Single-sport reason: no sport is involved; this is deploy wiring.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../../../../..");
const ACTION_DIR = join(ROOT, ".github/actions/replay-join-image");
const read = (p: string): string => readFileSync(join(ROOT, p), "utf8");
const ACTION = read(".github/actions/replay-join-image/action.yml");
const WORKFLOW = read(".github/workflows/replay-join-image.yml");
const STG = read(".github/workflows/stg.yml");
const PROD = read(".github/workflows/prod.yml");

const SHA = "0123456789abcdef0123456789abcdef01234567";
const SCRATCH = mkdtempSync(join(tmpdir(), "replay-join-ci-"));
afterAll(() => rmSync(SCRATCH, { recursive: true, force: true }));
let n = 0;
const fresh = (name: string): string => join(SCRATCH, `${String(++n)}-${name}`);

interface Run { code: number | null; stdout: string; stderr: string; outputs: Record<string, string> }
function runScript(script: string, env: Record<string, string>, path?: string): Run {
  const out = fresh("output");
  writeFileSync(out, "");
  const r = spawnSync("bash", [join(ACTION_DIR, script)], {
    cwd: SCRATCH,
    encoding: "utf8",
    env: { NODE_ENV: "test", PATH: path ?`${path}:${process.env.PATH ?? ""}` : (process.env.PATH ?? ""), GITHUB_OUTPUT: out, ...env },
  });
  expect(r.error, "bash must be runnable: a script that cannot run proves nothing").toBeUndefined();
  const outputs: Record<string, string> = {};
  for (const line of readFileSync(out, "utf8").split("\n").filter(Boolean)) {
    const at = line.indexOf("=");
    outputs[line.slice(0, at)] = line.slice(at + 1);
  }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, outputs };
}

describe("resolve.sh: whether to run, and the image", () => {
  const resolveWith = (JOIN_APP: string, extra: Record<string, string> = {}) =>
    runScript("resolve.sh", { JOIN_APP, WEB_APP: "seazn-club-stg", TAG: SHA, ...extra });

  it.each([["an unset variable", ""], ["a variable of whitespace", "  \n"]])("%s skips with a notice and exit 0", (_l, app) => {
    const r = resolveWith(app);
    expect(r.code, r.stdout + r.stderr).toBe(0);
    expect(r.outputs).toEqual({ skip: "true" });
    expect(r.stdout).toMatch(/^::notice::.*web deploy goes ahead/m);
  });

  it("a named app gives skip=false and registry.fly.io/<app>:<sha>", () => {
    const r = resolveWith("seazn-replay-join-stg");
    expect(r.code, r.stdout + r.stderr).toBe(0);
    expect(r.outputs).toEqual({ skip: "false", app: "seazn-replay-join-stg", image: `registry.fly.io/seazn-replay-join-stg:${SHA}` });
  });

  const REFUSED: [label: string, app: string, extra: Record<string, string>][] = [
    ["an uppercase name", "Seazn-Join", {}],
    ["a name with a slash", "seazn/join", {}],
    ["the web app itself", "seazn-club-stg", {}],
    ["the retired shared relay app", "seazn-relay", {}],
    ["a deployment's relay app", "seazn-relay-stg", {}],
    ["no web app to stage on", "seazn-replay-join-stg", { WEB_APP: "" }],
    ["a moving tag", "seazn-replay-join-stg", { TAG: "latest" }],
    ["a short sha", "seazn-replay-join-stg", { TAG: "0123456" }],
    ["an empty tag", "seazn-replay-join-stg", { TAG: "" }],
  ];
  it.each(REFUSED)("refuses %s with ::error:: and no skip output", (_l, app, extra) => {
    const r = resolveWith(app, extra);
    expect(r.code, `accepted: ${JSON.stringify(r.outputs)}`).toBe(1);
    expect(r.stdout).toMatch(/^::error::/m);
    expect(r.outputs.skip, "a refusal must not let the later steps run or skip quietly").toBeUndefined();
  });
});

describe("check-app.sh: the join app must exist, and is never created", () => {
  const TOKEN = "FlyV1 fm2_not-a-real-token";
  /** A curl shim that records its argv and stdin, then prints `status` as -w would, or exits `exit`. */
  function curlShim(status: string, exit = 0): { dir: string; argv: string; stdin: string } {
    const dir = fresh("shims");
    mkdirSync(dir);
    const argv = join(dir, "argv");
    const stdin = join(dir, "stdin");
    writeFileSync(join(dir, "curl"), `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > '${argv}'\ncat > '${stdin}'\nprintf '%s' '${status}'\nexit ${String(exit)}\n`);
    chmodSync(join(dir, "curl"), 0o755);
    return { dir, argv, stdin };
  }
  const check = (status: string, token = TOKEN, exit = 0) => {
    const shim = curlShim(status, exit);
    const r = runScript("check-app.sh", { APP: "seazn-replay-join-stg", FLY_API_TOKEN: token }, shim.dir);
    return { ...r, shim };
  };

  it("200 passes, asks the Machines API for that app, and passes the token on stdin, never in argv", () => {
    const r = check("200");
    expect(r.code, r.stdout + r.stderr).toBe(0);
    const argv = readFileSync(r.shim.argv, "utf8");
    expect(argv).toContain("https://api.machines.dev/v1/apps/seazn-replay-join-stg");
    expect(argv).not.toContain("fm2_not-a-real-token");
    expect(readFileSync(r.shim.stdin, "utf8")).toBe(`Authorization: ${TOKEN}\n`);
  });

  it("a token without the FlyV1 prefix is sent as Bearer", () => {
    const r = check("200", "plain-token");
    expect(r.code).toBe(0);
    expect(readFileSync(r.shim.stdin, "utf8")).toBe("Authorization: Bearer plain-token\n");
  });

  it("404 fails, names the app, says how to create it and that CI never does", () => {
    const r = check("404");
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/^::error::.*'seazn-replay-join-stg' does not exist.*fly apps create seazn-replay-join-stg.*CI never creates it/m);
  });

  it.each([["401"], ["403"], ["500"]])("%s fails with the status named", (status) => {
    const r = check(status);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(new RegExp(`^::error::.*answered ${status}`, "m"));
  });

  it("a curl that cannot connect fails", () => {
    const r = check("000", TOKEN, 7);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/^::error::.*did not answer/m);
  });

  it("an empty token fails before any request", () => {
    const r = check("200", "");
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/^::error::the FLY_API_TOKEN secret is empty/m);
  });
});

/** The step list of a workflow's or action's text: each `- name:` or `- uses:` item at `indent`, with its body. */
function steps(text: string, indent: number): string[] {
  const head = new RegExp(`^ {${String(indent)}}- `);
  const out: string[] = [];
  for (const line of text.split("\n")) {
    if (head.test(line)) out.push(line);
    else if (out.length > 0 && (line.startsWith(" ".repeat(indent + 2)) || line.trim() === "")) out[out.length - 1] += `\n${line}`;
  }
  return out.map((s) => s.trimEnd());
}
const named = (list: string[], name: string): number => list.findIndex((s) => s.split("\n")[0]!.includes(`name: ${name}`));

describe("stg.yml and prod.yml stage the join BEFORE their web deploy", () => {
  const CASES: [file: string, text: string, variable: string][] = [
    ["stg.yml", STG, "STAGING_REPLAY_JOIN_APP"],
    ["prod.yml", PROD, "PROD_REPLAY_JOIN_APP"],
  ];
  it.each(CASES)("%s: the action runs after the web image is pushed and before the deploy, with its own variable", (file, text, variable) => {
    const list = steps(text, 6);
    const join_ = named(list, "Replay join image (build, push, stage)");
    const push = named(list, "Build and push the image");
    const deploy = named(list, "Deploy the pushed image");
    expect(join_, `${file} has the replay join step`).toBeGreaterThan(-1);
    expect(push, "premise: the web image push step").toBeGreaterThan(-1);
    expect(deploy, "premise: the deploy step").toBeGreaterThan(-1);
    expect(join_).toBeGreaterThan(push);
    expect(join_).toBeLessThan(deploy);
    const s = list[join_]!;
    expect(s).toContain("uses: ./.github/actions/replay-join-image");
    expect(s).toContain(`join-app: \${{ vars.${variable} }}`);
    expect(s).toContain("web-app: ${{ steps.flycfg.outputs.app }}");
    expect(s).toContain("tag: ${{ github.sha }}");
    expect(s).toContain("fly-api-token: ${{ secrets.FLY_API_TOKEN }}");
    expect(s, "a skip must never stop the deploy, and a failure must").not.toContain("continue-on-error");
    // Exactly one use of the action per deploy workflow.
    expect(text.split("./.github/actions/replay-join-image").length - 1).toBe(1);
  });
});

describe("the composite action", () => {
  const list = steps(ACTION, 4);
  it("runs resolve, the existence check, registry login, the push and the stage, in that order, the last four only when not skipped", () => {
    const order = ["Resolve the join app", "Check the join app exists", "Authenticate Docker", "Build and push the join image", "Stage REPLAY_JOIN_IMAGE"];
    const at = order.map((name) => named(list, name));
    expect(at.every((i) => i > -1), `found: ${JSON.stringify(at)}`).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(list.length).toBe(order.length);
    for (const i of at.slice(1)) expect(list[i]).toContain("if: steps.resolve.outputs.skip == 'false'");
  });

  it("pushes the resolved sha image for linux/amd64 from docker/replay-join", () => {
    const push = list[named(list, "Build and push the join image")]!;
    expect(push).toContain("context: docker/replay-join");
    expect(push).toContain("platforms: linux/amd64");
    expect(push).toContain("push: true");
    expect(push).toContain("tags: ${{ steps.resolve.outputs.image }}");
  });

  it("stages exactly REPLAY_JOIN_IMAGE and REPLAY_JOIN_APP, and never deploys, restarts or creates an app", () => {
    const stage = list[named(list, "Stage REPLAY_JOIN_IMAGE")]!;
    const cmd = stage.split("\n").find((l) => l.includes("flyctl secrets set"));
    expect(cmd?.trim()).toBe('flyctl secrets set --stage --app "$WEB_APP" "REPLAY_JOIN_IMAGE=$IMAGE" "REPLAY_JOIN_APP=$APP"');
    const scripts = ["resolve.sh", "check-app.sh"].map((f) => readFileSync(join(ACTION_DIR, f), "utf8"));
    for (const [label, text] of [["action.yml", ACTION], ["replay-join-image.yml", WORKFLOW], ...scripts.map((t, i) => [`script ${String(i)}`, t])] as const) {
      const code = text.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
      expect(code, `${label}: no deploy`).not.toMatch(/flyctl deploy|fly deploy/);
      expect(code, `${label}: no restart`).not.toMatch(/\brestart\b/);
      expect(code, `${label}: no app created by a command`).not.toMatch(/^\s*(?:fly|flyctl) apps create/m);
      expect(code, `${label}: no moving tag`).not.toMatch(/:latest\b/);
      expect((code.match(/^\s*(?:fly|flyctl) secrets set/gm) ?? []).length, `${label}: at most the one secrets set`).toBeLessThanOrEqual(1);
    }
  });
});

describe("replay-join-image.yml: the PR build and the manual staging run", () => {
  const jobsText = WORKFLOW.slice(WORKFLOW.indexOf("\njobs:"));
  const job = (id: string): string => {
    const start = jobsText.indexOf(`\n  ${id}:\n`);
    expect(start, `job ${id}`).toBeGreaterThan(-1);
    const next = jobsText.slice(start + 1).search(/\n {2}[a-z0-9-]+:\n/);
    return next === -1 ? jobsText.slice(start) : jobsText.slice(start, start + 1 + next);
  };

  it("a PR touching the recipe, this workflow or the action builds for linux/amd64 and pushes nothing", () => {
    for (const p of ["docker/replay-join/**", ".github/workflows/replay-join-image.yml", ".github/actions/replay-join-image/**"]) {
      expect(WORKFLOW).toContain(`      - ${p}\n`);
    }
    const build = job("build");
    expect(build).toContain("if: github.event_name == 'pull_request'");
    expect(build).toContain("context: docker/replay-join");
    expect(build).toContain("platforms: linux/amd64");
    expect(build).toContain("push: false");
    expect(build).not.toContain("secrets.");
  });

  it("a manual run stages STAGING only, through the same action, and never shares deploy-stg's cancelling group", () => {
    expect(WORKFLOW).toMatch(/^ {2}workflow_dispatch:\s*$/m);
    const stage = job("stage-stg");
    expect(stage).toContain("if: github.event_name == 'workflow_dispatch'");
    expect(stage).toContain("uses: ./.github/actions/replay-join-image");
    expect(stage).toContain("join-app: ${{ vars.STAGING_REPLAY_JOIN_APP }}");
    expect(stage).toContain("fly.stg.toml");
    expect(stage).not.toMatch(/PROD_|fly\.toml\b/);
    expect(stage).not.toContain("group: deploy-stg");
  });

  it("every action is pinned the way stg.yml pins its own", () => {
    const usesOf = (text: string) => [...text.matchAll(/^\s*(?:- )?uses:\s*(\S+)/gm)].map((m) => m[1]!);
    const stgPins = new Set(usesOf(STG));
    const ours = [...usesOf(WORKFLOW), ...usesOf(ACTION)].filter((u) => !u.startsWith("./"));
    expect(ours.length, "anti-vacuity: the new files use actions").toBeGreaterThanOrEqual(5);
    for (const u of ours) expect(stgPins, `${u} is pinned as stg.yml pins it`).toContain(u);
  });
});
