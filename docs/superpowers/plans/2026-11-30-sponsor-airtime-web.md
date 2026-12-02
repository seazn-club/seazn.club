# Sponsor airtime, web SERVER half — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ship, as one early PR on `main`, everything the web owes the phone's sponsor proofs and the page's airing
reports EXCEPT the page's emitter: the two vendored contracts, the migration, the airing route and the proof route with
their guards, one credited figure for every report reader, the organiser's and sponsor's view of it, and the privacy
entries.

**Architecture:** `recordAirings` stays the one writer of airing semantics; a phone ADAPTER (`phone-airings.ts`)
resolves the session from the page's phone key and calls it with `writer: 'phone'`. Proofs reuse the compositor's frame
store through a token-free core. Credit is computed at READ by one SQL view (`sponsor_airings_credited`) that trims
phone rows to the session's live window, read across the sealed session table by one narrow SECURITY DEFINER function.
Nothing in this PR calls the airing route: the page's emitter is the overlay plan's T4b (R61), so the seam is inert on
purpose until then and is proven here by tests that drive the real route, writer, view and readers.

**Tech Stack:** Next.js route handlers (read `node_modules/next/dist/docs/` before touching one), zod 4 +
`z.toJSONSchema`, `postgres` (porsager) with `withTenant`, Flyway SQL, vitest (node env) + ajv 2020, Playwright (CI).

