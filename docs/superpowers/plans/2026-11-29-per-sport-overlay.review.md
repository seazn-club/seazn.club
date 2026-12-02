# Review: per-sport overlay implementation plan

Date: 2026-11-29 · Reviewer: `reviewer` (read-only plan review, before dispatch)
Plan: `docs/superpowers/plans/2026-11-29-per-sport-overlay.md` (cited as `L<n>`)
Spec: `docs/superpowers/specs/2026-11-29-per-sport-overlay-design.md` (cited as `spec §`)
Code read at the Stage A worktree `stage-a-web`, HEAD `4d4f73c248` (the plan pinned `ff5914437e`; two Stage A commits
since then touch `panel.tsx`, `phone-tab*.tsx`, `stream-settings.ts`, the four `ui.json`). Code paths below are relative
to `apps/web/src/` unless they start with `apps/`, `db/`, `docs/`, `scripts/` or `.github/`.

**Verdict: Needs fixes.** Two critical gaps (no realtime in CI e2e once every poll is removed; a one-hour realtime
token that is never re-minted) would leave the wave's e2e and seam proof unable to pass in CI and multi-hour streams
frozen. Several interfaces do not line up (registry half-delete, `SportDesign` boxes, `breakOrder` vs `innings-card`).

Counts: **Critical 2 · Important 21 · Minor 20.** Pins: **100 checked, 2 wrong, 2 drifted** (see the end).

---

## 1. Spec compliance (coverage map)

| Spec item | Task / plan line | Verdict |
|---|---|---|
| R1 cricket only | T6a/T6b (L578-631) | covered |
| R2 spike look | T6a Step 3 (L599-600) | covered, but the spike file (capture repo `spike/phone-overlay`, `overlay-spike.html`) is never cited; only mock v4 is (Minor M19) |
| R3 one design `default`, picker goes | T1 (L227), T7 (L653) | covered |
| R4 ten sports keep the bug | T1 (L255-257) | covered |
| R5 layout A at v4 size | Batch 3 shared (L568-576) | covered |
| R6 flush bottom, safe inset | L36-37, T6a | covered (visual only) |
| R7 ball chips + over card | T6a (L595-596), T6b (L620), T3 | covered; double beat undecided (I4) |
| R8 SEAZN LIVE transparent | T6a (L597) | covered |
| R9 match tag on load / over end / innings break | T3 (L410-412, L441-442), T6b | covered |
| R10 tier prominence | T4, T6b | covered; title-claim recording undecided (I7) |
| R11 gold after over card | T3 (L430-433) | covered; property has weak teeth (I5) |
| R12 approach B | T1 | covered |
| R13 match screens every host | T2 (L333-337), T6b Step 2 | covered; opaque backdrop consequence undecided (I12) |
| G1-G6 | self-review L741-745 | covered |
| C1 style from tier; CHECKs; readers swept | T4 | covered; sweep misses two e2e files (I9) |
| C2 theme_id goes | T7 + F1/F7 | covered |
| C3 sequencing details | T3 | covered; "on presented data" untested (M17) |
| C4 keyless / relay grant | T2 (L338-343) + F4 | covered; keyless-but-entitled path has no test (M17 note) |
| C5 Stage A first | L22-25 | covered |
| §9 Q1 lockup writes nothing | T4 (L489 "draws only") | no test that it writes nothing (M13) |
| §9 Q2 who airs | T4 (L491-492) | covered; departures need owner (I19) |
| §10 corrections (all nine) | F1-F12 (L76-89) | every one mapped to a task |
| §6.5 "several partners rotate within one break" | NOT built (L106-108) | plan-made departure from an owner-approved row (I19) |
| §3 "no links, pop-ups, audio, autoplay, navigation" | absent from Global Constraints and every design test | gap (M10) |

Deviations the plan records (L94-111): `phase` as `in/hold/out`, `msg` for `dict`, match tag as a frame field,
`overCardHoldMs`/`carouselSlot` on `SportDesign`, state-derived batter card, partners not rotated, title claim yields
to an operator choice. The first four are harmless. The batter card (I20), the partner rotation and the title claim
(I19) change owner-visible behaviour and need the owner, not only a PR-body line.

