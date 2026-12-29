# Publish Blog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A manual "Publish blog" workflow that puts chosen blog commits on production without a full release.

**Architecture:** A script takes the commit of the image live on Fly, cherry-picks the named blog-only commits onto it in a separate git worktree, and prints the new commit. The workflow tests that tree, builds it, tags it `blog/...`, deploys it, purges Cloudflare and pings IndexNow. `prod.yml` is not changed.

**Tech Stack:** GitHub Actions, Node 26 (`--experimental-strip-types`), git, flyctl, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-publish-blog-design.md`

## Global Constraints

- Fly app: `seazn-club-prod`. Concurrency group: `deploy-prod`, `cancel-in-progress: false`.
- Allowed paths: `apps/web/content/blog/**`, `apps/web/public/help/blog/**`, `apps/web/src/blog/**`, `apps/web/src/**/__tests__/blog*`. Any other file refuses the whole run.
- No Flyway, no `sync:sports`, no `stripe:sync`, no replay-join image in this path.
- Pushed tag: `blog/<YYYY-MM-DD>-<run_number>-<run_attempt>`. Never `v*`.
- Scripts have no new dependencies and name nothing under `tools/`.
- Never run the full test suite or a bare build locally. Run only the files named in each step.
- Work in `/Users/ashokhein/github/seazn.club-worktrees/publish-blog`; run `pnpm install --frozen-lockfile` once if `node_modules` is missing.

## Review Focus

1. A SHA that is already live (same run twice): refused with a message naming the SHA. Task 1.
2. SHAs pasted short, comma separated or newest first: accepted, applied oldest first. Task 1.
3. A PR branch SHA instead of the squash commit on main: refused. Task 1.
4. Fly machines on different images (half-finished deploy): stop, do not guess. Task 1.
5. A rename that moves a file into or out of a blog folder: both paths are checked. Task 1.

---

### Task 1: Assemble script

**Files:**
- Create: `scripts/publish-blog.ts`
- Test: `scripts/__tests__/publish-blog.test.ts`

**Interfaces:**
- Consumes: `isMainModule(metaUrl)` from `scripts/lib/main-module.ts`.
- Produces:
  - `refusedPaths(paths: string[]): string[]`
  - `liveSha(imageShowJson: string): string`
  - `parseShas(input: string): string[]` (split on spaces and commas, drop empties, each 7–40 hex, throw if none)
  - `assemble(opts: { repo: string; tree: string; base: string; shas: string[]; mainRef: string }): { head: string; picked: string[] }`
  - CLI: `node --experimental-strip-types scripts/publish-blog.ts --tree <dir> --image-json <file> --shas "<list>"`, run from a checkout of main (`mainRef` = `HEAD`). Writes `head=<sha>` and `base=<sha>` to `$GITHUB_OUTPUT` when set.

`liveSha` reads `flyctl image show --json`: an array of `{ "Tag": "<40-hex commit>" }`, one per machine. All tags must be identical and 40-hex.

`assemble`, in order, throwing before the worktree exists for checks 1–4:
1. Resolve every SHA with `git rev-parse --verify <sha>^{commit}`.
2. Each is an ancestor of `mainRef`, else `<sha> is not on main`.
3. Each has one parent, else `<sha> is a merge commit`.
4. Each is not already live: not an ancestor of `base`, and no commit message in `base` holds `(cherry picked from commit <full sha>)`, else `<sha> is already live`.
5. Paths come from `git diff-tree --no-commit-id --name-only -r --no-renames <sha>`; any refused path throws, listing all of them.
6. Sort by `git rev-list --topo-order --reverse` order of `mainRef`.
7. `git worktree add --detach <tree> <base>`, then `git cherry-pick -x <sha>` each. A conflict throws `conflict applying <sha>`.

- [ ] **Step 1: Write the failing test**

The test builds a real temporary repo. Fixture: `repo()` makes a git repo with one commit (`base`) holding `apps/web/content/blog/a.md`; `commit(dir, files)` writes files, commits, returns the full SHA.

```ts
const BLOG = "apps/web/content/blog/b.md";

