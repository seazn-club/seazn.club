# Domain migration: seazn.club to seaznsports.com (web, email, everything)

Status: design, for owner review. Date: 2026-12-16 (revised same day: hard cutover). Docs only: no code, config or DNS changes here.
Method: inventory by `git grep` over tracked files at `origin/main` (6dc9d47d58), plus the connected-account facts the orchestrator
read on 2026-12-16 (section 3). Nothing here was verified against prod or stg; no network call was made.

## 1. Goal, owner decisions, rulings

**Owner decisions (final, relayed by the orchestrator 2026-12-16):** the product moves completely to `seaznsports.com` (domain, email,
everything that names it). **There are no active customers:** production was used once, by the owner, to play badminton (one
competition, nine played divisions); all else is test data. So this is a HARD CUTOVER: no dual-serve programme, no drain windows, no
gates protecting users who do not exist. The old domain stays only as a cheap 90-day redirect so that competition's links keep working.

Rulings. "Provisional" = the orchestrator's, "Recommendation" = this spec's. None is an owner approval (AGENTS.md failure class 17).

| # | Ruling | Status | Cost if wrong |
|---|---|---|---|
| a | Brand name "Seazn Club" stays; domain-only change. Where copy prints the HOST as a name ("Showcase on seazn.club", footers, OG images) the host text changes, the brand word does not. | Provisional | A rename doubles copy, logo and legal work; a separate programme |
| b | `seazn.club` redirects to the same path on `seaznsports.com` for a fixed **90 days** from cutover; old mail aliases forward for the same 90 days; then the owner decides (extend or let the zone lapse). Not "forever". | Provisional | The competition's shared or printed links die on day 91 unless extended; a renewal fee otherwise |
| c | Subdomain map below. | Provisional | An unmoved subdomain keeps the old brand |
| d | The redirect lives in the app (`proxy.ts` plus one module), not in Cloudflare dashboard rules. | Recommendation | Dashboard-only logic cannot be unit-tested; app logic costs one cheap request per old-host hit |
| e | The `$id` of the two contract generators stays on the old name as an opaque identifier (shared byte-for-byte with the capture and compositor repos). Every other literal changes, including ICS `UID`/`PRODID` (no calendar subscribers to protect). | Recommendation | Changing `$id` forces a 3-repo contract re-vendor for no user value |
| f | No data rewrite and no dual-serve phase. The new host serves the same app from P0 only because Fly cannot issue a cert before DNS points at it. | Recommendation | None visible |
| g | While an old Android build is in use, `/api/**` and `/.well-known/assetlinks.json` are exempt from the redirect (section 8). | Recommendation | A redirect breaks the old build's API calls and its app-link verification |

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
`legacy-host.ts`. Mutation check once (add a literal, watch red, restore from a `cp` backup). It lands LAST in P1, after the codemod.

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
| `noreply@mail.` | `EMAIL_FROM` | `noreply@mail.seaznsports.com` |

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
| 10 | Stripe, live | business URL, support URL and email, branding, account display name "seazn.club", statement descriptor, customer-portal return URL, Connect OAuth redirect URIs, Checkout success/cancel allow-lists | update at cutover | P4 | low |
| 11 | Resend | domain `mail.seaznsports.com`; webhook URL; delete `mail.seazn.club` | section 6 | P2, P3, day 90 | deliverability |
| 12 | Google Cloud | OAuth consent screen: authorised domains, home page, privacy URL, redirect URIs (`/api/auth/google/callback`, `/api/youtube/connect/callback`), JS origins | **add** the new domain, redirect URIs and origins first (non-breaking); move home and privacy URLs last | P3 add, P4 move | **the YouTube-scope verification is the owner's own review in progress: changing the app domain, home page or privacy URL can restart or fail it, and a home page that redirects can fail a reviewer's check.** Recommendation: cut over after approval. If the owner cannot wait, add the new domain as an additional authorised domain only, keep home and privacy URLs on `seazn.club`, and keep those two pages from redirecting until approval |
| 13 | Search Console, Bing, IndexNow | new Domain property (DNS TXT) and Bing site; submit the new sitemap; the IndexNow key is the file in `public/`, served on any host | submit through `INDEXNOW_ORIGIN` | P4 | none |
| 14 | Lichess | OAuth is PKCE with no client secret (`LICHESS_CLIENT_ID`); only the redirect URI and the User-Agent string name the host | User-Agent in code; redirect URI built from the origin; confirm no registration change | P3 stg round trip | a redirect-URI mismatch blocks online chess linking |
| 15 | PostHog | new managed proxy hosts `g.` / `n.seaznsports.com`; authorised URLs | create the proxy first, then flip `NEXT_PUBLIC_POSTHOG_API_HOST` (a build arg, so it rides the cutover release) | P0 create, P4 flip | anonymous ids reset on a new origin: a one-day step in "new users" |
| 16 | Revshare | program domain; the code sets `data-domain=".seazn.club"` (30-day cookie) | change code and program setting together | P4 | none that matters |
| 17 | Sibling repos, phone app | `seazn.club.compositor` overlay base, `onryde/seazn.club.workflow` cron URLs, contract vendor copies; the Android app (section 8) | update to the new host; contract examples re-vendored, `$id` unchanged | P4 | cron legs fail on a redirect if not updated |
| 18 | Listings, profiles | LinkedIn, social profiles, Play listing, email signatures, Stripe invoice footer | update the website URL | after P4 | none |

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

