---
title: Set ratio or set difference: which does my sport use?
description: Set difference is sets won minus sets lost; set ratio is sets won divided by sets lost. The same results can rank players differently under each.
date: 2026-11-23
updated: 2026-12-10
author: Seazn
topic: tie-breaks
sports: all
help: sports/volleyball
related: level-on-points-who-finishes-higher, three-way-tie-head-to-head, why-matches-won-come-first
examples: set-ratio-or-difference
---

**Quick answer:** Both count sets (or games) won vs lost, yet they reward different things:

- **Set difference:** `sets won − sets lost` (measures net margin).
- **Set ratio:** `sets won ÷ sets lost` (measures win share per set played).

Each sport follows its own governing body — and switching from difference to ratio can flip who finishes higher from the exact same results.

Below is a badminton example (which uses set/game difference by default), with the last two columns comparing both methods. *(Badminton prints "Games won" and "Games lost" on its table — see why below.)*

{{example:set-ratio-or-difference}}

## Reading the table

Cy, Ana, and Ben each won **{{fact:set-ratio-or-difference.levelWins}} matches**.

- **Under badminton's own order (difference + head-to-head):**
  - Ben holds **{{fact:set-ratio-or-difference.benSetDifference}}** and finishes **{{fact:set-ratio-or-difference.benPlaceOwn}}**.
  - Cy (**{{fact:set-ratio-or-difference.cySetDifference}}**) and Ana (**{{fact:set-ratio-or-difference.anaSetDifference}}**) tie on difference, so their direct match ({{fact:set-ratio-or-difference.cyBeatAna}}) splits them on **{{fact:set-ratio-or-difference.ownSplitBy}}**: Cy **{{fact:set-ratio-or-difference.cyPlaceOwn}}**, Ana **{{fact:set-ratio-or-difference.anaPlaceOwn}}**.
- **Under set ratio instead:**
  - Ana's ratio (**{{fact:set-ratio-or-difference.anaSetRatio}}**) beats Cy's (**{{fact:set-ratio-or-difference.cySetRatio}}**), separating them on **{{fact:set-ratio-or-difference.ratioSplitBy}}** — flipping the order to Ana **{{fact:set-ratio-or-difference.anaPlaceRatio}}**, Cy **{{fact:set-ratio-or-difference.cyPlaceRatio}}**.
  - Ben ({{fact:set-ratio-or-difference.benSetRatio}}) stays **{{fact:set-ratio-or-difference.benPlaceRatio}}** and Dev finishes **{{fact:set-ratio-or-difference.devPlaceOwn}}** / **{{fact:set-ratio-or-difference.devPlaceRatio}}** under either rule.

## Why the two disagree

Cy and Ana share the exact same margin, but Ana dropped fewer sets getting there — so her win proportion per set played is higher. **Difference** ignores total sets played as long as the gap matches; **ratio** rewards dropping fewer sets.

Neither formula is universally "better" — Seazn simply follows each sport's official governing body.

## What each sport uses

- **BWF (badminton):** Matches won -> two-player head-to-head -> set difference -> point difference.
- **FIVB (volleyball):** Set and point ratios.
- **ITTF (table tennis):** Ratios calculated only among the tied players.
- **ATP (tennis round robins):** Checks matches won and matches played before set/game ratios.

Full default measures per sport:

- **Football:** {{fact:set-ratio-or-difference.footballMeasures}}.
- **Cricket:** {{fact:set-ratio-or-difference.cricketMeasures}}.
- **Chess:** {{fact:set-ratio-or-difference.boardgameMeasures}}.
- **Carrom:** {{fact:set-ratio-or-difference.carromMeasures}}.
- **Generic division:** {{fact:set-ratio-or-difference.genericMeasures}}.
- **Volleyball:** {{fact:set-ratio-or-difference.volleyballMeasures}}.
- **Badminton:** {{fact:set-ratio-or-difference.badmintonMeasures}}.
- **Table tennis:** {{fact:set-ratio-or-difference.tabletennisMeasures}}.
- **Tennis:** {{fact:set-ratio-or-difference.tennisMeasures}}.
- **Ice hockey:** {{fact:set-ratio-or-difference.icehockeyMeasures}}.
- **Hockey:** {{fact:set-ratio-or-difference.hockeyMeasures}}.

## Sets vs games across screens

**{{fact:set-ratio-or-difference.gameSports}}** score games while **{{fact:set-ratio-or-difference.setSports}}** score sets (carrom also counts boards, and tennis tracks both sets and games):

| Screen | What it displays |
| --- | --- |
| **Tie-breaks editor & stage card** | Sport's native term (e.g. **"{{fact:set-ratio-or-difference.editorDifference}}"** / **"{{fact:set-ratio-or-difference.editorRatio}}"** in badminton) |
| **Standings cascade & "split on" note** | Shared term across all set/game sports (**"{{fact:set-ratio-or-difference.standingsDifference}}"** / **"{{fact:set-ratio-or-difference.standingsRatio}}"**) |
| **Badminton public table columns** | *"Games won"* and *"Games lost"* |

## Where you set it

Open your division's **Fixtures** tab and select **Tie-breaks** on the stage card (editable before start). Public tables note separations directly below each tied row (e.g. *"split on set difference"* or *"split on set ratio"*).

![The Tie-breaks list of a started badminton stage: wins, game difference, point difference and drawing of lots, with a note that two players still level are split by their head-to-head result](/help/blog/set-ratio-or-set-difference-1.webp "In the organiser's editor a badminton stage names the step game difference, and notes that two players still level at any step are split by their match.")
