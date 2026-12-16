# Domain and brand migration: Seazn Club -> Seazn Sports (seaznsports.com)

Status: design, for owner review. Date: 2026-12-16 (revised same day: hard cutover, then brand rename; the file was renamed from
`...-domain-migration-...` to `...-domain-and-brand-migration-...` with `git mv`). Docs only: no code, config or DNS changes here.
Method: inventory by `git grep` over tracked files at `origin/main` (6dc9d47d58), plus the connected-account facts the orchestrator
read on 2026-12-16 (section 3). Nothing here was verified against prod or stg; no network call was made.

**TL;DR.** `seazn.club` becomes `seaznsports.com` and "Seazn Club" becomes "Seazn Sports", in one hard cutover (no customers), with a
90-day redirect from the old host. Code is done properly (one origin constant, one brand constant, a guard for both). The brand
adds assets only the owner can make (wordmark art) and account renames across about 10 services. **About 6 to 8 working days; risk
low to medium** (section 13).

## 1. Goal, owner decisions, rulings

**Owner decisions (final, relayed by the orchestrator 2026-12-16):** the product moves completely to `seaznsports.com` (domain, email,
everything that names it), **and the brand changes from "Seazn Club" to "Seazn Sports" with it.** **There are no active customers:** production was used once, by the owner, to play badminton (one
competition, nine played divisions); all else is test data. So this is a HARD CUTOVER: no dual-serve programme, no drain windows, no
gates protecting users who do not exist. The old domain stays only as a cheap 90-day redirect so that competition's links keep working.

Rulings. "Provisional" = the orchestrator's, "Recommendation" = this spec's. None is an owner approval (AGENTS.md failure class 17).

| # | Ruling | Status | Cost if wrong |
|---|---|---|---|
| a | **The brand becomes "Seazn Sports"** (owner, final). Where copy prints the HOST as a name ("Showcase on seazn.club", footers, OG images) it prints the new host or the new brand per section 9. Rename and domain ride the same PR series, in separate commits and PRs per area. | Owner decision | n/a |
| b | `seazn.club` redirects to the same path on `seaznsports.com` for a fixed **90 days** from cutover; old mail aliases forward for the same 90 days; then the owner decides (extend or let the zone lapse). Not "forever". | Provisional | The competition's shared or printed links die on day 91 unless extended; a renewal fee otherwise |
| c | Subdomain map below. | Provisional | An unmoved subdomain keeps the old brand |
| d | The redirect lives in the app (`proxy.ts` plus one module), not in Cloudflare dashboard rules. | Recommendation | Dashboard-only logic cannot be unit-tested; app logic costs one cheap request per old-host hit |
| e | The `$id` of the two contract generators stays on the old name as an opaque identifier (shared byte-for-byte with the capture and compositor repos). Every other literal changes, including ICS `UID`/`PRODID` (no calendar subscribers to protect). | Recommendation | Changing `$id` forces a 3-repo contract re-vendor for no user value |
| f | No data rewrite and no dual-serve phase. The new host serves the same app from P0 only because Fly cannot issue a cert before DNS points at it. | Recommendation | None visible |
| g | While an old Android build is in use, `/api/**` and `/.well-known/assetlinks.json` are exempt from the redirect (section 8). | Recommendation | A redirect breaks the old build's API calls and its app-link verification |
| h | The short brand "Seazn" stays: feature names ("Seazn credits", "Seazn Demo", "Seazn Hosted"), `alternateName`, manifest `short_name`, games. Only the phrase "Seazn Club" changes. | Recommendation | 754 files carry the word "Seazn" alone; a second pass over them is a separate decision |
| i | Keep the logo MARK (ball and line, app tile, favicons, QR centre); the wordmark art says "SEAZN CLUB" and is the owner's to supply (section 9.3). | Provisional | The old name stays on the nav, overlay watermark, hall-TV mark and print masters |

Subdomain map (current to new). Records are from the zone listing in section 3.

| Current | New | Note |
|---|---|---|
| `seazn.club` | `seaznsports.com` | apex |
| `www.seazn.club` | `seaznsports.com` | one hop; where `www` redirects today is not in the repo |
| `stg.seazn.club` | `stg.seaznsports.com` | `isStagingOrigin` is prefix-based (`stg.`), so it carries over |
| `games.seazn.club` | `games.seaznsports.com` | **no `games` record in the zone**; routing is host-prefix based and works on any host; owner confirms whether it was ever live |
| `g.` / `n.` | `g.` / `n.seaznsports.com` | PostHog managed proxy CNAMEs (prod / stg); create the new proxy hosts in PostHog first |
| `mail.seazn.club` | `mail.seaznsports.com` | the real `EMAIL_FROM` domain; fresh Resend domain, the old one is `partially_failed` |
| `live.` / `live.stg.` | `live.` / `live.stg.seaznsports.com` | likely the RTMPS ingest custom host (`STREAM_INGEST_HOST`, only test stubs in the repo): owner confirms |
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
| `fly.toml`, `fly.stg.toml` | 2 | `OAUTH_BASE_URL`, `NEXT_PUBLIC_BASE_URL`, `NEXT_PUBLIC_POSTHOG_API_HOST` | change; build args are BAKED, so a rebuild |
| `.github/workflows/prod.yml` | 1 | `INDEXNOW_ORIGIN`; the cache purge targets ONE zone-id secret | change; purge both zones |
| `.env.example` x2, `openapi/v1.json`, `v1.public.json` | 4 | mail and Turnstile examples; API title and `servers[0].url` | change; regenerate openapi (`openapi:gen`), never hand-edit |
| `db/migration/deltas` | 6 | V285, V333, V397, V492, V575, V578: all SQL comments | stays, immutable history |
| `scripts/gen-relay-contracts.ts`, `gen-capture-contracts.ts` | 2 (+127 generated in `docs/contracts`) | `$id`, example hosts `stg.seazn.club` | `$id` stays (marker); examples regenerated and re-vendored |
| `scripts/indexnow-submit.ts`, `patches/postgres@3.4.9.patch`, scheduler and `tools/matrix` tests | 4 | `PRODUCTION_ORIGIN` literal; prose "seazn.club patch"; a fork-name fixture | env var; reword or marker |

**Stays (not the domain):** GitHub org `seazn-club` and repos `seazn-club/seazn.club` (+ `.engine`, `.placement`, `.compositor`, `.capture`),
`onryde/seazn.club.workflow`, npm scope `@seazn-club/*`, Fly apps `seazn-club-prod` / `-stg`, Worker `seazn-cron`, Android package ids
`com.seazn.capture` / `.dev`, the `seazn_session` cookie name. Sibling repos carry their own host strings (section 7, row 17; section 8).

