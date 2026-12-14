---
title: How does Seazn know a team is through, or out?
description: Seazn works out the fewest and most points each team can still finish on, then says who is through, who is out and who still needs help.
date: 2026-11-23
updated: 2026-12-14
author: Seazn
topic: round-robin
sports: all
help: formats/league
related: best-third-placed-teams, round-robin-schedule, level-on-points-who-finishes-higher, withdrawal-in-a-league
examples: clinched-or-eliminated
---

**Quick answer:** Whenever a league advances top places, Seazn calculates the **fewest and most points** each team can still finish on, then marks every rank automatically as **Through** (tick), **Open / Win and in / Needs help** (ring), or **Out** (dash).

None of it is guesswork — and tapping a team's rank shows the exact reason in plain words.

## The example

Here are **{{fact:clinched-or-eliminated.teams}} football teams**, playing **{{fact:clinched-or-eliminated.matchesEach}} matches** each, with the top **{{fact:clinched-or-eliminated.cut}}** advancing to a knockout. Below are the standings with **{{fact:clinched-or-eliminated.leftEach}} round left**, then after that round completes.

{{example:clinched-or-eliminated}}

## How Seazn calculates each team's range

For each side, two boundaries define every outcome left:

- **Fewest possible points:** Current points + **{{fact:clinched-or-eliminated.fewestPerMatch}}** per remaining match (losing every game left).
- **Most possible points:** Current points + **{{fact:clinched-or-eliminated.mostPerMatch}}** per remaining match (winning every game left).

With **{{fact:clinched-or-eliminated.leftEach}}** match left, each team's range spans from its current total to current + {{fact:clinched-or-eliminated.mostPerMatch}} (drawn directly in the diagram). Different sports use their own win/draw/loss points, while the qualification logic stays identical.

## What each qualification mark means

### Through

Fewer rivals can match your **fewest points** than there are qualifying spots — no combination of remaining results can knock you out.

**Example:** **{{fact:clinched-or-eliminated.throughTeam}}** sit on **{{fact:clinched-or-eliminated.throughPoints}}** points, with only **{{fact:clinched-or-eliminated.throughRivals}}** rival teams able to reach {{fact:clinched-or-eliminated.throughPoints}} for {{fact:clinched-or-eliminated.cut}} spots. Tapping the rank displays: *"{{fact:clinched-or-eliminated.throughHeadline}}"*

### Win and in

A loss leaves room for rivals to overtake or tie, while winning guarantees fewer rivals can reach your new total than available places.

**Example:** **{{fact:clinched-or-eliminated.winAndInTeam}}** have **{{fact:clinched-or-eliminated.levelTeamPoints}}** points:

- **If they lose:** Finish on **{{fact:clinched-or-eliminated.levelTeamPoints}}**, which **{{fact:clinched-or-eliminated.levelRivals}}** rivals can reach (not safe).
- **If they win:** Reach **{{fact:clinched-or-eliminated.winAndInBest}}**, where only **{{fact:clinched-or-eliminated.winAndInRivalsAfterWin}}** can match them — so the mark reads **"{{fact:clinched-or-eliminated.winAndInLabel}}"** (or **"{{fact:clinched-or-eliminated.winManyLabel}}"** when more rounds remain), with full loss details: *"{{fact:clinched-or-eliminated.winAndInIfLose}}"*

#### Why level ties still count as open

**{{fact:clinched-or-eliminated.levelRival}}** can reach **{{fact:clinched-or-eliminated.levelRivalBest}}** — equal to **{{fact:clinched-or-eliminated.levelTeam}}** if they lose. Seazn never assumes a tie-break goes your way before it happens, avoiding false guarantees. Instead, it tells you openly: *"{{fact:clinched-or-eliminated.levelWhatIf}}"*

### Out

Enough teams already have higher **fewest points** than the **most points** you can ever reach.

**Example:** **{{fact:clinched-or-eliminated.outFirstTeam}}** max out at **{{fact:clinched-or-eliminated.outFirstBest}}**, while **{{fact:clinched-or-eliminated.aheadOfOut}}** already guarantee at least **{{fact:clinched-or-eliminated.aheadOfOutFewest}}** — filling all {{fact:clinched-or-eliminated.cut}} slots. That eliminates **{{fact:clinched-or-eliminated.outTeams}}** (*"{{fact:clinched-or-eliminated.outHeadline}}"*).

Note the strict rule: if your best score can still **equal** a rival's minimum (**{{fact:clinched-or-eliminated.needsHelpTeams}}** peaking at {{fact:clinched-or-eliminated.needsHelpBest}} vs **{{fact:clinched-or-eliminated.levelTeam}}**'s minimum of {{fact:clinched-or-eliminated.levelTeamPoints}}), you stay open because tie-breaks could still save you.

### Needs help

You are neither safe nor eliminated — even winning out is not enough unless other fixtures break your way.

**Example:** **{{fact:clinched-or-eliminated.needsHelpTeams}}** have **{{fact:clinched-or-eliminated.needsHelpPoints}}** points (max **{{fact:clinched-or-eliminated.needsHelpBest}}**), where enough rivals can still reach {{fact:clinched-or-eliminated.needsHelpBest}} or more (*"{{fact:clinched-or-eliminated.needsHelpHeadline}}"*).

## After the last round is played

A played-out table keeps saying **Through** and **Out** until the organiser completes the stage, because a result can still be corrected. Then the forecasts turn into final statuses: top **{{fact:clinched-or-eliminated.cut}}** show **Qualified** (**{{fact:clinched-or-eliminated.qualifiedTeams}}**) and the rest show **Out** (e.g. **{{fact:clinched-or-eliminated.needsHelpTeams}}**, *"{{fact:clinched-or-eliminated.finalOutHeadline}}"*).

Two mid-season edge cases update marks automatically:

- **Late entry:** Adding a team adds unplayed fixtures, putting marks back in forecast mode ([joining a league late](/blog/joining-a-league-late)).
- **Early withdrawal:** A team withdrawing before half their games are played has their results voided, recalculating everyone's points ([withdrawals from a league](/blog/withdrawal-in-a-league)).

(Before the first match finishes, no team has a mark because everyone starts level.)

## In every sport

Qualification status works across all **{{fact:clinched-or-eliminated.sportCount}} sports**, adapting to each sport's points while always checking **Through -> Out -> Wins needed** in that order.
