# Review 3: per-sport overlay implementation plan (scoped re-review of the review-2 fix round)

Date: 2026-11-29 · Reviewer: `reviewer` (read-only plan re-review, before dispatch)
Plan: `docs/superpowers/plans/2026-11-29-per-sport-overlay.md` at `680e641e7f` (cited as `L<n>`)
Fix round reviewed: `git diff a192f052b2..680e641e7f`. Second review: `...review-2.md` (`a192f052b2`; ids N/m below)
Code read at the Stage A worktree `stage-a-web`, HEAD `b6a8242cc7`. Paths are relative to `apps/web/src/` unless they
start with `apps/`, `scripts/`, `.github/` or `e2e/` (= `apps/web/e2e/`).

**Verdict: Needs fixes.** The round fixes 25 of 29 review-2 items and narrows every hold to a step. Four new Important
issues remain. Three of them come from fix text that review-2 itself proposed, so they are review-2's errors as much as
the plan's:
- the bridge's SSE-comment keepalive cannot reach the client;
- `FIXTURE_CHANGED_EVENT` is placed in a `server-only` module;
- the batter-card derivation needs ids and an innings index that the wire does not carry.

The fourth is the backdrop hold, which moved into a task that may not touch the code it rules on. T1 Steps 0-8 touch
none of the four and can dispatch now (fix m3 first, it is cheap). Fix the four before T2.

Counts: review-2 items **fixed 25 · partial 4 · not fixed 0** (of N1-N11, m1-m13, and the partials C1, C2, I16, I17,
I20). New issues: **Critical 0 · Important 4 · Minor 8**. Pins: **28 checked, 1 wrong** (see §7).

---

## 1. Review-2 items: status