describe("refusedPaths", () => {
  it("allows the four blog locations and refuses everything else", () => {
    const ok = [BLOG, "apps/web/public/help/blog/b-1.webp", "apps/web/src/blog/art.ts",
      "apps/web/src/server/__tests__/blog-tree.test.ts"];
    const bad = ["apps/web/content/help/x.md", "apps/web/src/server/blog-content.ts",
      "apps/web/src/blogger/x.ts", "db/migration/V1__x.sql", "fly.toml"];
    expect(refusedPaths(ok)).toEqual([]);
    expect(refusedPaths(bad)).toEqual(bad);
  });
});

describe("liveSha", () => {
  const sha = "788bd9d90644466e725ff73c944b9601409ccd20";
  it("returns the one tag every machine runs", () => {
    expect(liveSha(JSON.stringify([{ Tag: sha }, { Tag: sha }]))).toBe(sha);
  });
  it.each([
    ["no machines", "[]"],
    ["two images", JSON.stringify([{ Tag: sha }, { Tag: sha.replace(/^7/, "8") }])],
    ["a tag that is not a commit", JSON.stringify([{ Tag: "latest" }])],
  ])("stops on %s", (_, json) => expect(() => liveSha(json)).toThrow());
});

describe("parseShas", () => {
  it("splits on spaces and commas", () => {
    expect(parseShas(" abc1234, def5678\n")).toEqual(["abc1234", "def5678"]);
  });
  it.each(["", "  ,", "main", "abc123"])("refuses %j", (s) => expect(() => parseShas(s)).toThrow());
});

describe("assemble", () => {
  it("applies short SHAs oldest first onto base, leaving unnamed commits out", () => {
    const { dir, base, tree } = repo();
    const first = commit(dir, { [BLOG]: "one\n" });
    commit(dir, { "apps/web/src/app.ts": "unreleased\n" });
    const second = commit(dir, { [BLOG]: "one\ntwo\n" });
    const out = assemble({ repo: dir, tree, base, mainRef: "HEAD", shas: [second.slice(0, 9), first.slice(0, 9)] });
    expect(out.picked).toEqual([first, second]);
    expect(readFileSync(join(tree, BLOG), "utf8")).toBe("one\ntwo\n");
    expect(existsSync(join(tree, "apps/web/src/app.ts"))).toBe(false);
  });

  it("refuses a commit that carries app code", () => {
    const { dir, base, tree } = repo();
    const sha = commit(dir, { [BLOG]: "x\n", "apps/web/src/app.ts": "y\n" });
    expect(() => assemble({ repo: dir, tree, base, mainRef: "HEAD", shas: [sha] })).toThrow("apps/web/src/app.ts");
    expect(existsSync(tree)).toBe(false);
  });

  it("refuses a rename out of a blog folder", () => {
    // git mv apps/web/content/blog/a.md apps/web/content/help/a.md, commit
    expect(run).toThrow("apps/web/content/help/a.md");
  });

  it("refuses a commit that is not on main", () => {
    // commit on a side branch, check main out again
    expect(run).toThrow("is not on main");
  });

  it("refuses a commit already live, by ancestry and by an earlier pick", () => {
    // (a) shas: [base]; (b) assemble once, then assemble the same sha with base: out.head into a second tree
    expect(runBase).toThrow("is already live");
    expect(runAgain).toThrow("is already live");
  });

  it("stops on a conflict", () => {
    // first = commit BLOG "one\n"; second = commit BLOG "two\n"; assemble only second onto base
    expect(run).toThrow("conflict applying");
  });
});
```

The commented tests are written out in full in the file, with `run` = `() => assemble(...)`.

- [ ] **Step 2: Run it, expect failure**

Run: `./node_modules/.bin/vitest run scripts/__tests__/publish-blog.test.ts`
Expected: FAIL, cannot resolve `../publish-blog.ts`.

- [ ] **Step 3: Implement `scripts/publish-blog.ts`**

Use `execFileSync("git", ["-C", repo, ...])`, never a shell string. The CLI prints the picked SHAs with their subjects and exits non-zero with the error message.

- [ ] **Step 4: Run tests and gates**

Run: `./node_modules/.bin/vitest run scripts/__tests__/publish-blog.test.ts` → all pass.
Run: `npm run typecheck:scripts && rtk proxy npx eslint --max-warnings 0 scripts/publish-blog.ts scripts/__tests__/publish-blog.test.ts` → clean.
Then delete the body of the path check once, confirm the app-code test goes red, restore.

- [ ] **Step 5: Commit**

```bash
git add scripts/publish-blog.ts scripts/__tests__/publish-blog.test.ts docs/superpowers
git commit -m "feat(release): assemble a blog-only production tree"
```

---

### Task 2: Let the new workflow submit to IndexNow

**Files:**
- Modify: `scripts/indexnow-submit.ts` (`refusal`, its doc comment, the file header)
- Test: `scripts/__tests__/indexnow-submit.test.ts`

**Interfaces:**
- Produces: `refusal(env)` returns `null` also when `GITHUB_ACTIONS=true`, `GITHUB_EVENT_NAME=workflow_dispatch` and `GITHUB_WORKFLOW_REF` ends with `/.github/workflows/publish-blog.yml@refs/heads/main`. The origin check is unchanged.

- [ ] **Step 1: Write the failing test**

```ts
const BLOG_ENV = { INDEXNOW_ORIGIN: FLY_ORIGIN, GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_WORKFLOW_REF: "o/r/.github/workflows/publish-blog.yml@refs/heads/main" };