**Spec:** `seazn-club/seazn.club.capture` `docs/superpowers/specs/2026-11-30-sponsor-airtime-proof-design.md` @
`2dc36f0398` (capture PR #82; its only change since `105f0c8d` is R61 in §6.7/§15). Read with `gh api
"repos/seazn-club/seazn.club.capture/contents/<path>?ref=2dc36f0398" -H "Accept: application/vnd.github.raw"`. Binding
beside it: `.superpowers/sdd/per-sport-overlay/airtime-web-plan-inputs.md`, `airtime-spec-crosscheck.md` and
`airtime-web-plan.review.md` (main checkout); the phone plan (same capture PR,
`docs/superpowers/plans/2026-11-30-sponsor-airtime-phone.md`, root's F3 confirmation at `25b8ae76`); our overlay spec's
R53, R55–R61 (`docs/superpowers/specs/2026-11-29-per-sport-overlay-design.md`). Spec sections are cited as §n.

**Re-pinned against `origin/main` `0db0ff570c`**, and checked unchanged at `30c1dd8713` (#1333 moved only generated
OpenAPI among the pinned files). Every `file:line` is that tree's; each task's Step 0 re-pins before building.

**Round 2 (2026-11-30)** closes the plan review (`airtime-web-plan.review.md`: F1–F7, m1–m13, the gap hunt) and the
coordinator's calls on F1, F2, F3, F5, F6 and F7. Findings are cited as F*n*/m*n* where they land. **Round 3
(2026-11-30)** folds in the review's round-2 minors R2-1 … R2-10 (the plan was approved at round 2), cited as R2-*n*.

---

## Global Constraints

- **Branch and worktree:** `feat/sponsor-airtime-server` from `origin/main`, worktree
  `/Users/ashokhein/github/seazn.club/.claude/worktrees/airtime-server` (`$WT`). `$SCRATCH` is the session's scratchpad.
  Every command starts `cd $WT && …` in the same call (AGENTS: the shell cwd resets). One PR (owner R61).
- **Ships alone, early (R61). Files it shares with the overlay branch (m11)**, each a rebase point the overlay plan is
  told about in T9: `server/sponsors/airings.ts` (`hold_ms`, `writer`, the token-free frame core),
  `server/sponsors/assign.ts:248-252` and `server/overlay/overlay-access.ts:11-12` (comments only, §6.5),
  `server/relay/__tests__/rls-static.test.ts` (F1; overlay T7b edits `:33`, `:121`), the barrel
  `server/api-v1/schemas/index.ts` (one re-export line), and the generated `openapi/v1.json` / `v1.public.json`
  (**regenerate on rebase, never merge by hand**). `api-v1/schemas/streaming.ts` is NOT edited: the airing route's
  schemas live in their own module (m11).
- **Do NOT touch:** the overlay page and stage (`components/overlay/**`; READ-ONLY imports in tests are fine, e.g.
  `carouselMomentId`), `components/overlay/live/**` hooks and `overlay-health.ts` (no edit at all: its strings and
  constants are held to the contract by a test, never changed — T4b owns the card words), the phone repo,
  `lib/overlay-compositor.ts`, `sponsor-card.tsx`, `use-moment-queue.ts`, `RelayAiring` (`streaming.ts:602-609`, the
  beat stays strict), `recordAirings` rules 0–5 (§6.1.5: "unchanged"), `assignmentsFor`'s `aired` (`assign.ts:118`)
  and `deleteUndoneUnaired` (`assign.ts:181-189`) — **aired = any airing row, open or closed, credited or not** (C1).
- **Migration number: next free at dispatch, currently V566.** PR #1333 (`fix/atomic-correct`) merged
  `V565__score_events_replaces_event_id.sql` to `main` (2026-11-30 17:46Z, `30c1dd8713`); no ref holds V566–V579 and
  the only other open migration PR is #1148 (V497) (scan 2026-11-30 of every remote branch and every open PR's
  `db/migration/deltas`; the reviewer's scan of every local worktree agrees). File name
  `V566__sponsor_airtime_proof.sql`. It names none of the fold's four words `stream`, `capture`, `youtube`, `seazn`
  (`server/relay/__tests__/_stream-migration.ts:29`; V492 header `:23-25`), and its CONTENT is the fold's one named
  exception (F1, T3). Overlay T4/T7/T7b take V567+ (overlay plan round 18).
- **The session table stays sealed** (V410 `:15-23`): no grant, no policy on `fixture_stream_sessions`. The only way
  across is `sponsor_live_window(uuid)`, and `rls-static.test.ts` pins that it stays the only one (F1).
- **One credited figure, one source:** the view. No TypeScript copy of the verdict or the trim. Readers read
  `credited_ms`, `verdict`, `counts_as_shown`.
- **Credentials:** the phone key travels in `Authorization: Bearer` only, never a query, a log line, a Sentry extra or
  a record; the tok likewise; the image bytes are never logged. Both new routes answer `private, no-store`.
- **Copy:** every new user-facing string in `apps/web/src/dictionaries/{en,es,fr,nl}/ui.json`, then
  `npm run i18n:gen-keys` (root `package.json:61`). `/legal` is static English (the sibling tests pin it).
- **Tests (TEST-STRATEGY, owner 2026-09-28):** list each task's state transitions and empty case first; every sweep,
  table and invariant counts what it checked and pins the count (zero is a failure); expected values come from the spec
  (§6.5's rules, §7.2's bounds and answer table) or from declarations (`AIRING_HOLD_MS`, `SPONSOR_STYLE_BY_SIZE`,
  `SCENE_CAROUSEL_MS`, the engine's `naturalBreaks`), never from the code under test; one mutant per guard, killer
  named. **Time (m8):** a row the view reads as OPEN is dated relative to the database's `now()` (or far in the past),
  never at a fixed instant — the view's clock is the DB's (D13), so a fixed future date credits 0 until it passes.
- **No absence guard tests (owner, 2026-11-30):** "when you remove something, don't write guard test for removing
  code." No test row asserts that removed code, copy or wording is gone (no grep for gone code, no "stays removed"
  sweep); test the new behaviour positively instead. Security and behaviour invariants stated as negatives (no grant on
  a sealed table, another org reads 0, a key in no log line) are not removals and stay.
- **Mutants never touch a committed file in place without a backup.** Copy first (`cp f $SCRATCH/f.bak`), mutate,
  run, restore with `cp` — never `git checkout <file>`. A SQL mutant of the view or function is applied to the test
  database with `create or replace` from a scratch `.sql` file and reverted by re-running the migration's statement.
  The two mutants a static test can only see in the deltas directory (F1's edit of V566, R2-7's scratch copy beside
  it) use the same `cp` backup and restore, or delete the copy; afterwards `git status --porcelain db/migration/deltas`
  shows only V566, unchanged.
- **Scoped verification only (owner 2026-09-28, 2026-11-11).** Never the full vitest suite, never full `tsc`, never a
  local Playwright run (owner 2026-10-19: e2e = `gh workflow run e2e.yml --ref feat/sponsor-airtime-server`). Never a
  bare build: `seazn-env` only. Pure vitest:
  `cd $WT/apps/web && DATABASE_URL= npx vitest run --reporter=json --outputFile=$SCRATCH/r.json <paths>`.
  DB vitest: the same with the `seazn-local-env` skill's fresh database (`db:apply` AND `sync:sports`; confirm
  `show data_directory` is yours). Read `jq '{total:.numTotalTests,passed:.numPassedTests,failed:.numFailedTests,
  files:[.testResults[].name]}' $SCRATCH/r.json`, confirm every file resolves under `$WT`, and pin `numTotalTests`.
  Lint touched files with `rtk proxy npx eslint <files>` and read `✖ N problems`. `grep -a` always.
- **OpenAPI drift:** `npm run openapi:gen && git status --porcelain` empty after each route task (RULES "Pre-commit").
- **Agents (m13):** every task is the repo `implementer` then the repo `reviewer`; their models live in
  `.claude/agents/*.md` and are never restated or overridden here. UI tasks (T6, T7) load `frontend-design`; server
  tasks read `apps/web/src/server/MODULARIZATION.md` (no file here crosses 1500 lines: `airings.ts` 469, `report.ts`
  387, `capture-schemas.ts` 663; `capture-contract.test.ts` is 2466, so new contract assertions go in NEW test files and
  only its pinned tables are edited).
- **Commits:** one cohesive red→green commit per step group; `git commit -F - -- <paths>`, never `-a`; messages end
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Premises re-pinned — false or short (P-rows)

| # | The premise | What the tree says | What this plan does |
|---|---|---|---|
| P1 | Dispatch: the migration is `hold_ms`, the phone kind and the function | §14 also carries `sponsor_airings.writer`, the four proof columns and the view, in one migration | Follow §14 (T3) |
| P2 | §6.2.3/§7.2: a proof with `image: null` is stored with its times | `sponsor_airing_frames.path` is `not null` (V492 `:161`); ONE trigger function serves the delete and the move triggers (V492 `:189-200`) and inserts `old.path` into `path text primary key` | `path` nullable for `kind = 'phone'` only (a per-kind check); the shared function skips a null `old.path`, which covers both triggers (T3) |
| P3 | §6.2.3: same `airingFramePath`, phone "first proof stands" by `on conflict do nothing` | `storeAiringFrame` puts the OBJECT first, then upserts (`airings.ts:365-378`); a second phone proof would overwrite the first's bytes before the row insert refuses | The phone write claims the ROW first with `path` null, puts the object, then sets `path` (D6) |
| P4 | §7.2 `capturedAt`: "10 min skew rule" | §6.4.4 and §8 hold proofs offline and accept them up to 30 min after the session ends | Refuse only a `capturedAt` more than `AIRING_CLOCK_SKEW_MS` AHEAD (D8); `capturedAt` is forensic, never in the credit. Root told: §7.2's wording (T9) |
| P5 | §6.5 open-row end `coalesce(ended_at, least(now(), started_at + hold_ms))`; "no `hold_ms` credits 0" | Postgres `LEAST` ignores NULL: with `hold_ms` null the expression is `now()`, unbounded | The view special-cases it: open + null hold ⇒ end = start (T3 O4) |
| P6 | §6.5 the function compares `current_setting('app.current_org', true)` | The house reads it through `current_org_id()` (V102 `:30-34`); a raw `''` cast to uuid throws 22P02 | The function uses `current_org_id()` (T3) |
| P7 | §7.1 names `overlay-airing.v1` like a contract | The phone's vendor script refuses any non-`capture-` file in `docs/contracts` | `overlay-airing.v1` is a zod module + OpenAPI entry only (T4) |
| P8 | Help (`content/help/sharing/sponsors-hub.md:30`) must change with airtime | After THIS PR nothing produces phone airings, so "their airtime is not recorded" stays TRUE | T4b owns the edit (T9) |
| P9 | §6.3/§6.5 "the explicit end wins" | A session-end close before a retried page `end` makes rule 5 answer `resent` (`airings.ts:155-159`); §6.1.5 keeps rules 0–5 | Pinned as known, bounded by `hold_ms` (T4); PR body "Found, not fixed" |
| P10 | `AIRING_HOLD_MS` is the hold | `sponsor_assignments.hold_ms` also exists (`assign.ts:104,116`) | Stamp from `AIRING_HOLD_MS` (§6.1.5); routed to overlay T4 |
| P11 | V565–V567 are the overlay plan's | #1333 merged V565 | V566 here; overlay V567+ |
| P12 | Spec line pins | Showings `report.ts:322-333` (spec `:326-331`); `assign.ts:248-252` (spec `:250`); `overlay-access.ts:11-12` (spec `:12`) | Re-pinned |
| P13 | The new migration only has to keep its NAME out of the fold (F1) | `rls-static.test.ts` "the fold misses no delta that touches a stream table — chosen by name, checked by content" (`:155-166`) reads every delta ≥ V410: the definer body's `from fixture_stream_sessions` touches, so it must be IN the fold; but in the fold "no grant to app_user" (`:168-174`) refuses V566's grants. Red either way | One suffix-pinned, content-checked exception for exactly this function, plus a mutant (T3) |
| P14 | Coordinator: `inVideoMs > onAirMs` is refused "per item (`invalid_item`)"; the phone vector marked it `contractValid: false` | The proof route takes ONE proof per request (phone plan Task 1 `requests[].body`). JSON Schema 2020-12 cannot compare two fields, and `.refine` emits nothing (`toJSONSchema` probe; ajv admits ZOD_ONLY by design, `capture-contract.test.ts:675-679`) | **Closed.** Web: the body IS the item, so the route answers **400 `invalid_item`**; the file states the rule in prose and lists the fixture in ZOD_ONLY (T2); 429 is the only retryable 4xx (root `25b8ae76`). Root aligned the vector at `aa36c806` (capture PR #82): the row is `schemaValid: true`, `serverAnswer: 400 invalid_item`, and the vector shape gains optional `schemaValid`/`serverAnswer`. The phone does not check the rule itself; it sends the proof and treats the 400 as final (R2-1) |
| P15 | T6's e2e can show a stored proof picture (F2) | `e2e.yml` points storage at `https://stub.supabase.co` with no service key; there is NO e2e storage double — the journey spec takes a `frameStored` branch and marks the frame NOT DRIVEN (`walkthrough/sponsors-journey.spec.ts:29-30,393-403`) | The picture moves to DB-gated vitest (storage faked); e2e keeps the verdicts and showings (T6) |
| P16 | Overlay T4b expects `overlay-airing.v1` in `docs/contracts/` (F4; overlay plan `:3187-3189`, Step 0 `:3239`) | P7 | T9 tells T4b in words; the orchestrator amends T4b's Depends-on and Step 0 |
| P17 | D10's request limit bounds airtime (F6) | `rateLimit(key, cfg)` counts calls, no cost (`lib/rate-limit.ts:70-93`); a 16-item batch spends one | A per-session START bucket spent once per start item (D10) |
| P18 | The compositor still's privacy entry stays true (F7) | `legal/privacy/page.tsx:36`: "shown to that sponsor **only** through a private report link … Deleting the sponsor ends its report links, so its stills are no longer shown to anyone"; T7 shows stills to every member | The edit is mandatory, in T8, wording owner-owed |
| P19 | `NEVER_KEY_ROUTES` proves a `/public/` route takes no API key (m12) | `key-scopes.test.ts:258-260` returns early for `/public/` | The airing route proves it with a route row instead (T4) |
| P20 | R2-8: a leaked key's forged row credits "up to the LONGEST declared hold" | FALSE (T3 review I2, `.superpowers/sdd/sponsor-airtime-web/T3-review.md`). The view takes a closed row's `ended_at` as reported (`V566:116`), and the writer accepts an end with only `started_at <= at` (`airings.ts:149-153`) and the ±`AIRING_CLOCK_SKEW_MS` check (`:182`). One row reaches about 20 min in one request, and the whole live window across requests | **Owner ruling R68 (2026-11-30): credit is NOT capped at the hold; the forgery risk is accepted.** No cap is added. T9's PR body states the real bound under "Known risks (accepted by owner)" |

## Decisions this plan makes (D-rows; reviewer checks them, the owner can overturn at plan review)

- **D1 `TITLE_HOLD_MS = 250`.** §13 leaves the number to this plan. 250 ms is about fifteen 60 Hz frames — far above
  the one-frame minimum, far below a card's 8 s hold. A health word never waits behind a PENDING card word (health goes
  first); it waits at most one hold behind a card word already WRITTEN (m6), and a card word waits at most one hold
  behind a health word. Device check 7 (phone plan Task 7) proves it; a change is a contract bump.
- **D2 The title twin lives in `apps/web/src/lib/overlay-title.ts`**, client-safe like `CaptureQrV2` in
  `lib/capture-qr.ts`, because T4b's client page imports its constants. `capture-schemas.ts` imports the moment-id twin
  from it (m7).
- **D3 The airing route also refuses a composed session** (`no_session`): a composed session's phone draws nothing
  (`scoreSourceOf`, `lib/stream-settings.ts:40-42`), and a phone row landing first would make the compositor's start a
  `resent` (rule 4). Composed sessions get the OBS page, not a phone key (`capture-phone.ts:165-174`).
- **D4 The proof route's composed guard answers 404 `no_session`** — no new word; the server logs `reason: composed`.
- **D5 The proof route resolves its code with `CodeCall` `"record"`** (`relay/domain/stream-code.ts:25-27`: wherever
  a `get` serves, from any phone, plus the 24 h tail), so a proof within `PROOF_LATE_MS` of an ended code is served.
- **D6 Phone frames: row first, `path` null; object; then `path` (P3, review gap "proven while uploading").** The row
  is claimed with `on conflict do nothing returning`; none ⇒ `resent`, nothing put. Then the object is put and the row's
  `path` set (`update … set path = $p where … and path is null`; the move trigger sees `old.path` null and, with P2's
  guard, tombstones nothing). So a row reads `proven` only once its object is stored. A failed put deletes the claimed
  row and answers 503 `unavailable` (F5). **Any failure after the claim tombstones the path** (R2-4, the compositor's
  precedent `airings.ts:379-387`, `tombstoneFrame(path)`): the put throws (it may have stored before timing out), the
  path-set throws, or the path-set touches 0 rows (the session or org was deleted mid-upload — the cascade removed a
  `path`-null row and tombstoned nothing). The drain keeps any object a row names again (`airings.ts:404`), so a
  retry's object survives its own earlier tombstone. Residuals, named in the PR body: a failed DELETE leaves a
  `path`-null row, read truthfully as `unproven`, and its retry answers `resent`; a re-send racing a failing first
  upload is answered `resent` and that picture is lost. Both are reported once under `FRAME_STORAGE_ROUTE`.
- **D7** `path` nullable for phone rows only (P2).
- **D8 `capturedAt`** is refused (422 `invalid`) only when more than 10 min ahead (P4).
- **D9 `why[]` of the airing route:** the adapter's `invalid_item` refusals first, then the writer's, each in item
  order. `AiringsRecorded`'s doc (`airings.ts:67`, "in item order") gains that sentence for the phone path, and the
  OpenAPI entry states it.
- **D10 Rates (F6, R2-3, R2-5).** Two buckets on the airing route, both spent only AFTER the key is accepted (a
  dead key's page gets 401 forever, never 429 — §6.1 item 2 drops a 401 and retries a 429): (1)
  `overlay-airing:${credentialKeyOf(req)}` `OVERLAY_AIRING_LIMIT` 1 200 requests an hour per key; (2)
  **`overlay-airing-start:${sessionId}` `OVERLAY_AIRING_START_LIMIT`, spent once per start the writer actually WROTE**
  (`recordAirings`' new `startsWritten`): inside the transaction, after the writer, before commit; a rule-4 repeat
  (`resent`), a `clock_skew` start and every refused item cost nothing; any spend refused ⇒ the transaction rolls back
  and the request is 429 with `Retry-After`, nothing written. `windowSeconds: 600`, `max = ceil(1.5 × 600 000 / the
  shortest declared hold)` from `AIRING_HOLD_MS` — today ceil(1.5 × 600 000 / 8 000) = 113; it moves with the
  declarations (a shorter overlay-T4 chip hold raises it). No `capture-fail:` spend (R2-5, dropping round-1 m10): the
  key is HMAC-SHA256 truncated to 128 bits (`phone-overlay-key.ts:5,25`), so throttling failures buys nothing
  (`capture-http.ts:109-111` says the same of the tok), and a spent fail bucket would turn a dropped 401 into a 429
  the page retries for its whole life. Proof route: `CAPTURE_SPONSOR_PROOF_LIMIT` 240 an hour per code (§6.2.1), its
  own bucket like `records`.
- **D11 Bodies:** airing route 16 384 bytes (§7.1); proof route `CAPTURE_SPONSOR_PROOF_BODY_MAX_BYTES` = 90 112 (a
  65 536-byte image is 87 384 base64 characters, plus the fields), both read with a counting cap before any parse; the
  proof path is excluded from `proxy.ts`'s matcher like `records` (`proxy.ts:419-436`).
- **D12 Display:** a compositor showing carries no verdict label (its frame is its proof, as today); phone showings
  carry proven / not proven / not in the video. An OPEN row keeps "Still being counted" on its card while its elapsed
  credit counts in the totals (§6.5).
- **D13 The view's open-row clock is the database's `now()`** (one instant per transaction); the readers' `now`
  argument keeps placing the period windows only. Tests follow the Time rule above (m8).
- **D14 JPEG size** is read by a pure SOF reader (`jpeg-size.ts`); `sharp` is a test-only oracle here.
- **D15 Proof answers (P14, root `25b8ae76`).** The body is the item: `inVideoMs > onAirMs` ⇒ **400 `invalid_item`**.
  The phone treats every 4xx except 429 as a final `Refused`, so **429 is the only retryable 4xx** (5xx retry). The
  contract carries both as machine-readable `$defs.statuses` (word → status) and `$defs.retryable`
  (`["rate_limited", "unavailable"]`), and states them in prose.
- **D16 Airing ids (F6).** On the phone path every item's `momentId` must match `capture-overlay-title.v1`'s
  `$defs.momentId` AND `isFrameMomentId` (a declared break kind or carousel scene), else `invalid_item` — so every
  airing id is one the proof route can join, and junk ids cannot mint rows.
- **D17 The compositor arm never touches a phone proof (m1).** `writeAiringFrame`'s compositor arm reads the row's
  kind first; on `phone` it puts nothing, changes nothing, logs one error and returns `resent` (the relay route's normal
  success). Unreachable while D3/D4 hold; the guard makes the privacy claim not rest on them.
- **D18 Overview listing (review gap).** The Overview's `air` CTE reads only `counts_as_shown` rows, so an archived or
  deleted sponsor whose in-period showings were all uncounted is not listed as 0/0 clutter (archive D15,
  `report.ts:118-130`). Sums are unchanged by it (an uncounted row credits 0).
- **D19 e2e storage (F2): no double exists**, so the proof picture is asserted in DB-gated vitest with storage faked at
  `putStorageObject`; T6's e2e drives the real routes with `image: null` proofs (no storage), asserts the CI answer to a
  pictured proof (201, or 503 `unavailable` with no row left), and shows "Proven" from a seeded row — label only.

## OWNER-OWED (decided at plan review; nothing merges without them)

1. **OWNER-OWED: privacy wording — both entries, MANDATORY (F7).** T8 adds the phone proof entry (§9.1's draft plus
   the names line m8) AND amends the compositor still entry, which T7 would otherwise make false. The owner picks:
   **(a)** amend both sentences — stills are shown to the sponsor through the link and to the organisation's members in
   its sponsor hub, including after the sponsor is deleted; or **(b) rec** — T7 signs no picture for a DELETED
   sponsor's showings (label and time only), so "no longer shown to anyone" stays true, and only "only" changes to name
   the organisation's members. Rec (b) because it keeps a promise already published. The PR does not merge without the
   owner's words. One line to root: the phone's Task 1 waits on this PR, so it waits on this ruling too.
2. **OWNER-OWED: two UI picks, one sitting** (house rule: ≥ 2 options before building), on the local sign-off server
   :8765 at 1280/768/320: (a) the verdict label on a showing card — **rec A**, a text line under the on-screen time; B, a
   chip on the picture's corner; (b) where the organiser sees showings (§13) — **rec A**, a "Showings" link per Overview
   row opening an in-hub panel (`?tab=overview&showings=<sponsor>`, same period, a Back link) reusing the report's
   showing card; B, a new page. Rec A: no new route, and it reuses the hub's per-tab loading and period picker.

## Review Focus

1. **A proof whose capture failed (`image: null`)** — its times land with no object, and deleting its session later
   does not fail the cascade (P2). Pinned: T3 `a null-path phone row deletes and tombstones nothing`; T5 `image null
   stores the times and no object`.
2. **Two proofs for one card racing, or the first one's upload failing** — the first stands in the row AND the object;
   a failed upload leaves no row that reads proven (P3, D6, F5). Pinned: T5 `two proofs racing`, `a second proof never
   replaces the first's bytes`, `a storage failure leaves no row; the retry stores`.
3. **An open row with no `hold_ms`** — credits 0, never elapsed-to-now (P5). Pinned: T3 O4.
4. **A leaked phone key** — on a composed session, in a browser, or spraying made-up ids: no row, or at most the start
   budget's worth of `unproven` rows (D3, D10, D16). Pinned: T4 `a composed session writes nothing`, `a key with no
   paired phone session writes nothing`, `the start budget`, `junk ids are invalid_item`.
5. **A reader with no tenant** reads every phone row as 0 — the view fails closed. Pinned: T3 T2.

---

## File map

| File | Task | Responsibility |
|---|---|---|
| `apps/web/src/lib/overlay-title.ts` (new) | T1 | The title channel's constants and zod twins (client-safe) |
| `scripts/gen-capture-contracts.ts` | T1, T2 | Two new entries |
| `docs/contracts/capture-overlay-title.v1.json` + `fixtures/capture-overlay-title.v1/*` (new) | T1 | Generated contract, hand-written fixtures |
| `apps/web/src/server/api-v1/__tests__/capture-overlay-title-contract.test.ts` (new) | T1 | Spec literals, Stage A emissions, moment-id reach, prose |
| `apps/web/src/server/api-v1/__tests__/capture-contract.test.ts` | T1, T2 | ONLY its tables: `SHA256`, `DIRS`, `DEFS`, `ZOD_ONLY` + `zodOnlySeen`, `Route` pointer type, parity list, counts and the titles that state them |
| `apps/web/src/server/api-v1/capture-schemas.ts` | T2 | Proof twins and limits |
| `docs/contracts/capture-sponsor-proof.v1.json` + `fixtures/capture-sponsor-proof.v1/*` (new) | T2 | Generated contract, fixtures |
| `apps/web/src/server/api-v1/__tests__/capture-sponsor-proof-contract.test.ts` (new) | T2 | The spec's answer table, bounds, the cross-field rule |
| `db/migration/deltas/V566__sponsor_airtime_proof.sql` (new) | T3 | Columns, checks, trigger guard, window function, view |
| `apps/web/src/server/sponsors/__tests__/airtime-migration.test.ts`, `airtime-credited-view.test.ts` (new) | T3 | Schema, privileges, the rule table |
| `apps/web/src/server/relay/__tests__/rls-static.test.ts` | T3 | The fold's one named exception (F1) |
| `apps/web/src/server/sponsors/airings.ts` | T4, T5 | `writer`/`hold_ms` stamping, `closeOpenAirings` on the row's hold, `invalid_item`, `writeAiringFrame` core |
| `apps/web/src/server/overlay/phone-overlay-key.ts` | T4 | `phoneKeyScopeFor` |
| `apps/web/src/server/sponsors/phone-airings.ts` (new) | T4 | The adapter: key → session → id check → start budget → `recordAirings` |
| `apps/web/src/server/api-v1/schemas/overlay-airing.ts` (new) + `schemas/index.ts` (one line) | T4 | `OverlayAiringBatch`, the answer, the refusal words |
| `apps/web/src/app/api/v1/public/fixtures/[id]/overlay/airings/route.ts` (new) | T4 | The airing route |
| `apps/web/src/server/sponsors/phone-proofs.ts`, `jpeg-size.ts` (new) | T5 | The proof use-case and the SOF reader |
| `apps/web/src/app/api/v1/capture/codes/[code]/sponsor-proofs/route.ts` (new) | T5 | The proof route |
| `apps/web/src/server/api-v1/capture-http.ts`, `lib/rate-limit.ts`, `proxy.ts`, `server/api-v1/key-scopes.ts`, `server/api-v1/openapi.ts` | T4, T5 | Buckets, refusal words, matcher, never-key list (proof route only), OpenAPI |
| `apps/web/src/server/sponsors/report.ts`, `lib/sponsor-report.ts`, `components/sponsors/report-view.tsx` | T6, T7 | Readers on the view; verdict; organiser showings |
| `apps/web/src/components/sponsors/overview-tab.tsx`, `app/o/[orgSlug]/sponsors/page.tsx` | T7 | The organiser's showings |
| `apps/web/src/app/legal/privacy/page.tsx`, `app/legal/__tests__/privacy-sponsors.test.tsx` | T8 | Both sponsor picture entries |
| `scripts/smoke/suites/sponsors.ts`, `apps/web/e2e/sponsor-airtime.spec.ts` (new) | T4–T7 | Smoke and e2e |

**Order:** T1 → T2 → T3 → T4 → T5 → T6 → T8 → T7 → T9. T8 lands before T7 because T7's signing rule follows the
owner's privacy pick (OWNER-OWED 1).

---

### Task 1: `capture-overlay-title.v1` — the whole title channel as one vendored contract (FIRST: the phone vendors it)

**Agent:** `implementer` → `reviewer`. **Files:** create `lib/overlay-title.ts`, `docs/contracts/capture-overlay-title.v1.json`
(generated), `docs/contracts/fixtures/capture-overlay-title.v1/*.json`, the new contract test; modify
`scripts/gen-capture-contracts.ts`, `capture-contract.test.ts` (tables only). **Do NOT touch:** `overlay-health.ts`
(not even an export), `capture-schemas.ts`, any other contract's bytes.

**Interfaces — Produces** (T2, T4, T4b and the phone read these; the phone reads them from the JSON):

```ts
// apps/web/src/lib/overlay-title.ts — no imports but zod
export const OVERLAY_TITLE_PREFIX = "seazn-overlay:";
export const OVERLAY_TITLE_MAX_LENGTH = 128;
export const OVERLAY_MOMENT_ID_MAX = 80;                        // RelayAiring.momentId's bound (streaming.ts:604)
export const OVERLAY_MOMENT_ID_RE = /^[A-Za-z0-9:._-]{1,80}$/;
export const OVERLAY_TITLE_HOLD_MS = 250;                       // D1
export const OVERLAY_TITLE_WORDS = ["ready", "alive", "stale", "fresh", "card-on", "card-off"] as const;
export const CaptureOverlayTitle: z.ZodType<string>;   // union, one branch per word, each z.string().max(128).regex(…)
                                                        //   .meta({ title: <word>, examples: [...] })
export const CaptureOverlayMomentId: z.ZodType<string>; // z.string().regex(OVERLAY_MOMENT_ID_RE)
export const CaptureOverlayTiming: z.ZodType<{ titleHoldMs: 250; staleAfterMs: 20000; aliveEveryMs: 10000 }>; // literals
```

The JSON file reads: the root is `anyOf` of six string branches, each with `title` = the word, `maxLength` 128, a
`pattern` (`^seazn-overlay:ready$`, `^seazn-overlay:alive:[1-9][0-9]*$`, …, `^seazn-overlay:card-on:[A-Za-z0-9:._-]{1,80}$`)
and `examples`; `$defs.momentId`; `$defs.timing`. **The word set is the branch titles; the cap is `maxLength`** — the
T1 hand-back gives root these key names (the phone's `TitleContractTest`, phone plan Task 2).

**Prose (root `description`, generated, never hand-typed into the JSON)** states, each once: Stage A's four words and
when each is written (`overlay-health.ts:4-8`, unchanged); the two card words and that nothing else enters the title (no
card name, sponsor or URL); the moment-id encoding and the 128 cap; the queue rule — health words first and in their own
order, at most one pending card word (a newer replaces an unsent one), drained on a timer holding each written word
`titleHoldMs`, never on `requestAnimationFrame` and never on the 1 s health tick; **a health word never waits behind a
pending card word, and at most one `titleHoldMs` behind a card word already written** (m6); card words are not health
(they reset nothing on the phone and make no stale page fresh); no card word while the page's health is stale, and on
`fresh` a `card-off` for each card that ended while stale, then the `card-on` of the card on air, if any; a repeat
`card-on` for the same `(session, momentId)` is the same airing (no second row, `started_at` unchanged, no second
capture, no restarted times); a card that ended while stale ends at its explicit end, else at `started_at + hold_ms`;
an old phone reads a card word as no signal (m12).

- [ ] **Step 0: Re-pin.** `overlay-health.ts` still has the four strings at `:31-36` and `STALE_AFTER_MS` /
  `ALIVE_EVERY_MS` at `:28-29`; `capture-contract.test.ts` still pins 11 contracts (`:511-518`, `:520-532`) and routes
  root fixtures through a final `""` catch-all whose names start `valid-`/`invalid-` (`DIRS` `:342-350`; the sweep reads
  the kind as `name.slice(prefix.length)`, `:653-660`). A moved line is re-pinned in the hand-back, not guessed.
- [ ] **Step 1: Fixtures, by hand** (one JSON value each). Root fixtures carry NO prefix (m2):
  `valid-ready`, `valid-alive-1`, `valid-alive-large` (`alive:9007199254740991`), `valid-alive-at-cap`
  (`seazn-overlay:alive:` + 108 digits = 128 characters, the cap's fixture witness, m3), `valid-stale`, `valid-fresh`,
  `valid-card-on-break` (`…card-on:43:sponsor.<a kind the engine declares>`), `valid-card-on-scene`
  (`…card-on:scene:starting:<bucket>`), `valid-card-off-break`, `valid-card-on-80` (an 80-character id);
  `invalid-card-on-81`, `invalid-card-on-empty`, `invalid-card-on-space`, `invalid-card-on-slash`,
  `invalid-card-on-accent` (`é`), `invalid-upper-word` (`seazn-overlay:CARD-ON:x`), `invalid-alive-zero`,
  `invalid-alive-x`, `invalid-over-cap` (`alive:` + 109 digits = 129), `invalid-no-prefix`, `invalid-card-name`
  (`…card-on:Goldco Ltd`). `momentid-valid-*` (break, scene, 80 chars) and `momentid-invalid-*` (81, empty, `/`,
  space). `timing-valid` and `timing-invalid-hold` (`titleHoldMs: 251`).
- [ ] **Step 2: Failing tests.** In `capture-contract.test.ts`, add the file to `SHA256` (placeholder hash), `DIRS`
  (`capture-overlay-title.v1`: routes `["momentid-", CaptureOverlayMomentId, "#/$defs/momentId"]`,
  `["timing-", CaptureOverlayTiming, "#/$defs/timing"]`, then `["", CaptureOverlayTitle, ""]` LAST; the exact count),
  `DEFS` (`["momentId", "timing"]`), the parity list (lib twin, as `CaptureQrV2` is), widen the `Route` pointer type,
  and move every "eleven"/`11` to twelve — titles included. New file `capture-overlay-title-contract.test.ts`, every
  expected value typed from the spec (§6.3, §7.3, Stage A):
  - `the word set is exactly Stage A's four plus card-on and card-off` — branch `title`s sorted equal the literal list;
  - `every branch caps at 128: the 128-character fixture is admitted and the 129 refused` (file under ajv and twin);
  - `the moment id rule is [A-Za-z0-9:._-]{1,80}` — `$defs.momentId.pattern` equals the literal;
  - `timing: titleHoldMs 250, staleAfterMs 20000, aliveEveryMs 10000` — and `STALE_AFTER_MS`, `ALIVE_EVERY_MS` imported
    from `overlay-health.ts` equal the file's;
  - `Stage A's page writes only contract words` — drive `nextHealth` from `initialHealth(0)` through drawn → three ticks
    past `ALIVE_EVERY_MS` → silence → drawn → ticks past `STALE_AFTER_MS`; every non-null title is admitted by the
    FILE's root under ajv, and the words emitted are exactly {ready, alive, stale, fresh} (count 4; the card words are
    T4b's emitter — the body says so and claims nothing about them);
  - `every moment id the server accepts fits the channel, at its real maximum length` (m4) — for each break kind the
    engine declares (the `DECLARED_KINDS` pattern of `lib/__tests__/sponsor-moment-id.test.ts:25`) build
    `sponsorMomentId(2_147_483_647, kind)` (int4's top seq), and for each of `SPONSOR_CAROUSEL_SCENES`
    `carouselMomentId(scene, Date.UTC(9999, 11, 31))` (read-only import from `sponsor-card.tsx`); each passes
    `isFrameMomentId`, matches `$defs.momentId`, and its `card-off:` word is ≤ the cap. Count = kinds + scenes, pinned
    `> 0` and equal to the declarations' own count;
  - `each branch's examples are admitted by that branch and no other` (count ≥ 6);
  - `the prose carries the queue, stale, idempotence, ended-while-stale and wait-bound rules` — one `toContain` per rule
    phrase above (the realtime-prose pattern, `capture-contract.test.ts:1499`).
- [ ] **Step 3: Run** the two files (pure) — FAIL: no file, no twin.
- [ ] **Step 4: Implement** `lib/overlay-title.ts`, add the generator entry (prose constants beside the others), run
  `node --experimental-strip-types scripts/gen-capture-contracts.ts`, confirm `git status --porcelain docs/contracts`
  lists ONLY the new file, and put its `shasum -a 256` into `SHA256` with a dated comment.
- [ ] **Step 5: Run** both files — PASS; pin `numTotalTests`.
- [ ] **Step 6: Mutants** (`cp` backup, restored, killer recorded): the charset admits `/` (twin + regenerate) →
  `invalid-card-on-slash`; the cap 127 → `valid-alive-at-cap` and the cap test; drop `card-off` → the word-set test;
  `overlay-health.ts`'s `ready` misspelt in a scratch COPY imported by a temp test copy (`_mut1.test.ts`; never mutate
  prod in a shared tree) → the Stage A emissions test.
- [ ] **Step 7: Commit** `feat(contracts): capture-overlay-title.v1 — the overlay title channel (R61)`. Hand back the
  sha256, the key names, the fixture names, and D1's number for root.

### Task 2: `capture-sponsor-proof.v1` — the proof's body, answers and refusals

**Agent:** `implementer` → `reviewer`. **Files:** `capture-schemas.ts` (new twins after the record's, `:387-389`),
`scripts/gen-capture-contracts.ts`, `docs/contracts/capture-sponsor-proof.v1.json`, its fixtures, the new contract
test, `capture-contract.test.ts` (tables only: 12 → 13, `CAPTURE_SCHEMAS_EXPORTS`, and **the `ZOD_ONLY` entry with
`zodOnlySeen` 5 → 6 at `:693-694`**). **Do NOT touch:** any route.

**Interfaces — Produces:**

```ts
export const CAPTURE_SPONSOR_PROOF_IMAGE_MAX_BYTES = 65_536;     // §6.2.2 "at most 64 KiB" decoded
export const CAPTURE_SPONSOR_PROOF_BODY_MAX_BYTES = 90_112;      // D11
export const CAPTURE_SPONSOR_PROOF_MAX_WIDTH = 640, CAPTURE_SPONSOR_PROOF_MAX_HEIGHT = 360;
export const CAPTURE_SPONSOR_PROOF_ON_AIR_MAX_MS = 60_000;
export const CaptureSponsorProofShape = z.strictObject({
  sid: z.uuid(), momentId: CaptureOverlayMomentId /* m7: the title contract's id, so both vendored files agree */,
  capturedAt: /* the beat's `at` twin: offset allowed */, inVideoAtCapture: z.boolean(),
  onAirMs: z.number().int().min(0).max(60_000), inVideoMs: z.number().int().min(0).max(60_000),
  image: z.base64().nullable(),
});
export const proofTimesAgree = (p: { onAirMs: number; inVideoMs: number }): boolean => p.inVideoMs <= p.onAirMs;
export const CaptureSponsorProof = CaptureSponsorProofShape.refine(proofTimesAgree, { path: ["inVideoMs"] }); // ZOD_ONLY
export const CaptureSponsorProofOk = z.strictObject({ result: z.enum(["stored", "resent"]) });
export const CaptureSponsorProofRefusalCode = z.enum(["code_ended", "not_a_stream_code", "invalid_moment",
  "invalid_item", "no_session", "too_late", "too_large", "not_jpeg", "invalid", "rate_limited", "unavailable"]);
