---
title: Two teams finish level on points: who finishes higher?
description: Level teams are split by an ordered list of checks, and the first check that tells them apart decides who finishes higher in the table.
date: 2026-11-23
updated: 2026-12-14
author: Seazn
topic: tie-breaks
sports: all
help: divisions/settings
related: three-way-tie-head-to-head, when-lots-decide-a-tie, how-standings-points-work
examples: level-on-points
---

**Quick answer:** Seazn separates tied teams using an ordered **tie-break cascade**. It walks down the list check by check and stops at the very first check where the two teams differ.

The order matters far more than any single stat on the list. The table below shows each sport's default order across all {{fact:level-on-points.sportCount}} sports.

{{example:level-on-points}}

## Reading the table

Each row shows a sport, its primary ranking measure (points for most sports, or matches won for {{fact:level-on-points.winsFirstSports}}), and its ordered tie-breaks.

Scan left to right and stop as soon as one check separates the teams — anything to the right is ignored. Reordering two checks can flip who finishes first from the exact same results.

## Same results, different order

Consider football: **Hawks** and **Rockets** both finish on {{fact:level-on-points.hawksPoints}} points. Hawks won their head-to-head ({{fact:level-on-points.hawksBeatRockets}}), while Rockets hold the stronger overall goal difference ({{fact:level-on-points.rocketsGoalDifference}} vs {{fact:level-on-points.hawksGoalDifference}}).

| Preset | First tie-break check | Finish order |
| --- | --- | --- |
| **Football default** | {{fact:level-on-points.ownOrderSplitBy}} | Hawks {{fact:level-on-points.hawksPlaceOwnOrder}}, Rockets {{fact:level-on-points.rocketsPlaceOwnOrder}} |
| **Classic preset** | {{fact:level-on-points.classicSplitBy}} | Rockets {{fact:level-on-points.rocketsPlaceClassic}}, Hawks {{fact:level-on-points.hawksPlaceClassic}} |

Both orders are valid — head-to-head rewards beating your direct rival, while goal difference rewards performance across the whole league. Pick the order before matchday 1.

## What each sport checks

The **Standings** tab prints this list as the "Tie-break cascade" under the table (the **Tie-breaks** editor shortens a couple of labels, such as "{{fact:level-on-points.standingsGoalDifference}}" to "{{fact:level-on-points.editorGoalDifference}}" and "{{fact:level-on-points.standingsGoalsScored}}" to "{{fact:level-on-points.editorGoalsScored}}").

- **Football:** Starts with {{fact:level-on-points.footballFirstTieBreak}}. Full order: {{fact:level-on-points.footballOrder}}. (Classic preset flips goal difference ahead of head-to-head.)
- **Cricket:** Starts with {{fact:level-on-points.cricketFirstTieBreak}}. Full order: {{fact:level-on-points.cricketOrder}}.
- **Chess:** Starts with {{fact:level-on-points.boardgameFirstTieBreak}}. Full order: {{fact:level-on-points.boardgameOrder}}.
- **Carrom:** Starts with {{fact:level-on-points.carromFirstTieBreak}}. Full order: {{fact:level-on-points.carromOrder}}.
- **Generic division:** Starts with {{fact:level-on-points.genericFirstTieBreak}}. Full order: {{fact:level-on-points.genericOrder}}.
- **Volleyball (after matches won):** Starts with {{fact:level-on-points.volleyballFirstTieBreak}}. Full order: {{fact:level-on-points.volleyballOrder}}.
- **Badminton (after matches won):** Starts with {{fact:level-on-points.badmintonFirstTieBreak}}. Full order: {{fact:level-on-points.badmintonOrder}}.
- **Table tennis:** Starts with {{fact:level-on-points.tabletennisFirstTieBreak}}. Full order: {{fact:level-on-points.tabletennisOrder}}.
- **Tennis (after matches won):** Starts with {{fact:level-on-points.tennisFirstTieBreak}}. Full order: {{fact:level-on-points.tennisOrder}}.
- **Ice hockey:** Starts with {{fact:level-on-points.icehockeyFirstTieBreak}}. Full order: {{fact:level-on-points.icehockeyOrder}}.
- **Hockey:** Starts with {{fact:level-on-points.hockeyFirstTieBreak}}. Full order: {{fact:level-on-points.hockeyOrder}}.

In {{fact:level-on-points.reapplySports}}, the cascade includes **"{{fact:level-on-points.reapplyStep}}"** (*"{{fact:level-on-points.reapplyExplain}}"*). When a three-way tie separates one team and leaves two level, head-to-head runs again on only those two teams (see [how three-way head-to-head works](/blog/three-way-tie-head-to-head)).

Every cascade ends with **drawing of lots**, so no tie ever stays unresolved.

## Mid-season ties before all games are played

Head-to-head only applies once every team in the tie has played each other — comparing unfinished head-to-head schedules would be unfair.

- **Most sports:** Skip head-to-head and move to the next check until all head-to-head fixtures finish.
- **{{fact:level-on-points.partialScheduleSports}}:** Uses an explicit provisional order (**{{fact:level-on-points.partialScheduleOrder}}**) before falling down the cascade.

For example, before Hawks and Rockets play each other while level on {{fact:level-on-points.midHawksPoints}} points, the table splits them by **{{fact:level-on-points.midSplitBy}}**: Rockets sit **{{fact:level-on-points.midRocketsPlace}}** ({{fact:level-on-points.midRocketsGoalDifference}}) and Hawks sit **{{fact:level-on-points.midHawksPlace}}** ({{fact:level-on-points.midHawksGoalDifference}}), flagged with *"{{fact:level-on-points.midNote}}"* until their match is played.

## Which list applies (and when it locks)

Seazn picks the first configured cascade in priority order:

1. **Stage Tie-breaks** (that stage only)
2. **Division rules Tie-breaks** (inherited by new stages)
3. **Sport default**

Once a stage starts, its card reads **"Locked: the stage has started"** and its cascade is frozen so standings rules never shift mid-competition.

## Where you set it

Open your division's **Fixtures** tab and select **Tie-breaks** on **Division rules** or on an individual stage card. Once a match has started, press **Division rules** in the tab's filter bar to open that card.

- The primary ranking measure stays **always first**, and drawing of lots stays **always last**.
- Reorder, add, or remove any step in between (football also offers presets under **Reset to**).

On public tables, separated sides show "Tied with [team], split on [check]" directly beneath the standings.

![The Tie-breaks editor on a football stage: points always first, drawing of lots always last, the steps between them each with a one-line explanation, head-to-head re-applied among them, and the Add step and Reset to menus](/help/blog/level-on-points-who-finishes-higher-1.webp "A football stage's Tie-breaks editor lists the order step by step, with points always first, drawing of lots always last, and a line under each step saying what it counts.")
