# P1 triage, group 3: division Fixtures tab, draws, groups to knockout

Base: /Users/ashokhein/github/seazn.club-worktrees/p1-triage (HEAD cc7f7b0737). Paths are under apps/web/src unless stated.
Read-only: no tests, builds, server, browser or staging. Every verdict is from reading code, not from seeing a screen.
Engine evidence is from the installed @seazn-club/seazn-engine 12.0.0 (dependabot-bumps worktree; p1-triage has no node_modules).

## Summary

CONFIRMED 17: #1 #2 #3 #4 #75 #76 #77 #78 #79 #81 #169 #170 #208 #275 #281 #294 #341
NOT-REPRODUCED 1: #80
BY-DESIGN 2: #82 #83 (idea backlog, not built)
NEEDS-BROWSER 1: #207
ALREADY-FIXED 0

| Row | Verdict | Size | Layout change | Owned-by-others file |
|---|---|---|---|---|
| 1 | CONFIRMED | M | yes | no |
| 2 | CONFIRMED | S | no | no |
| 3 | CONFIRMED | S | no | no |
| 4 | CONFIRMED (partly) | S | yes | no, if the banner goes in page.tsx |
| 75 | CONFIRMED | M | no | no |
| 76 | CONFIRMED | S | no | no |
| 77 | CONFIRMED | M | no | no |
| 78 | CONFIRMED | S (copy) | no | no |
| 79 | CONFIRMED | S | no | no |
| 80 | NOT-REPRODUCED | - | no | no |
| 81 | CONFIRMED | S | yes | no |
| 82 | BY-DESIGN | L | yes | likely (scorepad, for colour labels in the pad) |
| 83 | BY-DESIGN | M-L | yes | no |
| 169 | CONFIRMED | S | yes | no |
| 170 | CONFIRMED | M | yes | no |
| 207 | NEEDS-BROWSER | S | no | no |
| 208 | CONFIRMED | S | no | no |
| 275 | CONFIRMED | M | yes | no |
| 281 | CONFIRMED | S (numbers) + M (search) | yes | no |
| 294 | CONFIRMED | S | no | no |
| 341 | CONFIRMED | S | yes (two controls and two review rows go for americano) | no |

Suggested batching: A = #1 #2. B = #75 #76 #79. C = #77 #78. D = #207 #208 #275 #294. E = #281 (covers half of #82).

---

## Groups to knockout

### #1 CONFIRMED. M. Layout yes.
- server/usecases/templates.ts:454-468 instantiation generates no fixtures (deliberate).
- server/usecases/schedule/publish.ts:325-340 Start generates only the FIRST stage's fixtures.
- server/usecases/stages/completion.ts (completeStage, progressCompletedStage): for a `timing: "setup"` next stage it calls computeSeedProposal.
- server/usecases/stages/seed-proposal.ts:219 refuses when the next stage has no TBD fixtures.
- components/v2/progression-panel.tsx:345-394 then needs "Compute proposal", and 461-540 Confirm.
- Root cause: nothing writes the knockout's TBD fixtures unless someone presses Generate on that card, and the proposal needs them.
- Fix: (a) in computeSeedProposal, when no TBD slots exist, call writeProgressionSetupFixtures (setup-fixtures.ts:65-71, idempotent; the plate path already does this) then continue. That removes three of the five steps. (b) One "Start the knockout" press = complete + draw preview + one Confirm.
- Product question: does the one button also complete the group stage? Recommendation: yes; Confirm stays the single ask (ruling 14, propose-and-confirm).

### #2 CONFIRMED. S. Layout no.
- completion.ts wraps the server's English reason into dictionaries/en/ui.json:2678 `schedule.error.completedSeedingFailed`.
- seed-proposal.ts:219 reuses code SEEDING_RULES_MISSING (also :140 and :507) for "no fixtures yet", so the localized text (dictionaries/en/errors.json:5) says "no seeding rules ... Add seeding rules".
- Root cause: two different failures share one code, and an English server sentence is shown to the organiser.
- Fix: #1(a) removes the case. Also give it its own code and a "press X next" sentence (4 locales), and stop interpolating the raw server reason.