| Id | Status | Plan lines | Note |
|---|---|---|---|
| N1 | fixed | L372-376, L377-379, L475-477, L489 | The tap is before `publishTarget()`, the bus is on `globalThis`, and there is a route test plus its mutant. But the comment-driven `on.heard` (review-2's own suggestion) is dead: see **P1** |
| N2 | fixed | L198-199, L385-391, L413-414 | Per-call option; job-wide flag forbidden; `page.on("response")`. See m5 for the spec's `data-transport` wait |
| N3 | fixed | L194-195, L392-395, L480-481 | Reuses the walk, the positive half, `ci-local.sh` and the wiring pin. e2e.yml has exactly 4 Playwright jobs, each building itself (`:1105,1869,2262,2755`), so a job-level `NEXT_PUBLIC_*` reaches the bundle |
| N4 | fixed (text) | L119-121, L370-371, L380-384, L478-479, L917-919 | The constant's home is wrong (**P2**). T9 Step 7 adds the staging check |
| N5 | fixed | L23-26, L160, L356-360 | Premise still true: the Stage A plan at `b6a8242cc7` has no 4b and no re-mint |
| N6 | fixed | L122-123, L148-150, L271, L279, L299-302, L540-541, L553, L684 | Follow-ups in m1 |
| N7 | **partial** | L658-659, L675-680, L694-696 | Per-innings baseline and tests fixed. The identity rule cannot be computed from the wire (**P3**) |
| N8 | fixed | L289-292, L317-318, L340 | `setFixedTime` freezes more than the timer (m3) |
| N9 | fixed | L330-333 | Review-2 put two cases in the wrong file (m4) |
| N10 | fixed (held) | L115-118, L157-158, L324-336 | Held at T1 Step 9 with a conditional fit sweep. The hold also catches the ruled watermark (m6) |
| N11 | **partial** | L785-791 | The question is now complete (three scenes × host, mock wording quoted, camera lost vs data lost). It sits in a task that may not touch the core (**P4**) |
| m1 | fixed | L440-441, L778-784 | `matchCentre.result.no_result` exists (`dictionaries/en/public.json:212`) |
| m2 | fixed | L901-907 | |
| m3 | fixed | L548-549 | |
| m4 | fixed | L241-245, L306-307 | |
| m5 | fixed | L321-322, L827-828 | |
| m6 | fixed | L387 | ≈: the websocket detector is `:132-147` |
| m7 | fixed | L112-114, L335-336 | |
| m8 | fixed | L159, L931 | |
| m9 | fixed | L406-408 | |
| m10 | fixed | L577-579, L627 | |
| m11 | **partial** | L441 | Values defined, but the spec still waits for `"realtime"` (m5) |
| m12 | fixed | L151-160 | |
| m13 | fixed | L608-610, L827 | |
| C1 | fixed | T2 Step 0b L367-395 | Modulo P1 and P2 |
| C2 | fixed | L23-26, L356-360, L461-463 | External prerequisite, checked by name at T2 Step 0 |
| I16 | fixed | via N8 | |
| I17 | fixed | via N6 | |
| I20 | **partial** | via N7 | P3 |

## 2. The C1 bridge, mechanism by mechanism

| Mechanism | Works? | Evidence |
|---|---|---|
| Tap before `publishTarget()` | yes | `lib/realtime.ts:93-96`: empty check at `:94`, then `publishTarget()` returns null without a service key (`:58-63`) |
| Topic = token channel | yes | broadcast topic `fixture:${id}` (`lib/realtime.ts:168`), token reply `channel: fixture:${id}` (`realtime-token/route.ts:49`) |
| Token mint in CI | yes | `SUPABASE_JWT_SIGNING_KEY_B64` is set in e2e.yml (`:855`, `:1781`) |
| Bus on `globalThis` | yes | idiom at `lib/db.ts:15`, `lib/cache.ts:13` |
| `FLY_APP_NAME` refusal | yes | Fly sets it on every machine. Read today only in `lib/peer-revalidate.ts:38`. Absent from e2e.yml and `ci-local.sh` |
| Per-call `requireRealtime` | yes | Flag read at module level today (`realtime-propagation-kit.ts:73`); `page.on("response")` fires on headers, so an endless stream does not block it |
| Deploy guard reuse | yes | `settled-poll-override.test.ts:27-51` walks `Dockerfile*`/`fly*.toml` plus flyctl workflows, with anti-vacuity at `:60-62`. `:67-95` derives the Playwright job set |
| CSRF/proxy | yes | GET passes `proxy.ts:294-318`; same-origin, so CSP `connect-src 'self'` covers it |
| `FIXTURE_CHANGED_EVENT` shared | **no** | P2 |
| SSE comment → `on.heard` | **no** | P1 |
| Ships enabled? | no | Client flag: the file scan covers it. Server flag: the runtime `FLY_APP_NAME` refusal covers it. A stray client flag would 404 into `on.left`, which fails closed |

---

## 3. Issues

### Critical

None.

### Important

**P1. The SSE-comment keepalive cannot drive `on.heard`, and the bridge client has no unit test** (L35, L377-379,
L380-382, L415-419, L475-477).
- The client's shape (`on.joined` on open, `on.left` on error) is `EventSource`. The WHATWG event-stream parser
  ignores any line that starts with `:`, so a comment dispatches nothing to script.
- Health goes stale after `STALE_AFTER_MS` = 20 000 with nothing heard (`components/overlay/live/overlay-health.ts:28`,
  `:44-61`). Only `message`, `rejoined` and `drawn` refresh it.
- So every idle bridge page goes `stale` 20 s after its last score. With `channel: "joined"`, the phase rule (L436-437)
  then puts up **Reconnecting** on browser and phone hosts.
- T9's recorder, its hold waits and Step 2's `ready` title all sit through such gaps. Expect red or flaky overlay e2e
  on `main`, the only place e2e runs.
- The route test "a comment every KEEPALIVE_MS" proves the server half only. The T2 test list has no
  `e2e-bridge-transport.test.ts`, so nothing tests:
  - the client's event filter,
  - the open/error mapping,
  - the keepalive mapping.
- Also: if the route writes `event: state_changed`, `onmessage` never fires (named events need `addEventListener`).

This is review-2 N1's own fix text ("SSE comment"), now in the plan.

*Fix:* make the keepalive a named event (e.g. `event: heard`) every `KEEPALIVE_MS` (`overlay-live-transport.ts:21`,
10 000), mapped to `on.heard`. State how the route frames `state_changed`. Add
`live/__tests__/e2e-bridge-transport.test.ts` with a fake EventSource:
- open → `joined`;
- a `FIXTURE_CHANGED_EVENT` frame → `changed`, any other event → nothing;
- the keepalive → `heard`;
- error → `left`;
- the URL carries the token reply's `channel`.

Mutate the keepalive mapping off; the test dies.

**P2. `FIXTURE_CHANGED_EVENT` cannot live in `lib/realtime.ts`** (L380-384, L400-402).
- That module starts with `import "server-only"` (`lib/realtime.ts:11`).
- The real transport is client code: it imports `@/lib/supabase-browser` (`overlay-live-transport.ts:29`), and the
  bridge transport is client code too.
- Importing the constant from either breaks the build ("server-only" in a client graph). The implementer would have
  to improvise a second home, which is the drift N4 exists to prevent.

*Fix:* create `lib/realtime-events.ts` (no `server-only`) that exports `FIXTURE_CHANGED_EVENT`. `lib/realtime.ts`
(`fixtureMessage`, `:166-169`), the real transport (`:41`), the bridge client and the bridge route import it from
there. Add it to T2's Files.

**P3. `batterCardMoment` cannot compute what it promises from the wire** (L665-667, L675-680, L658-659, L701).
- The rule names "the id in {striker, nonStriker} absent from beforeLastWicket". The projected batter carries no id:
  `OverlayCricketBatter` is `name?`, `runs`, `balls`, `onStrike` (`lib/overlay-cricket.ts:21-39`).
- `liveFromScorecard` drops the engine's `PersonId`s by design. Names are consent-resolved and may be absent
  (`:63-68`), so a name is no key either.
- T5 adds no identifier. Putting `PersonId`s on the public overlay wire would be a consent decision, not a projection.
- The new signature also dropped the current `inningsIndex`. `OverlayCricketLive` has none (L666-667). So "same innings
  as baseline" and the kind `batter.${inningsIndex}.${wickets}` have no input.
- T5 Step 5 still mutates `wickets > baselineWickets` (L701), a name the interface removed.

Review-2 N7 proposed this id rule.

*Fix:* project the engine's batting position instead. `BattingLine.order` exists (`scorecard-types.d.ts`,
`BattingLine`); it is not an identity. Add `order: number` to `OverlayCricketBatter` and `inningsIndex` to
`OverlayCricketLive`.
- Baseline: `{inningsIndex, maxOrder}` at mount.
- Rule: a card iff the innings is unchanged and `max(order)` of the current pair is greater than both the baseline and
  2.
