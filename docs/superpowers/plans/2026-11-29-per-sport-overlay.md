# Per-sport stream overlay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the bar/bug template choice with a sport-free overlay core and one design module per sport (cricket's
Broadcast strip first, every other sport on today's bug), with realtime data, match screens and tier-driven sponsors on
every host.

**Architecture:** the core — `useStageElement(props, source)`, a HOOK that each host's entry calls with the source it
built (T1 as built, `c0641de714`; there is no `OverlayCore` component) — is sport-free and owns live data (Stage A's
`useOverlayLive`, widened to every host), the
presentation delay, the derived match phase, the break sequencer and sponsor plan, and the canvas. It hands a fully
decided `OverlayFrame` to `designFor(sportKey).Component`, which only draws, and reads the design's declared boxes for
the decisions that gate timing. Two adapters at the seam from day one: `legacy-bug` (ten sports) and `cricket`. The
template choice is retired end to end (URL params, DB columns, OpenAPI); the picker becomes an Overlay preview card on
the OBS overlay tab and the club Streaming page only (R26), and Score timing goes with its stored overrides (R27).

**Tech Stack:** Next.js (this repo's version: read `apps/web/node_modules/next/dist/docs/` before writing code), React,
TypeScript 7, vitest (`environment: "node"`), Playwright, Postgres migrations in `db/migration/deltas/`,
`@seazn/engine` (`@seazn-club/seazn-engine` 10.0.4).

**Spec:** `docs/superpowers/specs/2026-11-29-per-sport-overlay-design.md` (R1–R32, R40 and R50; R33–R39 and R49 rule
the groups plan `2026-11-30-per-sport-overlay-groups-1-2.md` and no file of this one; §6.3a, §8a C1–C5, §9, §10). Read it
in full before any task. Reviews of this plan, beside it: `.review.md` (cited as C1–C2, I1–I21, M1–M20), `.review-2.md`
(N1–N11, m1–m13), `.review-3.md` (P1–P4; its minors are cited as r3-m1–r3-m8, because the m numbers repeat) and
`.review-4.md` (I-1–I-4; its minors cited as r4-m1–r4-m9), `.review-5.md` (I5-1–I5-7, m5-1–m5-14), `.review-6.md`
(I6-1, I6-2, m6-1–m6-10), `.review-7.md` (round 9's review; cited as r7-I1–r7-I6 and r7-m1–r7-m12, because both
number sets repeat), `.review-8.md` (round 10's review; cited as r8-I1–r8-I4 and r8-m1–r8-m11) and `.review-9.md`
(round 11's review; cited as r9-I1, r9-I2 and r9-m1–r9-m8).

**Prerequisites:** Stage A merged to `main` — **met: PR #1328, squash-merged as `cb03490fcc` (2026-11-30).** **Stage A
Task 4b (N5, I-4)** — the token re-mint before expiry and on rejoin, and the replacement of a server-closed channel,
inside the transport, with its fake-clock tests (`cc0ed7018e` re-mint, `f99e984461` closed channel replaced, on the
branch) — came to `main` in that merge, so it holds no step; T2 Step 0 still confirms it on `origin/main` by grep at
dispatch. This plan never implements a re-mint.
Every task starts from that `main` in one feature worktree `feat/per-sport-overlay` (one branch, one PR).
Every `file:line` was pinned at Stage A `ff5914437e` (review re-checked at `4d4f73c248`); round 4's own pins were opened at
Stage A `b6a8242cc7`; round 5's at Stage A HEAD `f99e984461` (the transport and its tests moved with 4b; `lib/`, the
dictionaries, `overlay-bug.tsx` and `overlay-slate.tsx` are unchanged between the two); round 6's at Stage A HEAD
`267a01d95a` (three commits after `f99e984461`: 4b's token keeper and channel state split out of the transport into
`live/overlay-token-keeper.ts` and `live/overlay-channel-state.ts`, `capture-phone.ts` and `lib/stream-chain.ts`
moved; no e2e file, dictionary or `lib/realtime.ts` changed, so the e2e pins stay at `f99e984461`); round 7's at Stage A
HEAD `4bdcec9f9f` (three commits after `267a01d95a`: `f5c649d65b`, `547ae7a288` — the transport's leave handling and
the keeper, so its pins moved by three lines, and `capture-phone.ts` — and `4bdcec9f9f`, the replay join; still no e2e
file, dictionary, `lib/realtime.ts` or sponsor file changed); round 8's at Stage A HEAD `9e88bcd173` (two commits
after `4bdcec9f9f`, `0d14c5f991` and `9e88bcd173`, the replay join's fix rounds: `server/relay/config.ts` gains lines
after `:515` only, and a migration `V564__seazn_replay_join.sql` lands; no line this plan pins moved, each re-read);
round 9's at Stage A HEAD `2a82af37e2` (Stage A PR #1328, open; nine commits after `9e88bcd173`. `567b69b752` makes the
phone's read WRITE `sponsor_assignments` and deletes `mint-only` and `sponsorWritesOf`; `3be65a1f5e` and `6c0891974b`
make the capture RECORD contract refuse `overlayUrl` and an unmasked `key=`; `2a82af37e2` rewords two comments in
`overlay-token-keeper.ts` (`:10,85`; `:59`, which T2 cites, did not move) and the phone note's copy. Moved and re-pinned
here: `overlay-access.ts` (−1 from `:17`, −5 in all from `:86`), the overlay page (−3 from `:139`), `load.ts` (−1 from `:311`),
`stream-codes.ts` (−1 from `:619`), `capture-phone.ts` (+2 from `:298`), `api-v1/schemas/index.ts` (+1 from `:58`),
`load-sponsor-plan.test.ts` (+21 by `:152`); no e2e file, migration or engine pin moved; every R40 pin is new at
`2a82af37e2`); round 10's at Stage A `e20916c777` (one commit after `2a82af37e2`, `openapi/v1.json` only, so no pin
moved; every R40 pin re-read by review-7 and again here, the new round-10 pins opened at it) — and, because Stage A moved
again before this round closed, at `3edf6254a8` for the one file it moves (four test and smoke commits after
`e20916c777`: `scripts/smoke/suites/seaznHosted.ts` +2 from `:62` and its Seazn start now passthrough, re-pinned in T1
and T7b; the other three are test files no task here cites) — and, for the engine, at `seazn.club.engine` tag `v10.0.4`
(the app's `@seazn-club/seazn-engine@^10.0.4`); round 11's at **`origin/main` `cb03490fcc`** — Stage A squash-merged
(#1328). Its tree is byte-identical to Stage A's last head `ab5f3a9412` (`git diff --quiet ab5f3a9412 cb03490fcc`, run
2026-11-30 after `git fetch origin`), which is one commit past `3edf6254a8` touching only
`stream-composed-inputs.test.ts` (an insert at `:1044` and `:1046` → `:1047-1053`; the plan's `:123-124,237` did not
move). So every round-10 pin (at `e20916c777` and `3edf6254a8`) reads the same on `main`; the SHAs above name where each
earlier pin was opened, and the round-11 pins were opened at `cb03490fcc`.
Every task's Step 0 still runs `git fetch origin` and re-pins from `origin/main` as it stands then — never the local
`main` (m6-10).
**Re-pin each one by opening the file** before editing.

## Global Constraints

- One design per sport, id `"default"`; no design picker (spec §6.8, R3). The one place a design is named is the
  Overlay preview card's line "Design follows the sport ({sport})" (R26, T7); nowhere else.
- Overlay URL path stays `/overlay/fixtures/[id]`; `?template=` / `?style=` are not read and get no alias (§6.2).
- No timed reads on any host. Allowed: keepalives, silence timeouts, one read on join/rejoin/recovery, the 1 s health
  clock, the 1 s delay drain, token re-mints (Stage A 4b), the e2e bridge's `heard` keepalive event (§6.7, owner
  2026-11-28; P1).
- **The title protocol is Stage A's, unchanged on every host (root's condition (a), Stage A controller, 2026-11-30).**
  The strings `seazn-overlay:ready`, `seazn-overlay:alive:<n>`, `seazn-overlay:stale`, `seazn-overlay:fresh` AND their
  timing, `STALE_AFTER_MS` 20 s and `ALIVE_EVERY_MS` 10 s (`components/overlay/live/overlay-health.ts:28,29`, the strings
  `:31-36`), stay as Stage A ships them on phone, browser and compositor hosts. `overlay-health.ts` stays the ONLY module
  that decides a title (the hook only writes what `nextHealth` returns, `use-overlay-live.ts:33,74-77`); the phone's
  Kotlin TitleSignal parser pins these exact strings (it is in the phone app, not this repo: `git grep -a -i TitleSignal`
  at `9e88bcd173` finds nothing). No task edits `overlay-health.ts`, exports from it, or adds a title anywhere else; any
  change to the strings or the timing needs a message to root FIRST. **The one exception is T4b (R61, owner
  2026-11-30):** it adds exactly the two card words and the title queue that root's `capture-overlay-title.v1` states.
  Stage A's four words, `STALE_AFTER_MS` and `ALIVE_EVERY_MS` stay unchanged, and `overlay-health.ts` stays the only
  title writer. T2's guard test pins it (T2 Step 1). Never log or
  print the URL key or `st`.
- Never call `realtime.onHeartbeat` outside `components/overlay/live/overlay-live-transport.ts` (§3).
- No links, pop-ups, audio, video, autoplay or navigation in any design (§3; M10).
- Canvas 1920×1080 (`app/globals.css:1698`); mock px ×1.5. Strip 144 px, raised plate 31.5 px, text inset 48 px
  sides / 36 px bottom (§3, §6.3).
- Designs draw only: no fetch, no timer, no log, no queue (anti-goal §2).
- Animation: CSS keyframes, transforms + opacity; `prefers-reduced-motion` freezes to the hold state, never removes
  content; no animation cut for heat.
- At most one break item on air; over card and sponsor never visible together (R11, §6.4).
- Holds: cricket over card ONE beat of `OVER_CARD_HOLD_MS = 5000`; the bug keeps `END_OF_OVER_HOLD_MS` 3 000 × two
  beats (`lib/overlay-end-of-over.ts:10,61-89`); sponsor holds minor 8 000 / major 15 000; `SPONSOR_STALE_MS` 20 000
  measured from slot open; `NORMAL_MINOR_EVERY` 3, `SPONSOR_COOLDOWN_MS` 90 000 unchanged (§6.5, C3; I4).
- Sponsor style from tier alone, every sport: title→banner (+ permanent lockup), gold→banner, silver→lower_third,
  partner→chip; ONE partner per break (R10, R17, C1). Rotation weights 3/2/1/1 (`lib/sponsor-tiers.ts:14-19`).
- `RESULT_TO_FINAL_MS = 60_000` on non-compositor hosts (R17, owner "60s ok").
- `host=phone`: sponsors drawn, and its read WRITES `sponsor_assignments` and short codes like every read but the
  console preview (Stage A `567b69b752`: `mint-only` and `sponsorWritesOf` are gone, `server/overlay/load.ts:311-313`),
  so the rotation moves on phone streams. Airtime (`sponsor_airings`) is written from the compositor's heartbeat alone
  until T4b (`server/sponsors/airings.ts:2-5`), so until then a phone records no airing (round 9). **From T4b (R61,
  round 16)** the phone page reports its own airings through the airtime server PR's route (`POST
  /api/v1/public/fixtures/{id}/overlay/airings`, `writer = 'phone'`) whenever its key's paired session is active, and
  says `card-on`/`card-off` in its title. A browser host (`?key=`, no paired session) still records none, because the
  route answers `no_session`.
- **Every overlay word is in the org's language (R62, owner 2026-11-30, spec `5e4a35f64e`).** The page's locale is the
  org's `default_locale`; the existing `?lang=` override stays, for a club broadcasting in another language.
  - Every word a design, scene, card or slab draws comes from the dictionary, in all 4 locales (en, es, fr, nl). That
    covers abbreviations (HT, FT, AET, PENS, END Q1, GWS, ACE…), labels, result sentences and the Reconnecting lines.
    A design holds no literal word.
  - **The language sweep:** render every design × scene × locale (es, fr, nl), and fail on any English dictionary
    value that appears in a non-English render where that locale's value differs. Names, numbers and codes are
    excepted. The sweep reports its count, and 0 checked is a failure.
  - T1's fix round adds the base sweep. T6a, T6b and T9 extend it to what they add (each with a mutant), and no task
    narrows it.
- **The legacy bug is TEMPORARY (R65, owner 2026-11-30, spec `7228f2c952`; round 18).** T1's legacy-bug adapter
  (`LEGACY_BUG_DESIGN`, `designs/legacy-bug/**`) draws every sport that has not yet switched to its own design, and
  only until R65's deletion task in group 3. That task is the last switch off the bug. It deletes the adapter, its
  tests and its gallery cells, makes the **generic** design the fallback for an unknown sport key (group 3's H7), and
  rewrites T1's "unknown key → legacy bug" row to "→ generic". T1's text is left as written; this bullet governs how
  T2–T9 read it.
  - No task here deletes the bug or builds on it beyond that period. A test that pins legacy-bug behaviour names R65's
    deletion as its end.
  - Sweeps go through `designFor` and `DESIGN_BY_SPORT`, never a typed "the bug" list, so they follow each switch.
- **A design's top `Component` holds no hook (T1 as built, review m1).** Stage tests render the host entries through
  `renderIsland`, which never expands a child, so every stage test passes `expandDesigns`
  (`components/overlay/__tests__/_design-tree.ts:16-27`). That helper calls a design's `Component` as a plain function,
  and so does `design-contract.test.tsx:94`, which works only while the top component holds no hook. T2–T6 keep it
  true: a design's top `Component` is a pure function of `frame`. Anything with state (a fade, a timer, a measured fit)
  lives in a child component that the design renders, and `expandDesigns` leaves that child as an element. Stage tests
  assert that child's element and its props; the child's own behaviour is tested by rendering the child itself, or
  in e2e. T2 adds the guard (`every design's top Component is hookless`, with its mutant), and T6a/T6b's cricket
  design obeys it.
- **The phone is the primary host (R53, owner 2026-11-30, spec `6401d7e448`).** Since Stage A every stream's overlay is
  drawn by the phone (`STAGE_A_START_MODE = "passthrough"`, `lib/stream-settings.ts:31`), and the compositor stays
  compiled and tested but is never started. In T2–T9:
  - every e2e and real-path proof runs on `host=phone` FIRST. The browser host (OBS, YoloBox) and the compositor follow
    as further hosts, because their code remains;
  - a test that exists only for the compositor (its presentation-delay timing, `sponsor_airings`, the solid backdrop)
    is kept and labelled **compositor (dormant path)**, and the same behaviour has a phone row wherever it applies on a
    phone;
  - no new compositor-only work. A compositor-only step that protects no existing code is marked dropped, with its
    reason (round 13 premises list each one). A compositor change FORCED by a shared change (T2's poll removal, T4's
    `chip`, T7b's delay source) is kept, because without it the dormant path breaks;
  - sponsor AIRTIME on phone streams is not built here (Self-review, Not placed).
- **Undo reverses every overlay effect (R40, owner 2026-11-30).** Every SCORER undo path appends `core.void` through
  `scoreEvent` (the pad's Take back, the timeline's Undo, the activity Void, Void back to here; `assertUndoTarget`,
  `server/usecases/scoring.ts:548-608`); the activity Void may void an event that is NOT the newest (every event but a
  cricket wicket with a later ball, `:595-607`). A Reinstate's line voids (`voidLineEvents`,
  `server/usecases/void-lines.ts:1-20`) append `core.void` outside `scoreEvent`, and only of `core.*` decisions, which
  raise no moment (r7-m9). What the overlay drew from the voided event is dropped if queued, pulled if on air, never
  replayed once finished, and shown exactly once after a redo — in order or out of order. A read whose source fell back
  pulls and forgets nothing, and a read staler than one applied is dropped (Calls, R40, round 11). An item kept across
  a fallback stays VISIBLE, drawn from its source's last good data, until its hold ends (round 12). A sponsor aired and
  then undone on a known read is recorded once, cut short; one kept across a fallback is drawn and recorded in full.
  Each effect is proven in the task that owns it, through the real path (Calls, R40).
- **A corrected event never re-airs (R56, owner 2026-11-30, spec `5f2dc20433`).** The atomic Correct (R55, its own PR)
  links the replacement to the event it replaces, and the overlay treats the replacement as the SAME moment: an on-air
  item updates silently, a finished one stays finished, a queued one keeps its place (Calls, R40 rule 9; T3). **R58
  (owner 2026-11-30, spec `7b130f36e9`, Q12):** a correction that changes the KIND (FOUR→SIX, goal→own goal) never
  re-airs either — on air the face swaps to the new kind within the same hold, finished nothing airs, queued it airs
  once as the new kind in its own place. The overlay's Correct rows were gated on that PR's merge; the gate is met
  (#1333 merged `30c1dd8713`).
- **Sponsor logos download when the stream starts (R57, owner 2026-11-30).** The overlay page preloads every on-stream
  sponsor's logo at load, and again when `sponsors_changed` adds one, so no image downloads mid-stream and no card
  shows a blank logo (T4).
- Every user-facing string in all 4 dictionaries (`apps/web/src/dictionaries/{en,es,fr,nl}/`), then
  `npm run i18n:gen-keys` (root `package.json:61`).
- Help/blog follow the product in the same PR (`.claude/skills/docs-follow-product/SKILL.md`); OpenAPI drift
  (`npm run openapi:gen && git status --porcelain` empty).
- Greenfield schema (`RULES.md` "Schema"): drop, do not deprecate. **Migration numbers are "next free at dispatch"
  (R61, owner 2026-11-30, spec `c933be7724`; round 16).** The sponsor-airtime SERVER half ships first as its own PR on
  `main` and takes the next number, so this plan's three migrations shift up past it. T4, T7 and T7b no longer have
  fixed numbers.
  - **Currently V567+** (read 2026-11-30, round 18): `origin/main` ends at `V565__score_events_replaces_event_id.sql`
    (#1333), and the airtime server plan holds V566.
  - The orchestrator re-reads the highest `V*` in `db/migration/deltas/` on `origin/main` before dispatching each of
    the three, and writes the next free number into the brief.
  - Each task's Step 0 re-reads it again and takes the next. A number already taken is a hand-back, not a guess.
  - The three keep their order, T4 < T7 < T7b. Stage A's V563 and V564 (`cb03490fcc`) are history, not the base.
- **No absence or removal guard tests (owner 2026-11-30; round 22).** When a task removes something (a file, symbol,
  param, column, key, template or URL param), it writes no test, grep or sweep that proves it is gone, refused or never
  reintroduced. It edits or deletes the tests that read the removed thing, and it keeps the positive test of what
  replaces it; `tsc`, the build and the existing suites catch a dangling reference. Round 22 withdrew T4's "no
  `SPONSOR_STYLE_BY_SIZE`/`AIRING_HOLD_MS` left", T7's and T7b's retirement sweeps (I5-5, I6-1, m6-8), their "columns
  are gone" migration pairs, their 400-on-a-dropped-field and route-gone cases, T7's "no `style=`/`template=`" URL
  rows and T8's zero-`ovl-badge` count. T1–T2's text stays as built; the T3 implementer removes any such test from
  the branch code.
- `/admin` work verified at 1280 only; settings screens at 1280/768/320 with no horizontal scroll.

## Review Focus

1. **An OBS/phone page opened mid-break**: nothing replays; the match tag still shows its 6 s on load. → T3.
2. **No realtime grant at all** (keyless URL, org without `realtime`): the score keeps drawing from the one read, title
   goes `stale`, the scene does NOT become Reconnecting (C4 over §6.3a for a page that never had a channel). → T2.
3. **Scorer undo (R40)** of the over's last ball, a wicket or the winning ball, with its card or slab queued, on air or
   finished: queued → dropped, on air → pulled, finished → never replayed (also an older event the undo slides back
   into the 8-event window), redone → shown exactly once; the break's sponsor never airs or, if aired, is recorded once
   and cut short. Also out of order (the activity Void of an event that is not the newest), across a read whose source
   fell back (it pulls nothing, and what it keeps stays drawn from the last good data and is recorded as shown; round
   12), across a read staler than one already applied (it is dropped), and on a page that mounted on a fallback (it
   replays nothing; round 11). Proven on `host=phone` first (R53). → T2, T3, T4, T5, T6b, T9.
4. **A long over** (6 legal + 5 extras = 11 chips; an 8-ball-over competition; a zero-chip over before the first ball):
   the right panel neither clips nor overflows at 1920 or 640. → T6a.
5. **Reduced motion**: every on-air item shows for its full hold and in order; only motion freezes. → T3, T6a, T6b.

---

## Spec claims found false or imprecise while pinning

(F1–F18 are all recorded in the spec: F15–F17 in §10 since `2377b27365`, F16 corrected in the spec's own R27 row
(`111f8bd1fa`), and F18 (round 10, r7-m8) adopted by the spec in `97a7350dbd`. This plan does not edit the spec.)

**Dispatch premises of round 6 found false** (the brief is a hypothesis, AGENTS.md class 5):
- The timing grep `presentation_delay|score_delay|stream.timing` finds only UI and dictionaries. The storage is
  `overlay_delay_ms` / `overlayDelayMs` (V462:40, V558:26, V410:120); T7b's file list is pinned from THAT grep.
- `usePresentationDelay` is not in the tree; it is this plan's own hook (T2 Step 3 moves the buffer out of
  `use-live-fixture.ts`). Its behaviour and its `delayMs` input are unchanged by R27: the compositor's input is still the
  session's copied `overlay_delay_ms` (via `delay=`), now always the fixed default (F16).
- Not only J1/J2: all four journeys of `walkthrough/sponsor-stream-matrix.spec.ts` assert the carousel after a roster
  change through `expectCarousel` (`:423-433`, `CATCH_UP_MS` `:103`): J1 `:633,639`, J2 `:717,724`, J3 `:793,825`, J4
  `:890,894`. J3's two changes are a Stripe webhook (`payment_intent.succeeded`) and the deal sweep cron, so R29's
  nudge must sit on those paths too (T2 Step 5a).
- `remintDueAt` no longer exists at Stage A HEAD (4b's clock is `TokenClock.remintAt`, `overlay-token-life.ts:10`), so
  round 5's Step 0 grep would have stopped T2 on a branch that has 4b. Step 0 now greps for the keeper.

**Premises of round 7 (review-5 and its dispatch) found false or short:**
- Stage A HEAD is `4bdcec9f9f`, one commit past the review's `547ae7a288` (a replay join; no line this plan pins moved
  in it — its `server/relay/config.ts` additions sit after `:294`, re-read). m5-1's re-pins hold.
- The e2e sweep with `POLL_WAIT_MS` and `/overlay/fixtures` added is 56 files, not 44 (44 is the old pattern's count);
  the classification is in T2 Step 0b.
- I5-4's six files are not the whole gap: `stream-start-mode.test.ts`, `stream-auto-court.test.ts` and
  `stream-club-style.test.ts` sat in T7b's Tests only, yet each also reads `theme_id`/`overlayTemplate`, so each breaks at
  T7's migration. T7 now owns their template halves, T7b their delay halves.
- I5-5's "`resolveTemplate(` under `components/overlay`": after T7 no overlay `resolveTemplate` exists (the registry is
  deleted), so the sweep drops the bare name and catches every import through `template-registry`; two COMMENTS name the
  module (`lib/overlay-delay.ts:9`, `lib/overlay-model.ts:224`) and T7 rewords them.
- The mock's sample sponsors print short codes (`sz.club/ns4t1` …): layout only. A built sample carries none (Calls,
  R26 (d)).

**Premises of round 8 (review-6, root's conditions and the dispatch) found false or short:**
- Stage A HEAD is `9e88bcd173`, two commits past the review's `4bdcec9f9f`, and it adds `V564__seazn_replay_join.sql`:
  round 7's "T4 takes ≥ V564" was already stale. Numbers now follow root's (Global Constraints, Sequencing 7).
- "Pin the title strings to Stage A's constants (imported, never retyped)": only the TIMINGS are exported
  (`STALE_AFTER_MS` `overlay-health.ts:28`, `ALIVE_EVERY_MS` `:29`); the strings sit in a module-private `TITLE`
  (`:31-36`). Exporting it would be a change to `overlay-health.ts`, which needs root first, so T2's guard takes the
  strings from Stage A's own `nextHealth` (`:44`, exported) and the timings by import — never typed (T2 Step 1).
- I6-1/I6-2 under-counted too. T7's listed ranges were not the whole of what grep 1 hits, re-measured at `9e88bcd173`:
  - 53 of `fixture-stream-panel.test.tsx`'s 159 hit lines fall outside the ranges T7 listed (`:41,246,266,317,420-442,
    623-624,6009-6138,6338-6393,7367-7412,7608-7654`);
  - outside the ranges T7 listed, also: `stream-code/__tests__/routes.test.ts:214`, `stream-club-style.test.ts:18,55-56,
    64`, `stream-start-mode.test.ts:18,320`, `capture-get.test.ts:18`, `walkthrough/streaming-destinations.spec.ts:41`
    and `stream-overlay.spec.ts:349` (a comment naming `template-registry.ts`).
  T7's grep, run per file, is now its scope; the ranges only say where the hits cluster (T7 Step 0).
- The V558 case is `migration-shape.test.ts:117-141` (its comment `:117-118`), so the V462 + V558 range is `:99-141`, not
  review-6's `:99-140`.
- The review cites `lib/realtime.ts:58` for `REALTIME_PUBLISH=Off`. `:58` is `publishTarget()` (`:58-63`), whose
  kill-switch line is `:59`; `realtimePublishEnabled` is `:65-69`.

**Premises of round 9 (R40, Stage A `2a82af37e2`, P17 and the dispatch) found false or short** — every line below is
a READ of `2a82af37e2`, not a run; T3's and T5's first R40 rows run them and record what they saw:
- **Today's undo path.** Every undo appends `core.void` through `scoreEvent` (`scoring.ts:548-608`; a cricket wicket
  only while it is the latest ball, `:601-606`), whose write publishes the fixture's `event` message (`:527`; fallback
  `:542`) and nothing else. The read folds `resolveVoids` (`server/overlay/recent.ts:180,445`), so the voided event leaves
  `recent` (the last `OVERLAY_RECENT_WINDOW` = 8 surviving module events, `lib/overlay-recent-types.ts:118`,
  `recent.ts:176-183`), the scorecard, `lastClosedOver` and the planner's `breaks` (`lib/sponsor-plan.ts:104`).
  `stageIncoming` rebuilds the one list (`lib/overlay-incoming.ts:44-52`); `useMomentQueue` dispatches `sync` on every
  identity change, an empty list included (`use-moment-queue.ts:71-77`); `sync` (`moment-queue.ts:236-281`) drops the
  absent from the queue, folds an absent `current` to `out` (a sponsor into `cutShort`, `:276`), and forgets in `seen`
  EVERY absent non-sponsor id (`:254`). Sponsors: the writing read deletes an undone assignment unless it aired
  (`server/sponsors/assign.ts:17-18,181,270-272`); an aired row stays as proof of play; the end line carries `cutShort`
  (`lib/overlay-compositor.ts:263`) into `sponsor_airings.cut_short` (`airings.ts:151`), one row per (session, moment)
  (`:136-140`, `on conflict do nothing`); the report counts a row once in Times shown and its real seconds in On screen
  (`server/sponsors/report.ts:7-10`).
- **P17 (the group 3 plan writer's unrun hypothesis) holds by reading, and is wider.** Forgetting every absent id is
  what lets a redone over end re-air (`moment-queue.ts:237-243`), but an id also goes absent when its event only AGES
  OUT of the window, and an undo can bring it back:
  - (a) **window re-entry, every sport with moments** (`MOMENT_RULES`, `lib/overlay-moments.ts:389-404`: cricket,
    football, hockey, ice hockey, tennis, badminton, table tennis, volleyball): undo of the newest event slides the
    ninth-newest back into `recent`; `momentsFor` re-derives its moment (`overlay-moments.ts:449-461`; the mount
    baseline, `:461`, stops only pre-mount events) under an id `sync` forgot when it left, so an old FOUR, goal, card
    or set slab airs again;
  - (b) **the previous over's card, cricket, today:** undo of over n's closing ball makes
    `lastClosedOverFromScorecard` answer over n − 1 (`lib/overlay-cricket.ts:189-190`), whose synthetic id
    (`endOfOverSeq`, `lib/overlay-end-of-over.ts:53-55`) was forgotten when over n's card replaced it — it airs again;
  - (c) **the previous batter's card, T5's own design:** undo of wicket k ≥ 2 lowers `m` to the previous arrival, whose
    card id was forgotten — it airs again. T5's "undo of the wicket lowers m, so the card is no longer derived" held
    only for an innings' first wicket.
  The fix is T3's **retract guard** (Calls, R40; round 10's rule, below): `seen` forgets an absent id only when the read
  PROVES the event that raised it was undone — never because it aged out, never on a read that cannot tell.
- **No real-path undo proof exists for a slab, a card or a sponsor.** The reducer's undo tests drive `sync(s, [], …)`
  with an empty list (`moment-queue.test.ts:252-340`), which hides (a)–(c); the one real-path stage harness,
  `components/overlay/__tests__/overlay-stage-undo-reopens.test.tsx` (real `scoreEvent` + `core.void` → the real
  overlay route → `OverlayStage`), and e2e UNDO_CASES (`stream-overlay.spec.ts:718-867`) prove the Result card only.
- **That harness and `overlay-stage-sponsor.test.tsx` ride the poll T2 removes**, and neither was in T2's list:
  `overlay-stage-undo-reopens.test.tsx:42,215-225,358,366` (`POLL_MS`, `SETTLED_POLL_MS` from `use-live-fixture`),
  `overlay-stage-sponsor.test.tsx:19` and its `STREAM_POLL_MS` steps (`:215-600`). T2 now owns both; T3's R40
  harness is built on the rewired one.
- **There is no "MATCH WON" on the overlay** (`git grep -a -i -e "match won" -e matchWon` finds none under
  `components/overlay`, `lib/overlay-*`, `server/overlay` or `en/public.json`; under `apps/web/src` it finds 7 hits in
  5 files at `e20916c777` — the pad, engine-db tests and `app/q/[token]/__tests__/page.test.tsx`, none an overlay file;
  r7-m12): R40's "MATCH WON/Result" is the Result card (the slate) and, 60 s on, Final (R17) — T2's phase rows.
- **The phone writes assignments** (Stage A `567b69b752`, after round 8's pin): Global Constraints' phone line and T9
  (b)'s "zero assignment rows" were false and are rewritten. The commit's own tests (`load-sponsor-plan.test.ts:315-418`)
  assert the rotation's title-then-gold over two hockey MAJOR breaks, which T4's title claim changes (T4 Sweep). An undo
  on a phone host now has an assignment to delete — and, airtime being the compositor's alone, never an airing to keep.
- `2a82af37e2` changes the phone note (`stream.scoreSource.phoneNote`, 4 `ui.json`) to "Seazn Club Mobile App"; no
  task here edits that key. The capture RECORD contract now refuses `overlayUrl` and an unmasked `[?&]key=`
  (`api-v1/capture-schemas.ts:314-315,398-399`); nothing in this plan writes a record line: T7's `style=` edit is the
  `overlayUrl` VALUE of the session descriptor (`CaptureScoreSource`, `:89`; `CaptureDelivery`, `:238`), which keeps
  its `host=phone&key=` (R31).

**Premises of round 10 (review-7, P23 and root's phone request) found false or short** — READS of `e20916c777`
(and `3edf6254a8` where named), not runs:
- **Round 9's guard was unsafe in two directions (r7-I2, r7-I3), confirmed by reading.** Its tip, `maxSeq(recent)`,
  falls to 0 when the fold FALLS BACK — `foldOrNull` serves `UNFOLDED` on any fold error (`server/overlay/load.ts:95,
  169-175`), and `recentOrEmpty` answers `[]` for it (`:195-201`) — so every absent id counted as undone and the next
  good read replayed; it falls on a read STALER than one applied (the public door's row is "a cached doc up to 30 s
  behind", `load.ts:280-281`); and it does NOT fall when the activity Void removes an event that is not the newest
  (`scoring.ts:595-607`), so a re-derived card's redo never aired (class 13). Round 9's "one rule for every identity
  space" and its "the sponsor exemption is redundant" were both false under that tip. Round 10's rule (Calls, R40)
  keys every id on what the READ proves, and treats a fallback or stale read as unknown. (Round 11 found three more
  absences that prove nothing, r8-I1–r8-I3, and stops reading absence as proof for a ledger id at all.)
- **The wire can already say "unknown" without a type change.** `OverlayLiveData.recent` is optional in the type
  (`components/public-site/live-score-data.ts:108`), but the projection always sets it, "an absent field and an empty one
  would be two shapes for one fact" (`server/overlay/project.ts:203-206,229`). They are two facts now: `[]` is a ledger
  with nothing in the window (or no ledger: `last_seq` null, `load.ts:320`), absent is a fold that fell back. The overlay
  route's OpenAPI schema is a summary only (F8), so nothing regenerates. (Round 11 replaces this carrier with one field
  that names every source that fell back, and keeps `recent` always set: see the round-11 premises.)
- **`last_seq` never legitimately falls** — the ledger is append-only and a void appends (`scoring.ts:548-608`); the one
  write that removes a `match_states` row (`server/engine-db/awarded-state.ts:295`) runs only when the fixture has no
  event at all, so `last_seq` was null or 0. A read below the highest `lastSeq` applied is therefore stale, never news
  (class 13 checked in the other direction).
- **The over card cannot be ledger-keyed.** `OverlayClosedOver` carries no closing-ball seq (`lib/overlay-cricket.ts:
  214-224`), and its id is synthetic (`endOfOverSeq`, `overlay-end-of-over.ts:53-55`) — a number a long match's ledger
  also reaches, so it must never be tested as a ledger seq. `lastClosedOverFromScorecard` answers null when the live
  innings has no complete over (`:188-191`), so on its own it cannot tell "undo of an innings' first over" from "no
  evidence"; T5's `OverlayCricketLive.inningsIndex` closes that case. The toss's id is `0:toss` (`overlay-openers.ts:32`;
  the stage passes no `seq`, `lib/overlay-incoming.ts:48-50`), not a ledger seq either.
- **Review-7's m2 (tip storage, r7-m2) is moot**: round 10 stores no tip. Each accepted id's key is fixed from the
  moment itself when it is accepted, so no stamp can go stale-low behind `sync`'s early return (`moment-queue.ts:257`),
  and `moment-queue.test.ts:285-336`'s enqueues from `INITIAL` need no leading `sync`.
- **P23 (the group 3 writer) holds for `:272` and is narrower than the tree for `:186`.** `deletable`
  (`server/sponsors/assign.ts:270-273`) only decides whether a read opens the transaction (`:302,306`); the delete
  (`deleteUndoneUnaired`, `:181-189`) refilters on `foldedThrough` (`:318`) and keeps its own `not exists` on
  `sponsor_airings` (`:186`), so with `deletable` ignoring `aired` no data changes — the mutant cannot fail a data test
  (r7-I5). `:186` is the proof-of-play guard. P23 says only a one-read undo + redo reaches it; by reading, the planner's
  `undone` lists an aired undone assignment on EVERY complete read (`lib/sponsor-plan.ts:273`), so ANY later read that
  opens the transaction (the redo's break, or the next break) hands that row to the delete. T4 Step 7 names the one-read
  row as the guaranteed killer and expects the two-read redo row to die too; the run records what it saw.
- **The phone path (root, 2026-11-30):** the phone app loads the overlay page unchanged with `host=phone`, so its moment
  layer is the same core and queue, fed by the phone's realtime-only transport (`useOverlayLive`, today `host: "phone"`
  only, `components/overlay/live/use-overlay-live.ts:42-46`; its read `readOverlayAsPhone`,
  `overlay-live-transport.ts:54-55`). T3's real-path rows run on that path first and then on the browser host's (R53).
- **Stage A moved to `3edf6254a8`** (four test and smoke commits after `e20916c777`). The only file this plan cites is
  `scripts/smoke/suites/seaznHosted.ts`: +2 from `:62`, and its Seazn start on the fakes is now PASSTHROUGH and asserts
  `overlay_delay_ms === 0` (`:503-510`: "passthrough has no compositor to delay and keeps 0", R2004 decision 4) where
  `e20916c777` asserted 4 500 — so T7b's "that session's delay is `RELAY_OVERLAY_DELAY_DEFAULT_MS`" was false for this
  step, and T7b is corrected.

**Premises of round 11 (review-8, the coordinator's ruling and the Stage A merge) found false or short** — READS of
`cb03490fcc` (= Stage A `ab5f3a9412`) and engine `v10.0.4`, not runs:
- **Stage A merged** (#1328, squash, `cb03490fcc` — `origin/main`'s tip on 2026-11-30, fetched). `git diff --quiet
  ab5f3a9412 cb03490fcc` holds, and `3edf6254a8..ab5f3a9412` is one commit touching `stream-composed-inputs.test.ts`
  `:1044` and `:1047-1053` only, so no round-10 pin of this plan moved. `db/migration/deltas/` on `main` ends at V564, so T4,
  T7 and T7b take V565, V566 and V567 unless `main` moves first. (Superseded by R61, round 16: "next free at
  dispatch".)
- **Round 10's guard was still unsafe (r8-I1–r8-I3), confirmed by reading.** Its ledger proof read an ABSENCE as
  evidence, and three reads produce absences that prove nothing. (1) `recentOrEmpty` answers `[]` after a SUCCESSFUL
  fold when the window build throws (`server/overlay/load.ts:208-214`; `:207` is the unreachable sibling), and round
  10 typed that read known, so every seen slab was "proven undone" and replayed on recovery. (2) A page that MOUNTS on
  a fallback takes `momentBaseline` 0 and `closedOverBaseline` none (`components/overlay/overlay-stage.tsx:271-272`;
  `maxSeq`, `lib/overlay-moments.ts:433-437`), so it airs the whole window on recovery — every door server-renders
  `initial` through `loadOverlayLiveData`. (3) The fold is cached per (fixture, row `last_seq`) on each machine but
  folds the LIVE ledger (`load.ts:125-148`; `loadFoldInputs` reads every `score_events` row,
  `server/engine-db/fold.ts:112-115`), so two reads at an EQUAL `lastSeq` can carry different windows and positions,
  and the stale drop passed both.
- **A ledger id never needs forgetting** (r8-I1's preferred fix, ruled by the coordinator for round 11). A voided event
  never returns (`scoring.ts:588-594` refuses a void of a void), and a redo is a new event with a new seq (P18), so a
  forgotten ledger id could only re-air the SAME finished moment. Only an id that a redo re-derives UNCHANGED needs
  forgetting: a synthetic, position-keyed id (the over card, the batter card, the toss). That deletes round 10's span
  test, `full`, `ledger.seqs` and the sponsor exemption as a special case, and with them r8-I1's false proof and r8-I3's
  ledger half. It also removes review-8's unverified risk that an `innings_break` opened by an event outside `recent`
  (`core.*` and `core.lineup.*` are filtered out, `server/overlay/recent.ts:172-183`) would never sit in `seqs`: no
  ledger id is tested against `seqs` any more. One corner is accepted: a set-based rally whose derived kind leaves and
  returns at the SAME seq (two out-of-order activity Voids inside one set, e.g. 26–24 → 25–24 → 25–23) is not re-aired.
  It already aired once for that rally; skip-rare.
- **Pulls still need a gate, and it must be per SOURCE.** Today's `sync` drops or pulls any id absent from the list
  (`components/overlay/moment-queue.ts:251-253`). Besides the fold, the list has three loader sources, and each has its
  own best-effort catch that answers SHORTER (read at `cb03490fcc`):
  - the window: `load.ts:207` and `:208-214`, plus the derived replay's `complete: false` (`recent.ts:538-544`), which
    drops the set-won and point-state annotations;
  - the cricket bundle: `recent.ts:636-640` (cfg unparsed) and `:658-661` (scorecard threw), both answering
    `toss: null` and `scoringStarted: false` (r8-m7);
  - the sponsor plan: `load.ts:302-305` (threw), `server/sponsors/assign.ts:322-326` (the planner refused, which
    answers `null` exactly like "rotation off" at `:268`), and the breaks' own stop (`recent.ts:507-513`,
    `breaksComplete: false`).

  Names (`load.ts:252-255`) and short codes (`assign.ts:208-210`) fall back too, but change no id. One global
  "unknown" bit would be wrong. A fixture whose cricket cfg never parses fails that check on EVERY fold, so it would be
  unknown forever and no undo would ever pull its slabs. And round 10's carrier (omitting `recent`) would cost that
  fixture every slab. So the loader names WHICH source fell back, and each moment is gated on its own.
- **The fold can be bounded at its own key.** `cachedFold` already keys on the row's `last_seq`. Filtering
  `inputs.envelopes` to `seq ≤ lastSeq` before `foldFrom` (`load.ts:128-130`) makes the cached value a function of its
  key on every machine (`foldFrom` reads `lastSeq` off the last envelope, `fold.ts:196`). So an equal `lastSeq` means an
  equal window, equal positions and equal breaks, and the stale drop's premise holds (r8-I3's fix (b)). The planner's
  `foldedThrough` becomes exact (`load.ts:280-281`; `assign.ts:269-273,318`). `loadFoldInputs` and its other callers
  are untouched.
- **The cricket engine folds a retired batter's return** (engine `src/sports/cricket/DOMAIN.md:115-117`: a
  retired-not-out batter named `incoming` resumes), so T5's row is unconditional (r8-m4). A retired-not-out batter may
  also come in below a higher-order retiree (`cricket.ts:1395-1422`), so after a SECOND retirement a card can be
  forgotten without an undo and re-aired (r8-m8). That needs two retirements: skip-rare, pinned as it falls.
- **`PUSH_STEP_MS` is a ceiling, not a latency.** It equals `KEEPALIVE_MS`, 10 000 (`overlay-live-transport.ts:52`).
  Round 10's T9 (d) used it as an undo offset, so every pull-by-timing assertion was unsatisfiable (r8-I4). The pad's
  Take back on a SENT ball voids at once (`decideUndo`'s "void" branch, `components/v2/scorepad/v3/pad-host.tsx:
  731-740`); only a tap still in its hold window is dropped instead.
- **R51 belongs to the groups plan's G2b** (its C17: R49 and R51 run as their own task, on all three surfaces, through
  one shared label function). Cricket's strip takes the side's label from the frame and cuts no name itself, so
  cricket's box follows R51 when G2b lands (T6a; r8 gap hunt).

**Premises of round 12 (review-9 and the coordinator's rulings) found false or short** — READS of `cb03490fcc`, not
runs:
- **Round 11's pull gate kept an item on air whose FACE is read from the source that fell back (r9-I1).** The stage
  draws a sponsor by looking its card up in the CURRENT plan, and a missing card "draws nothing rather than a blank box"
  (`components/overlay/overlay-stage.tsx:302,349-357`). The compositor's proof-of-play lines come from the QUEUE alone
  (`sponsorQueueLines`, `lib/overlay-compositor.ts:250-285`). So a sponsor kept across a plan fallback was invisible
  while its START and its uncut END were logged: one full `sponsor_airings` row for a card nobody saw. Today's code is
  honest there (a null plan pulls the card, cut short). Round 12 makes the kept item VISIBLE, per the coordinator's
  ruling: each source's last good data is kept, and a kept item is drawn from it until its hold ends (Calls, R40 rule
  3, "what a kept item shows"). The batter card's line and the innings card's TARGET had the same shape, read from
  cricket data that a fallback empties; the over card, slabs and the toss carry their own payload.
- **The per-source marks were reached by a test at 3 of 8 sites, with no mutant (r9-I2).** The C rows build fallback
  snapshots by hand, which proves the reducer, not the loader. Round 12 adds one loader row per site and one mutant per
  mark. Two stubs differ from review-9's recipe:
  - `complete: false` cannot be reached by making the module's `apply` throw. `foldFrom` applies the same module first
    (`server/engine-db/fold.ts:188-192`), so the FOLD would fail and mark `fold`. The throw has to sit in a replay-only
    call (`replayDerived`, `server/overlay/recent.ts:467,515-520`).
  - The relay door's row read is module-private SQL (`load.ts:262-269`), so the bounded-fold row moves the row instead
    of mocking it (r9-m4).
- **`stageRead` takes `sportKey` now (the groups plan's P26).** The groups plan's G1 replaces T3's `toss` arm with a
  per-sport one (`tossPositionOf(sportKey, …)`, groups plan `:604-613`), which needs `sportKey` in `stageRead` and in
  both arm functions. T3 adds the parameter now, so G1 changes no T3 signature. T3's own arms ignore it, so the
  parameter is inert until G1: G1's mutant "`stageRead` ignoring `sportKey`" (groups plan `:735`) is its proof.
- **Group 3's plan is stale against round 11** (review-9 gap hunt). Its round 3 (`0063458a4a`) still specifies round
  10's ledger branch (`2026-11-30-per-sport-overlay-group-3.md:90,1232-1233`), and it kills its redo rows with
  `isProvenUndone → false`, which never
  sees a ledger id now. It owes a round on this contract. That is routed to its owner; this plan does not edit it.

**Premises of round 13 (R53, the phone is the primary host)** — READS of `cb03490fcc` and the spec at `6401d7e448`:
- **No stream starts composed.** `STAGE_A_START_MODE = "passthrough"` (`lib/stream-settings.ts:31`) is the mode of the
  phone's own start, the automatic start and a court's start, and its comment says the compositor "stays in the code,
  compiled and tested, never started by these paths". The plan's proofs led with the browser host or the compositor;
  they now lead with `host=phone`. T1 is not edited (it is being implemented from round 12); its per-host rows already
  include the phone.
- **The phone path is reachable in e2e.** T9's phone row already opens the overlay with the phone door; the e2e
  realtime bridge swaps the ONE transport's `connect` (T2 Step 0b), so it serves `host=phone` as it serves every host.
- **Dropped (compositor-only, protecting no existing code):**
  - T4 Step 0's hand-back about `chip` in the heartbeat airing enum. The regenerated `relay-job.v1` contract is kept,
    because the generator reads `SponsorStyle` and the drift check reds without it; the note rides Sequencing 6's
    message, non-blocking.
  - T6b Step 2a's full-frame scene panel. It draws only on a solid backdrop, and only the compositor has one. The
    core's solid plate (T2 Step 8) still covers the lost camera there, so nothing regresses.
  - With it, T2 Step 8's `frame.sceneBackdrop` field and its `build-frame-host.test.ts` (I-1). The panel was the
    field's one reader, so keeping the field would ship an inert seam (AGENTS.md class 1). The core's backdrop per
    host stays, and T6b's I-1 rows still prove that no design re-covers the frame, on all three hosts.
  - T9 Step 7's compositor half. On staging no composed session can start, so there is nothing to mint for. The
    compositor's `sid` + `st` mint stays proven by T2 Step 9's real `mintOverlayToken` rows.
- **Kept and labelled compositor (dormant path), each because a shared change would otherwise break existing code:**
  - T2's compositor rows: the poll's removal, realtime via `sid` + `st`, score-stale from health, the phase nudge,
    and the E0, E5, E6 and E7 edits;
  - T2 Step 8's solid backdrop and Step 8b's camera line;
  - T4's `sponsor_airings` rows and mutants, `airings.ts`'s hold estimate, and the `chip` in
    `sponsor_airings_style_check`;
  - T6b's undecided Stream ended case: the legacy bug draws an undecided Final there today, so cricket's switch must not
    lose it;
  - T7b's delay source;
  - T9 (c) and (d)'s compositor halves.

  The blocking hand-backs to the seazn-hosted session (T2 Step 0a, T7b Step 0) become non-blocking notes: nothing on a
  live path waits on the compositor.

**Premises of round 16 (T1 as built, `c0641de714`, its review `.superpowers/sdd/per-sport-overlay/T1-review.md`, and
the spec at `c933be7724`)** — READS, not runs. T1's own text is left as round 12 wrote it.
- **The seam is a HOOK, not a component.** `page.tsx:147` mounts `PhoneOverlayStage` (the phone door) or
  `OverlayStage` (browser and compositor). Both call `useStageElement(props, source)`
  (`core/overlay-core.tsx:87`; `StageSource` `:85`; `overlay-stage.tsx:99,115`), which calls `designFor` (`:142`)
  and draws `<design.Component frame />` (`:321`). Every `OverlayCore` in T2–T9 meant this; T2's brief now says so.
- **Stage tests need `expandDesigns`** (`__tests__/_design-tree.ts:16-27`), which works only while a design's top
  component holds no hook (review m1). Global Constraints carry the rule, and T2 adds its guard.
- **T1's core reads only** `id`, `Component`, `sceneCardSafeArea` and `sponsorSlots.banner` (review m2). `draws`,
  `breakOrder` and `overCard` are declared but inert until T3, whose mutants must move the queue.
- **T1 added the gallery's `?elapsed=<seconds>`** (`app/admin/overlay-gallery/gallery-stress.ts:17,130`, read at
  `page.tsx:92`). T8 reuses it and adds no parallel param.
- **Check 4e derives its sports from `builtinModules`** (`e2e/overlay-gallery.spec.ts:1082-1150`, the sport list at
  `:1092`: the legacy design's sports outside `CLOCK_SPORT_KEYS`). T6b and T8 extend that sweep from the same source,
  never a typed list. It stresses only the `set`/`game` header labels (review m7). The `periods[last].phase` branch
  (`overlay-model.ts:433`) is T8's to add.
- **Owed to T7 by T1 (review I2, m4, m5, gap hunt):**
  - five `owed to T7` `test.fixme`s;
  - the stored `"bar"` line in `stream-club-score.tsx`;
  - the marketing `chase-demo` bar/bug toggle;
  - `SLATE_TOKENS.brandInkAlpha` (T7 Step 6b).

  The rest of m5 and m6 (the dead `placement: "bar"`, `hasDetailBand`, comments naming `overlay-bar.tsx`,
  `stream-settings.test.ts:68,182`, the `overlay-core.tsx:2-4` comment) is T1's fix round, not re-planned here.
- **R60** (owner, Q13): a correction that opens a break which did not exist before airs it once, with one sponsor
  assignment. Rule 9 states it; T3 I8a, CP3, LC7 and T4's correction row prove it. **R60a** (the coordinator's reading
  of R60, not an owner ruling; group 3 round 8 `d10185926b` H9u does the same): the frozen kind holds unless the
  change is minor → major, which is a new break (T3 I8b, CP4, LC8; T4's row). Major → minor stays frozen (round 17;
  R60a as updated, the coordinator's reading): the bigger break already aired at that moment (T3 CP5; T4's row).
- **R61** (owner, Q14): sponsor airtime's SERVER half ships first, as its own PR on `main`, and takes the next migration
  number. So T4/T7/T7b's numbers are "next free at dispatch" (Global Constraints). The page's emitter is the new T4b,
  after T4. Every "a phone records no airing" invariant now holds only until T4b, which rewrites each phone row with a
  paired session in `live` and `live_at` set (capture spec §6.6 I2).

**Premises of round 18 (R65; migrations)** — READS of `origin/main` and the spec at `7228f2c952`:
- **R65** (owner 2026-11-30): the legacy bug is deleted at the end of group 3, and **generic** becomes the fallback.
  T1's adapter is therefore TEMPORARY (Global Constraints); T6b, T8 and T9 point at R65's deletion task.
- **Migrations:** `origin/main` ends at `V565__score_events_replaces_event_id.sql` (#1333), and the airtime server plan
  holds V566, so this plan's are "next free at dispatch", currently V567+.
- **The atomic Correct gate is met (#1333 merged `30c1dd8713`) (round 19).** The link is
  `score_events.replaces_event_id`: a uuid, nullable, FK to `score_events(id)`, set on the REPLACEMENT row only and
  outside the hash chain. It is served as `replaces_event_id: uuid | null` on `GET /fixtures/{id}/events`, and the POST
  answer adds `void_event: {seq, event_id}`. The void sits at tip+1 and the replacement at tip+2, in one transaction. T3
  Step 0 still re-pins the LOADER's read path: whether the fold's envelopes (`FoldInputs`,
  `server/engine-db/fold.ts:38`) carry the column.

| # | Spec says | Tree says | In this plan |
|---|---|---|---|
| F1 | `stream_sessions.theme_id` (C2) | `fixture_stream_sessions` (`V410__stream_sessions.sql:109,119`) | T7 drops that column |
| F2 | `isPickableTemplate` in `stream-codes.ts` | defined `lib/stream-settings.ts:47`; called `stream-codes.ts:590` | T7 deletes both |
| F3 | §6.3a "after the Result slate's hold" | no hold exists (`overlay-slate.tsx:22-26`) | T2 adds `RESULT_TO_FINAL_MS` = 60 000 (R17) |
| F4 | C4 vs §6.3a on a keyless stale page | contradictory | T2: Reconnecting only after a joined channel |
| F5 | §6.6 field list | batter card also needs `fours`, `sixes`, `strikeRate` (engine `BattingLine`, `scorecard-types.d.ts:11-13`) | T5 projects them, plus `target` |
| F6 | §6.5 "proof of play unchanged" | contract style enum `lower_third|banner` (`relay-job.v1.json:511-516`, `streaming.ts:604`); `airings.ts:213-225` throws once style ≠ size | T4 widens the contract (cross-repo) and re-bases the estimate |
| F7 | C2 "compositor URL stops carrying `template=`" | `themeId` REQUIRED in relay-job.v1 (`:38,168`; `gen-relay-contracts.ts:50`) | T7 keeps `themeId: null` unless seazn-hosted agrees |
| F8 | "public overlay route schema" | summary only (`openapi.ts:372`) | T5 updates the summary |
| F9 | compositor signals may register `onHeartbeat` | they do not; score-stale at 10 s off `lastSuccessAt` (`use-compositor-signals.ts:55`, `overlay-compositor.ts:27`) | T2 drives it from health (20 s) |
| F10 | `st=` must be masked once the token URL carries it | already masked on any path (`scrub-score-url.ts:175-179,384-385`) | T2 adds a pin test |
| F11 | picker holds only the style | also the scene-preview group (`stream-template-picker.tsx:193`) | R26 keeps it: T7 turns it into the Overlay preview card's scene chips |
| F12 | size-based sponsor copy | `on-stream-tab.tsx:169-170`, `content/help/sharing/sponsors-hub.md:21` | T4 rewrites both |
| F13 | R18: tennis live points, deuce/advantage and tie-break points are not on the overlay wire | they are: the nested kernel's `summary()` puts `game`, `gameKind` and `serving` in `detail` (engine `src/sports/nested/kernel.ts:2510-2512`, v10.0.4), and the overlay passes `row.summary` through whole (`server/overlay/project.ts:225`). What is missing is a reader on the overlay side, not data | T5b pins it and names the readers (`scoreLevels`, `servingSide`); no second field |
| F14 | R18: "the server" for badminton | the engine names the serving SIDE only, never the person: no `serverFromPairOrder` (BWF Law 11 picks the doubles server by service court, which the kernel does not fold; engine `src/sports/setbased/badminton.ts:90-96`), so `serverPersonId` is `null` for every badminton fixture (and indoor volleyball; `kernel.ts:1045-1048`) | T5b ships the side; a name only where the engine names a person |
| F15 | §6.7: no timed reads on any host; "one read on join/rejoin/recovery" | silent on writes that change the overlay's payload without a score: the sponsor plan is planned per READ, outside the fold cache (`server/overlay/load.ts:78-79`, `:324`), and no sponsor write publishes a fixture message — the only `publishFixtureUpdate`/`fixtureMessage` producers are scoring, line voids and schedule writes (`server/usecases/scoring.ts:527,542`, `void-lines.ts:161,166`, `schedule/after-write.ts:94`). Today the overlay's poll carries a mid-stream roster change (a deal ends, a queued deal goes live, a sponsor is ticked or archived) to an open page; T2 removes the poll, so it would reach the page only on the next score or rejoin — on a Starting soon scene, never | Ruled R29 (2026-11-30): T2 Step 5a publishes the nudge on every sponsor roster write; `sponsor-stream-matrix.spec.ts` J1–J4 prove it (T2 Step 6) |
| F16 | R27: "one fixed delay (today's 8 s default)" | there is no 8 s delay. A composed MATCH session copies `RELAY_OVERLAY_DELAY_DEFAULT_MS` = 3 100 (`server/relay/config.ts:285`, the measured camera→compositor lag), a COURT session `COURT_PHONE_OVERLAY_DELAY_MS` = 0 (`:291`), both through `overlayDelayDefaultMs(court)` (`:294`); an OBS page delays only by a hand-typed `?delay=` (`lib/overlay-delay.ts`, default 0). The 8 s values in the tree are the sponsor minor hold, `OVERLAY_TOSS_HOLD_MS` and `HANDOVER_COVER_MS` | Spec R27 corrected (`111f8bd1fa`): the fixed delay is `overlayDelayDefaultMs(court)` (`config.ts:285-294`), the ONLY source once the overrides go — 3.1 s composed, 0 s court, both provisional until the C11 re-measure. T7b changes neither value; no 8 000 anywhere |
| F17 | R26 / §6.8: the Phone tab shows the picker and Score timing | at Stage A HEAD neither is rendered: `SCORE_CHOICE_OFFERED = false` (`lib/stream-settings.ts:36`, Stage A decisions 21–22, `049acb5974`) puts `stream-phone-note` where the score card was (`phone-tab-body.tsx:576-580`), and every start streams `STAGE_A_START_MODE` = passthrough (`:31`). The Phone-tab mount (`panel.tsx:274`) and `ScoreLiveSummary` (`phone-tab-body.tsx:942-947`) are kept-but-dark code. The club Streaming page's Score timing (`stream-club-score.tsx:171-179`) is the one LIVE timing control | T7 deletes the dark Phone-tab editor whole (nothing left in it once the style and the timing go); the visible change is the OBS tab and the club page |
| F18 | §6.5 (`:305`): "`host=phone`: cards show, no assignment row is written (Stage A's `sponsors: "record" | "mint-only" | "read-only"` option)" | since Stage A `567b69b752` the phone's read WRITES `sponsor_assignments` and short codes like every read but the console preview; `mint-only` and `sponsorWritesOf` are gone (`server/overlay/load.ts:311-313`, `SponsorWrites` = `"record" | "read-only"`, `server/sponsors/assign.ts:246-252`). Airtime stays the compositor's alone (`airings.ts:2-5`) | Global Constraints' phone line, T4's phone rows and T9 (b) follow the tree (round 9); adopted by the spec in `97a7350dbd` (round 11; r7-m8 routed it); the PR body lists F1–F18 |

Lines the spec cites on pre-Stage-A `main` that move after the merge: `overlay-stage.tsx:194`→`:199`,
`capture-phone.ts:190`→`:168`, `page.tsx:148-174`→`:146-150`.

## Calls this plan makes (departures from the spec's text)

- **`OverlayFrame` as built** adds `model: OverlayModel`, `tick`, `matchElapsed` (the bug draws from them) and uses
  `msg: OverlayMsg` (the one dictionary channel, `overlay-stage.tsx:245-249`) in place of `dict`. `phase` reuses the
  queue's DOM contract `"in" | "hold" | "out"` (`moment-queue.ts:43`); e2e reads `data-phase`.
- **The match tag is a frame field, not an `OnAirItem`**: R9 shows it WITH the over card.
- **`SportDesign` declares its boxes** (`sceneCardSafeArea`, `sponsorSlots`, `lockupBox`) and its over-card beat
  (`overCard`): the core's `showMatchCard` → `holdSponsors` and carousel decisions gate proof-of-play timing (I2, I4).
- **The batter card is a sequenced item** produced when a wicket brings a new batter in, after the mount; openers at an
  innings start never get it (I20). `BATTER_CARD_HOLD_MS = 6_000`.
- **A title claim is recorded `source: "title"`, `position: null`** so it consumes no rotation position and the minors'
  3/2/1/1 cycle is unchanged across it (I7). T4's migration widens both `source` CHECKs.
- **`INNINGS_CARD_HOLD_MS = 10_000`**, `MATCH_TAG_ON_LOAD_MS = 6_000` (R9).
- **R14 (owner 2026-11-29, "agree")**: the core draws ONE faint top-right Seazn Club watermark
  (`/brand/seazn-logo-night-tight.png`) for every design; the bottom-right `OverlayBrandBadge` ("Powered by" + logo) and
  `BRAND_BADGE_BOX` are deleted. `LOGO_WATERMARK_OPACITY = 0.65` in `core/watermark.tsx` (**R24**, owner 2026-11-29);
  one constant, nothing else reads a literal. The watermark
  hides under scene cards that carry their own Seazn logo (Result, Stream ended, Abandoned in the match-screens mock);
  "one mark" counts `ovl-watermark` only (m7). Done in T1 Step 9b.
- **R25 (owner 2026-11-29) — the badge's match timer (N10)** (`ovl-badge-timer`, `use-match-elapsed.ts`, owner feature
  2026-11-17): for the legacy bug's non-clock sports it moves INTO the bug header, in the slot where the clock sports
  (`CLOCK_SPORT_KEYS`) draw their clock (`overlay-bug.tsx:91`), same gating (`matchElapsedShown`); cricket's design draws
  no timer (the overs pill is its progress measure). The header is a fixed 48 px whose context line already runs long
  in fr/nl (`overlay-bug.tsx:74-83`): the timer never shrinks, the period label is what yields (ellipsis), as the
  striker's name yields in the footer (`:57-63`); a browser fit check proves it (T1 Step 9a). Between T1 and T6b's
  switch, cricket sits on the bug and draws the header timer like any non-clock sport; one PR, so that state never
  ships. Done in T1 Step 9a.
- **R20 (owner 2026-11-29) — scene backdrops by host (I12 + N11):** Starting soon, Reconnecting and Stream ended are
  see-through on phone and browser (OBS, YoloBox) hosts and keep the solid night plate on the compositor. The backdrop
  is drawn by the core for every design (`OverlaySceneBackdrop`, `overlay-scene.tsx:80-82`, rendered at
  `overlay-stage.tsx:448`), so the ruling is a CORE step, T2 Step 8 (P4), and reaches all eleven sports. A design can
  re-cover the camera with its own card (cricket's Option A panel is a full-frame layer at 90–94 % opacity,
  `~/seazn-artifacts/2026-11-29_cricket-match-screens_cms29c01/v2.html:293,296`), so the core also tells the design
  which backdrop it is on: `OverlayFrame.sceneBackdrop: "solid" | "see-through"`, from the same `sceneBackdropFor(host)`
  (I-1). A design draws a full-frame panel only on `"solid"`; on `"see-through"` it draws its card alone, and any dimming
  stays inside the card's own box. T2 Step 8 (the field), T6b Step 2a (cricket's use). **Round 13 (R53):** the panel
  is drawn only on the compositor, which is never started, so T6b Step 2a is dropped, and with it the field. Its one
  reader was that panel, and a field nothing reads is an inert seam (AGENTS.md class 1). What stays is the rule for
  every design: draw the scene's card alone, dimming inside its box (T6b's I-1 rows, all three hosts). The core's
  backdrop per host is unchanged.
- **Reconnecting says which feed dropped (I-2):** on the compositor Reconnecting means the CAMERA dropped; on phone and
  browser hosts T2 makes it reachable when the SCORE channel dropped, over a camera that R20 now leaves visible. The
  card's line therefore follows the host: today's `overlay.scene.reconnecting.line` (the camera line) on the compositor,
  a new `overlay.scene.reconnecting.scoreLine` on phone and browser hosts. **R63 (owner 2026-11-30, spec `a73e9613f4`,
  amending R28)** gives the words, in two parallel lines. Phone and browser hosts (video live, score stale) say
  **"Live score reconnecting…"**. The compositor (camera or stream lost) says **"Live stream reconnecting…"**, which
  replaces "Camera reconnecting, back shortly". All 4 locales. T2 Step 8b.
- **R21 (owner 2026-11-29) — operator pick beats the title claim (I19 b):** at a major break the planner takes a live
  Play-next choice first (today's branch, `lib/sponsor-plan.ts:322-336`), then the title claim, then the rotation. T4
  Step 5.
- **R22 (owner 2026-11-29) — player names:** every player name the cricket design draws (strip, batter card, over
  card's bowler and partnership) is initial + surname ("R. Okafor"); team names stay full and follow the long-name FIT
  rule of mock v5 §5 (shrink to 75 % of normal size, then one line with an ellipsis). T6a (`initialSurname`), T6b.
- **R23 (owner 2026-11-29) — the sponsor banner grows:** cricket's title and gold banners size to the sponsor name up to
  the declared `sponsorSlots.banner` box (the box is the maximum, so every geometry sweep still holds), then FIT to
  75 %, then ellipsis. The lower third and the chip keep their boxes and FIT. The legacy bug's banner is unchanged
  until its sport's own design (R4). T6b.
- **The batter card keys on batting order, not person ids (P3, N7, I20):** the wire carries no `PersonId` (consent,
  `lib/overlay-cricket.ts:61-68`), so T5 projects the engine's `BattingLine.order` (installed
  `scorecard-types.d.ts:6-7`; arrival order at the crease, append-only per innings: engine source v10.0.4
  `src/sports/cricket/scorecard.ts:413-421` on each ball, `:860-863` for a batter seated by the last ball's wicket) and
  the live innings' index. The card's identity is synthetic and stable, like the over card's (`endOfOverSeq`,
  `lib/overlay-end-of-over.ts:53-55`), so a re-sent state or the next ball never re-queues it. A page mounted with no
  live innings (pre-match, the innings break) takes the baseline `{ inningsIndex: -1, maxOrder: 0 }`, as the over card's
  `CLOSED_OVER_BASELINE_NONE` does (`overlay-end-of-over.ts:25`; r4-m4).
- **One token mint for both transports (I-4):** 4b's channel connector takes its mint as a dependency
  (`OverlayChannelDeps.mint`, `live/overlay-live-transport.ts:45-49` at `4bdcec9f9f`), and the browser default
  destructures only `{ fixtureId, overlayKey }` (`:155-160`, the mint `:156`). Widening the target with `relay` would still compile and
  silently drop it, so a compositor would mint on the keyless door (403 without `realtime`) and, with no poll, freeze.
  T2 replaces that lambda with ONE exported `mintOverlayToken(target)` that both the real transport and the e2e bridge
  call, so CI e2e drives the real mint, and unit-tests it per host over 4b's fake.
- **Group 2 data (R18) rides in this plan as wire only (T5b):** the serving side for badminton, table tennis and
  volleyball, tennis's points pinned where they already ride (F13), and one client reader. No group 2 visuals; the
  consumer is the group 2 design plan (R19), owed in the E2E ledger.
- **Realtime in CI e2e (C1): an e2e realtime bridge**, see T2 Step 0b. It proves the real PRODUCER (`broadcast()`),
  the real token route, the real MINT (I-4) and the real HOOK; it replaces the real TRANSPORT, which is proven by a
  unit test on shared constants and by T9's staging check (N4).
- **Design-declared kinds (N6):** `SportDesign.draws` lists the `OnAirItem` kinds a design draws; the core stages only
  those. The legacy bug declares `moment`, `toss`, `over-card`, `sponsor`; cricket declares all six.
- **R26 (owner 2026-11-30) — the Overlay preview card, on two surfaces only.** The picker becomes a card with no choice
  in it: title "Overlay preview", the line "Design follows the sport ({sport})", six scene chips (Live · Break · Starting
  soon · Reconnecting · Result · Stream ended) and one frame drawn through `OverlayPreview`. It mounts on the match
  panel's OBS overlay tab (`panel.tsx:399`) and the club Streaming page (`stream-club-score.tsx`, mounted at
  `app/o/[orgSlug]/streaming/page.tsx:126-136`); the Phone tab gets nothing (`panel.tsx:274` goes, F17). Calls made
  here: (a) each surface draws as viewers see it on ITS host — the OBS tab as `browser`, the club page as `phone`,
  because after Stage A every club stream is drawn by the phone (`STAGE_A_START_MODE`, F17). Both are see-through
  (R20) and both carry the score Reconnecting line (R28); the card paints a fixed stand-in camera behind the frame (the
  picker's CSS gradient, `stream-template-picker.tsx`), so see-through reads as see-through. (b) The data: the club page
  keeps today's sample match (`server/stream-club-score.ts`: `CLUB_PREVIEW_SIDES`, engine-folded gallery snapshots)
  and its sport switch (`club-score-sports`), widened from `live` to the gallery's three states (`warming`, `live`,
  `ended`, `gallery-snapshots.ts:283,299`); the OBS tab draws THIS fixture's aired names over the same sport's gallery
  states, so every chip has something to draw on a fixture that has not started. (c) The mock's strings
  (`~/seazn-artifacts/2026-11-29_stream-menu-overlay-preview_smp29f02/index.html`, §6 "Strings") are used as written:
  its New list (with `streaming.club.preview.sample`), its Value change (`streaming.club.sub` re-valued, not deleted),
  its Reused list (`stream.scene.reconnecting` among them) and its Deleted list (40 keys). (d) **The club page follows
  the mock in data too (I5-6):** a SAMPLE match with SAMPLE sponsors — `CLUB_PREVIEW_SPONSORS`, typed beside
  `CLUB_PREVIEW_SIDES` in the sample-match source (`server/stream-club-score.ts:21-25`), the mock's made-up four
  (Northstar title, Kestrel Tyres gold, Bluemill silver, Orchard Cafe partner), with no logo and NO short code (a
  made-up code could resolve to a real sponsor's `/s/<code>` link) — under the note `streaming.club.preview.sample`, and
  no sponsors hint (that hint points at the org's own roster, which the club page does not read). The match panel's OBS
  tab is the reverse: the org's real on-stream sponsors and the hint, no sample note. T7.
- **R27 (owner 2026-11-30) — no Score timing.** Split by blast radius: T7 removes every timing CONTROL with the picker,
  because both sit in one component tree (`panel.tsx:217-300`'s editor holds the picker and `ScoreTiming` together, and
  the club page's section holds both) — splitting them by ruling would build a timing-only editor only to delete it.
  T7b removes the stored DATA: its own migration, the session-create rule, three API schemas, OpenAPI and a route, and a
  cross-repo question. Kept on purpose: `fixture_stream_sessions.overlay_delay_ms` and relay-job.v1's `overlayDelayMs` /
  `delay=` (the compositor refuses a session whose URL lacks `delay=`, `streaming.ts:755-779`), now always
  `overlayDelayDefaultMs(court)` — the only source, its values provisional until the C11 re-measure (F16); the relay
  and compositor delay is the seazn-hosted session's, so T7b messages it before building (Step 0);
  `StreamSessionCurrent.overlay.delayMs` (a cross-repo read, like `themeId`); and
  the OBS operator's hand-typed `?delay=` (no control writes it and nothing stores it — named in the PR body so the owner
  can rule it out too).
- **R29 (owner 2026-11-30) — the sponsor roster nudge sits in T2, not T4.** By dependency: it needs only today's
  `broadcast()` (`lib/realtime.ts:93`) and a fixture-topic message, its proof needs T2's bridge, and T2 is the task that
  removes the poll the roster change rode, so T2 carries the fix with the regression (Step 5a).
- **The sponsor nudge is its OWN event, heard by overlays only (I5-3; orchestrator's call 2026-11-30).** A
  `state_changed` nudge would also reach every scorer pad (`components/v2/scorepad/use-fixture-stream.ts:64`) and every
  match-centre viewer (`components/public-site/match-centre/use-live-fixture.ts:329`) on the same `fixture:<id>`
  channel, and both re-read on any `state_changed` — a drag-reorder would re-read every pad and spectator of every live
  fixture of the org. So the nudge sends `SPONSORS_CHANGED_EVENT = "sponsors_changed"` (snake case, as the house's
  fixture-topic events are: `state_changed`, `board_state`, `lobby_changed`, `room_state`; `lib/realtime.ts:168,473,
  517,527`), declared in the client-safe `lib/realtime-events.ts` (P2) beside `FIXTURE_CHANGED_EVENT`, built by a new
  `sponsorsMessage(fixtureId)` beside `fixtureMessage`; only the two overlay transports listen for it, each mapping it to
  `on.changed`. `FixtureUpdateReason` is NOT widened. Broadcast routes by event, so the pads and the match centre never
  receive it; a unit test proves both halves (T2 Step 5a).
- **The sponsor rotation switch nudges too (I5-2; orchestrator's call):** `putStreamSettings`
  (`server/sponsors/stream-settings.ts:64-83`, route `app/api/v1/orgs/[id]/sponsor-stream-settings/route.ts:19`) writes
  the `enabled`/`frequency` the overlay's plan reads (`server/sponsors/assign.ts:78-85`; off → no plan, `:268`), and it
  never calls `expirePublicSponsors` (the public page does not read it), so a nudge hung there would miss it. R29's
  ruling, applied to a sponsor SETTINGS write; named so in the PR body.
- **R40 (owner 2026-11-30, "Make sure that undo works in all sport event") — the retract guard, and what undo does to
  every effect this plan creates.**
  - **The retract guard (T3; fixes P17 (a)–(c), round 9; rebuilt in round 10 for r7-I2 and r7-I3; SIMPLIFIED in
    round 11 for r8-I1–r8-I3, the coordinator's ruling).** Two kinds of id sit in the queue's `seen`, and only one of
    them ever needs forgetting. The rule, in full:
    1. **A LEDGER id is never forgotten.** This covers every moment whose own `seq` is the ledger seq that raised it:
       score slabs (`momentsFor`), break sponsors (`<seq>:sponsor.<kind>`, whose grammar is
       `lib/sponsor-moment-id.ts`, re-exported at `lib/sponsor-plan.ts:140`), the innings card
       (its break's seq, T5), and any such id a later producer adds. It stays in `seen` for the page's life. A voided
       event never returns (`scoring.ts:588-594`) and a redo is a new seq (P18), so a forgotten ledger id could only
       re-air the same finished moment (round 11 premises). This is today's sponsor rule (`moment-queue.ts:254`) made
       general. No read is consulted, so no empty, fallen-back or stale window can prove anything about a ledger id.
    2. **A POSITION id is forgotten only when its position falls below it.** A moment whose `seq` is synthetic carries
       `retractBy: PositionProducer`. It is forgotten (from `seen` and from the state's `retractBy`) on a read whose
       position for that producer is a number BELOW the id's seq (`isProvenUndone`; the only test it now makes).
       `null` is no evidence and never
       proves anything: either the producer's source fell back on this read, or it has nothing to show (no closed over,
       the innings break). The positions:
       - `endOfOver` = `endOfOverSeq(lastClosedOver)` (T3). T5 adds `(cricketLive.inningsIndex + 1) * 1_000` for a live
         innings with no complete over.
       - `batterCard` = `(inningsIndex + 1) * 1_000 + max(order)` over the live pair (T5; null until then, and at a
         break).
       - `toss` = 0 while the read carries `cricketToss`; `TOSS_ABSENT` (−1) when the cricket bundle is known and carries
         none; `null` when the bundle fell back (r8-m7).

       A position falls when a scoring event is undone, in order or not. The one fall without an undo is a retired
       batter's return (round 11 premises). In the common shapes the card it forgets belongs to a batter who is out.
       After two retirements a card can re-air (r8-m8; skip-rare, and T5 pins what happens).

       **Registering a position producer (the groups plans; group 3):** it registers in ONE table, T3's `POSITION_OF`
       (`lib/overlay-incoming.ts`). The table is typed per member, so tsc refuses a member without an arm. The guard's
       exported names keep round 10's where the meaning holds (`isProvenUndone`, `stageRead`, `MomentRead`, `retractBy`,
       `TOSS_ABSENT`, `readKey`), so the groups plans' references still resolve. `isProvenUndone` now has ONE branch,
       the position test, and its `by` is required. Registration takes three things:
       - a member of `PositionProducer` (`lib/overlay-moments.ts`);
       - its arm in `POSITION_OF`, which names the source it reads (`sourceOf`) and its live position (`of`) —
         `stageRead` nulls the position itself whenever that source fell back, so no arm can forget to;
       - its producer stamps `retractBy` and `source` on the moment.

       T3's `position-producers.test.ts` then covers the new member with no new test code. A ledger-keyed id (MATCH WON
       on `decidedSeq`, a period result on its own event's seq) registers NOTHING: rule 1 already covers it, and the
       groups plans' rows that relied on round 10's ledger branch (a re-entry killed by `isProvenUndone → true`) are
       killed by T3's forget-ledger mutant instead. Carrom's BOARD n, if the
       owner makes it position-keyed, registers the same way (group 3's plan). The groups plan's G1 generic toss
       replaces the `toss` arm, and its `sourceOf` answers per sport. For that, `stageRead(d, sportKey)` and both arm
       functions (`sourceOf(d, sportKey)`, `of(d, sportKey)`) take the page's `sportKey` from T3 on (round 12; the
       groups plan's P26). T3's three arms ignore it, so `POSITION_OF.toss` stays cricket-only until G1.
    3. **What pulls (the trigger, stated exactly).** On every applied read, an id that is QUEUED or ON AIR and absent
       from the stage's list is dropped or pulled — today's trigger (`moment-queue.ts:251-253`) — **only if the source
       that produces it is known on that read** (`read.known[momentSource(m)]`, where `momentSource(m)` is
       `m.source ?? "window"`). If its source fell back, the id stays where it is: queued stays queued, and on air keeps
       its hold.
       - A FALSE EMPTY WINDOW — `recent: []` after the window build threw — pulls NOTHING: the read names `"window"` in
         `fellBack`, and every slab's source is the window.
       - A fold that fell back names `"fold"`, which makes every source unknown, so `sync` returns `state` unchanged.
       - A pull never forgets a ledger id (rule 1). A position id leaves `seen` only by rule 2.
       - On a known read, an absence that is not an undo still pulls, as today, and can never replay: a slab aged out of
         the window, the toss under a match card, the previous over's card when the next over closes, sponsors switched
         off (`assign.ts:268`).
       - **A voided item that is QUEUED when its own source falls back is not dropped (r9-m2).** The queue still
         advances, so the item is promoted and airs in full unless a known read lands first. Reads are event-driven:
         `changed`, a rejoin, the nudge, and a heartbeat retry only in `loading` or `stale`. So in a quiet spell the
         next known read can be a ball away, and an on-air item runs its own hold (slab 2 s, over card 5 s, batter card
         6 s, innings card 10 s, sponsor 8 s or 15 s). Accepted under R40: it is an error path, the alternative is what
         replayed, and rule 1 still keeps it from ever airing twice. T3's C6 pins it.
       - **What a kept item SHOWS (r9-I1; the coordinator's ruling, round 12): sticky last-good, per item.** An item
         kept on air across a fallback stays VISIBLE until its hold ends, and its airing is never ended early by the
         fallback.
         - The face of an item that is not carried on the moment is drawn from its source's LAST GOOD data, never from
           the read that fell back. T3's `nextFaces` keeps, per source, the data of the last presented snapshot whose
           source was known: `StageFaces.plan` (the plan) and `StageFaces.cricket` (the cricket snapshot).
         - The core draws from it: `onAirOf(current, faces.plan)` for a sponsor, T4's title lockup from `faces.plan`,
           and T6b's batter card line and innings card TARGET from `faces.cricket`.
         - Faces never come from the read that fell back, so the frame cannot lose a kept item's face. The over card,
           slabs and the toss carry their own payload and need none.
         - So the compositor's proof of play stays honest. Its lines come from the queue (`sponsorQueueLines`,
           `lib/overlay-compositor.ts:250-285`), and a kept sponsor is now both drawn and logged, START at promotion and
           END `cutShort: false`: one full row for a card viewers saw.
         - A REAL undo still pulls. On the next KNOWN read the card is absent from the plan, so it goes `out`, its END
           line says `cutShort: true`, and the row is `cut_short` (T3 C4's pair; T4; RP11).
         - Every sponsor queued or on air is in `faces.plan`. A known read without it pulls it (this rule), and none
           enters from a read whose plan is unknown: `stageIncoming` stages no sponsor from such a read, the same
           null-source rule as rule 7's cards. A plan that fell back answers `sponsorPlan: null` anyway, but a FOLD
           fallback makes the plan unknown while the loader may still answer one, so the rule is stated, not assumed.
           The next known read stages it. Both halves are guards: T3's C1 reaches the staging rule (a fold fallback
           whose answer carries a new break's airing → nothing staged; the next known read → it holds once), and
           `onAirOf` answers null for a card `faces.plan` lacks (today's "draws nothing", `overlay-stage.tsx:349-357`),
           which T6b's `nothing for a card missing from the plan` reaches.
         - **The interface choice, for every later design:** a card whose face is read from the frame must read it from
           `frame.faces`, never `frame.live`. A design that reads a card's face from `frame.live` reintroduces r9-I1 on
           every fallback. The groups plans' period cards inherit this.
    4. **Which source each item reads, and how a read says it fell back.** `MomentRead.known` holds one bit per loader
       source: `OverlaySource = "fold" | "window" | "cricket" | "plan"`.
       - The bits come from ONE wire field, `OverlayLiveData.fellBack?: readonly OverlaySource[]` (absent means nothing
         fell back). The loader writes it, and nothing else does. `"fold"` makes all four unknown.
       - `recent` stays always set by the loader, and `project.ts:203-206` keeps its comment. A `recent` that is absent
         — which happens only on the panel's row seed, `live-score-data.ts:103-107` — reads as `"window"` unknown.
       - Each moment names its source in `OverlayMoment.source`. Absent means `"window"`, following the `priority`
         precedent at `lib/overlay-moments.ts:58-59`. Slabs are `"window"`; the over card, the toss and T5's batter and
         innings cards are `"cricket"`; sponsors are `"plan"`.

       The loader's catch sites, each classified. T3 Step 3 re-greps `log.(warn|error)` on the path and classifies
       every hit the same way:

       | Catch | Site | Marks |
       |---|---|---|
       | the fold threw | `load.ts:169-175` | `fold` |
       | an unassigned entrant (unreachable: the fold throws first, `fold.ts:142-147`) | `load.ts:207` | `window` |
       | the window build threw | `load.ts:208-214` | `window` |
       | the derived replay stopped (`complete: false`: set-won and point-state lost) | `recent.ts:538-544` | `window`, and `plan` (`breaksComplete` follows it, `:545`) |
       | the natural breaks stopped (`breaksComplete: false` on a folded read) | `recent.ts:507-513` | `plan` |
       | the cricket cfg did not parse | `recent.ts:636-640` | `cricket` |
       | the cricket scorecard threw | `recent.ts:658-661` | `cricket` |
       | the planner refused its input (answers `undefined` after T3; "rotation off" stays `null`) | `assign.ts:322-326` | `plan` |
       | the plan threw | `load.ts:302-305` | `plan` |
       | names unresolved; a short code unminted | `load.ts:252-255`; `assign.ts:208-210` | nothing: no id changes |

       Each of the eight live sites (every row but `:207`, unreachable, and the last, which marks nothing) is reached
       by one named loader row, L1–L8 in T3's `load-fell-back.test.ts`, and each mark has its own mutant (r9-I2).

       The gate is per source because one bit would be wrong. A fixture whose cricket cfg never parses would be unknown
       on every read, and no undo would ever pull its slabs (round 11 premises). The same argument applies inside
       `window`: a replay refusal at seq k recurs on every read of that key, so a fixture with a persistent
       `complete: false` never has its slabs pulled. That is accepted (an engine refusal, rare, and it never replays;
       r9-m7, row 38).
    5. **A staler read never reaches the stage** (T2's drop, KEPT). `useOverlayLive` drops a read whose `lastSeq`
       (null ≡ 0) is below the highest it has applied, seeded from the server-rendered read (`seedLastSeq`). The drop is
       still earned under rule 1: a stale read's list and positions are OLDER. Without the drop, rule 3 would pull newer
       items, and rule 2 would forget position ids that a fresher read then re-airs. `last_seq` never legitimately falls
       (round 10 premises), so this drops no news. A read with an EQUAL `lastSeq` is applied, which is sound because of
       rule 6:
    6. **The fold is bounded at its key (r8-I3).** `cachedFold` folds only `seq ≤ lastSeq` (`load.ts:125-148`; cache
       keys `-v6`). So every machine serves the same window, positions and breaks for one `lastSeq`, including behind the
       public door's lagging doc. That door's window can no longer run ahead of its own score.
    7. **Baselines survive a fallback at mount (r8-I2), and they follow a fall (r7-m1).** T3's `nextBaselines` holds
       them; the core calls it on the mount snapshot (`props.initial`), then on each presented snapshot.
       - `momentBaseline` is the mount snapshot's `lastSeq` (null ≡ 0). That is the ROW's `last_seq`
         (`server/overlay/project.ts:227`), which no fold, window or cricket fallback touches, and under rule 6 every
         slab at or below it was folded before the page mounted. Round 10 took `maxSeq(initial.recent)`
         (`overlay-stage.tsx:271`), which an empty or fallen-back window made 0, so a page that mounted on a fallback
         aired the whole window on recovery. It never moves: a redo is a new seq above it.
       - `closedOverBaseline` (T3) and the batter baseline (T5) are taken from the first snapshot whose CRICKET source is
         known: the mount's if it is. Until then `stageIncoming` stages no card from that source (null, the
         `awaitingDelay` precedent, `lib/overlay-incoming.ts:45`). The cost is that an over closing between such a mount
         and the first known read airs no card. That is accepted: the alternative is a card for an over that closed
         before the page existed.
       - A position baseline is LOWERED when a known read's position falls below it (`lowerClosedOverBaseline`; T5's
         `lowerBatterCardBaseline`), so a redo of an over or wicket that closed before the mount airs once.
       - On the public door the mount's `lastSeq` is the cached doc's, up to 30 s behind (`load.ts:280-281`). A slab
         for an event the doc had not reached yet airs when the doc does, together with the score that contains it.
    8. **The toss (r7-m6, r8-m7, r8-m5).** A toss hidden by a match card, or by scoring starting, is absent from the
       list but its position stays 0. It is not forgotten, so a toss that aired is not re-aired after a Reconnecting
       scene (today's `sync` forgot it). An undone toss (`cricketToss` gone, on a known cricket bundle) falls to
       `TOSS_ABSENT` and is forgotten, and a re-recorded toss airs once. That fall can arrive with the list unchanged
       (the toss still hidden), so the hook's `sync` keys on `incomingKey` + `readKey(read)`: every new ledger position
       runs `sync`. **`readKey` also carries the read's unknown sources (r9-m1):**
       `` `${lastSeq ?? 0}|${unknown sources, in `OverlaySource` order}` ``. A recovery read at an EQUAL `lastSeq` with
       an unchanged list therefore still runs `sync` — for example, the `sponsors_changed` nudge's read after a
       plan-fallback read that carried the undo of a sponsor's break. Without that, the kept card would finish its hold.
    9. **A corrected event is the SAME moment (R56, owner 2026-11-30; round 14).** The atomic Correct (R55: its own PR,
       `fix/atomic-correct`, outside the overlay plans) voids the old event and records its replacement in ONE
       transaction, and the replacement carries a link to the event it replaces: `score_events.replaces_event_id` (uuid,
       nullable, FK to `score_events(id)`, on the replacement row only, outside the hash chain; the gate is met: #1333
       merged `30c1dd8713`). The void sits at tip+1 and the replacement at tip+2. Before R55 a Correct was two
       requests, so every reader saw both events for a round trip (R55's probe: 15 of 15), and the replacement's new seq
       made a new id that aired again.
       - **ONE root function, in the LOADER** (`server/overlay/recent.ts`, inside the bounded fold's cache):
         `correctionRootOf(envelopes)` follows `replaces_event_id` (an event id, mapped to that event's seq) over the
         bounded ledger until an event that replaces nothing, so a correction of a correction lands on the original.
         Every seq a moment or a server key is derived from goes through it, at the place that key is minted, never in
         the client:
         - **the window:** each `RecentEvent` (`lib/overlay-recent-types.ts:104`) gains `rootSeq?: number`, absent when
           it equals `seq` (the client's `momentsFor` reads it, below);
         - **the break and its sponsor-assignment key** (asked by the groups plan's round 7, `a42ada7dd9`): a
           natural break opened by a replacement takes its ROOT's seq in `replayDerived` (`recent.ts:504-513`), BEFORE
           the planner sees it (`load.ts:284-306` → `loadFixtureSponsorPlan` → `assign.ts`). So the break id, the
           sponsor's moment id (`${seq}:sponsor.<kind>`; `lib/sponsor-moment-id.ts` untouched, only the seq fed to it
           changes), `sponsor_assignments.moment_id` and the innings card's id stay the original break's, and the
           planner writes no second assignment. The projector (`server/overlay/project.ts`) passes the seq through
           and maps nothing;
         - **`decidedSeq`** (the same request): the groups plan's G2 computes it in `replayDerived` too (groups plan
           `:1092`), and it MUST pass the deciding event's seq through `correctionRootOf`, so MATCH WON keyed on
           `decidedSeq` keeps its id when the deciding event is corrected. `decidedSeq` is G2's field; T3 owns the
           function and proves it on a cricket deciding ball (`load-corrected-root.test.ts` LC5), and G2's own row
           proves the wiring.
         - A key minted anywhere else from a ledger seq is a defect: T3 Step 3's sweep greps for them.
       - **`momentsFor` keys each moment by the root** (`lib/overlay-moments.ts:449`): every rule reads the event as
         `{ ...ev, seq: ev.rootSeq ?? ev.seq }`, and `sinceSeq` is compared with the root too, so the correction of an
         event at or before the mount baseline stages nothing. Position ids (over card, batter card, toss) need nothing:
         a Correct that keeps the over closed and the batter in leaves the position where it was.
       - So rules 1–3, over the slot ids below, give R56. Finished → the id stays seen and never re-airs. Queued →
         the id is still listed, so the item keeps its place. On air → the id is still listed, so it is not pulled.
       - **The face updates silently.** `sync` swaps a kept id's moment (queued or current) for the list's when its
         face differs (`faceKey(m)`: kind, headline, tone and payload), keeping `phase`, the hold's start and the
         queue order: no new `hold`, no `out`, no second start line. Faces drawn from `frame.faces` (the batter card's
         line,
         the innings card's TARGET, a sponsor's card) follow through `nextFaces` on the same read. An unchanged face
         returns the same state object, so C1's same-object row stands.
       - **A correction that changes the KIND never re-airs either (R58, owner 2026-11-30, spec `7b130f36e9`, Q12;
         round 15, overruling round 14's "the new kind airs once"; the slot design from groups round 8,
         `cc38e2788c`).** Today's ledger id is `${seq}:${kind}` (`momentIdOf`, `moment-queue.ts:133`), so a FOUR
         corrected to a SIX is a new id and airs. The id cannot be the root alone either, because one event raises
         several moments (a ball and a milestone; a goal and MATCH WON).
         - **The id is `${rootSeq}:${slot}`.** The slot is the moment's FAMILY, stable across a kind change. Each
           moment rule DECLARES its slot next to the rule: `momentRule(slot, fn)` gives `MomentRule` a `slot`.
           At `cb03490fcc` the rules and their slots are: `ball` (FOUR, SIX and the wicket; a dot raises nothing),
           `goal`, `card`, `penalty`, `ace`, `pointState` and `setWon`. A milestone keeps its own slot, and the match
           outcome is `outcome` for WON, DRAW and TIED (the groups plans declare theirs).
         - `momentsFor` stamps `slot` on every moment it emits: the rule's slot on element 0, `${slot}.bis` on
           cricket's `doubleBeat` second beat (`overlay-moments.ts:147-150`), and `${slot}.${i}` on any later element.
           `momentIdOf` becomes `` `${m.seq}:${m.slot ?? m.kind}` ``.
         - The slot sweep (`lib/__tests__/moment-slots.test.ts`) proves every rule in `MOMENT_RULES`, for every
           sport, declares a non-empty slot. It also proves the slots one event can reach (its type's rule plus the
           derived rules) are distinct. It is counted from the table, and 0 checked is a failure.
         - For an uncorrected event slot and kind are one-to-one, so rules 1–8 keep their effect.
         - **On air:** the listed moment with the current id swaps in as its face, the kind included, within the same
           hold. There is one `hold` and no `out`, and the face reads SIX.
         - **Finished:** the id is seen, so nothing airs. The score box and the tables show the corrected total,
           because they read the fold, not the queue.
         - **Queued:** the item keeps its place and airs once as the NEW kind.
         - **A correction that leaves no moment** (a FOUR corrected to three runs) leaves the id unlisted. On air it
           is pulled (rule 3); finished, it stays finished.
         - **caught → bowled** keeps the kind `wicket` (the method is in the line, `overlay-moments.ts:156-176`), so it
           is I1's face-only swap. The groups plans state their own kind changes (goal → own goal).
       - **Stored ids: none changes shape (asked by groups round 8).** The `momentIdOf` consumers are:
         - the moment queue (`moment-queue.ts:133-135`: `seen`, the queue, `data-onair`, the recorder's logs) and
           T3's retract guard. Both are in memory only. Ledger moment ids there change from `s:four` to `s:ball`, and
           T3 Step 3 updates every test literal.
         - the airings and assignments: `sponsor_airings.moment_id`, `sponsor_airing_frames`,
           `sponsor_assignments.moment_id`, and the operator log's `skip_moment_id` (`lib/sponsor-plan.ts:96`). These
           are sponsor moments, which carry no slot, so they stay `${seq}:sponsor.<break>`. `lib/sponsor-moment-id.ts`
           is untouched, and the guard at `overlay-moments.ts:90` plus the parity row MS3 pin it.
         - The slot is computed in the browser (`momentsFor` runs in `lib/overlay-incoming.ts:46`; the admin gallery
           at `overlay-gallery.tsx:84`) and is never cached, so the slot owes no cache key bump. Round 14's `rootSeq`
           already owes one.
       - **The sponsor break's kind is frozen at the root, for a SAME-SIZE change only (group 3 round 7,
         `955bb8a75b`; R60 and R60a, spec `c933be7724`; round 16).** `sponsorMomentId` embeds the break KIND. A
         correction that changes which break its event opens would mint `${root}:sponsor.<new>`, and the planner would
         then mark the old row undone and write a SECOND assignment (`planSponsors`, `lib/sponsor-plan.ts:271-273`).
         - **Call: the root's first break kind is frozen unless the change is minor → major; the write is not deduped
           on the root seq.** A minor corrected to another minor, a major to another major, or a major to a minor is
           the same break. In the major → minor case the bigger break already aired at that moment, so there is one
           assignment and no new airing (round 17; R60a as updated, the coordinator's reading).
         - **A size change is a NEW break (R60a, the coordinator's reading of R60, as group 3 round 8 `d10185926b`
           H9u does).** A correction that turns the event's break from minor into MAJOR (a cricket ball that now ends
           an innings; carrom's board that now closes the game) opens a break that did not exist before. It airs once,
           with its own assignment, and its sponsor id carries the NEW kind. The old minor is undone like any other
           (kept if it aired, deleted if not). Only minor → major and a genuinely new break air once. The PR body
           states this reading, major → minor frozen included.
         - The loader marks a break opened by a replacement `corrected: true` (`BreakOpened`, beside round 14's root
           seq).
         - In `planSponsors`, before `live` and `undone` are computed, a corrected break at seq s whose id matches no
           stored row at s takes the id and kind of the stored row at s that matches no live break AND is not smaller
           (the same size, or a stored MAJOR for a live minor; each kind's size from the sport's own `breakSizeOf`
           declaration), paired one to one in list
           order (live breaks as `opensAt` lists them, stored rows by `position`). So the stored row is live, it is not
           undone, and no new row is planned.
         - **A break with nothing to pair is new (R60, owner 2026-11-30, Q13):** a break the corrected event opens
           that did not exist before (nothing unpaired at s, or nothing of its size) airs once with one assignment. It
           is a new fact, not a re-air.
         - **Reason:** one id end to end. The client's `seen`, `sponsor_airings`' `on conflict (session_id,
           moment_id)` and the report's join all already dedupe on it, so R58's "finished → nothing airs" holds on
           screen and in the tables.
         - A dedupe on `(session, rootSeq)` would stop the second ROW only. The plan would still carry the new id,
           so the client would air a finished card again. It would also need a new unique index, and it would merge
           the several breaks one seq can open (`opensAt` returns a list, `recent.ts:504-505`; `busy` assigns each).
       - **A position-keyed moment can carry a root (group 3 round 7, item 2).** `momentIdOf` reads only `seq` and
         `slot ?? kind`. So a position moment whose producer sets `seq` to the root (from `correctionRootOf`) and a
         `slot` (carrom's BOARD n under group 3's H5: `board`) gets the id `${root}:board`. A kind change keeps that
         id, and its retraction still reads `retractBy` (rules 4–8). A corrected GAME n WON resolves through the same
         root, to `${root}:<its slot>`. The API is `OverlayMoment.slot` with `momentIdOf`; no further field is owed.
         Block I's I9 proves it.
       - The gate is met (#1333 merged `30c1dd8713`): T3's Correct rows are built with the rest of T3. T3 Step 0 re-pins
         the loader's read path for `replaces_event_id`; a read path without it is a hand-back, never a `.skip` or
         `.todo`.

    **What round 11 deletes, and why.**
    - Round 10's ledger span test (`seq ∉ seqs && (!full || seq ≥ min(seqs))`) and `MomentRead.ledger`, with `seqs`
      and `full`.
    - The `{ known: false }` union arm, with its claim that the list "is empty by construction" (false for every catch
      but the fold's, r8-I1).
    - Round 10's carrier, which omitted `recent`. One field now names every source that fell back.
    - The sponsor exemption as a special case: rule 1 subsumes it.

    **What it keeps, and why.**
    - The stale drop (rule 5): positions and pulls still read the list.
    - The unknown typing, now per source (rules 3–4): a fallback must pull and forget nothing.
    - `readKey` (rule 8), with the unknown sources added in round 12.
    - Round 12 adds `nextFaces` (rule 3's sticky last-good) and `sportKey` on `stageRead` and its arms.
    - The baselines' lowering (rule 7).

    **The seen-set's bound.** `seen`, and `retractBy` ⊆ `seen`, live in the stage's reducer: `INITIAL` on every mount
    (`use-moment-queue.ts:52`), one page per fixture. So the set is per page-load and per fixture. It holds at most the
    ids that fixture's ledger can raise, which is linear in that ledger:
    - a constant few per module event (`momentsFor` tries three candidates per event, `lib/overlay-moments.ts:462-466`,
      each with at most a `.bis` beat);
    - one per break sponsor, and one innings card per innings;
    - one per closed over, batter arrival and toss, doubled for the bug's `.bis` beats.

    A T20 of about 300 events stays under about 1 000 short strings, and a multi-day Test of about 3 000 events under a
    few thousand. Nothing carries across fixtures or reloads. The cost per read: `seen` is a `string[]`
    (`moment-queue.ts:59`) rebuilt into a `Set` on each `enqueue` (`:337`), which round 11 dispatches on every new
    `lastSeq`. That is O(|seen|) per read, under a millisecond at those sizes (r9-m8).
  - **Review-7's, review-8's and review-9's attempted breaks under the round-11 rule as amended in round 12** (each
    re-run by reading `cb03490fcc`; T3 runs them; rows 17–27 are review-8's, 28–30 round 11's own, 31–38 review-9's,
    and 39 round 12's own):

    | # | Sequence | Rounds 11–12 |
    |---|---|---|
    | 1 | mount on a full window (baseline 20), undo 20, re-record at 22 | holds: the slab at 22 is a new seq above the baseline, so it airs once. If 20 closed over n, `endOfOver` falls below the mount baseline, which lowers (rule 7), so the re-bowled over n's card airs once, then its sponsor |
    | 2 | P17 (a): a FOUR ages out, the newest is undone (or a mid-window activity Void), and the FOUR re-enters | holds: a ledger id is never forgotten (rule 1), with no window arithmetic at all |
    | 3 | undo, then a new event at the same position | holds: the slab's new seq airs once; the over card's position falls, so it is forgotten, re-closed, and airs once. If the undo and redo land in ONE presented frame (one compositor `DRAIN_MS`, or one rejoin read), the card's id never leaves the list and is not re-aired, while the redo's break sponsor (a new seq) airs alone, with no card in front (r8-m9; pinned on T3's real path) |
    | 4 | two undos, separate or coalesced | holds: each absent item is pulled on its known read, and each fallen position is forgotten |
    | 5 | a void of an event never seen | holds: nothing was seen; a pre-mount fall lowers a baseline (rule 7) |
    | 6 | activity Void of over 3's closing ball 40 after a wide at 41, then a legal ball at 43 | holds: `endOfOver` goes 1003 → 1002, so `1003:endOfOver` (and `.bis`) is pulled and forgotten, and the re-closed over 3's card airs once. `40:sponsor.over_end` leaves the known plan, so it is dropped or pulled, and kept seen (it cannot return). The redo's `43:sponsor.over_end` airs once, after the card |
    | 7 | a sponsor id against a moment id | holds: both are ledger ids under one rule, never forgotten; the exemption is now rule 1 |
    | 8 | fold failure mid-match, then recovery | holds: `fellBack: ["fold"]` makes every source unknown, so `sync` returns `state`; recovery airs what was missed, once |
    | 9 | over card, newest-first undo | holds: the position falls, and the card is pulled and forgotten. Over n − 1's card, present again, is still seen (its position equals its seq) |
    | 10 | batter card, undone in order or by the activity Void | holds: `batterCard` falls with the scorecard however the wicket left; the previous arrival's card stays seen; null at the break |
    | 11 | a staler read after a fresher one | holds: dropped by `useOverlayLive` (rule 5) |
    | 12 | reconnect, the rejoin read coalescing what was missed | holds: a voided item still queued is pulled on the known rejoin read. No ledger id is forgotten, so nothing replays. An undo and a redo both inside the gap are row 3's one-frame case (r8-m9) |
    | 13 | re-mount mid-match | holds when the mount read is known, and now on an unknown one too (row 18) |
    | 14 | toss hidden by a match card; the toss undone | holds, changed from today (r7-m6): not re-aired after the card. Undone, it falls to `TOSS_ABSENT` and is forgotten; re-recorded, it airs once (row 27 covers the unchanged-list case) |
    | 15 | a stored tip updated only on change | moot: no tip is stored |
    | 16 | a null sponsor plan, then the plan back | holds: "rotation off" (`null`, a KNOWN read) pulls a card on air, as today: `out`, END `cutShort: true`, one `cut_short` row, kept seen, never re-aired. A planner failure or a thrown plan (`fellBack: ["plan"]`) pulls nothing, and the card stays VISIBLE, drawn from `faces.plan` until its hold ends, logged START and END `cutShort: false`: one full row for a card that was seen (round 12, r9-I1; T3 C4 and RP11, T4) |
    | 17 | an undo whose raising event is outside the window | holds: no ledger id is tested against a window. A position id follows its fall; if re-bucketing leaves the position unchanged, the card stays finished, not replayed |
    | 18 | the server render's fold fails at mount; the first client read recovers (r8-I2) | holds (was: broke): `momentBaseline` is the mount's ROW `lastSeq`, which the fold's failure does not touch, and `closedOverBaseline` waits for the first cricket-known read (rule 7), so nothing at or below either airs |
    | 19 | reconnect after an out-of-order void and a redo, both while away | holds: card 1003 is present and seen (the carve-out); `40:` is pulled if still queued, and kept seen; the redo's `43:` sponsor airs with no card in front (r8-m9) |
    | 20 | a retired batter returns | holds in the common shapes; after two retirements a card can re-air (r8-m8; skip-rare, pinned by T5) |
    | 21 | a sponsor aired, then undone | holds: pulled (`cutShort`) and kept seen, never re-listed (its break seq is voided); one `sponsor_airings` row |
    | 22 | a stale read after a read whose source fell back | holds: the fallback read is applied (it raises the watermark and pulls nothing from that source); the stale one is dropped |
    | 23 | the phone path (`host=phone`) | holds: base-table reads (`overlay-access.ts:86`) never serve a stale row in production, so its stale row proves the hook only. T3's fallback row throws on the phone door's own fold key (r8-m2) |
    | 24 | `buildOverlayRecent` throws after a successful fold (`recent: []`) (r8-I1) | holds (was: broke): `fellBack: ["window"]`, so no slab is pulled; no ledger id is ever forgotten, so recovery replays nothing |
    | 25 | two reads at an EQUAL `lastSeq`, folded at different ledger times (public door, several machines) (r8-I3) | holds (was: broke): the bounded fold makes them equal (rule 6); even unbounded, rule 1 keeps every ledger id |
    | 26 | the cricket bundle falls back before the first ball (r8-m7) | holds (was: broke): `fellBack: ["cricket"]` makes the toss position null, not `TOSS_ABSENT`, so nothing is forgotten and nothing is pulled |
    | 27 | the toss hidden by a match card, then undone, with the list unchanged (r8-m5) | holds through `readKey`, which now has a hook-level row and its mutant (T3) |
    | 28 | a derived break vanishes without its seq being voided (the activity Void of ball 38 after over 3 closed at 40) | holds: the over card's position falls (pulled, forgotten). `40:sponsor.over_end` leaves the known plan, so it is dropped or pulled; the re-close at 41 airs the card, then `41:` once. A proof-only trigger (a voided-seq list) would miss this, which is why rule 3 keeps "absent from a known list" |
    | 29 | a fixture whose cricket cfg never parses | holds: every read names `cricket`, and no cricket card exists to pull; slabs and sponsors air and pull as normal (the per-source gate). Reached at the loader by L5 and on the real path by RP12 (an OUT undone → pulled, `fellBack: ["cricket"]` on every read; r9-I2) |
    | 30 | a slab's derived kind leaves and returns at the SAME seq (two out-of-order activity Voids inside one set) | accepted: not re-aired, because it aired once for that rally (round 11 premises; skip-rare). PINNED by T3's E4 (volleyball 26–24, then 25–24, then 25–23: the `setWon` slab at that seq does not hold again; r9-m3) |
    | 31 | a sponsor on air or queued when the read's PLAN source falls back (`sponsorPlan: null`) | holds (was: broke, r9-I1): kept by rule 3 AND drawn from `faces.plan`, so it is visible until its hold ends and its full row is honest |
    | 32 | an item undone on a read whose own source fell back | holds for replay. On air, it keeps its hold to the natural end (drawn, round 12); queued, it is promoted and airs in full unless a known read lands first. Accepted and stated in rule 3 (r9-m2); pinned by C6 |
    | 33 | a recovery read at an EQUAL `lastSeq` with an unchanged list, after a fallback read that carried an undo | holds (was: gap, r9-m1): `readKey` carries the unknown sources, so the recovery runs `sync` and the item is pulled. Pinned by the hook row K2 and its mutant |
    | 34 | a full-day or multi-day stream on one page | holds: `seen` is per page and per fixture, linear in moments, O(\|seen\|) per read (the seen-set's bound) |
    | 35 | over card and batter card on ONE seq (`1003:endOfOver`, `1003:batterCard`) | holds: `retractBy` is keyed by id, not seq. Pinned by T3's H1: that ball undone → both forgotten; redone → each holds once (r9-m6) |
    | 36 | a redo at the same position | holds: the position falls and the id is forgotten; the re-close re-derives the same id, unseen, so it airs once |
    | 37 | a position read as null across a reconnect (a fallback, or the innings break) | holds: nothing is forgotten, the next known read proves a fall, and an undo and redo both inside the gap is the carve-out |
    | 38 | a persistent `complete: false` (a replay refusal at seq k recurs per key) | holds for replay; that fixture's slabs are never pulled. Accepted (rule 4; r9-m7) |
    | 39 | an out-of-order void re-derives `point.*` and `setWon` for later rallies in the window | not a replay: a NEW kind at an OLD seq is a new id and airs late (e.g. "SET POINT" for a rally five back). Pre-existing, rare, accepted in one line here, and listed in the PR body under "Found, not fixed" (r9-m3) |
    | 40 | a Correct (R55's atomic void-and-re-record) of an event whose item is queued, on air or finished | holds (round 14, R56): the replacement keeps the original's id through `correctionRootOf` (window, break and sponsor-assignment key, `decidedSeq`), so queued keeps its place, on air updates its face silently, finished never re-airs; a kind change never re-airs either (R58, round 15: on air the face swaps within the hold, finished nothing airs, queued airs once as the new kind in its own place), the id `${rootSeq}:${slot}`, never the kind, and a corrected break keeping its root's first break kind, so one assignment row (CP1, LC6). Gated on `fix/atomic-correct` (T3 Step 0) |

  - **"Shown exactly once after a redo"** means once AFTER the redo: never zero (class 13) and never twice (the old id
    re-queued beside the new). A moment that finished before its undo airs again for its redo — the redo is a new
    scoring event and the card carries the corrected numbers. An undo and its redo landing in ONE presented frame retract
    nothing: the over card's id never left the list, so it is not re-aired. A slab's new seq still airs once, and so does
    the redo's break sponsor — alone, with no over card in front of it (r8-m9; T3's real path pins it).
  - **What undo does, per effect, and the task that proves it** (each row a positive/negative pair, counted, through
    the real path — pad or engine event → fold → wire → frame/queue — never a fixture on both ends; every row holds for
    an undo in order and out of order (the activity Void), with a read whose source fell back — it pulls nothing, and
    what it keeps stays drawn from the last good data — and a stale read — it is dropped — between the steps. The one
    carve-out: an item undone on a read whose OWN source fell back is not dropped or pulled by that read; a queued one
    is
    promoted and airs in full unless a known read lands first (rule 3, r9-m2)):

    | Effect | Queued | On air | Finished | Undo, then redo | Proof |
    |---|---|---|---|---|---|
    | score slab, every sport (OUT, FOUR, SIX, goal, card, set) | dropped | pulled to `out` | never replayed, window re-entry included | the redo's new seq airs once | T3 |
    | over card (cricket one beat; the bug's two) | dropped | pulled | over n − 1 never replayed | over n airs once more | T3, T6b |
    | batter card | dropped | pulled; across a cricket fallback, kept and drawn from `faces.cricket` (round 12) | the previous batter's card never replayed | airs once more | T5, T6b |
    | innings card, its title banner | dropped | pulled (the banner `cutShort`); across a fallback, kept, its TARGET from `faces.cricket` and its banner from `faces.plan` (round 12) | not replayed | the redo's break (new seq) airs once | T3, T5, T6b |
    | break sponsor (over end, wicket, innings break) | dropped, no start line, assignment deleted | pulled, `cutShort`, one `cut_short` row, assignment kept; across a PLAN fallback, kept, drawn from `faces.plan` and recorded in full until a known read (round 12) | its row unchanged, never a second | the redo's break: new id, its own assignment, airs once | T3, T4 |
    | match tag | — | leaves with its card | — | returns with the card, once | T3, T6b |
    | toss card (rule 8) | dropped | pulled | not re-aired after a match card or Reconnecting (changed from today) | the re-recorded toss airs once | T3 |
    | strip numbers (partnership, crr, rrr, needRuns, ballsLeft, target, fours, sixes, strike rate, order) | — | the engine's fold without the ball | — | the fold with the redone ball | T5, T6b |
    | Result → Final (R40's "MATCH WON/Result") | — | Result down, the 60 s hold cancelled | Final left for live | a fresh 60 s from the re-decide | T2 |
    | `sponsors_changed` nudge | an undo sends none; a roster write after it still nudges once | | | | T2 Step 5a |

  - **Proof of play — which (the airings contract, `server/sponsors/airings.ts:11-32`).** An aired-then-undone airing
    STAYS: one row, `cut_short = true`, `ended_at` at the cut, its assignment kept (`assign.ts:17-18`), counted once in
    Times shown with its real seconds in On screen (`report.ts:7-10`). An unaired one leaves no row and its assignment
    is deleted. One kept across a read whose plan fell back is drawn from `faces.plan` and so leaves one FULL row,
    `cut_short = false`, which is the truth (round 12, r9-I1; rule 3). Never two rows for one (session, moment)
    (`airings.ts:136-140`, rule 4 `:27-29`). A phone or browser host records no airing until T4b (Global Constraints),
    so its undone assignment is always deleted and the redo's break takes the sponsor afresh. From T4b (R61) a phone
    with an active paired session records airings as the compositor does, so an aired, undone assignment on the phone is
    kept too. Its void race comes from the report's latency, not from a presentation delay. **The void race — the COMMON
    case on the compositor, not an edge (r7-m11)**: the undo's read deletes an unaired assignment at once, while the
    compositor presents `overlayDelayDefaultMs(court)` (3.1 s for a MATCH session, F16) plus up to one `DRAIN_MS` later
    and its start lines reach the server only on its next heartbeat. So a sponsor that starts on the compositor in that
    window airs with no assignment row, and its start falls back to the card's sponsor recorded as `rotation` (rule 3,
    `airings.ts:19-26`; ruling R5) — after T4 a title card too. The R40 table's "on air … assignment kept" holds only
    when the start line was INGESTED before the undo's read. Its sponsor, break kind, style, times and `cut_short` are
    right and its source label is not; the fix needs the page to send its source (`relay-job.v1`, the seazn-hosted
    session's), so T4 pins today's label, T2 Step 0a's message names it, and the PR body lists it under "Found, not
    fixed" as the common compositor case.
  - **Scope.** This plan proves R40 for the sport-free queue (every sport), cricket's cards and wire, T5b's `serve`
    (its void row) and the sponsor rows. Group 1 and group 2 effects (cards, penalty counts, HT/END, server marker,
    set/game columns, shoot-out kicks) are the groups plan's R40 rows, on the same guard. A synthetic card there (a
    period card, carrom's BOARD n if it is made position-keyed) registers as a POSITION producer in T3's `POSITION_OF`
    (rule 2's registration), and is never tested as a ledger seq. The generic pad's "Correct
    (subtract)" is a new event, not a void (generic is group 3). On the compositor, Final is `programmePhase` (the
    relay's); whether it leaves `final` after an undo of the winning ball is the seazn-hosted session's, and T2 Step 0a's
    message carries it.

## Sequencing notes

All tasks run **sequentially**, also within a batch (M5): batch-2 tasks share `core/build-frame.ts` (T1/T3/T4),
`lib/overlay-incoming.ts` (T3/T5), `moment-queue-sponsor.test.ts` (T3/T4), `server/api-v1/openapi.ts` (T2/T5/T5b/T7),
and `server/overlay/{load,project}.ts` with `live-score-data.ts` (T5/T5b).

1. **T1 cannot delete all of `template-registry.ts`.** The stored choice feeds T7's files (`lib/stream-settings.ts:11,47,101`,
   `job-facts.ts:6,79`, `capture-phone.ts:217`, `panel.tsx:115`, `phone-tab-body.tsx:5,944`, `stream-club-score.tsx:96`).
   T1 deletes the render half and narrows the stored half to `TemplateId = "bug"` with `defaultTemplateFor` returning
   `"bug"`, so a stored `"bar"` resolves to `bug` and nothing throws before T7 (I1).
2. **T1 forces small edits into T8's and T7's files**: `gallery-matrix.ts:13,305`, `app/admin/overlay-gallery/*`
   (re-key on designs), `overlay-preview.tsx:22,43,55,60` (drop the `template` prop), the picker's call to it, and the
   smoke `scripts/smoke/suites/seaznHosted.ts:258-284,510` (Stage A `3edf6254a8`, +2 from `:62`; PUTs `"bar"`, which T1 makes unpickable → use `"bug"`).
3. **T4 forces edits into T8's files**: `gallery-matrix.ts:234-239` and `overlay-gallery.tsx:46-48` (M6).
4. **T3's innings and batter cards need T5's wire fields.** T3 builds queue support and tests it with fixture moments;
   T5 adds the producers and wires them into `stageIncoming`.
5. **T7 and T7b start only after Stage A merged — met: `cb03490fcc`** — and never touch `phone-tab-body.tsx`, `panel.tsx`,
   `stream-score-settings.tsx`, `stream-club-score.tsx` or the stream-setup copy in the four `ui.json` before then.
   Dropping `style=` from Stage A's `capture-phone.ts:168` writer is fine; the phone treats `overlayUrl` as opaque. T7b
   runs after T7: T7 removes every style and timing CONTROL, T7b the stored timing and the club defaults table (R27).
6. **Cross-repo, owned by the seazn-hosted session** (send RECOMMENDATIONS, never "owner said", AGENTS.md class 17).
   Under R53 the compositor is never started, so every item below is a non-blocking note, sent once, and no task waits
   on a reply:
   T2 (poll removed, score-stale 10 → 20 s, realtime via `sid`+`st`, phase nudge), T4 (`chip` in the heartbeat airing
   enum; partner airings unproven at the compositor until it accepts it), T7 (`template=` leaves `overlayUrl`;
   `themeId` and `StreamSessionCurrent.overlay.themeId` stay `null` unless they agree), T7b (the relay and compositor
   delay is theirs: messaged when T7b starts; relay-job.v1's `overlayDelayMs` and `delay=` are UNCHANGED — the value
   is now always `overlayDelayDefaultMs(court)`, provisional until the C11 re-measure;
   `StreamSessionCurrent.overlay.delayMs` stays; `CreateStreamSession.overlayDelayMs` and the club-defaults route go).
7. **Migrations**: T4's widens style and source CHECKs; T7's drops three columns and takes the next number; T7b's
   drops `fixture_stream_settings.overlay_delay_ms` and the `org_stream_defaults` table and takes the one after.
   **The numbers are "next free at dispatch" (R61; Global Constraints).** The airtime server PR takes the next number
   on `main` first. The orchestrator re-reads `origin/main`'s highest `V*` before each dispatch, and each task's Step 0
   re-reads it again, so a move on `main` is caught twice.
8. **Cricket switches to its own design in T6b's LAST step** (I17), not in T6a. Until then cricket stays on the bug,
   which does NOT draw `innings-card` or `batter-card`; because the core stages only `design.draws` (N6), T5's
   producers queue nothing for cricket on the bug, so no undrawn card delays a sponsor.
9. **Holds and their blast radius.** Every owner hold of rounds 1–4 was released on 2026-11-29 (spec R20–R25), each
   into the step that implements it: R25 timer → T1 Step 9a; R14 watermark at R24's 0.65 → T1 Step 9b; R20 backdrops →
   T2 Step 8 (a core step, P4; the frame field for T6b Step 2a's panel is dropped with the panel, R53); R21
   operator-first → T4 Step 5;
   R22 names → T6a/T6b; R23 banner → T6b. The 2026-11-30 rulings (spec R26–R32) are placed the same way: R26 preview
   card → T7; R27 Score timing → T7 (controls) + T7b (data); R28 Reconnecting words → T2 Step 8b (no longer held); R29
   sponsor nudge → T2 Step 5a; R30 group 3 → its own plan (Self-review, Not placed); **R31 "keep Camera only" →
   no task: nothing in this plan builds it, and T7 is held off it by its Do NOT touch and proves that with a keep-pin
   (T7 Step 1, m6-7)**; R32 (no clock for over-the-board chess) → group 3's plan with R30 (Not placed). R33–R39 rule
   the groups plan. **R40 (undo) → each effect's owner (Calls, R40): T2 Step 1 (Result → Final, its harness, and the
   stale-read drop) and Step 5a (the nudge), T3 Step 1a (the retract guard and the per-source fallback; slabs, over card,
   sponsor, match tag, toss — on the `host=phone` path AND the browser host, phone first per R53), T4 Step 1
   (assignments on the phone, then airings on the compositor, dormant path), T5 Step 1 (wire numbers, batter and innings
   cards, the `batterCard` position and the first-over position), T6b Step 5 (the cricket cards on the real page), T9
   Step 1 (d) (the e2e on `host=phone`, then the compositor, dormant path)** — T3's guard
   lands before T5's batter card relies on it, which task order gives. All dispatch in task order. What remains:
   - **`fix/atomic-correct` (R55, R56; round 14)** gated T3's Correct rows (block I, LC1–LC8, CP0–CP5, RP13–RP14) and
     their mutants. The gate is met (#1333 merged `30c1dd8713`), so they are built with the rest of T3. The groups
     plans' Correct rows wait only on T3's `correctionRootOf`.
   - **The airtime server PR (R61; round 16)** gates T4b entirely (T4b Step 0) and moves T4/T7/T7b's migration
     numbers up (next free at dispatch). T4b also waits on T4, on T3's `correctionRootOf` and on `fix/atomic-correct`,
     so one shown id is one airing row.
   - **Stage A 4b** (N5, I-4) came to `main` with Stage A's merge (`cb03490fcc`, Prerequisites), so it holds nothing.
     T2 Step 0 still greps for it on `origin/main` at dispatch; T2 Step 9 runs with T2. Without the re-mint a
     compositor or OBS page would go deaf after `mintPublicFixtureToken`'s
     3 600 s (`lib/realtime.ts:539`), which is why T2 never starts on a `main` that lacks it.
   - **G-1 / F15, ruled R29 (2026-11-30)** — mid-stream sponsor roster changes rode the poll T2 removes. T2 Step 5a
     builds the ruling: every sponsor roster write, and the rotation switch (I5-2), publishes `sponsorsMessage(id)`
     (event `sponsors_changed`, overlays only; I5-3) to each fixture of that org that is in play or has a session in
     `ACTIVE_STATES`. A deal that ends by date is a WRITE too (the sweep,
     `sponsor-deals.ts:719`), so it nudges; nothing on a timer. A fixture neither in play nor streaming (an OBS page on
     a scheduled match) is not nudged and catches up on its next join or score — the ruling's own boundary, stated in
     the PR body. `walkthrough/sponsor-stream-matrix.spec.ts` J1–J4 are the proof (T2 Step 6).
10. **T5b (group 2 data, R18) runs after T5**, before Batch 3. Its wire work depends on nothing in T1–T4; its "wire
    only" pin (`legacy-bug-design.test.tsx`) needs T1's design and frame, which task order already gives it (r4-m2).
    Nothing after it depends on it; it sits there because it shares T5's server files.
11. **T4b (the airtime emitter, R61; round 16) runs after T4**, once the airtime server PR has merged on `origin/main`
    (its `capture-overlay-title.v1` contract and its airing route), and after T3's `correctionRootOf` and
    `fix/atomic-correct`. It shares `sponsor-card.tsx`'s tracker and `core/overlay-core.tsx` with T4, so it never runs
    beside T4. If the server PR has not merged when T4 finishes, T5 onward proceed and T4b waits; nothing after it
    depends on it except T9's phone undo row, which T4b rewrites.

## File structure

```
apps/web/src/components/overlay/
  core/overlay-core.tsx        useStageElement(props, source): the seam hook the entries call            T1, T2
  core/build-frame.ts          pure: inputs → OverlayFrame                                                T1, T3, T4
  core/phase.ts                pure: host × fixture × health × channel → ProgrammePhaseWire | null;      T2
                               sceneBackdropFor(host) (R20, Step 8); reconnectingFeedFor(host) (Step 8b)
  core/use-presentation-delay.ts  the delay buffer, moved out of use-live-fixture                          T2
  core/on-air.ts, core/match-tag.ts                                                                        T3
  designs/types.ts, designs/index.ts                                                                       T1
  designs/legacy-bug/legacy-bug-design.tsx                                                                 T1, T4
  designs/cricket/*            incl. names.ts (initialSurname, R22)                                       T6a, T6b
  live/*                       Stage A's module, widened (re-mint is Stage A 4b's)                          T2
  live/overlay-token-mint.ts   mintOverlayToken(target): the ONE token mint, real transport + bridge (I-4) T2
  live/e2e-bridge-transport.ts e2e-only ConnectOverlayChannel adapter over EventSource (C1, P1)           T2
  core/watermark.tsx           LOGO_WATERMARK_OPACITY = 0.65 (R24) + the one Seazn mark                   T1 Step 9b
apps/web/src/lib/realtime-events.ts                  client-safe: FIXTURE_CHANGED_EVENT, KEEPALIVE_MS,    T2
                                                     E2E_BRIDGE_HEARD_EVENT, E2E_BRIDGE_RETRY_MS,
                                                     SPONSORS_CHANGED_EVENT (P2, I5-3; no "server-only")
apps/web/src/lib/e2e-realtime-bus.ts                 globalThis bus, refuses under FLY_APP_NAME           T2
apps/web/src/app/api/e2e/realtime-bridge/route.ts   SSE of broadcast messages, 404 unless the e2e flag     T2
apps/web/src/server/overlay/serve.ts                 the set-based serving side off the engine reader      T5b
apps/web/src/lib/overlay-serve.ts                    serveOf(data): the one client reader of who serves    T5b
apps/web/src/server/sponsors/overlay-nudge.ts        nudgeSponsorOverlays(orgId): R29's fixture nudge       T2 Step 5a
apps/web/src/components/v2/overlay-preview-card.tsx  the Overlay preview card (R26); replaces the picker    T7
```

## Conventions every task carries (restate in each dispatch)

- **Agent**: the type named on the task (`.claude/agents/*.md`); never `model:` in a dispatch. The Sonnet assignments
  come from the orchestrator's brief for this wave ("use model wisely"); `RULES.md:43-49` says Opus-minimum except named
  exceptions, so the orchestrator owns citing the ruling it relies on (M14). Reviews of `implementer` tasks, batch
  reviews and the final review: `reviewer`.
- **Read first**: `AGENTS.md` (classes 1–5, 10, 19–23), `docs/superpowers/RULES.md` (owner checklists — acceptance
  names rows), `docs/superpowers/TEST-STRATEGY.md` (anti-vacuity, engine-derived expected values, mutate once, the four
  questions), `apps/web/src/server/MODULARIZATION.md` for any `src/server` file or file >1500 lines. UI tasks load
  `frontend-design`.
- **Scoped vitest only**: `cd apps/web && npx vitest run <paths> --reporter=json --outputFile=$TMPDIR/<task>.json`;
  green = `numFailedTests == 0`, `numPassedTests == numTotalTests`, every `.testResults[].name` under this worktree.
  Never the full suite, never full `tsc`, never a bare `pnpm run build` — builds only via the `seazn-local-env` skill
  (`seazn-env up --server` / `rebuild` / `heavy --`; that script is machine-local, so export
  `E2E_REALTIME_BRIDGE=1 NEXT_PUBLIC_E2E_REALTIME_BRIDGE=1` before `seazn-env rebuild` for an e2e build after T2). Lint
  touched files: `rtk proxy npx eslint <files>`, read `✖ N problems`.
- **E2E** one spec at a time against the skill's prod server (`eval "$(seazn-env env --label <l>)"`,
  `cd apps/web && npx playwright test <spec>`; after T2 the overlay specs require realtime per call, never via a
  job-wide `E2E_REQUIRE_REALTIME`); `e2e/mobile/` only when a task
  changes a non-admin screen, then ALL area files that cover it (class 21). **Smoke**:
  `SMOKE_ONLY=<key> npm run test:smoke` (`scripts/smoke/index.ts`); the sponsors suite runs only in the full smoke
  (`scripts/smoke/main.ts:775`) — leave it to CI (M1).
- **Every task**: a test that fails without the change (label characterisation pins as such); every sweep returns its
  count and zero fails; mutate the task's guard(s) once and paste the killer list; commit per step group with the trailer
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; never `git stash`.
- **E2E ledger (M16)**: every handback lists the e2e specs it left owed or only partly updated; T9 reads the ledger.
- **Output cap**: "final message under 15 lines — counts (passed/total per command), paths, deviations, blockers; no
  file contents or diffs."

---

## Batch 1 — the seam

### Task 1: Design seam, legacy-bug adapter, template render path removed

**Agent:** `implementer` / review `reviewer`

**Files:**
- Create: `components/overlay/designs/{types.ts,index.ts}`, `designs/legacy-bug/legacy-bug-design.tsx`,
  `core/overlay-core.tsx`, `core/build-frame.ts`, `components/overlay/canvas-geometry.ts`
- Create tests: `components/overlay/__tests__/{design-lookup.test.ts,legacy-bug-design.test.tsx,design-contract.test.tsx}`
- Modify: `components/overlay/overlay-stage.tsx` (532 lines → thin entry; first commit is a verbatim move of
  `useStageElement` `:220-532` to `core/overlay-core.tsx`)
- Modify: `components/overlay/template-registry.ts` — delete `OverlayThemeProps` (`:36-48`), the def fields
  `component`, `slabPlacement`, `sceneCardSafeArea`, `sponsorSlots` and the `bar` entry (`:61-134`), `templateParam`
  (`:201-215`); narrow `TemplateId` (`:51`) to `"bug"` and `defaultTemplateFor` (`:136-137`) to return `"bug"` (I1);
  move `CanvasBox`, `CARD_*`, `BRAND_BADGE_BOX`, `cardRegionFor`, `cardRegionBeside` (`:54-59,220-295`) verbatim to
  `canvas-geometry.ts`
- Delete: `components/overlay/overlay-bar.tsx` and CSS only it uses (`app/globals.css:1726` and every `.ovl-bar*` rule —
  grep -a first)
- Modify: `app/overlay/fixtures/[fixtureId]/page.tsx:31,66-70,158-165` (no `template`/`style`, no `style` prop)
- Modify (forced, Sequencing 1–2): `overlay-preview.tsx:16,22,43,55,60`; `stream-template-picker.tsx` (its call only);
  `overlay-slate.tsx:15`; `overlay-brand-badge.tsx:7`; `gallery-matrix.ts:13,305`; `app/admin/overlay-gallery/page.tsx:10`,
  `overlay-gallery.tsx:17`; `scripts/smoke/suites/seaznHosted.ts:258-284,510` (at `3edf6254a8`)
- Tests to update (grep -a `template-registry\|OverlayBar\|data-style\|data-template`): `template-registry.test.ts`,
  `template-extensibility.test.ts`, `overlay-stage-theme-props.test.tsx`, `overlay-slab-placement.test.tsx`,
  `sponsor-slots.test.ts`, `overlay-stage-card-region.test.tsx`, `brand-badge.test.tsx:86-109`,
  `sponsor-card.test.tsx:177-255`, `app/admin/overlay-gallery/__tests__/overlay-gallery-sponsor.test.tsx:69,109`,
  `app/overlay/fixtures/[fixtureId]/__tests__/page.test.ts`; the geometry sweeps iterate `designFor` over every engine
  sport, counted (I2)
- Tests that PUT or assert a stored `"bar"`, which `isPickableTemplate` (`lib/stream-settings.ts:47-51`) refuses after
  T1 (m4) — T1 moves each to `"bug"` or to an explicit refusal case; T7 later deletes what is left:
  `stream-club-style.test.ts`, `stream-start-mode.test.ts`, the stream-defaults route test, `stream-code/routes.test.ts`,
  `stream-panel-context.test.ts`, `org-stream-defaults.test.ts`, `stream-auto-court.test.ts`,
  `fixture-stream-panel.test.tsx` (re-grep -a `"bar"` for the full list; write it into the e2e/test ledger)

**Interfaces — Produces:**
```ts
// designs/types.ts
export type SportKey = string;
export const BREAK_ITEM_KINDS = ["over-card", "innings-card", "sponsor"] as const;
export type BreakItemKind = (typeof BREAK_ITEM_KINDS)[number];
export type OnAirItem =
  | { kind: "moment"; moment: OverlayMoment }            // any sport's slab: FOUR, SIX, OUT, goal…
  | { kind: "toss"; moment: OverlayMoment }
  | { kind: "batter-card"; moment: OverlayMoment }       // T3/T5
  | { kind: "over-card"; moment: OverlayMoment }         // moment.endOfOver
  | { kind: "innings-card"; moment: OverlayMoment }      // T3/T5
  | { kind: "sponsor"; momentId: string; card: SponsorCard; style: SponsorStyle };
export interface OverlayFrame {
  sportKey: SportKey; live: OverlayLiveData; model: OverlayModel; tick: [boolean, boolean];
  scene: SceneDecision;                  // sceneFor(...) from overlay-scene.tsx:47
  onAir: OnAirItem | null; phase: Phase; // Phase from moment-queue.ts:43
  matchTag: { text: string; visible: boolean };
  titleSponsor: SponsorCard | null;      // null until T4
  matchElapsed: string | null; reducedMotion: boolean; msg: OverlayMsg;
  // + T2 Step 8:  sceneBackdrop: "solid" | "see-through"   (sceneBackdropFor(host); R20, I-1)
  // + T2 Step 8b: reconnectingFeed: "camera" | "score"     (reconnectingFeedFor(host); I-2)
}
export interface SportDesign {
  id: "default"; sports: readonly SportKey[];
  Component: (p: { frame: OverlayFrame }) => ReactNode;
  draws: readonly OnAirItem["kind"][];                // the kinds this design draws; the core stages only these (N6)
  breakOrder: readonly BreakItemKind[];               // a permutation of BREAK_ITEM_KINDS (guarded)
  overCard: { holdMs: number; beats: 1 | 2 };
  sceneCardSafeArea: CanvasBox;                       // the core's cardRegionFor input
  sponsorSlots: Readonly<Record<SponsorStyle, CanvasBox>>;   // banner slot also hosts the scene carousel
}
// designs/index.ts
export function designFor(sportKey: SportKey): SportDesign;   // DESIGN_BY_SPORT[k] ?? LEGACY_BUG_DESIGN; no if-chain
export const LEGACY_BUG_DESIGN: SportDesign;  // draws moment/toss/over-card/sponsor; breakOrder BREAK_ITEM_KINDS, overCard {END_OF_OVER_HOLD_MS, 2}, boxes = registry `bug` (:112-133) verbatim
export function buildFrame(i: FrameInputs): OverlayFrame;                     // core/build-frame.ts, pure
export function OverlayCore(props: OverlayCoreProps & { source: StageSource }): ReactElement;
```
DOM keeps `ovl-root`, `data-transport`, `data-led`, `data-awaiting-delay`, `ovl-moment-slot`, `ovl-sponsor-slot`,
`data-phase`; `data-style`/`data-template` become `data-design="default"` (+ unchanged `data-sport-theme`).

**Do NOT touch:** `components/overlay/live/*`, `moment-queue.ts` logic, `lib/sponsor-plan.ts`, settings writers, DB.
Cricket maps to `LEGACY_BUG_DESIGN` in this task.

- [ ] **Step 0: Baseline captures before any edit** (regression oracle, I16, M4): from the unmodified tree, football AND
  cricket overlays with `?style=bug`, no sponsors ticked, clock paused (pad Pause, `clock.running: false`), states
  steady and one slab, at 1920×1080, same seeded fixtures. **Page clock procedure (r3-m3), used by every capture in this
  plan:** `page.clock.install({ time: T0 })` BEFORE `goto`, the same `T0` for every capture (the corner timer is wall
  time for cricket, N8); for the slab state, `page.clock.runFor(<the slab's fold-in from OVERLAY_MOMENT_FOLD_MS + a fixed
  margin>)` so it reaches `data-phase="hold"`; capture with `page.screenshot({ animations: "disabled" })`. Never
  `page.clock.setFixedTime`: it freezes `Date.now()`, which also drives the moment queue (`use-moment-queue.ts:63,76,
  103-104`), so the slab never leaves `in`. Save under `~/seazn-artifacts/<date>_per-sport-overlay-T1-baseline/` (never
  the repo).
- [ ] **Step 1: Write the failing tests**
  - `design-lookup.test.ts` › `every engine sport resolves to a design, counted`:
    `const n = forEachSport(({ key }) => { const d = designFor(key); expect(d.id).toBe("default"); expect(d.sports).toContain(key); });`
    `expect(n).toBe(Object.keys(DESIGN_BY_SPORT).length)` and `n > 0` (count from `@seazn/engine/testkit`).
  - same › `the ten non-cricket sports and an unknown key are the legacy bug` (football, boardgame, carrom, generic,
    volleyball, badminton, tabletennis, tennis, icehockey, hockey; `"no-such-sport"`).
  - `design-contract.test.tsx` › `every design's breakOrder is a permutation of BREAK_ITEM_KINDS` (empty case first:
    `[]` is refused), `every design draws every SponsorStyle and every kind in its own draws, and draws contains moment,
    toss, over-card, sponsor` (I17, N6) and `no design emits <a>,
    <audio>, <video>, <iframe> or an on* navigation` (M10) — designs × kinds × styles, counted, zero fails.
  - `legacy-bug-design.test.tsx` › `the bug renders from a frame exactly as the stage drew it` — reuse
    `bug-clock-and-brand.test.tsx`'s fixture and assertions.
  - `page.test.ts` › `?template=bar and ?style=bar change nothing` — element props deep-equal with and without.
  - failing tests for I1 (today a stored `"bar"` resolves to `bar`; m4): `job-facts` / `stream-start-mode.test.ts`
    and `capture-get.test.ts` with a stored `"bar"` → the compositor URL and phone `overlayUrl` resolve to `bug`.
- [ ] **Step 2: Run; expect FAIL** (no `designFor`; page passes `style`).
- [ ] **Step 3: Verbatim moves** (one commit each): `useStageElement` → `core/overlay-core.tsx`; geometry →
  `canvas-geometry.ts`. Export lists before/after match (MODULARIZATION rule 2).
- [ ] **Step 4: Implement the seam.** `buildFrame` takes what `useStageElement` computes (`:221-358`); the core reads
  `design.sceneCardSafeArea` and `design.sponsorSlots.banner` exactly where it read the template's (`:278,298,307-310`)
  and renders `<design.Component frame />` plus the carousel in the banner slot. `legacy-bug-design.tsx` draws what the
  stage drew (`:447-528`).
- [ ] **Step 5: Run** Step 1 files, every overlay test touched, `stream-start-mode.test.ts`, `stream-club-style.test.ts`,
  `capture-get.test.ts`, `stream-settings.test.ts` — PASS with counts.
- [ ] **Step 6: Regression** — re-capture Step 0's states with the new page, same fixtures, same page clock procedure
  (Step 0); football AND cricket must be pixel-identical (no mask). Paste the compare.
- [ ] **Step 7: Mutate** (one at a time): drop `football` from the table; let `breakOrder` lose `"sponsor"`; killers.
- [ ] **Step 8: E2E singly** `e2e/stream-overlay.spec.ts`, `e2e/overlay-gallery.spec.ts` (update `data-style` →
  `data-design`, never weaken a value); the template-pick tests `stream-overlay.spec.ts:1008-1020` cannot pass with
  one template — record them in the ledger as owed to T7 (m5); smoke `SMOKE_ONLY=streamOverlay` and
  `SMOKE_ONLY=seaznHosted`. Commit.
- [ ] **Step 8a: R50 — the designs import boundary** (own commit; owner 2026-11-30, spec R50). The split-later seam:
  `components/overlay/designs/**` draws ONLY from `OverlayFrame`.
  - ESLint: add a `no-restricted-imports` block for `src/components/overlay/designs/**/*.{ts,tsx}` (ignores
    `**/__tests__/**`), modelled on the client-import block in `apps/web/eslint.config.mjs` (`:154-190` at Stage A `e20916c777`, the same on
    `origin/main` `7dbf63488e`: the core `no-restricted-imports` `:176`, its `@/server/**` group `:181`; re-pinned round 10): refuse
    `@/server/*`, `@/server/**`, `**/server/**`, `server-only`, the DB and Supabase client modules (grep the real paths),
    `next/headers`, `next/cache`, and `@/components/overlay/core/**`, `@/components/overlay/live/**`, with
    `allowTypeImports: true`. Mind the flat-config REPLACE trap the existing comment names (`:160-162`): use the core rule, as that block does, so
    the later tools-import guard (`:205-211`, `@typescript-eslint/no-restricted-imports` over every file) does not
    replace it (place it, then prove it fires).
  - Vitest `components/overlay/designs/__tests__/import-boundary.test.ts`: read every non-test file under `designs/`
    (`readdirSync` recursive), parse its `import`/`export … from` specifiers, and assert none matches the refused set
    except `import type`. Report the count of files and specifiers checked; zero files is a FAILURE (anti-vacuity). The
    test exists because `rtk` hides lint output (AGENTS.md trap) — CI's lint is the second guard, not the only one.
  - Mutate once each: add `import { getDb } from "@/server/…"` to `legacy-bug-design.tsx` → the vitest AND
    `rtk proxy npx eslint src/components/overlay/designs` both red; make it `import type` → both green.
  - Later design tasks (T6a/T6b and the groups and group 3 plans) inherit the guard; a design needing data it cannot get
    from the frame adds a FRAME field through the core, never an import.
- [ ] **Step 9a: R25 — the match timer moves into the bug header** (own commit, after Step 6 proved the seam
  pixel-identical; dispatches with T1). The legacy bug draws `data-testid="ovl-bug-timer"` from `frame.matchElapsed` in
  the header's clock slot, with the clock's type (`.ovl-bug-clock`, `overlay-bug.tsx:91`), gated exactly as the badge's
  timer is today (`matchElapsedShown`: in play, with a start, no clock of its own); `OverlayBrandBadge` stops drawing
  it. Tests: MOVE the badge-timer block `brand-badge.test.tsx:149-195` into `legacy-bug-design.test.tsx` against
  `ovl-bug-timer` — time since start and a different start (`:150-155`), none before the start, once over or without a
  start (`:157-168`), none for a clock sport (`:170-185`) — and keep the `CLOCK_SPORT_KEYS`-from-engine derivation
  (`:187-194`) VERBATIM (N9). Each moved NEGATIVE keeps a positive pair: today it is "the badge stays"
  (`expect(html).toContain('data-testid="ovl-badge"')`, `:165`, `:175`, `:183`), which 9b deletes, so each becomes "the
  bug header is drawn" (`class="ovl-bug-header"` in the same HTML, `overlay-bug.tsx:69`), and the football row with its
  clock running (`:170-177`) also asserts its own clock is drawn (`ovl-bug-clock`, `:91`) (r4-m6). The
  `MATCH_ELAPSED_CAP_MS` cap and the stream-delay/clock-skew case live in
  `use-match-elapsed.test.ts` (`:28-32`, `:24-26`) and stay there untouched (r3-m4). Update `page-relay.test.ts:246`
  (`ovl-badge-timer` → `ovl-bug-timer`). **Fit check (browser; vitest has no layout):** in `e2e/overlay-gallery.spec.ts`,
  beside its fit checks (header `:12-26`, the fit loop at `:158`). The locale axis is check 4c's (r4-m9): the gallery
  renders in the reader's locale (`app/admin/overlay-gallery/page.tsx:71`), so the check reads the locales off
  `dictionaries/` on disk and sets the `seazn_locale` cookie per pass, as 4c does (`overlay-gallery.spec.ts:765-770`;
  locales counted ≥ 4). The sports are DERIVED: `forEachSport` keys whose `designFor(key)` is `LEGACY_BUG_DESIGN`, minus
  `CLOCK_SPORT_KEYS` (`use-match-elapsed.ts:16`) — never a typed list. Per locale × sport, a cell with the longest
  `header.period` string that locale produces (picked by measured length, never typed) and an `h:mm:ss` timer: no child
  of `.ovl-bug-header` has `scrollWidth > clientWidth + 1`, and the timer's text is whole; cases counted = locales ×
  sports, > 0 (N10). Mutate: drop the header timer → the time-since-start case dies.
- [ ] **Step 9b: R14 watermark at R24's opacity; the badge goes** (own commit, after 9a). Create `core/watermark.tsx`
  (`LOGO_WATERMARK_OPACITY = 0.65`, R24; `data-testid="ovl-watermark"`, top-right 48/36, no link, no panel); the core
  renders it on every design and scene; delete `overlay-brand-badge.tsx`, `BRAND_BADGE_BOX`, `.ovl-badge*`
  (`app/globals.css:2646-2661`) and the rest of `brand-badge.test.tsx` (badge geometry and mounting `:75-147`, the
  plates' contrast `:197-214`). Tests: `watermark.test.tsx` › `one watermark on every design × scene, counted; opacity
  reads the constant, and the constant is R24's 0.65; no "Powered by" string anywhere`; delete `overlay.poweredBy`
  (`public.json:781`) in 4 locales + gen-keys (m7); `e2e/overlay-gallery.spec.ts:177,550` assert `ovl-watermark` in its
  corner, clear of every card region, instead of `ovl-badge`. Mutate: render the badge again → the "Powered by" sweep
  dies. New baseline captures (football, badminton, cricket on the bug; Step 0's page clock procedure) saved beside
  Step 0's as `T1-after-R14` — the oracle for T9.

**Acceptance:** football and cricket bug pixel-identical at Step 6; after Step 9b one Seazn mark per frame and no
`ovl-badge` left; the timer in the bug header for non-clock sports with the fit check counted; no
`OverlayBar`/`templateParam`/`data-style` left (`grep -a -r`
across `apps/*`, `scripts/`); a stored `"bar"` still starts a compositor and a phone; design-contract sweep counted.
RULES rows: "Derive expected values from the engine's own declarations", "Every guard needs a case that DEFEATS it",
"Compare control SET".

---

## Batch 2 — the core

### Task 2: Live data, health and match screens on every host

**Agent:** `implementer` / review `reviewer`

**Builds on Stage A 4b (N5, I-4):** the re-mint and the closed-channel replacement have landed on
`feat/stage-a-phone-overlay` (`cc0ed7018e`, `f99e984461`, the keeper split `3c93857f3c`..`267a01d95a`, and `547ae7a288`'s re-arm on any leave from
`joined`) and came to
`main` with the Stage A merge (`cb03490fcc`, the same tree as the branch's last head `ab5f3a9412`). Build on them, do
not duplicate them (C2); this task never writes a re-mint. Transport
pins below are at `4bdcec9f9f` and unchanged at `9e88bcd173` (m5-1: `547ae7a288` moved the transport's pins by three
lines); e2e pins at `f99e984461` (no e2e file changed since).

**Stage A's title protocol, restated for this brief (root's condition (a), 2026-11-30; Global Constraints).** The four
titles `seazn-overlay:ready` / `alive:<n>` / `stale` / `fresh` and their timing — `STALE_AFTER_MS` 20 s, `ALIVE_EVERY_MS`
10 s (`overlay-health.ts:28,29`) — stay exactly as Stage A ships them, on the phone, browser and compositor hosts alike.
T2 puts two new hosts on that protocol; it changes nothing in it. `overlay-health.ts` stays the only module that decides
a title: T2 does not edit it, does not export from it, and writes no title of its own anywhere (the compositor's console
signals are not titles and stay apart). The phone's Kotlin TitleSignal parser pins the strings. If any step seems to need
a different string, timing or writer, STOP and hand back: the orchestrator messages root before anything changes. The
guard test is Step 1's `title-protocol.test.tsx`.

- [ ] **Step 0: Confirm 4b is on this branch's base, and re-pin (m5-1, m6-10).** Run `git fetch origin`, print
  `git log -1 --format=%h origin/main` into the report (never the local `main`, which can sit commits behind), and
  re-pin every transport, keeper and e2e line below from THAT commit by opening the file (Stage A has moved under this
  plan five times). `grep -a -n "createOverlayChannelConnector\|tokenKeeper"
  components/overlay/live/overlay-live-transport.ts` (both), `grep -a -n "remintAt"
  components/overlay/live/overlay-token-keeper.ts`, and `ls components/overlay/live/{overlay-token-life.ts,
  overlay-channel-state.ts} components/overlay/live/__tests__/{fake-realtime.ts,overlay-live-token.test.tsx}`. All
  present: go. Absent (Stage A
  merged without 4b): stop and hand back — T2 removes the poll, and without the re-mint a page goes deaf after the
  token's 3 600 s (Sequencing 9). Never write a re-mint here.

- [ ] **Step 0a: Hand back to the orchestrator to message the seazn-hosted session** (recommendation; NON-BLOCKING
  under R53: the compositor is never started, so T2 goes on once the orchestrator has the note): the compositor
  host loses its 5 s poll (`overlay-stage.tsx:197-199`), gains realtime via `sid`+`st`; its score-stale line moves to
  the 20 s health rule (`lib/overlay-compositor.ts:27`); the web heartbeat publishes a fixture nudge when the recorded
  programme phase changes, because fallback B (`use-programme-phase.ts`, `overlay-stage.tsx:225`) was refreshed by the
  poll (I10); `useProgrammePhase`'s loopback is untouched; and (R40) an undo of the winning ball reopens the fixture,
  so the programme phase should leave `final` for `live` when the recorded fixture leaves its decided state — the page
  takes its Result card down by itself, but Final on the compositor is the relay's word; and (R40, r7-m11) the void race
  is the COMMON case on the compositor, not an edge — the undo's read deletes an unaired assignment at once while the
  compositor presents `overlayDelayDefaultMs(court)` plus up to one `DRAIN_MS` later and posts its start line only on
  the next heartbeat, so such a card's airing is recorded with source `rotation` (`airings.ts:19-26`); the fix needs the
  page to send its source on the airing (`relay-job.v1`, theirs). Every compositor change in this task is FORCED by
  the poll's removal on every host, so it is kept and its tests are labelled compositor (dormant path); the phone rows
  of the same behaviours lead (R53).
- [ ] **Step 0b: Realtime in CI e2e (C1) — decided: an e2e realtime bridge, not a real Realtime service.** Why:
  the e2e job builds against `NEXT_PUBLIC_SUPABASE_URL: https://stub.supabase.co` with "No real Supabase call rides on
  it" (`.github/workflows/e2e.yml:865-870`) and has no Realtime service; standing up Supabase Realtime adds a CI service
  that cannot run locally (no container runtime since 2026-11-21). What it proves: the real producer, token route, mint and
  hook; it REPLACES the real transport (N4), which a unit test and T9's staging check cover. Wiring:
  - **Tap (N1):** in `broadcast()` (`lib/realtime.ts:93`) the bus append is the FIRST statement after the empty-list
    check, BEFORE `publishTarget()` — CI sets no `SUPABASE_SERVICE_ROLE_KEY`, so `publishTarget()` is null there
    (`:58-63`, return at `:96`). The bus lives on `globalThis` (repo idiom `lib/db.ts:15`, `lib/cache.ts:13`) in
    `lib/e2e-realtime-bus.ts`, active only when `E2E_REALTIME_BRIDGE=1` AND `FLY_APP_NAME` is unset
    (`lib/peer-revalidate.ts:38`).
  - **Shared constants (P2):** `lib/realtime.ts` starts with `import "server-only"` (`:28`), and both transports are
    client code (the real one loads `@/lib/supabase-browser`, `overlay-live-transport.ts:158`), so the shared names
    live in a NEW client-safe `lib/realtime-events.ts` (no `server-only`): `FIXTURE_CHANGED_EVENT = "state_changed"`,
    `KEEPALIVE_MS` (moved from `overlay-live-transport.ts:52`, which re-exports it so its importers — 4b's tests among
    them — are unchanged), `E2E_BRIDGE_HEARD_EVENT = "heard"` and `E2E_BRIDGE_RETRY_MS` (the bridge's SSE `retry:`, so a
    reconnect's delay is declared, not the browser's default), and `SPONSORS_CHANGED_EVENT = "sponsors_changed"` (Step
    5a, I5-3). `fixtureMessage` (`lib/realtime.ts:166-168`), Step 5a's `sponsorsMessage`, the real transport's channel
    filter (`overlay-live-transport.ts:124`), the bridge client and the bridge route all import from there (N4). The
    division message (`lib/realtime.ts:182`) keeps its literal: another channel, another consumer.
  - **One mint (I-4):** create `live/overlay-token-mint.ts` exporting `mintOverlayToken(target)` =
    `fetchPublicRealtimeToken(target.fixtureId, OVERLAY_REALTIME_PURPOSE, target.overlayKey, target.relay)` (the fetch
    and `realtimeTokenPath` widened with `relay`, `live-score-data.ts:203-210,212-218`). 4b's `BROWSER_CHANNEL_DEPS.mint`
    (`overlay-live-transport.ts:155-160`, the mint `:156`, which destructures `{ fixtureId, overlayKey }` and would drop
    `relay` silently) becomes `mint: mintOverlayToken`; the bridge client calls the same function. Re-mint and channel
    replacement already go through `deps.mint(target)` — the connector hands the keeper `mint: () => deps.mint(target)`
    (`:66-67`), and both the keeper's re-mint (`overlay-token-keeper.ts:59`) and the replacement
    (`readyForReplacement`, transport `:131-143`) call it — so the compositor's `sid`+`st` survives both.
  - **Route (P1, r3-m2):** `GET /api/e2e/realtime-bridge?channel=` streams that channel's messages as SSE; 404 unless
    active; the client passes the `channel` field of the REAL token response, never a topic it builds. Framing: each bus
    message is a NAMED event, `event: <message.event>` then `data: {}`; liveness is a NAMED event too,
    `event: ${E2E_BRIDGE_HEARD_EVENT}` every `KEEPALIVE_MS` (10 000 < `STALE_AFTER_MS` 20 000,
    `overlay-health.ts:28`). Never an SSE comment: `EventSource` drops every line starting with `:`, so a comment reaches
    no script, and health refreshes only on `message`/`rejoined`/`drawn` (`overlay-health.ts:44-58`; the hook maps
    `heard` to `message`, `use-overlay-live.ts:118-125,150-153`) — an idle page would go `stale` after 20 s and a joined
    one would put up Reconnecting. Lifecycle: the route subscribes on request and unsubscribes on `request.signal`
    abort; the bus keeps no history (a late subscriber gets nothing old; the join read covers the gap); a reloaded page
    opens a second stream and gets each message once on it. Headers and first frame (r4-m8): `Content-Type:
    text/event-stream`, `Cache-Control: no-cache, no-transform` (response compression is on by default — `next.config.js`
    sets no `compress` — and a compressor may hold small frames: Next's own streaming guide, "Compression",
    `node_modules/next/dist/docs/01-app/02-guides/streaming.md:714-716`), then `retry: ${E2E_BRIDGE_RETRY_MS}` and ONE
    `heard` frame at once on subscribe, so `open` and the kit's response detector fire without waiting a keepalive.
    **The cut (I-3, E0):** `DELETE /api/e2e/realtime-bridge?channel=` (same flags, same 404) ends every open stream on
    that channel and refuses new ones until `POST …?channel=&restore=1`; a refused GET answers a plain 404 (not 200, not
    `text/event-stream`), which FAILS the browser's connection as intended (I5-1); test infrastructure for E0 only, so it
    gets route tests but no mutant.
  - **Client (P1):** built with `NEXT_PUBLIC_E2E_REALTIME_BRIDGE=1`, swaps only the `connect` dependency for
    `e2eBridgeTransport` over `EventSource`: the token from `mintOverlayToken` (the real mint, I-4), URL carries the token
    reply's `channel`; `open` →
    `on.joined`; `addEventListener(FIXTURE_CHANGED_EVENT)` and `addEventListener(SPONSORS_CHANGED_EVENT)` → `on.changed`
    (named events never reach `onmessage`, so no `onmessage` handler is used); `addEventListener(E2E_BRIDGE_HEARD_EVENT)`
    → `on.heard`; any other event → nothing; `error` → `on.left`. **Reconnect (I5-1):** the browser retries a stream the
    server ENDED, but a non-200 or non-`text/event-stream` answer fails the connection for good (`readyState` CLOSED,
    and the user agent "does not attempt to reconnect" — HTML Living Standard, server-sent events), and the hook does not
    reconnect on `left` (4b's replacement lives in the real transport, not here). So the client recreates its own
    source: on `error` with `readyState === EventSource.CLOSED` it opens a NEW `EventSource` on the same URL after
    `E2E_BRIDGE_RETRY_MS`, one attempt per period, never while one is CONNECTING or OPEN, and stops for good once the
    closer has run. This is e2e-only code, and it is a connect, not a read: the read comes from `open` → `on.joined`.
    The closer calls `close()` on the current source and cancels a pending recreate.
  - **Kit (N2):** never set `E2E_REQUIRE_REALTIME` job-wide (`device-links.spec.ts` and
    `walkthrough/console-device-live-sync.spec.ts` use the kit on the pad's real transport and would red).
    `watchFixtureRealtime` (`e2e/realtime-propagation-kit.ts:103`, join detector `:132-147`) gains a per-call
    `requireRealtime` option; the overlay specs pass `process.env.NEXT_PUBLIC_E2E_REALTIME_BRIDGE === "1"`. A bridge
    join is detected from `page.on("response")` on the bridge path with status 200, `text/event-stream`, AND the URL's
    decoded `channel` query parameter equal to `fixture:${fixtureId}`, as the websocket detector matches this fixture's
    topic (`:143`) — a second page's stream must not latch `joined` (r3-m8). Never `page.route` + `route.fetch()`, which
    buffers an endless stream.
  - **E2E premises T2 changes (I-3, r3-m5, m11)** — pins at Stage A `f99e984461`. Removing the poll removes premises,
    not only values: e2e runs on `main` only, so each of these would red after the merge. One shared budget replaces
    every overlay poll budget: `PUSH_STEP_MS = KEEPALIVE_MS` (exported from `e2e/overlay-kit.ts`, imported from
    `lib/realtime-events.ts`): a change that takes longer than one keepalive period to paint is no faster than proof of
    life, so it is not a push. **The sweep (I5-2), run from `apps/web/` at Step 0's commit:**
    `git grep -l -a -e data-transport -e STREAM_POLL_MS -e POLL_MS -e POLL_WAIT_MS -e __ovlPolls -e /overlay/fixtures
    -- e2e | sort > $TMPDIR/sw-a` → **56** files at Stage A `4bdcec9f9f` and `9e88bcd173` (44 without the last two terms;
    round 5's "16" was false). The files that touch an overlay page, `git grep -l -a -e /overlay/fixtures -e ovl- -e
    overlayUrl -- e2e | sort > $TMPDIR/sw-b` → **15** (m6-5: the three not in the first list are `e2e/helpers.ts`,
    `e2e/overlay-kit.ts` and `e2e/visual/capture.spec.ts`). The classification below counts their INTERSECTION,
    `comm -12 $TMPDIR/sw-a $TMPDIR/sw-b | wc -l` → **12**. Write all three counts and the three commands into the E2E
    ledger; a count that differs at Step 0's commit is re-classified before anything is edited:
    - **4 carry an overlay-poll premise T2 must move** (the list below): `stream-overlay.spec.ts`,
      `overlay-compositor.spec.ts`, `walkthrough/sponsor-stream-matrix.spec.ts`, `sponsors-edge-cases.spec.ts`.
    - **4 pass after T2 but name a path that is gone** (ledger only, no edit — a poll-sized bound is an upper bound on a
      push): `walkthrough/sponsors-journey.spec.ts:89-97,359,437` (`POLL_WAIT_MS` in the compositor page's showing
      windows; the scene comes by the loopback), `overlay-gallery.spec.ts:1029` (check 6's 16 s "longer than POLL_MS"
      window: the preview never subscribes, and 16 s > `KEEPALIVE_MS`), `walkthrough/scorepad-v3-football-shared-clock
      .spec.ts:40-46,79-82` (m5-13: "the overlay polls every 15 s", budget `OVERLAY_MS` `:83`; on the shared Pro org the
      keyless page joins the bridge and reads on join and on each push, so it still passes — the premise is false,
      AGENTS.md class 4), and `helpers/sponsor-relay-standin.ts:28` (a comment, "the relay door the page itself polls";
      its `POLL_WAIT_MS` at `:438` waits on the stream console's session state).
    - **4 touch an overlay page with no poll term on it**: `overlay-moments.capture.ts`, `overlay-readability.capture.ts`,
      `visual/manifest.json`, and `walkthrough/seazn-hosted.spec.ts` (its `STREAM_POLL_MS`, `:49,977-983,1040`, is the
      panel's own session poll).
    - **44 never read an overlay page**: the match centre's `mh-root` (`division-realtime-door`, `hub-knockout`,
      `spectator-w2-kit`, `spectator-hub`, `bracket-finish`, `match-room` …), the pad's own transport
      (`device-links`, `console-device-live-sync`), and the stream console's session poll (`STREAM_POLL_MS` /
      `POLL_WAIT_MS`: the capture and relay walkthroughs, `helpers/*` — ten of them import `overlay-kit`'s rig and sign-in
      helpers, but none opens `/overlay/fixtures` or reads an `ovl-` testid). T2 touches none.

    The premises T2 moves, line by line (the first group above):
    - `stream-overlay.spec.ts:1232-1321` (RT, keyed OBS): the wait (`:1285-1292`) accepts `"realtime"` OR `"bridge"`
      and then asserts the matching join (`watch.joined()`); the no-subscription branch (`:1295-1301`) fails under
      `requireRealtime`; outside it the fallback value is `"none"` (`:1300`). The tampered key (`:1314`): refused 403,
      no join, `data-transport="none"`.
    - `stream-overlay.spec.ts:1358-1444` ("subscribes private and paints a goal well under POLL_MS", `:1359`): a
      KEYLESS page on a Pro org, which mints 200 (`:1374`), so under the bridge it JOINS and reads `"bridge"` — not
      `"none"` (round 4 had this wrong). The wait (`:1395-1401`) accepts `"realtime" | "bridge"` and asserts the bridge
      join; the fall-through (`:1402-1410`, its `"poll"` at `:1409`) fails under `requireRealtime` — a Pro keyless page
      must join. The budget leaves `POLL_MS` (imported from `use-live-fixture`, `:41`, meaningless for the overlay
      after T2): paint within `PUSH_STEP_MS` (`:1427`, `:1437-1438`); retitle "…paints a goal by push within
      KEEPALIVE_MS". This is CI's proof that push paints fast.
    - `stream-overlay.spec.ts:718-867` (UNDO_CASES, badminton and cricket on a Pro org, `e2e/overlay-kit.ts:606-608`):
      the transport check (`:817`) accepts `["realtime", "bridge"]`; the poll tiers go (`OPEN_POLL_STEP_MS`,
      `SETTLED_POLL_STEP_MS`, `:745-751`); a step's path is the joined transport for the WHOLE step (`:839-841`:
      before === after, either value), anything else fails under `requireRealtime`; every step's budget is
      `PUSH_STEP_MS` (card up and card down alike — there is no settled tier without a poll); `test.setTimeout(120_000 +
      4 * PUSH_STEP_MS)`; the pre-write wait (`:806-813`) accepts both; the header comment (`:718-743`) is rewritten.
    - `stream-overlay.spec.ts:2142-2252` (page clock, "a six during the card's hold cuts it … on the poll that brings
      the six"): the premise "the next poll brings the score" becomes "the score's push brings ONE read". `__ovlPolls`
      (`:2170-2182`) now counts the reads a `changed` triggers; the step loops (`:2203-2204`, `:2218-2224`) wait for that
      count to rise, which may take zero steps — a push needs no page time; the anti-vacuity `held > 0` (`:2226`) is
      replaced by "the card is `hold` when the six is sent, and the read count rose by exactly one"; the poll premises
      (`:2152-2153`) and `MAX_STEPS`' poll term (`:2156`) go; "no page time passed" (`:2232`) stays. Retitle "…on the read
      the six's push brings".
    - `stream-overlay.spec.ts:2004-2013` (the describe's TIME comment, "OBS polls"), `:2066`, `:2102`, `:2122`, `:2257`,
      `:2271`: budgets `POLL_MS + …` → `PUSH_STEP_MS + …`. They pass as they stand (a poll-sized bound is an upper
      bound on a push), but they name a path that no longer exists.
    - `overlay-compositor.spec.ts:598-640` (E0): cutting the `/overlay` reads (`:615`) no longer makes stale — there is
      no poll to refuse (`blocked` stays 0, `:625`), and the bridge's `heard` frames keep health `ready`. New premise:
      cut the CHANNEL — the bridge's `DELETE` (Step 0b) for this fixture, which answers how many streams it ended
      (> 0, replacing `blocked > 0`). Expected: exactly one `seazn:score-stale=true`, not before `STALE_AFTER_MS −
      KEEPALIVE_MS` after the cut (the last `heard` came at most one keepalive earlier) and within `STALE_AFTER_MS +
      KEEPALIVE_MS + 3_000` (`STALE_AFTER_MS` from `overlay-health.ts:28`); restore with the `POST`; the bridge client,
      whose source the cut's 404 closed for good, recreates it after `E2E_BRIDGE_RETRY_MS` (I5-1; a source refused during
      the cut is recreated each period until the restore lets one through), joins and reads once →
      `seazn:score-stale=false` within `2 * E2E_BRIDGE_RETRY_MS + PUSH_STEP_MS` (a recreate already pending at the
      restore may be refused once more). `SCORE_STALE_AFTER_MS` and `STREAM_POLL_MS` leave the test (`:45`, `:621`,
      `:627`, `:632`). Retitle "E0 score stale: the channel cut off reads stale within the health rule, and fresh again
      on the rejoin". **Compositor (dormant path)**, kept because the poll's removal moves its premise. Its phone row
      (R53) is T9 Step 2's channel cut on `host=phone`: the same cut, the same window, read off the page's title
      (`seazn-overlay:stale`, then `fresh`), because the phone reads Stage A's titles, not the compositor's signals.
    - `overlay-compositor.spec.ts:693-716` (E5, OBS without `host=compositor`): after T2 a browser host DOES draw
      scenes from its own slate and health (the phase rules), so "no scene ever" is no longer the claim. Kept: the
      compositor's phase never reaches it (the loopback script serves `reconnecting`) and the loopback is never called.
      Window (`:703`): `STALE_AFTER_MS + KEEPALIVE_MS` on a live, healthy fixture — the soonest a browser-host scene
      could appear is a stale; retitle "E5 OBS: the same URL without host=compositor — the compositor's phase never
      reaches it, and the loopback is never called". Compositor (dormant path), from the browser host's side; there is
      no phone row, because the phone never takes the compositor's phase.
    - `overlay-compositor.spec.ts:718-760` (E6): the phase "arrives by the poll" (`:737`, `:748`) → by the heartbeat's
      fixture nudge (Files: `heartbeat.ts`); retitle; the budgets (`:738`, `:749`) become `PUSH_STEP_MS + 3_000`, and
      the reload's (`:755`) keeps its loopback-fallback term on top of that. Compositor (dormant path): the programme
      phase is the compositor's alone. On a phone the phase follows fixture status (Step 1's phase table, phone rows).
    - `overlay-compositor.spec.ts:787` (E7) `DELAY_MS + STREAM_POLL_MS + 2_000` → `DELAY_MS + PUSH_STEP_MS + 2_000`;
      `:1469` (S15) `BREAK_LINES_MS`' `STREAM_POLL_MS` → `PUSH_STEP_MS`. `:1164` and `:1180` time the stream console's
      own session poll, not the overlay: unchanged. Compositor (dormant path): the presentation delay and the
      proof-of-play lines exist only there (a phone presents at once, `overlay_delay_ms` 0, and records no airing until
      T4b).
    - `walkthrough/sponsor-stream-matrix.spec.ts` J1–J4 (`CATCH_UP_MS`, `:101-103`: "one poll of its own" on the
      compositor page; every journey's `expectCarousel` after a roster change, `:633,639,717,724,793,825,890,894`):
      with the poll gone the change reaches the page by Step 5a's nudge (R29), so `CATCH_UP_MS = PUSH_STEP_MS +
      SCENE_CAROUSEL_MS`. `expectRoster` (`:411-414`) polls the server's plan read, not the page: unchanged.
      **Phone row (R53):** J1 also opens a `host=phone` page on the same fixture, first, and its carousel catches up
      within the same `CATCH_UP_MS` after the roster change. The nudge reaches every host, and the phone is the one
      that streams.
      Until then it is red after T2 and owed by name in the ledger.
    - `sponsors-edge-cases.spec.ts` E3 (I5-2): the mid-stream tick (`:224-229`, "both sponsors air after the overlay's
      next poll", `POLL_WAIT_MS + TWO_SHOWINGS_MS + SCENE_CAROUSEL_MS`) reaches the page by Step 5a's nudge from the
      sponsor patch; the rotation switched OFF (`:241-245`, "the card leaves the stream", `POLL_WAIT_MS +
      SCENE_CAROUSEL_MS`) by Step 5a's nudge from `putStreamSettings` — without that call site it stays up until the next
      score, and this spec reds on `main`. Both budgets `POLL_WAIT_MS` → `PUSH_STEP_MS`, the messages say "by the
      push"; `POOL_HOLD` (`:97-102`) prices the same two waits (`:97`, `:100`) and takes `PUSH_STEP_MS` there, while its
      last term (`:102`, "the end") is the stream console's session poll and stays. `:373`,
      `:614`, `:626` time sponsor-click rows, not the page: unchanged. `POLL_WAIT_MS` is imported from
      `e2e/helpers/stream-slot-pool.ts:111` (`STREAM_POLL_MS + 5_000`), which is why the old `POLL_MS` sweep missed it.
  - **Guards (N3):** extract the deploy-file walk of `settled-poll-override.test.ts:26-64` (every `Dockerfile*`,
    `fly*.toml`, and the workflows that run `flyctl`) into a shared helper and assert neither bridge flag appears;
    reuse its positive half (`:67-94`): all four Playwright jobs in `e2e.yml` set both flags at job level. Add both
    flags to `scripts/ci-local.sh` `e2e_env` (`:320-346`) and pin them in `lib/__tests__/e2e-ci-wiring.test.ts`.

**Files:**
- Modify: `components/overlay/live/use-overlay-live.ts:22-45,193,200` (deps type, opts `:44` widened, effect keyed on
  `fixtureId`, `host`, `overlayKey`, `relay?.sid`, `relay?.st` — I11; returns `receivedAt`, `channel`); 4b's
  `live/overlay-live-transport.ts` at `4bdcec9f9f`: the target type `:23` widens (the connector `:57-87`, the channel
  keeper `:95-153`, `overlay-token-keeper.ts` and `overlay-channel-state.ts` are 4b's and stay as they are),
  `readOverlayAsPhone` `:54-55` becomes the per-host read, `BROWSER_CHANNEL_DEPS.mint` `:156` becomes
  `mintOverlayToken` (I-4)
- Create: `lib/realtime-events.ts` (P2), `live/overlay-token-mint.ts` (I-4), `live/e2e-bridge-transport.ts`,
  `lib/e2e-realtime-bus.ts`, `app/api/e2e/realtime-bridge/route.ts` (GET stream, DELETE cut, POST restore); Modify
  `lib/realtime.ts:93-125,166-168` (bus tap; `fixtureMessage` imports `FIXTURE_CHANGED_EVENT`),
  `live/overlay-live-transport.ts:52,124-126` (`KEEPALIVE_MS` re-exported; the event at `:124` imported, and — the ONE
  edit inside 4b's channel keeper (m6-1) — a second `.on("broadcast", { event: SPONSORS_CHANGED_EVENT }, () => { if
  (live()) on.changed(); })` chained after `:124-126` in `open()` (`:119-130`), behind the SAME `live()` generation
  fence (`:121`), Step 5a); the shared deploy-walk helper beside `settled-poll-override.test.ts`;
  `scripts/ci-local.sh:320-346`
- Modify (m6-2): 4b's test double `live/__tests__/fake-realtime.ts`, which keeps ONE `broadcastCb` per channel (`:39`;
  `on` stores it at `:115-118`, so a second `.on` overwrites the first; `publish` delivers to it at `:159-166`;
  `lateChangeFrom` `:188`). It becomes a map of callbacks keyed by the filter's `event`. `publish(event =
  FIXTURE_CHANGED_EVENT)` and `lateChangeFrom(n, event = FIXTURE_CHANGED_EVENT)` call only that event's callback, and
  the defaults keep every existing call — 4b's `overlay-live-token.test.tsx` and `overlay-token-keeper.test.ts`, its
  only importers at `9e88bcd173` — meaning what it meant. Its own test is `live/__tests__/fake-realtime.test.ts`
  (Step 1).
- Modify (Step 8, R20 + I-1): `components/overlay/overlay-scene.tsx:80-82` (`OverlaySceneBackdrop` takes `backdrop`),
  `core/phase.ts` (`sceneBackdropFor`), `app/globals.css:2214-2220` (`.ovl-scene`), the core's render of the backdrop
  (was `overlay-stage.tsx:448`). `core/build-frame.ts`'s `frame.sceneBackdrop` is dropped (R53, round 13 premises:
  its one reader was T6b's dropped panel); T1's interface comment naming it is superseded, and T1's text is not
  edited (it is being implemented)
- Modify (Step 5a, R29, I5-2, I5-3): Create `server/sponsors/overlay-nudge.ts`; Modify `lib/realtime.ts:166-168`
  (`sponsorsMessage(fixtureId)` beside `fixtureMessage`; `FixtureUpdateReason` `:127` unchanged),
  `server/usecases/sponsors.ts:189-191` (`expirePublicSponsors`), `:196-202` (`bustPublicSponsors`), `:1081`, `:1358`
  (the paid and refunded webhooks' tails), `server/usecases/sponsor-deals.ts:769-775` (the sweep's tail),
  `server/sponsors/stream-settings.ts:64-83` (`putStreamSettings`, the rotation switch)
- Modify (Step 8b, I-2 + R28 as amended by R63): `core/phase.ts` (`reconnectingFeedFor`), `core/build-frame.ts`
  (`frame.reconnectingFeed`), `components/overlay/overlay-slate.tsx:327-332` (the Reconnecting line picks its key),
  4 × `dictionaries/*/public.json` (the new `scoreLine` beside `:792`, and `:792`'s copy replaced),
  4 × `dictionaries/*/marketing.json` (`product.streaming.faq.4.a`, en `:586`), `lib/i18n-keys.ts` via gen-keys
- Modify: `components/public-site/live-score-data.ts:203-210,212-218` (`realtimeTokenPath` and
  `fetchPublicRealtimeToken` take `relay?`)
- Modify: `server/overlay/overlay-access.ts:88-103`, `app/api/v1/public/fixtures/[id]/realtime-token/route.ts:34-43`,
  `server/api-v1/openapi.ts:367` (`sid`, `st` query)
- Modify: `server/usecases/stream-sessions/heartbeat.ts` (publish `fixtureMessage(fixtureId, "event")` AFTER the
  beat's transaction commits, on ANY stored-phase change, not only the `programmePhaseRowMatters` subset `:41-46`;
  I10, m9)
- Create: `core/use-presentation-delay.ts` (verbatim move from `use-live-fixture.ts:168-~330`, `DRAIN_MS` `:78`), `core/phase.ts`
- Modify: `components/overlay/use-compositor-signals.ts:46-102` (`health` replaces `lastSuccessAt`), `core/overlay-core.tsx`,
  `app/overlay/fixtures/[fixtureId]/page.tsx:143-182`; `use-live-fixture.ts:93-117` (delete overlay-only options;
  `match-centre.tsx:60` passes none)
- Modify: `.github/workflows/e2e.yml` (both bridge flags in the four Playwright jobs; no `E2E_REQUIRE_REALTIME`),
  `apps/web/e2e/realtime-propagation-kit.ts:103-147`, `e2e/overlay-kit.ts` (`PUSH_STEP_MS`), and every spec line in
  Step 0b's "E2E premises" list (I-3): `e2e/stream-overlay.spec.ts:718-867,1232-1321,1358-1444,2004-2013,2066,2102,
  2122,2142-2252,2257,2271`, `e2e/overlay-compositor.spec.ts:45,598-640,693-716,718-760,787,1469`,
  `e2e/walkthrough/sponsor-stream-matrix.spec.ts:101-103` (`CATCH_UP_MS`; m5-14), `e2e/sponsors-edge-cases.spec.ts:97-102,
  224-229,241-245` (I5-2)
- Tests: `live/__tests__/use-overlay-live.test.tsx`, `core/__tests__/{phase.test.ts,use-presentation-delay.test.tsx,
  overlay-core-live.test.tsx,scene-backdrop.test.tsx}` (`build-frame-host.test.ts` dropped with `frame.sceneBackdrop`,
  R53),
  `server/overlay/__tests__/overlay-access-realtime.test.ts`,
  `app/api/v1/public/fixtures/[id]/realtime-token/__tests__/route-hosts.test.ts`, `app/api/e2e/realtime-bridge/__tests__/route.test.ts`,
  `lib/__tests__/scrub-relay-page-token.test.ts` (one case), `use-compositor-signals.test.ts`, `overlay-stage-compositor.test.tsx`
  (incl. its exact backdrop HTML pin `:158` and the camera-line pin `:164`), the two stage tests that ride the poll
  (round 9): `overlay-stage-undo-reopens.test.tsx` (`:42,215-225,358,366` — rewired onto the event-keyed fake, one
  `changed` per write and one read per `changed`, its decide → undo → re-decide → undo sequence and its counts kept;
  T3's R40 harness is built on it) and `overlay-stage-sponsor.test.tsx` (`:19` and its `STREAM_POLL_MS` steps
  `:215-600`, each a `changed` instead of a poll). **How the rewired harness reaches the real stage (r7-I4)** — the
  same three answers for both files, written once in a shared `components/overlay/__tests__/_live-harness.ts`:
  - (a) **Injection:** the core takes a test-only `liveDeps?: Partial<OverlayLiveDeps>` prop and hands it to
    `useOverlayLive(target, liveDeps)` (the hook already accepts overrides, `use-overlay-live.ts:42-46`, read through a
    ref so an inline object never resubscribes, `:53-57`); no production caller passes it (Step 4 pastes
    `git grep -a -n "liveDeps" -- apps/web/src ':!**/__tests__/**'`, whose only hits are the core's own prop and its
    hand-off — the core is rendered from `app/**` and from `components/**` too, the console preview and the gallery;
    r8-m11). The harness passes ONLY `connect`:
    `createOverlayChannelConnector({ mint: mintOverlayToken, client: async () => rt.client, now: () => Date.now() })`
    over 4b's event-keyed fake `rt` (`live/__tests__/fake-realtime.ts`) — the REAL connector, the REAL mint, the REAL
    read for the host; only the socket is fake. The fake hears what `scoreEvent` itself publishes: the harness sets
    `E2E_REALTIME_BRIDGE=1` (`vi.stubEnv`, `FLY_APP_NAME` unset), subscribes to `lib/e2e-realtime-bus.ts` and forwards
    each message on `fixture:<id>` to `rt.publish(message.event)` — the real producer (Step 0b's tap in `broadcast()`),
    so no test emits `changed` by hand.
  - (b) **The token mint:** the harness's `fetch` stub answers `realtimeTokenPath(...)` through the REAL token route
    handler (`app/api/v1/public/fixtures/[id]/realtime-token/route.ts:28`) as it answers the overlay path through the
    overlay route (`overlay-stage-undo-reopens.test.tsx:73-76`'s stub refuses every other URL — keep that refusal for
    anything else). Credentials are real, on the harness's pro org: the browser host's `?key=` from `overlayKeyFor(id)`
    (`server/overlay/overlay-key.ts:34`), the phone's from `phoneOverlayKeyFor` over an active stream code, as
    `server/overlay/__tests__/load-sponsor-plan.test.ts:320-328` makes it (the stub's path match takes the phone door's
    query, `overlayPollPath(id, undefined, { phoneKey })`). A
    refused mint fails the test by name (with no grant, C4 leaves the page on its one read and every later row would be
    vacuous).
  - (c) **Timers:** `vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"]
    })` — the queue's holds and `RESULT_TO_FINAL_MS` read `Date.now()` and arm `setTimeout`
    (`use-moment-queue.ts:76,102-105`), so real timers would run every hold in real time; `settle()` (`:93-101`, today a
    real `setTimeout(r, 5)`, which would hang) loops until no request is in flight, and each turn both yields through
    `setImmediate` (NOT faked) and runs `await vi.advanceTimersByTimeAsync(0)`. The zero advance is load-bearing: 4b's
    fake socket reports its join and delivers each broadcast through `setTimeout(…, 0)` (`fake-realtime.ts:66,161-166`),
    which this config fakes, so `setImmediate` turns alone would never join the channel or deliver a `changed` and every
    row would go vacuous (r8-m3). A zero advance moves no hold forward. Postgres and the route never wait on a JS timer
    to make progress, so their I/O completes between `settle()` turns; if any DB call hangs under this config the step
    hands back naming the call — it never falls back to real-time holds. First run: the file's existing decide → undo
    → re-decide → undo sequence green on the new clock,
    with a clock pin — a slab's measured hold equals `OVERLAY_MOMENT_HOLD_MS` in fake ms.

  The list goes on: `live/__tests__/overlay-live-transport.test.ts`,
  `live/__tests__/overlay-token-mint.test.ts` (I-4), 4b's `live/__tests__/overlay-live-token.test.tsx` (Step 9),
  `live/__tests__/e2e-bridge-transport.test.ts` (P1), `lib/__tests__/e2e-realtime-bus.test.ts`, `e2e-ci-wiring.test.ts`,
  `server/sponsors/__tests__/overlay-nudge.test.ts` and `components/overlay/live/__tests__/sponsors-event-routing.test.ts`
  (Step 5a), `core/__tests__/reconnecting-line.test.tsx` (Step 8b), `core/__tests__/title-protocol.test.tsx` (root's
  condition (a)), `live/__tests__/fake-realtime.test.ts` (m6-2); Stage A's own `live/__tests__/overlay-health.test.ts`
  runs UNCHANGED in Step 4 (it is the strings' literal pin, `:20-94`, and T2 never edits it)

**Interfaces — Produces:**
```ts
export type OverlayHost = "phone" | "compositor" | "browser";
export type OverlayLiveTarget = { fixtureId: string; host: OverlayHost; overlayKey?: string; relay?: { sid: string; st: string } };
export function useOverlayLive(opts: OverlayLiveTarget, overrides?: Partial<OverlayLiveDeps>):
  { data: OverlayLiveData | null; receivedAt: number | null; health: HealthState["phase"]; channel: "none" | "joined" | "lost" };
export function usePresentationDelay<T>(latest: { data: T; receivedAt: number }, delayMs: number):
  { data: T | null; awaitingDelay: boolean; presentationNowOffsetMs: number };
// caller seeds: { data: live.data ?? initial, receivedAt: live.receivedAt ?? mountedAtMs } (no read at mount; M2)
export const RESULT_TO_FINAL_MS = 60_000;      // core/phase.ts (R17)
export function overlayPhaseFor(i: { host: OverlayHost; programmePhase: ProgrammePhaseWire | null; slate: SlateState;
  health: HealthState["phase"]; channel: "none" | "joined" | "lost"; endedForMs: number | null }): ProgrammePhaseWire | null;
export async function overlayEarnsRealtime(fixtureId: string, q: DoorQuery & { purpose?: string }): Promise<boolean>;
export const e2eBridgeTransport: ConnectOverlayChannel;   // live/e2e-bridge-transport.ts
// lib/realtime-events.ts (client-safe, P2)
export const FIXTURE_CHANGED_EVENT = "state_changed"; export const KEEPALIVE_MS = 10_000;
export const E2E_BRIDGE_HEARD_EVENT = "heard"; export const E2E_BRIDGE_RETRY_MS = 1_000;
export const SPONSORS_CHANGED_EVENT = "sponsors_changed";   // Step 5a, I5-3: heard by the two overlay transports only
// live/overlay-token-mint.ts (I-4) — the ONE mint; OverlayChannelDeps.mint and the bridge both use it
export function mintOverlayToken(target: OverlayLiveTarget): Promise<PublicRealtimeToken>;
// core/phase.ts (Step 8, R20 + I-1; Step 8b, I-2)
export type SceneBackdrop = "solid" | "see-through";
export function sceneBackdropFor(host: OverlayHost): SceneBackdrop;              // compositor solid, else see-through
export function reconnectingFeedFor(host: OverlayHost): "camera" | "score";     // compositor camera, else score
// server/sponsors/overlay-nudge.ts (Step 5a, R29)
export async function nudgeSponsorOverlays(orgId: string): Promise<number>;     // fixtures nudged; never rejects
// lib/realtime.ts (Step 5a, I5-3): { topic: `fixture:${id}`, event: SPONSORS_CHANGED_EVENT, payload: { v, at }, private: true }
export function sponsorsMessage(fixtureId: string): RealtimeMessage;
// OverlayFrame (T1) + reconnectingFeed: "camera" | "score" (Step 8b). No sceneBackdrop field (dropped, R53: its one
// reader, T6b's compositor-only panel, is dropped); the backdrop is the core's alone
```
Phase rules: compositor → `programmePhase`. Phone/browser: `warming` → `"waiting"`; `live` + `health === "stale"` +
`channel !== "none"` → `"reconnecting"`, else `"live"`; `ended` → `"final"` once `endedForMs >= RESULT_TO_FINAL_MS`,
else `"live"`; mounting on an ended fixture counts as held; leaving `ended` (undo of the winning ball) resets
`endedForMs` to null. `sceneFor` (`overlay-scene.tsx:47`) is unchanged; `SPONSOR_CAROUSEL_SCENES` (`overlay-scenes.ts:35`)
applies on every host (carousel logging stays compositor-only in T2; T4b reverses that for `host=phone`, R61); a
cancelled fixture's scene gets no carousel (a core
decision, here, m1). `data-transport` after T2 is `"realtime" | "bridge" | "none"` (`"poll"` is gone; m11).
`overlayEarnsRealtime` holds every door's realtime decision: relay `sid`+`st` verified (`relayPageAccess`) and
`streaming.overlay` → true; the phone key → today's `phoneKeyEarnsRealtime` (`:93-103`, now private; no `host` needed,
the phone's token URL carries none — I13); the OBS `?key=` → `verifyOverlayKey` + `fixtureOverlayEntitled` moved from
`route.ts:35,40`. Reads: phone `fetchOverlayFixture(id, undefined, {phoneKey})`, compositor `fetchOverlayFixture(id,
relay)`, browser `fetchOverlayFixture(id)`. Health `drawn` fires when a read commits, so on a delayed host `ready`/`fresh`
precede the painted score by `delayMs` — accepted and documented in the module header (M8). **A stale read is dropped
(R40, round 10, r7-I2; kept in round 11, Calls R40 rule 5):** the hook keeps the highest `lastSeq` it has applied
(null ≡ 0), seeded from a new REQUIRED option `seedLastSeq: number | null` that the core passes as `initial.lastSeq`
(the server-rendered read; r8-m1). A read below it is NOT applied. What a dropped read sets, exactly: `ok` (it is a
successful read for the one-retry rule, so `retried` is not set) and NOTHING else — no `setSnap`, so no `drawn`, no
proof of life, and `hasData` and `retried` keep the values they had. So a LOADING page whose first read is dropped still
re-reads on the next heartbeat (`:121`), and a STALE page re-reads on each heartbeat until a read is applied. That is
bounded by the public doc's lag, not a poll: the doc is "up to 30 s" behind (`server/overlay/load.ts:280-281`) and
`last_seq` never legitimately falls (round 10 premises), so at most ⌈30 000 / `KEEPALIVE_MS`⌉ = 3 dropped reads per lag
episode. Only the public door can drop at all: the phone and relay doors read base tables (`overlay-access.ts:86`), and
no title consumer reads the public door (r8-m1). A drop can cause neither `stale` nor `fresh`; it can only DELAY `fresh`
by the doc's lag. A read with an EQUAL `lastSeq` is applied. `overlay-health.ts` is untouched by it.

**Do NOT touch:** `overlay-health.ts` — not its rules, its strings, its timings or its exports (root's condition (a);
any change is a message to root first); Stage A 4b's channel keeper (`overlay-live-transport.ts:95-153`) with ONE
carve-out (m6-1): the second event filter in `open()` (`:119-130`), chained after the `state_changed` filter
(`:124-126`) and fenced by the same `live()` generation check (`:121`) — so a replaced channel never speaks for the
current one, as 4b already guarantees for `state_changed`. Everything else in the keeper — generations, `feed`,
`replace`, `close` — has no behaviour change. `overlay-token-keeper.ts` and `overlay-channel-state.ts` are untouched
(only the transport's default mint changes, I-4),
`useProgrammePhase`, the moment queue, sponsor code beyond Step 5a's one deferred call per roster-write site and the
rotation switch (no planner, tier or airing change), the pads' and the match centre's channel filters
(`use-fixture-stream.ts:64`, `use-live-fixture.ts:329`), capture-phone's URL.

- [ ] **Step 1: Write the failing tests**
  - `phase.test.ts` › `the phase table` — hosts × slate {warming, live, ended-held, ended-not-held} × health {loading,
    ready, stale} × channel {none, joined, lost}, programmePhase {null, waiting, live, reconnecting, final} varied for
    compositor only; expected scene ids from a table beside the §6.3a quote; `expect(count).toBe(2*4*3*3 + 4*3*3*5)`
    (= 252, M9). Plus rows: 59 999 vs 60 000 ms; mount-on-ended; ended → live after an undo resets the hold (M12);
    Review Focus 2 (browser, live, stale, `channel: "none"` → no scene).
  - `phase.test.ts` › **R40, Result → Final under undo** (phone and browser, phone first; positive/negative pairs,
    counted 3): undo
    at 30 000 ms into the Result hold → `"live"`, and still `"live"` at the first decide + 60 000 (the hold is
    cancelled; pair: no undo → `"final"` at 60 000); undo after `"final"` → `"live"` (pair: no undo → stays
    `"final"`); re-decide after an undo → `"final"` at the RE-DECIDE + 60 000, not at the first decide + 60 000 (the
    differential row — the two answers differ by the undo's gap). Through the real path in
    `overlay-stage-undo-reopens.test.tsx` (rewired, above): real `scoreEvent` decides, `core.void` undoes, the real
    route answers, fake timers run the 60 s; the Result card's and Final's DOM read at each step. Each row runs on
    `host=phone` first (R53: the phone door's read, as T3's real path) and then on the browser host. Mutate, once each
    (r7-m5): the reset on leaving `ended` (M12's line) removed → the THIRD (differential) row dies — it is the named
    killer; the first row dies on that mutant only if `endedForMs` is kept apart from the slate, so it is not claimed
    for it and gets its own: `overlayPhaseFor` answering from `endedForMs` while `slate` is not `ended` → the first row
    dies (`"final"` at the first decide + 60 000 instead of `"live"`).
  - `use-overlay-live.test.tsx` › `browser and compositor: one read per join and per message, none on a clock` (fake
    timers, 120 s idle → 1 read; one `changed` → 2; compositor read got `relay`); `no channel: exactly one read, stale
    after 20 s, data kept`; `joined then left → "lost"`; `re-render with an equal new relay literal connects once` (I11).
    (The C2 token-TTL case is Step 9.) **R40, the stale read (round 10, r7-I2; round 11, r8-m1; positive/negative
    pairs, every row named, counted 6, on every host):** (S1) `seedLastSeq` 0, reads answering `lastSeq` 5, then 3 →
    the hook's `data` still carries 5 (pair: 5 then 6 → 6); (S2) 5 then 5 → applied (an equal `lastSeq` is not stale;
    the class-13 direction); (S3) `seedLastSeq` 7, then a read at 6 → `data` is still `initial`'s (pair: a read at 7 →
    applied); (S4) null after 0 → applied (null ≡ 0); (S5) **loading:** `seedLastSeq` 7 and the page in `loading`, the
    first read answers 6 → no `ready` title, and the next heartbeat (`heard`) reads again; that read answers 7 →
    `ready` (pair: the first read answers 7 → `ready` at once); (S6) **stale:** a `ready` page at 5 goes `stale` on
    silence; a heartbeat's read answers 4 → no `fresh` title, and the next heartbeat reads again; that read answers 5 →
    `fresh` (pair: the first answers 5 → `fresh` at once). S5 and S6 observe the drop through TITLES (`deps.setTitle`),
    the one surface a `drawn` in `ready` would hide (`overlay-health.ts:49-52`). Mutate, each once: the comparison
    removed → S1, S3, S5 and S6 die, and T3's real-path stale row with them; a dropped read setting `hasData = true` →
    S5 dies (the loading page never re-reads); `seedLastSeq` ignored (the watermark starts at 0) → S3 dies.
  - `overlay-core-live.test.tsx` › core render with fake deps: connect rejects → after `STALE_AFTER_MS` title stale,
    `ovl-scene` absent; joined then left + stale → `data-scene="reconnecting"` (the wiring, not the pure fn; I13).
  - `route-hosts.test.ts` (DB-gated) › the token route fed the EXACT URLs `realtimeTokenPath` builds for phone, browser
    with key, browser keyless on an org with `realtime` (C4, M17), compositor `sid`+`st` → 200; foreign fixture, tampered
    `st`, org without `streaming.overlay`, keyless without `realtime` → 403 (positive and negative per door).
  - `scrub-relay-page-token.test.ts` › `the overlay token URL loses st=, keeps sid` (pin; F10).
  - `use-compositor-signals.test.ts` › `score stale follows health`: 60 s ready with no read → no stale line; stale →
    one line.
  - `use-presentation-delay.test.tsx` › moved tests + `arrivals presented delayMs later` (t=0 and 4 000 with
    `delayMs` 10 000 → first in [10 000, 11 000), second in [14 000, 15 000)).
  - `heartbeat` test › `a recorded phase change publishes one fixture message; an unchanged phase publishes none`.
  - `realtime-bridge/route.test.ts` › `404 without the flag`; `404 with the flag under FLY_APP_NAME`; `with
    SUPABASE_SERVICE_ROLE_KEY unset, one publishFixtureUpdate → one "event: state_changed" frame on the token's channel`
    (N1); `an idle stream writes one "event: heard" frame per KEEPALIVE_MS and no comment line` (P1); `a message on
    another channel writes nothing`; `the response carries Cache-Control: no-cache, no-transform, then retry:
    E2E_BRIDGE_RETRY_MS and one heard frame before any keepalive` (r4-m8); `DELETE ends every open stream on that
    channel and answers the count, a new GET is refused with a plain 404 (no text/event-stream) until POST restore, and
    another channel's stream is untouched` (I-3, E0's cut; I5-1; both 404 without the flag); `a sponsorsMessage on the
    channel → one "event: sponsors_changed" frame` (I5-3).
  - `overlay-token-mint.test.ts` (I-4; the REAL `mintOverlayToken` driven through 4b's `createOverlayChannelConnector`
    over 4b's fake client and fake clock, `live/__tests__/fake-realtime.ts`; `fetch` stubbed to answer `fakeJwt` tokens
    of 3 600 s and record each URL) › per host — phone (`overlayKey`), OBS browser (`?key=`), compositor (`relay`
    `sid`+`st`), counted 3 — `the FIRST mint and a RE-MINT past the keeper's remintAt (REMINT_AT_LIFE of the token's
    life, overlay-token-life.ts:7) both request realtimeTokenPath(fixtureId,
    OVERLAY_REALTIME_PURPOSE, key, relay) with that host's credentials` (the expected URL from the path builder the token
    route's own `route-hosts.test.ts` proves, never from the mint); `a replacement after a server close mints with the
    same credentials` (4b's replacement path, `overlay-live-transport.ts:131-143`); `the compositor's URL carries sid
    and st, and no host's URL carries a credential it was not given`.
  - ~~`build-frame-host.test.ts` (I-1) › `frame.sceneBackdrop` per host~~ — dropped with the field (R53). The
    backdrop per host stays proven by Step 8's `scene-backdrop.test.tsx`, phone rows first.
  - `e2e-realtime-bus.test.ts` (r3-m2) › `after the request aborts, the listener count returns to its baseline and a
    publish writes nothing`; `a subscriber that joins after a publish receives nothing old`; `two streams on one channel
    (a reloaded page) each receive a message once`.
  - `e2e-bridge-transport.test.ts` (P1; fake `EventSource` whose `readyState` the test sets, fake token fetch, fake
    clock) › `the stream URL carries the token reply's channel`; `open → joined`; `a FIXTURE_CHANGED_EVENT frame →
    changed`; `a SPONSORS_CHANGED_EVENT frame → changed` (I5-3); `any other named event → nothing`; `a heard frame →
    heard`; `error → left`; **I5-1:** `error with readyState CLOSED → a new EventSource on the same URL after
    E2E_BRIDGE_RETRY_MS, and its open → joined` (sources counted: exactly 2); `error while CONNECTING → no new source`
    (count stays 1 past 3 × E2E_BRIDGE_RETRY_MS — the negative beside the positive above); `a refused recreate (CLOSED
    again) tries once more one period later, never sooner`; `the closer closes the stream and cancels a pending
    recreate` (count stays at its value past the period).
  - `fake-realtime.test.ts` (m6-2: the double first, so nothing below runs on a fake that cannot see two listeners) ›
    `two filters on one channel: publish(FIXTURE_CHANGED_EVENT) calls only the first, publish(SPONSORS_CHANGED_EVENT)
    only the second` (calls counted, 1 and 1); `one filter: a publish of another event calls nothing` (0 — the negative
    beside that positive); `publish() with no event is FIXTURE_CHANGED_EVENT` (the default that keeps 4b's tests meaning
    what they meant). Mutate: the map collapsed back to one slot → the first row dies.
  - `overlay-live-transport.test.ts` (on the extended fake) › `the real transport subscribes to token.channel for
    FIXTURE_CHANGED_EVENT and SPONSORS_CHANGED_EVENT, each → changed` (one `changed` per publish, counted 2; the
    constants from `lib/realtime-events.ts`, the same ones the bridge uses; N4); `a sponsors message from a REPLACED
    channel is ignored` (m6-1: after a server close and the replacement, `lateChangeFrom(0, SPONSORS_CHANGED_EVENT)` →
    0 `changed`, while `lateChangeFrom(1, SPONSORS_CHANGED_EVENT)` on the current channel → 1 — the fence's positive
    and negative).
  - `title-protocol.test.tsx` (root's condition (a); Stage A's protocol, imported, never retyped) › `every host writes
    Stage A's titles at Stage A's times` — per host, counted 3 (phone key, browser `?key=`, compositor `sid`+`st`): the
    REAL host entries (`PhoneOverlayStage` for the phone key, `OverlayStage` for `?key=` and for `sid`+`st`), each
    calling `useStageElement` over the extended fake, a fake clock and a recording `setTitle`, one event script for all
    three (join and read; idle for `3 * ALIVE_EVERY_MS`; the channel cut for `STALE_AFTER_MS`; a rejoin and its read).
    The expected titles AND the clock time of each come from feeding the same script to Stage A's own
    `initialHealth`/`nextHealth` (`overlay-health.ts:38,44`), with `ALIVE_EVERY_MS` and `STALE_AFTER_MS` imported: never
    a typed string or number (the strings are module-private, `:31-36`). Each host's record === that sequence, and the
    sequence holds all four kinds (`ready`, `alive:<n>`, `stale`, `fresh`), so a script that never reaches one cannot
    pass. `overlay-health.ts is the only module that names a title` — over `apps/web/src`'s non-test `.ts`/`.tsx` (files
    scanned counted, > 0), the literal `seazn-overlay:` is in exactly one file, `overlay-health.ts`, and
    `document.title` is assigned only by the hook's `setTitle` (`use-overlay-live.ts:33`). `the liveness T2 adds beats
    Stage A's stale rule` — `KEEPALIVE_MS < STALE_AFTER_MS`, both imported. Mutate: the compositor core writes a title
    of its own on mount (the compositor row and the scan die); the hook's silence timeout (`use-overlay-live.ts:136`,
    `STALE_AFTER_MS`) shortened for a non-phone host (the browser and compositor rows go `stale` early and die). Per
    host, the same render also asserts T1's seam (T1 review m8; nothing proved the phone host yet): `data-design` on
    the root, exactly ONE `ovl-watermark`, and the match timer in the bug header for a sport outside `CLOCK_SPORT_KEYS`.
  - deploy guard › `neither bridge flag in any Dockerfile*, fly*.toml or flyctl workflow` (files scanned counted > 0)
    and `every Playwright job in e2e.yml sets both` (jobs counted === 4) (N3); `e2e-ci-wiring` pins `ci-local.sh`.
  - `designs/__tests__/design-contract.test.tsx` › `every design's top Component is hookless` (T1 review m1; Global
    Constraints): every design in `DESIGN_BY_SPORT` plus `LEGACY_BUG_DESIGN`, each called as a plain function OUTSIDE a
    render over one frame per scene (`OVERLAY_SCENES`), must not throw. React throws on a hook called outside a render.
    Counted designs × scenes, read from the table; 0 checked is a failure.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Verbatim move** of the delay buffer (own commit); then the widening, access function, phase, heartbeat
  nudge, bridge, core wiring. `OverlayStage` and `PhoneOverlayStage` stay the entries (T1 as built): each builds its
  `StageSource` (`core/overlay-core.tsx:85`) from `useOverlayLive` (+ `usePresentationDelay` when `host !== "phone"`)
  and calls `useStageElement(props, source)` (`:87`); the seam is `page.tsx:147` → `overlay-core.tsx:142,321`. The
  preview keeps a static source. No `OverlayCore` component is introduced.
- [ ] **Step 4: Run** Step 1 files + `overlay-stage-*.test.tsx`, `live/__tests__/*`, `phone-door.test.ts`,
  `use-live-fixture` tests — PASS with counts.
- [ ] **Step 5: Mutate** one at a time: a `useState` added to `LEGACY_BUG_DESIGN.Component` (the hookless row
  dies); `channel !== "none"` → `true`; relay branch → `return true`; the effect key
  drops `relay?.st`; the bus tap moved after `publishTarget()` (the N1 route test must die); the bridge client's
  `heard` listener removed (the `heard frame → heard` case must die; P1); the route's abort unsubscribe removed (the
  listener-count case must die; r3-m2); `mintOverlayToken` drops `relay` (the compositor rows of
  `overlay-token-mint.test.ts` must die; I-4); the bridge client's recreate removed (the `readyState CLOSED` case and
  T2 Step 6's E0 rejoin must die; I5-1); the sponsors filter's `live()` fence removed (the REPLACED-channel case of
  `overlay-live-transport.test.ts` must die; m6-1); the title-protocol mutants of Step 1; killers.
- [ ] **Step 5a: The sponsor roster nudge (R29, owner 2026-11-30; G-1/F15; I5-2, I5-3, m5-2) — own commit.** Create
  `server/sponsors/overlay-nudge.ts` exporting `nudgeSponsorOverlays(orgId: string): Promise<number>`: one read of the
  org's fixtures that are `in_play` (`lib/fixture-status.ts:11`) or have a session in `ACTIVE_STATES`
  (`server/relay/domain/session.ts:21`), the org through `divisions.org_id` as `capture-phone.ts:200` joins it; then ONE
  `broadcast(ids.map(sponsorsMessage), …)` (`lib/realtime.ts:93`, chunked by `BROADCAST_CHUNK` `:78`; Step 0b's bus tap
  sees it, so the bridge carries it in CI). Returns the count; no ids → no broadcast call. It never rejects: the roster
  write has committed, so a failed read is `captureError`ed and resolves 0, and the page catches up on its next join or
  score (`broadcast` itself never throws, `:93-125`).
  **Never gated on `realtimePublishEnabled()` (m6-4; the orchestrator's call).** The nearest analogues skip their read
  when publishing is off — `schedule/after-write.ts:82`, `match-day-nudges.ts:119`, and that function's own doc
  (`lib/realtime.ts:65-69`) recommends it — and publishing IS off in CI e2e (no `SUPABASE_SERVICE_ROLE_KEY`) and
  locally (`REALTIME_PUBLISH=Off`, read at `lib/realtime.ts:59`). A nudge built "like the analogue" would never reach
  the bus tap, which sits in `broadcast()` BEFORE `publishTarget()` (Step 0b), so J1–J4 and E3 would red with no defect
  in the page. So `nudgeSponsorOverlays` always reads and always calls `broadcast()`; `broadcast()` itself decides
  whether anything leaves the process. Say so in the module header, naming the two analogues it departs from.
  **Its own event (I5-3):** `sponsorsMessage(fixtureId)` beside `fixtureMessage` (`lib/realtime.ts:166-168`) builds
  `{ topic: fixture:<id>, event: SPONSORS_CHANGED_EVENT, payload: { v, at }, private: true }`, the event from
  `lib/realtime-events.ts`. Only the two overlay transports listen for it (the real channel's second filter beside
  `overlay-live-transport.ts:124`, the bridge client's listener), each → `on.changed` → one read. The scorer pad
  (`use-fixture-stream.ts:64`) and the match centre (`use-live-fixture.ts:329`) filter on `state_changed` and never
  receive it, so a sponsor edit costs one query, ⌈n/100⌉ POSTs and one read per OPEN OVERLAY — no pad or spectator
  re-read. `FixtureUpdateReason` (`:127`) is unchanged.
  **Tail work, never awaited (m5-2):** every call site is `deferred(() => nudgeSponsorOverlays(orgId))`
  (`lib/deferred.ts:17`: Next's `after()` in a request, inline under vitest), the analogue of `void
  publishFixtureUpdate` (`server/usecases/scoring.ts:542`, `void-lines.ts:166`), so an organiser write pays neither the
  query nor up to `BROADCAST_TIMEOUT_MS` (3 s, `lib/realtime.ts:43`).
  **Call sites** — every path that changes what an org's overlay plans, after its commit:
  - `expirePublicSponsors` (`server/usecases/sponsors.ts:189-191`), which every organiser write already awaits: create
    `:269`, patch — tier, scope, the On-stream tick — `:352`, delete `:431`, archive `:465`, unarchive `:482`, reorder
    `:523`, the organiser refund `:1295`, and every console deal action (`sponsor-deals.ts:208,358,459`);
  - `bustPublicSponsors` (`sponsors.ts:196-202`), inside its existing `deferred`: the four dispute branches
    (`:1611,1632,1676,1728`);
  - the paid and refunded webhooks' tails (`:1081`, `:1358`);
  - the deal sweep's per-org tail (`sponsor-deals.ts:769-775`: a deal ended by date, its queued successor promoted);
  - **the rotation switch (I5-2):** `putStreamSettings` (`server/sponsors/stream-settings.ts:64-83`), after its
    `withTenant` resolves — it writes the `enabled`/`frequency` the plan reads (`server/sponsors/assign.ts:78-85`; off →
    no plan, `:268`) and calls no bust, so nothing above covers it.
  Tests, `server/sponsors/__tests__/overlay-nudge.test.ts` (real DB, `broadcast` spied, `flushDeferred` before reading the
  spy; empty case first):
  - `an org with no fixture in play and no active session sends no broadcast and returns 0`.
  - `a write to org A nudges A's in-play fixture and A's streaming fixture, and NONE of org B's` — org B seeded with
    both kinds too, so the B half cannot pass vacuously; nudged ids === A's two, counted.
  - `a scheduled fixture with no session and a decided fixture whose session ended are not nudged` (the negative half
    of the case above, same seed).
  - `the fixtures query throws → resolves 0, captureError once, no broadcast` (never rejects).
  - `publishing off, bus active → the bus receives sponsors_changed for A's fixture` (m6-4): `REALTIME_PUBLISH=off`
    with the premise asserted (`realtimePublishEnabled()` is false), `E2E_REALTIME_BRIDGE=1`, `FLY_APP_NAME` unset, the
    REAL `broadcast` (no spy in this row) and a bus subscription on `fixture:<A's fixture>`; one write → exactly one
    `sponsors_changed` on the bus. Mutate: the read gated on `realtimePublishEnabled()` → this row dies.
  - `each message is sponsorsMessage: topic fixture:<id>, event SPONSORS_CHANGED_EVENT, private` (expected from the
    constants, not from `sponsorsMessage`).
  - **R40, the nudge is unaffected by undo** (positive/negative pair): a scorer's undo — `core.void` through the real
    `scoreEvent` on A's in-play fixture — puts the fixture's `fixtureMessage(<id>, "event")` on the spy (the positive:
    the spy sees the undo's broadcast, `scoring.ts:523-532`) and ZERO `sponsorsMessage`; a roster write right after it still
    sees `sponsorsMessage(<id>)` exactly once. Counted 2.
  - call-site sweep › create, patch (tier), delete, archive, unarchive, reorder, the organiser refund (`:1295`), a
    console deal end, the sweep ending a due deal, the paid webhook (`:1081`), the refunded webhook (`:1358`), a dispute
    (`bustPublicSponsors`, `:1611`), the rotation switched off (`putStreamSettings`) — each row sees
    `sponsorsMessage(<A's fixture>)` on the spy, and every row but one sees it exactly ONCE; rows counted (13), > 0.
    **The organiser refund sees it exactly TWICE (m6-3)**, and the row asserts 2: `refundSponsorOrder` calls
    `handleSponsorChargeRefunded` (`sponsors.ts:1288`), whose tail nudges (`:1358`), then `expirePublicSponsors`
    (`:1295`). The double is harmless (two reads per open overlay for one console refund); it is named in the PR body
    and not deduplicated here. Because the row asserts 2, it still dies when the call leaves `expirePublicSponsors`.
  `components/overlay/live/__tests__/sponsors-event-routing.test.ts` (I5-3; the positive and negative pair): one
  event-keyed fake client (records each `.on("broadcast", { event }, cb)` by channel and event; delivering a message
  calls only the callbacks registered for ITS event — 4b's `fake-realtime.ts` once extended (m6-2), with a shim to the
  Supabase client's shape where the pad's and the match centre's registration needs one), fed messages built by the
  REAL `sponsorsMessage(id)` and `fixtureMessage(id, "event")`, and three
  subscribers through their own registration code: the overlay connector (`createOverlayChannelConnector`, the fake as
  its `client`), the pad's `supabaseRealtimeConnector` (`use-fixture-stream.ts:51-74`, `@/lib/supabase-browser` mocked to
  the fake) and the match centre's `useLiveFixture` (driven as `use-live-fixture.test.ts` drives it, its mock at
  `:21`). Rows, counted 6: the overlay hears both (one `changed` each); the pad and the match centre each hear
  `fixtureMessage` (one signal / one re-read — the positive that proves the fake reaches them) and NOT `sponsorsMessage`
  (0).
  Mutate once each: the call removed from `expirePublicSponsors` (every organiser row dies; the refund row because it
  sees 1, not 2 — m6-3), from the sweep's tail (its row dies), from `putStreamSettings` (the rotation row dies; Step
  6's `sponsors-edge-cases` switch-off too); the org filter dropped (the org-B case dies); the liveness filter dropped
  (the scheduled-fixture case dies); the read gated on `realtimePublishEnabled()` (the publishing-off row dies; m6-4);
  `sponsorsMessage` sends `FIXTURE_CHANGED_EVENT` (the pad and match-centre negative rows die); killers.
- [ ] **Step 6: E2E singly** on a bridge build (overlay specs require realtime per call), each with the new premises
  of Step 0b's list (I-3): `stream-overlay.spec.ts`, `overlay-compositor.spec.ts`
  (zero `/overlay?` reads between two scores beyond the join read, window from `KEEPALIVE_MS`; an idle page holds
  `seazn-overlay:alive:<n>` past 20 s and never shows Reconnecting — the `heard` keepalive in the browser, P1), and
  `walkthrough/sponsor-stream-matrix.spec.ts` J1–J4 with `CATCH_UP_MS = PUSH_STEP_MS + SCENE_CAROUSEL_MS` (the R29
  proof: every carousel check after a roster change passes with no poll), and `sponsors-edge-cases.spec.ts` (E3's tick
  and rotation-switched-off within `PUSH_STEP_MS`; I5-2); smoke `streamOverlay`. Record the 4 + 4 + 4 + 44 sweep split
  (Step 0b) in the ledger with the commit it was counted at.
- [ ] **Step 7: Commit.**
- [ ] **Step 8: Scene backdrop by host (R20, owner 2026-11-29; P4) — a CORE step, own commit.** The backdrop is the
  core's for every design (`OverlaySceneBackdrop`, `overlay-scene.tsx:80-82`, rendered by the stage at
  `overlay-stage.tsx:448`, after T1 by `core/overlay-core.tsx`), so the ruling lands here, once, for all eleven sports.
  `OverlaySceneBackdrop` takes `backdrop` from `sceneBackdropFor(host)` (compositor → `"solid"`; phone and browser —
  OBS, YoloBox — → `"see-through"`) and renders it as `data-backdrop`. `.ovl-scene` (`app/globals.css:2214-2220`) keeps
  its opaque night plate for `solid`; `see-through` paints no fill — the camera shows, and any dimming is the design's
  card, drawn above, never the core's backdrop. Tests: `core/__tests__/scene-backdrop.test.tsx` › `every sport's design
  × {starting, reconnecting, final} × {phone, browser, compositor} draws the host's backdrop` — sports from
  `forEachSport` through `designFor`, so the legacy bug and (after T6b's switch) cricket are both counted; `count ===
  sports × 3 × 3`, > 0; a CSS-reader case › `the see-through rule declares no background fill; the solid rule keeps
  var(--sport-board)`; update the exact-HTML pin `overlay-stage-compositor.test.tsx:158` (`data-backdrop="solid"`).
  ~~**The design is told too (I-1)**~~ — **dropped (R53):** `frame.sceneBackdrop` existed so that a design could draw
  a full-frame panel only on the compositor (T6b Step 2a), and that panel is dropped. A design that re-covers the
  frame is caught by T6b's I-1 rows instead, on every host. Mutate each direction once: `sceneBackdropFor` → always
  `"solid"` (the phone and browser rows die), → always `"see-through"` (the compositor rows die; compositor, dormant
  path). Visual: Reconnecting at 1920×1080 on `host=phone` first (R53), then
  a browser host, then the compositor (dormant path; the solid plate is kept because the camera is lost there), over a
  page painted a flat colour behind the canvas — the colour shows through on the first two and not on the third.
- [ ] **Step 8b: Reconnecting says which feed dropped (I-2; R28 as amended by R63, owner 2026-11-30, spec
  `a73e9613f4`) — own commit.** Two parallel lines, one per host.
  - **Phone and browser hosts** (video live, score stale) say **"Live score reconnecting…"**, under the NEW key
    `overlay.scene.reconnecting.scoreLine` (4 × `public.json`, beside `:792`).
  - **The compositor** (camera or stream lost) says **"Live stream reconnecting…"**. This REPLACES the copy of the
    existing `overlay.scene.reconnecting.line` ("Camera reconnecting, back shortly", `public.json:792`) in all 4
    locales.
    The key is unchanged.
  - **Words (R63's drafts; a native-sounding pass may refine them, and the PR body names any change):**

    | Locale | `scoreLine` (phone, browser) | `line` (compositor) |
    |---|---|---|
    | en | Live score reconnecting… | Live stream reconnecting… |
    | es | Marcador en directo reconectando… | Directo reconectando… |
    | fr | Score en direct en reconnexion… | Direct en reconnexion… |
    | nl | Live score maakt opnieuw verbinding… | Livestream maakt opnieuw verbinding… |

  - Then run `npm run i18n:gen-keys`; `lib/__tests__/overlay-dict-coverage.test.ts` stays green.
  `reconnectingFeedFor(host)` in `core/phase.ts` (compositor → `"camera"`, phone and browser → `"score"`),
  `frame.reconnectingFeed` in `buildFrame`, and the Reconnecting card draws the key the frame names
  (`overlay-slate.tsx:327-332`; `:330` today draws the camera line on every host). Tests:
  `core/__tests__/reconnecting-line.test.tsx` › per host, counted 3, on a Reconnecting card: phone and browser → the
  score line present AND the stream line absent; compositor → the reverse. The strings are read from the dictionary,
  per locale. One more row pins each host's English line to R63's words, which come from the ruling, not from the code:
  `scoreLine` is "Live score reconnecting…" and `line` is "Live stream reconnecting…". The compositor pin
  `overlay-stage-compositor.test.tsx:164` moves to the new `line` copy, read from the dictionary. Mutate:
  `reconnectingFeedFor` → always `"camera"` (the phone and browser rows die). The compositor row and its pin are
  compositor (dormant path). **Help and marketing (`docs-follow-product`, this task):** the marketing FAQ
  `product.streaming.faq.4.a` (`dictionaries/en/marketing.json:586`) quotes the old "Camera reconnecting, back shortly".
  It follows R63 in all 4 locales' `marketing.json`, naming both lines. A help page that quotes the old line follows
  too; if there is none, say so in the PR body.
- [ ] **Step 9: The C2 token-TTL case per host, on 4b's own test (I-4).** 4b's `overlay-live-token.test.tsx` already
  proves the phone over hours (`:49`, "a session longer than the token's life keeps receiving changes with no timed
  read", with `TARGET` `:15`, at `4bdcec9f9f` and `9e88bcd173`). Extend THAT case to the three hosts — phone key,
  browser `?key=`, compositor `sid`+`st` — with the mint replaced by the real `mintOverlayToken` over a stubbed `fetch`
  (as in `overlay-token-mint.test.ts`): past `mintPublicFixtureToken`'s 3 600 s (`lib/realtime.ts:539`) each host keeps
  receiving `changed`, every mint asked with that host's credentials, and no timed read. On the event-keyed fake (m6-2),
  past the TTL each host is sent one `FIXTURE_CHANGED_EVENT` AND one `SPONSORS_CHANGED_EVENT` (2 `changed`, counted), so
  both filters are proven on the re-minted channel, not whichever registered last. Not a fresh case in
  `use-overlay-live.test.tsx`.
**Acceptance:** no `STREAM_POLL_MS`/`steadyPollMs` under `components/overlay`; the stale read dropped and the equal one
applied (R40, 6 named rows S1–S6 with their three mutants, on every host; `seedLastSeq` passed by the core); the two
stage harnesses rewired with the named seam, the real mint and the faked
clock (r7-I4), `liveDeps` passed by no production caller; titles on every host, Stage A's
strings at Stage A's times (`title-protocol.test.tsx` per host, counted 3), `overlay-health.ts` byte-identical to the
Stage A merge (`git diff <Step 0's commit> -- components/overlay/live/overlay-health.ts` empty, pasted) and the only
module naming a title (root's condition (a)); 4b's fake event-keyed with its own test, 4b's suites green unchanged on it
(m6-2); the sponsors filter fenced like `state_changed` (m6-1); the nudge never gated on publishing (m6-4); Reconnecting
only after a joined channel; an idle bridge page stays `alive`; CI overlay e2e requires realtime per call through the bridge,
with every premise in Step 0b's list (I-3) moved; ONE token mint, per host, first and re-mint (I-4); both deploy
guards counted; phase table count 252; scene backdrop per host swept and counted, phone rows first (R20; I-1's frame
field dropped, R53); Step 8b
done with R28's words in 4 locales (I-2); the sponsor nudge on every roster-write site and the rotation switch (13 rows),
deferred, org-scoped, on its own `sponsors_changed` event that no pad or match centre hears (6 routing rows), with
J1–J4 and `sponsors-edge-cases` E3 green (R29, Step 5a; I5-2, I5-3); the bridge client recreates a refused source and
E0 rejoins (I5-1); Step 9 green per host.
RULES rows: "If gated by entitlement/flag, verify BOTH granted and denied", "Negative assertion needs its positive pair",
"New write path — diff it against the nearest existing analogous path".

### Task 3: The break sequencer

**Agent:** `implementer` / review `reviewer`

**Files:**
- Modify: `components/overlay/moment-queue.ts:14-36,155-157,170-180,198-240` (rank, stale-from-slot, header rules),
  and for R40's retract guard (round 11; Calls, R40 rules 1–9) `:45-90` (`retractBy` beside `seen`, `:59`), `:93-101`
  (`sync` gains `read: MomentRead`), `:114-124` (`INITIAL.retractBy = {}`), `:236-281` (`sync`: an id absent from the
  list is dropped or pulled only when its moment's source is known on the read, rule 3; `seen` forgets only a
  `retractBy` id whose position fell, rule 2, so the sponsor filter at `:254` becomes rule 1 for every ledger id; the
  header comment `:237-250` rewritten), `:318-361` (`discard`/`enqueue` record a position-keyed id's `retractBy`);
  `use-moment-queue.ts:51-107` (`read` in; the effect keyed on `incomingKey` + `readKey(read)`, so `sync` runs on every
  applied read with a new `lastSeq` or a new set of unknown sources; r7-m2, r8-m5, r9-m1);
  `lib/overlay-end-of-over.ts:10,24-50,61-89` (`OVER_CARD_HOLD_MS`, `INNINGS_CARD_HOLD_MS`, `BATTER_CARD_HOLD_MS`;
  `holdMs`/`beats` args; the card's `retractBy: "endOfOver"` and `source: "cricket"`; `lowerClosedOverBaseline`,
  r7-m1); `lib/overlay-openers.ts:17-39` (the toss's `retractBy: "toss"`, `source: "cricket"`);
  `lib/overlay-moments.ts:47-63` (`graphic` + `"inningsCard" | "batterCard"`; `retractBy?: PositionProducer`;
  `source?: OverlaySource`), `:83` (`sponsorMoments` stamps `source: "plan"`); `lib/overlay-incoming.ts:22-53`
  (`breakOrder`, `overCard` inputs; `closedOverBaseline` becomes nullable — null stages no over card; `stageRead`,
  `POSITION_OF`, `momentSource`, `nextBaselines` and `nextFaces` beside `stageIncoming`; `stageRead` and the arms take
  `sportKey`, round 12);
  `components/public-site/live-score-data.ts:69-137` (`OverlaySource`; `fellBack?`, documented beside `recent?`
  `:103-108`).
  **The loader (rules 4 and 6):** `server/overlay/load.ts` — `:72-95` (`CachedOverlay.fellBack: readonly
  OverlaySource[]`, `UNFOLDED.fellBack = []`); `:116-122` and `:125-148` (`cachedFold` folds `inputs` with
  `envelopes` filtered to `seq <= lastSeq` — one local `const bounded`, passed to `foldFrom`, `replayDerived` and
  `overlayCricketBundleIds`; an empty filter answers `UNFOLDED`; `fellBack` gains `"window"` when the replay's
  `complete` is false, `"plan"` when `breaksComplete` is false on a folded read, and `"cricket"` when the bundle says it
  fell back; both keys `-v5` → `-v6`, because the value's meaning and shape changed; the header comment says why);
  `:169-175` (`foldOrNull`'s catch answers `{ ...UNFOLDED, fellBack: ["fold"] }`); `:195-215` (`recentOrEmpty` also
  answers whether it fell back: `:207` and `:211-214` mark `"window"`, `:201`'s `!folded` does not, because it is the
  fold's own); `:284-306` (`"plan"` when the plan threw or the planner refused); `:316-338` (`fellBack` assembled once,
  deduplicated, set on the answer only when non-empty). `loadFoldInputs` (`server/engine-db/fold.ts:101-185`) and its
  other callers are NOT touched; the bound is local to the overlay's cache.
  `server/overlay/recent.ts:624-662` (`overlayCricketBundleIds` answers `fellBack: true` from `:636-640` and
  `:658-661`; a non-cricket sport's `empty` at `:635` is not a fallback); `server/overlay/project.ts:202-237` (`fellBack`
  passed through; `recent` stays always set, so the comment at `:203-206` stays true);
  `server/sponsors/assign.ts:255-259,322-326` (the planner's refusal answers `undefined`, documented, and "rotation off"
  stays `null`; the one production caller is `load.ts:291` — `git grep -a -n 'loadSponsorPlan(\|loadFixtureSponsorPlan('
  -- apps/web/src` pasted; `assign.test.ts`'s refusal rows re-pinned to `undefined`).
  The core holds `StageBaselines` and `StageFaces` in state (`overlay-stage.tsx:271-272` replaced: `nextBaselines` and
  `nextFaces` on each presented read). It draws a sponsor from `faces.plan` (`:302,349-357` replaced:
  `onAirOf(current, faces.plan)`) and hands `faces` to `buildFrame` as `OverlayFrame.faces` (T1's type gains it; round
  12, r9-I1). It calls `stageRead(data, props.sportKey)`, so cricket passes `"cricket"`. Its root carries
  `data-onair="<seq>:<kind>"` (empty when nothing is on air) and `data-onair-phase` — read by
  the R40 harness and T9's e2e, never by a design. `server/api-v1/openapi.ts:372`: the summary is NOT edited (the
  schema is `data: {}`, the drift check cannot see the field, and no other reader exists; r8-m11), so `openapi:gen` is
  not owed.
- Modify (R56, round 14; gate met: #1333, T3 Step 0): `server/overlay/recent.ts` (each window event's
  `rootSeq`, by following `replaces_event_id` over the bounded ledger; a natural break opened by a replacement takes its
  root's seq), `lib/overlay-recent-types.ts:104` (`RecentEvent.rootSeq?: number`), `lib/overlay-moments.ts:449-475`
  (`momentsFor` keys every rule's moment and its `sinceSeq` test by `ev.rootSeq ?? ev.seq`, and stamps each moment's
  `slot` from its rule's `momentRule(slot, …)` declaration, R58), `moment-queue.ts:133` (`momentIdOf` →
  `${seq}:${slot ?? kind}`; `sync` swaps a kept id's moment for the list's when `faceKey` differs, keeping phase, hold
  start and order), and `lib/sponsor-plan.ts:271-281` (`planSponsors`: a `corrected` break inherits the unpaired
  stored row's id at its seq, R58's freeze). Calls, R40 rule 9.
- Create: `core/on-air.ts`, `core/match-tag.ts`; tests `__tests__/break-sequencer.test.ts`,
  `core/__tests__/{match-tag,on-air}.test.ts`, `__tests__/undo-retract.test.ts` (reducer),
  `lib/__tests__/position-producers.test.ts` (the registration sweep), `lib/__tests__/stage-baselines.test.ts`,
  `__tests__/use-moment-queue-read-key.test.ts` (hook level, through `renderIsland`,
  `components/__tests__/_hook-harness`, as `use-programme-phase.test.ts:6` does),
  `lib/__tests__/stage-faces.test.ts`, `server/overlay/__tests__/load-bounded-fold.test.ts` (DB-gated),
  `server/overlay/__tests__/load-fell-back.test.ts` (DB-gated; r9-I2),
  `server/overlay/__tests__/load-corrected-root.test.ts`
  (DB-gated; R56, gate met: #1333), `lib/__tests__/sponsor-plan-corrected.test.ts` (R58, gated),
  `lib/__tests__/moment-slots.test.ts` (R58, not gated), `__tests__/overlay-stage-undo-moments.test.tsx`
  (R40, real path)
- Update: `moment-queue-sponsor.test.ts:216-260,495-522,554-564`, `sponsor-signals.test.ts`,
  `server/public-site/__tests__/public-not-found-uncached.test.ts:503,508` (the two cache keys, `-v6`); every `sync`
  dispatch gains `read` (`git grep -a -n 'type: "sync"'` at `e20916c777`, the same at `cb03490fcc` → 18 lines: the type
  at `moment-queue.ts:97` and 17 dispatches — `use-moment-queue.ts:77`,
  `moment-queue-sponsor.test.ts:308,313,320,327,333,343,352,668`, `moment-queue.test.ts:254,442`,
  `sponsor-signals.test.ts:264`, `lib/__tests__/overlay-moments-sponsor.test.ts:204,216,234,293`,
  `server/sponsors/__tests__/seam.test.ts:291`; r7-m12) — each test passes the read its scenario implies, built by
  `stageRead` over the same snapshot its list came from, never a literal that disagrees with its list.
  **`moment-queue.test.ts`'s undo rows change, by name (rule 1 and rule 2; intended, not weakened):**
  - `:285-303` and `:305-326` (the end-of-over card forgotten after an undo, current and idle) keep their assertions.
    Their moment becomes the real `endOfOverMoment` (`retractBy: "endOfOver"`), and their `sync(s, [], …)` gains a read
    whose `endOfOver` position fell below it.
  - `:328-336` (`.bis` while current): the slab is a LEDGER id now, so the assertions INVERT — after the pull, `3:six`
    and `3:six.bis` stay in `seen`, and the title says so.
  - `:427-449`: `:443` inverts ("the struck goal stays seen"), and `:446-448` becomes: goal 2 back in the window does
    NOT play, and a re-scored goal arrives under a new seq (`m(5)`) and plays — a redo is a new seq (P18).
  - `:256-283` and `:338-350` are unchanged, with a known read.

**Interfaces:**
- Consumes: `SportDesign.breakOrder`, `.overCard`, `BREAK_ITEM_KINDS` (T1); `Phase`, `momentIdOf` (`moment-queue.ts:43,133`).
- Produces:
```ts
export const OVER_CARD_HOLD_MS = 5_000; export const INNINGS_CARD_HOLD_MS = 10_000; export const BATTER_CARD_HOLD_MS = 6_000;
export function endOfOverMoment(a: { closed; since; msg; holdMs: number; beats: 1 | 2 }): OverlayMoment[] | null;
export function queueRank(m: OverlayMoment, breakOrder: readonly BreakItemKind[]): number;
  // score moments, toss and batter card 0; break items breakOrder index + 1; an undeclared break kind THROWS by name
export function onAirOf(current: OverlayMoment | null, plan: SponsorPlan /* type includes null */): OnAirItem | null;
  // round 12 (r9-I1): the core passes faces.plan, the sticky last-good plan — never the current read's; a sponsor
  // whose card faces.plan lacks answers null (today's "draws nothing", overlay-stage.tsx:349-357)
export const MATCH_TAG_ON_LOAD_MS = 6_000;
export function matchTagText(meta: { competition?: string; stage?: string } | null, shorts: [string, string]): string;
export function matchTagVisible(i: { onAir: OnAirItem | null; sinceMountMs: number }): boolean;
// R40 — the retract guard (Calls, R40, rules 1–9; rounds 11–14). Consumed by the groups plans: names kept from round 10
// where the meaning holds (`isProvenUndone`, `stageRead`, `MomentRead`, `retractBy`, `TOSS_ABSENT`, `readKey`).
export type OverlaySource = "fold" | "window" | "cricket" | "plan";   // components/public-site/live-score-data.ts
// OverlayLiveData + fellBack?: readonly OverlaySource[]  // the loader's catches that fired (Calls, R40 rule 4's table);
//                                                        // ABSENT = none; "fold" ⇒ every source unknown
export type PositionProducer = "endOfOver" | "batterCard" | "toss";  // lib/overlay-moments.ts; the groups plans add members
// OverlayMoment + retractBy?: PositionProducer  // PRESENT = position-keyed (a synthetic seq a redo re-derives unchanged):
//                                               // the over card, T5's batter card, the toss. ABSENT = ledger-keyed
//                                               // (slab, sponsor, innings card): NEVER forgotten (rule 1)
// OverlayMoment + source?: OverlaySource        // ABSENT = "window" (the `priority` precedent, overlay-moments.ts:58-59)
export function momentSource(m: OverlayMoment): OverlaySource;       // m.source ?? "window"
export const TOSS_ABSENT = -1;     // the toss's position when the cricket source is known and carries no `cricketToss`
export type MomentRead = {
  lastSeq: number | null;                                        // the row's last_seq (project.ts:227): readKey's input
  known: Readonly<Record<OverlaySource, boolean>>;               // from fellBack; "fold" ⇒ all false; recent absent ⇒
                                                                 // window false (the panel's row seed only)
  positions: Readonly<Record<PositionProducer, number | null>>;  // null = no evidence: never proves an undo
};
// THE REGISTRATION POINT for a position-keyed id (lib/overlay-incoming.ts; Calls, R40 rule 2). Typed per member, so
// tsc refuses a PositionProducer with no arm. T3's arms: endOfOver → source "cricket", endOfOverSeq(lastClosedOver)
// or null (T5 adds the live-innings fallback); batterCard → "cricket", null (T5 fills it); toss → "cricket",
// cricketToss ? 0 : TOSS_ABSENT (the groups plan's G1 replaces this arm with its generic `tossPositionOf`).
// Round 12 (the groups plan's P26): both arm functions and stageRead take the page's sportKey; T3's arms ignore it.
export const POSITION_OF: { readonly [P in PositionProducer]: {
  sourceOf(d: OverlayLiveData, sportKey: string): OverlaySource;
  of(d: OverlayLiveData, sportKey: string): number | null } };
export function stageRead(d: OverlayLiveData, sportKey: string): MomentRead;   // the PRESENTED snapshot stageIncoming
  // reads; positions[p] = known[POSITION_OF[p].sourceOf(d, sportKey)] ? POSITION_OF[p].of(d, sportKey) : null — no arm
  // can forget the fallback. The core passes props.sportKey ("cricket" for cricket).
export function isProvenUndone(id: string, by: PositionProducer, read: MomentRead): boolean;
  // p = read.positions[by]; p !== null && p < the id's seq. Called for `retractBy` ids ONLY: round 10's ledger branch
  // (`seqs`, `full`, the span) is deleted, and the parameter is no longer optional
// MomentQueueState + retractBy: Readonly<Record<string, PositionProducer>>  // accepted position-keyed ids; keys ⊆ seen
// QueueAction "sync" + read: MomentRead            // required: tsc finds the 17 dispatch sites (and the type)
//   keep(m) = live.has(id) || !read.known[momentSource(m)]; queue = queue.filter(keep); current pulled iff !keep(current)
//   seen = seen minus { id ∈ retractBy | isProvenUndone(id, retractBy[id], read) }; a ledger id never leaves seen
//   the same state object when nothing changed (so a read with "fold" fallen back returns `state`: no branch needed)
//   `enqueue`/`discard` record a newly accepted id's `retractBy`
export function readKey(read: MomentRead): string;
  // `${lastSeq ?? 0}|${the unknown sources, in OverlaySource order}`: the hook's effect key half.
  // Round 12 (r9-m1): a change of known-ness at an equal lastSeq runs sync too
export function lowerClosedOverBaseline(b: ClosedOverBaseline, position: number | null): ClosedOverBaseline;
  // lib/overlay-end-of-over.ts (r7-m1): position below b's own endOfOverSeq → the baseline of that position; else b
export type StageBaselines = { moment: number; closedOver: ClosedOverBaseline | null };   // null = not taken yet
export function nextBaselines(prev: StageBaselines | null, d: OverlayLiveData, read: MomentRead): StageBaselines;
  // lib/overlay-incoming.ts; called first with prev null on the MOUNT snapshot (`props.initial`, the server render),
  // then on each presented snapshot. moment = the mount snapshot's lastSeq ?? 0 — the row's last_seq, which no fold,
  // window or cricket fallback touches — and never moves. closedOver = closedOverBaselineOf(d.lastClosedOver) from
  // the first snapshot whose cricket source is known (the mount's, if it is), null until then, then lowered by
  // lowerClosedOverBaseline on a fall. The same object when unchanged. (T5 adds the batter baseline the same way.)
// Round 12 (r9-I1; Calls, R40 rule 3, "what a kept item SHOWS"): sticky last-good faces, per source.
export type StageFaces = { plan: SponsorPlan /* includes null */; cricket: OverlayLiveData | null };
export function nextFaces(prev: StageFaces | null, d: OverlayLiveData, read: MomentRead): StageFaces;
  // lib/overlay-incoming.ts. plan = read.known.plan ? (d.sponsorPlan ?? null) : prev?.plan ?? null;
  // cricket = read.known.cricket ? d : prev?.cricket ?? null. Never takes a face from a source that fell back.
// Round 14 (R56; Calls, R40 rule 9; gate met, #1333):
export function correctionRootOf(envelopes: FoldInputs["envelopes"]): (seq: number) => number;
  // server/overlay/recent.ts, in the loader: follows replaces_event_id to the original event; the ONE root function.
  // The window's rootSeq, the natural breaks' seq (so the sponsor-assignment key) and the groups plan's decidedSeq
  // all go through it; the projector maps nothing
// RecentEvent + rootSeq?: number   // lib/overlay-recent-types.ts: the original event's seq, following
//                                  // replaces_event_id; absent when it equals seq. momentsFor keys moments by it
export function faceKey(m: OverlayMoment): string;   // moment-queue.ts: kind, headline, tone and payload; sync swaps a
  // kept id's moment for the list's when this differs, keeping phase, hold start and queue order (no new hold, no out)
// OverlayMoment + slot?: string   // the moment's FAMILY (R58): stamped by momentsFor from its rule's declared slot
//                                 // (.bis / .i for later elements); a position producer may set it too (I9)
export function momentRule(slot: string, fn: MomentRuleFn): MomentRule;   // lib/overlay-moments.ts: declares the slot
  // next to the rule; MomentRuleFn = today's MomentRule signature (overlay-moments.ts:107), MomentRule = it + slot
export const momentIdOf = (m: OverlayMoment): string => `${m.seq}:${m.slot ?? m.kind}`;   // moment-queue.ts:133
  // sponsor, over-card, innings, batter and toss moments carry no slot, so their ids are unchanged
// BreakOpened + corrected?: true   // server/overlay/recent.ts: the break was opened by a replacement (R58 freeze)
// FrameInputs + faces, OverlayFrame + faces: StageFaces (core/build-frame.ts passes it through, T1's types gain it)
//                                    // onAir's sponsor card = onAirOf(current, faces.plan);
//                                    // T4's titleSponsor from faces.plan; T6b's card bodies from faces.cricket, never
//                                    // from frame.live (a card face read from frame.live is r9-I1 again)
```
Rules: the partition key becomes `queueRank`; nothing preempts a showing over/innings card (score moments queue behind it,
C3); rule 2 (a score moment folds a sponsor early) unchanged; the stale cut counts from the later of enqueue and the end of
the last break card ahead of it (C3); cricket `breakOrder` is `["over-card","innings-card","sponsor"]` (I3); sponsor lines
(`overlay-compositor.ts:159-160`) fire on `hold`/end of `out`, on presented data.

**Do NOT touch:** the planner's logic (only its refusal's return value), designs, live module, phase, `loadFoldInputs`.

- [ ] **Step 0: The atomic Correct gate (R55, R56; round 14) — met (#1333 merged `30c1dd8713`).** Run `git fetch origin`
  and print `git log -1 --format=%h origin/main`.
  - The link is `score_events.replaces_event_id` (uuid, nullable, FK to `score_events(id)`, on the replacement row
    only, outside the hash chain). `GET /fixtures/{id}/events` serves it as `replaces_event_id: uuid | null`, and the
    Correct POST answers with `void_event: {seq, event_id}` (the void at tip+1, the replacement at tip+2, one
    transaction). Paste the migration (`V565__score_events_replaces_event_id.sql`) and the POST's handler.
  - **Re-pin the LOADER's read path (kept):** does the fold's envelope read (`FoldInputs`,
    `server/engine-db/fold.ts:38`, and the query that fills it) select `replaces_event_id` and the event's `id`? Paste
    the lines. If they are absent, add them to `loadFoldInputs`'s select list in this task. That is the one carve-out
    from this task's Do NOT touch, and it covers the select list only; the cache key bumps with `rootSeq` (Step 3).
  - Then build Calls R40 rule 9 with every row this task names for it: block I, `load-corrected-root.test.ts`,
    `sponsor-plan-corrected.test.ts`, RP13 and RP14, and their mutants. The LC rows write through the real Correct
    POST and assert its `void_event` answer.
- [ ] **Step 1: Write the tests** (reducer, fake clock, `F = OVERLAY_MOMENT_FOLD_MS`, holds from exported constants).
  Failing (new behaviour): `over end, one beat: card holds OVER_CARD_HOLD_MS once, then the break's sponsor`;
  `legacy two beats keep END_OF_OVER_HOLD_MS ×2` (pin); `the over that closes the innings: over card, innings card,
  title banner` (I3); `a wicket mid-over queued behind a showing over card does not preempt it`; `stale counts from slot
  open` (aired at ≤ `SPONSOR_STALE_MS` after the card left, dropped at +1 ms; paired with the no-card case counting from
  enqueue); `breakOrder is live` (fake `["sponsor","innings-card","over-card"]` reverses items of one event);
  `queueRank refuses an undeclared kind`; `a volleyball set_end under the legacy breakOrder` (M11);
  `under delayMs, SIGNAL_SPONSOR_START fires no earlier than delayMs after the break arrives` (M17);
  `a kind outside design.draws is never staged` (legacy `draws` + an innings-card moment → nothing queued, the
  sponsor airs on time; N6).
  Characterisation pins (may pass today, must stay green): `wicket ending the over: OUT, over card, sponsor`;
  `FOUR then over end`; Review Focus 1 `opened mid-break replays nothing`; Review Focus 3 `undo of the closing ball`;
  Review Focus 5 `reduced motion keeps every hold`.
  - `the R11 property, model-based` — `fast-check` sequences where each break enqueues {over card, sponsor} TOGETHER in
    both orders (and {over card, innings card, sponsor}), mixed with four/six/out/undo/re-sent window/tick and both
    `reducedMotion` values; after EVERY step: no sponsor is `current` while a break card of the same or an earlier break
    is queued or current — break identity is the GENERATOR's break index, never a seq (the over card's seq is synthetic,
    `lib/overlay-end-of-over.ts:53-55`; m3); return steps checked > 0; a shrunk failure is committed as a named case with its seed first.
  - `match-tag.test.ts`: visible for over-card and innings-card, `sinceMountMs` 5 999 true / 6 000 false, false for
    moment/sponsor/batter-card; `matchTagText` from stage, else competition, upper-cased, `·` and `v` exactly. **R40
    (r7-m4):** the reducer's state after a known `sync` that pulls the over card (its position fell) → `onAirOf` of the
    state's `current` is null once the fold ends, so `matchTagVisible` is false; pair: the same card holding with no
    undo → true. Driven from the reducer's state, never a hand-built `OnAirItem`.
- [ ] **Step 1a: R40 — undo, through the retract guard (round 9; rebuilt round 10; simplified round 11; Calls, R40
  rules 1–9; corrections round 14).** Every row is a positive/negative pair, every row is NAMED so its count can be
  checked (r8-m4), each
  block pins its `checked` count exactly, and zero is a failure. Every list is what the REAL producers return for that
  snapshot (`momentsFor` over the window, `endOfOverMoment`, `tossMoment`, `sponsorMoments` over a plan) and every read
  is `stageRead` over the SAME snapshot — a fallback snapshot is built the way the loader builds one (the fallen-back
  source's fields emptied AND named in `fellBack`), never a literal that disagrees with its list. The batter card is a
  fixture moment here (`retractBy: "batterCard"`, `source: "cricket"`, its position given) and the real producer in T5
  and T6b; the innings card likewise (r7-m3).
  - `__tests__/undo-retract.test.ts` (reducer, fake clock, holds from the exported constants):
    - **A. four rows × the six kinds T3 queues** — score slab, cricket over card (one beat), the bug's over card (two
      beats, `.bis`), break sponsor, innings card, batter card — counted 24:
      - **A1 queued → dropped:** undo while it waits behind a showing over card → never `current`; a sponsor logs no
        start line (`sponsorQueueLines`). Pair: no undo → it airs.
      - **A2 on air → pulled:** undo in `hold` → `out` at `now + F`, gone at `+F`; a sponsor lands in `cutShort` and its
        one end line says `cutShort: true`. Pair: no undo → the full hold, `cutShort: false`.
      - **A3 finished → never replayed** (P17): (a) a slab whose event aged out of a full window comes back after an
        undo of the newest → not queued; (b) over n − 1's card, re-derived after over n's closing ball is undone → not
        queued, and for the bug BOTH of its ids (`endOfOver`, `endOfOver.bis`); (c) the previous batter's card,
        re-derived after wicket k ≥ 2 is undone → not queued; the innings card, back on the read after innings 2's
        FIRST ball is undone (the break's seq unchanged) → not queued; a sponsor whose break is undone after it aired →
        not re-aired. Pair: a new event of the same kind at a new seq → airs once.
      - **A4 undo, then redo → exactly once:** undo, then the same kind again — a slab at a new seq, the over card and
        the batter card under their SAME synthetic ids, a sponsor and the innings card under the redo's new break seq →
        each enters `hold` exactly once after the redo (never 0 — class 13 — never 2). Pair: undo and redo in ONE `sync`
        → the over card is not re-aired and the redo's sponsor airs alone (the carve-out and its sponsor half; r8-m9;
        a pin that passes today); a slab's new seq airs once.
    - **B. out of order (r7-I3), the six kinds again, counted 6:** the item finished, then the activity Void of the
      event that raised it while a NEWER module event survives — the over card: review-7's sequence (over 3 closes at
      40, a wide at 41, the void of 40, a legal ball at 43) → `1003:endOfOver` retracted (its position fell to 1002),
      then holds exactly once after 43, and `40:sponsor.over_end` dropped or pulled (kept seen) with the redo's
      `43:sponsor.over_end` holding once after the card; the batter card: the wicket, then only non-ball module events,
      then its void (`scoring.ts:598-600` allows it) → the `batterCard` position falls, the card is retracted and holds
      once more on the re-recorded wicket; the slab, the sponsor and the innings card: pulled if queued or on air, and
      the redo's new seq airs once. Pair for each: the void of the NEWER event instead → nothing is retracted and nothing
      holds again.
    - **C. a source that fell back pulls nothing (rules 3–4), one row per way a read can fall back, plus r9-m2's queued
      void, counted 6:** an OUT holding, a FOUR queued, the over card and a sponsor seen; then
      - **C1 fold:** the loader's `{ ...UNFOLDED, fellBack: ["fold"] }` snapshot → `sync` returns the SAME state object.
        Its second half (round 12): the same snapshot carrying a plan with a NEW break's airing → `stageIncoming`
        stages no sponsor (the plan is unknown, rule 3); the next known read → that sponsor holds once;
      - **C2 window:** `fellBack: ["window"]`, `recent: []` → the OUT keeps its hold, the FOUR stays queued;
      - **C3 cricket:** `fellBack: ["cricket"]`, the cricket fields emptied → the over card (on air in this row) keeps
        its hold, and its id stays seen (position null);
      - **C4 plan — kept, VISIBLE and logged (r9-I1; round 12):** `fellBack: ["plan"]`, `sponsorPlan: null`, with the
        sponsor on air. Three assertions, each from the real function over the reducer's states (never a literal):
        - the reducer keeps its hold to the natural end, with no `cutShort`;
        - `buildFrame` over each state, with `faces` from the real `nextFaces`, draws it: `frame.onAir` is
          `{ kind: "sponsor", card }` with that card's id on every frame until `out` — visible, not merely held;
        - `sponsorQueueLines` (`lib/overlay-compositor.ts:250-285`) over the same states logs one START and one END
          with `cutShort: false` — logged as the full showing it was.

        **Its pair, the inverse (a real undo still pulls):** the card's break undone, read on a KNOWN plan that lacks
        the card → `out` at `now + F`, the END line says `cutShort: true`, and the frame draws nothing after the fold.
        A second pair: rotation off (a known `null`) → the same pull and `cutShort: true` (D3's shape).
      - **C5 the panel's row seed:** `recent` absent → treated as C2.
      - **C6 a QUEUED item voided on its own source's fallback (r9-m2):** the FOUR's event is voided on the C2 read →
        the FOUR stays queued, is promoted and holds exactly once (accepted, rule 3); the next known read, without it,
        replays nothing and pulls nothing more. Pair: the void on a known read → the FOUR is dropped and never holds.

      Each of C1–C3 and C5 has as its pair the same absence on a KNOWN read: the item is pulled or dropped, as today.
      After each row, the read with the source back → nothing holds twice, and what the fallback hid holds once.
    - **D. known absences that are not undos, counted 6:**
      - **D1:** the toss hidden by a match card, then the card gone → not re-aired (rule 8, r7-m6, changed from today:
        pinned so).
      - **D2:** D1's pair: the toss event undone (`cricketToss` absent on a known cricket source → `TOSS_ABSENT`) →
        retracted, and a re-recorded toss airs once.
      - **D3:** a null sponsor plan ("rotation off", a known read) while a card is on air → pulled (`cutShort`), kept
        seen; the plan back → never re-aired (review-7 row 16).
      - **D4:** the over card at an innings break (`lastClosedOver` null: position null) → kept seen; innings 2's first
        ball undone, so innings 1's last over is re-derived → not re-aired. Pair: innings 1's last ball undone → it falls
        and re-airs once.
      - **D5:** a derived break vanishing (Calls row 28): over 3 closed at 40, then the activity Void of ball 38 → the
        over card's position falls (pulled, forgotten), and `40:sponsor.over_end` leaves the known plan (dropped or
        pulled, kept seen). The re-close at 41 → the card, then `41:sponsor.over_end`, each once.
      - **D6:** sponsors switched off mid-card, then on → pulled (`cutShort`), kept seen, never re-aired.
    - **E. round 11's three breaks no longer replay, and row 30 is pinned (r8-I1, r8-I3, r8-m7, r9-m3), counted 4:**
      - **E1 (r8-I1):** after a successful fold the window build threw — `recent: []`, `fellBack: ["window"]`, the
        positions intact. Nothing is pulled and nothing is forgotten; the recovered read (the window back) → nothing
        re-airs. Pair: the same `[]` on a KNOWN window, which the loader never sends but the reducer must survive → the
        absent items are pulled, and still nothing re-airs on recovery (rule 1).
      - **E2 (r8-I3):** two known reads at an EQUAL `lastSeq` whose windows differ (what an unbounded fold could serve
        two machines) → the FOUR missing from the second is pulled if on air, but stays seen, and the third read (with
        it back) does not re-air it. Pair: a FOUR at a new seq → airs once.
      - **E3 (r8-m7):** before the first ball the toss has aired; then the cricket bundle falls back (`fellBack:
        ["cricket"]`, `cricketToss` absent) → position null, nothing forgotten or pulled; recovery → the toss is not
        re-aired. Pair: D2.
      - **E4 (Calls row 30, accepted rare, pinned; r9-m3):** a volleyball set, lists from the real `momentsFor` over the
        window. The rally at seq S makes it 26–24, and its `setWon` slab holds and finishes. Two out-of-order activity
        Voids of earlier rallies in that set (one before and one after the other's re-derivation) make S's annotation
        25–24 and then 25–23, and the `setWon` kind leaves and returns at the SAME seq S. Asserted outcome: `S:setWon`
        does NOT hold again, and the strip's score (the snapshot's) is the corrected one. Single-sport reason: the
        corner needs a `derived.setWon` sport, and the derivation is shared. Pair: a NEW set-winning rally at S′ > S →
        holds once.
    - **F. the mount baseline follows a fall (r7-m1), counted 1:** mount during over n + 1 (`closedOverBaseline` n),
      undo over n's closing ball (the known read's `endOfOver` position is n − 1) → `nextBaselines` lowers it to n − 1;
      re-bowl → over n's card holds once, then its sponsor. Pair: no undo → over n's card never airs (it closed before
      the mount). The batter card's twin is T5's.
    - **H. two position ids on ONE seq (r9-m6), counted 1:** **H1** — the ball that closes over 3 with a wicket and
      brings batter 3 raises `1003:endOfOver` and `1003:batterCard`, both of which hold and finish. That ball undone →
      both positions fall, so BOTH ids are forgotten, and redone → each holds exactly once. Pair: the void of the
      next, unrelated event → neither is forgotten. (A builder that keyed `retractBy` by seq would forget one and keep
      the other, or clash on the key.)
    - **I. a corrected event is the same moment (R56; Calls, R40 rule 9; gate met: #1333, Step 0),
      counted 12.** Lists from the real `momentsFor` over windows whose replacement entries carry `rootSeq` as the
      loader sets it (`load-corrected-root.test.ts` proves the loader half). Each row's pair is the same sequence as a
      plain undo with no replacement (A1–A3's outcome), so the mapping is what differs.
      - **I1 a wicket corrected while ON AIR** (the dismissal changed, caught → bowled): the OUT at s holds; the
        replacement at s′ (root s) arrives → `s:ball` stays `current` in `hold`, its hold START unchanged (it ends
        at the original start + `OVERLAY_MOMENT_HOLD_MS`), its face is the replacement's (`faceKey` from the list),
        the `hold` log for `s:ball` has ONE entry, and no `out` comes before the natural end.
      - **I2 a wicket corrected after it FINISHED:** `s:ball` never holds again. Pair: a new wicket at an unrelated
        seq → holds once.
      - **I3 a wicket corrected while QUEUED** (behind a showing over card): `s:ball` keeps its index in the queue,
        is promoted in the same order, and holds once with the replacement's face.
      - **I4 a boundary corrected** (a FOUR, the batter changed): on air → I1's outcome; finished → I2's.
      - **I5 the over card and its break:** a ball inside over n corrected while the over card holds → `endOfOver`'s
        id is unchanged (the position does not move), and its runs and chips update silently. After the card and its
        sponsor finish, the CLOSING ball corrected → the break's root seq is the original, so `s:sponsor.over_end` is
        the same id, and neither the card nor the sponsor holds again.
      - **I6a–I6c a correction that changes the KIND (R58; rule 9's slot ids).** A FOUR at s corrected to a SIX.
        Kinds come from the real `ball` rule's output and slots from its declaration, never typed (ids `s:ball` and
        `s:ball.bis` throughout; kinds `four`/`four.bis` → `six`/`six.bis`).
        - **I6a on air:** while `s:ball` holds as the FOUR (its `.bis` queued), the correction arrives → the item stays
          `current`
          in `hold` with its hold START unchanged; its `hold` log has ONE entry; no `out` before the natural end; its
          face reads SIX (kind `six`, the SIX headline). The `.bis` beat then holds once, as `six.bis`, in its own
          place. Pair: the FOUR undone and a SIX re-recorded with no link → the FOUR is pulled (`out` at `now + F`),
          and the SIX holds anew.
        - **I6b finished:** both beats of the FOUR finished, then the correction → ZERO new `hold` entries (the log's
          length is the same before and after, and that length is asserted > 0). Pair: no link → the SIX holds, both
          beats.
        - **I6c queued:** the FOUR queued behind a showing over card, then the correction → the item at the FOUR's
          index now carries the SIX face, is promoted in the same order, and holds once (each beat) as SIX. No `four`
          face ever holds. Pair: no link → the FOUR is dropped, and the SIX is queued at the END.
      - **I7 a correction of a correction:** the root follows both links to the original → I2's outcome.
      - **I8a a correction opens a break that did not exist (R60):** a ball corrected so it now closes the over (from
        the engine's `opensAt`, as LC7) → the over card (a new position) and its break sponsor each hold ONCE. Pair:
        a correction that opens nothing new → nothing new holds.
      - **I8b minor → MAJOR (R60a):** the minor's sponsor finished, then the ball corrected so it opens the major →
        the major's sponsor (its own id, from the plan's CP4 answer) holds ONCE, and the minor's never holds again.
        Pair: minor → another minor (CP1's frozen id) → nothing holds; and major → minor after the major's sponsor
        finished (CP5's frozen major id) → nothing holds.
      - **I9 a position-keyed moment carrying a root (group 3 round 7, item 2; rule 9):** a fixture position moment
        (`retractBy` set, `seq` the root, `slot: "board"`, as group 3's H5 stamps BOARD n) whose kind changes across
        a correction → the same id `${root}:board`: on air its face swaps within the hold, finished it never holds
        again. Retraction still follows `retractBy` (an A2-shaped undo pulls it). Pair: the same moment with no `slot`
        → the kind change is a new id and holds again.
    - `checked === 60` (24 + 6 + 6 + 6 + 4 + 1 + 1 + 12); the Correct gate is met (#1333), so the I block is built
      with the rest.
  - `isProvenUndone`, as a table, every row named (r8-m4), counted 4: **P1** position null → false; **P2** equal to the
    id's seq → false; **P3** below → true; **P4** above → false. (Round 10's ledger rows are gone with the ledger branch.)
  - `lib/__tests__/position-producers.test.ts` — **the registration sweep**, over `Object.keys(POSITION_OF)` (3 members
    at T3, counted, > 0; the groups plans' members join it with no new test code). Per member:
    - **R1:** the member's source named in `fellBack` → `stageRead(d, "cricket")` answers null. This is the one
      snapshot that keeps a fallen-back source's fields PRESENT, so that `of` would answer a number and the null can
      only be the gate's.
    - **R2:** its source known → the position equals the seq of the moment its OWN producer raises from the same snapshot
      (derived from the producer, never typed).
    - **R3:** that moment carries `retractBy === member` and `source === POSITION_OF[member].sourceOf(d, "cricket")`.

    The sweep calls with `"cricket"`, because T3's three arms are cricket's and ignore `sportKey`. The parameter is
    inert until the groups plan's G1, whose mutant "`stageRead` ignoring `sportKey`" proves it (P26).

    `batterCard` has no producer until T5, so its R2 and R3 are skipped BY NAME (T5 removes the skip). That pins
    `checked === 7` at T3 and 9 at T5. Beside it, **the moment-source sweep**: each producer stamps its carrier's source
    — `momentsFor` absent (`"window"`), `endOfOverMoment` and `tossMoment` `"cricket"`, `sponsorMoments` `"plan"`. It is
    counted 4 at T3, and T5's two producers make it 6.
  - `lib/__tests__/stage-baselines.test.ts` — `nextBaselines`, rows named, counted 6:
    - **B1:** a mount on a known read → `moment` = its `lastSeq`, `closedOver` from its closed over.
    - **B2 (r8-I2):** a mount whose fold fell back (`fellBack: ["fold"]`, `recent: []`, the row's `lastSeq` 20) →
      `moment` 20, and `closedOver` null. The first known read (a full window up to 20, over 3 closed) takes
      `closedOver` from it, so nothing at or below 20 stages and over 3's card does not stage. Pair: B1's mount on the
      same ledger stages the same nothing — the two mounts agree.
    - **B3:** a mount where only the cricket source fell back → `moment` set, `closedOver` null until the first
      cricket-known read.
    - **B4:** a fall below `closedOver` on a known read lowers it.
    - **B5:** a read whose cricket source fell back (position null) does not lower it.
    - **B6:** unchanged → the same object.
  - `lib/__tests__/stage-faces.test.ts` — `nextFaces` (r9-I1), rows named, counted 5:
    - **SF1:** a known read → `plan` and `cricket` are this read's.
    - **SF2:** a read whose plan fell back keeps the previous `plan`. Pair: a KNOWN `null` plan (rotation off) →
      `plan` becomes `null`.
    - **SF3:** a read whose cricket source fell back keeps the previous `cricket`, and a known one replaces it.
    - **SF4:** a fold fallback keeps both.
    - **SF5:** a mount on a fallback (`prev` null) → that source's face is `null` until its first known read (nothing
      to keep, and nothing can be on air from it yet).
  - `__tests__/use-moment-queue-read-key.test.ts` — **the hook-level `readKey` rows (r8-m5, r9-m1), counted 2
    pairs:** the hook rendered through `renderIsland`, its `incoming` from the real producers and its `read` from
    `stageRead`. **K1**, over four cricket snapshots:
    1. the toss recorded → its card holds and finishes;
    2. a match card up, `lastSeq` 3 → the list lacks the toss, and its position is 0;
    3. the toss undone, the card still up, `lastSeq` 4 → the list is UNCHANGED, so only `readKey` re-runs `sync`, and the
       position is `TOSS_ABSENT`;
    4. the toss re-recorded and the card gone, `lastSeq` 5 → it holds exactly once.

    Pair: without step 3, step 4 does not re-air it.

    **K2 (r9-m1):** a sponsor on air; a read at `lastSeq` N with `fellBack: ["plan"]` carries the undo of the card's
    break, so the card is kept (rule 3). Then the `sponsors_changed` nudge's read at the SAME N, with the plan known
    and lacking the card: the list is unchanged (both lack it), so only `readKey`'s unknown-source half re-runs `sync`.
    The card is pulled, with END `cutShort: true`. Pair: no undo, and the same two reads → the card holds to its
    natural end.
  - `server/overlay/__tests__/load-bounded-fold.test.ts` — **the fold's bound (rule 6, r8-I3), DB-gated, counted 2
    sports × 2 namespaces × 1 pair = 4:** real `scoreEvent` writes to N; the loader's answer at N is recorded. Then one
    more write (N + 1), after which the ROW is moved back, not mocked (r9-m4: the relay door's `relayFixtureRow` is
    module-private SQL, `load.ts:262-269`): `update match_states set last_seq = N` for the fixture, and the public
    doc's key dropped (`publicFixtureCacheKey`, `server/public-site/fixture-doc-cache-key.ts:21`). Both doors then read
    `last_seq` N over a ledger at N + 1, as a lagging doc on another machine would, with a cold fold cache. The answer's
    `recent`, `lastClosedOver`, `cricketToss`, `cricketLive`, its sponsor plan's ids and its `fellBack` equal the
    recorded N-time answer. Pair: `last_seq` restored to N + 1 → event N + 1 is in `recent`.
    - Run for cricket (positions and breaks) and badminton (a `derived.setWon`, with the set-winning rally as N + 1).
      Single-pair reason: the bound is one sport-free filter before every derivation, so the two derivation shapes
      cover it.
    - Run on both fold namespaces (`public`, `relay`).
  - `server/overlay/__tests__/load-fell-back.test.ts` — **every loader mark site (r9-I2), DB-gated, one named row per
    live site, counted 8.** Each row drives the REAL `loadOverlayLiveData` with a one-shot fault at its site. It asserts
    the answer's exact `fellBack` set (sorted), and, for the cricket and plan sites, the fields the loader empties.
    Its pair is the same fixture with no fault, whose answer has NO `fellBack` key (asserted as `"fellBack" in answer`
    false, anchored on the key, never a value).
    - **L1 the fold threw** (`load.ts:169-175`): the `unstable_cache` stub throws for the door's key → `["fold"]`.
    - **L2 the window build threw** (`:208-214`): a `vi.mock` passthrough of `server/overlay/recent.ts` with a
      one-shot `buildOverlayRecent` throw → `["window"]`, with `recent: []` and `lastClosedOver` intact.
    - **L3 the derived replay stopped** (`recent.ts:538-545`): a one-shot throw in a REPLAY-ONLY call at seq k —
      `probePointState` or `summaryOf`, whichever module `replayDerived` imports it from, read at dispatch
      (`recent.ts:467,515-520`) — on a badminton fixture → `["plan", "window"]`. NOT the module's `apply`, which
      `foldFrom` runs first (round 12 premises).
    - **L4 the natural breaks stopped** (`:507-513`): the cricket module's `naturalBreaks.opensAt` wrapped to throw at
      seq k (a `vi.mock` of the engine's sport registry with `importOriginal`; the fold never calls `opensAt`) →
      `["plan"]`.
    - **L5 the cricket cfg did not parse** (`:636-640`): a `config_snapshot` that the cricket `configSchema` rejects
      and the fold still folds (read the engine's fold path at dispatch). If no such cfg exists, `configSchema
      .safeParse` is stubbed to fail once, and the ledger records that the site is reachable only that way →
      `["cricket"]`, with the cricket fields emptied.
    - **L6 the cricket scorecard threw** (`:658-661`): a one-shot `deriveCricketScorecard` throw (a `vi.mock`
      passthrough of `@seazn/engine/sports/cricket`, `recent.ts:41`) → `["cricket"]`, with the cricket fields emptied.
    - **L7 the plan threw** (`load.ts:302-305`): a one-shot `loadFixtureSponsorPlan` throw → `["plan"]`, with
      `sponsorPlan: null`.
    - **L8 the planner refused** (`assign.ts:322-326` → `undefined` → the loader): a one-shot `SponsorPlanInputError`
      from the planner (a `vi.mock` passthrough of `lib/sponsor-plan.ts`) → `["plan"]`, with `sponsorPlan: null`.
      Its second pair is rotation off: `sponsorPlan: null` with NO `fellBack` key. That is the one place the two
      nulls are told apart.

    `load.ts:207` is not a row: it is unreachable through the loader, because the fold throws `WRONG_PHASE` first
    (`fold.ts:142-147`). Its mark is kept only so that `recentOrEmpty`'s answer is total. The names and short-code
    catches mark nothing, by design.
  - `server/overlay/__tests__/load-corrected-root.test.ts` — **the loader's root, at every server key (R56, rule 9),
    DB-gated, gate met: #1333, rows named, counted 8.** Real writes through the atomic Correct request
    (from that PR), on cricket, asserted on the real `loadOverlayLiveData` answer and the tables:
    - **LC1 a wicket corrected:** the replacement's window entry has `rootSeq` = the original's seq.
    - **LC2 a wicket corrected twice:** `rootSeq` is the FIRST event's seq.
    - **LC3 the over's closing ball corrected — the break and sponsor-assignment key:** the natural break has the
      ORIGINAL break's seq, the plan's sponsor moment id is `${original}:sponsor.over_end`, and `sponsor_assignments`
      holds ONE row for that break (read from the table, its `moment_id` asserted).
    - **LC4 the closing ball corrected twice:** LC3's outcome.
    - **LC5 the deciding ball corrected — the `decidedSeq` key:** a cricket match decided by ball s; that ball
      corrected (R55's atomic request validates the stream without the voided event, so a match-deciding Correct is
      accepted) → `correctionRootOf` maps the new deciding seq to s. G2 wires `decidedSeq` through it and owns that
      row.

    - **LC6 the break kind changes, same size (R58's freeze):** a ball that opened break kind A, whose sponsor AIRED,
      is corrected so its event opens B of the same size instead. A, B and their sizes are read from the engine's
      `naturalBreaks.opensAt` and `breakSizeOf` over the two streams, never typed; the fixture is found by searching
      every registry sport's declared kinds for such a correction, cricket first, and a search that finds none is a
      hand-back, never a skip. → `sponsor_assignments` holds ONE row at that seq, its `moment_id` `${s}:sponsor.<A>`
      and its `break_kind` A; the plan's sponsor moment has that id; no second airing row.
    - **LC7 a correction opens a break that did not exist (R60):** a cricket ball that opened no break is corrected so
      it closes the over (found the same way) → ONE new assignment row for that break, `${s}:sponsor.<its kind>`.
    - **LC8 minor → MAJOR (R60a):** a cricket ball whose minor break's sponsor aired is corrected so it ends the
      innings (found the same way) → the major has its OWN row, `${s}:sponsor.<major>`; the minor's aired row is kept;
      two rows at s, one per break.

    Pair per row: the same sequence as an undo and a re-record (no link) → no `rootSeq`, the redo's break is a new seq
    with its own assignment, and the new deciding seq maps to itself (LC6's pair: B's row is written beside A's aired
    one).
  - `lib/__tests__/sponsor-plan-corrected.test.ts` — **the freeze in `planSponsors` (R58, R60, R60a), pure, rows
    named, counted 6, GATED with block I.** Inputs are break lists and stored rows; expected ids come from
    `sponsorMomentId` over the
    STORED row, never from the planner.
    - **CP0 the empty case first:** a `corrected` break at s with no stored row at s → planned as a new row.
    - **CP1 kind changed, same size (minor → another minor), aired:** stored `{s, A, aired}`, live
      `[{s, B, corrected}]` → no new assignment, nothing
      undone, and the plan's moment id is `${s}:sponsor.<A>`. Pair: the same without `corrected` → A undone (kept,
      aired) and B a new row.
    - **CP2 kind changed, same size, not aired:** stored `{s, A}` → the row is kept (not deleted, not re-written), and
      it airs once under its own id.
    - **CP3 an extra break (R60):** stored `[{s, A}]`, live `[{s, A, corrected}, {s, B, corrected}]` → A is itself,
      and B is ONE new row (a new break, not a re-air).
    - **CP4 minor → MAJOR (R60a):** stored `{s, A minor, aired}`, live `[{s, M major, corrected}]` → ONE new row with
      the id `${s}:sponsor.<M>`, and A undone (kept, aired). Pair: CP1 (the same with a minor, frozen). The two
      answers differ, so the row witnesses the size test. Sizes come from the sport's `breakSizeOf`, never typed.
    - **CP5 major → minor stays frozen (round 17):** stored `{s, M major, aired}`, live `[{s, A minor, corrected}]` →
      no new assignment, nothing undone, and the plan's moment id is `${s}:sponsor.<M>`. Pair: CP4 (the reverse
      direction makes a new row). The two answers differ, so the row witnesses the direction.
  - `lib/__tests__/moment-slots.test.ts` — **the slot sweep (R58), pure, counted from `MOMENT_RULES`, 0 checked = a
    failure.**
    - **MS1:** every rule of every sport declares a non-empty slot (count = the table's entries).
    - **MS2:** for every sport and event type, the slots that type's rule and the derived rules can stamp are
      distinct (count = the pairs).
    - **MS3 sponsor parity:** for every break kind every sport declares, `momentIdOf` of the sponsor moment equals
      `sponsorMomentId(seq, kind)` — the stored shape unchanged (count = the kinds). Single-sport reason: the root is a
      sport-free walk
    over the ledger, and the
    groups plans prove their own kinds (goal, BOARD, GAME WON, MATCH WON).
  - **the R11 property, rebuilt for R40 (r7-m10; round 11).** Its old `sync` op drew `live` as `fc.subarray(pool)`
    (`moment-queue-sponsor.test.ts:625-643`): no ledger, so no read can be built for it. It is REPLACED by a
    ledger-shaped model.
    - Its ops: append a module event (raising a slab, an over close with its sponsor, or a wicket with its batter
      card, or nothing); void the newest; void ANY event the model may (never a cricket wicket with a later ball); and
      serve a fallback read naming one or more of the four sources, emptied the way the loader empties them.
    - The window slides at `OVERLAY_RECENT_WINDOW`. Each step's list comes from the real producers over the model's
      window, and its read from `stageRead`.
    - After EVERY step:
      1. no id enters `hold` a second time unless it is position-keyed and the MODEL's own position fell below it in
         between (the model's log, never the queue's `seen`);
      2. class 13: a position id the model saw fall, present again, is in `queue` or `current`;
      3. after a fallback step, no item of a fallen-back source left `queue` or `current`, and no id left `seen`;
      4. no ledger id ever leaves `seen` (rule 1), and the model never re-lists a voided seq.
    - Counted, each > 0: steps, position falls, out-of-order voids, ledger ids checked by (4), and fallback steps per
      source (four counts).
  - `__tests__/overlay-stage-undo-moments.test.tsx` — **the real path** (class 1), on T2's rewired harness
    (`_live-harness.ts`: the core's `liveDeps` seam, the real mint and token route, the faked clock; r7-I4).
    - **Setup:** DB-gated. Real `scoreEvent` writes; undo = `core.void` through `scoreEvent`. The real overlay route →
      `loadOverlayLiveData` → the core → `stageIncoming`/`stageRead`/`nextBaselines` → `useMomentQueue`. Each
      `changed` is `scoreEvent`'s own publish through the bus. `data-onair`/`data-onair-phase` and each slab's
      `data-seq`/`data-kind`/`data-phase` are read off the DOM, and every `hold` is recorded by id.
    - **Every row runs on two page paths, `host=phone` FIRST (R53, the primary host)** — `host=phone` (the phone's
      realtime-only transport and its phone-key read, fold namespace `relay`, `overlay-access.ts:86`; the phone app
      loads this page unchanged; root, 2026-11-30), then the browser host (`?key=`, the public door, fold namespace
      `public`). Rows × 2, exact.
    - **Fixture:** a cricket T20, sponsors ticked at `busy`, the page mounted before the first ball (except RP8).
    - **RP1:** the over card, its break sponsor queued behind it. Undo the closing ball during the card's hold → the
      card goes `out`, the sponsor never holds. Pair: no undo → the card, then the sponsor.
    - **RP2:** OUT on the over's last ball. Undo during the slab's hold → pulled; the ball re-recorded → the new OUT
      holds once.
    - **RP3 — P17 (a):** a FOUR, then `OVERLAY_RECENT_WINDOW` more module events, the last a wicket. The FOUR is out of
      `recent` (asserted on the route's answer: anti-vacuity). Undo the wicket → the FOUR is back in `recent` (asserted)
      and never holds again. Pair: a new FOUR holds once.
    - **RP4 — P17 (b):** overs 1 and 2 complete; undo over 2's closing ball → over 1's card never holds again. Re-bowl it
      → over 2's card holds once more.
    - **RP5 — out of order (r7-I3):** over 3 closes (card, then sponsor, both finished), then a wide, then the activity
      Void of the closing ball (`core.void` of a non-newest seq through `scoreEvent`) → the route's `lastClosedOver` is
      over 2 (asserted). A legal ball then re-closes over 3 → over 3's card holds exactly once more, then the redo's
      sponsor once; the voided break's sponsor never holds again. Pair: the void of the WIDE instead → nothing holds
      again.
    - **RP6 — the fold fell back (r7-I2, r8-m2):** an OUT holds. For the next write's read, the harness's
      `unstable_cache` stub throws once for THIS path's fold key (`overlay-fold-relay-v6` on `host=phone`,
      `overlay-fold-v6` on the browser host), so the route's answer carries `fellBack: ["fold"]` and `recent: []`
      (asserted). The OUT keeps its full hold and nothing queued is dropped. The next write's read recovers → the moment
      the fallback missed holds once, and no id holds twice. Pair: undo the OUT on a known read → pulled.
    - **RP7 — the window fell back (r8-I1):** an OUT holds and a FOUR is queued. For one read, `buildOverlayRecent`
      throws (a `vi.mock` passthrough of `server/overlay/recent.ts` with a one-shot throw), so the route's answer carries
      `recent: []` and `fellBack: ["window"]` with `lastClosedOver` intact (asserted). Nothing is pulled; the recovered
      read → nothing holds twice. Pair: RP2.
    - **RP8 — mount on a fallback (r8-I2):** overs 1–3 bowled before the page mounts, with the server render's fold
      stubbed to throw (the render's `initial` carries `fellBack: ["fold"]`, asserted). The first client read recovers →
      no slab and no over card holds. The next ball → its slab holds once. Pair: the same ledger with a known mount → the
      same holds, exactly.
    - **RP9 — a stale read (r7-I2):** an OUT finished, then a FOUR holds and finishes. The harness re-serves, for one
      `changed`, an answer the route gave BEFORE the FOUR (the route's own bytes, recorded by the stub, never built by
      hand) → nothing changes on the page (asserted: no `out`, no new `hold`). The next fresh read → the FOUR never holds
      again. Pair: a fresh read with the FOUR undone → retracted.
      - The drop is the hook's and host-free, so it runs on both paths.
      - A real cache serves stale only on the public door (`load.ts:280-281`): the phone door reads base tables, so on
        `host=phone` this row proves the hook, not a production exposure (r8-m1).
    - **RP10 — undo and redo inside one rejoin read (r8-m9):** over n's card finished; the harness cuts the channel.
      Over n's closing ball is undone and re-bowled while the page is away; the page rejoins and its join read carries
      both. Over n's card does NOT hold again (its id never left the list), and the redo's sponsor holds exactly once
      with no over-card hold before it (asserted: the `hold` log between the rejoin and the sponsor is empty). Pair: the
      same undo and redo with the page joined (two reads) → the card holds once more, then the sponsor.
    - **RP11 — a sponsor stays VISIBLE across a plan fallback (r9-I1; round 12):** over n's card, then its break
      sponsor, holds. During the sponsor's hold the harness publishes the `sponsors_changed` nudge through the bus (so
      no ledger change rides along), with `loadFixtureSponsorPlan` throwing once (L7's stub) → the route's answer
      carries `fellBack: ["plan"]` and `sponsorPlan: null` (asserted). The sponsor card stays in the DOM — `data-onair`
      names it and the card element with its card id is rendered — on every frame until its natural `out`; its hold
      is the full sponsor hold (from the constant, never typed). The page's proof-of-play lines are compositor-only
      (`lib/overlay-compositor.ts:152-156`), so they are asserted in C4 and T4 (compositor, dormant path), not here;
      this row's `host=phone` run is the primary host's proof that the card was seen. From T4b the phone reports its
      own airings (R61), and T4b's AE3 proves this fallback sends no `card-off`.
      **Inverse pair (a real undo still pulls):** the over's closing ball undone during the sponsor's hold, on a known
      plan → the card goes `out` at that read and is gone from the DOM. **Second pair:** the undo lands ON the
      plan-fallback read (the write's read with L7's stub) → the card stays drawn; the nudge's recovery read at the
      same `lastSeq` (K2's shape) pulls it.
    - **RP12 — a fixture whose cricket cfg never parses (Calls row 29; r9-I2):** L5's fault held for every read, so
      every route answer carries `fellBack: ["cricket"]` (asserted per read, counted). An OUT holds; its ball undone →
      pulled, and the re-recorded ball's OUT holds once; no over card ever stages. Pair: the same ledger with the cfg
      parsing → the over card holds at the over's end.
    - **RP13 — a wicket corrected (R56; gate met: #1333, Step 0):** through the atomic Correct request
      from that PR. While the OUT holds → `data-onair` names `s:ball` on every frame until its natural `out`, its hold
      log has ONE entry, and the slab's text is the replacement's dismissal (read off the DOM, expected from the
      replacement's payload). After the OUT finished → a second Correct of it brings no new `hold`. Pair: the same
      wicket undone and re-recorded (a void and a new event, no link) → pulled, and the new OUT holds once.
    - **RP14 — the over's closing ball corrected (R56; gated):** over n's card and its break sponsor both finished;
      the closing ball corrected → neither holds again, and `sponsor_assignments` has ONE row for the break. Pair: an
      undo and a re-bowl → the card holds once more, then the redo's sponsor (RP5's outcome).
    - **The per-sport sweep (the queue is sport-free, so no single-sport reason applies):** over the `MOMENT_RULES`
      entries with a non-empty rule set (8 at `e20916c777`, the same at `cb03490fcc`, counted, > 0). Each sport's
      moment-raising event is read off its own entry (a set-winning rally for the `derived.*` sports), and its ledger is
      written through `scoreEvent`. Per sport, three rows:
      - P17 (a), as RP3;
      - the window fallback and its recovery, as RP7;
      - the mount on a fallback, as RP8.

      The empty sets (`boardgame`, `carrom`, `generic`) are counted as skipped, by name.
    - **Count:** `checked === 2 × (14 + 3 × 8) = 76` at `cb03490fcc` (the Correct gate met, #1333, so RP13 and RP14
      are built with the rest). The sweep's 8 is read from the registry, never typed.
- [ ] **Step 2: Run on TODAY's surface first, and record what it shows (r7-m3).** The Step 1a files import T3-only
  names and read `data-onair`, so as written they would fail to collect, or fail anti-vacuity, before any P17 assertion
  ran. So first: the reducer rows dispatch today's `sync` with the lists above and a `read` field today's reducer
  ignores (vitest does not typecheck; `tsc` runs at Step 4), and the real-path rows read today's DOM — each slab's
  `data-seq`/`data-kind`/`data-phase` (`overlay-moment.tsx:21-25`) and the over card's `data-phase` with its headline
  (`overlay-end-of-over.tsx:43-45,61-62`). The new-surface files (`position-producers`, `stage-baselines`,
  `stage-faces`, `load-bounded-fold`, `load-fell-back`) have nothing to run against today and are recorded as such.
  Expected on today's `sync` (pull
  every absent id, forget every absent non-sponsor id, `:251-254`; READS, not runs):
  - **RED:**
    - P17 (a) and (b): A3, RP3 and RP4;
    - D1 (the toss after a match card) and D4 (the innings break);
    - the fallback rows C2–C5, E1, E2 and E3, RP6 and RP7 (today's `sync` pulls on the short list and forgets, so the
      recovery replays). C1's same-object half is RED too: today's `sync` pulls the OUT on the empty list;
    - C4's visible half and RP11 (today pulls the card on the null plan, so it is not drawn to its natural end),
      C6 (today drops the voided FOUR), and C1's second half (today stages from any read);
    - F (today's `closedOverBaseline` never moves);
    - RP8 (today's baseline is `maxSeq([])` = 0, so the recovery airs the window);
    - the per-sport sweep's P17 (a) and fallback rows;
    - the hook row's PAIR (today forgets the hidden toss, so it re-airs without an undo);
    - K2 (today's key has no unknown-source half; but today's `sync` already pulled the card on the fallback read, so
      record which half reds).
  - **GREEN pins:**
    - A1, A2 and A4's pair (the one-`sync` carve-out with its sponsor half);
    - the B out-of-order rows (today forgets every absent id, so the redo re-airs: I3 broke round 9's guard, not
      today's code);
    - D2, D3 (today's sponsor exemption), D5 and D6;
    - RP1, RP2, RP5 and RP10;
    - RP9: T2's drop has already landed, so the hook drops the stale read (r8-m6);
    - the hook row's positive;
    - C4's inverse pair, RP11's inverse pair and RP12 (today's per-read pull is honest on a known read), E4 (today's
      `seen` keeps a ledger id that stays listed), and H1.

  - **The Correct rows (R56; only once Step 0's gate is open):** today a replacement is a new seq, so a new id.
    Expected RED: I1 (the OUT pulled, then a new hold), I2, I3, I4, I5, I6a (the FOUR pulled), I6b (the SIX airs),
    I6c (the SIX queued at the end), I7, I9 (no `slot` exists, so the id carries the kind), RP13, RP14, LC6 and the
    loader's root rows (no `rootSeq` exists). CP0–CP5 and MS1–MS3 fail to compile today (`BreakOpened.corrected`,
    `momentRule` and `slot` do not exist); that red is recorded, not run. Expected GREEN: every pair, and I8a, I8b,
    LC7 and LC8 (a re-record already opens new breaks at a new seq; R60/R60a keep that outcome once the seq is the
    root, which the mutants prove).

  A row that runs otherwise is recorded with what the run showed (a finding for the orchestrator) and kept. Then
  switch the files to the new surface (`stageRead`, `isProvenUndone`, `nextBaselines`, `data-onair`).
- [ ] **Step 3: Implement** the `draws` filter at staging, rank, slot-open clock, `endOfOverMoment` with `design.overCard`,
  `onAirOf`, match tag, and `buildFrame` filling `onAir`, `phase` and `matchTag`. Then the retract guard:
  - `MomentRead`, `stageRead`, `POSITION_OF`, `isProvenUndone`, `momentSource`;
  - `retractBy` and `source` on the moment, and `retractBy` on the state;
  - `readKey` (with its unknown-source half), `TOSS_ABSENT`, `lowerClosedOverBaseline`, `nextBaselines` and the core's
    `StageBaselines`;
  - `nextFaces`, the core's `StageFaces`, `OverlayFrame.faces`, the sponsor drawn by `onAirOf(current,
    faces.plan)`, and `stageIncoming` staging no sponsor from a read whose plan is unknown (round 12);
  - `stageRead(d, sportKey)` and the arms' `sportKey`, with the core passing `props.sportKey`;
  - once Step 0's gate is open (R56, rule 9): `correctionRootOf` in the loader, the window's `rootSeq` and the breaks'
    root seq, `momentsFor` keyed by the root, and `sync`'s face swap by `faceKey`; `BreakOpened.corrected` and
    `planSponsors`'s freeze (R58). Not gated, because they ship with T3 (R58): every rule declared through
    `momentRule(slot, …)`, `momentsFor` stamping `slot`, `momentIdOf` → `${seq}:${slot ?? kind}`, and every test
    literal of a ledger moment id moved to the slot form. Find those literals with
    `git grep -a -n -E "[0-9}]:(six|four|wicket|goal|ace|setWon|card\.|penalty\.|point\.)" -- apps/web` and paste
    them. A sweep, pasted: every place a
    moment id or a server key is minted from a ledger seq (`git grep -a -n -E "sponsorMomentId\(|momentIdOf|\.seq\b"
    -- apps/web/src/server/overlay apps/web/src/server/sponsors apps/web/src/lib/overlay-moments.ts`), each hit
    classified as "goes through the root" or "not a key". If the Correct rows land after T3 has shipped, the cached
    value's shape changes again, so the fold keys bump to the next free one after every sibling plan's
    (`load.ts:116-118`'s
    rule);
  - `sync` per rule 3, with no ledger forgetting;
  - the loader's `fellBack` and the bounded fold (the keys at `-v6`), and the planner's `undefined` refusal;
  - the core root's `data-onair`/`data-onair-phase`.

  Two sweeps, each pasted with its hits classified:
  - **every catch on the overlay's read path:** `git grep -a -n -E "log\.(warn|error)" --
    apps/web/src/server/overlay/load.ts apps/web/src/server/overlay/recent.ts apps/web/src/server/sponsors/assign.ts`.
    Each hit is classified against Calls, R40 rule 4's table: the source it marks, "changes no id", or "not a site"
    (a hit in a comment, such as `recent.ts:412`, which names the catch in prose; r9-m8). A hit the table does not
    name stops the step, with a hand-back.
  - **every reader of `OverlayLiveData.recent`:** `git grep -a -n '\.recent\b' -- apps/web/src`. `recent` stays always
    set by the loader, so the only absent case is the panel's row seed (`live-score-data.ts:103-107`); each hit is named
    as "reads `[]` as no window" or as `stageRead`.
- [ ] **Step 4: Run** Step 1 and Step 1a files + `moment-queue*.test.ts`, `sponsor-signals.test.ts`, `overlay-stage-sponsor.test.tsx`,
  `lib/__tests__/overlay-incoming.test.ts`, `overlay-openers-end-of-over.test.ts`, and the other `sync` sites'
  files (`lib/__tests__/overlay-moments-sponsor.test.ts`, `server/sponsors/__tests__/seam.test.ts`,
  `overlay-stage-undo-reopens.test.tsx`), the projection's, loader's and planner's tests
  (`server/overlay/__tests__/*project*`, `load*.test.ts`, `public-not-found-uncached.test.ts`,
  `server/sponsors/__tests__/assign.test.ts`, `app/api/v1/public/fixtures/[id]/overlay/__tests__/route*.test.ts`) — PASS
  with counts; `tsc` on the touched files.
- [ ] **Step 5: Mutate** one at a time (I5). T1 declared `draws`, `breakOrder` and `overCard`, but its core reads none
  of them (T1 review m2), so the mutants below that change the legacy design's `overCard` or `draws` must see the
  QUEUE move (a reducer or real-path row dies), not only the declaration test: sponsor rank ≤ over-card rank; `promote`
  takes the queue's last instead of
  its head; the slot-open restamp off; `queueRank` → 0; the `draws` filter dropped at staging (`a kind outside
  design.draws is never staged` must die; r3-m1 — it is this task's guard). The R11 property must die on the first two.
  **The retract guard (R40), each surface once** (class 13 has two directions), with its named killers:
  - **forget-ledger** (today's rule back: a ledger id absent from a known read leaves `seen`): A3 (a) and its innings
    card and sponsor rows, E2, E4, RP3, the sweep's P17 (a), and the property's invariant (4) die.
  - **`isProvenUndone` → `true`** (every position id forgotten on any read): A3 (b) and (c), D1, D4, E3, RP4, and
    invariant (1) die.
  - **`isProvenUndone` → `false`** (no position id ever forgotten): A4's over and batter card rows, B's over and batter
    card rows, D2, F, H1, RP4's re-bowl, RP5's re-close, the hook row's positive, and invariant (2) die.
  - **the null check removed** (`null < seq` is true in JS): P1, D4, E3 and C3's seen half die.
  - **the pull gate removed** (`keep(m) = live.has(id)`): C2–C6, E1, RP6, RP7, RP11, the sweep's fallback rows, and
    invariant (3) die.
  - **`momentSource` → always `"window"`**: C3 and C4 die, because a cricket or plan item is pulled on a read whose
    window is known.
  - **`stageRead` without the source's null** (positions from `of(d)` even when the source fell back): R1 for
    `endOfOver` and `toss`, and E3, die (`toss` answers `TOSS_ABSENT` there).
  - **`stageRead` reading an absent `recent` as known**: C5 dies.
  - **the toss's absent position → 0**: D2 and the hook row's positive die.
  - **`readKey` → a constant**: the hook row's positive dies (r8-m5). Step 3's list is unchanged, so only `readKey`
    re-runs `sync`.
  - **`readKey` without its unknown-source half** (round 11's `String(lastSeq ?? 0)`; r9-m1): K2 dies, because the
    recovery read at the same `lastSeq` no longer runs `sync` and the card finishes its hold.
  - **the faces ignored: the core draws a sponsor from the CURRENT plan** (`onAirOf(current, d.sponsorPlan)`, today's
    draw; r9-I1): C4's visible half and RP11 die (the kept card draws nothing).
  - **`nextFaces` taking a face from a read whose source fell back**: SF2, SF3 and SF4 die, and C4's visible half.
  - **`stageIncoming` staging sponsors from a read whose plan is unknown**: C1's second half dies (the sponsor is
    staged early, and with `faces.plan` lacking its card it holds drawing nothing).
  - **"fold ⇒ all four unknown" broken** (`stageRead` marks only `fold` unknown when `"fold"` fell back, so the
    empty `recent` reads as a known window): C1's same-object half, RP6 and RP8 die (r9-I2).
  - **each loader mark dropped, one at a time (9 mutants over the 8 sites; r9-I2)** — the mark removed from its
    site, so that read answers without it:

    | Mark dropped at | Killers |
    |---|---|
    | the fold's catch (`load.ts:169-175`) | L1, RP6, RP8 |
    | the window build's catch (`:208-214`) | L2, RP7, the sweep's window rows |
    | the derived replay's `complete: false` (`recent.ts:538-545`) → `window` | L3 |
    | the same, → `plan` (`breaksComplete` follows it) | L3 |
    | the natural breaks' catch (`:507-513`) | L4 |
    | the cricket cfg's catch (`:636-640`) | L5, RP12 |
    | the scorecard's catch (`:658-661`) | L6 |
    | the plan's catch (`load.ts:302-305`) | L7, RP11 |
    | the planner's refusal (`assign.ts:322-326`, answering `null` again, today's) | L8 (and L8's second pair proves the two nulls differ) |

    L3's site carries two marks, so it takes two mutants: nine in all, eight sites. Each mutant's killers are listed
    in the commit body.
  - **`nextBaselines` with `moment` from `maxSeq(d.recent)`** (round 10's): B2 and RP8 die.
  - **`nextBaselines` taking `closedOver` from a mount whose cricket source fell back**: B2, B3, RP8 and the sweep's
    mount rows die.
  - **`lowerClosedOverBaseline` → the baseline unchanged**: B4 and F die.
  - **the bound removed** (`cachedFold` folds every envelope): all four `load-bounded-fold` rows die.
  - **T2's stale drop removed** (T2's own mutant, re-run here): RP9 dies on both paths.
  - **R56 (gated, Step 0), each once:**
    - **the mapping dropped** (`momentsFor` keys by the event's own seq): I1, I2, I3, I4, I5's card half, I7, RP13 and
      the loader's `rootSeq` rows die — the replacement re-airs;
    - **the break's root dropped** (a corrected closing ball opens a break at its own seq): I5's sponsor half, RP14
      (a second assignment row) and the loader's break rows die;
    - **`sync` without the face swap:** I1's face half, I4's on-air half and I5's chips half die;
    - **the swap restarting the hold** (the swapped moment re-enters `hold`): I1's hold-start half and RP13's
      one-entry log die;
    - **the root walk stopping after one link:** I7, LC2 and LC4 die;
    - **R58, the slot replaced by the kind** (`momentIdOf` → `` `${m.seq}:${m.kind}` ``, today's id): I6b dies (the
      SIX airs after the FOUR finished: the zero-airings row), and I6a (the FOUR pulled), I6c (the SIX queued at the
      end) and I9 die with it;
    - **R58, the `.bis` slot dropped** (both beats stamped the rule's slot): the second beat shares the first's id and
      never airs, so I6a's `.bis` half and I6c's second beat die;
    - **R58, one rule's `momentRule` slot removed** (the `ball` rule's, so it is the empty string): MS1 dies;
    - **R58, the freeze dropped** (`planSponsors` keys `live` by each break's own kind): CP1, CP2 and LC6 die, LC6
      with a second assignment row;
    - **R58, the freeze pairing ANY stored row at s** (not only the unpaired one): CP3 dies (B takes A's id);
    - **R60a, the freeze ignoring size** (a live major paired with an unpaired stored minor): CP4, I8b and LC8 die
      (the major takes the minor's frozen id and never airs);
    - **R60a, the freeze requiring EQUAL size** (major → minor treated as new): CP5 and I8b's major → minor pair die
      (a second assignment, and the minor airs);
    - **R60, a corrected break with nothing to pair dropped** (treated as a re-air): CP3, I8a and LC7 die;
    - **`correctionRootOf` → identity** (no server key mapped): LC1–LC5 die, LC3 with a second assignment row and LC5
      with the new deciding seq.

  Not mutated, with the reason: rule 1 deletes code rather than adding a guard (the sponsor exemption is now the rule
  for every ledger id), so it is killed through forget-ledger above. A `sync` branch for an all-unknown read does not
  exist (nothing passes the gate, so `sync` returns `state` by its own no-change exit), so there is nothing to mutate.
  `sportKey` is inert in T3 (its three arms ignore it), so it has no mutant here; the groups plan's G1 owns "`stageRead`
  ignoring `sportKey`" (P26). C6, E4 and row 39 pin accepted behaviour, so each is a killer of a mutant above rather
  than a mutant of its own. Killers listed per mutant.
- [ ] **Step 6: E2E singly** `e2e/sponsors-edge-cases.spec.ts` (budgets derived from the constants, class 20); smoke
  `streamOverlay`. Commit.

**Acceptance:**
- The R11 property ≥ 1 000 steps checked and killed by both partition mutants; one beat for cricket, two for the bug.
- R40, with every row named:
  - `undo-retract.test.ts` 60 of 60 (the Correct gate met, #1333); `isProvenUndone` P1–P4; `load-corrected-root`
    LC1–LC8, 8 of 8, and `sponsor-plan-corrected` CP0–CP5, 6 of 6; `moment-slots` MS1–MS3, each count > 0 and read from
    the tables (not gated: the slot ids ship with T3);
  - the registration sweep at 7 and the moment-source sweep at 4;
  - `nextBaselines` B1–B6; `nextFaces` SF1–SF5; the hook's `readKey` pairs K1 and K2; `load-bounded-fold` 4 of 4;
    `load-fell-back` L1–L8, 8 of 8;
  - the rebuilt property with its counts > 0;
  - the real-path file at 76 on `host=phone` AND the browser host.
- The behaviours: P17's three re-entries never air; an out-of-order undo and its redo air exactly once; a read whose
  source fell back pulls and forgets nothing, and what it keeps stays drawn from the last good data; a real undo still
  pulls a kept item on the next known read; a corrected event is the same moment, its kind changed or not (R58) — on air
  it updates silently,
  finished it stays finished, queued it keeps its place (R56, gate met: #1333), its id
  `${rootSeq}:${slot}` with every rule's slot declared (MS1–MS3), and a corrected break keeping its root's first break
  kind for a same-size change, so one assignment row, and a new break or a minor → major airing once with its own
  (CP0–CP5, LC6–LC8; R58, R60, R60a); a mount on a fallback
  replays nothing; a stale read is dropped; every
  loader mark site is reached by its own row and killed by its own mutant; and every guard surface is killed by its
  mutant.
- Step 2's today-run recorded row by row, and Step 3's two sweeps pasted.
- RULES rows "Ladder/rule tests need an ORDERING-differential case", "Mutate per SURFACE / per UNION MEMBER".

### Task 4: Sponsors by tier, every sport

**Agent:** `implementer` / review `reviewer`

- [ ] ~~**Step 0: Hand back to message the seazn-hosted session**~~ **DROPPED (R53):** the hand-back asked the
  compositor's owner to accept `chip` in the heartbeat airing `style` enum, and no stream starts composed, so nothing
  on a live path waits on it. The `relay-job.v1` regeneration below is KEPT: the generator reads `SponsorStyle`, and
  the contract drift check reds without it. The note rides Sequencing 6's single non-blocking message; partner airings
  at the compositor stay unproven until it accepts `chip` (T9 (c), compositor, dormant path).

**Files:**
- Modify: `lib/sponsor-plan.ts:25,39-43,68,320-343` (`SponsorStyle`, tier table, hold table, planner, title claim);
  `components/overlay/sponsor-card.tsx:26-60` (chip look; `TitleLockup`); `designs/legacy-bug/legacy-bug-design.tsx`
  (chip slot, lockup box); `designs/types.ts` (`lockupBox: CanvasBox` on `SportDesign`); `core/build-frame.ts`
  (`titleSponsor = titleSponsorOf(faces.plan)`, from T3's sticky faces, never the current read's plan; round 12,
  r9-I1)
- Modify: `server/sponsors/airings.ts:43,213-245` (estimate from the airing's own `break_kind` size per the engine's
  `naturalBreaks` decls already read at `:274-275`; keep a guard that each kind has ONE size across sports, as
  `holdOfStyle`'s did (`:213-220`); scene airings → `SCENE_CAROUSEL_MS`; undeclared kind → the minor hold; delete
  `holdOfStyle`, `AIRING_HOLD_MS`; I8, m10); `server/sponsors/assign.ts:103-170` (`source` union); `server/api-v1/schemas/streaming.ts:604`;
  `scripts/gen-relay-contracts.ts`; regenerate `docs/contracts/relay-job.v1.json` (`:511-516`) and fixtures
- Modify: `components/sponsors/on-stream-tab.tsx:31,169-170` + its keys in 4 `ui.json`; `content/help/sharing/sponsors-hub.md:21`;
  `gallery-matrix.ts:10,234-239`, `app/admin/overlay-gallery/overlay-gallery.tsx:46-48` (Sequencing 3); 4 × `public.json`
  (`overlay.sponsor.presentedBy` "PRESENTED BY"; I18) + `npm run i18n:gen-keys`
- Create (R57, round 14): `core/use-sponsor-logo-preload.ts` (`useSponsorLogoPreload(plan)`, called by
  `core/overlay-core.tsx` with `faces.plan`); tests `core/__tests__/sponsor-logo-preload.test.tsx` (DB-gated) and
  `e2e/sponsor-logo-preload.spec.ts` (desktop project; it drives a `host=phone` page). Mechanism: for each logo URL of a
  ticked card (`onStream === true`, `logoUrl` non-null; `SponsorCard`, `lib/sponsor-plan.ts:49-59`) not already held,
  the hook creates one `Image`, sets its `src`, calls `decode()`, and keeps the element in a ref for the page's life,
  so the decoded image stays in the page's memory cache and the card's `<img>` (`sponsor-card.tsx:46-50`) loads it with
  no request. A URL already held is never requested again, and a sponsor leaving the set does not drop its image. It
  reads `faces.plan`, so a fallback read neither drops nor repeats a preload. A logo-less card draws its letter plate
  (`sponsor-card.tsx:36`) and requests nothing.
- Create: `db/migration/deltas/V<next>__sponsor_style_chip_title_source.sql` (`<next>` = the next free number on
  `origin/main` at dispatch, R61: written into the brief by the orchestrator and re-read at Step 0 — Sequencing 7) —
  re-create
  `sponsor_assignments_style_check` and `sponsor_airings_style_check` (`V492:101,137`) as
  `('lower_third','banner','chip')`; `sponsor_assignments_source_check` (`V492:100`) as `('rotation','operator','title')`
  and `sponsor_airings_source_check` as `('rotation','scene','operator','title')`; `position_iff_rotation` unchanged
- Sweep (re-grep -a `style\|SPONSOR_STYLE_BY_SIZE\|AIRING_HOLD_MS\|source`): `sponsor-stream-seam.test.ts:43,141-190`,
  `airings.test.ts:54,201,369-427,548`, `seam.test.ts:26-70,337-534`, `assign.test.ts:34,206-221,462`,
  `load-sponsor-plan.test.ts:40,147-150,173-251,315-418`, `relay-contract.test.ts:38,864-866`, `on-stream-tab.test.tsx:9,33,184`,
  `sponsor-signals.test.ts:30,204`, `sponsor-slots.test.ts:11-29`, `overlay-stage-sponsor.test.tsx:22,135,206`,
  `moment-queue-sponsor.test.ts:24,52,261-267,497,522,581`, `gallery-matrix.test.ts:15,279-295`,
  `overlay-moments-sponsor.test.ts:18,107,129`, `sponsor-plan.test.ts:23,207,257,555,803`, `overlay-incoming.test.ts:15-19`,
  `lib/sponsor-report.ts` (source labels); e2e `overlay-compositor.spec.ts:54,1467`, `stream-overlay.spec.ts:38,2064,2145,2255`
  (I9), `sponsor-report.spec.ts`, `walkthrough/sponsors-capture.spec.ts`, `overlay-gallery.spec.ts`; smoke
  `scripts/smoke/suites/sponsors.ts`
- **Premise moved under T4 (round 9, Stage A `567b69b752`): the phone's read writes the rotation.** Every read but the
  console preview writes assignments now, the phone's included; only the compositor writes airings. Two consequences:
  - `load-sponsor-plan.test.ts`'s rows assert the size-table rotation over hockey MAJOR breaks — `:153` "four whistles →
    T, G, T, G", and the phone rows `:341-355` (`quarter_end` then `half_time` → title then gold, positions
    `[[title, 0], [gold, 1]]`) and `:357-369` (two matches → title, then gold). Under T4 a ticked title claims every
    major (`source "title"`, `position null`), so each would read title, title. Do not patch the expectations to the
    new output: keep each row's purpose (the phone's read moves the ROTATION) by seeding gold and silver with no
    ticked title, so the rotation still decides those majors (T4's "no ticked title → the rotation's next"), and add
    one phone row for the claim itself — `a phone read at a major break with a ticked title writes one source "title"
    row, position null, and the rotation's next position does not move`. `:153`'s T, G, T, G is re-derived the same way
    — and every re-derived sequence is COMPUTED from `SPONSOR_TIER_WEIGHTS` through the planner (`planSponsors`, the
    smooth weighted round robin `lib/sponsor-tiers.ts:12-19`), never typed: with gold 2 and silver 1 the cycle is not
    an alternation (review-7 read it as G, S, G, G), so a typed "G, S, G, S" would assert a guess (r7-m7).
  - The title claim's cursor (the count of the org's `source = 'title'` rows, m13) now counts phone rows too, so title
    cards rotate on phone streams as the rotation does. R40's rows below run on the phone host FIRST (R53) and then
    on the compositor (dormant path).

**Interfaces — Produces:**
```ts
export type SponsorStyle = "lower_third" | "banner" | "chip";
export const SPONSOR_STYLE_BY_TIER: Readonly<Record<SponsorTier, SponsorStyle>>;   // title banner, gold banner, silver lower_third, partner chip
export const SPONSOR_HOLD_MS_BY_SIZE: Readonly<Record<BreakSize, number>>;          // { minor: 8_000, major: 15_000 }
export type SponsorSource = "rotation" | "operator" | "title";
export function titleSponsorOf(plan: SponsorPlan /* includes null */): SponsorCard | null;  // first onStream title card in plan.cards order
export function TitleLockup(p: { card: SponsorCard; msg: OverlayMsg }): ReactElement;      // draws only, logs nothing
```
Planner: `style = SPONSOR_STYLE_BY_TIER[card.tier]`, `holdMs = SPONSOR_HOLD_MS_BY_SIZE[b.size]`. A major break with a
ticked title card is assigned `source: "title"`, `position: null`, title cards taken in their own round robin whose
cursor is the count of the org's `source = 'title'` assignment rows (persisted, no new column; m13), so `position` and
the minors' cycle never move (I7). Minor breaks unchanged. **Who takes a major break (R21):** a live Play-next choice
first (today's branch, `lib/sponsor-plan.ts:322-336`, unchanged), then the title claim, then the rotation. A choice
whose sponsor is no longer ticked still falls through and stays pending (`:338-339`), now to the title claim at a major.

**Do NOT touch:** pacing constants, `momentId` format (`lib/sponsor-moment-id.ts`), the sequencer, the cricket design.

- [ ] **Step 1: Write the failing tests**
  - `sponsor-plan.test.ts` › `style comes from tier alone, all four tiers, cricket AND non-cricket` — breaks from each
    sport's engine declaration via `forEachSport`; one ticked card per tier; every airing's `style` and `holdMs` from the
    two tables; airings checked > 0; includes silver at a major break (`lower_third`, 15 000) — wrong under the size table.
  - same › `a major break goes to a title card (source "title", position null); without one, to the cycle's next`;
    `the minors' cycle across a title-claimed major equals the cycle without it` (I7); `one partner per break`;
    `titleSponsorOf: null plan, no title, unticked title → null; else the first ticked title`.
  - `core/__tests__/build-frame-title.test.ts` (new) › `the title lockup survives a plan fallback (round 12)`: a frame
    over a known plan with a ticked title card, then over a read with `fellBack: ["plan"]` and `sponsorPlan: null`,
    each frame's `faces` from the real `nextFaces` over the two reads → `frame.titleSponsor` is the same card on both.
    Pair: a KNOWN `null` plan (rotation off) → `null`. Mutant:
    `titleSponsorOf(d.sponsorPlan)` → the first half dies.
  - `core/__tests__/sponsor-logo-preload.test.tsx` — **R57, the preload list equals the on-stream set, DB-gated, rows
    named, counted 5.** The real loader (`loadOverlayLiveData`, the phone door) and the real core, with a recording
    `Image` stub that logs each `src`. The EXPECTED set is computed from the sponsor rows the test seeded, read back
    from the table — the ticked ones with a logo, deduplicated — never from the plan builder or the hook.
    - **PL0 the empty case first:** no ticked sponsor → zero requests (a set that is empty must not pass by being
      empty: the seeded total is asserted > 0 in PL1).
    - **PL1 at load:** seeded four ticked sponsors with logos (two sharing one URL), one ticked without a logo, and
      one unticked with a logo → the requested set equals the expected set, each URL requested exactly once, before
      any break is scored.
    - **PL2 `sponsors_changed` adds one:** a fifth ticked sponsor with a new logo, then the nudge's read → exactly one
      new request, for that URL; none of PL1's repeated.
    - **PL3 a plan fallback** (`fellBack: ["plan"]`, L7's stub) between two known reads → no request dropped or
      repeated.
    - **PL4 the logo-less and the unticked cards:** neither URL nor a placeholder is requested, and the logo-less
      card draws its letter plate.
  - same › R21, the operator's pick beats the title claim at a major break (the fixture's operator pick is a GOLD card,
    never the title card, so operator-first and title-first give different answers):
    - `major break, ticked title, live Play-next choice for gold → gold airs, source "operator", position null; no
      title row is written` — the differential row: under title-first the title card would air;
    - `the next major with no choice → the title card the title round robin would have given had the operator major
      not existed` (the operator major consumed no title cursor);
    - `major break, ticked title, no choice → source "title"` (the claim still works);
    - `major break, no ticked title, a choice → operator; no choice → the rotation's next`;
    - `a choice whose sponsor was unticked, at a major with a ticked title → the title claims, and the choice stays
      pending to the next break`;
    - `minor break with a choice and a ticked title → operator; without a choice → the rotation` (minors unchanged).
  - migration test (beside `server/sponsors/__tests__/migration.test.ts`) › both style CHECKs admit exactly the
    `SponsorStyle` members; both source CHECKs admit `title` (read back from `pg_constraint`).
  - `airings.test.ts` › `an open banner at a MINOR break closes at start + 8 000`; `an airing whose assignment was undone
    closes at its hold, never at session end` (I8); run under the role `closeOpenAirings` really uses
    (`stream-sessions/persist.ts:165` — read it first).
  - `relay-contract.test.ts:864` › the twin's enum equals `SponsorStyle`'s members.
  - `airings.test.ts` › `every naturalBreaks kind has one size across sports` (kinds counted > 0; m10).
  - `legacy-bug-design.test.tsx` › `title lockup drawn while a title sponsor is on the plan; a partner airing draws the
    chip`; `the lockup logs no SIGNAL_SPONSOR_* line and adds no assignment` (§9 Q1, M13);
    `sponsor-slots.test.ts` holds `chip` and `lockupBox` to the four rules for every design (count > 0).
  - **R40 — undo and proof of play** (round 9; Calls, R40, "Proof of play — which"):
    `server/sponsors/__tests__/undo-proof-of-play.test.ts`, DB-gated, the real path end to end: real `scoreEvent` writes
    and `core.void` undoes; the WRITING read is the real overlay route (`loadOverlayLiveData`) on the phone door (a
    real phone key, as `load-sponsor-plan.test.ts:320-334` reads) FIRST (R53), then on the compositor door; the
    compositor page's start/end lines go through the real `heartbeat` usecase into `sponsor_airings`; the report is read
    through `server/sponsors/report.ts`. A cricket over end at `busy`. Each row a positive/negative pair; rows ×
    {phone, compositor} counted, exact.
    - **The phone half of every row (the primary host), as T4 ships it:** no `sponsor_airings` row (at T4 the phone
      writes no airing), so an undone break's assignment is deleted as unaired, and the redo's break is assigned
      afresh. Each row asserts it on the phone door before its compositor half. **T4b rewrites every phone half** with
      the key's paired session in `live` and `live_at` set (R61; capture spec §6.6 I2), asserting the phone's real
      airing rows. Today's outcome stays as each row's no-session pair, with its refusals counted.
    - **The compositor half** of each row below, wherever it names `sponsor_airings`, a start or end line, or
      `cut_short`, is **compositor (dormant path)**: kept, because T4 changes the airing estimate and the style CHECK
      that path still runs.
    - **queued → dropped:** the break assigned, no start line, then its closing ball undone; the next read → the
      assignment row is gone and there is no airing row. Pair: no undo → the row stays.
    - **on air → pulled, recorded honestly:** phone — the card on air, the ball undone → NO airing row, and the
      assignment DELETED (at T4; T4b rewrites it to one `writer = 'phone'` row, `cut_short = true`, assignment kept).
      Compositor (dormant path) — the start line ingested, the
      ball undone, the page's end line `cutShort: true` → exactly ONE row, `cut_short = true`, `ended_at` = the end
      line's `at` (< `started_at` + the hold), the assignment KEPT (it aired: `deletable` skips it,
      `assign.ts:270-273`, and the delete's own `not exists` keeps it, `:186`), the report's Times shown 1 and On
      screen = ended − started. Pair: no undo → `cut_short = false`, On screen = the hold. The row asserts both hosts,
      so the difference is pinned.
    - **finished → never counted twice:** start and end (`cutShort: false`) ingested, then the ball undone, then the
      same two lines re-sent (a lost 2xx) → still one row, `cut_short` false (it showed in full), the assignment kept.
      Pair: the re-send with no undo → one row too. The re-send is ALSO driven through `recordAirings` directly on a test
      transaction (`airings.ts:167`) and its answer asserted — `{ written: 0, refused: 0, why: [] }` for the re-sent
      start (rule 4's "resent", `:142-146`) — because through the beat a thrown conflict only rolls back the savepoint
      and the beat still answers 200 (`airings.ts:12-13`), so the row count alone cannot see the `on conflict` clause
      (r7-I5).
    - **undo, then redo → one showing per break:** the closing ball undone and bowled again (a new seq ⇒ a new break ⇒ a
      new moment id) → one new assignment; the redone break airs once (one row); rows === showings, counted. An
      unaired undone row frees its rotation position when it held the org's max (F9), so the redo's break takes the
      SAME sponsor; an aired one keeps its position and the redo's break takes the next.
    - **aired, then undone and redone in ONE read (P23, the proof-of-play guard's killer):** compositor — the break's
      start line ingested (an airing row exists), then the closing ball undone AND re-bowled before the next writing
      read, so that one read plans the aired break as `undone` and the redo's break as new: the transaction opens for
      the new assignment and hands the aired row to `deleteUndoneUnaired` (`assign.ts:318`), where only `:186`'s
      `not exists` keeps it → the aired assignment STAYS, the redo's break has its own row, one airing row for the
      undone break. Pair: the same one-read undo and redo with NO start line ingested → the undone assignment is gone.
      By reading, the two-read redo above reaches `:186` too (the planner's `undone` lists an aired undone row on every
      complete read, `lib/sponsor-plan.ts:273`), so Step 7 expects both rows to kill the `:186` mutant and records which
      did.
    - **the title claim under undo:** two title cards ticked, a major break (the innings break) claimed by title card 1;
      undone before airing → its row deleted, the cursor steps back, the redo's major claims title card 1 again; undone
      after airing (compositor) → the row stays, the redo's major claims title card 2. The two answers differ, so the
      row witnesses the cursor.
    - **the void race, pinned as today's label:** the undo's read deletes a title card's assignment before the heartbeat
      carries its start line → one row with the card's sponsor, `source 'rotation'` (rule 3, `airings.ts:19-26`),
      `cut_short` true. On the compositor this is the COMMON undo case, not an edge (Calls, R40; r7-m11). Not fixed here;
      the row moves with a fix.
    - **a plan fallback during the airing → seen and recorded in full (r9-I1; round 12):** compositor (dormant path; the
      phone half, last in this row, holds no airing at T4 and one full row from T4b, and T3's RP11 proves the card SEEN
      on `host=phone`) — the start
      line
      ingested; then one writing read whose plan falls back (L8's one-shot planner refusal, so the route answers
      `fellBack: ["plan"]`, `sponsorPlan: null`, and the planner writes nothing); then the hold ends. The page's lines
      here are NOT hand-built: they are `sponsorQueueLines` over the real reducer fed with the route's own answers, so
      the row sees what the page would send → END `cutShort: false` → exactly ONE row, `cut_short = false`, On screen
      = the hold, the assignment kept. T3's C4 and RP11 prove the card was DRAWN over the same states; this row proves
      it is recorded as the full showing it was.
      **Inverse (a real undo still pulls):** the same, but the closing ball undone on the next writing read, whose plan
      is KNOWN and lacks the card → END `cutShort: true` → one row, `cut_short = true`, `ended_at` < `started_at` + the
      hold, the assignment kept (it aired). Phone, both halves: no airing row at T4 (T4b rewrites them);
      the fallback half keeps the assignment (the refused planner deleted nothing), and the inverse deletes it, as
      "on air → pulled" does. Its pair is that row's own.
    - **a correction opens a break (R60, R60a; gate met: #1333, as T3 Step 0):** phone first.
      - (a) A ball corrected so it closes the over → ONE assignment row for the new break, and its card airs once.
      - (b) Minor → MAJOR, the minor's sponsor aired → the major has its OWN row, `${s}:sponsor.<major>`, claimed as a
        major break (the title claim, R21's order). The minor's row is kept.
      - (c) Minor → another minor → still ONE row, under the frozen id.
      - (d) Major → minor, the major's sponsor aired → still ONE row, under the frozen major id, and no new airing
        (round 17).

      Compositor (dormant path): one airing row per aired break, never two for one id. Pair: (b) against (c) and (d),
      whose answers differ (two rows against one), so the row witnesses the size test and its direction. Kinds and sizes
      come from the engine's `opensAt` and `breakSizeOf`, never typed.
- [ ] **Step 2: FAIL. Step 3: Migration** (number from the tree) via the skill (`db:apply` + `sync:sports`). (Restored
  in round 10: round 9's R40 insert had swallowed this step's header, r7-I1.)
- [ ] **Step 4: Implement**; regenerate contracts and OpenAPI; copy in 4 locales + gen-keys; help line per
  `docs-follow-product`.
- [ ] **Step 5: R21 — operator first (owner 2026-11-29, resolves I19 b).** In the planner's per-break branch
  (`lib/sponsor-plan.ts:322-344`) the order is choice → title claim (major, ticked title) → rotation; the choice branch
  is today's, so the change is where the title claim is inserted. The Step 1 R21 rows go green here. Help line per
  `docs-follow-product` if `content/help/sharing/sponsors-hub.md` says who airs at a major break.
- [ ] **Step 6: Run** every file in the sweep and Step 1's files (`undo-proof-of-play.test.ts` included) — PASS with counts per file.
- [ ] **Step 7: Mutate** one at a time: `SPONSOR_STYLE_BY_TIER.silver` → `"banner"`; the title claim off; the airing
  fallback → session end; the precedence swapped (title claim before the choice — the R21 differential row must die);
  R40, once each (the two airing mutants are compositor, dormant path — they guard code that path still runs):
  `on conflict (session_id, moment_id) do nothing` dropped (`airings.ts:140` — the direct
  `recordAirings` re-send must die: it rejects on the unique index instead of answering `{ written: 0, refused: 0 }`;
  r7-I5); the delete's `not exists (select 1 from sponsor_airings …)` dropped (`assign.ts:186`, the proof-of-play guard
  — the one-read undo + redo row must die, and the two-read redo row is expected to; P23, r7-I5); the title cursor
  counting only rows whose break is live (the aired title-claim row must die); killers. **Not mutated, with the
  reason (P23):** `deletable` ignoring `aired` (`assign.ts:272`) — it only decides whether the read opens the
  transaction (`:302,306`); the delete refilters on `foldedThrough` (`:318`) and keeps its own `not exists` (`:186`), so
  the mutant changes no row and no data test can fail. Its one observable is a transaction and a rotation lock taken
  for nothing (the header's "an aired undone row costs nothing", `:20-21`), and `sql` is a Proxy (`lib/db.ts:359`)
  this plan does not spy through; the PR body names it unmutated.
- [ ] **Step 7b: R57 mutants, once each:** the `onStream` filter dropped (PL1 and PL4 die: the unticked logo is
  requested); the preload run only at mount (PL2 dies); the dedupe dropped (PL1's exactly-once dies); the hook
  removed from the core (PL1 and the e2e die). Killers listed.
- [ ] **Step 8: E2E singly**, first the new **`e2e/sponsor-logo-preload.spec.ts` (R57, the phone host, R53):** a
  `host=phone` page (the phone door's key) on a cricket fixture with sponsors ticked at every tier, `busy`, under a
  THROTTLED profile — Chromium's CDP `Network.emulateNetworkConditions` with a slow download rate and a high latency,
  the numbers declared once at the top of the spec and printed. The seeded logo URLs are served from the app's own
  static path, so they are cacheable and no third party is in the loop.
  - Open the page before scoring. Record every request whose URL is a seeded logo, with `performance.now()`, and
    wait until each preload's response has finished (the stream's start).
  - Score through two over ends, so that at least two distinct sponsors' cards air; the in-page recorder logs each
    sponsor card's `hold`.
  - Assert: ZERO logo requests after the first card's `hold`; each logo requested exactly once; and at each card's
    `hold` entry its `<img>` has `complete === true` and `naturalWidth > 0` (never a blank logo).
  - Then a `sponsors_changed` that adds a sponsor with a new logo: its URL is requested exactly once, at the nudge's
    read, and before that sponsor's first card.
  - Anti-vacuity: seeded logo URLs ≥ 2, cards observed ≥ 2, requests recorded > 0. Budgets derived from the holds and
    `PUSH_STEP_MS` (class 20).

  Then `sponsors-edge-cases.spec.ts`, `walkthrough/sponsor-stream-matrix.spec.ts`, `sponsor-report.spec.ts`,
  `stream-overlay.spec.ts`, and `overlay-compositor.spec.ts` (compositor, dormant path); smoke `streamOverlay`.
  Commit.

**Acceptance:** R57 — every on-stream sponsor's logo preloaded at load and again when `sponsors_changed` adds one, the
preload set equal to the seeded on-stream set (PL0–PL4), and on a throttled `host=phone` page no logo request after the
first card and no blank logo, with Step 7b's four mutants killed; both CHECK pairs widened; contract regenerated; the
minors' cycle provably unchanged by title claims; R21's precedence pinned by a row where operator-first and title-first
differ, and killed by the swap mutant; R40's proof-of-play rows green on the phone (at T4: no airing row, the undone
break's assignment deleted; T4b rewrites them with a paired session) and on the compositor, dormant path (an aired,
undone airing is one `cut_short` row, never two, never deleted; an unaired one leaves no row), the phone rows re-derived
for the title claim through the planner (never typed), the one-read undo + redo row killing the `:186` mutant and the
direct `recordAirings` re-send killing the `on conflict` one (r7-I5, P23), `:272` named unmutated with its reason, the
migration step present (r7-I1), and the void race's label named in the PR body as the common compositor case. RULES rows
"Mutate the MONEY path specifically", "Report mutant KILLER LIST", "Billing/money claims tested" (sponsor reports are
billed proof).

### Task 4b: Airtime emitter (R61)

> **MERGE ORDER (cricket T4 review I1, 2026-12-01):** the airtime PR (`feat/sponsor-airtime-web`, V566) merges BEFORE
> this branch (V567), or Flyway validation fails. On rebasing onto it: airtime's `airings.ts` (≈`:244-261`) stamps
> `hold_ms` by look via `SPONSOR_STYLE_BY_SIZE`, which cricket T4 deleted. Take the hold from the BREAK SIZE (the T4
> tier looks) instead, keep the stamping, and re-run airtime's `airings` / `phone-airings` / credited-view suites.
> **Airtime whole-branch review I1 (2026-12-02):** on that rebase, `airingHoldMs` AND `OVERLAY_AIRING_START_LIMIT`
> (in `server/sponsors/phone-airings.ts`) take their hold from `SPONSOR_HOLD_MS_BY_SIZE` by break size, since
> `AIRING_HOLD_MS` is gone too. The overlay's `RelayAiring` must accept source `"title"`, or the phone writer refuses
> title airings after the merge. Expect 2 content conflicts (`api-v1/openapi.ts`, `server/sponsors/airings.ts`) and 12
> shared files that auto-merge (`git merge-tree`, at airtime `e590b76c85`).


**Agent:** `implementer` / review `reviewer` — Opus on both: a wire contract (`capture-overlay-title.v1`), billed proof
(sponsor airtime) and the one title writer.

**Depends on:**
- **The gate: the airtime server PR merged** on `origin/main` (R61, owner 2026-11-30, spec `c933be7724`; its plan is
  `docs/superpowers/plans/2026-11-30-sponsor-airtime-web.md`). It brings:
  - ONE contract, `capture-overlay-title.v1`, covering the whole title channel
    (`docs/contracts/capture-overlay-title.v1.json`, its fixtures, and `lib/overlay-title.ts`, that plan's T1). There is
    no `overlay-airing.v1` contract (round 20).
  - the migration (`writer`, `hold_ms`);
  - the airing route `POST /api/v1/public/fixtures/{id}/overlay/airings` with its session guard (that plan's T4). Its
    request body is the route's own schema, not a contract file: `apps/web/src/server/api-v1/schemas/overlay-airing.ts`,
    re-exported from `server/api-v1/schemas/index.ts`. It exports `OverlayAiringBatch`, `OverlayAiringsRecorded`,
    `OverlayAiringRefusalCode` (the ROUTE-level refusal set), `OverlayAiringItemRefusalCode` (the per-item `why` set,
    exported by airtime T4's fix round — airtime T4 review I3), `OVERLAY_AIRING_BATCH_MAX` and
    `OVERLAY_AIRING_BODY_MAX_BYTES` (the airtime web plan round 3, `6e76c73b0a`; `streaming.ts` is untouched by it).
  - the credited view.

  It takes the next migration number first (Global Constraints).
- T4 (the tracker in `sponsor-card.tsx`, `airings.ts`'s estimate).
- T3 (`nextFaces`, the retract guard, `correctionRootOf`).
- `fix/atomic-correct`, so one shown id is one row (capture spec §6.7 part 2).

**Source:** root's spec, capture repo branch `docs/sponsor-airtime-proof` @ `105f0c8d`,
`docs/superpowers/specs/2026-11-30-sponsor-airtime-proof-design.md`. Read it with
`gh api "repos/seazn-club/seazn.club.capture/contents/<path>?ref=105f0c8d" --jq .content | base64 -d`. The sections that
matter are §6.1 (the page's report), §6.3 (the title channel), §6.6 (its constraints on this plan), §6.7 (the order),
§7.3 (the title contract; §7.1's `overlay-airing.v1` is NOT built: the airing route's own schema replaces it) and §10
(the tests). `capture-overlay-title.v1` and the route's schema on `main` are the authority: where the spec and either
differ, `main` wins and the difference is recorded in the PR body.

**Files** (re-pinned at Step 0 against the server PR's merge and T3/T4 as built):
- Modify: `components/overlay/live/overlay-health.ts` — the events `cardOn(momentId)` and `cardOff(momentId)`, the
  two words and the title queue. This is the ONE carve-out from Global Constraints' title rule (R61).
- Create: `components/overlay/live/overlay-airing-report.ts` — the report queue: a pure reducer plus a transport port.
- Modify: the showing tracker (`sponsorQueueLines`; the carousel's tracker in `sponsor-card.tsx`) takes a
  `SponsorAiringSink`. This is the strategy pattern: `consoleSink` is the compositor's, unchanged, and `phoneSink` is
  new. `core/overlay-core.tsx` picks the sink by host.
- Tests: `live/__tests__/overlay-health-card-words.test.ts`, `live/__tests__/overlay-airing-report.test.ts`,
  `core/__tests__/airtime-emitter.test.tsx` (DB-gated) and `e2e/sponsor-airtime-phone.spec.ts` (the desktop project,
  driving a `host=phone` page). T4's `undo-proof-of-play.test.ts` and T9's phone undo row are rewritten (Step 1).

**Do NOT touch:**
- Stage A's four words, `STALE_AFTER_MS` and `ALIVE_EVERY_MS` (`overlay-health.ts:28-36`);
- the server half (the route, the view, the migration, `recordAirings`) — a server defect is a hand-back to root's
  session;
- the compositor's console lines, which stay byte-identical;
- `lib/sponsor-moment-id.ts`.

**The page's rules (the contract's, restated for the page; capture spec §6.3, §6.6):**
1. **Health words go first.** A pending health word (`ready`, `alive:<n>`, `stale`, `fresh`) is written before any
   pending card word, and health words keep their own order.
2. **At most one card word is pending**, and a newer one replaces an unsent one. The queue drains on a timer with the
   contract's `TITLE_HOLD_MS`, never on `requestAnimationFrame` and never on the 1 s health tick.
3. **A card word is not health.** It changes nothing in `nextHealth`: no stale page turns fresh because of it.
4. **No card word while the page's own health is stale.** The airing report is unaffected.
5. **On `fresh`:** a `card-off` for each card that was on before stale and is no longer on air, then the `card-on` of
   the card on air now, if any, and nothing else.
6. **A `nextFaces` fallback sends no `card-off`** and no report `end`. The card was kept from `faces.plan`, so it is
   still visible (T3 rule 3).
7. **These end a card:** a pull (an undo or a void on a known read), a match card taking the stage (`holdSponsors`), a
   score moment pre-empting it, or its expiry. Each sends `card-off` and the report `end`, with `cutShort` true unless
   it ended at its expiry.
8. **Keying.** Every word and report item is keyed on the shown momentId (`${seq}:sponsor.<break>` through T3's root),
   and a repeat `card-on` for an on-air id is the same airing. An id outside the contract's encoding writes no word.

- [ ] **Step 0: Pins.** Run `git fetch origin` and print `git log -1 --format=%h origin/main`.
  - **The gate — the airtime server PR merged:** paste `docs/contracts/capture-overlay-title.v1.json`,
    `lib/overlay-title.ts`, `server/api-v1/schemas/overlay-airing.ts` and the airing route's handler. Read the
    vocabulary (`OVERLAY_TITLE_WORDS`), `OVERLAY_TITLE_HOLD_MS`, the id encoding (`OVERLAY_MOMENT_ID_RE`) and the
    length cap (`OVERLAY_TITLE_MAX_LENGTH`) from that module and contract, never typed. If any is absent, hand back
    and build nothing.
  - **Imports for the report queue** (from `@/server/api-v1/schemas`, the barrel, as type imports where the page
    needs only the shape): `OverlayAiringBatch` (the request body the queue builds), `OverlayAiringsRecorded` (the
    2xx answer), `OverlayAiringItemRefusalCode` (the per-item refusals it counts; `OverlayAiringRefusalCode` is the
    route-level set, for a whole-batch refusal), `OVERLAY_AIRING_BATCH_MAX` (its batch
    size) and `OVERLAY_AIRING_BODY_MAX_BYTES` (a batch over it is split before sending).
  - Re-pin the tracker and the sink seam on T3 and T4 as built.
- [ ] **Step 1: Write the failing tests**, `host=phone` first:
  - `overlay-health-card-words.test.ts` (pure, fake timers; every word read from the contract, never typed; rows
    named, counted 8):
    - HW0 (the empty case first): no card on air → no card word, ever.
    - HW1: a health word due while a card word is pending is written first.
    - HW2: two card words pending leave only the latest.
    - HW3: the drain steps at `TITLE_HOLD_MS` with no `requestAnimationFrame` defined.
    - HW4: a card word leaves `nextHealth`'s state unchanged; a stale page stays stale.
    - HW5: while stale, no card word is written.
    - HW6: on `fresh`, the `card-off` of each card that ended while stale, then the resync `card-on`, nothing else.
    - HW7: an id outside the encoding, or a title past the cap, writes no word.
  - `overlay-airing-report.test.ts`: batches of at most `OVERLAY_AIRING_BATCH_MAX` and at most
    `OVERLAY_AIRING_BODY_MAX_BYTES` (both imported, never typed), each body parsing as `OverlayAiringBatch`; 429 and 5xx
    retried at the spec's backoff; any other 4xx dropped and counted, never retried; per-item refusals read as
    `OverlayAiringItemRefusalCode` from an `OverlayAiringsRecorded` answer and counted; at most 64 held, the oldest
    dropped; `keepalive` set. Counted.
  - `airtime-emitter.test.tsx` (DB-gated): the real stage on `host=phone`, its key paired to a session in `live` with
    `live_at` set, seeded through the server PR's own writers. Then the compositor's sink for byte-identity. Rows
    named, counted 7:
    - AE1: a break card airs → `card-on`, then `card-off` at its expiry; ONE `sponsor_airings` row, `writer = 'phone'`,
      `cut_short = false`. Pair: no paired session → the route's `no_session` refusals equal the items sent, and no row.
    - AE2: a pull → `card-off` and a row with `cut_short = true`.
    - AE3: a `nextFaces` fallback under the card → no `card-off` and no `end`; the natural end → one full row.
    - AE4: stale mid-card, the card ending through `holdSponsors` → no card word while stale; on `fresh` its
      `card-off` and nothing else.
    - AE5: stale with the card still on at `fresh` → the resync `card-on` of the same id → still one row, its
      `started_at` unchanged.
    - AE6: a corrected break (R56/R58, the frozen id) while on air → no second `card-on`, one row.
    - AE7: the compositor's console lines byte-identical through `consoleSink` before and after.
  - **The phone rows rewritten (capture spec §6.6 I2; round 16).** Once the route exists, a phone row with no paired
    session passes "no airing" vacuously: the route answers `no_session`. So T4's `undo-proof-of-play.test.ts` phone
    halves and T9's phone undo row each seed the phone key's paired session in `live` with `live_at` set, and assert
    the phone's real airings:
    - on air → pulled: ONE row, `writer = 'phone'`, `cut_short = true`, and the assignment KEPT (it aired);
    - finished: one full row;
    - the one-read undo + redo: the aired assignment stays;
    - the plan fallback: one full row;
    - the title claim: aired → kept, and the redo claims the next title card.

    Each row keeps today's "no airing" outcome as its NO-SESSION pair, with the `no_session` refusals counted equal to
    the items sent. The phone's void race (a read after an undo landing before the start report: the report's
    latency, not a presentation delay) takes rule 3's `rotation` label. It is pinned as found, as T4's compositor row
    is.
  - `e2e/sponsor-airtime-phone.spec.ts`: a `host=phone` page whose key is paired to a session in `live` (seeded
    through the server PR's API), a `document.title` recorder, cricket at `busy`.
    - Two over ends → per card, `card-on:<id>` … `card-off:<id>`, with no health word ever delayed behind a card
      word, and one `writer = 'phone'` row per card.
    - Then the channel cut for `STALE_AFTER_MS` with a card on → no card word until `fresh`, then the resync.
    - Anti-vacuity: words observed > 0, cards ≥ 2, rows === cards. Budgets are derived from the constants (class 20).
- [ ] **Step 2: FAIL**, with each red's reason recorded. **Step 3: Implement.** **Step 4: Run** the Step 1 files and
  T4's and T9's rewritten rows, scoped, with counts.
- [ ] **Step 5: Mutate** each once and name its killer:
  - health-first dropped (HW1, and the e2e's order);
  - coalescing dropped (HW2);
  - card words written while stale (HW5, AE4);
  - the resync dropped (HW6, AE5);
  - a fallback sending `card-off` (AE3);
  - a pull without `card-off` (AE2);
  - `phoneSink` used for the compositor (AE7);
  - the phone rows' paired session removed (each row falls to its no-session pair and goes red).
- [ ] **Step 6: E2E singly**: `sponsor-airtime-phone.spec.ts`, then T4's and T9's specs that carry phone rows; smoke
  `streamOverlay`. Help and blog per `docs-follow-product`: a sponsor report now counts phone airtime, so update any
  help page that says airtime is the compositor's alone, or write a PR-body line saying why none is affected. Commit.

**Acceptance:**
- the page writes `card-on`/`card-off` exactly as `capture-overlay-title.v1` states (HW0–HW7, AE1–AE7);
- `overlay-health.ts`'s diff is the two card words and the queue only, with Stage A's four words and both timings
  unchanged;
- the compositor's lines are byte-identical;
- every phone row is rewritten with a paired session, and its no-session pair is counted;
- the e2e is green on `host=phone`, and every mutant is killed by a named row.

### Task 5: Cricket data on the wire

**Agent:** `implementer` / review `reviewer`

**Files:**
- Modify: `lib/overlay-cricket.ts:21-59,69-110` (`liveFromScorecard` reads `order` off the batting line it already
  finds at `:80`, and `inningsIndex` = the index of the innings it reads at `:75`); `server/overlay/recent.ts:430-446`
  (`replayDerived`'s breaks give the innings-break seq), `:624-662` (bundle), and `nameLiveBlock` `:671-689`, which
  rebuilds each batter and the block field by field — every new field must pass through it or it dies between the
  cache and the wire; `server/overlay/load.ts:39-51` (`PublicRow.scheduled_at`), `:262-269` (relay select),
  `:316-338`; `server/overlay/project.ts:208-237`; `components/public-site/live-score-data.ts:69-127` (new fields);
  `server/api-v1/openapi.ts:372`; `lib/overlay-incoming.ts` (innings-card and batter-card producers, Sequencing 4)
- Cache key: no second bump. The cached value's shape changes here too (`OverlayCricketBundleIds.live` gains fields),
  and T3 already moved both keys to `-v6` (`load.ts:147-148`) in this same PR; `-v6` is never deployed before T5 lands,
  so T5's shape change rides that bump (round 11). If T5 ever ships without T3, it bumps to the next key after every
  sibling plan's (the groups plan takes `-v7` and group 3 `-v8`, so read the tree's key and both plans at dispatch;
  r9-m8), by the key's own rule (`load.ts:116-118`), and updates the cache-site ledger
  `server/public-site/__tests__/public-not-found-uncached.test.ts:503,508`
- `scheduledAtMs` on the relay door: `relayFixtureRow` (`load.ts:258-262`) promises it reads no column the public view
  masks for a division in setup, and `scheduled_at` is one. Take it there only when the view would publish it (the
  view's own setup rule), so both doors agree; a test covers a setup division on both doors.
- Modify: `lib/overlay-incoming.ts` — T3's `nextBaselines` gains `batter: { inningsIndex, maxOrder } | null`. It is
  taken ONCE, from the first snapshot whose cricket source is known (the mount's, if it is), with no per-wicket capture
  (P3); null until then, so no batter card stages. With no live innings at that snapshot — pre-match or the innings
  break — it is `BATTER_CARD_BASELINE_NONE = { inningsIndex: -1, maxOrder: 0 }`, as `CLOSED_OVER_BASELINE_NONE` is for
  the over card (`lib/overlay-end-of-over.ts:25`; r4-m4). It is LOWERED when a known read's `batterCard` position falls
  below it (`lowerBatterCardBaseline`; Calls R40 rule 7, r7-m1).
- Modify (R40, rounds 10–11): `lib/overlay-incoming.ts` — `POSITION_OF.batterCard.of` (null before T5) becomes
  `(cricketLive.inningsIndex + 1) * 1_000 + max(order over cricketLive.batters)`, null when `cricketLive` is absent
  (the break); `POSITION_OF.endOfOver.of` gains the first-over case: with no `lastClosedOver` and a `cricketLive`,
  `(cricketLive.inningsIndex + 1) * 1_000` — so an undo of an innings' FIRST over's closing ball proves `100x`'s card
  undone instead of reading as "no evidence" (round 10 premises). Both arms keep `sourceOf` = `"cricket"`, so
  `stageRead` nulls them whenever the cricket bundle fell back. Both producers stamp `source: "cricket"`, and the
  batter card stamps `retractBy: "batterCard"`. T5 removes the `batterCard` skip from T3's `position-producers.test.ts`,
  so the registration sweep checks 9 and the moment-source sweep 6.
- Modify (R40, round 12; r9-I1): the two cards' FACES. Both cards are drawn by T6b from `frame.faces.cricket` (T3's
  sticky last-good cricket snapshot), never from the current read. So a batter card or innings card kept on air across
  a cricket fallback stays drawn with the last good numbers. `StageFaces.cricket` already holds the whole snapshot, so
  the type does not change; what T5 owes is that every number either card shows is ON that snapshot:
  - the batter card's line: `cricketLive.batters[order = batterOrder]` (present while the batter card can stage);
  - **the innings card's TARGET (a finding of round 12):** at the innings break `cricketLive` is null
    (`cricketInningsBreak`
    is set iff `live === null`), so `OverlayCricketLive.target` is absent exactly when the card airs, and
    `cricketInningsBreak` carries only `seq` and `inningsIndex`. No wire field names the TARGET there. T5 adds
    `target: number | null` to `cricketInningsBreak`, read from a value the ENGINE states for the next innings (read
    the engine's scorecard types at dispatch; "Every value is the engine's — no arithmetic here"). If the engine
    states none, T5 hands back instead of computing total + 1.
- Modify (r4-m3): `lib/overlay-moments.ts:47-63` — `OverlayMoment.graphic` (`:53`) gains `"batterCard" | "inningsCard"`
  and the moment gains `batterOrder?: number` (the payload for `graphic: "batterCard"`); the W1 base
  (`lib/overlay-model.ts:239-249`) requires `headline` and `tone`, so both producers take `msg` and set them
- Modify: 4 × `dictionaries/*/public.json` + `npm run i18n:gen-keys` — the producers' headlines
  `overlay.cricket.atTheCrease` "AT THE CREASE" and `overlay.cricket.inningsBreak` "INNINGS BREAK" are created HERE (T6b
  draws them and reuses the keys)
- Create: `lib/overlay-cricket-cards.ts`; tests `lib/__tests__/overlay-cricket-live-fields.test.ts`,
  `lib/__tests__/overlay-cricket-cards.test.ts`, `server/overlay/__tests__/innings-break.test.ts`

**Interfaces — Produces:**
```ts
interface OverlayCricketBatter { /* + */ order: number;   // BattingLine.order: arrival position, NOT an identity (P3)
  fours: number | null; sixes: number | null; strikeRate: number | null }
interface OverlayCricketLive { /* + */ inningsIndex: number;  // index in scorecard.innings of the innings read (P3)
  partnership: { runs: number; balls: number } | null; crr: number | null;
  rrr: number | null; needRuns: number | null; ballsLeft: number | null; target: number | null }
// OverlayLiveData +
//   cricketInningsBreak?: { seq: number; inningsIndex: number; target: number | null } | null
//                                                                        // seq = ledger seq of the innings_break break
//                                                                        // (replayDerived); set iff live === null &&
//                                                                        // result === null && innings.at(-1)?.closed;
//                                                                        // target: the engine's own (round 12)
//   scheduledAtMs?: number                                               // raw start, for T6b's countdown
export function inningsCardMoment(a: { brk: OverlayLiveData["cricketInningsBreak"]; baselineSeq: number; msg: OverlayMsg }):
  OverlayMoment | null;   // graphic "inningsCard", seq = brk.seq, holdMs INNINGS_CARD_HOLD_MS (I6),
                          // headline msg("overlay.cricket.inningsBreak"), tone "led"
                          // (as the over card's, overlay-end-of-over.ts:80-81)
export const BATTER_CARD_BASELINE_NONE = { inningsIndex: -1, maxOrder: 0 } as const;   // r4-m4
export function batterCardMoment(a: { live: OverlayCricketLive | null;
  baseline: { inningsIndex: number; maxOrder: number }; msg: OverlayMsg }): OverlayMoment | null;
  // headline msg("overlay.cricket.atTheCrease"), tone "led", holdMs BATTER_CARD_HOLD_MS, batterOrder m (r4-m3).
  // Stateless after mount (P3). floor = live.inningsIndex === baseline.inningsIndex ? baseline.maxOrder : 0 (a new
  // innings starts from nothing); m = max(order) over live.batters; a card iff m > max(floor, 2) — the "2" keeps the
  // openers off it (I20). The new batter is the pair member whose order is m, carried as `batterOrder: m` on the
  // moment (T6b draws that batter's live line). Identity is synthetic and stable, as the over card's is
  // (`endOfOverSeq`, `lib/overlay-end-of-over.ts:53-55`): seq = (inningsIndex + 1) * 1_000 + m, kind "batterCard",
  // graphic "batterCard" — so the next ball or a re-sent state yields the same id and never re-queues it. The number
  // space is the over card's, so over 3 and batter 3 share a seq; the ids differ by kind (`${seq}:${kind}`, the over
  // card's kind is "endOfOver", `overlay-end-of-over.ts:78`), and a test pins both on air in one innings. Undo of a
  // wicket lowers m (round 9, P17 (c)): the undone arrival's card is no longer derived (dropped if queued, pulled if
  // on air); the PREVIOUS arrival's card is derived again whenever its order still beats max(floor, 2), under the id it
  // aired with, and T3's retract guard keeps that id seen, so it never replays. Only an innings' first wicket returns
  // null. No person id, no name, no wicket count used. R40 (rounds 10–11): the moment carries retractBy: "batterCard"
  // and source "cricket", so it is forgotten only when its position falls (Calls R40 rule 2); POSITION_OF.batterCard
  // answers the same number for the live pair. The innings card is LEDGER-keyed (its break's seq): never forgotten.
export function lowerBatterCardBaseline(b: { inningsIndex: number; maxOrder: number }, position: number | null):
  { inningsIndex: number; maxOrder: number };   // position below b's own (inningsIndex + 1) * 1_000 + maxOrder → that position's; else b
```
Every value is the engine's (`scorecard-types.d.ts:106-128` `CricketLive`, `:6-13` `BattingLine`) — no arithmetic here.

**Do NOT touch:** engine, designs, sequencer rules (the `draws` filter from T3 keeps these cards off the bug).

- [ ] **Step 1: Failing tests** — fold real ledgers with `deriveCricketScorecard` (builder from
  `lib/__tests__/overlay-cricket.test.ts`); expected = the scorecard's fields:
  - `projection carries partnership, crr, rrr, needRuns, ballsLeft, target as the engine states them` (first
    innings nulls; a chase all set); `fours/sixes/strikeRate and order from the batting line; fours/sixes null at band 2`;
    `inningsIndex is the live innings' index` (0, then 1 after the break); `every field survives nameCricketLive`
    (`recent.ts:691-696` — the naming step rebuilds the block, so the assertion reads its OUTPUT).
  - `innings break`: before first ball null; mid-innings null; innings 1 closed → `{seq, inningsIndex: 0}` with `seq`
    equal to the `innings_break` break's seq from `replayDerived`; decided → null; second fold equal; undo of the
    closing ball → null.
  - `inningsCardMoment` once per break after the baseline; mounted during the break → none.
  - `batterCardMoment` (P3; every expected order and name read off the folded scorecard's `batting` lines, never
    typed): the two openers at the innings start → none (empty case); new batter after wicket 1 → one moment naming the
    line with order 3; the same state re-sent, and the same pair over the next five balls → the SAME id each time (one
    card, not six); mounted at 5 wickets in innings 1 → none until the next arrival, and the 2nd innings' FIRST wicket
    cards (the baseline is per innings); two zero-ball batters at the crease (a wicket on the arriving batter's first
    ball) → the card names the one with the higher order; undo of the innings' FIRST wicket before the card airs →
    `null`, so the queued card is dropped (N7); undo of wicket 2 → the order-3 card again, under the SAME id it had
    (round 9: the stage must not re-air it — T3's retract guard, proven on the real path below); the end-of-over-3 card and batter 3's card in the same innings → two distinct ids,
    both queued; mounted pre-match (`BATTER_CARD_BASELINE_NONE`) → the openers give none and innings 1's first wicket
    cards; mounted at the innings break (`live === null`, so the same baseline) → none for innings 2's openers and the
    2nd innings' FIRST wicket cards (r4-m4); the moment carries `headline` and `tone` (the key's string from the
    dictionary) and `batterOrder` (r4-m3).
  - `loadOverlayLiveData` on a seeded cricket fixture (DB-gated, like `load-sponsor-plan.test.ts`) carries the fields
    and `scheduledAtMs`; a football fixture carries no cricket field; a division in setup carries no `scheduledAtMs` on
    either door.
  - **R40 — the wire after an undo** (round 9; DB-gated, the real path: `scoreEvent` writes, `core.void` through
    `scoreEvent`, `loadOverlayLiveData` reads — the void moves `last_seq`, so the fold cache key moves with it,
    `load.ts:147-148`; `next/cache`'s `unstable_cache` is stubbed as a map memoised on its key array, NOT the
    passthrough `overlay-stage-undo-reopens.test.tsx` uses, or the key is never exercised). A chase, mid-over, the last ball a boundary, then undone: every new field of
    `OverlayCricketLive`/`OverlayCricketBatter` (partnership, crr, rrr, needRuns, ballsLeft, target, fours, sixes,
    strikeRate, order, inningsIndex) equals the engine's fold of the ledger WITHOUT that ball, and at least one field
    differs from the fold WITH it (the witness; fields compared counted, > 0); then the ball re-recorded → equal to the
    fold with it again. Pair per field: the pre-undo read equals the fold with the ball. Same for a wicket (the batter
    line and partnership reset, then restored) — counted 2 events × fields.
  - **R40 — the producers under undo, on folded ledgers:** `inningsCardMoment` after the closing ball is undone → null
    (with `cricketInningsBreak` null, above), and after it is re-bowled → a moment at the NEW break seq;
    `batterCardMoment` after wicket k ≥ 2 is undone → the previous arrival's moment with its old id (above).
  - **R40 — the positions and the batter baseline (rounds 10–11; folded ledgers, expected values read off the folded
    scorecard, never typed; positive/negative pairs, every row named, counted 7; r8-m4):**
    - **BP1:** `stageRead`'s `batterCard` position equals `(inningsIndex + 1) * 1_000 + max(order)` of the live pair.
      **Amended 2026-12-01 (orchestrator decision after the T5 review I2, not an owner ruling):** before an innings'
      first ball and at a named break, the position is the NEXT innings' floor; it is null only with no evidence. This
      covers every undo back before the first ball (Void back to here, coalesced take-backs, innings 2 back to the
      break, the over-1 card before the match). Built in `8a1bdf143b`.
      Pair: null at the innings break.
    - **BP2 (r7-I3):** an undo of wicket k by the ACTIVITY Void, with only non-ball module events after it (out of
      order, `scoring.ts:598-600`), lowers the position below card m's seq. Pair: the void of the later non-ball event
      → unchanged.
    - **BP3:** the first-over case — undo of innings 1's over 1 closing ball → `endOfOver` = 1 000, below `1001`.
      Pair: over 1 still closed → 1 001.
    - **BP4:** a retired batter's return. The engine at `v10.0.4` folds one — a retired-not-out batter named `incoming`
      resumes (`src/sports/cricket/DOMAIN.md:115-117`) — so the row is unconditional. The common shape is: opener 2
      retires hurt, batter 3 comes in (card 3), opener 1 is out, and 2 resumes. The position stays at batter 3's, and no
      card holds again. Pair: a new batter at order 4 → one card.
    - **BP5 (r8-m8, pinned as it falls):** two retirements. Batter m (the pair's highest order) retires not out and is
      replaced by a LOWER-order retiree (`cricket.ts:1395-1422` allows it), so the position falls below card m with no
      undo, and card m is forgotten. When m resumes as the highest, card m re-airs once. This is skip-rare (it needs
      two retirements), so the row records the outcome, not a fix. Pair: the same ledger with one retirement → BP4's
      outcome.
    - **BP6 (r7-m1):** `lowerBatterCardBaseline` — mounted after wicket k (baseline `maxOrder` m), wicket k undone →
      the baseline drops to m − 1, so the re-recorded wicket's card airs once. Pair: no undo → no card, because it
      arrived before the mount.
    - **BP7 (round 11):** the cricket bundle fell back (the scorecard throws once, `recent.ts:658-661`) → the read
      names `cricket`, and both the `batterCard` and `endOfOver` positions are null. A batter card already aired is not
      forgotten. Pair: the bundle back → the positions return, unchanged.
    - **BP8 (round 12, r9-I1):** the same fallback with the batter card ON AIR → `nextFaces` keeps the previous
      `cricket` snapshot, whose `cricketLive.batters` holds the line whose order is the moment's `batterOrder` (the
      engine's numbers, from the fold of the ledger). At the innings break, `cricketInningsBreak.target` equals the
      engine's stated target. Pair: a known read → `faces.cricket` is that read.

    The real-path card rows (P17 (c) on the stage; the innings card pulled with its title banner `cutShort`) run in T6b
    Step 5, once cricket draws these cards: on the bug they sit outside `design.draws` and are never staged
    (Sequencing 8), so no real path reaches them before the switch.
- [ ] **Step 2: FAIL. Step 3: Implement. Step 4: Run** Step 1 files + `overlay-cricket*.test.ts`,
  `server/overlay/__tests__/*recent*`, `load*.test.ts`, `public-not-found-uncached.test.ts`, `page-relay.test.ts` —
  PASS with counts.
- [ ] **Step 5: Mutate** one at a time: the `result === null` clause; the batter card's order comparison (`m >
  max(floor, 2)` → `m >= max(floor, 2)` — the openers case dies; and the per-innings floor → always `baseline.maxOrder`
  — the 2nd-innings case dies); drop `order` from `nameLiveBlock` (the survives-naming case dies); R40: the fold cache
  key without `last_seq` (`load.ts:147-148` — the wire-after-undo rows serve the pre-undo fold and die); the
  `batterCard` position without its innings term (`max(order)` alone, below every card's seq, so every absent batter
  card reads as undone — the producers' P17 (c) row on the stage, T6b Step 5, dies); the first-over fallback removed
  (BP3 dies); `lowerBatterCardBaseline` → the baseline unchanged (BP6 dies); the batter or innings producer without
  `source: "cricket"` (the moment-source sweep dies; BP7's "not forgotten" half survives, because the position is null
  either way, so it is not claimed); `POSITION_OF.batterCard.sourceOf` → `"window"` (BP7 and the registration sweep's
  R1 die); killers.
- [ ] **Step 6:** `npm run openapi:gen` clean; E2E singly `stream-overlay.spec.ts`; smoke `streamOverlay`. Commit.

**Acceptance:** every new field equals the engine's own value in a test that folds a real ledger and reads the NAMED
output; innings card and sponsor share the break's ledger seq; the batter card is derived from batting order with a
stable id, and no person id reaches the wire; after an undo every wire field equals the engine's fold without the
ball (R40); the `batterCard` position, the first-over position, the retired returns and the lowered batter baseline
pinned by BP1–BP8 and killed by their mutants (the innings card's TARGET on the wire, from the engine); T3's
registration sweep at 9 and the moment-source sweep at 6 (round
11). RULES rows "Derive expected values from the engine's own declarations",
"Empty-set case must be checked explicitly".

### Task 5b: Group 2 data on the wire (R18) — wire only

**Agent:** `implementer` / review `reviewer` — Opus on both: a wire contract (`OverlayLiveData.serve`, the OpenAPI
summary) the group 2 design plan builds on, and the brief's rule is Opus for contracts (m5-10).

**Position:** after T5, before Batch 3 (Sequencing 10). Its wire work depends on nothing in T1–T4; its "wire only"
pin (`legacy-bug-design.test.tsx`) needs T1's design and frame, which task order gives it (r4-m2). Nothing after it
depends on it, and it shares T5's server files. **No group 2 visuals in this plan** (R19's option A designs are a later
plan): the legacy bug's look must not change, and a test pins that.

**Premises, pinned against engine `v10.0.4` (the app's pin) — two of R18's were false:**
- **Tennis (F13): already on the wire.** The nested kernel's `summary()` puts `game` (`gameScoreLine`: "30–15",
  deuce "40–40", advantage "Ad–40"/"40–Ad", "TB 3–2", "MTB 5–3"; engine `src/sports/nested/kernel.ts:1605-1620`),
  `gameKind` and `serving` (a side, `null` unless live) into `detail` (`:2510-2512`), and the overlay passes
  `row.summary` through whole (`server/overlay/project.ts:225`; `summary.detail` is typed `unknown`,
  `components/public-site/live-score-data.ts:18-24`). The shared readers already exist: `scoreLevels`
  (`lib/score/levels.ts:70-106`, `detail.game`/`gameKind` at `:83`) and `servingSide` (`lib/public-site.ts:438-444`,
  which the bug already draws as `ovl-serve-dot`, `overlay-bug.tsx:108`). So tennis gets a pin and named readers, NOT a
  second field (one authority per fact).
- **Set-based (badminton, table tennis, volleyball): not on the wire.** Their `summary()` detail has sets, points and
  counters but no server (engine `src/sports/setbased/kernel.ts:2671-2711`). Who serves comes from the pure reader
  `setBasedServeContext(source, state, events)` (`:1441-1515`), which needs the LEDGER, so the overlay must compute it
  server-side off the fold: the module's own folded state (`FoldedFixture.state`, `server/engine-db/fold.ts:54-65`,
  set at `:193`) and the void-resolved envelopes (`.active`). It is already consumed by the pad
  (`components/v2/scorepad/v3/skins/badminton.tsx:406-413`, `tabletennis.tsx:345-352`), imported from
  `@seazn/engine/sports/setbased`; the pad builds a partial state (`serveInput`, `tabletennis.tsx:317-337`) only because
  it holds a view — the server has the whole state and builds no shim. The module itself is the reader's `source` (`serveRotation: preset.serve`,
  `kernel.ts:2548`; `SetBasedServeSource` `:1022-1026`).
- **Badminton doubles (F14): the serving PLAYER is never known.** Badminton declares no `serverFromPairOrder` (BWF Law
  11 picks the doubles server by service court, which the kernel does not fold; `src/sports/setbased/badminton.ts:90-96`),
  so `serverPersonId` is `null` for every badminton fixture, as it is for indoor volleyball (`kernel.ts:1045-1048`).
  Ship the side only. A person is named only where the engine names one: table tennis doubles and beach volleyball
  with a declared pair order (`tabletennis.ts:96-102`, `volleyball.ts:55-57,72-80`, beach only: indoor declares no pair order; a libero is never named).

**Files:**
- Create: `server/overlay/serve.ts` (`serveIdsOf(module, folded)`: the reader's side and person id, no names;
  `nameServe(ids, personOf)`), `lib/overlay-serve.ts` (`serveOf`, client-safe); tests
  `server/overlay/__tests__/serve.test.ts`, `lib/__tests__/overlay-serve.test.ts`,
  `server/overlay/__tests__/tennis-levels-wire.test.ts`
- Modify: `server/overlay/load.ts:72-95` (`CachedOverlay.serve`, `UNFOLDED`), `:125-149` (`cachedFold` computes it beside
  `cricket`, inside the cache: it replays the ledger, the expensive half), `:242-251` (`overlayPersonOf` adds the
  server's person id to its ONE name read, or the name never resolves), `:316-338` (pass it in);
  `server/overlay/project.ts:208-237` (`serve` passed IN, as `cricketLive` is, set iff non-null);
  `components/public-site/live-score-data.ts:69-127` (`serve`); `server/api-v1/openapi.ts:372` (summary)
- Cache key: no second bump. T3 moved it to `-v6` in this same PR, and `-v6` is never deployed before T5b lands, so
  T5b's shape change rides that bump, as T5's does. If T5b ever ships on its own, it bumps to the next key after every
  sibling plan's, as T5's would (`load.ts:116-118`'s rule; r9-m8).

**Interfaces — Produces:**
```ts
// OverlayLiveData +
//   serve?: { side: "home" | "away"; name?: string } | null
//     set-based sports only: setBasedServeContext's `side`; `name` = the consent-resolved name of `serverPersonId`,
//     absent when the engine names nobody (F14) or the line-up withholds it. Absent for every other sport.
export function serveIdsOf(module: AnySportModule, folded: FoldedFixture):
  { side: "home" | "away"; personId: string | null } | null;
  // null unless the module declares `serveRotation` (the reader's own source shape) AND the reader names a side
  // (its invariant: serveOrderKnown === (side !== null)); "match-over" and an undeclared first server answer null.
export function serveOf(data: OverlayLiveData): { side: "home" | "away"; name?: string } | null;
  // lib/overlay-serve.ts — the ONE reader of "who serves" a group 2 design uses: `data.serve`, else
  // `servingSide(data.summary)` (tennis) as `{ side }`, else null. Tennis points stay `scoreLevels(data.summary)`.
```

**Do NOT touch:** the engine, `lib/overlay-model.ts` and the legacy bug (they read `summary.detail.serving`, which this
task leaves alone, so their look is unchanged), `scoreLevels`, `servingSide`, every design.

- [ ] **Step 1: Write the failing tests** (ledgers folded through the real engine; builders from
  `components/v2/scorepad/v3/skins/__tests__/{badminton,tabletennis,volleyball,tennis}.test.ts`; every expected value
  from the engine — the reader called directly, or the module's own `summary()` — never typed):
  - `serve.test.ts` › `for every module that declares serveRotation, the wire's side and person equal
    setBasedServeContext on the same folded ledger` — modules from the registry via `forEachSport`, counted > 0. Equality
    with the reader alone would pass if every row were `null` (a plumbing fault such as a ledger mismatch answers null
    on both sides), so each row with a declared server ALSO asserts the side the module's own declaration predicts
    (r4-m1). Per module, in this order:
    - **the empty case first:** a ledger with no declared first server → `null` (the reader's `"undeclared"`);
    - a declared first server before any rally → that side, non-null;
    - **the differential row, from the module's `serveRotation.within`:** under `"rally-winner"` (badminton
      `badminton.ts:96`, volleyball `volleyball.ts:73`) one rally the RECEIVER wins flips the side; under
      `"fixed-turns"` (table tennis, `tabletennis.ts:97-98`, `turnLength: 2`) a single rally never changes the server
      whoever wins it, and the side flips after `turnLength` rallies — the count read off the declaration, never typed;
    - **a void:** that flipping rally voided (`core.void`) → the side flips back, equal to the pre-rally answer;
    - across a set boundary (per `setStart`: badminton `"set-winner"`, table tennis and volleyball `"alternate"`);
    - a finished match → `null` (the reader's `"match-over"`).
  - same › `every module without serveRotation yields no serve` (counted > 0; includes tennis, football, cricket).
  - same › `badminton doubles with a declared pair order names no person` (F14; the engine's own `serverPersonId:
    null`); `table tennis doubles with a declared pairOrder carries the consent-resolved name of the person the engine
    names`; `beach volleyball with a declared pairOrder carries the consent-resolved name of the person the engine
    names, and indoor volleyball names nobody` (`volleyball.ts:55-57`; r4-m1); `a name the line-up withholds → the side
    alone`.
  - `overlay-serve.test.ts` › `serveOf`: from `serve`; from tennis's `summary.detail.serving`; neither → null; and,
    for each group 2 sport's folded live ledger, exactly ONE of `summary.detail.serving` and `serve` is set (counted 4)
    — so the two sources never compete.
  - `tennis-levels-wire.test.ts` (DB-gated; a CHARACTERISATION pin of F13, may pass today) › `loadOverlayLiveData` on a
    seeded tennis fixture carries `summary.detail.game`, `gameKind` and `serving` equal to the engine's `summary()` of
    the same ledger, and `scoreLevels(payload.summary)` reads them, at five states chosen to reach each branch: a
    standard game, deuce, advantage, a set tie-break, a match tie-break (states counted 5).
  - `load.test.ts` (DB-gated) › a seeded badminton fixture carries `serve` equal to the reader; a football fixture
    carries none; both doors (public and relay) agree.
  - `legacy-bug-design.test.tsx` › `a badminton frame with serve set and no summary.detail.serving draws no serve dot
    and no serving line` (pins "wire only").
- [ ] **Step 2: Run; expect FAIL** (the F13 pin may pass; label it).
- [ ] **Step 3: Implement** (read `apps/web/src/server/MODULARIZATION.md` first).
- [ ] **Step 4: Run** Step 1 files + `server/overlay/__tests__/*`, `lib/score/__tests__/levels.test.ts`,
  `public-not-found-uncached.test.ts`, `page-relay.test.ts` — PASS with counts.
- [ ] **Step 5: Mutate** one at a time: `serveIdsOf` answers for every module (the `serveRotation` check dropped — the
  "without serveRotation" sweep dies); `side` flipped home↔away (the reader-equality sweep dies on the differential
  row); the server's id dropped from `overlayPersonOf`'s set (the table tennis name case dies); killers.
- [ ] **Step 6:** `npm run openapi:gen` clean; smoke `streamOverlay`. No e2e: nothing on screen changes. Write into the
  E2E ledger: "`serve` and the tennis readers: consumer owed to the group 2 design plan (R19)" — the producer is proven
  through the real endpoint here; the seam is proven end to end only when a design draws it (AGENTS.md class 1).
  Commit.

**Acceptance:** for every set-based module the wire's serve equals the engine's reader on a real folded ledger, counted;
tennis's points and server read off the overlay payload by the shared readers, five states counted; badminton names no
person (F14) and the legacy bug draws nothing new; `serve` documented on `OverlayLiveData` and in the OpenAPI summary;
the consumer owed by name in the ledger. RULES rows "Derive expected values from the engine's own declarations",
"Empty-set case must be checked explicitly", "Mutate per SURFACE / per UNION MEMBER".

---

## Batch 3 — cricket design

Shared for T6a/T6b. Visual source: `~/seazn-artifacts/2026-11-29_cricket-overlay-mockups_ovc29a11/v4.html` option A
(`#a`) and Sponsors by tier (`#s`); the moment animations from the spike (capture repo, branch `spike/phone-overlay`,
`overlay-spike.html`, R2; M19). Mock px ×1.5 (v4 already applies `scale:.8`; measure rendered boxes in a browser at
1280×720). Colours: lime `#9ae600` (strip rule, striker pointer, FOUR chip), SIX `#fb923c`, W `#ef4444`, extras outlined
`#b7aede`, strip `linear-gradient(rgba(34,20,82,.97), rgba(21,11,54,.98))`, plate `linear-gradient(#2c1a68, #1d1145)`;
Barlow Condensed (`lib/fonts.ts:5-7`). R14: the core's watermark (T1 Step 9b) replaces SEAZN LIVE; cricket draws no
"SEAZN LIVE", no badge and no match timer, so `frame.matchElapsed` is unused by cricket (R25; M18). **Names (R22 + the
long-name rule of mock v5 §5, `…/ovc29a11/v5.html`):** every player name is initial + surname through
`designs/cricket/names.ts` `initialSurname` (T6a); team names on cards, banners and the match tag are the full name
(the strip's team chip stays the short code); every name in a fixed box FITs — type shrinks to a floor of 75 % of its
normal size, then one line with an ellipsis; only a break-card title may wrap to two lines; nothing pushes the layout.
How FIT shrinks is the builder's (CSS, or a render-time measure) but never a timer, fetch or log. Stress data, from v5
§5: team "ROYAL WINCHESTER UNIVERSITY ATHLETIC CLUB II" (43 characters) v "ST. BARTHOLOMEW'S OLD BOYS", players
"Alexandra Kowalczyk-Fitzgerald" and "Muhammad Abdurrahman Siddiqui", sponsor "KESTREL TYRES & AUTO SERVICES LTD" (33).
Load `frontend-design`. Strings in `public.json` × 4 (reuse `overlay.moment.four/six` `:798-799`,
`overlay.cricket.target` `:835`; the cricket over card uses the NEW `overlay.cricket.endOfOver`, M3), then
`npm run i18n:gen-keys`; `lib/__tests__/overlay-dict-coverage.test.ts` stays green. CSS: a per-design file if this Next
version allows it from the design module, else a delimited `/* cricket design */` section in `app/globals.css`.

### Task 6a: Cricket strip, moments, title lockup

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`

**Hookless top component (Global Constraints; T1 review m1):** the cricket design's top `Component` holds no hook;
any state lives in a child it renders, tested on its own, and the guard `every design's top Component is hookless`
(T2) counts this design once it is in the table.

**Files:** Create `components/overlay/designs/cricket/{cricket-design.tsx, strip.tsx, moments.tsx, names.ts}`, CSS,
tests `designs/cricket/__tests__/{cricket-strip.test.tsx,names.test.ts}`; Modify 4 × `public.json`. `CRICKET_DESIGN` is
exported but NOT yet in `DESIGN_BY_SPORT` (Sequencing 8).

**Interfaces:** Consumes `OverlayFrame` (T1/T3), `OverlayCricketLive` (T5), `TitleLockup` (T4). Produces
`CRICKET_DESIGN: SportDesign` (`draws` all six kinds — `moment`, `toss`, `batter-card`, `over-card`, `innings-card`,
`sponsor` (N6, r3-m1); `breakOrder ["over-card","innings-card","sponsor"]`, `overCard {OVER_CARD_HOLD_MS, 1}`,
boxes per T6b's placements) and `initialSurname(name: string): string` (R22: first token's initial + "." + the rest;
one token unchanged). New keys: `overlay.cricket.needFrom` "NEED {runs} FROM {balls}", `overlay.cricket.rrr`
"RRR", `overlay.cricket.crr` "CRR", `overlay.moment.wicket` "WICKET".

**Do NOT touch:** core, sequencer, planner, legacy-bug, `designs/index.ts`.

**R51 (the side label: the name when it is ≤ 8 characters, else the code) is NOT this task's** (round 11; r8 gap hunt).
It is the groups plan's G2b (its C17: R49 and R51 as one task, on all three surfaces, through one shared function,
`OverlaySide.short`). The cricket strip reads the side's label from the frame (`OverlayFrame`'s sides) and cuts no name
itself, so it follows R51 when G2b lands, whichever merges first. T6a's strip test pins that the box renders
`OverlaySide.short` verbatim (a 3-letter code and an 8-character name, both from a fixture frame), so G2b's change
reaches cricket with no edit here.

- [ ] **Step 1: Failing tests** (fixed frames; values from an engine-shaped fixture): `striker first with the pointer,
  runs (balls)`; `plate: team, score, overs pill, NEED n FROM b · RRR x chasing, CRR x batting first`; `one chip per
  glyph incl. extras, colour per kind` (every `BallGlyph` kind, counted); Review Focus 4 `11 chips`, `0 chips`;
  `FOUR/SIX/WICKET banner only for onAir.kind "moment" of that kind`; `no SEAZN LIVE, no timer; the core watermark is the only Seazn mark (counted 1)`; `title
  lockup iff frame.titleSponsor`; `reduced motion: same DOM, frozen class` (both flag values); `the striker, non-striker
  and bowler read initial + surname` (R22).
  - `names.test.ts` (expected values from the ruling's own example and mock v5's frames, never from the function):
    "Ravi Okafor" → "R. Okafor"; "Alexandra Kowalczyk-Fitzgerald" → "A. Kowalczyk-Fitzgerald"; "Muhammad Abdurrahman
    Siddiqui" → "M. Abdurrahman Siddiqui"; a one-word name → unchanged; extra spaces collapse; an empty or blank name →
    no name drawn (the batter keeps their figures, as `liveFromScorecard` drops an unnamed person's name only).
- [ ] **Step 2: FAIL. Step 3: Implement** (transforms + opacity only; side panels stretch to the plate, chips flush to
  plate edges per v4).
- [ ] **Step 4: PASS** with counts. **Step 5: Mutate** the chip colour map (six → lime); `initialSurname` → identity
  (the "R. Okafor" case dies); killers.
- [ ] **Step 5b: The language sweep (R62; Global Constraints).** Extend T1's base sweep to the cricket strip, the
  moments and the title lockup: every state × locale (es, fr, nl), names, numbers and codes excepted, count printed,
  0 = fail. Mutant: one cricket abbreviation written as an English literal in the design (e.g. the strip's over
  label) → the sweep dies in all three locales.
- [ ] **Step 6: Visual** via the gallery's cell renderer or a preview route (cricket is not yet live on the page):
  1920×1080, 1280×720, 640×360 for steady / FOUR / SIX / WICKET / 11-chip / 0-chip / long names (the stress data
  above: both player names whole as initial + surname, the team chip a code); images exist and differ per state,
  side by side with mock v4 on the local sign-off page (`:8765`, never committed); hit-test with `elementFromPoint`.
  Commit.

**Acceptance:** the language sweep green over the strip, moments and lockup in es/fr/nl with its count > 0 and its
mutant killed (R62); every glyph kind drawn and counted; nothing past the canvas at 640×360; RULES rows "Verify
visually, always", "Zoom in/out", "Read every string a customer reads".

### Task 6b: Cricket cards, scenes, sponsor looks, and the switch

> **Carried from T5 (review m7, 2026-12-01):** the core wiring is inert until this task. Kill mutants MC5 and MC6, and
> the `inningsBreaksAtMount` pass-through in `overlay-core.tsx`, through the real page (class 1).
> **Carried from T6a (2026-12-01, orchestrator decisions, not owner rulings):**
> - **Out panel = the mock's two lines.** Line 1: the batter as `initialSurname` (R22; T6a drew the full name) plus
>   runs (balls). Line 2: the dismissal in words plus the bowler where the law names one ("BOWLED · J. COLE",
>   "CAUGHT M. ROSS · B. J. COLE", "RUN OUT"). T6a showed "RAVI OKAFOR 10 (5) · B". Carry the dismissal kind and the
>   bowler on the wire from the engine's own fields (no client re-derivation); words in `public.json` × 4.
> - **D9 text floor vs the approved mock:** the floor stays 30 px (at 1920) for names, scores and headlines. The
>   owner-approved v4 mock's secondary marks (chip 26.4, balls 26.4, extras 21.6, lockup label 21.6, overs suffix 23)
>   are listed as named exemptions in the gallery check, each pinned to its mock size, not a blanket lower floor.
> - **Bowler panel between overs:** show the last bowler's figures until the next ball (no blank panel).
> **T5b review m1:** add the reviewer's probe as a row: a break read followed by an undo of the closing ball must NOT
> re-air the closed innings' last batter card (kills mutant Me, the break-floor off-by-one; `T5b-review.md`).
> **T5 I1:** the innings-break target is null when the engine cannot yet state it (a DLS or revised target); the card
> must render cleanly with no target line.

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`

**Hookless top component (Global Constraints; T1 review m1):** the cricket design's top `Component` holds no hook;
any state lives in a child it renders, tested on its own, and the guard `every design's top Component is hookless`
(T2) counts this design once it is in the table.

**Files:** Create `designs/cricket/{over-card.tsx, match-tag.tsx, batter-card.tsx, innings-card.tsx, scenes.tsx,
sponsor-looks.tsx}`, test `designs/cricket/__tests__/cricket-cards.test.tsx`; Modify `cricket-design.tsx`, CSS, 4 ×
`public.json` (`overlay.cricket.partnership` "P'SHIP", `.fours` "FOURS", `.sixes` "SIXES", `.strikeRate` "STRIKE
RATE", `.endOfOver` "END OF OVER", plus the scene strings of the match-screens mock; `.atTheCrease` and `.inningsBreak`
already exist from T5, r4-m3, and are reused); LAST step: `designs/index.ts` + `design-lookup.test.ts` (cricket →
`CRICKET_DESIGN`).

**Pinned placements (canvas px):** over card, gold banner: left 48 / bottom 192 / width 1008; silver lower third 648 × 101
same corner; partner chip 516 × 77 same corner; title banner full width, bottom 185, height 180; match tag top-left
48/36; core watermark top-right 48/36 (keep clear); title lockup right 48, bottom 144.

**Do NOT touch:** core, sequencer, planner, live module, legacy-bug (TEMPORARY, R65: group 3's deletion task removes
it, never this task), `T6a`'s strip except to compose it.

- [ ] **Step 1: Failing tests:** `over card: OVER n · runs, chips, bowler figures after the over, score, chase line,
  partnership`; `match tag iff frame.matchTag.visible`; `batter card on onAir.kind "batter-card": the line whose order is
  the moment's batterOrder (P3), fours, sixes, strike rate, partnership`; `innings card with TARGET`; `each sponsor style
  in its box; nothing for a card missing from the plan` (the guard on Calls R40 rule 3's invariant that a kept sponsor
  is in `faces.plan`);
  - **R40 faces (round 12, r9-I1):** `the batter card and the innings card draw from frame.faces.cricket, never
    frame.live`: a frame whose `live` has the cricket fields emptied (`fellBack: ["cricket"]`) and whose `faces.cricket`
    is the last known snapshot → the batter card shows that snapshot's line for `batterOrder`, and the innings card
    its `cricketInningsBreak.target`, both from the engine's fold, never typed. Pair: `faces.cricket` null (a mount
    on a fallback) and the card on air → the card draws nothing rather than a blank box (by Calls R40 rule 7 such a
    card cannot stage, so this is the guard's own row). Mutant: the cards read `frame.live` → the first half dies. `over
    card and sponsor never both in the DOM for any frame`
  (every OnAirItem kind × phase, counted).
  - R22: `the batter card and the over card's bowler and partnership names read initial + surname` (through
    `initialSurname`, expected from the ruling's form); `the over card's batting team, the innings card and the match
    tag carry the FULL team name`.
  - R23: `the title and gold banners are sized by their content with max-width = the pinned placement's width; the
    lower third and the chip keep fixed boxes` (render/CSS-reader test; vitest has no layout, so the FIT floor and the
    ellipsis are proven in Step 6).
  - R20 / I-1: `cricket × {starting, reconnecting, final} × {phone, browser, compositor}` (frames from `buildFrame`
    rendered through the core with each host, so the backdrop is the core's, counted 9): on every row the scene's card
    is drawn and
    nothing covers the frame beyond the card's own box (`data-cover="card"`), and no row has a
    `data-testid="cricket-scene-panel"`. Option A's full-frame panel is dropped (Step 2a, R53). On the 3 compositor
    rows (dormant path) the cover over the lost camera is the core's solid plate (`data-backdrop="solid"`, T2 Step 8),
    asserted from the frame rather than drawn by cricket.
  - I-2: `the Reconnecting card draws the line key frame.reconnectingFeed names` (camera →
    `overlay.scene.reconnecting.line`, score → `overlay.scene.reconnecting.scoreLine`, strings read from the
    dictionary; T2 Step 8b ships both keys, R28), one row per host, counted 3, on cricket's own Reconnecting A card.
- [ ] **Step 2: Scenes — per the approved match-screens mock** (`~/seazn-artifacts/2026-11-29_cricket-match-screens_cms29c01/`,
  `v2.html`). Owner picks 2026-11-29 ("apply rec"): **Starting soon A** (full screen), **Toss B** (card from the strip),
  **Result A**, **Stream ended A**, **Reconnecting A** (R16). Stream ended has NO farewell copy (owner: "remove") and
  three cases: decided (result), undecided (STREAM ENDED + score as it stands + "Match not finished", compositor only),
  abandoned/no result. The undecided case is reachable only on the compositor, because elsewhere the phase follows
  fixture status (§10's "every screen on every host" otherwise holds). It is KEPT under R53 and labelled compositor
  (dormant path): the legacy bug draws an undecided Final there today, so the switch to `CRICKET_DESIGN` must not lose
  it. It is one card and one key, not new compositor work. Starting soon: no start time → "STARTING SOON"
  without countdown; countdown never negative, at 0 → "STARTING SHORTLY" until the match starts; cancelled if the
  fixture carries that status (postponed is not a status, `lib/fixture-status.ts:9-18`; m1). Countdown reads
  `live.scheduledAtMs` (T5). New keys: `overlay.scene.matchNotFinished` "Match not finished",
  `overlay.scene.startingShortly` "STARTING SHORTLY", `overlay.scene.scheduled` "Scheduled {time}"; cricket no-result
  reuses `matchCentre.result.no_result`. Drawings from `frame.scene` (decisions from `sceneFor`, unchanged).
- [ ] ~~**Step 2a: The scene panel follows the frame's backdrop (R20, I-1).**~~ **DROPPED (R53): compositor-only, and
  it protects no existing code.** Option A's panel is a full-frame layer at 90–94 % opacity (`.cms .panel{position:
  absolute;inset:0;…rgba(14,7,38,.9)….94}`, mock `v2.html:293`; `.calm` `:296`) that the mock itself says "hides the
  picture" (`:517`, `:571`). It was to be drawn only on a solid backdrop, which is only the compositor, and no stream
  starts composed. The compositor keeps its existing cover over the lost camera: the core's solid plate (T2 Step 8).
  What stays from this step is the R20 rule for every host: `scenes.tsx` draws the scene's
  card alone on its own plate, and any dimming stays inside the card's box. This task touches no core code and reads
  no host.
- [ ] **Step 3: FAIL → implement → PASS** with counts. **Step 4: Mutate** the countdown clamp (allow negative); the
  banner's `max-width` removed (the R23 case dies); a full-frame layer added to the scene (`inset: 0` on the scene's
  plate; every row of the I-1 case dies, the phone rows first); killers.
- [ ] **Step 4b: The language sweep (R62; Global Constraints).** Extend the sweep to the cricket design × every scene
  (match cards, over, batter and innings cards, Reconnecting, the result sentences, the sponsor looks) × es/fr/nl,
  names, numbers and codes excepted, count printed, 0 = fail. Mutant: one result sentence or card label written as an
  English literal → the sweep dies.
- [ ] **Step 5: The switch (last)**: map cricket to `CRICKET_DESIGN` in `DESIGN_BY_SPORT`; `design-lookup.test.ts`
  cricket row; T1's `design-contract.test.tsx` now covers cricket (every style and kind drawn); T2 Step 8's backdrop
  sweep re-run. Its count does NOT grow — it is sports × 3 × 3, and cricket was already counted while on the bug — so
  the sweep instead asserts that cricket's rows now render `CRICKET_DESIGN` (its root testid), not the bug (r4-m5).
  This is one of the switches off the TEMPORARY legacy bug (R65). The bug stays for the sports not yet switched, and
  group 3's deletion task removes it.
  **R40 on the cricket design (round 9), right after the switch:** `overlay-stage-undo-moments.test.tsx` (T3's
  real-path file) gains a cricket-design block — real `scoreEvent` writes and `core.void` undoes, the real route, the
  core, `CRICKET_DESIGN`'s DOM read at each step; expected numbers from the engine's fold of the ledger, never typed.
  Every row runs on `host=phone` FIRST (R53) AND the browser host, as T3's rows do (root, 2026-11-30). Rows, each with
  its no-undo
  pair, counted exactly per path (19 = 3 cards × 4 + 2 out-of-order + match tag × 2 + strip × 2 + the fallback row
  below):
  - over card, batter card, innings card × {queued → never in the DOM; on air → leaves the DOM within one fold;
    finished → never back (P17 (b) for the over card, P17 (c) for the batter card: undo wicket 2 → the order-3 card
    never returns; the innings card: undo of the innings' FIRST ball of innings 2 does not bring it back); undo then
    redo → in the DOM exactly once more, carrying the REDONE ball's numbers (the over card's runs and chips, the
    batter's line)};
  - **out of order (r7-I3), the two position cards:** the batter card — a wicket (its card finished), then only
    non-ball module events, then the ACTIVITY Void of the wicket (`scoring.ts:598-600` allows it) → the card does not
    return, and the re-recorded wicket's card is in the DOM exactly once more, naming the folded line; the over card —
    review-7's sequence (closing ball, a wide, the void of the closing ball, a legal ball) → over 3's card exactly once
    more, carrying the re-closed over's chips. Pair: the void of the later event instead → neither card returns;
  - the match tag: leaves with a pulled over card in the same step; returns once with the redone card;
  - the strip (partnership, crr, rrr, needRuns, target, the batters' fours, sixes and strike rate): after the undo,
    equal to the fold without the ball; after the redo, to the fold with it.
  The innings card's title banner pulled by the undo goes `cutShort` (its end line). Mutate, once more on the real
  cricket design, each of T3's three guard surfaces:
  - `isProvenUndone` → `true`: the P17 (b) and (c) rows die;
  - → `false`: the out-of-order rows' redos die;
  - T3's forget-ledger: the innings card's "never back" row dies (round 11: the innings card is ledger-keyed, so
    `isProvenUndone` never sees it).

  One more row on both paths, **a card stays drawn across a cricket fallback (round 12, r9-I1):** the batter card on
  air, then one read whose scorecard throws (L6's stub) → the card stays in the DOM with the same line, until its
  natural `out`. Pair: the wicket undone on a known read → it leaves within one fold. The count becomes 19 per path.
  Mutant: the batter card drawn from `frame.live` → that row dies.

  The guard is T3's; this run proves the design does not mask it in any direction.
- [ ] **Step 6: Visual** on the real page: over card, gold/silver/partner, title banner at innings break, batter card,
  each scene case on both backdrops (see-through on `host=phone` first, then a browser host; solid on the compositor,
  dormant path), at the three canvas sizes; images differ per state. **The camera shows (I-1):** T2 Step 8's
  flat-colour check repeated for cricket's three scenes on `host=phone` and on a browser host — the page painted a
  flat colour behind the canvas, and pixels sampled at the canvas corners and at points outside the card's box read
  that colour; on the compositor (dormant path) the same points do not, because of the core's solid plate. Long-name
  frames with the Batch
  3 stress data, measured in the browser: the gold banner grows with
  "KESTREL TYRES & AUTO SERVICES LTD" up to its 1008 px box and no further; once at the box, the name's computed
  font-size is ≥ 75 % of its normal size, and only then ellipsised (`scrollWidth > clientWidth` on the name with
  `text-overflow: ellipsis`); the batter card reads "A. Kowalczyk-Fitzgerald"; the over card and match tag carry the
  43-character team name FIT on one line; nothing overflows its box. Commit.

**Acceptance:** cricket goes live only with every item drawn (contract sweep green for both designs) and every word
in the org's language (the language sweep green in es/fr/nl, count > 0, mutant killed; R62); scene cases match
the mock, without Option A's full-frame panel (dropped, R53); the camera visible behind every cricket scene on phone
and browser hosts (R20, I-1), the compositor's cover being the core's solid plate; R22 names and R23's banner proven in
the browser with the long-name stress data; R40's 19 cricket
rows per path green on the real page on both paths, `host=phone` first; RULES rows "Verify visually, always", "Read
every string a customer reads", "Pin the VALUE a control opens at" (countdown).

---

## Batch 4 — retirement and surfaces

### Task 7: The Overlay preview card; retire the template choice and Score timing's controls (R26, R27 UI)

**Agent:** `implementer` / review `reviewer` — Opus on both (I5-7): T7 drops three columns, removes `themeId` and
`overlayTemplate` from strict v1 schemas, regenerates OpenAPI and changes the session create; the brief's rule is Opus
for contracts and data drops. UI half: load `frontend-design`. Starts only after Stage A merged — met: `cb03490fcc`
(Sequencing 5).

- [ ] **Step 0: Hand back to message the seazn-hosted session** (recommendation; non-blocking, R53 — the phone's own
  `overlayUrl` is the one that matters, and it is this repo's): `overlayUrl` loses `template=`
  (`job-facts.ts:78-80`); `themeId` stays `null` in relay-job.v1 and `StreamSessionCurrent.overlay.themeId`
  (`streaming.ts:145-148`) stays `null` unless they (and the phone app's owner, for the session read) agree to drop them (M7).
  Run `git fetch origin`, print `git log -1 --format=%h origin/main` (m6-10; never the local `main`) and re-pin every
  line below from it. Then, from the repo root at that commit, write two lists into the report before editing anything:
  - **Every importer and namer of the registry (I6-2):** `git grep -l -a template-registry -- apps scripts`. Every file
    it prints is T7's to edit — drop the import, or reword the comment — before the module is deleted. At `9e88bcd173`
    that is 48 files (the module itself among them): T1 handles the overlay-internal ones, and those left at T7's
    start include
    `e2e/walkthrough/streaming-destinations.spec.ts:41`, `capture-get.test.ts:18`, `stream-club-style.test.ts:18`,
    `stream-start-mode.test.ts:18`, `lib/__tests__/stream-settings.test.ts:9`, the four `PhoneScore` builders' imports
    and the comment `e2e/stream-overlay.spec.ts:349`. An importer under `app/admin/` is T8's: T1 re-keys the gallery on
    designs (Sequencing 2), so if `app/admin/overlay-gallery/{page.tsx:10,overlay-gallery.tsx:17}` or its test `:10` still
    import `OVERLAY_TEMPLATES`, STOP and hand back — do not edit T8's file and do not delete the module under it.
  - **The work list, per file (I6-1, I6-2):** run once, before any edit, so each file's count is on record:
    `git grep -c -a -E 'overlay_template|overlayTemplate|theme_id|template-registry|stream-template|ScoreTiming|stream-timing|ScoreLiveSummary|stream-live-score|"stream-club[a-z-]*"|club-score-(style|readonly|scope|error)|"stream\.(template|timing|club)\.|"stream\.tab\.(bar|bug)"|"stream\.scene\.final"|"streaming\.club\.(style|scope|error)' -- apps packages scripts docs/contracts`.
    Every hit is a reader or writer T7 edits or deletes. The Files list below says where the hits cluster; the
    per-file count, not the ranges, is the work. A file it names that no Files entry covers is a hand-back, except two
    accidental matches in kept files, neither a reader: `lib/__tests__/overlay-dict-coverage.test.ts:445` (the comment
    stripper's synthetic `"stream.tab.bar"`) and `stream-club-style.test.ts:40`'s `AUTH_SECRET` (T7b deletes that
    file). Old deltas under `db/` are history and not scanned. It finds the work and is not re-run as a check (Global
    Constraints, round 22).

**The card (R26; the calls are in "Calls", R26 a–d).** `components/v2/overlay-preview-card.tsx`,
`data-testid="overlay-preview-card"`, with no choice, no save and no request in it:
- title `stream.overlayPreview.title`; the line `stream.overlayPreview.design` with the sport's name;
- a radiogroup of six chips (aria-label `stream.overlayPreview.scenes`; `data-testid="overlay-preview-chip-<id>"`, ids
  `live`, `break`, `starting`, `reconnecting`, `result`, `ended`, in that order, Live checked first);
- one frame through `OverlayPreview` at the card's measured width, aria-label `stream.overlayPreview.frame` naming the
  chip, `data-chip` and `data-host` on it;
- ONE footer line, by surface (I5-6): on the match panel's OBS tab the sponsors hint — `stream.overlayPreview.sponsors`,
  or `.noSponsors` with none on stream, each taking `stream.overlayPreview.sponsorsLink` as a slot that links to
  `/o/[orgSlug]/sponsors` (`data-testid="overlay-preview-sponsors"`); on the club page the sample note
  `streaming.club.preview.sample` ("A sample match with sample sponsors. Your matches show their own.",
  `data-testid="overlay-preview-sample"`) and no hint. The card takes the line as a prop; it never decides the surface.

Chip → frame is one declared table in the card, `PREVIEW_CHIPS`: live → gallery state `live`, scene `live`; break →
`live` plus the design's break items; starting → `warming`, scene `starting`; reconnecting → `live`, scene
`reconnecting` (the host's line, R28); result → `ended`, T6b's Result A; ended → `ended`, scene `final` (T6b's Stream
ended A, decided case). The scene id `final` stays (it is `data-scene` on every host); its LABEL becomes the chip's
name: `OVERLAY_SCENES`' `final` entry (`components/overlay/overlay-scenes.ts:26`) reads `stream.scene.ended`, and only
then is `stream.scene.final` deleted (m5-3; it has no other reader). Break steps through the items the sport's design
draws at a break, in `design.breakOrder` (cricket: the over card, then the top on-stream sponsor in the style
`SPONSOR_STYLE_BY_TIER` gives its tier; the bug: the sponsor), one at a time, each for its declared hold
(`OVER_CARD_HOLD_MS`, the minor sponsor hold), looping — never two at once (R11); `prefers-reduced-motion` holds the
first. Its moments come from the producers the gallery's moment cells use (`gallery-matrix.ts`), never a typed payload.
The frame's host is `"browser"` on the OBS tab and `"phone"` on the club page, over a fixed stand-in camera (the picker's
CSS gradient): see-through scenes read as see-through and Reconnecting carries the score line on both. Keyboard: the
chip group is ONE tab stop, arrows and Home/End move and select, wrapping (move `radioGroupKeys` and `useCellWidth` out
of `stream-template-picker.tsx`, which is deleted). Chips 44 px tall on a phone, 36 from 768, wrapping onto a second row
below 768, never a sideways rail (mock: "The scene chips wrap onto a second row instead of scrolling"; class 23 then has
nothing to exempt). The frame's width is MEASURED, never typed (m5-4): below 768 it is the card's content width (the
mock draws 336 px at 390 and 266 px at 320 — tests compare the frame to the card's own box, not to those numbers); from
768 it is 560 px, left-aligned (mock §1–3).

**`OverlayPreview` grows two inputs (m5-5).** Today it takes `scene` and `moment` only
(`components/overlay/overlay-preview.tsx:21-36`, after T1's `template` removal). It gains `host: OverlayHost` (passed
to the core, so the core's backdrop and the frame's `reconnectingFeed` are T2's real `sceneBackdropFor(host)` /
`reconnectingFeedFor(host)`, not a preview copy) and `sponsor?: { plan: SponsorPlan; cardId: string }` (the Break
sponsor item, pinned the way the gallery pins one, `gallerySponsorPlan`, `gallery-matrix.ts:237-261`).
**`gallerySponsorPlan` widens to take the cards (m6-6).** Today it plans only `GALLERY_SPONSOR_CARDS`, filtered by
`cardId` (`:245`), and throws when no gallery card airs (`:256-258`), so it cannot pin a `CLUB_PREVIEW_SPONSORS` card or
an org's real one. It gains a `cards: readonly SponsorCard[] = GALLERY_SPONSOR_CARDS` argument, used in place of the
constant at `:245` and as `cardId`'s default source (`:237`); every existing caller (`overlay-gallery.tsx:72,77`,
`gallery-matrix.test.ts:280,296,301,307`) passes nothing new and plans what it planned. `gallery-matrix.ts` is T8's
file, so this is a FORCED edit into it, as Sequencing 3 names T4's (it applies to the function as T4 left it).

Data (I5-6): the OBS tab draws THIS fixture's aired names and codes (`stream.overlaySides[fixture.id]`, ids re-keyed to
the gallery's `home`/`away`, which the snapshots are written against: `server/stream-club-score.ts:21-25`) over its
sport's gallery states, and the org's REAL on-stream sponsors through the stream's own card source,
`resolveSponsors(orgId, competitionId, { onStream: true })` (`server/usecases/sponsors.ts:561`), for its Break item and
its hint; the panel's one preview fetch (`panel.tsx:145-169`) goes with the picker. The club page keeps its sample match
and sport switch (`club-score-sports`, shown with more than one sport), its snapshots widened from `live` to the three
states, and draws SAMPLE sponsors: `CLUB_PREVIEW_SPONSORS: readonly SponsorCard[]` (`lib/sponsor-plan.ts:49`), typed beside
`CLUB_PREVIEW_SIDES` in `server/stream-club-score.ts` — the mock's made-up four, Northstar (`title`), Kestrel Tyres
(`gold`), Bluemill (`silver`), Orchard Cafe (`partner`), `onStream: true`, `logoUrl: null`, NO `shortCode` (a made-up
code could resolve to a real sponsor's `/s/<code>`). The club page reads no sponsor row at all.

**Strings** (4 locales + `npm run i18n:gen-keys`; English exactly as the mock's §6 "Strings" writes it). New:
`stream.overlayPreview.{title,design,scenes,frame,sponsors,sponsorsLink,noSponsors}`, `stream.scene.{break,result,ended}`,
`streaming.club.preview.sample` (I5-6). Value change: `streaming.club.sub` (`ui.json:1881`) → "How the score looks on
your video. Each sport has its own design." (I5-6; NOT deleted). Reused: `stream.scene.{live,starting,reconnecting}`
(`ui.json:7361-7363`), `streaming.club.heading` (`:1880`), `streaming.club.previewAs` (`:1882`, the sport switch).
Deleted — the mock's 40, each after a `grep -a` shows no other reader: `stream.timing.*` (12, `:7574-7585`),
`stream.template.*` (4, `:7570-7573`), `stream.tab.bar`/`.bug` (`:7359-7360`, read today by `template-registry.ts`),
`stream.scene.final` (`:7364`, after `overlay-scenes.ts:26` moves to `stream.scene.ended`), `stream.club.*` (13,
`:7586-7598`), `streaming.club.style.*` (5, `:1883-1887`), `streaming.club.error.forbidden` (`:1888`),
`streaming.club.scope.new`/`.rest` (`:1889-1890` — the style-and-timing copy R27 names; the scope box goes, there being
nothing left to scope).

**Files (pinned at Stage A HEAD `4bdcec9f9f`, unchanged at `9e88bcd173`; re-open each. A range below says where the work
list's hits cluster; the work is every hit, per Step 0's per-file counts):**
- Create: `db/migration/deltas/V<next>__drop_overlay_template.sql` (next free at dispatch, after T4's; R61, Sequencing
  7; Step 0 re-reads) — drop
  `fixture_stream_settings.overlay_template`
  (`V462:41`), `org_stream_defaults.overlay_template` (`V558:25`), `fixture_stream_sessions.theme_id` (`V410:119`);
  `components/v2/overlay-preview-card.tsx` and its `__tests__/overlay-preview-card.test.tsx`;
  `e2e/overlay-preview-card.spec.ts` (desktop)
- Server: `server/usecases/stream-codes.ts:479-497,584-600,631-635`; `org-stream-defaults.ts:18-45` (the template half;
  T7b deletes the module); `lib/stream-settings.ts:9-11,47-62,84-108` (the template half); `stream-sessions/{start.ts:
  186,248,270,526-534, current.ts:109 (→ themeId: null), job-facts.ts:6,35 (→ themeId: null),79, session-row.ts:14,36}`;
  `capture-phone.ts:23,120-157,166-168,194,200,217-218,279,610`; `capture-court.ts:97,195-197,258`;
  `server/stream-panel-context.ts:179-201` (drops `clubStyle`, `overlayDelayDefaultMs`, `courtOverlayDelayDefaultMs` and
  the `orgStreamDefaultsOf` read; adds the sport's gallery states and the org's on-stream sponsors);
  `server/stream-club-score.ts` (three states per sport; `CLUB_PREVIEW_SPONSORS`)
- API: `server/api-v1/schemas/streaming.ts:85,145-148 (doc only: "always null"),264-279,292-319` — `RelayJobSession.themeId`
  (`:763`) is the kept contract and is not edited (m5-11); `openapi.ts:257,346-347`;
  `app/api/v1/orgs/[id]/stream-defaults/route.ts:8`; `app/api/v1/fixtures/[id]/stream-settings/route.ts:10`
- UI: delete `components/v2/stream-template-picker.tsx`. `fixture-stream-panel/panel.tsx`: imports `:21-31`, `:65`,
  `:110-118`, the preview fetch `:145-169`, the OBS URL's `template=` `:172-176`, the picker factory and its data
  `:186-216`, the whole Phone-tab editor `:217-300` (picker AND `ScoreTiming`: the dark code of F17), the OBS mount
  `:397-399` (→ the card), `:507-517` (`score` loses `template`, `delayMs`, `editor`, `courtEditor`). `phone-tab.tsx:547`
  (Go live's body loses `themeId` and `overlayDelayMs`). `phone-tab-body.tsx:5,18`, `:581-583` (the composed branch of
  `scoreBlock` renders nothing — no empty card; the grid already handles a null block, `:733,815,828-829`), `:942-947`
  (`ScoreLiveSummary` goes). `types.ts:2,58-75,127-148`. `stream-score-settings.tsx`: `ScoreTiming`, `fmtDelaySeconds`,
  `parseDelayInput`, `ScoreLiveSummary` deleted (`:146-309`); `useStreamPrefs` drops the template (`:26-27,48,102`) and
  keeps `streamMode` and, until T7b, the delay as data. `stream-club-score.tsx`: whole — the section becomes the
  heading, `streaming.club.sub`, the sport switch and the card; `useClubPrefs`, the read-only `dl` and the scope box go,
  and owner, admin and viewer see one card (it has no control a viewer must not press).
  `app/o/[orgSlug]/streaming/page.tsx:28-30,108-109,126-136` (no `stored`, `defaultMs`, `courtDefaultMs`; the
  `orgStreamDefaultsOf` read goes). `components/overlay/overlay-preview.tsx:21-36` (`host`, `sponsor`; m5-5) and its
  `__tests__/overlay-preview.test.tsx`; `components/overlay/overlay-scenes.ts:26` (m5-3)
- Forced into T8's file (m6-6): `components/overlay/gallery-matrix.ts:237-261` (`gallerySponsorPlan` takes `cards`) and
  its test `components/overlay/__tests__/gallery-matrix.test.ts` (one case, Step 1)
- Delete the rest of `components/overlay/template-registry.ts`; reword the two comments that name it
  (`lib/overlay-delay.ts:9`, `lib/overlay-model.ts:224`); every other importer or namer Step 0's `template-registry` list
  prints
- Unit tests — every one that reads or writes a dropped column or prop (I5-4; the template half only where T7b owns the
  delay half):
  - `fixture-stream-panel.test.tsx` (159 hit lines at `9e88bcd173`, clustered at `:41-45,246-266,317,420-442,
    565-624,5845-6138,6338-6449,7367-7654`): imports `:41-45`; picker and editor cases `:377-382,479,
    545-622,891-894,6026-6032,6383-6391,6432-6455,7413-7607` → card cases, or deleted with the editor; Go live's
    `themeId` `:3429-3455`; `ScoreLiveSummary` `:5838-5860`; the parked timing editor's describe `:5863-5986`
    (deleted); `:5991-6007`'s style half (`:6002`); AND the 53 hit lines round 7 left out (I6-2's class): the
    panel-context fixture's `clubStyle` `:246`, the Go-live body type `:266`, `:317`'s club-override opener, the stored
    picks `:420-442`, the template error `:623-624`, the settings answers `:6009,6055-6138` (the two-saves race and the
    timing props), the `stream-template-note` cases `:6338-6393`, the club-row describe `:7367-7412` and `:7608-7654`
  - `server/usecases/__tests__/relay-internal-routes.test.ts` (DB-gated): the `session()` helper's settings insert
    (`:91`, `:128-131`) is split per column and loses `overlay_template` (T7b then removes the rest); `:133`'s body
    `themeId`; `Facts`/`columnsOf` (`:2212`, `:2221`) lose `theme_id`; test 8 (`:2269-2286`) expects FOUR params
    (`delay`, `host`, `sid`, `st`); test 9 (`:2288-2301`) and test 10 (`:2302-2316`) deleted
  - `server/usecases/__tests__/stream-codes.test.ts:54` and `app/api/v1/fixtures/[id]/stream-code/__tests__/routes.test.ts`
    `:67` (`NO_PREFS` loses `overlayTemplate`), `:214` (the refine's sentence loses `overlayTemplate` with the schema,
    `streaming.ts:309`; T7b edits it again for `overlayDelayMs`), `:265-267` (`rowOf` loses `overlay_template`),
    `:300-322` (the two template cases, `:300-311` and `:313-322`, incl. the "whole body rolled back" case that pairs
    it with a delay — deleted). **Stop at `:322`** (m6-7): `:324` is the R31
    case, "streamMode: 'passthrough' (Camera only) and 'composed' (Add the score back) persist …", and it stays as it is
  - `server/api-v1/__tests__/stream-contract.test.ts:242-244` (the `CreateStreamSession.themeId` case, deleted with
    the field)
  - `server/usecases/__tests__/capture-court.test.ts:282,655` and `capture-get.test.ts:18` (the registry import),
    `:322-334,412-438` (the session's `theme_id` and the stored choice behind `style=`)
  - `components/v2/__tests__/fixture-console-authority-band.test.tsx:213` (`clubStyle`)
  - the template halves of `stream-start-mode.test.ts` (the registry import `:18`, `writeOverlayTemplate`'s import
    `:24`, `:68-69`, `:170-184`, `:241-273`, the `writeOverlayTemplate` rows `:299-301,351-352`, the covered-writers list
    `:318-320` and the lock-sweep list `:358` — I6-2), `stream-auto-court.test.ts` (`:434-474`'s style half) and
    `stream-club-style.test.ts` (the registry import `:18`, `sessionsOf`'s `theme_id` `:55-56`, `goLive`'s
    `overlayTemplate` options `:64`, the STYLE describes `:128-164`, `:253-289` and the style halves of `:165-252`) —
    each reads `theme_id` or `overlayTemplate` and breaks at this task's migration
  - **I6-2's four, each red after this task's migration, schema or registry deletion and each a work-list hit:**
    - `server/usecases/__tests__/org-stream-defaults.test.ts` (DB-gated; 15 hits at `9e88bcd173`, `:25-71`): every
      `overlayTemplate` read, save and expectation goes; the template-refusal case `:55-66` is deleted; the timing half
      stays for T7b, which deletes the file (T1 hands it here: "T7 later deletes what is left");
    - `app/api/v1/orgs/[id]/stream-defaults/__tests__/route.test.ts` (23 hits: `NONE` `:63`, the steps table `:99-112`,
      the granted pair `:130-140`, the refusal lists `:162-177`, the doors `:197-215`, the OpenAPI case `:224-235`):
      the template rows go, every PUT body that named `overlayTemplate` names `overlayDelayMs` instead, and the
      documented props are `["overlayDelayMs"]`; T7b deletes the file;
    - `lib/__tests__/stream-settings.test.ts`: the registry import `:9` (without it the file fails to COLLECT once the
      module goes), the `isPickableTemplate`, `effectiveTemplateId` and `isKnownTemplate` describes `:66-94,126-146,
      178-203`, and the `PutOrgStreamDefaults` rows `:209,211` that name `overlayTemplate`; the delay describes
      `:96-120,148-176` stay for T7b;
    - `server/relay/__tests__/migration-shape.test.ts` (DB-gated): the V558 case `:117-141` drops `overlay_template` from
      its select and expectation (`:130-132`) and from its insert (`:136`, which becomes `(org_id)` alone); T7b deletes
      the rest (`:99-141`)
  - `stream-club-score.test.tsx`, `app/o/[orgSlug]/streaming/__tests__/streaming-page{,-seazn,-youtube}.test.tsx`,
    `server/__tests__/stream-panel-context.test.ts`, and every test that builds the removed props: `git grep -n -a -E
    "editor: scoreEditor|courtEditor|overlayDelayDefaultMs:|courtOverlayDelayDefaultMs:|clubStyle" -- apps/web/src`
    (8 files at `4bdcec9f9f` and `9e88bcd173`, m5-12) plus the four that build `PhoneScore` with `template: defaultTemplateFor(...)`
    (`fixture-stream-panel.{safety,seat-paused,seazn-replays}.test.tsx`, `phone-tab-body-open-in-app.test.tsx`)
- E2E/smoke (e2e pins at `f99e984461`, unchanged at `9e88bcd173`): `stream-overlay.spec.ts:887-1028` (→ the card: the
  frame fits at every width, the chips move it) and `:1030-1088` (keyboard → the
  chip group), and its comment `:349` that names `template-registry.ts` (reworded; the `?style=` case around it is
  T1's); `overlay-compositor.spec.ts:196-213` and E4 `:662-692` (`themeId`); `openScoreRow` with its doc comment
  (`:984-994`) deleted, `sessionModeOf` (`:996-998`, still used at `:1385`) kept minus `theme_id` (m5-6), and `:1129`'s
  `theme_id` expectation goes; `:1000-1238` and `:1239-1367` (the Phone-tab score row's style and timing — dark since
  Stage A, F17: T7 finds them as the Stage A merge leaves them, removes every style and timing half, and leaves what
  `SCORE_CHOICE_OFFERED` gates as Stage A left it). **R31 inside those two ranges stays untouched** (root's
  condition (b)): Camera only and back (`:1035-1056`, steps 2–3), the live "no mode link" check (`:1159`) and the
  per-width Camera only and back (`:1247`, `:1292-1293`). **`:1166` is T7's, not T7b's (m6-9):** with the timing
  control gone, nothing sets the typed 1500, so T7 removes the timing half of steps 5–6 (the `stream-live-timing*` and
  `stream-timing` read-outs `:1156-1158,1165`, the `overlayDelayMs: 0` PUT and its wait `:1162-1164`), and both
  `:1141`'s `delay=` ("the timing the tab showed") and `:1166`'s session copy expect `RELAY_OVERLAY_DELAY_DEFAULT_MS`,
  imported from `server/relay/config.ts` — the default, since nothing stores an override any more.
  Also `:1425-1463` (I3's thumbnail codes → the card's frame on the OBS
  tab); `walkthrough/streaming-destinations.spec.ts:41` (the registry import) and `:1351-1451` (test 13, run per `CLUB_STYLE_WIDTHS` → the club page's
  card: the sport switch, the chips, the sample note, a viewer sees the same card) with its budget
  (`e2e/helpers/seazn-hosted-clock.ts:81-82`, re-derived in `lib/__tests__/e2e-ci-wiring.test.ts:2642-2651`);
  `walkthrough/capture-auto.spec.ts:246`; `mobile/setup-fixture.spec.ts:433,728` (the `/streaming` sweep and axe, now
  over the card); `mobile/match-surfaces.spec.ts:462` (unchanged — `overlay: { themeId: null }` stays on the session
  read); smoke `scripts/smoke/suites/seaznHosted.ts:249-284` (the template half), `:500-510` (`theme_id`; both at Stage A
  `3edf6254a8`, +2 from `:62`),
  `captureV2.ts:364`

**Do NOT touch:** the stored delay DATA (`overlay_delay_ms` columns, `overlayDelayMs` in API schemas, `start.ts`'s delay
chain, the stream-defaults route's delay half — all T7b's); relay-job.v1, its fixtures and `gen-relay-contracts.ts`
(the seazn-hosted session's); the overlay page; designs; the competition-template feature (`server/templates/
resolve.ts`, `template-gallery.tsx`, `server/usecases/templates.ts`, `lib/template-choice.ts` — another
`resolveTemplate`); the `capture-schemas.ts` contract shape beyond the `overlayUrl` value; `SCORE_CHOICE_OFFERED` and
the Camera only and mode controls it gates.
**Do NOT touch — the Phone tab's Camera only and the phone key UI (root's condition (b), 2026-11-30; spec R31, "keep
Camera only (no score) under Go live, unchanged").** Not edited, moved, restyled or re-gated, whatever T7 deletes
around them:
- Camera only: the `stream-camera-only` branch of `scoreBlock` (`phone-tab-body.tsx:585-588`), the `stream-mode-toggle`
  link and its error (`:855-874`), the mode read (`:201-202`, `phone-tab.tsx:541-542`), `stream.mode.*` in the four
  `ui.json` (none of the 40 deleted keys is a `stream.mode.*` key), and the server's R31 case
  `stream-code/__tests__/routes.test.ts:324` — which is why T7's range there ends at `:322` (m6-7), and why the
  `overlay-compositor.spec.ts` Camera only steps stay (E2E above);
- the phone key UI: the Phone tab's stream-code card that carries the phone's key (`stream-code-card`
  `phone-tab-body.tsx:818`; the QR field, text and copy `:357-366`; Reissue `:376`; the disclosure `:395`; Paired
  `:412`), and `capture-phone.ts`'s `host=phone&key=` in `overlayUrl` — T7 drops `style=` from that URL and nothing
  else.
The composed branch of `scoreBlock` (`:581-583`) is T7's (it renders nothing after T7); the branch after it is R31's.

- [ ] **Step 1: Failing tests** (empty case and sweep counts first):
  - **R31 keep-pin (m6-7; root's condition (b))**, a new `components/v2/__tests__/phone-tab-body-camera-only.test.tsx`
    (its own file because it mocks `@/lib/stream-settings` — the real module spread, `SCORE_CHOICE_OFFERED: true` — and
    a `vi.mock` is file-wide) › on the Phone tab body with the score available, counted 2: `stored "passthrough"` →
    `stream-camera-only` present and `stream-mode-toggle` with `data-to="composed"`; `stored "composed"` →
    `stream-mode-toggle` with `data-to="passthrough"`, `stream-camera-only` absent. With the real flag (false), Stage
    A's own describe (`fixture-stream-panel.test.tsx:5770-`, its `GONE` list `:5785`) runs green unchanged. Mutate: the
    passthrough branch deleted along with the composed one → the first row dies.
  - `gallery-matrix.test.ts` (m6-6) › `gallerySponsorPlan(style, id, CLUB_PREVIEW_SPONSORS) airs that sample card`,
    beside the existing gold-card case (`:293-304`, which passes no `cards` and still plans the gallery's).
  - `overlay-preview-card.test.tsx` › `six chips in R26's order, each labelled from its key, Live checked` (count 6, the
    order typed from the ruling, not read from `PREVIEW_CHIPS`); `each chip draws its scene and state` (6 rows,
    counted, expected from the R26 text); `Break never shows two items at once, and reduced motion holds the first`
    (fake timers); `a phone host and a browser host both draw see-through with the score Reconnecting line`; `the
    Stream ended chip is labelled stream.scene.ended and draws data-scene="final"` (m5-3); sweep › `every registry sport
    draws all six chips` (`forEachSport`; count === sports × 6, > 0).
  - the footer line (I5-6), its two directions on one card: `given the panel's sponsors line: no on-stream sponsor →
    noSponsors hint, no Break sponsor; one → the hint, and the Break banner names it; no sample note`; `given the club
    page's sample line: the note, the Break banner names a CLUB_PREVIEW_SPONSORS sponsor, no hint`.
  - `overlay-preview.test.tsx` (m5-5) › `host reaches the core: phone and browser → see-through + score line,
    compositor (dormant path) → solid + camera line` (per host, counted 3, phone first); `a pinned sponsor draws in its
    tier's slot`.
  - panel › ONE island, Phone tab then OBS: on the Phone tab `overlay-preview-card` count 0 while the tab's own body is
    present (`stream-phone-gate`), then on OBS count 1 — the negative with its positive, so a panel that renders nothing
    cannot pass; on OBS `overlay-preview-sponsors` present and `overlay-preview-sample` absent.
  - club page › `owner, admin and viewer see the same card, whose only buttons are the chips and the sport switch`;
    `two sports → the switch moves the frame's sport; one sport → no switch`; `the sample note present and the sponsors
    hint absent` (the reverse of the panel's case: I5-6's pair); `streaming.club.sub` reads the new value; `no sponsor
    row is read` (the `resolveSponsors` spy uncalled, beside the panel case where it is called once).
  - `server/usecases/__tests__/stream-club-score.test.ts` › `CLUB_PREVIEW_SPONSORS: one per tier
    (SPONSOR_TIERS), every one onStream, none with a shortCode or a logo` (counted 4, tiers from `SPONSOR_TIERS`).
- [ ] **Step 2: FAIL → Step 3: implement** (migration via the skill; OpenAPI and contracts regenerated; strings and
  gen-keys).
- [ ] **Step 4: Run** touched unit files — PASS with counts. **Step 5: Mutate** once each: the card mounted on the Phone
  tab too (the panel pair dies); Break rendering two items (its case dies);
  the club page given the sponsors line (the I5-6 pair dies); `CLUB_PREVIEW_SPONSORS` given a `shortCode` (its case
  dies); killers.
- [ ] **Step 6: E2E and screens.** `e2e/overlay-preview-card.spec.ts` at 1280: (a) the fixture panel — Phone tab first,
  card count 0 with the tab's body visible, then the OBS tab, card count 1; six chips in order with `en()` labels; each
  chip checked → `aria-checked`, the frame's `data-chip`, and the frame's screenshot differs from every other chip's (6
  images, pairwise distinct, counted — class 10); Reconnecting shows the score line's dictionary text; the sponsors
  hint present, the sample note absent. (b) `/o/[orgSlug]/streaming` — the same
  chips; the sample note present, the hint absent; Break draws a sample sponsor's name; a two-sport org's switch moves
  the frame's sport; a viewer sees the same card. Widths: the rewritten `stream-overlay.spec.ts:887` keeps its 1280 →
  768 → 320 narrowing — no horizontal page scroll, the frame inside the card (its box within the card's content box,
  measured), the chips wrapped, every chip's centre hit-tests to itself (`elementFromPoint`, class 2); then ALL
  `e2e/mobile/*.spec.ts` area files covering the panel and `/streaming` (`setup-fixture.spec.ts`,
  `match-surfaces.spec.ts`; class 21). Screenshots of both surfaces at 1280 / 768 / 320, a control-set diff 320 vs
  1280 (same chips, same order, no twin); the other e2e above singly; smoke `seaznHosted`, `captureV2`, `streamOverlay`.
- [ ] **Step 6b: What T1 left owed to T7 (T1 as built, `c0641de714`; T1 review I2, m4, m5 and the gap hunt).**
  - **The five `owed to T7` `test.fixme`s:** `stream-overlay.spec.ts:897,1041`, `overlay-compositor.spec.ts:1007,1249`
    and `walkthrough/streaming-destinations.spec.ts:1355` (`grep -a -rn "owed to T7" apps/web/e2e`). Each template-pick
    step is deleted with the choice. The rest of each test comes back live: the thumbnails, the scene chips and the
    one-tab-stop radiogroup in `stream-overlay`, and R31's Camera only and back steps in the other three. The three
    outside `stream-overlay` were red on `main` before T1 (base run 46436353262, Stage A's "dark" score row, F17), so
    each is re-run and its result recorded as found; a red that is Stage A's is named in the PR body, never re-fixme'd.
  - **The stored `"bar"` line:** `stream-club-score.tsx:107-109,154-156` (the saved club style "bar" is not available
    for {sport}) goes with the picker and the column. Its dictionary keys go in all 4 locales.
  - **The marketing `chase-demo`:** `components/marketing/product/chase-demo.tsx:29,59,248` defaults to "bar" and
    offers a bar/bug toggle the product no longer has. The toggle and the "bar" default go, leaving the bug only;
    its copy follows (`docs-follow-product`). It is a self-contained `mkp-*` mock, so no product code changes.
  - **`SLATE_TOKENS.brandInkAlpha`** (`overlay-tokens.ts:91`), the old badge's ink, and its rows in
    `contrast.test.ts:778-781,808-809`: delete them if `git grep -a -n brandInkAlpha -- apps/web/src` still shows no
    consumer outside the token file and its test. A consumer found is recorded and kept.
- [ ] **Step 7: Help/blog** per `docs-follow-product`: `grep -a -ri "score style\|score timing\|club style\|corner bug\|
  broadcast bar\|overlay preview" apps/web/content` (empty on 2026-11-30 at `4bdcec9f9f` and `9e88bcd173`: no help
  page covers the stream panel) — update any hit, else a PR-body line why none. PR body LOUD: the dropped columns, the
  template choice gone, the preview card on two surfaces and not the Phone tab (R26), the club page's sample match and
  sample sponsors (I5-6), Score timing's controls gone (R27; T7b drops the data), Camera only kept as it was (R31), and
  the migration number with root's message it came from (Sequencing 7). Commit.

**Acceptance:** the five `owed to T7` tests live past their deleted pick steps and R31's Camera only steps running
again; the stored `"bar"` line and its keys gone; the `chase-demo` bar/bug toggle gone; `SLATE_TOKENS.brandInkAlpha`
gone if still unused, or its consumer recorded; every file on Step 0's `template-registry` list edited before the
module's deletion, or handed back for an `/admin` importer; I6-2's four files green or deleted on schedule; Camera only
and the phone key UI untouched (R31, root's condition (b): the keep-pin and `routes.test.ts:324` green, `git diff` shows
no line of the Do NOT touch list); three columns dropped; the card on exactly two surfaces and on no Phone tab, each
proven against its positive; six chips, six distinct frames; the club page with the sample note and no hint, the panel
the reverse; both surfaces clean at 1280 / 768 / 320 with the same control set; strings in 4 locales. RULES rows "No
horizontal scroll at 320/768/1280", "Compare control SET", "Negative assertion needs its positive pair", "Is this
reversible? … explicit sign-off" (the drop is owner-ruled greenfield).

### Task 7b: Retire stored Score timing (R27 data)

**Agent:** `implementer` / review `reviewer` — Opus on both (I5-7): a column and a table dropped, a route,
`OverlayDelayOverrideMs` and `CreateStreamSession.overlayDelayMs` removed, the session-create rule rewritten. Starts
after T7 (Sequencing 5).

- [ ] **Step 0: Hand back to message the seazn-hosted session** (recommendation; the relay and compositor delay is
  theirs, as for T2, T4 and T7; NON-BLOCKING under R53, because no stream starts composed): relay-job.v1 is UNCHANGED —
  `overlayDelayMs` and the URL's
  `delay=` stay (the compositor refuses a session without `delay=`, `streaming.ts:755-779`), now always
  `overlayDelayDefaultMs(court)` (`config.ts:285-294`: 3.1 s composed, 0 s court, provisional until the C11
  re-measure; F16), the only source once the overrides go — a re-measured value lands there and nowhere else;
  `StreamSessionCurrent.overlay.delayMs` stays; `CreateStreamSession` loses `overlayDelayMs` (no phone path sends it:
  the phone's and the automatic start send none, `streaming.ts:77-80`). Go on once the orchestrator has the note. Run
  `git fetch origin`, print `git log -1 --format=%h origin/main` (m6-10; never the local `main`) and re-pin from it.
- [ ] **Step 0b: The ORCHESTRATOR counts what is dropped** (m5-9; stg and prod reads are standing-OK for the owner's
  session, not for a subagent): in the same hand-back, ask it to run, read-only, on stg and on prod — `select count(*)
  from fixture_stream_settings where overlay_delay_ms is not null;` and `select count(*) from org_stream_defaults;` —
  and to pass the four numbers back for the PR body. T7b never opens a stg or prod connection.

**Files (pinned at `4bdcec9f9f`, unchanged at `9e88bcd173`; `server/relay/config.ts` gained lines after `:515` only):**
- Create: `db/migration/deltas/V<next>__drop_score_timing.sql` (next free at dispatch, after T7's; R61, Sequencing 7;
  Step 0 re-reads) — drop
  `fixture_stream_settings.overlay_delay_ms`
  (`V462:40`) and the table `org_stream_defaults` (`V558:23-32`; after T7 it holds only `overlay_delay_ms` and its
  bookkeeping). KEEP `fixture_stream_sessions.overlay_delay_ms` (`V410:120`): the session's copy, read by the relay job.
- Server: `stream-sessions/start.ts:13,186,251,270,447-449,545-552,561-562` (composed copies
  `overlayDelayDefaultMs(court)`, passthrough 0; the `od` join (`:562`) and the body's delay go, and so does `left join
  fixture_stream_settings st` (`:561`), dead once T7 and T7b have removed both columns it served — m5-7);
  `stream-codes.ts:480,483-494,601-616,631-635` (`writeOverlayDelay` and the delay half of the settings read and
  write); delete `server/usecases/org-stream-defaults.ts` and `app/api/v1/orgs/[id]/stream-defaults/{route.ts,
  __tests__/route.test.ts}`; `server/relay/config.ts:280-294` (doc comments only — no panel reads it now; the constants
  and `overlayDelayDefaultMs` stay as the fixed delay); `lib/stream-settings.ts:16-18,55-62,84-96,113`
  (`OVERLAY_DELAY_MAX_MS`, the prefs' delay, `ClubStreamPrefs`, `effectiveDelayMs`);
  `components/v2/stream-score-settings.tsx:26-27,49,102` (the prefs keep `streamMode` only);
  `app/api/v1/fixtures/[id]/stream-settings/route.ts:10`
- API: `server/api-v1/schemas/streaming.ts:73-89` (`OverlayDelayOverrideMs`, `CreateStreamSession.overlayDelayMs`),
  `:263-284` (`PutOrgStreamDefaults`, `OrgStreamDefaults` deleted), `:287-327` (`PutStreamSettings` / `StreamSettings`
  lose `overlayDelayMs`, and the refine's message); `schemas/index.ts:132`; `openapi.ts:257,346-347`;
  `key-scopes.ts:486-487`; `scripts/rls-exempt.ts:62`; `server/relay/__tests__/rls-static.test.ts:33,121`;
  `server/relay/__tests__/migration-shape.test.ts:99-141` (the V462 case `:99-115` and the V558 case `:117-141`, whose
  `:136` insert review-6 found outside round 7's `:99-135`; both deleted with what they read, I6-2)
- Tests (I5-4; the delay halves T7 left):
  - `org-stream-defaults.test.ts` (deleted); `stream-club-style.test.ts` (deleted: every case left after T7 is the club
    timing chain); `lib/__tests__/stream-settings.test.ts`; `stream-composed-inputs.test.ts`; `relay-contract.test.ts`
    (unchanged contract: run it)
  - `relay-internal-routes.test.ts` (DB-gated): the `session()` helper's settings insert (`:91`, `:128-131`) goes; test 4
    (`:2246-2268`) keeps ONE case, "a composed session copies `RELAY_OVERLAY_DELAY_DEFAULT_MS`" (expected value imported
    from `server/relay/config.ts`), plus its passthrough-is-0 row without a settings row; the null, 0 and "never moves"
    override rows (`:2252-2263`) go
  - `stream-codes.test.ts:54` and `stream-code/__tests__/routes.test.ts:67` (`NO_PREFS` loses `overlayDelayMs`),
    `:214` (the refine's message), `:265-267` (`rowOf` loses `overlay_delay_ms`), `:275-298` (the delay PUT cases,
    deleted), `:328` (its `{ overlayDelayMs: 900 }` probe of
    "absent leaves it" takes another field, e.g. `autoStream`)
  - `stream-start-mode.test.ts` (`:185-240`, the delay rows of `:288-323,352-357`), `stream-auto-court.test.ts`
    (`:403-433`: the organiser's override case goes, "no Score timing set: 0 ms" becomes "a court session copies
    `COURT_PHONE_OVERLAY_DELAY_MS`"; `:434-474`'s delay half)
- E2E/smoke: `walkthrough/capture-auto.spec.ts:246`; `scripts/smoke/suites/seaznHosted.ts:26-28,249-284` (the 3c
  header paragraph, `:26-28` — its `:28`, "Left at { bar, 4500 }: step 10's Seazn session copies exactly that", was
  already false at `3edf6254a8` and goes with the block — and the CLUB DEFAULTS block, which goes with the route; r8-m10).
  `:500-510` (pins at `cb03490fcc`, unchanged since Stage A `3edf6254a8`) is NOT T7b's to edit: this Seazn start is
  PASSTHROUGH and already asserts `overlay_delay_ms === 0` — "passthrough has no compositor to delay and keeps 0",
  `:509` — and its `theme_id` half (`:508,510`) is T7's (T7's E2E/smoke list names `:500-510` for its `theme_id`). So T7b
  leaves `:500-510` exactly as T7 left it (r8-m10: round 10 named the `theme_id` half as T7b's);
  `captureV2.ts:364` (`:217-230` stays: the
  session copies `RELAY_OVERLAY_DELAY_DEFAULT_MS`, imported from config — R27's fixed delay, already proven);
  `overlay-compositor.spec.ts:196-230` (`delayMs` writes the SESSION row; E7 `:772-851` unchanged). `:1166` is NOT
  T7b's: T7 owns it and already expects the fixed default from config (m6-9; T7's E2E list); T7b re-runs that test.

**Do NOT touch:** relay-job.v1 and `docs/contracts/relay-job.v1.json`; `fixture_stream_sessions.overlay_delay_ms`;
`StreamSessionCurrent.overlay`; `lib/overlay-delay.ts` (the OBS operator's `?delay=`); `usePresentationDelay` (T2's).

- [ ] **Step 1: Failing test:**
  - start › `a composed match session copies RELAY_OVERLAY_DELAY_DEFAULT_MS, a composed court session
    COURT_PHONE_OVERLAY_DELAY_MS, a passthrough 0` — expected values imported from `server/relay/config.ts`, never
    typed, so the C11 re-measure moves the test with the constant; the match and court values differ, so a swapped
    branch dies (class 19's differential).
- [ ] **Step 2: FAIL → Step 3: implement** (migration via the skill; `npm run openapi:gen`, drift empty;
  `git diff docs/contracts` empty).
- [ ] **Step 4: Run** touched unit files — PASS with counts. **Step 5: Mutate** once each: a court session copies
  `overlayDelayDefaultMs(false)` (the court row dies); killers.
- [ ] **Step 6: E2E singly** `walkthrough/capture-auto.spec.ts` first (the phone's automatic start, passthrough —
  the primary host, R53), then `overlay-compositor.spec.ts` (E7; compositor, dormant path, kept
  because the delay's source moves under it); smoke `seaznHosted`, `captureV2`.
- [ ] **Step 7: Help/blog** per `docs-follow-product` (none on 2026-11-30 — a PR-body line). PR body LOUD: the data
  drop (a column and a table, with Step 0b's four counts from the orchestrator), the migration number, that a running
  session keeps its copied delay, and the hand-typed `?delay=` left for the owner to rule on. Commit.

**Acceptance:** the migration number is root's (Sequencing 7); a column and a table dropped; every new session copies
the fixed default for its kind, proven against config's own constants; the delay's write paths (the settings PUT's half,
the create body's field, the club-defaults route) removed. RULES rows "Is this reversible? … explicit sign-off"
(owner-ruled greenfield), "New write path — diff it against the nearest existing analogous path" (the create's delay
branch against the court start's).

### Task 8: Admin overlay gallery as design × sport × scene × state

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`. `/admin`: 1280 only.

**Files:** `components/overlay/gallery-matrix.ts` (template axis → `designFor`; sponsor axis → every `SponsorStyle` plus
the lockup), `app/admin/overlay-gallery/{page.tsx,overlay-gallery.tsx}`, `server/overlay/gallery-snapshots.ts:249`
(T5 fields), `__tests__/gallery-matrix.test.ts`, `e2e/overlay-gallery.spec.ts`.

**T1 as built (round 16):** the gallery already takes `?elapsed=<seconds>` (`gallery-stress.ts:17,130`) — reuse it,
add no parallel param; check 4e's sports come from `builtinModules` (`overlay-gallery.spec.ts:1092`) — extend that
sweep from the same source, and add the `periods[last].phase` stress (`overlay-model.ts:433`, review m7).

**The legacy bug is TEMPORARY (R65; Global Constraints).** Its cells exist only while a sport still resolves to it,
because the matrix reads `designFor` per sport. Group 3's deletion task removes them; this task types no "legacy"
cell list.

**Do NOT touch:** designs, core, sequencer, planner, the public overlay page.

- [ ] **Step 1: Failing test** `every sport × its design × every scene × every state has a cell, counted` (sports from
  `forEachSport`, scenes from `OVERLAY_SCENES`, states from the matrix's declared list; count === product, > 0);
  `cricket cells include over card, batter card, innings card, each sponsor style and each match-screen case`.
- [ ] **Step 2: FAIL → implement → PASS** with counts. **Step 3: Mutate** (drop `chip` from the sponsor axis).
- [ ] **Step 4:** `e2e/overlay-gallery.spec.ts` singly at 1280 (safe-area checks read `SportDesign.sceneCardSafeArea`
  and `sponsorSlots`; every cell has exactly one `ovl-watermark`, counted); screenshot the page.
  Commit.

**Acceptance:** cell count equals the computed product; gallery e2e green at 1280 only. RULES rows "Every guard needs a
case that DEFEATS it", "/admin exempt" (no narrow widths).

---

## Batch 5 — proof

> **R81 marketing, carried into PR 2** (owner, 2026-12-01):
> - Redraw `components/marketing/product/chase-demo.tsx` (and `product.css:164-188`) in the cricket design.
> - Re-shoot `public/marketing/product/panel-m.webp` and `sponsor-report-m.webp` after T7's panel lands.
> - Add cricket-design selling lines on `product/streaming` and `sports/cricket`.
> - All 4 locales.

### Task 9: Seam proof walkthrough, e2e, smoke, visual

**Agent:** `implementer-sonnet` / review `reviewer`

**Files:** Create `e2e/walkthrough/cricket-overlay-seam.spec.ts`; Modify the e2e left owed in the ledger (from
`stream-overlay.spec.ts`, `overlay-compositor.spec.ts`, `overlay-gallery.spec.ts`, `sponsors-edge-cases.spec.ts`,
`walkthrough/sponsor-stream-matrix.spec.ts`), `scripts/smoke/suites/streamOverlay.ts`.

**Do NOT touch:** production code. A defect found here is handed back with a failing test, not fixed in this task.

- [ ] **Step 1: The seam walkthrough** (real producer → real hook, class 1), on a bridge build, realtime required per
  call. **Host order (R53):** `host=phone` first, the browser host second, the compositor (dormant path) last. The
  bridge serves the phone page as it serves every host, because it swaps the ONE transport's `connect` (T2 Step 0b);
  if the phone page does not join it, (a) and (d) stop and hand back, because they are the primary host's proof.
  - (a) **Phone, the primary host:** seed cricket fixture A with sponsors ticked at every tier and rotation frequency
    `busy` (I14 b; `normal` airs only every 3rd minor, `lib/sponsor-plan.ts:179-185`). Open fixture A's overlay with
    the phone door (`host=phone` and the phone key, the URL the phone app loads, `capture-phone.ts`'s `overlayUrl`)
    BEFORE scoring, mid-over 1 (I14 a); then score the over's remaining balls through the real scoring API (the path
    `walkthrough/sponsor-stream-matrix.spec.ts` uses).
  - Assert the strip equals the engine's scorecard, folded on the spec's node side from the `score_events` rows
    (`deriveCricketScorecard`, never typed numbers); the over card reaches `data-phase="hold"` and leaves after
    `OVER_CARD_HOLD_MS`; THEN the break's card airs in its tier's look; an in-page recorder (`requestAnimationFrame` +
    MutationObserver) counts frames where an over card and a sponsor card are both in the DOM — must be 0, with frames
    observed > 0 (M15); one `sponsor_assignments` row for `<seq>:sponsor.over_end` with the tier's `style` — the
    phone's read moves the rotation since Stage A `567b69b752` (round 9). With A's phone key paired to a session in
    `live` with `live_at` set (T4b, R61), there is ONE `writer = 'phone'` `sponsor_airings` row per card that aired.
    Its pair, with no pairing: the route's `no_session` refusals are counted, and there are zero rows.
  - (b) **Browser host** (`?key=<signed>`; OBS, YoloBox): fixture B (its own, I14 c), same preconditions as (a): `busy`,
    opened BEFORE scoring (m2); the strip equals the engine's scorecard; the card draws in its tier's look; ONE
    `sponsor_assignments` row for B's break (every read but the console preview writes the rotation) and zero
    `sponsor_airings` rows for B. Round 12 and earlier ran (a) on this host and (b) on the phone; R53 swaps them so
    the full proof runs on the primary host.
  - (c) **A partner's chip: phone first, then compositor proof of play** (I14 d): fixture C, partner-only ticked,
    `busy`, both pages open before scoring (m2; under `normal` over 1 airs nothing), so the break airs a `chip`.
    - **Phone (R53):** a `host=phone` page on C draws the partner card as a `chip` in the chip slot, and C's
      assignment row has `style = 'chip'`.
    - **Compositor (dormant path)**, under a composed session (the `overlay-compositor.spec.ts` rig), kept because
      T4 changes the airing estimate and the style CHECK that path still runs: capture the page's
      `SIGNAL_SPONSOR_START/END` console lines; POST them as the heartbeat's `airings` to the real relay heartbeat
      route; assert one `sponsor_airings` row with `style = 'chip'`, `started_at` ≥ the over card's end, and `ended_at`
      − `started_at` within the minor hold ± fold.
  - (d) **R40 — undo a wicket and an over end, on `host=phone` AND the compositor (dormant path)** (round 9; timing
    rebuilt in round 10 for the compositor's presentation delay, r7-I6; anchored on the phone page in round 13, R53 —
    rounds 10–12 anchored on a browser host, whose R40 rows are T3's real path and T6b's): fixture D, its own, sponsors
    ticked at every tier, `busy`, with a `host=phone` page (the phone door's key; it presents at once) and, as the
    second host, a composed MATCH session (the `overlay-compositor.spec.ts` rig; after T7b its page delay is the
    column's, copied from `overlayDelayDefaultMs(court)`, F16 — the rig's override at `:218-219` goes with the column)
    open on the same fixture, both before the first ball. The compositor half is kept, labelled dormant path, because
    the delay's source and the airing estimate move under it (T7b, T4). On each page an in-page recorder
    (MutationObserver on the core root's `data-onair`/`data-onair-phase` and every slab's `data-seq`/`data-kind`/
    `data-phase`) logs each id's entries into `hold` and `out` with `performance.now()`; frames observed > 0.
    **The clock (class 20; rebuilt in round 11 for r8-I4 — every number imported, never typed).** The inputs:
    - `D = overlayDelayDefaultMs(false)`, imported from `server/relay/config.ts:294` (import-free by its own lint
      block, `eslint.config.mjs:133-153`). The compositor presents each ledger change `D` plus up to one `DRAIN_MS`
      later, and only the newest matured snapshot each drain (`:355-388`); the phone page presents at once (passthrough
      keeps
      `overlay_delay_ms` 0).
    - `DRAIN_MS`, from T2's presentation-delay module (moved verbatim from `use-live-fixture.ts:78`).
    - `F = OVERLAY_MOMENT_FOLD_MS` (`components/overlay/moment-timing.ts:19`).
    - Each item's hold `H`: `OVERLAY_MOMENT_HOLD_MS` (`:13`) for a slab, `OVER_CARD_HOLD_MS` (T3) for the over card,
      and `SPONSOR_HOLD_MS_BY_SIZE.minor` (T4; `SPONSOR_STYLE_BY_SIZE.minor.holdMs`, `lib/sponsor-plan.ts:41`, before
      it) for a minor break's card.
    - `ℓ`, the push lag, MEASURED on every step: from the write's API response to the phone page's recorder logging
      the item's `hold`.

    **Time is anchored on the zero-delay page.** Every undo is issued `M = DRAIN_MS + F` after the PHONE PAGE's
    recorder logs the item's `hold`, through the real scoring API. Round 10 offset undos by `PUSH_STEP_MS`, which is
    `KEEPALIVE_MS`, a ceiling, so every pull-by-timing assertion was unsatisfiable (r8-I4). Two bounds follow:
    1. `M > DRAIN_MS`, so the compositor presents the write and the undo in separate drains. It holds by construction
       (`F > 0`).
    2. `M + DRAIN_MS + ℓ < H`, so the undo reaches the compositor while the item is still on air there: both of its
       frames are shifted by the same `D`, and its own push lag cancels. When an item's `H` cannot meet it at all, the
       row asserts the compositor's weaker property instead (below). When the measured `ℓ` breaks it on a run, the step
       fails BY NAME ("push lag ℓ = … ms exceeds the margin H − M − DRAIN_MS = … ms"), never as a missing pull.

    Further rules:
    - A redo is issued only after the COMPOSITOR's recorder logs the undone item's `out`, and more than `DRAIN_MS` after
      the undo, so no presented frame holds both.
    - A pull is proven BY ITS TIMING on each page: `out` begins before that page's own `hold` start + `H`, so a natural
      fold cannot pass for a pull.
    - `PUSH_STEP_MS` survives only as the ceiling on each wait and in the test budget: `Math.max(FLOOR, steps × (D +
      DRAIN_MS + PUSH_STEP_MS) + Σ holds + folds)`.
    - Every write and undo goes through the real scoring API. Undo = `core.void` of the newest ball (a wicket may only
      be undone while it is the latest, `scoring.ts:601-606`), except the ONE pad row below.
    - Before each undo the spec asserts, from the route's answer, the ledger state it means to undo FROM, or the step is
      vacuous.

    The per-item margins, from today's constants (each computed in the spec from the imports, printed, and asserted
    positive):
    - **The over card** — `H` 5 000: `M` = 1 250, so ℓ may reach 5 000 − 1 250 − 1 000 = 2 750 ms. The pull is asserted
      on BOTH pages.
    - **The OUT slab** — `H` 2 000 < `M + DRAIN_MS` = 2 250: bound 2 cannot hold for any ℓ. So only the phone page's
      pull is asserted, and the compositor asserts that the voided OUT holds at most once and never after the undo's
      frame. That weaker property needs no separate drain, so bound 1 does not apply, and the OUT's undo is issued at
      `M_out = F` instead of `M` (r9-m5: at `M` the phone page's bound `M + ℓ < H` left ℓ only 2 000 − 1 250 =
      750 ms, inside a normal push lag). Its bound is `M_out + ℓ < H`: ℓ may reach 2 000 − 250 = 1 750 ms, measured and
      failed by name ("push lag ℓ = … ms exceeds the OUT's margin H − F = … ms").
    - **The aired-then-undone sponsor** — compositor proof of play. The undo follows the capture and POST of its START
      line, so the bound becomes `c + ℓ + D + DRAIN_MS < H`, with `c` the measured capture + POST time. That gives
      8 000 − 3 100 − 1 000 = 3 900 ms for `c + ℓ`, measured and failed by name in the same way.

    The rows:
    - **the wicket:** a FOUR, then `OVERLAY_RECENT_WINDOW` more module events (8; a bowler change counts if it is one),
      the last a wicket. The FOUR has left `recent` (asserted on the overlay route's answer). The undo is issued at
      `M_out` after the phone page logs the OUT's `hold` (the OUT margin above).
      - **Phone (the primary host):** the OUT slab goes `out` before its `hold` start + `OVERLAY_MOMENT_HOLD_MS` (the
        pull, by
        timing).
      - **Compositor (dormant path):** the OUT holds at most once and never after the undo's frame (the OUT margin
        above).
      - **On both:** the FOUR is back in `recent` (asserted) and its hold count stays 1 (P17), and the strip equals the
        engine's fold without the wicket (`deriveCricketScorecard` over the `score_events` rows, never typed).
      - Re-record it (after the compositor's `out`, and more than `DRAIN_MS` after the undo) → the new OUT holds exactly
        once on each page and, after the next arrival, the batter card once.
    - **the over end:** complete an over. The undo of its closing ball is issued at `M` after the phone page logs the
      over card's `hold`, which is before the card folds on either page (the over-card margin above).
      - On each page the over card goes `out` before its `hold` start + `OVER_CARD_HOLD_MS` (the pull, by timing).
      - The sponsor never holds, the compositor logs no `SIGNAL_SPONSOR_START` for that break, and the break's
        `sponsor_assignments` row is gone.
      - The previous over's card does not hold again (P17 (b)).
      - Re-bowl it → the over card holds exactly once more, then its sponsor once. There is one assignment row, and on
        the compositor one `sponsor_airings` row once its lines are POSTed to the real heartbeat route.

      **The pad leg (r7-m9, r8-I4):** on the phone run, this undo is driven through the cricket pad's Take back
      on a scorer page (the locator `scorepad-v3-cricket.spec.ts:532` uses; its `decideUndo` "void" branch,
      `:520-532`), not the API — the one row that proves pad → engine → wire → overlay end to end. The closing ball is
      written through the API, so the pad must SHOW it before Take back, or `decideUndo` voids the previous event.
      - The spec waits, inside the same window, on the pad's own receipt: its ribbon's newest entry is the closing ball
        (asserted by seq).
      - It then clicks at `M` after the phone page's `hold`. A Take back on a sent ball voids at once
        (`components/v2/scorepad/v3/pad-host.tsx:731-740`; only a tap still in its hold window is dropped instead).
      - Bound 2 is checked with the measured click → `core.void` time added to ℓ.

      Every other undo here uses the API, which posts the same `core.void` through the same `scoreEvent`
      (`scoring.ts:548-608`).
    - **aired, then undone (compositor proof of play; compositor, dormant path):** the next over's sponsor reaches
      `hold` on the compositor. POST
      its captured START line to the real heartbeat route WHILE it holds and assert the open row (`ended_at` null); only
      then undo its closing ball, inside the sponsor margin above. Round 9 POSTed both lines after the undo, so the undo's
      read (from either page) found no airing, deleted the assignment, and the late start took rule 3's `rotation`
      fallback: the void race, not the aired path (r7-I6). Now:
      - the card goes `out`, and the captured end line says `cutShort: true`;
      - POSTed → ONE row, `cut_short = true`, `ended_at` − `started_at` below the minor hold;
      - the assignment row is KEPT, and the same lines POSTed again → still one row.

      The phone page shows the same pull. With its key paired to a session in `live` with `live_at` set (T4b, R61), it
      records it: ONE row, `writer = 'phone'`, `cut_short = true`, and its title says `card-off:<id>` after
      `card-on:<id>`. Pair: the same pull with no paired session → the route answers `no_session` (refusals counted
      equal to the items sent), and there is no row. The void race itself
      stays T4's row (Calls, R40: the
      common compositor case).
    - Anti-vacuity: per page, ids observed > 0 and every hold count ≤ 1 except the redone ids, each exactly 1 after its
      redo; four undo steps recorded, each with its measured ℓ and margin printed; the pad row's Take back click
      observed on the scorer page (its `core.void` row read back from `score_events`).
    The Result card under undo (decide → undo → re-decide) stays UNDO_CASES' (`stream-overlay.spec.ts:718-867`, moved
    by T2) — not repeated here.
  - Budgets derived from the constants (class 20).
- [ ] **Step 2: Health titles** (I15): in the same spec, `document.title` reaches `seazn-overlay:ready` on each host,
  `host=phone` first. **The phone row of E0 (R53):** on the `host=phone` page, the bridge's channel cut (T2 Step 0b's
  `DELETE`) → `seazn-overlay:stale`, not before `STALE_AFTER_MS − KEEPALIVE_MS` after the cut and within
  `STALE_AFTER_MS + KEEPALIVE_MS + 3_000` (both imported); the restore → `seazn-overlay:fresh` within
  `2 * E2E_BRIDGE_RETRY_MS + PUSH_STEP_MS`. These are the titles the phone's Kotlin parser reads (Stage A's protocol,
  unchanged), and E0 proves the same cut through the compositor's signals (dormant path).
- [ ] **Step 3: Smoke** `streamOverlay.ts` (HTTP-only): a cricket and a football fixture — page 200,
  `data-design="default"`, the right design's root testid in the HTML (each read through `designFor`, so football's
  expected design follows its switch off the TEMPORARY legacy bug, R65).
- [ ] **Step 4: Regression** (valid while football draws the TEMPORARY legacy bug, R65; the task that switches football
  off it retires this baseline): football steady and slab states vs T1 Step 9b's `T1-after-R14` baseline (no sponsors,
  paused clock), captured with T1 Step 0's page clock procedure — `page.clock.install({ time: T0 })` before `goto`, the
  same `T0` as the baseline, a fixed `runFor` to the slab's hold, `screenshot({ animations: "disabled" })`, never
  `setFixedTime` (r3-m3) — identical; the Result → Final change after `RESULT_TO_FINAL_MS` is a new expected state,
  captured separately (I16).
- [ ] **Step 5: Visual**: cricket states at 1920×1080 / 1280×720 / 640×360 against mock v4, mock v5's long-name frames
  and the match-screens mock, captured on `host=phone` first (R53), each scene on both backdrops (R20; see-through on
  the phone and browser hosts, solid on the compositor, dormant path); files exist, differ per state, last capture after
  its
  state is on air (class 10); sign-off page on `:8765`.
- [ ] **Step 5b: The language sweep on the real page (R62).** The page opened with an org whose `default_locale` is
  es, then fr, then nl, and once more with `?lang=` overriding it. Every design × scene the walkthrough reaches is read
  off the DOM, and any English dictionary value where that locale's differs is a failure (names, numbers and codes
  excepted). The count is printed, and 0 = fail. Mutant: the page's locale read as `en` regardless of the org → the
  sweep dies.
- [ ] **Step 6:** each touched spec singly; passed/total per spec. Commit.
- [ ] **Step 7: Staging check of the REAL transport (N4)** after the PR's stg deploy: a `host=phone` page first (the
  phone door's key; R53), then a browser host (`?key=`), on real Supabase; one score each → the page moves within
  `KEEPALIVE_MS` with zero overlay reads beyond the join read (network log), `data-transport="realtime"`. Paste what was
  seen. ~~The compositor host (`sid`+`st`)~~ is **dropped (R53):** no stream starts composed on staging, so there is no
  session to mint for; the compositor's `sid` + `st` mint stays proven by T2 Step 9's real `mintOverlayToken` rows.

**Acceptance:** the language sweep green on the real page in es/fr/nl and under `?lang=` (R62); the three seam proofs
green with realtime required, the full one on `host=phone` (R53); the stg
real-transport check seen on the phone and browser hosts; co-present frame count 0 of > 0 observed; the chip drawn on
the phone, and its `sponsor_airings` row at the compositor (dormant path); the phone's E0 titles (Step 2); R40's (d)
green on `host=phone` and on the compositor (dormant path) — nothing replays, every redo airs once, every pull proven
by its timing on the page that shows it, every undo timed from the phone page's `hold` with its margin derived from
the imported holds, `DRAIN_MS` and `F` and its push lag measured (r8-I4), the aired-then-undone sponsor one
`cut_short` row with its assignment kept (start POSTed before the undo; compositor, dormant path), and the one Take
back row driven through the real pad. RULES rows "Use actual UI/API, not code inspection alone", "Follow
the golden path start to finish once, end-to-end", "Screenshot or record what you actually saw".

### Final: whole-branch review

**Agent:** `reviewer`. Diff `main...feat/per-sport-overlay`. Answer the four TEST-STRATEGY questions per task; check the
R11 property and its mutants, the no-timed-read rule (grep -a `setInterval\|setTimeout` under `components/overlay`,
justify each), `onHeartbeat` only in the transport, no design fetching/timing/logging/linking, the bridge flags absent
from every deploy workflow, every Sequencing note honoured, seazn-hosted notes sent for T2/T4/T7/T7b (non-blocking under
R53; T4's rides Sequencing 6), each owner ruling R20–R31 implemented in the step Sequencing 9 places it (R25 T1 9a, R24
T1 9b with `LOGO_WATERMARK_OPACITY === 0.65`, R20 T2 Step 8 with the core's backdrop per host (I-1's frame field and
cricket's panel dropped, R53), R21 T4 Step 5 with its differential row, R22/R23 T6a/T6b, R26 the preview card on exactly
the OBS tab and the club page, R27 no timing control and no stored override with `overlayDelayDefaultMs(court)` the only
source, R28 as amended by R63, T2 Step 8b's two lines in 4 locales with the FAQ following, R29 the roster nudge on every
roster-write site and the rotation switch with J1–J4 and `sponsors-edge-cases` E3 green, R31 Camera only and the phone
key UI unchanged in the diff), root's three conditions of 2026-11-30 ((a) the title strings and
`STALE_AFTER_MS`/`ALIVE_EVERY_MS` unchanged on every host, `overlay-health.ts` changed only by T4b's two card words and
queue (R61) and the only title writer, `title-protocol.test.tsx` green; (b) as R31 above; (c) every migration number the
next free on `origin/main` at dispatch (R61: after the airtime server PR's), re-read before each dispatch and at each
Step 0), every review-6 item closed (I6-1 the per-file work list, its sweeps withdrawn in round 22; I6-2 the four
files, the `template-registry` importer list and the `:99-141` range; m6-1 the fenced second filter; m6-2 the
event-keyed fake; m6-3 the refund's count of 2; m6-4 the nudge never gated on publishing; m6-5 the three sweep counts;
m6-6 `gallerySponsorPlan`'s `cards`; m6-7 the R31 keep-pin and `:300-322`; m6-8 withdrawn; m6-9 `:1166` owned by T7;
m6-10 `origin/main` at every Step 0), every review-5 item closed where this plan places it (I5-1 the bridge client's
recreate and E0's rejoin; I5-2 the rotation switch's call site and the 56-file sweep classified in the ledger; I5-3
`sponsors_changed` reaching no pad or match centre, both halves tested; I5-4 every listed test file edited by the task
that breaks it; I5-5 withdrawn (round 22); I5-6 the club page's sample sponsors, sample note and
re-valued subline; I5-7 T7 and T7b — and m5-10's T5b — built and reviewed on Opus), no owner hold left in the plan, one
token mint with its per-host first and re-mint rows (I-4), every e2e premise of T2 Step 0b's list moved (I-3), no
pending or skipped test left in the swept files (grep -a `\.todo(\|\.skip(`), Stage A 4b on `main` and T2 Step 9 green
per host, the T5b consumer owed by name in the E2E ledger, PR body listing F1–F18 (F18 adopted by the spec), and R40
(rounds 9–14) — every row of the Calls' R40 table proven in the task it names, through the real path, with its pair and
count; the retract guard (round 11's rule: ledger ids never forgotten, position ids forgotten only on a fall, pulls
gated per source, the stale drop, the fold bounded at its key, baselines that survive a fallback mount, and round 12's
sticky last-good faces) killed on every surface (T3 Step 5), on `host=phone` and the browser host; every loader mark
site reached by its own row and killed by its own mutant (T3 `load-fell-back.test.ts`, L1–L8); a kept item drawn and
recorded in full across a fallback, and a real undo still pulling it (T3 C4 and RP11, T4, T6b); the forty attempted
breaks of review-7, review-8, review-9 and rounds 11–14 each green (row 40 once the Correct gate is open), accepted by
name and pinned (rows 30, 32, 38 and 39; T3 E4 and C6) or skip-rare and pinned (row 20, T5 BP5); what P17 (a)–(c)'s
first runs and T3 Step 2's today-run showed recorded in the ledger (they were reads); no `sync` site without `read`; no
ledger id ever leaving `seen` (T3's forget-ledger mutant killed); every `log.warn`/`log.error` on the overlay read path
classified against rule 4's table (T3 Step 3, pasted); every review-7 item closed where this plan places it (r7-I1
T4's migration step; r7-I2 and r7-I3 the rule;
r7-I4 the harness seam, mint and clock; r7-I5 and P23 T4's mutants; r7-I6 T9 (d)'s clock; r7-m1–r7-m12); every review-8
item closed where this plan places it (r8-I1–r8-I3 the round-11 rule, T3; r8-I4 T9 (d)'s clock, anchored on the
zero-delay page (the phone page since round 13) with measured push lag; r8-m1 T2's `seedLastSeq` and S5–S6; r8-m2 RP6's
per-door key; r8-m3 `settle()`'s zero advance; r8-m4 every row named; r8-m5 `readKey`'s hook row and mutant; r8-m6 Step
2's expectations and the killers; r8-m7 the toss's null on a cricket fallback; r8-m8 BP4–BP5; r8-m9 A4's pair and RP10;
r8-m10 T7b's re-pins; r8-m11 the `liveDeps` grep over all of `apps/web/src`, and `openapi.ts:372` left as it is); every
review-9 item closed where this plan places it (r9-I1 the sticky last-good faces, Calls R40 rule 3, T3 C4/SF1–SF5/RP11,
T4's fallback airing row and title lockup, T5 BP8, T6b's faces rows; r9-I2 T3's L1–L8 and the nine mark mutants, with
"fold ⇒ all four unknown" mutated; r9-m1 `readKey`'s unknown-source half, K2; r9-m2 rule 3's statement and C6; r9-m3 row
30 pinned by E4, row 39 under "Found, not fixed"; r9-m4 `load-bounded-fold` moving the row; r9-m5 T9 (d)'s `M_out`;
r9-m6 H1; r9-m7 row 38; r9-m8 the comment hit classified "not a site", the cache key wording, the bound's cost and
multi-day number; the groups plan's `:366` credit nit is that plan's); `stageRead(d, sportKey)` and both arms taking
`sportKey` (the groups plan's P26); the phone's assignment rows (T4, T9 (a)); R56 (round 14): a corrected event the same
moment through `correctionRootOf` at every key (the window, the break and sponsor-assignment key, `decidedSeq`), proven
by T3's block I, LC1–LC8, CP0–CP5 and RP13–RP14 and killed by their mutants (the gate met (#1333 merged `30c1dd8713`));
R58 (round 15): a kind-changing correction never re-airs (I6a–I6c, killed by the kind-keyed mutant), with the PR body
citing R58 (Q12) as the owner's ruling and naming round 14's withdrawn call; R57 (round 14): every on-stream sponsor's
logo preloaded (T4 PL0–PL4 and the throttled phone e2e); R53 (round 13): every e2e and real-path proof in T2–T9 runs on
`host=phone` first, every compositor-only test is labelled compositor (dormant path) with a phone row wherever the
behaviour applies on a phone, and the dropped compositor-only steps (T4 Step 0, T6b Step 2a with `frame.sceneBackdrop`,
T9 Step 7's compositor half) are absent from the diff; the void race's source label under "Found, not fixed"; no capture
record line written with `overlayUrl` or a `key=`; T4/T7/T7b numbered "next free at dispatch" (R61), re-read before each
dispatch and at each Step 0. Findings written to disk beside this plan.

---

## Self-review

1. **Spec coverage:** G1 → T6a/T6b; G2 → T1; G3 → T1 (+T4 lockup/chip); G4 → T1 + T7; G5 → T2; G6 → T4; R7 → T3/T6b; R9
   → T3/T6b; R10/R11 → T3/T4/T6b; R13 → T2 (+T6b); R14 → T1 Step 9b (every design); R15 → today's bug is already
   top-left (no change); R16 → T6b Step 2; R17 → T2, T4; R18 → T5 (cricket) + T5b (group 2, wire only); R19 → the group
   2 design plan (not this one); R20 → T2 Step 8 (+ T6b's I-1 rows; Step 2a dropped, R53); R21 → T4 Step 5; R22 →
   T6a/T6b; R23 → T6b; R24 → T1 Step 9b; R25 → T1 Step 9a (+T6a's no-timer); R26 → T7; R27 → T7 (controls) + T7b (data);
   R28 (the Reconnecting line by host, I-2), amended by R63 → T2 Step 8b; R62 (every overlay word in the org's language)
   → Global Constraints, T6a Step 5b, T6b Step 4b, T9 Step 5b; R29 (G-1/F15) → T2 Step 5a, proven by
   `sponsor-stream-matrix` J1–J4, and applied to the rotation switch (I5-2), proven by `sponsors-edge-cases` E3; the
   nudge's own event (I5-3) → T2 Step 5a; the mock's club page (I5-6) → T7; R31 (keep Camera only) → no task, held by
   T7's Do NOT touch and its keep-pin (root's condition (b)); root's condition (a), the title protocol → Global
   Constraints, T2's brief and its guard test; root's condition (c), migration numbers → Sequencing 7; R33–R39 → the
   groups plan (no file here); R40 (undo) → the Calls' R40 table: T2 Step 1 + Step 5a, T3 Step 1a (the retract guard),
   T4 Step 1, T5 Step 1, T6b Step 5, T9 Step 1 (d) — the groups plans' own effects ride the same guard: a synthetic card
   registers as a position producer in T3's `POSITION_OF` (Calls, R40 rule 2's registration), and a ledger-keyed card
   registers nothing; R51 (the side label) → the groups plan's G2b (C17), which cricket's strip follows (T6a); R50 (the
   designs import boundary) → T1 Step 8a; R53 (the phone is the primary host) → Global Constraints and each task's host
   order, T2–T9 (round 13); R54/R55 (the atomic Correct) → its own PR, `fix/atomic-correct`, outside this plan, which
   gated T3's Correct rows (T3 Step 0; met, #1333 merged `30c1dd8713`, link `replaces_event_id`); R56 (a corrected event
   is the same moment) → Calls R40 rule 9, T3 (block I, LC1–LC8, RP13–RP14); R58 (a kind-changing correction never
   re-airs) → rule 9's slot ids and the sponsor break's frozen kind, T3 I6a–I6c, I9, CP0–CP3, LC6, MS1–MS3 and Step 5's
   R58 mutants (round 15); R60 and R60a (a correction's new break, and minor → major, airs once with its own assignment;
   same-size and major → minor stay frozen) → rule 9, T3 I8a/I8b, CP3/CP4/CP5, LC7/LC8 and T4's correction row (round
   16); R61 (airtime's server half first, its emitter here) → Global Constraints' numbering and phone-airing lines,
   Sequencing, T4b, and the phone rows of T4 and T9 (round 16); T1 as built (`c0641de714`) → T2's hook wording and
   hookless guard, T3's m2 mutants, T7 Step 6b; R57 (sponsor logos preloaded) → T4 (PL0–PL4, Step 7b, the phone e2e);
   §6.6 → T5; §6.9 → T4/T6a/T6b; §7 → each task + T9; C1–C5 → T4, T7, T3, T2, prerequisites. **Not placed:** a
   half-time/period-end title banner beyond what each engine declares as `major` (T4 covers it generically); group 1
   data (R18: it rides in the group 1 design plan); **group 3 — chess/boardgame, carrom, generic — is NOT in this plan
   (R30, owner 2026-11-30: design A per mock `g3o29e05`, carrom's engine-declared breaks, its own plan), and neither is
   R32 (no clock is drawn for over-the-board chess, ever), which refines R30 for that plan.** **Sponsor airtime on phone
   streams is now placed (R61, round 16):** its server half is root's early PR on `main`, outside this plan; its page
   emitter is T4b; and its phone half is root's capture PR #82.
2. **Step scan:** each code step names signature, file and pinned values; bodies only for the phase rules and the
   title claim.
3. **Type consistency:** `OverlayHost`, `OnAirItem` (incl. `batter-card`), `BREAK_ITEM_KINDS`, `SportDesign.draws`
   / `overCard` / `sceneCardSafeArea` / `sponsorSlots` / `lockupBox`, `OVER_CARD_HOLD_MS`, `INNINGS_CARD_HOLD_MS`,
   `BATTER_CARD_HOLD_MS`, `SPONSOR_STYLE_BY_TIER`, `SPONSOR_HOLD_MS_BY_SIZE`, `SponsorSource`, `titleSponsorOf`,
   `cricketInningsBreak`, `OverlayCricketBatter.order`, `OverlayCricketLive.inningsIndex`, `inningsCardMoment`,
   `batterCardMoment`, `lowerBatterCardBaseline`, `e2eBridgeTransport`, `FIXTURE_CHANGED_EVENT`, `E2E_BRIDGE_HEARD_EVENT`, `KEEPALIVE_MS`,
   `sceneBackdropFor`, `SceneBackdrop`, `reconnectingFeedFor`,
   `OverlayFrame.reconnectingFeed`, `mintOverlayToken`, `E2E_BRIDGE_RETRY_MS`, `PUSH_STEP_MS`,
   `BATTER_CARD_BASELINE_NONE`, `OverlayMoment.batterOrder`, `LOGO_WATERMARK_OPACITY`, `initialSurname`, `serveIdsOf`,
   `serveOf`, `OverlayLiveData.serve`, `nudgeSponsorOverlays`, `sponsorsMessage`, `SPONSORS_CHANGED_EVENT`
   (`"sponsors_changed"`; `FixtureUpdateReason` stays unwidened), `PREVIEW_CHIPS`, `overlay-preview-card`,
   `overlay-preview-sponsors`, `overlay-preview-sample`, `CLUB_PREVIEW_SPONSORS`, `streaming.club.preview.sample`,
   `overlay.scene.reconnecting.scoreLine`, `PositionProducer`, `OverlayMoment.retractBy`, `MomentQueueState.retractBy`,
   `MomentRead` (round 11: `{ lastSeq, known, positions }`, no `ledger`, no `known: false` arm), `stageRead`,
   `isProvenUndone` (round 11: the position test only, `by` required), `POSITION_OF`, `OverlaySource`,
   `OverlayLiveData.fellBack`, `CachedOverlay.fellBack`, `OverlayMoment.source`, `momentSource`, `StageBaselines`,
   `nextBaselines`, `StageFaces`, `nextFaces`, `FrameInputs.faces`, `OverlayFrame.faces`, `stageRead(d, sportKey)`,
   `cricketInningsBreak.target`, `seedLastSeq`, `readKey`, `TOSS_ABSENT`, `lowerClosedOverBaseline`, the `sync`
   action's `read`, the core's `liveDeps`, `_live-harness.ts`, `data-onair`, `data-onair-phase`,
   `undo-retract.test.ts`, `position-producers.test.ts`, `stage-baselines.test.ts`,
   `use-moment-queue-read-key.test.ts`, `stage-faces.test.ts`, `load-bounded-fold.test.ts`, `load-fell-back.test.ts`,
   `build-frame-title.test.ts`, `overlay-stage-undo-moments.test.tsx`,
   `undo-proof-of-play.test.ts`, round 15's `momentRule`, `OverlayMoment.slot`, `BreakOpened.corrected`,
   `moment-slots.test.ts` and `sponsor-plan-corrected.test.ts`, and round 14's
   `correctionRootOf`, `RecentEvent.rootSeq`, `faceKey`,
   `useSponsorLogoPreload`, round 16's `useStageElement`, `StageSource`, `expandDesigns`, `SponsorAiringSink`,
   `consoleSink`, `phoneSink`, `overlay-airing-report.ts`, `sponsor-airtime-phone.spec.ts`,
   `load-corrected-root.test.ts`, `sponsor-logo-preload.test.tsx` and
   `sponsor-logo-preload.spec.ts` are spelled the same everywhere. **For the groups plans (round 11):** the names they
   consume are unchanged (`isProvenUndone`, `stageRead`, `MomentRead`, `retractBy`, `TOSS_ABSENT`, `readKey`), but
   `MomentRead`'s shape and `isProvenUndone`'s meaning changed. A groups-plan row that relied on round 10's ledger
   branch, a re-entry killed by `isProvenUndone → true`, is now killed by T3's forget-ledger mutant. And a position arm
   (G1's generic toss) is nulled by `stageRead` on its source's fallback, so the arm itself answers only the
   known-source value. **Round 12, for the groups plans:** `stageRead(d, sportKey)` and both arm functions take the
   page's `sportKey` already (P26), so G1 replaces `POSITION_OF.toss` without changing T3's signature, and G1's own
   mutant "`stageRead` ignoring `sportKey`" is that parameter's proof. `readKey`'s value gained the unknown sources;
   callers that only compare keys are unaffected. Any card whose face is read from the frame reads it from
   `frame.faces`, never `frame.live` (Calls R40 rule 3, the interface choice), which binds the groups plans' period
   cards. Group 3's plan owes a round on the round-11 contract (round 12 premises; routed). **Round 14, for the groups
   plans (R56):** `correctionRootOf` (`server/overlay/recent.ts`, in the loader) is the ONE root function. Every
   ledger seq a key is minted from goes through it where the key is minted: the window's `rootSeq` (so `momentsFor`'s
   ids, goal, BOARD and GAME WON included), the natural breaks' seq (so the sponsor-assignment key), and G2's
   `decidedSeq` (so MATCH WON). T3 proves the function on cricket (LC1–LC8); each groups plan proves its own wiring.
   **Round 15 (R58):** a ledger moment's id is `${rootSeq}:${slot}`, the slot declared beside each rule with
   `momentRule(slot, …)` (the groups plans declare theirs: `outcome` for MATCH WON/DRAW/TIED, a milestone its own); a
   position moment may carry a root in `seq` and a `slot` (carrom's BOARD n, I9); a corrected break keeps its root's
   first break kind in `planSponsors`.
4. **Review Focus:** five lines, each with its test in T2, T3, T4, T5, T6a, T6b or T9.
5. **Proportion:** signatures, test names and pinned values; no function bodies.