### #3 CONFIRMED. S. Layout no.
- server/public-site/qualification-view.ts:188 the view's stage input has id, kind, meta; no status.
- :643-650 `complete = isTableStageComplete(...)`, which for a group means every fixture is settled (engine dist/competition/stage.js).
- :787 `complete ? "table.qual.cutFrozen" : "table.qual.cut"`; :797 legend "Qualified"; public.json:639-640 "went through".
- Same builder serves the organiser division page (page.tsx:1407) and the public hub (competition-hub.ts:1053).
- Root cause: "finished" means "all games decided", not "stage completed".
- Fix: pass the stage status in and use the past-tense wording and "Qualified" only when it is complete. Existing strings, no new copy.
- Product question: should "went through" wait for stage completion (recommended) or for the knockout draw to be confirmed? Note the current wording was an owner pick for a "finished table" (W5 R24 pick 17 A).

### #4 CONFIRMED (partly). S. Layout yes (one banner).
- server/usecases/withdrawal.ts:680-681 stales the confirmed proposal and takes the seats back; :979 computes a new draft. That reset is by design (seed-stale.ts:102-120, W5 T11).
- components/v2/entrants-panel.tsx:993-1006 the only message after Withdraw is the lucky-loser line; the confirm body (ui.json:366) never mentions the knockout draw.
- What does exist: page.tsx:1110-1119 puts a small amber dot on the Fixtures tab label, with a hover tooltip only (ui.json:7053-7054).
- Root cause: the only signal is an 8px dot.
- Fix: on the Entrants tab in page.tsx, when `pendingSeedProposals > 0` (already computed on every tab, page.tsx:419-421), show "The knockout draw needs confirming" with a link to ?tab=fixtures (4 locales). entrants-panel's run() already calls router.refresh, so the banner appears after Withdraw. No edit to entrants-panel.tsx or usecases/entrants.ts needed.

---

## Swiss, counts, byes, copy

### #75 CONFIRMED. M. Layout no.
- server/usecases/stages/swiss-gen.ts:559-611 the first Generate only mints empty shells for every round (seatedCount 0).
- :613-672 pairing round 1 is a second press. components/v2/desk/stage-rail.tsx:550-616 labels them "Generate fixtures" then "Pair next round".
- Root cause: shell creation and round 1 pairing are two presses of one endpoint.
- Fix: for a swiss stage with round 1 unseated, label the button "Draw round 1" and, when there are no fixtures yet, pair round 1 in the same press. Keep the round 1 pairing-order menu on that button (stage-rail.tsx:617-629). Also covers the case after "Start tournament", where the shells already exist.

### #76 CONFIRMED. S. Layout no.
- server/templates/catalog/swiss11.json:19 `"rounds": 11`; ui.json:2627 the template is called "Swiss — 11 rounds".
- The division builder does use the field size (lib/swiss-rounds.ts bands; 3 rounds for 7), so 11 comes from that template.
- components/v2/desk/swiss-rounds-dialog.tsx:358-384 the value is an `<output>` with minus and plus only; no typed input. 11 to the recommended 3 is exactly eight presses.
- Root cause: the template fixes 11 whatever the entrant count, and the dialog has no number field.
- Fix: derive the template's rounds with swissRoundsDefault(entrant count) and replace the output with a number input (same min and max).
- Product question: keep a template literally named "11 rounds", or rename it "Swiss" and derive? Recommendation: rename and derive.

### #77 CONFIRMED. M. Layout no.
- All rows including byes: lib/swiss-legend.ts (`fixtures: fixtureCount`); server/usecases/card-stats.ts:143-270 (`total` = status <> 'cancelled').
- Real matches, byes excluded, unseated shells included: components/v2/desk/run-sheet.tsx:999-1014, stages-panel.tsx:1554-1559, server/usecases/competition-desk.ts:872-880.
- Public "upcoming": lib/matches-hub.ts:59-62 (anything not terminal or in play, shells and byes included); server/public-site/competition-hub.ts:918-935 skips only void lines.
- Root cause: at least three definitions of "a match".
- Fix: one shared predicate "is a match" (not a bye, not a void line) used by the legend, card stats and the public buckets.
- Product question: do not-yet-paired Swiss shells and TBD knockout lines count as matches? Recommendation: yes; only byes and void lines are excluded.

