# Review 2: per-sport overlay implementation plan (re-review after revision)

Date: 2026-11-29 · Reviewer: `reviewer` (read-only plan re-review, before dispatch)
Plan: `docs/superpowers/plans/2026-11-29-per-sport-overlay.md` at `bdc3a3a24f` (cited as `L<n>`)
First review: `docs/superpowers/plans/2026-11-29-per-sport-overlay.review.md` (`415eea13e4`; finding ids C/I/M below)
Spec: `docs/superpowers/specs/2026-11-29-per-sport-overlay-design.md` (R14-R17, §10)
Code read at the Stage A worktree `stage-a-web`, HEAD `b6a8242cc7`. Code paths are relative to `apps/web/src/` unless
they start with `apps/`, `db/`, `scripts/`, `.github/` or `e2e/` (= `apps/web/e2e/`).

**Verdict: Needs fixes.** The revision fixes 36 of the 43 findings and holds the two owner-owed ones. But the C1
bridge has four wiring traps that would leave CI red or blind. C2 points at a "Stage A Task 4b" that exists in no
plan or ref. The legacy bug cannot draw two of the item kinds its own contract sweep demands. The R14 step deletes
an engine-derived guard.

Counts: first-review findings **fixed 36 · partial 5 · not fixed 0 · held 2**. New issues: **Critical 0 ·
Important 11 · Minor 13**. Pins: **50 checked, 1 wrong** (see §7).

---

## 1. First-review findings: status

| Id | Status | Where in the revised plan | Note |
|---|---|---|---|
| C1 | **partial** | T2 Step 0b L327-340; files L345, L355; tests L414-415; acceptance L432 | Decision made (e2e bridge), but see N1-N4 |
| C2 | **partial** | L23-24, L32-33, L319-320, L388, test L400-402 | Delegated to "Stage A Task 4b", which does not exist (N5) |
| I1 | fixed | L122-125, L204-205, L277-278, L286-287 | See m4 for the pins' label |
| I2 | fixed | L100-101, L247-248, L252, L218-219, L282-284, T4 L508, T8 L780-781 | |
| I3 | fixed | L225, L245, L252, L455, L463, L470, L271-272 | |
| I4 | fixed | L44-46, L246, L252, L453, L469-470, L654 | |
| I5 | fixed | L476-482, L490-491, L495 | See m3 on "same or earlier break" |
| I6 | fixed | L595-600, L614-616, L627 | |
| I7 | fixed | L104-105, L518-519, L535, L539-541, L549-550 | `RelayAiring.source` correctly left alone: the server takes source from the assignment (`server/api-v1/schemas/streaming.ts:600`) |
| I8 | fixed | L509-511, L554-556 | See m10 |
| I9 | fixed | L526, L571 | |
| I10 | fixed | L325-326, L349-350, L413 | See m9 |
| I11 | fixed | L343-344, L399, L423 | |
| I12 | **held** | L142-143, L427-429, T6b L702-703 | Held, but the question is incomplete (N11) |
| I13 | fixed | L381-384, L403-407 | |
| I14 | fixed | L801-817 | (a)-(d) all addressed; B and C miss (a)'s preconditions (m2) |
| I15 | fixed | L818-820 | |
| I16 | **partial** | L262-264, L288-289, L303, L821-822 | Football is fine; cricket's corner timer still ticks (N8) |
| I17 | **partial** | L140-141, L650-651, L705-706, L272-273 | The bug does not draw every item (N6) |
| I18 | fixed | L515 | |
| I19 | **partial / held** | R17 rules (a) one partner (L47-48) and (c) 60 s (L49); (b) held at L564-566 | |
| I20 | **partial** | L102-103, L601-604, L618 | Trigger defined, but the baseline is not per innings (N7) |
| I21 | fixed | Acceptance in every task; do-not-touch L690, L774, L799 | |
| M1-M13 | fixed | L180-181; L369, L456, L536, L599; L641; L262-264; L119-120; L129; L722-724; L385-386; L395; L37+L272-273; L474; L395-396; L559 | |
| M14 | fixed | L164-167 | Handed to the orchestrator explicitly, which is the right owner |
| M15-M20 | fixed | L809-811; L185+L795-796; L475+L405-406; L639-640; L635-636; L127, L211, L606 | |