- The new batter is the pair member with that order. Drop `beforeLastWicket` and the hook's per-wicket capture
  (L658-659).
- This makes the derivation stateless after mount. It covers "two zero-ball batters" by construction. Undo lowers
  `max(order)`, so the card drops.
- Re-word L701's mutant to "the order comparison".

**P4. The backdrop hold (I12 + N11) sits in a cricket task that may not touch the core, where the backdrop lives**
(L785-791, L768, L153-154).
- `OverlaySceneBackdrop` (`overlay-scene.tsx:80`) is rendered by the stage for every template
  (`overlay-stage.tsx:448`). After T1 that is `core/overlay-core.tsx`.
- T6b is `implementer-sonnet` with "Do NOT touch: core", so the ruled opacity class cannot be implemented there.
- If it were, it would reach the ten legacy-bug sports only by accident. Their Starting soon, Reconnecting and Final
  scenes on phone and OBS are covered by the same question.
- The render test "for all three scenes × host" is also scoped to no design.

*Fix:* make the ruling's implementation a core step that runs once ruled, any time before T9 (e.g. "T2 Step 8,
OWNER-OWED"; T2 has no Step 8 now). Its render test pins `ovl-scene`'s class across designs × scenes × hosts, with
legacy and cricket both counted. T6b Step 2a keeps only "cricket's scene cards sit on whatever backdrop the core
draws". Sequencing 9's first bullet names the new step.

### Minor

- **m1** N6 follow-ups. T6a's `CRICKET_DESIGN` interface (L731-734) does not state `draws` (all six), and the
  Self-review's type list (L945-948) omits `SportDesign.draws`. No mutant kills the `draws` filter: T3 Step 5's four
  (L557-558) leave it alone, and the filter is a guard (TEST-STRATEGY "mutate the guard you added"). Add "drop the
  `draws` filter → `a kind outside design.draws is never staged` dies".