### #78 CONFIRMED. S (copy only). Layout no.
- components/v2/desk/run-sheet-row.tsx:345-376 prints `schedule.bye` then the outcome; lib/outcome-text.ts:26-58 renders an award as `schedule.outcome.wonWo` (ui.json:2808).
- It does count as a played win: engine dist/sports/boardgame/boardgame.js:914 `played: 1` and :928-949 the award credits the win (FIDE full-point bye).
- Root cause: a bye is stored as an award with reason "bye" and the text does not look at the reason.
- Fix: for reason "bye" say "Bye — goes straight to the next round" and drop the won (w/o) tail (4 locales). Doing it in lib/outcome-text.ts covers every surface that reads it; public bye copy was not checked.
- Product question: copy only, or also remove byes from the table's Played and Won? The second is an engine change (size L). Recommendation: copy only.

### #79 CONFIRMED. S. Layout no.
- ui.json:2682 "Generated {created} fixture(s) ({existing} already existed)."; lib/generate-notice.ts:61-62 is the only chooser.
- Root cause: one generic sentence for every format, with no plural rule.
- Fix: plural-aware "{n} matches are ready", and "Round {r} is ready: {n} matches" when the press seated a round (4 locales). Do with #75, since today's first swiss Generate seats nothing.

### #80 NOT-REPRODUCED. Layout no.
- components/v2/rules/division-rules-strip.tsx:389 save() calls router.refresh() after the PATCH (present since 2026-11-01); :468-515 sends variant_key.
- page.tsx:971-973 the header chip reads division.variant_key from a fresh, uncached read (usecases/divisions/queries.ts:39-45).
- Code says it updates. Same "until I reloaded" family as #207 and #294: router.refresh is not awaited, so a slow page re-render looks like a stale header. Check in a browser together with those.

### #81 CONFIRMED. S. Layout yes.
- stages-panel.tsx:959-961 openPanels starts empty unless given; :1617-1636 the in-card bracket is a "Bracket" toggle button (double elimination and stepladder trees are already on the page).
- Byes: only the slot word `bracket.slot.bye` (ui.json:7046). I found no sentence saying who got byes or why (ui.json:2712 is in the group-take summary).
- Root cause: the panel is closed by default and there is no bye explanation.
- Fix: open "bracket" by default for knockout cards with a drawable bracket; add one line naming the bye receivers and the seeding reason. Take the reason from the engine's seeding order, do not assume "top seeds".

---

## Ideas (plan's backlog, not in P1 scope)

