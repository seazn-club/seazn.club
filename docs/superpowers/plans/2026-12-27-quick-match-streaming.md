# Quick Match Streaming Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Anyone with a quick match link can stream its matches on Seazn Hosted, without an account, up to 3 streams of 1 hour each.

**Architecture:** Quick matches live in one system organisation. The trial's limits go into the ONE start path (`startBroadcast`), keyed on that organisation, so a guest tap and the phone's own start obey the same rules. Guest routes under `/q/[token]/stream` check ownership, then call the existing usecases as `systemAuth()`. The page gets one camera card that holds preview, set-up, live and replay.

**Tech Stack:** Next.js (read `node_modules/next/dist/docs/` first), Postgres with Flyway deltas, Vitest, Playwright, fake relay drivers.

**Spec:** `docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md`. Mockup, option B: `~/seazn-artifacts/2026-12-27_quick-match-stream_qms27a01/index.html` (layout only; build with the quick match page's own styles).

## Global Constraints

- 60 minutes per stream; 3 streams per quick match; 1 live at once per quick match; 3 guest streams live at once site-wide; a guest start leaves at least 300 recording minutes free.
- A stream counts once it went live (`started_at` set), or while it is still active. One that never went live is not counted.
- Trial streams cost 0 credits. No checkout, balance or destination name ever reaches a guest.
- The button reads "Live Stream" with a "Beta" tag on its top-right corner. The app is "the Seazn Sports Mobile app".
- Copy goes in all 4 dictionaries; then regenerate `i18n-keys` with the repo's gen-keys script. `/admin` is English only and checked at 1280 only.
- Never log or return a home token, stream code or signed address beyond the answer that carries it. Guest answers are `private, no-store`.
- Read `apps/web/src/server/MODULARIZATION.md` before touching `src/server`. `stream-sessions` is already split: edit the module, not the barrel's shape.
- Tests: happy path plus the guards named here. Scoped runs only, from `apps/web`, judged from `--reporter=json --outputFile`. The main session starts the environment with seazn-env and hands over its label and port.
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Review Focus

1. The phone starts the stream itself, bypassing the guest route: the 60 minutes, the 3 and the reserve still apply (Task 1).
2. Two people tap Go live together on the last stream: one starts, the other is told none are left (Task 1).
3. A fixture id from another quick match, or an expired link: 404, nothing read or minted (Task 2).
4. The hour runs out while people watch: the card moves to the replay without a reload (Task 3).
5. The match finishes and "Up next" changes while it is still streaming: the card stays on the streamed match, not the next one (Task 3).

---

### Task 1: Trial rules in the one start path

**Files:**
- Create: `db/migration/deltas/V610__quick_match_stream_trial.sql` (renumber past `origin/main` at merge)
- Create: `apps/web/src/server/usecases/stream-sessions/trial.ts`
- Modify: `apps/web/src/lib/quick-match-constants.ts`, `apps/web/src/server/relay/domain/stream-cost.ts`, `apps/web/src/server/usecases/stream-sessions/start.ts`, `apps/web/src/server/usecases/capture-phone.ts` (`phoneStartRefusal`), and the automatic start's refusal mapping in `stream-auto.ts` if its switch is exhaustive
- Test: `apps/web/src/server/usecases/__tests__/stream-sessions.trial.test.ts`

**Interfaces — Produces:**
- Constants: `QUICK_MATCH_STREAM_MAX = 3`, `QUICK_MATCH_STREAM_MINUTES = 60`, `QUICK_MATCH_STREAM_RESERVE_MINUTES = 300`
- `isTrialOrg(orgId: string): boolean`
- `trialUse(exec: Tx | typeof sql, competitionId: string): Promise<{ used: number; active: { sessionId: string; fixtureId: string } | null }>`
- `assertTrialStart(tx: Tx, a: { competitionId: string; fixtureId: string }): Promise<void>`
- Refusal codes: `trial_used` (409) and `trial_busy` (409). Site full stays `courts_at_once`; low storage stays `storage_exhausted`.
- `streamCost(path, { ownChannelFree, trial?: boolean })` answers `{ credits: 0, reason: "trial" }` for `trial` on path `seazn` only.

- [ ] **Step 1: Write the failing tests**, on the rig in `stream-sessions.seazn.test.ts` with a real quick match (`_quick-match-probe.ts`):

```ts
it("a trial start runs 60 minutes and costs no credit", async () => {
  // start via createSession(systemAuth(), ...), bring it live
  expect(row.max_duration_minutes).toBe(60);
  expect(row.credit_cost).toBe(0);
  expect(await creditBalance(sql, QUICK_MATCH_SYSTEM_ORG_ID)).toBe(balanceBefore);
});
it("a club's start still runs 180 minutes and costs one credit", ...);
it("the phone's own start obeys the trial too", ...);            // postStart: 60, 0
it("the fourth stream is refused trial_used", ...);              // 3 sessions with started_at set
it("a stream that never went live does not count", ...);         // failed, started_at null
it("two starts at once on the last stream: one session, one trial_used", ...); // Promise.allSettled, two fixtures
it("a second match of the same quick match is refused trial_busy", ...);
it("a start that would leave under 300 minutes is storage_exhausted; a club's is admitted", ...); // headroom 329, then 330 admits
it("the fourth guest stream on the site is courts_at_once", ...); // 4 quick matches; limit read from the migration's row
```

- [ ] **Step 2: Run** `cd apps/web && npx vitest run src/server/usecases/__tests__/stream-sessions.trial.test.ts --reporter=json --outputFile=/tmp/trial.json`. Expected: every new assertion fails; the club test passes.
- [ ] **Step 3: Write the migration:** insert `streaming.courts_at_once.max`, `int_value` 3, into `org_entitlement_overrides` for `QUICK_MATCH_SYSTEM_ORG_ID`, `on conflict do nothing`, with a reason, as V506 does.
- [ ] **Step 4: Implement `trial.ts`.** Count by `fixture_stream_sessions.competition_id`, using `ACTIVE_STATES`. The count is checked first (`trial_used`), then an active session (`trial_busy`): ruling R3, corrected here 2026-12-28. An active session on the SAME fixture is left to `admit`'s `active_session`.
- [ ] **Step 5: Wire `start.ts`.** Compute `const maxDurationMinutes = isTrialOrg(orgId) ? QUICK_MATCH_STREAM_MINUTES : MAX_DURATION_MINUTES` once and use it in both probes, the admission, the insert and its `reservationMinutes`. Call `assertTrialStart` straight after `takeOrgLock`. Pass `admit` the headroom less the reserve for a trial; leave the storage snapshot as measured. Refuse any trial target that is not `seazn`.
- [ ] **Step 6: Map the phone's refusals:** `trial_used` → 402 `no_credit`; `trial_busy` → 503 `unavailable`. Both are existing phone words.
- [ ] **Step 7: Run** the new file, `stream-sessions.seazn.test.ts`, the stream-cost tests and the capture start-route test. Expected: all pass.
- [ ] **Step 8: Mutate once:** drop the `assertTrialStart` call and confirm the fourth-stream and both-at-once tests fail. Restore.
- [ ] **Step 9: Commit** `feat(stream): quick match trial limits in the start path`.

### Task 2: The guest door

**Files:**
- Create: `apps/web/src/server/usecases/quick-match-stream.ts`
- Create under `apps/web/src/app/q/[token]/stream/`: `route.ts` (GET), `[fixtureId]/code/route.ts` (POST), `[fixtureId]/start/route.ts` (POST), `[fixtureId]/stop/route.ts` (POST), `[fixtureId]/video/route.ts` (GET)
- Modify: `apps/web/src/lib/routes.ts`, `apps/web/src/server/usecases/quick-match-owner.ts`
- Test: `apps/web/src/server/usecases/__tests__/quick-match-stream.test.ts`, `apps/web/src/app/q/[token]/stream/__tests__/routes.test.ts`

**Interfaces — Consumes:** Task 1's `trialUse` and constants; `tvDoor`, `systemAuth`, `ensureStreamCode`, `streamPhone`, `createSession`, `stopSession`, `currentSession`, `seaznFixtureVideoForOrg`, `touchQuickMatchActivityForFixture`, `seaznOfferable`, `seaznOfferOf`.

**Produces:**

```ts
export interface GuestStream {
  available: boolean;                       // Seazn hosting is on for this deployment and the system org
  left: number;                             // 0..3
  active: { fixtureId: string; sessionId: string; state: StreamSessionState; endsAt: string | null } | null;
  phone: { standing: "none" | "ready" | "silent"; model: string | null; battery: number | null };
  videoFixtureId: string | null;            // the streamed match with something to play, newest first
}
readGuestStream(qm: QuickMatchRow, fixtureId: string | null, deps: SessionDeps): Promise<GuestStream>
showGuestStreamCode(qm, fixtureId): Promise<{ text: string }>        // captureQrV2Text of the ensured code
startGuestStream(qm, fixtureId, deps): Promise<{ sessionId: string }>
stopGuestStream(qm, fixtureId, sessionId, deps): Promise<void>
guestFixtureVideo(qm, fixtureId, now): Promise<PublicFixtureVideo>
stopQuickMatchStreams(competitionId: string, deps): Promise<void>
```

Routes: `routes.quickMatchStream(token)` → `/q/<token>/stream`; the client appends `/<fixtureId>/<action>`. GET takes `?fixture=<id>`.

- [ ] **Step 1: Write the failing tests:**
  - code, start, live, stop on a real quick match with a fake phone; `left` reads 3, then 2 after live; `video` answers a live address, then a replay.
  - every function taking a fixture, given another quick match's fixture: rejects with 404, and `fixture_stream_codes` and `fixture_stream_sessions` counts are unchanged. Count the functions checked: 5.
  - every route with an expired token: 404. With `Sec-Fetch-Site: cross-site`: 403. Count the routes checked: 5.
  - `GuestStream` has exactly the keys above, so no balance or destination can slip in.
  - going live moves `expires_at` to 7 days from now.
  - `deleteSavedQuickMatch` while live stops the session, then deletes.
  - `auto_stream` stays false after a guest start.
- [ ] **Step 2: Run** both files. Expected: fail to collect (modules missing).
- [ ] **Step 3: Implement the usecase.** One private `ownFixture(qm, fixtureId)` runs first in every function (uuid check, then a join from `fixtures` through `divisions` to `qm.competition_id`). `startGuestStream` uses the system org's `seazn` target and `startModeFor()`. `readGuestStream` calls `currentSession` for an active session, which is also what ticks it. The code, start and stop share one bucket per quick match, `qm-stream:<id>`, at `DEVICE_LINK_MINT_LIMIT`.
- [ ] **Step 4: Implement the routes** through `tvDoor`, with `defaultDeps(baseUrl(req))` for the start and stop. The video read also spends `publicPollRateLimit`.
- [ ] **Step 5: Stop before delete** in `deleteSavedQuickMatch`. A provider failure is logged and does not hold the delete back.
- [ ] **Step 6: Run** both files plus `quick-match-tv.test.ts`. Expected: pass. Mutate once: make `ownFixture` return without its competition check; the 404 test must fail. Restore.
- [ ] **Step 7: Commit** `feat(quick-match): guest streaming routes`.

### Task 3: The camera card

**Files:**
- Create: `apps/web/src/components/quick-match/stream-card.tsx`, `apps/web/src/lib/quick-match-stream-view.ts`
- Modify: `apps/web/src/components/quick-match/home.tsx` (a `stream` slot), `apps/web/src/app/q/[token]/page.tsx`, `apps/web/src/components/public-site/match-centre/seazn-video-island.tsx`, `apps/web/src/dictionaries/{en,es,fr,nl}/ui.json`
- Test: `apps/web/src/lib/__tests__/quick-match-stream-view.test.ts`, `apps/web/src/components/quick-match/__tests__/stream-card.test.tsx`

**Interfaces — Consumes:** `GuestStream` and the routes from Task 2; `SeaznQrImage`, `streamAppLink`, `useOpenInAppGate`, `PLAY_STORE_URL`, `SeaznVideoIsland`.

**Produces:**
- `streamCardView(a: { stream: GuestStream; upNext: string | null; setupOpen: boolean }): { step: "hidden" | "idle" | "setup" | "ready" | "live" | "replay" | "used"; fixtureId: string | null; first: boolean }`. `first` is true for `live` only, and puts the card above the match.
- `SeaznVideoEndpoint` gains the template type `` `/q/${string}` ``: `seaznVideoUrl` then answers `<endpoint>/<fixtureId>/video`. It stays a string, so the island's effect does not restart on every render.

- [ ] **Step 1: Write the failing view tests**, one per step, plus: an active stream wins over a changed `upNext`; `available: false` with no video is `hidden`, with a video is `replay`; `left: 0` is `used` and still carries `videoFixtureId`; no `upNext` and no video is `hidden`.
- [ ] **Step 2: Write the failing card tests:** the idle markup has "Live Stream" and "Beta"; the set-up markup has the QR, "Scan with the Seazn Sports Mobile app" and the filming notice; the used markup links to `/start` and shows the Community credit number read by the page, passed as a prop.
- [ ] **Step 3: Run** both files. Expected: fail to collect.
- [ ] **Step 4: Implement the view, then the card.** Follow option B. Poll `GET stream` at the organiser panel's interval, only while set-up is open or a stream is active, and not in a hidden tab. Load the player and QR code only when their step shows. "Filming with this phone? Open the app" shows only when `useOpenInAppGate` passes. Focus moves to the step's heading on a step change.
- [ ] **Step 5: Add the copy:**

| Where | English |
|---|---|
| idle | "Stream it live" / "{n} free streams left" / "Up to 1 hour each. Anyone with this link can watch." |
| preview | "See your match like this" / "Film with an Android phone. The live score is added for you." |
| set-up | "Set up the camera" / "Step 1 of 2" / "Scan with the Seazn Sports Mobile app" / "Use the Android phone that will film. In the app, tap Live Stream." / "Filming with this phone? Open the app" |
| notice | "Anyone with this quick match link can watch. Make sure the people you film are happy with that." |
| ready | "Go live when you are ready" / "Step 2 of 2" / "Uses 1 of your 3 free streams. Stops after 1 hour." / "Go live" |
| live | "Live now" / "Stop stream" / "Report this video" |
| used | "You have used your 3 free streams" / "Create your club to keep streaming. Community is free and includes {n} Seazn credits every month." / "Create your club" |
| site full or low storage | "All free trial streams are in use. Try again in a few minutes." |
| another match live | "Another match in this quick match is streaming. Stop it first." |
| phone silent | "Your phone stopped answering. Open the app on it again." |
| anything else | "The stream did not start. Try again." |

  Numbers 3 and 1 hour come from the constants, never typed. "Report this video" is a mail link to the site's support address naming the quick match's id, never its token.
- [ ] **Step 6: Mount it.** The page passes the first `GuestStream` read on the server, so a viewer sees a live stream without waiting. If that read fails, the page still renders, without the card.
- [ ] **Step 7: Run** both files, `home` and `share` component tests, the island's tests and the dictionary parity test. Expected: pass.
- [ ] **Step 8: Commit** `feat(quick-match): camera card`.

### Task 4: Staff can take a stream down

**Files:**
- Modify: `apps/web/src/server/usecases/quick-match-admin.ts`, `apps/web/src/app/admin/quick-matches/page.tsx`
- Create: `apps/web/src/app/api/admin/quick-matches/[id]/route.ts` (DELETE)
- Test: extend `apps/web/src/server/usecases/__tests__/quick-match-admin.test.ts`

**Interfaces — Consumes:** `stopQuickMatchStreams` (Task 2), `hardDeleteQuickMatchCompetition`. **Produces:** `adminDeleteQuickMatch(quickMatchId: string, deps: SessionDeps): Promise<void>`; the list row gains `streams: number` and `live: boolean`.

- [ ] **Step 1: Write the failing test:** staff deletes a live quick match; the session is stopping, the quick match is gone and its token resolves to null. A non-staff caller is refused and the row stays.
- [ ] **Step 2: Run it.** Expected: fail, function missing.
- [ ] **Step 3: Implement** the usecase (its own `requireStaff`), the route, the existing staff audit record, a Streams column and a confirmed "Delete quick match" button.
- [ ] **Step 4: Run** the admin usecase and page tests. Expected: pass.
- [ ] **Step 5: Commit** `feat(admin): delete a streamed quick match`.

### Task 5: Walkthrough, docs and release checks

**Files:**
- Create: `apps/web/e2e/walkthrough/quick-match-stream.spec.ts`
- Modify: `apps/web/e2e/mobile/quick-match.spec.ts`, the workflow job that sets `SEAZN_HOSTED_LIVE` in `.github/workflows/e2e.yml`, the help and marketing pages named by `.claude/skills/docs-follow-product/SKILL.md`

- [ ] **Step 1: Write the walkthrough**, on the fake relay and `pairPhoneOnFixture`, as `seazn-hosted.spec.ts` does: a guest makes a quick match, taps Live Stream, a fake phone pairs, Go live, a second browser with no cookie sees the player, a point is scored, Stop, the replay part appears, and after the third stream "Create your club" opens `/start`. Read the 3 sessions back: each 60 minutes, 0 credits.
- [ ] **Step 2: Add the card to the mobile spec:** no sideways scroll in the idle and set-up steps.
- [ ] **Step 3: Run** both specs against the environment the main session provides (`BASE` on localhost, `SEAZN_HOSTED_LIVE` on). Expected: pass.
- [ ] **Step 4: Take screenshots** of all steps at 320, 768 and 1280 and put them beside the mockup on the local sign-off server for the owner.
- [ ] **Step 5: Update help and the streaming page**, using the skill. Say Android only, 3 streams, 1 hour, and that the video goes when the quick match goes.
- [ ] **Step 6: Commit** `test(quick-match): streaming walkthrough and docs`.
- [ ] **Step 7: Whole-branch review**, fix, one full CI e2e run, then the PR.

### Task 7: The video link (owner, 2026-12-28)

`/watch/<code>`, design §12: `db/migration/deltas/V611__quick_match_watch_code.sql`; `apps/web/src/app/watch/[code]/`; `apps/web/src/server/usecases/quick-match-watch.ts`; `apps/web/src/lib/quick-match-watch.ts`; "Share video" on the camera card; the staff search by link. **Merge order:** Flyway takes no version below the highest applied one (`outOfOrder` is off), so V610 and V611 must land after the ladder branch's V608 and V609, or be renumbered again.

**Before production, with the owner:** one real Android phone on staging, live picture and score overlay, replay playing on `/q/` (the replay host checks the page's referrer), and the hour's cut-off. Confirm `SEAZN_HOSTED_COST` is on, because the replay cleanup runs only with it. Terms and Privacy checked for anonymous video; any wording is the owner's to approve.