## 2. Strengths (load-bearing only)

- The false-premise table is real: F1, F2, F6, F7, F9, F10, F11, F12 pins all verified against the tree.
- Sequencing notes 1-7 (L113-136) name the forced cross-task edits, which is where waves usually collide.
- Expected values come from the engine (T5 L548-551) and from exported constants (T3 L423-424), and each task
  names a guard to mutate.

---

## 3. Issues

### Critical

**C1. CI e2e has no realtime, and T2 removes every poll** (L301-319, L379-381, L451, L518-520, L714-727).
CI's e2e server runs against `NEXT_PUBLIC_SUPABASE_URL: "https://stub.supabase.co"` with the comment "No real Supabase
call rides on it in e2e" and "the overlay stays on poll" (`.github/workflows/e2e.yml:865-870`;
`apps/web/e2e/realtime-propagation-kit.ts:66-72,253`). After T2 the browser and compositor hosts read once (connect
rejects, `use-overlay-live.ts:170-173`) and never again. Every e2e that scores while an overlay is open —
`stream-overlay.spec.ts`, `overlay-compositor.spec.ts`, `sponsors-edge-cases.spec.ts`,
`walkthrough/sponsor-stream-matrix.spec.ts` and T9's seam walkthrough — then sees no update in CI. Locally the same
specs may pass against staging realtime, a false green. Because e2e runs only on push to `main`, the red appears after
merge. The plan never mentions it.
*Fix:* make it T2's Step 0 decision, before any task removes a poll. Either run a real realtime endpoint in the e2e
job, or have the e2e drive the real `changed` path through a non-production hook. Then set `E2E_REQUIRE_REALTIME=1`
on the overlay specs so "no realtime" fails loudly instead of timing out.

**C2. The realtime token lasts one hour and is never re-minted; T2 removes the polls that hid this**
(L301-302, L320-327).
`mintPublicFixtureToken(fixtureId, ttlSeconds = 3600)` (`lib/realtime.ts:539-543`). `connectOverlayChannel` fetches it
once and calls `setAuth` once per connect (`live/overlay-live-transport.ts:27-31`). The channel's own rejoin reuses
that token. Nothing in `live/` or `lib/supabase-browser.ts` refreshes it. Today the compositor's 5 s poll and OBS's
15/60 s poll keep the score moving after the channel dies. After T2, if Realtime closes a private channel on token
expiry, every non-phone host freezes about an hour in: a T20 runs ~3 h, an ODI ~8 h. I did not run this. Confirm how
Supabase Realtime treats an expired `setAuth` JWT before T2 is dispatched.
*Fix:* T2 re-mints before expiry, or on `left`/rejoin, inside the transport, which must stay the only `onHeartbeat`
caller. Add a fake-clock test: a session longer than the TTL keeps receiving `changed` and makes no timed read.

### Important

**I1. T1's "stored half stays, inert" does not compile and is not inert** (L115-119, L191-195).
T1 drops `defaultTemplateFor` and the `bar` entry but keeps `resolveTemplate*`. `resolveTemplate` calls
`defaultTemplateFor(sportKey)` (`components/overlay/template-registry.ts:192-193`). `TemplateId` stays `"bar"|"bug"`
(`:51`), so `OVERLAY_TEMPLATES: Record<TemplateId, …>` (`:89`) no longer type-checks. If it is forced through,
`defaultTemplateFor("cricket")` returns `"bar"` (`:136-137`) and `registry["bar"]` is undefined. `.id` then throws in
`server/usecases/stream-sessions/job-facts.ts:79` (the compositor URL of every cricket session) and in
`server/usecases/capture-phone.ts:217` until T7. T1's scoped verify runs only overlay tests, so CI's typecheck is the
first to see it.
*Fix:* in T1, narrow `TemplateId` to `"bug"` and make `defaultTemplateFor` return `"bug"` (or keep a stored-only `bar`
entry) until T7. Add the job-facts and capture-phone tests to T1's Step 5.

