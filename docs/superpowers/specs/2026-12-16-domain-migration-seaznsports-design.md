# Domain migration: seazn.club to seaznsports.com (web, email, everything)

Status: design, for owner review. Date: 2026-12-16. Docs only: no code, config or DNS is changed by this document.
Method: inventory by `git grep` over tracked files at `origin/main` (6dc9d47d58), plus the connected-account facts the
orchestrator read on 2026-12-16 (section 3). Nothing here was verified against prod or stg; no network call was made.

## 1. Goal, owner decision, rulings

**Owner decision (final, relayed by the orchestrator 2026-12-16):** the product moves completely to `seaznsports.com`:
domain, email and everything that names the domain.

**What changes for the owner's customers:** every link we print or send says `seaznsports.com`. Every link already
printed, sent, bookmarked, embedded or typed from an old poster must keep working. That second sentence drives most of
this design: the old domain is not a find-and-replace, it is a long-lived compatibility layer.

Rulings. "Provisional" = the orchestrator's, "Recommendation" = this spec's. None is an owner approval (AGENTS.md failure class 17, RULES.md owner checklist);
each carries its cost if wrong.

| # | Ruling | Status | Cost if wrong |
|---|---|---|---|
| a | Brand name "Seazn Club" stays; domain-only change. Where copy prints the HOST as a name ("Showcase on seazn.club", footers, OG images) the host text changes, the brand word does not. | Provisional | A rename doubles the copy, logo, store-listing and legal-entity work, and is a separate programme |
| b | `seazn.club` stays alive for good: web pages answer a permanent redirect, mail aliases keep forwarding. Never dropped without an owner decision. | Provisional | Dropping it breaks every QR on a poster, every sent email, customer iframes, and loses search equity |
| b2 | Refinement of b: **pages redirect, machines are served.** `/api/**`, webhooks, `/overlay/**`, `/.well-known/*` and (14 days) `/score/**` keep answering 200 on the old host. See section 5. | Recommendation | A blanket redirect breaks the installed phone app, in-flight capture sessions, Android app links and offline scoring queues (sections 5 and 9) |
| c | Subdomain map below. | Provisional | Unmoved subdomains silently keep the old brand |
| d | The redirect lives in the app (`proxy.ts` plus one table module), not in Cloudflare dashboard rules. | Recommendation | Dashboard-only logic cannot be unit-tested and drifts; app logic costs one cheap Fly request per old-host hit |
| e | `$id` of the two contract generators and ICS `UID`/`PRODID` stay as opaque identifiers on the old name. | Recommendation | Changing a UID duplicates every event in every subscribed calendar; changing `$id` forces a 3-repo contract re-vendor for no user value |
| f | No rewrite of tenant free text or stored data. The redirect covers old links inside organiser-typed text. | Recommendation | A rewrite is a LOUD data move (own migration, own sign-off); skipping it costs nothing visible |
| g | One sending domain on the new zone, `mail.seaznsports.com`; open and click tracking OFF; old addresses forward forever. | Recommendation | Section 6 |
| h | Cutover is not scheduled inside a live-event window, and staging goes first. | Recommendation | A scorer's session, queue and links break mid-match |

Subdomain map (current to new). Records are from the zone listing in section 3.

| Current | New | Note |
|---|---|---|
| `seazn.club` | `seaznsports.com` | apex; Fly cert for both during dual-serve |
| `www.seazn.club` | `seaznsports.com` (apex) | one hop, not via old apex; where `www` redirects today is unknown (not in the repo) |
| `stg.seazn.club` | `stg.seaznsports.com` | `isStagingOrigin` is prefix-based (`stg.`), so it carries over |
| `games.seazn.club` | `games.seaznsports.com` | **no `games` record in the zone**: the routing is host-prefix based and works on any host; owner confirms whether it was ever live |
| `g.` / `n.` | `g.` / `n.seaznsports.com` | PostHog managed proxy CNAMEs (prod / stg); new proxy hosts are created in PostHog first; keep old ones 90 days for cached bundles |
| `mail.seazn.club` | `mail.seaznsports.com` | the real `EMAIL_FROM` domain; fresh Resend domain (section 6), the old one is `partially_failed` |
| `live.` / `live.stg.` | `live.` / `live.stg.seaznsports.com` | likely the RTMPS ingest custom host (`STREAM_INGEST_HOST`, only test stubs in the repo): owner confirms |
| `hello.`, `try.`, `sandbox.`, `link.mail`, `links.mail`, `links` | not recreated | nothing in the repo uses them; `sandbox` mail records have no Resend domain (stale). Owner names any live use |
| `md.test.`, `live.test.`, `e2e.` | test fixtures only | mechanical codemod, section 4 |

## 2. Inventory (measured, `git grep -a -I -i`)

Raw: **758** tracked files contain the text `seazn.club`. That counts the GitHub org/repo, sibling repos and Fly names.
Domain only (PCRE: not preceded by `seazn-club/`, `onryde/`, `someone-else/`, not followed by `.engine|.placement|.compositor|.capture|.workflow` or `-etalage`): **679 files**.