### #82 BY-DESIGN (not built). L. Layout yes.
- Board numbers: exist as fixtures.seq_in_round and show in arbiter entry and Match Day ("Board {n}", ui.json:8333, 9073), not on run sheet rows (see #281).
- White/Black: run-sheet-row.tsx shows names only.
- Pairing sheet: the Documents menu has no such entry (ui.json:2733-2747).
- Requested half-point byes: explicitly deferred (ui.json:3168, SWISS_REQUESTED_BYES_DEFERRED).

### #83 BY-DESIGN (not built). M-L. Layout yes.
- Partly exists: the groups-to-knockout draft has a per-seat entrant select before Confirm (progression-panel.tsx:499-511).
- "Rebuild fixtures" exists; I did not check whether it can produce a different draw.
- I found no control that swaps two entrants in a first-stage draw, and no "redraw" label.

---

## Layout and placement

### #169 CONFIRMED. S. Layout yes.
- components/v2/launch-actions.tsx:206 "Start tournament" at the top; stage-rail.tsx:550-616 "Generate fixtures" in the card.
- Root cause: both are offered before any fixture exists, and Start also generates (publish.ts:325-340).
- Fix: show one at a time. Recommendation: "Generate fixtures" until fixtures exist, then "Start tournament".
- Product question: which one stays before the first fixture?

### #170 CONFIRMED. M. Layout yes.
- Order in stages-panel.tsx: :1393 DivisionRulesStrip, :1487-1490 lone Documents row, stage header, :2431-2441 StageThirdPlace (every knockout stage), then the run sheet at :2564.
- Root cause: settings controls are placed above the fixtures.
- Fix: move the third-place choice into the card's Format panel, put Documents in the stage or tab header row, and fold the rules strip once play has started. Verify at 1280, 768 and 320.

---

## Pair next round

### #207 NEEDS-BROWSER. S. Layout no.
- What reading shows: stages-panel.tsx:1173 `router.refresh()` is not awaited and :1228 area clears busy at once. No client copy of the fixtures, no service worker, console links do not prefetch, so a refresh should repaint.
- What reading cannot show: why "Working…" lasted (the POST runs a standings refold, cache revalidation and analytics after commit, generate.ts:262-288) and how long the page re-render takes on staging.
- "A match opened at once showed TBD vs TBD" fits opening it before the pairing committed.
- Fix (shared with #294): wrap the refresh in a transition and keep the button busy until it finishes. Then time the POST and the re-render in a browser.

### #208 CONFIRMED. S. Layout no.
- lib/stage-card/summaries.ts:313 `pair_next` is always enabled; stage-rail.tsx:550-616 disables only while busy.
- Root cause: the button never looks at the current round.
- Fix: pass the count of unfinished games, disable with the reason "{n} games still to finish" (plural, 4 locales), the same way Complete is greyed. The Match Day round panel offers the same press (components/v2/match-day/round-focus.tsx:1131) and should match.

### #275 CONFIRMED. M. Layout yes (a list under the message).
- swiss-gen.ts:665 throws "current swiss round has undecided fixtures"; board names are added only for abandoned boards (:666).
- stages-panel.tsx:3096-3097 the fallback prints the server's English message for this code.
- Root cause: the error carries no board list and no translation.
- Fix: add the undecided boards (number, fixture id) to the error extra, forward it in server/api-v1/http.ts:266-310, render localized text with links. #208 makes this a rare race, so the copy fix alone is S.

### #294 CONFIRMED. S. Layout no.
- stages-panel.tsx:1132 sets the notice, :1173 starts the refresh, the finally block re-enables the button before new rows arrive. The label is still "Pair next round", and a second press hits swiss-gen.ts:665 because the round is already paired. That matches the report exactly.
- Root cause: busy state ends before the screen is updated.
- Fix: same as #207. Why a reload was needed (slow or failed refresh) needs a browser.

### #281 CONFIRMED. S (numbers) + M (search). Layout yes.
- run-sheet-row.tsx:527-534 the meta line is stage, court, round; no board number. The data is there (stages-panel.tsx:222 seq_in_round; external-play/queue.ts:140 uses it as the board number).
- No search field on the organiser Fixtures tab (filters are Today, Needs result, Unscheduled, All). The public division page has a team search (components/public-site/paged-schedule.tsx:352-357).
- Fix: for board sports add `arbiter.boardNo` to the meta line (string already in 4 locales); add a name search over the run sheet. Chess ships the whole list (page.tsx:265-268); sports with windowed rounds would need the search to load all rows.

---

## Formats

### #341 CONFIRMED. S. Layout yes (small).
- components/v2/stage-rules/stage-points-model.ts:48-50 `stageTakesPoints` = engine DRAW_KINDS, which includes americano (dist/core/types.js:46-48).
- stages-panel.tsx:3659-3682 the card summary adds "Win 2 · Loss 0" and "Ties: ..."; :1613-1631 also offers Points and Tie-breaks buttons; division-builder.tsx:571 and :865-885 do the same in review.
- The americano table is ranked by personal points (server/engine-db/competition/standings.ts:328-340).
- Root cause: "a draw is possible" is used as "the table pays win and loss points".
- Fix: a separate "ranks by personal points" check for americano that drops points, ties, both buttons and both review rows, and shows one Americano sentence (4 locales). Do not change stageTakesPoints for every caller without checking draw handling.

---

## Owner questions

1. #1: does "Start the knockout" also complete the group stage? (Rec: yes, one Confirm.)
2. #3: "went through" after stage completion, or only after the draw is confirmed? (Rec: completion.)
3. #76: rename the 11-round template and derive rounds from the entrant count? (Rec: yes.)
4. #77: do unpaired shells and TBD lines count as matches? (Rec: yes; exclude byes and void lines only.)
5. #78: copy only, or also take byes out of Played and Won (engine change)? (Rec: copy only.)
6. #169: which start button stays before the first fixture? (Rec: Generate, then Start.)

## Blockers

None for this triage. #207 needs a browser to settle; #80 and the reload half of #294 should be checked in the same session.
Help and blog pages that name these buttons or toasts were not swept; each fix owes that check.
