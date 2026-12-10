---
title: Why do volleyball, badminton and tennis tables rank by matches won?
seoTitle: Why do volleyball, badminton and tennis rank by matches won?
description: These sports count matches won before points, so a team with more points can sit below a team that won more matches.
date: 2026-11-23
updated: 2026-12-10
author: Seazn
topic: points
sports: volleyball, badminton, tennis
help: sports/volleyball
related: how-standings-points-work, set-ratio-or-set-difference, level-on-points-who-finishes-higher
examples: matches-won-first
---

**Quick answer:** Because in volleyball, badminton, and tennis, **winning the match matters more than collecting bonus points from close defeats**. Ranking by matches won first guarantees a side with more victories never finishes behind a side with fewer — following FIVB, BWF, and ATP rules.

{{example:matches-won-first}}

## Reading the table

Below, **{{fact:matches-won-first.teamCount}} indoor volleyball teams** play a round robin ({{fact:matches-won-first.matchCount}} matches: {{fact:matches-won-first.matchList}}). The table shows the standings ranked both ways: **matches won first** vs **points first**.

### Why Blues and Reds swap places

| Team | Matches won | Points | Matches-won order | Points-first order |
| --- | --- | --- | --- | --- |
| **Blues** | {{fact:matches-won-first.bluesWon}} | {{fact:matches-won-first.bluesPoints}} | Place **{{fact:matches-won-first.bluesPlaceWins}}** | Place {{fact:matches-won-first.bluesPlacePoints}} |
| **Reds** | {{fact:matches-won-first.redsWon}} | {{fact:matches-won-first.redsPoints}} | Place **{{fact:matches-won-first.redsPlaceWins}}** | Place {{fact:matches-won-first.redsPlacePoints}} |

Overall order: **{{fact:matches-won-first.winsFirstOrder}}** (matches won first) vs **{{fact:matches-won-first.pointsFirstOrder}}** (points first).

### How that happens in indoor volleyball

In indoor volleyball, match score splits the points:

- **3–0 win:** **{{fact:matches-won-first.indoorWinThree}}** points for the winner
- **3–1 win:** **{{fact:matches-won-first.winnerAt31}}** points for the winner
- **3–2 win:** Winner earns **{{fact:matches-won-first.winnerAt32}}**, and the loser still earns **{{fact:matches-won-first.loserAt32}}**

Blues won {{fact:matches-won-first.bluesWon}} matches in 5 sets each. Reds won only {{fact:matches-won-first.redsWon}} match cleanly and picked up loser points from {{fact:matches-won-first.redsNarrowLosses}} tight five-set losses — piling up more points despite fewer wins.

## What changes from sport to sport

Out of {{fact:matches-won-first.sportCount}} sports, **{{fact:matches-won-first.sportsWinsFirst}}** rank by matches won first (**{{fact:matches-won-first.winsFirstList}}**):

- **Volleyball:** Matches won first. Only **{{fact:matches-won-first.whereOrdersCanDiffer}}** can ever give a team more points for fewer wins; beach volleyball pays flat win points so both orders match.
- **Badminton & tennis:** Matches won first. Since wins pay flat points, **{{fact:matches-won-first.alwaysAgreeList}}** never separate the two orders anyway.
- **Every other sport ({{fact:matches-won-first.notWinsFirstList}}):** Ranked by points first (including table tennis, per ITTF rules — see [why a table tennis loss still earns a point](/blog/table-tennis-loss-still-scores)).

## Where you set it

Open your division's **Fixtures** tab and check **Tie-breaks** on the stage card. In volleyball, badminton, and tennis, **matches won** is locked in first place ahead of points and set/point ratios.

The picture shows volleyball's Tie-breaks editor locking matches won at the top of the cascade.

![The Tie-breaks editor for a volleyball stage, with matches won marked as always first and points second](/help/blog/why-matches-won-come-first-1.webp "In volleyball the Tie-breaks editor locks matches won in first place and lists points second.")