**I2. `SportDesign` lacks the boxes the core decides with; T8 consumes boxes nobody produces** (L226-232, L700).
Today the core derives `cardRegion` from `template.sceneCardSafeArea`. That decides `showMatchCard`, which gates the
toss (`stageIncoming` input) and `holdSponsors`, a proof-of-play timing rule. The core also derives
`carouselRegion`/`showCarousel` from `sponsorSlots.banner` (`components/overlay/overlay-stage.tsx:278,298,307-310,332,344`).
T1's `SportDesign` declares only `carouselSlot`. T8 says the gallery's safe-area checks "read the design's declared
boxes", which do not exist. The geometry sweeps `brand-badge.test.tsx:86-109`, `sponsor-card.test.tsx:177-255` and
`overlay-gallery-sponsor.test.tsx:69,109` lose their source and cannot extend to the cricket design.
*Fix:* `SportDesign` declares `sceneCardSafeArea`, `sponsorSlots: Record<SponsorStyle, CanvasBox>` (plus the lockup
box from T4). The core reads them, and the geometry sweeps iterate `designFor` over every sport, counted.

**I3. `breakOrder` omits `"innings-card"`, and the innings-closing over has no order** (L211, L229, L235, L408,
L584, L427-429).
`queueRank` = `breakOrder` index + 1. Both designs declare `["over-card","sponsor"]`, so an innings card gets
`indexOf = -1`, rank 0, and silently sorts as a score moment. The ball that completes the 20th over closes the
innings in every full-length T20 first innings. That one event raises an over card, an innings card and the
innings-break sponsor (the major break wins over the minor). No task states their order and no test covers it.
*Fix:* cricket `breakOrder: ["over-card","innings-card","sponsor"]`. Add a guard test that every design's
`breakOrder` is a permutation of `BreakItemKind` (counted; empty case first), and make `queueRank` refuse an
undeclared kind by name. Add T3 test `the over that closes the innings: over card, innings card, title banner`.

**I4. The over card's double beat is never decided** (L407, L425-426).
`endOfOverMoment` returns `doubleBeat`: two beats of `END_OF_OVER_HOLD_MS`, folding out and in between
(`lib/overlay-end-of-over.ts:61-89`). The plan widens the return type and says "hold 5 s" but never says whether
cricket keeps two beats (≈10 s plus folds, sponsor later). Test L425-426 (`holdAt→outAt === OVER_CARD_HOLD_MS; sponsor
inAt >= overCard.outAt + F`) is ambiguous about which beat.
*Fix:* decide (spec §6.3 reads as one 5 s hold) and pin the beat count per design in T3.

**I5. The R11 property can pass on the unmodified tree, and no listed mutant targets it** (L430-433, L449-450,
L264).
Today the end-of-over card is a score-priority moment. The queue keeps every score moment ahead of every sponsor
(`components/overlay/moment-queue.ts:16-20,155-157`), `stageIncoming` emits the end-of-over before cards
(`lib/overlay-incoming.ts:52`), and `current` is single. So "no sponsor current while an over card is queued or
current" likely holds before T3, contradicting Step 2's "expect FAIL". The alphabet treats `sponsor` as an
independent step, so the generator never produces the realistic case: one break raising an over card and a sponsor
in ONE enqueue, in either order. The two mutants listed (slot-open restamp, `queueRank` → 0) do not attack R11.
*Fix:* generate breaks that enqueue {over card, sponsor} together in both orders. Mutate the partition (sponsor rank
≤ over-card rank) and `promote`'s head choice one at a time; the property must die. Label which Step 1 tests are
characterisation pins rather than failing tests.

