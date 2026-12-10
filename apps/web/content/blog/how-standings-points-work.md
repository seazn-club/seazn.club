---
title: How do standings points work in each sport?
description: A win, a draw and a loss earn different points in different sports, and some sports rank their table by matches won instead.
date: 2026-11-20
updated: 2026-12-10
author: Seazn
topic: points
sports: all
help: divisions/settings
related: shootout-win-league-points, level-on-points-who-finishes-higher, why-matches-won-come-first
examples: standings-points
---

**Quick answer:** Every sport has its own default points for a win, draw, and loss. Most sports rank the table by total points, while volleyball, badminton, and tennis rank by **matches won** first.

The table below comes from real matches played across all {{fact:standings-points.sportCount}} sports.

{{example:standings-points}}

## Reading the table

Each sport's first row shows the default variant when you create a new division. Other variants with different point rules appear on their own rows with the variant in brackets.

For example, in football a win earns **{{fact:standings-points.footballWin}}** points, a draw earns **{{fact:standings-points.footballDraw}}**, and a loss earns **{{fact:standings-points.footballLoss}}**.

The last column shows what sorts the table first — usually points, or matches won in volleyball, badminton, and tennis. When a sport cannot end level, the "Each side when nobody wins" column marks it accordingly.

## What changes from sport to sport

### Points-based sports

- **Football:** Win {{fact:standings-points.footballWin}}, draw {{fact:standings-points.footballDraw}}, loss {{fact:standings-points.footballLoss}}.
- **Hockey (FIH outdoor):** Win {{fact:standings-points.hockeyWin}}, draw {{fact:standings-points.hockeyDraw}}. With the FIH shoot-out variant, a level match counts as a draw ({{fact:standings-points.hockeyFihshootoutDraw}} each) and the shoot-out winner takes a bonus point (**{{fact:standings-points.hockeyFihshootoutWinSo}}** to **{{fact:standings-points.hockeyFihshootoutLossSo}}**).
- **Cricket (T20):** Win {{fact:standings-points.cricketWin}}, tie {{fact:standings-points.cricketTie}}, no result {{fact:standings-points.cricketNoResult}}. Test matches can also end in a draw ({{fact:standings-points.cricketTestDraw}} each).
- **Chess:** Win {{fact:standings-points.boardgameWin}}, draw {{fact:standings-points.boardgameDraw}}, loss {{fact:standings-points.boardgameLoss}}.
- **Ice hockey (IIHF):** Regulation win {{fact:standings-points.icehockeyWin}}, regulation loss {{fact:standings-points.icehockeyLoss}}. Overtime or shoot-out win pays {{fact:standings-points.icehockeyWinOt}}, and the loser earns {{fact:standings-points.icehockeyLossOt}}.
- **Ice hockey (recreational):** Win {{fact:standings-points.icehockeyRecreationalWin}}, draw {{fact:standings-points.icehockeyRecreationalDraw}}, loss {{fact:standings-points.icehockeyRecreationalLoss}}.
- **Table tennis:** A 3-0 win earns {{fact:standings-points.tabletennisWin30}} ({{fact:standings-points.tabletennisLoss30}} for the loser). A 3-2 win earns {{fact:standings-points.tabletennisWin32}} ({{fact:standings-points.tabletennisLoss32}} for the loser).
- **Carrom:** Win {{fact:standings-points.carromWin}}, loss {{fact:standings-points.carromLoss}}.
- **Generic divisions:** The default score variant pays {{fact:standings-points.genericWin}} / {{fact:standings-points.genericDraw}} / {{fact:standings-points.genericLoss}}. The win/loss variant pays {{fact:standings-points.genericWinlossWin}} for a win and {{fact:standings-points.genericWinlossLoss}} for a loss (no draws).

### Matches-won sports

- **Volleyball (beach):** A 2-0 win earns {{fact:standings-points.volleyballWin20}} ({{fact:standings-points.volleyballLoss20}} for the loser). A 2-1 win earns {{fact:standings-points.volleyballWin21}} ({{fact:standings-points.volleyballLoss21}} for the loser).
- **Volleyball (indoor):** A 3-0 win earns {{fact:standings-points.volleyballIndoorWin30}} ({{fact:standings-points.volleyballIndoorLoss30}} for the loser). A 3-2 win earns {{fact:standings-points.volleyballIndoorWin32}} ({{fact:standings-points.volleyballIndoorLoss32}} for the loser).
- **Badminton:** A 2-0 win earns {{fact:standings-points.badmintonWin20}} ({{fact:standings-points.badmintonLoss20}} for the loser).
- **Tennis:** Win {{fact:standings-points.tennisWin}}, loss {{fact:standings-points.tennisLoss}}.

In short, football sorts by {{fact:standings-points.footballRankedBy}}, while volleyball ({{fact:standings-points.volleyballRankedBy}}), badminton ({{fact:standings-points.badmintonRankedBy}}), and tennis ({{fact:standings-points.tennisRankedBy}}) rank by matches won before looking at points.

## Where you set it

Every division starts on its sport's defaults. To customise points, open your division's **Fixtures** tab and select **Points**.

The picture below shows a football division set to {{fact:standings-points.footballWin}} for a win, {{fact:standings-points.footballDraw}} for a draw, and {{fact:standings-points.footballLoss}} for a loss.

![The Points editor in a new football division's rules, with a win of {{fact:standings-points.footballWin}}, a draw of {{fact:standings-points.footballDraw}} and a loss of {{fact:standings-points.footballLoss}}](/help/blog/how-standings-points-work-1.webp "A new football division starts on {{fact:standings-points.footballWin}} for a win, {{fact:standings-points.footballDraw}} for a draw and {{fact:standings-points.footballLoss}} for a loss, and the Points editor changes them.")
