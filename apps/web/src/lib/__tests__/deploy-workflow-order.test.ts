// The order of the Stripe sync in the two deploy workflows (prod.yml, stg.yml).
//
// `npm run stripe:sync` pushes the table's prices to Stripe and writes the resulting price ids into `plans`. It runs AFTER the new app
// is deployed, not before: syncing first meant the OLD app, still serving, met a new price id (and quoted the old table against it)
// for the whole build and deploy. Syncing after means the old app never sees a new price; the new app, between the deploy and the
// sync (minutes), refuses any checkout whose live price differs from the table (502 `checkout_unavailable`, the pass price guard,
// `pass-checkout-price-guard.test.ts`) and answers 503 for a sellable with no price id yet. Neither charges an amount nobody quoted.
//
// So the sync must come after the deploy, and still after the migration (it writes `plans` columns the migration may add). It also
// has to come BEFORE any later step that fails the job on purpose (prod's Cloudflare purge exits non-zero when its secret is missing),
// or that failure would skip the sync and leave every pass checkout refused until someone runs it by hand.
//
// A sync that fails must not skip the steps after it: in prod.yml the purge and the sitemap step still have to run after a good
// deploy. So when any step that can be skipped follows the sync, the sync is `continue-on-error` with an `id`, and the job's last
// step fails the job when `steps.<id>.outcome == 'failure'`; the job still goes red, after those steps have run.
//
// There is no YAML dependency at the repo root (and none is added), so this reads the one layout these workflows are written in:
// `steps:` at four spaces, one `      - ` head per step. The parse is exercised on planted sources first, in the order that must fail,
// and the count of workflows and steps read is printed; a file the parse cannot read is a red, never a silent skip.
//
// Single-sport reason: no sport is involved; this is the CI wiring of a Stripe sync.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { WORKFLOWS } from "./_deploy-config";

interface Step {
  name: string;
  /** The step's `run:` text (a one-line value or a `|` block), "" when it has none. */
  run: string;
  /** The step's `if:` expression, "" when it has none. */
  cond: string;
  /** The step's `id:`, "" when it has none. */
  id: string;
  /** The step's `continue-on-error:` value, "" when it has none. */
  coe: string;
}

/** The text of one job: from its `  name:` header to the next job header (two spaces, a key, nothing else on the line). */
function jobText(workflow: string, job: string): string[] {
  const lines = workflow.split("\n");
  const start = lines.findIndex((l) => l === `  ${job}:`);
  if (start === -1) throw new Error(`no job ${job}`);
  const out: string[] = [];
  for (const l of lines.slice(start + 1)) {
    if (/^ {2}[A-Za-z][\w-]*:\s*$/.test(l)) break;
    out.push(l);
  }
  return out;
}

