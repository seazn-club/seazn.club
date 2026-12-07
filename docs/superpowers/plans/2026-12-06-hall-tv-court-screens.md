# Hall TV court screens (shared base + court board + court wall) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship `/tv/{code}` screens: a per-court live board and a competition court wall, with a switchable match-scoped scoring QR, and a default court screen for quick match.

**Architecture:** Mirror the per-sport overlay: sport-free stage core, `designFor(sportKey)` lookup of draw-only designs, palette from `sport-theme.ts`, a public server read model that resolves code -> court -> current fixture, live via fixture push (`realtime` orgs) or 10 s poll (others). Slideshow is NOT in this plan.

**Tech Stack:** Next.js (read `node_modules/next/dist/docs/` first, this is not the Next you know), Postgres/Flyway, Supabase realtime, vitest, Playwright (CI only).

**Spec:** `docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md` (approved 2026-12-06; sections 5, 6b, 6c bind).

## Global Constraints

- Work in a NEW worktree off **origin/main**. The main checkout was 114 commits behind when this plan was written; every path/line below was pinned on the stale tree. Re-pin each before use (a brief is a hypothesis).
- Next free migration: V578 on 2026-12-06 (V577 is held by the plan-limits worktree). Re-check `origin/main` before numbering.
- `components/tv/designs/**` is draw-only: no `@/server`, `server-only`, db/supabase, `next/headers|cache`, no core/live imports. Enforced by an import-boundary test AND an ESLint `no-restricted-imports` block, as the overlay does.
- Colour authority is `sport-theme.ts` (`resolveSportPalette(skinKey)`); no new hexes. Team colour from entrant only if it passes contrast, else two fixed side tones from the palette. Org brand colour only in watermark/sponsor lockup.
- Code `seazn.club/tv/{code}`: 8 chars base32, revocable, regenerable, no login; the code is a lookup key.
- Scoring QR: off by default for organiser courts, ON by default for quick match; minted for the current match only; shown ONLY on `/tv/{code}`, never on stream scenes or the public kiosk; link marked private when on; no rotation. Every QR via `renderSeaznQr` (logo).
- QR text is the plain web URL (`/score/{token}` for scoring), NOT `/app/*`. The Android app's intent filter owns `/app/*` (`app/app/{score,day,stream}/route.ts`, `lib/open-in-app.ts`); a phone camera scan opens the browser, and the existing "Open in app" button (Android, `NEXT_PUBLIC_OPEN_IN_APP=1`) is the hand-off. Do not add routes under `app/app/`.
- NO follow QR (owner ruling 2026-12-06): the only QR on any TV screen is the scoring QR, only when its switch is on. The bottom strip is the sponsor lockup only. No other-court chips on the board.
- Court wall shows at most 9 courts per screen (3x3). More courts split into pages of 9 that rotate every 15 s. No court is hidden.
- No timed polling for `realtime` orgs; non-`realtime` orgs poll every 10 s.
- Names pass `maskDisplayName`/`resolveNameDisplay`; never render unmasked.
- Every user string in all 4 dictionaries (`npm run i18n:gen-keys`, `i18n:check`). `/admin` gallery: 1280 only, light tests.
- UI verified at 1280 / 768 / 320 for the organiser panel; the TV surface verified at 1920x1080 and 1280x720, no scroll.
- Scoped tests only; never full suite; e2e via orchestrator CI dispatch. Judge vitest only via `--reporter=json`. Every guard added gets mutated once.
- Docs follow product: help page + PR line (see `docs-follow-product` skill) before the PR.

## Review Focus

1. Court with two live fixtures (bad data) -> shows earliest-started only; no chip, no second match; test pins which.
2. Court link after the competition/fixture is deleted or archived -> neutral "screen not available", not a 500.
3. Revoked/regenerated code still open on a TV -> screen flips to "link replaced", old scoring QR dies.
4. Match ends while the scoring QR is on -> QR disappears and the next match's QR is NOT minted unless toggle still on.
5. Unknown sport / sport with no design -> generic design renders; never blank.

---

## File structure