**I6. The innings moment's identity breaks the seq-based rules** (L541-542, L432).
"Identity by closed-innings count" makes `seq` a count (1, 2), not a ledger seq. The R11 property compares
"earlier-or-same seq". The sponsor's id is `${seq}:sponsor.innings_break` on the LEDGER seq. `sync` forgets ids absent
from the live window (`moment-queue.ts:236-240`). The mount baseline filters by ledger seq
(`lib/overlay-incoming.ts:51`).
*Fix:* seq = the ledger seq of the event that closed the innings; `kind` already distinguishes it.

**I7. How a title claim is recorded is undecided, and it can skew the minor rotation** (L111, L491-492).
Rotation assignments consume an org-wide `position` (`lib/sponsor-plan.ts:341-343`; V492: unique
`(org_id, position)`, CHECK `position_iff_rotation`, `db/migration/deltas/V492__sponsor_rotation.sql:99-102`).
Recorded as `rotation`, a title-claimed major advances `position` and shifts the 3/2/1/1 cycle the plan says is
"unchanged". Recorded as `operator`, the report says an operator chose it. A new source needs both CHECKs and the
`RelayAiring.source` enum (`server/api-v1/schemas/streaming.ts:605`).
*Fix:* decide the `source`/`position` of a title claim. Test that the minors' cycle across a title-claimed major
matches the cycle without it.

**I8. Estimating an airing's end from `sponsor_assignments.hold_ms` breaks when the join finds nothing**
(L465-466, L506-507).
`sponsor_airings.fixture_id` is nullable `on delete set null` (`V492:122`). Assignments are deleted on undo
(`server/sponsors/assign.ts:184`). A missing join gives a NULL hold. PG `least()` ignores NULL, so `closeOpenAirings`
sets `ended_at` to the session end (`server/sponsors/airings.ts:235-245`), and the whole session counts as on air.
`sponsor_assignments` is FORCE RLS tenant (`V492:109-111`). I could not verify the role `closeOpenAirings` runs under
(`server/usecases/stream-sessions/persist.ts:165`); if it is not the tenant, every join is empty.
*Fix:* estimate the hold from the airing's own `break_kind` size (or keep a declared fallback). Test "an airing whose
assignment was undone closes at its hold, never at session end".

**I9. T4's sweep misses two e2e files that import the deleted table** (L474-481, L518-520).
`e2e/overlay-compositor.spec.ts:54,1467` and `e2e/stream-overlay.spec.ts:38,2064,2145,2255` import
`SPONSOR_STYLE_BY_SIZE`. Neither is in T4's sweep or its e2e step, and e2e runs only on push to `main`.
*Fix:* add both to the sweep and run them singly in T4 Step 7.

**I10. Compositor programme-phase fallback B goes stale** (L295-298).
`useProgrammePhase` falls back to `received.snapshot.programmePhase` (`components/overlay/overlay-stage.tsx:225`;
`components/overlay/use-programme-phase.ts:1-5`), which the 5 s poll refreshed. A heartbeat's phase change publishes
no realtime message (`FixtureUpdateReason = "event"|"finalize"|"schedule"`, `lib/realtime.ts:127`; nothing in
`server/usecases/stream-sessions/heartbeat.ts`). After T2, fallback B moves only on a score change. L297 says only that
the loopback is untouched.
*Fix:* broadcast a fixture nudge on a recorded programme-phase change, or accept it explicitly and include it in the
seazn-hosted recommendation. Test either way.

**I11. `useOverlayLive`'s effect keys are not specified for the new target** (L322-325).
Stage A keys on `[fixtureId, overlayKey]` (`live/use-overlay-live.ts:183`). T2 adds `host` and an object
`relay: {sid, st}`. Keyed on the object, every render reconnects: a token mint and an `onHeartbeat` re-set each time.
Not keyed, a changed relay never reconnects.
*Fix:* key on `host`, `relay?.sid` and `relay?.st`. Test: re-render with an equal new `relay` literal and `connect`
is called once.

