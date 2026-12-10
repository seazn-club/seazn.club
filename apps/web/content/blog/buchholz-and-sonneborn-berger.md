---
title: What are Buchholz and Sonneborn-Berger, and why do they decide Swiss ties?
seoTitle: Buchholz and Sonneborn-Berger: why do they decide Swiss ties?
description: In a Swiss, level players often never met. Buchholz adds up the scores of their opponents, and Sonneborn-Berger weighs those scores by the result.
date: 2026-11-23
updated: 2026-12-10
author: Seazn
topic: tie-breaks
sports: all
help: sports/chess
related: level-on-points-who-finishes-higher, how-swiss-pairing-works, when-lots-decide-a-tie
examples: buchholz-sonneborn-berger, buchholz-bye
---

**Quick answer:** In a Swiss event, tied players often have not played each other — so **Buchholz** measures how strong your opponents were overall, and **Sonneborn-Berger** rewards who you actually beat or held to a draw.

Below is a {{fact:buchholz-sonneborn-berger.players}}-player, {{fact:buchholz-sonneborn-berger.rounds}}-round chess Swiss example (hand-paired and scored cleanly; live events pair rounds automatically).

{{example:buchholz-sonneborn-berger}}

## The three tie-break figures

- **Buchholz:** Sum of the final scores of all opponents you faced. Stronger opponents give a higher total.
- **Buchholz Cut-1:** Same sum with your lowest-scoring opponent dropped, so one outlier does not skew your total.
- **Sonneborn-Berger:** Sum of the full final scores of opponents you **beat**, plus **half** the scores of opponents you **drew** with (0 for losses).

All three follow FIDE tie-break rules and match point values (win = 1, draw = 0.5, loss = 0).

## Reading the example table

Dev leads outright on **{{fact:buchholz-sonneborn-berger.devPoints}} points**, leaving **Ana, Cy, and Ben tied on {{fact:buchholz-sonneborn-berger.anaPoints}}**:

1. **Buchholz Cut-1 separates Ana first:** Ana has **{{fact:buchholz-sonneborn-berger.anaCut1}}** vs **{{fact:buchholz-sonneborn-berger.cyCut1}}** (Cy) and **{{fact:buchholz-sonneborn-berger.benCut1}}** (Ben), so Ana takes **{{fact:buchholz-sonneborn-berger.anaPlace}}**.
2. **Buchholz still leaves Cy & Ben tied:** Both hold **{{fact:buchholz-sonneborn-berger.cyCut1}} / {{fact:buchholz-sonneborn-berger.cyBuchholz}}** and **{{fact:buchholz-sonneborn-berger.benCut1}} / {{fact:buchholz-sonneborn-berger.benBuchholz}}**.
3. **Sonneborn-Berger splits them:**
   - **Ben ({{fact:buchholz-sonneborn-berger.benSonnebornBerger}}):** Games read {{fact:buchholz-sonneborn-berger.benGames}} (wins vs {{fact:buchholz-sonneborn-berger.evePlace}} Eve and {{fact:buchholz-sonneborn-berger.fayPlace}} Fay add only **{{fact:buchholz-sonneborn-berger.benWinsAdd}}**).
   - **Cy ({{fact:buchholz-sonneborn-berger.cySonnebornBerger}}):** Games read {{fact:buchholz-sonneborn-berger.cyGames}} (the draw with Ana alone adds **{{fact:buchholz-sonneborn-berger.cyDrawAnaAdds}}**, half of Ana's {{fact:buchholz-sonneborn-berger.anaPoints}} points).
   - **Result:** Cy finishes **{{fact:buchholz-sonneborn-berger.cyPlace}}** and Ben **{{fact:buchholz-sonneborn-berger.benPlace}}**.

## How a bye counts in Buchholz

With an odd number of players, one player sits out each round with a **bye** (which scores as a win for the player, per FIDE C.07 Art. 16.4).

Because a bye has no real opponent, Buchholz counts it against an imaginary opponent equal to **the player's own final score — capped at one draw per round** ({{fact:buchholz-bye.dummyCap}} max over {{fact:buchholz-bye.rounds}} rounds). Dropping byes instead would unfairly shrink the sum for anyone who sat out.

{{example:buchholz-bye}}

In this {{fact:buchholz-bye.players}}-player, {{fact:buchholz-bye.rounds}}-round bye example:

- **Cy vs Dev (both on {{fact:buchholz-bye.cyPoints}} pts with a bye):** Their byes count identically at their own score, so their real games ({{fact:buchholz-bye.cyGames}} for Cy vs {{fact:buchholz-bye.devGames}} for Dev) decide Buchholz Cut-1 (**{{fact:buchholz-bye.cyCut1}}** vs **{{fact:buchholz-bye.devCut1}}**): Cy finishes **{{fact:buchholz-bye.cyPlace}}**, Dev **{{fact:buchholz-bye.devPlace}}**.
- **Cap in action:** **{{fact:buchholz-bye.cappedPlayer}}** also had a bye and finished on **{{fact:buchholz-bye.cappedPoints}}**, above the cap. The dummy opponent counts as **{{fact:buchholz-bye.dummyCap}}** rather than {{fact:buchholz-bye.cappedPoints}} — giving **{{fact:buchholz-bye.cappedBuchholz}}** instead of **{{fact:buchholz-bye.uncappedBuchholz}}**.

## Why chess checks them first

After points, chess uses: {{fact:buchholz-sonneborn-berger.boardgameSwissOrder}}. Since chess games carry no goals or set margins, opponent strength is the fairest first measure.

## Each sport's Swiss tie-break order

- **Football:** {{fact:buchholz-sonneborn-berger.footballSwissOrder}}.
- **Cricket:** {{fact:buchholz-sonneborn-berger.cricketSwissOrder}}.
- **Chess:** {{fact:buchholz-sonneborn-berger.boardgameSwissOrder}}.
- **Carrom:** {{fact:buchholz-sonneborn-berger.carromSwissOrder}}.
- **Generic division:** {{fact:buchholz-sonneborn-berger.genericSwissOrder}}.
- **Volleyball:** {{fact:buchholz-sonneborn-berger.volleyballSwissOrder}}.
- **Badminton:** {{fact:buchholz-sonneborn-berger.badmintonSwissOrder}}.
- **Table tennis:** {{fact:buchholz-sonneborn-berger.tabletennisSwissOrder}}.
- **Tennis:** {{fact:buchholz-sonneborn-berger.tennisSwissOrder}}.
- **Ice hockey:** {{fact:buchholz-sonneborn-berger.icehockeySwissOrder}}.
- **Hockey:** {{fact:buchholz-sonneborn-berger.hockeySwissOrder}}.

## Where you set it

Check your stage's **Tie-breaks** button on the **Fixtures** tab (editable until the stage begins). On **Standings**, the table displays each metric column and notes separations directly beside tied players (such as *"Tied with ... — split on Buchholz Cut-1"*).

![The Tie-breaks list of a started chess Swiss stage: points, Buchholz Cut-1, Buchholz, Sonneborn-Berger, direct encounter, wins and drawing of lots](/help/blog/buchholz-and-sonneborn-berger-1.webp "A chess Swiss stage lists Buchholz Cut-1, Buchholz and Sonneborn-Berger straight after points.")