- `db/migration/deltas/V578__tv_links.sql` - table `tv_links`.
- `apps/web/src/server/tv/links.ts` - create/revoke/regenerate/resolve code.
- `apps/web/src/server/tv/court-view.ts` - public read model -> `CourtView`.
- `apps/web/src/server/tv/scoring-qr.ts` - match-scoped scoring link mint/expiry.
- `apps/web/src/components/tv/designs/{types.ts,index.ts,generic/*,badminton/*}` - draw-only.
- `apps/web/src/components/tv/core/{tv-stage.tsx,build-tv-frame.ts,use-court-live.ts}` - core + live.
- `apps/web/src/app/tv/[code]/page.tsx` (+ layout) - route.
- `apps/web/src/components/tv/organiser/show-on-tv-panel.tsx` - links UI.
- `apps/web/src/server/usecases/quick-match-tv.ts` - quick match implicit court.
- `apps/web/src/app/admin/tv-gallery/*` - gallery.

---

### Task 1: `tv_links` table and link service

**Files:** Create `db/migration/deltas/V578__tv_links.sql`, `apps/web/src/server/tv/links.ts`; Test `apps/web/src/server/tv/__tests__/links.test.ts`.

**Interfaces:**
- Produces: `type TvLinkKind = "court" | "wall"`; `type TvLink = { id: string; code: string; kind: TvLinkKind; orgId: string; competitionId: string | null; courtId: string | null; quickMatchId: string | null; scoringQr: boolean; revokedAt: Date | null }`.
- `createTvLink(auth: AuthCtx, input: { kind: TvLinkKind; competitionId: string; courtId?: string; scoringQr?: boolean }): Promise<TvLink>`; `createQuickMatchTvLink(qm: QuickMatchCtx): Promise<TvLink>` (scoringQr true); `setScoringQr(auth, linkId, on: boolean)`; `regenerateTvLink(auth, linkId): Promise<TvLink>` (revokes old, new code); `revokeTvLink(auth, linkId)`; `resolveTvCode(code: string): Promise<TvLink | null>` (null if unknown or revoked, no distinction on the wire).

- [ ] **Step 1:** Write migration: `tv_links` (id uuid pk, code text unique check `~ '^[A-Z2-7]{8}$'`, kind, org_id, competition_id null, court_id null, quick_match_id null unique-when-set with `on delete cascade` to `quick_matches`, scoring_qr bool default false, revoked_at, created_at); RLS enable+force with tenant policy modelled on `quick_matches_tenant` in V506; read-by-code goes through a security-definer function `tv_link_by_code(text)`. Court links need `(competition_id, court_id)`; wall needs competition_id; exactly one of competition/quick_match set (check constraint).
- [ ] **Step 2:** Write failing tests: 8-char base32 code shape over 200 generated codes (assert count 200); `resolveTvCode` returns null after `revokeTvLink`; after `regenerateTvLink` old code null and new code resolves; `createTvLink` refuses a non-manager (use the competition-manage permission check the device-link usecases use); quick-match link row is deleted when the quick match is deleted.
- [ ] **Step 3:** Run `cd apps/web && npx vitest run src/server/tv/__tests__/links.test.ts --reporter=json --outputFile=/tmp/l.json`; expect FAIL (module missing).
- [ ] **Step 4:** Implement `links.ts` with the signatures above; code via crypto random bytes -> base32, retry on unique violation (max 5, then throw).
- [ ] **Step 5:** Re-run; expect all pass; mutate: remove the `revoked_at is null` predicate in `resolveTvCode`, confirm the revoke test reds, restore.
- [ ] **Step 6:** Commit `feat(tv): tv_links table and link service`.

### Task 2: Public court read model

**Files:** Create `apps/web/src/server/tv/court-view.ts`; Test `.../__tests__/court-view.test.ts`.

**Interfaces:**
- Consumes: `resolveTvCode` (T1); `maskDisplayName`/`resolveNameDisplay` (`lib/name-display.ts`); `scoreLevels`/`courtSubLines` (`lib/score/levels.ts`); `hasFeature(orgId, "realtime", competitionId)` (`lib/entitlements.ts`).
- Produces: `type CourtView = { state: "live" | "upnext" | "standings" | "unavailable"; sportKey: string; courtName: string; match: CourtMatch | null; realtime: boolean; palette: { sportKey: string }; scoringQr: { enabled: boolean; fixtureId: string | null }}` and `getCourtView(code: string, now?: Date): Promise<CourtView>`; `getWallView(code): Promise<WallView>` where `WallView = { courts: CourtView[]; competitionName: string; realtime: boolean }`. `CourtMatch = { fixtureId; sides: [Side, Side]; serving: 0 | 1 | null; levels: ScoreLevels | null; status; elapsed: ... }`, `Side = { name: string; colour: string | null }` (name already masked).