**Owner-owed holds.** Both are marked "do not dispatch until ruled" (L142-143). The holds are explicit, but the plan
does not state their blast radius. All tasks run sequentially (L119), so holding T2 holds T3-T9. T4's hold also
blocks T6a (it consumes `TitleLockup`, L653), T6b, T8 and T9. The only dependent the plan names is T6b Step 2
(L702-703). Silent dependents: the Final scene (N11), and T6b/T9's scene visuals. Recommendation: dispatch T2 without
Step 9 and move Step 9 next to T6b Step 2. For T4, hold only Step 5, provided Step 4's planner makes no implicit
operator-vs-title choice (it must refuse or leave a TODO test that fails).

---

## 2. Spec compliance (revision only)

- **R14** (watermark replaces SEAZN LIVE and the badge): T1 Step 9 L293-303, T6a L639-640, T8 L781. It is covered.
  The plan adds an unruled decision on the timer (N10), drops an engine guard (N9), and does not reconcile the mock's
  scene logo (m7).
- **R15** (football, hockey, ice hockey use the top-left bug): L844-845, "already top-left". This is true:
  `components/overlay/template-registry.ts:122` has `sceneCardSafeArea {x: 60, y: 54}`.
- **R16** (match screens A/B/A/A/A): T6b Step 2 L696-703. Three statements depart from spec §10 (m1).
- **R17** (one partner per break; 60 s): L47-49. Covered.
- **Spec §10, new rows**: `scheduledAtMs` is in T5 (L598), as required. Spec §10 says postponed is not a status and
  that every screen shows on every host. T6b still names both postponed and "compositor only" (m1).

## 3. Strengths (load-bearing only)

- The bridge keeps the producer real where it matters. `publishFixtureUpdate` (`lib/realtime.ts:216`) already
  funnels every fixture score write through `broadcast()` (`:93`). The hook's real `changed` handler re-reads
  (`components/overlay/live/use-overlay-live.ts:140-141`). The token comes from the real route. After T2 there is
  no poll, so a bridge that delivers nothing turns `measurePropagation` red instead of passing slowly. The kit stays
  loud, provided N2 is handled.
- The seam proof is rebuilt correctly: the page opens before scoring, `busy` is set, the phone uses its own fixture,
  and an in-page recorder runs. Compositor proof of play reaches `sponsor_airings` through the real heartbeat route
  (L801-817).
- The I8 fix avoids the fail-open join. `DECLARED_BREAK_KINDS` (`server/sponsors/airings.ts:275`) already gives a
  per-kind size source, and today each kind is declared once, with one size.

---

## 4. Issues

### Critical

None.

### Important

**N1. Bridge delivery: where the bus taps `broadcast()` decides whether CI sees anything** (L331-333, L345).
CI e2e sets no `SUPABASE_SERVICE_ROLE_KEY` (none in `.github/workflows/e2e.yml`). `publishTarget()` then returns
null (`lib/realtime.ts:58-63`), and `broadcast()` returns at `:96` before any send. A bus appended "where it
sends" never fires in CI. The SSE stream opens, the kit counts a join, and every overlay spec times out. That
failure is loud, but it costs a debugging round on `main`.
Two further gaps:
- The bus is in-process state shared by two route handlers. The repo keeps such singletons on `globalThis`
  (`lib/db.ts:15`, `lib/cache.ts:13`), and the plan does not say so for the bus.
- The SSE keepalive comment that drives `on.heard` has no stated period. If it is 20 s or longer, every idle page
  goes `stale` (`STALE_AFTER_MS`).