export const CaptureSponsorProofRefusal = z.strictObject({ code: CaptureSponsorProofRefusalCode, message: z.string() });
export const CaptureSponsorProofStatuses = z.strictObject({ /* each word: z.literal(<status>) — the table below */ });
export const CaptureSponsorProofRetryable = z.tuple([z.literal("rate_limited"), z.literal("unavailable")])
  .rest(z.never()).meta({ minItems: 2, maxItems: 2 });   // R2-2: a bare tuple emits prefixItems only, admitting [] and extras
```

**The answer table (spec §7.2 + root's confirmation `25b8ae76`; typed into the test as `SPEC_SPONSOR_PROOF_REFUSALS`,
the `SPEC_RECORD_REFUSALS` pattern at `capture-contract.test.ts:422`):** `code_ended` 401, `not_a_stream_code` 404,
`invalid_moment` 400, **`invalid_item` 400**, `no_session` 404, `too_late` 410, `too_large` 413, `not_jpeg` 415,
`invalid` 422, `rate_limited` 429, `unavailable` 503 — eleven words. Retryable: `rate_limited` and `unavailable`;
**429 is the only retryable 4xx** (D15).

File layout: root = the body (`CaptureSponsorProofShape`; the cross-field rule is prose, since JSON Schema cannot
compare two fields — P14); `$defs.ok`; `$defs.refusal`; `$defs.statuses`; `$defs.retryable`. Prose: the route, `Bearer
tok`, one proof per request, 201 stored / 200 resent (first proof stands; a re-send stores nothing), each refusal word
with its status and cause (`invalid_item`: the body breaks a rule the schema cannot state — `inVideoMs` greater than
`onAirMs`; `invalid`: the body fails the schema, `capturedAt` more than 10 min ahead, or the JPEG larger than 640×360; a
composed session is `no_session`; `too_late` 30 min after the session's end), that every 4xx but 429 is final and 429
carries `Retry-After`, that 5xx may be retried, the image is the score layer only, `private, no-store`.

- [ ] **Step 1: Fixtures** (refusal fixtures carry no prefix — the `""` route is last): `request-valid-full` (a tiny
  real JPEG's base64), `request-valid-null-image`, `request-valid-offset-at`, `request-invalid-extra-key`,
  `request-invalid-on-air-60001`, `request-invalid-moment-81`, `request-invalid-moment-slash` (m7),
  `request-invalid-in-video-over-on-air` (ZOD_ONLY: differs from `request-valid-full` in `inVideoMs` alone — the D16
  pattern, `capture-contract.test.ts:212-218, 697`), `request-invalid-not-base64`; `ok-valid-stored`,
  `ok-valid-resent`, `ok-invalid-other`; `statuses-valid`, `statuses-invalid-item-422`; `retryable-valid`,
  `retryable-invalid-no-session`, `retryable-invalid-short` (`["rate_limited"]`), `retryable-invalid-empty` (`[]`),
  `retryable-invalid-extra` (a third word) (R2-2); one `valid-<code>` per word (11) and `invalid-unknown-code`. These
  match the phone's vectors (phone plan Task 1 Step 3 at root's `aa36c806`): the in-video row is `schemaValid: true`
  with `serverAnswer: 400 invalid_item` (P14, closed).
- [ ] **Step 2: Failing tests:** the drift-gate tables (13 contracts; `DIRS` routes `request-`→root, `ok-`→`#/$defs/ok`,
  `statuses-`→`#/$defs/statuses`, `retryable-`→`#/$defs/retryable`, `""`→`#/$defs/refusal` last; the ZOD_ONLY entry;
  `zodOnlySeen` 6); new `capture-sponsor-proof-contract.test.ts`:
  - `the refusal words and statuses are the spec's answer table` — the file's `$defs.statuses` equals
    `SPEC_SPONSOR_PROOF_REFUSALS` (11 entries, counted), the refusal enum equals its keys, and the prose names each word
    with its status;
  - `invalid_item is 400 and is the in-video rule's word` — the literal pair, and the prose sentence;
  - `429 is the only retryable 4xx` — `$defs.retryable` equals `["rate_limited", "unavailable"]`, and the statuses of
    every other word are 4xx and final (counted: 9);
  - `retryable is exactly two words in the FILE` (R2-2) — `$defs.retryable` carries `minItems` 2, `maxItems` 2 and a
    refusing `items`, and ajv refuses the short, empty and extra fixtures (3, counted);
  - `bounds are §7.2's` (onAirMs max 60000, momentId max 80 and the title contract's charset, image null admitted);
  - `inVideoMs over onAirMs is admitted by the file, refused by the twin on inVideoMs, and STATED in the prose`;
  - `the body cap fits a full legal body` (a 65 536-byte image with every field at its bound serialises under
    `CAPTURE_SPONSOR_PROOF_BODY_MAX_BYTES`).
- [ ] **Step 3: Run** — FAIL. **Step 4: Implement** twins, generator entry, regenerate, confirm only the new file
  changed, pin sha. **Step 5: Run** — PASS, counts pinned.
- [ ] **Step 6: Mutants:** drop the `refine` → the ZOD_ONLY sweep; `invalid_item` → 422 in the statuses twin → the
  answer-table test; add `too_late` to the retryable tuple → the only-retryable test; drop the `.rest`/`.meta` length
  pin → the exactly-two test (R2-2); `onAirMs` max 60001 → the bound test.
- [ ] **Step 7: Commit** `feat(contracts): capture-sponsor-proof.v1 (R61)`. Hand back the sha256, the answer table, and
  root's read paths (R2-2): `$defs.statuses.properties.<word>.const` and `$defs.retryable.prefixItems[*].const` — both
  schemas, not data.

### Task 3: The migration — columns, the live-window function, the credited view, and the fold's one exception

**Agent:** `implementer` (load `supabase:supabase-postgres-best-practices`) → `reviewer`. **Files:** create
`db/migration/deltas/V566__sponsor_airtime_proof.sql` (number re-read at Step 0), `airtime-migration.test.ts`,
`airtime-credited-view.test.ts`; modify `server/relay/__tests__/rls-static.test.ts` (F1 — **the one TS file this task
may touch**). **Do NOT touch:** V410, V492, `fixture_stream_sessions`' grants or policies, `_stream-migration.ts`, any
other TS.

**Interfaces — Produces:** columns `sponsor_airings.writer text not null default 'compositor'` (check
`('compositor','phone')`), `sponsor_airings.hold_ms integer null` (check `> 0`); `sponsor_airing_frames.kind text not
null default 'compositor'` (check), `captured_at timestamptz`, `in_video_at_capture boolean`, `on_air_ms integer`,
`in_video_ms integer`, `path` nullable; function `sponsor_live_window(p_session_id uuid) returns tstzrange`; view
`sponsor_airings_credited` with every `sponsor_airings` column the readers use (`id, org_id, sponsor_id, sponsor_name,
fixture_id, competition_id, session_id, moment_id, source, break_kind, style, started_at, ended_at, writer, hold_ms`)
plus `frame_kind, frame_path, verdict, credited_ms, counts_as_shown`. Named columns only, never `*` (I6).

The migration's SQL, as the algorithm (the money rule — the implementer may reshape the text, not the logic):

```sql
-- frames: a per-kind facts check (P2, D7)
alter table sponsor_airing_frames add constraint sponsor_airing_frames_kind_facts_check check (
  (kind = 'compositor' and path is not null and captured_at is null and in_video_at_capture is null
     and on_air_ms is null and in_video_ms is null)
  or (kind = 'phone' and captured_at is not null and in_video_at_capture is not null
     and on_air_ms between 0 and 60000 and in_video_ms between 0 and on_air_ms));
-- the ONE trigger function both tombstone triggers call (V492 :189-200) re-created with
-- `if old.path is not null then … end if;` — covers the delete AND the null→value move (D6)

create function sponsor_live_window(p_session_id uuid) returns tstzrange
  language plpgsql stable security definer
  set search_path = ${flyway:defaultSchema}, pg_temp as $$
#variable_conflict use_column
declare w tstzrange;
begin
  select case when s.ended_at is not null and s.ended_at < s.live_at then 'empty'::tstzrange
              else tstzrange(s.live_at, s.ended_at, '[)') end
    into w
    from fixture_stream_sessions s
   where s.id = p_session_id and s.org_id = current_org_id() and s.live_at is not null;   -- P6
  return w;   -- null: another org, no tenant, never live, no such session
end $$;
revoke execute on function sponsor_live_window(uuid) from public;
grant execute on function sponsor_live_window(uuid) to app_user;

create view sponsor_airings_credited with (security_invoker = true) as
select a.<named columns>, fr.kind as frame_kind, fr.path as frame_path,
       v.verdict, c.credited_ms, (a.writer = 'compositor' or c.credited_ms > 0) as counts_as_shown
  from sponsor_airings a
  left join sponsor_airing_frames fr
         on fr.session_id = a.session_id and fr.moment_id = a.moment_id and fr.org_id = a.org_id
  cross join lateral (select case when a.ended_at is not null then a.ended_at
                                  when a.hold_ms is null then a.started_at                 -- P5: credits 0
                                  else least(now(), a.started_at + a.hold_ms * interval '1 millisecond')
                             end as end_at) e
  cross join lateral (select case when a.writer = 'phone' then sponsor_live_window(a.session_id) end as win) w
  cross join lateral (select case when a.writer = 'compositor' then greatest(e.end_at - a.started_at, interval '0')
                                  when w.win is null then interval '0'
                                  else coalesce(upper(r) - lower(r), interval '0') end as span
                        from (select tstzrange(a.started_at, greatest(e.end_at, a.started_at), '[)') * w.win as r) x) s
  cross join lateral (select case when a.writer = 'compositor' then 'compositor'
                                  when fr.kind = 'phone' and fr.in_video_ms = 0 then 'not_in_video'
                                  when fr.kind = 'phone' and fr.path is not null and fr.in_video_ms > 0 then 'proven'
                                  else 'unproven' end as verdict) v
  cross join lateral (select (extract(epoch from case
                                  when v.verdict = 'not_in_video' then interval '0'
                                  when a.writer = 'phone' and fr.kind = 'phone'
                                    then least(s.span, fr.in_video_ms * interval '1 millisecond')
                                  else s.span end) * 1000)::float8 as credited_ms) c;
grant select on sponsor_airings_credited to app_user;
```

**No stream-table name appears anywhere in the file but the function body** — not in `comment on …` strings (they are
SQL text to the static sweep); prose goes in `--` comments. The header `--` comment states: aired ≠ credited
(`assignmentsFor` and `deleteUndoneUnaired` never read the view); a read with no tenant credits every phone row 0; `now()`
is the transaction's (D13); the function is the seal's one sanctioned reader, pinned in `rls-static.test.ts`.

**The fold's exception (F1, coordinator's call).** In `rls-static.test.ts`:

