# Review — per-sport overlay group 3 plan (chess `boardgame`, carrom, generic)

Plan under review: `docs/superpowers/plans/2026-11-30-per-sport-overlay-group-3.md` at `6a7fbf6f99` (1,687 lines).
Reviewed 2026-11-30 against: the spec (R1–R40, committed `ab7cc5c3aa`); the cricket plan as committed; the groups plan's
round-2 WORKING COPY (uncommitted on this branch, R33–R40 + G2 strip); Stage A HEAD `2a82af37e2`
(`feat/stage-a-phone-overlay`); engine `origin/main` `c1459e1` (11.1.0) and tag `v10.0.4`; app `origin/main` `7dbf63488e`;
mock `g3o29e05`; the `engine-release` skill.

## Verdict: Needs fixes

1 critical, 13 important, 19 minor. The engine track (E1/E2) is sound and can start. Batch A cannot be dispatched as
written. Four reasons:

- H1 mirrors a G3 contract the groups plan has already replaced.
- The R40 "Correct" rows describe corrections the pad cannot make.
- The strip duplicates G2's.
- P17's proposed fix would break cricket.

**P17 is REAL, and it was run, not just read.** I ran a scratch probe (never committed) against the real Stage A code:
`recentWindow`, `resolveVoids`, `momentQueueReducer`, and the hook's sync→enqueue order. Result: 2/2 tests, JSON
reporter, from the Stage A worktree. It showed two things:

- After a board slab aired, eight more module events followed, and the last was taken back. The board's event came back
  into the window (`server/overlay/recent.ts:176-183`).
- The slab then aired a SECOND time. Why: `sync` had forgotten its id when it aged out (`moment-queue.ts:254`), and
  `enqueue` accepts any unseen id (`:333-341`). The only other filter is the mount tip (`overlay-incoming.ts:46`), and an
  event recorded after mount passes it.

This is a live R40 defect at Stage A for EVERY sport with moments, not just group 3. See I1–I3.

---

## Critical

**C1. H1's `matchDrawnMoment` copies G3's OLD contract, which the groups plan has since rejected (review M14).**

- Plan: `:651`, `:657-660`, `:689-692`; matrix `:268`; Review Focus 3 `:133-136`.
- Evidence, groups plan round 2 (`:688-693`): `matchWonMoment({ live, baselineSeq, msg })`, with id = `live.decidedSeq`
  (a new G2 field, `:484`, `:549`). It airs "never for a draw or a void" and "never [for] a core.forfeit". Its rule is
  "keyed on the DECIDING seq, never a mount boolean". H1 still reads `{ live, mountedDecided, msg }` keyed on
  `lastSeq`.
- Defect one: `lastSeq` moves on every append, `core.*` included. A decided draw would therefore re-air its DRAW slab on
  any later `core.settle`, `core.note` or unrelated void while the page is open. The matrix row "a re-decide airs once
  under its new `lastSeq`" builds that bug into the test.
- Defect two: the mount boolean brings back M14's defect. Mount on a decided fixture, void the deciding event, decide it
  again, and the slab never airs.
- Also uncovered: carrom and generic both offer `abandonPolicy: "share"` (`carrom.ts:508-512`, `generic.ts:630`). There
  a `core.abandon` decides `{kind:"draw"}`, and H1 would air DRAW over an abandoned match.
- Fix:
  - Rewrite H1 to mirror the round-2 contract: `matchDrawnMoment({ live, baselineSeq, msg })`, id =
    `${decidedSeq}:matchDrawn`, deciding event a sport event.
  - Add rows: abandon-share → none, and a later `core.*` append → same id, no second airing.
  - Change the mutants to `> baselineSeq` and the sport-event check.
  - Re-pin every G3 name against the groups plan's merged text, not round 1.

## Important

**I1. P17 is a pre-existing defect that affects every sport. Its fix belongs upstream now, not in H5u behind two plan merges.**

- Plan: `:170`, `:337-338`, `:1049-1060`.
- Evidence: the probe above. The same path re-airs cricket wickets and boundaries, football goals and cards, and set-won
  slabs.