/** The steps of a job, in order. */
function stepsOf(workflow: string, job: string): Step[] {
  const lines = jobText(workflow, job);
  const heads = lines.flatMap((l, i) => (/^ {6}- /.test(l) ? [i] : []));
  return heads.map((at, n) => {
    const own = lines.slice(at, heads[n + 1] ?? lines.length);
    // The head line is `      - key: value`; read it as the ordinary key line it is.
    const keyLines = [`        ${own[0]!.slice(8)}`, ...own.slice(1)];
    const field = (key: string): string => {
      const i = keyLines.findIndex((l) => new RegExp(`^ {8}${key}:`).test(l));
      if (i === -1) return "";
      const value = keyLines[i]!.replace(new RegExp(`^ {8}${key}:\\s*`), "");
      if (!/^[|>][+-]?\s*$/.test(value)) return value.replace(/\s+#.*$/, "").trim();
      const body: string[] = [];
      for (const l of keyLines.slice(i + 1)) {
        if (l.trim() !== "" && !/^ {10}/.test(l)) break;
        body.push(l.trim());
      }
      return body.join("\n");
    };
    return { name: field("name") || field("uses"), run: field("run"), cond: field("if"), id: field("id"), coe: field("continue-on-error") };
  });
}

/** What is wrong with the order of the sync in one deploy job; an empty list when it is right. */
function orderProblems(workflow: string, job: string): string[] {
  const steps = stepsOf(workflow, job);
  const at = (pred: (s: Step) => boolean) => steps.flatMap((s, i) => (pred(s) ? [i] : []));
  const deploy = at((s) => /\bflyctl deploy\b/.test(s.run));
  const migrate = at((s) => /flyway\.sh migrate/.test(s.run));
  // The step that RUNS the sync (the skipped notice's warning names the command in its text, so match the start of the command).
  const sync = at((s) => /^npm run stripe:sync\b/.test(s.run));
  const skipped = at((s) => /STRIPE_SECRET_KEY\s*==\s*''/.test(s.cond));
  const purge = at((s) => /purge/i.test(s.name));
  const problems: string[] = [];
  if (deploy.length !== 1) problems.push(`expected one flyctl deploy step, found ${deploy.length}`);
  if (migrate.length !== 1) problems.push(`expected one migrate step, found ${migrate.length}`);
  if (sync.length !== 1) problems.push(`expected one stripe:sync step, found ${sync.length}`);
  if (skipped.length !== 1) problems.push(`expected one "sync skipped" step, found ${skipped.length}`);
  if (problems.length > 0) return problems;
  const [d, m, s, k] = [deploy[0]!, migrate[0]!, sync[0]!, skipped[0]!];
  if (s < d) problems.push("the sync runs before the deploy");
  if (k < d) problems.push("the sync's skipped notice runs before the deploy");
  if (k !== s + 1) problems.push("the skipped notice is not the step right after the sync");
  if (s < m) problems.push("the sync runs before the migration");
  for (const p of purge) if (p < s) problems.push("a purge step that can fail the job on purpose runs before the sync");
  // A failed sync must not skip the steps after it. Steps that run `always()` are not skipped by a failure; every other step after
  // the sync (and its skipped notice) is, so its presence demands the continue-on-error pattern.
  const skippable = steps.flatMap((st, i) => (i > k && !/\balways\(\)/.test(st.cond) ? [i] : []));
  if (skippable.length > 0) {
    const syncStep = steps[s]!;
    if (syncStep.coe !== "true") problems.push("the sync is not continue-on-error, so its failure skips the steps after it");
    if (syncStep.id === "") problems.push("the sync has no id for the final step to key on");
    const outcome = new RegExp(`steps\\.${syncStep.id.replace(/[^\w-]/g, "")}\\.outcome\\s*==\\s*'failure'`);
    const fail = syncStep.id === "" ? [] : at((st) => outcome.test(st.cond) && /\bexit 1\b/.test(st.run));
    if (fail.length !== 1) problems.push(`expected one final step that exits 1 on the sync's failure, found ${fail.length}`);
    else {
      if (fail[0]! < Math.max(...skippable)) problems.push("the step that fails the job on a sync failure is not the last step");
      if (steps[fail[0]!]!.coe === "true") problems.push("the step that fails the job on a sync failure is itself continue-on-error");
    }
  }
  return problems;
}

/** The shape of a deploy job, with the sync where `syncFirst` says. `coe` puts `id` and `continue-on-error: true` on the sync;
 *  `fail` says where the step that fails the job on a sync failure goes (`last`, `early` = before the purge, `wrong-id`, `none`). */
const planted = (
  syncFirst: boolean,
  o: { coe?: boolean; fail?: "last" | "early" | "wrong-id" | "none" } = {},
): string => {
  const { coe = true, fail = "last" } = o;
  const sync = [
    "      - name: Sync Stripe products/prices",
    ...(coe ? ["        id: stripe_sync"] : []),
    "        if: env.X_STRIPE_SECRET_KEY != ''",
    ...(coe ? ["        continue-on-error: true"] : []),
    "        run: npm run stripe:sync",
    "      - name: Stripe sync skipped",
    "        if: env.X_STRIPE_SECRET_KEY == ''",
    '        run: echo "::warning::not synced"',
  ];
  const deploy = ["      - name: Deploy the pushed image", "        run: flyctl deploy -c fly.toml --image x"];
  const purge = ["      - name: Purge the Cloudflare cache", "        run: |", "          exit 1"];
  const failStep = [
    "      - name: Fail the release when the Stripe sync failed",
    `        if: steps.${fail === "wrong-id" ? "other_step" : "stripe_sync"}.outcome == 'failure'`,
    "        run: |",
    '          echo "::error::sync failed"',
    "          exit 1",
  ];
  return [
    "jobs:",
    "  deploy-x:",
    "    steps:",
    "      - name: Migrate (Flyway)",
    "        run: bash scripts/flyway.sh migrate",
    ...(syncFirst ? sync : []),
    ...deploy,
    ...(syncFirst ? [] : sync),
    ...(fail === "early" ? failStep : []),
    ...purge,
    "      - name: Submit the sitemap to IndexNow",
    "        continue-on-error: true",
    "        run: node scripts/indexnow-submit.ts",
    "      - name: Report machine count",
    "        if: always()",
    "        run: flyctl status || true",
    ...(fail === "last" || fail === "wrong-id" ? failStep : []),
    "  other-job:",
    "    steps:",
    "      - run: echo",
    "",
  ].join("\n");
};

describe("the deploy-job step parse", () => {
  it("reads names, run blocks and conditions, and stops at the next job", () => {
    const steps = stepsOf(planted(false), "deploy-x");
    expect(steps.map((s) => s.name)).toEqual([
      "Migrate (Flyway)",
      "Deploy the pushed image",
      "Sync Stripe products/prices",
      "Stripe sync skipped",
      "Purge the Cloudflare cache",
      "Submit the sitemap to IndexNow",
      "Report machine count",
      "Fail the release when the Stripe sync failed",
    ]);
    expect(steps[2]!.run).toBe("npm run stripe:sync");
    expect(steps[2]!.cond).toBe("env.X_STRIPE_SECRET_KEY != ''");
    expect([steps[2]!.id, steps[2]!.coe]).toEqual(["stripe_sync", "true"]);
    expect(steps[4]!.run).toBe("exit 1");
    expect(steps[7]!.cond).toBe("steps.stripe_sync.outcome == 'failure'");
  });

  it("a sync placed BEFORE the deploy is a problem, and a sync after it is not (a check that cannot fail proves nothing)", () => {
    expect(orderProblems(planted(true), "deploy-x")).toEqual(
      expect.arrayContaining(["the sync runs before the deploy", "the sync's skipped notice runs before the deploy"]),
    );
    expect(orderProblems(planted(false), "deploy-x")).toEqual([]);
  });

  it("a missing sync step, or a second deploy step, is a problem rather than a pass", () => {
    const noSync = planted(false).replace("npm run stripe:sync", "echo nothing");
    expect(orderProblems(noSync, "deploy-x")).toContain("expected one stripe:sync step, found 0");
    const twoDeploys = planted(false).replace("      - name: Purge", "      - name: Again\n        run: flyctl deploy\n      - name: Purge");
    expect(orderProblems(twoDeploys, "deploy-x")).toContain("expected one flyctl deploy step, found 2");
  });

  it("a sync before the migration, or a skipped notice that is not right after the sync, is a problem", () => {
    const beforeMigrate = planted(false).replace("      - name: Migrate (Flyway)\n        run: bash scripts/flyway.sh migrate\n", "");
    const afterSync = beforeMigrate.replace("      - name: Purge", "      - name: Migrate (Flyway)\n        run: bash scripts/flyway.sh migrate\n      - name: Purge");
    expect(orderProblems(afterSync, "deploy-x")).toContain("the sync runs before the migration");
    const apart = planted(false).replace("      - name: Stripe sync skipped", "      - name: Between\n        run: echo between\n      - name: Stripe sync skipped");
    expect(orderProblems(apart, "deploy-x")).toContain("the skipped notice is not the step right after the sync");
  });

  it("a sync that can skip later steps when it fails is a problem unless it is continue-on-error with a last step that fails the job", () => {
    expect(orderProblems(planted(false, { coe: false }), "deploy-x")).toEqual(
      expect.arrayContaining(["the sync is not continue-on-error, so its failure skips the steps after it", "the sync has no id for the final step to key on"]),
    );
    expect(orderProblems(planted(false, { fail: "none" }), "deploy-x")).toContain("expected one final step that exits 1 on the sync's failure, found 0");
    expect(orderProblems(planted(false, { fail: "wrong-id" }), "deploy-x")).toContain("expected one final step that exits 1 on the sync's failure, found 0");
    expect(orderProblems(planted(false, { fail: "early" }), "deploy-x")).toContain("the step that fails the job on a sync failure is not the last step");
    expect(orderProblems(planted(false), "deploy-x")).toEqual([]);
  });

  it("a deploy job with nothing after the sync needs no continue-on-error (the rule is vacuous, not forgotten)", () => {
    const full = planted(false, { coe: false, fail: "none" });
    const tail = full.slice(0, full.indexOf("      - name: Purge the Cloudflare cache")) + full.slice(full.indexOf("  other-job:"));
    expect(stepsOf(tail, "deploy-x").map((st) => st.name)).toEqual(["Migrate (Flyway)", "Deploy the pushed image", "Sync Stripe products/prices", "Stripe sync skipped"]);
    expect(orderProblems(tail, "deploy-x")).toEqual([]);
  });

  it("a purge that runs before the sync is a problem, so its failure cannot skip the sync", () => {
    const text = planted(false).replace("      - name: Deploy the pushed image", "      - name: Purge the Cloudflare cache\n        run: exit 1\n      - name: Deploy the pushed image");
    expect(orderProblems(text, "deploy-x")).toContain("a purge step that can fail the job on purpose runs before the sync");
  });
});

describe("prod.yml and stg.yml", () => {
  const DEPLOY_JOBS = [
    { file: "prod.yml", job: "deploy-prod" },
    { file: "stg.yml", job: "deploy-stg" },
  ] as const;

  it("in prod.yml and stg.yml the Stripe sync step comes after flyctl deploy", () => {
    let checked = 0;
    let steps = 0;
    for (const { file, job } of DEPLOY_JOBS) {
      const text = readFileSync(join(WORKFLOWS, file), "utf8");
      const read = stepsOf(text, job);
      expect(read.length, `${file}: steps read from ${job}`).toBeGreaterThan(5);
      expect(orderProblems(text, job).join("; "), `${file}: what is wrong with the order`).toBe("");
      steps += read.length;
      checked++;
    }
    console.info(`deploy workflow order: checked=${checked} (${steps} steps read)`);
    expect(checked).toBe(DEPLOY_JOBS.length);
    expect(checked).toBe(2);
  });

  it("prod.yml: the sync is continue-on-error and the job's last step fails the job on its outcome, after the purge and the sitemap step", () => {
    const steps = stepsOf(readFileSync(join(WORKFLOWS, "prod.yml"), "utf8"), "deploy-prod");
    const sync = steps.findIndex((st) => /^npm run stripe:sync\b/.test(st.run));
    const purge = steps.findIndex((st) => /purge/i.test(st.name));
    const indexNow = steps.findIndex((st) => /indexnow/i.test(st.name));
    expect(sync, "the sync step").toBeGreaterThan(-1);
    expect([purge > sync, indexNow > sync], "premise: the purge and the sitemap step are what a failed sync would skip").toEqual([true, true]);
    expect(steps[sync]!.coe, "the sync is continue-on-error").toBe("true");
    expect(steps[sync]!.id, "the sync has an id").not.toBe("");
    const fail = steps.flatMap((st, i) => (new RegExp(`steps\\.${steps[sync]!.id}\\.outcome == 'failure'`).test(st.cond) ? [i] : []));
    expect(fail, "one step keyed on the sync's outcome").toHaveLength(1);
    expect(steps[fail[0]!]!.run).toMatch(/\bexit 1\b/);
    expect(steps[fail[0]!]!.coe, "the failing step is not itself continue-on-error").not.toBe("true");
    expect(fail[0]!, "after IndexNow").toBeGreaterThan(indexNow);
    expect(fail[0]!, "the last step").toBe(steps.length - 1);
    // The purge stays unconditional (prod-cdn-purge.test.ts pins it too): the sync's failure is reported by the last step, not by gating it.
    expect(steps[purge]!.cond).toBe("");
  });

  it("stg.yml: nothing follows the sync but its skipped notice, so a failed sync skips no step and needs no continue-on-error", () => {
    const steps = stepsOf(readFileSync(join(WORKFLOWS, "stg.yml"), "utf8"), "deploy-stg");
    const sync = steps.findIndex((st) => /^npm run stripe:sync\b/.test(st.run));
    expect(sync, "the sync step").toBeGreaterThan(-1);
    expect(steps.slice(sync + 2).map((st) => st.name), "steps after the sync and its notice").toEqual([]);
  });

  it("prod.yml still ends its deploy job with the purge after the sync (the purge exists, so the order claim above is not vacuous)", () => {
    const text = readFileSync(join(WORKFLOWS, "prod.yml"), "utf8");
    const steps = stepsOf(text, "deploy-prod");
    const purge = steps.findIndex((s) => /purge/i.test(s.name));
    const sync = steps.findIndex((s) => /^npm run stripe:sync\b/.test(s.run));
    expect(purge, "the Cloudflare purge step").toBeGreaterThan(-1);
    expect(sync, "the sync step").toBeGreaterThan(-1);
    expect(purge).toBeGreaterThan(sync);
  });
});