## 8. Android app (Play Store)

Facts read from the repo. The app is `com.seazn.capture` (staging build `.dev`); the store URL is `PLAY_STORE_URL` in `lib/app-store.ts`
(play badge, JSON-LD, app-fallback page). `assetLinksFor(origin)` in `lib/assetlinks.ts` matches EXACT hostnames: `seazn.club` lists
`com.seazn.capture` with three Play app-signing SHA-256s, `stg.seazn.club` the `.dev` package with the debug key, every other host
`[]`; `app/.well-known/assetlinks.json/route.ts` serves it for `siteOrigin()`, no redirect. The app source is NOT in this repo.

- **Verified app links are OFF on `seaznsports.com` until the switch lists the new hostnames.** P1 W1 replaces the hostname `switch`
  with the production host from `siteOrigin()` and the `stg.` prefix for the dev package. `assetlinks.test.ts` moves with it: packages and
  fingerprints stay typed from the spec, new-host rows and a lookalike row are added, and the debug key must still never appear on prod.
- **The binary bakes the host.** The manifest intent-filters (host `seazn.club`), the API base URL and any deep-link or scheme config
  live in the app repo, so a NEW BUILD plus a Play release (review takes days) is needed for the app to open links on the new host and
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

## 9. Phases, gates, rollback