- R40 binds the cricket plan (round 9 is in progress) and the groups plan (G3u). TEST-STRATEGY rule 8 says to fix a root
  cause once, at one owner.
- Fix:
  - Report P17 to the orchestrator as PROVEN by run (cite this probe) for the cricket plan's R40 round or a Stage A
    follow-up.
  - Turn H5u Step 1 into a regression row that consumes that fix, not one that builds it.

**I2. The proposed "processed-seq watermark" would break cricket and the carrom toss redo.**

- Plan: `:1055-1060`.
- Evidence: `moment.seq` is not always a ledger seq.
  - The end-of-over card uses `(innings+1)*1000 + over` (`lib/overlay-end-of-over.ts:53-55`).
  - The toss uses `seq ?? 0` (`lib/overlay-openers.ts:32`).
- Effect of "never enqueue a non-sponsor moment with seq ≤ the highest enqueued":
  - Once over 1's card (1001) airs, every ball slab below ledger seq 1001 is blocked.
  - Cricket's "undo + re-complete re-airs the end-of-over card" row dies: same id, 1001 ≤ watermark. The plan claims
    that row stays green.
  - A redone toss (seq 0) never airs.
- Fix: key the memory on the WINDOW, not the moment.
  - `sync` forgets a non-sponsor id only while its seq is at or above the live window's lowest ledger seq (struck, not
    aged out). Ids below the floor stay seen.
  - Pass the window floor into `sync`, and exempt synthetic-seq producers by name.
  - Prove it with the end-of-over row and a carrom toss redo row as well.

**I3. The P17 re-entry row as written cannot fail.**

- Plan: `:1050-1054`.
- Evidence: the probe. With board 1 then NINE more events, taking back the last leaves board 1 OUT of the window. Only
  with eight (window 8) does it re-enter. As written, "board 1 reaches `current` exactly once" holds whether or not the
  bug exists.
- The stated positive pair ("without the take back nothing re-airs") is a second negative, not a positive.
- Fix:
  - Derive the count from `OVERLAY_RECENT_WINDOW` and count module events (a `carrom.toss` counts; `core.*` does not).
  - Assert the precondition with a count: board 1's seq is absent from the served `recent` before the take back and
    present after.
  - Positive pair: the same sequence through today's reducer airs it twice.

**I4. The R40 "Correct" rows describe corrections the pad cannot make.**

- Plan: `:78-80`, `:226-228`, `:255`, `:262`, `:266`, `:1039`, `:1071-1077`.
- Evidence: the pad's Correct is an amendment of a PARTIAL row only.
  - Rows qualify through `canAmendRow` (`components/v2/scorepad/v3/activity.tsx:228`) and `isPartialDockAnswer`: no
    attribution chip answered yet (`pad-host.tsx:1587-1604`).
  - `amendPlan` re-appends the original VERBATIM plus the dock chip's mutation (`pad-host.tsx:1606-1660`).
- What each group 3 dock can actually add:
  - chess: a `method` on a result that had none (`skins/boardgame.tsx:720-760`);
  - carrom: `breaker` / `queenBy` on a board, or `person` on an adjustment (`skins/carrom.tsx:563-656`);
  - generic: an amount (2 / 3 / 5) or a person on a press (`skins/generic.tsx:624-660`).
- "Checkmate → resignation", "foul → other" and "+3 → −3" are take back + re-record, not Correct. Also,
  `UndoRig.correct(eventId, payload)` accepts any payload, so it proves a fixture.
- Fix:
  - Build `correct()` from `amendPlan(eventId, events)` plus a real `skin.dock(type, view, payload).chips[i].mutate`.
  - Rewrite the Correct rows to the real shapes. For chess: the "1 — 0" fallback slab, then the method slab airs once.
    For carrom: the queen coverer's name appears only after the amend.
  - Move the value changes to "take back + re-record" rows.

**I5. The strip now has two owners.**

- Plan: P4/P5 `:157-158`, H2 `:733-734`, `:750-751`, H3 `:836`.
- Evidence: the groups plan's round-2 G2 carries `stripPersonIds` in `server/overlay/clock-sport.ts` (its `:319`). Its
  test `strip-person-ids.test.ts` includes "a sweep over every sport in the registry whose fold carries person ids …
  finds none on the wire" (`:629-635`).