*Fix:* Step 0b states that the tap is the first statement after the empty-list check, before `publishTarget()`. The
bus lives on `globalThis`. The SSE comment period is derived below `STALE_AFTER_MS` (e.g. `KEEPALIVE_MS`). Add a
route test with `SUPABASE_SERVICE_ROLE_KEY` unset: one `publishFixtureUpdate` → one SSE frame. Mutate the tap to sit
after `publishTarget()`; the test must die.

**N2. `E2E_REQUIRE_REALTIME=1` cannot be set "for the overlay specs" in `e2e.yml`** (L338-340, L355, L432).
The flag is read at module level (`e2e/realtime-propagation-kit.ts:73`), and `e2e.yml` sets env at job level (four
Playwright jobs; see the `NEXT_PUBLIC_E2E_SETTLED_POLL_MS` lines 905, 1808, 2201, 2694). `assertPropagatedUnderPoll`
also runs in two pad specs, `device-links.spec.ts` and `walkthrough/console-device-live-sync.spec.ts`. They run on
the pad's real Supabase transport, which the bridge does not replace, so no websocket ever joins on CI's stub host.
Set at job level, the flag turns both red on `main`. Any later spec that adopts the kit inherits the same red.
Separately, the plan does not say how the kit sees a bridge join. The kit's current pattern, `page.route` +
`route.fetch()` (`:156-167`), buffers the whole response and hangs on an endless SSE stream.

*Fix:* never set `E2E_REQUIRE_REALTIME` job-wide. Give `watchFixtureRealtime` a per-call `requireRealtime` option.
The overlay specs pass `NEXT_PUBLIC_E2E_REALTIME_BRIDGE === "1"`. Detect the bridge join from `page.on("response")`
on the bridge path, with status 200 and `text/event-stream`. Update `stream-overlay.spec.ts:1283-1300`'s own
REQUIRE branch the same way.

**N3. The "cannot ship enabled" guard is weaker than the repo's own precedent** (L337-338, L414-415).
As worded, the test reads `.github/workflows/*.yml`, which includes `e2e.yml`. That file must set both flags, so the
test either fails or silently excludes it. Deploys go through `Dockerfile`, `fly.toml` and `fly.stg.toml`, and
none of these is scanned.
The repo already solves this exact problem for a `NEXT_PUBLIC_*` e2e override. `settled-poll-override.test.ts:26-64`
walks every `Dockerfile*` and `fly*.toml`, plus the workflows that run `flyctl`, and states which files the scan
must cover. `:67-94` checks the positive half: every Playwright job in `e2e.yml` sets the flag at job level.
The server flag `E2E_REALTIME_BRIDGE` is a runtime env. A Fly secret set by hand is invisible to any file scan.
Also missing:
- `scripts/ci-local.sh` `e2e_env` (`:320-346`).
- The `e2e-ci-wiring.test.ts` pins for it.
- L175 says the `seazn-env` e2e build "sets the two bridge flags". That script is machine-local
  (`~/.claude/skills/seazn-local-env/scripts/seazn-env.sh`), so the repo cannot change it.

*Fix:* extract the deploy-file walk from `settled-poll-override.test.ts` and reuse it for both bridge flags. Add the
positive half for all four Playwright jobs. As runtime defence, the bus and the route refuse when `FLY_APP_NAME` is
set (already read in `lib/peer-revalidate.ts:38`), with a test for it. Add both flags to `ci-local.sh`. For local
builds, say "export both flags before `seazn-env rebuild`".