```ts
/** The ONE delta that may read a sealed stream table without joining the fold: V566's narrow window function. Pinned by
 *  SUFFIX (never a number, which moves at dispatch) and checked by content, so a second reader cannot hide behind it. */
const SEALED_READERS = ["__sponsor_airtime_proof.sql"] as const;
/** True iff every stream-table token in the file (after comment strip and the FK strip) sits inside ONE
 *  `create function sponsor_live_window … security definer set search_path = … as $$ … $$` body, that body only
 *  `select`s `from fixture_stream_sessions`, and the file has no other `security definer` function touching a stream
 *  table and no `alter table`, `create policy` or `grant` naming one. */
const isSealedWindowReader = (sqlText: string): boolean => /* … */;
```

The "fold misses no delta" test (`:155-166`) excludes files whose name ends with a `SEALED_READERS` suffix from the
fold check, and asserts for them: `isSealedWindowReader(text)` is true, and **exactly one** excepted file exists
(count 1). A new synthetic-pair test pins the predicate both ways, like `:147-153`: the function as written → true; the
same plus a second definer reading `fixture_stream_inputs` → false; plus `grant select on fixture_stream_sessions to
app_user` → false; an `update fixture_stream_sessions` inside the body → false; the body without `security definer` or
without `set search_path` → false (5 cases, counted).