| Area | Files | What | Action |
|---|---|---|---|
| `docs/**`, `design/**`, `.claude/**`, `apps/.claude/**` | 339 | history: plans, specs, mocks, memory | stays, never edited (allow-listed) |
| `apps/web/src` non-test source | 66 | 17 build a URL, 9 print a mail address, 24 print the host as brand or are identifiers/cookie domain/hostname switch, 16 comment only | change; table below |
| `apps/web/src/dictionaries` | 12 (4 locales x emails/ui/marketing; 64 lines) | footers, showcase labels, `plus@`, `support@` | change values, keys stay (`gen-keys` untouched) |
| `apps/web/src` tests (`__tests__`, `*.test.*`) | 202 | fixtures, expectations, lookalike hosts (`xstg.`, `stg.seazn.club.evil.test`) | one codemod, then the guard covers them |
| `apps/web/e2e` | 20 | expectations, `x-forwarded-host: games.`, probe write-host list (`PROBE_WRITE_HOSTS`) | codemod; probe list gets both hosts |
| `apps/web/content` (help, blog) | 6 | showcase copy, `seazn.club/tv/`, audit-key curl | change (docs-follow-product, same PR) |
| `scripts/__tests__`, `scripts/smoke` | 9 | `support@` inbox, ICS UIDs, embed attribution | codemod; UIDs stay (rule e) |
| `apps/cron-worker` (`wrangler.json` + 5 tests) | 6 | `BASE_URL` stg and prod | change |
| `fly.toml`, `fly.stg.toml` | 2 | `OAUTH_BASE_URL`, `NEXT_PUBLIC_BASE_URL`, `NEXT_PUBLIC_POSTHOG_API_HOST` (`g.` / `n.`) | change; build args are BAKED, so a rebuild |
| `.github/workflows/prod.yml` | 1 | `INDEXNOW_ORIGIN: https://seazn.club`; the cache purge targets ONE zone id secret | change; purge both zones |
| `.env.example`, `apps/web/.env.example` | 2 | `EMAIL_FROM`, `EMAIL_REPLY_TO`, `TURNSTILE_HOSTNAMES` examples | change |
| `openapi/v1.json`, `v1.public.json` | 2 | title, `servers[0].url` | regenerate (`openapi:gen`), never hand-edit |
| `db/migration/deltas` | 6 | V285, V333, V397, V492, V575, V578: all SQL comments | stays, immutable history |
| `scripts/gen-relay-contracts.ts`, `gen-capture-contracts.ts` | 2 (+127 generated in `docs/contracts`) | `$id`, example hosts `stg.seazn.club` | `$id` stays; examples regenerated and re-vendored |
| `scripts/indexnow-submit.ts` | 1 | `PRODUCTION_ORIGIN` literal | read from env |
| `patches/postgres@3.4.9.patch`, `packages/scheduler` test, `tools/matrix` test | 3 | prose "seazn.club patch", a fork-name fixture | reword or marker |

**Stays (not the domain):** GitHub org `seazn-club`, repos `seazn-club/seazn.club` (+ `.engine`, `.placement`, `.compositor`,
`.capture`), `onryde/seazn.club.workflow`, npm scope `@seazn-club/*`, Fly apps `seazn-club-prod` / `seazn-club-stg`,
Cloudflare Worker `seazn-cron`, Android package ids `com.seazn.capture` / `.dev`, `seazn_session` cookie name, `seazn:embed:height`
postMessage type, help paths. Cross-repo hosts (phone app, compositor, workflow cron) are out of this repo's reach: section 7.

**Env readers.** `siteOrigin()` is meant to be the one reader, but `OAUTH_BASE_URL || NEXT_PUBLIC_BASE_URL` is re-read in
9 call sites of 8 more files (`lib/base-url.ts`, `lib/oauth.ts`, `lib/email.ts` x2, `server/usecases/billing-groups.ts`,
`registrations/lookups.ts`, `sponsors.ts`, `capture-phone.ts`, `lib/sponsor-clicks.ts`). Their fallbacks differ:
`siteOrigin()` falls back to the production literal, the others to `http://localhost:3000`, so an unset env gives two origins.

**Literal origins in non-test source** (17 files build a URL from a string, not from `siteOrigin()`): `calendar.ics/route.ts:105`,
`fixtures/[fixtureId]/page.tsx:301` (JSON-LD), `poster.pdf/route.ts:70`, `poster/page.tsx:44`, `discovery-cards.tsx:45`,
`games/[slug]/page.tsx:34,42` (canonical, hard-coded on purpose), `attribution-link.tsx:4`, `embed-snippet.tsx:19-25`,
`openapi.ts:1222`, `tv/gallery.ts:28`, `sponsor-clicks.ts:32`, `site-origin.ts:10`, `email-templates/html/base.html:102` and its
preview, `oauth.ts:94` (Lichess User-Agent), `revshare-script.ts:176` (`data-domain=".seazn.club"`), `assetlinks.ts:41-49`
(hostname `switch`). Mail addresses in source: `support@` (`contact.ts`, `fixture-stream-panel/shared.tsx`, dictionaries),
`privacy@` and `legal@` (5 legal pages), `plus@` (`billing.plusSupport`, 4 locales), `noreply@mail.` (`email.ts:106`).

**Host-agnostic already (good news, verified by reading):** `proxy.ts` `games.` rewrite (`startsWith("games.")`), the CSRF
Origin check (compares Origin to the request host), CSP (no literal domain; PostHog host comes from env), staging noindex
(configured origin, prefix `stg.`), IndexNow key file (`public/<key>.txt`, served on any host), sitemap, robots, llms.txt,
RSS, JSON-LD, canonical and hreflang (all `siteOrigin()`/`metadataBase`), Stripe and registration `return_url` (built from the
request/env origin), Google/YouTube/Lichess redirect URIs (env-pinned or `baseUrl()`).

## 3. Current third-party state (read-only, 2026-12-16)

Facts the orchestrator read from the connected accounts. Names only, no values. Not re-verified by this spec.