- **m2** The bus lifecycle is unstated (L374-379). The route must unsubscribe on `request.signal` abort, and the bus
  keeps no history (a late subscriber gets nothing old). Second call: a reloaded page opens a second stream. Add one
  bus test: after abort, the listener count returns to its baseline and a publish writes nothing.
- **m3** `page.clock.setFixedTime` (L291, L318, L340) freezes `Date.now()`, which also drives the moment queue
  (`use-moment-queue.ts:63,76,103-104`). The slab never leaves `in`, so the "one slab" state is never the hold. Use
  `page.clock.install({ time })` before `goto`, plus a fixed `runFor` to the hold, and screenshot with
  `animations: "disabled"`. T9 Step 4 (L912-913) should restate the same clock procedure.
- **m4** T1 Step 9's MOVE list (L330-333) names "the `MATCH_ELAPSED_CAP_MS` cap" and "the presentation-delay offset".
  Neither is in `brand-badge.test.tsx:149-195`; both are in `use-match-elapsed.test.ts`, which stays. Review-2 N9
  misattributed them. Say "move `:149-195`; the cap and delay stay in `use-match-elapsed.test.ts`".
- **m5** (m11 partial) `stream-overlay.spec.ts:1286-1289` waits for `data-transport === "realtime"` and then asserts a
  websocket join. Under the bridge the value is `"bridge"` (L441). Unless L390-391 says "accept `bridge` and assert the
  bridge join", the spec falls into the else branch and asserts `"poll"` (`:1300`), which T2 deletes. `:1314` and `:1409` also assert `"poll"`, and after T2 they become `"none"`.
- **m6** Holds are wider than they need to be.
  - T1 Step 9 bundles the ruled R14 watermark with the owed timer (L324). Split it into 9a (watermark, dispatches with
    T1) and 9b (timer, held), and T8 Step 4's watermark count is no longer held.
  - Sequencing 9's N10 line (L157-158) lists "T2–T5 dispatch" but not T7, which does not depend on Step 9. The T6b line
    (L154) does let T7/T8 dispatch out of order.
  - The 4b hold (L160) stalls "T2 and everything after it", but only the C2 TTL test (L461-463) needs 4b. Hold that one
    test and its acceptance, not T2-T9.
- **m7** T4's interim default is a choice. "keeps today's code path untouched" (L633-635) means that at a collision the
  operator's pick wins. Put the owner question as "ship operator-first, or title-first?" and name the default in the
  `it.todo` title. Otherwise a reader takes "no choice" literally.
- **m8** The bridge join detector should match this fixture's channel in the response URL (`channel=fixture:<id>`), as
  the websocket detector does (`realtime-propagation-kit.ts:143`). A second page's stream must not latch `joined`
  (L388-390).

---

## 4. Holds (item 4)

| Hold | Placed | Stalls what it says? |
|---|---|---|
| N10 timer, T1 Step 9 | L324, L157-158 | Yes for T6a (its "no timer" depends on the ruling), T8 Step 4 and T9 Step 4. Wider than needed: m6 |
| I12 + N11 backdrops, T6b Step 2a | L785-791, L153-154 | No. Its implementation cannot live in T6b (P4) |
| I19b, T4 Step 5 with `it.todo` | L633-638, L155-156 | Yes. `TitleLockup` (T6a/T6b) and T9 do not exercise the collision; Final refuses while the `it.todo` exists (L931). Interim default: m7 |
| Stage A 4b, T2 Step 0 | L356-360, L160 | Yes, but broader than needed (m6). Confirmed: no 4b in the Stage A plan or transport at `b6a8242cc7` |

## 5. Gap hunt (beyond the diff)

- **A keepalive the client cannot see** (P1). EventSource drops comment lines, and health has no other source of
  `heard`.
- **A shared constant in a `server-only` file** (P2). The client consumers cannot import it.
- **A derivation over fields the wire withholds** (P3). Person ids are stripped on purpose (consent), and there is no
  innings index.