- [ ] **Step 0:** re-read the highest `V*` on `origin/main` AND every open PR (`gh pr list --state open --json
  number,headRefName`, then each branch's `db/migration/deltas` diff against `origin/main`) and every remote branch;
  take the next free. A number already taken at commit time is a hand-back. Re-pin `rls-static.test.ts:138-175`.
- [ ] **Step 1: Failing `airtime-migration.test.ts`** (DB; finds the file by suffix `__sponsor_airtime_proof.sql`):
  `existing rows read writer compositor and kind compositor, nothing else written`; `a compositor frame with no path is
  refused; a phone frame with no path is admitted`; `a phone frame with in_video_ms over on_air_ms is refused`; `a
  null-path phone row deletes and tombstones nothing`, `a null→path move tombstones nothing`, and their positive pairs
  (a pathed row's delete and a path→path move still tombstone the old path); `sponsor_live_window is plpgsql, stable,
  security definer, search_path pinned, no PUBLIC execute, app_user may execute` (catalog: `prosecdef`, `provolatile`,
  `prolang`, `proconfig`, `aclexplode(proacl)`); `app_user still has no privilege on fixture_stream_sessions`
  (select/insert/update/delete, each `has_table_privilege` false — count 4); `the fold does not read V566` (m5, R2-6:
  `STREAM_DELTA_FILES` — the fold itself, exported by `_stream-migration.ts` — does not contain the file found by
  suffix, and that file exists; the fold's regex is inline and unexported, so it is never retyped here); `the
  window: live → [live_at, ∞); ended → [live_at, ended_at); never live → null; another org → null; no tenant → null;
  ended before live_at → empty` (6 rows, read through `withTenant` as `app_user`).
- [ ] **Step 2: Failing `airtime-credited-view.test.ts`** (DB). Rows are written in `withTenant`'s
  `privilegedPrelude` and read by `fn` as `app_user` in the SAME transaction, so `now()` is one instant
  (`lib/db.ts:297-309`). Session S: `live_at = T0`, `ended_at = T0 + 1 h`, T0 well in the past; holds from
  `AIRING_HOLD_MS` (the declaration, not a typed 8000). Expected values from §6.2.4/§6.5's rules, hand-computed:

  | Row | Writer | Facts | credited_ms | verdict | shown |
  |---|---|---|---|---|---|
  | R1 pre-live | phone | T0−5 s → T0+3 s, no proof | 3 000 | unproven | yes |
  | R2 never live | phone | session `live_at` null | 0 | unproven | no |
  | R3 before | phone | T0−20 s → T0−12 s | 0 | unproven | no |
  | R4 not in video | phone | 8 s span, proof `in_video_ms` 0 with image | 0 | not_in_video | no |
  | R4b not in video, no image | phone | 8 s span, proof `in_video_ms` 0, path null | 0 | not_in_video | no |
  | R5 proven, capped | phone | 8 s span, proof 5 000 with image | 5 000 | proven | yes |
  | R6 proven, span smaller | phone | 4 s span, proof 7 000 with image | 4 000 | proven | yes |
  | R7 no proof | phone | 6 s span | 6 000 | unproven | yes |
  | R8 proof, no image | phone | 8 s span, proof 3 000, path null | 3 000 | unproven | yes |
  | R9 upper trim | phone | T0+1 h−2 s → T0+1 h+6 s | 2 000 | unproven | yes |
  | R10 compositor, pre-live | compositor | T0−20 s → T0−12 s | 8 000 | compositor | yes |
  | R11 compositor inverted | compositor | end 1 s before start | 0 | compositor | yes |
  | O1 open, inside hold | both | started `now() − 3 s` | 3 000 | — | yes |
  | O2 open, past hold | both | started `now() − 20 s`, lower third | the lower third's hold | — | yes |
  | O3 closed by `closeOpenAirings` at `select now()` | both | O1 and O2 after the close | unchanged from O1/O2 | — | yes |
  | O4 open, `hold_ms` null | both | started `now() − 20 s` | 0 | — | phone no, compositor yes |
  | O5 ended while stale | phone | explicit end start+5 s / none | 5 000 / hold | — | yes |
  | T1 another org's session under a phone row | phone | session of org B | 0 | — | no |
  | T2 no tenant | phone + R10 | read by the privileged client | phone 0, R10 8 000 | — | — |

  O-rows sit in a session still running (`ended_at` null) whose `live_at` is in the past; O3 passes the DB's own
  `select now()` as the session end, never a JS `Date` (m8). Test names carry the row ids; the loop counts its rows
  (pinned) and fails on zero.
- [ ] **Step 3: Failing `rls-static.test.ts` additions** (pure): the exception and the synthetic pairs above. Run all
  three files — FAIL (no migration, no predicate).
- [ ] **Step 4: Write the migration and the predicate**; apply on the fresh DB. **Step 5: Run** the three files —
  PASS, counts pinned.
- [ ] **Step 6: Mutants.** View/function (scratch SQL, `create or replace`, reverted): drop the null-hold case (O4);
  hold cap → `now()` (O2); drop the open case (O1); lower trim off (R1); upper off (R9); `in_video_ms = 0` arm removed
  (R4, R4b); `least(span, in_video)` → `span` (R5); the function's org check removed (T1); compositor trimmed like
  phone (R10); the trigger function's null guard removed (the null-path delete and move tests). **F1 (coordinator):**
  `cp` the migration to `$SCRATCH`, append a second `security definer` function that reads `fixture_stream_sessions`,
  run `rls-static.test.ts` — RED on the exception's content check; restore with `cp`, `git diff --stat` clean. Then the
  predicate's "exactly one function" clause deleted in a scratch test copy → the synthetic second-definer case red.
  **R2-7, the "exactly one excepted file" count:** copy V566 to `db/migration/deltas/V9999__sponsor_airtime_proof.sql`,
  run `rls-static.test.ts` — RED on count 1 (two files now carry the suffix); delete the copy and confirm `git status
  --porcelain db/migration/deltas` shows only V566. Report the killer of each.
- [ ] **Step 7: Commit** `feat(db): sponsor airtime — writer, hold_ms, phone proofs, live window, credited view (R61)`.

### Task 4: Writes — `hold_ms` and `writer` on every airing, and the page's airing route

**Agent:** `implementer` → `reviewer`. **Files:** `server/sponsors/airings.ts`, `server/overlay/phone-overlay-key.ts`,
new `server/sponsors/phone-airings.ts`, new `api-v1/schemas/overlay-airing.ts` + one re-export line in
`api-v1/schemas/index.ts`, new route `app/api/v1/public/fixtures/[id]/overlay/airings/route.ts`, `capture-http.ts`
(export `credentialKeyOf`), `lib/rate-limit.ts`, `openapi.ts`, comments at `assign.ts:248-252` and
`overlay-access.ts:11-12` (§6.5's wording), tests below, `scripts/smoke/suites/sponsors.ts`. **Do NOT touch:**
`RelayAiring`, `streaming.ts`, the heartbeat, rules 0–5, the GET overlay route, `key-scopes.ts` (m12).

**Interfaces:**

```ts
// airings.ts
export type AiringWriter = "compositor" | "phone";
export type AiringRefusal = /* existing */ | "invalid_item";
export async function recordAirings(tx: Tx, s: AiringSession, items: readonly RelayAiring[], now: Date,
  opts?: { writer?: AiringWriter }): Promise<AiringsRecorded>;          // writer default "compositor", written explicitly
export function airingHoldMs(item: Extract<RelayAiring, { kind: "start" }>): number;  // AIRING_HOLD_MS by source/style
// closeOpenAirings: ended_at = greatest(started_at, least(end, started_at + coalesce(hold_ms, <today's CASE>) ms))
// AiringsRecorded doc (:67): + "on the page's route, the adapter's invalid_item refusals come first" (D9)
// AiringsRecorded: + startsWritten: number — starts that opened a NEW row (rule-4 repeats, clock_skew and refusals
//   are not counted); additive, the heartbeat ignores it, the route's 200 body never carries it (R2-3)

// phone-overlay-key.ts — compares EVERY scope (no early return), like derivesFromAny
export async function phoneKeyScopeFor(db: Tx | typeof Sql, fixtureId: string, key: string, now?: Date): Promise<PhoneKeyScope | null>;

// phone-airings.ts
export type PhoneAiringRefusal = "unauthorized" | "no_session";
export async function phoneAiringSession(fixtureId: string, key: string, now: Date): Promise<AiringSession | PhoneAiringRefusal>;
export async function recordPhoneAirings(fixtureId: string, key: string, rawItems: readonly unknown[], now: Date): Promise<AiringsRecorded>;
//  order: session → per item: RelayAiring.safeParse, then momentId ∈ CaptureOverlayMomentId ∧ isFrameMomentId (D16),
//  else invalid_item → sql.begin: lock the session row, recordAirings(tx, s, valid, now, { writer: "phone" }), then
//  spend overlay-airing-start:${sessionId} once per `startsWritten` (R2-3); any spend refused ⇒ throw RateLimitError,
//  the transaction rolls back, nothing written

// api-v1/schemas/overlay-airing.ts (m11: its own module, so overlay T4's streaming.ts:604 edit cannot conflict)
export const OVERLAY_AIRING_BATCH_MAX = 16, OVERLAY_AIRING_BODY_MAX_BYTES = 16_384;
export const OverlayAiringBatch = z.strictObject({ items: z.array(z.unknown()).min(1).max(16) });
export const OverlayAiringsRecorded = z.strictObject({ written: z.number().int(), refused: z.number().int(),
  why: z.array(/* AiringRefusal words */) });
export const OverlayAiringRefusalCode = z.enum(["unauthorized", "no_session", "too_large", "invalid", "rate_limited", "unavailable"]);
// rate-limit.ts (D10)
export const OVERLAY_AIRING_LIMIT: RateLimitConfig = { max: 1200, windowSeconds: 3600 };
export const OVERLAY_AIRING_START_LIMIT: RateLimitConfig;   // { max: ceil(1.5 × 600_000 / min(AIRING_HOLD_MS)), windowSeconds: 600 }
```

Session rule (§6.1.4, D3): the key's matched scope's code id = `fixture_stream_pairings.code_id` of the session's
pairing; the fixture's latest session that is `isActive` (`relay/domain/session.ts:21-24`) or terminal with `ended_at ≥
now − AIRING_CLOCK_SKEW_MS`; `scoreSourceOf(mode)` must be `"phone"`; else `no_session`. Route: `captureRoute`
wrapper (`capture-http.ts:67`), Bearer only (a `?key=` alone is 401; a 401 spends nothing — D10, R2-5), counting
body read ≤ 16 384 (413), envelope 422, the key and session checks, THEN the per-key bucket, then the start budget
inside the write (429 + `Retry-After`), 200 the `OverlayAiringsRecorded` shape, `private, no-store`. The key is never
logged. `OVERLAY_AIRING_START_LIMIT` is derived in code from `AIRING_HOLD_MS`; its tests take their expected values from
the spec's worst legitimate case (§6.1's 64-item queue, the carousel's `SCENE_CAROUSEL_MS`), never from the constant's
own formula (R2-3).

- [ ] **Step 0: Re-pin** `airings.ts:57-73, 133-160, 213-246`, `phone-overlay-key.ts:36-76`, `capture-http.ts:67-160`,
  `assign.ts:109-121, 178-189, 248-252`, `schemas/index.ts` (named re-exports, `:138`).
- [ ] **Step 1: Failing tests** — `airings.test.ts` (extend): `a start stamps hold_ms from the declarations: scene →
  SCENE_CAROUSEL_MS, lower third and banner → their SPONSOR_STYLE_BY_SIZE holds` (3, read from the declarations); `the
  heartbeat writes writer compositor; opts writer phone writes phone`; `closeOpenAirings closes at the ROW's hold` (a
  lower-third row stamped 5 000 by hand closes at start + 5 000, not the declaration's); `an unstamped open row still
  closes on today's estimate`. `phone-overlay-key.test.ts`: `phoneKeyScopeFor answers the matching scope, a court key
  its court scope, a wrong or ended key null` and `it compares every scope` (a spy counts every compare on a
  first-scope hit). New `phone-airings.test.ts` (DB):
  - session table — `requested`, `provisioning`, `warming`, `live`, `ending` accepted (5); terminal 9 min ago accepted,
    exactly `AIRING_CLOCK_SKEW_MS` ago accepted, 11 min ago `no_session`; no session; a session paired through another
    code of the fixture; the court code's session with the court key accepted and with the fixture's own key refused;
    `a composed session writes nothing` (D3); `a key with no paired phone session writes nothing`; another org's key →
    `unauthorized`. Count pinned;
  - ids (D16, F6) — `every declared break kind and carousel scene is accepted` (count = kinds + scenes, the T1 sweep's
    builders); `junk ids are invalid_item`: `../x` (charset), `7:sponsor.nope` (undeclared kind), `scene:nope:1`
    (unknown scene), each writing nothing (3);
  - the start budget (F6, R2-3; the counter faked through the limiter's own test seam, one fixed window):
    - `a full queue plus three re-sent batches in one window is admitted` — the window first takes a full carousel
      (600 000 / `SCENE_CAROUSEL_MS` new starts, today 60), then §6.1's 64-item queue flushes as 32 new start/end pairs
      in four 16-item batches, then three of those batches are re-sent (lost 200s): every answer is 200, the re-sends
      write nothing, and the budget has spent exactly carousel + 32 (expected values from `SCENE_CAROUSEL_MS` and the
      spec's 64, never from `OVERLAY_AIRING_START_LIMIT`'s formula);
    - `the first new start past the budget makes the request 429 with Retry-After, and nothing in that batch is
      written` (the batch's earlier rows rolled back; max read from the constant only to place the boundary);
    - `re-sent starts, clock_skew starts, ends and refused items spend nothing` (4, counted);
    - `the budget is per session: a second session's starts are unaffected`;
    - `a dead key stays 401 past the per-key bucket's max, never 429` (R2-5: the bucket is spent only after the key is
      accepted);
  - sequences (each named): `a second start for the moment is one row, started_at the first's` (rule 4, the resync
    `card-on`); `an end before its start is no_start, then the start opens a row credited up to its hold`; `an undo
    pull: end cutShort true closes it cut_short, credited to the end`; `a correction under R56 re-sends the same
    momentId: one row`; `stale then fresh: the late end carries the page's own end time and wins`; `an end after the
    session-end close is resent and the estimate stands, at most hold_ms` (P9, bound asserted); `the code withdrawn
    mid-card: the later end is 401, the row stays open crediting at most its hold, and the session close settles it`
    (four questions, withdrawal); `a batch of a good start and an unknown style writes one and refuses one invalid_item,
    and why[] lists the adapter's refusals first` (D9). Single sport, reason in the body: "the writer reads no sport;
    the id sweep above and T1/T5 cover every declared break kind";
  - aired stays "any row" (C1): `assignmentsFor.aired is true for a phone row open, one credited 0 and one credited >
    0` (3); `R40's on-air undo replayed with an OPEN phone row keeps the assignment and the redo's break takes the next
    sponsor` — the on-air undo harness of `assign.test.ts`, parametrised over writer, the next sponsor from the
    rotation rule (tier weights `lib/sponsor-tiers.ts`), never from the code's output.
  - New `overlay-airings-route.test.ts`: 401 (no bearer; `?key=` in the query only; a wrong key; **an org API key
    `sk_…` in Bearer** — m12's proof that no API key reaches it); 413 at 16 385 bytes and 200 at a 16 384-byte legal
    body; 422 (0 items, 17 items, an extra
    envelope key); 404 `no_session`; 429 with `Retry-After` from its own bucket; 200 body equals `{written, refused,
    why}`; every answer `private, no-store`; a log spy finds the key in no line.
- [ ] **Step 2: Run** (pure + DB) — FAIL.
- [ ] **Step 3: Implement** in this order: `airingHoldMs` + stamping + `writer` + `closeOpenAirings`; `invalid_item` and
  the `AiringsRecorded` doc; `phoneKeyScopeFor`; the schema module and barrel line; the limits; the adapter; the route;
  the OpenAPI entry (summary: the statuses, the start budget, the `why[]` order, and that the page drops every 4xx but
  429); the two comments; smoke: a bad key is 401 and a key with no session is 404 on the real route.
- [ ] **Step 4: Run** — PASS, counts pinned; `npm run openapi:gen && git status --porcelain` empty after committing the
  regenerated files.
- [ ] **Step 5: Mutants:** the composed check removed (D3 row); `isActive` → `state = 'live'` (the pre-live rows); the
  skew `≥` → `>` (the exact-boundary row); `phoneKeyScopeFor` early return (the compare-count test); `writer` dropped
  from the insert (the writer test); `hold_ms` dropped (stamping); `coalesce(hold_ms, …)` → the CASE only (the row-hold
  close test); the D16 id check removed (the junk-id rows); the start spend skipped (the past-the-budget row); the
  spend made per request instead of per written start (the past-the-budget row: one 16-start request passes a
  15-start budget); the spend made per SENT start, before the writer (R2-3: the full-queue-plus-re-sends row 429s); the
  rollback skipped (the past-the-budget row finds the batch's earlier rows); the per-key bucket moved before the key
  check (the dead-key row 429s); `aired` reading `counts_as_shown` in a scratch copy (the R40 replay).
- [ ] **Step 6: Commit** in two: `feat(sponsors): stamp hold_ms and writer on airings` and `feat(sponsors): the overlay
  page's airing route (R61; no producer until overlay T4b)`.

### Task 5: The proof route, the token-free frame core and the server-source guard

**Agent:** `implementer` → `reviewer`. **Files:** `airings.ts` (extract the core), new `phone-proofs.ts`,
`jpeg-size.ts`, route `app/api/v1/capture/codes/[code]/sponsor-proofs/route.ts`, `capture-http.ts` (route union +
bucket; `CaptureRefusalError.code` widened by the proof's refusal word type), `rate-limit.ts`, `proxy.ts` (`:434-435`)
+ `src/__tests__/proxy-matcher.test.ts`, `key-scopes.ts` (`NEVER_KEY_ROUTES`, the capture block `:421-427`),
`openapi.ts`, smoke. **Do NOT touch:** the relay frame route's checks (`airings.ts:346-364`: token, 404, 410,
ATTEMPT_SUPERSEDED, 400, 413, 415) or its answers.

**Interfaces:**

```ts
// airings.ts — the storage half both routes call AFTER their own checks (m11 of the cross-check)
export type AiringFrameWrite =
  | { kind: "compositor"; sessionId: string; orgId: string; momentId: string; bytes: Uint8Array }
  | { kind: "phone"; sessionId: string; orgId: string; momentId: string; bytes: Uint8Array | null;
      capturedAt: Date; inVideoAtCapture: boolean; onAirMs: number; inVideoMs: number };
export async function writeAiringFrame(f: AiringFrameWrite): Promise<"stored" | "resent">;
//  guard: bytes over the kind's cap (compositor AIRING_FRAME_MAX_BYTES, phone CAPTURE_SPONSOR_PROOF_IMAGE_MAX_BYTES)
//    ⇒ RangeError, before any write (review gap: assumptions are guards)
//  compositor: reads the row's kind; phone ⇒ put nothing, log once, "resent" (D17); else object first, then upsert
//    `do update … where sponsor_airing_frames.kind = 'compositor'` (§6.2.3)
//  phone (D6): insert the row with path null `on conflict do nothing returning`; none ⇒ "resent", nothing put;
//    bytes null ⇒ "stored"; else put the object, then `set path … where path is null`. ANY failure after the claim —
//    the put throws, the path-set throws, or the path-set touches 0 rows — tombstones the path (tombstoneFrame, the
//    compositor's precedent airings.ts:379-387; R2-4), deletes the claimed row if it still exists, and throws
//    FrameStorageFailed (reported once, FRAME_STORAGE_ROUTE)
// jpeg-size.ts
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null;   // SOF0..SOF15 except DHT/JPG/DAC
// phone-proofs.ts
export const PROOF_LATE_MS = 1_800_000;
export async function postSponsorProof(rawCode: string, tok: string, req: Request, now: Date):
  Promise<{ status: 201 | 200; body: CaptureSponsorProofOk }>;
// rate-limit.ts
export const CAPTURE_SPONSOR_PROOF_LIMIT: RateLimitConfig = { max: 240, windowSeconds: 3600 };
```

Order of checks, nothing stored before the last; each refusal's status is the contract's `$defs.statuses` (D15):
`code_ended` (tok, via `resolveAnyStreamCode(rawCode, tok, "record", null, now)` — D5); body read ≤
`CAPTURE_SPONSOR_PROOF_BODY_MAX_BYTES` (`too_large`); JSON + `CaptureSponsorProofShape` (`invalid`);
**`proofTimesAgree` false ⇒ `invalid_item` (400)**; `capturedAt` > 10 min ahead (`invalid`, D8); `sid` paired through
this code (the `capture-record.ts:64-66` join; else `no_session`); **the session's `scoreSourceOf(mode)` is `"server"`
⇒ `no_session`** (D4, logged `reason: composed`); terminal and `now > ended_at + PROOF_LATE_MS` (`too_late`);
`isFrameMomentId` (`invalid_moment`); decoded image > 65 536 (`too_large`); no JPEG SOI (`not_jpeg`); `jpegSize` null
or > 640×360 (`invalid`). Storage failure → `unavailable`. Bucket `capture-sponsor-proof:${code}:${who}` INSTEAD of the
code's shared budget (`capture-http.ts:136-152`'s records rule).

- [ ] **Step 0: Re-pin** `airings.ts:252-388`, `capture-http.ts:120-160`, `stream-codes.ts:286-346, 430-455`,
  `proxy.ts:419-436`, `capture-record.ts:46-70`, `key-scopes.ts:419-428`, `report.ts` frame signing (`:365-386`).
- [ ] **Step 1: Failing tests.** `jpeg-size.test.ts` (pure): JPEGs made by `sharp` at 320×180, 640×360, 641×360,
  640×361, a progressive 320×180 — read back equal to what sharp was told; a truncated JPEG and a PNG → null.
  `phone-proofs.test.ts` (DB, storage faked at `putStorageObject` / `removeStorageObjects`):
  - **the route's answers are the contract's** (coordinator, root `25b8ae76`): load `$defs.statuses` from the FILE
    `docs/contracts/capture-sponsor-proof.v1.json`; drive each of its eleven words through the real handler (rate
    limited by exhausting the bucket, `unavailable` by a failing put, the rest by their inputs) and assert the status
    equals the file's and the body's `code` is the word; count 11, equal to the file's key count; `Retry-After` is
    present on the 429 and on no other 4xx; `inVideoMs over onAirMs answers 400 invalid_item and stores nothing`;
  - **the order**: bad tok + bad moment → 401; oversize body + bad JSON → 413; bad shape + in-video rule → 422; in-video
    rule + foreign sid → 400 `invalid_item`; foreign sid + oversize image → 404; composed + bad moment → 404; too late +
    bad moment → 410; bad moment + oversize image → 400 `invalid_moment`; oversize image + PNG → 413; PNG + 700×400 →
    415;
  - `stored: 201, a phone row with its facts, one object at airingFramePath, path set after the put`;
  - `a second proof for the card is 200 resent, stores nothing, and never replaces the first's bytes` (put count 1);
  - `two proofs racing: one row, one object, the first's` (`Promise.all`);
  - `while the first upload is in flight the row reads unproven, never proven` (the put held on a deferred; the view
    read in between — D6);
  - **F5, R2-4:** `a storage failure: 503 unavailable, no row left, its path tombstoned, reported once under
    FRAME_STORAGE_ROUTE; the retry then stores 201 with its object, and purgeOrphanFrames keeps that object` (the
    drain sees the row naming it, `airings.ts:404`; four questions, second call);
  - **R2-4:** `a put that stores and then throws (a timeout): 503, no row, the path tombstoned, and purgeOrphanFrames
    removes the object` (the fake stores, then rejects);
  - **R2-4:** `the session deleted mid-upload: the path-set touches no row, the path is tombstoned, the answer is 503,
    and purgeOrphanFrames removes the object` (the put held on a deferred; the session deleted, cascading the
    `path`-null row; the put released) — the privacy promise "deleted when the organisation's account is deleted";
  - `image null stores the times and no object`;
  - `too late: exactly ended_at + 30 min is stored, one millisecond later is 410` (boundary pair);
  - `capturedAt 25 min old is stored; 11 min ahead is 422` (P4);
  - **root req 1:** `a phone proof for a composed session is refused, and the compositor's frame for the same moment
    still lands afterwards` — POST the phone proof (404), then `storeAiringFrame` with a valid relay job token: the row
    is `kind = 'compositor'` with its path, and the report's join finds it;
  - **m1/D17:** `a compositor frame for a moment that holds a phone row puts no object and changes no row` (the phone
    row written directly first; put count 0) and its positive pair `the compositor still replaces its own frame`;
  - `the compositor upsert never turns a phone row into a compositor row` (§6.2.3);
  - `writeAiringFrame refuses bytes over each kind's cap with RangeError and writes nothing; at the cap it stores` (2
    kinds × 2);
  - `every break kind the engine declares, and each carousel scene, passes the moment check; an undeclared kind is 400`
    (count = declared kinds + scenes + 1, pinned).
  - Route test: own bucket (a proof spends nothing of `capture-code:`), `private, no-store` on every status, the tok and
    image in no log line; `proxy-matcher.test.ts`: the proof path is excluded, the beats path is not.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** (`storeAiringFrame` keeps its checks and calls
  `writeAiringFrame({ kind: "compositor", … })`; `frame.test.ts` stays green UNCHANGED — run it). Smoke: a wrong tok is
  401 and a foreign sid 404 on the real route. OpenAPI + `NEVER_KEY_ROUTES` (`/capture/` is swept, unlike `/public/`).
- [ ] **Step 4: Run** the new files plus `frame.test.ts`, `airings.test.ts`, `proxy-matcher.test.ts` — PASS, counts.
- [ ] **Step 5: Mutants:** the composed guard removed (root-req-1 row: the phone row lands, the compositor's frame does
  not); the upsert's `where kind = 'compositor'` removed (the never-turns row); D17's kind read removed (put count 1);
  phone object-before-row (the racing and second-proof rows); path set at claim instead of after the put (the
  in-flight row reads proven); **F5's delete skipped** (the retry answers 200 `resent` with no object — the
  storage-failure row reds); **R2-4's tombstone skipped** on a failed put (the stores-then-throws row: the object
  survives the drain) and, separately, on a 0-row path-set (the mid-upload-delete row: the object survives the drain);
  `invalid_item` answered 422 (the contract-statuses row); `PROOF_LATE_MS` `>` → `≥` (the
  boundary row); `isFrameMomentId` skipped (the undeclared-kind row); the SOF bound 640 → 641 (the 641×360 row); the
  RangeError guard removed (the cap rows).
- [ ] **Step 6: Commit** `feat(capture): sponsor proof route with the server-source guard (R61)`.

### Task 6: Report readers on the view, and the sponsor's report shows verdicts

**Agent:** `implementer` (load `frontend-design`) → `reviewer`. **Files:** `report.ts` (`:103-131`, `:314-333`),
`lib/sponsor-report.ts` (`:118-157`), `components/sponsors/report-view.tsx` (`:67-117`), the four `ui.json`,
`report-overview.test.ts`, `report-public.test.ts`, `stream-matrix-oracle.ts`, `seam.test.ts`,
`app/(public)/r/sponsor/[token]/__tests__/page.test.tsx`, new `e2e/sponsor-airtime.spec.ts`. **Do NOT touch:**
`assign.ts`'s reads, the report link lookup (`report.ts:294-303`).

**Interfaces — Produces:**

```ts
// lib/sponsor-report.ts
export type AiringVerdict = "compositor" | "proven" | "unproven" | "not_in_video";
// SponsorReportShowing: + verdict: AiringVerdict; onScreenMs keeps `null while open` (D12), else credited_ms
// SponsorReport: timesShown = counted showings; onScreenMs = Σ credited_ms; + showingsTotal: number (every row in scope)
```

Readers: `sponsorOverview`'s `air` CTE reads `sponsor_airings_credited where counts_as_shown` (D18) and both
`sponsorReport` statements read the view under `withTenant` (C2): `count(*) filter (where counts_as_shown)` and
`coalesce(sum(credited_ms), 0)`; showings select `credited_ms`, `verdict`, `frame_path` from the view (one left join,
kind-free, §6.2.6). Copy (4 locales): `sponsorReport.showing.verdict.proven` "Proven by a picture of the score
graphics", `…unproven` "Not proven", `…notInVideo` "Not in the video — not counted" (EN; es/fr/nl by the implementer,
house style), placed per OWNER-OWED 2(a).

