---
title: How many points does a cricket team get for a tie or a washed-out match?
seoTitle: Cricket points for a tied or washed-out match
description: With the starting rules, a tied or washed-out cricket match gives each team the same: more than a loss and less than a win.
date: 2026-11-23
updated: 2026-12-10
author: Seazn
topic: points
sports: cricket
help: sports/cricket
related: how-standings-points-work, shootout-win-league-points, net-run-rate-explained
examples: cricket-points
---

**Quick answer:** On default cricket rules, a win pays **{{fact:cricket-points.winWinner}}**, a loss pays **{{fact:cricket-points.winLoser}}**, a **tie** pays **{{fact:cricket-points.tieEach}} each**, and a **no result** pays **{{fact:cricket-points.noResultEach}} each**.

Tied and washed-out matches sit in the middle: worth more than a loss and less than a win.

{{example:cricket-points}}

## Reading the table

Each row shows one real match ending:

- **Tie:** Both sides finish level on runs. Both take {{fact:cricket-points.tieEach}}.
- **No result:** The match is abandoned before a result is possible (such as rain). Both take {{fact:cricket-points.noResultEach}}.

### Breaking a tie with a Super Over

When **Super Over** is switched on in match rules, a tie turns into a win and a loss: the winner takes **{{fact:cricket-points.superOverWinner}}** and the loser takes **{{fact:cricket-points.superOverLoser}}**.

If the Super Over is also tied, match rules let you pick:

- **Another Super Over** (default on the scoring pad)
- **Most boundaries wins**
- **Leave as a tie** ({{fact:cricket-points.tieEach}} each)

With the Super Over switched off, the pad ends a tied score straight away as a tie.

## A washed-out match

Rain yields a **no result** unless Duckworth-Lewis-Stern (**DLS**) can decide the match:

- **DLS is off by default:** Interrupted matches with no finish become a no result.
- **With DLS on:** Set the minimum overs the chasing side must face; fewer overs than that still becomes a no result.

In both cases, a match marked **No result** pays **{{fact:cricket-points.noResultEach}}** to each side.

## What changes from format to format

- **Limited-overs formats ({{fact:cricket-points.limitedOversList}}):** Win {{fact:cricket-points.winWinner}}, tie {{fact:cricket-points.tieEach}} each, no result {{fact:cricket-points.noResultEach}} each.
- **Test matches:** Win pays {{fact:cricket-points.testWinWinner}} to {{fact:cricket-points.testWinLoser}}, tie pays {{fact:cricket-points.testTieEach}} each, and draw pays {{fact:cricket-points.testDrawEach}} each. An abandoned Test is booked as a **draw** (**{{fact:cricket-points.testAbandonedEach}}** each), never a no result.
- **Every other sport:** Cricket is the only one of the {{fact:cricket-points.sportCount}} sports with "tie" or "no result" in league rules — {{fact:cricket-points.withoutTieOrNoResultList}} book level matches as a draw instead (see [how standings points work](/blog/how-standings-points-work); an online chess league game marked *No result* earns neither side any points).

## Where you set it

Open your cricket division's **Fixtures** tab on the stage card:

- Select **Points** to customise win, loss, tie, and no-result points separately.
- Select **Match rules** to toggle the Super Over and DLS.

The picture shows cricket's **Points** editor with a separate line for ties and no results.

![The Points editor for a cricket stage with a line for a win, a loss, a tie and a no result](/help/blog/cricket-points-ties-no-results-1.webp "A cricket stage's Points editor pays a tie and a no result on lines of their own.")