**Env readers.** `OAUTH_BASE_URL || NEXT_PUBLIC_BASE_URL` is re-read in 9 call sites of 8 files besides `siteOrigin()` (`lib/base-url.ts`,
`lib/oauth.ts`, `lib/email.ts` x2, `billing-groups.ts`, `registrations/lookups.ts`, `sponsors.ts`, `capture-phone.ts`,
`sponsor-clicks.ts`). Fallbacks differ (`siteOrigin()`: the production literal; the others `http://localhost:3000`): an unset env gives two origins.

**Literal origins in non-test source** (17 files build a URL from a string, not `siteOrigin()`): `calendar.ics/route.ts:105`,
`fixtures/[fixtureId]/page.tsx:301`, `poster.pdf/route.ts:70`, `poster/page.tsx:44`, `discovery-cards.tsx:45`, `games/[slug]/page.tsx:34,42`
(canonical), `attribution-link.tsx:4`, `embed-snippet.tsx:19-25`, `openapi.ts:1222`, `tv/gallery.ts:28`, `sponsor-clicks.ts:32`,
`site-origin.ts:10`, `email-templates/html/base.html:102` (+ preview), `oauth.ts:94` (Lichess User-Agent), `revshare-script.ts:176`
(`data-domain`), `assetlinks.ts:41-49`. Mail addresses: `support@` (`contact.ts`, stream panel, dictionaries), `privacy@`/`legal@` (5 legal
pages), `plus@` (`billing.plusSupport`), `noreply@mail.` (`email.ts:106`).

**Host-agnostic already (read, not assumed):** the `games.` rewrite (`startsWith("games.")`), the CSRF Origin check (against the request
host), CSP (PostHog host from env), staging noindex (configured origin, prefix `stg.`), the IndexNow key file (`public/<key>.txt`),
sitemap, robots, llms.txt, RSS, JSON-LD, canonical and hreflang (`siteOrigin()` / `metadataBase`), "Open in app" links (page origin),
Stripe and registration `return_url`, and the Google, YouTube and Lichess redirect URIs (env-pinned or `baseUrl()`).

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

Still done properly: this is what makes the next domain change a config edit.

- `lib/site-origin.ts` keeps `siteOrigin()` and becomes the ONLY reader of `OAUTH_BASE_URL || NEXT_PUBLIC_BASE_URL`; its fallback is one
  constant (`DEFAULT_SITE_ORIGIN`), identical everywhere. The 9 duplicate call sites call it. `baseUrl(req)` keeps its header-derived
  fallback for local dev only.
- `lib/site-config.ts` (client-safe): `SITE_HOST`, `mailbox("support")` and named constants (`SUPPORT_EMAIL`, `PRIVACY_EMAIL`,
  `LEGAL_EMAIL`, `PLUS_EMAIL`, `EMAIL_DOMAIN`). Dictionaries take `{host}` / `{supportEmail}` tokens through the existing `t()`
  interpolation; legal pages, PDFs and OG footers import the constants.
- `lib/legacy-host.ts`: `LEGACY_APEX = "seazn.club"`, `legacyToCurrent(hostname)` (suffix swap, `www.` to apex) and the two exempt
  paths of section 8. It is the only non-doc file that may contain the old name, with its own test. Section 5 is its behaviour.
- Config files (`fly.toml`, `fly.stg.toml`, `wrangler.json`, `prod.yml`) carry the new host as DATA; `indexnow-submit.ts` reads
  `INDEXNOW_ORIGIN` and fails without it (no literal default). `assetlinks.ts` takes the prod host from `siteOrigin()` (section 8).

**Guard** (`src/__tests__/legacy-domain-guard.test.ts`, vitest, node). Walks `git ls-files -z`, text files only, with the section 2 PCRE
as a JS regex. It reports `scanned`, `allowlistedByPath` and `allowlistedByMarker`, and FAILS on zero scanned, on `scanned` below the
tracked-text-file count, on any hit outside the allow-list, and when the marker count differs from a pinned number. Allow-list:
`docs/**`, `design/**`, `.claude/**`, `apps/.claude/**`, `db/migration/**`, `lib/legacy-host.ts` + its test, and lines carrying
`legacy-domain-ok: <reason>` (the two contract `$id`s). A matcher self-test holds the positive pair (`https://seazn.club/x`,
`a@seazn.club`, `stg.seazn.club`, `seazn.club/s/` hit) and the negative pair (`seazn-club/seazn.club.engine`, `seazn.club.capture`,
`onryde/seazn.club.workflow` do not). A second rule: no literal `seaznsports.com` in non-test `apps/web/src` outside `site-config.ts` /
`legacy-host.ts`. Mutation check once (add a literal, watch red, restore from a `cp` backup). The same walker carries the brand-phrase rule
(section 9.2). It lands LAST in P1b, after both codemods.