- [ ] **Step 1: Failing tests.** Rewrite, never delete: `report-overview.test.ts:6-7, :233-243, :405` and their twins in
  `report-public.test.ts` and `stream-matrix-oracle.ts` state the OLD open-row rule; under the view a row seeded
  without `hold_ms` still credits 0 (P5), so they would stay green under a title that lies. Each becomes two: `an open
  airing with its hold counts its elapsed time, at most the hold` and `an open airing with no hold counts in Times
  shown and adds nothing` (the guard). Open rows are dated from `select now()` (m8). New cases (DB, through
  `withTenant`, expected values from T3's rule table): `closed compositor-only data reads the same numbers as before`
  (hand-computed from the rows); `phone rows: a not-in-video showing is listed, labelled, and counts neither time nor a
  showing`; `a phone row trimmed to nothing is uncounted`; `the token report shows a phone proof with a signed url`
  (storage faked — D19); `showingsTotal counts every row in scope, timesShown only the counted`; **empty:** `a sponsor
  with no airings reads zero totals, no showings and showingsTotal 0`; **D18:** `an archived sponsor whose only in-period
  showing is not in the video is not listed; with one counted showing it is` and the same for a deleted sponsor's
  `gone` row; `another org's rows never appear`; `a viewer member reads the same Overview` (R19). Page test: each
  phone verdict's copy renders and none renders for a compositor showing (count 4, D12).
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement**; `npm run i18n:gen-keys`. **Step 4: Run** — PASS, counts.
- [ ] **Step 5: UI.** Show OWNER-OWED 2(a)'s two options at :8765 (1280/768/320), build the owner's pick, screenshot
  `/r/sponsor/<token>` at all three widths with a proven, an unproven, a not-in-video and an open showing: no
  horizontal page scroll, the label wraps, `min-w-0` on the chain. No PNG enters the repo.
- [ ] **Step 6: e2e `sponsor-airtime.spec.ts`** (desktop project; D19, P15). Seed a Pro org, a fixture, its stream
  code, a pairing and a passthrough session `live` with `live_at` in the past (the DB helpers
  `overlay-compositor.spec.ts` uses); take the phone key from the descriptor's `overlayUrl` (the real producer,
  `server/usecases/capture-phone.ts:167-174`) and the tok from the mint. Drive the REAL airing route (a start and an end
  for three cards) and the REAL proof route:
  - card A: proof with `image: null`, `inVideoMs` > 0 → 201; the report reads its time and "Not proven";
  - card B: proof with `image: null`, `inVideoMs: 0` → 201; it reads "Not in the video…" and the totals did not move;
  - card C: proof WITH a picture → 201 where storage exists (then "Proven…"); on CI's stub it answers 503
    `unavailable`, and the spec asserts NO frame row exists for card C (F5, end to end), annotates `not driven: proof
    picture storage (stub on CI)`, then seeds card C's phone frame row by SQL with a path and `in_video_ms` > 0 and
    asserts the "Proven…" LABEL only — never the picture (the journey's `frameStored` pattern,
    `walkthrough/sponsors-journey.spec.ts:393-403`).

  Run: `gh workflow run e2e.yml --ref feat/sponsor-airtime-server`; read the job results.