- Carrom's and chess's generator ledgers carry person ids (`carrom.ts:1300-1338`; boardgame pairing and result). So
  G2's sweep either strips them already or goes red. P5 ("no strip step") is stale. H2 then creates a second function,
  `stripSummaryPersonIds`, in a second file (rule 8).
- Fix: settle the owner with the orchestrator first.
  - Either G2's strip covers every sport, and H2/H3 drop the strip and keep only the consented queen name,
  - or G2 limits its sweep to the period sports, and H2 MOVES `stripPersonIds` verbatim into `summary-persons.ts` (G2's
    tests unedited), then extends it.
  - Either way, use one function name in the type-consistency list (`:1680`).

**I6. H9u mutates a guard the planner does not hold, and its airing rows have no real producer.**

- Plan: `:265`, `:272`, `:1324-1345`.
- Evidence:
  - The planner's own doc: "The planner cannot tell aired from unaired: S5 deletes only those with no `sponsor_airings`
    row" (`lib/sponsor-plan.ts:129-131`). The aired-kept guard is the delete's `not exists sponsor_airings` clause in
    `server/sponsors/assign.ts:180-186`.
  - `sponsor_airings` rows are written only from the compositor's heartbeat (Stage A `567b69b752`). `UndoRig` has no
    heartbeat step, so H9u could only hand-insert airing rows.
- Fix:
  - Mutate `assign.ts:186`.
  - Cite `assign.ts`, not the planner, in the matrix.
  - Add `UndoRig.heartbeat(now)`, which feeds `sponsorQueueLines` output through the real airings ingest
    (`server/sponsors/airings.ts`). Alternatively, name the hand insert as the one allowed seed and leave the real
    heartbeat to H13.

**I7. Several sponsor-airing steps ignore the frequency dial, so they go red or prove nothing.**

- Plan: H9 Step 5 `:1310`, H9u `:1324-1340`, H13 (a) `:1524-1530`, §12.4 `:304`.
- Evidence: `board_end` is minor. Under `normal`, only every `NORMAL_MINOR_EVERY = 3`rd minor airs a sponsor
  (`lib/sponsor-plan.ts:38`, `:173-186`); under `light`, none does.
  - "A board: BOARD slab, then the board-end card, then ONE rotation look" fails on the first board.
  - H9u's `board_end` rows have no assignment to undo.
- Fix:
  - Set `frequency: "busy"` in every setup that expects a minor-break sponsor, or reach the N-th board, with N read from
    `NORMAL_MINOR_EVERY`.
  - State the dial in §12.4 and in H14's help copy.

**I8. H10's push never reaches CI e2e, and the e2e bridge is the second overlay transport.**

- Plan: `:1363-1366`, `:1376-1377`, `:1412-1413`, H10 Step 4 `:1426-1428`, H13 (d) `:1542-1544`.
- Evidence:
  - `publishRoomBroadcast` returns before `broadcast()` when `!publishTarget()` (`lib/realtime.ts:501-504`).
  - CI sets no service key.
  - The cricket plan's bus tap sits inside `broadcast()` (its `:772`, `:1167`), so `board_state` is never put on the
    bus.
  - The cricket plan names TWO overlay transports, the real channel and `live/e2e-bridge-transport.ts` (its `:296`,
    `:380`). H10 touches only the first.
- Fix:
  - H10 adds `board_state` to both transports, declared beside `FIXTURE_CHANGED_EVENT` in `lib/realtime-events.ts`.
  - Tap the bus in `publishRoomBroadcast` before its early return, with the N1 route test's deploy guard.
  - Otherwise, assert in CI only what the keepalive delivers, and name the gap.

**I9. H10's read can take the overlay dark.**

- Plan: `:1359-1362`, `:1374-1375`.
- Evidence: `loadPublicExternalPlay` → `publicPlayOf` → `publicHoldOf` THROWS on an unknown hold reason
  (`server/usecases/external-play-read.ts:68-72`). It also replays the whole move list through chess.js on every read
  (`fenAfter`, `:47`).
