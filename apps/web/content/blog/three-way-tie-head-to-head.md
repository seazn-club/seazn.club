---
title: Three teams are level: how does head-to-head work?
description: With three teams level, head-to-head becomes a small table among them, and whether it runs once or again can change who finishes first.
date: 2026-11-23
updated: 2026-12-10
author: Seazn
topic: tie-breaks
sports: all
help: sports/football
related: level-on-points-who-finishes-higher, when-lots-decide-a-tie, set-ratio-or-set-difference
examples: three-way-tie
---

**Quick answer:** When three teams finish level, **head-to-head** treats the matches among just those three as a mini-league. If one team separates on goals or points and leaves **two still tied**, your rules either **re-apply head-to-head** to those two (FIFA / UEFA default) or move straight on to overall goal difference.

The table below ranks the exact same six football results both ways:

- **Column 1 (Football default / UEFA / FIFA 2026 Article 13):** Runs head-to-head again on any remaining pair.
- **Column 2 (Single pass):** Runs head-to-head once, then falls back to overall league stats.

{{example:three-way-tie}}

## Reading the table

Hawks, Rockets, and Comets all finish on **{{fact:three-way-tie.levelPoints}} points** and beat each other in a circle:

- Rockets beat Hawks **{{fact:three-way-tie.rocketsBeatHawks}}**
- Hawks beat Comets **{{fact:three-way-tie.hawksBeatComets}}**
- Comets beat Rockets **{{fact:three-way-tie.cometsBeatRockets}}**

Inside that three-team mini-league, every side has **{{fact:three-way-tie.miniPoints}} points** and **{{fact:three-way-tie.miniGoalDifference}} goal difference**. Next comes mini-league goals scored: Comets scored **{{fact:three-way-tie.cometsMiniGoals}}** vs **{{fact:three-way-tie.hawksMiniGoals}}** for Hawks, so Comets finish **{{fact:three-way-tie.cometsPlaceOwn}}** (re-applied) / **{{fact:three-way-tie.cometsPlaceOnce}}** (single pass). Dynamos are clear on **{{fact:three-way-tie.dynamosPoints}} points** ({{fact:three-way-tie.dynamosPlaceOwn}} / {{fact:three-way-tie.dynamosPlaceOnce}}).

That leaves **Hawks and Rockets still tied** — and the two columns split:

| Rule choice | What settles Hawks vs Rockets | Resulting places |
| --- | --- | --- |
| **Re-apply head-to-head** | **{{fact:three-way-tie.ownSplitBy}}** (Rockets beat Hawks directly) | Rockets {{fact:three-way-tie.rocketsPlaceOwn}}, Hawks {{fact:three-way-tie.hawksPlaceOwn}} |
| **Single pass** | **{{fact:three-way-tie.onceSplitBy}}** overall ({{fact:three-way-tie.hawksGoalDifference}} vs {{fact:three-way-tie.rocketsGoalDifference}}) | Hawks {{fact:three-way-tie.hawksPlaceOnce}}, Rockets {{fact:three-way-tie.rocketsPlaceOnce}} |

## Why run head-to-head again

Once Comets are separated out, results against Comets say nothing about Hawks vs Rockets — those two are now a plain two-team tie, where their direct match is the natural decider. Removing that step sends both straight to full-league goal difference instead.

Pick which rule you want before kick-off, because switching it swaps first and second without changing a single score.

## Head-to-head waits for every match

Seazn never runs head-to-head while any game among the tied teams is still unplayed, because teams would be compared on unequal fixtures:

- **Most sports:** Skip head-to-head and fall through to the next check until all head-to-head matches finish.
- **{{fact:three-way-tie.partialScheduleSports}}:** Ranks the tied group by **{{fact:three-way-tie.partialScheduleOrder}}** while matches remain.

Say Hawks, Comets, and Rockets have each beaten Dynamos ({{fact:three-way-tie.partWayHawksResult}}, {{fact:three-way-tie.partWayCometsResult}}, {{fact:three-way-tie.partWayRocketsResult}}) without meeting each other yet. The table separates them by **{{fact:three-way-tie.partWaySplitBy}}** (**{{fact:three-way-tie.partWayOrder}}**) and displays *"{{fact:three-way-tie.partWayNote}}"* until their head-to-head games finish.

## How every sport handles three-way ties

Different rulebooks use different patterns — running once, re-applying on survivors, restarting per separated team, restricting to pairs only, or scoring mini-league points in chess:

- **Football:** {{fact:three-way-tie.footballThreeWay}}.
- **Cricket:** {{fact:three-way-tie.cricketThreeWay}}.
- **Chess:** {{fact:three-way-tie.boardgameThreeWay}}.
- **Carrom:** {{fact:three-way-tie.carromThreeWay}}.
- **Generic division:** {{fact:three-way-tie.genericThreeWay}}.
- **Volleyball:** {{fact:three-way-tie.volleyballThreeWay}}.
- **Badminton:** {{fact:three-way-tie.badmintonThreeWay}}.
- **Table tennis:** {{fact:three-way-tie.tabletennisThreeWay}}.
- **Tennis:** {{fact:three-way-tie.tennisThreeWay}}.
- **Ice hockey:** {{fact:three-way-tie.icehockeyThreeWay}}.
- **Hockey:** {{fact:three-way-tie.hockeyThreeWay}}.

When a rule says **two teams only**, a three-way tie skips straight past it — and if the next check separates one team and leaves two tied, head-to-head catches those two right away.

## Where you set it

Open your division's **Fixtures** tab and select **Tie-breaks** on the stage card:

- Use **Reset to** in football to choose **FIFA 2026**, **UEFA** (both re-apply head-to-head), or **Classic** (goal difference first).
- To run head-to-head once only, remove **"head-to-head re-applied"** before the stage starts (started stages show *"Locked: the stage has started"*).

Public tables note every tie-break split directly under each team (for example: *"Tied with Hawks — split on head-to-head"* and *"Tied with Hawks, Rockets — split on head-to-head scoring"*).

![The public standings table with a note under Comets: tied with Hawks and Rockets, split on head-to-head scoring](/help/blog/three-way-tie-head-to-head-1.webp "Tapping the marker beside Comets names the teams they were tied with and the check that split them.")