- **A ruling assigned to a task forbidden to touch its code** (P4).
- **An untested adapter.** `e2eBridgeTransport` gets no unit test, only e2e (P1).
- **No mutant for the new `draws` guard** (m1).
- Checked and clean:
  - the job-level `NEXT_PUBLIC_*` reaches each job's own build;
  - turbo hashes `NEXT_PUBLIC_*` (`turbo.json`);
  - no deploy file names either flag today;
  - `FLY_APP_NAME` is not set in CI or `ci-local.sh`;
  - the overlay specs' direct SQL writes are setup or teardown, never a score after the page opens
    (`overlay-compositor.spec.ts:150,219`).

## 6. The four questions (this round)

1. **Second call.**
   - Covered: EventSource auto-reconnect → `left` then `joined` → the hook re-reads; a second wicket in one innings →
     a second card (L694-696); a second innings resets the baseline (L678).
   - Gap: a reloaded page leaves a bus listener behind unless the route unsubscribes on abort (m2).
2. **Empty input.**
   - Covered: `broadcast([])` returns before the tap (`lib/realtime.ts:94`); `draws` must contain the four core kinds
     (L300-301).
   - Gaps: an idle stream yields no `heard` (P1). `beforeLastWicket: null` has no stated meaning (moot under P3's fix).
3. **After a withdrawal or void.**
   - Covered: undo of the wicket drops the batter card (L696); an undone assignment closes at its hold (L623-624);
     undo of the closing ball clears the innings break (L692).
   - Under P3's fix, undo lowers `max(order)`, so the drop follows from the rule rather than from captured state.
4. **Another sport.**
   - Covered: `draws` keeps innings and batter cards off the ten legacy sports (L540-541); the timer fit sweep over
     every locale (L333-335).
   - Gap: the backdrop ruling must reach all eleven sports, not only cricket (P4).

## 7. Pins checked

**28 new pins of this round, checked against `stage-a-web` `b6a8242cc7`; 1 wrong.**

Correct:

| Area | Pins |
|---|---|
| Realtime | `lib/realtime.ts:58-63`, `:93`, `:96`, `:166-169`; `overlay-live-transport.ts:41` |
| Idiom and guard | `lib/db.ts:15`, `lib/cache.ts:13`, `lib/peer-revalidate.ts:38` |
| Kit | `realtime-propagation-kit.ts:103`; `:129-146` ≈ (the detector is `:132-147`) |
| Deploy guard | `settled-poll-override.test.ts:26-64`, `:67-94`; `scripts/ci-local.sh:320-346`; `lib/__tests__/e2e-ci-wiring.test.ts` (exists, already pins `e2e_env` at `:1548-1553`) |
| E2E | `stream-overlay.spec.ts:1283-1300`, `:1008-1020` |
| Server | `heartbeat.ts:41-46`; `overlay-end-of-over.ts:53-55`; `airings.ts:213-220` |
| Copy and status | `lib/fixture-status.ts:9-18` (cancelled yes, postponed no); `public.json:781` (`overlay.poweredBy`); `matchCentre.result.no_result` (`public.json:212`) |
| UI | `overlay-bug.tsx:75-81`; `overlay-scene.tsx:77-81`; `lib/stream-settings.ts:47-51`; `use-moment-queue.ts:51-107` |
| Engine | `scorecard-types.d.ts:106-128` (`striker`/`nonStriker: PersonId \| null`) |

Wrong:

- `brand-badge.test.tsx:150-193` as the home of the cap and presentation-delay cases (L330-333). The lines are right,
  but those two cases live in `use-match-elapsed.test.ts` (m4).

Also checked (mechanism, not plan pins): `lib/realtime.ts:11` `server-only` (P2);
`realtime-token/route.ts:49` channel; `overlay-health.ts:28,44-61`; `lib/overlay-cricket.ts:21-39,63-110` (no id on the
wire, P3); e2e.yml Playwright jobs at `:197,1735,2107,2557`, each with its own build.

## Verdict

**Needs fixes.**
- P1 and P2 would leave T2's bridge either unbuildable or putting up Reconnecting on every idle CI page.
- P3 makes T5's batter card uncomputable without a consent decision.
- P4 leaves the backdrop ruling with no task able to implement it.

T1 Steps 0-8 are unaffected and can dispatch now (fix m3 first). Fix P1-P4 before T2. Rule the three owner-owed holds
as planned.