**N4. The real overlay transport is proven by no CI e2e, and the plan says the opposite** (L331, "keeps the REAL
producer and consumer").
The bridge replaces `connectOverlayChannel` entirely (`components/overlay/live/overlay-live-transport.ts:26-55`). That
includes the private channel join on `token.channel`, the `state_changed` event filter (`:41`), `setAuth`, the
keepalive and Stage A 4b's re-mint. The consumer that CI proves is the hook, not the transport. This is AGENTS.md
class 1 in miniature: a drift between the bridge's topic or event and the real transport's is invisible to every
e2e.

*Fix:*
1. Correct the sentence.
2. Export the event name once, so the real transport, `fixtureMessage` (`lib/realtime.ts:166-169`) and the bridge
   all use it.
3. The bridge subscribes to the `channel` field of the token response, never a topic it builds itself.
4. Add a unit test that the real transport subscribes to `token.channel` for that event (fake client), using the same
   constants.
5. Add a staging check of a browser host and a compositor host on real Supabase to T9 or the Final review. Today
   only Stage A Task 9 covers staging, and only for the phone.

**N5. "Stage A Task 4b" exists in no plan and no ref** (L23-24, L32-33, L319-320, L388, L400-402).
`docs/superpowers/plans/2026-11-29-stage-a-web.md` has Tasks 1, 2, 3, 3a and 4-9. It has no 4b, and no "re-mint"
or TTL anywhere. No commit on any branch since 2026-11-27 mentions one. Today the transport mints once per connect
(`overlay-live-transport.ts:27-31`).
T2 builds on that task, forbids touching its code, and writes the C2 fake-clock test "over Stage A 4b's re-mint". The
prerequisite will block T2, or an implementer will assume the task merged.

*Fix:* write Task 4b into the Stage A plan and commit it (owner of that branch). Otherwise T2 owns the re-mint. Either
way, the orchestrator confirms it by name before dispatching T2 (`grep -a` the re-mint in the transport).

**N6. The legacy bug cannot satisfy its own contract sweep, and Sequencing 8's premise is false** (L140-141, L227-232,
L272-273, L252, L585, L608).
T1's `design-contract.test.tsx` requires every design to draw every `OnAirItem` kind, `batter-card` and
`innings-card` included. `LEGACY_BUG_DESIGN` "draws what the stage drew" (L284-285), which has neither. No later task
adds them: T3 does not touch designs (L466), and T5 says "Do NOT touch: designs" (L608).
Meanwhile T5 wires the innings-card and batter-card producers into `stageIncoming` (L585). Cricket stays on the bug
until T6b Step 5. So between T5 and T6b, cricket queues 10 s innings cards and 6 s batter cards that nothing draws,
and each one delays the break's sponsor. This is I17's hazard again, under the claim "the bug, which draws every
item".

*Fix:* pick one.
- `SportDesign` declares the kinds it draws, and the core stages only those. Then the contract sweep checks "every
  declared kind is drawn", and the cricket design declares all of them.
- Or T1 gives the bug a generic drawing for both kinds (the slab).
- Or T5's `stageIncoming` wiring lands in T6b Step 5 together with the switch.

**N7. `batterCardMoment`'s baseline is not per innings, and "0 balls" is ambiguous** (L601-604, L618).
`wickets > baselineWickets` compares across innings. Suppose a page opens or reloads mid-first-innings at 5 wickets
(an OBS reload, a compositor restart). Then the second innings shows no batter card until its 6th wicket.
"A batter on 0 balls" matches two batters whenever the not-out opener has not faced yet, and then the card can show
the wrong one. `CricketLive` carries `striker`, `nonStriker` and `lastWicket`
(`node_modules/@seazn/engine/dist/sports/cricket/scorecard-types.d.ts:106-128`), so the new batter is identifiable by
id.
The plan also does not say where `baselineWickets` is captured. T5 does not list the queue's mount-baseline file.

*Fix:* baseline `{inningsIndex, wickets}`, compared only within the same innings. The new batter is the id in
`{striker, nonStriker}` that was absent before the last wicket. Tests: mounted at 5/1st innings → the 2nd innings'
first wicket cards; two zero-ball batters → the card names the new one; undo of the wicket before the card airs → the
card is dropped.

**N8. The regression oracle still ticks for cricket and badminton** (L262-264, L288-289, L303, L821-822).
Pad Pause freezes football's clock only. The corner timer is wall time since the match started, and it shows for
every sport outside `CLOCK_SPORT_KEYS` (`components/overlay/use-match-elapsed.ts:16,34-36`;
`overlay-stage.tsx:236-240`). Cricket's Step 0 and Step 6 captures differ by the seconds between them, so "football
AND cricket pixel-identical" cannot hold without a weakened compare. That is the failure I16 named. The
`T1-after-R14` baseline (badminton and cricket, timer now in the bug) has the same problem. T9 compares only football,
so T9 is safe.

