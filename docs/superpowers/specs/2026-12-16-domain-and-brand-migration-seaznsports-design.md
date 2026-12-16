# Domain and brand migration: Seazn Club -> Seazn Sports (seaznsports.com)

Status: design, for owner review. Date: 2026-12-16 (revised the same day: hard cutover, brand rename, then review round 1, section 15). The file was renamed
from `...-domain-migration-...` with `git mv`. Docs only: no code, config or DNS changes here.
Method: inventory by `git grep` over tracked files at `origin/main` (6dc9d47d58), plus the connected-account facts the orchestrator read on 2026-12-16
(section 3). Nothing was verified against prod or stg; no network call was made. "Ruling" = the orchestrator's, "Recommendation" = this spec's; neither is an owner approval.

**TL;DR.** `seazn.club` becomes `seaznsports.com` (Window 1) and "Seazn Club" becomes "Seazn Sports" (Window 2); no customers, so each window is a hard cutover. The code
PR (P1) is INERT: it lands the one-origin and one-brand constants with today's values, so no merge and no release tag flips anything; each environment flips in its own
reviewed commit (stg at P2a, prod at P4, brand in Window 2). `seazn.club` stays registered and redirects forever (paper does not expire). **Effort 12 to 18 working days;
calendar 4 to 6 weeks**, gated by Google verification, Play review, the owner's wordmark art, DNS and Resend verification and the DMARC ramp (section 13). Risk low to medium.

## 1. Goal, owner decisions, rulings

**Owner decisions (final, relayed by the orchestrator 2026-12-16):** the product moves completely to `seaznsports.com` (domain, email, everything that names it), **and
the brand changes from "Seazn Club" to "Seazn Sports" with it.** **There are no active customers:** production was used once, by the owner, to play badminton (one
competition, nine played divisions); all else is test data. So each window is a HARD CUTOVER: no dual-serve programme, no drain windows, no gates protecting users who do not exist.

Rulings. "Ruling" = the orchestrator's (review round 1, 2026-12-16), "Recommendation" = this spec's. None is an owner approval (AGENTS.md failure class 17); the owner may overrule any.

