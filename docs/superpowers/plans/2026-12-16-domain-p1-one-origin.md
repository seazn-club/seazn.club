# Domain migration P1: one origin, one brand constant, one guard (INERT) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Land the single origin source, the mail and brand constants, the repo-wide `seazn.club` guard and the pre-flip config pins as CODE ONLY: every resolved origin, host, mail address and brand string stays EXACTLY today's; no environment flips.

**Architecture:** `lib/site-origin.ts` becomes the only reader of `OAUTH_BASE_URL || NEXT_PUBLIC_BASE_URL` (no default in production, `http://localhost:3000` elsewhere, one boot assertion); `lib/site-config.ts` derives host, mail and brand constants from it; every duplicate reader, literal URL builder, dictionary host token, test, e2e and smoke literal moves onto them. Unit tests run under the origin `fly.toml` declares (read at config load), so nothing observable changes; a guard fails on any stray literal and a pin test freezes the config files until their per-environment flip commit.

**Tech Stack:** TypeScript 7 / Node 26 (`site-origin.ts` and `site-config.ts` must stay type-strip safe: relative `.ts` imports, no enums, no constructor parameter properties, because `scripts/` and `scripts/smoke/` import them); Next 16 (read `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/instrumentation.md` before T1); vitest (node env); Playwright; `git grep`.

**Spec:** `docs/superpowers/specs/2026-12-16-domain-and-brand-migration-seaznsports-design.md` (binding; §4, §11 P1, §12, §15). Also `AGENTS.md`, `docs/superpowers/RULES.md`, `docs/superpowers/TEST-STRATEGY.md`.

**Scope of THIS plan = spec §11 P1 minus the redirect.** Excluded by the dispatch and left to a follow-on plan "P1-R": `lib/legacy-host.mjs`, `redirects()`, the exempt paths. Also excluded: any flip of `fly.toml`, `fly.stg.toml`, `wrangler.json`, `prod.yml`, the indexnow literal; any copy or brand swap; the brand-phrase guard rule (`seazn club`, spec §9.2 rule 3, which belongs to B1/Window 2); any external service.

---

## Measured premises (re-pinned at `origin/main` 1f9010ea40, 2026-12-16): false or drifted spec claims are findings, not blockers

| # | Spec says | Tree says | Consequence in this plan |
|---|---|---|---|
| 1 | §4: "The e2e and smoke prod servers must set the variable (to be checked against the `seazn-env` recipe)" | Every CI, e2e and bench server (`ci.yml` x4, `e2e.yml` x3, `bench.yml`) and every `seazn-env` server runs `NODE_ENV=production` with `ENV_NAME` `ci` or `local`, and **sets neither variable** (no hit for either name in `.github/`); each runs `register()` (`ci-server-instrumentation-wiring.test.ts`). A strict "refuse when unset under production" reds ~11 server steps; `seazn-env.sh` is machine-local and untracked. | Ruling R1 |
| 2 | §2: 679 files / 339 history / 340 live | With the guard's own pattern (escaped dot included): **683** files, 340 history, **343 live**. After the allow-list below, **310 files / 846 lines** are left to clean in P1 (src/server 83, src/lib 81, src/app 55, src/components 34, dictionaries 12, e2e ~22, scripts 9, src/__tests__ 8, cron-worker 5, probes 5). | Sets the task sizing; guard counts in T14 |
| 3 | §2/§4: `openapi.ts:1222` is a literal URL builder; `openapi:gen` runs in the P4 commit | CI's drift gate (`ci.yml:273`) runs `npm run openapi:gen` with the origin env UNSET: a `siteOrigin()`-derived `servers[0].url` would write `http://localhost:3000` into the committed specs. | Ruling R6 (the generator pins the published origin) |
| 4 | §2: `base.html:102` "footer link literal" | `base.html` is rendered (`compose.ts:161` `fill(tpl("base.html"))`), and `quick-match-email.test.ts:282` reads it. | `{{START_URL}}` placeholder (T5) |
| 5 | §4: "`sponsorLinkHost()` ... loses its production fallback under the same rule" | It is inlined into the client bundle, which cannot see `OAUTH_BASE_URL` or `ENV_NAME`; a throw there is a white screen. | Ruling R4 |
| 6 | §4: "`baseUrl(req)` keeps its header-derived fallback" (one line) | `e2e/walkthrough/scheduling-officials-handoff.spec.ts:567-590` asserts the claim link's origin equals the browser's origin, relying on exactly that fallback. Two of the nine sites (`lib/oauth.ts`, `lib/base-url.ts`) must NOT collapse onto `siteOrigin()`. | Ruling R5, `configuredSiteOrigin()` |
| 7 | §4 guard allow-list (docs, 6 migrations, contracts, fixtures, config files, markers) | Also needed, by name: `patches/postgres@3.4.9.patch` (prose "seazn.club patch"; editing a pnpm patch changes its lockfile hash), `lib/__tests__/fixtures/blog-post-real.html` (captured HTML), `openapi/*.json` x2, `.env.example` x2, `scripts/openapi-gen.ts` (new pin), the 6 help files that name the host (they change in the P4 docs-follow-product PR, spec §2 row "content"), the pin test itself. | Ruling R9 |
| 8 | §2: "unit CI sets neither variable" | True, and it matters: with the production literal gone, every unit test that expects `https://seazn.club` from an env-less `siteOrigin()` would red at once (the spec's 202 test files). | Ruling R2 (vitest runs under fly.toml's origin) |
| 9 | §11 P1 W1 lists `legacy-host.mjs` + `redirects()` and `assetlinks.ts` | Redirect excluded by the dispatch; `assetlinks.ts` stays (it holds the literals `seazn.club` / `stg.seazn.club` the guard would flag, and spec §8 puts it in W1). | T4; guard pre-names the two redirect paths |
| 10 | §2 `$id`: 14 lines in 11 files | **Confirmed** (2 generators, 1 e2e helper, 8 tests). Escaped-dot files: **7**, confirmed. `localhost:3000` in unit tests: 39 files, confirmed. The five fallback lines (`email.ts:370`, `:1597`, `billing-groups.ts:2595`, `registrations/lookups.ts:137`, `sponsors.ts:1452`), `capture-phone.ts:111`, `sponsor-clicks.ts:32,38`, `site-origin.ts:10`: all confirmed. | none |

## Rulings made in this plan (the spec is silent or contradicted; the owner may overrule; cost-if-wrong in the last column)

| # | Ruling | Cost if wrong |
|---|---|---|
| R1 | The production refusal exempts `ENV_NAME` `local` and `ci` (the same pair as `FAKE_DRIVER_ENV_NAMES`, `server/relay/config.ts`) and the `next build` phase (`NEXT_PHASE === "phase-production-build"`, precedent `app/help/formats/page.tsx:31`) and the browser (`typeof window !== "undefined"`). They fall back to `http://localhost:3000`. A server with `ENV_NAME` `stg`, `prod`, any other name or none, and neither variable, REFUSES at boot. | A harness could serve `localhost:3000` links (visible, harmless). The alternative, editing ~11 live CI server steps, widens the blast radius into `e2e.yml`/`ci.yml` for no gain |
| R2 | `vitest.config.ts` sets `test.env.NEXT_PUBLIC_BASE_URL` from `OAUTH_BASE_URL` in `fly.toml` (read at config load) and drops both names from the `.env.local`-loaded keys. Unit tests thus run under production's own origin; the flip is a `fly.toml` edit only. A test that wants "unset" stubs both names to `""`. | A broken `fly.toml` parse throws at config load (loud). Consequence to plan for: the pin makes a builder that still holds the old literal PASS, so every builder owes an ALT-origin case (T5 to T8) and the guard backs them |
| R3 | Two derived names beyond the spec's list: `SITE_HOSTNAME` (host without port: cookie domain, ICS `UID`/`PRODID`, mail domain) and `plusEmail` token name `{plusEmail}`. `EMAIL_DOMAIN` = hostname with one leading `stg.` removed; in dev and the harness that is `localhost` (never mailed: no Resend key). | none |
| R4 | `sponsorLinkHost()` reads the literal `process.env.NEXT_PUBLIC_BASE_URL`; unset, empty or unparseable returns the host of `LOCAL_ORIGIN` (`localhost:3000`), never throws. `SPONSOR_LINK_FALLBACK_HOST` is deleted. T13 pins both fly files carrying `NEXT_PUBLIC_BASE_URL` equal to `OAUTH_BASE_URL`, so a deployment cannot reach the fallback unseen. | A prod build missing the build arg would print `localhost:3000/s/<code>` on the overlay (visible, caught by T13) |
| R5 | `lib/oauth.ts baseUrl(req)` and `lib/base-url.ts baseUrlFromHeaders()` keep their header-derived fallback by reading `configuredSiteOrigin(): string \| null`; they are the only two sites that differ from `siteOrigin()` when unset. | Claim links would point at `localhost:3000` in the e2e harness |
| R6 | `buildOpenApiDocument({ published?, origin? })`: `origin` defaults to `siteOrigin()` (the served route); `scripts/openapi-gen.ts` passes the PUBLISHED production origin as a literal it owns (allow-listed until P4, like `PRODUCTION_ORIGIN` in `indexnow-submit.ts`). Title = `${host} platform API`. | Committed specs would drift in CI (caught by the existing drift gate) |
| R7 | The exported names `appOrigin()`, `fallbackOrigin()`, `captureOrigin()` stay as one-line delegates to `siteOrigin()` (no import churn across ~15 call sites); `captureOrigin(deps)` loses its unused `deps` parameter and its 4 callers follow. Private helpers `billingSettingsLink` and `sponsorEmailOrigin` become exported so the per-site test can drive them. | none |
| R8 | Server code reads `siteConfig()` at use time (testable with `vi.stubEnv`); client components and module-level constants read the constants `SITE_HOST` etc. (client-inlined, fixed at import). | A constant imported before a test stubs env keeps the old value; tests that need ALT use `vi.resetModules()` + dynamic import |
| R9 | Allow-list additions by NAME beyond spec §4 (premise 7), each with a reason and, where it carries the old origin, the flip commit that deletes it. The guard also FAILS when an allow-listed path no longer holds a hit, so a flipped file cannot stay exempt. | none |
| R10 | Markers use the form `legacy-domain-ok: <reason of 3+ characters>` on the hit line or the line directly above; the pinned marker count is typed at T14 from what T9 to T12 left. | none |