**Cloudflare.** One zone `seazn.club` (active). Records (type: name): A `seazn.club` (proxied); AAAA `www` (proxied); CNAME
`_acme-challenge`, a hashed `de84...` (proxied), `g` (PostHog prod), `n` (PostHog stg), `link.mail`, `links.mail`, `links.sandbox`,
`links` (proxied), `live`, `live.stg`, `mail.sandbox`, `rsend.hello`, `rsend.mail`, `rsend.try`, `send.hello`, `send.mail`,
`send.try`, `stg` (proxied); MX `hello`, `mail`, `seazn.club` x3 (apex inbound), `send.mail`, `send.sandbox`, `try`; TXT `_dmarc`,
`_fly-ownership` (prod), `_fly-ownership.stg`, `resend._domainkey.{hello,mail,sandbox,try}`, apex x4 (SPF and verification TXTs),
`send.sandbox`. No `games` record.
Apex MX x3: Cloudflare Email Routing publishes exactly three apex MX records, so this is probably Email Routing, but nothing in
the repo says so. **OWNER-ONLY to confirm** (also: how replies are sent from support@).

**Resend** (region eu-west-1). Domains: `try.` verified (send+receive), `hello.` verified (send+receive), `mail.` **partially_failed**
(sending on, receiving off, open+click tracking ON). The code's default and `.env.example` both send from `mail.` (`EMAIL_FROM`; the live prod value is an owner-held secret to confirm) and the code processes no
inbound mail. One webhook, `https://seazn.club/api/webhooks/resend` (bounced, complained, failed, delivered, suppressed,
delivery_delayed): a LIVE endpoint. `mail.` is a pre-existing fault to fix or drop, not to copy.

**Stripe** (live account, display name "seazn.club"). Three endpoints: (1) `https://seazn.club/api/webhooks/stripe` "prod - connected
accounts"; (2) the same URL "prod - your account"; (3) a Supabase edge function `stripe-sync` (not our domain, stays). Only the LIVE
account was visible: **sandbox/test endpoints (used by stg) are changed by the owner in the Stripe dashboard.** The app route
accepts a comma list in `STRIPE_WEBHOOK_SECRET`, so a second pair of endpoints needs no code. Resend's route reads ONE secret.

## 4. One-origin design (end state and guard)

**End state.** One server reader, one constants module, one legacy table:

- `lib/site-origin.ts` keeps `siteOrigin()` and becomes the ONLY reader of `OAUTH_BASE_URL || NEXT_PUBLIC_BASE_URL`; its fallback is
  one constant (`DEFAULT_SITE_ORIGIN`), identical everywhere. The 9 duplicate call sites call it. `baseUrl(req)` keeps its
  header-derived fallback for local dev only.
- `lib/site-config.ts` (client-safe): `SITE_HOST`, `mailbox("support")` and named constants (`SUPPORT_EMAIL`, `PRIVACY_EMAIL`,
  `LEGAL_EMAIL`, `PLUS_EMAIL`, `EMAIL_DOMAIN`). Dictionaries take `{host}` / `{supportEmail}` tokens through the existing `t()`
  interpolation; legal pages, PDFs and OG footers import the constants. The host text in copy is then also one edit.
- `lib/legacy-host.ts`: `LEGACY_APEX = "seazn.club"`, `legacyToCurrent(hostname)` (suffix swap, `www.` to apex), and the
  class table of section 5. It is the only non-doc file that may contain the old name, with its own test.
- Build-time and config files (`fly.toml`, `fly.stg.toml`, `wrangler.json`, `prod.yml`) carry the new host as DATA; `indexnow-submit.ts`
  reads `INDEXNOW_ORIGIN` and fails without it (no literal default).
- `assetlinks.ts` stops switching on literal hostnames: the prod host comes from `siteOrigin()`; during dual-serve the old apex is
  listed as well (section 9).

**Guard** (`src/__tests__/legacy-domain-guard.test.ts`, vitest, node). Walks `git ls-files -z`, text files only, with the same
PCRE as section 2 as a JS regex. It reports `scanned`, `allowlistedByPath`, `allowlistedByMarker` and FAILS on zero scanned, on
`scanned` below the tracked-text-file count minus binaries, on any hit outside the allow-list, and when the marker count differs
from a pinned number (a new silent exemption is a red). Allow-list: `docs/**`, `design/**`, `.claude/**`, `apps/.claude/**`,
`db/migration/**`, `lib/legacy-host.ts` and its test, and lines carrying `legacy-domain-ok: <reason>` (ICS UID/PRODID,
contract `$id`). A matcher self-test holds the positive pair (`https://seazn.club/x`, `a@seazn.club`,
`stg.seazn.club`, `seazn.club/s/` hit) and the negative pair (`seazn-club/seazn.club.engine`, `seazn.club.capture`,
`onryde/seazn.club.workflow` do not). A second rule: no literal `seaznsports.com` in non-test `apps/web/src` outside
`site-config.ts`/`legacy-host.ts`. Mutation check once: add a literal to a source file and watch it red, restore from `cp`.
Because 340 live files change, the guard lands LAST in the code phase, with a burn-down allow-list per file before that.

**Persisted absolute URLs: what the grep found.** None of the six migration hits is data.