- [ ] **Step 1:** Re-pin: find or add the public reader for court -> fixtures by `court_id` (pinned: none exists; `HubMatch` has only `courtName`). Add it in `server/tv/`, not in the hub schema.
- [ ] **Step 2:** Failing tests: (a) one live fixture -> `state "live"`, names masked per division setting; (b) two live -> only the earliest `started_at` match is returned; the view has no other-court field (Review Focus 1); (c) none live -> `"upnext"` with next by `scheduled_at`, and NO countdown field exists on the type; (d) all finished -> `"standings"`; (e) revoked/unknown code or deleted competition -> `"unavailable"` (Review Focus 2); (f) `serving` is null for a sport whose read model has no server (badminton) and set for one that has it; (g) `colour` null when entrant colour fails contrast.
- [ ] **Step 3:** Run, expect FAIL. **Step 4:** Implement `getCourtView`/`getWallView`; contrast check pure fn `passesContrast(colour, boardColour)` (WCAG 4.5:1) with its own test. Wall: one `CourtView` per court of the competition that has any fixture; idle courts included with `state "upnext"` or `"standings"`.
- [ ] **Step 5:** Re-run; mutate the earliest-started ordering (reverse it), confirm (b) reds; restore.
- [ ] **Step 6:** Verify quick-match fixtures (system org `seazn-quick-matches`) are readable here (spec section 6 open item); if not, add the narrow read path and a test. Commit.

### Task 3: Match-scoped scoring QR

**Files:** Create `apps/web/src/server/tv/scoring-qr.ts`; Modify `apps/web/src/server/usecases/device-links.ts` (add a mint path with expiry; today `mintInTx` always inserts `expires_at` null); Test `.../__tests__/scoring-qr.test.ts`.

**Interfaces:**
- Consumes: `CourtView.match.fixtureId` (T2); `resolveDeviceLinkToken` (device-links.ts:518).
- Produces: `getScoringQrUrl(link: TvLink, fixtureId: string): Promise<string | null>` - returns the `/score/{token}` URL for the current fixture, minting one when none live; null when `link.scoringQr` is false or fixture finished.

- [ ] **Step 1:** Failing tests: off -> null and NO device link row created (count rows before/after); on -> URL resolves through `resolveDeviceLinkToken`; same fixture twice -> same link reused (one row); after fixture finishes -> token no longer resolves and next call returns null (Review Focus 4); revoking the tv link kills the minted score link.
- [ ] **Step 2:** Run, FAIL. **Step 3:** Implement: reuse `ensureDeviceLink`-style minting with a system/no-session issuer (see `ensureGuestDeviceLink`, device-links.ts:302, for the no-session shape); set `expires_at` to null but make `isLiveExpiry` also treat a finished fixture as expired, OR set expiry on fixture completion - pick one, record the choice in the commit body. Add a `source: "tv"` marker so revoke-on-link-revoke can find them.
- [ ] **Step 4:** Re-run; mutate "fixture finished -> expired" and confirm red; restore. **Step 5:** Commit.

### Task 4: Stage core, design registry, boundary tests

**Files:** Create `components/tv/designs/{types.ts,index.ts,generic/generic-board.tsx,generic/generic-wall-cell.tsx}`, `components/tv/core/{tv-stage.tsx,build-tv-frame.ts}`; Tests `components/tv/designs/__tests__/{import-boundary,design-lookup,design-contract}.test.ts(x)`.

**Interfaces:**
- Produces: `interface TvFrame { sportKey: string; state: CourtView["state"]; match: CourtMatch | null; reducedMotion: boolean; qr: { scoring: string | null } ; health: "live" | "stale" | "offline" }`; `interface TvDesign { Board: (p: { frame: TvFrame }) => JSX.Element; WallCell: (p: { frame: TvFrame }) => JSX.Element }`; `designFor(sportKey: string): TvDesign` (own-property lookup, falls to generic; mirror `components/overlay/designs/index.ts:32`); `buildTvFrame(view: CourtView, live: CourtLive, urls): TvFrame`.