## Global Constraints (spec values, verbatim where numeric)

- **INERT:** "the resolved origin, mail and brand values are unchanged: nothing flips" (§11 P1 exit). `fly.toml`, `fly.stg.toml`, `wrangler.json`, `prod.yml` `INDEXNOW_ORIGIN` (`:256`), the indexnow literal, `openapi/*.json` and the brand value change ONLY in their per-environment flip commit (stg P2a, prod P4, brand B2). No prod `v*` tag between the P1 merge and P4 outside the tag-cut checklist.
- No default origin in production (ruling l); `sponsorLinkHost()` stays a read of the literal name `NEXT_PUBLIC_BASE_URL`.
- `BRAND_NAME` = `"Seazn Club"` until Window 2. Mail constants: `SUPPORT_EMAIL`, `PRIVACY_EMAIL`, `LEGAL_EMAIL`, `PLUS_EMAIL`, `EMAIL_DOMAIN` (apex without `stg.`). Dictionaries take `{host}`, `{supportEmail}` tokens (plus `{plusEmail}`, R3) through the existing `t()`; NO dictionary wording changes (a token replaces only the substring `seazn.club` / the address).
- `$id` literal `https://seazn.club/contracts/` (14 lines, 11 files): opaque, shared with the capture and compositor repos, NEVER codemodded, allow-listed by the anchored pattern, count pinned.
- Guard (`apps/web/src/__tests__/legacy-domain-guard.test.ts`): `git ls-files`, text only, pattern + escaped `seazn\.club`; reports `scanned`, `allowlistedByPath`, `allowlistedByMarker`; fails on a hit outside the allow-list, on `scanned` below a recorded minimum, on a missing NAMED canary (`proxy.ts`, `fly.toml`, `dictionaries/en/emails.json`, privacy, terms, cookie-policy, dpa, sub-processors), on a marker count that differs from the pinned number; matcher self-test with positive pair (`https://seazn.club/x`, `a@seazn.club`, `stg.seazn.club`, `seazn.club/s/`, `seazn\.club`) and negative pair (`seazn-club/seazn.club.engine`, `seazn.club.capture`, `onryde/seazn.club.workflow`); a second rule: no literal `seaznsports.com` in non-test `apps/web/src` outside `site-config.ts` / `legacy-host.mjs`. It lands LAST.
- `fly.toml` origin and build args are PINNED to the OLD value by a test until their flip commit; the flip commit changes pin and allow-list entry together.
- Test scope (ruling m, owner 2026-11-30 and 2026-12-14): happy-path tests for new work, the guard with canaries; no mutation sweeps, no lookalike-host sweeps, NO guard test for removed code (replace a changed test, never add an "is gone" test). Anti-vacuity: every sweep reports how many items it checked; zero is a failure; floors are typed constants measured once, never derived from the code under test.
- Scoped runs only (owner 2026-09-28, 2026-12-02): vitest on the named paths, the named e2e specs, `SMOKE_ONLY=<suite>` where selectable; NEVER the full suite, full gate, full e2e or full `tsc` locally (tsc scoped: a temp tsconfig listing the changed files plus their direct importers). Builds only through `seazn-env` (`seazn-env up --server`, `seazn-env rebuild --label X`), never a bare `next build`. Follow the `seazn-local-env` skill for the worktree.
- Server tasks (T3, T5 to T8): read `apps/web/src/server/MODULARIZATION.md` first; edits in place, no splits, no behaviour change riding along. Before calling a task done: `git grep -a -n <changed path stem> -- tools` (the matrix regex guards pin apps/web source shapes) and `git grep -a -n "cron-worker/" -- <changed apps/web files>` (the Docker typecheck excludes `apps/cron-worker` and `tools/`).
- Every user-visible string change is in all 4 locale dictionaries (T8 does 16 keys x 4); `content/help/**` changes belong to P4's docs-follow-product PR: each P1 PR body says "help, blog, marketing unaffected: inert, prod values unchanged".
- Dispatch card for every task below: exact paths (the Files block), acceptance criteria (the steps), do-not-touch (the block), verify command, output cap "final message under 15 lines: counts, paths, deviations, blockers; no file contents or diffs".

## Review Focus (inputs and failure modes no spec test names; most likely first; each has its pinning test in the task named)

1. **A malformed origin variable** (`OAUTH_BASE_URL=seazn.club` with no scheme, a path, a trailing slash, upper case) must refuse at boot naming the variable, not crash every importer of `site-config` later: T1 `parseSiteOrigin` rejects, T2 `deriveSiteConfig` throws the same named error.
2. **A builder that still holds the old literal passes under the pinned origin** (R2): every builder in T5 to T8 gets one case under `ALT_ORIGIN` (`https://alt.example.test`) asserting the ALT host appears and the pinned host does not.
3. **Harness servers must still boot and named deployments must still refuse**: T1 `site-origin-boot.test.ts` drives the real `register()` for `ENV_NAME` `ci`, `local` (resolves), `stg`, `prod`, unset (rejects), and calls it twice (second call same result).
4. **`stg.` mail domain**: stg's `support@` stays on the apex while its host keeps `stg.`; dev prints `@localhost`: T2.
5. **Client and server disagree when `OAUTH_BASE_URL` differs from `NEXT_PUBLIC_BASE_URL`** (hydration text mismatch of `SITE_HOST`): T13 pins equality in both fly files as a lasting invariant (survives the flip).
6. A `{host}` left un-interpolated because a reader forgot the vars (`interpolate` leaves `{k}` in place): T8 asserts no `{` remains in any of the 64 rendered values.
7. In the harness the host text becomes `localhost:3000` (4 characters longer than `seazn.club`): the `e2e/mobile` width matrix must be green on the orchestrator's ONE full CI e2e (T8, T12 name the specs to run locally).

State transitions and empty cases (TEST-STRATEGY rule 1): second call (siteOrigin after env change: no caching; register twice), empty input (`""` env is unset), withdrawal or void and another sport: not applicable, no entity or sport logic is touched (reason recorded here once).

---

## PR plan (5 PRs, strictly in this order, one at a time; each cut from fresh `main`, reviewed and merged within a day)

| PR | Tasks | Files (about) | Why this boundary |
|---|---|---|---|
| **A** origin core | T1 T2 T3 T4 | ~30 | Everything else imports it; the vitest pin lands here so later PRs stay green |
| **B** builders and text | T5 T6 T7 | ~85 | Non-dictionary source; each task is one reviewable family |
| **C** dictionaries | T8 | ~35 | 12 dictionary files in 4 locales: collides with in-flight i18n edits, so it is its own PR |
| **D** test codemod | T9 T10 T11 T12 | ~260 | Mechanical; three commits per area so a revert is surgical |
| **E** pin and guard | T13 T14 | 4 | Lands last by spec; it is the proof the earlier PRs were complete |

Pre-flight for EVERY PR: `git status --short` in the main checkout lists the owner's in-flight help, blog, marketing and i18n edits (40+ files at session start; not re-measured). Intersect them with the PR's file list (`git diff --name-only origin/main`); the owner lands or parks those first (spec §11 "Landing order"). PR C and PR D are the ones that collide (dictionaries, `src/__tests__/proxy-i18n.test.ts`, content). Rebase in-flight branches AFTER a codemod PR lands.