| Where | Holds | Verdict |
|---|---|---|
| `db/migration` V285, V333, V397, V492, V575, V578 | comments | immutable, never edited |
| `email_outbox.body_sealed` (V470) | rendered mail with absolute links, only while `queued`/`sending` (a CHECK nulls it after) | transient; old-host links in rows queued at cutover are covered by the redirect; **no migration** |
| `org_posts.body_md` (V295), competition/sponsor descriptions, registration messages | whatever the organiser typed | not rewritten (rule f); a rewrite would be a LOUD data move with its own migration and sign-off |
| `contact_requests.recipient` (V575) | `support@seazn.club` at write time | history; new rows get the new address; smoke assertion moves |
| QR codes, posters, TV links, scorer sheets, sponsor `/s/<code>` | NOT stored: rendered per request from `siteOrigin()` (`poster.pdf`, `r/[ref]`, `copy-link.tsx`, `seazn-qr.ts`) | the printed paper is the persistence: permanent redirect classes |
| capture descriptors (`heartbeatUrl`, `startUrl`, `overlayUrl`) | absolute, minted per session from `captureOrigin()` | in-flight sessions keep the old host: its API must stay served |
| Signed audit exports | key id; verifier fetches `/.well-known/seazn-audit-keys` from the host the help page names | route must stay reachable on the old host forever |
| Calendar subscriptions | ICS `UID:<id>@seazn.club`, `PRODID` (`public-site.ts`, `csv-ics.ts`) | stay (rule e) |
| Stripe, Resend, Google, PostHog | their own stores | section 7 |

Production confirmation before P4 (orchestrator, read-only, standing prod-read allowance): count rows containing `seazn.club` in
`org_posts.body_md` and the other free-text columns. The number informs the owner; it does not change the plan.

## 5. Dual-serve and redirect design

Both certs and DNS exist before any code ships (P0). The same Fly image answers both hosts. `NEXT_PUBLIC_BASE_URL` is a BUILD arg and
`OAUTH_BASE_URL` a runtime env, so the origin change is one release; the redirect is a separate runtime flag
(`LEGACY_HOST_REDIRECT=1`) so deploy and switch-on are two steps, and rollback of the switch is an env unset.

Authority: `legacy-host.ts` table, applied in `proxy.ts` before the games rewrite. Status codes: `301` for GET/HEAD, `308` for any other
method that reaches a redirected path (a `301` can turn a POST into a GET). Query string and path are kept; browsers keep the
`#fragment` of an app link across a redirect (proven in a real browser, section 9, not assumed). A test sweeps `app/**` so a new
top-level route must be classified (the pattern `proxy-division-tab.test.ts` already uses).

| Class | Old-host paths | Behaviour | Why |
|---|---|---|---|
| Pages | everything not below (`/`, `/{lang}/...`, `/help/**`, `/blog/**`, `/live/**`, `/o/**`, `/login`, `/start`, `/legal/**`, `/pricing`...) | 301 to the new host | equity, bookmarks, signed-in humans |
| Printed and typed short links | `/s/<code>`, `/tv/<code>`, `/r/<ref>`, `/day/<token>`, `/score/dl_...` (after 14 days), `/app/**` | 301, path and fragment kept | posters, TV screens, sponsor lower thirds are typed or scanned long after |
| Scoring pads, drain window | `/score/**` for 14 days | SERVED, not redirected | the offline queue is IndexedDB, bound to the OLD origin; a redirect on reload strands unsent taps (section 9) |
| API | `/api/**` incl. `/api/webhooks/*`, `/api/cron/*`, `/api/v1/capture/**` | SERVED | installed phone app and in-flight descriptors call the old host; webhooks and the sibling cron repo likewise; a customer's API key integration must not break |
| Overlay | `/overlay/**` | SERVED | loaded by machines (compositor, OBS browser source) from URLs minted in live sessions |
| Well-known | `/.well-known/assetlinks.json`, `/.well-known/seazn-audit-keys` | SERVED 200 | Android verification does not accept a redirect; old audit exports verify against the old name |
| Embeds | `/embed/**` | 301 (an iframe follows it) | the customer's snippet keeps `iframe[src*='seazn.club/embed']`, so its resize script keeps matching; test in a real iframe |
| Crawler files | `/robots.txt`, `/sitemap.xml`, `/llms.txt`, `/blog/rss.xml` | 301 | a clean move for search engines |
| Hosts | `www.` to apex; `stg.` to `stg.seaznsports.com`; `games.` to `games.seaznsports.com` | 301 | host map, suffix swap |

Revisit "SERVED" classes at P6 from measured old-host traffic per class (Cloudflare analytics). Nothing is retired without the owner.
HSTS is `max-age=31536000; includeSubDomains` on the old name: the old zone and its certs must stay valid for at least a year.

## 6. Email

Today: Resend, one sender `Seazn Club <noreply@mail.seazn.club>` (`EMAIL_FROM` env, literal default `email.ts:106`), Reply-To
`EMAIL_REPLY_TO` (`support@`), the contact page inbox `support@` (`CONTACT_INBOX`), no inbound processing in code. Templates are
`dictionaries/*/emails.json` (4 locales), `lib/email-templates/html/base.html` (footer link literal), and the outbox
(`email_outbox`, sealed bodies; kinds `magic_link`, `chess_invite`, and the transactional set).

| Address | Where it appears | Plan |
|---|---|---|
| `support@` | contact page, Reply-To, dictionaries, stream panel, smoke | new address live first; old forwards forever |
| `privacy@` | privacy, cookie, sub-processors pages; Google verification contact | same; do not change on legal pages before the address receives mail |
| `legal@` | terms, DPA | same |
| `plus@` | `billing.plusSupport`: the Plus plan's "priority support" address shown in billing | owner says where it routes today; new alias, old forwards |
| `noreply@mail.` | `EMAIL_FROM` | `noreply@mail.seaznsports.com` |
| `hello@` | no product use (owner ruling 2026-11-22: support@, never hello@) | recreate only if the owner still receives mail there |