*Fix:* capture with a fixed page clock (Playwright `page.clock.setFixedTime`), using the same seeded fixture for both
captures. Or mask the timer's box and assert its text separately, the way `page-relay.test.ts:244-246` masks
`ovl-badge-timer`.

**N9. Replacing `brand-badge.test.tsx` deletes an engine-derived guard and the timer's tests** (L296-299).
`components/overlay/__tests__/brand-badge.test.tsx:187-193` holds `CLOCK_SPORT_KEYS` to the engine modules that
declare `<sport>.clock`. `use-match-elapsed.ts:14` names it as that list's guard. `:150-185` test the timer itself:
time since start, none before start or once over, none for a clock sport. The new tests (L297-299) keep only three
of these cases. They lose the "once over" case (`NO_CLOCK_STATUSES`), the cap (`MATCH_ELAPSED_CAP_MS`), the
presentation-delay offset, and the engine derivation the timer move now depends on. This breaks TEST-STRATEGY's
"expected value from the engine's declarations".

*Fix:* move `:150-193` into `legacy-bug-design.test.tsx` against `ovl-bug-timer`, and keep the engine derivation
test verbatim. Delete only the badge-geometry and Powered-by cases.

**N10. The timer move is a plan-made departure from an owner feature, flagged only in the PR body** (L111-114).
The corner timer is the owner's (2026-11-17, `use-match-elapsed.ts:1-3`). The CALL drops it for cricket and moves it
into a header that is already tight for seven sports. `components/overlay/overlay-bug.tsx:75-81` says the header is a
fixed 48 px that "clips, and fr/nl run 15-25% longer", and it already holds context and period. The first review's
I19 reasoning applies: a PR-body line is not a ruling (AGENTS.md class 17).

*Fix:* put it to the owner with the two owner-owed items: "the badge goes (R14); its timer moves into the bug for
non-clock sports and is dropped for cricket — agree?". Add a fit test: the longest period label in fr/nl plus an
`h:mm:ss` timer in the header at 1920, with no clipping. TEST-STRATEGY: a sweep, counted.

**N11. I12's owner question omits the Final scene, and R16 already bears on it** (L427-429).
`OverlaySceneBackdrop` is one component for all three scenes (`components/overlay/overlay-scene.tsx:77-81`). R17
puts Final (stream ended) on browser and phone hosts 60 s after the result, so it also covers a working camera on OBS
or the phone. Starting soon A, Reconnecting A and Stream ended A were picked from a mock whose option A reads "a
branded panel over most of the frame … (the video behind it is dimmed)" and "hides the picture (fine, the camera is
not live)". That rationale holds on the compositor. It does not hold where Reconnecting means the data socket and the
camera is fine.

*Fix:* ask about all three scenes, quote the mock's "video dimmed" wording, and separate "camera lost" (compositor)
from "data lost" (browser, phone). The render test then pins all three scenes per host.

### Minor

- **m1** T6b Step 2 (L699-701) against spec §10.
  - Spec §10 says postponed is not a fixture status (`lib/fixture-status.ts:9-18`), but the plan names it.
  - The plan says "compositor only" for undecided. On a non-compositor host that case cannot be reached, because the
    phase follows fixture status. Say that, rather than contradict §10's "every screen on every host".
  - "Cancelled: no carousel" is a core decision (`SPONSOR_CAROUSEL_SCENES`, L379-380), which T6b may not touch
    (L690). Place it in T2 or T3.
  - Name the new keys: "Match not finished", "STARTING SHORTLY", "Scheduled {time}", and
    `matchCentre.result.no_result` for cricket no-result.
- **m2** T9 (b) and (c) (L812-817) do not restate (a)'s preconditions. Under `normal`, C's partner-only over 1 gets no
  airing (`lib/sponsor-plan.ts:179-185`), so (c) cannot pass. Seed `busy` and open before scoring for B and C too.