- [ ] **Step 7: Mutants:** a reader back on `count(*)` (the not-in-video row); `sum(credited_ms)` → raw duration (the
  trimmed-to-nothing row); D18's filter removed (the archived-sponsor row); the label shown for compositor rows (the
  page count). **Commit** `feat(sponsors): reports read the credited view; verdicts on the sponsor report (R61)`.

### Task 7: The organiser sees showings and proofs in the hub (after T8)

**Agent:** `implementer` (load `frontend-design`) → `reviewer`. **Depends on:** T8 committed with the owner's privacy
pick (OWNER-OWED 1). **Files:** `report.ts` (new `sponsorShowings`, sharing one internal `readShowings` with
`sponsorReport`), `components/sponsors/report-view.tsx` (extract the list as `SponsorShowingsList`), `overview-tab.tsx`,
`app/o/[orgSlug]/sponsors/page.tsx`, `ui.json` ×4, tests, e2e. **Do NOT touch:** the report link flow, the editor guards.

**Interfaces:** `export async function sponsorShowings(auth: AuthCtx, orgId: string, sponsorKey: string, p:
SponsorPeriod, now: Date): Promise<{ name: string; showings: SponsorReportShowing[]; showingsTotal: number;
timesShown: number; onScreenMs: number }>` — every member may read (R19), `assertOrg` then `withTenant`, a deleted
sponsor addressed by its row key as `overview-tab.tsx:58` (`rowKey`) keys rows. **Signing follows the owner's
privacy pick (F7):** under (b, rec) a DELETED sponsor's showings carry `frameUrl: null` (label and time only); under (a)
they are signed like the rest.

