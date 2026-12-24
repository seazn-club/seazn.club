---
title: What happens if a knockout match ends level?
description: A knockout match must send one side through, so each sport has its own way to break a level score, and some sports never need one.
date: 2026-11-23
updated: 2026-12-24
author: Seazn
topic: knockout
sports: all
help: scoring/knockout-deciders
related: third-place-match, shootout-win-league-points, level-on-points-who-finishes-higher
examples: knockout-match-ends-level
---

**Quick answer:** In a league, a level match shares points and moves on. In a knockout, one side must advance — so each sport extends play slightly first, or drops to a quick decider such as penalties, a shoot-out, or a Super Over (while set sports never tie at all).

The table below covers all {{fact:knockout-match-ends-level.sportCount}} sports, with separate rows where a sport variant uses different rules.

{{example:knockout-match-ends-level}}

## How each sport breaks a tie

- **Football:** Plays two extra-time halves of **{{fact:knockout-match-ends-level.footballExtraTimeHalf}} minutes**, followed by penalties (**{{fact:knockout-match-ends-level.footballKicks}}** kicks each; **{{fact:knockout-match-ends-level.footballYouthKicks}}** kicks in youth and mini-soccer).
- **Ice hockey & hockey:** Ice hockey plays sudden-death overtime first, then a shoot-out. Hockey goes straight to a shoot-out.
- **Cricket (limited overs):** Plays a **Super Over** — one decisive over per side.
- **Chess:** Over the board, it steps through faster tie-breaks: rapid, then blitz, then Armageddon (where a draw counts as a win for Black). Online, the players swap colours and play a 5+3 game, then a 3+2 game if that one is drawn too.
- **Carrom:** Plays an extra board.
- **Volleyball, badminton, table tennis & tennis:** No decider is needed — a match always ends with one side reaching the winning set, game, or point.

## When deciders still end level

If extra time or sudden-death overtime finishes tied, penalties or a shoot-out run next. Once every configured decider finishes level — or if deciders are off — the fixture waits for the organiser to advance a side (shown in the table's last column).

Two formats have no built-in decider:

- **Test cricket:** A drawn knockout Test waits on the organiser to advance a winner.
- **Generic divisions:** Scores are entered by hand, so knockout entry requires picking the winner directly.

## Knockouts vs leagues

| Stage type | Question asked | Default deciders |
| --- | --- | --- |
| **Knockout** | Who advances? | Sport deciders switched **on** |
| **League** | How many points each? | Follows division variant (most stay **off** in {{fact:knockout-match-ends-level.leagueLevelSports}}; exceptions already on are {{fact:knockout-match-ends-level.leagueDecidesSports}} and variant {{fact:knockout-match-ends-level.leagueDecidesVariants}}) |

## Where to find it in Seazn

Open the knockout stage's **Match rules** under **Deciders** to toggle extra time, shoot-outs, or Super Overs on or off for that stage.

![The Deciders section of a football knockout stage's Match rules: Extra time On, Penalty shootout On and Shoot-out kicks each 5, each marked This stage](/help/blog/knockout-match-ends-level-1.webp "A new football knockout stage has Extra time on, Penalty shootout on and 5 kicks each. You change them, or switch them off, in the stage's Match rules.")

Match pages show spectators which deciders apply, and any match whose deciders are exhausted waits on the fixture list until you pick who advances.