- **m3** The R11 property's "same or an earlier break" (L481) cannot compare seqs, because the over card's seq is
  synthetic: `endOfOverSeq = (inningsIndex+1)·1000 + over` (`lib/overlay-end-of-over.ts:53-55`). Define break identity
  from the generator's own break index.
- **m4** T1 L277-278 calls the stored-"bar" cases characterisation pins that "pass before and after". Before T1 a
  stored "bar" resolves to `bar`, so these are failing tests; relabel them.
  - Also, ten or more test files PUT or assert `"bar"`, e.g. `stream-club-style.test.ts` (17 hits),
    `stream-start-mode.test.ts` (9), the stream-defaults route test, `stream-code/routes.test.ts`,
    `stream-panel-context.test.ts`, `org-stream-defaults.test.ts`, `stream-auto-court.test.ts` and
    `fixture-stream-panel.test.tsx`.
  - After T1, `isPickableTemplate` (`lib/stream-settings.ts:47-51`) refuses "bar". T1 Step 5 requires four of these
    to pass, but they are not in T1's files. Name who updates each one (T1 or T7) in the ledger.
- **m5** T1 Step 8 runs `stream-overlay.spec.ts`. Its template-pick tests (`:1008-1020`, which pick "the other"
  template and assert `data-style`) cannot pass once one template remains. Record them as owed to T7.
- **m6** Pin: `realtime-propagation-kit.ts:73-90` (L339) is the flag and the watch interface.
  `watchFixtureRealtime` is at `:103`, and its join detector at `:129-146`.
- **m7** Watermark against the mock. T1's acceptance says "one Seazn mark per frame" (L305). The match-screens mock's
  Result, Stream ended and Abandoned cards carry a large, fully opaque Seazn logo. Count `ovl-watermark` only, and say
  whether the watermark hides under those cards. Delete `overlay.poweredBy` (`dictionaries/en/public.json:781`) in
  all 4 locales, then run gen-keys.
- **m8** `LOGO_WATERMARK_OPACITY`'s pending owner pick (L109-110) is not in Sequencing 9 or the Final checklist
  (L836). Track it as non-blocking.
- **m9** Heartbeat nudge (L349-350). Publish after the beat's transaction commits; otherwise the re-read can see the
  old phase. Fire on any stored-phase change, not only the `programmePhaseRowMatters` subset the R2008 log uses
  (`server/usecases/stream-sessions/heartbeat.ts:41-46`).
- **m10** Airing estimate (L509-511). Keep a guard that each `naturalBreaks` kind has one size across sports, as
  `holdOfStyle`'s guard did (`server/sponsors/airings.ts:213-220`). Name the fallback for scenes, which today is
  `SCENE_CAROUSEL_MS`.
- **m11** `data-transport`'s values after T2 are unspecified (L256). `stream-overlay.spec.ts:1286-1300` branches on
  `realtime` or `poll`, and `poll` no longer exists.
- **m12** The holds gate the critical path (§1). State it in Sequencing 9, or narrow each hold to its step.
- **m13** "Title cards taken in their own round robin" (L540) needs a persisted cursor once `position` is null. Name
  it, e.g. the count of the org's `source = 'title'` rows. Also: T7 L739 deletes "overlay-preview.tsx's registry
  import", which T1 already removed (L127). T2 has no Step 8.

---

## 5. Gap hunt (beyond the plan)

- **Env short-circuit before a test tap** (N1). The bridge sits behind `publishTarget()`, which CI never satisfies.
- **A job-level env read at module level** (N2). It flips two unrelated pad specs.
- **The deploy guard re-invented** (N3), with a stronger in-repo precedent beside it (`settled-poll-override.test.ts`).
- **The real transport unproven in CI** (N4). The bridge is a second implementation of the same contract.
- **A guard deleted with its host file** (N9). `CLOCK_SPORT_KEYS`'s engine derivation lives in the test that R14
  deletes.