- `load.ts`'s rule is that the fold is best effort and never reaches the wire as an error (review I5, `load.ts:152-160`).
- Reachability and doors are fine:
  - The read runs after the overlay's own door check.
  - It exposes clock columns only (no Lichess ids, no draw offer).
  - Its `left join public_fixtures_v` returns null for a private competition.
- Fix:
  - Wrap the read in the same catch (`onlineClock` absent, plus a log), with a row that seeds an unknown hold.
  - Or read the clock columns narrowly and reuse `watchFromLedger`'s `clockRunning` / `turn` rule, with no FEN replay.

**I10. H8's R32 guard cannot fail if H10 is not built.**

- Plan: `:1265-1266`, `:1415-1417`.
- Evidence: the guard is "no `ovl-chess-clock` while `chessClock` is null". When Q2 = defer, nothing in the codebase
  renders that testid, and the positive pair "lands in H10". The danger it should catch is a design that turns
  `live.chess.clock` (on the wire from H2) into a running time.
- Fix: give H8 its own pair.
  - Positive: with `chess.clock` set, the header shows the control text ("RAPID 10+0").
  - Negative: no element in the chess design carries a time-remaining value, and no `chessClock` is read. Use
    `/\d+:\d{2}/` outside the control text, counted over the corpus.
  - Mutant: draw a countdown from `cfg.clock.base`.

**I11. `UndoRig.step()` re-implements the hook's dispatch order.**

- Plan: `:1041`.
- Evidence: the order that MAKES P17 is `use-moment-queue.ts`'s effect: `sync`, then `enqueue` or `discard`, plus
  `holdSponsors`. A rig that restates it proves a copy, the "fixture on both ends" shape R40 forbids.
- Fix: extract the hook's per-incoming step into a pure exported function. The hook and the rig both call it, and a test
  holds the hook to it.

**I12. E3 breaks the `engine-release` skill's own STOP rule.**

- Plan: `:544-556`.
- Evidence:
  - The skill's part 2 step 2 says: "The diff must be only those lines plus `pnpm-lock.yaml`", otherwise STOP. E3 puts
    tests, `BREAK_MSG`, 4 dictionaries and comments into the same `chore/engine-<V>` PR. They have to ride it, because
    they go red on the bump. So a builder running the skill "exactly" stops.
  - E3 lists 2 manifests. The last bump (`a93f9c25bb`) touched 6 manifests plus the lockfile: root, `apps/web`,
    `packages/{reference,scheduler}` and `tools/{bench,matrix}`.
- Fix:
  - State the deviation and the orchestrator's sanction in E3's brief: one commit for the bump, one for the app
    consequences.
  - Take the manifest list from the skill's `git grep`, not from two pinned lines.

**I13. H3's "offender held equal to `extractCards`" leaves out the engine's step 4.**

- Plan: P12 `:165`, `:850-852`, `:878-880`.
- Evidence: `extractCards` resolves "the other side" only from the entrant ids named anywhere in the WHOLE ledger
  (`carrom.ts:638-660`, `:1238-1263`). When fewer than two are named, it reports `entrantId` and drops `personId`. The
  overlay knows both sides from the fixture, so the two disagree on those ledgers. The equality sweep will go red, and the
  easy "fix" (copying step 4) names the wrong side.
- Fix:
  - Compare only on ledgers that name both entrants, and count the excluded ones.
  - Assert the projector's fixture-side resolution separately.
  - Add step 4 to P12.

## Minor

- **m1. E1, `:443`.** Tennis is not the late-import precedent (it imports at `tennis.ts:9`). Cricket (`cricket.ts:4849`,
  `:4857`) and football are.
- **m2. E1, `:490`.** It is `carrom.configSchema` (`carrom.ts:929`), not `cfgSchema`.
- **m3. E1, `:444-445` vs `:523`.** Inserting before `};` moves line 1343, which contradicts "no line ≤ 1343 moved".
  The real bound is ≤ 1342 (highest Stryker key `:1254`).