- [ ] **Step 1: Failing tests** (DB): `sponsorShowings reads the seeded sponsor's showings` — expected values
  HAND-COMPUTED from the seeded rows (one credited phone showing: its `credited_ms` and verdict from T3's rule table; one
  compositor showing), not from `readShowings` (m9); `it equals the token report's showings for the same window`
  (parity, kept as the second check); `another org's auth is 404`; `a viewer reads it`; `a deleted sponsor's showings
  read under its name` and — under (b) — `carry no picture`, its positive pair `a live sponsor's showings are signed`;
  **empty:** `a sponsor that never aired reads no showings and zero totals`. Page test: the Overview row's Showings
  link carries the current period; the panel renders the list.
- [ ] **Step 2–4:** run (FAIL), implement OWNER-OWED 2(b)'s pick (rec A), run (PASS, counts).
- [ ] **Step 5: UI** at 1280/768/320 (control-set diff 320 vs 1280: same controls, same order), no horizontal scroll.
  **e2e:** extend `sponsor-airtime.spec.ts` — the organiser opens Showings from Overview and sees the same verdict
  LABELS (never the picture, D19).
- [ ] **Step 6: Mutants:** `sponsorShowings` without `assertOrg` (the 404 row); under (b), the deleted sponsor's frame
  signed (the no-picture row). **Commit** `feat(sponsors): organiser's showings in the hub (R61)`.

### Task 8: Privacy notice — both sponsor picture entries (MANDATORY; wording OWNER-OWED)

**Agent:** `implementer` → `reviewer`. **Files:** `app/legal/privacy/page.tsx` (`:36` amended, a new `<li>` after it),
`app/legal/__tests__/privacy-sponsors.test.tsx`. Lands BEFORE T7.

**OWNER-OWED: privacy wording.** The owner's words replace the drafts below before this task commits.

Draft, new entry (§9.1, with cross-check m8's names line in brackets):

> **Sponsor proof pictures from the Seazn Club phone app:** when a match is streamed from the Seazn Club Android app
> and a sponsor's card appears on air, the app makes one small picture of the score graphics alone: the scoreboard
> [, with the team and player names as they appear on the stream,] and the sponsor's card, as drawn by our own score
> page. It contains no camera picture, so it shows no people and no place, and it never contains the phone's screen,
> its notifications, other apps or the app's own controls. It is kept in private storage with the record of that
> showing and is shown to the organisation that streamed the match, and to that sponsor through a private report link
> that the organisation creates and can revoke; each view uses a web address that expires within an hour. It is
> deleted when the organisation's account is deleted, and a picture whose showing was never recorded is deleted within
> two days after the stream ends.

Draft, compositor entry (`:36`), MANDATORY because T7 shows stills in the hub (F7, P18) — the owner's pick:
- **(b, rec):** "…and is shown to that sponsor through a private report link that the organisation creates and can
  revoke, and to the organisation's members in its sponsor hub; each view uses a web address that expires within an
  hour. Deleting the sponsor ends its report links and the hub stops showing its stills, so they are no longer shown to
  anyone, but they stay with the organisation's records of its showings. …"
- **(a):** the same first sentence; the second becomes "Deleting the sponsor ends its report links; its stills stay
  with the organisation's records of its showings and remain visible to its members in the sponsor hub. …"

- [ ] **Step 1: Failing tests** in `privacy-sponsors.test.tsx`: `phone proof pictures: score graphics only, no camera,
  where shown, when deleted`, durations spoken from `REPORT_FRAME_TTL_SEC` and `ORPHAN_FRAME_GRACE_MS` + the sweep
  period exactly as the compositor case reads them; `the compositor still entry names the organisation's members` —
  the owner's new sentence is present (positive only, so it fails on today's page; no test for the removed "only"
  wording — owner rule 2026-11-30); under (b) `the deleted-sponsor sentence still says no longer shown to anyone`;
  anti-vacuity on each entry's length.
- [ ] **Step 2–4:** run (FAIL), add the owner's approved words, run (PASS). **Mutant:** `ORPHAN_FRAME_GRACE_MS` doubled
  in a scratch copy → red; the amended sentence reverted to today's wording in a scratch copy → the positive check
  red. **Commit** `docs(legal): privacy —
  sponsor proof pictures and hub stills (owner-approved)`. The PR does not merge without this commit.

### Task 9: Help, blog, the PR, and the routing to the plans that follow

**Agent:** `implementer` → `reviewer` (one whole-branch review after it). **Files:** none in `content/help` or
`content/blog` unless Step 1 finds a hit; the PR body.

- [ ] **Step 1: docs-follow-product B** (`.claude/skills/docs-follow-product/SKILL.md`): grep both trees for "Times
  shown", "On screen", "proof", "still", "Still being counted", "Showings". Expected (P8): `sharing/sponsors-hub.md:30`
  stays true (no producer until T4b); an open showing now counts in "On screen" while on air, and the hub gains
  Showings (T7) — if a page says an on-air card adds nothing, or describes the Overview without Showings, edit it to the
  product. Run the help sweeps with a real DB (B.4) and read pending = 0.
- [ ] **Step 2: Scoped re-run** of every test file this PR touched (one vitest call, JSON, pinned total) —
  `rls-static.test.ts` included — the OpenAPI drift check, eslint on touched files, `gh workflow run e2e.yml --ref
  feat/sponsor-airtime-server` for `sponsor-airtime.spec.ts`. Never the full suite.
- [ ] **Step 3: PR body** (`mattpocock-skills:pr`): R61; the inert seam stated plainly — the airing route has no
  producer until overlay T4b, proven here by tests driving the real route, writer, view and readers; the migration
  number and its re-check; D1–D19; P1–P20; the help checkbox ("phone airtime still has no producer; T4b owns
  `sponsors-hub.md:30`"); OWNER-OWED 1 and 2 with the owner's answers. **Known risks (accepted by owner, R68):** the
  leaked-key bound (F6, R2-8 as corrected by P20). A leaked phone key during a live session can open at most
  `OVERLAY_AIRING_START_LIMIT.max` NEW rows per 10 min per session (today 113), each a declared id and always
  `unproven` (no proof without the tok). Credit is NOT capped at the hold (R68). A CLOSED row credits its reported span,
  `started_at → ended_at`, trimmed only to the live window and bounded only by the ±`AIRING_CLOCK_SKEW_MS` clock check
  on each end. So one request can forge a row of about 20 min (start at now − 10 min, end at now + 10 min), and an end
  sent later can stretch an open row up to the session's whole live window. Those rows multiply by the start budget,
  plus up to 113 extra "Times shown" per 10 min. Every one is labelled "Not proven". State the figures computed at PR
  time from the declarations. **Found, not fixed:** P9 (a retried page end after the session-end close keeps the
  estimate, bounded by `hold_ms`; rec: an explicit earlier end replaces an `ended_estimated` end, owner to rule since
  it moves the compositor too); **the storage residuals (D6)** — a failed delete after a failed upload leaves an `unproven` row whose retry is
  `resent`, and a re-send racing a failing first upload loses that picture; both reported once. **Not proven by any
  automated test (F2 note):** one real storage round trip for a phone proof (bucket, content type, signing a phone
  path) — put one phone proof in the owner's stg live run (L3).
- [ ] **Step 4: Route to the next plans** (into the overlay plan's ledger, not this PR):
  - **Overlay T4:** when it replaces `AIRING_HOLD_MS`, it replaces `airingHoldMs`'s SOURCE and
    `OVERLAY_AIRING_START_LIMIT`'s input (the constant lives in `server/sponsors/phone-airings.ts`, not
    `lib/rate-limit.ts` — T4 review m6), keeps the stamping, and `closeOpenAirings` already reads the row's hold; the
    view selects `a.style` by name (a type change re-issues the view); its migration is V567+; it shares
    `rls-static.test.ts` (rebase, keep `SEALED_READERS` at one entry) and the generated `openapi/*.json` (regenerate on
    rebase, never merge by hand — cross-check m9).
  - **Overlay T4b (F4, P16, R2-9):** `overlay-airing.v1` is NOT a contract file — it is the zod module
    **`apps/web/src/server/api-v1/schemas/overlay-airing.ts`** (`OverlayAiringBatch`, `OverlayAiringsRecorded`,
    `OverlayAiringRefusalCode`, `OVERLAY_AIRING_BATCH_MAX`, `OVERLAY_AIRING_BODY_MAX_BYTES`; re-exported by
    `server/api-v1/schemas/index.ts`) plus its OpenAPI entry. `api-v1/schemas/streaming.ts` is NOT where it lives:
    T4b's Depends-on (overlay plan `:3196-3197`) names that file and changes to this one; its Step 0 pastes
    `capture-overlay-title.v1.json` and `schemas/overlay-airing.ts`. T4b imports `lib/overlay-title.ts`;
    posts `{items}` to `POST /api/v1/public/fixtures/{id}/overlay/airings` with the key in `Authorization: Bearer`;
    sends only ids `isFrameMomentId` admits; retries only 429 and 5xx; holds its card words and queue to
    `capture-overlay-title.v1` by extending T1's test file (never forking it); rewrites every "a phone records no
    airing" row with a paired live session (I2); edits `sponsors-hub.md:30`.
  - **Overlay T7b:** shares `rls-static.test.ts` (`:33`, `:121`).
  - **Phone plan / root:** file names and fixture names (root fixtures unprefixed, `valid-*`/`invalid-*`); the title's
    key names (branch `title` = word, `maxLength` = cap, `$defs.momentId`, `$defs.timing.titleHoldMs` = 250, D1); the
    proof's answer table with `invalid_item` 400 and `$defs.statuses` / `$defs.retryable`, read at
    `$defs.statuses.properties.<word>.const` and `$defs.retryable.prefixItems[*].const` (D15, R2-2, root `25b8ae76`);
    the in-video vector — phone plan Task 1 Step 3, `25b8ae761f` `:148-150` (R2-10) — is ALIGNED at root's `aa36c806`
    (`schemaValid: true`, `serverAnswer: 400 invalid_item`; P14 closed, nothing owed); §7.2's "10 min skew rule" now
    reads "refused only when ahead" (P4) — root amends the spec; the phone's Task 1 waits on OWNER-OWED 1 and 2 through
    this PR.

---

## Self-review

1. **Spec coverage.** §6.1.3–6.1.6 → T4 (route, session, adapter, ids, budget) and T3 (trim); §6.2.1–6.2.7 → T5 (route,
   checks, store, retention by the existing sweep), T3 (columns), T6 (verdict), T7 (organiser); §6.3/§7.3 → T1 (contract
   only; the emitter is T4b by §6.7); §6.5 → T3 (view, function, open rows) and T6 (readers), T4 (aired unchanged,
   comments); §7.1 → T4; §7.2 → T2, T5 (with root's `invalid_item`); §9.1 → T8 (both entries); §10's domain list →
   T3–T7; §14 → T3; root req 1 → T5 (+ D3 in T4); root req 2 → T1. Review F1 → T3; F2 → T6/D19; F3 → T2/T5/D15; F4 →
   T9; F5 → T5/D6; F6 → T4/D10/D16; F7 → T8/T7; m1 → T5/D17; m2–m4, m6 → T1; m5, m8 → T3; m7 → T2; m9 → T7; m10, m12 →
   T4; m11 → Global/T4; m13 → Global; gap hunt → D18 (T6), D9 (T4), the RangeError guard and D6 (T5), the empty and
   withdrawal rows (T4, T6, T7). Round 2 minors: R2-1 → P14 (closed, root `aa36c806`); R2-2 → T2; R2-3 → D10/T4; R2-4
   → D6/T5; R2-5 → D10/T4 (m10 withdrawn); R2-6, R2-7 → T3; R2-8, R2-10 → T9 (R2-8 corrected by P20, owner R68); R2-9 → T9 Step 4. Not here, by §6.7: the
   sink, the report queue, the card words in `overlay-health.ts`.
2. **Steps decide something** — every test step names its assertions and the source of its expected values.
3. **Names agree:** `recordAirings(…, { writer })`, `airingHoldMs`, `phoneKeyScopeFor`, `phoneAiringSession`,
   `recordPhoneAirings`, `OVERLAY_AIRING_START_LIMIT`, `writeAiringFrame`, `CaptureSponsorProofShape`,
   `proofTimesAgree`, `postSponsorProof`, `jpegSize`, `sponsorShowings`, `AiringVerdict`, `SEALED_READERS`,
   `isSealedWindowReader`, `OVERLAY_TITLE_*` are each defined once and used with one signature.
4. **Review Focus** lines each have a named test in their owning task.
5. **Proportion:** code blocks are interfaces, the one money algorithm (T3's SQL) and the one security predicate's
   contract (F1); bodies are left to the implementer.
