# Per-sport overlay — group 1 (clock/goal) and group 2 (set) designs — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give football, hockey and ice hockey their top-left bug (R15) and tennis, badminton, table tennis and
volleyball their TV score box (R19), as `SportDesign` modules on the cricket plan's seam, with the engine data the
mocks need brought onto the overlay wire (R18), and the match screens for both groups as the owner signed them off (R59).

**Architecture:** One `SportDesign` object per sport (the seam's `DESIGN_BY_SPORT` already keys by sport), built by
one factory per group so the three clock sports share a bug and the four set sports share a box. The core gains one
break item (`break-card`), a clock direction and a ticking clock reading; the server gains the group 1 facts the engine
holds but the wire lacks (interval state, the shoot-out sequence, football card counts, per-event minute, awarded
suspension minutes, the break each event opened). Designs draw only `OverlayFrame`; nothing in a design fetches, times,
logs or links.

**Tech Stack:** Next (this repo's version — read `node_modules/next/dist/docs/` before code), React, TypeScript 7,
vitest (`environment: "node"`), Playwright, `@seazn/engine` `^10.0.4` (every engine pin below is tag `v10.0.4` of
`seazn-club/seazn.club.engine`).

**Spec:** `docs/superpowers/specs/2026-11-29-per-sport-overlay-design.md` (R1–R65 except R57 and R64, §6, §10, §11; R41–R48 are group 3's, as is R59 (e); R57 is the cricket plan's T4; R61 is root's and
the cricket plan's). **Base plan:**
`docs/superpowers/plans/2026-11-29-per-sport-overlay.md` (the "cricket plan": T1 seam, T2 core/live, T3 sequencer,
T4 tiers, T5 cricket data, T5b group 2 serve, T6a/T6b cricket design, T7/T7b surfaces, T8 gallery, T9 proof). This plan
extends that seam and never re-opens a ruling it placed. **Mocks:** group 1
`~/seazn-artifacts/2026-11-29_overlay-group1-clock-goals_g1c29b07/v2.html` (option A chosen), group 2
`~/seazn-artifacts/2026-11-29_overlay-group2-sets_g2s29d03/index.html` (option A chosen), match-screen format
`~/seazn-artifacts/2026-11-29_cricket-match-screens_cms29c01/v2.html`. Match screens for both groups (G0, signed off
2026-11-30, R59): `~/seazn-artifacts/2026-11-30_overlay-g12-match-screens_g12m30a1/index.html` (78 frames).

**Prerequisites (hard):** Stage A merged (`cb03490fcc`, #1328, `origin/main` on 2026-11-30 — met); the cricket plan's
PR merged (it carries T1–T9 as one PR; not met). Per
task: G1–G3 need cricket T1–T5b; G4a needs T6a (`designs/cricket/names.ts`); G7 needs T8; G8 needs T9 and its bridge
build. Nothing here dispatches before those land. Branch: `feat/per-sport-overlay-g12` from `main`, in a worktree.

**Pins:** app lines are at Stage A `e20916c777`, re-checked at `origin/main` `cb03490fcc` (round 4; Stage A merged,
its tree equal to Stage A's last head `ab5f3a9412`, `git diff --quiet ab5f3a9412 cb03490fcc`). `git diff --stat
e20916c777 cb03490fcc -- apps/web/src apps/web/e2e` touches four test files (`outcome-readers`, `recording-join-fly`,
`external-play-arbiter`, `stream-composed-inputs`), none pinned here, so every app pin holds at `cb03490fcc`. Stage A
`567b69b752` (inside the merge) makes the phone door write `sponsor_assignments`; airings stay the compositor's (spec
F18). `loadOverlayLiveData` is at `load.ts:316-338`. Cricket plan lines are at `c3318522cd` (its round 13: guard v3, sticky last-good faces, `sportKey` on `stageRead`,
R53 phone primary with `frame.sceneBackdrop` and the full-frame scene panel dropped).
**Migrations:** this plan adds none. `main` ends at `V564__seazn_replay_join.sql`, and the cricket PR takes V565–V567
(T4, T7, T7b; cricket plan `:131-133`), shifted up by one now that R61's early airtime server PR takes the next
number first (re-read at dispatch). A task that finds a migration owed takes the next free number after the cricket
PR's last on `main` at dispatch. Every task's first step re-pins by symbol at its dispatch base, as below. The cricket plan moves several app files (`load.ts`, `project.ts`,
`live-score-data.ts`, `overlay-moments.ts`, `use-overlay-clock.ts`, `overlay-stage.tsx` → `core/overlay-core.tsx`), so
every task re-pins by SYMBOL before editing and records the new line (AGENTS.md class 5).

## Global Constraints

- R15: football, hockey, ice hockey — top-left bug, option A. R19: tennis, badminton, table tennis, volleyball — option A.
- R18: data the engine has and the overlay lacks is brought onto the wire, never designed around.
- R11: at most one break item on air; a break's card never shares the screen with that break's sponsor.
- R13/R16: match screens on every host; per-screen option as cricket's — Starting soon A, Toss B, Result A, Stream ended A
  (decided / undecided / abandoned, no farewell copy), Reconnecting A — signed off for these groups (R59, mock `g12m30a1`; on the phone and browser it is replaced by the stale marker, G10 F2, 2026-12-03).
- R17: one partner per break; Result → Stream ended after `RESULT_TO_FINAL_MS = 60_000` on non-compositor hosts.
- R20: Starting soon, Reconnecting, Stream ended see-through on phone/OBS/YoloBox; solid on the compositor.
- R21: at a major break the operator's manual pick beats the title sponsor.
- R22/R37: a person named inside a side reads initial + surname ("R. Okafor"); a singles side on a slab, card,
  banner, match tag or tile reads initial + surname, a pair each partner so ("N. Okonkwo / P. Patel"); a masked name
  ("Arun K.") is never re-initialled — decided by a `masked` flag, never by the string's shape; team names full, FIT.
- R49/R51 (amend R37's box rule): the box, the bug and every code surface (overlay, match centre, public hub) read
  ONE label per side from ONE function — the name itself when it is at most `BOX_NAME_MAX_CHARS = 8` code points (a
  team's name; a singles person's surname; a masked person's "ARUN K." form), else the 3-letter code, which a masked
  person takes from the FIRST name (`ARU`); a pair always reads its partners' initials (`O/P`). G2b.
- R50: `components/overlay/designs/**` imports only the frame contract, overlay styles/tokens, React and pure `lib/`
  helpers (cricket T1 Step 8a's ESLint block and `designs/__tests__/import-boundary.test.ts` police it). A design that
  needs data adds a frame field through the core.
- R33/R39: an event's time — football the on-screen clock's minute (`38:05` → `38'`, `45+2:10` → `45+2'`); field
  hockey the cumulative match minute (`28'`); ice hockey the period plus elapsed time in it (`P2 07:23`).
- R34: football cards follow Law 12 (a second yellow is a yellow AND a red) — already the engine's own counting.
- R35: the football sin bin is not drawn this round. R36: tennis doubles names the serving SIDE only.
- R38: no raw person id on the overlay wire — G2's keyed per-sport table `stripSummaryPersonIds(sportKey, summary)`
  strips the person keys of `summary.detail` for every sport in the registry (group 3 adds the carrom and chess rows).
- R40: undo, Correct and void reverse everything the overlay drew from the event, on the cricket plan's retract guard
  (its T3, guard v3 at round 11: a LEDGER id is never forgotten; a POSITION id is forgotten only when a read's live
  position for its producer falls below it, and null is no evidence; an absent queued or on-air item is pulled only
  when its loader source is known on that read), proven per sport × event kind
  through the real path (ledger payloads → `scoreEvent` → fold → route → core → `useMomentQueue`, both page paths,
  `host=phone` first) —
  "Undo matrix (R40)", G3u, G5c, G8.
- R55 (owner, spec `5f2dc20433`): atomic Correct is ONE request, built in its own PR (`fix/atomic-correct`), never a
  task of this plan. Every Correct row here drives that real path (the Correct gate, "Undo matrix (R40)"). **The gate
  is MET:** the PR merged as #1333, `30c1dd8713` (2026-11-30). The link is `score_events.replaces_event_id` on the replacement
  row, served on `GET /fixtures/{id}/events`, and the void and the replacement land at tip+1 / tip+2 in one
  transaction. No step anywhere voids first and re-records after.
- R56 (owner, spec `5f2dc20433`): a corrected event never re-airs its pop-up. The replacement is the SAME moment through
  cricket T3's replacement→moment mapping (cricket round 14; the ledger field is `score_events.replaces_event_id`,
  #1333, `30c1dd8713`): on air the face updates silently, a finished item stays finished, and a corrected break
  takes no second sponsor assignment.
- R58 (owner, spec `7b130f36e9`): a correction that changes the event's KIND never re-airs either (strict R56): goal →
  own goal, penalty goal → goal, a card's colour, ACE → fault, a point's winner. On air → the face swaps to the
  corrected kind within the SAME hold; finished → nothing airs, while the score box and tables show the corrected
  total; queued → it airs once, as the new kind. It overrules cricket round 14's "airs the new kind once" (Q12).
  **Exception, MATCH WON (owner, 2026-12-02): a Correct that flips the winner of a plain win airs a SECOND MATCH WON for
  the new winner and pulls the old one if still on air (G5c's row).**
- R59 (owner, spec `c933be7724`): the match-screen mocks are signed off — groups 1–2 `g12m30a1` (78 frames; G0 is
  DONE). With them: (a) the Result card's scorer row comes onto the wire in G2 (`scorers`: consent-resolved
  `{name, masked}` plus the R33/R39 time, the shoot-out taker's masking, no person id, R38); (b) before the start
  the bug and the box show 0–0 and the start time over NOT STARTED; (c) a long result sentence moves its method to a
  second line, then falls back to the sides' codes (a FIT rule in G6, no new field); (d) best-of-5 tennis is the same
  layout with five set columns, no extra frame; (f) end cards are centred; (g) no title banner after Result, and no
  next fixture or venue where no data exists; (h) codes as drawn (R49/R51). (e), chess drawing no match timer, is
  group 3's.
- R60 (owner, spec `c933be7724`): a correction that OPENS a break which did not exist before airs it once, with ONE
  sponsor assignment — a new fact, not a re-air (Q13). G3u Step 1b (the assignment), G5c (the card).
- Toss: one sport-generic toss card and one sport-generic toss position for the guard (G1) — cricket unchanged, tennis
  proven here, carrom consumed by group 3.
- R65 (owner, spec `7228f2c952`): the legacy bug is DELETED at the end of group 3, and the generic design becomes the
  fallback for an unknown sport key (group 3's H7; the last group 3 switch deletes `designs/legacy-bug/**`, its tests
  and gallery cells). Every row here that names the legacy bug is therefore TEMPORARY, true only until that
  deletion: (i) group 1/2 sports on it until their own switch (G4b, G5b) — Sequencing 4, G1's toss line, G3 Step 6's
  interim slabs, G3u's "slabs on the legacy bug" and toss rows, the matrix's tennis toss row; (ii) other sports
  still on it (carrom, generic, chess) — C2, C13, C14, G2b's legacy code cell, the `outcomeMoments: []` rows of G1, G3
  and G5c, G4b's e2e re-targeted to `generic` as the legacy stand-in, and G8 Step 3's "a group 3 sport still on the
  legacy bug". Each is marked "(temporary, R65)". The group 3 task that deletes the legacy bug re-targets or deletes
  them; none is kept asserting a deleted design.
- R53 (owner, spec `6401d7e448`): the PHONE is the primary host. Since Stage A every stream's overlay is phone-drawn
  (`STAGE_A_START_MODE = "passthrough"`, `lib/stream-settings.ts:31`) and the compositor is never started. Every e2e
  and real-path proof (G3u, G5c, G8, the R40 rows) runs `host=phone` FIRST; the browser host follows; compositor rows
  stay as a second host where they exist, and no new compositor-only work is added (each such step is marked dropped
  below, with R53 as the reason). Sponsor airtime on phone streams is root's Stage A follow-up, not built here.
- R23: banner grows to its max box, then text to 75 %, then ellipsis.
- R24: the core's Seazn logo watermark at `LOGO_WATERMARK_OPACITY = 0.65`; no design draws its own logo.
- R25: sports with no game clock (group 2) carry the match timer in the score box header; group 1 shows its game clock.
- R28 as amended by R63 (owner, spec `a73e9613f4`): two Reconnecting lines — "Live score reconnecting…" on the phone and
  browser hosts (video live, score stale), "Live stream reconnecting…" on the compositor (camera or stream lost), in
  all 4 locales. Cricket T2 Step 8b owns the keys and the copy (`overlay.scene.reconnecting.scoreLine`, `.line`; re-pin
  at dispatch); this plan only draws them (G6). **Amended 2026-12-03 (G10 F2, owner: a capture finding):** on the phone and browser
  hosts the score line is the core's stale marker (a small line beside the last panel, outside every band an item airs in), not a
  Reconnecting card; the signed Reconnecting A card stays the compositor's and keeps the stream line.
- R62 (owner, spec `5e4a35f64e`): every overlay word is in the org's language — the page's locale is the org's
  `default_locale` (`?lang=` still overrides; cricket's to wire). Every group 1/2 word comes from `public.json` in all
  4 locales (en, es, fr, nl) and no design holds a literal: HT, FT, ET HT, AET, PENS, SO, GWS, END Q1, END 1ST, the
  period prefix in `P2 07:23`, GOAL, OWN GOAL, the card and set-piece labels, ACE, SET/GAME/MATCH/BREAK POINT, the
  break-card titles and lines, the shoot-out tracker, the match tag, MATCH WON, the result sentences, FINAL SCORE IN
  SETS/GAMES, OG, NOT STARTED and every scene line. **The R62 language sweep** renders every design × state or scene
  × locale and fails on an English dictionary value in an es / fr / nl render where that locale's value differs
  (names, numbers and codes excepted; a key the dictionary itself sets equal to English is excepted, counted and
  listed); it reports its count per locale, and 0 checked is a failure. It is ONE sweep: cricket T1's fix round adds
  it and T6a/T6b/T9 extend it (cricket plan, Global Constraints; re-pin by name at dispatch). If none is on `main`
  when G4a runs, G4a builds it once in `components/overlay/__tests__/overlay-language-sweep.test.tsx` (the path group
  3's H6 names) and G4b, G5a, G5b and G6 extend it — never a second sweep, and no task narrows it. Each extension
  carries its literal-word mutant.
- Sponsor tiers (§6.5): title = lockup + first claim on major breaks; gold banner, silver lower third, partner chip;
  minor rotation 3/2/1/1; holds minor 8 000 ms, major 15 000 ms.
- Long names (R37 as amended by R51): the bug/box carries the side's label, `OverlaySide.short` (G2b's
  `disambiguatedShorts`, one authority for teams, singles and pairs alike, at most `BOX_NAME_MAX_CHARS` code points);
  slabs, cards, banners and the match tag carry the side name (a team in full, a person per R22/R37) and FIT (75 %
  floor, then ellipsis); only a break-card title wraps to 2 lines.
- Mock px × 1.5 for the 1920 canvas; colours lime `#9ae600`, orange `#fb923c`, red `#ef4444`, plate
  `linear-gradient(#2c1a68,#1d1145)`; Barlow Condensed (`lib/fonts.ts:5-7`).
- Every user-facing string in all 4 `dictionaries/*/public.json` + `npm run i18n:gen-keys`; help/blog follow in the
  same PR (`.claude/skills/docs-follow-product/SKILL.md`).
- Never the full vitest suite, full `tsc`, full e2e or a bare `pnpm run build`; builds only via `seazn-env`.
- **No absence or removal guard tests (owner 2026-11-30).** A removal ships with no row proving the removed file,
  symbol, key, param or legacy row is gone, no "never reintroduced" sweep, and no "the legacy bug is no longer drawn"
  assertion. Positive tests of the replacement stay (the new design draws, the camera shows around a card).
- `/admin` (the gallery) is verified at 1280 only; every other surface at the canvas sizes 1920×1080, 1280×720, 640×360.

## Review Focus

1. **Opened mid-interval.** A viewer joins at half-time (or a tennis changeover): the clock cell reads `HT` at once (on
   a ledger that runs a clock, C10), no break card replays, and the break's sponsor still airs per the plan. A Pause or
   a Correct of the clock during the interval keeps `HT` (I4). Pinned in G2 (`intermission`) and G3
   (`breakCardMoment` mounted after the break's seq → none).
2. **Undo of the event that opened a break.** The HT whistle or the set-winning rally is voided: `intermission` returns
   to null, a queued break card is dropped and one on air is pulled, the set columns revert. On a browser or phone host
   the break's sponsor assignment is always deleted (neither host writes airings, P23); on the compositor, the second
   host (R53), an aired one is kept with one `cut_short` airing. A card that already aired never re-airs, even when its whistle comes back into
   the window (guard v3 rule 1), and a read whose source fell back pulls nothing (rule 3). Pinned in G2, G3u, G5c (the
   R40 matrix) and G8 (c)/(e)/(f).
3. **Shoot-out past the declared attempts, and a voided attempt.** Sudden-death pairs grow the tracker; a hockey retake
   (`void: true`) draws no dot; the dots' tally always equals the engine's. Pinned in G2 (`shootout` sweep) and G4b.
4. **A youth division (`first_initial`).** On a card, slab or tag "Arun K." stays "Arun K." — never re-initialled
   into "A. K." — and a pair masks per partner, decided by the side's `masked` flag (G2), never by the string's shape
   (`isPersonNameMasked`'s rule, `lib/name-display.ts:102-112`). In the box the side reads its R51 label: "ARUN K."
   whole (7 code points, within `BOX_NAME_MAX_CHARS`), and a longer masked name the code from its FIRST name ("Alexandra
   K." → `ALE`, R49) — never `K` (today's last-word rung, P13). The same label on the match centre and the hub. Expected
   values come from the RULINGS' forms (R49, R51), never from the function. Pinned in G2 (`masked`), G2b (labels on all
   three surfaces), G4a (`initialSurname`, commit 2) and G5a (box).
5. **A countdown with no trustworthy length.** Ice hockey with no declared period length, past its length, paused, or
   in a shoot-out: never a negative or invented countdown. Pinned in G1 (`clockLabelAt` direction rows).
6. **Undo of any event (R40).** A goal, a card (a second yellow takes BOTH its yellow and its red off), a penalty, a
   kick, a suspension, a whistle, a point that won a game, set or match: undone while its moment is queued (dropped),
   on air (pulled), after it rode out (never replayed — window re-entry included, the routine case for group 1, where
   clock taps count toward the 8-event window), and undone then re-recorded (shown once). Pinned in G3u and G5c through
   the real path (G5c also at the design's DOM), and in G8 (e)/(f) end to end.

---

## Spec and mock claims found false while pinning

| # | Claim | Found | Where it lands |
|---|---|---|---|
| P1 | Mock H1: the next hockey shooter "is named against the goalkeeper because the engine records both" | The engine records `person` and `goalkeeper` on the ATTEMPT, after it is taken (`period/kernel.ts:419-424`); before it, only the next SIDE is known (`detail.shootoutNext` = `expectedKicker(...)`, `:2882-2885`) | G4b: tracker footer names the next side, and the last attempt's taker v keeper |
| P2 | Mock I3 draws "SHOTS 41–38" on the end-of-overtime card while its data line says shots are left out | `detail.shots` exists only when shots were tracked (`period/kernel.ts:2900`) | G4b: row iff present |
| P3 | Mock clock reads "HT" at half-time | Football has no break phase: the HT whistle pushes H2 in the same event (`football.ts:1195`, break opened at `:3590`); the period kernel likewise (`period/kernel.ts:1130`). The wire then reads the next period at its start, paused — `45:00` (`server/overlay/project.ts:147-150,159-160`) | G2 `intermission` |
| P4 | R18 implies the missing football facts can be added to the engine summary | Football's `summary.detail` deliberately omits cards and unconverted penalties: §9.6 requires `summary(coarse) === summary(fine)` and `coarsen` drops score-neutral events (`football.ts:2969-2973`). An engine release cannot add them there | G2 projects from the folded state (`FoldedFixture.state`), as T5b does |
| P5 | Group 2 mock cites engine 11.1.0 (`c1459e1`) lines | The app pins `^10.0.4`; every pin here is `v10.0.4` | — |
| P6 | Mock: "ice hockey counts down, football and hockey up" as an engine fact | No sport declares a clock direction (no `countdown`/`clockDirection` in `src/sports`) | G1: `SportDesign.clock` |
| P7 | Mock logo opacity 0.5 (group 2) and 0.35/0.5/0.65 (group 1) | R24 rules 0.65 in the core (cricket T1 Step 9b) | Designs draw no logo |
| P8 | Mock E7/H3: penalty and penalty-corner moments "in the product" | `football.penalty`, `hockey.set_piece` reach the window with an EMPTY payload (absent from `RECENT_PROJECT`, `server/overlay/recent.ts:148-161`) and have no moment rule (`lib/overlay-moments.ts:389-405`); same for `football.shootout.kick` and `<key>.shootout.attempt` | G2 projectors, G3 rules |
| P9 | Mock ice-hockey penalty slab "TRIPPING, 2:00 MINOR" from existing data | The recent payload carries the class only (`recent.ts:116-121`); `reason` and the awarded `minutes` ride the payload (`period/kernel.ts:401-403`), and the effective minutes are the record's `minutes` else the class nominal (`period/suspensions.ts:46-50,111-122`) | G2 |
| P10 | Mock A2 goal minute "38'" from existing data | No minute on `RecentPayload` (`lib/overlay-recent-types.ts:35-66`); events carry `at: {period, elapsed}`, and the pad never writes the deprecated `minute` (grep -a `minute:` under `components/v2/scorepad` → none) | G2 `derived.minute` |
| P11 | Brief: "Toss/coin where the sport has one" | Of the seven sports only tennis records a toss on the wire (`tennisToss`, `live-score-data.ts:121`); football declares none (`football.ts:2542`); set-based kernels record a first server, not a toss | G0/G6: a Toss screen for tennis only |
| P12 | Period-kernel moments "name nobody without consent" | `summary.detail` of hockey/ice hockey ships raw person ids in FIVE fields — `suspensions` (`period/kernel.ts:2887`), `discipline` (`:2888`), `goalLog` (`:2891`), `shots` (`:2900`, `ShotRecord` `:602-608`) and hockey's `escalate`, a sorted list of person ids (`:2901`; `escalationHints`, `period/suspensions.ts:275-281`) — through the overlay's whole-summary pass-through (`project.ts:225`) | R38: G2 strips them; `public_fixtures_v` (`db/migration/deltas/V499__w4_fixture_joint_winners.sql:37`) still publishes `m.summary` — out of R38's scope, a PR-body line |
| P13 | R37 "the box uses the short code" reads as a surname | The code is `disambiguatedShorts` over the MASKED display name with `isPerson` true for individual AND pair entrants (`server/overlay/page-facts.ts:126-150`, `:142`); the person ladder starts at the LAST word's first 3 letters (`lib/public-site.ts:824-879`), so "Arun K." reads `K` and "Nadira Okonkwo / Priya Patel" reads `PAT`. Already on air today on the legacy bug | Resolved by R49/R51 (round 3): G2b changes the one function for all three surfaces; the box rows take their expected values from the rulings' forms |
| P14 | Review I2's strip list: "`person` and `goalkeeper` on each entry, plus `escalate`" | Two more person-id keys: `goalLog[].assists` (ordered person ids, `period/kernel.ts:554`) and `servedBy` on `suspensions` and `discipline` (`SuspensionDetail.servedBy`, `period/suspensions.ts:115-117`, schema `PersonId` at `period/kernel.ts:402`) | G2's strip covers both |
| P15 | Brief (I4): "clear when the second half starts", "from the engine's phase transitions" | Neither engine records a second-half start: the whistle IS the transition (football `:1195`, kernel `:1130`), and both phase tables admit a substitution, a card or a suspension in that phase while the teams are off (football `EVENT_PHASES` `football.ts:742-752`, kernel `EVENT_PHASES` `period/kernel.ts:805-814`). The only recorded start signals are a `.clock` with `running: true` and a play event that moves the match | G2's clear rule; C10 for a ledger with no clock |
| P16 | Review I8: sweep the seven sport keys with the overlay testids | The kit's DEFAULT seed is hockey — `seedOverlayFixture` (`e2e/overlay-kit.ts:173`, `sportKey: "hockey"` `:204`) — so every caller is owed at G4b whatever its filename: `overlay-compositor.spec.ts` (10 seed calls), `stream-overlay.spec.ts` (5), `overlay-moments.capture.ts` (5), `walkthrough/stream-credits.spec.ts` (2), `credits-tab-shots.spec.ts` (1), `visual/seeds.ts` → `visual/capture.spec.ts` (the `stream-overlay` rows, `visual/manifest.json:179`) — counts are `git grep -c` of the three hockey/football kit seeds at `9e88bcd173` | G4b's owed list |
| P17 | One length source serves the minute and the countdown | The app's `nominalSecondsOf` (`project.ts:58-71`) ignores the period kernel's per-label `cfg.periodSeconds`, which the engine's private `phaseLengths` honours (`period/kernel.ts:905-920`); no preset sets it (optional, no default — `hockey/DOMAIN.md:130`) | Found, not fixed (PR body): G1's countdown and G2's hockey minute share the gap; the fix is an engine export |
| P18 | R40 "undo then redo" | The engine has no redo: "voids are not themselves voidable" and "undo means re-recording the event" (`core/events.ts:497-526`); the pad's Correct today sends the replacement, then the void after its ack (`runAmend`, `pad-host.tsx:1728-1734`), which R55 replaced with one atomic request (its own PR, merged as #1333, `30c1dd8713`). A redo is a NEW event with a new seq; a Correct is not a redo (R56: the replacement is the same moment) | G3u: "shown once" = the re-recorded event airs once and the undone one never again; a corrected event never re-airs (Step 1b, R55-gated) |
| P19 | Review M12: "`phaseLengths` gives OT2's minute" | `phaseLengths` is private; the public order is the module's `playPhases(cfg)` field (`period/kernel.ts:772-778`, `:2750`; football `football.ts:2892`) | G2 `periodPlan`, `minuteOf` |
| P20 | Review I7: "penalty minutes … a per-side sum of the effective minutes" | The engine's per-side figure is PIM — `pimOf(cls)` = `cls.pim ?? cls.minutes` summed over `cardLog` (`period/suspensions.ts` `pimOf`; `sideMetrics`, `period/kernel.ts:2607-2624`), not served minutes; `pimOf` is not exported (no `period` entry point, `@seazn/engine/sports/hockey` exports only `hockey`) | G2 `penaltyMinutes`, guarded equal to the module's `standingsDelta(...).metrics.pim` |
| P21 | Round 2's G1: "the legacy bug airs carrom's and, until G5b, tennis's" toss card; G5a "keeps" tennis's | At Stage A the toss CARD is cricket-only: `stageIncoming` passes `cricketToss` (`lib/overlay-incoming.ts:48-50`) to `tossMoment`, which takes `OverlayCricketToss` (`lib/overlay-openers.ts:17-39`). Carrom's and tennis's tosses reach the page only as the slate's warming line (`overlay-slate.tsx:127` → `warmingLine`, `overlay-openers.ts:55-80`). And `scoringStarted` is cricket-only on the wire (`server/overlay/recent.ts:635`, `project.ts:233`), so a widened card alone would air mid-match on mount. Under the cricket T3 guard the toss position is `cricketToss ? 0 : TOSS_ABSENT`, so a tennis or carrom toss card would re-air after every match card or Reconnecting | G1: the generic producer, `playStartedOf`, the generic toss position |
| P22 | Review-2 I-5: tennis is the one group 2 sport with ids in `summary.detail` | Badminton, table tennis and volleyball ship them too: `detail.sanctions` (`setbased/kernel.ts:2705`), whose `SetBasedSanctionRec.person` is a person id (`:327-331`). Football's detail carries none (`football.ts:2966-2977`: `periods`, the shoot-out tally), nor cricket's (`cricket.ts:4253-4268`: entrant ids), nor generic's (no `detail`, `generic.ts:711-720`) | G2's table rows |
| P23 | Review-2 I-6 fix: on a browser host an undone break's assignment is "kept when the undo comes after the card airs" | `deleteUndoneUnaired` deletes every undone assignment with no `sponsor_airings` row (`server/sponsors/assign.ts:180-188`), and only the compositor's heartbeat writes airings (`server/sponsors/airings.ts:2-5`; Stage A `567b69b752`; spec F18). On a browser or phone host the assignment is therefore ALWAYS deleted, as the cricket plan reads it (`:845-847`). "Kept" is a compositor row | G8 (c) carries the aired-and-kept row; (b)/(e)/(f) assert deletion |
| P24 | Round 3 brief: share "group 3's `stripSummaryPersonIds(sportKey, …)`" | That keyed name is group 3's ROUND 1 (`cc6ed223e4^`, its `:395`, `:750`). Group 3's round 2 adopted this plan's unkeyed `stripPersonIds(summary)` (group 3 plan `:87`, `:113`, at `170fb775d0`), and its review-2 I5 asks for the keyed table | G2 owns `stripSummaryPersonIds(sportKey, summary)`; group 3 re-pins to it |
| P25 | R51 "the box shows the name itself when it is ≤ 8" — implied by changing the code function alone | Every overlay producer code is cut to `BADGE_MAX_CHARS = 4` code points in `overlaySideCodes` (`lib/overlay-model.ts:308`; `lib/public-site.ts:756`), so an 8-character label would air as its first four letters | G2b moves that cut to `BOX_NAME_MAX_CHARS` |
| P26 | Cricket round 11: "the groups plan's G1 generic toss replaces the `toss` arm, and its `sourceOf` answers per sport" (cricket plan `:622-625`, `:1941-1951`) | `POSITION_OF`'s arms take `d: OverlayLiveData` only, `stageRead(d)` likewise, and `OverlayLiveData` carries no sport key (`components/public-site/live-score-data.ts:69-127` at `cb03490fcc`). An absent toss gives no sport to read, and a sport-free `sourceOf` cannot tell a cricket fixture whose bundle fell back (position must be `null`) from a tennis fixture with no toss (`TOSS_ABSENT`) | Adopted by the cricket plan's round 12 (`3cf6822b8e`, `:1945-1951`): `stageRead(d, sportKey)` and both arm functions take the page's `sportKey` from T3 on, the core passes `props.sportKey` (`"cricket"` for cricket), and T3's arms ignore it. G1 therefore changes NO signature: it only replaces the `toss` arm, and owns the mutant "`stageRead` ignoring `sportKey`" |
| P27 | Round 3's G2: the R38 table is "applied in `projectOverlayLiveData`" with `stripSummaryPersonIds(sportKey, …)` | The projector has no sport key: `RowSnapshot` is `status`/`summary`/`outcome`/`last_seq` (`project.ts:15-20`), `CachedOverlay` carries none (`load.ts:72-84`), and `UNFOLDED` has no inputs at all. Only `inputs.sportKey` inside the cached fold knows it (`load.ts:132`) | G1 (moved from G2 in round 6, review-3 I2: G1's `scoringStarted` line at `load.ts:333` needs the key first): `loadOverlayLiveData` resolves the division's `sport_key` beside `venueTz` (`page-facts.ts:106` selects it the same way). G2 passes the same local to the projector, so the strip also runs on a fold fallback |
| P28 | Review-3 I4: the slate's `.ovl-slate-tile-code` is "a fixed 64 px cell in a `min-width` 164 px tile" | 64 px is the code's FONT size. The tile's 164 px is a `min-width` floor with 24 px padding, and its own comment says "The tile's width is a floor, not a fixed size" (`app/globals.css:2143-2153`), so the tile grows with its content | G2b's slate fit rule asserts the slate row stays inside the canvas; no width change |
| P29 | Review-3 I6: the point-state kinds include `point.game` on `GAME_UNIT_SPORTS` | `pointState.kind` is `"break" \| "set" \| "match"` (`lib/overlay-recent-types.ts:99`). A game-unit sport's `point.set` only READS "GAME POINT" (`lib/overlay-moments.ts:358-360`); the kind is the same | G3u counts `point.break`, `point.set` and `point.match` |
| P30 | Review-3 I4: `e2e/seo-meta.spec.ts` is one of the poster/OG specs the label sweep missed | It fetches the home, marketing and shared competition cards only (`:49-57`), never a fixture's poster or OG image | G2b runs it singly as the OG route's regression net; the fixture poster and OG label are checked in G2b Step 7's visual |
| P31 | R58's examples: an ACE corrected to a fault "swaps the face" on air | No rule raises a moment for a fault: the tennis rule set has `ace` (`lib/overlay-moments.ts:330-341`) and nothing for a fault (no `fault` in the file at `origin/main`), so there is no face to swap to | ACE → fault is a row where the event raises no moment: on air it leaves, finished nothing airs, queued dropped. It never re-airs, which is R58's point |
| P32 | R59 (a) and the `g12m30a1` mock: the scorer row only needs consent-resolved names brought on; a full-match scorer list is there to project | Football keeps no goal log: its state holds `goals` counts only (`football.ts:636`, engine `v10.0.4`), and the module's own `playerStats` walks the `football.goal` events (`:2266-2272`). Hockey and ice hockey keep `state.goalLog` (`period/kernel.ts:549-561`), appended only when a goal names a person or carries detail (`:1243-1254`), and R38 strips its `person` from `summary.detail`. Today a scorer's name reaches the wire only inside the 8-event recent window (`OVERLAY_RECENT_WINDOW`, `lib/overlay-recent-types.ts:118`) | G2 collects the list in `replayDerived`'s replay for all three sports (one source); the engine's own records are the test oracle |

## Calls made here (owner may overrule at review)

- **C1. One `SportDesign` per sport**, built by `clockGoalDesign(sport)` and `setDesign(sport)`. Per-sport facts
  (corner, clock direction, break cards) are then flat fields, and `designFor` stays a table lookup.
- **C2. One new break item, `break-card`**, appended to `BREAK_ITEM_KINDS`; cricket and the legacy bug append it to
  their `breakOrder` and never draw it (T1's permutation guard keeps holding).
- **C3. `BREAK_CARD_HOLD_MS = 6_000`** for every break card (group 1 mock: card 0.8–7 s; group 2: 0.4–5 s).
  **`MATCH_WON_HOLD_MS = 8_000`** (the toss card's 8 s precedent, `overlay-moments.ts:54-55`).
- **C5** is round 1's "full name, also for singles", overruled by R37 (spec :62, §11.9). The number is not reused
  (review-2 m6): the box rule is now a ruling — R37 as amended by R49 and R51 — not a call. `boxNameOf` stays dropped.
- **C7. Match-screen mocks draw cricket's chosen option per screen (R16)**, not a fresh A/B, so the sign-off is on
  content per sport, not on layout.
- **C8. A scored open-play penalty airs the GOAL slab** (with the existing penalty-goal key), not the mock's
  "PENALTY … SCORED 57'": one slab per goal. The PENALTY slab carries saved / missed / post — exactly
  `PenaltyOutcome`, which excludes `scored` (`football.ts:349`).
- **C9. MATCH WON airs only on a decision reached by a sport event.** A `core.forfeit` (walkover, retirement,
  `core/events.ts:265`) or a departed side (`OverlaySide.departed`, `lib/overlay-model.ts:54`) airs none; the Result
  scene states the method. The test reads G2's `decidedType` (the deciding event's type) beside `decidedSeq`: `recent`
  excludes `core.*` (`recent.ts:179-182`), so the window cannot answer it (review-2 m7).
- **C10. `intermission` is withheld on a ledger with no `.clock` event.** Nothing records the next period's start
  there (P15), so an `HT` cell would sit through a goalless half. Without a clock the cell is absent in play anyway
  (`clockOf` → undefined, `project.ts:136-138`), and the break card still airs from `breaksOpened`. **Accepted
  residuals, each pinned by a row so they are decisions, not accidents:**
  - (m2) on a ledger that ran a clock in H1, a second half whose Start is never pressed and that records no goal,
    penalty, shot or set piece keeps `HT` on air until the next break or the decision — common at bands 0–1;
  - (review-2 gap 6) the clear rule reads `running: true` from ANY clock writer. The pad's Correct at HT publishes
    `running: false` (review-2 §3). G2 lists every other writer (`git grep -a -n -E '\.clock"|publishClock'
    -- apps/web/src`, pasted) with what its Correct publishes at an interval; a writer that publishes `running: true`
    clears HT, and is named in the PR body.
- **C11. The new designs keep `data-testid="ovl-side-home"` / `"ovl-side-away"` on their two side rows**, and T4's
  `ovl-sponsor-card`, so the sponsor specs' "the overlay drew the match" anchors hold. `.ovl-bug` and `.ovl-bar` stay
  the legacy bug's; a spec that reads them moves to a sport still on it.
  **Pinned names (G4a review I2; the clock-and-goal design carries them from its first commit):** side rows
  `ovl-side-home` / `ovl-side-away` (home first, each holding its own label and score), design root
  `ovl-design-clock-goal`, clock cell `ovl-clock`; the design's own `cg-*` ids stay beside them as extras. The set
  design pins `ovl-design-set` the same way in G5a.
- **C12. The title banner at a major break names the break**, through one optional caption on T4's banner; cricket
  passes none. Both mocks draw `<span class="tier">TITLE SPONSOR · HALF-TIME</span><b>NORTHSTAR</b>`: the prefix is
  the TIER label and the break, and the sponsor's name is separate (review-2 m4). So the caption is
  `overlay.sponsor.atBreak` "{tier} · {break}", with the tier label from T4's tier-label key (re-pin by name; created
  here as `overlay.sponsor.tierLabel.<tier>` only if T4 has none) and one caption key per MAJOR break kind,
  `overlay.breakCaption.<kind>` ("HALF-TIME", "PERIOD BREAK", "SHOOT-OUT BREAK" in g1; "SET BREAK", "GAME BREAK" in
  g2), swept against every major kind in `CLOCK_GOAL_BREAK_CARDS`/`SET_BREAK_CARDS` (sizes read from the engine).
- **C13. The generic toss card covers every arm of `overlayTossOf`, carrom's included** (group 3's ask, its review-2
  I1). From G1 on, carrom's toss card airs on the legacy bug ("{side} BREAKS FIRST", the existing
  `overlay.toss.breaksFirst`), as cricket's does today; group 3 owns carrom's rows and may override its `playStartedOf`
  arm. A PR-body line names the change.
- **C14. MATCH WON is gated by a design declaration, `SportDesign.outcomeMoments`** (review-2 I-4), in the shape group
  3's C2 extends (`OutcomeMoment = "matchWon"` here; group 3's H1 adds `"matchDrawn"`). The legacy bug and cricket
  declare `[]`; `clockGoalDesign` and `setDesign` declare `["matchWon"]`. A `moment`-kind graphic would otherwise
  reach every design that draws `moment` (the legacy stage renders an unknown graphic as a generic slab,
  `overlay-stage.tsx:520-524`), so cricket and group 3 would air "MATCH WON", against the cricket plan (`:246-249`).
  **Stated plainly (round 6, after group 3's review-3 I3): this is intended.** MATCH WON never airs on the legacy bug
  or on cricket, before a switch or after it. Cricket's end is its Result card (cricket plan `:246-249`). A sport still
  on the legacy bug (carrom, generic, chess until group 3's switches) gets no MATCH WON from this plan, so its interim
  MATCH WON count is 0. After group 3's switches its own designs decide: its C2 gives carrom and generic
  `["matchWon", "matchDrawn"]` and chess none. Group 3's H1 widens `OutcomeMoment` for that and leaves every list G1
  merged as it is.
- **C15. A pair's label widens through its partners together** (R49 fixes only the first rung, `O/P`): `O/P`, then
  each partner's first two letters of the last word (`OK/PA`), then three (`OKO/PAT`), then the positional tie-break;
  every rung at most `BOX_NAME_MAX_CHARS`. A masked person's ladder starts at the first name (`ARU`, `ARUN`, then first
  two letters + the surname initial, `ARK`), clamped at `BADGE_MAX_CHARS`.
- **C16. Two equal R51 labels fall back to codes.** When both sides' name-labels are equal (two "SMITH"s, two "HAWKS"),
  both sides take their R49 codes, so the "never equal" invariant of `disambiguatedShorts` still holds. Equality is
  judged over the FINAL pair of strings, so a label equal to the other side's code falls back too (review-3 M3).
- **C17. R49/R51 run as their own Opus task, G2b, in Batch A** — not inside G5a, where the spec (R49) and the round 3
  brief put them. G4a's bug (before G5a) and G5a's box both read the label and import `BOX_NAME_MAX_CHARS`, and the
  change is lib and server work on three surfaces. G5a stays a design task that consumes it.
- **C18. An own goal is listed under the side it was CREDITED to, marked "OG"** (`scorers[].ownGoal: true`; new key
  `overlay.result.ownGoal` "OG" in all 4 locales, G6). The signed mock draws no own goal, and listing the striker
  under his own side would contradict the score beside it. The GOAL slab already reads an own goal the same way
  (`recent.ts:105`, `overlay.moment.ownGoal`).
- **C19. R60's "a new fact" covers a slab the same Correct newly raises** — a point corrected so it now ends a game:
  the SET/GAME slab beside the changeover card. It airs once, as the break does; no earlier item exists to re-air.
  R58 ruled only an existing moment whose kind changes.

Round 1's C4 and C6 are now rulings R33 and R34.

## Rulings applied (spec §1, R33–R51; R41–R48 are group 3's)

| Ruling | Replaces | Effect here | Lands in |
|---|---|---|---|
| R33 football minute = the clock's minute | C4, Q1 | `38:05` → `38'`, `45+2:10` → `45+2'` | G2 `minuteOf`, G4a slabs |
| R34 Law 12 | C6, Q2 | Already the engine's counting — `cardCounts` (`football.ts:1275-1284`), `playerStats` `yellow_cards`/`red_cards` (`:3121-3128`); tests read those predicates, never a typed table | G4b YELLOW/RED rows, G3u second-yellow undo |
| R35 sin bin later | Q3 | `football.sinbin.*` draws nothing this round | Not placed |
| R36 tennis doubles: serving side only | Q4 | No serving partner named (T5b; F14) | G5a server marker, G5b changeover card |
| R37 box short code; cards initial + surname (box rule amended by R49/R51) | C5 (overruled), Q5 | `OverlaySide.short` in the box; R22 names on every card; a `masked` flag | G2, G2b, G4a, G5a, G0, Review Focus 4 |
| R38 strip person ids from the overlay wire | P12, Q6 | A keyed per-sport table over every registry sport: hockey/ice hockey's five fields (P12, P14), tennis's `persons`/`sanctions`/`interruptions` (review-2 I-5), the set-based `sanctions` (P22); carrom and chess rows owed to group 3 | G2 strip step; PR-body line for `public_fixtures_v` |
| R39 period-sport minute | I6 | Field hockey cumulative `28'`; ice hockey `P2 07:23` | G2 `minuteOf` / `derived.periodTime`, G4a slabs |
| R40 undo works for every sport event | — | Every overlay effect reverses through the real path, on the cricket T3 retract guard | "Undo matrix (R40)", G1 (toss), G3u, G5c, G8 (c)/(e)/(f) |
| R49 masked code from the first name; a pair `O/P` | P13, review-2 I-7 | `ShortSide` gains `masked` and `pair`; one function, every sport's box, the legacy bug included | G2b (C17), G5a box rows |
| R50 designs import boundary | review-2 m14 | Every design task inherits cricket T1 Step 8a's guard; G4b's `laterAsOf` moves into a pure `lib/` module | Batch B shared notes, G4b |
| R51 all three surfaces; the name when ≤ `BOX_NAME_MAX_CHARS = 8` | R37's "box uses the short code" | One shared constant and function for the overlay, the match centre and the hub; 320/768/1280 checks there | G2b; G4a/G5a import the constant |
| R55 atomic Correct, its own PR | R54's own Opus task in this plan (never added: round 6 held it) | Not built here. Every Correct row drives the real atomic path and is gated on `fix/atomic-correct` merging (met: #1333, `30c1dd8713`); one never-both-events row per group, killed by a split-request mutant | Undo matrix "Correct", G3u Step 1b, G5c, G8 (g), Sequencing 11 |
| R56 a corrected event never re-airs | round 5's "an amendment re-airs once" | The replacement is the same moment through cricket T3's mapping (round 14, `replaces_event_id`): on air its face updates silently, finished it stays finished, a corrected break takes no second assignment | G3 (ids), G3u Step 1b, G5c, G8 (g) |
| R58 a kind-changing correction never re-airs | cricket round 14's "airs the new kind once" (its Q12), and round 7's "a Correct that removes the moment" for a kind change | A moment's id survives a change of kind: on air the face swaps within the hold, finished nothing airs, queued it airs once as the new kind. Mutant: moments keyed by kind + root seq | Undo matrix "Correct", G3u Step 1b, G5c, G8 (g) |
| R59 match-screen mocks signed off (`g12m30a1`) | G0's owner sign-off gate, and the mock's "Found while drawing" owner calls | G0 DONE. (a) `scorers` on the wire; (b) the pre-start bug and box; (c) the Result FIT rule; (d) best-of-5 tennis; (f), (g), (h) as drawn. (e) is group 3's | G0, G2, G6 |
| R62 every overlay word in the org's language | every English literal the designs and scenes were to draw | Each group 1/2 word from `public.json` in 4 locales; the ONE language sweep extended by G4a, G4b, G5a, G5b, G6, each with a literal-word mutant | G4a, G4b, G5a, G5b, G6 |
| R63 Reconnecting lines "Live score / Live stream reconnecting…" | R28's "Score / Camera reconnecting, back shortly" | Cricket T2 owns the keys and copy; G6 draws them by host and adds no key. Amended 2026-12-03 (G10 F2): the score line is the stale marker on phone/browser, the stream line the compositor's card | G6 |
| R60 a correction that opens a NEW break airs it once | — (round 8 ruled only a break that existed before the Correct) | The break is a new fact: its card airs once and `sponsor_assignments` holds ONE row for it. Mutant: every corrected root treated as already aired | Undo matrix "Correct", G3u Step 1b, G5c |
| R65 the legacy bug is deleted; generic is the fallback | — | Every legacy-bug row here is temporary, marked "(temporary, R65)"; group 3's deleting task re-targets or deletes it | Global Constraints, the marked rows |

---

## Spec §11 — groups 1 and 2

Moved into the spec as §11 (`docs/superpowers/specs/2026-11-29-per-sport-overlay-design.md`). The spec is the authority; this plan carries no copy.

**Spec amendments owed** (the spec is not this plan's file; routed to the orchestrator, review-2 §2):
- §11.3's R38 list: add tennis's `persons`, `sanctions` and `interruptions[].person`, the set-based `sanctions[].person`
  (P22), and the keyed-table shape (G2).
- §11.4's hockey row: a size per kind, as the football row has — `quarter_end`, `half_time` and `shootout_break` are
  all major (`period/kernel.ts:3296-3298`; review-2 m13).
- §11.6's box line, which still reads "Box: every side by its code … (C5)": replace it with R49/R51's name-or-code
  label (`BOX_NAME_MAX_CHARS`). C5 is overruled.
- **Dispatch gate (review-3 M6):** these amendments are in the spec before G1 dispatches, so a builder reading §11
  never builds C5 or misses tennis's R38 paths. The coordinator applies them; this plan's commits touch only this
  file.
- R49's "fixed in the groups plan's G5a": G2b (C17).

---

## Undo matrix (R40)

The coordinator's rows, per sport × event kind, on the cricket plan's retract guard and real path (review-2 I-1, I-2).

**Real path** = cricket T3's (`overlay-stage-undo-moments.test.tsx`, cricket plan `:2228-2304`), on T2's
`components/overlay/__tests__/_live-harness.ts` (`:1459`), DB-gated:
- the ledger is written through the real `scoreEvent` (`server/usecases/scoring.ts:557-608`, `assertUndoTarget`
  included), each payload from `server/overlay/__tests__/_ledgers.ts` (G2) and parsed by the module's own schema;
- undo = `core.void` with the event id through `scoreEvent`, as the pad and `e2e/stream-overlay.spec.ts:846` send it;
  the activity Void = the same envelope on a NON-newest seq; a Correct = the pad's real Correct after R55's PR, ONE
  request that voids the old event and records its replacement (linked by `score_events.replaces_event_id` on the replacement row) in one transaction
  with one nudge (the Correct gate, below); a re-record = a new event with a new seq (P18); a clock Correct = the `.clock`
  payload `publishClock` writes (`pad-host.tsx:2704-2722`), which is a new event, not R55's Correct;
- then the real overlay route → `loadOverlayLiveData` → the core → `stageIncoming`/`stageRead`/`nextBaselines` →
  `useMomentQueue`,
  each `changed` being `scoreEvent`'s own publish through the bus;
- read off the DOM (`data-onair`, `data-onair-phase`, each slab's `data-seq`/`data-kind`/`data-phase`), every `hold`
  recorded by id;
- every row on BOTH page paths, `host=phone` FIRST (R53: the primary host) and then the browser host (`?key=`),
  counted rows × 2, exact.

No fixture at either end (AGENTS.md class 1). G3u's driver `components/overlay/__tests__/undo-path.ts` wraps this; its
round 2 pure composition (`foldOverlay` → `projectOverlayLiveData` → `buildFrame` → reducer) is gone, because it
hand-built the row and the window (review-2 I-2).

**The guard (cricket T3, guard v3 at round 11, rules 1–8, cricket plan `:582-740`; names `:1923-1980`).**
- **Rule 1:** a LEDGER id (a moment whose `seq` is the ledger seq that raised it) is never forgotten. It stays in
  `seen` for the page's life: a voided event never returns and a redo is a new seq (P18).
- **Rule 2:** a POSITION id (`retractBy: PositionProducer`, a synthetic seq a redo re-derives unchanged) leaves `seen`
  only when `isProvenUndone(id, by, read)` holds: `read.positions[by]` is a number below the id's seq. `null` is no
  evidence. Producers register in T3's `POSITION_OF` (`lib/overlay-incoming.ts`), one arm per member with `sourceOf`
  and `of`; `stageRead` nulls a position whose source fell back.
- **Rule 3, the pull:** an id QUEUED or ON AIR and absent from the stage's list is dropped or pulled only if its source
  is known on that read (`read.known[momentSource(m)]`, `momentSource(m) = m.source ?? "window"`).
- **Rule 4:** `MomentRead = { lastSeq, known, positions }`. `known` holds one bit per `OverlaySource` (`"fold" |
  "window" | "cricket" | "plan"`), from the loader's one wire field `OverlayLiveData.fellBack`; `"fold"` makes all four
  unknown.
- **Rules 5–7:** `useOverlayLive` drops a staler read; the fold is bounded at its key (`seq ≤ lastSeq`); T3's
  `nextBaselines` takes `moment` from the mount snapshot's row `lastSeq`, which no fallback touches.
- **Rule 8:** a toss hidden by a match card or by play starting keeps position 0, so it is never forgotten; an undone
  toss falls to `TOSS_ABSENT` on a known read and is forgotten.
- **Round 12, what a kept item SHOWS:** an item kept on air across a fallback stays VISIBLE until its hold ends. A face
  that is not carried on the moment comes from T3's `nextFaces` (`StageFaces`: per source, the last snapshot whose
  source was known), never from the read that fell back. And `stageIncoming` stages NO sponsor from a read whose plan
  is unknown; the next known read stages it.

This plan's effects under it (the coordinator's round 4 ask: each card decided):

| Effect | Id | Keyed | Leaves `seen` | Source (rule 3's pull gate) |
|---|---|---|---|---|
| GOAL, CARD, PENALTY, kick, attempt, set piece, SET/GAME slab — incl. every shoot-out kick or attempt card | `<seq>:<kind>` | LEDGER: its own event's seq | never (rule 1) | `"window"` (absent `source`) |
| break card — the period/HT/END card, the shoot-out break card, a set/game-end, changeover, interval or timeout card | `<opener seq>:breakCard` | LEDGER: the REAL seq of the event whose `derived.breaksOpened` opened it, like the cricket innings card | never | `"window"`: staged from `recent` (G3) |
| MATCH WON | `<decidedSeq>:matchWon` | LEDGER: the deciding event's seq | never | `"window"`: `decidedSeq` is computed in `replayDerived` (G2); a stopped replay already marks `window` (T3 rule 4's `recent.ts:538-544` row) and nulls it (G2, m3) |
| break sponsor | `<seq>:sponsor.<kind>` | LEDGER | never | `"plan"` (T3) |
| toss card (tennis here; cricket unchanged; carrom's arm carried, its rows group 3's) | `0:toss` | POSITION (`retractBy: "toss"`), registered by G1 as the `toss` arm of `POSITION_OF` | when its position falls below 0: `TOSS_ABSENT` on a read whose toss source is known | per sport, from where the wire field is folded: cricket `"cricket"` (the bundle, `load.ts:323`), tennis and carrom `"fold"` (`carromTossOf`/`tennisTossOf` over `folded`, `project.ts:247,250`) |

**What each kept card shows (round 12).** The break card carries its `breakCard {kind, size}` on the moment, and
MATCH WON its headline; any score or result either draws comes from `frame.live`'s ROW fields (`summary`, `outcome`,
`lastSeq`: `project.ts:225-228` copies them from the fixture row, which no loader fallback touches). So neither needs a
face. A break sponsor and the title lockup draw from `faces.plan` (T3, T4). No group 1/2 design reads a card's face from
a fold-sourced field (`shootout`, `footballCards`, `penaltyMinutes`, `clockAsOf`) or a window-sourced one; the Batch B
notes make that a rule.

So this plan adds NO `PositionProducer` member; it REPLACES the `toss` arm (G1). No group 1/2 card has a synthetic seq:
the period card the cricket plan imagines as a position producer (`:859-861`) is keyed here on the opener's real seq,
which a redo replaces with a new one. The state-shaped effects (score, counts, `intermission`, clock cell, timers,
columns, server marker, tracker dots) are not moments: each re-derives from the bounded fold.

| Sport | Event kind (event type) | What the overlay drew | Undo / void | Correct (R55-gated; R56 the same moment) | Proven |
|---|---|---|---|---|---|
| Football | goal (`football.goal`) | score, GOAL slab with `derived.minute`, `after_goal` rotation look | score re-folds; slab dropped / pulled / not replayed; its minor sponsor follows the break rule below | the same id: on air the slab's scorer and minute update silently; finished, never re-airs; its `after_goal` sponsor takes no second assignment; never both goals (the never-both row) | G3u, G8 (e), G8 (g) |
| Football | card (`football.card`), incl. `second_yellow` | CARD slab, `footballCards`, YELLOW/RED rows | slab as above; a voided `second_yellow` takes one yellow AND one red off (R34, read from `playerStats`) | the same id (on air updates silently; finished stays finished); the counts re-derive and no read counts both cards | G3u, G5c (rows) |
| Football | open-play penalty (`football.penalty`) | PENALTY slab + outcome | as a slab | the same id: the outcome line updates silently on air; never re-airs once finished | G3u |
| Football | shoot-out kick (`football.shootout.kick`) | kick slab, tracker dot, tally, `next` | dot gone, tally = the engine's, `next` recomputed; slab as above | the same id; the dot and the tally re-derive | G3u, G5c (tracker) |
| Football | HT / END / FT whistle (`football.period`) | `intermission`, clock cell `HT`/`END Qn`, break card, the break's sponsor | `intermission` → `null`; card as a slab; the break's assignment deleted on browser/phone (P23); on the compositor an aired one kept with one `cut_short` airing | a Pause or a clock Correct at the interval keeps it open (I4); a Correct of the whistle event: the break card and its sponsor are the same moment, with no second `sponsor_assignments` row (R56) | G2, G3u (state, sponsor), G5c (card) |
| Football | extra-time start (the H2-end whistle that pushed `ET_H1`; the first `ET_H1` Start) | `END OF NORMAL TIME · EXTRA TIME NEXT` card, `FT` cell | whistle voided → back in H2 play, card dropped/pulled; the Start voided → the interval reopens | as above | G2, G3u, G5c |
| Hockey, ice hockey | goal (`<key>.goal`) | score, GOAL slab with minute / period time | as football | as football | G3u |
| Hockey, ice hockey | suspension (`<key>.suspension.start`, `.end`) | card/penalty slab, timer, power play, strength, PIM | start voided → timer and slab gone, strength reverts, PIM falls by the class's PIM; `.end` (ended early) → timer leaves; `.end` voided → timer returns | a clock Correct moves the reading → remaining recomputed; a Correct of the suspension: its slab is the same id, the timer re-derives | G3u, G5c (timers) |
| Hockey, ice hockey | shoot-out attempt (`<key>.shootout.attempt`) | attempt slab, tracker dot | as the football kick; a `void: true` retake never drew | as the football kick | G3u, G5c |
| Hockey, ice hockey | set piece (`<key>.set_piece`, kind `pc`/`stroke`/`ps`) | PEN. CORNER / PEN. STROKE / PENALTY SHOT slab + outcome | as a slab | the same id: the outcome line updates silently; never re-airs once finished | G3u |
| Hockey, ice hockey | period end (`<key>.period.advance`) | `intermission`, `END …` cell, break card, sponsor | as the football whistle | as football | G2, G3u, G5c |
| Group 1 | clock (`<key>.clock`) | clock cell (G1, up or down), every timer measured against it | a voided Start/Pause → the cell reads the previous anchor (`clockOf` reads the latest anchor of `active`, `project.ts:131-161`); voided at the interval → `intermission` as above | a Correct → the new anchor; never clears an interval (I4) | G3u |
| Tennis, badminton, table tennis, volleyball | point (the sport's point/rally event) | points or games cell, deuce/AD, tiebreak tab, server marker | each re-derives from the fold — the route's answer equals a twin ledger's that never had the event | the cells re-derive, and no read shows both points (the never-both row) | G3u, G5c (DOM) |
| Group 2 | point that wins a game or set | SET/GAME slab, finished column | column removed, slab dropped / pulled / not replayed | SET/GAME is the same id; a Correct that hands the game to the other side removes it (pulled, as an undo) | G3u, G8 (f) |
| Group 2 | ACE (a point whose `payload.kind` is `"ace"`, `lib/overlay-moments.ts:330-341`; every group 2 sport whose point schema admits it, read from the engine's `eventSchemas`, review-3 I6) | ACE slab, the server named per R37 | as a slab: the four timings; the point's state re-derives as the "point" row | the same id; a Correct to a non-ace point removes it (pulled) | G3u |
| Group 2 | BREAK / SET / MATCH POINT (`derived.pointState`, `fresh`-gated, `lib/overlay-moments.ts:343-362`; kinds `point.break`, `point.set` — read GAME POINT on `GAME_UNIT_SPORTS` — and `point.match`, P29; review-3 I6) | point-state slab | as a slab: the four timings. `fresh` is re-derived from the void-resolved stream (`prevPoint`, `recent.ts:463,529-535`), so after a void the next point that reaches the state airs once under its OWN seq, and the voided point's slab never airs again | the same id; `fresh` re-derives over the corrected stream | G3u |
| Group 2 | the break a set/game end opened (`set_end`, `game_end`; also `changeover`, `interval`, `timeout`) | break card, the break's sponsor | as the football whistle | the card and its sponsor are the same moment: no second assignment | G3u (sponsor), G5c (card) |
| Tennis | toss (`tennis.toss`) | toss card (G1's generic producer; on the legacy bug until G5b (temporary, R65), then the set design) | voided → `tennisToss` absent → position `TOSS_ABSENT` on a known fold → dropped / pulled and forgotten; re-recorded → airs once; hidden by a match card, Reconnecting or the first point → position stays 0, never re-aired (cricket T3 rule 8, now generic); a fold fallback → position null, nothing pulled or forgotten | position-keyed: a corrected toss keeps position 0 and is never re-aired | G1 (reducer), G3u |
| Groups 1, 2 | the match tag (G1: visible while a `break-card` is on air) | the tag beside the bug/box | leaves with its card; returns with the card, once, on the redo | stays with its card; a Correct changes nothing | G5c |
| Groups 1, 2 | the deciding event | MATCH WON (`outcomeMoments`, C14), Result | MATCH WON pulled on a known window; on phone and browser hosts the programme returns to live. The compositor's Final after an undo is the seazn-hosted session's call (cricket plan `:862-864`) | MATCH WON is the same id. Refused today (R55's finding); possible once the PR validates without the voided event | G5c, G6, G8 (f) |

**Correct (R55, R56; spec `5f2dc20433`).**
- **R55.** Atomic Correct was its own PR (`fix/atomic-correct`, merged as #1333, `30c1dd8713`), outside this plan: no
  task here builds it, and no step voids first. Before it, `runAmend` sent the replacement, then the void after its
  ack, so every reader saw both events for one round trip (the owner's probe, 15/15), and a Correct of the
  match-deciding event was refused. Now ONE request writes the void and the replacement at tip+1 / tip+2 in one
  transaction, the replacement carrying `score_events.replaces_event_id`; correcting the deciding event succeeds
  (`server/engine-db/__tests__/atomic-correct.test.ts:350`), and a replacement of another TYPE is refused by name
  (`:224`), so a kind change that needs another event type is recorded unreachable by name.
- **The Correct gate — MET** (#1333, `30c1dd8713` on `main`). Every Correct row in this plan (the matrix's Correct
  column, G3u Step 1b, G5c's Correct rows, G8 (g)) drives the merged path on a branch based at or after
  `30c1dd8713`. None is skipped, marked to-do, or run against the old two requests.
- **R56, the same moment.** This plan consumes cricket T3's replacement→moment mapping (cricket round 14, `e1f1df3a2b`:
  `correctionRootOf(envelopes)` in the loader, `RecentEvent.rootSeq`, and `faceKey` for the silent swap, `:2039-2047`;
  the ledger field is `score_events.replaces_event_id`, served on `GET /fixtures/{id}/events`): a replacement's ledger id is the id of
  the event it replaces, so the guard sees one id. On air → the item stays, with one hold, and its face updates
  silently from the replacement. Finished → it stays finished (rule 1). Queued → it airs once, with the corrected face.
  Every ledger id this plan mints goes through that mapping: every slab (GOAL, CARD, PENALTY, kick, attempt, set piece,
  ACE, SET/GAME, point state), the break card, the break sponsor and MATCH WON.
- **R58, a change of KIND is still the same moment.** Goal → own goal, a penalty goal → an open-play goal, a card's
  colour, ACE → fault, a point's winner. The id must not move with the kind. Cricket round 14 keys `${rootSeq}:${kind}`
  (its `:2942`), which R58 overrules, so the key's new shape is cricket T3's to land and is re-pinned at dispatch.
  Whatever its shape, it stays distinct for two moments ONE event raises at once (an ACE that wins a game raises ACE
  and SET/GAME), and never includes the kind. On air → the face swaps to the corrected kind within the SAME hold (one
  hold by id, no `out` then `in`). Finished → nothing airs, and the score box and tables show the corrected total.
  Queued → it airs once, as the new kind. **Mutant: moments keyed by kind + root seq** → the corrected kind mints a new
  id, so the finished rows' zero-airings count goes red.
- **A correction after which the event raises NO moment in that place** (ACE → fault, where a fault raises none, P31;
  a game-winning point whose corrected winner ends no game) leaves that id absent from a known read. On air it leaves,
  because there is no face to swap to; finished → nothing airs; queued → dropped. It never re-airs.
- **R60, a correction that OPENS a break** that did not exist before (spec `c933be7724`, Q13): a point corrected to
  the other side so that it now ends a game or a set, where the ledger opens a changeover or a set break. The break is
  a NEW fact, not a re-air: its card airs once and its sponsor takes ONE assignment. Its ids go through the same
  mapping (`<root seq>:breakCard`), and no earlier read held them, so rule 1 has nothing to keep out. The SET/GAME
  slab the same Correct raises airs once too (C19). A second Correct that hands the point back removes them, as the
  bullet above. **Mutant: every corrected root treated as already aired** (R56 over-applied: an id whose `rootSeq`
  differs from its own seq never stages) → the R60 rows' one airing and one assignment count 0.
- **Offered rows only.** A Correct row exists only where the pad offers Correct on that row (`canAmendRow`,
  `activity.tsx:228`, as the PR leaves it; re-pinned at dispatch), and the driver asserts the offer. A row the pad does
  not offer is recorded as unreachable, by name.
- **Never both events, one row per group (R54, R55):** football, a goal's scorer corrected; tennis, a point corrected
  to the other side. The harness records every route answer the page receives during the Correct, with one forced read
  after each server write; none shows both events (football never counts two goals for one; the tennis points cell
  never counts both points), with reads counted > 0. Mutant: the request split in two (the pre-#1333 order: the replacement,
  then the void after its ack, with a read between) → the row sees both events and dies.

**Every moment-shaped row runs:**
- **The four timings, each a positive and negative pair.** The undone event's effect is gone, AND a neighbouring event
  that was not undone keeps its effect (the moment queued beside it still airs; the earlier finished moment stays
  unreplayed; the first goal's score stays). The timings: undone while QUEUED → dropped; while ON AIR → pulled; AFTER
  it rode out → never replayed; undone then RE-RECORDED → airs exactly once after the redo.
- **Out of order:** the activity Void of a non-newest event (a goal with a later card; a game-winning point with later
  points, where the fold may then make a LATER point the game winner, whose new slab airs once).
- **Window re-entry (review-2 I-1).** The window is the last `OVERLAY_RECENT_WINDOW = 8` surviving non-core module
  events (`server/overlay/recent.ts:176-183`, `lib/overlay-recent-types.ts:118`). Every `football.clock` (Start, Pause,
  Correct), `.sub` and `.shot` counts toward it, so the HT whistle routinely ages out in the second half. The row:
  the event leaves `recent` (asserted on the route's own answer: anti-vacuity), the newest event is undone, the event
  is back in `recent` (asserted), and its moment holds 0 times — rule 1: its ledger id never left `seen`, so these rows
  are killed by T3's forget-ledger mutant. Pair: a fresh event of the same kind holds once. One
  row per NEW producer: penalty, kick, attempt and set piece in G3u; break card (HALF-TIME pushed out by `.clock` and
  `.sub` events; a set-end card pushed out by rallies) in G5c. MATCH WON is listed from `live.decidedSeq`, not the
  window, so re-entry cannot change its list membership: G5c pins that module events after the decision (where the
  engine admits any) and an undo of the newest change nothing, and records the case unreachable, by name, for a module
  that refuses play events once decided.
- **Undo and redo in one read (review-2 m12).** The harness holds the bus, writes an undo and then a re-record (the
  scorer's two actions; the re-record is a NEW event with no `replaces_event_id`, so it is not a Correct, P18), then
  releases one `changed`. A ledger slab: the old one is pulled (absent from a known window) and the new seq airs once.
  The toss: the position stays 0, the id never leaves the list, and it is not re-aired (T3's carve-out, its RP10).
- **Fallback reads, one row per source this plan's moments read, per group** (T3 rule 4; the stub shapes are T3's
  RP6/RP7): the fold (the `unstable_cache` stub throws once for THIS path's key, `overlay-fold-v7` on the browser host,
  `overlay-fold-relay-v7` on `host=phone` after G2; the answer carries `fellBack: ["fold"]` and `recent: []`, asserted)
  → `sync` returns the same state; the window (`buildOverlayRecent` throws once: `fellBack: ["window"]`, `recent: []`)
  → a slab, a break card or MATCH WON on air keeps its hold, STAYS VISIBLE (its text in the DOM until the hold ends),
  and nothing queued is dropped; the plan (`fellBack: ["plan"]`) → a break sponsor on air keeps its hold and is still
  drawn, from `faces.plan`; a break opened on a read whose plan is unknown stages no sponsor, and the next known read
  stages it once. Each row's pair is the same absence on a KNOWN read: pulled. After recovery nothing holds twice. Then
  a re-served older answer (the route's own recorded bytes) changes nothing.
- **Mount on a fallback** (T3 rule 7, RP8's shape) for the new producers: the page mounts after HT (and, separately,
  after the decision) with the server render's fold stubbed to throw (`initial` carries `fellBack: ["fold"]`,
  asserted); the first client read recovers → no HALF-TIME card and no MATCH WON holds. Pair: the same ledger with a
  known mount → the same holds. G5c.

**Every state-shaped row:** after the undo, the route's answer equals the answer for a TWIN fixture whose ledger never
had the event, both written through `scoreEvent`. Both answers are KNOWN reads: `fellBack` absent and `lastSeq > 0`,
asserted (`recent` is always set after T3, `[]` on a fallback). Equality of two fallback answers is vacuous
(`foldOrNull` → `UNFOLDED`, `load.ts:169-175`; review-2 I-2).
After the re-record, the answer equals the twin's with it. A neighbouring un-undone effect is unchanged.

**Counts and sponsors:**
- Counts are per sport × KIND; a kind listed in this matrix with zero rows FAILS (review-2 I-3).
- Sponsors on the browser and phone hosts: the read writes `sponsor_assignments` (Stage A `567b69b752`, spec F18),
  never `sponsor_airings`. An undone break's assignment is therefore always deleted there (`assign.ts:180-188`, P23),
  and the redo's break takes the sponsor afresh: one new assignment.
- The aired-then-undone row (kept, one `cut_short` airing) needs the compositor and runs in G8 (c), as the SECOND
  host (R53): compositor (dormant path), the cricket seam spec's case over one ice hockey fixture (review-3 M5). On the primary host, the phone, an undone break's assignment is always deleted and no airing is ever
  written.

---

## Sequencing and parallelism

1. **Order:** G0 ∥ (G1 → G2 → G2b → G3 → G3u) → Batch A review → G4a → G4b → G5a → G5b → G5c → G6 (G0 signed off, R59)
   → G7 → Batch B review → G8 → G9 → Final review. G2b precedes Batch B because G4a's bug and G5a's box both read its
   label and import `BOX_NAME_MAX_CHARS` (C17). G5c follows both switches because its break-card and MATCH WON rows
   need a design that draws them (review-2 I-3). G1 dispatches only after the spec's §11 amendments are applied (the
   dispatch gate under "Spec §11", review-3 M6).
2. **The only parallel pair is G0 with G1–G3u.** G0 writes nothing in the repo (artifacts and a `:8765` page only), so
   the file sets are provably disjoint. Everything else shares `dictionaries/*/public.json`, `lib/i18n-keys.ts`,
   `app/globals.css` (or the design CSS), `designs/index.ts`, `design-lookup.test.ts` or the overlay e2e specs, so it
   runs sequentially.
3. **G6's gate is met:** the owner signed off every frame of `g12m30a1` (R59, 2026-11-30: "All Group are ok, apply
   rec"), recorded in G0 (AGENTS.md class 11). Nothing else waited on it.
4. **The switches are last steps** (G4b, G5b), as cricket's was (cricket plan Sequencing 8): until a sport switches it
   stays on its current design. What that means between G3 and the switches (corrected, review-2 I-4; every
   legacy-bug line below is temporary, R65):
   - the core stages only `design.draws` (cricket N6, `:527`), and the legacy bug draws `moment`. So G3's new
     `moment`-kind rules (PENALTY, kick, attempt, set piece) air on the legacy bug for football, hockey and ice hockey
     from G3 until G4b, as generic slabs with their headlines (`overlay-stage.tsx:520-524`). This is inside one PR and
     never released, and G3u proves their undo there;
   - `break-card` is not in the legacy bug's or cricket's `draws`, so no break card airs before a switch;
   - MATCH WON is gated by `outcomeMoments` (C14): `[]` on the legacy bug and cricket, so it airs nowhere before a
     switch, and never on cricket after. Group 3's own designs choose for themselves: its C2 gives carrom and generic
     `["matchWon", "matchDrawn"]` and chess none, so carrom and generic air MATCH WON after THEIR switches (round 6,
     group-3 review-3 m9; round 5 said "never on … group 3 after", which contradicted group 3's C2).
5. **Fold cache key:** cricket T3 moves both keys `-v5` → `-v6` (the bounded fold and `fellBack`; cricket plan
   `:1863`), and T5 and T5b ride that bump inside the same PR (`:2669-2670`, `:2892-2893`). G2 changes the cached
   value's shape again in a later PR → `overlay-fold-v6`/`overlay-fold-relay-v6` become `-v7`, after it
   (`server/overlay/load.ts:116-118`'s own rule; the keys are at `:147-148` at `e20916c777`, `cb03490fcc` and
   `0db0ff570c`, `-v5` there). G2's scorer list (R59 a) changes the same cached value inside the same task and PR, so it
   rides that one `-v7`; split into a later PR, it would bump again,
   with the cache-site ledger `server/public-site/__tests__/public-not-found-uncached.test.ts`.
6. **OpenAPI:** G2 documents the new `OverlayLiveData` fields (`server/api-v1/openapi.ts` overlay summary) and runs
   `npm run openapi:gen`. G2's `Side.masked` changes the match-centre and hub documents too (review-3 I3).
7. **Cross-repo:** none expected — the compositor renders the page and its heartbeat airing enum already carries
   `chip` (cricket T4). G8 runs the compositor only as the second host (R53). DROPPED (R53: the compositor is never
   started, and no new compositor-only work is added): chasing a compositor change. A compositor-only difference G8
   finds is recorded under "Found, not fixed" and not sent to the seazn-hosted session (round 3 would have sent a
   recommendation).
8. **E2E ledger:** every handback lists the e2e specs it left owed; G8 reads the ledger. CI runs e2e only on a push
   to `main` (AGENTS.md), so an owed spec missed here reds `main` after merge — the owed lists are swept by behaviour
   (P16), never by filename.
9. **PR body "Found, not fixed":** `public_fixtures_v` publishes `m.summary` with the person ids R38 strips from the
   overlay (`db/migration/deltas/V499__w4_fixture_joint_winners.sql:37`; R38 scopes the strip to the overlay wire);
   P17's ignored `periodSeconds`; any clock writer whose Correct publishes `running: true` at an interval (C10). P13
   is fixed by G2b (R49/R51), not listed. The PR body also names C13's carrom toss card on the legacy bug, and R53's
   open item: sponsor AIRTIME on phone streams (`sponsor_airings` is compositor-only), raised with root as a Stage A
   follow-up, not built here.
10. **Hand-offs to the group 3 plan** (it consumes this plan AS MERGED, and re-pins each name):
   - G2 owns the R38 table `stripSummaryPersonIds(sportKey, summary)` (`server/overlay/summary-persons.ts`). Group 3's
     H2 and H3 replace the chess (`boardgame`) and carrom `owedTo` rows with paths. They add rows; they never build a
     second stripper (P24).
   - G1's generic `tossMoment`, `tossPositionOf`, `tossSourceOf` and `playStartedOf` already carry carrom's arm (C13),
     and G1 owns T3's `POSITION_OF.toss` arm (guard v3). Group 3 owns carrom's rows, may override carrom's
     `playStartedOf` arm by a row in its table, and registers any position producer of its own (BOARD n, if ruled
     position-keyed) as a new `PositionProducer` member with its own arm, never inside `toss`. The arm functions and
     `stageRead` take `sportKey` from cricket T3 on (its round 12, P26).
   - G1's `SportDesign.outcomeMoments` / `OutcomeMoment = "matchWon"` (C14) is what group 3's H1 widens with
     `"matchDrawn"`. Its characterisation oracle then reads `[]` on the legacy bug and cricket, and `["matchWon"]` on
     `clockGoalDesign` and `setDesign`.
   - The R40 harness is now the real path: `components/overlay/__tests__/undo-path.ts` (G3u) drives T2's
     `_live-harness.ts`, with ledgers from `server/overlay/__tests__/_ledgers.ts` (G2). Group 3's rows that cite
     "`undo-path.ts`: `foldOverlay` → `projectOverlayLiveData` → `buildFrame`" re-pin to it.
   - G2b's `BOX_NAME_MAX_CHARS` and the label function (R51) are what group 3's box imports.
   - R65: the legacy-bug rows marked "(temporary, R65)" are the deleting group 3 task's to re-target or delete.
   - The test-side Correct is the pad's real atomic one (R55, merged), written as `rig.voidOf` + `rig.add(..., { replaces })` the way
    `group12-undo-correct.test.tsx` writes it (no shared `amend()` helper exists: each file keeps its own three lines), under the Correct gate; group 3's H5u consumes the same verb
     under the same gate, and keys its ids through the same R56 mapping.
11. **The Correct gate (R55) — MET.** Atomic Correct was `fix/atomic-correct`, a standalone PR, merged as
   #1333, `30c1dd8713`. It was never a task of this plan, and no batch carries a slot for it. G3u Step 1b, G5c's
   Correct rows and G8 (g) drive the merged path; none hands back on the gate.

## File structure

```
apps/web/src/components/overlay/
  designs/types.ts                 + "break-card", breakCards, clock; T1 draws contract amended       G1
  designs/index.ts                 football/hockey/icehockey → G4b; tennis/badminton/tabletennis/volleyball → G5b
  designs/shared/names.ts          initialSurname (moved from designs/cricket/names.ts; masked flag)  G4a
  designs/clock-goal/*             clockGoalDesign(sport): bug, clock cell, moments, timers, tracker,
                                   break cards, match tag, sponsor slots                             G4a, G4b
  designs/set/*                    setDesign(sport): box, columns, points, server, header timer,
                                   moments, break cards, match tag, sponsor slots                    G5a, G5b
  designs/{clock-goal,set}/scenes.tsx  match screens                                                 G6
  designs/types.ts                 + outcomeMoments (C14)                                             G1
  core/build-frame.ts              frame.clock                                                       G1
  use-overlay-clock.ts             clockReadingAt, direction                                         G1
apps/web/src/lib/overlay-break-card.ts   BREAK_CARD_HOLD_MS, breakCardMoment                          G3
apps/web/src/lib/overlay-match-won.ts    MATCH_WON_HOLD_MS, matchWonMoment                            G3
apps/web/src/server/overlay/clock-sport.ts  shootoutIdsOf, nameShootout, footballCardsOf, minuteOf,
                                         periodTimeOf, penaltyMinutesOf, periodPlanOf                 G2
apps/web/src/server/overlay/summary-persons.ts  SUMMARY_PERSON_PATHS, stripSummaryPersonIds (R38)    G2
apps/web/src/server/overlay/__tests__/_ledgers.ts  per-sport ledger builders (non-test module)        G2
apps/web/src/lib/overlay-toss.ts         tossPositionOf, tossSourceOf, playStartedOf, wireScoringStarted G1
apps/web/src/lib/overlay-incoming.ts     POSITION_OF.toss arm replaced (no signature change)           G1
apps/web/src/lib/overlay-openers.ts      tossMoment over OverlayToss                                  G1
apps/web/src/lib/public-site.ts          BOX_NAME_MAX_CHARS, ShortSide.masked/pair, R49/R51 labels    G2b
apps/web/src/lib/period-clock.ts         laterAsOf (moved verbatim from the pad, R50)                 G4b
apps/web/src/server/overlay/recent.ts   projectors, replayDerived (intermission, minute, breaks,
                                         decidedSeq)                                                  G2
apps/web/src/server/overlay/load.ts     sport key + :333 scoringStarted (G1); foldOverlay, key -v7 (G2)
apps/web/src/server/overlay/page-facts.ts  OverlaySide.masked on both doors                           G2
apps/web/src/server/public-site/match-centre-schema.ts  Side.masked (required); doc keys moved         G2
apps/web/src/components/overlay/__tests__/undo-path.ts  the R40 real-path driver (non-test module)   G3u
apps/web/src/components/overlay/__tests__/group12-undo.test.tsx  R40 rows, slabs/state/toss/sponsors G3u
apps/web/src/components/overlay/__tests__/group12-undo-cards.test.tsx  R40 rows, cards/MATCH WON/DOM G5c
```

## Conventions every task carries (restate in each dispatch)

The cricket plan's "Conventions every task carries" section applies verbatim (agent types, never `model:`; read
`AGENTS.md` classes 1–5, 10, 19–23, `docs/superpowers/RULES.md`, `docs/superpowers/TEST-STRATEGY.md`,
`apps/web/src/server/MODULARIZATION.md` for `src/server`; scoped vitest
`cd apps/web && npx vitest run <paths> --reporter=json --outputFile=$TMPDIR/<task>.json`, green only on
`numFailedTests == 0`, `numPassedTests == numTotalTests` and every `.testResults[].name` under this worktree; lint
`rtk proxy npx eslint <files>` reading `✖ N problems`; e2e one spec at a time against the `seazn-env` prod server;
`e2e/mobile/` whole when a non-admin screen a phone reaches changes — the overlay page is not one of them; smoke
`SMOKE_ONLY=streamOverlay npm run test:smoke`; every sweep returns its count and zero fails; mutate each added guard
once and paste the killers; commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; never
`git stash`; output cap "final message under 15 lines — counts per command, paths, deviations, blockers").
Additionally: **expected values come from the engine** — fold real ledgers through the module and read the module's
own `summary()`, `naturalBreaks`, presets and `ruleKeys`, never a typed table. The ledgers come from ONE shared
non-test module, `server/overlay/__tests__/_ledgers.ts` (G2 creates it; the `__tests__/_name.ts` convention, e.g.
`components/public-site/__tests__/_match-card-scenes.ts`). It has one builder per registry sport, and every payload
in it is parsed by that module's `eventSchemas[type]` before it is appended. Round 2 named builders inside
`skins/__tests__/{hockey,icehockey}.test.ts`; those files do not exist, and the ones that do keep their builders
module-private (review-2 I-2). Importing a `.test.ts` would register its suites in the importer.
**R50:** a design task's Step 4 runs cricket T1 Step 8a's `designs/__tests__/import-boundary.test.ts` and its ESLint
block over the new design files. UI tasks load
`frontend-design`. Paths below are under `apps/web/src/` unless they start with `apps/`, `e2e/` or `docs/`.

---

## Batch G0 — match-screen mocks (runs beside Batch A)

### Task G0: Match-screen mocks for groups 1 and 2, then the OWNER SIGN-OFF gate

**Status: DONE — signed off (R59; owner 2026-11-30, "All Group are ok, apply rec"; spec `c933be7724`).** The page
is `~/seazn-artifacts/2026-11-30_overlay-g12-match-screens_g12m30a1/index.html` (78 frames, both groups; served on `:8765` for
the sign-off). The owner's verdict covers every sport × screen of both groups, so it is recorded once, here, for
all 78 frames (AGENTS.md class 11). The page's "Found while drawing" items are settled by R59: the scorer row →
G2's `scorers` (a); the bug and box before the start → G6 (b); the long result sentence → G6's FIT rule (c);
best-of-5 tennis → G6 (d); no venue and no next fixture → G6 (g). The steps below stay as the record of what was
drawn; G0 does not dispatch again.

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`

**Files:** Create `~/seazn-artifacts/2026-11-30_overlay-g12-match-screens_<6-char id>/index.html` (one page, both
groups) and serve the same file on the local sign-off server (`:8765`). Nothing in the repo; no PNGs committed.

**Do NOT touch:** the repo, the cricket match-screens mock, the group 1/2 design mocks.

- [x] **Step 1: Read the format.** `cms29c01/v2.html` (sections, captions, "(new data)" marking, per-screen checks,
  the summary table, the 5 % title-safe overlay toggle, the 32 px / 24 px insets, Barlow Condensed, the house plate
  colours) and the two design mocks' option A for each sport's bug or box. Canvas 1920×1080 for every frame (the
  cricket mock's 1280 frames × 1.5).
- [x] **Step 2: Draw, per sport (7), with made-up teams and the stress names of the design mocks:**
  - **Starting soon (A):** stage pill, both sides (team tiles with their full name and code for group 1 and
    volleyball; a singles player as initial + surname, a pair each partner so — R37/R22, with one masked youth name
    "Arun K." drawn whole), countdown from `scheduledAtMs` (cricket T5; "STARTING SOON" without a start
    time; "STARTING SHORTLY" at 0), the sponsor carousel (title, gold, silver, partner). ONE backdrop, see-through
    (R20 on the phone, the primary host, R53): the card alone on its own plate, the video visible around it. No
    full-frame panel is drawn; cricket round 13 dropped it with `frame.sceneBackdrop` (cricket plan `:3095-3102`,
    `:1530`).
  - **Toss (B), tennis only (P11):** a card raised from the box naming the side that serves first (`tennisToss`), the
    side named per R37. This is the look G5a draws at the switch (I3), so the tennis toss is never off air.
  - **Result (A):** the result sentence per sport from `outcome` — group 1 "HAWKS WIN 2 – 1", "… AFTER EXTRA TIME",
    "… 4 – 3 ON PENALTIES" (football), "… IN A SHOOT-OUT" (hockey), "… 3 – 2 IN A SHOOTOUT" (ice hockey: the official
    score credits the shoot-out winner one goal, `period/kernel.ts:2851-2854`); per-period line (halves, quarters,
    periods from `detail.periods`, ice hockey by ordinal "1ST 1 – 0"); scorers only where named, initial + surname.
    Group 2: set/game scores per set, the winner ticked, "FINAL SCORE IN SETS" / "IN GAMES" by unit; the box shows
    each side's R51 label (the name when at most 8 code points, else the code; a pair `O/P`).
  - **Stream ended (A):** decided (the result), undecided ("MATCH NOT FINISHED" + the score as it stands,
    compositor only), abandoned/no result. No farewell copy (R16).
  - **Reconnecting (A):** the pairing, the R28 line in both wordings (compositor "Camera reconnecting, back shortly";
    phone/OBS "Score reconnecting, back shortly"), the carousel; the bug/box keeps the last known score. (Reworded
    after the sign-off by R63: "Live stream reconnecting…" / "Live score reconnecting…", cricket T2's keys.)
  - Every frame marks anything not on the wire TODAY as "(new data)", and anything this plan's G2 brings on as
    "(G2)" — G0 runs beside G1–G3, so G2 has NOT landed while it is drawn (review M15). `scheduledAtMs` is on the wire
    after cricket T5.
- [x] **Step 3: Checks block per screen** (as `cms29c01`): data today, new data, what moves, coverage at its busiest.
  A summary table per sport × screen.
- [x] **Step 4: Self-check in a browser** at 1920×1080: every frame renders, nothing overflows its box with the
  stress names ("ROYAL WINCHESTER UNIVERSITY ATHLETIC CLUB II", "ALEXANDRA KOWALCZYK-FITZGERALD", "NORTHERN COUNTIES
  VOLLEYBALL ACADEMY", sponsor "KESTREL TYRES & AUTO SERVICES LTD"), screenshots differ per frame (class 10).
- [x] **Step 5: Hand back** the page path and the `:8765` URL. **OWNER SIGN-OFF GATE:** the orchestrator puts the page
  to the owner and records a verdict per sport × screen in the plan's ledger. G6 dispatches only with every verdict
  recorded; a rejected screen returns to this task as round 2.

**Acceptance:** 7 sports × 5 screens (toss for tennis only), each on the one see-through backdrop, all present and
distinct; every name drawn per R37/R49/R51 (box labels, card names initial + surname, the masked name whole);
reviewer confirms each against R16/R20/R28/R37/R51 and the "(new data)" / "(G2)" marks; owner verdicts recorded.
**Met** (R59).

---

## Batch A — seam, data, producers (Opus)

### Task G1: Seam widening — break card, clock direction, clock reading, the generic toss, outcome moments

**Agent:** `implementer` / review `reviewer`

**Files:**
- Modify: `components/overlay/designs/types.ts` (`BREAK_ITEM_KINDS`, `OnAirItem`, `SportDesign` + `outcomeMoments`,
  `OverlayFrame`); `designs/legacy-bug/legacy-bug-design.tsx` and `designs/cricket/cricket-design.tsx` (append
  `"break-card"` to `breakOrder`, `breakCards: []`, `clock: "up"`, `outcomeMoments: []`);
  `components/overlay/use-overlay-clock.ts` (`clockLabelAt` `:150-168`, `footballLabelAt` `:177-188`,
  `useOverlayClock` `:32`); `core/build-frame.ts` + `core/overlay-core.tsx` (the clock call that was
  `overlay-stage.tsx:234`; the `stageIncoming` call's toss input); `core/match-tag.ts` (`matchTagVisible` true for
  `break-card`); `moment-queue.ts` (`queueRank` accepts `break-card`); `lib/overlay-moments.ts:53` (`graphic` +
  `"breakCard" | "matchWon"`, `breakCard?` payload)
- Modify, the generic toss (round 3, the coordinator's addition; P21):
  - `lib/overlay-openers.ts:17-39`: `tossMoment` takes `OverlayToss`;
  - `lib/overlay-toss.ts`: `tossPositionOf` and `playStartedOf` beside `tennisTossOf` (`:46-53`);
  - `lib/overlay-incoming.ts`: `StageIncomingInput.cricketToss` (`:26`) → `toss: OverlayToss | null`; T3's
    `POSITION_OF.toss` arm REPLACED by the generic one (guard v3's registration point; no new `PositionProducer`
    member). No signature changes: `stageRead(d, sportKey)` and both arm functions already take the page's `sportKey`
    from cricket T3 (its round 12 adopted P26), and the core already passes `props.sportKey`;
  - `server/overlay/load.ts` `loadOverlayLiveData` (`:316-338`; review-3 I2). FIRST it resolves the division's
    `sport_key` beside `venueTz` (`:319`; the same select as `page-facts.ts:106`). That resolution MOVED here from G2
    (P27), so the key exists before the line that reads it; G2 passes the same local to the projector for the R38
    table. THEN `:333` passes `scoringStarted: wireScoringStarted(sportKey, cricket.scoringStarted,
    bundle.folded?.active ?? null)` in place of `cricket.scoringStarted`. Both doors call `loadOverlayLiveData`, so both
    pass through this one edit. `project.ts` is NOT edited: there `scoringStarted` is an INPUT (`:218`, spread at
    `:233`), and the projector has no sport key (P27);
  - every other projector call site (`git grep -a -n 'projectOverlayLiveData(' -- apps/web/src` at `cb03490fcc`):
    `server/overlay/gallery-snapshots.ts:239` passes `scoringStarted` at `:252` → the same `wireScoringStarted` call
    with the sample's `sportKey`, so the gallery projects as the loader does. Three take no change, because the
    projector's input does not change: `gallery-snapshots.ts:220` (no events, `scoringStarted` absent),
    `server/overlay/__tests__/toss-warming-line.test.ts:64` (cricket's bundle value) and
    `server/overlay/__tests__/project.test.ts` (37 matching lines, each row's input typed by the row);
  - `lib/__tests__/position-producers.test.ts`'s moment-source sweep (cricket plan `:2131-2133`; review-3 M7). Its
    `tossMoment` row runs once per toss sport, each stamped `tossSourceOf(sportKey)` (cricket `"cricket"`, tennis and
    carrom `"fold"`). Its count therefore rises from cricket's 4 (6 after T5) by the toss sports beyond cricket, read
    from the declarations sweep below, never typed. Left at one cricket row, it stays green with tennis
    unregistered.
- Create (data only, no component): `designs/clock-goal/break-cards.ts` — `CLOCK_GOAL_BREAK_CARDS = { football:
  ["half_time","period_end","shootout_break"], hockey: ["quarter_end","half_time","shootout_break"], icehockey:
  ["period_end","shootout_break"] }`, `NO_CARD_BREAKS = ["after_goal"]`; `designs/set/break-cards.ts` —
  `SET_BREAK_CARDS = { tennis: ["changeover","set_end"], badminton: ["interval","game_end"], tabletennis:
  ["timeout","game_end"], volleyball: ["timeout","set_end"] }` (§11.4's card column; the test below holds them to the
  engine's declarations)
- Create tests: `components/overlay/__tests__/clock-direction.test.ts`, `__tests__/break-mapping.test.ts`,
  `lib/__tests__/overlay-toss-generic.test.ts`; extend `__tests__/break-sequencer.test.ts` (T3's R11 property),
  `__tests__/undo-retract.test.ts` (T3's reducer rows: the tennis toss), `lib/__tests__/position-producers.test.ts`
  (T3's registration sweep: per toss sport), `core/__tests__/match-tag.test.ts`,
  `__tests__/design-contract.test.tsx` (T1's `draws` row AMENDED — review I3, below)

**Interfaces — Produces:**
```ts
export const BREAK_ITEM_KINDS = ["over-card", "innings-card", "break-card", "sponsor"] as const;
export type OnAirItem = /* T1's members */ | { kind: "break-card"; moment: OverlayMoment };
// OverlayMoment + breakCard?: { kind: string; size: "minor" | "major" }   // the engine's break, for graphic "breakCard"
export type OutcomeMoment = "matchWon";   // C14; group 3's H1 adds "matchDrawn"
export interface SportDesign { /* T1/T4 fields */
  breakCards: readonly string[];   // engine break kinds this sport airs a card for; ⊆ its module's declared kinds (guarded)
  clock: "up" | "down";            // how the core spells frame.clock.label; "down" = remaining in the period
  outcomeMoments: readonly OutcomeMoment[];   // the outcome producers the core stages for this design (G3 reads it)
}
export type ClockReading = { period: string; elapsed: number };      // seconds into `period`, unbounded
// OverlayFrame + clock: { label: string | null; reading: ClockReading | null }
export function clockReadingAt(clock: OverlayLiveData["clock"], nowMs: number, presentationNowOffsetMs: number,
  serverOffsetMs?: number | null): ClockReading | null;            // the ONE ticking arithmetic; label derives from it
export function clockLabelAt(clock: Clock, nowMs: number, presentationNowOffsetMs: number,
  serverOffsetMs?: number | null, direction?: "up" | "down"): string | null;   // default "up" = today's behaviour
// The generic toss (P21; lib/overlay-openers.ts, lib/overlay-toss.ts)
export function tossMoment(args: { toss: OverlayToss | null | undefined; sideNames: readonly [string, string];
  scoringStarted: boolean; msg: OverlayMsg; seq?: number }): OverlayMoment | null;
  // id `0:toss`, kind/graphic "toss", OVERLAY_TOSS_HOLD_MS, retractBy "toss" and source tossSourceOf(toss.sport)
  // (T3 guard v3: the producer stamps both, so the registration sweep's R3 holds). One arm per OverlayToss member,
  // exhaustive (a `never` default): cricket byte-identical to today ("overlay.toss.wonAndElected" + bat/bowl); tennis
  // "overlay.toss.servesFirst"; carrom "overlay.toss.breaksFirst" (both keys exist; the warming line uses them,
  // overlay-openers.ts:66-73). Null once scoringStarted, or when the named side has no name. Every arm sets
  // tossSide (M4); the headline keeps the side's name as handed (nothing upstream initials it), so the set design's
  // card names the side from frame.model.sides with its `masked` flag (G5a) and a masked youth side stays whole.
export function tossPositionOf(sportKey: string, toss: OverlayToss | null): number | null;
  // declaresToss(sportKey) (overlay-openers.ts:48-50, EVENT_KEY swept against every module's eventSchemas)
  //   ? (toss !== null ? 0 : TOSS_ABSENT) : null. For cricket it equals T3's own `cricketToss ? 0 : TOSS_ABSENT`.
export function tossSourceOf(sportKey: string): OverlaySource;
  // where the sport's wire toss is produced: cricket "cricket" (the bundle, load.ts:323); tennis and carrom "fold"
  // (carromTossOf / tennisTossOf over `folded`, project.ts:247,250); a sport with no toss "fold" (no id is ever staged)
// lib/overlay-incoming.ts — T3's registration point, the toss arm replaced (the signatures are T3's, round 12)
// POSITION_OF.toss = { sourceOf: (d, sportKey) => tossSourceOf(sportKey),
//                      of: (d, sportKey) => tossPositionOf(sportKey, overlayTossOf(d)) }
// stageRead(d: OverlayLiveData, sportKey: string): MomentRead is T3's, unchanged here
export function playStartedOf(sportKey: string, active: ReadonlyArray<{ type: string }>): boolean;
  // a sport that declares a toss, cricket excepted: the void-resolved active stream holds a `<sport>.*` event other
  // than `<sport>.toss`. Cricket keeps scoringStartedFromScorecard (recent.ts:655). Group 3 may override carrom's arm.
export function wireScoringStarted(sportKey: string | null, cricketScoringStarted: boolean,
  active: ReadonlyArray<{ type: string }> | null): boolean;
  // load.ts:333 and gallery-snapshots.ts:252 (review-3 I2). cricket → cricketScoringStarted (its scorecard rule,
  // unchanged); active null (UNFOLDED: no events, or a fold fallback, load.ts:95) → cricketScoringStarted, which is
  // EMPTY_CRICKET's false (load.ts:86-91) and harmless, because no toss field is on the wire without a fold; sportKey
  // null (no division row) → true, failing closed: no toss card airs on a read that cannot name its sport; else
  // playStartedOf(sportKey, active)
// OverlayMoment + tossSide?: 0 | 1;   // the side the toss names (review-3 M4); set by every toss arm. A design names
//                                     // it from frame.model.sides[tossSide] per R37, never from the headline string
```
`down`: `formatClock(Math.ceil(nominalSeconds − reading.elapsed))` clamped at `0:00` ("reads 20:00 at the period's
start, 0:00 only when its time is up"); paused → the anchor's remainder; `nominalSeconds` absent → `null` (no clock
cell: "a wrong clock on air is worse than no clock", `server/overlay/load.ts:166-167`); a football clock is never
`down`. `up` is byte-identical to today (`formatClockCapped`, `matchClock`).

**The generic toss, rules:**
- The stage passes `toss: overlayTossOf(data)` (`lib/overlay-toss.ts:57-66`) from the PRESENTED snapshot, where it
  passed `cricketToss`.
- `stageRead(d, sportKey).positions.toss` = `known[tossSourceOf(sportKey)] ? tossPositionOf(sportKey,
  overlayTossOf(d)) : null` — T3's `stageRead` applies the null itself, so the arm cannot forget a fallback.
- A toss hidden by a match card, by Reconnecting or by play starting keeps position 0 and is never forgotten (T3 rule
  8), now for every toss sport; it is pulled from the queue or air as any absent item whose source is known (rule 3).
- A voided toss leaves the wire: `tennisTossOf` needs a `tennis.toss` in the void-resolved stream (`:46-47`), and
  carrom's `tossTaken` is folded away. So on a read whose toss source is known the position falls to `TOSS_ABSENT`
  and the id is forgotten (rule 2); a re-recorded toss airs once. A fold fallback (tennis, carrom) or a cricket-bundle
  fallback (cricket) gives `null`: nothing is forgotten or pulled.
- `scoringStarted` is on the wire for every toss sport (`load.ts:333`, through `wireScoringStarted`). A mount
  mid-match therefore stages no toss card: today a widened producer alone would air `0:toss` on any mount, because the
  toss is not baseline-filtered.

**Do NOT touch:** the planner, `server/**` except `load.ts`'s sport-key resolution and its `:333`, and
`gallery-snapshots.ts:252` (`project.ts` stays as it is), designs other than the two declaration edits and the two data
files, the moment rules.

- [ ] **Step 1: Write the failing tests.**
  - `clock-direction.test.ts` (fake `nowMs`; nominal from the ice hockey module's resolved cfg via
    `nominalSecondsOf`'s source, `project.ts:58-71` — never a typed 1200): `down at the period's start reads the full
    length`; `down 0.4 s in still reads the full length` (ceil); `down past the length reads 0:00, never negative`;
    `down paused holds the remainder`; `down with no nominalSeconds is null`; `up rows equal today's clockLabelAt for
    the same inputs` (a characterisation table of 6 rows: football first half, 45+ added time, hockey capped `15+`,
    paused, unknown length, server offset); `clockReadingAt equals the label's own arithmetic` (for 50 random instants,
    `down` label === `formatClock(ceil(nominal − reading.elapsed))`, counted).
  - `break-mapping.test.ts` (`forEachSport`, counted > 0): for every sport, `designFor(k).breakCards ⊆ the module's
    declared break kinds` (read from `module.naturalBreaks`); for every group 1/2 sport, `breakCards ∪ (NO_CARD_BREAKS ∩
    declared) === declared` where `NO_CARD_BREAKS = ["after_goal"]` is the design's named exception (group 2 declares
    no `after_goal`, so the intersection keeps the row true there — review M13), so a new engine kind fails here until
    a design decides (assumption as guard); and `breakCards ∩ NO_CARD_BREAKS === ∅` (disjointness); per declared break, `breakSizeOf` equals the declaration
    and the planner's eligible tier set for that size equals §6.5's row (major: title first claim; minor: rotation) —
    sizes read from the engine, never typed. Before G4b/G5b switch, this runs against the designs' declarations
    exported from their modules (`CLOCK_GOAL_BREAK_CARDS`, `SET_BREAK_CARDS`), which G1 creates as data only.
  - `break-sequencer.test.ts`: the T3 R11 property generator gains `break-card` (each break enqueues {break card,
    sponsor} in both orders and {break card, sponsor} after a goal slab); after every step no sponsor is current while a
    break card of the same or an earlier break is queued or current; steps checked > 0. Plus
    `a break card queued behind a showing goal slab does not preempt it`, `breakOrder ["break-card","sponsor",...]
    airs the card first`.
  - `match-tag.test.ts`: visible for `break-card` (and still for over/innings card).
  - `overlay-toss-generic.test.ts` (the toss arms read from the engine's declarations, never a typed list):
    - **empty case first:** no toss → `tossMoment` null, `tossPositionOf` `TOSS_ABSENT` for a toss sport;
      football (no `football.toss`, `football.ts:2542`) → no moment, position `null`;
    - **declarations sweep (assumption as guard):** every registry module whose `eventSchemas` holds `<key>.toss` has
      an arm in `overlayTossOf`, read by feeding each sport's wire field; counted, 3 at `v10.0.4` (cricket, carrom,
      tennis). A sport that declares a toss with no arm FAILS by name;
    - **cricket byte-identical:** id, kind, hold and headline equal today's `tossMoment` for bat and for bowl, as a
      characterisation pinned BEFORE the change;
    - **tennis:** the headline is `overlay.toss.servesFirst` naming `servesFirstSide`'s side; carrom gets one headline
      row (`overlay.toss.breaksFirst`), since its on-air rows are group 3's;
    - **position:** cricket present 0 / absent −1 (equal to T3's expression); tennis present 0 / absent −1; football
      `null`;
    - **source, from the producer, never typed:** `projectOverlayLiveData` with no cricket-bundle inputs still carries
      `tennisToss`/`carromToss` off `folded`, and carries no `cricketToss` (`project.ts:229-251`) → `tossSourceOf` is
      `"fold"` for tennis and carrom and `"cricket"` for cricket; each sport's row asserts that pairing;
    - **`playStartedOf`** over `_ledgers.ts` tennis ledgers: toss only → false; toss then a point → true; a voided
      point → false again; cricket answers from its scorecard, unchanged;
    - **the wire, through the real loader (DB-gated, both doors: `loadOverlayLiveData(id)` and `{ relay: true }`):** a
      tennis fixture with a toss and no point carries `scoringStarted: false`, and after the first point `true`. The
      row is red while `:333` passes `cricket.scoringStarted`, whose tennis value is EMPTY_CRICKET-shaped `false`
      (`recent.ts:632`) whatever was played (review-3 I2);
    - **`wireScoringStarted`, a table, counted 4:** cricket → the bundle's value whatever `active` holds; `active`
      null → the bundle's value; `sportKey` null → `true` (the fail-closed guard, reached); tennis → `playStartedOf`'s
      answer over the same ledger;
    - **`tossSide` (M4):** each arm's moment carries the side its wire field names (cricket `wonBySide`, tennis the
      side that serves first, carrom the side that breaks first), read from the same snapshot, never typed.
  - `undo-retract.test.ts` (T3's reducer file; reads built by `stageRead(d, "tennis")` over the same snapshot as the
    list, never a literal; counted 7), on a tennis snapshot:
    - the toss card aired, then a match card is up (the toss leaves the list, position 0), then the card goes → not
      re-aired;
    - the toss aired, then a point (`scoringStarted`) → never re-aired;
    - the toss voided while QUEUED → dropped and forgotten;
    - the toss voided while ON AIR → pulled and forgotten; then re-recorded → airs once;
    - mounted mid-match (points played) → no toss card;
    - **the toss's source is the fold:** the toss queued behind a slab, then voided on a read whose WINDOW fell back
      (`fellBack: ["window"]`, `recent: []`) → dropped and forgotten (its source is known). Pair: the same void on a
      read whose FOLD fell back (`fellBack: ["fold"]`) → the same state object; the next known read drops it;
    - the toss aired, then a fold-fallback read with `tennisToss` absent → position `null`, still seen; recovery →
      not re-aired (T3's E3, for tennis).
    The real-path twins run in G3u.
  - `position-producers.test.ts` (T3's registration sweep; guard v3): the `toss` member now runs once per toss sport
    (cricket, tennis, carrom: 3 snapshots, counted, each sport read from the declarations sweep above). R1: the sport's
    `tossSourceOf` named in `fellBack` → `null`; R2: known → the position equals `tossMoment`'s seq from the same
    snapshot; R3: that moment's `retractBy === "toss"` and `source === POSITION_OF.toss.sourceOf(d, sportKey)`. T3's
    `checked` for the sweep rises by 2 × 3 for the two extra snapshots — the expected total is derived from
    `Object.keys(POSITION_OF)` and the toss sports, never typed.
  - `design-contract.test.tsx`: every design declares `clock`, `breakCards` and `outcomeMoments`; `breakOrder` is
    still a permutation.
    - **Amend T1's `draws` row (review I3).** Cricket's `every design … draws contains moment, toss, over-card,
      sponsor` (cricket plan `:1087-1089`, N6 `:527`) would fail a set or clock-goal design, and the likely "fix" is
      declaring kinds a design does not draw.
    - The row becomes, designs × kinds, counted: `draws ⊇ {moment, sponsor}`; `toss ∈ draws` iff one of the design's
      sports has a toss arm in `overlayTossOf` (read from that function's own arms, as above, never a typed list);
      `over-card`/`innings-card` ∈ draws iff the design's Component draws them (the T1 sweep's own render check).
    - The legacy bug keeps `toss`: from this task on it airs carrom's and, until G5b, tennis's toss card (C13, P21;
      temporary, R65).
    - Rows run with the G4a/G5a factories once they exist. G1 lands the rule against the two current designs plus two
      stubs: one declaring `{moment, sponsor}` for `badminton` (accepted) and one declaring the same for `tennis`
      (REFUSED — tennis has a toss arm).
    - Plus: the legacy bug and cricket declare `outcomeMoments: []` (C14).
- [ ] **Step 2: Run; expect FAIL** (new kinds unknown, `direction` ignored, the tennis toss staged by nothing).
- [ ] **Step 3: Implement.** The core computes `reading` once per tick and derives `label` from it with
  `designFor(sportKey).clock`; the legacy bug keeps reading its model's label (unchanged look). The toss: the three
  modules above, then the loader's sport key and `load.ts:333` through `wireScoringStarted` (`active` is the cached
  fold's `folded.active`, which `tennisTossOf` already reads at `project.ts:250`, so the cache key does not move
  here).
- [ ] **Step 4: Run** Step 1 files + `moment-queue*.test.ts`, `overlay-stage*.test.tsx` (or their T1 successors),
  `use-overlay-clock*.test.ts`, `design-lookup.test.ts`, `lib/__tests__/overlay-incoming.test.ts`,
  `overlay-openers-end-of-over.test.ts`, `components/overlay/__tests__/overlay-slate.test.tsx` (the warming line reads
  the same union), `server/overlay/__tests__/{project,load,gallery-snapshots,toss-warming-line}.test.ts` — PASS with
  counts.
- [ ] **Step 5: Mutate** one at a time:
  - ceil → floor (the 0.4 s row dies); the `0:00` clamp removed (the past-length row dies);
  - `queueRank` returns 0 for `break-card` (the R11 property dies);
  - `NO_CARD_BREAKS` widened to every minor (the disjointness row dies — tennis's `changeover` is minor and carded);
  - the amended `draws` row reverted to T1's wording (the badminton stub row dies); its `toss` clause deleted (the
    tennis-stub refusal dies);
  - **the toss arm left as T3's** (`cricketToss ? 0 : TOSS_ABSENT`, source `"cricket"`): a tennis toss's position is
    `TOSS_ABSENT` whenever the toss is hidden, so the match-card reducer row and G3u's Reconnecting row die (and the
    registration sweep's tennis R2);
  - `tossSourceOf("tennis")` → `"window"`: the window-fallback void row dies (the toss is kept, unpulled). `→
    "cricket"` is EQUIVALENT for tennis — no tennis read names `"cricket"` in `fellBack`, and `"fold"` makes every source
    unknown — so it is not run; its declaration row pins the value instead;
  - `stageRead` ignoring `sportKey` (the arm called with a fixed `"cricket"`): the tennis R1/R2 rows die (the cricket
    plan leaves this mutant to G1, `:2426-2427`: T3's own arms ignore the key);
  - `playStartedOf` → false: the mid-match mount row dies;
  - `load.ts:333` back to `cricket.scoringStarted` (review-3 I2): the DB-gated tennis-after-a-point row dies;
    `wireScoringStarted`'s null-key arm → `false`: its fail-closed row dies;
  - `tossMoment` stamping `"cricket"` for every sport: the moment-source sweep's tennis and carrom rows die (M7; the
    reducer rows cannot see it, as above);
  - the tennis arm of `tossMoment` dropped: the tennis headline row and the declarations sweep die.
  Paste the killers.
- [ ] **Step 6:** smoke `streamOverlay`; e2e `stream-overlay.spec.ts` singly (the bug's clock is unchanged; a cricket
  toss still airs once); commit.

**Acceptance:**
- the R11 property runs ≥ 1 000 steps with `break-card` in the generator, and the rank mutant kills it;
- the up clock is byte-identical to today on the characterisation table; the down clock is never negative or
  invented;
- the toss card and the toss position are sport-generic, cricket byte-identical, and each guard is killed by its
  mutant.

### Task G2: Group 1 data on the wire (R18), the R38 table, R37's `masked` flag

**Agent:** `implementer` / review `reviewer` (a wire contract, a cache shape and a privacy strip)

**Engine vs wire (pinned; the task's premise list — re-verify each row before building):**

| Fact | Engine `v10.0.4` | Overlay wire at `e20916c777` | Action |
|---|---|---|---|
| Running clock, period, added time (`45+2`) | `football.clock` `{at?, running}` (`football.ts:461-464`) anchors; `matchClock` (`components/v2/scorepad/v3/skins/football-match-time.ts:88-95`) | ON — `clock` (`project.ts:131-161`), `matchTime` | none |
| Added minutes per period | `PeriodRecord.addedMinutes` (`football.ts:625-630`) in `detail.periods` | ON (summary pass-through, `project.ts:225`) | none |
| Extra-time halves | phases `ET_H1`/`ET_H2` | ON — `clock.phase`, `matchTime.extraTime` | none |
| Football quarters (mini-soccer) | `cfg.halves === 4`: `H1` is quarter 1, then `Q2`–`Q4` (`football.ts:506-510`); the whistle after `H1`/`Q3` opens `period_end`, after `Q2` `half_time` (`:3583-3591`) | the mode is on the wire only inside `clock.matchTime` (absent without a clock) | `periodPlan` |
| Play periods in order | the module's `playPhases(cfg)` field (period `period/kernel.ts:772-778`, `:2750`; football `football.ts:2892`) — halves mode `H1/H2`, quarters, `P1..Pn`, `OT`/`OT1..OTk` (`period/kernel.ts:719-734`) | MISSING | `periodPlan` |
| Interval state | no break phase (P3); `naturalBreaks.opensAt`; no recorded second-half start (P15) | MISSING — reads `45:00` paused | `intermission` |
| Shoot-out per-kick sequence | football `state.shootout.kicks` (`football.ts:642`) + kick `person` (`:327-337`); period attempts `person`, `goalkeeper`, `void` (`period/kernel.ts:419-445`) | tally only — football `detail.shootout` (`football.ts:2958,2968`); period headline + `shootoutNext` side (`period/kernel.ts:2854-2857,2882-2885`) | `shootout` |
| Kicks per side before sudden death | football `cfg.shootoutAttempts` else `football.ruleKeys.shootoutAttempts.whenAbsent` (`football.ts:138,2818`); a new knockout stage's preset `football.stageDefaults(kind, variant)` (`:3096-3099`; `youth`/`mini-soccer` → 3 through the private `KO_VARIANT_PRESET`, `:2772-2775`); period `cfg.shootout.attempts` (`period/kernel.ts:105`) | MISSING | `shootout.attempts` |
| Football card counts | `state.cards` `{side, color}` (`football.ts:614-621,640`), `CardColor` yellow/red/second_yellow (`:265`); not in summary (P4, `:2969-2973`) | MISSING | `footballCards` |
| Hockey/ice hockey cards, suspensions, strength | `detail.discipline`, `detail.suspensions` (with `expiresAt`), `detail.strength` `"5v4"` (`period/kernel.ts:2886-2888`; `strengthChip`, `period/suspensions.ts:190-199`) | ON, with raw person ids (P12, P14) | R38 strip; keep `side`, `classKey`, `teamShort`, `permanent`, `startedAt`, `expiresAt`, `minutes`, `reason` |
| Penalty minutes per side | PIM: `pimOf` = `cls.pim ?? cls.minutes` over `cardLog` (`sideMetrics`, `period/kernel.ts:2607-2624`); `pimOf` unexported (P20) | MISSING | `penaltyMinutes` |
| The fold's latest stamp | `state.asOf` (`period/kernel.ts:644`) — the pad times suspensions against the later of it and the clock (`laterAsOf`, `period-shared.ts:544-552`, used `:613`) | MISSING | `clockAsOf` |
| Suspension awarded minutes, reason | `payload.minutes`, `payload.reason` (`period/kernel.ts:401-403`); the record keeps `minutes` only when awarded (`period/suspensions.ts:111-121`), and the fold times it by `payload.minutes ?? cls.minutes` (`period/kernel.ts:1348`, class at `:1332`) | class only (`recent.ts:116-121`) | `derived.suspensionMinutes`, `payload.reason` |
| Scorer names | goal `scorer`/`person` | ON in the GOAL slab, consent-resolved (`recent.ts:100-107`), but only inside the recent window (`OVERLAY_RECENT_WINDOW = 8`, `lib/overlay-recent-types.ts:118`) | — |
| A full-match scorer list (R59 a) | football: no goal log (`goals` counts only, `football.ts:636`; `playerStats` walks the `football.goal` events, `:2266-2272`); hockey, ice hockey: `state.goalLog` (`period/kernel.ts:549-561`, appended `:1243-1254`), its `person` stripped from `summary.detail` by R38 | MISSING (P32) | `scorers` |
| An entrant side's masking decision | — (app: `maskPublicEntrantNames`, `server/public-site/data.ts:822`, used by `page-facts.ts:126-129`) | the masked NAME only; no flag | `OverlaySide.masked` |
| Time of a goal/card/penalty/set piece | `at: {period, elapsed}` | MISSING (P10) | `derived.minute` (R33, R39 hockey), `derived.periodTime` (R39 ice hockey) |
| Open-play penalty, shoot-out kick/attempt, set piece | `football.penalty` (`football.ts:369-380`, outcome `PenaltyOutcome` = `AttemptOutcome` minus `scored`, `:349`); `football.shootout.kick`; `<key>.shootout.attempt`; `<key>.set_piece` kind `pc`/`stroke`/`ps`, `outcome: AttemptOutcome.optional()` incl. `scored` (`period/kernel.ts:453-467`) | empty payloads (P8) | projectors |
| The break an event opened | `opensAt` | server-only (`recent.ts:505`, the sponsor planner's input) | `derived.breaksOpened` (every sport) |
| The seq that decided the match | the fold's `outcome` turning non-null | MISSING | `decidedSeq` (G3's MATCH WON baseline, review M14) |
| Shots | `detail.shots` only when tracked (`period/kernel.ts:2900`) | ON when present, with person ids | R38 strip |
| Tennis person ids | `detail.persons`, a `Record` KEYED by person id (`nested/kernel.ts:2517`, type `:453`, `NestedPersonTally` `:725-730`); `detail.sanctions[].person` (`:2518`, `:732-736`); `detail.interruptions[].person` (`:2521`, `:739-751`) | ON, raw (review-2 I-5); no overlay reader | R38 table |
| Set-based person ids | `detail.sanctions[].person` (`setbased/kernel.ts:2705`; `SetBasedSanctionRec.person` `:327-331`); `persons` is NOT in the summary (`:2694-2699`) | ON, raw (P22) | R38 table |
| The deciding event's type | the event after which `outcome` first became non-null | MISSING; `recent` excludes `core.*` (`recent.ts:179-182`) | `decidedType` (C9, review-2 m7) |

**Files:**
- Create: `server/overlay/clock-sport.ts`; `server/overlay/summary-persons.ts` (the R38 table); the shared ledger
  builders `server/overlay/__tests__/_ledgers.ts` (non-test module; one builder per registry sport, each payload parsed
  by the module's schema; Conventions); tests `server/overlay/__tests__/{intermission,shootout-wire,scorers-wire,football-cards,
  recent-group1,summary-persons,period-plan}.test.ts`
- Modify: `server/overlay/recent.ts` (projectors `:100-121` + new ones, `RECENT_PROJECT` `:148-161`, `replayDerived`
  `:430-545`: `before`/`state` at `:498`, the break push `:505`, the window block `:522`); `lib/overlay-recent-types.ts`
  (`RecentPayload` `:35-66`, `RecentDerived` `:78-100`); `server/overlay/load.ts` (`CachedOverlay` `:72-84`, `UNFOLDED`
  `:95`, `cachedFold` `:125-149` — extract its pure body as `foldOverlay(fixtureId, inputs, lastSeq)` (the body calls
  `foldFrom(fixtureId, inputs)`, `:130`; review-2 m11; after cricket T3 it first filters `inputs.envelopes` to `seq ≤
  lastSeq`, guard v3 rule 6, so the bound moves WITH the body) and call it from `cachedFold`, so the non-DB rows below
  run the production fold; the keys `:147-148` `-v6` (cricket T3's) → `-v7` (`scorerIds` rides this one bump, Sequencing 5); `overlayPersonOf` `:242-256` (`masked`
  from the decision, m8), `loadOverlayLiveData` `:316-338` (passes the `sport_key` G1 resolved to the projector for
  the R38 table, P27)); `server/overlay/project.ts:208-253` (export `matchTimeOf` `:101` and
  `nominalSecondsOf` `:58`, both private today — no copies); `lib/overlay-model.ts` `OverlaySide` (`:54` region,
  `masked`); `server/public-site/data.ts:822` (export the masking DECISION as a predicate beside
  `maskPublicEntrantNames`, which then calls it); `components/public-site/live-score-data.ts:69-127`;
  `server/api-v1/openapi.ts` (overlay summary); `server/overlay/gallery-snapshots.ts` (sample values for the new
  fields so the gallery type-checks); `public-not-found-uncached.test.ts` (the key ledger)
- Modify, `masked` on BOTH overlay doors (review-3 I3; R37):
  - `server/overlay/page-facts.ts`, the relay door `relayOverlayPageFacts` (`:101-150`): the predicate over its own
    `d.youth`, `d.player_name_display` (selected at `:106`) beside `maskPublicEntrantNames` (`:126-129`);
  - the public door `publicOverlayPageFacts` (`:31-69`): it builds its sides from `getPublicFixture`'s
    `matchCentre.header.sides` (`mcSides`, `:38`), which carry no masking decision today. It reads
    `mcSides[seat].masked`, set below;
  - the match-centre `Side` (`server/public-site/match-centre-schema.ts:11-21`) + `masked: z.boolean()`, REQUIRED, so
    a producer that forgets it fails `tsc`, as `ShortSide.masked` does in G2b (only `Person` has the flag today,
    `:22`). Its producers set it from the same predicate: `match-centre-load.ts` `buildSides` (`:283-330`; `sideOf`
    `:296-325`, whose masked-name map is built at `:292` and read at `:310`; an unseated slot and the stale `"?"` row
    → `false`) and the hub's `pre`/`side` (`competition-hub.ts:318-340`; re-pin how the hub masks a name before
    wiring it, a note moved here from G2b);
  - the three document caches that hold a `Side`. An entry written before the deploy has no `masked`, which the
    public door would read as unmasked for its TTL, so each key moves: `pub-fixture-v10` → `-v11` (`data.ts:1431`,
    the `getPublicFixture` entry the public door reads; review-3 named only the Redis key), `publicFixtureCacheKey`
    `v3` → `v4` (`fixture-doc-cache-key.ts:21-23`, with a dated line in its comment as `v2` and `v3` have) and
    `pub-hub-v5` → `-v6` (`competition-hub.ts:1377-1378`, whose comment says to bump "on any shape change a cached hit
    cannot satisfy"). The Redis hub key `pub:v1:hub:` re-parses every hit (`:1363-1366`,
    `hub-cache-poisoned-entry.test.ts`), so it does not move. Every literal pin moves with its key: `git grep -a -l
    -e 'fixture:v3' -e 'pub-fixture-v10' -e 'pub-hub-v5' -- apps/web` (20 files at `cb03490fcc`, 6 of them source);
  - the OpenAPI document. `Side` is documented through the match-centre document and imported by
    `competition-hub-schema.ts:27`, so TWO documented schemas change beside the overlay summary: run `npm run
    openapi:gen` (`apps/web/package.json:67`) and commit its output, or CI's drift check reds;
  - Create `server/overlay/__tests__/page-facts.test.ts` (DB-gated; no page-facts test exists at `cb03490fcc`,
    review-3 M10). G2b extends it.

**Interfaces — Produces:**
```ts
// OverlayLiveData +
intermission?: { seq: number; kind: string; closedPhase: string; nextPhase: string } | null;  // football, hockey, ice hockey only
shootout?: { attempts: number; next: "home" | "away" | null;
  kicks: { seq: number; side: "home" | "away"; scored: boolean; taker?: RecentPerson; keeper?: RecentPerson }[] } | null;
footballCards?: { yellow: [number, number]; second_yellow: [number, number]; red: [number, number] } | null;  // zeros before any card
penaltyMinutes?: [number, number] | null;   // PIM per side; period sports with a suspension table
periodPlan?: readonly string[];             // module.playPhases(cfg) minus "pre"/"SHOOTOUT"; group 1 only
clockAsOf?: { period: string; elapsed: number } | null;  // period kernel state.asOf
decidedSeq?: number | null;                 // the seq whose fold first made outcome non-null; every sport (group 3 reads it)
decidedType?: string | null;                // that event's type ("core.forfeit", "football.period", …) — C9's test
scorers?: { side: "home" | "away"; person: RecentPerson; ownGoal?: true;   // R59 (a); group 1 only; named goals
  minute?: string; periodTime?: { period: string; elapsed: number } }[] | null;   // the event's own derived.* time
// OverlaySide + masked?: boolean;          // the entrant's masking decision (R37), never inferred from the name
// match-centre Side + masked: boolean;     // REQUIRED (review-3 I3): the public overlay door reads it; the hub sets it
// RecentPayload +  reason?: string;   // suspension reason as recorded
//                  outcome?: string;  // football.penalty / set_piece / shoot-out attempt outcome token
//                  setPiece?: string; // set_piece kind as recorded ("pc" | "stroke" | "ps")
//                  scored?: boolean;  // shoot-out kick / attempt
// RecentDerived +  minute?: string;   // R33 football "38", "45+2"; R39 field hockey "28" — the design adds "'"
//                  periodTime?: { period: string; elapsed: number };  // R39 ice hockey: the event's own `at`, drawn "P2 07:23"
//                  suspensionMinutes?: number | null; // the record's awarded minutes ?? the class's; null = rest of match
//                  breaksOpened?: { kind: string; size: "minor" | "major" }[];  // non-empty when present
// DerivedReplay +  intermission, decidedSeq, decidedType,
//                  scorerIds: { side; personId; ownGoal?; minute?; periodTime? }[] | null  // ids stay in the cache
export function foldOverlay(fixtureId: string, inputs: FoldInputs, lastSeq: number): CachedOverlay;
  // load.ts: cachedFold's body after cricket T3, its `seq ≤ lastSeq` bound included; no I/O
// projectOverlayLiveData input + sportKey: string | null   // P27; null → the R38 table fails closed
// server/overlay/summary-persons.ts — R38, the ONE stripper (group 3 adds rows, never a second function; P24)
export type PersonPath =
  | { list: string; keys: readonly string[] }   // detail[list][i][key] deleted for each key
  | { drop: string }                            // detail[drop] deleted whole (a record keyed by id, or an id list)
  | { list: string; each: readonly PersonPath[] };  // nested (review-3 M1): each path applied inside detail[list][i].
  // G2 owns this member and the walker. Group 3's carrom row (games[].boards[]) USES it and never widens the type, so
  // the shared type has one editor (a line for the group 3 plan, routed through the coordinator).
export type PersonRow = { paths: readonly PersonPath[] } | { owedTo: "group-3 H2" | "group-3 H3" };
export const SUMMARY_PERSON_PATHS: Readonly<Record<string, PersonRow>>;   // one row per registry sport key
export function stripSummaryPersonIds(sportKey: string, summary: ScoreSummary | null): ScoreSummary | null;
  // pure, idempotent; a key with no row → `detail` dropped whole (fail closed) + a named log line
export function shootoutIdsOf(module: AnySportModule, folded: FoldedFixture): ShootoutIds | null;  // takers/keepers as ids
export function nameShootout(ids: ShootoutIds | null, personOf: PersonResolver): OverlayLiveData["shootout"];
export function shootoutPersonIdsIn(ids: ShootoutIds | null): string[];
export function nameScorers(ids: ScorerIds | null, personOf: PersonResolver): OverlayLiveData["scorers"];
export function scorerPersonIdsIn(ids: ScorerIds | null): string[];
export function footballCardsOf(sportKey: string, folded: FoldedFixture): OverlayLiveData["footballCards"];
export function penaltyMinutesOf(state: unknown): OverlayLiveData["penaltyMinutes"];
export function periodPlanOf(module: AnySportModule, cfg: unknown): string[] | undefined;
export function minuteOf(sportKey: string, state: unknown, at: { period: string; elapsed: number }): string | null;
```
**Rules:**
- **Loader sources (cricket guard v3, rule 4).** G2 adds NO catch on the read path. Each new field names the loader
  source it rides, so T3's `fellBack` already covers it:
  - `"fold"` (read off `folded` in the projector; a fold fallback empties them with everything else): `shootout`,
    `footballCards`, `penaltyMinutes`, `periodPlan`, `clockAsOf`;
  - `"window"` (computed in `replayDerived`, inside the cache): `intermission`, `decidedSeq`, `decidedType`, `scorers`
    (R59 a) and every `derived.*`. A stopped replay is T3's `recent.ts:538-544` row, which marks `window` (and `plan`); G2's m3 rule
    nulls these fields on the same condition, so a moment staged from them is never pulled by that read;
  - `masked` and the R38 strip change no id.
  The R38 table's unknown-key log line is on the read path, so T3 Step 3's `log.(warn|error)` sweep classifies it as
  "changes no id" (it drops `detail`, which no moment id reads). Step 6 re-runs that sweep over the touched files and
  pastes it; a hit it cannot classify stops the task with a hand-back.
- **R38 table** (`stripSummaryPersonIds(sportKey, summary)`, applied in `projectOverlayLiveData` where the summary
  passes through, `project.ts:225`, with the key the loader resolved (P27), so BOTH doors, every cache read and a fold
  fallback go through it; review-2 I-5, the coordinator's
  round 3 ruling that G2 OWNS the table). One row per sport key of the registry (`builtinModules`,
  `src/sports/index.ts:23-35` at `v10.0.4`, 11 modules):
  - `hockey`, `icehockey`: lists `suspensions`, `discipline` → `person`, `servedBy`; `goalLog` → `person`, `assists`;
    `shots` → `person`, `goalkeeper`; drop `escalate` (P12, P14);
  - `tennis`: drop `persons` (keyed BY id, so its keys are ids); lists `sanctions`, `interruptions` → `person`;
  - `badminton`, `tabletennis`, `volleyball`: list `sanctions` → `person` (P22);
  - `football`, `cricket`, `generic`: `{ paths: [] }` — their `detail` carries no person id (P22), proven by the
    sweep below, not by the row;
  - `carrom`: `{ owedTo: "group-3 H3" }` (`games[].boards[].breakerPerson`/`queenPerson`, `penalties[].person`,
    `carrom.ts:1051-1052,1058`); `boardgame` (chess): `{ owedTo: "group-3 H2" }` (`players`, `winnerPerson`,
    `boardgame.ts:1023,1026`). An owed row passes the summary through unchanged, which is today's behaviour, until
    group 3 replaces it with paths. **Hand-off, written here for group 3:** H2 and H3 each replace their `owedTo`
    row with `paths`, flip the red pin below for their sport, and add no second function.
  - A sport key with NO row: `detail` is dropped whole (fail closed, so no id can leak) and the miss is logged by name;
    the sweep below makes that unreachable for every registered sport.
  Nothing else changes: `disciplineList` (`lib/public-site.ts:417-435`) and its one overlay reader `detailOf`
  (`lib/overlay-model.ts:578-588`) read `side` and `classKey`; G4b's timers read `side`, `classKey`, `permanent`,
  `teamShort`, `startedAt`, `expiresAt`; nothing on the overlay reads tennis's `persons`/`sanctions`/`interruptions`
  (review-2 I-5) or the set-based `sanctions`. A non-object summary or detail passes through untouched.
  `public_fixtures_v` is out of scope (Sequencing 9).
- **`masked`** (R37, review M10): page-facts sets `OverlaySide.masked` from the SAME decision `maskPublicEntrantNames`
  makes (exported beside it as a predicate; that function then calls it) — never by the name's shape and never by
  comparing the masked name with the full one (`isPersonNameMasked`'s rule, `lib/name-display.ts:102-112`). A team is
  `false`. Shoot-out `taker`/`keeper` are `RecentPerson` (`{name, masked}`, `lib/overlay-recent-types.ts:28-33`),
  resolved by the one `overlayPersonOf` read. **Persons carry the decision too (review-2 m8):** `RecentPerson.masked`
  is today "true when … changed the name" (`overlay-recent-types.ts:30-32`), the string comparison this rule forbids
  for sides — a stored "Arun K." is re-initialled to "A. K." on a card, and a one-word name reads unmasked.
  `overlayPersonOf` sets it from `isPersonNameMasked(consent, setting, youth)` (`lib/name-display.ts:112`), the same
  decision `resolvePersonDisplayName` makes. **Both doors decide (review-3 I3):** the relay door calls the predicate
  over its own policy columns, and the public door reads the match-centre `Side.masked` that the same predicate set.
  Neither door defaults the flag: an absent flag fails open to "unmasked" and re-initials a youth "Arun K." to
  "A. K." on every card.
- **`intermission`** (computed in `replayDerived`, inside the cache; reviews I4, I5, M2; P15):
  - Scope: present for football, hockey and ice hockey only (their breaks change phase); `undefined` for every other
    sport. `null` when none is open.
  - Set: an applied event whose `opensAt` output (the same call `breaksOpened` reads) holds a kind other than
    `after_goal` AND that changed `state.phase` (read defensively as strings on `before` and `state`) sets `{seq,
    kind, closedPhase: before.phase, nextPhase: state.phase}` — but only when the active ledger BEFORE it holds a
    `.clock` event (C10). With none, it stays `null`.
  - Clear: the first later applied event that shows the next period under way — a `.clock` with `running: true`; a
    football `goal`, `penalty` or `shot`; a period `goal`, `set_piece` or `shot`; a `shootout.kick`/`shootout.attempt`
    when `nextPhase` is `SHOOTOUT` — or the next phase-changing break (which replaces it), or a decided outcome.
  - Never cleared by: a `.clock` with `running: false` (a Pause, or a Correct made while paused — the pad publishes
    the clock on Start, Pause AND Correct, `pad-host.tsx:2704-2722`, call sites `:2733`, `:2770`); a substitution; a
    card or a suspension (both legal while the teams are off, P15); a `core.note`.
  - Undo (R40): it reads the void-resolved `active` events, so a voided opener → `null`; a voided clearing event → the
    interval reopens; a Correct of the clearing goal (the ledger R55's one request leaves: the goal voided and its
    linked replacement recorded) → still cleared.
  - A stopped replay (review-2 m3): `replayDerived` stops at an engine throw (`complete = false`, `recent.ts:539`). An
    interval opened before the stop and cleared after it would stay on air, so `complete === false` → `intermission`,
    `decidedSeq` and `decidedType` are `null`.
  - The residuals C10 names (m2; other clock writers) are pinned by rows below.
- **`shootout`**: kicks from the void-resolved `folded.active` events of type `football.shootout.kick` /
  `<sport>.shootout.attempt` in ledger order, an attempt with `void: true` dropped (it counts for nothing,
  `period/shootout.ts:11-35`); `taker` = `person`, `keeper` = `goalkeeper` (period only); `attempts` from the cfg rules
  above; `next` = `footballNextKicker(state.shootout.kicks)` (`football.ts:2765-2767`) or `detail.shootoutNext`
  (period), mapped to "home"/"away", and `null` once the outcome is decided — `footballNextKicker` is pure over the kicks
  and still names a side after the decision (review M3). `shootout` is non-null (with `kicks: []`) from the event
  that enters `SHOOTOUT`, so it is already present at `shootout_break` before the first kick (G4a's clock-cell
  precedence reads that, review-2 m5); `null` before that and for every other sport.
- **`footballCards`**: per colour per side, counted over the folded `state.cards`; all zeros when there is none
  (gap 7), `undefined` for every other sport. The YELLOW/RED rows G4b draws are computed from it by the module's
  `playerStats` predicates (R34).
- **`penaltyMinutes`** (I7): per side, Σ PIM over the folded `state.cardLog` by the class table of the resolved cfg —
  `pim ?? minutes ?? 0`, `pimOf`'s expression (P20) — guarded equal to the engine's own number (test below);
  `undefined` for football and for a cfg with `suspensions: null`.
- **`periodPlan`** (I5, M12): `module.playPhases(cfg)` minus `pre` and `SHOOTOUT` — the ONE source G4a reads for every
  period label (football quarters iff it holds `Q2`; a quarter's number is its index + 1, so `H1` reads quarter 1).
- **`clockAsOf`** (M6): the period kernel's `state.asOf`; `undefined` for football (no timers this round, R35).
- **`decidedSeq`, `decidedType`**: the seq and the type of the applied event after which the fold's `outcome` first
  became non-null in the void-resolved replay; `null` while undecided or when the replay stopped (m3). A void of the
  deciding event re-derives both (a later decision → a later seq). Present for EVERY sport: group 3's H1 reads it for
  carrom and generic, and MATCH WON is gated by the design (C14), not by this field's scope. Review-2 I-4's "scope
  `decidedSeq` to groups 1/2" is declined for that reason.
- **`minuteOf`** (R33, R39): football — the minute part of `matchClock({period, elapsed}, matchTimeOf(cfg))`
  (`38:05` → `"38"`, `45+2:10` → `"45+2"`, quarters by the same table); field hockey — `floor((Σ nominal seconds of
  every `periodPlan` period before `period` + min(elapsed, nominal of `period`)) / 60)` with lengths from
  `nominalSecondsOf` (the clock cell's own source, so the minute and the clock agree; P17), so OT2 includes OT1 and a
  capped `15+` clock never reads into the next period's minutes; ice hockey — no minute, `derived.periodTime` = the
  event's own `at` (R39); `null` when the period is unknown to the plan.
- **`suspensionMinutes`** (M4): the one allowed reading is the engine's own precedence — the suspension record's
  awarded `minutes` ?? the resolved cfg's class `minutes` (`period/kernel.ts:1348`), `null` for a rest-of-match class.
  Rows run both directions where awarded ≠ nominal (AGENTS.md class 19).
- **`scorers`** (R59 a; football, hockey, ice hockey — every other registry sport → absent): one entry per APPLIED
  goal of the void-resolved replay that names a person, in play order, over the WHOLE stream up to `lastSeq`, never
  the recent window (a hook in `replayDerived`'s loop, P32; a stopped replay (m3) → `null`). The side is the
  CREDITED one, the side whose score the goal raised: the opponent of `by` for an own goal, read by the GOAL
  projector's own predicate (`recent.ts:105`), extracted once and shared, never a second copy; `ownGoal: true` only
  then (C18). The time is the same event's `derived.minute` (football, field hockey) or `derived.periodTime` (ice
  hockey), from the one `minuteOf` / `periodTimeOf` call. The cache holds ids (`scorerIds`); the projector names
  them as `{name, masked}` through `overlayPersonOf`, the shoot-out taker's resolution and masking. A goal whose
  name is unresolved or withheld has NO entry (the mock: "no name, no row"), and so does a goal naming nobody. No
  person id reaches the wire (R38).
- Names: `taker`/`keeper` ids join `overlayPersonOf`'s ONE read (`load.ts:242-256`) via `shootoutPersonIdsIn`, the
  scorers' via `scorerPersonIdsIn`; unresolved names are absent, never an id.

**Do NOT touch:** the engine, the planner (`breaks` input unchanged), designs, `MOMENT_RULES` (G3), the legacy bug.

- [ ] **Step 1: Write the failing tests** (real ledgers folded through the engine; expected values from the module's
  own `summary()`, `naturalBreaks`, `playPhases`, `stageDefaults`, `variants` and `ruleKeys`):
  - `summary-persons.test.ts` (R38; ledgers from `_ledgers.ts`, folded through the module):
    - **empty case first:** a summary with no `detail`, a null summary, and a hockey match before any card →
      unchanged;
    - **the table is complete (assumption as guard):** every key of the registry (`forEachSport`, counted, 11 at
      `v10.0.4`) has a row in `SUMMARY_PERSON_PATHS`. A registered sport with no row FAILS by name; a row for a key
      the registry lacks fails too;
    - **hockey:** a ledger seeded with a named green card, a yellow served by a team-mate (`servedBy`), a goal with two
      assists, a tracked shot with a goalkeeper, and a second green to the same player (so `escalate` is
      non-empty); **ice hockey:** a bench minor; **tennis:** attributed points (so `persons` is keyed by ids), a
      sanction with a person, a medical interruption with a person; **badminton, table tennis, volleyball:** a
      sanction with a person. Every seeded person id (counted per sport, > 0, zero fails) is absent from
      `JSON.stringify(stripSummaryPersonIds(key, summary))`. Their presence in the UNSTRIPPED summary is asserted too,
      so the absence is not vacuous;
    - **the `[]` rows** (football, cricket, generic): a ledger with every person-attributed event the module records (a
      goal scorer, a carded player, a batter and bowler) → no seeded id in the unstripped `detail`. This proves the
      empty row; a future engine field fails it by name;
    - **the owed rows, red-pinned and counted (2):** carrom and boardgame ledgers with persons → the ids ARE present
      after the strip (today's pass-through), each asserted with its sport named "owed to group 3 H3/H2". Group 3
      flips each when it replaces the row;
    - **through the real projector, both doors (DB-gated):** for every group 1/2 sport, every seeded id is absent from
      `JSON.stringify` of the WHOLE live data that `loadOverlayLiveData` returns on the public door AND on the relay
      door; the same with `projectOverlayLiveData` over `foldOverlay` (no DB); and on a FOLD FALLBACK read (the
      `unstable_cache` stub throws once: `fellBack: ["fold"]`, asserted) the row's own summary is still stripped,
      because the key comes from the loader, not the cache (P27);
    - **unchanged readers:** `disciplineList` of the stripped summary returns the same `(side, classKey)` rows as of
      the unstripped one, counted;
    - the strip is idempotent; an unknown key → `detail` gone and the log line names the key;
    - **the nested member (M1):** a two-deep `detail` (`{ games: [{ boards: [{ p: "<id>" }] }] }`) under `{ list:
      "games", each: [{ list: "boards", keys: ["p"] }] }` → the id gone at depth two and its siblings kept, counted.
      This is the walker's own row; group 3's carrom row reuses the member.
  - `intermission.test.ts`, per group 1 sport and per declared break that changes phase (counted > 0; the list read
    from the module's declarations, the ledger built to reach each). **Empty case first** — before kick-off → `null`;
    in play → `null`. Then, on a ledger that runs a clock:
    - the HT whistle → `{kind:"half_time", closedPhase:"H1", nextPhase:"H2"}` (kind read from `opensAt`'s output on
      the same event);
    - **stays open:** a `football.clock` Pause at HT; a clock Correct at HT (`running: false`, a moved `at`, exactly
      as `publishClock` writes it); a `football.sub` at HT; a `football.card` at HT;
    - **clears:** a `football.clock` Start → `null`; a goal recorded before any Start → `null`; a shot before any
      Start → `null`;
    - **undo:** the whistle voided → `null`; the clearing Start voided → open again; the clearing goal corrected (the ledger
      R55's one request leaves; a fold row, so it needs no gate) → still `null`;
    - **no clock in the ledger (C10):** the HT whistle → `null`, a second-half goal → `null`, and the break card still
      has its `breaksOpened` row (G3);
    - a second whistle sequence (H2 end, level, knockout with ET) → `period_end` with `closedPhase "H2"`, cleared by
      the first `ET_H1` Start; H2 end level with no ET and a shoot-out → `shootout_break`, cleared by the first kick;
      the full-time whistle that decides → `null` (nothing opens);
    - **quarters** (review I5): a `mini-soccer` ledger, `cfg` from `football.variants["mini-soccer"]` (`halves: 4`):
      the `H1` whistle → `{period_end, H1, Q2}`, the `Q2` whistle → `{half_time, Q2, Q3}`, the `Q3` whistle →
      `{period_end, Q3, Q4}` — each kind read from `opensAt`;
    - ice hockey P3 end level → `period_end` then OT; hockey Q2 end → `half_time` with `nextPhase "Q3"`; hockey with
      `periods.count: 2` (halves) → whatever `opensAt` opens at `H1`'s end, with `closedPhase "H1"`;
    - a goal (`after_goal`) never sets it; every other sport in the registry → the field absent (the sweep counts both
      sets);
    - **accepted residual (C10, m2):** a clock ran in H1, the HT whistle, then only subs and cards for the rest of the
      ledger → `HT` stays open; pinned as the decision;
    - **a stopped replay (m3):** a ledger whose replay throws after the HT whistle (`complete === false`) →
      `intermission`, `decidedSeq` and `decidedType` `null`.
  - `period-plan.test.ts`: `periodPlan` equals `module.playPhases(cfg)` minus `pre`/`SHOOTOUT` for football halves,
    football `mini-soccer` quarters, hockey quarters, hockey halves (`periods.count: 2`), ice hockey with sudden-death
    OT and with fixed `OT1..OTk`, each cfg read from the module's variants/presets, counted.
  - `shootout-wire.test.ts`: football — 5 kicks each to sudden death (6th pair), every kick's side and `scored` in
    order, the non-void scored count per side equals `detail.shootout` (engine tally), `attempts` equals
    `ruleKeys.shootoutAttempts.whenAbsent` with no cfg, and equals `football.stageDefaults(<bracket kind>,
    v).shootoutAttempts` for `v` = `youth` AND `mini-soccer` (review M8; the module's public reader of the private
    preset), `next` equals `footballNextKicker` while undecided and is `null` once decided (M3); hockey — a voided
    retake draws no kick and the tally equals the `(SO h–a)` numbers of the engine headline; ice hockey likewise with
    `GWS`; `keeper` named only where the attempt recorded one and the line-up consents, as `{name, masked}` — a masked
    youth keeper reads `masked: true`; a withheld name → absent; before the shoot-out → `null`; a kick voided via
    `core.void` → gone. Counted rows > 0.
  - `scorers-wire.test.ts` (R59 a; real ledgers folded through the module; the registry swept, counted):
    - **empty case first:** kick-off, no goals → `[]` for each group 1 sport; every other registry sport → the field
      absent (the sweep counts both sets, each > 0);
    - a goal naming nobody → no entry, while the score counts it: per side, the entries fall short of the engine's
      `summary()` score by exactly the unnamed goals;
    - per group 1 sport, a named goal per side, then MORE events than `OVERLAY_RECENT_WINDOW` (read from the constant,
      never typed) → the first goal is still listed;
    - an own goal (football `ownGoal: true`; hockey and ice hockey `kind: "og"`) → listed under the side the engine
      credited, read off the fold's own score (the side whose `summary()` score rose), with `ownGoal: true`; an
      ordinary goal carries no flag;
    - the engine as oracle: hockey and ice hockey — the entries equal the folded `state.goalLog`'s named entries
      (person, credited side, `at`) in order; football — per person, the entry count equals the module's own
      `playerStats` goal metric for that person (own goals by the module's own metric, re-pinned at dispatch);
    - times: football `"38"` and `"45+2"`, field hockey `"28"` (FIH cfg), ice hockey `periodTime`
      `{period:"P2", elapsed:443}`, each equal to the same event's `derived.minute` / `derived.periodTime`; a goal
      with no `at` → an entry with neither;
    - names and masking (the shoot-out taker's rows, run for a scorer): a consenting adult → `{name, masked: false}`;
      a youth scorer in a masked division → `masked: true`, the masked name whole; a withheld name → no entry; NO
      seeded person id anywhere in the serialized answer (R38), counted per sport. The pair: the same answer's
      hockey `summary.detail.goalLog[].person` is still stripped (the strip is not loosened to feed the list);
    - sequence: a goal voided via `core.void` → its entry gone, the others unchanged; then re-recorded → one entry; a
      stopped replay (m3) → `null`; the goal's scorer corrected (the Correct gate, met:
      #1333) → the replacement's scorer listed ONCE and the old one absent, in every read the
      page receives.
  - `football-cards.test.ts`: **empty case first** — kick-off, no cards → all zeros; per colour per side equals a
    count over `state.cards` of the same fold (read the folded state, not the ledger), incl. a `second_yellow`; a voided
    card leaves the count; hockey → `undefined`.
  - `recent-group1.test.ts`: the new projectors carry `outcome`, `setPiece`, `scored`, `reason` and the person; the
    projectors' person ids appear in `personIdsIn` (run through the real projectors, `recent.ts:214-224`); a set
    piece's `outcome` sweeps `AttemptOutcome.options` (imported from `@seazn/engine/core`, as `period-shared.ts:37`
    does) and a penalty's sweeps `football.eventSchemas["football.penalty"]`'s `outcome` options (review M9: `PenaltyOutcome`
    is not exported), each counted. Times:
    - football `derived.minute` at H1 38:05 → `"38"`, at H1 45+2:10 → `"45+2"`, at H2 0:30 → `"45"` (football's own
      period table), and a `mini-soccer` Q3 event by the same table;
    - field hockey (R39) with the FIH cfg: Q2 13:10 → `"28"`; Q2 at 15:30 on a capped clock → `"30"` (never `"31"`);
      a halves cfg's H2 by its own lengths; OT2 with fixed OT periods includes OT1's length (M12) — every expected
      minute from `nominalSecondsOf` over the module's `playPhases`, never a typed number;
    - ice hockey (R39): no `minute`; `periodTime` equals the event's `at` (`{period:"P2", elapsed:443}` drawn
      `P2 07:23` by G4a);
    - an event with no `at` → neither field;
    - `derived.suspensionMinutes`: an FIH yellow with no awarded minutes → the class nominal read from the cfg; awarded
      10 against nominal 5 → 10; awarded 5 against a class whose nominal is 10 → 5 (both directions); a red → `null`;
    - `derived.breaksOpened` on the event that opened each break, for a group 1 AND a group 2 sport (tennis changeover,
      volleyball timeout) — equal to `opensAt` on the same event; nothing on an event that opened none (never `[]`).
  - `penaltyMinutes` rows (in `recent-group1.test.ts`): **empty case first** — no cards → `[0, 0]`; a minor, a
    double minor and a misconduct per side → equal to `module.standingsDelta(outcome, cfg, ctx,
    state)[i].metrics.pim` over the same live folded state, passing a draw outcome as the argument (`standingsDelta`
    takes the outcome as an argument, `period/kernel.ts:2908`, so no decided copy of the ledger is needed; review-2
    gap 7), counted; a voided suspension falls out of both.
  - `decidedSeq`/`decidedType` rows: undecided → both `null`; decided by the FT whistle → that seq and
    `"football.period"`; decided by a `core.forfeit` → its seq and `"core.forfeit"`; the deciding event voided → both
    `null`; then decided again → the new seq; a cricket and a carrom ledger carry both too (every sport);
    `decidedSeq` passes through `correctionRootOf` (cricket round 14, `e1f1df3a2b` `:766-769`: G2 owns the field, T3 the
    function, and G2's row proves the wiring): the deciding event corrected → `decidedSeq` is the ROOT's seq. That row
    drives the merged path (the Correct gate, met: #1333).
  - `overlayPersonOf` (m8): a person whose stored name already reads "Arun K." in a `full` division → `masked: false`
    (never re-derived from the string); a one-word name in a `first_initial` division → `masked: true` (the string is
    unchanged, `maskOne`, `name-display.ts:36-40`).
  - DB-gated `load.test.ts` rows: a seeded football fixture at HT carries `intermission`, `footballCards`; a hockey
    fixture in a shoot-out carries `shootout` and `scorers` with names and no ids; a cricket fixture carries none of the
    group 1-only fields (`intermission`, `shootout`, `scorers`, `footballCards`, `penaltyMinutes`, `periodPlan`,
    `clockAsOf`) and
    DOES carry `derived.breaksOpened` (cricket declares breaks) and `decidedSeq`/`decidedType` (review-2 I-4).
  - `page-facts.test.ts` (new, DB-gated; review-3 I3), counted per door: a youth division's individual side carries
    `masked: true` and a team side `false` through `publicOverlayPageFacts` AND `relayOverlayPageFacts`, and the two
    doors' `sides[].masked` are equal; a full-mode division with a stored "Arun K." name → `false` on both doors (the
    decision, never the string). The same fixture's match-centre document carries the same `masked` on
    `header.sides`, and the hub document on its sides (`competition-hub-db.test.ts`). A `Side` literal without
    `masked` fails `Side.safeParse`.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement** (read `apps/web/src/server/MODULARIZATION.md` first; `recent.ts` is 787 lines and stays
  under the split threshold — put the new logic in `clock-sport.ts`, not in `recent.ts`, except the projectors and
  the `replayDerived` hooks). Commit the `foldOverlay` extraction alone first (a verbatim move of the bounded body;
  the loader's tests and T3's `load-bounded-fold.test.ts` green before and after), then the fields.
- [ ] **Step 4: Run** Step 1 files + `server/overlay/__tests__/*`, `lib/__tests__/overlay-moments*.test.ts`,
  `lib/__tests__/public-site*.test.ts` (disciplineList), `public-not-found-uncached.test.ts`, `page-relay.test.ts`,
  and for I3 `server/public-site/__tests__/{fixture-doc-cache-keys,competition-hub,competition-hub-db,competition-hub-schema,match-centre}.test.ts`
  plus every test file the key-pin sweep above returns — PASS with counts.
- [ ] **Step 5: Mutate** one at a time: drop the strip (every seeded-id row dies); leave `escalate` in (the escalate
  row dies); leave `assists` in (the assists row dies); drop tennis's `persons` path (the tennis row dies — its keys
  are ids); drop the set-based `sanctions` path (the volleyball row dies); delete the `football` row (the completeness
  row dies); the unknown-key branch passes `detail` through (the unknown-key row dies); `complete === false` ignored
  (the stopped-replay row dies); `overlayPersonOf`'s `masked` from the string again (the "Arun K." full-division row
  dies); drop the `void` filter (the retake row dies); clear
  `intermission` on any `.clock` (the Correct-at-HT row dies); clear it on any event (the sub-at-HT row dies); drop
  the clock-ledger guard (the no-clock row dies); `minuteOf` floor → ceil (the 38:05 row dies); drop the hockey
  `min(elapsed, nominal)` (the capped row dies); `suspensionMinutes` from the class only (the awarded-10 row dies);
  `next` not nulled when decided (the M3 row dies); the shoot-out ids left out of `overlayPersonOf` (the named-keeper
  row dies); `masked` from the name's shape (a one-word masked name row dies — `maskOne` leaves one token unchanged,
  `name-display.ts:102-110`); the public door not reading `mcSides[seat].masked` (the youth public-door row dies, I3);
  the nested `each` walked one level only (the two-deep row dies, M1); and for `scorers` (R59 a): built from the
  recent window (the beyond-the-window row dies), the side from `by` (the own-goal row dies), the raw ledger in
  place of the void-resolved replay (the voided-goal row dies), `masked` always `false` (the youth-scorer row dies),
  an unresolved id passed through as the name (the R38 row dies); killers.
- [ ] **Step 6:** `npm run openapi:gen`, its output committed (the overlay summary AND the match-centre and hub
  `Side`, I3), then run again with no diff; smoke `streamOverlay`; e2e `stream-overlay.spec.ts` singly (nothing
  drawn changes; the strip removes nothing the overlay reads). Ledger line: "`intermission`, `shootout`,
  `footballCards`, `penaltyMinutes`, `periodPlan`, `clockAsOf`, `decidedSeq`, `decidedType`, `scorers`, `masked`,
  `derived.*`: consumers owed to G2b/G3/G4/G5/G6" (class 1). The clock-writer list (C10), pasted. PR-body lines (Sequencing 9). Commit.

**Acceptance:** every new field equals the engine's own value on a real folded ledger, counted; the R38 table has a
row for every registry sport (counted 11), no seeded person id on the overlay wire through the real projector on
both doors (counted > 0 per group 1/2 sport), and the two owed rows red-pinned by name; the cache key bumped and
recorded in the ledger test; both doors agree; `masked` set on both overlay doors from the one predicate, and the
three document keys moved (I3); `scorers` equals the engine's own scoresheet per group 1 sport (counted), is absent on
every other registry sport (counted) and carries no person id (R59 a).

### Task G2b: Side labels on all three surfaces — R49, R51

**Agent:** `implementer` / review `reviewer`. This is lib and server work on the overlay, the match centre and the
public hub (C17, review-2 I-7; the round 3 brief's "G5a becomes server work").

**Files:**
- Modify `lib/public-site.ts`:
  - `BOX_NAME_MAX_CHARS = 8`, exported beside `BADGE_MAX_CHARS` (`:756`);
  - `ShortSide` (`:884-893`) + `masked: boolean` and `pair: boolean`. Both are REQUIRED, as `seated` is: an optional
    flag lets a producer that forgot it compile (#987 N3, the doc at `:887-891`);
  - `personShortCandidates` (`:824-881`): the masked ladder (C15);
  - a pair ladder (C15);
  - `disambiguatedShorts` (`:925-934`) and its doc (`:895-924`): the R51 label first, then the C16 fallback.
- Modify `lib/overlay-model.ts`: `overlaySideCodes` (`:298-312`). Its cut moves from `BADGE_MAX_CHARS` to
  `BOX_NAME_MAX_CHARS` (`:308`, P25). The no-code path (gallery, console) passes `masked: false, pair: false`.
- Modify the three producers. `masked` is the value G2 already set on each producer's side (review-3 I3: the
  match-centre and hub `Side.masked`, and `OverlaySide.masked` on both overlay doors, all from the one predicate beside
  `maskPublicEntrantNames`, `server/public-site/data.ts:822`). `pair` comes from the entrant's `kind === "pair"`
  (`"team" | "individual" | "pair"`):
  - `server/overlay/page-facts.ts:131-150` (the relay door's `disambiguatedShorts` call; the public door passes the
    match centre's `short` through, `:51`, `:58`);
  - `server/public-site/match-centre-load.ts:296-330` (`sideOf`; the masked-name map is read at `:310`);
  - `server/public-site/competition-hub.ts:318-338`.
- Modify the readers that size to the label. The sweep covers the whole tree, by behaviour (review-3 I4): `git grep
  -a -n -F '.short' -- apps/web/src ':!**/__tests__/**'` at dispatch. Homonyms are excluded BY NAME: `short_name`,
  `shortCode`, `shortBy`, `shortfallMinutes`, `term.short.*` and every other dictionary key (`dictionaries/**`,
  `lib/i18n-keys.ts`, `variant-label-keys.ts`, the `*.short` keys in the pad skins), `STREAM_CLAWBACK_REASON.short`
  and `lineup-editor.tsx`'s `g.short`. Not drawn: the React keys at `overlay-bug.tsx:102` and `overlay-bar.tsx:166`.
  G2b's own producers: `page-facts.ts:51,58`, `overlay-model.ts:304,336` and the doc comments at
  `match-centre-load.ts:156,169`. At `cb03490fcc` the sweep returns exactly the readers below, each with its fit rule:
  - `match-centre/timeline-tab.tsx:146-154` (`SideBadge`, `:153`), `sets-tab.tsx:271` and `summary-tab.tsx:277-282`
    (`mc-performer-side`, an `h-5 min-w-[20px]` pill, `:281`): content-sized chips (Step 3, commit 4);
  - `court-card.tsx:254` (`side.name || side.short`: the label only for a nameless side) and
    `fixtures/[fixtureId]/page.tsx:141` (the metadata line): text, no box;
  - `server/public-site/match-centre.ts:338` (the cricket innings line, "HAWKS 94/8 · …"): inline text in a line that
    wraps, so no fit rule;
  - **the share poster and the OG image** (`server/og/match-poster.tsx:304` copies `side.short`, `:481` draws it).
    The tile is 400 px with `shortFs` 104 on the poster and 180 px with 50 on the OG card (`SCALE`, `:420-439`), inside
    the tile's `overflow: hidden` (`:474`), which already clips silently. **Ruled:** the tile reads the LABEL (R51,
    one function on every surface), and its type scales with the label's code-point count:
    `shortFs × min(1, BADGE_MAX_CHARS / codePoints(label))`. A label is then never wider than today's widest code at
    today's size, which the tile already holds. Satori does not measure, so the rule takes no measurement. The
    `overflow: hidden` stays as a backstop and is never relied on. No new clip;
  - **the slate tiles** (`components/overlay/overlay-slate.tsx:163,186,260`). `.ovl-slate-tile-code` is 64 px type in a
    tile whose 164 px is a `min-width` floor (`app/globals.css:2145-2153`), so the tile already grows with its content
    (P28). Fit rule: with two 8-code-point labels the slate row stays inside the 1920 canvas (`scrollWidth ≤
    clientWidth` on the slate root);
  - **the SET/GAME slab line** (`components/overlay/overlay-stage.tsx:318`, `sideShorts`, which feeds `setWonLine`,
    `lib/overlay-moments.ts:363-376`; after cricket T1 the same line lives in `core/`). The group 2 slab's line now
    carries the label. Fit rule: G5a's slab rows draw it whole with an 8-code-point label;
  - **the legacy bug's code cell** (`overlay-bug.tsx:107`, `.ovl-bug-code`, `--ovl-bug-w`; `codeFitScale`,
    `components/overlay/name-ladder.ts:85-104`). The 96 px column fits a code by scaling it down. By that function's
    own figures (about 0.68 for today's worst 4-letter code), an 8-capital label needs about 0.48, below the D9 30 px
    text floor. **Ruled: the floor holds and the column widens.** `codeFitScale` gains a floor,
    `codeFitScale(natural, room, minScale)`, with `minScale = 30 / the code's computed font-size`, both read from the
    page at the call (`overlay-bug.tsx:32`), never typed. Past the floor the code's column widens to the scaled code's
    width, so the code never paints into the cells and never drops below 30 px;
  - the cricket design's box (T6a);
  - **the hub has no reader.** No component under `components/public-site` renders the hub's `SideT.short`: the hub
    cards draw `EntityLogo` initials from the name (`matches-hub/match-card.tsx:188-192`). The hub keeps its producer
    row (Step 1) and its API document, and has no visual check (Step 7).
- Tests:
  - `lib/__tests__/side-labels.test.ts` (new);
  - `lib/__tests__/public-site.test.ts`: every changed expectation is re-derived from R49/R51 and listed in the commit
    body. An old expectation flipping is the ruling, not a regression;
  - the three producers' tests, by exact path: `server/overlay/__tests__/page-facts.test.ts` (G2 creates it;
    review-3 M10), `server/public-site/__tests__/{match-centre,match-centre-parity,competition-hub,competition-hub-db}.test.ts`;
  - the new readers' tests: `server/og/__tests__/match-poster.test.ts` (the type scale),
    `components/overlay/__tests__/name-ladder.test.ts` (the floor), `components/overlay/__tests__/overlay-slate.test.tsx`
    (the slate tile);
  - the e2e and viewport checks below.

**Interfaces:**
```ts
export const BOX_NAME_MAX_CHARS = 8;   // R51: every surface and test imports it; never a typed 8
export interface ShortSide { name: string; isPerson: boolean; seated: boolean; masked: boolean; pair: boolean; }
export function disambiguatedShorts(a: ShortSide, b: ShortSide): [string, string];   // R49 codes + R51 labels
```

**Rules** (one function, so the overlay, the match centre and the hub cannot disagree):
1. **Name label (R51)**, only for a SEATED side whose name has letters. The length is counted in code points (`headOf`'s
   convention, `:762-764`), spaces and dots included:
   - a team: its name, upper-cased, when at most `BOX_NAME_MAX_CHARS`;
   - an unmasked individual: the last word, upper-cased, when at most `BOX_NAME_MAX_CHARS`;
   - a masked individual: the masked display name, upper-cased ("ARUN K."), when at most `BOX_NAME_MAX_CHARS`;
   - a pair: none. A pair always reads its code.
2. **Equal strings (C16, review-3 M3):** equality is judged over the FINAL pair of strings `disambiguatedShorts`
   would return, ignoring case: a label against a label, or one side's label against the other side's code. When they
   are equal, both sides take their codes, and the codes go through the R49 tie-break.
3. **Codes (R49):**
   - a team: today's team rule and team ladder;
   - an unmasked individual: today's person ladder;
   - a masked individual: the first-name ladder (C15: `ARU`, `ARUN`, `ARK`);
   - a pair: the partners' ladder (C15: `O/P`, `OK/PA`, `OKO/PAT`), partners split as `maskDisplayName` splits them
     (`/\s*([&/])\s*/`, `lib/name-display.ts:49`);
   - then the positional tie-break.
4. **Placeholders unchanged:** a seat that is not `seated` never takes a name label and never widens (#987 I1).
5. **Do NOT change** `BADGE_MAX_CHARS`'s value: it is the ladder's bound, and `public-site.test.ts`'s "Ann
   Smith"/"Anna Smith" case reds at 3, 5 and 6 (`:753-754`).

- [ ] **Step 1: Write the failing tests.** Expected values come from the RULINGS' forms (R49, R51, C15, C16), never
  from the function; lengths are built from `BOX_NAME_MAX_CHARS`.
  - **Empty case first:** two placeholder seats "—" / "—" and a name with no letters ("?") read as today.
  - **Labels:**
    - team "Hawks" → `HAWKS`; a long team → its code;
    - the boundary: `"A".repeat(BOX_NAME_MAX_CHARS)` is shown whole, and one more character gives the code;
    - singles "Nadira Okonkwo" → `OKONKWO`; "Alexandra Kowalczyk-Fitzgerald" → `KOW`;
    - masked "Arun K." → `ARUN K.`; masked "Alexandra K." → `ALE` (R49, never `K`);
    - a pair "Nadira Okonkwo / Priya Patel" → `O/P` (never `PAT`); the masked pair → `O/P`;
    - an astral surname (𠮷田) counted in code points.
  - **Collisions:**
    - "John Smith" v "Jane Smith" → labels equal → codes, which differ;
    - masked "Arun K." v "Arun M." → `ARUN K.` / `ARUN M.`;
    - masked "Alexandra K." v "Alexandra M." → `ALE`/`ALE` → `ALEX`/`ALEX` → `ALK`/`ALM`;
    - two pairs reading `O/P` → `OK/PA`-shaped codes;
    - "Hawks" v "Hawks" → codes.
    - **label against code (M3):** a team named "Haw" (label `HAW`) against "Hawthorn Athletic Wanderers" (a long
      team, so its R49 team code, which by both the initials and the first-letters rule is `HAW`) → both take codes,
      which differ.
    - Every row asserts "never equal for two seated sides" over the RETURNED strings, counted.
  - **Producers, one row each, counted:**
    - page-facts (DB-gated, both doors), the match-centre loader and the hub pass the `masked` G2 set: a youth
      division masks;
    - a full-mode division with a stored "Arun K." name → `masked: false` (the decision, never the string);
    - each producer passes `pair` from `kind`.
    - `tsc` finds every `ShortSide` literal; list the sites in the handback.
  - **`overlaySideCodes`:** a producer label of `BOX_NAME_MAX_CHARS` code points airs whole; one longer is cut to the
    constant (P25).
  - **Readers (I4), one row each, lengths built from `BOX_NAME_MAX_CHARS`:**
    - the poster tile's font size: a label of `BOX_NAME_MAX_CHARS` code points → `shortFs × BADGE_MAX_CHARS /
      BOX_NAME_MAX_CHARS`; a code of at most `BADGE_MAX_CHARS` → `shortFs`; for both `SCALE` shapes, every constant
      imported, never typed;
    - `codeFitScale(natural, room, minScale)`: a code that fits → 1; a wide code above the floor → `room / natural`;
      one below it → `minScale`; an unmeasured box → 1 (today's rows unchanged);
    - the slate draws an 8-code-point label whole in `.ovl-slate-tile-code` (render test).
- [ ] **Step 2: Run; expect FAIL** (`K` and `PAT` today, P13; the 4-character cut).
- [ ] **Step 3: Implement, in four commits, each with its rows green:**
  1. the constant, the two fields, and the producers passing them (no behaviour change: a characterisation run of
     `public-site.test.ts` green);
  2. the R49 ladders;
  3. the R51 labels and the overlay cut;
  4. the readers sized for an 8-code-point label (content-sized chips; the poster's type scale and the bug's floor,
     I4; no new `overflow-hidden`).
- [ ] **Step 4: Run** exact paths, no globs (review-3 M10: in zsh an unmatched glob aborts the command, and quoted it
  is a literal vitest filter that matches nothing): Step 1's files;
  `lib/__tests__/{public-site,public-site-chip,public-site-overlay-derive,overlay-model}.test.ts`;
  `server/overlay/__tests__/page-facts.test.ts`;
  `server/public-site/__tests__/{match-centre,match-centre-parity,competition-hub,competition-hub-db,competition-hub-schema}.test.ts`;
  `components/public-site/match-centre/__tests__/{timeline-tab,sets-tab,summary-tab,court-card}.test.tsx`;
  `server/og/__tests__/match-poster.test.ts`; `server/og/__tests__/share-image-surfaces.test.tsx`;
  `components/overlay/__tests__/name-ladder.test.ts`; `components/overlay/__tests__/overlay-slate.test.tsx` — PASS with
  counts, each path confirmed in `.testResults[].name`; `tsc` on the touched files.
- [ ] **Step 5: Mutate** one at a time, each with its killer:
  - the masked branch removed (the "Alexandra K." row reads `K` and dies);
  - the pair ladder removed (the pair row reads `PAT` and dies);
  - `≤` → `<` (the boundary row dies);
  - the C16 fallback removed (the Smith/Smith row dies on "never equal");
  - the overlay cut left at `BADGE_MAX_CHARS` (the `overlaySideCodes` row dies);
  - `masked` ignored in page-facts (its producer row dies);
  - the poster's type scale removed (the 8-code-point poster row dies);
  - `codeFitScale`'s floor removed (the below-floor row dies).
- [ ] **Step 6: E2E, swept by behaviour** (AGENTS.md class 16; re-run `git grep -a -l -E
  'mc-side-badge|mc-performer-side|ovl-bug-code|ovl-slate-tile-code|disambiguatedShorts|teamShortOf|BADGE_MAX_CHARS|BOX_NAME_MAX_CHARS|poster\.png|og:image'
  -- apps/web/e2e` at dispatch; widened in round 6 for the slate, the poster and the OG card, review-3 I4). At
  `cb03490fcc` the specs are:
  - `walkthrough/spectator-public-2.spec.ts` (the `mc-side-badge` measurement, `:999-1017`);
  - `overlay-compositor.spec.ts:1432` (`.ovl-bug-code`);
  - `overlay-gallery.spec.ts:280` and `:893-945` (codes; the Harlow/Harrow pair), and `:298-299`, `:803`, `:955` (the
    slate tile codes);
  - `walkthrough/live-public-path.spec.ts:137` (the fixture's `poster.png` route);
  - `seo-meta.spec.ts` (`og:image` emitted and fetchable, `:37-45`). It reaches the home, marketing and competition
    cards only (`:49-57`), not a fixture's, so it is the OG route's regression net here, not a label check (P30);
  - `stream-overlay.spec.ts` (the bug footer and `--ovl-bug-w`, `:451-645`);
  - all of `e2e/mobile/` (the match centre is a screen a phone reaches; AGENTS.md class 21).
  `w4-knockout-app-a-public.spec.ts:201,306` matches `og:image` for the DIVISION's champion card, which reads no
  side label: excluded by name.
  Homonyms are excluded by name: `SPONSOR_SHORT_CODE_*` in `public-fixture.spec.ts`, `sponsors-edge-cases.spec.ts`,
  `sponsors-hub.spec.ts` and `walkthrough/sponsors-journey.spec.ts`. Run each spec singly and paste passed/total.
  Expectations are re-derived from the rulings, never weakened.
- [ ] **Step 7: Visual.**
  - The match centre (Timeline, Sets, Summary performer, the court card) at **320, 768 and 1280**. Each view shows an
    8-code-point team, an 8-code-point surname, "ARUN K.", a pair `O/P`, and a long name's code. The hub is not
    captured: nothing on it draws the label (I4).
  - The fixture's `poster.png` and its OG image with an 8-code-point label on each side: the label whole inside the
    tile on both.
  - The slate (Starting soon, Result) at 1920 with two 8-code-point labels: the row inside the canvas.
  - At each view: no horizontal page scroll (`scrollWidth ≤ clientWidth` on the document); no clipped badge, judged
    by computed `overflow-x`, as AGENTS.md class 23 splits it.
  - The legacy bug and the cricket box at 1920, 1280 and 640 with an 8-code-point label.
  - The images exist and differ (class 10).
  Commit. Ledger line: "R51 labels on the match centre and hub: G9 sweeps help for code/abbreviation copy".

**Acceptance:**
- one function and one constant, imported by all three surfaces and every test; no test types the width (every length
  is built from `BOX_NAME_MAX_CHARS`);
- R49's `ARU` and `O/P`, and R51's name-or-code, proven by rows taken from the rulings, each guard killed by its
  mutant;
- every swept e2e green singly; no horizontal scroll at 320/768/1280;
- every reader the round 6 sweep returns has a fit rule and a row; the hub's absence of a reader is recorded.

### Task G3: Producers — break card, MATCH WON, new moment rules

**Agent:** `implementer` / review `reviewer`

**Files:**
- Create: `lib/overlay-break-card.ts`, `lib/overlay-match-won.ts`; tests `lib/__tests__/{overlay-break-card,
  overlay-match-won,overlay-moments-group1}.test.ts`
- Modify: `lib/overlay-moments.ts` (`MOMENT_RULES` `:389-405`, new rules beside `goal` `:245` and `penalty` `:315`,
  `MOMENT_KEYS` `:408`); `lib/overlay-incoming.ts` (stage the two producers as T5 staged the innings card;
  `StageIncomingInput` gains `outcomeMoments`, and `matchWonMoment` is called only when the design lists `"matchWon"`
  — C14; the core passes `designFor(sportKey).outcomeMoments`, and so does `server/sponsors/__tests__/seam.test.ts`'s
  call, re-pinned by `stageIncoming(`);
  the core passes both producers T3's `StageBaselines.moment` (`nextBaselines`: the mount snapshot's row `lastSeq`,
  which no fold, window or cricket fallback touches — guard v3 rule 7; no baseline of their own); 4 ×
  `dictionaries/*/public.json` + `npm run i18n:gen-keys`
- R56: every ledger id minted here goes through cricket T3's replacement→moment mapping (cricket round 14,
  `e1f1df3a2b`: `correctionRootOf`, `RecentEvent.rootSeq`; `replaces_event_id`, #1333, `30c1dd8713`).
  `breakCardMoment` keys on the opener's ROOT seq, `matchWonMoment` on `decidedSeq` (already a root, G2), and the new
  rules' ids are minted as `momentsFor`'s are (`ev.rootSeq ?? ev.seq`). Round 14 states its reach covers the natural
  breaks' seq (the sponsor-assignment key) and `decidedSeq` (`:2041-2043`). **Step 0:** re-pin those names and that
  reach, and the key's R58 shape (never the kind). If any is missing, STOP and hand back. Never mint a parallel
  mapping.

**Interfaces — Produces:**
```ts
// R56: every `seq` below is the MAPPED seq (cricket T3 round 14, `replaces_event_id`): a corrected opener or deciding
// event keeps its id.
export const BREAK_CARD_HOLD_MS = 6_000;                  // C3
export function breakCardMoment(a: { recent: readonly RecentEvent[]; baselineSeq: number;
  breakCards: readonly string[]; msg: OverlayMsg }): OverlayMoment[];
  // one moment per window event after baselineSeq whose derived.breaksOpened holds a kind in breakCards:
  // graphic "breakCard", seq = the event's seq, kind "breakCard", breakCard {kind, size}, holdMs BREAK_CARD_HOLD_MS,
  // headline msg(`overlay.break.${kind}`), tone "led". Same seq on every poll → same id, never re-queued.
  // LEDGER-keyed (guard v3 rule 1): no retractBy; source absent = "window" (it reads `recent`).
export const MATCH_WON_HOLD_MS = 8_000;                   // C3
export function matchWonMoment(a: { live: OverlayLiveData; baselineSeq: number; msg: OverlayMsg }): OverlayMoment | null;
  // LEDGER-keyed on decidedSeq (rule 1): no retractBy; source absent = "window" (decidedSeq comes from replayDerived).
  // a moment iff live.decidedSeq (G2) is a number > baselineSeq (T3's StageBaselines.moment) AND the
  // decision has a winner AND the deciding event is a sport event — live.decidedType does not start with "core."
  // (C9, review-2 m7: never a core.forfeit — walkover, retirement — nor a departed side); exported, so group 3's
  // matchDrawnMoment reuses the same test; seq = id = live.decidedSeq, graphic "matchWon", headline msg("overlay.moment.matchWon"),
  // tone "led"; never for a draw or a void. Keyed on the DECIDING seq, never a mount boolean (review M14): mount on a
  // decided fixture, void the deciding rally, decide it again → it airs once.
```
New rules in `MOMENT_RULES` (keys created here, English below; the designs reuse them):
- `football`: `"football.penalty"` → `overlay.moment.penalty` "PENALTY" + outcome line (`overlay.outcome.saved`
  "SAVED", `.missed` "MISSED", `.post` "POST" — one key per member of the `outcome` options read off
  `football.eventSchemas["football.penalty"]` (`football.ts:488-499`, `:2782`; `PenaltyOutcome` is not exported,
  review M9), swept, counted); a scored penalty is a `football.goal` and airs the GOAL slab (C8);
  `"football.shootout.kick"` → `overlay.moment.shootoutScored` "SCORED" / `overlay.moment.noGoal` "NO GOAL".
- `hockey`, `icehockey`: `"<key>.shootout.attempt"` → the same two keys, a `void` attempt → none;
  `"<key>.set_piece"` → `overlay.moment.setPiece.pc` "PEN. CORNER", `.stroke` "PEN. STROKE", `.ps` "PENALTY SHOT"
  (a kind outside the three → none, by name), with the outcome line — `AttemptOutcome.options` (`@seazn/engine/core`)
  INCLUDING `scored` (`overlay.outcome.scored` "SCORED"; the mock's "PEN. STROKE … SCORED", review I7); no outcome
  recorded → no outcome line.
- Break-card headlines: `overlay.break.half_time` "HALF-TIME", `.period_end` "END OF PERIOD", `.quarter_end` "END OF
  QUARTER", `.shootout_break` "SHOOT-OUT NEXT", `.changeover` "CHANGE OF ENDS", `.set_end` "END OF SET", `.game_end`
  "END OF GAME", `.interval` "INTERVAL", `.timeout` "TIMEOUT" — one key per kind in any group 1/2 `breakCards`, swept
  against the declarations (the designs refine the title with the period number, G4b/G5b).
- `overlay.moment.matchWon` "MATCH WON".

**Do NOT touch:** designs, the server, the planner, the sequencer's rules (G1 already accepts the kind).

- [ ] **Step 1: Write the failing tests:**
  - `overlay-break-card.test.ts`: **empty case first** — a window with no `breaksOpened` → `[]`; a minor `after_goal`
    with football's `breakCards` → `[]`; HT → one card, `breakCard.kind` equal to the event's derived kind; mounted
    AFTER the HT whistle (baseline = its seq) → `[]` (Review Focus 1); the same window re-sent → the same id; the HT
    whistle's replacement (linked by `replaces_event_id`) → the SAME id as the whistle's (R56); the same for the
    deciding event's replacement in `overlay-match-won.test.ts`;
    the whistle voided → the event leaves the window → `[]`; tennis changeover and set end → one card each, sized as
    declared; a kind outside `breakCards` → none. Sports from the registry with declared breaks, counted. (Round 2
    also had "the queue drops the card (through `use-moment-queue`)" here. It cannot run here: no design draws
    `break-card` yet, and the core stages only `draws`. It moved to G5c, which runs after the switches, review-2 I-3.)
  - `overlay-match-won.test.ts`: **empty case first** — undecided → `null`. Decided after mount → one, id = the
    deciding seq; decided at mount (baseline ≥ `decidedSeq`) → none; a draw → none; a void → none; re-sent → same id;
    **mounted decided, the deciding rally voided, decided again** → one (M14); a walkover (`core.forfeit`, nothing
    played; `decidedType` `"core.forfeit"`) → none; a retirement (`core.forfeit` after play) → none; a departed side
    (`OverlaySide.departed`) → none (C9); for tennis, football, hockey (`outcome.method` "shootout") — the moment
    carries no score text (the design reads the result from the frame).
  - `overlay-incoming.test.ts` (C14, review-2 I-4), counted per design: a decided-after-mount fixture staged with the
    legacy bug's and cricket's `outcomeMoments: []` → no MATCH WON in the list; with a `["matchWon"]` test design → one.
    This is the row that keeps MATCH WON off cricket and group 3.
  - T3's **moment-source sweep** (`position-producers.test.ts`, guard v3) gains the two producers: `breakCardMoment`
    and `matchWonMoment` carry NO `retractBy` (ledger-keyed) and an absent `source` (`"window"`), each asserted, so the
    sweep's count rises by 2 (derived from the producer list, never typed). A position-keyed stamp here would let a
    redo's re-derived id be forgotten without proof; a `"plan"` or `"cricket"` stamp would pull them on the wrong
    source's fallback.
  - `overlay-moments-group1.test.ts`: each new rule against a folded ledger's window (G2's projections): penalty
    outcomes swept against the schema's options (counted); kick scored and not; hockey attempt void → none; set piece
    kinds `pc`/`stroke`/`ps` × every `AttemptOutcome` option incl. `scored` and none (counted), unknown kind → none;
    `MOMENT_KEYS` covers every new key (`lib/__tests__/overlay-dict-coverage.test.ts` stays green).
- [ ] **Step 2: FAIL. Step 3: Implement. Step 4: Run** Step 1 files + `moment-queue*.test.ts`,
  `lib/__tests__/overlay-incoming.test.ts`, `overlay-dict-coverage.test.ts` — PASS with counts.
- [ ] **Step 5: Mutate**: `breakCardMoment` stamping `retractBy` (the source-sweep row dies); the opener's raw seq
  in place of the mapped one (the replacement-id rows die, R56); the baseline comparison `>` → `>=` (the mounted-after-HT row dies); MATCH WON keyed on a
  mount boolean again (the re-decided row dies); the `core.forfeit` exclusion dropped (the retirement row dies); the
  `outcomeMoments` gate dropped (the legacy/cricket row dies); the `void` guard on attempts dropped; `scored` dropped
  from the set-piece outcome map (its row dies); killers.
- [ ] **Step 6:** smoke `streamOverlay`; e2e `stream-overlay.spec.ts` singly. Correction to round 2's "no design draws
  these yet" (review-2 I-4): the new PENALTY, kick, attempt and set-piece rules are `moment`-kind, so from this task
  they air on the legacy bug for football, hockey and ice hockey until G4b (Sequencing 4). Break cards and MATCH WON
  air nowhere until a switch. Ledger line: "break card, MATCH WON: drawn by G4b/G5b, R40 in G5c, end to end in G8;
  group 1 slabs on the legacy bug until G4b (temporary, R65), R40 in G3u". Commit.

**Acceptance:** each producer stable-id'd and baseline-guarded, killed by its mutant; every new key in 4 locales.

### Task G3u: Undo through the real path (R40) — slabs, state, the toss, sponsors

**Agent:** `implementer` / review `reviewer` (the owner's "Make sure that undo works in all sport event"; it crosses
the wire, the producers, the guard and the queue)

**Files:**
- Create `components/overlay/__tests__/undo-path.ts`. This is a non-test module: the real-path driver over T2's
  `_live-harness.ts` (cricket plan `:1459`). It exports:
  - `record(sport, kind, opts)`; `undo(seq)` (`core.void` through `scoreEvent`); `activityVoid(seq)`;
    `amend(eventId, replacement)`: the pad's REAL Correct as `fix/atomic-correct` leaves it (R55): `runAmend(amendPlan(
    eventId, events), io)` (`pad-host.tsx:1653`, `:1728-1734` before the PR; re-pinned at `30c1dd8713`) over the harness, ONE
    request. It first asserts that the pad offers Correct on that row (`canAmendRow`, `activity.tsx:228`). The PR has
    merged (the Correct gate, met);
  - `holdBus()`/`releaseBus()`;
  - `fallBack(source)`: one read's fallback, using T3's own stub shapes (RP6 fold, RP7 window, the planner's throw for
    `plan`), and asserting the route's `fellBack`;
  - `routeAnswer()` (the route's own JSON); `onAir()` (the root's `data-onair`/`data-onair-phase`); `holds(id)` (the
    count of `hold` phases recorded by id);
  - `twin(ledger)` (a second fixture written with the same payloads minus the undone event).
- Create `components/overlay/__tests__/group12-undo.test.tsx`. It is DB-gated, and every row runs on `host=phone`
  FIRST (R53, the primary host) AND then on the browser host `?key=` (counted rows × 2).
- No production file changes. A red here is a defect in G1–G3, which goes back to that task's fix-up with this failing
  test; it is not patched here.

**Depends on:**
- the cricket plan's T2 (`_live-harness.ts`, `useOverlayLive`'s stale drop) and T3's guard v3 (cricket plan
  `:1923-1980`): `MomentRead {lastSeq, known, positions}`, `stageRead`, `POSITION_OF`, `isProvenUndone` (the position
  test only), `momentSource`, `nextBaselines`, `OverlayLiveData.fellBack`, and the core root's `data-onair`. G3u builds
  on these names and re-implements none of them (review-2 I-1);
- G1's generic toss arm; G2's `_ledgers.ts`; G3's producers;
- for Step 1b only: `fix/atomic-correct` merged (R55; met, #1333, `30c1dd8713`) and cricket T3's round 14 mapping (R56).

**Scope:** every row of "Undo matrix (R40)" whose proof column names G3u. The break card, MATCH WON, the match tag,
the mount-on-fallback rows and the design DOM rows are G5c's. No design draws `break-card` or lists `"matchWon"` until
the switches (review-2 I-3).

**What each row proves under guard v3.** A slab, a sponsor and every group 1/2 card are LEDGER ids (the matrix's
table), so no read can forget one: the "never replayed" rows hold by rule 1, and only T3's forget-ledger mutant can
break them. The toss is the one POSITION id: it leaves `seen` only when its position falls (rule 2). Every pull is
gated by its source (rule 3).

- [ ] **Step 1: Write the rows.** Count them per sport × KIND, on both page paths (`host=phone` first). A kind the matrix gives G3u with
  zero rows FAILS.
  - **Slabs on the legacy bug** (temporary, R65; group 1: GOAL, CARD incl. `second_yellow`, PENALTY, kick, attempt, set piece; group 2:
    SET/GAME, ACE, and the point-state slabs `point.break`, `point.set` and `point.match`, review-3 I6). Group 2's kinds
    per sport are what its producers can reach, read from the engine: ACE for each sport whose point schema admits
    `kind: "ace"` (`eventSchemas`), and the `point.*` kinds from `probePointState`'s own answers over that sport's
    `_ledgers.ts` ledger. There is no `point.game` kind (P29). A sport × kind the producer cannot reach is recorded
    unreachable by name; a reachable one with zero rows FAILS.
    - **The four timings**, each a positive/negative pair:
      - undone while QUEUED → dropped, and the moment ahead still finishes;
      - undone ON AIR → `out` within `OVERLAY_MOMENT_FOLD_MS`, then the next queued moment airs;
      - undone AFTER it rode out → `holds(id)` stays 1, and an earlier finished moment that was not undone stays at 1
        too;
      - RE-RECORDED → the new seq holds once, and still once after the window is re-sent.
    - **Out of order:**
      - the activity Void of a goal with a later card;
      - a game-winning point with later points: where the fold makes a later point the winner, its new slab holds once.
    - **Point state across a void (review-3 I6)**, per group 2 sport whose ledger reaches `point.match` (the state is
      read from `routeAnswer()`'s `derived.pointState`, never typed), each on a KNOWN read:
      - p1 reaches match point (`fresh: true`, asserted) → `<p1>:point.match` holds once; p2 keeps it for the same side
        (`fresh: false`, asserted) → no second slab;
      - p1 voided → its slab follows the four timings, and every surviving seq's `pointState` equals the TWIN's (a
        ledger that never had p1);
      - the next recorded point that reaches match point again → `fresh: true` for its NEW seq (equal to the twin's)
        and holds once; `<p1>:point.match` never holds again (rule 1).
      Pair: the void of a later point that changed no state → every surviving `pointState` equals the twin's, and no
      `point.*` id holds twice.
    - **Window re-entry (review-2 I-1)**, one row per NEW producer (penalty, kick, attempt, set piece):
      - record the event, then `OVERLAY_RECENT_WINDOW` more module events. For group 1 these are `.clock` Start/Pause
        taps and `.sub`s, the routine shape;
      - assert the event LEFT `routeAnswer().recent` (anti-vacuity);
      - undo the newest event, and assert the first one is BACK in `recent`;
      - `holds(id)` stays 1: rule 1, since its ledger id never left `seen`. Pair: a fresh event of the same kind holds
        once.
    - **Undo and redo in one read (m12):** `holdBus()`, an undo then a re-record (two scorer actions; the re-record is a
      NEW event, not a Correct), `releaseBus()` → the old slab is pulled (its
      window is known) and the new one holds once.
    - **Fallback reads, per group, each between two steps of a slab row** (rules 3–4):
      - **fold:** `fallBack("fold")` → the answer carries `fellBack: ["fold"]` and `recent: []` (asserted). A holding
        slab keeps its full hold and nothing queued is dropped. Recovery → nothing holds twice, and what the fallback
        hid holds once;
      - **window:** `fallBack("window")` → `fellBack: ["window"]` and `recent: []`, with the fold's fields intact
        (asserted). A slab undone on that read stays in place (queued or on air); the next known read pulls it;
      - each row's pair is the same absence on a KNOWN read, which pulls;
      - **stale:** the harness re-serves the route's own earlier bytes → nothing changes.
  - **State** (score, `footballCards` and the YELLOW/RED counts, `penaltyMinutes`, `shootout` dots/tally/`next`,
    `intermission`, the clock cell label, timers and strength, group 2 points/games, deuce/AD, tiebreak tab, server
    marker via `serveOf`, set columns, `decidedSeq`/Result):
    - after the undo, `routeAnswer()` equals the TWIN fixture's answer, both written through `scoreEvent`;
    - both answers are known reads: `fellBack` absent and `lastSeq > 0`, asserted. Two fallback answers would be equal
      vacuously (review-2 I-2);
    - after the re-record, the answer equals the twin with the event;
    - a neighbour is unchanged (the first goal's score; the other side's card count);
    - the I4 rows: a Pause and a pad Correct at HT leave `intermission` open.
  - **The tennis toss** (G1's arm; the toss's source is the FOLD):
    - a `tennis.toss` before the first point → its card holds once on the legacy bug (temporary, R65);
    - voided while queued → dropped; voided on air → pulled. Both are forgotten (position `TOSS_ABSENT` on a known
      fold), and a re-record holds once;
    - a match card up (the Starting soon scene), then down → position 0 throughout, never re-aired;
    - a Reconnecting scene, then back → never re-aired;
    - the first point → leaves (pulled if still up), never re-aired;
    - a mount after the first point → never airs;
    - **source rows:** voided on a read whose WINDOW fell back → dropped (the fold is known). Pair: voided on a read
      whose FOLD fell back → stays where it was and is not forgotten (position `null`); the next known read drops and
      forgets it;
    - undo and redo in one read → position 0, not re-aired (T3's carve-out).
    Pair for the guard: cricket's toss rows (T3's D1/D2/E3) pass unchanged through the replaced arm.
  - **Sponsors at breaks** (the break's sponsor moment `<seq>:sponsor.<kind>` is ledger-keyed, source `"plan"`):
    - undone while queued → never airs, and its `sponsor_assignments` row is DELETED on both page paths (P23: neither
      host writes airings, so `deleteUndoneUnaired` always deletes);
    - undone on air → pulled and listed in `cutShort` once; the assignment is deleted too, for the same reason;
    - after it aired → never re-airs (rule 1);
    - the re-recorded whistle → a new break id, one new assignment row, holds once;
    - **plan fallback:** a break sponsor on air, then a read with `fellBack: ["plan"]` and `sponsorPlan: null` → keeps
      its hold with no `cutShort` and stays VISIBLE, drawn from `faces.plan` (its name in the DOM until the hold
      ends). Pair: "rotation off" on a known read → pulled (`cutShort`), never re-aired;
    - **no sponsor from an unknown plan (cricket round 12):** NOT a real-path row. On a fold fallback the real loader
      plans from `UNFOLDED.breaks` (`load.ts:294`), so the answer carries no new break and the row would pass
      vacuously. The staging rule is sport-free and T3's C1 reaches it at the reducer. Here the real path pins only
      the recovery: the HT whistle on a fold-fallback read, then the next known read → the break card, then the HT
      sponsor, each holds once;
    - zero `sponsor_airings` rows on either path. The positive pair is G8 (c), on the compositor as the second host
      (R53).
- [ ] **Step 1b: Correct rows (R55-gated; R56).** The Correct gate is met (#1333, `30c1dd8713`): written and run on a branch based at or
  after it. Every row runs on
  both page paths, `host=phone` first, through the Correct pair (`rig.voidOf` + `rig.add(..., { replaces })`):
  - **never both events (R55), one per group:** football, a goal's scorer corrected; tennis, a point corrected to the
    other side. Every route answer the page receives during the Correct is recorded, with one forced read after each
    server write. None shows both events (the football score never counts two goals for one; the tennis points cell
    never counts both points); reads counted > 0;
  - **corrected on air (R56):** GOAL (the scorer), CARD (the colour), PENALTY and set piece (the outcome), ACE, SET/GAME
    (the score line) and a point-state slab. The item stays on air with ONE hold (no `out` then `in`, recorded by id),
    and its face reads the replacement's value before the hold ends;
  - **corrected after it finished (R56):** `holds(id)` stays 1 for each of those kinds;
  - **corrected while queued:** it airs once, with the corrected face;
  - **kind-changing corrections (R58, strict R56), each at all three timings:** goal → own goal and a penalty goal →
    an open-play goal (football; how a goal records its penalty is re-pinned at dispatch), a card's colour (yellow →
    red), and a point's winner (tennis: the point that gave one side MATCH POINT corrected so the other side has BREAK
    POINT, the same point-state place). On air → the face swaps to the corrected kind within the SAME hold (`holds(id)`
    1, no `out` then `in`, the new headline in the DOM before the hold ends). Finished → NOTHING airs: the hold count
    over every id after the Correct is 0, counted, while the bug or box and the tables equal the TWIN's corrected total.
    Queued → it airs once, as the new kind;
  - **a correction after which the event raises no moment there:** ACE → fault (P31: a fault raises no moment), and a
    game-winning point whose corrected winner ends no game. On air → it leaves (no face to swap to); finished →
    nothing airs; queued → dropped. Never re-aired;
  - **a corrected break (R56):** the HT whistle corrected (football), and a set-ending point corrected without changing
    who won it (volleyball). The break's sponsor moment keeps its id, and `sponsor_assignments` holds ONE row for the
    break, never a second (counted on the DB);
  - **a correction that OPENS a break that did not exist (R60):** tennis — games 0–0, the server at 30–40, the LAST
    point recorded to the server (deuce, no game) corrected to the receiver, who now wins game 1, so the ledger opens
    the changeover (the module's changeover rule re-pinned at dispatch); volleyball — the LAST point, at 24–23,
    recorded to the trailing side (24–24) and corrected to the side on 24, so it ends the set and opens the set break.
    The break's sponsor stages ONCE and `sponsor_assignments` holds ONE row for it where it held none before the
    Correct (counted on the DB); the next read stages nothing more. Then a second Correct hands the point back → the
    break is gone again, as an undo (P23's assignment rule). Group 1: a Correct that opens a break exists only where
    the pad offers one (re-pinned at dispatch); otherwise recorded unreachable by name.
  Count per sport × kind × timing. A kind the pad offers Correct on with zero rows FAILS; one it does not offer is
  recorded unreachable by name.
- [ ] **Step 2: Run on today's merged tree.** Rows that pass are characterisation pins. Every row that fails names its
  owning task (G1, G2 or G3), and that task fixes it red → green. Record what each row showed.
- [ ] **Step 3: Mutate** one at a time, each with its killer (guard v3 names, cricket plan `:2372-2430`):
  - **forget-ledger** (a ledger id absent from a known read leaves `seen`): the window re-entry rows (the event comes
    back) and the sponsor "rotation off" pair (the plan comes back) die. An undone event never returns, so the plain
    "after it rode out" rows cannot kill it; they pin the neighbour instead;
  - **`isProvenUndone` → `true`** (every position id forgotten on any read): the toss rows after a match card,
    Reconnecting and the first point die;
  - **`isProvenUndone` → `false`** (no position id forgotten): the toss re-record rows die. Slab and sponsor re-records
    are NOT killers here: a redo is a new ledger id and airs either way;
  - **the pull gate removed** (`keep(m) = live.has(id)`): the fold, window and plan fallback rows die;
  - **`momentSource` → always `"window"`**: the plan-fallback sponsor row dies (pulled on a known window), and so does
    the toss's window-fallback row (kept, unpulled);
  - **G1's toss arm left as T3's:** the tennis match-card and Reconnecting rows die;
  - **`nextFaces` taking the plan face from a read whose plan fell back** (cricket round 12's mutant): the plan-fallback
    row's "stays VISIBLE" half dies;
  - (`stageIncoming` staging a sponsor from an unknown plan is T3's mutant, killed by its C1; the real path cannot
    reach it, as above);
  - **`intermission` replayed from the raw ledger instead of `active`:** the whistle-void state row dies;
  - **the `fresh` guard dropped** (`lib/overlay-moments.ts:352`, `!ps.fresh`): the point-state row's `fresh: false`
    half airs a second MATCH POINT and dies (I6);
  - **the request split in two** (Step 1b; the pre-#1333 order: the replacement, then the void after its ack, with a read
    between): the never-both rows die (R55);
  - **the R56 mapping bypassed** (ids from the raw seq; Step 1b): the corrected-after-finished rows re-air and the
    corrected-break row counts two assignments;
  - **moments keyed by kind + root seq** (R58; cricket round 14's `${rootSeq}:${kind}`): every kind-changing finished
    row's zero-airings count goes red (the new kind mints a new id and airs once), and the on-air rows show `out`
    then `in`;
  - **the on-air face not refreshed** (the queue keeps the staged moment's payload; Step 1b): the corrected-on-air
    rows' face check dies;
  - **every corrected root treated as already aired** (R60; R56 over-applied: an id whose `rootSeq` differs from its
    seq never stages): the R60 rows' one assignment counts 0;
  - **the known-read assertion deleted**, on a probe row where the stub throws for BOTH twins: the equality passes
    without the assertion and fails with it, so the assertion is what stops the vacuous pass.

  Round 10's killers moved. `isProvenUndone → true` no longer reaches a ledger id, so the re-entry rows die to
  forget-ledger instead (cricket plan `:621-622`). Round 3's "`seen` forgets sponsor ids" stays dropped, because rule 1
  covers sponsors.
- [ ] **Step 4:** report rows per sport × kind × timing × path, with counts; commit.

**Acceptance:**
- every G3u row of the matrix is green through the real path on both page paths (`host=phone` first), each with its
  positive/negative pair;
- every kind's count is > 0, and the window re-entry rows show the event leaving and re-entering `recent`;
- each fallback row names its source in `fellBack`;
- Step 1b green (the R55 gate is met);
- each mutant is killed.

### Batch A review

**Agent:** `reviewer` over G1–G3u's diff. The four TEST-STRATEGY questions per task; the R11 property with
`break-card`; every G2 field's engine-equality row and its count; the cache key; R38 — the table complete for the
registry, no seeded person id on the wire through the real projector, both doors, the owed rows red-pinned; the
generic toss (cricket byte-identical; the tennis guard rows); `outcomeMoments` keeping MATCH WON off the legacy bug and
cricket; G2b's labels on all three surfaces, its e2e and its 320/768/1280 captures; the amended T1 `draws` contract;
guard v3 — every card's keying (ledger, or position via `POSITION_OF`) and source as the matrix's table states, the
replaced `toss` arm (no signature change: `sportKey` is T3's since its round 12), no new `PositionProducer` member, G2's fields classified by loader
source with no new catch, the fold's bound kept inside `foldOverlay`; every G3u matrix row through the real path on
both page paths (`host=phone` first, R53), with its pair and count, and each mutant's killer as guard v3 names it;
round 12's sticky faces (a kept card stays visible; no sponsor staged from an unknown plan); findings to disk beside
this plan.

---

## Batch B — designs (Sonnet; G5c is Opus)

Shared for G4a–G6. Load `frontend-design`. Visual sources: the two design mocks, option A only (B is folded away).
Mock px × 1.5 (measure rendered boxes in a browser at 1280×720, then scale). Every design is a pure function of the
frame (transforms + opacity animations only; no timer, fetch or log in a design — "reduced motion: same DOM, frozen
class"). Strings: reuse G3's keys and every existing moment key; new keys listed per task, 4 locales + gen-keys; each
design test asserts one rendered string per mock caption it draws, counted (review I7). Sponsor cards are T4's
components in this design's `sponsorSlots`; the title lockup is T4's `TitleLockup` in `lockupBox`. CSS: a delimited
`/* clock-goal design */` / `/* set design */` section, as cricket's. Testids (C11): the two side rows carry
`ovl-side-home` / `ovl-side-away`; the design root carries `ovl-design-clock-goal` / `ovl-design-set`. (Pinned in G4a for the first, `bug.test.tsx` row "the plan's testids"; G5a pins the second the same way.)

**R50 (the designs import boundary).** Every file under `designs/clock-goal/**`, `designs/set/**` and
`designs/shared/**` imports only `designs/types.ts`, overlay styles/tokens, React and pure `lib/` helpers that import
no server code. Cricket T1 Step 8a's ESLint block and `designs/__tests__/import-boundary.test.ts` run in every Batch B
task's Step 4, with the counts pasted. A design that needs data adds a frame field through the core. The `lib/` helpers
used here — `overlay-toss.ts`, `overlay-serve.ts`, `score/levels.ts`, `public-site.ts` (`GAME_UNIT_SPORTS`,
`BOX_NAME_MAX_CHARS`), `name-display.ts` and G4b's `period-clock.ts` — are each confirmed pure by that scan, never
assumed.

**Card faces (cricket round 12, sticky last-good).** A card kept on air across a fallback must keep its face. So a
design draws a break card or MATCH WON only from the moment's own payload and from `frame.live`'s ROW fields
(`summary`, `outcome`, `lastSeq`), and a sponsor or the title lockup only from `frame.faces.plan` (T3's `nextFaces`,
T4). It never draws a kept card from a fold- or window-sourced field (`shootout`, `footballCards`, `penaltyMinutes`,
`clockAsOf`, `intermission`, `recent`). The steady bug and box (score, clock cell, timers, tracker) are state, not
kept cards; they may read any live field and simply follow the latest read. Each design's cards test has one row per
card kind: the frame's fold- and window-sourced fields are emptied (`fellBack: ["fold"]`) while the card is `hold`,
and its rendered text is unchanged (counted per kind).

*Deviation, accepted (G4b review I-C, owner 2026-12-03): the clock-and-goal break card's FOLD-sourced stat cells — football yellow
and red cards (`footballCards`), ice hockey penalty minutes (`penaltyMinutes`) and the shoot-out's attempts (`shootout`) — are not
kept across a fold fallback: on a fallback they VANISH, so the card is a smaller one (title, size, sides, goals and the period rows
stay: the moment's payload and the summary are row fields). A cell is omitted rather than drawn stale or as an invented zero. The
test says so by name (`cards.test.tsx`, "ACCEPTED DEGRADATION"); the PR body lists it.*

*Deviation, built (G4b review owner calls 3 and 4, 2026-12-03): the clock-and-goal bug now says how a DECIDED match ended. A shoot-out
decision reads its tally in the clock cell (`3 – 0` over the sport's PENS / SO / GWS word) and on the MATCH WON slab (a second line under
the winner, `overlay.matchWon.pens`, one template per locale so a locale places the word itself), from the summary's `detail.shootout`.
A plain decided match says its whistle in the cell (FT; AET after football's extra time; END OT after an overtime period — the
outcome's `method`, the engine's). A credited result (forfeit, withdrawal, retirement, disqualification, double walkover) keeps the
write path's status word in the cell ("Forfeited"), and the legacy `forfeitTag` SENTENCE ("{loser} withdrew — walkover" against
"{loser} didn't turn up — walkover") draws as a line first in the state stack (`result-line.tsx`, the model's own `result`), so a
walkover and a withdrawal read differently on air again.*

*Deferred, no consumer (G4b review owner call 5): the break card's `addedMinutes` cell and the `endOfNormalTime` key. Nothing on the
card or the bug reads either, so building them would be an inert seam; the PR body lists them.*

**R53 in Batch B.** Each owed e2e spec and each visual step runs `host=phone` first, then the browser host. The
compositor appears only where a spec already drives it, as the second host; no step adds a compositor-only capture.

**Required `SportDesign` fields (review M11).** Cricket's `SportDesign` requires `overCard`, `sceneCardSafeArea`,
`sponsorSlots` and `lockupBox` (cricket plan `:1051-1059` and T4 `:2462`), and G1 adds `breakCards`, `clock` and
`outcomeMoments`. G4a and G5a declare them from the start — `overCard`
inert (`{holdMs: 0, beats: 1}`, never drawn: `over-card` is not in `draws`), `sceneCardSafeArea`, `sponsorSlots` and
`lockupBox` as the pinned placements below — and G4b/G5b only move the slot boxes into their own files. The T1
contract test covers both factories from G4a/G5a on.

**Visual verification runs after each switch (review M16).** The T8 gallery renders `designFor(sport)` (cricket plan
`:3629`), so an unmapped design has no page; G4a and G5a are proven by their unit tests, and G4b Step 6 / G5b Step 6
capture every G4a / G5a state too on the real page.

### Task G4a: Group 1 bug, clock cell, goal/card/penalty moments, shared names

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`

**Files:** Create `designs/clock-goal/{clock-goal-design.tsx, bug.tsx, clock-cell.tsx, moments.tsx}`,
`designs/shared/names.ts`, tests `designs/clock-goal/__tests__/{bug,moments}.test.tsx`,
`designs/shared/__tests__/names.test.ts`; CSS; 4 × `public.json`. `clockGoalDesign` is exported, NOT yet in
`DESIGN_BY_SPORT` (G4b's last step). **Two commits for the names (review M10):** commit 1 is the pure move of
`designs/cricket/names.ts` to `designs/shared/names.ts` with cricket's import repointed and cricket's tests unchanged
and green; commit 2 adds the masked rule (below) with cricket rows added.

**Interfaces:** Consumes `OverlayFrame` (incl. `clock`, G1), G2's fields, G3's moments. Produces
`clockGoalDesign(sport: "football" | "hockey" | "icehockey"): SportDesign` with `clock` `"down"` for ice hockey and
`"up"` otherwise, `breakCards` = `CLOCK_GOAL_BREAK_CARDS[sport]` (G1), `draws` = `moment`, `break-card`, `sponsor` (no
`toss`: none of the three has a toss arm, P11), `breakOrder` = `["break-card","sponsor","over-card","innings-card"]`,
`outcomeMoments` = `["matchWon"]` (C14), and the required fields above. `initialSurname(name: string, masked: boolean): string` — `masked` → the name whole;
otherwise cricket's rule (first token's initial + "." + the rest; one token unchanged), applied per partner of a pair
(split on `&` and `/`, as `maskDisplayName` splits, `lib/name-display.ts:46-53`). Side names on slabs, the tag and
cards: a team side its full name; an individual or pair side `initialSurname(side.name, side.masked)` (R37); a person
inside a side `initialSurname(person.name, person.masked)` (R22, `RecentPerson.masked`).

**New keys:**
- Period cell, read from `frame` `periodPlan` (G2) and `clock.phase` (I5, M12): `overlay.period.H1` "1ST HALF",
  `.H2` "2ND HALF", `.ET_H1` "ET 1ST HALF", `.ET_H2` "ET 2ND HALF", `.Q` "QTR {n}" (football quarters — `H1` is
  quarter 1 — and hockey quarters), `.OT` "OVERTIME", `.OTn` "OT {n}"; ice hockey and any `P1..Pn` period by ordinal —
  `overlay.period.ordinal` "{ordinal}" with `overlay.ordinal.1` "1ST", `.2` "2ND", `.3` "3RD", `.4` "4TH" (one key per
  `n` a group 1 cfg can reach, swept, counted; each locale writes its own ordinal form);
- Clock cell in an interval: `overlay.clock.ht` "HT", `.ft` "FT", `.etHt` "ET HT", `.aet` "AET", `.endQ` "END Q{n}",
  `.endOrdinal` "END {ordinal}", `.endOt` "END OT"; shoot-out `.shootout.football` "PENS", `.shootout.hockey` "SO",
  `.shootout.icehockey` "GWS";
- Event time: the slab draws `{minute}'` for football (R33) and field hockey (R39); ice hockey
  `overlay.time.periodElapsed` "{period} {clock}" from `derived.periodTime` (`P2 07:23`; `OT 02:10`), the elapsed time
  `MM:SS` zero-padded.

**Pinned placements (1920 canvas):** bug flush left, top 36, height 90 (mock 60 × 1.5), lime top rule 6; each side
cell reads its label, `OverlaySide.short` (G2b: the name when at most `BOX_NAME_MAX_CHARS` code points, else the
code; R51), sized for `BOX_NAME_MAX_CHARS` condensed caps — never `side.name`; the presented-by lockup attached under
the bug; watermark is the core's (top-right 48/36, keep clear).

**Do NOT touch:** core, sequencer, producers, server, `designs/index.ts`, other designs (except the names import).

- [ ] **Step 1: Failing tests:**
  - `bug.test.tsx` (frames from `buildFrame` with engine-shaped live data): labels from `model` sides — a label of
    `BOX_NAME_MAX_CHARS` code points (built from the imported constant) renders whole and unclipped, and a 3-letter
    code renders too; score from the summary; period label from `clock.phase` through `periodPlan` — each label key, counted over every phase each
    module's cfgs can reach: football halves, football `mini-soccer` quarters (`football.variants["mini-soccer"]`),
    hockey quarters and halves (`periods.count: 2`), ice hockey `P1..P3`, sudden-death `OT` and fixed `OT1..OTk`
    (I5, M12); the clock cell reads `frame.clock.label`; **in an interval** it reads the `overlay.clock.*` label for
    `(intermission.kind, closedPhase)` — HT after `H1` (halves) and after `Q2`; END Q1 / END Q3 in quarters (football
    and hockey); FT after `H2`/`Q4`; ET HT after `ET_H1`; AET after `ET_H2`; END 1ST/2ND by ordinal; END OT — and the
    test enumerates the (kind, closedPhase, `periodPlan`) triples the engine actually produces on G2's intermission
    fixtures (halves AND quarters), counted, each mapped to a non-empty label; in a shoot-out (`shootout !== null` and
    undecided) it reads the shoot-out key, and for hockey/ice hockey that string equals the engine preset's label
    read off a folded summary headline `(<label> h–a)` (expected from the engine). **Precedence at
    `shootout_break` (review-2 m5):** from the whistle to the first kick both hold (`intermission.kind ===
    "shootout_break"` and `shootout !== null` with `kicks: []`, G2); the shoot-out label WINS — the interval table's
    `FT` applies only when `intermission.kind !== "shootout_break"`. A row at that instant reads `PENS` / `SO` / `GWS`.
    No clock and no interval → no cell;
    `ice hockey's cell counts down from the cfg length` (G1 path).
  - `moments.test.tsx`: GOAL slab: the side name per R37 (a team full; a singles side `initialSurname`) + scorer
    initial + surname (R22) + the time — `38'`, `45+2'`, `28'` (field hockey), `P2 07:23` (ice hockey) — from
    `derived`; own goal and penalty goal keys (a scored open-play penalty is this slab, C8); card slab colour per
    `CARDS` (`overlay-moments.ts:275`); hockey green/yellow/red by class; ice hockey penalty: side, `reason` (known
    `PeriodSuspensionReason` members through the existing label function where one exists, else as recorded), `M:SS`
    from `derived.suspensionMinutes`, class word; a permanent class reads `overlay.timer.offForMatch` "OFF FOR THE
    MATCH" (I7); football penalty with outcome; set piece with outcome incl. SCORED; reduced motion same DOM; one
    string per mock caption these slabs draw, counted.
  - `names.test.ts` (expected from the ruling's form and from `maskDisplayName`'s output, never the function): the
    moved cricket rows unchanged (commit 1); then (commit 2) `initialSurname(maskDisplayName("Arun Kumar",
    "first_initial"), true)` → "Arun K." unchanged (Review Focus 4); a one-word masked name, masked → whole; an
    unmasked "Alexandra Kowalczyk-Fitzgerald" → "A. Kowalczyk-Fitzgerald"; a pair "Nadira Okonkwo / Priya Patel" →
    "N. Okonkwo / P. Patel"; a masked pair → each part whole; cricket's batter names, unmasked and masked (the new
    cricket rows).
  - **R62 language sweep (group 1 bug and moments):** extend the ONE sweep (Global Constraints) to `clockGoalDesign` for football, hockey and ice hockey ×
    every state the bug and its moments draw (HT, FT, ET HT, AET, PENS, SO, GWS, END Q1, END 1ST, the `P2` prefix,
    GOAL, OWN GOAL, the card, penalty and set-piece labels and outcome lines) × es / fr / nl. Fail on an
    English value where the locale's differs; count per locale > 0; the excepted equal-to-English keys listed.
    If no sweep is on `main` yet, this step builds it (Global Constraints).
- [ ] **Step 2: FAIL. Step 3: Implement.**
- [ ] **Step 4: PASS** with counts. **Step 5: Mutate** the interval branch off (the HT rows die); the quarters branch
  off (the `mini-soccer` H1 row reads "1ST HALF" and dies); `"down"` ignored for ice hockey; the `masked` argument
  ignored (the "Arun K." row dies); the `shootout_break` precedence swapped (the PENS-before-first-kick row reads FT
  and dies); a literal "HT" typed into the clock cell (the R62 sweep dies in es / fr / nl); killers.
- [ ] **Step 6:** commit. No visual here (M16) — G4b Step 6 captures these states.

**Acceptance:** every period/interval label the engine can produce — halves, quarters, ordinals, OT — is mapped and
counted; the bug carries the side labels only (R51); R22/R37 and the masked rule proven; cricket's names unchanged by
commit 1; the R62 sweep extended, its count > 0 per locale and its mutant killed.

### Task G4b: Group 1 break cards, shoot-out tracker, timers, sponsor slots, match tag — and the switch

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`. Sonnet suffices for the one non-design edit (review-3 M8):
the `laterAsOf` move is VERBATIM behind a re-export (MODULARIZATION.md's rule), its oracle is the pad's own unchanged
tests, and Batch B's Opus `reviewer` reads it.

**Files:** Create `designs/clock-goal/{break-card.tsx, tracker.tsx, timers.tsx, match-tag.tsx, sponsor-slots.ts}`,
test `designs/clock-goal/__tests__/{cards,tracker,timers}.test.tsx`; Modify `clock-goal-design.tsx`, CSS,
4 × `public.json`; T4's banner gains one optional `caption` prop (C12; cricket passes none); LAST step
`designs/index.ts` + `design-lookup.test.ts`. **R50 move, its own first commit (review-2 m14):** `laterAsOf`
(`components/v2/scorepad/v3/skins/period-shared.ts:544-552`) moves VERBATIM to a new pure module
`lib/period-clock.ts` (with `GameTimeShape` as a type import, or moved beside it if `period-shared.ts` declares it).
`period-shared.ts` re-exports it, so the pad's call (`:613`) and the pad's tests are unchanged and green. `period-shared.ts`
itself imports `@seazn/engine/pad`, `../clock` and more (`:37-45`), so a design may never import it; the timers import
`@/lib/period-clock`. Round 2's undo-dom test moved to G5c (the real path, after both switches).

**E2E owed by the switch** — swept by behaviour (P16, review I8, AGENTS.md class 16), at `9e88bcd173` (counts
re-measured equal at `e20916c777` by review-2 §1); re-run the
sweep at dispatch (`git grep -l -E 'ovl-side-|ovl-sponsor-|ovl-bug|ovl-bar|ovl-serve|ovl-design|overlay-kit|/overlay/'
-- apps/web/e2e`, then every hit that seeds `football`, `hockey` or `icehockey` directly or through a kit seed):
- every caller of `seedOverlayFixture` (HOCKEY, `e2e/overlay-kit.ts:173-204`), `seedFootballOverlayFixture`
  (`:554-556`) and `seedHockeyGoalOverlayFixture` (`:573-575`): `overlay-compositor.spec.ts` (10 calls; `.ovl-bug-code`
  `:1432`), `stream-overlay.spec.ts` (5 calls; bug footer and `--ovl-bug-w` `:451-645`, `.ovl-bug-clock` pause/resume
  `:1742-1748`), `overlay-moments.capture.ts` (5 calls; `?style=bug` hockey `:110-118`, football `:137`, hockey
  `:177`), `walkthrough/stream-credits.spec.ts` (2), `credits-tab-shots.spec.ts` (1), and `visual/seeds.ts`'s
  `overlay-fixture` → `visual/capture.spec.ts` (the `stream-overlay` rows, `visual/manifest.json:179`,
  `?style=bar`, awaiting `ovl-chip`);
- `sponsors-edge-cases.spec.ts:193` (hockey), `walkthrough/sponsors-journey.spec.ts:178` (hockey),
  `walkthrough/scorepad-v3-football-shared-clock.spec.ts:192`;
- cricket T9 Step 4's football regression capture (re-targeted to a sport still on the legacy bug, e.g. `generic`;
  temporary, R65).
For each: a legacy-bug assertion (`.ovl-bug*`, `.ovl-bar`, `?style=`) moves to a sport still on the legacy bug, or reads
the new design's testids with the same strength; a sponsor wait is re-derived from the constants (class 20) — the
card's own budget + `BREAK_CARD_HOLD_MS` + `OVERLAY_MOMENT_FOLD_MS` + slack — never a bumped literal.

**New keys:** `overlay.break.fullTime` "FULL TIME", `.endOfNormalTime` "END OF NORMAL TIME", `.endOfExtraTime` "END OF
EXTRA TIME", `.endOfQuarter` "END OF QUARTER {n}", `.endOfPeriodOrdinal` "END OF {ordinal} PERIOD", `.endOfOvertime`
"END OF OVERTIME", `.next.extraTime` "EXTRA TIME NEXT", `.next.penalties` "PENALTIES NEXT", `.next.shootout` "SHOOT-OUT
NEXT", `.next.overtime` "OVERTIME NEXT"; `overlay.stat.goals` "GOALS", `.yellowCards` "YELLOW CARDS", `.redCards` "RED
CARDS", `.greenCards` "GREEN CARDS", `.shots` "SHOTS", `.extraTime` "EXTRA TIME", `.kicks` "KICKS", `.penaltyMinutes`
"PENALTY MINUTES"; `overlay.shootout.title.football` "PENALTY SHOOTOUT · {n} KICKS EACH, THEN SUDDEN DEATH", `.hockey`
"SHOOT-OUT · {n} ATTEMPTS EACH", `.icehockey` "GAME-WINNING SHOTS · {n} EACH, THEN IN PAIRS",
`overlay.shootout.suddenDeath` "SUDDEN DEATH", `overlay.shootout.next` "NEXT: {side}", `overlay.shootout.kickN` "KICK
{n}" (the kick ordinal from `shootout.kicks`, I7); `overlay.timer.outFor` "OUT FOR {time}", `overlay.timer.powerPlay`
"POWER PLAY", `overlay.timer.strength` "{a} v {b}"; `overlay.sponsor.atBreak` "{tier} · {break}" and
`overlay.breakCaption.<kind>` for each MAJOR kind in `CLOCK_GOAL_BREAK_CARDS` ("HALF-TIME", "PERIOD BREAK",
"SHOOT-OUT BREAK"; C12, review-2 m4), plus T4's tier label (re-pin by name).

**Pinned placements (1920):** break card and gold banner left 48, top 198, width 1200 (mock `.bcard.A` 32/132/800);
title banner left 48, width up to 1440 (mock `.ttl` 960; R23 grows to it); silver lower third 648 × 101, partner
chip 516 × 77, same corner (cricket's sizes); match tag beside the bug, top 42, clear of the watermark (mock `.tag.mt.A`
588/28 — measure); tracker under the bug; suspension/power-play timers stacked under the bug.

- [ ] **Step 1: Failing tests:**
  - `cards.test.tsx`: the break card on `onAir.kind "break-card"` — title from `(intermission.kind, closedPhase,
    nextPhase)` and `periodPlan` (HALF-TIME; END OF QUARTER 1 in quarters; FULL TIME · END OF NORMAL TIME with EXTRA
    TIME NEXT; END OF EXTRA TIME · PENALTIES NEXT; END OF 2ND PERIOD · OVERTIME NEXT; END OF OVERTIME · SHOOT-OUT NEXT —
    the triples enumerated from G2's fixtures, halves and quarters, counted); sides named per R37 + score (a 2-line
    title wraps one side per line with the long-name data); rows: GOALS; football YELLOW/RED from `footballCards`,
    expected by applying the module's `playerStats` `yellow_cards`/`red_cards` predicates (`football.ts:3121-3128`) to
    the folded cards — never a Law 12 table typed into the test (R34, review M1) — with a second-yellow fixture where
    the wrong rule differs, and an empty-case row (no cards → `0 – 0` rows, gap 7); hockey GREEN/YELLOW/RED from
    `detail.discipline` by class; ice hockey per-period goals by ordinal ("1ST 1 – 0") from `detail.periods` and
    PENALTY MINUTES from `penaltyMinutes`; added minutes from `detail.periods[].addedMinutes` when present; SHOTS iff
    `detail.shots` present (P2); KICKS `shootout.attempts` EACH at `shootout_break`. `break card and sponsor never both
    in the DOM` for every OnAirItem kind × phase, counted. `match tag iff frame.matchTag.visible`. The title banner at
    a major break carries `overlay.sponsor.atBreak` as "{tier} · {break}" with the sponsor's name as its separate
    element (C12): the rendered caption equals "TITLE SPONSOR · HALF-TIME" with "NORTHSTAR" apart, as the mock draws
    it; one caption key per major kind, swept against `CLOCK_GOAL_BREAK_CARDS` with sizes read from the engine
    (counted, a major kind without a key fails); at a minor break no caption.
  - `tracker.test.tsx`: rows per side, a dot per kick in order (lime scored, red cross no goal, empty to come up to
    `attempts`), `KICK n` per side, sudden-death pairs appended beyond `attempts` (an `SD` marker), the tally beside
    equals the count of scored dots, footer: the next SIDE (P1) — none once decided (M3) — and, after an attempt, its
    taker v keeper where named, per `initialSurname(…, masked)` (hockey); no person read from `summary.detail` — a
    frame built from an UNSTRIPPED summary (the pre-R38 shape, ids in all five fields) renders none of the ids
    (asserted by id string absent from the markup), so the design holds even if the strip regresses.
  - `timers.test.tsx` (the pad's rule `period-shared.ts:613-625`: remaining measured against `laterAsOf(reading,
    clockAsOf)`, review M6 — imported from `@/lib/period-clock`, the R50-clean home it moved to above, never a copy and
    never from the pad module): hockey green "OUT FOR 1:54" with remaining =
    `floor(expiresAt.elapsed − later.elapsed)` in the same period; a stale reading behind `clockAsOf` → measured from
    `clockAsOf`; a different period → no countdown, the class shown; `permanent` → no timer, "OFF FOR THE MATCH"; 0 →
    hidden; ice hockey power play from the engine's own `detail.strength` on a folded ledger (`"5v4"`,
    `period/suspensions.ts:190-199`) parsed into `{a} v {b}` (review M5) and the earliest team-short expiry; nothing
    when `reading` is null; a suspension ended early (`<key>.suspension.end`) → its timer leaves; the end voided → it
    returns (gap 8).
  - R23: banners content-sized up to the pinned max widths; lower third and chip fixed (render/CSS reader).
  - **R62 language sweep (group 1 cards):** extend the ONE sweep (Global Constraints) to the three group 1 sports × every break card (each kind's title and
    line), the shoot-out tracker, the timers, the match tag and MATCH WON × es / fr / nl. Fail on an
    English value where the locale's differs; count per locale > 0; the excepted equal-to-English keys listed.
- [ ] **Step 2: FAIL → implement → PASS** with counts. **Step 3: Mutate** the `playerStats` predicates replaced by
  `color === "yellow"` (the second-yellow row dies), the `void`-blind tracker (feed a fixture where G2 already dropped
  it — assert dots === `shootout.kicks.length`), the same-period check in timers (the different-period row dies), the
  `laterAsOf` call (the stale-reading row dies); a literal "HALF-TIME" in the break card (the R62 sweep dies);
  killers.
- [ ] **Step 4: The switch (last):** map football, hockey, icehockey to `clockGoalDesign(sport)` in
  `DESIGN_BY_SPORT`; `design-lookup.test.ts` rows; T1's (amended, G1) `design-contract.test.tsx` covers the three; T2
  Step 8's backdrop sweep asserts these rows now render `data-testid="ovl-design-clock-goal"`. Update every owed e2e
  above; the football clock walkthrough reads the new clock cell (`data-testid="ovl-clock"`), keeping its assertions'
  strength. G4a already draws `ovl-design-clock-goal`, `ovl-side-home|away` and `ovl-clock` (review I2), so this step
  changes no testid: it re-points the specs and proves them.
- [ ] **Step 5: E2E singly**, every spec in the owed list, passed/total each (CI runs e2e only after merge — a spec not
  run here reds `main`).
- [ ] **Step 6: Visual** on the real page (`host=phone` first, then the browser host; the compositor as the second
  host only where `overlay-compositor.spec.ts` already captures, R53) at 1920/1280/640, covering G4a's states too:
  steady per sport, goal, card, penalty (saved/missed/post) and a scored penalty as GOAL, interval (HT, END Q1 in
  quarters, END 2ND), the shoot-out label, then goal → gold banner after the slab (minor), HT → card then title banner
  with its break caption, never together; extra time; shoot-out tracker incl. sudden death; hockey green timer; ice
  hockey power play counting and PENALTY MINUTES; long-name frames (L1–L6 of the mock: 43-character team FIT, card
  title wrapping, the 33-character sponsor banner growing to its box, then ≥ 75 % font, then ellipsis); a masked
  youth name; images differ per state; side by side with the mock on `:8765`. Commit.

**Acceptance:** three sports live on the bug with every item drawn; R11 holds on the real page; the design files pass
the R50 import scan; every owed e2e green singly; RULES rows "Verify visually, always", "Read every string a customer
reads"; the R62 sweep extended, its count > 0 per locale and its mutant killed. (R40 at the design's DOM is G5c's.)

### Task G5a: Group 2 box, columns, points, server, header timer, moments, toss

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`. The round 3 brief moved G5a to `implementer`/`reviewer`
because it carried R49's server work. That work is now G2b (Opus, C17), so G5a is a design task again and consumes
the label.

**Files:** Create `designs/set/{set-design.tsx, box.tsx, moments.tsx, toss.tsx}`, tests
`designs/set/__tests__/{box,moments,toss}.test.tsx`; CSS; 4 × `public.json`. `setDesign` exported, not yet mapped.
No `boxNameOf`: the box reads `OverlaySide.short`, G2b's R51 label.

**Interfaces:** Consumes the frame, `serveOf(data)` (cricket T5b, `lib/overlay-serve.ts`), `scoreLevels(summary)`
(`lib/score/levels.ts:70`), `GAME_UNIT_SPORTS` (`lib/public-site.ts:321`), `overlayTossOf` (`lib/overlay-toss.ts:57-66`),
`matchWonMoment` (G3), `initialSurname` (G4a). Produces `setDesign(sport: "tennis" | "badminton" | "tabletennis" |
"volleyball"): SportDesign` (`clock "up"` — inert, no game clock; `breakCards = SET_BREAK_CARDS[sport]`; `draws`
moment, break-card, sponsor, and `toss` for tennis only — review I3, the amended contract; `breakOrder` as G4a;
`outcomeMoments` `["matchWon"]` (C14); the required fields per Batch B). The box names each side by
`OverlaySide.short` (R37 as amended by R49/R51; G2b); every other surface by `initialSurname(side.name, side.masked)`
per partner, or a team's full name. The toss card is staged by G1's generic producer (P21: new on air for tennis, not
"kept").

New keys: `overlay.box.set` "SET {n}", `overlay.box.game` "GAME {n}" (unit from `GAME_UNIT_SPORTS`), `overlay.box.
tiebreak` "TIE BREAK", `overlay.box.ad` "AD", `overlay.box.live` "{unit} {n}, LIVE {score}" (g2 mock "GAME 2, LIVE
11 – 8", I7).

**Pinned placements (1920):** tennis and table tennis bottom-left (mock `.stack.b` bottom 24 → 36), badminton and
volleyball top-left (`.stack.t` top 24 → 36), flush left; row height 78 (52 × 1.5), lime top rule 6; live cell lime,
finished columns dim, sets-won cell dark (volleyball); volleyball kit-colour bar 12 × 45 from `OverlaySide.colour`; the
toss card raised from the box (G0/G6's Toss B look; cricket's Toss B until G6 refines it).

- [ ] **Step 1: Failing tests:**
  - `box.test.tsx` (engine-shaped summaries from folded ledgers, counted per sport): **empty case first** — before
    the first point: no finished columns, `0` in the live cell, no server marker until the fold names one; one row per
    side, finished sets in columns equal to `summary.detail.sets` order; the live cell = games (tennis) or points
    (others) as the summary states; tennis points cell = `scoreLevels` per side ("30", "15"; deuce "40"; advantage
    "AD"; a no-ad cfg never shows AD — expected from the engine's `detail.game` at those states); tiebreak tab iff
    `gameKind` is a tiebreak (set and match tie-break states); the server marker on `serveOf(data).side`, none when
    null; doubles marks the serving SIDE only, never a partner (R36; badminton doubles names no person either, F14);
    volleyball colour bar from `colour`, absent → CSS fallback; header "SET 3 · <frame.matchElapsed>" (R25), unit
    "GAME" for badminton/table tennis; header without the timer when `matchElapsed` is null; on decided: tick on the
    winner and final columns. **Box labels (R37/R49/R51, Review Focus 4):** each side's text equals
    `OverlaySide.short` as the page door built it (G2b's function, proven there). The rulings' own examples render
    whole and unclipped in the box, with lengths built from the imported `BOX_NAME_MAX_CHARS`: a masked youth "ARUN
    K."; "Alexandra K." → `ALE`; a pair → `O/P`; two players sharing a surname (codes); a label of exactly
    `BOX_NAME_MAX_CHARS` code points; a volleyball team. **R38 design guard (review-2 I-5):** a frame built from an
    UNSTRIPPED tennis summary (ids in `persons`, `sanctions`, `interruptions`) and from an unstripped volleyball
    summary (`sanctions`) renders none of the ids (each id string absent from the markup, counted), so the design
    holds even if the strip regresses.
  - `moments.test.tsx`: ACE (the server's side named per R37: initial + surname, a pair per partner; doubles names the
    side, R36), SET/GAME n slab (existing `setWon`), BREAK/SET/GAME/MATCH POINT (existing `pointState`), MATCH WON on
    `graphic "matchWon"`: tick on the winner + final columns, the moment drawn above the Result card and their boxes
    disjoint (the scene z-order, `overlay-scene.tsx:8-11`); one string per mock caption, counted.
  - `toss.test.tsx` (review I3): a frame whose `onAir` is the toss moment G1's `tossMoment` builds from a tennis
    wire `tennisToss` (`lib/overlay-toss.ts:46-53`) → the set design draws the toss card naming the side that serves
    first from `frame.model.sides[moment.tossSide]` with `initialSurname(side.name, side.masked)` (R37; review-3 M4):
    a masked youth "Arun K." stays whole, an unmasked "Nadira Okonkwo" reads "N. Okonkwo", and nothing is parsed out
    of the headline string; no `tennisToss` → no card; badminton/table tennis/volleyball → no toss arm, no card. (Staging,
    retraction and re-air are G1's and G3u's rows.)
  - **R62 language sweep (group 2 box and moments):** extend the ONE sweep (Global Constraints) to `setDesign` for tennis, badminton, table tennis and
    volleyball × every state the box and its moments draw (the column and point labels, deuce/AD, the tiebreak tab,
    the header timer, ACE, SET/GAME/MATCH/BREAK POINT, GAME POINT on `GAME_UNIT_SPORTS`, the toss card) × es / fr / nl. Fail on an
    English value where the locale's differs; count per locale > 0; the excepted equal-to-English keys listed.
- [ ] **Step 2: FAIL → implement → PASS** with counts. **Step 3: Mutate**: the box reads the side name instead of
  `short` (the label rows die); the tiebreak tab on every game; `serveOf` side inverted (the server row dies); `toss`
  dropped from tennis's `draws` (the toss row AND the amended contract row die); the box reading `summary.detail`'s
  sanction persons (the unstripped-summary row dies); a literal "ACE" in the moment (the R62 sweep dies); killers.
- [ ] **Step 4:** commit. No visual here (M16) — G5b Step 6 captures these states.

**Acceptance:** the T5b consumer drawn (closing its ledger line); every scoreLevels branch drawn; box labels equal the
page door's for masked, pair and team entrants, and render whole at `BOX_NAME_MAX_CHARS`; no id from an unstripped
summary in the markup; tennis's toss card drawn on the new design; the R50 import scan green; the R62 sweep extended, its count > 0 per
locale and its mutant killed.

### Task G5b: Group 2 break cards, sponsor slots, match tag — and the switch

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`

**Files:** Create `designs/set/{break-card.tsx, match-tag.tsx, sponsor-slots.ts}`, tests
`designs/set/__tests__/cards.test.tsx`; Modify `set-design.tsx`, CSS, 4 × `public.json`; LAST step
`designs/index.ts` + `design-lookup.test.ts`.

**E2E owed by the switch** — swept by behaviour (P16, review I8), at `9e88bcd173` (counts re-measured equal at
`e20916c777` by review-2 §1); re-run the sweep at dispatch for
`tennis`, `badminton`, `tabletennis`, `volleyball`:
- `stream-overlay.spec.ts`: UNDO_CASES (badminton, `:753-867`, undo at `:846`), the badminton seed `:756`, the
  volleyball undo rig `:2260`;
- `overlay-compositor.spec.ts` (badminton);
- `overlay-readability.capture.ts` (badminton, `:127`, `:149`; reads `.ovl-bar` `:106` and `.ovl-bug` `:145`);
- `sponsors-edge-cases.spec.ts:265`, `:410-411` (volleyball);
- `walkthrough/sponsor-stream-matrix.spec.ts` (volleyball `:202`; `ovl-side-home` `:553`; `ovl-sponsor-card` `:556`
  within `OBS_CARD_MS`, `:141` — after G5b the set-end card holds `BREAK_CARD_HOLD_MS` BEFORE the sponsor, so the
  budget becomes `OBS_CARD_MS + BREAK_CARD_HOLD_MS + OVERLAY_MOMENT_FOLD_MS`, derived, class 20);
- `walkthrough/sponsors-journey.spec.ts:177` (volleyball);
- `overlay-gallery.spec.ts` group 2 cells.
The `ovl-side-*` and `ovl-sponsor-card` anchors hold (C11); a legacy-bug read moves to a sport still on the bug.

**New keys:** `overlay.break.endOfSetN` "END OF SET {n}", `.endOfGameN` "END OF GAME {n}", `overlay.break.changeoverN`
"CHANGE OF ENDS, SET {n}", `overlay.break.intervalN` "INTERVAL, GAME {n}", `overlay.break.timeoutN` "TIMEOUT, {unit}
{n}", `overlay.break.timeoutBy` "TIMEOUT · {side}", `overlay.box.toPlay` "TO PLAY", `overlay.box.serving` "SERVING
{name}" (the server's side per R37; doubles the side, R36) — each from the g2 mock frames A2–A8 (review I7);
`overlay.sponsor.atBreak` reused as "{tier} · {break}" and `overlay.breakCaption.<kind>` for each MAJOR kind in
`SET_BREAK_CARDS` ("SET BREAK", "GAME BREAK"; C12, review-2 m4).

**Pinned placements (1920):** break card left 48, width 1050 (mock `.bcard` 32/700), above a bottom box or below a
top box (measure per sport); lower third 648 × 101; chip 516 × 77; title banner content-sized to its max (R23).

- [ ] **Step 1: Failing tests**
  - `cards.test.tsx`: changeover card ("CHANGE OF ENDS, SET 2", games in the set, SERVING the next server); set/game
    end card (sets or games won, the closed set's score row "SET 1 4 – 6", "TO PLAY SET 2"); badminton interval
    ("INTERVAL, GAME 2", points at the interval); timeout ("TIMEOUT, GAME 3", points, the side that called it when the
    event names one); sides named per R37; 2-line title with the long names; `break card and sponsor never both in
    the DOM` (every kind × phase, counted); match tag iff visible; R23 banners; the title banner at a major break
    carries its caption (C12); one string per mock caption, counted.
  - The R38 design guard (review-2 I-5): a card frame from an unstripped tennis or set-based summary renders no id.
  - **R62 language sweep (group 2 cards):** extend the ONE sweep (Global Constraints) to the four group 2 sports × every break card (changeover, set or game
    end, interval, timeout: titles and lines), the match tag and MATCH WON × es / fr / nl. Fail on an
    English value where the locale's differs; count per locale > 0; the excepted equal-to-English keys listed.
- [ ] **Step 2: FAIL → implement → PASS** with counts. **Step 3: Mutate** the per-kind title map collapsed to one key
  (the changeover vs set-end rows die); a literal "TO PLAY SET" in the card (the R62 sweep dies); killers.
- [ ] **Step 4: The switch (last):** tennis, badminton, tabletennis, volleyball → `setDesign(sport)`; lookup rows;
  contract (amended in G1; tennis declares `toss`) and backdrop sweeps (root testid `ovl-design-set`); a regression row
  — a tennis toss recorded before the first point airs the toss card on the live page after the switch (review I3);
  every owed e2e above updated without weakening.
- [ ] **Step 5: E2E singly**, every spec in the owed list (`overlay-gallery.spec.ts` at 1280) — passed/total each.
- [ ] **Step 6: Visual** on the real page (`host=phone` first, then the browser host, R53), covering G5a's states too:
  per sport steady, doubles, the tennis toss card,
  ACE, set won, match point → MATCH WON, tiebreak, deuce/AD, box labels for a masked youth singles ("ARUN K."), a
  long masked name (`ALE`), a pair (`O/P`) and an 8-code-point name; set end
  → card then title banner with its caption; changeover → card then one rotation look; badminton interval; table
  tennis timeout → partner chip; volleyball timeout → silver; long names; `:8765`. Commit.

**Acceptance:** four sports live on the box; every declared break kind carded and counted; tennis's toss card on air
after the switch; R11 on the real page; the R50 import scan green; the R62 sweep extended, its count > 0 per locale
and its mutant killed. (R40 at the design's DOM is G5c's.)

### Task G5c: Undo of break cards, MATCH WON and the match tag, and the design DOM (R40, real path)

**Agent:** `implementer` / review `reviewer`. This task runs after both switches (G4b, G5b): a break card stages only
on a design that draws `break-card`, and MATCH WON only on one that lists `"matchWon"` (review-2 I-3, I-4).

**Files:** Create `components/overlay/__tests__/group12-undo-cards.test.tsx` (DB-gated; G3u's `undo-path.ts` and
G2's `_ledgers.ts`; every row on `host=phone` FIRST (R53) and then on the browser host, counted rows × 2). No production file changes:
a red goes back to its owning task (G1, G3, G4b or G5b) with this failing test.

**Keys under guard v3 (the matrix's table):**
- a break card is LEDGER-keyed on its opener's real seq, like the cricket innings card;
- MATCH WON is LEDGER-keyed on `decidedSeq`.
Neither is synthetic, so neither registers in `POSITION_OF`. Each stays in `seen` for the page's life (rule 1), and
each is pulled only on a read whose `"window"` source is known (rule 3: both read the derived replay).

- [ ] **Step 1: Write the rows.** Counts are per sport × break KIND: one count per kind in `CLOCK_GOAL_BREAK_CARDS`
  and `SET_BREAK_CARDS` (read from those exports, never a typed list), and a listed kind with zero rows FAILS:
  - **break card**, per kind each sport's ledger can reach:
    - the four timings, positive/negative pairs — undone while QUEUED (behind a goal slab) → dropped, and its sponsor
      never airs; ON AIR → `out`, then nothing of that break airs; AFTER it rode out → `holds(id)` stays 1;
      RE-RECORDED (a new whistle, a new seq) → the new card holds once, THEN its sponsor;
    - out of order: the activity Void of the HT whistle after a later sub → retracted, then the re-recorded whistle's
      card holds once;
    - undo and redo in one read: the old card pulled, the new one held once;
  - **window re-entry for the break card (review-2 I-1):**
    - football HALF-TIME: the whistle, then `OVERLAY_RECENT_WINDOW` module events made of H2 `.clock` Start/Pause
      taps, a Correct and `.sub`s. Assert the whistle LEFT `recent`; undo the newest; assert it is BACK; the
      HALF-TIME card holds 0 more times (rule 1). Pair: the next break (`period_end`, or FT with extra time) holds
      once;
    - volleyball `set_end` pushed out by rallies, the same shape; the tennis `changeover` likewise;
  - **break card fallbacks (rules 3, 7):**
    - a window fallback while the HALF-TIME card is on air → it keeps its hold and STAYS VISIBLE with its
      "HALF-TIME" title (read off the moment's payload, never the fallen-back read), and the HT sponsor (source
      `"plan"`, known) is not pulled; recovery → neither holds again. Pair: the whistle undone on a known read →
      pulled;
    - **mount on a fallback:** the page mounts in H2 with the server render's fold stubbed to throw (`initial`
      carries `fellBack: ["fold"]`, asserted). The first client read recovers → the HALF-TIME card does not hold,
      because the baseline is the row's `lastSeq` (T3's `nextBaselines`). Pair: a known mount on the same ledger → the
      same holds;
    - the same mount shape after the decision → MATCH WON does not hold;
  - **the match tag (review-2 m1):** visible while a break card is on air (G1); the opener undone while the card is
    on air → the tag leaves with the card; the re-recorded opener → the tag returns with the new card, once;
  - **MATCH WON** on `clockGoalDesign` and `setDesign`:
    - the four timings: decided after mount → holds once; the deciding event undone while queued or on air → dropped
      or pulled; after it rode out → never re-airs; decided again (a new seq) → holds once;
    - **mounted at the decided tip:** a page whose first reading already names the winner airs no MATCH WON, then or on the
      next read (pair: the same ledger mounted one event earlier airs it once; kills the baseline's `<=` → `<`);
    - window re-entry cannot move MATCH WON's list membership (it comes from `live.decidedSeq`). The row records what
      each module admits after the decision: where module events can be appended, 8 of them and an undo of the newest
      change nothing; where the module refuses play events once decided, the row is recorded as unreachable by name;
    - **a stopped replay while it is on air** (review-3 M2: cricket T3's L3 shape, cricket plan `:2189-2192`, so the
      PRODUCTION catch runs, `recent.ts:538-545`; round 5 mocked `replayDerived` itself, which skips that catch): a
      one-shot throw in a REPLAY-ONLY call at a seq k of the replay — `probePointState`'s or `summaryOf`'s import,
      whichever module `replayDerived` imports it from, read at dispatch (`recent.ts:467,515-520`), never the
      module's `apply`, which `foldFrom` runs first — on a badminton fixture, so `fellBack` names `"window"` and
      `"plan"` and G2's m3 rule nulls
      `decidedSeq` (all asserted) → it keeps its hold and its "MATCH WON" text stays in the DOM until the hold ends;
      recovery → it does not hold again. Pair: the deciding event undone
      on a known read → pulled. (A `buildOverlayRecent` throw would not do here: `decidedSeq` is computed in the
      replay, not the window build, so MATCH WON would stay listed and the row would pass vacuously.)
    - **never on the wrong design (review-2 I-4), counted per design:** a decided-after-mount cricket fixture
      (cricket design) and a decided carrom or generic fixture (legacy bug, `outcomeMoments: []`) stage no MATCH WON
      and render no "MATCH WON" text;
  - **Correct (R55-gated, the Correct gate; R56):** the HT whistle corrected while its card is on air → the card
    holds once and its title is unchanged; corrected after it finished → never re-aired; the deciding event corrected
    (possible only with the PR) while MATCH WON is on air → one hold; after it finished → never re-aired; the match tag
    stays with its card throughout. Through the test-side Correct pair (`void` + `replaces`, as `group12-undo-correct.test.tsx` writes it), on both page paths;
  - **kind-changing corrections (R58), each at all three timings:** the deciding point corrected to the other side.
    **MATCH WON is the one exception to R58 (OWNER RULING 2026-12-02, "apply rec", recorded 2026-12-03):** where the
    Correct flips the WINNER of a plain win (badminton at 29-29, the 30-point cap: either side's next point wins the
    match). DEFAULT rules only: tennis, volleyball and table tennis are win-by-two with no cap (proven from the engine's own
    `cfg.cap` / `cfg.winBy`), but the flip IS reachable there under a match rule - win-by-one (`cfg: { winBy: 1 }`, volleyball and
    table tennis) or volleyball's hard `cap` - and G5c drives those too; tennis is not driven. A sudden-death goal (hockey, ice hockey)
    flips by the goal's side; a whistle or a shoot-out kick has no replacement that flips (proven per case), the corrected result airs a SECOND MATCH WON for the new winner, id `<decided seq>:matchWon:<winner>`
    (`overlay-match-won.ts`), and the old card is pulled if it is still on air: on air → the old one out within a fold,
    then the new one holds once; finished → the new one airs once and the old one does not re-air; queued → the old one
    never airs and the new one airs once. A same-winner Correct keeps the id and the face (one hold on air; never
    re-aired once finished; once when queued). A departed side airs neither card. Where the match is no longer decided,
    MATCH WON leaves on air, nothing airs once finished, and a queued one is dropped. This REPLACES the earlier row
    ("face swaps to the new winner within its hold; finished → nothing airs; queued → it airs once"), which the
    ruling reverses for MATCH WON only. Known limits stay pinned: a page mounted between FT and a settle airs nothing
    (`overlay-match-won.test.ts`). And a break opener
    corrected so the break's KIND changes at the same size (where the module allows it; otherwise recorded
    unreachable by name): the card's title swaps within its hold; finished → nothing airs; and `sponsor_assignments`
    still holds ONE row for the break. A minor corrected into a MAJOR (a point now ending the set, so a changeover
    becomes a set end) is a break that did not exist (R60a, the orchestrator's reading, spec `2650926006`): the major
    airs once with its own assignment, as the R60 row below;
  - **a correction that OPENS a break that did not exist (R60):** G3u's tennis and volleyball ledgers → the break
    card airs ONCE (`holds(<root seq>:breakCard)` = 1, where no such id existed before the Correct), with its
    sponsor, and the SET/GAME slab the same Correct raises airs once (C19); the next read airs nothing more. The
    second Correct that hands the point back → the card leaves if on air, nothing airs if it finished, never
    re-aired. Through the test-side Correct pair (`void` + `replaces`, as `group12-undo-correct.test.tsx` writes it), on both page paths;
  - **the design DOM (moved from G4b/G5b, review-2 I-2):**
    - after each undo row of the matrix — goal, second yellow (YELLOW −1 AND RED −1, from the `playerStats`
      predicates), kick, attempt, suspension (start voided; ended early; the end voided), whistle, a point, a game- or
      set-winning point, a tiebreak's first point, a deuce/AD point, the set-end break, the match point — the
      rendered design markup on the page EQUALS the markup of the twin fixture that never had the event;
    - both twins are known reads; the un-undone neighbour's text is present in both.
- [ ] **Step 2: Run.** Rows that pass are characterisation pins; a failing row names its owning task.
- [ ] **Step 3: Mutate** one at a time, each with its killer (guard v3 names, cricket plan `:2372-2430`):
  - **forget-ledger:** the break-card re-entry rows die (HALF-TIME, set end, changeover);
  - **the pull gate removed:** the window-fallback rows for the break card and MATCH WON die;
  - **`nextBaselines` with `moment` from `maxSeq(d.recent)`** (round 10's): the mount-on-fallback rows die;
  - `breakCardMoment` keyed on `lastSeq` instead of the opener's seq: the re-sent and re-record rows die;
  - G3's `outcomeMoments` gate dropped: the cricket/legacy MATCH WON row dies;
  - the R56 mapping bypassed: the corrected-after-finished card and MATCH WON rows re-air and die;
  - moments keyed by kind + root seq (R58): the kind-changing finished rows' zero-airings count goes red;
  - every corrected root treated as already aired (R60): the opened-break card row's one hold counts 0;
  - `matchTagVisible` ignoring `break-card`: the tag row dies.
  The `isProvenUndone` mutants are not run here: G5c has no position id (the toss rows that kill them are G3u's).
- [ ] **Step 4:** report rows per sport × kind × timing × path, with counts; commit.

**Acceptance:**
- every G5c row of the matrix is green through the real path on both page paths (`host=phone` first), each with its
  pair and its count per
  kind;
- the HALF-TIME re-entry row shows the whistle leaving and re-entering `recent` and the card never re-airing;
- every fallback row names its source in `fellBack`, and the mount rows show no card for a break before the mount;
- MATCH WON never stages on cricket or the legacy bug;
- each mutant is killed.

### Task G6: Match screens for groups 1 and 2 (G0 signed off, R59)

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`. **Gate:** met — G0 signed off (R59, 2026-11-30);
build what was signed (`g12m30a1`) plus R59 (a)–(d) and (f)–(h), nothing else.

**Files:** Create `designs/clock-goal/scenes.tsx`, `designs/set/scenes.tsx`, tests
`designs/{clock-goal,set}/__tests__/scenes.test.tsx`; Modify both design modules, CSS, 4 × `public.json` (scene
strings of the signed page; reuse `overlay.scene.*` keys cricket created — `matchNotFinished`, `startingShortly`,
`scheduled`, the two Reconnecting lines (R63's wording, cricket T2 Step 8b's keys; G6 adds none) — and `matchCentre.result.*` where they fit; new `overlay.result.inSets`
"FINAL SCORE IN SETS", `.inGames` "FINAL SCORE IN GAMES" by `GAME_UNIT_SPORTS`, review I7; new
`overlay.result.ownGoal` "OG", C18; NOT STARTED reuses `overlay.header.notStarted`, `public.json:758` at
`0db0ff570c`). The pre-start state modifies G4a's bug and G5a's box. G5a's toss card is
refined to the signed Toss look here only if the sign-off changed it.

- [ ] **Step 1: Failing tests:** per sport × {starting, toss (tennis), result, final (decided / undecided /
  abandoned), reconnecting} × {phone, browser, compositor (dormant path)} (frames from `buildFrame` rendered through
  the core with each host, `host=phone` first, counted). On EVERY row the scene's card is drawn and nothing covers the
  frame beyond the card's own box (`data-cover="card"`), so the camera shows around it (R20). The compositor rows assert nothing compositor-only: its cover
  over a lost camera is the core's solid plate, read from the frame, never drawn by these designs. The Reconnecting line key from
  `frame.reconnectingFeed` (R28 as amended by R63): "Live score reconnecting…" on the phone and browser hosts, "Live
  stream reconnecting…" on the compositor, read from cricket T2's keys, never typed; countdown never negative, "STARTING SOON" without `scheduledAtMs`; result sentence
  by `outcome.method` (regulation, extra time, shoot-out; ice hockey's official score credits the shoot-out winner,
  read from the engine headline, never re-added); names per R37 on every tile and result line; the bug/box stays
  visible above every scene card (z-order); R40: the deciding event voided → the Result scene leaves and the programme
  returns to live on the PHONE and BROWSER hosts (cricket plan `:837`), rows per group. The compositor's Final after
  an undo is the seazn-hosted session's call (cricket plan `:862-864`), so it gets no row here (review-2 m9).
  R59's rows, each counted:
  - **the Result FIT (c), no new field:** one pure step function `resultLines(parts, fits)` in `designs/shared/`,
    the measuring predicate injected so it runs in node. Rung 1: the sentence with its method on one line ("HARBOUR
    HAWKS WIN 2 – 1 AFTER EXTRA TIME") if it fits at the FIT floor (75 %). Rung 2: the method on a second line,
    the names whole. Rung 3: the sides' box labels (`OverlaySide.short`, R51 — the code for any name over 8 code
    points) in the sentence, the method still on line 2. Ellipsis only past rung 3. Rows: a short sentence → rung 1;
    a long method only → rung 2; "ROYAL WINCHESTER UNIVERSITY ATHLETIC CLUB II WIN 2 – 0" and "NORTHERN COUNTIES
    VOLLEYBALL ACADEMY WIN 3 – 1" → rung 3; a regulation result (no method) never takes a second line; each rung
    reached, > 0. vitest has no DOM, so the real measurement is Step 4's, in the browser, with the stress names;
  - **before the start (b):** while `scoringStarted` is false (G1's `wireScoringStarted`), the group 1 bug and the
    group 2 box show 0–0 and, in the clock cell (group 1) or the header timer cell (group 2, R25), the scheduled
    time over NOT STARTED; without `scheduledAtMs`, NOT STARTED over an empty time. Rows per sport (7), on Starting
    soon and on the tennis Toss, with and without `scheduledAtMs`, the time through the cricket `scheduled` key's
    formatter (never a second one). The pair: after the first scoring event (`scoringStarted` true) the cell is the
    live clock or timer, and no NOT STARTED text is in the DOM;
  - **best-of-5 tennis (d):** a ledger on the module's `grand-slam` variant (`tennis.ts:35`, `bestOf: 5`, engine
    `v10.0.4`) decided 3–2 → five set columns in the box and in the Result table; decided 3–0 → three. The count is
    `detail.sets` of the engine's `summary()`, never typed. The same scene and card as best-of-3 (one
    `data-scene`, no extra frame);
  - **the scorer row (a):** group 1's Result draws `scorers` per side as signed — the side's label, then each
    scorer per R37 (initial + surname; a masked name whole), the time per R33/R39 (`38'`, `28'`, `P1 12:40`), one
    person's goals grouped ("J. MARTIN 8' · 28'"), an own goal marked "OG" (C18). No entry, no name; an empty
    `scorers` draws no scorer row at all. Fed from G2's beyond-the-window ledger, the first goal is drawn;
  - **(f) and (g):** every end card (Result, Stream ended) is centred, as drawn; no title banner (C12) stages after
    the Result scene is entered, counted; no venue line and no next-fixture line is drawn (neither is on the wire);
  - **R62 language sweep (scenes):** extend the ONE sweep (Global Constraints) to every scene × the seven sports (Starting soon, the tennis Toss, Result in
    each method, Stream ended decided / undecided / abandoned, Reconnecting on each host: NOT STARTED, STARTING SOON /
    SHORTLY, the result sentences, FINAL SCORE IN SETS / GAMES, OG, MATCH NOT FINISHED, R63's two lines) × es / fr / nl. Fail on an
    English value where the locale's differs; count per locale > 0; the excepted equal-to-English keys listed.
- [ ] **Step 2: FAIL → implement → PASS** with counts. **Step 3: Mutate** the scene card's cover set to the whole frame
  (`inset: 0`; the `data-cover="card"` rows die on the phone and browser hosts, R20); the FIT's rung 2 skipped (straight to
  codes: the long-method row dies); the pre-start branch ignoring `scoringStarted` (the NOT STARTED rows die) and kept
  after the start (the pair dies); the set-column count typed as 3 (the 3–2 row dies); the scorer row drawn from
  `recent` instead of `scorers` (the beyond-the-window row dies); a literal "NOT STARTED" in the bug's pre-start cell
  (the R62 sweep dies); killers.
- [ ] **Step 4: Visual** on the real page per sport × screen at 1920/1280/640, `host=phone` first (R53), beside the
  signed mock (`g12m30a1`, on `:8765`), the R59 stress frames included (the long sentences, five set columns);
  the camera visible around every scene card (cricket T6b Step 6's flat-colour sampling). No
  compositor-only capture (R53). Commit.

**Acceptance:** every signed screen built; the camera visible around every scene card on every host (R20); R20/R28/R37 per host; R59 (a)–(d), (f)
and (g) built, each with its rows; R63's lines by host from cricket T2's keys; the R62 sweep extended, its count > 0
per locale and its mutant killed; visual parity with the signed page.

### Task G7: Gallery cells for groups 1 and 2

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`. `/admin`: 1280 only. Sonnet suffices for
`gallery-snapshots.ts` (review-3 M8): it gains sample values only, on no read path a viewer reaches, and the cell
count is its oracle.

**Files:** `components/overlay/gallery-matrix.ts`, `server/overlay/gallery-snapshots.ts` (G2 fields for each state),
`components/overlay/__tests__/gallery-matrix.test.ts`, `e2e/overlay-gallery.spec.ts`.

- [ ] **Step 1: Failing test** `every group 1/2 sport × its design × every scene × every state has a cell, counted`
  — states: steady; goal; card; penalty; set piece; each break kind of the sport's `breakCards` (from the design, so a
  new kind adds a cell); interval clock (halves and, for football, quarters); shoot-out running, sudden death,
  decided; suspension timer; power play; set won; tiebreak; deuce/AD; doubles; tennis toss; MATCH WON; long names; a
  masked youth name; the box/bug labels (an 8-code-point name, "ARUN K.", `ALE`, `O/P`; R51); each sponsor look with
  its break caption; each match screen (one see-through backdrop: cricket round 13 dropped `frame.sceneBackdrop`,
  R53). Count === the computed product, > 0.
- [ ] **Step 2: FAIL → implement → PASS.** **Step 3: Mutate** (drop the break-kind axis — the count dies).
- [ ] **Step 4:** `e2e/overlay-gallery.spec.ts` singly at 1280 (safe areas from each design's `sceneCardSafeArea`
  and `sponsorSlots`; one `ovl-watermark` per cell, counted). Commit.

**Acceptance:** cell count equals the product; gallery e2e green at 1280.

### Batch B review

**Agent:** `reviewer` over G4a–G7. Per-screen verdicts against the mocks (class 11); the four questions; R22/R37/R23
on the long-name and masked-name frames; box labels equal the page door's (R49/R51) and render whole at
`BOX_NAME_MAX_CHARS`; R38's design-side guard (an unstripped hockey, tennis or set-based summary renders no id); R50's
import scan over every design file; the card-face rule (no kept card drawn from a fold- or window-sourced field;
sponsors from `faces.plan`); R53's host order in every owed spec and visual step; G5c's rows (break cards per kind,
MATCH WON gated, the match tag, the DOM); the
tennis toss card on air; the C12 captions; every owed e2e updated without weakened assertions; findings to disk.

---

## Batch C — proof and docs

### Task G8: Seam proof per host, e2e, smoke, visual

**Agent:** `implementer-sonnet` / review `reviewer`. The review stays Opus (review-3 M8): G8 is the class-1 seam
proof. Sonnet suffices for the builder because it writes no production code and every oracle is the engine fold or
a DB row; judging whether each seam is proven is the Opus reviewer's.

**Files:** Create `e2e/walkthrough/group12-overlay-seam.spec.ts`; Modify `scripts/smoke/suites/streamOverlay.ts`;
`e2e/walkthrough/cricket-overlay-seam.spec.ts` (its aired-then-undone case run over one ice hockey fixture as well,
M5); the specs left owed in the E2E ledger.

**Do NOT touch:** production code. A defect found here goes back with a failing test.

- [ ] **Step 1: Seam walkthrough** (real producer → real hook, class 1; bridge build, realtime required per call;
  budgets derived from the constants, class 20), sponsors ticked at every tier, rotation `busy`, page open BEFORE
  scoring. **R53 host order:** every proof runs `host=phone` FIRST (the primary host: the phone draws every stream
  since Stage A); the browser host follows as the second run of the same proof; the compositor appears only in (c), as
  the second host of the airing contract. Round 4's single-host labels are replaced below.
  - (a) **Football, `host=phone`, then the browser host:** score through the real API — a goal (GOAL slab with its minute, then the minor
    break's rotation look), the HT whistle (clock cell `HT`; break card holds `BREAK_CARD_HOLD_MS`; THEN the title
    banner); a clock Correct during the interval leaves `HT`; an in-page recorder (rAF + MutationObserver) counts
    frames with a break card and a sponsor both in the DOM — 0 of > 0 observed; one `sponsor_assignments` row for
    `<seq>:sponsor.half_time`; the bug's score equals the engine fold of the `score_events` rows on the spec's node
    side (never typed). Then a shoot-out to sudden death: the tracker's dots equal the folded kicks.
  - (b) **Badminton, `host=phone`, then the browser host:** rallies to 11 (interval card, then one rotation look), a game end (card, then
    title); the server marker moves with the folded `serve` (the T5b seam); ONE `sponsor_assignments` row per break
    (the phone door writes them since Stage A `567b69b752`, spec F18) and ZERO `sponsor_airings` rows (airings are the
    compositor's, `server/sponsors/airings.ts:2-5`; review-2 I-6).
  - (c) **Ice hockey, `host=phone` first:** a minor penalty — the power-play timer counts down against the clock; a
    period end — card then the title; one `sponsor_assignments` row per break and ZERO `sponsor_airings` (the phone
    records none, R53). An undo of a period end while its sponsor is on air → pulled, its assignment DELETED (P23).
    **Then compositor (dormant path), as the second host (review-3 M5; R53: no new compositor-only work).** No new
    compositor walkthrough. The cricket seam spec's existing aired-then-undone case
    (`e2e/walkthrough/cricket-overlay-seam.spec.ts`, cricket plan `:3784-3796`) runs once more over ONE ice hockey
    fixture, through its own helper and assertions, with a period end in place of the over end. That is R40's
    aired-and-kept row (P23): the start line POSTed while the sponsor holds, then the period end undone → ONE
    `sponsor_airings` row with `cut_short = true` and its assignment KEPT (`assign.ts:180-188`); the same lines
    re-POSTed → still one row. Its pair is the case's own (undone while the card holds → assignment deleted, no
    airing row). The void race stays cricket T4's row (cricket plan `:847-856`).
  - (d) **Tennis, `host=phone`, then the browser host:** the toss card before the first point; a changeover card and a set-end card; the
    points cell through deuce and advantage.
  - (e) **R40, group 1 — undo a goal ON AIR (football, `host=phone`, then the browser host):** two goals; while the second goal's slab is on
    air, undo it the way the pad does (`core.void` with its event id, as `stream-overlay.spec.ts:846`): the slab
    leaves within `OVERLAY_MOMENT_FOLD_MS` + a step budget, the bug's score equals the engine fold of the remaining
    rows, the first goal's score stays (the negative pair), and `after_goal`'s minor sponsor look for the undone goal
    never holds (the in-page recorder's hold count for its id is 0) and its assignment row is DELETED (neither the
    phone nor the browser host writes airings, so `deleteUndoneUnaired` always deletes, P23; asserting "0 airings" here would be true whatever
    happened, review-2 I-6); then re-record the goal → its slab holds exactly once and its new break writes one new
    assignment (both counted).
  - (f) **R40, group 2 — undo a set-ending point ON AIR (volleyball, `host=phone`, then the browser host):** play to
    set point and win the
    set; while the SET slab (or the set-end break card) is on air, undo the winning point: the slab/card leaves, the
    finished column is removed, the live cell returns to the pre-point score (equal to the engine fold), the set-end
    sponsor never holds (recorder) and its assignment row is deleted; then win the point again → the slab, the card
    and then the sponsor hold once each (recorder), with one new assignment row. Airings are not asserted on the phone
    or browser host: none are ever written there (P23); the airing row is (c)'s compositor half.
  - (g) **Correct, R55-gated (the Correct gate; R56), football then tennis, `host=phone` then the browser host:**
    while a GOAL slab is on air, correct its scorer the way the pad does (one request). The in-page recorder sees the
    slab hold ONCE (no `out` then `in`), its scorer line change to the corrected name, and the bug's score never count
    two goals for the one in any recorded frame. Correct a finished goal → it never re-airs. Tennis: correct a point to
    the other side → the points cell never counts both points in any frame. **R58:** correct the on-air goal to an
    own goal → the recorder sees ONE hold whose headline swaps from GOAL to OWN GOAL; correct a finished goal to an own
    goal → zero frames with any slab after the Correct (counted over > 0 frames), and the bug's score equals the engine
    fold of the corrected rows; tennis ACE → fault while on air → the ACE face leaves and nothing else airs. The same
    walkthrough is run once by hand with moments keyed by kind + root seq: the zero-frames count goes red. Drives
    the merged path (the Correct gate, met: #1333).
- [ ] **Step 2: Health titles** reach `seazn-overlay:ready` on each host in the same spec, `host=phone` first.
- [ ] **Step 3: Smoke** `streamOverlay.ts`: football → `ovl-design-clock-goal`, badminton → `ovl-design-set`,
  cricket unchanged, a group 3 sport still on the legacy bug (temporary, R65).
- [ ] **Step 4: Visual** at 1920/1280/640 against the mocks and the signed match screens; files exist, differ,
  last capture after its state is on air (class 10); `:8765`.
- [ ] **Step 5:** each touched spec singly, passed/total per spec. Commit.
- [ ] **Step 6: Staging check** after the PR's stg deploy: one football and one badminton fixture on a PHONE stream
  first (R53), then the browser host; one score each → the page moves within `KEEPALIVE_MS`, `data-transport=
  "realtime"`; one take-back each → the overlay reverses. Paste what was seen. The compositor half of this check is
  DROPPED (R53: the compositor is never started on stg or prod, so it would need a start no product path makes).

**Acceptance:** six seam proofs green with realtime required, and (g) once R55 has merged, each on `host=phone` first (R53); (c)'s aired-and-kept
row on the compositor (dormant path), as the cricket case's ice hockey run, and (e)/(f) with their negative pairs; assignments and airings asserted per
host as the contract runs (phone/browser: assignments, no airings; compositor: airings); co-present frames 0 of > 0;
the stg check seen on a phone stream.

### Task G9: Help and blog follow the product

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`

**Files:** per `.claude/skills/docs-follow-product/SKILL.md` — sweep `apps/web/content/help` and
`apps/web/content/blog` (grep -a -ri `overlay\|score bug\|scorebug\|scoreboard graphic\|half-time\|sponsor.*break`);
known candidates `content/help/scheduling/match-day-stream.md`, `content/help/sharing/sponsors-hub.md`,
`content/blog/what-you-need-to-stream-a-match.md`.

- [ ] **Step 1:** run the skill's sweeps; update each page that describes what a viewer sees on a football, hockey,
  ice hockey, tennis, badminton, table tennis or volleyball stream (the bug/box, break cards, which sponsor airs at
  half-time vs a changeover, how a take-back reverses the overlay, the tennis toss card); and, for R51 (G2b), every
  page that describes the side codes or abbreviations on the match centre, the hub or the overlay (`grep -a -ri
  'abbreviat\|three-letter\|short code\|team code'` under `content/help` and `content/blog`); blog goldens per the
  skill.
- [ ] **Step 2:** the skill's checks green; or a PR-body line per page saying why it is unaffected. Commit.

### Final: whole-branch review

**Agent:** `reviewer`. Diff `main...feat/per-sport-overlay-g12`. The four TEST-STRATEGY questions per task; R11 with
`break-card` and its mutant; every G2 engine-equality row; the cache key; R38 — the table complete for the registry,
no seeded person id on the wire (both doors, through the real projector), none rendered from `summary.detail`, the
group 3 rows owed and red-pinned; R40 — guard v3's keying and source per card, every matrix row through the real path
on both page paths, `host=phone` first (G3u, G5c), the generic toss arm in `POSITION_OF` (no signature change), round
12's sticky faces, and G8 (c)/(e)/(f) with the compositor only as the second host; R53 — no compositor-only step
added, each dropped one named; the cache key `-v7` after cricket's `-v6`; R49/R51 — one function and one constant on all three surfaces, the match centre and
hub at 320/768/1280; R50 — the import scan and the ESLint block over every design file; no timer/fetch/log in a design
(grep -a `setInterval\|setTimeout\|fetch(\|console\.` under `designs/`); every owed e2e closed in the ledger; G0
verdicts honoured by G6; the PR body lists C1–C19 (C5 retired), R33–R63 as applied, P1–P32, and the "Found, not
fixed" lines (Sequencing 9); R62 — the one language sweep extended by G4a, G4b, G5a, G5b and G6, each count > 0 per locale and each
literal-word mutant killed; R63's lines from cricket T2's keys; help/blog done or justified. Findings written to disk
beside this plan.

---

## Self-review

1. **Spec coverage.** R15 → G4a/G4b; R19 → G5a/G5b; R18 → G2 (group 1) + T5b's consumer drawn in G5a; R11 → G1
   property + G4b/G5b DOM sweeps + G8 recorder; R13/R16/R17/R20/R28 → G0 + G6; R21/§6.5 tiers → G1 `break-mapping`
   (planner by size) + G8 rows; R22/R37 → G2 (`masked`), G4a (`initialSurname`), G5a (box codes), G0/G6 (tiles); R23 →
   G4b/G5b; R24 → core (designs draw no logo, P7); R25 → G5a header (group 1 shows its game clock); R33/R39 → G2
   `minuteOf`/`periodTime`, G4a slabs; R34 → G4b rows via `playerStats`, G3u second-yellow undo; R36 → G5a/G5b; R38 →
   G2's keyed table (`stripSummaryPersonIds`, registry-complete, group 3's rows owed) + the G4b/G5a/G5b design guards;
   R40 → Undo matrix + G1's generic toss position + G3u (slabs, state, toss, sponsors) + G5c (break cards, MATCH WON,
   match tag, design DOM) + G6 + G8 (c)/(e)/(f), all on the cricket T3 guard through the real path; R49/R51 → G2b (one
   function, `BOX_NAME_MAX_CHARS`, overlay + match centre + hub) + G4a/G5a/G7 labels + G9 help; R50 → Batch B's import
   scan + G4b's `laterAsOf` move; long names → G4b/G5b visual steps; strings → each task + G3; help/blog → G9; gallery → G7; e2e per host → G8; seam proof extended to new
   sports → G8 (a)–(f). Natural-break mapping per sport → §11.4 + G1 `break-mapping` + G3 keys swept against
   declarations. Not placed: group 3 (its own plan, R30); football sin bin (R35).
2. **Step scan.** Every step names files, the test names with their expected-value source, the command and the mutants.
   Open choices are listed as Calls C1–C17 (C5 retired, its number not reused) rather than left implicit; no
   step is left waiting on the owner (I6 → R39).
3. **Type consistency.** `breakCards`, `clock`, `ClockReading`, `clockReadingAt`, `clockLabelAt(..., direction)`,
   `"break-card"`, `graphic "breakCard" | "matchWon"`, `breakCard {kind,size}`, `intermission {seq,kind,closedPhase,
   nextPhase}`, `shootout {attempts,next,kicks}` (kicks' `taker`/`keeper` as `RecentPerson`), `footballCards`,
   `penaltyMinutes`, `periodPlan`, `clockAsOf`, `decidedSeq`, `decidedType`, `OverlaySide.masked`,
   `derived.{minute,periodTime,suspensionMinutes,breaksOpened}`, `foldOverlay(fixtureId, inputs, lastSeq)`,
   `SUMMARY_PERSON_PATHS`, `stripSummaryPersonIds(sportKey, summary)`, `outcomeMoments`/`OutcomeMoment`,
   `tossPositionOf`, `tossSourceOf`, `POSITION_OF.toss` (replaced), `stageRead(d, sportKey)`, `playStartedOf`,
   `BOX_NAME_MAX_CHARS`, `ShortSide.{masked,pair}`, `laterAsOf` (in
   `lib/period-clock.ts`), `BREAK_CARD_HOLD_MS`, `MATCH_WON_HOLD_MS`, `breakCardMoment`,
   `matchWonMoment({live, baselineSeq})`, `clockGoalDesign`, `setDesign`, `initialSurname(name, masked)`,
   `CLOCK_GOAL_BREAK_CARDS`, `SET_BREAK_CARDS`, `NO_CARD_BREAKS` — defined once (G1/G2/G2b/G3/G4a/G4b), used with the
   same names after. `boxNameOf` and round 2's `stripPersonIds` are gone; `undo-dom` moved into G5c.
4. **Review Focus.** Each of the six lines has its test in the owning task (G1, G2, G2b, G3, G3u, G4a, G5a, G5c).
5. **Proportion.** Signatures, rules and test names only; no design body is written here.
6. **Round 2 trace.** Review I1 → Rulings table, C5, G0, G4a, G5a, Review Focus 4; I2 → G2 strip (+ P14); I3 → G1
   contract, G5a toss, G5b regression row; I4 → G2 `intermission` rules (+ P15, C10); I5 → `periodPlan`, G2/G4a
   quarters rows; I6 → R39; I7 → keys in G3/G4a/G4b/G5a/G5b/G6, `penaltyMinutes` (+ P20); I8 → G4b/G5b owed lists
   (+ P16), C11. M1 → G4b `playerStats`; M2 → `intermission` scope; M3 → `shootout.next`; M4 → `suspensionMinutes`;
   M5 → G4b strength parse; M6 → `clockAsOf` + `laterAsOf`; M7 → §11.4's "(P1)" replaced by the engine pins; M8 →
   `stageDefaults` rows; M9 → `eventSchemas` read; M10 → G4a two commits + `masked`; M11 → Batch B required fields;
   M12 → `periodPlan`, OT2 and halves rows; M13 → G1 union + disjointness; M14 → `decidedSeq`, re-decided and forfeit
   rows; M15 → G0 "(G2)" marks; M16 → visuals after the switches. Gap hunt 7 → `footballCards` zeros; 8 → G4b timers.
7. **Round 3 trace (review-2, R49–R51, the coordinator's two additions).**
   - I-1 → Undo matrix (guard summary, keying table, window re-entry), G3u (real path on T3's guard), G5c (HALF-TIME
     re-entry); I-2 → G3u's `undo-path.ts` driver + both page paths + the known-read twin rows, `_ledgers.ts`; I-3 →
     G5c after the switches, counts per break kind; I-4 → C14 `outcomeMoments`, G3 gate + rows, G5c "never on the
     wrong design", the G2 DB row; I-5 → G2's keyed table (+ P22, P24), the G5a/G5b design guards; I-6 → P23, G3u
     sponsor rows, G8 (b)/(c)/(e)/(f); I-7 → G2b (C15, C16, C17, P25).
   - m1 → matrix set-piece, match-tag and tennis-toss rows; m2 → C10 residual + G2 row; m3 → G2 stopped-replay rule
     and row; m4 → C12 `{tier} · {break}` + `overlay.breakCaption.<kind>` in G4b/G5b; m5 → G2 `shootout` non-null at
     `shootout_break` + G4a precedence row; m6 → C5 retired, its number not reused; m7 → `decidedType` (C9, G2, G3);
     m8 → G2 `overlayPersonOf` from `isPersonNameMasked`; m9 → every cricket pin re-pinned at `3c972cf1c4`, G6's R40
     row phone/browser only; m10 → header pins (`e20916c777`, `567b69b752`, `load.ts:316-338`); m11 →
     `foldOverlay(fixtureId, inputs)`; m12 → G3u/G5c undo-and-redo-in-one-read rows; m13 → §11.4 hockey sizes; m14 →
     G4b's `laterAsOf` move (R50). Gap 6 → C10 residual noted; gap 7 → G2 `penaltyMinutes` via `standingsDelta` over
     the live state.
   - R49/R51 → G2b; R50 → Batch B scan + G4b move. Coordinator addition 1 (generic toss retract) → G1 (`tossPositionOf`,
     `playStartedOf`, the generic `tossMoment`, tennis rows + mutant) + G3u toss rows; addition 2 (G2 owns the table) →
     G2 rules, the registry sweep, the hand-off to group 3 H2/H3 and Sequencing 10.
   - Declined, with reasons: scoping `decidedSeq` to groups 1/2 (group 3 reads it; C14 gates MATCH WON instead); the
     browser "kept when after the card aired" fix (P23: a browser host never writes airings). False premises found
     this round: P21–P25.
8. **Round 4 trace (alignment to cricket guard v3, `40856f9e2b`; Stage A merged as `cb03490fcc`).**
   - Guard v3 names and semantics → Global Constraints R40, the Undo matrix (guard summary, the keying/source table,
     the fallback and mount rows), G1 (the `toss` arm in `POSITION_OF`, `tossSourceOf`, `stageRead(d, sportKey)`,
     the registration sweep per toss sport), G2 (loader sources, no new catch, the bounded `foldOverlay`), G3 (the
     baseline is T3's `StageBaselines.moment`; the moment-source sweep), G3u and G5c (rewritten rows and mutants:
     forget-ledger, the pull gate, `momentSource`, `nextBaselines`), Batch A/Final reviews.
   - The cards: slabs incl. shoot-out kicks/attempts, the break card (period/HT/END and every set-based break), MATCH
     WON and break sponsors are LEDGER-keyed; the toss is the one POSITION id, and its arm replaces T3's. No new
     `PositionProducer` member.
   - Stage A gate → "merged (`cb03490fcc`)"; app pins re-checked there; migrations after V567 (none owed); cache key
     `-v7` after cricket T3's `-v6` (Sequencing 5).
   - False premises found this round: P26 (no sport key for `POSITION_OF`'s arms), P27 (no sport key in the projector
     for the R38 table).
9. **Round 5 trace (R53, spec `6401d7e448`; cricket round 12, `3cf6822b8e`).**
   - R53 phone primary → Global Constraints; the matrix's real path; G3u, G5c and G8 (every proof `host=phone` first,
     then the browser host; the compositor only as (c)'s second host); Batch B's e2e and visual order; Review Focus 2;
     Sequencing 9 (phone airtime is root's follow-up). Dropped, with R53 as the reason: Sequencing 7's compositor
     change chase, and G8 Step 6's compositor stg check.
   - Round 12 → the matrix (kept items stay visible; faces from `nextFaces`; no sponsor staged from an unknown plan;
     what each group 1/2 card shows); Batch B's card-face rule; G3u's plan-fallback "visible" half and its
     `nextFaces` mutant; G5c's visible rows for the break card and MATCH WON. The unknown-plan staging rule is not
     re-proven on the real path: the loader plans no break on a fold fallback (`load.ts:294`), so T3's C1 owns it.
   - `sportKey`: P26 adopted by cricket round 12, so G1 only replaces the `toss` arm and changes no signature; it
     keeps the "`stageRead` ignoring `sportKey`" mutant (cricket plan `:2426-2427`).
   - Cricket pins re-pinned at `3cf6822b8e`.
10. **Round 6 trace (review-3, `4f16b3a841`; cricket round 13, `c3318522cd`; group 3's review-3 I3 and m9).**
   - I1 → G0 (one see-through backdrop, the card on its own plate), G6 (on every host the rows assert
     `data-cover="card"` and no full-frame panel; the backdrop mutant becomes an `inset: 0` panel mutant; no
     compositor-only capture; the compositor rows are the dormant path), G7 (one backdrop per match screen), and their
     Acceptance lines.
   - I2 → P27's resolution moves to G1: G1 resolves the sport key, then edits `load.ts:333` through
     `wireScoringStarted`, and leaves `project.ts` alone. Every projector call site is listed
     (`gallery-snapshots.ts:239`/`:252` follows the loader; `:220`, `toss-warming-line.test.ts:64` and `project.test.ts`
     are unchanged). A DB-gated row is red while `:333` stays cricket-only, with its mutant; the null-key guard is
     reached by a row.
   - I3 → G2: the match-centre `Side.masked` (required), set by `buildSides` and the hub from the one predicate; the
     public overlay door reads it and the relay door calls the predicate. Three document keys move (`pub-fixture-v11`,
     `publicFixtureCacheKey` `v4`, `pub-hub-v6`; the Redis hub key re-parses and stays), with the literal-pin sweep;
     `npm run openapi:gen` covers two more documented schemas; `page-facts.test.ts` is created with the youth
     public-door rows and a mutant. Found beyond the review: the public door reads `getPublicFixture`'s
     `pub-fixture-v10` entry, which review-3 did not name.
   - I4 → G2b: the reader sweep is `.short` over `apps/web/src`, homonyms named. The poster and OG tile are ruled (the
     label, type scaled by code points); the slate tiles already grow (P28) and get a canvas fit rule; the SET/GAME slab
     line is G5a's to draw whole; the cricket innings line is wrapping text; the legacy bug cell is ruled (the D9 floor
     holds and the column widens; `codeFitScale` gains `minScale`). The hub has no reader, so its visual is dropped and
     its producer row and API document stay. The e2e regex is widened: the slate lines, `live-public-path.spec.ts:137`
     and `seo-meta.spec.ts` (P30) are added, and w4's division card is excluded by name.
   - I5 → HELD while the owner decides on a standalone atomic-Correct PR: G3u's Correct pair (a test-side `void` + `replaces`, never a shared `amend()`) is unchanged, with one
     `R54-PENDING` line. The matrix's amendment column and G3u's "undo and redo in one read" wait for the follow-up.
   - I6 → the matrix gains ACE and point-state rows; G3u's slab list carries them per reachable sport × kind (P29:
     there is no `point.game`); "point state across a void" rows with their twin pair; the `fresh` guard mutant.
   - Minors: M1 (G2 owns the recursive `PersonPath` member and its walker row; the group 3 plan owes the same line,
     routed), M2 (G5c's stopped replay drives the real catch, cricket's L3 shape), M3 (C16 judged over the final
     strings; a label-against-code row), M4 (`tossSide` on the moment; G5a names the side from the model with
     `masked`), M5 (G8 (c)'s compositor half is the cricket case run over one ice hockey fixture, dormant path), M6 (the
     §11 amendments are a dispatch gate before G1, applied by the coordinator), M7 (G1 owns the moment-source sweep's
     per-sport toss row, with a mutant), M8 (one line per Sonnet task; G8's review stays Opus), M9 (cricket pins
     re-pinned to `c3318522cd`), M10 (exact test paths; `page-facts.test.ts` named).
   - C14 is stated plainly: MATCH WON never airs on the legacy bug or on cricket, as intended. Group 3's review-3 m9:
     Sequencing 4 no longer says "never on … group 3 after", since group 3's C2 gives carrom and generic MATCH WON on
     their own designs.
   - False premises found this round: P28, P29, P30.
11. **Round 7 trace (R55, R56; spec `5f2dc20433`).**
   - R55 → Global Constraints; the matrix's real-path line (a Correct is the pad's one request) and its "Correct"
     section (the Correct gate, offered rows only, the never-both rows with a split-request mutant); G3u's Correct pair is
     the real atomic path, and its `R54-PENDING` line is gone; G3u Step 1b; G5c's Correct rows; G8 (g); Sequencing 11
     and the group 3 hand-off. No Batch A slot existed (round 6 held it), and none is added. Every "void + re-append"
     wording is gone: the m12 rows are an undo then a re-record (two scorer actions, not a Correct), and G2's
     clearing-goal rows read the ledger R55's request leaves.
   - R56 → the matrix's Correct column for every kind; G3 keys its ids through cricket T3's round 14 mapping
     (`replaces_event_id`), with a Step 0 that stops on a missing reach instead of minting a parallel mapping; rows for
     corrected on air (one hold, the face updated), corrected after it finished (no re-air), corrected while queued, a
     Correct that removes the moment, and a corrected break (one assignment); mutants for the bypassed mapping and the
     unrefreshed face.
   - The rulings table gains R55 and R56; P18 now states today's Correct order and R55.
12. **Round 8 trace (R58, spec `7b130f36e9`).**
   - Global Constraints and the rulings table gain R58. The matrix's Correct section re-pins cricket round 14's names
     (`correctionRootOf`, `RecentEvent.rootSeq`, `faceKey`), adds the R58 rule (the id never carries the kind; distinct
     per moment when one event raises two), and narrows round 7's "removes the moment" to an event that raises no
     moment after the correction.
   - Kind-changing rows at all three timings: G3u Step 1b (goal → own goal, penalty goal → goal, card colour, a point's
     winner; ACE → fault as the raises-nothing case), G5c (the deciding point's winner; a break opener whose kind
     changes), G8 (g) (goal → own goal on air and finished; ACE → fault). Each finished row counts zero airings.
   - The mutant "moments keyed by kind + root seq" is in G3u, G5c and G8 (g); the zero-airings rows die to it.
   - G2's `decidedSeq` row through `correctionRootOf` (cricket round 14 asks G2 to prove the wiring); G3's Step 0
     re-pinned to round 14's reach.
   - False premise found: P31.
13. **Round 9 trace (R59, R60; spec `c933be7724`).**
   - R59 → G0 DONE: a status banner with the page path and the owner's words, the steps ticked, the acceptance met,
     and the page's "Found while drawing" items routed. The header's Mocks line, Global Constraints, the rulings
     table, Sequencing 1 and 3 and G6's gate read the sign-off as given.
   - R59 (a) → G2: an engine-vs-wire row, `scorers` and `scorerIds` in the interfaces, its rule (replay-wide, the
     credited side, one time computation, `{name, masked}` through `overlayPersonOf`), `scorers-wire.test.ts` with
     the registry sweep, the DB rows, five mutants, the ledger line and the acceptance. It rides G2's own `-v7`
     (Sequencing 5); the overlay summary's OpenAPI run in Step 6 already covers it. P32 found; C18 made.
   - R59 (b), (c), (d), (f), (g) → G6 rows, the strings and four mutants; (h) is G2b's labels, as drawn; (e) is
     group 3's.
   - R60 → Global Constraints, the rulings table, the matrix's Correct section and its mutant, G3u Step 1b (one
     assignment) and G5c (one hold); C19 for the slab the same Correct raises.
   - R61 touches only the Migrations line here: the cricket PR's numbers shift up by one, re-read at dispatch.
14. **Round 10 trace (R62 spec `5e4a35f64e`, R63 spec `a73e9613f4`).**
   - R62 → Global Constraints (the word list, the ONE sweep and who builds it), the rulings table, and a sweep
     extension in G4a, G4b, G5a, G5b and G6 Step 1, each with a literal-word mutant and an acceptance line; the
     Final review checks it.
   - R63 → the R28 constraint, the rulings table, G0's record (reworded after the sign-off) and G6's strings and
     rows; cricket T2 Step 8b owns the keys and copy, and G6 adds none.
   - R60a (the orchestrator's reading, spec `2650926006`) → G5c's same-size kind-change row narrowed; a minor
     corrected into a major follows the R60 row.
15. **Round 11 trace (atomic Correct merged, #1333, `30c1dd8713`; R65 spec `7228f2c952`).**
   - The placeholder link name is now `score_events.replaces_event_id` (on the replacement row; served on
     `GET /fixtures/{id}/events`). The Correct gate reads MET in Global Constraints, the rulings table, the matrix,
     Sequencing 11, G2, G3u (harness, Step 1b, acceptance), G5c and G8 (g); no step hands back on it. The matrix's
     R55 bullet states the merged behaviour (one transaction at tip+1 / tip+2; the deciding event correctable; another
     TYPE refused by name).
   - R65 → Global Constraints lists every legacy-bug row as temporary, the rows carry "(temporary, R65)", and the
     group 3 hand-off names them. R64 is not this plan's.
16. **Round 12 trace (owner 2026-11-30: no absence or removal guard tests).** Global Constraints gains the rule. One
   row removed: G6 Step 1's "no row carries a full-frame scene panel" (a guard on cricket round 13's dropped panel).
   G6 keeps its positive R20 rows (`data-cover="card"`, the camera visible around the card), with their mutant and
   acceptance reworded to R20. No other row here proves a removal: the R38 id rows, the R50 import scan and the R62
   sweep check live behaviour, and the legacy bug's deletion (R65) is group 3's.