Plan:

1. **Order.** DNS zone for `seaznsports.com` exists first (Resend verifies against DNS). Then Resend domain, then inbound routing, then app config.
2. **Resend domain.** New `mail.seaznsports.com` (sending only; the product has no inbound code, so no receiving). DKIM, return-path
   (`send.mail`) SPF/MX, as Resend lists them. Do not clone `mail.seazn.club`: it is `partially_failed`; leave it until 30 days after cutover, then remove.
3. **Tracking OFF.** The old domain has open and click tracking on. Sign-in links and match-room links are bearer tokens
   (V470's own comment: "the body is a live credential"); click tracking sends them through a redirect host and hurts deliverability. Recommendation: off on the new domain.
4. **DMARC.** `_dmarc` on the new zone: start `p=none` with an `rua` mailbox, read two weeks of reports, then `quarantine`. The apex SPF
   must list whatever sends as `@seaznsports.com` (owner lists the four apex TXT records on the old zone first).
5. **Warm-up.** A new sending domain has no reputation. Volume is transactional and low, so there is no ramp tool; instead send test
   messages to Gmail, Outlook and Apple on stg, then watch bounce and complaint rate for the first week of prod. The sender is ONE env, so the switch is all-or-nothing; rollback is `EMAIL_FROM` back to the old value (the old domain keeps sending until removed).
6. **Inbound.** If apex MX is Cloudflare Email Routing: new rules for support, privacy, legal, plus on the new zone to the same
   destination mailbox(es); destination verification is per account. If a mailbox provider: new MX plus aliases. Either way **the old zone keeps its routing forever** (cost near zero, and a privacy@ address printed in legal pages is a GDPR contact people reach for).
7. **Webhook.** Resend's route verifies ONE secret. Recommendation: edit the existing webhook's URL in place once the new host serves it (same
   signing secret, no code); alternative if the owner wants add-then-remove: a 4-line change to accept a comma list like the Stripe route.
8. **Mail in flight.** Links in mail already sent or queued carry the old host and reach `/api/auth/magic-link/verify`, `/r/...`,
   `/live/...`. API stays served and pages redirect (section 5); the magic-link round trip across the redirect is a named test.
9. **Content.** Legal pages, dictionaries, help and blog change in the same PR as the code (docs-follow-product); the privacy page's text about
   the site address and about YouTube data is read by Google's reviewers, so it ships with the verification plan (section 7).

## 7. Third parties: owner-only checklist

Order rule: ADD new before REMOVE old everywhere; nothing is removed during the programme except where stated. "Stg" = staging/test mode,
changed before prod.

| # | Service | Exact item | Change | Order | Risk |
|---|---|---|---|---|---|
| 1 | Domain registrar | `seaznsports.com` registration, auto-renew, WHOIS privacy | register/confirm; nameservers to Cloudflare | first | none if registered; squatter risk if not |
| 2 | Cloudflare | new zone `seaznsports.com` (same account) | add; records per sections 1 and 3: apex and `stg` (proxied to Fly), `_fly-ownership` (prod, stg), `_acme-challenge`, `g`, `n`, mail records | before everything | wrong SSL mode gives a loop; copy the old zone's mode |
| 3 | Cloudflare | **zone config does not migrate**: the origin-stamp Transform Rule (`x-seazn-origin-secret` = `CF_ORIGIN_SECRET`), security level, Browser Integrity, WAF custom rules, cache rules for `/help` and `/blog`, Redirect/Page Rules (incl. `www`), HSTS, Email Routing, Turnstile widget hostnames | export from old zone, recreate on new | before P3 | **without the stamp, `CF-Connecting-IP` is not believed and every per-IP limiter sees a Cloudflare edge address: shared buckets, mass 429** |
| 4 | Fly | certs `seaznsports.com`, `stg.seaznsports.com` (+ `games.` if live) on `seazn-club-prod` / `-stg`; keep old certs | `fly certs add` | P0 | cert issuance waits on DNS |
| 5 | Fly secrets (names only) | `TURNSTILE_HOSTNAMES` (exact match list), `EMAIL_FROM`, `EMAIL_REPLY_TO`, pinned `GOOGLE_REDIRECT_URI`, `YOUTUBE_REDIRECT_URI`, `LICHESS_REDIRECT_URI` if set, `STREAM_INGEST_HOST` if set | add new next to old (Turnstile list holds both until P6) | before P4 | Turnstile widget error 110200 on an unlisted host; empty hostname list refuses sign-in |
| 6 | Cloudflare Turnstile | widget allowed hostnames | add `seaznsports.com`, `stg.seaznsports.com` | before P3 | sign-in and registration refuse |
| 7 | GitHub | secret `CLOUDFLARE_ZONE_ID` is ONE zone; `INDEXNOW_ORIGIN` env | add a second zone-id secret; purge both zones (`prod-cdn-purge.test.ts` pins the step) | P1 code, P4 live | the new host serves a stale `/help` after deploy |
| 8 | Stripe, stg (test mode) | webhook endpoints (account and connected scopes) | add new URL (`stg.seaznsports.com`), then remove old | P3 | duplicate deliveries are idempotent in the route; verify |
| 9 | Stripe, live | webhook endpoints (1) and (2) | add 2 new endpoints, append their secrets to `STRIPE_WEBHOOK_SECRET` (comma list, no code), remove the old pair after a quiet week | P4 | a missed event class: compare event lists |
| 10 | Stripe, live | business URL, support URL and email, branding, account display name "seazn.club", **statement descriptor**, customer-portal return URL, Connect OAuth redirect URIs, Checkout success/cancel allow-lists, Connect branding | update at cutover | P4 | a changed statement descriptor makes customers not recognise a charge: disputes; tell the owner before the switch |
| 11 | Resend | domain `mail.seaznsports.com`; webhook URL; (later) delete `mail.seazn.club` | section 6 | P2, P4, P5+30 days | deliverability |
| 12 | Google Cloud | OAuth consent screen: authorised domains, home page, privacy URL, redirect URIs (`/api/auth/google/callback`, `/api/youtube/connect/callback`), JS origins | **add** new domain, new redirect URIs and new origins first (non-breaking); move home and privacy URLs last | see risk | **the YouTube-scope verification is in progress: changing the app's domain, home page or privacy URL can restart or fail the review, and a home page that redirects can fail a reviewer's check.** Recommendation: P4 waits for verification to be approved. If the owner cannot wait: add the new domain as an additional authorised domain only, keep home and privacy on `seazn.club`, and do NOT switch on the redirect for `/`, `/legal/privacy` until approval |
| 13 | Google Search Console | new Domain property `seaznsports.com` (DNS TXT); keep `seazn.club`; **Change of Address** from the old property; submit the new sitemap | after the redirects are live | P4, keep redirects permanently | search dip 3 to 6 months is normal |
| 14 | Bing Webmaster, IndexNow | add the new site and run **Site Move**; the IndexNow key is the file in `public/`, served on any host, so the new host needs no key change | submit the new sitemap and the new origin through `INDEXNOW_ORIGIN` | P4 | low |
| 15 | Lichess | OAuth is PKCE with no client secret (`LICHESS_CLIENT_ID`); only the redirect URI and the User-Agent string name the host | UA string in code; redirect URI is built from the origin; confirm Lichess needs no registration change; existing links keep their tokens | P3 stg round trip | a redirect-URI mismatch blocks online chess linking |
| 16 | PostHog | new managed proxy hosts `g.` / `n.seaznsports.com`; authorised URLs; project domains | create proxy first, then flip `NEXT_PUBLIC_POSTHOG_API_HOST` | P0 create, P4 flip | visitors get new anonymous ids on a new origin: expect a one-day step in "new users" |
| 17 | Sentry | none (DSN host is Sentry's); allowed domains if set | check | P3 | low |
| 18 | Revshare | program domain and cookie domain: code sets `data-domain=".seazn.club"` (30-day cookie) | change code and program setting together; affiliate links `?via=` keep working through the redirect (query is kept) | P4 | affiliate visits straddling cutover lose attribution |
| 19 | Phone app (`com.seazn.capture`, repo seazn.club.capture) | API base URL, Android intent-filter host, Play listing website/privacy, dev build for stg | ship a build that knows both hosts BEFORE cutover | P3 to P4, Play review 1 to 7 days | old installs call the old host: API stays served; app links on the new host do not open the app until the build is out |
| 20 | Sibling repos | `seazn.club.compositor` (overlay base), `onryde/seazn.club.workflow` (cron URLs), contract vendor copies | update to the new host; contract examples re-vendored, `$id` unchanged | after P4 | cron legs hit the old host: still served |
| 21 | LinkedIn, social profiles, Play/App Store listings, email signatures, Stripe invoices footer, sponsor decks | website URL and bio links | update after P4 | P5 | none |
| 22 | Printed and shared material | posters, TV instructions ("type `seazn.club/tv/...`"), sponsor lower thirds | nothing to do; old URLs keep working (rule b); new prints say the new host | P5 | the new host is 5 characters longer to type on a TV remote and to fit in a lower third: owner decides whether to keep `seazn.club/tv` as the typed vanity form |

### Ordering constraints (what must exist before what)

1. The new zone is authoritative (nameservers switched, records resolving) before any Resend domain verification or Fly cert issuance:
   both read DNS. Resend's DKIM, return-path and SPF records are created from Resend's own listing, never copied from the old zone.
2. `mail.seaznsports.com` is a fresh domain, verified end to end (DKIM, SPF, DMARC, send test) before `EMAIL_FROM` changes. The old
   `partially_failed` `mail.seazn.club` is replaced, not repaired and cloned; it is removed 30 days after cutover.
3. Webhooks run on both URLs during dual-serve, because `/api/webhooks/*` is SERVED on the old host (section 5). Stripe: add the new
   endpoints and append their secrets to `STRIPE_WEBHOOK_SECRET` before removing the old ones. Resend: edit the URL in place (one
   secret) unless the comma-list change ships. Remove an old endpoint only after a quiet week and a delivery-count comparison.
4. Turnstile hostnames (dashboard and `TURNSTILE_HOSTNAMES`) before the first sign-in or registration on the new host.
5. Zone-config parity (row 3) before P3 on stg and again before P4 on prod; the Transform Rule must carry the SAME `CF_ORIGIN_SECRET` value.
6. Google: new domain verified in Search Console and listed as an authorised domain before any new redirect URI is used; consent-screen
   home and privacy URLs last, and only after the verification decision (row 12).
7. Phone build with both hosts is in the store before P4b.
8. The PostHog proxy CNAME is healthy before `NEXT_PUBLIC_POSTHOG_API_HOST` flips (a build arg, so it rides the P4a release).
9. The second `CLOUDFLARE_ZONE_ID`-style secret exists before the first prod deploy that serves the new host.

## 8. Phases, gates, rollback

| Phase | Work | Who | Exit criteria | Rollback |
|---|---|---|---|---|
| **P0** acquire, DNS, certs | rows 1 to 4 of section 7; PostHog proxy hosts; Resend domain verified; zone config copied | owner (agent scripts nothing) | `curl -I` on `seaznsports.com` and `stg.seaznsports.com` returns the app (200) with a valid cert; both old and new answer the same Fly image; nothing in the product changes yet | remove the new zone's records; zero user impact |
| **P1** code, in waves | W1 one-origin core (`site-config`, `siteOrigin()` collapse, `legacy-host.ts`, `assetlinks.ts`, flag OFF); W2 literal URL builders (17 files) to `siteOrigin()`; W3 copy, mail constants, dictionaries x4, legal, help, blog, marketing (docs-follow-product in the same PR); W4 test, e2e, smoke codemod; W5 config (fly, wrangler, workflows, `.env.example`, `openapi:gen`, contracts regen); W6 the guard and its burn-down to zero | agents (`implementer-sonnet`, `reviewer-sonnet`; one Opus whole-branch review) | each wave: its scoped vitest paths green (JSON reporter, counts pasted), tsc and lint on touched files, no full suite locally; W6: guard green with `scanned` and marker counts reported | revert the wave; flag is OFF so prod behaviour is unchanged |
| **P2** email | rows 11 and the mail part of 5 and 6; inbound aliases; `EMAIL_FROM`/`EMAIL_REPLY_TO` on stg | owner + one agent for the stg env | test mail from stg to 3 providers lands, passes DKIM/SPF/DMARC, links point at `stg.seaznsports.com`; inbound test mail reaches the mailbox | `EMAIL_FROM` back to old |
| **P3** staging first | stg release with new origin; Stripe test-mode and Google/Lichess round trips on `stg.seaznsports.com`; Turnstile; PostHog; app build with both hosts submitted; zone config parity checked | agents run specs; owner does dashboards | section 9 on stg: full set green; ONE full e2e run by the orchestrator (the integration point); Google decision taken (section 7, row 12) | redeploy previous stg image |
| **P4** production | P4a release with new origin and flag OFF; owner checks new host by hand; P4b flip `LEGACY_HOST_REDIRECT=1`; webhooks, Stripe live profile, Search Console Change of Address | orchestrator + owner | new host is canonical everywhere (counts in section 9); old host redirects per the class table; webhook deliveries green for 24 h; no 429 spike; mail delivering | P4b: unset the flag (seconds). P4a: redeploy the previous release (old origin). Both hosts keep serving throughout |
| **P5** watch (30 to 90 days) | Search Console coverage and crawl errors, 404 and 5xx on both hosts, Resend bounce and complaint rates, PostHog step, Stripe disputes, old-host traffic by class | orchestrator weekly | no unexplained 404 class; deliverability steady; indexed pages on the new host rising | flag OFF returns pages to old-host serving |
| **P6** later, NOT this programme | decide per "SERVED" class whether to retire it, and whether `seazn.club` ever lapses | owner | explicit written decision | n/a |

Cutover guard: do not run P4b inside a live-event window the owner names, and not on a Friday evening.

## 9. Test plan (proven by driving the product)

Every sweep reports how many items it checked; zero is a failure. Expected values come from the declared tables
(`SITE_HOST`, the legacy class table, the dictionaries), never retyped.

| # | Proof | How | Anti-vacuity |
|---|---|---|---|
| 1 | No old name left | `legacy-domain-guard` (section 4) | reports `scanned`, `allowlistedByPath`, `allowlistedByMarker`; self-test positive and negative pairs |
| 2 | Redirect map | table-driven unit test over `legacyToCurrent` and the class table: one row per (host, path shape): `/`, `/en/pricing`, `/help/x`, `/blog/x`, `/live/o/c/d?tab=standings`, `/s/K7QX`, `/tv/CODE`, `/r/SZ-4F7K-2Q9D`, `/day/md_x`, `/score/dl_x`, `/app/score#frag`, `/embed/divisions/x/standings`, `/robots.txt`, `/sitemap.xml`, `/api/v1/x` (POST, served), `/api/webhooks/stripe` (served), `/overlay/fixtures/x?key=k` (served), `/.well-known/assetlinks.json` (200), `www.`, `stg.`, `games.` | row count asserted equal to the table length; a row-less class fails; the route-tree sweep fails on an unclassified top-level route |
| 3 | Status codes | GET 301, HEAD 301, POST to a redirected page 308, POST to a served path not redirected | each method asserted separately |
| 4 | Host-based e2e | Playwright with `extraHTTPHeaders: x-forwarded-host: seazn.club` (the seam `games.spec.ts` already uses), flag ON and OFF; fragment kept across the redirect in a real browser; iframe snippet (old `src`) renders the widget and the old resize script matches | flag-OFF positive pair: old host serves the app unchanged |
| 5 | Canonical / SEO on the new host | every `<link rel=canonical>`, every hreflang alternate, `og:url`, JSON-LD `url`, every `<loc>` in the sitemap, `robots.txt` Sitemap line, `llms.txt`, RSS: all start with `siteOrigin()` and contain no old host | counts of pages, alternates and `<loc>`s reported; sitemap `<loc>` count equals the sitemap's declared URL count |
| 6 | Emails | render every template kind in 4 locales (the outbox kinds and the `emails.json` keys) and assert: sender domain, Reply-To, every `href` on the new host, no old host, footer text | number of templates x locales reported, equals the dictionary key count for emails |
| 7 | QR | decode (`jsqr` is already a dependency) the poster PDF QR, `r/[ref]` ticket QR and the TV scoring QR | decoded host equals `SITE_HOST`; count of codes decoded reported; one decoded value must differ from a typed constant |
| 8 | Sequence: old link, new world | magic link requested before the flip, clicked after (old host, query kept): signs in on the new host or fails with a clear message; an organiser signed in on the old host after cutover lands signed OUT on the new host once | both outcomes asserted |
| 9 | OAuth round trips on stg | Google sign-in, YouTube connect, Lichess link, Stripe Checkout (test card), Connect return | each returns to `stg.seaznsports.com` |
| 10 | Scoring continuity | a pad open on the old origin with queued offline taps, flag ON, 14-day window: taps drain through the old-host API; after the window `/score` redirects | queue length before and after asserted |
| 11 | App links | `assetlinks.json` 200 and JSON on BOTH hosts (no redirect), lists the prod package on both apex names | both hosts checked |
| 12 | Webhooks | smoke (`resendWebhookSmoke`, Stripe) against the new host and the old host | 401 for a bad signature on both |
| 13 | Rate limits | a request through the new zone with the origin stamp is keyed by the visitor IP, without it by the Fly peer (`client-ip.test.ts` cases) and a live probe on stg | zone-parity check on stg before P4 |
| 14 | Scoped suites | for each wave only the vitest paths, e2e specs and walkthroughs covering its files; `e2e/mobile/` whole where UI text changes; no `-g` slice | JSON reporter, `numTotalTests` pinned |

## 10. Effort and risks

| Item | Estimate | Owner value |
|---|---|---|
| Code, waves W1 to W6 with review loops | 1 to 2 agent-days wall | one-origin makes the next domain change a config edit |
| Owner external config (rows 1 to 22) | 1 to 2 owner days spread over a week, plus waits | |
| Waits: Play review 1 to 7 days; Google review days to weeks; DNS and cert minutes to hours | | |
| Search dip after a domain move | 3 to 6 months to recover; permanent redirects shorten it | |
| Google YouTube verification restart | weeks if the domain changes mid-review | the single largest schedule risk |

Risks, biggest first. Items 1 to 3 were not in the brief.

| # | Risk | Mitigation |
|---|---|---|
| 1 | **Origin-bound browser state.** `seazn_session` is host-only (no `Domain`), so everyone is signed out once at cutover; the cookie-consent choice and PostHog ids are re-asked and reset; the offline scoring queue is IndexedDB (`queue-store.ts`) on the old origin and is stranded if a reload lands on the new one | accept one sign-out (a token in the redirect URL is a credential leak, rejected); announce in-app; 14-day SERVED `/score/**` drain; avoid event windows |
| 2 | **Zone config does not move.** The origin-stamp Transform Rule, WAF, cache rules, Turnstile hostnames and the purge zone id are all per-zone | checklist row 3, 6, 7; parity test on stg (test 13) |
| 3 | **Installed apps and printed paper hard-code the host.** Android app links need `assetlinks.json` answered 200 on the old host; the phone app calls the old API; capture descriptors minted before cutover carry old URLs | class table (API, overlay, well-known SERVED); phone build with both hosts ships first |
| 4 | Google verification restart | row 12 and the P4 gate |
| 5 | Money path: Stripe live endpoints and statement descriptor | add-then-remove, comma secrets; owner warned about the descriptor |
| 6 | HSTS `includeSubDomains` for a year on the old name | old zone and certs stay |
| 7 | Mail reputation of a new domain; `mail.` is already `partially_failed` | section 6, DMARC ramp |
| 8 | Test fixtures asserting lookalike hosts (`xstg.`, `.evil.test`) silently stop proving suffix logic | codemod keeps the lookalike shape; guard covers tests |
| 9 | Another session merging a literal `seazn.club` during the programme | the guard goes red; burn-down allow-list never grows |

### Owner-only action list, in order

1. Confirm `seaznsports.com` is registered, auto-renew on; put it on the Cloudflare account.
2. Export the old zone's config (Transform, WAF, cache, redirect and page rules, Email Routing, SSL mode, Turnstile hostnames) and list the four apex TXT records and who needs each.
3. Decide the Google verification path (finish first, or additional-domain-only) and the Play release date for the phone build.
4. P0: new zone records and Fly certs; PostHog proxy hosts; Resend `mail.seaznsports.com`; Turnstile hostnames; second CF zone-id secret in GitHub.
5. Inbound routing for support, privacy, legal, plus on the new zone; tell the agents where `plus@` goes.
6. P3: Stripe test-mode endpoints, Google and Lichess redirect entries, stg round trips (agents run the specs).
7. Name the live-event windows to avoid; pick the P4 date.
8. P4: Stripe live endpoints and business profile; Resend webhook URL; Search Console and Bing site move; Revshare program domain.
9. P5: update LinkedIn, store listings, signatures, sponsor decks; watch the numbers weekly.

## 11. Open questions (only those that block)

1. Is `seaznsports.com` already registered, and on the same Cloudflare account as `seazn.club`?
2. Is the apex MX Cloudflare Email Routing or a mailbox provider, and how are replies from support@ sent today?
3. What are the `try.`, `hello.`, `links`, `live` and `live.stg` records for, and was `games.seazn.club` ever live?
4. Brand: confirm "Seazn Club" stays (ruling a) so copy changes the host text only.
5. Google YouTube-scope verification: current state, and may P4 wait for approval (recommended)?
6. Phone app: who ships the both-hosts build, and by when?
7. Live events, tournaments or printed sponsor material in the next 4 weeks that fix a cutover window or freeze?
8. Old aliases and old zone: confirm "forever" for mail aliases and the zone (cost: one renewal a year), and 14 days for the `/score` drain.