**I12. Reconnecting and Starting draw an OPAQUE full-canvas backdrop on hosts whose camera is fine**
(L333-337, L60-64).
`OverlaySceneBackdrop` is "the opaque night backdrop … across the whole canvas" (`components/overlay/overlay-scene.tsx:77-81`).
On the compositor that covers lost video. On OBS, YoloBox and the phone, T2's `stale + channel !== "none"` →
Reconnecting covers a working camera picture after a 20 s socket stall. On the phone it is the phone's own camera.
R13 asks for the screens; no one has decided whether the backdrop draws on these hosts.
*Fix:* put the question to the owner before T2. Pin the answer with a render test per host.

**I13. Phase and channel wiring is tested only in the pure function, and the token URL on separate ends**
(L348-353, L359-364, L377).
The core could pass a constant `channel` and every listed test would stay green (AGENTS.md class 1). The client's
`realtimeTokenPath(…, relay)` and the route's parse of `sid`/`st` are tested apart. If `overlayEarnsRealtime` reuses
`phoneDoorOpen`, it requires `host=phone` (`server/overlay/overlay-access.ts:38-40`). The phone's token URL carries no
`host` today, so the phone would silently lose realtime.
*Fix:* a core render test with fake deps (connect rejects → after `STALE_AFTER_MS` the title is stale and the scene is
null; joined then left → Reconnecting). Route tests fed the exact URLs `realtimeTokenPath` builds for each host.

**I14. T9's seam walkthrough cannot see what it asserts** (L714-721).
(a) It scores to the end of over 1 and THEN opens the page. The mount baseline suppresses everything already in
`recent` (`components/overlay/overlay-stage.tsx:271-272`; Review Focus 1), so no over card airs. Open the page
mid-over, then score the last ball.
(b) Under frequency `normal` the first eligible minor break is the 3rd (`lib/sponsor-plan.ts:179-185`). Over 1 gets no
gold airing unless the seed sets `busy`.
(c) The phone repeat on the same fixture finds the browser run's assignment row (pkey `(fixture_id, moment_id)`,
`V492:99`), so "zero rows" fails. Use a second fixture.
(d) It never proves the compositor's proof of play (console `SIGNAL_SPONSOR_START` → heartbeat → `sponsor_airings`)
with the new timing and a partner `chip`. That path T3, T4 and the airings change all touch.
*Fix:* all four. For (d), drive the heartbeat route with the line the page logged.

**I15. T9 Step 2's smoke assertion cannot run in that runner** (L722-723).
`scripts/smoke/suites/streamOverlay.ts` is HTTP-only (no browser), and `document.title` is set client-side.
*Fix:* move the title assertion to e2e; the smoke keeps status, `data-design` and the root testid.

**I16. The regression oracle is invalidated by later tasks** (L248-250, L274-276, L724).
The T1 baseline includes a football Result slate on a browser host. After T2, a page that mounts on an ended fixture is
"already held" and shows the opaque Final scene (L335). A live football clock and the elapsed badge tick, so pixel
identity needs a frozen clock. T4 adds the title lockup to the bug when a title sponsor exists. T9 Step 3's
"identical" cannot hold, which invites a weakened compare.
*Fix:* baseline states with no sponsors and a paused clock. State the expected Result→Final change and capture it
separately.

**I17. T6a switches cricket to its design before T6b draws half of it** (L583-584, L610-611, L625-627).
Between T6a and T6b, cricket has no over card, toss, scenes or sponsor looks. T6b may block on the unapproved mock. In
that window the core still airs sponsor moments, and the compositor logs `SIGNAL_SPONSOR_START` for cards nothing
draws.
*Fix:* switch the table entry in T6b's last step, or fall back to the legacy drawings for anything the cricket design
does not draw. Add a guard test: every design draws every `SponsorStyle` and every `OnAirItem` kind (counted).

**I18. T4's `TitleLockup` needs a string key that only T6a adds** (L489, L509, L588-589).
`overlay.sponsor.presentedBy` "PRESENTED BY" is added in T6a, yet T4 renders the lockup in the legacy bug. T4 would
hardcode English or red `lib/__tests__/overlay-dict-coverage.test.ts`.
*Fix:* add the key in T4, in 4 locales, with `i18n:gen-keys`.