- **An unowned prerequisite** (N5).
- **A nullable path nothing guards.** No test drops a batter card after its wicket is undone (N7).
- **Unreachable test**: T9 (c) without `busy` (m2).

## 6. The four questions (for the revision)

1. **Second call.**
   - Covered: an equal `relay` literal connects once (L399); an unchanged phase publishes no nudge (L413); a second
     fold of the same ledger (L615); a second title claim keeps `position` (L550).
   - Gaps: on an EventSource reconnect, the bridge sends `left` then `joined`, so the hook reads again (fine). But the
     kit latches `joined` from the first response. A second innings re-uses the first innings' wicket baseline (N7).
2. **Empty input.**
   - Covered: an empty `breakOrder` is refused (L271-272); a null plan (L536); a zero-chip over (L67, L662); a zero-file
     scan fails (L415).
   - Gaps: the scan's file SET is wrong (N3). An idle bridge stream with no messages needs a stated comment period
     below the stale rule (N1). An empty `broadcast([])` returns before the tap, which is correct.
3. **After a withdrawal or void.**
   - Covered: undo of the winning ball resets `endedForMs` (L396); an undone assignment closes at its hold (L555); undo
     of the innings-closing ball clears the innings break (L616); an unticked title shows no lockup (L551).
   - Gap: undo of the wicket that raised a batter card (N7).
4. **Another sport.**
   - Covered: every engine sport resolves to a design (L266-270); a volleyball `set_end` (L474); tier styles for every
     sport (L546-548); one watermark on every design × scene (L297-298).
   - Gaps: the timer moves into the header for seven non-clock sports with no fit check (N10). Cricket queues items
     the bug does not draw until T6b (N6).

---

## 7. Pins checked

**50 checked against `stage-a-web` `b6a8242cc7` (most are pins the revision added); 1 wrong.**

Correct:

| Area | Pins |
|---|---|
| Realtime | `lib/realtime.ts:93`, `:216`, `:539-543` |
| CI | `.github/workflows/e2e.yml:865-870`; `scripts/smoke/suites/seaznHosted.ts:256-282`, `:508` |
| Live module | `use-overlay-live.ts:21-45`, `:183`, `:190`; `overlay-access.ts:88`, `:98-108`; `realtime-token/route.ts:35`, `:40` |
| Delay and signals | `use-live-fixture.ts:78`, `:93-117`, `:168`; `use-compositor-signals.ts:46-102` |
| Holds and breaks | `overlay-end-of-over.ts:10`, `:61-89`; `server/overlay/recent.ts:430-446` |
| Sponsors | `airings.ts:213-225`, `:274-275`; `persist.ts:165`; `V492:99`, `:100`, `:101`, `:137`; `sponsor-plan.ts:25`, `:39-43`, `:179-185` |
| R14 | `globals.css:2646-2660`; `page-relay.test.ts:246`; `e2e/overlay-gallery.spec.ts:177`, `:550` |
| T1 | `overlay-preview.tsx:16`, `:22`, `:43`, `:55`, `:60`; `overlay-slate.tsx:15`; `overlay-brand-badge.tsx:7`; `admin/overlay-gallery/page.tsx:10`; `overlay-gallery.tsx:17`; `template-registry.ts:51`, `:136-137` |
| Engine | `scorecard-types.d.ts:11-13`, `:106-128` |
| Spec §10 | `lib/fixture-status.ts:9-18`, `:16` |

Wrong:

- `e2e/realtime-propagation-kit.ts:73-90` as `watchFixtureRealtime` (L339). The function is at `:103`, and the join
  detector at `:129-146` (m6).

## Verdict

**Needs fixes.** None of the new issues is Critical, but N1-N3 would leave the overlay e2e unable to pass, or red on
`main`, once T2 lands. N5 leaves the C2 fix with no owner. N6 makes T1's own contract sweep unpassable. Fix those
five, rule N10 and N11 with the owner alongside I12 and I19b, and the plan is ready to dispatch.