- [ ] **Step 1:** Failing tests, copied in structure from the overlay's `import-boundary.test.ts` (REFUSED regex list, counted sweep, zero checked = fail), `design-lookup.test.ts` (every engine sport resolves to a design; `designFor("__proto__")` returns generic), `design-contract.test.tsx` (designs are hookless; a frame with `match: null` renders for every state without throwing).
- [ ] **Step 1b:** Add `scoring-qr-isolation.test.ts`: sweep every non-test file under `components/overlay/**` and the public kiosk route/slideshow components; none may import from `components/tv/**` or `server/tv/scoring-qr` (count files checked; zero = fail). Mutate by adding one such import, confirm red.
- [ ] **Step 2:** Run, FAIL. **Step 3:** Implement generic design: 16:9, `container-type: inline-size`, score numerals in each half, palette via `sportThemeStyle`; states live/upnext/standings/unavailable each rendered. Add the ESLint restricted-imports block for `components/tv/designs/**`.
- [ ] **Step 4:** Run tests + `npx eslint components/tv`; mutate: add a forbidden import into a design, confirm the boundary test reds; restore. **Step 5:** Commit.

### Task 5: Badminton court-as-stage design

**Files:** Create `components/tv/designs/badminton/{board.tsx,wall-cell.tsx,court.tsx,badminton.css}`; register in `designs/index.ts`; Test `.../__tests__/badminton-design.test.tsx`.

**Interfaces:** Consumes `TvDesign`/`TvFrame` (T4). Produces: `badmintonDesign: TvDesign`.

- [ ] **Step 1:** Failing tests: board renders both side scores inside the two court halves (query by testid `tv-half-0`/`tv-half-1`); set history pill shows completed set scores from `levels`; serving dot absent when `serving` null (badminton), present on the correct half when set; the scoring QR slot renders only when `qr.scoring` is non-null (positive pair: present when given; absent when null); no follow QR slot exists at all.
- [ ] **Step 2:** FAIL. **Step 3:** Implement per mock `hall-tv-court-as-stage.html` (court SVG symbol, plates, bottom strip (sponsor only)); numerals condensed black, names normal width; one signal colour = live/serving. Register in `DESIGN_BY_SPORT`.
- [ ] **Step 4:** Pass; mutate the scoring-slot null guard, confirm red. **Step 5:** Commit. (Other sports use the generic design in this plan; each later sport is its own table row + design.)

### Task 6: Live transport


**Files:** Create `components/tv/core/use-court-live.ts`; Test `.../__tests__/use-court-live.test.ts`.

**Interfaces:**
- Consumes: `mintPublicFixtureToken` route `/api/v1/public/fixtures/[id]/realtime-token` and `useFixtureStream` (`components/v2/scorepad/use-fixture-stream.ts:106`) or the overlay hook pattern in `use-overlay-live.ts:82`; division nudge `acquireDivisionRealtime` (`lib/division-realtime-auth.ts:249`) for the wall.
- Produces: `useCourtLive(init: CourtView, opts: { code: string; realtime: boolean }): { view: CourtView; health: "live" | "stale" | "offline" }`; `useWallLive(init: WallView, opts)` same shape.

- [ ] **Step 1:** Failing tests with injected deps (overlay hook takes `overrides: Partial<Deps>` - copy that seam): realtime true -> subscribes to the current fixture's channel and re-subscribes when `view.match.fixtureId` changes; on nudge, re-fetches `/api/tv/{code}/view`; realtime false -> a 10 s interval re-fetch and NO subscription; realtime true -> zero interval timers (anti-vacuity: assert timer count 0 AND that a nudge produced a fetch); transport failure -> `health "stale"`, then "offline" after the threshold the overlay uses.
- [ ] **Step 2:** FAIL. **Step 3:** Implement; add `GET /api/tv/[code]/view` returning `CourtView|WallView` JSON (public, no auth, `Cache-Control: no-store`). **Step 4:** Pass; mutate the realtime flag branch, confirm red. **Step 5:** Commit.

### Task 7: `/tv/{code}` route, board page, TV niceties

**Files:** Create `app/tv/[code]/{layout.tsx,page.tsx}`, `components/tv/core/tv-stage.tsx` (client), `components/tv/core/kiosk-controls.tsx` (fullscreen + wake lock); Modify `proxy.ts` (add `/tv/` and `/api/tv/` to the public no-login set; open question from scout: verify whether needed) and `lib/routes.ts` (`routes.tv(code)`); Test `app/tv/__tests__/tv-route.test.ts`, e2e `e2e/tv/court-board.spec.ts`.