**I19. Three plan-made departures from owner-approved text need the owner before dispatch** (L106-108, L111, L80).
These are: partners not rotated within a break (spec §6.5 table, owner "Ok"); an operator choice outranking the title's
"first claim on every major break"; and `RESULT_TO_FINAL_MS`, already marked owed. Each reason is sound, but a
PR-body line is not a ruling (AGENTS.md class 17).
*Fix:* ask all three before T2 and T4.

**I20. The state-derived batter card has no defined trigger or limit** (L104-105, L621-622).
"A batter has balls 0" is true for BOTH openers at every innings start, and for a new non-striker possibly for a full
over. The card has no hold and toggles around every on-air item. Spec §6.3: "rises from the strip for a new batter".
*Fix:* define it: a batter id new since mount or the last wicket, shown once for N s or sequenced as an item. Test
the openers case.

**I21. Missing acceptance or do-not-touch lines** (AGENTS.md "five things").
`Acceptance:` lines are absent from T3, T4, T5, T6a, T6b, T7, T8 and T9 (only T1 L283 and T2 L384 have one).
`Do NOT touch` is absent from T6b, T8 and T9. Paths and scoped verifies are present for all. The output cap is global
(L174) and must be restated in each dispatch (L155).
*Fix:* add one acceptance line per task naming its RULES rows and counts, and a do-not-touch line for T6b, T8 and T9.

### Minor

- **M1** T4 Step 7 (L519-520) leaves the sponsors smoke runner open. Its only importer is the full smoke
  `scripts/smoke/main.ts:775`, which house rules forbid locally. Add a `SMOKE_ONLY` key, or leave it to CI.
- **M2** Type mismatches:
  - `usePresentationDelay(latest: {data: T; receivedAt: number})` (L326) takes a non-null value, but `useOverlayLive`
    returns nullable `data`/`receivedAt` (L325). There is no read at mount, so `initial` must seed the buffer; say how.
  - `onAirOf(…, plan: SponsorPlan)` (L409) does not accept `data.sponsorPlan ?? null`.
  - `titleSponsorOf(plan: SponsorPlan)` (L488) is tested with null (L503).
  - `inningsBreakMoment` needs `closedInnings` and `since`, and no wire field in T5 (L539) carries them.
- **M3** Batch 3 (L574) says reuse `overlay.endOfOver.title`, but T6b adds `overlay.cricket.endOfOver` (L614). Pick
  one.
- **M4** T1 Step 6 (L275-276) says cricket "differs from bar baselines", but Step 0 captures cricket with
  `?style=bug` (L249). Cricket should be pixel-identical too, which is the stronger oracle.
- **M5** Parallelism is unstated. Batch 2 tasks share files: `core/build-frame.ts` (T1/T3/T4),
  `lib/overlay-incoming.ts` (T3/T5), `moment-queue-sponsor.test.ts` (T3/T4), `server/api-v1/openapi.ts` (T2/T5/T7).
  State "sequential within a batch".
- **M6** Sequencing 3 (L123-124) names only `gallery-matrix.ts`. T4 also edits T8's
  `app/admin/overlay-gallery/overlay-gallery.tsx:46-48`.
- **M7** T7 removes `overlay.themeId` from the public `StreamSessionCurrent`
  (`server/api-v1/schemas/streaming.ts:145-148`). Confirm its consumers (phone app, seazn-hosted) first. T7 Step 0
  messages seazn-hosted only.
- **M8** Health `drawn` fires when the read commits (`live/use-overlay-live.ts:185-188`). With the delay buffer the
  score paints `delayMs` later, so `ready`/`fresh` arrive early on delayed hosts. Harmless for OBS; state it.
- **M9** The T2 phase sweep's floor `>= 108` (L352) is far below the real product (2×4×3×3 + 4×3×3×5 = 252). Assert
  equality with the computed product so a dropped axis fails.