| Phase | Work | Who | Exit criteria | Rollback |
|---|---|---|---|---|
| **P0** buy and zone | rows 1 to 4 and 15 (create); new records; Fly certs; Resend domain verified; zone config copied | owner | `curl -I` on `seaznsports.com` and `stg.seaznsports.com` returns the app with a valid cert; product unchanged | remove the new records |
| **P1** one-origin code | W1 `site-config`, `siteOrigin()` collapse, `legacy-host.ts` (redirect wired, inert until the origin is on the new domain), `assetlinks.ts`; W2 the 17 literal URL builders; W3 copy, mail constants, dictionaries x4, legal, help, blog, marketing; W4 test, e2e and smoke codemod; W5 config (fly, wrangler, workflows, `.env.example`, `openapi:gen`, contracts regen); W6 the guard | agents (`implementer-sonnet`, `reviewer-sonnet`; one Opus whole-branch review) | per wave: scoped vitest paths green (JSON reporter, counts pasted), tsc and lint on touched files, never the full suite locally; W6 guard green with its counts | revert the wave; prod origin is unchanged until P4 |
| **P2** email | rows 6 (mail part), 11, inbound aliases; stg `EMAIL_FROM` | owner + one agent for stg | stg test mail lands at 3 providers, passes DKIM/SPF/DMARC, links point at `stg.seaznsports.com`; inbound test reaches the mailbox | `EMAIL_FROM` back |
| **P3** third parties, ONE window | stg first (Stripe test mode, Google and Lichess round trips, Turnstile, PostHog, the stg release with the new origin), then prod: the ADD half of rows 5, 8, 9, 11, 12, 14 and the second purge secret | owner does dashboards; agents run the specs | section 10 green on stg; ONE full e2e run by the orchestrator (the integration point); Google decision taken (row 12) | remove the added entries; old ones still stand |
| **P4** cutover + 90-day redirect | release with the new origin (fly build args, runtime env, `wrangler` deploy); old hosts redirect; rows 10, 13, 16 to 18; Android build submitted (section 8) | orchestrator + owner | section 10 on prod: canonical, sitemap, QR, mail, webhooks (24 h of green deliveries), no 429 spike; old links redirect | redeploy the previous release (old origin; the redirect is inert then) |
| Day 90 | owner decides: extend, or delete the redirect module and exemptions and let the old zone and aliases lapse; remove old webhook endpoints | owner | written decision | n/a |

## 10. Test plan (proven by driving the product)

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

## 11. Effort and risk

Code (W1 to W6 with review loops): 1 to 2 agent-days. Owner external config (rows 1 to 18, mostly dashboards): about 1 owner-day plus
DNS, cert and Resend waits; Play review adds days to the app release only. **Total about 3 working days; overall risk low.**

Risks, biggest first.

| # | Risk | Mitigation |
|---|---|---|
| 1 | **Cloudflare zone config does not move.** The origin-stamp Transform Rule, WAF, cache rules, Turnstile hostnames and the purge zone id are per-zone; a miss means mass 429s, a refused sign-in or a stale `/help` | rows 3, 5, 7; parity probe on stg (test 8) |
| 2 | **Google YouTube verification** restarts or fails if the app domain, home page or privacy URL changes mid-review | row 12: cut over after approval, or the additional-authorised-domain path |
| 3 | **Mail reputation** of a new domain; `mail.` is already `partially_failed` | section 6: verified fresh domain, tracking off, DMARC ramp, stg test sends |
| 4 | Android app links dark on the new host until a new build ships; old builds need the old API | section 8: exemptions, build submitted in P4; not a gate |
| 5 | Lookalike-host fixtures (`xstg.`, `.evil.test`) stop proving suffix logic after a blind replace; a stray literal merges meanwhile | the codemod keeps their shape, test 2 holds a lookalike row; the guard goes red |

### Owner-only action list, in order

1. Confirm `seaznsports.com` is registered (auto-renew) and on Cloudflare; export the old zone's config and list the four apex TXT records.
2. Decide the Google verification path (cut over after approval, or additional authorised domain only).
3. P0: new zone records, Fly certs, PostHog proxy hosts, Resend `mail.seaznsports.com`. P2: inbound routing; say where `plus@` goes.
4. P3: Turnstile hostnames, second zone-id secret, Stripe test and live endpoints, Google and Lichess entries, Resend webhook URL.
5. P4: Stripe business profile, Search Console and Bing, Revshare, Play Console listing, privacy URL and contact email, the new Android build.
6. Day 90: decide extend or lapse.

## 12. Open questions (only those that still block)

1. Is `seaznsports.com` bought, under exactly that spelling, and on the same Cloudflare account as `seazn.club`?
2. Brand: confirm "Seazn Club" stays (ruling a), so copy changes the host text only.
3. Is the apex MX Cloudflare Email Routing or a mailbox provider, and how are replies from support@ sent today?
4. What are `try.`, `hello.`, `links`, `live` and `live.stg` for, and was `games.seazn.club` ever live?
5. YouTube-scope verification: current state, and may the cutover wait for approval (recommended)?