it("accepts the publish-blog workflow on main only", () => {
  expect(refusal(BLOG_ENV)).toBeNull();
  for (const env of [
    { ...BLOG_ENV, GITHUB_WORKFLOW_REF: "o/r/.github/workflows/stg.yml@refs/heads/main" },
    { ...BLOG_ENV, GITHUB_WORKFLOW_REF: "o/r/.github/workflows/publish-blog.yml@refs/heads/feat/x" },
    { ...BLOG_ENV, GITHUB_ACTIONS: undefined },
    { ...BLOG_ENV, INDEXNOW_ORIGIN: STG_ORIGIN },
  ]) expect(refusal(env)).toEqual(expect.any(String));
});
```

- [ ] **Step 2: Run it, expect failure**

Run: `./node_modules/.bin/vitest run scripts/__tests__/indexnow-submit.test.ts`
Expected: FAIL on the first expectation.

- [ ] **Step 3: Implement** the second accepted trigger in `refusal`.

- [ ] **Step 4: Run again** → all pass, including the existing refusal table.

- [ ] **Step 5: Commit**

```bash
git add scripts/indexnow-submit.ts scripts/__tests__/indexnow-submit.test.ts
git commit -m "feat(release): allow the blog publish to submit to IndexNow"
```

---

### Task 3: The workflow

**Files:**
- Create: `.github/workflows/publish-blog.yml`
- Create: `scripts/__tests__/publish-blog-wiring.test.ts`
- Modify: `scripts/__tests__/ci-fetch-depth.test.ts` (`FULL_HISTORY`, and "three jobs" in its title and header comment becomes four)

**Interfaces:**
- Consumes: the Task 1 CLI and its `head` output; the Task 2 trigger rule.

**Workflow shape**

`on: workflow_dispatch` with inputs `shas` (string, required: "Merged blog commit SHAs on main") and `dry_run` (boolean, default false: assemble, test and build, then stop). Top-level `permissions: contents: read`.

One job `publish`: `if: github.ref == 'refs/heads/main'`, `permissions: { contents: write, packages: read }`, concurrency as in Global Constraints. Pass `inputs.shas` through `env:`, never inline in `run:`.

Steps, in order (`SITE=${{ runner.temp }}/site`):

| # | Step | Note |
|---|---|---|
| 1 | checkout@v5, `fetch-depth: 0` | comment: `# full history: cherry-picks onto the live commit` |
| 2 | pnpm/action-setup, setup-node, setup-flyctl | same versions and inputs as `prod.yml`, no pnpm `cache:` |
| 3 | `flyctl image show --app seazn-club-prod --json > "$RUNNER_TEMP/image.json"` | `FLY_API_TOKEN: secrets.FLY_TOKEN` |
| 4 | set `git config user.name/email` to `github-actions[bot]`, run the Task 1 CLI | `id: assemble` |
| 5 | in `$SITE`: `pnpm install --frozen-lockfile` | `NODE_AUTH_TOKEN: github.token` |
| 6 | in `$SITE/apps/web`: `npx vitest run blog` | |
| 7 | read build args from `$SITE/fly.toml` | step body copied verbatim from `prod.yml`, `working-directory: $SITE` |
| 8 | fly docker auth, buildx, build-push | `context: $SITE`, tag `steps.assemble.outputs.head`, `push: ${{ !inputs.dry_run }}`, same build-args and secrets as `prod.yml` |
| 9 | `git push origin "$HEAD:refs/tags/blog/$(date -u +%F)-${{ github.run_number }}-${{ github.run_attempt }}"` | before deploy, so the live SHA is always fetchable |
| 10 | in `$SITE`: `flyctl deploy -c fly.toml --image ...` | |
| 11 | Purge the Cloudflare cache | copied verbatim from `prod.yml` |
| 12 | IndexNow | from the main checkout, `continue-on-error: true`, `timeout-minutes: 2` |