- **M10** Spec §3's "no links, pop-ups, audio, autoplay or navigation" is in no Global Constraint or design test. Add a
  per-design sweep (no `<a>`, `<audio>`, `<video>`, `window.open`), counted.
- **M11** T3's sequence tests are cricket-only. TEST-STRATEGY rule 6 owes one non-cricket sequence (e.g. volleyball
  `set_end` with the legacy `breakOrder`) or a one-line reason.
- **M12** The phase table lacks: the 59 999 / 60 000 boundary; ended → live after an undo of the winning ball
  (`endedForMs` must reset); mount-on-ended (L335).
- **M13** §9 Q1: no test that the title lockup logs no `SIGNAL_SPONSOR_*` line and writes no assignment.
- **M14** Model policy. T6a-T9 name `implementer-sonnet`/`reviewer-sonnet`. `docs/superpowers/RULES.md:43-49` says
  Implementer/Reviewer are Opus-minimum except the named exceptions (W2c, engine split, ESLint). The plan cites no
  authority for this wave; the orchestrator should cite the ruling it relies on.
- **M15** T9 "poll both locators every frame" (L718-719): Playwright polling can miss an overlap shorter than one poll
  interval. Use an in-page recorder (`requestAnimationFrame` or MutationObserver) that counts co-present frames.
- **M16** T9 "only what T1-T8 left owed" (L712) has no ledger. Each task's handback should list the e2e it left owed.
- **M17** C3 "sponsor lines follow presented (post-delay) time" has no test. Add one: under `delayMs`,
  `SIGNAL_SPONSOR_START` fires no earlier than `delayMs` after the break arrives. C4's keyless-but-entitled page
  earning realtime also has no test.
- **M18** `BRAND_BADGE_BOX` (`y 1022, h 44`, `template-registry.ts:237`) sits inside the 144 px cricket strip. T6a
  should say the cricket design omits the corner badge (SEAZN LIVE replaces it) and what happens to `matchElapsed`.
- **M19** Cite the spike file for T6a's animations (R2), not only mock v4.
- **M20** Pins (see the end): `scorecard-types.d.ts:106-120` and `overlay-preview.tsx:16` are imprecise.

---

## 4. Gap hunt (beyond the plan)

- **No realtime in CI** (C1) and the **token TTL** (C2) are the brief's largest misses. Both follow from "no timed
  reads" once the last fallback poll is removed.
- **Fallback B** (I10): an existing compositor path fed by the poll that T2 removes.
- **The core's layout decisions gate proof-of-play timing** (I2): `holdSponsors` follows `showMatchCard`, which follows
  the template's safe area.
- **The airing end estimate's join** (I8): a fail-open (NULL → whole session) that nothing tests.
- **Rotation `position` sharing** (I7): money-adjacent sponsor reporting.
- **Frequency gating** (I14 b): the seam proof would have chased a missing airing.
- **Tests that cannot fail**: the R11 property on today's queue (I5); the pure-only phase mutation (I13).
- **Unguarded assumptions**: `breakOrder` completeness (I3); every design drawing every style (I17).

## 5. The four questions

1. **Second call.**
   - Covered: a re-sent window (queue `seen`); a second fold of the same ledger (T5 L555); a second mount (baseline).
   - Gaps: a re-render with a new `relay` literal (I11); the over card's second beat (I4); a second title claim's
     effect on `position` (I7); the phone repeat on the same fixture (I14 c).
2. **Empty input.**
   - Covered: a keyless page (Review Focus 2); `titleSponsorOf` for a null or title-less plan.
   - Gaps: a null plan in the signatures (M2); an empty `breakOrder` makes every rank 0 and sponsors no longer wait
     (I3 guard); a zero-chip over (first ball not yet bowled) has no T6a case. Add one.
3. **After a withdrawal or void.**
   - Covered: undo of the closing ball (Review Focus 3); an unticked title → no lockup (L503).
   - Gaps: undo of the winning ball must reset `endedForMs` (M12); an undone assignment must not stretch an airing to
     session end (I8). A voided fixture → `ended` → Final after the hold is consistent with `slateStateOf`
     (`components/overlay/overlay-slate.tsx:22-26`).