**Interfaces:** Consumes `getCourtView`, `getWallView`, `designFor`, `useCourtLive`, `getScoringQrUrl`. Produces route `/tv/{code}` rendering Board for `kind court`, wall for `kind wall`; `unavailable` renders a neutral page with 404-class status (no org data).

- [ ] **Step 1:** Failing tests: unit - route resolves court code to Board props with scoring QR URL only when `scoringQr` true (negative AND positive); revoked code -> unavailable; markup has no scroll container at 16:9. E2E (written now, dispatched by orchestrator in CI): create court link, open `/tv/{code}` unauthenticated at 1920x1080, assert score numerals visible; score a point via API, assert numeral updates without reload; regenerate -> old tab flips to "link replaced" (Review Focus 3).
- [ ] **Step 2:** FAIL. **Step 3:** Implement; chromeless layout like `app/(public)/live/(kiosk)/[orgSlug]/layout.tsx`; fullscreen button + `navigator.wakeLock` with graceful no-op; `robots: noindex`. **Step 4:** Pass; run the e2e spec locally ONLY through the orchestrator (do not run Playwright). **Step 5:** Commit.

### Task 8: Court wall

**Files:** Create `components/tv/core/wall-stage.tsx`; Modify `designs/generic/generic-wall-cell.tsx`, `badminton/wall-cell.tsx` as needed; Test `.../__tests__/wall.test.tsx`, e2e `e2e/tv/court-wall.spec.ts`.

**Interfaces:** Consumes `WallView`, `useWallLive`, `designFor(...).WallCell`. Produces `WallStage({ view: WallView })`.

- [ ] **Step 1:** Failing tests: N courts -> N cells in a grid with columns `ceil(sqrt(N))`, N from 1 to 9 enumerated (anti-vacuity: assert 9 cases ran); N of 10..27 -> `ceil(N/9)` pages of at most 9 cells, the page index advances every 15 s and wraps (fake timers; assert every court appears on exactly one page); idle court cell is dashed variant and shows next fixture; each cell uses its own sport's design; wall shows NO scoring QR slot at all.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** Pass; mutate grid column formula, confirm red. **Step 5:** Commit.
- [ ] **Carried from the Task 7 review (controller rulings):** (a) own `app/tv/[code]/page.tsx`: mount `WallStage` for wall codes, flipping the existing "wall code is a 404" test in `tv-route.test` deliberately (positive: wall code renders; negative: unknown/revoked still neutral), and stop `readTvAnswer` running the wall read then discarding it; (b) own the sponsor producer end to end: a sponsor field on `CourtView`/`WallView`, the `/api/tv/[code]/view` field, and the `TvScreen`/`WallStage` prop feeding `buildTvFrame` `extras.sponsor` (negative: no sponsor => lockup slot empty; positive pair), masking and org-brand slot per spec 5.2; (c) wall never carries a scoring QR (already in Step 1); (d) re-use `useIdleReveal` pattern lessons: any hook with a default-parameter seam keeps it in `useState(() => given)` (the minifier inlines defaults as fresh functions per render).

### Task 9: Organiser "Show on a TV" panel

**Files:** Create `components/tv/organiser/show-on-tv-panel.tsx`, `app/api/v1/competitions/[id]/tv-links/route.ts` (+ `[linkId]/route.ts` for PATCH scoringQr / DELETE / POST regenerate); Modify `app/o/[orgSlug]/c/[compSlug]/page.tsx` (header action `action.slideshow` ~:216 and tools-menu item ~:514, today a bare new-tab link to `routes.slideshowCompetition`): add one **Screens** entry in the tools menu AND the header that opens the Screens panel (the mock puts it at `?tab=screens`; re-pin whether the competition page has tabs, else a sheet). The old Slideshow entries stay until the slideshow's own plan replaces them; the division page's Slideshow action is untouched; dictionaries x4; Test `.../__tests__/show-on-tv-panel.test.tsx`, API route tests, e2e `e2e/tv/organiser-panel.spec.ts` (all 7 widths for the panel).

**Interfaces:** Consumes T1 service. Produces UI: a Screens panel with per-court rows (Copy link, Show QR, Open, scoring-QR switch, Regenerate, Revoke) plus one "Court wall" row (no switch); copy for the switch, verbatim: label "Score from a phone by scanning the QR", help "The TV shows a QR code. Anyone who can see the screen can scan it and score this match. Untick to show the score only.", badge "Private: anyone with this screen can score" (all 4 dictionaries; the quick-match sheet reuses the same keys); a link with scoring QR on shows a "Private - anyone with this screen can score" badge.