**Data.** The prod database holds one competition (nine played divisions, badminton, the owner's); the rest is test data. Nothing
persists an absolute origin: the six migration hits are SQL comments (immutable, never edited); QR codes, posters, TV links and scorer
sheets are rendered per request from `siteOrigin()` (`poster.pdf`, `r/[ref]`, `seazn-qr.ts`), so QR codes minted after cutover carry the
new host; `email_outbox.body_sealed` holds links only while `queued` or `sending` (a CHECK nulls it after); `contact_requests.recipient`
is history. **No data move, no migration.** Tenant free text (`org_posts.body_md`) is not rewritten; the redirect covers old links in it.

## 5. Cutover and redirect design

One rule, one place (`legacy-host.ts`, applied in `proxy.ts` before the games rewrite): a request whose host is the old apex, `www.`,
`stg.`, `games.` or another `*.seazn.club` host is redirected to the same path and query on the matching `seaznsports.com` host,
`301` for GET and HEAD, `308` for any other method. The only exemptions are the two paths of section 8. It applies only when the
configured origin is on the new domain, so local and CI are unaffected. No flag, no class table: hard cutover.

- **The only dual-serve.** Fly issues a cert only after DNS points at it and the app serves any host, so in P0 the new hosts serve
  today's build. Not a phase; nothing changes for the owner.
- **Webhooks and cron are re-pointed in P3, before the redirect goes live.** `/api/**` is exempt (section 8), so an old URL would still
  answer, but Stripe, Resend, the cron Worker and `onryde/seazn.club.workflow` should not depend on that.
- **Sessions.** `seazn_session` is host-only (no `Domain`): signed-in browsers are signed out once and the consent and PostHog ids reset.
  Accepted: nobody is signed in who matters. No handoff token.
- **Day 90 (owner decides).** Extend, or delete `legacy-host.ts` (and the two exemptions) and let the old zone and aliases lapse.

## 6. Email

Today: Resend, one sender `Seazn Club <noreply@mail.seazn.club>` (`EMAIL_FROM` env, literal default `email.ts:106`), Reply-To
`EMAIL_REPLY_TO` (`support@`), the contact page inbox `support@` (`CONTACT_INBOX`), no inbound processing in code. Templates are
`dictionaries/*/emails.json` (4 locales), `lib/email-templates/html/base.html` (footer link literal) and the outbox (`email_outbox`).

| Address | Where it appears | Plan |
|---|---|---|
| `support@` | contact page, Reply-To, dictionaries, stream panel, smoke | new address live first; old forwards 90 days |
| `privacy@`, `legal@` | privacy, cookie, sub-processors, terms, DPA pages; Google verification contact | same; change the legal pages only once the address receives mail |
| `plus@` | `billing.plusSupport`: the Plus plan's "priority support" address shown in billing | owner says where it routes; new alias, old forwards 90 days |
| `noreply@mail.` | `EMAIL_FROM` (display name and address) | `Seazn Sports <noreply@mail.seaznsports.com>` |

1. **Resend domain, in order:** new zone, then the Resend domain, then inbound routing, then app config. `mail.seaznsports.com`, sending
   only (no inbound code); DKIM and return-path (`send.mail`) SPF/MX as Resend lists them, never copied. The old `partially_failed`
   `mail.seazn.club` goes with the old zone at day 90. `hello@` has no product use (owner ruling 2026-11-22): recreate only if still read.
2. **Tracking OFF.** Sign-in links and match-room links are bearer tokens (V470's own comment: "the body is a live credential"); click
   tracking routes them through a redirect host and hurts deliverability.
3. **DMARC.** `_dmarc` on the new zone starts `p=none` with an `rua` mailbox, then `quarantine` after two weeks of reports. The apex SPF
   must list whatever sends as `@seaznsports.com` (owner lists the four apex TXT records on the old zone first).
4. **Warm-up.** A new domain has no reputation; volume is low. Send stg test mail to Gmail, Outlook and Apple first and watch bounce and
   complaint rates in week one. The sender is ONE env, so rollback is `EMAIL_FROM` back.
5. **Inbound.** If the apex MX is Cloudflare Email Routing: rules for support, privacy, legal, plus on the new zone to the same
   destination; the old zone's rules stay 90 days. If a mailbox provider: new MX plus aliases. The reply path from support@ (send-as) is
   an owner answer.
6. **Webhook.** The Resend route verifies ONE secret: edit the webhook's URL in place once the new host serves it (same secret, no
   code), or add a comma-list change like the Stripe route's. Legal pages, dictionaries, help and blog change in the code PR; the privacy
   page is read by Google's reviewers, so it ships with the verification decision (row 12).

## 7. Third parties: owner-only checklist

Order rule: ADD new before REMOVE old. Old entries are removed at day 90, not at cutover. "Stg" = staging / test mode, done before prod.

| # | Service | Exact item | Change | When | Risk |
|---|---|---|---|---|---|
| 1 | Registrar | `seaznsports.com` registration, auto-renew | register or confirm; nameservers to Cloudflare | P0 | none if registered |
| 2 | Cloudflare | new zone `seaznsports.com` (same account) | add: apex and `stg` (proxied to Fly), `_fly-ownership` (prod, stg), `_acme-challenge`, `g`, `n`, mail records | P0 | wrong SSL mode gives a loop; copy the old zone's mode |
| 3 | Cloudflare | **zone config does not migrate**: the origin-stamp Transform Rule (`x-seazn-origin-secret` = `CF_ORIGIN_SECRET`), security level, Browser Integrity, WAF custom rules, cache rules for `/help` and `/blog`, Redirect/Page Rules (incl. `www`), Email Routing | export from the old zone, recreate on the new one with the SAME secret value | P0, before stg | **without the stamp, `CF-Connecting-IP` is not believed and every per-IP limiter sees a Cloudflare edge address: shared buckets, mass 429** |
| 4 | Fly | certs `seaznsports.com`, `stg.seaznsports.com` (+ `games.` if live) on `seazn-club-prod` / `-stg`; keep the old certs | `fly certs add` | P0 | cert issuance waits on DNS |
| 5 | Cloudflare Turnstile + Fly secret | widget allowed hostnames and `TURNSTILE_HOSTNAMES` (exact-match list) | add the new hosts next to the old | P3, before the first sign-in | widget error 110200; an unlisted host refuses sign-in and registration |
| 6 | Fly secrets (names only) | `EMAIL_FROM`, `EMAIL_REPLY_TO`, pinned `GOOGLE_REDIRECT_URI`, `YOUTUBE_REDIRECT_URI`, `LICHESS_REDIRECT_URI` if set, `STREAM_INGEST_HOST` if set | set to the new values in the cutover release | P3 stg, P4 prod | an unset pin silently keeps the old URI |
| 7 | GitHub | `CLOUDFLARE_ZONE_ID` is ONE zone; `INDEXNOW_ORIGIN` | add a second zone-id secret; purge both zones (`prod-cdn-purge.test.ts` pins the step) | P1 code, P3 secret | the new host serves a stale `/help` after deploy |
| 8 | Stripe, stg (test mode) | webhook endpoints (account and connected scopes) | add the `stg.seaznsports.com` URLs, then remove the old | P3 | duplicate deliveries are idempotent in the route; verify |
| 9 | Stripe, live | endpoints (1) and (2) | add 2 new endpoints, append their secrets to `STRIPE_WEBHOOK_SECRET` (comma list, no code), remove the old pair at day 90 | P3 | compare event lists |
| 10 | Stripe, live | business name and URL, support URL and email, branding (Checkout name, icon, colours), account display name "seazn.club", statement descriptor, customer-portal name and return URL, Connect OAuth redirect URIs, Checkout success/cancel allow-lists | update at cutover | P4 | low |
| 11 | Resend | domain `mail.seaznsports.com`; webhook URL; From display name inside `EMAIL_FROM`; delete `mail.seazn.club` | section 6; mail already sent keeps the old name | P2, P3, day 90 | deliverability |
| 12 | Google Cloud | OAuth consent screen: **app name**, authorised domains, home page, privacy URL, redirect URIs (`/api/auth/google/callback`, `/api/youtube/connect/callback`), JS origins | **add** the new domain, redirect URIs and origins first (non-breaking); move home and privacy URLs last; change the app name and the domain in ONE edit (section 9.4) | P3 add, P4 move | **the YouTube-scope verification is the owner's own review in progress: changing the app name, domain, home page or privacy URL can restart or fail it, and a home page that redirects can fail a reviewer's check.** Recommendation: cut over after approval. If the owner cannot wait, add the new domain as an additional authorised domain only, keep home and privacy URLs on `seazn.club`, and keep those two pages from redirecting until approval |
| 13 | Search Console, Bing, IndexNow | section 10 | owner-only; about 30 minutes | P4 | none |
| 14 | Lichess | OAuth is PKCE with no client secret (`LICHESS_CLIENT_ID`); the redirect URI and the User-Agent name the host and brand; the app name Lichess shows on its consent page is the owner's to check | User-Agent in code; redirect URI built from the origin; confirm no registration change | P3 stg round trip | a redirect-URI mismatch blocks online chess linking |
| 15 | PostHog | a managed reverse proxy is per domain: new `g.` (prod) and `n.` (stg) CNAMEs on `seaznsports.com` with PostHog's new targets; project "authorized URLs" (toolbar, replay, web analytics); dashboards or filters pinned to `$host = seazn.club`; project name. In code: `NEXT_PUBLIC_POSTHOG_API_HOST` (build arg in both fly tomls; unset falls back to same-origin `/ingest`), `NEXT_PUBLIC_POSTHOG_KEY`/`_HOST` unchanged, `posthogIngestHosts()` and the proxy CSP read the env. No `cross_subdomain` setting in code | create the proxy first (P0), then flip the build arg in the cutover release; the project and its flags (`online-chess` is project-scoped) survive | P0 create, P4 flip | the cookie is host-bound, so anonymous ids reset once and `$host` changes mid-series: one day of noise in "new users" |
| 16 | Revshare | advertiser program domain and conversion/landing links (dashboard); the code sets `data-domain=".seazn.club"` (30-day cookie). `REVSHARE_ORIGIN` in `proxy.ts` is `https://www.revshare.so`, their script host, NOT ours: no change | change the code and the program setting together | P4 | affiliates' existing links ride the 301 (query kept) for 90 days, then break; no customers, low |
| 17 | Sibling repos, phone app | `seazn.club.compositor` overlay base, `onryde/seazn.club.workflow` cron URLs, contract vendor copies; the Android app (section 8) | update to the new host; contract examples re-vendored, `$id` unchanged | P4 | cron legs fail on a redirect if not updated |
| 18 | Listings, profiles | LinkedIn page (name, URL slug, tagline), social handles, Search Console and Bing property names, email signatures, Stripe invoice footer, Sentry project name (optional) | rename and update the website URL | after P4 | a changed LinkedIn slug breaks old shared links |
| 19 | Stripe products | `config/stripe-plans.json` names "Seazn Club Pro" and "Seazn Club Event Pass" (pinned in `stripe-sync.test.ts`) | renamed in code; `stripe:sync` on the sandbox (standing OK), live through the deploy's sync step | P1b code, P4 live | receipts and invoices show the new name from the next payment |
| 20 | Play Console and the app | store title, short and full description, screenshots, feature graphic, the app name string in the binary (section 8) | new listing text and one new build, the same build as the domain | P4 | the app source is not in this repo |
| 21 | Design | new wordmark art (SVG master and PNG/WebP exports, section 9.3) | owner supplies, or confirms "keep" | before the asset PR | blocks the assets PR only |
| 22 | **Bunny Stream** (Seazn-hosted replay, `REPLAY_DRIVER=bunny`) | library Allowed Referrers / hotlink protection (read in code: the CDN download sends `Referer: https://<first SEAZN_VIDEO_ORIGINS host>/`, and "a file needs the CDN token AND an allowed Referer", `replay-bunny.ts`); any embed-domain allow-list (inferred from `bunny.live.test.ts`, owner to confirm in the dashboard); the library webhook URL to `/api/webhooks/bunny-stream` (route exists; destination inferred). NOT host-bound: `BUNNY_STREAM_LIBRARY_ID`/`_API_KEY`/`_READONLY_KEY`/`_CDN_HOST`, `BUNNY_TOKEN_KEY` (signed `bcdn_token` URLs), the embed host `iframe.mediadelivery.net` in the CSP | ADD `seaznsports.com` (and `stg.`) as an allowed referrer, keep the old; THEN set `SEAZN_VIDEO_ORIGINS` (see the env list) in the cutover release; re-point the webhook URL | P3, before P4 | **Seazn-hosted is ON in prod: without the referrer, replays 403 on the new host** |
| 23 | **Cloudflare Stream** and live notifications (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_STREAM_TOKEN`, `CLOUDFLARE_LIVE_WEBHOOK_SECRET`) | (a) playback `allowedOrigins` = `SEAZN_VIDEO_ORIGINS` (`seaznVideoOrigins()`, applied when a live input is created: `ingest-cf.ts`, `destination.ts`, `start.ts`); inputs and recordings already created likely keep the OLD list (inferred, owner to confirm); (b) the account's Notifications policy `stream_live_notifications` has a webhook destination to `/api/webhooks/cloudflare-stream-live`, one policy per account, secret verbatim in `cf-webhook-auth` | (a) new host FIRST, old host kept for 90 days; re-apply to existing inputs or accept that old recordings play only on the old host; (b) add a second destination (or edit the URL; the secret is unchanged) | P3 | a missed (b) loses live connect/disconnect events; a missed (a) is a 403 on playback |
| 24 | **RealtimeKit** (`REALTIMEKIT_API_TOKEN`, `_APP_ID`, presets) | `REALTIMEKIT_BASE_URL` is Cloudflare's API base, not ours; the webhook route `/api/webhooks/realtimekit` exists, so its destination URL (and any allowed origin) in the RealtimeKit app is host-bound (inferred, owner to confirm) | re-point or add the new URL | P3 | external-play video events stop arriving |
| 25 | **Supabase, Sentry, OpenRouter, Redis** (checked in code) | Supabase: the app uses Realtime and public Storage by URL only (`persistSession: false`, no Supabase Auth sign-in in `apps/web/src`), so Auth Site URL and Redirect URLs are not used; if a project CORS or allowed-origins setting exists it must list the new host (inferred); `stripe-sync` stays. Sentry: the DSN is not host-bound and no `allowUrls`, `tunnelRoute` or `tracePropagationTargets` exists; check the project's Allowed Domains and any alert or uptime monitor naming the host; project and org display names follow the brand (slugs `SENTRY_ORG`/`SENTRY_PROJECT` stay). OpenRouter: requests send no `HTTP-Referer` or `X-Title`, so no host or brand binding. Redis: provider unknown, no domain | owner glance only | P3 | none expected |

**Env and secret names that carry the origin** (names only, read from code; set on Fly, GitHub or Cloudflare): `OAUTH_BASE_URL`, `NEXT_PUBLIC_BASE_URL` (a
BUILD arg, baked at build), `NEXT_PUBLIC_POSTHOG_API_HOST` (build arg), `GOOGLE_REDIRECT_URI`, `YOUTUBE_REDIRECT_URI`, `LICHESS_REDIRECT_URI`, `EMAIL_FROM`,
`EMAIL_REPLY_TO`, `STAFF_ALERT_EMAIL` (an address; inferred, if on the old domain), `INDEXNOW_ORIGIN` (workflow), `STREAM_INGEST_HOST`, `TURNSTILE_HOSTNAMES`,
`CDN_PURGE_URL` (per-zone purge endpoint; inferred to hold the zone id), `CLOUDFLARE_ZONE_ID` (GitHub), cron `BASE_URL` (wrangler), and **`SEAZN_VIDEO_ORIGINS`**
(bare hostnames, comma list; found by this read, not in the first inventory: first host = the Bunny Referer, all = Cloudflare `allowedOrigins`; set new first, old second).
`BLOG_SEO_BASE` is a CI test variable pointing at localhost, not an origin to move. `CLOUDFLARE_CACHE_PURGE_TOKEN` and `CF_ORIGIN_SECRET` are per-zone (rows 3, 7).

### Ordering constraints

1. The new zone is authoritative (nameservers switched, records resolving) before any Resend verification or Fly cert: both read DNS.
2. `mail.seaznsports.com` is verified end to end (DKIM, SPF, DMARC, a test send) before `EMAIL_FROM` changes.
3. Stripe and Resend webhooks are re-pointed (new endpoints added, old kept) in P3, BEFORE the redirect goes live in P4; the old
   endpoints are removed at day 90 after a delivery-count comparison.
4. Turnstile hostnames before the first sign-in on the new host. Zone-config parity (row 3) before P3 on stg and again before P4 on prod,
   with the SAME `CF_ORIGIN_SECRET` value.
5. Google: new domain verified in Search Console and listed as authorised before a new redirect URI is used; home and privacy URLs last,
   after the verification decision (row 12).
6. The PostHog proxy CNAME is healthy before `NEXT_PUBLIC_POSTHOG_API_HOST` flips; the second purge secret exists before the first prod
   deploy that serves the new host.
7. Bunny allowed referrer (row 22) and the Cloudflare notification destination (row 23) BEFORE the release that sets `SEAZN_VIDEO_ORIGINS`.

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
  browser. If the app or its link files are not live in a given environment, nothing to do there; if live, update in the same cutover.
- **So the redirect has two exemptions (ruling g).** `/api/**` and `/.well-known/assetlinks.json` answer on the old host with 200 and no
  redirect (Android's check does not accept one) for as long as an old build is in use. With no customers those are the owner's devices
  and testers; the default retirement is day 90, the owner may extend. Tests: both paths answer 200 on the old host, never 3xx; every
  other path 301.
- **Owner-only, Play Console** (app-signing keys do not change with the domain; the three SHA-256s stay): the store listing website; the privacy policy URL (must be a live page: switch it to the new domain's
  `/legal/privacy` right after cutover, the old URL redirects meanwhile); the developer contact email if it is `@seazn.club`; the Data
  safety and app-content forms where they quote a URL; the dev build's staging host.
- **Pending Android work, sequencing.** The "Open in app" phone test (its ship gate, `2026-11-25-open-in-app-web-design.md`) and the
  Android `/score/*` app-link follow-up (mobile repo, hall-TV plan 2026-12-06 line 188) should be done AFTER the domain change, on the
  new host, so the intent-filter and the test are done once. Recommendation; if wrong, the phone test repeats on the new host.
- **iOS:** none found (no iOS app, no `apple-app-site-association`, `applinks`, App Store or TestFlight reference in `apps/web` source or public).

## 9. Brand rename: "Seazn Club" to "Seazn Sports"

Rename and domain ride the SAME PR series but as separate PRs per area (origin code, brand copy, assets), so a regression bisects.
Help, blog and marketing follow the product in the same PRs (AGENTS.md docs-follow-product; load the skill before each PR).

### 9.1 Footprint (measured: tracked files, excluding docs, design, .claude and lockfiles)

The phrase "Seazn Club", case-insensitive: **182 files** (118 source, 64 test/e2e/smoke); case-sensitive 180 files, 762 lines.

| Area | Files | Notes |
|---|---|---|
| `apps/web/src/app` | 43 | legal pages (privacy 12 lines, terms 7, DPA 4, cookie, sub-processors), help page, OG images, layout titles |
| `apps/web/src/lib` | 29 | `seo-meta.ts` (`BRAND`), `blog-seo.ts`, `help-seo.ts`, `email.ts` From name, Lichess User-Agent, `feature-copy.ts` |
| `apps/web/src/dictionaries` | 24 (6 per locale) | 392 lines, 98 per locale; key `app.name` already holds it (declared in `i18n-keys.ts`, read by no code) |
| `apps/web/src/components`, `server` | 24, 16 | logo `alt="Seazn Club"` (nav, night stage, `/me`, quick match), JSON-LD, PDFs, OG, `doc-render.ts` |
| `apps/web/content` help, blog | 21, 2 | |
| `public/brand` | 4 | README and 3 print SVGs whose `<text>` is SEAZN CLUB |
| `apps/web/e2e`, `scripts/smoke`, `scripts/i18n` | 11 | expectations |
| other | 9 | `config/stripe-plans.json`, `site.webmanifest`, `README.md`, openapi, `.env.example`, 1 test |
| `db/migration` | 2 | history, stays |

Variants: `SEAZN CLUB` 10 files; "the Seazn Club" 33 files / 61 lines; the possessive in 2 files, written `Seazn Club&apos;s` in JSX, so a plain
"Club's" grep misses it; "Seazn club", "SeaznClub", `Seazn&nbsp;Club` and a line-wrapped "Seazn / Club" none (checked). Product names that carry
the brand: "Seazn Club Mobile App" (JSON-LD, dictionaries, Play badge line), "Seazn Club Pro" and "Seazn Club Event Pass" (Stripe products).
The domain printed as a name (`seazn.club` in copy): section 2. The short brand "Seazn" alone (754 files: "Seazn credits" 59, "Seazn Demo",
"Seazn Hosted") stays (ruling h). Brand strings built in code, each its own literal today: `layout.tsx` (default title, `%s` template,
`siteName`), `seo-meta.ts` `BRAND`, `blog-seo.ts` x2, `help-seo.ts`, `json-ld.tsx` (Organization, WebSite, publisher, mobile app),
`opengraph-image.tsx` alt, the `llms.txt` H1 (its test pins `# Seazn Club`), `site.webmanifest` `name`, `email.ts:106`, `oauth.ts:94`,
SVG `aria-label`s. ICS `PRODID`/`UID` carry the domain, not the name (section 4).
**Legal entity.** The privacy page defines `Seazn Club ("we", "us")` as the operator and data controller and names no registered company, number or
address (no Ltd, LLC, GmbH, B.V. or company number found in the legal pages). Whether a registered entity or trading name must change (registry, bank, Stripe legal name, VAT) is an
OWNER decision; this spec invents none, and the legal pages change only the brand phrase.

### 9.2 Rules

1. Only the phrase changes ("Seazn Club", `SEAZN CLUB`, "the Seazn Club"). NEVER replace the word "club" alone: chess club, club tier, org
   types, the club concept, plan names, identifiers, routes (`/clubs`), flags, db enums. Stays: `@seazn/engine`, the GitHub org `seazn-club` and
   repo names, `onryde`, Fly app names, package and npm names, `com.seazn.*`, `seazn_session`.
2. One source: `BRAND_NAME = "Seazn Sports"` in `lib/site-config.ts` (client-safe) for strings built in code; dictionaries use the existing
   `app.name` key and the `{brand}` parameter (the 3 `brand: "seazn.club"` sites move onto it); Stripe product names stay data in
   `config/stripe-plans.json`. Titles, SEO, JSON-LD, OG, PDFs, legal pages and the Lichess UA (`${BRAND_NAME} (${siteOrigin()})`) import it.
3. Guard: the domain guard's walker gets a second pattern, `seazn club` case-insensitive, failing outside the same allow-list (`docs/**`,
   `design/**`, `.claude/**`, `db/migration/**`, `lib/legacy-host.ts` + test, `legacy-domain-ok` markers such as the 90-day redirect note).
   It reports `scanned` and hits; the PR reports the count replaced per locale (en, es, fr, nl: equal, derived from the keys, not typed) and
   the guard finds 0 left. A locale-parity test asserts every key whose en value holds `Seazn Sports` holds it in es, fr and nl. Mutation
   check once: reintroduce one literal, watch red.
4. Locales. The brand is never translated or inflected: es, fr and nl carry "Seazn Club" verbatim today (98 lines each), so "Seazn Sports"
   goes in verbatim. The first word is unchanged, so no elision or gender change appears (fr "de/à", es "en", nl "bij" precede "Seazn"); the one
   article form, es "la Seazn Club Mobile App", agrees with "App", not the brand. Review list per locale: the 61 "the Seazn Club" lines (the
   head noun is an app or site in the samples read), the possessive in 2 files (`&apos;s`; "Seazn Sports's" or a rephrase), the 10
   uppercase uses, and the JSX `&apos;` possessive. The tests that pin Google-verification wording (`privacy-youtube.test.tsx` and siblings) keep the same sentences with the new brand.

### 9.3 Assets (viewed by the spec's author; the owner still confirms by viewing)

| File | What it shows | Used by | Action |
|---|---|---|---|
| `public/logo-wide.png` 800x280 | wordmark "SEAZN CLUB", lime line, red ball | marketing nav | new art |
| `public/logo-wide-night.png` 800x280 | same, cream (README) | `nav.tsx`, `me/page.tsx`, `night-stage.tsx`, `quick-match/home.tsx` | new art |
| `public/logo-wide-nav.webp`, `logo-wide-night-nav.webp` | derived 309x108 (by name and use; webp not viewed) | `marketing-nav.tsx` | new art |
| `public/brand/seazn-logo-night-tight.png` 678x156 | the night wordmark cropped | overlay watermark, hall-TV mark (`lib/seazn-logo.ts`) | new art |
| `public/brand/seazn-logo-print{,-cream,-mono}.svg` + three `-4k.png` 4096x1700 | `<text>SEAZN CLUB</text>` in Anton, tagline | print (shirts, banners) | owner art; an agent may draft the SVG text swap for approval (12 letters for 10: the 1360 line and the ball at x=1440 are sized to the old word); PNGs need Anton |
| `logo-square.png` 512, `apple-touch-icon.png` 180, `icons/icon-*.png` (11), `favicon.ico` x2 | ball and line on a night tile, no letters | app tile, favicons, QR centre (`SEAZN_QR_LOGO_PATH`) | keep |
| `badges/google-play-*.png`, `stripe/powered-by-*.svg` | third-party artwork | | keep |

Provisional ruling i (cost if wrong in section 1): keep the MARK; the wordmark files need new art from the owner, agents cannot redraw it. QR codes
need no regeneration: the centre is the text-free tile. OG and share images draw the brand as text in code (`server/og/*`): no raster to replace.
**Baked-in text no grep can see:** `public/marketing` (58 webp), `public/help` (114 webp), `public/affiliates` (22: 3 mp4, 6 png, 13 webp),
`public/blog-art` (2 svg), and any capture showing the nav wordmark or brand copy. Screenshot audit: list every capture that shows the nav or footer
wordmark, a store or share screen, or brand text; re-shoot after the new nav art ships (`scripts/help-shots.ts` for help; marketing captures with
their capture specs).

### 9.4 Off-repo surfaces (owner-only rows 10, 11, 12, 14, 15, 18 to 21 and 25 in section 7)

**Google caution:** changing the consent-screen app name re-triggers brand verification, and the privacy text must name the same app. Recommendation:
change app name and domain in ONE consent-screen edit, after the YouTube approval or as one submission (row 12).
**Play:** title, descriptions, screenshots, feature graphic and the binary's app name string change with the SAME new build as the domain (section 8).
Stripe account names are dashboard steps; product names flow from the code via `stripe:sync` (row 19). Cloudflare, Fly and GitHub display names are
cosmetic (repo and Fly app names stay).

## 10. Search engines (owner-only account steps)

Agents cannot log in to Search Console or Bing; every step here is the owner's, about 30 minutes in all. With no customers the equity is
small, so this is cheap hygiene, not a programme.

1. **Google Search Console.** Add `seaznsports.com` as a Domain property (DNS TXT in the NEW Cloudflare zone; both zones are in one account,
   about 10 minutes). Keep the old property and its verification TXT in the old zone for the whole 90-day redirect window: deleting the
   TXT loses Change of Address. Submit `https://seaznsports.com/sitemap.xml`. Once the 301s are live site-wide, run Change of Address
   (old property to new): optional, 5 minutes.
2. **Bing Webmaster Tools.** Add the new site (import from Search Console, or a DNS CNAME/TXT), submit the sitemap, use Site Move, re-run Site
   Scan on the new host. The last scan flagged a missing H1 on `/login`, `/login?tab=signup` and the kiosk present page, 4xx on
   `/cdn-cgi/l/email-protection`, and `/api/auth/google` blocked by robots; PR #1411's robots change fixes the last, but it is not in this base
   (6dc9d47d58): confirm it is on main by P4, otherwise carry it. After cutover submit key URLs on the NEW host; the pending `/en/sports/chess`
   submission goes to the new host, not the old.
3. **IndexNow.** The key file is `public/<key>.txt`, served at the new host root with no change. `INDEXNOW_ORIGIN` (`prod.yml:256`) and
   `scripts/indexnow-submit.ts` move (section 2); ping once after cutover.
4. **Brand effect.** The rename changes every `<title>`, `og:site_name` and JSON-LD name, so expect a re-crawl; no action beyond a bumped sitemap `lastmod`.
5. **Old host.** The redirect is a host swap keeping path and query (section 5). The old `robots.txt` must NOT disallow crawling (crawlers
   must see the 301s): it redirects with everything else, and the old sitemap is not served separately. Test 2 holds both rows.

## 11. Phases, gates, rollback

| Phase | Work | Who | Exit criteria | Rollback |
|---|---|---|---|---|
| **P0** buy and zone | rows 1 to 4 and 15 (create); new records; Fly certs; Resend domain verified; zone config copied | owner | `curl -I` on `seaznsports.com` and `stg.seaznsports.com` returns the app with a valid cert; product unchanged | remove the new records |
| **P1** one-origin code | W1 `site-config`, `siteOrigin()` collapse, `legacy-host.ts` (redirect wired, inert until the origin is on the new domain), `assetlinks.ts`; W2 the 17 literal URL builders; W3 host text and mail constants (dictionaries x4 tokens, legal, help, blog, marketing); W4 test, e2e and smoke codemod; W5 config (fly, wrangler, workflows, `.env.example`, `openapi:gen`, contracts regen); W6 the origin guard | agents (`implementer-sonnet`, `reviewer-sonnet`; one Opus whole-branch review) | per wave: scoped vitest paths green (JSON reporter, counts pasted), tsc and lint on touched files, never the full suite locally; W6 guard green with its counts | revert the wave; prod origin is unchanged until P4 |
| **P1b** brand rename (after P1; separate PRs: brand copy, assets) | `BRAND_NAME`, dictionaries x4 (98 lines per locale), TS strings, legal, help, blog, marketing, JSON-LD, manifest, OG, PDFs, Stripe product names; then the asset PR once the owner's art exists (section 9.3); brand guard rule joins the walker | agents; owner supplies art | counts replaced per locale equal and reported, guard finds 0 left; scoped specs green; screenshots at 1280, 320, 768 of nav, footer, home, a legal page, a share image; es, fr, nl read-through of the review list (9.2) | revert the PR; the domain stays |
| **P2** email | rows 6 (mail part), 11, inbound aliases; stg `EMAIL_FROM` | owner + one agent for stg | stg test mail lands at 3 providers, passes DKIM/SPF/DMARC, links point at `stg.seaznsports.com`; inbound test reaches the mailbox | `EMAIL_FROM` back |
| **P3** third parties, ONE window | stg first (Stripe test mode, Google and Lichess round trips, Turnstile, PostHog, the stg release with the new origin), then prod: the ADD half of rows 5, 8, 9, 11, 12, 14, 22 to 24 and the second purge secret | owner does dashboards; agents run the specs | section 12 green on stg; ONE full e2e run by the orchestrator (the integration point); Google decision taken (row 12) | remove the added entries; old ones still stand |
| **P4** cutover + 90-day redirect | release with the new origin (fly build args, runtime env, `wrangler` deploy); old hosts redirect; rows 10, 13, 16 to 21; `SEAZN_VIDEO_ORIGINS` set; Android build submitted (section 8) | orchestrator + owner | section 12 on prod: canonical, sitemap, QR, mail, webhooks (24 h of green deliveries), no 429 spike; old links redirect | redeploy the previous release (old origin; the redirect is inert then) |
| Day 90 | owner decides: extend, or delete the redirect module and exemptions and let the old zone and aliases lapse; remove old webhook endpoints | owner | written decision | n/a |

## 12. Test plan (proven by driving the product)

Every sweep reports how many items it checked; zero is a failure. Expected values come from the declared constants
(`SITE_HOST`, the dictionaries), never retyped.

| # | Proof | How | Anti-vacuity |
|---|---|---|---|
| 1 | No old name left | `legacy-domain-guard` (section 4) | reports `scanned`, `allowlistedByPath`, `allowlistedByMarker`; positive and negative self-test pairs |
| 2 | Redirect map | table-driven unit test over `legacyToCurrent` and `proxy.ts`: one row per (host, path shape): `/`, `/en/pricing`, `/help/x`, `/live/o/c/d?tab=standings`, `/s/K7QX`, `/tv/CODE`, `/r/SZ-4F7K-2Q9D`, `/score/dl_x`, `/app/score#frag`, `/embed/divisions/x/standings`, `/robots.txt`; hosts `seazn.club`, `www.`, `stg.`, `games.`, an unknown `*.seazn.club`, and a lookalike (`seazn.club.evil.test`, `xseazn.club`) that must NOT redirect; exempt rows `/api/v1/x` and `/.well-known/assetlinks.json` answer 200, not 3xx | row count equals the table length; GET 301, HEAD 301, POST 308 asserted separately; inert when the origin is `localhost` (positive pair) |
| 3 | Real browser | Playwright with `x-forwarded-host: seazn.club` (the seam `games.spec.ts` already uses): redirect lands, fragment kept, query kept | one assertion per row, count reported |
| 4 | Canonical / SEO on the new host | every `<link rel=canonical>`, hreflang alternate, `og:url`, JSON-LD `url`, sitemap `<loc>`, `robots.txt` Sitemap line, `llms.txt`, RSS starts with `siteOrigin()` and has no old host | counts of pages, alternates and `<loc>`s reported; `<loc>` count equals the sitemap's declared URL count |
| 5 | Emails | render every template kind in 4 locales and assert sender domain, Reply-To, every `href` on the new host, no old host, footer text | templates x locales reported, equals the `emails.json` key count |
| 6 | QR | decode (`jsqr` is already a dependency) the poster PDF QR, the `r/[ref]` ticket QR and the TV scoring QR minted after the change | decoded host equals `SITE_HOST`; count decoded reported |
| 7 | OAuth and money on stg | Google sign-in, YouTube connect, Lichess link, Stripe Checkout (test card), Connect return | each returns to `stg.seaznsports.com` |
| 8 | Webhooks, rate limits | smoke (`resendWebhookSmoke`, Stripe) against the new host; `client-ip.test.ts` plus a live probe on stg through the new zone | 401 for a bad signature, a signed event accepted; keyed by visitor IP with the stamp, by Fly peer without |
| 9 | App links | `assetLinksFor` for the new apex, the new `stg.`, the old apex and a lookalike host | prod lists exactly `com.seazn.capture` with 3 fingerprints (checked count), never the debug key or `.dev`; a lookalike answers `[]` |
| 10 | Brand copy | scoped vitest over dictionaries and the brand guard: replaced count per locale (en, es, fr, nl equal), `Seazn Club` count 0 outside the allow-list, every `Seazn Sports` key present in all 4 | counts reported, zero scanned fails; one mutant (reintroduce a literal) goes red; the legal and Google-wording tests still pass with the new brand |
| 11 | Assets and visuals | the nav, footer, `/me`, night stage, overlay watermark, hall-TV mark, OG card, PDF header, manifest and `<title>` render the new name; the wordmark files exist and DIFFER from the old (hash) | one screenshot per surface at 1280, 320, 768 (no horizontal scroll); count of images checked reported |
| 12 | Seazn-hosted on the new origin | unit: `seaznVideoOrigins()` first host equals `SITE_HOST` in the release env; stg: a hosted replay plays from `stg.seaznsports.com` (no 403) and a live input created after the change lists both hosts | the Bunny referrer is the owner's step: the probe is the proof, counts reported |

## 13. Effort and risk

Domain code (P1, W1 to W6 with review loops): 1 to 2 agent-days. Brand code and copy (P1b: 4 locales, visual checks at 1280/320/768, docs-follow-product):
2 agent-days. Owner assets (new wordmark art, 21 and the screenshot re-shoots): 1 to 2 days. Owner accounts (rows 1 to 25, mostly dashboards, plus
DNS, cert and Resend waits): 1 to 2 days; Play review adds days to the app release only. **Total about 6 to 8 working days; overall risk low to medium**
(medium only through the owner-supplied art and the es, fr, nl read-through).

Risks, biggest first.

| # | Risk | Mitigation |
|---|---|---|
| 1 | **Cloudflare zone config does not move.** The origin-stamp Transform Rule, WAF, cache rules, Turnstile hostnames and the purge zone id are per-zone; a miss means mass 429s, a refused sign-in or a stale `/help` | rows 3, 5, 7; parity probe on stg (test 8) |
| 2 | **Google YouTube verification** restarts or fails if the app domain, home page or privacy URL changes mid-review | row 12: cut over after approval, or the additional-authorised-domain path |
| 3 | **Mail reputation** of a new domain; `mail.` is already `partially_failed` | section 6: verified fresh domain, tracking off, DMARC ramp, stg test sends |
| 4 | Android app links dark on the new host until a new build ships; old builds need the old API | section 8: exemptions, build submitted in P4; not a gate |
| 5 | **Brand copy in es, fr, nl** (the brand is verbatim, but a sentence that makes it a head noun, a possessive or an uppercase use can read wrong) | review list in 9.2 per locale, read by the owner or a speaker; the legal and Google-wording tests keep their sentences |
| 6 | **A vacuously green string sweep**: a grep or guard that scans zero files, or one pattern that misses `SEAZN CLUB`, "the Seazn Club" or a split JSX string | guard reports `scanned` and hits (zero scanned fails); counts per locale equal; one mutant; the screenshot audit (test 11) |
| 7 | **Brand baked into images and captures** no grep can see: the wordmark PNG/WebP/SVG masters, 58 marketing, 114 help and 22 affiliate images | section 9.3 asset table and screenshot audit; art is the owner's (row 21); the asset PR is last and separate |
| 8 | **Seazn-hosted replay 403s on the new host** (Bunny referrer, Cloudflare `allowedOrigins`, `SEAZN_VIDEO_ORIGINS`) | rows 22 and 23 ADD before the release; test 12 |
| 9 | Lookalike-host fixtures (`xstg.`, `.evil.test`) stop proving suffix logic after a blind replace; a stray literal merges meanwhile | the codemod keeps their shape, test 2 holds a lookalike row; the guard goes red |

### Owner-only action list, in order

1. Confirm `seaznsports.com` is registered (auto-renew) and on Cloudflare; export the old zone's config and list the four apex TXT records.
2. Decide the Google verification path (cut over after approval, or additional authorised domain only), and supply or confirm the wordmark art (row 21).
3. P0: new zone records, Fly certs, PostHog proxy hosts, Resend `mail.seaznsports.com`. P2: inbound routing; say where `plus@` goes.
4. P3: Turnstile hostnames, second zone-id secret, Stripe test and live endpoints, Google and Lichess entries, Resend webhook URL, Bunny referrer and
   webhook, Cloudflare notification destination and `allowedOrigins`, RealtimeKit webhook.
5. P4: Stripe business profile and names, Search Console and Bing (section 10), Revshare, Play Console listing, privacy URL and contact email, the new Android
   build, LinkedIn, Sentry and PostHog names.
6. Day 90: decide extend or lapse.

## 14. Open questions (only those that still block)

1. Is the apex MX Cloudflare Email Routing or a mailbox provider, and how are replies from `support@` sent today (where does `plus@` go)?
2. What are `try.`, `hello.`, `links` and `live`/`live.stg` for, and was `games.seazn.club` ever live?
3. YouTube-scope verification: current state, and may the cutover (and the app-name change) wait for approval (recommended)?
4. Where is the Android app source (Expo?), so its host, app name and `/score` app-link follow-up can be scoped?
5. Logo art: will the owner supply a new "Seazn Sports" wordmark, or keep the old wordmark until art exists (ruling i)?
6. Legal entity: does a registered company or trading name need to change (registry, Stripe legal name, bank, VAT)? The legal pages name none today.