**Test types by PR (RULES.md: all four where they apply to an inert refactor).** Unit: each task's named file. Driven through the real consumer: T1 (`register()`), T3 (real exported builders, `trialEndingEmail`, `baseUrl(Request)`), T4 (`GET` of the assetlinks route), T5 to T7 (real route handlers and renderers under ALT), T8 (`t()` over the real dictionaries), T14 (real `git grep`). E2E, re-run LOCALLY for the changed specs only against a `seazn-env` server (never `-g` slices of a serial file; whole spec files): T3 `e2e/walkthrough/scheduling-officials-handoff.spec.ts`, `e2e/sitemap.spec.ts`; T4 none (route covered by T4 unit; `e2e/mobile/open-in-app*` if present is the orchestrator's); T5 `e2e/blog.spec.ts`, `e2e/calendar-ics.spec.ts`, `e2e/poster-pdf-draw.spec.ts`, `e2e/revshare-attribution.spec.ts`, `e2e/games.spec.ts`, `e2e/public-dashboards.spec.ts`; T6 `e2e/developer-reference.spec.ts`, `e2e/registration-public-api.spec.ts`; T7 `e2e/mobile/public-pages.spec.ts`, `e2e/journey-community.spec.ts`; T8 `e2e/competition.spec.ts`, `e2e/walkthrough/new-competition-form.spec.ts`, `e2e/mobile/public-pages.spec.ts`; T12 every spec it edits. Smoke (`SMOKE_ONLY=contact` is selectable; `schedRegV3`, `v3ContentApi` are not and run in the PR's CI smoke): T7 `contact`, T12 the four edited suites. **ONE full CI e2e** (`e2e.yml` dispatched by the orchestrator, never by an agent) after PR D, or before the last of the five merges, is the arbiter for the width matrix (Review Focus 7).

## File structure (new files; everything else is a modification named in its task)

| File | Responsibility |
|---|---|
| `apps/web/src/lib/site-origin.ts` (rewritten) | The ONLY reader of the origin env pair; `siteOrigin()`, `configuredSiteOrigin()`, `assertSiteOriginConfigured()`, `parseSiteOrigin()`, `LOCAL_ORIGIN`. No imports |
| `apps/web/src/lib/site-config.ts` | `deriveSiteConfig`, `siteConfig()`, constants `SITE_HOST`, `SITE_HOSTNAME`, `EMAIL_DOMAIN`, `SUPPORT_EMAIL`, `PRIVACY_EMAIL`, `LEGAL_EMAIL`, `PLUS_EMAIL`, `BRAND_NAME`. Imports `./site-origin.ts` only |
| `apps/web/src/lib/__tests__/_site-fixtures.ts` | Test support (not a test): `ALT_*`, `PINNED_*`, `stubOrigin`, `stgOrigin`, `wwwOrigin`, `escapeRe` |
| `apps/web/src/lib/__tests__/site-origin.test.ts`, `site-config.test.ts`, `origin-readers.test.ts`, `origin-single-reader.test.ts` | T1 to T3 |
| `apps/web/src/__tests__/site-origin-boot.test.ts` | T1: `register()` driven |
| `apps/web/src/__tests__/origin-pin.test.ts` | T13: config pins |
| `apps/web/src/__tests__/legacy-domain-guard.test.ts` + `_legacy-domain-rules.ts` | T14: the guard and its pure matcher and allow-list |
| `apps/web/src/lib/__tests__/dictionary-host-tokens.test.ts` | T8 |
| `scripts/__tests__/_fly-origins.ts` | T12: reads the origin out of both fly files for script tests |

## Shared recipes

```bash
# the one pattern (spec section 2 plus the escaped-dot form); also the "done" check of every codemod task
LEGACY_PCRE='(?<!seazn-club/)(?<!onryde/)(?<!someone-else/)seazn\\?\.club(?!\.engine|\.placement|\.compositor|\.capture|\.workflow|-etalage)'
# done-check for a task's file list (expect 0; contract lines and named allow-list entries are excluded by hand in the task)
git grep -a -I -n -i -P "$LEGACY_PCRE" -- <files> | grep -a -v 'seazn\.club/contracts/' | wc -l
# scoped vitest, JSON reporter to a FILE, confirm .testResults[].name lies under THIS worktree (shell cwd can reset to main)
cd /Users/ashokhein/github/seazn.club-domain-p1/apps/web && DATABASE_URL= npx vitest run --reporter=json --outputFile=/tmp/p1-<tag>.json <explicit paths>; echo EXIT=$?
jq '{files:(.testResults|length),total:.numTotalTests,passed:.numPassedTests,failed:.numFailedTests,skipped:.numPendingTests}' /tmp/p1-<tag>.json
```
Never pass an empty path list (zsh turns it into the FULL suite) and never `--` before paths. DB-backed suites skip without a `seazn-env` database: read the skipped count; their CI shard is the arbiter.

---

## PR A: the origin core

### Task 1: `site-origin.ts`, the boot refusal, `_site-fixtures.ts`

**Files:**
- Modify (rewrite): `apps/web/src/lib/site-origin.ts`
- Modify: `apps/web/instrumentation.ts` (one call, inside `NEXT_RUNTIME === "nodejs"`, right after `await import("./sentry.server.config")` so the refusal is reported, before `relayDriverMode()`; copy the comment style of the relay refusal: Next caches a failed `register()` and answers 500 to every request, `/api/health` included, until the variable is set and the server restarts)
- Create: `apps/web/src/lib/__tests__/_site-fixtures.ts` (ALT parts only; PINNED parts arrive in T3)
- Rewrite: `apps/web/src/lib/__tests__/site-origin.test.ts` (3 existing tests; the third, "defaults to the production domain when nothing is set", is REPLACED by the localhost test below)
- Create: `apps/web/src/__tests__/site-origin-boot.test.ts` (mock `@sentry/nextjs`, `./sentry.server.config` and the rest of `register()` exactly as `server/email-outbox/__tests__/readiness.test.ts` lines 1 to 60 do)

**Interfaces:**
- Produces (`site-origin.ts`, no imports, literal env member reads so Next can inline `process.env.NEXT_PUBLIC_BASE_URL`):
  ```ts
  export const LOCAL_ORIGIN = "http://localhost:3000";
  export const HARNESS_ENV_NAMES: readonly string[]; // ["local", "ci"]
  export class SiteOriginNotConfiguredError extends Error {}
  export function parseSiteOrigin(origin: string): URL;   // throws SiteOriginNotConfiguredError unless absolute http(s)
  export function configuredSiteOrigin(): string | null;  // OAUTH_BASE_URL || NEXT_PUBLIC_BASE_URL, /+$ stripped; null when both empty
  export function siteOrigin(): string;                   // configured ?? (mustBeConfigured() ? throw : LOCAL_ORIGIN); never caches
  export function assertSiteOriginConfigured(): void;     // siteOrigin() then parseSiteOrigin(); the boot call
  ```
  `mustBeConfigured()` (private) is true iff `typeof window === "undefined"` and `NODE_ENV === "production"` and `NEXT_PHASE !== "phase-production-build"` and trimmed `ENV_NAME` is not in `HARNESS_ENV_NAMES`. The error message names both variables and the `ENV_NAME` seen.
- Produces (`_site-fixtures.ts`): `ALT_ORIGIN = "https://alt.example.test"`, `ALT_HOST`, `ALT_HOSTNAME` (same value), `stubOrigin(origin: string): void` (`vi.stubEnv` for BOTH names; callers `vi.unstubAllEnvs()` in `afterEach`), `stgOrigin(origin): string` (`https://stg.` + host), `wwwOrigin(origin)`, `escapeRe(s): string`.

- [ ] **Step 1: Write the failing tests.** `site-origin.test.ts` (names exact): "OAUTH_BASE_URL wins and a trailing slash is stripped" (ALT, and `stgOrigin(ALT)` in the other variable); "falls back to NEXT_PUBLIC_BASE_URL"; "outside production, with both names empty, answers LOCAL_ORIGIN" (expected `"http://localhost:3000"` typed from spec §4); "an empty string is unset (second call after env change returns the new value: nothing is cached)"; "production, both empty: ENV_NAME stg, prod, 'staging', and unset each throw SiteOriginNotConfiguredError naming OAUTH_BASE_URL, NEXT_PUBLIC_BASE_URL and the ENV_NAME seen" (4 rows, `checked === 4`); "production, both empty: ENV_NAME ci and local answer LOCAL_ORIGIN" (rows from `HARNESS_ENV_NAMES`, `checked === HARNESS_ENV_NAMES.length`, which is asserted `> 0`); "production build phase does not throw" (`NEXT_PHASE=phase-production-build`); "a browser (`vi.stubGlobal('window', {})`) does not throw"; "HARNESS_ENV_NAMES equals FAKE_DRIVER_ENV_NAMES" (import from `@/server/relay/config`); "the build-phase literal equals next/constants PHASE_PRODUCTION_BUILD"; "parseSiteOrigin rejects `seazn.club` (no scheme), `ftp://x`, `` (empty), and accepts `https://a.b/` and `http://localhost:3000`" (malformed rows `checked === 3`); "configuredSiteOrigin is null when both are empty". `site-origin-boot.test.ts`: "register() on nodejs, NODE_ENV production, ENV_NAME stg, both names empty: rejects with SiteOriginNotConfiguredError and Sentry was initialised first"; "same with ENV_NAME ci: resolves"; "with ENV_NAME prod and OAUTH_BASE_URL set: resolves"; "a second register() returns the same outcome"; "NEXT_RUNTIME edge: never asserts" (all with `vi.stubEnv`, `NODE_ENV=production` as in `readiness.test.ts`).
- [ ] **Step 2: Run to verify RED.** `cd .../apps/web && DATABASE_URL= npx vitest run --reporter=json --outputFile=/tmp/p1-t1.json src/lib/__tests__/site-origin.test.ts src/__tests__/site-origin-boot.test.ts`. Expected: failures name the missing exports and the old production fallback, not collection errors (read `numTotalTests > 0`).
- [ ] **Step 3: Implement `site-origin.ts` as specified, and the one `assertSiteOriginConfigured()` call in `instrumentation.ts`.** Keep `siteOrigin()` free of URL parsing (it stays cheap); parsing lives in `parseSiteOrigin`.
- [ ] **Step 4: Run GREEN**, plus the neighbours that boot `register()`: `src/server/email-outbox/__tests__/readiness.test.ts`, `src/lib/__tests__/ci-server-instrumentation-wiring.test.ts`, `src/server/__tests__/console-db-echo-scrub-wiring.test.ts` (they run under `NODE_ENV=production` with neither name set and no `ENV_NAME`: if any now rejects, add `vi.stubEnv("NEXT_PUBLIC_BASE_URL", ALT_ORIGIN)` to that test rather than weakening T1).
- [ ] **Step 5: Commit** `feat(origin): one siteOrigin reader, no production default, boot refusal (inert)`.

**Do NOT touch:** any call site (T3), `.github/**`, `fly*.toml`, `vitest.config.ts` (T3). **Verify:** the three commands above, counts pasted.

### Task 2: `site-config.ts` (constants, brand, mail)

**Files:** Create `apps/web/src/lib/site-config.ts`, `apps/web/src/lib/__tests__/site-config.test.ts`.

**Interfaces:**
- Consumes: `siteOrigin`, `parseSiteOrigin` from `./site-origin.ts`.
- Produces:
  ```ts
  export interface SiteConfig { origin: string; host: string; hostname: string; emailDomain: string;
    supportEmail: string; privacyEmail: string; legalEmail: string; plusEmail: string }
  export function deriveSiteConfig(origin: string): SiteConfig;  // pure; throws SiteOriginNotConfiguredError on a bad origin
  export function siteConfig(): SiteConfig;                       // deriveSiteConfig(siteOrigin()) at call time (server code, R8)
  export const BRAND_NAME = "Seazn Club";                         // until Window 2 (B2 flips it)
  export const SITE_HOST: string; SITE_HOSTNAME: string; EMAIL_DOMAIN: string;
  export const SUPPORT_EMAIL: string; PRIVACY_EMAIL: string; LEGAL_EMAIL: string; PLUS_EMAIL: string; // module-load values (client-safe)
  ```
  Rules: `host` = `URL.host` (keeps a port); `hostname` = `URL.hostname`; `emailDomain` = `hostname` with ONE leading `stg.` removed; addresses `support@`, `privacy@`, `legal@`, `plus@` + `emailDomain`.

- [ ] **Step 1: Failing tests.** "derives host, hostname and mail from an origin" (`ALT_ORIGIN`: host `alt.example.test`, `support@alt.example.test`, `plus@`, `privacy@`, `legal@`; expected built from `ALT_HOSTNAME`, not from the module); "a staging origin keeps `stg.` in the host and drops it from the mail domain" (`stgOrigin(ALT_ORIGIN)`); "a port stays in host and leaves hostname and mail" (`http://localhost:3000`: `localhost:3000`, `localhost`, `support@localhost`); "a malformed origin (`seazn.club`, `not a url`) throws SiteOriginNotConfiguredError"; "BRAND_NAME equals the English `app.name` in `dictionaries/en/common.json`" (read the JSON; one authority, moves with B2); "the module constants equal `deriveSiteConfig(siteOrigin())`" (anti-vacuity: 8 constants compared, `checked === 8`); "site-config.ts imports nothing but ./site-origin.ts" (read the source; keeps it client-safe and strip-types safe).
- [ ] **Step 2: Run RED.** **Step 3: Implement.** **Step 4: Run GREEN** (`site-config.test.ts`, `src/__tests__/client-graph-server-only.test.ts`). **Step 5: Commit** `feat(origin): site-config constants and BRAND_NAME holding today's values (inert)`.

**Do NOT touch:** dictionaries, any consumer (T5 to T8), brand strings elsewhere (B1). **Verify:** vitest JSON on those two files.

### Task 3: collapse the nine readers and the five fallbacks; pin vitest's origin

**Files (modify):** `apps/web/src/lib/base-url.ts`, `apps/web/src/lib/oauth.ts` (`baseUrl`, line 37), `apps/web/src/lib/email.ts` (`appOrigin` 368; `trialEndingEmail` 1595), `apps/web/src/server/usecases/billing-groups.ts` (`billingSettingsLink` 2591, exported), `apps/web/src/server/usecases/registrations/lookups.ts` (`fallbackOrigin` 133), `apps/web/src/server/usecases/sponsors.ts` (`sponsorEmailOrigin` 1449, exported), `apps/web/src/server/usecases/capture-phone.ts` (`captureOrigin` 110, parameter dropped) and its callers `capture-phone.ts` x2 (203, 1140), `capture-court.ts` x2 (140, 358), `apps/web/src/lib/sponsor-clicks.ts` (`sponsorLinkHost` 37; delete `SPONSOR_LINK_FALLBACK_HOST`, update its one test line `sponsor-clicks.test.ts:215`), `apps/web/vitest.config.ts`, `apps/web/src/lib/__tests__/_site-fixtures.ts` (add PINNED parts).
**Create:** `apps/web/src/lib/__tests__/origin-readers.test.ts`, `apps/web/src/lib/__tests__/origin-single-reader.test.ts`.
Read `server/MODULARIZATION.md` first (`billing-groups.ts` is over 1500 lines).

**Interfaces:**
- Consumes: T1 `siteOrigin()`, `configuredSiteOrigin()`, `LOCAL_ORIGIN`.
- Produces: unchanged exported names (R7): `appOrigin(): string`, `fallbackOrigin(): string`, `captureOrigin(): string` (no parameter), `billingSettingsLink(slug: string): string`, `sponsorEmailOrigin(): string`, `sponsorLinkHost(): string`; `baseUrl(req: Request)` and `baseUrlFromHeaders()` keep their signatures and header fallback (R5: `configuredSiteOrigin() ?? <existing header derivation>`).
- Produces (`_site-fixtures.ts`): `PINNED_ORIGIN` (= `process.env.NEXT_PUBLIC_BASE_URL`, throws a named error when unset: the config pin is missing), `PINNED_HOST`, `PINNED_HOSTNAME`, `PINNED_EMAIL_DOMAIN` (hostname minus a leading `stg.`; typed here from spec §4, independent of `site-config.ts`), `STG_ORIGIN`, `WWW_ORIGIN`, `GAMES_HOST` (`games.` + hostname).
- `vitest.config.ts`: add `"OAUTH_BASE_URL"` and `"NEXT_PUBLIC_BASE_URL"` to the `.env.local`-loaded keys that are dropped; add to `test.env` the key `NEXT_PUBLIC_BASE_URL`, valued from the first `OAUTH_BASE_URL = "..."` line of `../../fly.toml` (regex as in `scripts/__tests__/indexnow-submit.test.ts:24`; throw a clear error if absent). Comment why (R2).

- [ ] **Step 1: Failing tests.** `origin-readers.test.ts` drives each REAL function over the four states (both `""`; OAUTH only = ALT; NEXT_PUBLIC only = ALT; both set to ALT and `stgOrigin(ALT)` so OAUTH wins) and counts: "appOrigin, fallbackOrigin, captureOrigin, billingSettingsLink, sponsorEmailOrigin, and the origin inside `trialEndingEmail` (assert the link `${origin}/o/x/settings/billing` appears in the returned html, driving the real builder) all equal `siteOrigin()`-shaped output in the four states: unset gives `http://localhost:3000` (typed from spec), set gives the variable's value" (`checked === 6 sites x 4 states = 24`); "baseUrl(Request) and baseUrlFromHeaders (mock `next/headers`) with both empty give the header-derived origin (`https://h.example.test` from `x-forwarded-host`), with a variable set give that variable" (2 sites x 2 states); "sponsorLinkHost: both empty gives `localhost:3000`; only NEXT_PUBLIC gives its host; only OAUTH still gives `localhost:3000` (it reads the literal client-inlined name); an unparseable NEXT_PUBLIC gives `localhost:3000`" (4 rows). `origin-single-reader.test.ts`: "no non-test file under apps/web/src reads `process.env.OAUTH_BASE_URL` or `process.env.NEXT_PUBLIC_BASE_URL` except site-origin.ts (both) and sponsor-clicks.ts (NEXT_PUBLIC only)" via `git ls-files` + source read; anti-vacuity: `scanned > 1000` (typed floor; measure once and record), both named files are found and DO read (positive pair), `violations === []`.
- [ ] **Step 2: Run RED** on the two new files. The reds are: `billingSettingsLink` and `sponsorEmailOrigin` not exported, `captureOrigin()` still takes `deps`, the unset state answering with each site's own fallback instead of the `siteOrigin()` result, and the scan listing the nine duplicate readers (read `numFailedTests > 0` and that the names match these reasons; a red from a collection error is a failed step).
- [ ] **Step 3: Implement** the nine collapses exactly as the Interfaces block states (delegates for exported names; inline `${siteOrigin()}/o/${slug}/settings/billing` in `billingSettingsLink`; header fallback via `configuredSiteOrigin()` in the two OAuth/RSC twins). Then the `vitest.config.ts` pin and the PINNED fixtures.
- [ ] **Step 4: Fix the ripple, scoped.** Run `git grep -a -l "localhost:3000" -- 'apps/web/src/**/__tests__/**' 'apps/web/src/**/*.test.*'` (39 files, record the count) and the tests importing the changed modules; run them with the JSON recipe. A test that asserts a link built from the five fallbacks now sees `PINNED_ORIGIN`: change its expectation to `PINNED_ORIGIN` (never to a retyped literal). A test that uses `http://localhost:3000` only as a request URL fixture stays.
- [ ] **Step 5: Run GREEN** on: both new files, `sponsor-clicks.test.ts`, `capture-*` tests that name `captureOrigin`, and the localhost set. Paste `files/total/passed/failed/skipped`.
- [ ] **Step 6: E2E (local, changed behaviour only):** `e2e/walkthrough/scheduling-officials-handoff.spec.ts` (claim link origin equals the browser origin: proves R5) and `e2e/sitemap.spec.ts` against a `seazn-env` server.
- [ ] **Step 7: Commit** `refactor(origin): the nine duplicate origin readers call siteOrigin; vitest runs under fly.toml's origin (inert)`.

**Do NOT touch:** `site-origin.ts` semantics (T1), literals in other files (T5 to T7), `.github/**`. **Verify:** the six commands in Steps 5 and 6.

### Task 4: `assetlinks.ts` takes the production host from `siteOrigin()`

**Files:** Modify `apps/web/src/lib/assetlinks.ts` (lines 41, 47, 49), `apps/web/src/lib/__tests__/assetlinks.test.ts` (20 hit lines). Read `apps/web/src/app/.well-known/assetlinks.json/route.ts` (takes no request; do not change it).

**Interfaces:**
- Consumes: `siteOrigin()`; `parseSiteOrigin`.
- Produces: `assetLinksFor(origin: string, playSha256s = PLAY_SIGNING_SHA256S): AssetLink[]` and `appPackageFor(origin: string): AppPackage` keep their signatures. Rule: let `own` = hostname of `siteOrigin()`; the PRODUCTION host is `own` without one leading `stg.`; the STAGING host is `stg.` + that. `origin`'s hostname equal to the production host gives the Play list, equal to the staging host gives the dev package with the debug key, anything else `[]`. A loopback `own` (`localhost`, `127.0.0.1`, `[::1]`) yields `[]` for everything (today's behaviour for localhost). Package names and the three fingerprints stay typed from spec 2026-11-25 §5.2 (unchanged, already in the file).