| # | Ruling | Status | Cost if wrong |
|---|---|---|---|
| a | **The brand becomes "Seazn Sports"** (owner, final). Where copy prints the HOST as a name ("Showcase on seazn.club", footers, OG images) it prints the new host or brand per section 9. | Owner decision | n/a |
| b | `seazn.club` stays REGISTERED and redirects to the same path on `seaznsports.com` INDEFINITELY (owner ruling LIVE1 2026-11-03, "paper does not expire", `next.config.js:125-134`). Live in the wild: printed QR (`poster.pdf/route.ts:70`, `/r/` at `usecases/exports.ts:1087`), YouTube descriptions (`youtube/prepare.ts:335-337`), third-party embeds (`embed-snippet.tsx:19-25`), sent emails, the signed-export key URL (`match-audit-trail.md:36`). Old mail aliases keep forwarding. Day 90 decides ONLY whether to retire the Android exemption (g). | Ruling | one domain renewal a year; the alternative is a lapsed domain anyone can re-register: it would receive `support@`, `privacy@`, `legal@` mail and password recovery for every login on an `@seazn.club` address (row 26), and break all paper |
| c | Subdomain map below. | Ruling | An unmoved subdomain keeps the old brand |
| d | The redirect is a host-conditional `redirects()` list in `next.config.js` (section 5), not `proxy.ts` and not Cloudflare rules. | Ruling | `proxy.ts` skips `/_next/static`, `/_next/image` and `/favicon.ico` and reads a forgeable `X-Forwarded-Host`; a Cloudflare rule cannot be unit-tested |
| e | `$id`: the literal `https://seazn.club/contracts/` (14 lines in 11 files: 2 generators, 1 e2e helper, 8 tests) is an opaque identifier shared byte for byte with the capture and compositor repos: allow-listed by the anchored pattern, never codemodded. Every other literal changes, ICS `UID`/`PRODID` included. | Recommendation | Changing it forces a 3-repo contract re-vendor for no user value |
| f | No data rewrite. Fly issues certs through the `_acme-challenge` CNAME already in the zone (the orchestrator's read; not in the repo), so serving the new host before cutover is a CHOICE that lets the Stripe, Resend and Google ADD steps run first. | Recommendation | None visible |
| g | While an old Android build is in use, `/api/**` and `/.well-known/assetlinks.json` are exempt from the redirect (section 8). | Recommendation | A redirect breaks the old build's API calls and its app-link verification |
| h | The short brand "Seazn" stays: feature names ("Seazn credits", "Seazn Demo", "Seazn Hosted"), `alternateName`, manifest `short_name`, games. Only the phrase "Seazn Club" changes. | Recommendation | 863 files carry the word "Seazn" alone; a second pass over them is a separate decision |
| i | Keep the logo MARK (ball and line, app tile, favicons, QR centre); the wordmark art says "SEAZN CLUB" and is the owner's to supply (section 9.3). | Ruling | The old name stays on the nav, overlay watermark, hall-TV mark and print masters |
| j | **Two windows.** Window 1 = domain (DNS, Fly, Resend, Turnstile, Stripe endpoints, Google ADD only, redirect, email). Window 2 = brand (wordmark art, Google consent-screen name, home and privacy in ONE edit, Play listing, copy, assets). | Ruling | Different gates (the domain reverses by env; the brand waits on art, Google and Play review), attributable regressions, independent rollback; one window is one long critical path |
| k | **P1 lands code only, INERT.** `site-config` (`SITE_HOST`, mail constants) and `BRAND_NAME` hold today's values; no config flips at merge. `fly.toml`, `fly.stg.toml`, `wrangler.json`, `prod.yml` `INDEXNOW_ORIGIN`, the indexnow literal and the brand value each change in ONE reviewed commit per environment (stg at P2a, prod at P4). Why: stg deploys on every push to `main` (`stg.yml:25-27`), prod on any `v*` tag (`prod.yml:1-12`), and Turnstile refuses an unlisted host (`wrong_hostname`, `turnstile.ts:152`). No prod tag between the P1 merge and P4 outside the tag-cut checklist. | Ruling | An early flip makes the next tag serve the new origin before the P3 ADDs exist: refused sign-ins, 403 replays |
| l | **No default origin in production** (section 4). | Ruling | One unset env gives two origins: a silent wrong host in QR codes and mail |
| m | **Test scope** (section 12), narrower than TEST-STRATEGY by owner rulings 2026-11-30 (no guard tests for removed code) and 2026-12-14 (happy-path tests for new work "for now"): keep the repo-wide origin and brand guard with canaries; no mutation checks, no lookalike-host sweeps. | Ruling | A stray literal on a path the happy paths miss is caught only by the guard, which is kept |

Subdomain map (current to new). Records are from the zone listing in section 3.

| Current | New | Note |
|---|---|---|
| `seazn.club` | `seaznsports.com` | apex |
| `www.seazn.club` | `seaznsports.com` | one hop; where `www` redirects today is not in the repo |
| `stg.seazn.club` | `stg.seaznsports.com` | `isStagingOrigin` is prefix-based (`stg.`), so it carries over |
| `games.seazn.club` | `games.seaznsports.com` | **no `games` record in the zone**; routing is host-prefix based and works on any host; owner confirms whether it was ever live |
| `g.` / `n.` | `g.` / `n.seaznsports.com` | PostHog managed proxy CNAMEs (prod / stg); create the new proxy hosts in PostHog first, or drop them (row 15 option) |
| `mail.seazn.club` | `mail.seaznsports.com` | the real `EMAIL_FROM` domain; fresh Resend domain, the old one is `partially_failed` |
| `live.` / `live.stg.` | not recreated unless the owner names a use | `STREAM_INGEST_HOST` is a no-op (the rewrite was removed 2026-10-10, `ingest-cred.test.ts:2,51-56`); `capture-contract.test.ts:1005` is a RETIRED regression guard |
| `hello.`, `try.`, `sandbox.`, `link.mail`, `links.mail`, `links` | not recreated | nothing in the repo uses them; `sandbox` mail records have no Resend domain (stale). Owner names any live use |

## 2. Inventory (measured, `git grep -a -I -i`)

Raw: **758** tracked files contain the text `seazn.club`, counting the GitHub org/repo, sibling repos and Fly names. Domain only
(PCRE: not preceded by `seazn-club/`, `onryde/`, `someone-else/`, not followed by `.engine|.placement|.compositor|.capture|.workflow`
or `-etalage`): **679 files**, of which 339 are history and **340 are live**.

| Area | Files | What | Action |
|---|---|---|---|
| `docs/**`, `design/**`, `.claude/**`, `apps/.claude/**` | 339 | history: plans, specs, mocks, memory | stays, never edited (allow-listed) |
| `apps/web/src` non-test source | 66 | 17 build a URL, 9 print a mail address, 24 print the host as brand or are identifiers/cookie domain/hostname switch, 16 comment only | change; list below |
| `apps/web/src/dictionaries` | 12 (4 locales x emails/ui/marketing; 64 lines) | footers, showcase labels, `plus@`, `support@` | change values, keys stay |
| `apps/web/src` tests | 202 | fixtures, expectations, lookalike hosts (`xstg.`, `stg.seazn.club.evil.test`) | one codemod; the guard then covers them |
| `apps/web/e2e` | 20 | expectations, `x-forwarded-host: games.`, probe write-host list (`PROBE_WRITE_HOSTS`) | codemod |
| `apps/web/content` (help, blog) | 6 | showcase copy, `seazn.club/tv/`, audit-key curl | change (docs-follow-product, same PR) |
| `scripts/__tests__`, `scripts/smoke` | 9 | `support@` inbox, ICS UIDs, embed attribution | codemod |
| `apps/cron-worker` (`wrangler.json` + 5 tests) | 6 | `BASE_URL` stg and prod | change |
| `fly.toml`, `fly.stg.toml` | 2 | `OAUTH_BASE_URL`, `NEXT_PUBLIC_BASE_URL`, `NEXT_PUBLIC_POSTHOG_API_HOST` | change in the per-environment flip commit (ruling k), NOT in P1; build args are BAKED, so a rebuild |
| `.github/workflows/prod.yml` | 1 | `INDEXNOW_ORIGIN` (`:256`); the cache purge targets ONE zone-id secret | `INDEXNOW_ORIGIN` in the P4 commit only; purge both zones (second secret at P3) |
| `.env.example` x2, `openapi/v1.json`, `v1.public.json` | 4 | mail and Turnstile examples; API title and `servers[0].url` | change; regenerate openapi (`openapi:gen`), never hand-edit |
| `db/migration/deltas` | 6 | V285, V333, V397, V492, V575, V578: all SQL comments | stays, immutable history |
| `$id` literal `https://seazn.club/contracts/` | 11 files, 14 lines: `gen-capture-contracts.ts:681`, `gen-relay-contracts.ts:225`, `e2e/helpers/sponsor-relay-standin.ts:55`, 8 tests that call `ajv.getSchema(...)!` | opaque id shared with the capture and compositor repos | stays: anchored allow-list pattern, the codemod SKIPS it, count pinned |
| `docs/contracts/fixtures/**` | 429 files, 113 with `seazn.club` (`stg.seazn.club/api/v...` examples) | hand-kept, loaded by the contract tests | STAY (opaque example data, allow-listed by path) |
| `scripts/indexnow-submit.ts`, `patches/postgres@3.4.9.patch`, scheduler and `tools/matrix` tests | 4 | `PRODUCTION_ORIGIN` literal that `refusal()` compares with `INDEXNOW_ORIGIN` (how stg, laptops and PRs are refused); prose "seazn.club patch"; a fork-name fixture | keep the literal, new host in the P4 commit; reword or marker |

**Stays (not the domain):** GitHub org `seazn-club` and repos `seazn-club/seazn.club` (+ `.engine`, `.placement`, `.compositor`, `.capture`),
`onryde/seazn.club.workflow`, npm scope `@seazn-club/*`, Fly apps `seazn-club-prod` / `-stg`, Worker `seazn-cron`, Android package ids
`com.seazn.capture` / `.dev`, the `seazn_session` cookie name. Sibling repos carry their own host strings (section 7, row 17; section 8).

**Env readers and fallbacks.** `OAUTH_BASE_URL || NEXT_PUBLIC_BASE_URL` is re-read in 9 call sites of 8 files besides `siteOrigin()` (`lib/base-url.ts`, `lib/oauth.ts`, `lib/email.ts` x2,
`billing-groups.ts`, `registrations/lookups.ts`, `sponsors.ts`, `capture-phone.ts`, `sponsor-clicks.ts`) with THREE different fallbacks: `siteOrigin()` the production literal (`site-origin.ts:10`); five
sites `http://localhost:3000` (`email.ts:370`, `:1597`, `billing-groups.ts:2595`, `registrations/lookups.ts:137`, `sponsors.ts:1452`); `capture-phone.ts:111` falls back to `deps.appUrl`; and
`sponsorLinkHost()` (`lib/sponsor-clicks.ts:33-44`) reads only `NEXT_PUBLIC_BASE_URL`, by literal name because Next inlines it into the client bundle, falling back to
`SPONSOR_LINK_FALLBACK_HOST = "seazn.club"` (`:32`). Unit CI sets neither variable and 39 test files mention `localhost:3000`. An unset env gives several origins today (section 4 fixes it).

**Literal origins in non-test source** (17 files build a URL from a string, not `siteOrigin()`): `calendar.ics/route.ts:105`,
`fixtures/[fixtureId]/page.tsx:301`, `poster.pdf/route.ts:70`, `poster/page.tsx:44`, `discovery-cards.tsx:45`, `games/[slug]/page.tsx:34,42`
(canonical), `attribution-link.tsx:4`, `embed-snippet.tsx:19-25`, `openapi.ts:1222`, `tv/gallery.ts:28`, `sponsor-clicks.ts:32`,
`site-origin.ts:10`, `email-templates/html/base.html:102` (+ preview), `oauth.ts:94` (Lichess User-Agent), `revshare-script.ts:176`
(`data-domain`), `assetlinks.ts:41-49`. Mail addresses: `support@` (`contact.ts`, stream panel, dictionaries), `privacy@`/`legal@` (5 legal
pages), `plus@` (`billing.plusSupport`), `noreply@mail.` (`email.ts:106`).

**Escaped-dot literals** (the inventory PCRE and a plain-dot guard miss `seazn\.club`): 7 files. Production: `server/blog-links.ts:18`, the blog dead-link regex `https?://(www\.)?seazn\.club`
(takes the host from `siteOrigin()`). Tests: `new-competition-form.test.tsx:454` (a negative assertion: rewritten WITH its positive pair), `pricing-cards.test.ts:570`, `seazn-qr.test.ts:114-115`,
`match-day-code-open.test.ts:37`, `bunny.live.test.ts:340` and `capture-contract.test.ts:1005` (the RETIRED `live.(stg.)?seazn.club` guard: stays, with a marker).

**Host-agnostic already (read, not assumed):** the `games.` rewrite (`startsWith("games.")`), the CSRF Origin check (request host), CSP (PostHog host from env), staging noindex (prefix `stg.`), the IndexNow key file, sitemap, robots, llms.txt, RSS, JSON-LD, canonical and hreflang (`siteOrigin()`), "Open in app" links, Stripe and registration `return_url`, and the Google, YouTube and Lichess redirect URIs (env-pinned or `baseUrl()`).

## 3. Current third-party state (read-only, 2026-12-16)

Facts the orchestrator read from the connected accounts. Names only, no values. Not re-verified by this spec.

**Cloudflare.** One zone `seazn.club` (active). Records (type: name): A `seazn.club` (proxied); AAAA `www` (proxied); CNAME
`_acme-challenge`, a hashed `de84...` (proxied), `g` (PostHog prod), `n` (PostHog stg), `link.mail`, `links.mail`, `links.sandbox`,
`links` (proxied), `live`, `live.stg`, `mail.sandbox`, `rsend.hello`, `rsend.mail`, `rsend.try`, `send.hello`, `send.mail`,
`send.try`, `stg` (proxied); MX `hello`, `mail`, `seazn.club` x3 (apex inbound), `send.mail`, `send.sandbox`, `try`; TXT `_dmarc`,
`_fly-ownership` (prod), `_fly-ownership.stg`, `resend._domainkey.{hello,mail,sandbox,try}`, apex x4 (SPF and verification TXTs),
`send.sandbox`. No `games` record. Apex MX x3: Cloudflare Email Routing publishes exactly three apex MX records, so this is probably
Email Routing, but nothing in the repo says so. **OWNER-ONLY to confirm**, with how replies from support@ are sent.

**Resend** (eu-west-1). `try.` and `hello.` verified (send+receive); `mail.` **partially_failed** (sending on, receiving off, open+click
tracking ON). The code default and `.env.example` send from `mail.` (live `EMAIL_FROM` is an owner-held secret to confirm); no inbound
code. One webhook, `https://seazn.club/api/webhooks/resend` (bounced, complained, failed, delivered, suppressed, delivery_delayed).
`mail.` is a pre-existing fault: replace it, do not copy it.

**Stripe** (live account, display name "seazn.club"). Endpoints: (1) `https://seazn.club/api/webhooks/stripe` "prod - connected accounts";
(2) the same URL "prod - your account"; (3) a Supabase edge function `stripe-sync` (not our domain, stays). Only the LIVE account was
visible: **sandbox/test endpoints (stg) are changed by the owner in the dashboard.** The route accepts a comma list in
`STRIPE_WEBHOOK_SECRET`, so a second pair needs no code; the Resend route reads ONE secret.

## 4. One-origin design (end state and guard)

Still done properly: this is what makes the next domain change a config edit. P1 lands it INERT (ruling k): every constant below holds today's value.

- `lib/site-origin.ts` keeps `siteOrigin()` and becomes the ONLY reader of `OAUTH_BASE_URL || NEXT_PUBLIC_BASE_URL`; the 9 duplicate call sites call it. **No default in
  production** (ruling l): when neither variable is set under `NODE_ENV=production` the server refuses to start (one assertion at boot, not at build); elsewhere the one
  fallback is `http://localhost:3000`. That replaces the production literal (`site-origin.ts:10`), the five `localhost:3000` fallbacks and `capture-phone.ts`'s `deps.appUrl`
  fallback with one rule. `sponsorLinkHost()` stays a read of the literal name `NEXT_PUBLIC_BASE_URL` (client-inlined) and loses its production fallback under the same rule.
  The e2e and smoke prod servers must set the variable (to be checked against the `seazn-env` recipe). `baseUrl(req)` keeps its header-derived fallback for local dev.
- `lib/site-config.ts` (client-safe): `SITE_HOST` (derived from `siteOrigin()`), mail constants derived from it (`SUPPORT_EMAIL`, `PRIVACY_EMAIL`, `LEGAL_EMAIL`, `PLUS_EMAIL`,
  `EMAIL_DOMAIN`: the apex without `stg.`, so a mail change moves with the environment's origin, not with a second flip) and `BRAND_NAME` ("Seazn Club" until Window 2).
  Dictionaries take `{host}`, `{supportEmail}` and `{brand}` tokens through the existing `t()` interpolation.
- `lib/legacy-host.mjs` (an `.mjs` like `public-hub-root.mjs`, because `next.config.js` imports it): `LEGACY_APEX`, the redirect rule list, the exempt paths of section 8.
  Besides the allow-listed files it is the only non-doc file that may hold the old name. Section 5 is its behaviour.
- Config files (`fly.toml`, `fly.stg.toml`, `wrangler.json`, `prod.yml`) carry the new host as DATA, flipped by the per-environment commit. **A test pins the `fly.toml`
  origin and build args to the OLD value until that commit** (a stray merge cannot flip prod); the commit changes the pin and the guard's allow-list entry for that file together.
  `scripts/indexnow-submit.ts` KEEPS a literal: `refusal()` requires `INDEXNOW_ORIGIN` to equal `PRODUCTION_ORIGIN` (`:19`, `:33-37`; used at `:53`, `:84`, `:101-103`), which is how
  stg, laptops and PRs are refused. The new host goes in that literal and in `prod.yml:256` in the P4 commit, never earlier (it would submit a host that does not serve yet),
  and the test's exact-match teeth stay. `assetlinks.ts` takes the production host from `siteOrigin()`.

**Guard** (`src/__tests__/legacy-domain-guard.test.ts`, vitest, node). Walks `git ls-files -z`, text files only, over the section 2 PCRE AND the escaped form `seazn\.club`. It
reports `scanned`, `allowlistedByPath` and `allowlistedByMarker`, and FAILS on any hit outside the allow-list, on `scanned` below a MINIMUM recorded at P1 (not derived from the same
`git ls-files`), on any NAMED canary missing from the scanned set (`proxy.ts`, `fly.toml`, `dictionaries/en/emails.json`, the five legal pages: privacy, terms, cookie-policy, dpa,
sub-processors), and on a marker count that differs from the pinned number. Allow-list by NAMED paths: `docs/**` (so `docs/contracts/fixtures/**`, 113 files of opaque example data,
stay), `design/**`, `.claude/**`, `apps/.claude/**`, the six migration files `V285`, `V333`, `V397`, `V492`, `V575`, `V578`, `lib/legacy-host.mjs` + its test, the anchored pattern
`seazn.club/contracts/` (the 14 `$id` lines, count pinned), the config files that still carry the old origin until their flip commit, and `legacy-domain-ok: <reason>` markers (the
RETIRED `live.(stg.)?seazn.club` regex at `capture-contract.test.ts:1005`, lookalike fixtures). A matcher self-test holds the positive pair (`https://seazn.club/x`, `a@seazn.club`,
`stg.seazn.club`, `seazn.club/s/`, `seazn\.club`) and the negative pair (`seazn-club/seazn.club.engine`, `seazn.club.capture`, `onryde/seazn.club.workflow`). A second rule: no literal
`seaznsports.com` in non-test `apps/web/src` outside `site-config.ts` / `legacy-host.mjs`. The brand-phrase rule joins the same walker (section 9.2). It lands LAST in P1, after the codemods.

**Data.** The prod database holds one competition (nine played divisions, badminton, the owner's); the rest is test data. Nothing persists an absolute origin: the six migration hits
are SQL comments (immutable, never edited); QR codes, posters, TV links and scorer sheets are rendered per request from `siteOrigin()` (`poster.pdf`, `r/[ref]`, `seazn-qr.ts`), so
codes minted after cutover carry the new host (printed ones keep working through the redirect, ruling b); `email_outbox.body_sealed` holds links only while `queued` or `sending` (a
CHECK nulls it after); `contact_requests.recipient` is history. **No data move, no migration.** Tenant free text (`org_posts.body_md`) is not rewritten; the redirect covers old links in it.

## 5. Cutover and redirect design

One rule, one place: a host-conditional `redirects()` list in `next.config.js` built from `lib/legacy-host.mjs`, the same mechanism and test precedent as LIVE1's `/shared` to `/live`
redirect (`next.config.js:125-145`, `lib/__tests__/public-hub-redirect.test.ts`). Next runs `redirects()` before the filesystem and before `proxy.ts` (Next docs, `redirects.md:39`), so it covers
EVERY path, including `/_next/static`, `/_next/image` and `/favicon.ico`, which the `proxy.ts` matcher skips (`proxy.ts:458`). `proxy.ts` is not used: `requestHostname()` prefers
`X-Forwarded-Host` (`proxy.ts:189-202`), which a client can forge.

- **Rules, in order.** (1) `has: host` old (apex, `www.`, `stg.`, `games.`, any other `*.seazn.club`; regex-escaped) with `/shared/:path*` goes straight to `https://<new host>/live/:path*`:
  ONE hop (otherwise `/shared/x` takes two: this redirect, then the new host's own 308 at `next.config.js:137-145`). (2) the same hosts with every path except `/api/**` and
  `/.well-known/assetlinks.json` (ruling g) go to the same path and query on the matching new host. The list is built only when `NEXT_PUBLIC_BASE_URL` at BUILD time is on the new
  domain (redirects are baked into the routes manifest; it is already a build arg), so local, CI and the P1 merge are unaffected. Next matches `has: host` on the Host header
  (inferred; test 3 proves it against a forged `X-Forwarded-Host`).
- **Status.** `statusCode: 302` for the first week after P4, then 301 (a one-line PR and a tag): a browser caches a 301, so a rollback inside week one would strand cached clients. A
  `permanent: true` rule is a 308 for every method (Next docs `redirects.md:30`); the "301 for GET, 308 otherwise" split does not exist here, and a browser downgrades a non-GET to a page
  path on the old host to GET (accepted: only the exempt `/api/**` takes POSTs). The 302 carries no cache lifetime (the test asserts no `Cache-Control: max-age`). A computed `Location`
  equal to its request URL is refused (test), so a loop cannot ship.
- **Dual-serve.** The new hosts serve today's build from P0 (ruling f): a choice, not a phase. Webhooks and cron are re-pointed in P3 and P4 so nothing depends on the exempt `/api`.
- **Sessions and links in flight.** `seazn_session` is host-only: signed-in browsers are signed out once (accepted). A sign-in link in an email sent before the flip points at the PAGE
  `/magic-link?token=` (`api/auth/magic-link/route.ts:95`); the page redirects and the token is consumed on the new host (`components/magic-link.tsx:27` posts same-origin), so nothing is burned.
  The direct-API links are `/api/auth/change-email/confirm` (`change-email/route.ts:37`) and any verify link: exempt on the old host and consumed THERE (the change applies; the user lands
  signed out, then redirected). Queued `email_outbox` rows carry old-origin links and take the same two paths. Accepted (no customers), or drain the outbox (minutes) before the flip.
- **Day 90.** The owner decides only whether to retire the Android exemption; the domain stays registered and the redirect stays (ruling b).

## 6. Email

Today: Resend, one sender `Seazn Club <noreply@mail.seazn.club>` (`EMAIL_FROM` env, literal default `email.ts:106`), Reply-To
`EMAIL_REPLY_TO` (`support@`), the contact page inbox `support@` (`CONTACT_INBOX`), no inbound processing in code. Templates are
`dictionaries/*/emails.json` (4 locales), `lib/email-templates/html/base.html` (footer link literal) and the outbox (`email_outbox`).

| Address | Where it appears | Plan |
|---|---|---|
| `support@` | contact page, Reply-To, dictionaries, stream panel, smoke | new address live first; the old keeps forwarding |
| `privacy@`, `legal@` | privacy, cookie, sub-processors, terms, DPA pages; Google verification contact | same; change the legal pages only once the address receives mail |
| `plus@` | `billing.plusSupport`: the Plus plan's "priority support" address shown in billing | owner says where it routes; new alias, the old keeps forwarding |
| `noreply@mail.` | `EMAIL_FROM` (display name and address) | `Seazn Sports <noreply@mail.seaznsports.com>` |

1. **Resend domain, in order:** new zone, then the Resend domain, then inbound routing, then app config. `mail.seaznsports.com`, sending
   only (no inbound code); DKIM and return-path (`send.mail`) SPF/MX as Resend lists them, never copied. The old `partially_failed` `mail.seazn.club` is removed from Resend at day 90 (the zone stays). The new domain is verified at P2a so stg mail can be tested. `hello@` has no product use (owner ruling 2026-11-22): recreate only if still read.
2. **Tracking OFF.** Sign-in links and match-room links are bearer tokens (V470's own comment: "the body is a live credential"); click
   tracking routes them through a redirect host and hurts deliverability.
3. **DMARC.** `_dmarc` on the new zone starts `p=none` with an `rua` mailbox, then `quarantine` after two weeks of reports. The apex SPF
   must list whatever sends as `@seaznsports.com` (owner lists the four apex TXT records on the old zone first).
4. **Warm-up.** A new domain has no reputation; volume is low. Send stg test mail to Gmail, Outlook and Apple first and watch bounce and
   complaint rates in week one. The sender is ONE env, so rollback is `EMAIL_FROM` back.
5. **Inbound.** If the apex MX is Cloudflare Email Routing: rules for support, privacy, legal, plus on the new zone to the same
   destination; the old zone's rules stay. If a mailbox provider: new MX plus aliases. The reply path from support@ (send-as) is
   an owner answer.
6. **Webhook.** The Resend route verifies ONE secret (`resend/route.ts:105-106`), so a second endpoint with its own secret would be refused. Editing the webhook's URL in place (same secret, no code) has a gap: events delivered while the URL and the serving host disagree are retried or lost. Do it in a quiet moment (P4), or first make the route accept a comma list like the Stripe route's. Legal pages, dictionaries, help and blog change in the code PRs; the privacy page is read by Google's reviewers, so its text and addresses ship with the P4 flip, which waits on the verification decision (row 12).

## 7. Third parties: owner-only checklist

Order rule: ADD new before REMOVE old. Old entries stay (the redirect is indefinite); only the Android-exemption decision waits for day 90. "P2a" and "P4" are the per-environment flip
commits (ruling k), "B2" to "B4" Window 2 (section 11). "Stg" = staging / test mode, done before prod. Every external edit has a revert line in the reverse checklist below.

| # | Service | Exact item | Change | When | Risk |
|---|---|---|---|---|---|
| 1 | Registrar | `seaznsports.com` registration and auto-renew; **`seazn.club` stays registered, auto-renew ON** (ruling b) | register or confirm; nameservers to Cloudflare | P0 | a missed renewal of the old domain breaks all paper |
| 2 | Cloudflare | new zone `seaznsports.com` (same account) | add: apex and `stg` (proxied to Fly), `_fly-ownership` (prod, stg), `_acme-challenge`, `g`, `n` (or drop, row 15), mail records | P0 | wrong SSL mode gives a loop; copy the old zone's mode |
| 3 | Cloudflare | **zone config does not migrate**: the origin-stamp Transform Rule (`x-seazn-origin-secret` = `CF_ORIGIN_SECRET`), security level, Browser Integrity, WAF custom rules, cache rules for `/help` and `/blog`, Redirect/Page Rules (incl. `www`), Email Routing | export from the old zone, recreate on the new one with the SAME secret value | P0, before P2a | **without the stamp, `CF-Connecting-IP` is not believed and every per-IP limiter sees a Cloudflare edge address: shared buckets, mass 429** |
| 4 | Fly | certs `seaznsports.com`, `stg.seaznsports.com` (+ `games.` if live) on `seazn-club-prod` / `-stg`; keep the old certs | `fly certs add` | P0 | cert issuance waits on DNS |
| 5 | Cloudflare Turnstile + Fly secret | widget allowed hostnames and `TURNSTILE_HOSTNAMES` (exact-match list; an unlisted host fails closed, `turnstile.ts:88-93`, `:152`) | add the new hosts next to the old | P2a stg, P3 prod, before the first sign-in on that host | widget error 110200; sign-in and registration refused |
| 6 | Fly secrets (names only) | `EMAIL_FROM`, `EMAIL_REPLY_TO`, pinned `GOOGLE_REDIRECT_URI`, `YOUTUBE_REDIRECT_URI`, `LICHESS_REDIRECT_URI` if set, `TURNSTILE_HOSTNAMES`, `SEAZN_VIDEO_ORIGINS` | set with the per-environment flip; **`fly secrets set` is not undone by redeploying a release** | P2a stg, P4 prod | an unset pin silently keeps the old URI |
| 7 | GitHub | `CLOUDFLARE_ZONE_ID` is ONE zone; `INDEXNOW_ORIGIN` | second zone-id secret at P3, purge both zones (`prod-cdn-purge.test.ts` pins the step); `INDEXNOW_ORIGIN` and the script literal in the P4 commit only | P3, P4 | a stale `/help` on the new host; an early `INDEXNOW_ORIGIN` submits a host that does not serve |
| 8 | Stripe, stg (test mode) | webhook endpoints (account and connected scopes) | add the `stg.seaznsports.com` URLs, then remove the old | P2a | duplicate deliveries are idempotent in the route; verify |
| 9 | Stripe, live | endpoints (1) and (2) | add 2 new endpoints, append their secrets to `STRIPE_WEBHOOK_SECRET` (comma list, no code); the old pair stays | P3 | compare event lists |
| 10 | Stripe, live | domain half: business URL, support URL and email, customer-portal return URL, Connect OAuth redirect URIs, Checkout success/cancel allow-lists, **Payment Method Domains (Apple Pay and Google Pay on the new domain; Embedded Checkout's CSP is at `proxy.ts:166`)**; brand half: business and account display name "seazn.club", Checkout branding, portal name, statement descriptor. Payment Method Domains is NOT verified against the account | domain half at P4, brand half at B4 | P4, B4 | low; a missing payment-method domain hides wallet buttons |
| 11 | Resend | domain `mail.seaznsports.com`; webhook URL (**one secret, a gap on edit**: section 6); From display name inside `EMAIL_FROM`; delete `mail.seazn.club` | section 6; mail already sent keeps the old name | P2a verify, P4 URL, day 90 delete | deliverability |
| 12 | Google Cloud | OAuth consent screen: **app name**, authorised domains, home page, privacy URL, redirect URIs (`/api/auth/google/callback`, `/api/youtube/connect/callback`), JS origins | P3: ADD the new authorised domain, redirect URIs and origins only (non-breaking). B4: app name, home and privacy URL in ONE edit (section 9.4) | P3 add, B4 edit | **the YouTube-scope verification is the owner's own review in progress: changing the app name, domain, home page or privacy URL can restart or fail it, and a redirecting home page can fail a reviewer's check.** Recommendation: take P4 after approval. If the owner cannot wait, keep `/` and `/legal/privacy` exempt from the redirect (two more exempt paths) until the B4 edit |
| 13 | Search Console, Bing, IndexNow | section 10 | owner-only; about 30 minutes; Change of Address is irreversible: the LAST step | P4, week 2 | none |
| 14 | Lichess | OAuth is PKCE with no client secret (`LICHESS_CLIENT_ID`); the redirect URI and the User-Agent name the host and brand; the app name Lichess shows is the owner's to check | User-Agent in code; redirect URI built from the origin; confirm no registration change | P2a stg round trip | a redirect-URI mismatch blocks online chess linking |
| 15 | PostHog | a managed reverse proxy is per domain: new `g.` (prod) and `n.` (stg) CNAMEs with PostHog's new targets; project "authorized URLs" (toolbar, replay, web analytics); dashboards or filters pinned to `$host = seazn.club`; project name. In code `NEXT_PUBLIC_POSTHOG_API_HOST` (a build arg in both fly tomls; unset falls back to the same-origin `/ingest` rewrite, `next.config.js:121-153`), `NEXT_PUBLIC_POSTHOG_KEY`/`_HOST` unchanged, no `cross_subdomain` setting. **OPTION (not a decision):** drop the `g.`/`n.` hosts and use the existing `/ingest` rewrite: fewer DNS records, at the cost of ad-block resilience | create the proxy first (P0), then flip the build arg with the per-environment commit; the project and its flags (`online-chess` is project-scoped) survive | P0 create, P2a/P4 flip | the cookie is host-bound: anonymous ids reset once and `$host` changes mid-series: a day of noise in "new users" |
| 16 | Revshare | advertiser program domain and conversion/landing links (dashboard); the code sets `data-domain=".seazn.club"` (30-day cookie). `REVSHARE_ORIGIN` in `proxy.ts` is `https://www.revshare.so`, their script host, not ours | change the code and the program setting together | P4 | affiliates' existing links ride the redirect (query kept); low |
| 17 | Sibling repos, phone app | `seazn.club.compositor` overlay base, `onryde/seazn.club.workflow` cron URLs, contract vendor copies (`$id` and fixtures stay, rule e); the Android app (section 8) | update to the new host | P4 | cron legs hit the exempt `/api` if not updated |
| 18 | Listings, profiles | LinkedIn page (name, URL slug, tagline), social handles, Search Console and Bing property names, email signatures, Stripe invoice footer, Sentry project name (optional) | rename and update the website URL | URLs after P4, names at B4 | a changed LinkedIn slug breaks old shared links |
| 19 | Stripe products | `config/stripe-plans.json`: **9** branded names (lines 9, 61, 77, 90, 103, 116, 133, 152, 168; pinned in `stripe-sync.test.ts`). `scripts/stripe-sync.ts:404-418` runs `products.update` on name drift in every prod deploy (`prod.yml:211`) | renamed in the B2 commit; so the LIVE rename rides the Window 2 prod tag; `stripe:sync` on the sandbox first (standing OK) | B2 | receipts and invoices show the new name from the next payment |
| 20 | Play Console and the app | store title, short and full description, screenshots, feature graphic, the app name string in the binary (section 8) | new listing text; one build for the host (P4) and one for the name (B4) unless Window 2 follows within one Play review | P4, B4 | the app source is not in this repo; a second Play review |
| 21 | Design | new wordmark art (SVG master and PNG/WebP exports, section 9.3) | owner supplies, or confirms "keep" | before B3 | blocks B3 only |
| 22 | **Bunny Stream** (Seazn-hosted replay, `REPLAY_DRIVER=bunny`) | library Allowed Referrers / hotlink protection (read in code: the CDN download sends `Referer: https://<first SEAZN_VIDEO_ORIGINS host>/` and "a file needs the CDN token AND an allowed Referer", `replay-bunny.ts`); any embed-domain allow-list (inferred from `bunny.live.test.ts`, owner to confirm); the library webhook URL to `/api/webhooks/bunny-stream` (route exists; destination inferred). NOT host-bound: `BUNNY_STREAM_*` ids and keys, `BUNNY_TOKEN_KEY` (signed `bcdn_token`), the embed host `iframe.mediadelivery.net` in the CSP | ADD `seaznsports.com` (and `stg.`) as an allowed referrer, keep the old; THEN set `SEAZN_VIDEO_ORIGINS`; re-point the webhook URL | P3, before P4 | **Seazn-hosted is ON in prod: without the referrer, replays 403 on the new host** |
| 23 | **Cloudflare Stream** and live notifications (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_STREAM_TOKEN`, `CLOUDFLARE_LIVE_WEBHOOK_SECRET`) | (a) playback `allowedOrigins` = `SEAZN_VIDEO_ORIGINS` (`seaznVideoOrigins()`, applied when a live input is created: `ingest-cf.ts`, `destination.ts`, `start.ts`); inputs and recordings already created likely keep the OLD list (inferred, owner to confirm); (b) the account's Notifications policy `stream_live_notifications` has a webhook destination to `/api/webhooks/cloudflare-stream-live`, one policy per account, secret verbatim in `cf-webhook-auth` | (a) new host FIRST, old kept; re-apply to existing inputs or accept that old recordings play only on the old host; (b) add a second destination (or edit the URL; the secret is unchanged) | P3 | a missed (b) loses live connect/disconnect events; a missed (a) is a 403 on playback |
| 24 | **RealtimeKit** (`REALTIMEKIT_API_TOKEN`, `_APP_ID`, presets) | `REALTIMEKIT_BASE_URL` is Cloudflare's API base, not ours; the route `/api/webhooks/realtimekit` exists, so its destination URL (and any allowed origin) in the RealtimeKit app is host-bound (inferred, owner to confirm) | re-point or add the new URL | P3 | external-play video events stop arriving |
| 25 | **Supabase, Sentry, OpenRouter, Redis** (checked in code) | Supabase: Realtime and public Storage by URL only (`persistSession: false`, no Supabase Auth sign-in in `apps/web/src`), so Auth Site URL and Redirect URLs are unused; a project CORS or allowed-origins setting, if any, must list the new host (inferred); `stripe-sync` stays. Sentry: the DSN is not host-bound; no `allowUrls` or `tunnelRoute`; `tracePropagationTargets: []` (`sentry-browser-sdk.ts:77`) is empty, so not host-bound; check the project's Allowed Domains and any alert or uptime monitor naming the host; project and org display names follow the brand (slugs `SENTRY_ORG`/`SENTRY_PROJECT` stay). OpenRouter: requests send no `HTTP-Referer` or `X-Title` (`openrouter-provider.ts:26`): no binding. Redis: provider unknown, no domain | owner glance only | P3 | none expected |
| 26 | **Login and recovery addresses** | every service login or recovery address on `@seazn.club`: GitHub, Stripe, Cloudflare, Google Cloud, Play, Fly, Supabase, Resend, PostHog, Sentry, Bunny, Revshare, the registrar | audit, then move each to an address off `@seazn.club` | Window 1, and BEFORE any lapse of the old domain, ever | a lapsed or mis-routed domain takes the recovery path of every account with it |

**Env and secret names that carry the origin** (names only, read from code; set on Fly, GitHub or Cloudflare): `OAUTH_BASE_URL`, `NEXT_PUBLIC_BASE_URL` (a BUILD arg, baked at build),
`NEXT_PUBLIC_POSTHOG_API_HOST` (build arg), `GOOGLE_REDIRECT_URI`, `YOUTUBE_REDIRECT_URI`, `LICHESS_REDIRECT_URI`, `EMAIL_FROM`, `EMAIL_REPLY_TO`, `STAFF_ALERT_EMAIL` (an address; inferred,
if on the old domain), `INDEXNOW_ORIGIN` (workflow), `TURNSTILE_HOSTNAMES`, `CDN_PURGE_URL` (per-zone purge endpoint; inferred to hold the zone id), `CLOUDFLARE_ZONE_ID` (GitHub), cron `BASE_URL`
(wrangler), and **`SEAZN_VIDEO_ORIGINS`** (bare hostnames, comma list; found by this read, not in the first inventory: first host = the Bunny Referer, all = Cloudflare `allowedOrigins`; new
first, old second). `STREAM_INGEST_HOST` is a no-op (the rewrite was removed 2026-10-10, `ingest-cred.test.ts:2,51-56`, `capture-get.test.ts:633-650`): not an origin to move. `BLOG_SEO_BASE` is a
CI test variable at localhost. `CLOUDFLARE_CACHE_PURGE_TOKEN` and `CF_ORIGIN_SECRET` are per-zone (rows 3, 7).

### Reverse checklist (value to restore; "owner" unless named; record every old value in the flip PR before changing it)

| Rows | Revert | By |
|---|---|---|
| 1 to 4 | delete the new records and certs; the old zone and certs were never touched | owner |
| 5, 9, 22, 23 | remove the ADDED hostnames, endpoints, referrers and destinations; the old ones still stand | owner |
| 6 | `fly secrets set` the recorded old values (`EMAIL_FROM`, `EMAIL_REPLY_TO`, the three redirect pins, `TURNSTILE_HOSTNAMES`, `SEAZN_VIDEO_ORIGINS`); a release redeploy does not | owner or orchestrator |
| 7, 13 | drop the second zone-id secret; sitemap submissions are harmless; **Change of Address cannot be undone**: do it last, after week 2 | owner |
| 8, 10, 14 | Stripe test endpoints and the business profile back to the screenshotted values; nothing registered at Lichess | owner |
| 11 | webhook URL back to `https://seazn.club/api/webhooks/resend` (same secret); `EMAIL_FROM` back | owner |
| 12 | remove the ADDED entries; after B4, restore app name, home and privacy URL from the screenshot (verification may restart: not reversible in effect) | owner |
| 15, 16 | restore the build arg and the program domain; keep the old proxy CNAMEs; delete the new ones | owner |
| 17 | revert the sibling commits; **`wrangler deploy` of the previous `wrangler.json`** (not undone by a web release) | orchestrator |
| 18, 20 | previous listing text, names and privacy URL; the old build stays on its track until replaced | owner |
| 19 | revert the B2 commit; the next prod tag's `stripe:sync` renames the products back | orchestrator |
| 24 | RealtimeKit webhook URL back | owner |

### Ordering constraints

1. The new zone is authoritative (records resolving) before any Resend verification or Fly cert: both read DNS. `mail.seaznsports.com` is verified end to end (DKIM, SPF, DMARC, a test send) before `EMAIL_FROM` changes.
2. Stripe endpoints are ADDED in P3, BEFORE the redirect goes live in P4; the Resend URL is edited in P4 in a quiet moment.
3. Turnstile hostnames before the first sign-in on a host (P2a stg, P3 prod). Zone-config parity (row 3) before P2a and again before P4, with the SAME `CF_ORIGIN_SECRET` value.
4. Google: the new domain verified in Search Console and listed as authorised before a new redirect URI is used; app name, home and privacy URL in ONE edit at B4.
5. The PostHog proxy CNAME is healthy before the build arg flips; the second purge secret exists before the first prod deploy that serves the new host. The Bunny referrer (row 22) and the Cloudflare
   notification destination (row 23) come BEFORE the release that sets `SEAZN_VIDEO_ORIGINS`. Change of Address is the last step: after the 302 is promoted to 301 and has run a week.

## 8. Android app (Play Store)

Facts read from the repo. The app is `com.seazn.capture` (staging build `.dev`); the store URL is `PLAY_STORE_URL` in `lib/app-store.ts`
(play badge, JSON-LD, app-fallback page). `assetLinksFor(origin)` in `lib/assetlinks.ts` matches EXACT hostnames: `seazn.club` lists
`com.seazn.capture` with three Play app-signing SHA-256s, `stg.seazn.club` the `.dev` package with the debug key, every other host
`[]`; `app/.well-known/assetlinks.json/route.ts` serves it for `siteOrigin()`, no redirect. The app source is NOT in this repo.

- **Verified app links are OFF on `seaznsports.com` until the switch lists the new hostnames.** P1 W1 replaces the hostname `switch`
  with the production host from `siteOrigin()` and the `stg.` prefix for the dev package. `assetlinks.test.ts` moves with it: packages and
  fingerprints stay typed from the spec, new-host rows and a lookalike row are added, and the debug key must still never appear on prod.
- **The binary bakes the host and the name.** The manifest intent-filters (host `seazn.club`), the API base URL, the app name string and
  any deep-link or scheme config live in the app repo, so a NEW BUILD plus a Play release (review takes days) is needed for the app to open links on the new host and
  call the new API. Installed old builds keep calling `seazn.club`. Not a cutover gate: until the release, new-host links open in the
  browser. If the app or its link files are not live in a given environment, nothing to do there; if live, update in the same cutover. The app NAME string needs a second build at B4 unless Window 2 follows within one Play review (Recommendation; cost if wrong: a second review, days).
- **So the redirect has two exemptions (ruling g).** `/api/**` and `/.well-known/assetlinks.json` answer on the old host with 200 and no
  redirect (Android's check does not accept one) for as long as an old build is in use. With no customers those are the owner's devices
  and testers; day 90 decides whether to retire this exemption (the redirect stays). Tests: both paths answer 200 on the old host, never 3xx; every other path redirects (section 12, test 2).
- **The assetlinks route takes no request** and returns `assetLinksFor(siteOrigin())` (`app/.well-known/assetlinks.json/route.ts`): after P4 the exempt old host serves the NEW-origin list. That is
  correct for Android, which checks the statement content (package, fingerprints), not the serving host (inferred). Test 9 asserts the route output and the pure function's answer separately.
- **Owner-only, Play Console** (app-signing keys do not change with the domain; the three SHA-256s stay): the store listing website; the privacy policy URL (must be a live page: switch it to the new domain's
  `/legal/privacy` right after cutover, the old URL redirects meanwhile); the developer contact email if it is `@seazn.club`; the Data
  safety and app-content forms where they quote a URL; the dev build's staging host.
- **Pending Android work, sequencing.** The "Open in app" phone test (its ship gate, `2026-11-25-open-in-app-web-design.md`) and the
  Android `/score/*` app-link follow-up (mobile repo, hall-TV plan 2026-12-06 line 188) should be done AFTER the domain change, on the
  new host, so the intent-filter and the test are done once. Recommendation; if wrong, the phone test repeats on the new host.
- **iOS:** none found (no iOS app, no `apple-app-site-association`, `applinks`, App Store or TestFlight reference in `apps/web` source or public).

## 9. Brand rename: "Seazn Club" to "Seazn Sports"

Window 2 (ruling j): B1 wire `BRAND_NAME` and `{brand}` through the files (inert, still "Seazn Club"), B2 flip (value, copy, "fit to budget" edits, Stripe names, tests; stg at merge, prod at the Window 2 tag),
B3 assets (owner art), B4 off-repo (9.4); separate PRs per area so a regression bisects.
Help, blog and marketing follow the product in the same PRs (AGENTS.md docs-follow-product; load the skill before each PR).

### 9.1 Footprint (measured: tracked files, excluding docs, design, .claude and lockfiles)

The phrase "Seazn Club", case-insensitive: **182 files** (118 source, 64 test/e2e/smoke); case-sensitive 180 files, 762 lines.

| Area | Files | Notes |
|---|---|---|
| `apps/web/src/app` | 43 | legal pages (privacy 12 lines, terms 7, DPA 4, cookie, sub-processors), help page, OG images, layout titles |
| `apps/web/src/lib` | 29 | `seo-meta.ts` (`BRAND`), `blog-seo.ts`, `help-seo.ts`, `email.ts` From name, Lichess User-Agent, `feature-copy.ts` |
| `apps/web/src/dictionaries` | 24 (6 per locale) | 392 lines, 98 per locale; key `app.name` already holds it (declared in `i18n-keys.ts`, read by no code) |
| `apps/web/src/components`, `server` | 24, 16 | logo `alt="Seazn Club"` (nav, night stage, `/me`, quick match), JSON-LD, PDFs, OG, `doc-render.ts` |
| `apps/web/content` help 21, blog 2; `e2e`, `scripts` 11 | 34 | copy and expectations |
| `public/brand` 4; `db/migration` 2 (history, stays) | 6 | README and 3 print SVGs whose `<text>` is SEAZN CLUB |

| other | 6 | `config/stripe-plans.json`, its test `stripe-sync.test.ts`, `site.webmanifest`, `README.md`, `openapi/v1.json`, `.env.example` |


Variants: `SEAZN CLUB` 10 files; "the Seazn Club" 33 files / 61 lines; the possessive in 3 files (privacy and terms pages, `privacy-youtube.test.tsx`), written `Seazn Club&apos;s` in JSX, so a plain
"Club's" grep misses it; "Seazn club", "SeaznClub", `Seazn&nbsp;Club` and a line-wrapped "Seazn / Club" none (checked). Product names that carry
the brand: "Seazn Club Mobile App" (JSON-LD, dictionaries, Play badge line), 9 Stripe product names (`stripe-plans.json:9,61,77,90,103,116,133,152,168`).
The domain printed as a name (`seazn.club` in copy): section 2. The short brand "Seazn" alone (863 files: "Seazn credits" 101 files / 242 lines, "Seazn Demo",
"Seazn Hosted") stays (ruling h). Brand strings in code are each their own literal today (`layout.tsx`, `seo-meta.ts` `BRAND`, `blog-seo.ts` x2, `help-seo.ts`, `json-ld.tsx`, `opengraph-image.tsx`, the `llms.txt` H1 pinned by its test, `site.webmanifest`, `email.ts:106`, `oauth.ts:94`, SVG `aria-label`s). ICS `PRODID`/`UID` carry the domain, not the name (section 4).
**Legal entity.** The privacy page defines `Seazn Club ("we", "us")` as the operator and data controller and names no registered company, number or
address (no Ltd, LLC, GmbH, B.V. or company number found in the legal pages). Whether a registered entity or trading name must change (registry, bank, Stripe legal name, VAT) is an
OWNER decision; this spec invents none, and the legal pages change only the brand phrase.

### 9.2 Rules

1. Only the phrase changes ("Seazn Club", `SEAZN CLUB`, "the Seazn Club"). NEVER replace the word "club" alone: chess club, club tier, org
   types, the club concept, plan names, identifiers, routes (`/clubs`), flags, db enums. Stays: `@seazn/engine`, the GitHub org `seazn-club` and
   repo names, `onryde`, Fly app names, package and npm names, `com.seazn.*`, `seazn_session`.
2. One source: `BRAND_NAME` in `lib/site-config.ts` (client-safe; "Seazn Club" until the B2 flip, "Seazn Sports" after) for strings built in code; dictionaries use the existing
   `app.name` key and the `{brand}` parameter (the 3 `brand: "seazn.club"` sites move onto it); Stripe product names stay data in
   `config/stripe-plans.json`. Titles, SEO, JSON-LD, OG, PDFs, legal pages and the Lichess UA (`${BRAND_NAME} (${siteOrigin()})`) import it.
3. Guard: the domain guard's walker gets a second pattern, `seazn club` case-insensitive, failing outside the same allow-list (`docs/**`,
   `design/**`, `.claude/**`, `db/migration/**`, `lib/legacy-host.mjs` + test, markers, as in section 4).
   It reports `scanned` and hits; the PR reports the count replaced per locale (en, es, fr, nl: equal, derived from the keys, not typed) and
   the guard finds 0 left. A locale-parity test asserts every key whose en value holds `Seazn Sports` holds it in es, fr and nl. 
4. Locales. The brand is never translated or inflected: es, fr and nl carry "Seazn Club" verbatim today (98 lines each), so "Seazn Sports" goes in verbatim, and no elision or gender change appears (fr "de/à", es "en", nl "bij" precede "Seazn"; es "la Seazn Club Mobile App" agrees with "App"). Review list per locale: the 61 "the Seazn Club" lines, the possessive in 3 files (`&apos;s`; "Seazn Sports's" or a rephrase) and the 10 uppercase uses. The Google-wording tests (`privacy-youtube.test.tsx` and siblings) keep their sentences with the new brand.
5. **Fit to budget** ("Sports" is 2 characters longer). Three marketing descriptions cross `DESC_MAX` 160 and would fail `marketing-meta-budget.test.ts:12`: fr `product.sponsoring.meta.description` 160 to 162, es and nl
   `product.remote.meta.description` 159 to 161. Eight blog suffixed titles cross `BLOG_TITLE_MAX` 65 (`blog.ts:28`): `player-roster-entrant`, `knockout-match-ends-level`, `page-playoff-and-stepladder`,
   `how-to-live-score-a-match-on-a-phone`, `clinched-or-eliminated`, `joining-a-league-late`, `how-to-run-a-badminton-league`, `forfeits-and-walkovers-by-sport` (64 or 65 to 66 or 67); they lose the suffix
   (`blog-seo.ts:41-45`), no test fails. B2 shortens each by 2 or more characters, owner reads the copy.

### 9.3 Assets (viewed by the spec's author; the owner still confirms by viewing)

| File | What it shows | Used by | Action |
|---|---|---|---|
| `public/logo-wide.png`, `logo-wide-night.png` 800x280; `logo-wide-nav.webp`, `logo-wide-night-nav.webp` 309x108 (webp not viewed) | wordmark "SEAZN CLUB", lime line, red ball (night = cream) | `marketing-nav.tsx`, `nav.tsx`, `me/page.tsx`, `night-stage.tsx`, `quick-match/home.tsx` | new art |
| `public/brand/seazn-logo-night-tight.png` 678x156 | the night wordmark cropped | overlay watermark, hall-TV mark (`lib/seazn-logo.ts`) | new art |
| `public/brand/seazn-logo-print{,-cream,-mono}.svg` + three `-4k.png` 4096x1700 | `<text>SEAZN CLUB</text>` in Anton, tagline | print (shirts, banners) | owner art; an agent may draft the SVG text swap for approval (12 letters for 10: the 1360 line and the ball at x=1440 are sized to the old word); PNGs need Anton |
| `public/affiliates/kit/logo/seazn-club-logo-for-{light,dark}-backgrounds.png` 4096x1700 (`lib/affiliate-kit.ts:74-75`) | the wordmark (by name; not viewed) | affiliate kit page and downloads | new art, KEEP the filenames (hotlinks; only pixels change) |
| `public/affiliates/kit/share/seazn-share-*.png` + thumbs (8), `kit/posters/*.webp` (3), 3 `.mp4` | `seazn-share-club.png` viewed: carries the SEAZN CLUB wordmark (its "SEAZN DEMO CLUB" is the demo org's name: stays); posters and videos not viewed | kit page, affiliates | re-export in B3; keep filenames |
| `lib/app-fallback-assets.ts:4,12` (base64 of the night wordmark, pinned byte for byte to `brand/seazn-logo-night-tight.png` by `app-fallback-page.test.ts:145`) and `components/v2/open-in-app.tsx:70` (`alt="Seazn Club"`) | the night wordmark | the Open-in-app fallback page | regenerate the base64 from the new PNG in the asset PR, or the test reds |
| `logo-square.png` 512, `apple-touch-icon.png` 180, `icons/icon-*.png` (11), `favicon.ico` x2 | ball and line on a night tile, no letters | app tile, favicons, QR centre (`SEAZN_QR_LOGO_PATH`) | keep |
| `badges/google-play-*.png`, `stripe/powered-by-*.svg` | third-party artwork | | keep |

Provisional ruling i (cost if wrong in section 1): keep the MARK; the wordmark files need new art from the owner, agents cannot redraw it. QR codes
need no regeneration: the centre is the text-free tile. OG and share images draw the brand as text in code (`server/og/*`): no raster to replace.
**Baked-in text no grep can see:** `public/marketing` (58 webp), `public/help` (114 webp), `public/affiliates` (22: 3 mp4, 6 png, 13 webp),
`public/blog-art` (2 svg), and any capture showing the nav wordmark or brand copy. Screenshot audit: list every capture that shows the nav or footer
wordmark, a store or share screen, or brand text; re-shoot after the new nav art ships (`scripts/help-shots.ts` for help; marketing captures with
their capture specs).

### 9.4 Off-repo surfaces (owner-only rows 10, 11, 12, 14, 15, 18 to 21 and 25 in section 7)

**Google caution:** changing the consent-screen app name re-triggers brand verification, and the privacy text must name the same app: change app name and domain in ONE edit, after the YouTube approval or as one submission (row 12). **Play:** title, descriptions, screenshots, feature graphic and the binary's app name string change with the Window 2 build (section 8). Stripe account names are dashboard steps; product names flow from code via `stripe:sync` (row 19). Cloudflare, Fly and GitHub display names are cosmetic.

## 10. Search engines (owner-only account steps)

Agents cannot log in to Search Console or Bing; every step is the owner's, about 30 minutes in all (small equity, no customers: cheap hygiene, not a programme).

1. **Google Search Console.** Add `seaznsports.com` as a Domain property (DNS TXT in the NEW Cloudflare zone; both zones are in one account,
   about 10 minutes). Keep the old property and its verification TXT in the old zone for as long as the redirect runs (indefinitely): deleting the TXT loses Change of Address. Submit `https://seaznsports.com/sitemap.xml`. Once the 302s are promoted to 301 (week 2), run Change of Address (old property to new): optional, 5 minutes, IRREVERSIBLE, so the last step of the domain programme.
2. **Bing Webmaster Tools.** Add the new site (import from Search Console, or a DNS CNAME/TXT), submit the sitemap, use Site Move, re-run Site
   Scan on the new host. The last scan flagged a missing H1 on `/login`, `/login?tab=signup` and the kiosk present page, 4xx on
   `/cdn-cgi/l/email-protection`, and `/api/auth/google` blocked by robots; PR #1411's robots change fixes the last, but it is not in this base
   (6dc9d47d58): confirm it is on main by P4, otherwise carry it. After cutover submit key URLs on the NEW host; the pending `/en/sports/chess`
   submission goes to the new host, not the old.
3. **IndexNow.** The key file is `public/<key>.txt`, served at the new host root with no change. `INDEXNOW_ORIGIN` (`prod.yml:256`) and the `PRODUCTION_ORIGIN` literal in `scripts/indexnow-submit.ts` change together in the P4 commit (its `refusal()` requires them equal; never earlier); ping once after cutover.
4. **Brand effect.** The rename changes every `<title>`, `og:site_name` and JSON-LD name, so expect a re-crawl; no action beyond a bumped sitemap `lastmod`.
5. **Old host.** The redirect is a host swap keeping path and query (section 5). The old `robots.txt` must NOT disallow crawling (crawlers
   must see the 301s): it redirects with everything else, and the old sitemap is not served separately. Test 2 holds both rows.

## 11. Phases, gates, rollback

Window 1 (domain), then Window 2 (brand). A release redeploy reverts neither Fly secrets, the cron Worker nor any external edit: every rollback cell names them (reverse checklist, section 7).

| Phase | Work | Who | Exit criteria | Rollback |
|---|---|---|---|---|
| **P0** buy and zone | rows 1 to 4 and 15 (create); new records; Fly certs; zone config copied | owner | `curl -I` on `seaznsports.com` and `stg.seaznsports.com` returns the app with a valid cert; product unchanged | remove the new records |
| **P1** code, INERT | W1 `site-config`, `siteOrigin()` collapse and the no-production-default assertion, `legacy-host.mjs` and `redirects()` (built only for a new-domain build), `assetlinks.ts`; W2 the 17 literal URL builders, `blog-links.ts`, the five fallbacks; W3 host text through tokens; W4 test, e2e and smoke codemod onto the constants; W5 the `fly.toml` pin test and non-flipping config; W6 the guard with its minimum and canaries | agents (`implementer-sonnet`, `reviewer-sonnet`; one Opus whole-branch review) | scoped vitest paths green (JSON reporter, counts pasted), tsc and lint on touched files, never the full suite locally; guard green; **the resolved origin, mail and brand values are unchanged: nothing flips** | revert the wave; no environment changed |
| **P2a** stg flip | ONE commit: `fly.stg.toml` origin and build args, `wrangler.json` stg `BASE_URL`; stg secrets (row 6); stg Turnstile ADD (row 5); Stripe test endpoints (row 8); Resend domain `mail.seaznsports.com` verified (row 11); Lichess stg (row 14) | one agent for the commit; owner for dashboards | stg serves `stg.seaznsports.com`; stg sign-in passes Turnstile; Google, Lichess and Stripe test round trips (section 12, test 7) | revert the commit and restore the stg secrets (reverse list) |
| **P2** email | inbound routing and aliases; prod Resend sender; stg test mail | owner + agent | stg mail lands at 3 providers, passes DKIM/SPF/DMARC, links point at `stg.seaznsports.com`; an inbound test reaches the mailbox | `EMAIL_FROM` back |
| **P3** prod ADDs, ONE window | the ADD half of rows 5, 9, 12 (authorised domain and redirect URIs only), 22 to 25 and the second purge secret | owner does dashboards; agents run the specs | section 12 green on stg; ONE full e2e run by the orchestrator (the integration point); Google decision taken (row 12) | remove the added entries; old ones still stand |
| **P4** prod flip + redirect | ONE commit and tag: `fly.toml`, `wrangler.json` prod, `prod.yml:256`, the indexnow literal, `openapi:gen`, prod secrets (row 6), the redirect list built (302); rows 10 (domain half), 13, 16 to 18; Resend URL in a quiet moment; Android host build submitted (section 8) | orchestrator + owner | section 12 on prod: canonical, sitemap, QR, mail, webhooks (24 h of green deliveries), no 429 spike; old links redirect | redeploy the previous release AND restore secrets, the cron Worker and external edits per the reverse list |
| Day 7 | promote 302 to 301; then Change of Address (row 13) | agent + tag; owner | a week of green, no complaint | revert the status (clients that cached a 301 keep it: why week one is 302) |
| Day 90 | owner decides whether to retire the Android `/api` and assetlinks exemption | owner | written decision | n/a |
| **B1** wire | `BRAND_NAME` and `{brand}` through the 182 files; inert, still "Seazn Club" | agents | guard rule; counts per locale equal; scoped specs | revert |
| **B2** flip | one commit: the value, 3 marketing and 8 blog "fit to budget" edits, Stripe names (row 19), legal, help, blog, marketing; prod at the Window 2 tag. No prod tag between the B2 merge and that tag | agents; owner reads es, fr, nl | counts replaced per locale equal, guard finds 0 left; screenshots at 1280, 320, 768 | revert the commit; `stripe:sync` restores names at the next tag |
| **B3** assets | owner art (row 21); the asset PR; captures re-shot (section 9.3) | owner + agents | images exist and DIFFER (hash); the audit list is closed | revert the PR |
| **B4** off-repo | Google app name, home and privacy URL in ONE edit; Play listing and build; Stripe brand half, LinkedIn, Sentry, PostHog names | owner | rows 10 (brand half), 12, 18, 20 | reverse list |

### Landing order (the codemods collide with in-flight work)

The main checkout carried 40 or more uncommitted help, blog, marketing and i18n-test modifications (git status snapshot at session start; not re-measured: that checkout is off-limits). A ~340-file domain
codemod plus 182 brand files touch the same dictionaries and content. Plan: the owner lands or parks in-flight edits before P1; each codemod PR is cut from fresh `main`, reviewed and merged within a day, one
at a time; in-flight branches are rebased AFTER a codemod lands; a docs-follow-product PR on the same dictionaries waits for B2.

## 12. Test plan (proven by driving the product)

Scope (ruling m): happy-path tests for new work, the repo-wide guard with canaries; no mutation checks, no lookalike-host sweeps. Every sweep reports how many items it checked; zero is a failure,
and a floor is never derived from the code under test. Expected values come from the declared constants (`SITE_HOST`, the dictionaries), never retyped.

| # | Proof | How | Anti-vacuity |
|---|---|---|---|
| 1 | No old name, no old brand | `legacy-domain-guard` (section 4) | `scanned` at or above the minimum recorded at P1; every named canary scanned; marker count equals the pinned number (14 `$id` lines); positive and negative self-test pairs |
| 2 | Redirect map | unit test through Next's own matcher (precedent `public-hub-redirect.test.ts`), one row per (host, path): `/`, `/en/pricing`, `/help/x`, `/live/o/c/d?tab=standings`, `/s/K7QX`, `/tv/CODE`, `/r/SZ-4F7K-2Q9D`, `/score/dl_x`, `/app/score`, `/embed/divisions/x/standings`, `/robots.txt`, `/_next/static/x.js`, `/favicon.ico`, and `/shared/o/c/d` (ONE hop, straight to `/live/...`); hosts apex, `www.`, `stg.`, `games.`, an unknown `*.seazn.club`; exempt `/api/v1/x` and `/.well-known/assetlinks.json` match no rule; the NEW host with a forged `x-forwarded-host: seazn.club` matches nothing; no `Location` equals its request URL | rows reported; week-one status is 302 with no cache lifetime; promotion flips one constant to 301 |
| 3 | Served redirect | a prod build and a raw `node:http` request with `Host: seazn.club` (fetch cannot set Host): status, `Location`, `/api` untouched; the forged-header case | one assertion per row, count reported |
| 4 | Canonical and SEO on the new host | every `<link rel=canonical>`, hreflang alternate, `og:url`, JSON-LD `url`, `robots.txt` Sitemap line, `llms.txt` and RSS starts with `siteOrigin()` and carries no old host; the sitemap `<loc>` count equals the count enumerated from the route and content sources, not the sitemap's own | pages, alternates and `<loc>`s counted |
| 5 | Emails | render every exported template kind in 4 locales: sender domain, Reply-To, every `href` on the new host, footer | denominator = the exported template kinds (more than 0 and equal to the number pinned at P1; today 75 exports in 44 files under `lib/email-templates`, kinds still to be listed), NOT the 735 `emails.json` keys (65 prefixes); the render fixtures are costed at P1 |
| 6 | QR | decode (`jsqr` is already a dependency) the poster PDF QR, the `r/[ref]` ticket QR and the TV scoring QR minted after the change | decoded host equals `SITE_HOST`; count decoded reported |
| 7 | OAuth and money on stg | Google sign-in, YouTube connect, Lichess link, Stripe Checkout (test card), Connect return, and Apple Pay / Google Pay on the new domain (Payment Method Domains: unverified against the account) | each returns to `stg.seaznsports.com` |
| 8 | Webhooks, rate limits | smoke (`resendWebhookSmoke`, Stripe) against the new host; `client-ip.test.ts` plus a live probe on stg through the new zone | 401 for a bad signature, a signed event accepted; keyed by visitor IP with the stamp, by Fly peer without |
| 9 | App links | pure `assetLinksFor` answers for the new apex, the new `stg.`, the old apex and a lookalike; separately the ROUTE output (it takes no request and returns `assetLinksFor(siteOrigin())`, `route.ts`): on the exempt old host it serves the NEW-origin list, which is what Android checks (package and fingerprints, not the serving host: inferred) | prod lists exactly `com.seazn.capture` with 3 fingerprints (checked count), never the debug key or `.dev` |
| 10 | Brand copy | scoped vitest over dictionaries and the brand guard: replaced count per locale (en, es, fr, nl equal), `Seazn Club` count 0 outside the allow-list, every `Seazn Sports` key in all 4 | counts reported, zero scanned fails; the legal and Google-wording tests keep their sentences; the 3 marketing descriptions pass `marketing-meta-budget.test.ts` (DESC_MAX 160) |
| 11 | Assets and visuals | the nav, footer, `/me`, night stage, overlay watermark, hall-TV mark, OG card, PDF header, manifest and `<title>` render the new name; wordmark files exist and DIFFER (hash); the base64 in `app-fallback-assets.ts` equals the PNG | one screenshot per surface at 1280, 320, 768 (no horizontal scroll); images checked, reported |
| 12 | Seazn-hosted on the new origin | unit: `seaznVideoOrigins()` first host equals `SITE_HOST` in the release env; stg: a hosted replay plays from `stg.seaznsports.com` (no 403) and a live input created after the change lists both hosts | the Bunny referrer is the owner's step: the probe is the proof; counts reported |

## 13. Effort, calendar and risk

**Effort** (working days of focused work, agents and owner together; not elapsed time). Window 1 code (P1, the P2a and P4 commits, review loops, one Opus review): 3 to 4. Window 1 owner config
(rows 1 to 18, 22 to 26: DNS, certs, Resend, Turnstile, dashboards): 2 to 3. Window 2 code and copy (B1, B2: 4 locales, es/fr/nl read, "fit to budget", visual checks at 1280/320/768, docs-follow-product): 3 to 4.
Window 2 assets and re-shoots (B3: new art plus 58 marketing, 114 help, 22 affiliate images and the kit): 2 to 3. Window 2 owner accounts (B4): 1 to 2. Verification, stg walks, the one full e2e, fixes: 1 to 2.
**Total 12 to 18 working days.** **Calendar: 4 to 6 weeks**, set by waits, not work: DNS, cert and Resend verification (hours to two days); DMARC `p=none` for two weeks before `quarantine`; mail warm-up (week one); the 302 week; Google
verification (the owner's review, days to weeks; B4 and, by recommendation, P4 wait on it); a Play review per Android build (days); the owner's wordmark art (open). **Overall risk low to medium** (medium
through the owner-supplied art, the es, fr, nl read-through and the Google edit).

Risks, biggest first.

| # | Risk | Mitigation |
|---|---|---|
| 1 | **Cloudflare zone config does not move.** The origin-stamp Transform Rule, WAF, cache rules, Turnstile hostnames and the purge zone id are per-zone; a miss means mass 429s, a refused sign-in or a stale `/help` | rows 3, 5, 7; parity probe on stg (test 8) |
| 2 | **An environment flips early** (a merge to `main` deploys stg; any `v*` tag deploys prod) | ruling k: P1 inert, one flip commit per environment, the `fly.toml` pin test, no prod tag outside the tag-cut checklist |
| 3 | **Google YouTube verification** restarts or fails if the app name, domain, home page or privacy URL changes mid-review | row 12: ADD at P3, one edit at B4, after approval |
| 4 | **Mail reputation** of a new domain; `mail.` is already `partially_failed` | section 6: verified fresh domain, tracking off, DMARC ramp, stg test sends |
| 5 | **Wordmark art and brand baked into images** no grep can see: the wordmark masters, the kit, 58 marketing, 114 help and 22 affiliate images; art is owner-only | section 9.3 asset table and screenshot audit; the asset PR is last and separate |
| 6 | **Copy in es, fr, nl** (verbatim brand, but a head noun, the JSX `&apos;` possessive or an uppercase use can read wrong; "Sports" is 2 characters longer: 3 marketing descriptions and 8 blog titles cross their budgets) | review list in 9.2 per locale, read by the owner or a speaker; "fit to budget" edits in B2 |
| 7 | **A vacuously green string sweep** (zero files scanned, a pattern that misses `SEAZN CLUB` or `seazn\.club`) | guard minimum, canaries and counts per locale (test 1, 10) |
| 8 | **Seazn-hosted replay 403s on the new host** (Bunny referrer, Cloudflare `allowedOrigins`, `SEAZN_VIDEO_ORIGINS`) | rows 22 and 23 ADD before the release; test 12 |
| 9 | Android app links dark on the new host until a new build ships; old builds need the old API | section 8: exemptions; host build submitted in P4; not a gate |

### Owner-only action list, in order

1. Confirm `seaznsports.com` is registered (auto-renew) and on Cloudflare; **keep `seazn.club` registered with auto-renew ON**; export the old zone's config and list the four apex TXT records.
2. **Audit every service login and recovery address and move each off `@seazn.club`** (row 26); do it before touching mail routing, and before any lapse, ever.
3. Decide the Google path (take P4 after approval, or ADD only), and supply or confirm the wordmark art (row 21).
4. P0: new zone records, Fly certs, PostHog proxy hosts (or drop them), Resend `mail.seaznsports.com`. P2: inbound routing; say where `plus@` goes.
5. P2a/P3: Turnstile hostnames, Stripe test and live endpoints, second zone-id secret, Google ADD, Lichess, Bunny referrer and webhook, Cloudflare notification destination and `allowedOrigins`, RealtimeKit webhook.
6. P4: the flip commit and tag, Resend webhook URL, Stripe domain half, Revshare, Android host build; week 2: promote to 301, then Search Console and Bing (section 10). Window 2: B3 art; B4
   Google name, home and privacy in ONE edit, Play listing and build, Stripe brand half, LinkedIn, Sentry, PostHog names. Day 90: decide the Android exemption.

## 14. Open questions (only those that still block)

1. Is the apex MX Cloudflare Email Routing or a mailbox provider, and how are replies from `support@` sent today (where does `plus@` go)?
2. What are `try.`, `hello.`, `links` and `live`/`live.stg` for, and was `games.seazn.club` ever live? (`live.` is not recreated unless the owner names a use.)
3. YouTube-scope verification: current state, and may P4 and the B4 edit wait for approval (recommended)?
4. Where is the Android app source (Expo?), so its host, app name and `/score` app-link follow-up can be scoped?
5. Logo art: will the owner supply a new "Seazn Sports" wordmark, or keep the old wordmark until art exists (ruling i)?
6. Legal entity: does a registered company or trading name need to change (registry, Stripe legal name, bank, VAT)? The legal pages name none today.

## 15. Review round 1 disposition (32 findings: 2 CRIT, 11 IMPORTANT, 19 MINOR)

Every cited file and line was re-read before use; corrections are marked. "Accepted" = applied as ruled.

| # | Disposition | Note |
|---|---|---|
| 1, 3 | Accepted | ruling k: P1 inert, P2a/P4 flip commits, `fly.toml` pin test, tag rule; the live Stripe rename moves to B2 (9 names at `stripe-plans.json:9,61,77,90,103,116,133,152,168`; update at `stripe-sync.ts:417`, run by `prod.yml:211`). Verified `stg.yml:25-27`, `prod.yml:1-12`; **corrected** `turnstile.ts:89-92` is the hostname-list parse, the refusal is `:152` (type `:85`) |
| 2 | Accepted | ruling b, all six cites verified; row 26 and action 2 added; every "lapse" and "90 days then decide" phrase replaced |
| 4, 5 | Accepted | two windows (P1b became B1 to B4); P2a added before P2; sections 11, 13 and the owner list updated |
| 6, 18, 19 | Accepted, changed | `redirects()` (section 5). **Corrected** matcher cite `proxy.ts:458` (array `:456-459`), not 451-453; `requestHostname` `:189-202` verified. **Changed** status: Next's `permanent` is a 308 for every method (`redirects.md:30`), so "301 GET / 308 other" became `statusCode` 302, then 301 |
| 7 | Accepted | reverse checklist (section 7); rollback cells name secrets, Worker and external edits; Change of Address last |
| 8, 9 | Accepted, extended | `$id`: 14 lines in 11 files, pinned. Escaped-dot literals are in **7** files, not 2 (section 2) |
| 10 | Accepted | literal kept, flipped in the P4 commit; `prod.yml:256` untouched early; cites `:19`, `:33-37`, `:53`, `:84`, `:101-103` verified |
| 11 | Accepted | ruling l; all six sites verified; **corrected** path `lib/sponsor-clicks.ts:33-44`, plus its fallback literal `:32`; 39 test files with `localhost:3000` measured; unit CI sets neither variable |
| 12, 13 | Accepted | floors pinned at P1 with named canaries; email denominator = exported kinds. 735 keys / 65 prefixes verified; 75 exports in 44 files under `lib/email-templates`: the "~57 template functions" was not reproduced, so the kinds are listed at P1 |
| 14, 16 | Accepted | kit logos, posters, share, video, `app-fallback-assets.ts:4,12`, `open-in-app.tsx:70` in the asset table; **viewed** `kit/share/seazn-share-club.png`: it carries the SEAZN CLUB wordmark |
| 15 | Accepted | effort and calendar published separately (section 13) |
| 17 | Accepted, nuanced | 3 marketing descriptions and 8 blog titles confirmed. The blog titles fail no test (`blog-seo.ts:41-45` drops the suffix over 65; `seo-help-blog.test.tsx:260` follows the same rule): edit or accept; the marketing ones DO fail `marketing-meta-budget.test.ts` |
| 20, 21, 22 | Accepted | ruling f reworded (the Fly mechanism is not in the repo: owner confirms); `STREAM_INGEST_HOST` no-op confirmed and dropped (the RETIRED regex stays as a marker); `sentry-browser-sdk.ts:77` `tracePropagationTargets: []` fixes row 25 |
| 23, 25 | Accepted | generators hold only the two `$id` lines; 113 fixtures STAY; allow-list by named paths (six migrations) |
| 24 | Accepted, re-measured | "other" is 6 files (table sums to 182); bare "Seazn" **863**, "Seazn credits" **101** files / **242** lines (the review's 859, 100, 241 differ by exclusion set: mine drops docs, design, `.claude`, `apps/.claude`, lockfiles); possessive in 3 files |
| 26, 27, 28 | Accepted | the assetlinks route takes no request (test 9 splits route and function); Payment Method Domains marked unverified against the account; dropping `g.`/`n.` for `/ingest` is an OPTION only |
| 29, 30 | Accepted | Resend one-secret gap (`resend/route.ts:105-106`); test scope is ruling m |
| 31 | Accepted | landing order; the 40+ uncommitted files come from the session's git status snapshot and were NOT re-measured (the main checkout is off-limits) |
| 32 | **Partly rejected** | magic-link emails link to the PAGE `/magic-link?token=` (`api/auth/magic-link/route.ts:95`); the page posts to `/api/auth/magic-link/consume` same-origin (`components/magic-link.tsx:27`), so after the page redirect the token is consumed on the NEW host: not burned. The real exempt-`/api` case is `change-email/confirm` (`change-email/route.ts:37`); the verify-email link was not checked. Section 5 states both |
