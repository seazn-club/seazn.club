# Stage A (web): every broadcast's score is drawn by the phone — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the server tells every phone `scoreSource: "phone"` with an `overlayUrl` it can load (its own revocable key,
`host=phone`), the overlay page in phone mode updates by realtime and reports health through its title, and
Seazn-hosted matches play, record and move to Bunny from the camera input, one replay per match.

**Architecture:** the score source is derived from the session's stored mode (`passthrough` → `phone`, `composed` →
`server`), and Stage A starts every session `passthrough`, so the compositor's code stays whole and unused. Every
place that today names the `programme` input asks one helper for the session's output input instead. The page's
realtime client and title health emitter are one sport-free module the per-sport redesign reuses unchanged.

**Tech Stack:** Next.js (apps/web), TypeScript, zod contract twins + `scripts/gen-capture-contracts.ts`, Postgres
(Flyway deltas), Supabase Realtime, Cloudflare Stream, Bunny, vitest (DB suites via `seazn-env`).

**Spec:** capture repo `docs/superpowers/specs/2026-11-29-stage-a-phone-overlay-design.md` (branch
`docs/phone-score-source`), approved 2026-11-29. Read it with
`git -C /Users/ashokhein/github/seazn.club.capture show docs/phone-score-source:docs/superpowers/specs/2026-11-29-stage-a-phone-overlay-design.md`.
§2 (decisions 1–23), §6.1, §7 and §10 bind this plan. The phone half is
`docs/superpowers/plans/2026-11-29-stage-a-phone-overlay.md` on the same branch; its Global Constraints fix the title
channel and the 60 s / 30 s rules below.

## Global Constraints

- Branch `feat/stage-a-phone-overlay` in worktree `.claude/worktrees/stage-a-web`, from `origin/main` `7dbf63488e`.
- No per-match choice in Stage A (decision 21). The compositor path (`composed`, `programme` input, relay jobs,
  `use-compositor-signals`) stays in the code, compiled and tested, never started.
- `scoreSource` wire words: `"phone"` | `"server"`. Stage A always sends `"phone"`.
- Phone overlay URL: `${origin}/overlay/fixtures/{fixtureId}?style={theme}&host=phone&key={phoneKey}`. It is a
  credential: never logged, never in an error, never in a test snapshot printed to CI output.
- Phone key: `HMAC(AUTH_SECRET, "overlay-phone:" + scope)`, 16 bytes base64url, not stored, as `overlay-key.ts` does.
  Scope is `code:{streamCodeId}` for a match code and `court:{courtCodeId}` for a court code, so replacing or
  withdrawing the code revokes the key. It reads one fixture's overlay (a court key: the fixture the court is
  streaming), private or not, and nothing else. The OBS key and realtime-only keys are unchanged (decision: keys
  already issued gain nothing).