- [ ] **Step 1:** Failing tests: switch off by default; turning on shows the private badge; regenerate shows the new URL and the old one is gone; non-manager gets 403 from each route (one test per route).
- [ ] **Step 2:** FAIL. **Step 3:** Implement; strings via dictionaries, run `npm run i18n:gen-keys` and `npm run i18n:check`. **Step 4:** Pass; screenshot at 1280/768/320, no horizontal scroll. **Step 5:** Commit.

### Task 10: Quick match default court screen

**Files:** Create `server/usecases/quick-match-tv.ts`; Modify `components/quick-match/share.tsx` (add "Show on a TV" next to Share), `server/usecases/quick-match-sweep.ts` (no-op if FK cascade covers it; test proves it); dictionaries x4; Test `.../__tests__/quick-match-tv.test.ts`, e2e `e2e/quick-match/tv.spec.ts`.

**Interfaces:** Consumes `createQuickMatchTvLink`, `getCourtView`. Produces `ensureQuickMatchTv(qm: QuickMatchCtx): Promise<TvLink>` (idempotent: second call returns the same link).

- [ ] **Step 1:** Failing tests: no link exists until the button is used (row count 0 after quick match creation); first tap creates with `scoringQr` true; second tap returns the same code; view resolves live match, else next unplayed (`"upnext"`, no countdown), else `"standings"`; after the sweep deletes an expired quick match the code resolves to null; guest-typed name with a long/odd string passes masking without breaking layout (assert truncation to the configured max).
- [ ] **Step 2:** FAIL. **Step 3:** Implement; checkbox "Let phones score from this screen" visible and checked by default in the Show-on-TV sheet, toggling calls `setScoringQr`. **Step 4:** Pass; mutate default-on to off, confirm red. **Step 5:** Commit.

### Task 11: Admin gallery, help, wrap-up

**Files:** Create `app/admin/tv-gallery/{page.tsx,tv-gallery.tsx}`, `content/help/**` page "Put a court on a TV"; Test `.../__tests__/tv-gallery.test.ts` (light); Modify PR notes.

- [ ] **Step 1:** Failing test: gallery renders every engine sport x every state through `designFor` and reports the count; zero = fail.
- [ ] **Step 2:** FAIL. **Step 3:** Implement (1280 only, no mobile polish). Help page English only. **Step 4:** Pass. **Step 5:** Load `docs-follow-product` skill, add the "Found, not fixed" line (`lib/realtime.ts:193` dual publish) to the PR body. Commit.

---

### Task 12 (adjacent, owner ask 2026-12-06): "Score in app" button on the phone scoring pad

Why: a TV scoring-QR scan, or any shared `/score/{token}` link, lands in the browser pad with no hand-off to the Android app. Independent of T1-T11; may ship as its own PR first.

**Files:** Modify `apps/web/src/app/score/[token]/page.tsx` (render the row above the pad; re-pin the exact slot against the screenshot: below the scoreboard header, above "Void my last entry"); Create `components/v2/score-page-open-in-app.tsx` only if the page is a server component and needs a client wrapper; dictionaries x4 (reuse the existing "Open in app" key if its wording fits; else add one); Test `app/score/[token]/__tests__/page.open-in-app.test.tsx`, e2e addition in `e2e/mobile/`.

**Interfaces:** Consumes `OpenInAppRow` (`components/v2/open-in-app.tsx`) and `scoreAppLink(origin, secret)` (`lib/open-in-app.ts`). The page already holds the token; build `href = scoreAppLink(origin, token)` client-side (origin is null on the server).

- [ ] **Step 1:** Failing tests: row absent when `NEXT_PUBLIC_OPEN_IN_APP` is not "1"; absent on a non-Android UA; absent at `md` and up; present on Android phone width with an `<a href>` equal to `/app/score#<token>`; anchor sits inside the `ph-no-capture` element with `rel="noreferrer"` and no `target`; the token never appears in any analytics-captured attribute. Positive pair: every negative case above has a case that shows it.
- [ ] **Step 2:** FAIL. **Step 3:** Implement with `OpenInAppRow`; do NOT add any route under `app/app/`. **Step 4:** Pass; mutate the Android gate, confirm red. Screenshot at 320/390 (button visible without pushing the scoreboard off the first screen) and 1280 (absent). **Step 5:** Commit.

