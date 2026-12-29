# Publish a blog post without a production release

Status: awaiting owner approval.

## Intent
A finished post must reach production without waiting for, or forcing, a full release.

## Goals
- Owner starts a manual "Publish blog" workflow and names one or more merged commits.
- Production becomes: the code that is live now, plus those commits.

## Non-goals
- Editor or CMS. Publishing without a build. Help pages.

## Anti-goals
- Any unreleased app change, or blog text about an unreleased feature, reaching production.
- Database migration, sport catalog sync or Stripe sync from this path.

## Approaches
- A. Blog-only production release: one workflow, keeps markdown in the repo and build-time checks. Still a full build. **Picked.**
- B. App reads posts at runtime: no deploy, but checks and routing move, new examples still need a deploy.
- C. CMS: B plus a new service and rewritten checks.

## Design
1. Input: commit SHAs on main (one squash-merged blog PR each).
2. Base: the commit of the image live on Fly (`seazn-club-prod`). If it cannot be resolved, stop.
3. Path allow-list, checked for every commit; any other file refuses the whole run:
   `apps/web/content/blog/**`, `apps/web/public/help/blog/**`, `apps/web/src/blog/**`,
   `apps/web/src/**/__tests__/blog*`.
4. Cherry-pick onto base, oldest first. A conflict stops the run.
5. Run the blog tests on the result, then build and deploy with the same build args as `prod.yml`.
6. Push the result as tag `blog/<date>-<run>`. It does not match `v*.*.*`, so `prod.yml` stays quiet.
   The next publish starts from the live image, so earlier posts stay. The next full release from main already has them.
7. After deploy: purge Cloudflare, submit to IndexNow.
8. Shares the `deploy-prod` concurrency group with `prod.yml`.

## Why commits and not "all blog files from main"
Feature PRs edit blog text in the same PR. On 2026-12-29, main differs from v1.0.30-beta in
`how-a-ladder-works.md`, the phone live-scoring post and the ladder example, for work not released yet.
Copying the whole folder would publish them.

## Consequence for writing
A post that should publish early goes in its own blog-only PR.

## Left to the builder (my calls)
- Script for the allow-list, base lookup and cherry-pick, with tests; workflow stays thin.
- IndexNow script currently accepts only the tag push from `prod.yml`; extend it for this workflow.