Steps 9–12 each carry `if: ${{ !inputs.dry_run }}`.

The header comment states the how-to in four lines: merge the post in its own PR, copy the squash commit SHA, run with `dry_run` first if unsure, run.

- [ ] **Step 1: Write the failing test**

Parse both workflows with the YAML reader `registry-auth-workflows.test.ts` already imports. `steps` = the publish job's steps, `prod` = `deploy-prod` steps.

```ts
it("never migrates, syncs or touches the replay image", () => {
  const runs = steps.map((s) => `${s.run ?? ""} ${s.uses ?? ""}`).join("\n");
  expect(steps.length).toBeGreaterThan(8);
  expect(runs).not.toMatch(/flyway|sync:sports|stripe:sync|replay-join/);
});
it("shares prod's deploy lock and runs from main only", () => {
  expect(job.concurrency).toEqual({ group: "deploy-prod", "cancel-in-progress": false });
  expect(job.if).toBe("github.ref == 'refs/heads/main'");
});
it("keeps the build-args reader and the purge identical to prod.yml", () => {
  for (const name of ["Read app name and build args from fly.toml", "Purge the Cloudflare cache"]) {
    expect(byName(steps, name).run).toBe(byName(prod, name).run);
  }
});
it("passes the same build args and secrets to the image build", () => {
  expect(build(steps).with["build-args"]).toBe(build(prod).with["build-args"]);
  expect(build(steps).with.secrets).toBe(build(prod).with.secrets);
});
it("does nothing live on a dry run", () => {
  const live = steps.filter((s) => /git push|flyctl deploy|purge_cache|indexnow-submit/.test(s.run ?? ""));
  expect(live).toHaveLength(4);
  for (const s of live) expect(s.if).toContain("!inputs.dry_run");
  expect(build(steps).with.push).toBe("${{ !inputs.dry_run }}");
});
it("tags before it deploys, and never with a release tag", () => {
  const at = (re: RegExp) => steps.findIndex((s) => re.test(s.run ?? ""));
  expect(at(/refs\/tags\/blog\//)).toBeGreaterThan(-1);
  expect(at(/refs\/tags\/blog\//)).toBeLessThan(at(/flyctl deploy/));
});
```

And in `ci-fetch-depth.test.ts`:

```ts
  "publish-blog.yml publish": {
    evidence: (s) => [s.jobText.includes("scripts/publish-blog.ts") ? "" : "publish no longer cherry-picks onto the live commit"],
  },
```

- [ ] **Step 2: Run, expect failure**

Run: `./node_modules/.bin/vitest run scripts/__tests__/publish-blog-wiring.test.ts scripts/__tests__/ci-fetch-depth.test.ts`
Expected: FAIL, `publish-blog.yml` missing.

- [ ] **Step 3: Write the workflow.**

- [ ] **Step 4: Run the gates**

Run: `./node_modules/.bin/vitest run scripts/__tests__/publish-blog-wiring.test.ts scripts/__tests__/ci-fetch-depth.test.ts scripts/__tests__/registry-auth-workflows.test.ts scripts/__tests__/indexnow-submit.test.ts`
Run: `cd apps/web && npx vitest run src/__tests__/toolchain.test.ts src/__tests__/prod-cdn-purge.test.ts`
Expected: all pass.
Run: `cd apps/web && npx vitest run blog` → note the counts and time; this is what step 6 of the workflow runs.

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/publish-blog.yml scripts/__tests__/publish-blog-wiring.test.ts scripts/__tests__/ci-fetch-depth.test.ts
git commit -m "feat(release): Publish blog workflow"
```

---

## After merge (owner)

`workflow_dispatch` only appears once the file is on `main`. First run: pick a real blog-only commit, `dry_run: true`. Real publishes are the owner's to start.

If a full release is later cut from a commit older than a published post, that post disappears until a newer release.