- [ ] **Step 1: Failing tests** (replace the literal hosts by fixtures; fingerprints and packages stay as typed): under `stubOrigin(ALT_ORIGIN)`: "the production host lists exactly com.seazn.capture with the 3 Play fingerprints" (`assetLinksFor(ALT_ORIGIN)` equals PRODUCTION_LINKS; checked fingerprints `=== 3`); "the staging host lists the dev package with the debug key" (`stgOrigin(ALT_ORIGIN)`); "a lookalike (`${ALT_ORIGIN}.evil.test`) and an unrelated host answer []"; "the route's `GET` returns `assetLinksFor(siteOrigin())` under ALT" (drive the real `GET`); "under a staging siteOrigin the dev package is served and the debug key never appears for the production host"; "a loopback siteOrigin answers [] for every host"; the existing "production never lists the debug key or the dev package" and "every fingerprint is 32 bytes" cases kept. Hosts for `appPackageFor` likewise.
- [ ] **Step 2: RED. Step 3: implement. Step 4: GREEN** (`assetlinks.test.ts`, `lib/__tests__/app-fallback-page.test.ts`, `lib/__tests__/open-in-app.test.ts`, which import it). **Step 5: Commit** `refactor(assetlinks): host from siteOrigin, no hostname switch on the old name (inert)`.

**Do NOT touch:** the exemption of `/.well-known/assetlinks.json` from any redirect (P1-R). **Verify:** vitest JSON on those four files.

