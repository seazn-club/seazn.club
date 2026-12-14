# P1 group 3: division Fixtures tab, draws, groups to knockout

Status: approved by the owner, 13 Dec 2026.
Evidence: `2026-12-13-staging-walkthrough-p1-triage/g3-fixtures-tab.md` (code reading, pinned at cc7f7b0737; main has moved, so line numbers must be re-pinned in the plan).

## Why

An organiser running a match day cannot get from groups to a knockout without five presses and a wrong error message, buttons stay clickable or look idle when they are not, and settings push the fixtures down the page. Goal: on match day the next step is obvious, one press does what the label says, and the screen matches what just happened.

Non-goals: chess pairing sheets, colours and requested byes (#82); swapping entrants in a draw (#83); any change to how byes count in the standings (engine).

Anti-goals: a draw that takes effect without the organiser confirming it; a button that finishes a stage and leaves no visible trace of what it did.

## Approaches to the knockout button (owner picked A, 13 Dec)

- **A (picked).** One press finishes the groups, writes the empty knockout matches and shows the draw; a second press confirms. Uses the existing steps. Closing the draw leaves the groups finished; results can still be corrected and the draft draw follows.
- B. Preview the draw first and save nothing until Confirm. Closing changes nothing, but needs new draw logic for unfinished groups in `seed-proposal.ts`.
- C. No button: the draft appears when the last result is entered. Finishes groups without being asked.

## Decisions

Owner-ruled: A; one button and one confirm; Swiss template renamed and rounds taken from the entrant count; bye change is wording only; "Generate fixtures" before "Start tournament"; the button exists only for moving into a knockout.

My calls (stated to the owner, not objected to): "Qualified / went through" waits until the stage is finished; match counts exclude byes and void lines and include unpaired Swiss matches and waiting knockout matches.

## What changes

### Groups, league or Swiss into a knockout (#1, #2)

- **Start the knockout** shows on a group, league or Swiss stage whose next stage is a knockout (single, double, stepladder or page playoff) seeded from its standings. It replaces "Complete" there. Knockout-only, single-stage and group-into-group divisions keep today's buttons.
- While games are unfinished it is disabled with the reason "{n} games still to finish".
- Press: finish the stage, write the knockout's waiting matches if none exist, work out the draw, show it. A failure half way is recovered by pressing again: completing an already finished stage does not compute a missing draw (`completion.ts`), so the button reads the latest proposal and computes only when there is none or it is stale. It never recomputes a live draft, which would break an open Confirm.
- The draw shows in today's inline card (`progression-panel.tsx`); no mockup, and no separate "Compute proposal" press after the button (my call).
- If the stage is already finished and the draw unconfirmed, the same button opens the draw.
- If it has several source stages and one is unfinished, it says which.
- #2: a next stage with no matches is no longer an error. Any remaining failure gets its own code and a translated sentence naming the next action; the raw server text is never shown. This also covers group-into-group divisions.

### Telling the organiser what happened (#3, #4, #75, #79, #207, #208, #275, #294)

- #3: cut-line and legend say "Qualified" only when the stage is finished (existing strings, organiser and public).
- #4: after a withdrawal resets a confirmed draw, the Entrants tab shows "The knockout draw needs confirming" with a link.
- #75: for Swiss the first press is "Draw round 1" and it pairs round 1 (including after "Start tournament", when empty matches already exist). The pairing-order menu stays on that button.
- #79: "{n} matches are ready" / "Round {r} is ready: {n} matches", with plural rules.
- #207, #294: the button stays busy until the screen has the new rows. Time the request and the redraw in a browser first; #80 (header not updating) is checked in the same session.
- #208: "Pair next round" is disabled with "{n} games still to finish", on the Fixtures tab and the Match Day round panel.
- #275: the refusal is translated and lists the undecided boards with links.

### Numbers and words (#76, #77, #78, #341)

- #76: template renamed "Swiss"; rounds default from the entrant count; the rounds dialog takes a typed number with the same limits.
- #77: one shared "is a match" rule for the legend, card stats and the public buckets.
- #78: a bye has no "won" tail. A knockout bye reads "Bye — goes straight to the next round"; a league, group or Swiss bye reads "Bye — no match this round". Bye cards stay in the public lists but are not counted as matches (owner, 14 Dec). Table numbers unchanged.
- #341: Americano cards and the review step drop win/loss points, ties and tie-break buttons, and say it ranks by personal points.

### Layout (#81, #169, #170, #281)

- #169: before any fixture exists only "Generate fixtures" shows; after, "Start tournament". A ladder writes no fixtures, so it keeps "Start tournament".
- #170: fixtures first: third-place choice moves into the Format panel, "Documents" into the header row, the rules card folds once play has started.
- #81: knockout brackets open by default, with one line saying who got byes and why (taken from the engine's seeding order).
- #281: board number on each row for board sports; name search over the run sheet, which finds matches in rounds not yet loaded.

#170 gets two or three mock options for the owner before they are built.

## Owner answers (13 Dec)

1. **"Add stage" knockouts** use the same button and Confirm. New ones are saved as `timing: "setup"`; existing ones whose source stage is not finished are converted too. Already drawn ones are left alone.
2. **World Cup 32 template** gets seeding rules on its knockout. Divisions already made from it are left alone.
3. **Swiss rounds** show "Automatic" until round 1 is drawn, then are fixed from the number of players. A number typed by the organiser wins.

## Added after approval (owner, 13 Dec)

### Groups into Super groups
The same two presses move a group stage into a following group stage seeded from it: **Start the Super groups**, then Confirm the draw. It replaces "Complete" there, with the same disabled reason and error handling as the knockout button. This supersedes "group-into-group divisions keep today's buttons" above.

### A "Groups → Super groups → Knockout" format in the division builder
Today only the `t20-super8` and `super-groups` templates make this shape; the builder shows such a division as custom.
- Any sport. Three stages as in `super-groups.json`: groups of about four, top 2 of each into two super groups, top 2 of each super group into semi-finals and a final.
- Needs at least 12 entrants (three groups); below that the builder says so (my call).
- No engine change expected: both templates already run it. The builder also recognises existing divisions of this shape.
- Edits `division-builder.tsx`, so it waits for PR #1400.

## Constraints

- Strings in 4 locales. Help (and blog where it names these buttons) in the same change.
- Unit, E2E, smoke and regression tests per task; screens checked at 1280, 768 and 320. No local full suite.
- `division-builder.tsx` (review rows for #341, any part of #76) waits until the plan-limits PR #1400 is merged.
- Converting existing "Add stage" knockouts may need a data migration; if so it takes a number after V587, and the plan states what it changes and logs how many rows.

## Build order

1. Knockout and Super groups buttons and their errors (#1 #2), including "Add stage" and World Cup 32
2. Swiss draw and messages (#75 #76 #79)
3. Counts and bye wording (#77 #78 #341)
4. Busy and refusal states (#207 #208 #275 #294 #80)
5. Qualified wording, withdraw banner, byes line (#3 #4 #81)
6. Layout and search (#169 #170 #281), after the mockups
7. Super groups format in the builder, after PR #1400 merges

Left to the builder: component boundaries, error code names, where the shared "is a match" rule lives.
