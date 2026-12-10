---
title: How are the best third-placed teams picked?
description: Third-placed teams come from different groups of different sizes. Seazn compares them on the same number of matches, so a bigger group gets no head start.
date: 2026-11-23
updated: 2026-12-10
author: Seazn
topic: groups
sports: all
help: divisions/groups-to-knockout
related: groups-into-knockout, level-on-points-who-finishes-higher, round-robin-schedule, clinched-or-eliminated
examples: best-third-placed-teams
---

**Quick answer:** When groups have uneven sizes, a bigger pool gives its third-placed team an extra game to farm points. Seazn strips out matches against bottom-placed teams in larger pools so every third-placed contender is compared across the **exact same number of matches** (ignoring head-to-head since different groups never met).

## The example

Here are **{{fact:best-third-placed-teams.teams}} football teams** ({{fact:best-third-placed-teams.signUpOrder}}) split into **{{fact:best-third-placed-teams.groupCount}} groups of {{fact:best-third-placed-teams.groupSizes}}**. The top **{{fact:best-third-placed-teams.topEach}}** per group advance automatically, plus the **{{fact:best-third-placed-teams.bestCount}} best third-placed teams** (**{{fact:best-third-placed-teams.qualified}} total**).

{{example:best-third-placed-teams}}

## Comparing on the same match count

Every third-placed side is ranked on **{{fact:best-third-placed-teams.comparedMatches}} matches** — matching the smallest group:

- For each extra team above **{{fact:best-third-placed-teams.smallestGroupSize}}**, results against that group's bottom finisher are dropped.
- Here **{{fact:best-third-placed-teams.largerGroup}}** ({{fact:best-third-placed-teams.largerGroupSize}} teams) drops matches against **{{fact:best-third-placed-teams.leftOutPlace}} team {{fact:best-third-placed-teams.leftOutTeam}}**.
- **{{fact:best-third-placed-teams.largerThird}}** had **{{fact:best-third-placed-teams.largerThirdFullRecord}}** overall, all from beating {{fact:best-third-placed-teams.leftOutTeam}} — leaving **{{fact:best-third-placed-teams.largerThirdComparedRecord}}** when compared fairly against smaller pools where 3rd place had nobody below them.

*(When all groups are the same size, nothing is dropped anywhere.)*

## Why dropping extra matches changes who qualifies

| Ranking method | Best third-placed leader | Qualified thirds | Out |
| --- | --- | --- | --- |
| **Raw group totals** | {{fact:best-third-placed-teams.fullRecordLeader}} | Would reward bigger group | — |
| **Equalised match count** | **{{fact:best-third-placed-teams.comparedLeader}}** | **{{fact:best-third-placed-teams.thirdsThrough}}** | {{fact:best-third-placed-teams.outThird}} |

Equalised tables use the sport's own tie-breaks without head-to-head (see [how level teams are split](/blog/level-on-points-who-finishes-higher)), and advancing thirds slot into the [knockout bracket](/blog/groups-into-knockout) behind winners and runners-up.

## What Seazn shows publicly

Seazn explains the exact exclusion below the group standings:

- Footnote summary: *"{{fact:best-third-placed-teams.footnoteLine}}"*
- Expandable **"{{fact:best-third-placed-teams.leftOutButton}}"** list: *"{{fact:best-third-placed-teams.footnoteLeftOutLine}}"*
- Equal-sized group note: *"{{fact:best-third-placed-teams.footnoteNothingLeftOut}}"*

Available across all **{{fact:best-third-placed-teams.sportCount}} sports**, ranking on each sport's own non-head-to-head table order.