- Title health channel (exact strings, shared with the phone and the per-sport redesign): `seazn-overlay:ready`
  (first score drawn), `seazn-overlay:alive:<n>` (n from 1, increments, every 10 s while healthy),
  `seazn-overlay:stale`, `seazn-overlay:fresh`. Page stale rule (controller's call, spec §11): realtime not joined, or
  no message or heartbeat reply, for **20 s**; fresh on the next successful read after rejoin.
- No timed reads in phone mode (decisions 8, 9): realtime with keepalive and silence timeout; one read on load and one
  after each reconnect. Other hosts keep today's polls (decision 19).
- Phone mode writes no `sponsor_assignments` row; sponsors are still drawn (decision 5).
- Contracts: edit the zod twin, run `node --experimental-strip-types scripts/gen-capture-contracts.ts`, move the SHA256
  constant in `capture-contract.test.ts` in the same commit.
- Shared Cloudflare account, prepaid: staging runs are short; never delete inputs or videos you did not create in the
  run. A YouTube test is one run of at least 10 minutes, asked for first.
- Local checks: `seazn-env` for DB suites (`eval "$(seazn-env env --label stagea)"`), changed tests only plus
  `seazn-env gate`; never a bare `next build`; CI runs the rest. Never print `.env*` values.
- **Provider-neutral (owner, 2026-11-29: "Write as a adopter, or interface so that we can extend another livestream
  provider").** Use cases and routes never build a Cloudflare, Bunny or Fly URL or call their APIs: every live-video
  call goes through `IngestProvider` (`server/relay/ports.ts`, adapter `relay/ingest-cf.ts`, fake `relay/fakes.ts`),
  every replay call through `ReplayHost` (`server/video/replay-ports.ts`, adapter `replay-bunny.ts`, fake
  `replay-fake.ts`), every job machine through `RunnerProvider`. A new need adds a method to the port, its adapter and
  its fake in the same commit, with the provider-neutral wording the ports already use (`uid`, `token`, never `cf_`).
  Provider words in existing column names stay. Each task's reviewer checks no use case imports an adapter module.
- Design rules: `apps/web/src/server/MODULARIZATION.md`, root `AGENTS.md` "Standing project rules", and the
  `mattpocock-skills:codebase-design` skill (deep modules; the interface is the test surface). UI tasks also use
  `frontend-design:frontend-design` inside the web's own design system and copy rules.

## Review Focus

1. **A replaced stream code**: the old phone key stops reading the overlay at once (page, JSON read, realtime token)
   — pinned in Task 1.
2. **Court code with no subject match**: `overlayUrl` null and `scoreSource` still `"phone"`; the phone draws nothing
   and does not error — pinned in Task 2.
3. **Private fixture with the phone key vs the OBS key**: phone key serves it in all three places; OBS key and no key
   still 404 — pinned in Task 3.
4. **A Seazn session after a 4-minute phone drop**: two recordings on the camera input become one Bunny replay; one
   recording is moved unchanged — pinned in Task 8.
5. **A session started before deploy as `composed`** (old row): still answers `scoreSource: "server"` and its
   programme lookups still work — pinned in Task 6.

---

### Task 1: The phone's own overlay key (Opus)

**Files:**
- Create: `apps/web/src/server/overlay/phone-overlay-key.ts`
- Test: `apps/web/src/server/overlay/__tests__/phone-overlay-key.test.ts` (DB suite)

**Interfaces:**
- Produces:
  ```ts
  export type PhoneKeyScope = { kind: "code"; streamCodeId: string } | { kind: "court"; courtCodeId: string };
  export function phoneOverlayKeyFor(scope: PhoneKeyScope): string | null; // null without AUTH_SECRET
  export async function phoneKeyReadsFixture(db: Db, fixtureId: string, key: string): Promise<boolean>;
  ```
  `phoneKeyReadsFixture` is true only when an **active** stream code for that fixture, or an active court code whose
  court is streaming that fixture today, derives `key` (constant-time compare). Find the active-code queries in
  `server/relay/secret-columns.ts` and `usecases/court-streams.ts`.

- [ ] **Step 1: Write failing tests**: `same scope gives same key`, `different code gives different key`,
  `no AUTH_SECRET gives null`, `active match code key reads its fixture`, `key does not read another fixture`,
  `replaced code key reads nothing` (Review Focus 1: reissue, then the old key → false),
  `withdrawn court code key reads nothing`, `court key reads the fixture the court is streaming`,
  `OBS key is not a phone key`.
- [ ] **Step 2: Run** `cd apps/web && npx vitest run src/server/overlay/__tests__/phone-overlay-key.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(overlay): a revocable overlay key per stream or court code for the phone`.

### Task 2: `scoreSource` and the phone's `overlayUrl` in the capture contracts (Opus)

**Files:**
- Modify: `apps/web/src/server/api-v1/capture-schemas.ts` (:82 `WaitingFields`, :114-118 `SessionFields`, :230 answer
  common), `apps/web/src/server/usecases/capture-phone.ts` (`captureCommon` :183-218), `capture-court.ts` (:137-142,
  :194), `apps/web/src/server/usecases/stream-codes.ts` (`startModeFor` :622-625)
- Regenerate: `docs/contracts/capture-descriptor.v1.json`, `docs/contracts/capture-beat.v1.json`
- Test: `apps/web/src/server/api-v1/__tests__/capture-contract.test.ts` (SHA :58/:62, matrix :89-90),
  `usecases/__tests__/capture-get.test.ts:293-337`, `capture-beat.test.ts:806`, `stream-start-mode.test.ts`

**Interfaces:**
- Consumes: `phoneOverlayKeyFor` (Task 1).
- Produces: `export function scoreSourceOf(mode: "composed" | "passthrough"): "server" | "phone"` in
  `apps/web/src/lib/stream-settings.ts`. Contract: `scoreSource: "phone" | "server"` **required** on the waiting
  branch, every session branch and every beat answer that carries `overlayUrl`; `overlayUrl` stays nullable.
  `startModeFor` returns `"passthrough"` for every destination in Stage A (one constant
  `STAGE_A_START_MODE = "passthrough"` with a comment naming decision 21).
  For a phone source, `overlayUrl` is the phone URL of the Global Constraints (`host=phone`, phone key), and
  `scoreUpdates` is `"realtime"`. Without `AUTH_SECRET` or without `streaming.overlay`, `overlayUrl` is null.

- [ ] **Step 1: Write failing tests**: `waiting answer says phone with a host=phone url`,
  `live session says phone`, `a composed session row still says server` (Review Focus 5),
  `court with no subject match: overlayUrl null, scoreSource phone` (Review Focus 2),
  `court with a subject match uses the court key`, `startModeFor is passthrough for a seazn destination`,
  `url never appears in the use case's log calls` (spy on the logger).
- [ ] **Step 2: Run** those files — FAIL.
- [ ] **Step 3: Implement**, regenerate both contracts, move both SHA constants.
- [ ] **Step 4: Run** the files plus `capture-contract.test.ts` — PASS.
- [ ] **Step 5: Commit** `feat(capture): scoreSource phone and the phone's overlay url`.

### Task 3: The overlay page, its read and its realtime token accept the phone key (Sonnet)

**Files:**
- Modify: `apps/web/src/app/overlay/fixtures/[fixtureId]/page.tsx` (:101-177), `apps/web/src/server/overlay/page-facts.ts:32-35`,
  `apps/web/src/app/api/v1/public/fixtures/[id]/overlay/route.ts:60-63`, `apps/web/src/server/overlay/load.ts:284,317,323`,
  `apps/web/src/server/sponsors/assign.ts:147,168`, `apps/web/src/app/api/v1/public/fixtures/[id]/realtime-token/route.ts:33-40`
- Test: matching `__tests__` beside each (route tests use the existing request helpers)

**Interfaces:**
- Consumes: `phoneKeyReadsFixture` (Task 1).
- Produces: `host=phone` in the page and the JSON read. `load.ts` gains an option `{ recordSponsors: boolean }`;
  `sponsorPlanOrNull` computes the plan without inserting when it is false. Phone mode passes false.

- [ ] **Step 1: Write failing tests**: `phone key serves a private fixture's page / read / token` (Review Focus 3),
  `OBS key and no key still 404 a private fixture`, `phone key for another fixture 404s`,
  `host=phone read draws sponsors and inserts no sponsor_assignments row`, `other hosts still insert`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(overlay): phone mode reads with its own key and records no sponsor airing`.

### Task 3a: Phone mode mints sponsor links; a failed phone check degrades like the relay door (Sonnet)

Added 2026-11-29 (owner: "A"). On a new match with no OBS, phone mode never minted a sponsor short code, so the
phone's cards never showed their link. Minting writes only `sponsor_short_codes`; it is not an airing record.

**Files:**
- Modify: `apps/web/src/server/overlay/load.ts` (the `recordSponsors` option), `apps/web/src/server/sponsors/` (the
  short-code mint used by the non-preview path, `short-codes.ts:81`), `apps/web/src/server/overlay/overlay-access.ts`
  (`readDoor`)
- Test: the Task 3 phone-door tests

**Interfaces:**
- Produces: phone mode = mint short codes, insert no `sponsor_assignments` row. Replace the boolean with the smallest
  shape that says both (e.g. `sponsors: "record" | "mint-only" | "read-only"`; preview keeps `read-only`). `readDoor`
  wraps the phone check like the relay check: a throw logs (no key, no URL) and falls back to the public door.

- [ ] **Step 1: Write failing tests**: `phone read on a fresh fixture mints a sponsor short code and the card carries
  its link`, `phone read still inserts no sponsor_assignments row`, `preview still mints nothing`,
  `a throwing phone check answers the public read, not 500`.
- [ ] **Step 2–4:** Run FAIL, implement, run PASS. **Step 5: Commit**
  `feat(overlay): phone mode mints sponsor links without recording airing`.

### Task 4: One sport-free live module: realtime, keepalive, one read, title health (Sonnet)

This is the seam the per-sport redesign builds on (overlay session, 2026-11-29). After commit, send that session the
paths and exports below.

**Files:**
- Create: `apps/web/src/components/overlay/live/overlay-health.ts` (pure),
  `apps/web/src/components/overlay/live/use-overlay-live.ts` (hook)
- Modify: `apps/web/src/components/overlay/overlay-stage.tsx` (use the hook when `host === "phone"`; today's
  `use-live-fixture` poll for every other host)
- Test: `apps/web/src/components/overlay/live/__tests__/overlay-health.test.ts`, `use-overlay-live.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  // overlay-health.ts
  export type HealthEvent = { kind: "drawn" } | { kind: "message" } | { kind: "tick"; nowMs: number }
    | { kind: "silence" } | { kind: "rejoined" };
  export type HealthState = { phase: "loading" | "ready" | "stale"; alive: number; lastHeardMs: number };
  export const STALE_AFTER_MS = 20_000;
  export const ALIVE_EVERY_MS = 10_000;
  export function nextHealth(s: HealthState, e: HealthEvent): { state: HealthState; title: string | null };
  // use-overlay-live.ts
  export function useOverlayLive(opts: { fixtureId: string; overlayKey: string; host: "phone" }):
    { data: OverlayLiveData | null; health: HealthState["phase"] };
  ```
  The hook subscribes once, reads once on mount and once after each rejoin (never on a timer), sets
  `document.title` to every non-null `title`, and owns one 1 s tick for the health clock (a clock, not a read).

- [ ] **Step 1: Write failing tests** (`overlay-health`): `first draw titles ready`,
  `alive every 10 s titles alive:1, alive:2`, `20 s silence titles stale`, `rejoin then draw titles fresh`,
  `no title change without an event`, `titles match the phone's exact strings` (literal strings in the test).
  (`use-overlay-live`, fake realtime): `reads once on mount`, `reads once after reconnect`,
  `never reads on a timer over 5 minutes of fake time`, `sets document.title`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(overlay): a sport-free live module with title health for phone hosts`.
- [ ] **Step 6:** Message the overlay session the two paths and the exports above.

### Task 5: No choice on the setup screen; say plainly who draws the score (Sonnet)

**Files:**
- Modify: `apps/web/src/components/v2/fixture-stream-panel/phone-tab-body.tsx` (:536-572, :847-857), `phone-tab.tsx`,
  `panel.tsx` (:152, :510-519), `apps/web/src/components/v2/stream-score-settings.tsx`,
  `apps/web/src/dictionaries/{en,es,fr,nl}/ui.json` (:7599-7606), `apps/web/src/lib/i18n-keys.ts:11254`
- Test: the panel's existing component tests

**Interfaces:**
- Produces: the Camera only link and the stream-mode editor are not rendered (code kept); new key
  `stream.scoreSource.phoneNote`, en: "The Seazn Android app draws the score into the video. A camera or encoder
  without it streams with no score. Viewers see no reconnect screen if the phone drops. Sponsors are shown, but no
  airing record is kept." es/fr/nl in house voice. The PUT `streamMode` API keeps working (no API change).

- [ ] **Step 1: Write failing tests**: `no Camera only control`, `phone note shown in four languages`.
- [ ] **Step 2–4:** Run FAIL, implement, run PASS. **Step 5: Commit** `feat(stream): the phone draws the score; setup says so`.

### Task 6: Seazn-hosted plays and records from the camera input (Opus)

**Files:**
- Create: `apps/web/src/server/video/output-input.ts`
- Modify: `usecases/stream-sessions/start.ts:265-275,575`, `stream-sessions/destination.ts:59-76`,
  `stream-sessions/provision.ts:110-133,229-242`, `relay/ingest-cf.ts:70-78,320-330,583`,
  `video/seazn-video.ts:154-181`, `usecases/seazn-replays.ts:122,610`, `usecases/seazn-recordings.ts:119,141`,
  `video/replay-entries.ts:57,116`, `usecases/seazn-cost.ts:165-188`, `usecases/relay-sweep.ts:571-582`
- Test: each file's `__tests__`

**Interfaces:**
- Produces: `export function outputInputRole(mode: "composed" | "passthrough"): "programme" | "camera"` and
  `export async function outputInputOf(db: Db, sessionId: string): Promise<{ uid: string; role: "programme" | "camera" } | null>`.
  Signing, allowed origins and low latency for the camera input go through `IngestProvider` (`createLiveInput`'s spec
  and the adapter), never a Cloudflare call from a use case.
  A Seazn session is no longer forced `composed`; its camera input is provisioned with the access `seaznAccess` gives
  input 2 today (`requireSignedURLs`, `SEAZN_VIDEO_ORIGINS`) and with low latency asked for (the `preferLowLatency`
  rule extended to a passthrough Seazn camera input).

- [ ] **Step 1: Write failing tests**: `seazn destination starts passthrough with no programme input`,
  `camera input of a seazn session is signed with seazn origins`, `player signs the camera input`,
  `replays, recordings, cost and sweep follow the camera input for passthrough`,
  `a composed session still uses programme everywhere` (Review Focus 5),
  `youtube camera input stays unsigned`.
- [ ] **Step 2–4:** Run FAIL, implement, run PASS. **Step 5: Commit**
  `feat(seazn-video): a phone-scored seazn match plays and records from its camera input`.

### Task 7: A `playbackUrl` the phone can read for a signed camera input (Opus)

**Files:**
- Modify: `relay/ports.ts` (`IngestProvider`), `relay/ingest-cf.ts`, `relay/fakes.ts`,
  `usecases/capture-phone.ts:276-325` (stop building the URL itself)
- Test: `usecases/__tests__/capture-get.test.ts`, the adapter's tests

**Interfaces:**
- Consumes: Task 6's signed camera input; `IngestProvider.playbackToken` (exists).
- Produces: a new port method `manifestUrl(id: string): string` on `IngestProvider`, where `id` is a uid or a playback
  token; the Cloudflare adapter returns `https://${STREAM_PLAYBACK_HOST}/${id}/manifest/video.m3u8` (Cloudflare puts
  the token where the uid goes, so the contract's bare manifest form holds and the phone's parser is unchanged); the
  fake returns a recognisable fake URL. The use case asks the port for a token (expiring **12 h** after minting;
  controller's call: longer than any match plus rejoins; each descriptor mints a new one) and for the URL, and never
  names a host. Unsigned inputs pass the uid.

- [ ] **Step 1: Write failing tests**: `signed camera input gets a token-path playbackUrl with no query`,
  `token expires 12 h after now`, `youtube session playbackUrl unchanged`, `url absent from log calls`.
- [ ] **Step 2–4:** Run FAIL, implement, run PASS. **Step 5: Commit** `feat(capture): signed playback url for the phone's delivery check`.
- [ ] **Step 6 (staging, short run):** confirm Cloudflare serves that URL to a request with no `Origin` or `Referer`
  (the phone sends none) while `allowedOrigins` is set. If refused, stop and bring it to the owner: the phone's
  delivery check would read every Seazn broadcast as not delivered.

### Task 8: One replay per match (Opus; starts with a check)

**Files:**
- Modify: `usecases/seazn-replays.ts` (`moveSeaznRecordings` :610), new `usecases/seazn-replay-join.ts`
- Create: the join port (`RecordingJoiner`) in `video/replay-ports.ts`, its fake beside `replay-fake.ts`, and the
  adapter Step 1 picks, wired in `video/replay-driver.ts`
- Test: `usecases/__tests__/seazn-replay-join.test.ts` (against the fake), the adapter's own tests

**Interfaces:**
- Produces: `export async function partsOf(db: Db, sessionId: string): Promise<RecordingPart[]>` (ordered by start)
  and `export async function joinedReplaySource(parts: RecordingPart[], joiner: RecordingJoiner): Promise<ReplaySource>`
  — one part returns it unchanged without calling the joiner; several return one joined video for the existing Bunny
  move.
  ```ts
  export interface RecordingJoiner {
    /** Joins parts in the given order into one video the replay host can take. Idempotent per `jobKey`. */
    join(parts: { uid: string; startedAt: Date }[], o: { jobKey: string } & CallTimeout):
      Promise<{ state: "ready"; source: ReplaySource } | { state: "inprogress" } | { state: "failed"; reason: string }>;
  }
  ```
  The use case never knows which provider joins (Cloudflare, Bunny or our own job): that is the adapter's.

- [ ] **Step 1 (check, ledger ruling):** read Cloudflare Stream's and Bunny's current docs for a concatenate or clip
  join; if neither has one, the join is ours: download each part's MP4 (Cloudflare downloads), `ffmpeg -f concat -c
  copy` on the existing Fly runner infrastructure (`relay/runner-fly.ts`), re-encode only if `-c copy` refuses, upload
  the result to Bunny. Record the choice, its cost per match hour and its effect on the shared prepaid account in the
  ledger before building.
- [ ] **Step 2: Write failing tests**: `one part moves unchanged`, `two parts after a 4-minute drop become one replay
  in start order` (Review Focus 4), `a failed join leaves the parts and retries on the next sweep`,
  `parts are deleted only after Bunny confirms the joined video`.
- [ ] **Step 3–5:** Run FAIL, implement, run PASS, commit `feat(seazn-video): one replay per match from joined recording parts`.

### Task 9: Staging end to end, then hand to the phone

- [ ] **Step 1:** `seazn-env gate` clean; push the branch and open a PR (asked first); CI green.
- [ ] **Step 2:** After merge to staging, owner's hands: a YouTube match and a Seazn-hosted match on a current phone
  build: descriptor says `phone`, `overlayUrl` loads in a desktop browser with `host=phone` and its title moves
  `ready` → `alive:n`; a 4-minute drop on Seazn-hosted gives one replay.
- [ ] **Step 3:** Tell the capture session the contract commit, so phone Task 1 vendors it.
