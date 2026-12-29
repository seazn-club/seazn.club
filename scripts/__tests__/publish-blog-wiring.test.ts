// .github/workflows/publish-blog.yml deploys production without a release, so what it must NOT do is as much the promise as
// what it does, and the parts it copies from prod.yml must not drift. Read as text, like prod-cdn-purge.test.ts (the repo
// has no YAML reader).
//
// Single-sport reason: no sport is involved; this is the deploy workflow.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const REPO = join(import.meta.dirname, "../..");
const read = (p: string) => readFileSync(join(REPO, p), "utf8");
const PUBLISH = read(".github/workflows/publish-blog.yml");
const PROD = read(".github/workflows/prod.yml");

function job(text: string, name: string): string {
  const start = text.indexOf(`\n  ${name}:\n`);
  if (start === -1) throw new Error(`no job ${name}`);
  const next = text.slice(start + 1).search(/\n {2}[a-z][a-z0-9-]*:\n/);
  return next === -1 ? text.slice(start) : text.slice(start, start + 1 + next);
}

/** Each step as its own text, whole-line comments dropped so prose cannot satisfy or fail a match. */
const steps = (jobText: string): string[] =>
  jobText.split(/\n(?= {6}- )/).slice(1).map((s) => s.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n"));

/** The `key: |` block of a step, as written. */
function block(step: string, key: string): string {
  const lines = step.split("\n");
  const at = lines.findIndex((l) => new RegExp(`^\\s*(?:- )?${key}: \\|\\s*$`).test(l));
  if (at === -1) throw new Error(`no \`${key}: |\` block in:\n${step}`);
  const depth = lines[at]!.search(/\S/);
  const body: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (l.trim() !== "" && l.search(/\S/) <= depth) break;
    body.push(l.trim());
  }
  return body.join("\n").trim();
}

const publish = job(PUBLISH, "publish");
const mine = steps(publish);
const prod = steps(job(PROD, "deploy-prod"));
const one = (list: string[], re: RegExp): string => {
  const found = list.filter((s) => re.test(s));
  expect(found, `steps matching ${re}`).toHaveLength(1);
  return found[0]!;
};
const at = (re: RegExp) => mine.indexOf(one(mine, re));

/** The steps that change something outside the runner. */
const LIVE = [/git push/, /flyctl deploy/, /purge_cache/, /indexnow-submit/];

describe("publish-blog.yml", () => {
  it("never migrates, syncs or touches the replay image", () => {
    expect(mine.length, "steps read").toBeGreaterThan(8);
    expect(mine.join("\n")).not.toMatch(/flyway|sync:sports|stripe:sync|replay-join|DATABASE_URL/);
  });

  it("shares prod's deploy lock when real, runs from main only, and targets the production app", () => {
    expect(publish).toContain("cancel-in-progress: false\n");
    expect(publish).toContain("if: github.ref == 'refs/heads/main'");
    const app = /^app\s*=\s*"([^"]+)"/m.exec(read("fly.toml"))![1]!;
    expect(one(mine, /flyctl image show/)).toContain(`--app ${app} --json`);
  });

  it("never puts the typed input inside a script", () => {
    expect(PUBLISH.match(/inputs\.shas/g)).toHaveLength(1);
    expect(PUBLISH).toContain("SHAS: ${{ inputs.shas }}");
  });

  it("keeps the build-args reader, the purge and the image inputs identical to prod.yml", () => {
    for (const name of [/Read app name and build args from fly\.toml/, /Purge the Cloudflare cache/]) {
      expect(block(one(mine, name), "run")).toBe(block(one(prod, name), "run"));
    }
    for (const key of ["build-args", "secrets"]) {
      expect(block(one(mine, /build-push-action/), key)).toBe(block(one(prod, /build-push-action/), key));
    }
  });

  it("tests the assembled tree before it builds it", () => {
    expect(at(/scripts\/publish-blog\.ts/)).toBeLessThan(at(/vitest run blog/));
    expect(at(/vitest run blog/)).toBeLessThan(at(/build-push-action/));
  });

  it("does nothing live on a dry run", () => {
    for (const re of LIVE) expect(one(mine, re), String(re)).toContain("if: ${{ !inputs.dry_run }}");
    expect(one(mine, /build-push-action/)).toContain("push: ${{ !inputs.dry_run }}");
  });

  it("pushes the record before it deploys, and never a release tag", () => {
    const push = one(mine, /git push/);
    expect(push).toContain('git push origin "refs/tags/blog/$HEAD_SHA"');
    expect(at(/git push/)).toBeLessThan(at(/flyctl deploy/));
  });

  it("cannot be failed or held up by the search-engine ping", () => {
    const ping = one(mine, /indexnow-submit/);
    expect(ping).toContain("continue-on-error: true");
    expect(ping).toContain("timeout-minutes: 2");
  });

  // The main promise: what is built and deployed is the assembled tree, never the checkout of main.
  it("tests, builds and deploys the assembled tree and nothing else", () => {
    const site = "${{ runner.temp }}/site";
    const image = "registry.fly.io/${{ steps.flycfg.outputs.app }}:${{ steps.assemble.outputs.head }}";
    expect(one(mine, /scripts\/publish-blog\.ts/)).toContain('--tree "$RUNNER_TEMP/site"');
    for (const re of [/pnpm install/, /Read app name and build args/, /flyctl deploy/]) {
      expect(one(mine, re), String(re)).toContain(`working-directory: ${site}`);
    }
    expect(one(mine, /vitest run blog/)).toContain(`working-directory: ${site}/apps/web`);
    const build = one(mine, /build-push-action/);
    expect(build).toContain(`context: ${site}\n`);
    expect(build).toContain(`tags: ${image}`);
    expect(one(mine, /flyctl deploy/)).toContain(`--image ${image}`);
    expect(PUBLISH).not.toContain("github.sha");
  });

  it("keeps a dry run out of the queue a release waits in", () => {
    expect(publish).toContain("group: ${{ inputs.dry_run && 'publish-blog-dry-run' || 'deploy-prod' }}");
  });
});