**PR A done when:** the T1 to T4 scoped runs are green with pasted counts, `git grep -a -n "https://seazn.club" -- apps/web/src/lib/site-origin.ts apps/web/src/lib/assetlinks.ts` is empty, the two e2e specs pass locally, PR body line "help, blog, marketing unaffected: inert".

---

## PR B: builders, identifiers, host and mail text

All three tasks share the rule: a changed builder gets ONE case under `ALT_ORIGIN` (`stubOrigin(ALT_ORIGIN)`; for module-level constants `vi.resetModules()` then a dynamic import) asserting the output carries `ALT_HOST` and does not carry `PINNED_HOST` (Review Focus 2). Extend the nearest existing test; where none imports the builder create `<dir>/__tests__/origin-follows-env.test.ts(x)`. No literal `seazn.club` may remain in the touched files (done-check recipe).

### Task 5: absolute-URL builders (11 files)

**Files (modify, line from the tree):** `apps/web/src/app/(public)/live/[orgSlug]/[competitionSlug]/[divisionSlug]/calendar.ics/route.ts:105`; `.../[divisionSlug]/fixtures/[fixtureId]/page.tsx:301`; `.../[competitionSlug]/poster.pdf/route.ts:70` (and its footer text `:223`, T7 style: `siteConfig().host`); `.../[competitionSlug]/poster/page.tsx:44`; `apps/web/src/components/discovery-cards.tsx:45`; `apps/web/src/app/games/[slug]/page.tsx:34,42` (canonical on `siteOrigin()`, comment reworded); `apps/web/src/components/attribution-link.tsx:4` (module constant becomes a call at render); `apps/web/src/components/v2/embed-snippet.tsx:19-25` (iframe `src`, the `title="Live ${widget} — <host>"` text, and the `iframe[src*='<host>/embed']` selector inside the snippet script); `apps/web/src/server/tv/gallery.ts:28` (`SAMPLE_SCORING_URL` becomes a function); `apps/web/src/lib/revshare-script.ts:176` (`data-domain` = `.` + `SITE_HOSTNAME`); `apps/web/src/lib/email-templates/html/base.html:102` becomes the placeholder `{{START_URL}}` (value `${siteOrigin()}/start?utm_source=email&utm_medium=footer&utm_campaign=plg` with `&` HTML-escaped as in the original) filled by `compose.ts:161`; `html/previews/registration-standings.html:111,190` sample links move to `https://example.test/r/SZ-4F7K-2Q9D` (a design sample, not rendered); fix `server/usecases/__tests__/quick-match-email.test.ts:282` (`SHELL_URLS` reads the shell) and `lib/email-templates/__tests__/email-html-templates.test.ts:99,114`.

**Interfaces:** consumes `siteOrigin()`, `siteConfig()`, `SITE_HOSTNAME`; produces no new names (`sampleScoringUrl(): string` replaces the constant in `gallery.ts`, its importers updated).

- [ ] **Step 1: Failing tests** per file (ALT case above) plus: "the email shell footer link starts with the ALT origin and keeps `utm_source=email&amp;utm_medium=footer&amp;utm_campaign=plg`" (compose.test.ts); "the embed snippet contains `https://<ALT_HOST>/embed/divisions/<id>/<widget>` and no `seazn`-literal selector" (checked widgets: iterate the real widget list the file exports, count reported `> 0`); "the revshare script sets `data-domain` to `.${ALT_HOSTNAME}`".
- [ ] **Step 2: RED. Step 3: implement. Step 4: GREEN** on the touched tests plus `server/__tests__/seazn-mark-surfaces.test.ts`, `components/__tests__/discovery-cards.test.tsx`, `components/__tests__/attribution-link.test.tsx`, `lib/__tests__/revshare-script.test.ts`, `lib/email-templates/__tests__/compose.test.ts`, `lib/__tests__/email-builders.test.ts`, the calendar route test, `app/(public)/live/__tests__/english-sweep.test.tsx`. **Step 5: e2e (whole spec files, local):** `e2e/blog.spec.ts`, `e2e/calendar-ics.spec.ts`, `e2e/poster-pdf-draw.spec.ts`, `e2e/revshare-attribution.spec.ts`, `e2e/games.spec.ts`, `e2e/public-dashboards.spec.ts`. **Step 6: Commit** `refactor(origin): absolute URL builders read siteOrigin (inert)`.

**Do NOT touch:** dictionaries (T8), ICS identifiers (T6), the shell's `Seazn Club` brand text. **Verify:** done-check on the 11 files = 0; vitest and e2e counts pasted.

### Task 6: identifiers: openapi, ICS, blog links, the negative-test pair

**Files (modify):** `apps/web/src/server/api-v1/openapi.ts` (`buildOpenApiDocument(opts: { published?: boolean; origin?: string })`, `info.title` = `${new URL(origin).host} platform API`, `servers: [{ url: origin }]`, import `../../lib/site-origin.ts` with the explicit `.ts` suffix: the generator runs under node strip-types); `scripts/openapi-gen.ts` (passes `origin: PUBLISHED_ORIGIN`, a literal this script owns, comment: "the committed specs are the production contract; changes only in the P4 flip commit"); `apps/web/src/lib/public-site.ts:129,153` and `apps/web/src/server/usecases/registrations/csv-ics.ts:253,257` (`PRODID:-//${hostname}//…//EN`, `UID:…@${hostname}` with `siteConfig().hostname`); `apps/web/src/server/blog-links.ts:18` (the module-level regex becomes `linkPattern()` built per call: own host = `escapeRe(new URL(siteOrigin()).hostname)`, `(?:https?:\/\/(?:www\.)?<own>)?`); tests `lib/__tests__/blog-links.test.ts` (or the file that imports `blogBodyLinks`), `components/v2/__tests__/new-competition-form.test.tsx:454`.

**Interfaces:** `blogBodyLinks(markdown: string): string[]` and `liveLinkResolvers` keep their signatures; `buildOpenApiDocument` gains the optional `origin`.