- **m4. E1, `:448`.** `SPEC_DECLARING` is `[...TEAM_SPORTS, ...SET_SPORTS]`, so carrom needs its own named group. The
  test header (`:4-5`, `:35-37`) cites the sponsors spec §3.1 as the oracle for "which sports"; re-point it to R30.
- **m5. E1 Step 4 / Step 6.**
  - Add `test/stryker-generator-exclusion.test.ts`, which parses carrom's generator restore.
  - Check the stryker-sizing drift: a warning on a PR, a failure on the weekly run.
  - The PR body owes a `Matrix rows:` line (engine `AGENTS.md` rule 3).
- **m6. Review Focus 3 `:135`, H0 `:606-608`, H8 `:1248`.** `fixture.decidedBy.*` lives in `ui.json` only (0 hits in
  `public.json` at Stage A), and the overlay loads `public` only (`:116`). Add a P-row and new `overlay.*` keys, as P9
  does for methods.
- **m7. Mock diff, H5 rule 4 `:973-974`.** Mock K8 reads "GAME 1 WON" with a games tally ("1 – 0"). H5 reuses
  `overlay.moment.gameWon` "GAME {n}" with the game's points. Put the difference to the owner, or add a key.
- **m8. `timeControlText` (`lib/`, `:756`).** It would pull `server/external-play/time-controls.ts` (which imports
  `@/lib/errors` and `./clock`) into the client overlay bundle. Put the catalogue key on the wire in H2's `chess`
  instead.
- **m9. H13 agent, `:1512`.** The brief asks for Opus on seam work, and H13 IS the seam proof, on
  `implementer-sonnet`. It does follow G8's precedent. The orchestrator decides.
- **m10. Header `:31`.** "R1–R38", but the plan applies R39 and R40, and §1 now runs to R40.
- **m11. §12 `:281-327`.** It restates the plan's own tables (12.3 = H2–H4, 12.4 = E1, 12.5 = H5, 12.9 = the matrix).
  Pointers would save about 45 lines. No other duplication of the base plans beyond the dispatch restatements.
- **m12. Matrix `:242`.** "Finished" has no positive pair. Positive: a later NEW board still airs.
- **m13. H1 `ctx.headline` `:661-663`.** It is a page-global live headline added to every sport's rule context for one
  sport's fallback. It is `""` when the summary is absent, and the rule must return null then. `StageIncomingInput` and
  its callers (the stage and `server/sponsors/__tests__/seam.test.ts`) need the field. A per-event `derived` headline
  from `replayDerived`'s own `summarise()` would be event-accurate.