**Follow-up note (mobile repo, NOT in this plan):** let the Android app also claim `https://seazn.club/score/*` (intent filter + Play release; `assetlinks.json` is already served by `app/.well-known/assetlinks.json`). Then a scan of the TV scoring QR, or any `/score/{token}` link, opens the app directly when installed and the browser pad otherwise, with no button tap. The web side needs no change: the TV QR already encodes `/score/{token}`. The app must treat the path token as a credential (no logging, no analytics), as `/app/score#` does. iOS has no app; some in-app browsers (e.g. WhatsApp) skip app links.

---

## Carry-forward requirements (from Task 1-3 reviews; binding on the named tasks)

- **T2 follow-up (done in Task 3 fix round):** organiser court "up next" and the scoring QR only cover matches scheduled on the competition's current local day; quick match exempt.
- **T6:** the live refresh endpoint `/api/tv/[code]/view` must also return a fresh scoring-QR PATH (via `getScoringQrUrl`) for the current fixture, else the QR goes stale after the first match. That endpoint is a minting door polled every 10 s: `Cache-Control: no-store`, rate-limited. The view cannot tell "link replaced" from "unknown": word the flip from "was showing, now unavailable".
- **T6 (view extension, controller's recommendation applied 2026-12-07):** extend `CourtView` with the next match's scheduled time (`nextAt`) and a compact standings table for the standings state (read from the same data the public competition page uses, same publish gate and masking), and have `TvFrame`/the designs draw them (up-next shows its time; standings state draws the table from the mock). Also (binding) the badminton pill must DRAW `closed` once it exists and the Task 5 PREMISE test (badminton-design.test.tsx ~:178, reads the lib's `scoreLevels` keys) must be replaced by a test on the court view's own output; add an additive `levels.closed` (completed-game scores, e.g. 21-17) to the match view: `levels` has only {won, mid, live}, so the badminton set-history pill can show games won but not 'Game 1 21-17' until then (false premise found in Task 5). Frame also carries the scoring URL together with its fixture id so a stale URL cannot pair with a fresh view.
- **T7 (from 6a):** add `VERDICTS "tv/[code]": true` in `lib/__tests__/_route-scan.ts` when the page is created; pass `init.serverTime` to the live hooks; hall wifi: reads have an 8 s deadline already.
- **T7:** `getScoringQrUrl` returns a PATH; put the public origin in front. Per-IP rate limit on `/tv/{code}` (a 40-bit code unlocks a scoring credential when the QR is on); `Cache-Control: no-store`; keep the token out of DOM text and out of analytics capture (`ph-no-capture`); each poll costs ~8-10 queries plus a second `getCourtView`: cache briefly. Copy owed (owner's call): why a court looks idle until its schedule is published. Owns the 20 `TV_LABEL_KEYS` dictionary entries (4 locales + gen-keys; may reuse `matchCentre.level.advantage`), passes `reducedMotion` (media query) into the frame, mounts Archivo (wdth axis) as `--font-tv`, and gives the route `<main>` and `lang` landmarks.
- **T9:** `competition-desk.ts:615-627` `fixturesWithLink` counts a screen's live link as "has a scorer"; a screen's QR must NOT count (so the in-play "No scorer" alert still shows). The POST/PATCH routes read `link.scoringQr` back (idempotent create ignores the input flag).
- **T10:** check `link.quickMatchId === qm.id` before a guest regenerates.
- **T11:** help page + PR body document: a decided match ends the screen's scoring link (no undo after the decision); reopening a finished match before the screen mints a new link revives its old link; archiving does not kill the link by itself.

## Self-review

- Spec coverage: 5.1 order (T1-T8; slideshow excluded per 6c.3); 5.2 look (T4/T5); 5.3 links (T1, T7); 5.4 QRs (T3, T5, T7, T9); 5.5 quick match (T10); 5.6 data/live (T2, T6); 6b live mechanism (T6), court resolution (T2), permissions (T1, T9); 6c rulings (T6 poll 10 s, T3 server mints, slideshow out); section 8 tests: negative "no scoring QR on stream/kiosk" is covered by T8 (wall has none) and T7 negative; **gap: assert the existing overlay scenes and public kiosk renderers never import the QR component - add as an import-sweep test in T4**.
- Types: `CourtView`, `TvFrame`, `TvLink`, `designFor` named identically across tasks.
- Proportion: bodies left to implementers except the pinned decisions.