- [ ] **Step 1: Failing tests.** openapi: "with `origin: ALT_ORIGIN` the title is `alt.example.test platform API` and `servers[0].url` is ALT; with no option it follows `stubOrigin`" (both documents, `published` and full). ICS: "a feed's `PRODID` and every `UID` carry the ALT hostname" (the two real builders; count of UID lines `> 0`). blog-links, **positive and negative pair (item e)**: "an absolute link on THIS site's origin to a missing `/help/x` is reported" (built from `stubOrigin(ALT_ORIGIN)`), "an absolute link on `https://other.example.test/help/x` is left alone", "a `www.` link on the own host is checked". new-competition-form: replace `not.toMatch(/may appear on seazn\.club/)` by the pair "the component source types no consent sentence (`not.toMatch(/may appear on /)`)" AND "the English `showcase.consent` value contains `may appear on {host}` and the rendered consent under ALT contains `may appear on ${ALT_HOST}`" (the positive half needs T8's `{host}` token, so T6 only relaxes the negative to `/may appear on /` and T8 adds the positive; the pair is complete when PR C lands, and the T6 commit is green on its own).
- [ ] **Step 2: RED. Step 3: implement. Step 4: GREEN** (touched tests plus `api/v1/**` route tests that import `buildOpenApiDocument`: sample 3 of the 10 listed in the tree, and the route-coverage test). **Step 5: openapi drift, byte-exact:** `cd /Users/ashokhein/github/seazn.club-domain-p1 && node --experimental-strip-types scripts/openapi-gen.ts && git status --porcelain openapi` prints nothing. **Step 6: e2e:** `e2e/developer-reference.spec.ts`, `e2e/registration-public-api.spec.ts`. **Step 7: Commit** `refactor(origin): openapi, ICS identifiers and blog link check follow siteOrigin (inert)`.

**Do NOT touch:** `openapi/*.json` (must not change), the `$id` lines (never codemodded; guard pins them), `scripts/indexnow-submit.ts` (keeps its literal until P4). **Verify:** drift check empty, counts pasted.

### Task 7: host and mail printed as text in non-dictionary source, brand+domain strings, comments

**Files (modify; constant to use in parentheses):**
- Mail (`SUPPORT_EMAIL`, `PRIVACY_EMAIL`, `LEGAL_EMAIL` via `siteConfig()` in server components): `apps/web/src/lib/contact.ts:12` (`CONTACT_EMAIL = SUPPORT_EMAIL`; keep the export, `CONTACT_INBOX` follows), `apps/web/src/components/v2/fixture-stream-panel/shared.tsx:28` (drop the local constant), the five legal pages `apps/web/src/app/legal/{cookie-policy:96,dpa:75,privacy:91,106,122,142,sub-processors:126,terms:108}/page.tsx` (`href={`mailto:${…}`}` and the visible text; `privacy/page.tsx:23` and `:70` print `SITE_HOST`; `:38` `{SITE_HOST}/s/&hellip;`); `apps/web/src/lib/email.ts:106` `from()` default = `${BRAND_NAME} <noreply@mail.${siteConfig().emailDomain}>`; `apps/web/src/lib/oauth.ts:94` `LICHESS_USER_AGENT = `${BRAND_NAME} (${siteOrigin()})``.
- Host as text (`SITE_HOST` / `siteConfig().host`): footers in `apps/web/src/server/og/card.tsx:100`, `server/og/post-card.tsx:257`, `app/og/chess.png/route.tsx:129`, `app/opengraph-image.tsx:82`, `app/games/opengraph-image.tsx:41`, `app/blog/[slug]/opengraph-image.tsx:51`, the four live `opengraph-image.tsx`/`story.png` files (the `orgName ?? "seazn.club"` fallbacks and `{ brand: "seazn.club" }` become `SITE_HOST`; the param name `brand` stays, B1 retargets it), PDFs `server/scorer-sheet-pdf.ts:197`, `server/sponsors/invoice-pdf.ts:168`, `server/doc-render.ts:680` ("Powered by <host>"), `poster.pdf` footer (done in T5), the six `app/developers/**` pages (curl examples become `${siteOrigin()}/api/v1/…` inside the template strings; layout and reference descriptions and `scalar-client.tsx` title use the host), `lib/feature-copy.ts:171,256,258` (module-level strings use the constant `SITE_HOST`), `lib/help-seo.ts:16`, `server/usecases/competitions.ts:359,741` (HTTP 422 message "Only public competitions can be showcased on <host>").
- Comment-only (reword to "the site", "the apex host", "the production host"; no markers): `proxy.ts:206,207,384`, `lib/auth.ts:447`, `server/page-auth.ts:47`, `lib/client-ip.ts:3`, `lib/competition-listing.ts:111`, `components/v2/scorepad/transport.ts:515`, `lib/robots-policy.ts:22`, `app/s/[key]/route.ts:5`, `components/overlay/sponsor-card.tsx:9`, `lib/sponsor-clicks.ts:10,31-36`, `lib/sponsor-plan.ts:72`, `lib/sponsor-short-code.ts:1`, `server/api-v1/schemas/competitions.ts:58,90,158`, `schemas/tv.ts:1,14`, `server/tv/links.ts:4`, `server/sponsors/short-codes.ts:3`, `server/email-outbox/constants.ts:98`, `server/MODULARIZATION.md:48` ("seazn.club has no such lint" names the repo: "this repo"), `packages/scheduler/test/placement-image-wiring.test.ts:1`, `scripts/__tests__/registry-install.test.ts:1`.

- [ ] **Step 1: Failing tests (one ALT case per family, not per file):** mail: "every legal page's `mailto:` addresses and printed addresses use the configured domain" (render the five pages with `renderToStaticMarkup` under `stubOrigin(ALT)`, extract `mailto:` hrefs, expect `privacy@alt.example.test` / `legal@alt.example.test`, `checked > 0` and each page contributes at least 1: 5 pages); "the contact page's `CONTACT_EMAIL` equals `SUPPORT_EMAIL` and `CONTACT_INBOX` equals it" (`lib/__tests__/contact-links.test.ts` exists: extend it); "`from()` default under ALT is `Seazn Club <noreply@mail.alt.example.test>` when `EMAIL_FROM` is unset" (expected brand from the `app.name` dictionary value, mail host from `ALT_HOSTNAME`); "`LICHESS_USER_AGENT` is `Seazn Club (<ALT origin>)`" (`lib/__tests__/lichess-user-agent.test.ts`). Host text: "the OG card, post card, scorer sheet, invoice and doc-render footers print the ALT host" (the existing drawable/PDF tests: extend `server/og/__tests__/drawable.test.tsx`, `server/__tests__/seazn-mark-surfaces.test.ts`; text extraction as those tests already do); "the 422 message names the configured host" (competitions use case unit test if one exists, else assert via the route test that already checks the message); "feature-copy strings under ALT" (module reset + import).
- [ ] **Step 2: RED. Step 3: implement. Step 4: GREEN** on the touched tests plus `app/legal/__tests__/*` (5 files), `lib/__tests__/pricing-cards.test.ts`, `app/llms.txt/__tests__/route.test.ts`, `server/usecases/__tests__/contact.test.ts`, `components/marketing/__tests__/contact-form.test.tsx`. **Step 5: e2e:** `e2e/mobile/public-pages.spec.ts` (whole file; contact mailto at lines 876 and 900 become `SUPPORT_EMAIL` imported from `../../src/lib/site-config`: done in T12, so run it AFTER T12; in T7 only confirm the spec still collects), `e2e/journey-community.spec.ts`. Smoke: `SMOKE_ONLY=contact` after T12 edits `contact.ts`. **Step 6: Commit** `refactor(origin): host and mail text from site-config, brand+domain strings from BRAND_NAME (inert)`.

**Do NOT touch:** the words "Seazn Club" anywhere except the two strings above (B1), `app.name`, dictionaries (T8), `content/help/**`. **Verify:** done-check over the union of the files above = 0; counts pasted; `git grep -a -n -i "seazn club" -- <the two brand+domain files>` shows only `BRAND_NAME` usage.

**PR B done when:** T5 to T7 verify lines are green, `git grep -a -I -n -i -P "$LEGACY_PCRE" -- apps/web/src ':!*__tests__*' ':!*.test.*' ':!apps/web/src/dictionaries'` is empty except lines with `seazn.club/contracts/` (none are in non-test src) and the unchanged-by-design files named in T14's allow-list (none are under `apps/web/src` non-test), PR body line "inert".

---

## PR C: dictionaries

### Task 8: host and mail tokens in 16 keys x 4 locales, and their readers

**Files:** Modify `apps/web/src/dictionaries/{en,es,fr,nl}/{emails,marketing,ui}.json` (16 lines per locale; replace ONLY the substring `seazn.club` by `{host}`, and `support@seazn.club` by `{supportEmail}`, `plus@seazn.club` by `{plusEmail}`; wording, punctuation and key order untouched). The keys (typed here from the inventory): emails: `disputeAlert.footer`, `disputeLost.footer`, `sponsorDisputeWon.footer`, `sponsorDisputeAlert.footer`, `sponsorDealPaid.footer`, `sponsorDisputeLost.footer`, `staffDisputeAlert.footer`; marketing: `pricing.matrix.discovery.listed`, `pricing.community.f6`, `contact.sendError`; ui: `showcase.label`, `showcase.consent`, `billing.plusSupport`, `compset.taglineHint`, `comp.wizard.reach.showcase`, `comp.wizard.showcase.line`. Readers to pass the vars: the 7 email templates `lib/email-templates/{dispute-alert,dispute-lost,sponsor-dispute-won,sponsor-dispute-alert,sponsor-deal-paid,sponsor-dispute-lost,staff-dispute-alert}.ts` (`siteConfig().host`), `lib/pricing-cards.ts` (`pricing.community.f6`), `components/marketing/contact-form.tsx` (`supportEmail: SUPPORT_EMAIL`), `components/v2/{showcase-optin,competition-settings,competition-reach}.tsx` (`host: SITE_HOST`). `pricing.matrix.discovery.listed` and `billing.plusSupport` have no exact-key reader: trace them with `git grep -a -n "discovery.listed\|plusSupport" -- apps/web/src ':!*dictionaries*'` and fix the real reader. Then every test that compares rendered output with a RAW dictionary value (`msg("showcase.label")` in `components/v2/__tests__/new-competition-form.test.tsx`, `pricing-cards.test.ts:570`, the `marketing`/`emails` copy tests): make them interpolate with the same vars. Create `apps/web/src/lib/__tests__/dictionary-host-tokens.test.ts`.

**Interfaces:** consumes `siteConfig()`, `SITE_HOST`, `SUPPORT_EMAIL`, `PLUS_EMAIL`; no new dictionary keys (so no `gen-keys` run; if a key list diff appears, stop and report).

- [ ] **Step 1: Failing test.** "16 keys x 4 locales carry the tokens, no literal host remains, and rendering with ALT vars leaves no `{`" : for each locale in `LOCALES` and each typed key, assert the raw value contains one of `{host}`, `{supportEmail}`, `{plusEmail}` and not `seazn.club`, then `t(dict, key, { host: ALT_HOST, supportEmail: …, plusEmail: … })` contains the ALT value and no `{`; `checked === 64`, and the en keys that contain any of the three tokens number exactly 16 (a token outside the typed list fails). "es, fr and nl use the same token set as en for every key" (parity, `checked === 48`). The pair deferred from T6: in `new-competition-form.test.tsx`, "the English `showcase.consent` contains `may appear on {host}` and the rendered consent under `stubOrigin(ALT_ORIGIN)` contains `may appear on alt.example.test`" next to the relaxed negative.
- [ ] **Step 2: RED. Step 3: implement (dictionaries by a scripted exact-substring replace per key per locale, then review the diff: it must show only the token substitutions; paste `git diff --stat` and `git diff -U0 -- apps/web/src/dictionaries | grep -a '^[-+]' | grep -a -v '^[-+][-+]' | wc -l` which must be 32 x 4 = 128 lines). Step 4: GREEN** on the new test, `lib/__tests__/pricing-cards.test.ts`, `components/v2/__tests__/new-competition-form.test.tsx`, `components/marketing/__tests__/contact-form.test.tsx`, `lib/email-templates/__tests__/*`, `server/usecases/__tests__/sponsor-invoice-email.test.ts`, and the existing i18n parity tests (`git grep -a -l "dictionaries" -- apps/web/src/__tests__ apps/web/src/lib/__tests__ | head`: run those that read the three changed namespaces). **Step 5: e2e:** `e2e/competition.spec.ts` (line 139 `getByText("Showcase on seazn.club")` becomes `` `Showcase on ${siteConfig().host}` `` using the Playwright-process `siteConfig()`; comment that e2e servers run with the origin env unset and `ENV_NAME ci/local`), `e2e/walkthrough/new-competition-form.spec.ts`, `e2e/mobile/public-pages.spec.ts`. **Step 6: Commit** `refactor(i18n): host and support/plus address tokens in 16 keys x 4 locales (inert: values render identically)`.

**Do NOT touch:** any other dictionary text, `app.name`, key names, `lib/i18n-keys.ts`. **Verify:** the diff-line count, counts pasted. **Owner read:** none (rendered wording is identical in production); say so in the PR body.

---

## PR D: the test, e2e and smoke codemod

**Codemod rules (all of T9 to T12; a done-check per task = the recipe over the task's batch).**

| Literal in the test | Becomes | Note |
|---|---|---|
| `https://seazn.club`, `https://seazn.club/<path>` (our origin, input or expectation) | `` `${PINNED_ORIGIN}/<path>` `` | convert the string to a template literal; `import { PINNED_ORIGIN } from "<rel>/lib/__tests__/_site-fixtures"` |
| bare `seazn.club` as a host or printed text | `PINNED_HOST` (with port semantics) or `PINNED_HOSTNAME` (UID, cookie, mail domain, regex) | |
| `stg.seazn.club`, `https://stg.seazn.club` | `STG_ORIGIN` / host of it | |
| `www.`, `games.`, `md.test.`, `live.`, `x.` prefixes | `WWW_ORIGIN`, `GAMES_HOST`, `` `md.test.${PINNED_HOSTNAME}` `` | keeps the shape the test exercises |
| lookalikes (`seazn.club.evil.test`, `xstg.seazn.club`, `stg.seazn.club.evil.test`, `seazn.club.example.test`) | the same shape built from `PINNED_*` | keeps the test's teeth |
| `support@seazn.club`, `privacy@`, `legal@`, `plus@` | `` `support@${PINNED_EMAIL_DOMAIN}` `` etc. | independent of `site-config.ts` |
| regex `seazn\.club` (the 7 escaped-dot files) | `new RegExp(…escapeRe(PINNED_HOSTNAME)…)` | `bunny.live.test.ts:340`, `seazn-qr.test.ts:114-115`, `match-day-code-open.test.ts:37`, `pricing-cards.test.ts:570`, `new-competition-form.test.tsx:454` (T6/T8) |
| the retired `live\.(stg\.)?seazn\.club` regex (`server/api-v1/__tests__/capture-contract.test.ts:1005`) | KEEP, add `// legacy-domain-ok: retired regression guard for the removed live. hosts` on the line above | the only marker expected in unit tests besides any fixture a task cannot derive |
| `seazn.club/contracts/` (14 lines, 11 files) | **NEVER TOUCH** | opaque `$id` shared with the capture and compositor repos |
| `seazn-club/seazn.club.*`, `onryde/seazn.club.workflow` | never touched (not hits) | |
| comments naming the host | reword | no marker |
| runner paths `/runner/work/seazn.club/seazn.club/…` (`smoke-db-shard-partition.test.ts:386,477`) | `/runner/work/app/app/…` | repo directory name, not a host |
| hand-captured HTML (`lib/__tests__/fixtures/blog-post-real.html`) | untouched; named allow-list entry (T14) | |

Every codemodded test keeps its assertions; only the host source changes. A test that fails after the rewrite is a finding to report, not a reason to loosen it. Generate each task's manifest with `git grep -a -I -l -i -P "$LEGACY_PCRE" -- <pathspec>`; the counts below are measured and are the anti-vacuity floor (the manifest count at the start equals the count stated, minus files already cleaned by T3 to T8).

### Task 9: unit tests, `apps/web/src/lib/**` (64 files at measurement)

Pathspec: test files under `apps/web/src/lib` (`__tests__`, `*.test.*`; includes `lib/email-templates/__tests__`). Largest: `scrub-score-url.test.ts` (40 lines), `scrub-score-url-wiring.test.ts` (29), `assetlinks.test.ts` (done in T4), `sponsor-clicks.test.ts` (14), `scrub-route-root.test.ts`, `app-fallback-page.test.ts`, `email-builders.test.ts`, `client-ip.test.ts`. **Steps:** [ ] manifest; [ ] codemod per rules; [ ] vitest JSON over EXACTLY the manifest paths (`passed === total`, `files === manifest count`); [ ] done-check 0; [ ] commit `test(origin): lib tests read origin fixtures, not the old host`. **Do NOT touch** production code (a needed production change is a finding), `$id` lines.

### Task 10: unit tests, `apps/web/src/server/**` (72 files)

Pathspec: test files under `apps/web/src/server` (usecases 24, email-outbox 11, relay 9, `server/__tests__` 9, video 5, api-v1 5, tv 2, sponsors 2, og 2, youtube 1, public-site 1, external-play 1). Same steps and commit `test(origin): server tests read origin fixtures, not the old host`. DB-backed files skip without a `seazn-env` database: record `skipped`; CI is their arbiter. **Do NOT touch** `capture-contract.test.ts` `$id` lines (except adding the one marker above), `relay-contract.test.ts`, `capture-overlay-title-contract.test.ts`, `capture-sponsor-proof-contract.test.ts` `$id` lines.

### Task 11: unit tests, `app/**`, `components/**`, `apps/web/src/__tests__/**`, `blog/**` (66 files)

app/api 8, app/(public) 8, legal 5, games 2, score 1, s 1, o 1, llms.txt 1, day 1, [lang] 1, `app/__tests__` 1; components public-site 11, v2 6, tv 4, `components/__tests__` 3, quick-match 1, overlay 1, marketing 1; `src/__tests__` 8; `blog` 1. Same steps; commit `test(origin): app and component tests read origin fixtures, not the old host`. **Do NOT touch** `src/__tests__/proxy-i18n.test.ts` if the owner's in-flight edit set still holds it (pre-flight check; if so, defer that file and say so).

### Task 12: e2e, smoke, scripts tests, cron-worker tests, tools, probes (about 45 files)

**Files and rules:**
- `apps/web/e2e/**` (20 files incl. 5 probes): the Playwright process computes expectations with `siteConfig()` / `siteOrigin()` imported from `../src/lib/...` (the harness servers run with the origin env unset and `ENV_NAME` `ci`/`local`, so both sides fall to `LOCAL_ORIGIN`; one comment line per file says so). `blog.spec.ts:115`, `calendar-ics.spec.ts:110,181,186`, `registration-public-api.spec.ts:232`, `w6-double-elim-app-a.spec.ts:167`, `w6-double-elim-app-b.spec.ts:944` (UID `@${siteConfig().hostname}`), `competition.spec.ts:139` (T8), `developer-reference.spec.ts:54` (heading from `openapi/v1.public.json` `info.title`: the declaration), `games.spec.ts:218` (`games.${hostname}`), `mobile/public-pages.spec.ts:876,900` (`SUPPORT_EMAIL`), `revshare-attribution.spec.ts:107,171` (`` `.${hostname}` ``), `routing.spec.ts:76` (`@e2e.example.test`), comments in `journey-community`, `public-fixture`, `w6-*`, `walkthrough/sponsors-journey`; `helpers/sponsor-relay-standin.ts:55` stays (anchored). `probes/target-guard.ts:8` `PROBE_WRITE_HOSTS`: the stg host is read from `fly.stg.toml`'s `OAUTH_BASE_URL` (REPO_ROOT-relative), the other four entries unchanged; probe usage comments say `https://stg.<apex>`.
- `scripts/smoke/suites/{contact,schedRegV3,v3ContentApi,visualSeedRoutes}.ts`: import `../../../apps/web/src/lib/site-config.ts` (relative `.ts`, strip-types); `contact.ts:43` expects `SUPPORT_EMAIL`, `schedRegV3.ts:277,293,297` `UID:…@${siteConfig().hostname}`, `v3ContentApi.ts:159` `includes(SITE_HOST)`. Run the smoke process with the SAME origin env as the server it targets.
- `scripts/__tests__/`: create `_fly-origins.ts` (`FLY_ORIGIN`, `FLY_STG_ORIGIN` read from the two fly files, the helper `indexnow-submit.test.ts:24-25` already inlines; refactor that test onto it); `indexnow-submit.test.ts` lookalikes derive from the imported `PRODUCTION_ORIGIN` and its premise becomes `expect(FLY_ORIGIN).toBe(PRODUCTION_ORIGIN)` (fly.toml and the script literal flip together at P4; the exact-match teeth stay); `smoke-stripe-target.test.ts:58,59,84,85` and `smoke-quick-match.test.ts:21-23` use `FLY_ORIGIN`, `FLY_STG_ORIGIN` and `www.` of it; `registry-install.test.ts:1` comment; `smoke-db-shard-partition.test.ts:386,477` path fixture.
- `apps/cron-worker/test/*.test.ts` (5): neutral fixture hosts `https://stg.example.test` / `https://example.test` (the worker takes `BASE_URL` from env; no host logic). `tools/matrix/__tests__/results.test.ts:922`: `https://example.test/c/x`.
- Steps: [ ] manifest; [ ] edit; [ ] vitest JSON for `scripts/__tests__`, cron-worker (`cd apps/cron-worker && npx vitest run <paths>`), tools (`tools/matrix` runs with the engine's vitest: `./packages/engine/node_modules/.bin/vitest run tools/matrix/__tests__/results.test.ts`); [ ] the whole e2e spec file of each edited spec against a `seazn-env` server (no `-g`); [ ] `SMOKE_ONLY=contact`; [ ] done-check 0 over the manifest; [ ] commit `test(origin): e2e, smoke, scripts and worker tests read origin constants, not the old host`.

**Do NOT touch:** `.github/**`, `wrangler.json`, `fly*.toml`, `prod.yml`, `scripts/indexnow-submit.ts` (their literals stay until the flip; T14 names them). **Verify:** each runner's JSON or exit lines pasted; e2e pass counts per spec.

**PR D done when:** `git grep -a -I -n -i -P "$LEGACY_PCRE" -- . ':!docs' ':!design' ':!.claude' ':!apps/.claude' ':!db/migration/deltas'` lists only the T14 allow-list files, contract lines and the markers (the guard in PR E turns this into a test).

---

## PR E: pins and the guard (lands last)

### Task 13: the origin pin test

**Files:** Create `apps/web/src/__tests__/origin-pin.test.ts` (uses `REPO_ROOT` from `lib/__tests__/_deploy-config.ts`; typed once here: `PIN = { prod: "https://seazn.club", stg: "https://stg.seazn.club", posthogProd: "https://g.seazn.club", posthogStg: "https://n.seazn.club" }`; this file is a named allow-list entry, T14).

- [ ] **Step 1: Write the test (it passes at once: it pins what exists; the proof it can fail is Step 2).** Names: "pre-flip: `fly.toml` `[env] OAUTH_BASE_URL`, `[build.args] NEXT_PUBLIC_BASE_URL` and `NEXT_PUBLIC_POSTHOG_API_HOST` are the production pins"; "pre-flip: `fly.stg.toml` the same three are the staging pins"; "pre-flip: `apps/cron-worker/wrangler.json` `env.stg.vars.BASE_URL` and `env.prod.vars.BASE_URL`"; "pre-flip: `prod.yml` `INDEXNOW_ORIGIN` and `scripts/indexnow-submit.ts` `PRODUCTION_ORIGIN` equal `PIN.prod`"; "pre-flip: the committed `openapi/v1.json` and `v1.public.json` `servers[0].url` equal `PIN.prod` and `scripts/openapi-gen.ts` publishes the same origin"; **lasting invariants (survive the flip, no literal):** "in each fly file `OAUTH_BASE_URL` equals the `NEXT_PUBLIC_BASE_URL` build arg" (Review Focus 5, R4), "`PINNED_ORIGIN` (vitest's pin) equals `fly.toml`'s origin". Anti-vacuity: a `reads` counter, `expect(reads).toBe(PIN_READ_COUNT)` where `PIN_READ_COUNT` is the typed number of pinned values (13: fly.toml 3, fly.stg.toml 3, wrangler 2, prod.yml and indexnow 2, openapi 2 files plus the generator 1).
- [ ] **Step 2: Mutation, once, by hand (house rule 5; `cp` backup, never `git checkout`):** change `fly.toml`'s `OAUTH_BASE_URL` to `https://seaznsports.com`, run the file, watch two tests fail (pin and equality), restore from the backup, run green.
- [ ] **Step 3: Run** `src/__tests__/origin-pin.test.ts`, `scripts/__tests__/indexnow-submit.test.ts`. **Step 4: Commit** `test(origin): pin the pre-flip origin in the config files until their flip commit`. Comment in the file: "a flip commit edits PIN and the file together and deletes that file's PRE_FLIP entry in `_legacy-domain-rules.ts`".

**Do NOT touch:** the config files. **Verify:** counts and the mutation's red/green lines pasted.

### Task 14: the repo-wide guard

**Files:** Create `apps/web/src/__tests__/_legacy-domain-rules.ts` (pure: `LEGACY_PCRE` source string valid in PCRE and in a JS `RegExp` with flags `i`, `isLegacyHit(line: string): boolean`, the allow-list, `classify(path, lineNo, text, prevLine)`), `apps/web/src/__tests__/legacy-domain-guard.test.ts`.

**Interfaces (the rules module):**
```ts
export const LEGACY_PCRE: string;               // the Shared-recipes pattern
export const ALLOWLIST_BY_PREFIX: readonly string[];   // docs/, design/, .claude/, apps/.claude/
export const MIGRATIONS: readonly string[];            // the six V285 V333 V397 V492 V575 V578 files, by exact path
export const PRE_FLIP: readonly { path: string; flip: "P2a" | "P4" | "P2a+P4" }[];
export const STATIC_NAMED: readonly { path: string; reason: string }[];
export const OPTIONAL_REDIRECT: readonly string[];     // legacy-host.mjs and its test; no hit required
export const MARKER = /legacy-domain-ok:\s*\S{3,}/;
```
- `PRE_FLIP` (each must still hold at least one hit, else the guard fails telling you to delete the entry): `fly.toml` P4; `fly.stg.toml` P2a; `apps/cron-worker/wrangler.json` P2a+P4; `.github/workflows/prod.yml` P4; `scripts/indexnow-submit.ts` P4; `scripts/openapi-gen.ts` P4; `openapi/v1.json`, `openapi/v1.public.json` P4; `.env.example`, `apps/web/.env.example` P4; `apps/web/src/__tests__/origin-pin.test.ts` P2a+P4; the six help files `apps/web/content/help/{getting-started/create-a-competition,scoring/match-audit-trail,sharing/court-screens,sharing/grow-your-club,sharing/slideshow,sharing/visibility}.md` P4 (changed in the P4 docs-follow-product PR). `STATIC_NAMED`: `patches/postgres@3.4.9.patch` (prose project name; editing a pnpm patch changes its lockfile hash), `apps/web/src/lib/__tests__/fixtures/blog-post-real.html` (captured HTML). `OPTIONAL_REDIRECT`: `apps/web/src/lib/legacy-host.mjs`, `apps/web/src/lib/__tests__/legacy-host.test.ts` (P1-R adds them).
- Hit classification, in order: path under a prefix; path in `MIGRATIONS`; `PRE_FLIP`/`STATIC_NAMED`/`OPTIONAL_REDIRECT` path; the line with every `seazn.club/contracts/` substring removed holds no hit (anchored `$id`); a `MARKER` on the line or the line above; else VIOLATION.

- [ ] **Step 1: Write the guard test.** Tests (names exact): "matcher: every positive-pair string hits" (`https://seazn.club/x`, `a@seazn.club`, `stg.seazn.club`, `seazn.club/s/`, `seazn\.club`, `SEAZN.CLUB`; `checked === 6`); "matcher: no negative-pair string hits" (`seazn-club/seazn.club.engine`, `seazn.club.capture`, `onryde/seazn.club.workflow`, `seazn.club.placement`, `seazn.club.compositor`, `seazn.club-etalage`, `someone-else/seazn.club`; `checked === 7`); "no literal outside the allow-list" (run `git grep --null -a -I -n -i -P -e LEGACY_PCRE` from `REPO_ROOT`, classify every hit, `expect(violations).toEqual([])`, and report `{ scanned, rawHits, allowlistedByPath, allowlistedByContractLine, allowlistedByMarker }` in the assertion message); "scanned meets the recorded minimum" (`scanned` counted from `git ls-files -z` minus a typed binary-extension list, NOT from the grep; `MIN_SCANNED` typed: measured 12843 tracked files, 379 binary by extension, so record the measured value in a comment and type 90% of it; `rawHits >= MIN_RAW_HITS` typed likewise from the measured 2713 including docs); "every named canary is in the scanned set" (`apps/web/src/proxy.ts`, `fly.toml`, `apps/web/src/dictionaries/en/emails.json`, `apps/web/src/app/legal/{privacy,terms,cookie-policy,dpa,sub-processors}/page.tsx`: `checked === 8`); "the six migration files each hold at least one hit" (they are comments, immutable); "the anchored `$id` lines are exactly 14 in exactly 11 files outside `docs/`" (typed from the spec, re-measured: confirmed); "docs/contracts/fixtures holds at least 113 hit files" (typed floor); "every `PRE_FLIP` and `STATIC_NAMED` path still holds a hit" (stale entry fails); "the marker count equals `MARKER_COUNT`" (typed after T9 to T12; the number of lines allowed by marker); "second rule: no `seaznsports.com` in non-test apps/web/src outside `lib/site-config.ts` and `lib/legacy-host.mjs`" (anti-vacuity: the non-test file count scanned `> 1000` and reported). The guard asserts NOTHING about `seaznsports.com` outside non-test `apps/web/src` (P2a and P4 add it to config, workflows and tests).
- [ ] **Step 2: Run.** Expected GREEN on a tree where T3 to T12 are complete. A real violation list means a task missed a file: fix the file (the codemod rules), never widen the allow-list without a reason line in `_legacy-domain-rules.ts`.
- [ ] **Step 3: Mutation, once (house rule 5, `cp` backup):** in a scratch edit put `// https://seazn.club` into `apps/web/src/lib/contact.ts`; run the guard; watch "no literal outside the allow-list" fail naming that file and line; restore from the backup. Then delete one `PRE_FLIP` file's hit (copy `fly.toml` aside, replace its host) and watch "every PRE_FLIP path still holds a hit" fail; restore.
- [ ] **Step 4: Run neighbours** `origin-pin.test.ts`, `origin-single-reader.test.ts`; wall time of the guard under 30 s (record it). **Step 5: Commit** `test(guard): fail on a seazn.club literal outside the named allow-list (inert)`.

**Do NOT touch:** any production or config file; the brand-phrase rule (B1). **Verify:** JSON counts, the two mutation red/green lines, `scanned`/`rawHits`/`allowlisted*` numbers pasted into the PR body.

**PR E done when:** the guard is green in CI's unit shards (it needs a git checkout, which the unit jobs have), the orchestrator's single full e2e is green, and the PR body's "Found, not fixed" lists anything T9 to T12 deferred.

---

## Self-review (against the spec)

**Spec coverage.** §11 P1: W1 `site-config` T2, `siteOrigin()` collapse and boot assertion T1/T3, `assetlinks.ts` T4, `legacy-host.mjs` and `redirects()` EXCLUDED (dispatch; guard pre-names the two paths); W2 the 17 literal builders T5 (11) + T6 (`openapi.ts`, `sponsor-clicks.ts` in T3, `site-origin.ts` T1, `oauth.ts` UA and `assetlinks.ts` T7/T4), `blog-links.ts` T6, the five fallbacks and `capture-phone.ts` T3; W3 host text through tokens T7 (code) and T8 (dictionaries); W4 codemod T9 to T12; W5 `fly.toml` pin T13 (non-flipping config stays: no file changed); W6 guard T14 (minimum, canaries, markers, self-test pairs, `$id` pinned, second `seaznsports.com` rule). §12 test 1 = T14; tests 2, 3, 7 to 9 (redirect, prod-build, stg round trips, Zoho, capture app) are P1-R/P2a/P4. §12 test 5 (email denominator) and test 6 (QR decode) belong to P4 and are not claimed here. Dispatch items: (a) T1/T3, (b) T2/T7, (c) T14, (d) T13, (e) T6, (f) T14 plus codemod rule "never touch".
**Type consistency.** `siteOrigin`, `configuredSiteOrigin`, `parseSiteOrigin`, `assertSiteOriginConfigured`, `LOCAL_ORIGIN`, `HARNESS_ENV_NAMES`, `SiteOriginNotConfiguredError` (T1) are the only names T2 to T14 import from `site-origin.ts`; `deriveSiteConfig`, `siteConfig`, `SITE_HOST`, `SITE_HOSTNAME`, `EMAIL_DOMAIN`, `SUPPORT_EMAIL`, `PRIVACY_EMAIL`, `LEGAL_EMAIL`, `PLUS_EMAIL`, `BRAND_NAME` (T2) are the only names from `site-config.ts`; fixtures `ALT_*`, `stubOrigin`, `stgOrigin`, `wwwOrigin`, `escapeRe` (T1) and `PINNED_*`, `STG_ORIGIN`, `WWW_ORIGIN`, `GAMES_HOST` (T3) are what T4 to T12 use.
**Proportion.** Measured: 8.9k words against the spec's 14.1k (about 0.6x), most of it file lists and test names; no function bodies.
**Estimate.** Spec §13 puts "Window 1 code (P1, the P2a and P4 commits, review loops, one Opus review)" at 3 to 4 days. P1 alone, with 310 files to clean and 14 tasks, is 4 to 5 working days with the Sonnet implement/review loop per task and ONE Opus whole-branch review at the end of PR E; the calendar is dominated by PR D's merge window and the owner landing in-flight edits first.