4. **Another sport.**
   - Covered: T1 sweeps every engine sport (counted); T4 tests cricket and a non-cricket fixture; T5 asserts football
     carries no cricket fields; T9 smokes football.
   - Gaps: T3 is cricket-only (M11). T6 is cricket by design (R1), which needs no reason.

---

## 6. Pins checked

**100 pins checked against `stage-a-web` `4d4f73c248`; 2 wrong, 2 drifted.**

Correct (sample of the 96):

| Area | Pins |
|---|---|
| Stage A live module and door | `overlay-access.ts:88,93-108,98-108`; `use-overlay-live.ts:21-45,190`; `overlay-live-transport.ts:12-55` |
| CSS, holds, tiers, package | `globals.css:1698`; `overlay-end-of-over.ts:10`; `sponsor-tiers.ts:14-19`; `package.json:61` |
| Migrations | `V410:109,119`; `V462:41`; `V558:25`; `V492:99,101,137` |
| Stream settings | `stream-settings.ts:8-11,47`; `stream-codes.ts:590` |
| Overlay data and model | `overlay-slate.tsx:22-26`; `overlay-cricket.ts:21-38,69-110`; `overlay-moments.ts:53,389` |
| Relay contract and API | `relay-job.v1.json:38,168,511-516`; `gen-relay-contracts.ts:50`; `streaming.ts:604`; `openapi.ts:367,372` |
| Sponsors | `airings.ts:43,213-225`; `sponsor-plan.ts:25,39-43,320-321`; `on-stream-tab.tsx:31,169-170`; `sponsors-hub.md:21` |
| Compositor signals and scrub | `use-compositor-signals.ts:55`; `overlay-compositor.ts:27,159-160`; `scrub-score-url.ts:175-179,384-385` |
| Stage and page | `stream-template-picker.tsx:193`; `overlay-stage.tsx` 532 lines, `:197-199,220-532,245-249,447-528`; `capture-phone.ts:168,217`; `page.tsx:146-150` |
| Queue and scenes | `moment-queue.ts:43,133,170-180`; `smoke/index.ts:66`; `overlay-scenes.ts:35`; `overlay-scene.tsx:47` |
| Template registry | `template-registry.ts:36-48,54-59,61-134,112-133,201-215,220-295` |
| Dictionaries and fonts | `public.json:796,798-799,835`; `ui.json:1883-1887,7359-7360`; `fonts.ts:5-7` |
| Live data and transport | `live-score-data.ts:154-164,203-210`; `use-live-fixture.ts:78,93-117`; `realtime-token/route.ts:34-43,35,40` |
| T7 server, panel, e2e | `job-facts.ts:6,78-80`; `start.ts:535`; `panel.tsx:115,176,206`; `stream-club-score.tsx:96`; `phone-tab-body.tsx:5`; `match-surfaces.spec.ts:462` |
| Gallery and T5 | `gallery-matrix.ts:10,13,234-239,305`; `overlay-gallery.tsx:46-48`; `recent.ts:620-662`; `load.ts:322-340`; `project.ts:210-232`; `use-moment-queue.ts:51` |
| Engine | `@seazn/engine` `^10.0.4` |

Wrong:

- `scorecard-types.d.ts:106-120` (T5 L546). `CricketLive` spans 106-128, so `crr/target/rrr/needRuns/ballsLeft`
  (122-126) fall outside the range. The `BattingLine` fields `fours/sixes/strikeRate` are at 11-13.
- `overlay-preview.tsx:16` (T1 L199, "drop `style`"). Line 16 is the `TemplateId` import. The style is passed at `:60`
  as `style={props.template}`, and the prop is named `template`.

Drifted (correct at `ff5914437e`, moved at Stage A HEAD):

- `phone-tab-body.tsx:935` → `:944`
- `phone-tab.tsx:545` → `:547`

The plan already says to re-pin after Stage A merges.