- **m14. H5 Files `:944`.** `lib/__tests__/overlay-moments.test.ts:113` ("board games, carrom and generic raise nothing,
  by construction") goes red on H5. List it and rewrite it; never delete it.
- **m15. Pins.** Stage A is 6 commits past `5f970108c2` (now `2a82af37e2`). Those commits touch `load.ts` and
  `load-sponsor-plan.test.ts` (+106 lines), both cited by H5u/H9u, so "unchanged since `9e88bcd173`" (`:59`) no longer
  holds. The phone door now writes assignments (`567b69b752`), so H13 (b)'s reason "(phone)" is stale: generic is zero
  because it has no breaks.
- **m16. Q1 `:1622-1626`.** Say why a 10.x backport is not offered: `release.yml` publishes from `main` only. Also,
  W6's branch is still on `^10.0.4`, with no app PR open for 11.x.
- **m17. R32 / H10 `:1388`.** "Online" is keyed on a `fixture_external_play` row. The division's
  `onlinePlay: "lichess"` (`server/external-play/online-play.ts`) is the setting of record; require both.
- **m18. H1 Step 1 `:677`.** Commit the characterisation oracle BEFORE the H1 change (its own commit), or it gets written
  from post-change code.
- **m19. H2/H5 forfeit rows.** `boardgame.result{forfeit|double_forfeit}` is legacy-only since W2b: the append guard
  refuses it (`boardgame.ts:632-635`), so those rows come from a hand fold or the golden corpus, never the DB rig. A live
  chess forfeit is `core.forfeit` → award.

## Gap Hunt (beyond the plan)

- **Cross-sport reach.** P17 (I1) and the watermark (I2) are the two cross-group defects. Both touch Stage A's queue,
  which the cricket plan's T3 and the groups plan's G3u also depend on.
- **Fail-open.** `loadPublicExternalPlay`'s throw (I9). The other new reads are defensive: `chessFactsOf` and
  `carromDerivedAt` return null/{}.
- **Money / quantity.** Airing rows: the right guard is `assign.ts:186` (I6). With E3, the phone now writes carrom
  assignments too (Stage A `567b69b752`). The (a)/(e) zero-row assertions must say which host they are on.
- **Unwired call sites.** `ctx.headline` reaches `stageIncoming`'s callers (m13); `board_state` reaches the bridge
  transport (I8); `overlay-moments.test.ts:113` (m14).
- **Cache.** The ordering -v5 (Stage A) → -v6 (T5) → -v7 (G2) → -v8 (H3) is consistent. H2/H4 change no cached shape
  (`chess`/`carrom` read `folded.state.cfg` at project time). H10 stays outside `cachedFold`, which is correct (a move
  does not advance `last_seq`).
- **Consent.** The queen coverer's name goes through the existing `personOf` resolver (`recent.ts:203-213`), and
  `RecentPerson` carries no id. The breaker is never projected. Sound. Generic's `person` is a free string
  (`generic.ts:79-87`): H4's "consented person" row needs a seeded lineup person, not just any string.
- **Engine E1.**
  - The declaration shape matches `declareNaturalBreaks` (`natural-breaks.ts:42-63`) and the cricket/football late-file
    pattern.
  - The rule is correct over carrom's fold: phases `pre|live|done|final|abandoned`; `bankGame` opens the next game only
    while the match is open; an adjust can close a game through `settle`; a share abandon decides a draw.
  - P1 keeps `game_end` over `board_end`.
  - The release path holds: 11.1.0 on `main`, no pending changesets or open engine PRs, so the next minor is 11.2.0.
  - The app is on `^10.0.4` on `origin/main`, and W6's branch has not moved it, so P8/Q1 stand.
  - The engine PR's `downstream` CI job runs only app typecheck, match-rules contracts and matrix tests. It will not see
    the app's silent-sport tests (those red in E3, as planned).

## The four questions

1. **Second call.**
   - E1's re-poll row and H1's "re-sent → same id" are covered.
   - Not covered: a later unrelated append re-airs H1's DRAW (C1), and a re-entered window re-airs any slab (P17, real).
   - H10's freshness row (same `last_seq`, new `white_ms`) is right.
2. **Empty input.**
   - Most producers state their empty case first.
   - Gaps: `ctx.headline === ""` (m13); H13 (b)'s zero assignment rows prove nothing on generic (m15); H8's R32 guard
     over a codebase with no clock element (I10).
3. **After a withdrawal or a void.**
   - The R40 matrix is thorough, but its Correct rows are not the pad's (I4).
   - The share-abandon draw is missing (C1).
   - A `core.forfeit` mid-match opens no carrom break (outcome non-null) and airs no chess slab (award, no rule). Both are
     correct; add them as rows.
4. **Another sport.**
   - P17 and the watermark reach cricket and groups 1/2 (I1, I2).
   - The person-id sweep collides with G2's registry sweep (I5).
   - The method / variant / rung / reason key sweeps are held to the engine exports, which is good. `DRAWN_METHODS` has
     7 members with `adjudication` in both lists; the mock says "six", and the counted sweep handles it.

## Summary of what holds

- E1/E2 are correct and runnable now (fix m1–m5 in the brief).
- Agent types: no `model:` override anywhere. Opus (`implementer`/`reviewer`) on E1–E3, H1–H5u, H9u and H10; Sonnet on
  the designs.
- Parallelism is claimed only for E1/E2 (another repository) and H0 (an artifact only). Everything else is sequential.
- Q1–Q8 are recommendations; no ruling is restated as decided. Q4 extends R22/R37 to singles slab lines and correctly
  asks rather than rules.
