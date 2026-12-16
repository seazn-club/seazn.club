---
title: When is a tie settled by drawing lots?
description: Lots decide a tie only when every other check has failed. The draw is made once and kept, and some sports check the seeding before they reach it.
date: 2026-11-23
updated: 2026-12-16
author: Seazn
topic: tie-breaks
sports: all
help: divisions/settings
related: level-on-points-who-finishes-higher, three-way-tie-head-to-head, buchholz-and-sonneborn-berger, how-standings-points-work
examples: drawing-lots
---

**Quick answer:** **Drawing of lots** is always the final fallback in every sport's tie-break list — used only when two teams remain completely level on every rule above it. Seazn draws **once and stores the result**, so refreshing the table never flips a winner.

Below is a generic division ({{fact:drawing-lots.genericOrder}}), where Larks and Owls draw **{{fact:drawing-lots.larksOwlsDraw}}** and beat Wrens by the exact same score.

{{example:drawing-lots}}

## Reading the table

Larks and Owls match on **{{fact:drawing-lots.levelPoints}} points**, goal difference, goals scored, and head-to-head:

- **With lots at the end:** Separated on **{{fact:drawing-lots.lotsSplitBy}}** — putting **{{fact:drawing-lots.lotsFirst}}** first and **{{fact:drawing-lots.lotsSecond}}** second. *(This example uses a fixed seed so results are verifiable; real draws can place either side ahead. **{{fact:drawing-lots.lastPlace}}** stays **{{fact:drawing-lots.lastPlaceNumber}}** either way.)*
- **With seeding before lots (right column):** Separated on **{{fact:drawing-lots.seedingSplitBy}}** instead, putting higher-seeded **{{fact:drawing-lots.seedingFirst}}** ahead.

## Drawn once, and tied to that exact group

Seazn never re-rolls a draw on page refresh:

- **Stable order:** Drawn once the first time no check separates the group, then saved — **{{fact:drawing-lots.storedFirst}}** remains first on every reload.
- **Tied to the exact tied set:** If another team later becomes level with them (say Larks, Owls, and Wrens all draw every match), that three-team group gets a fresh draw of its own (**{{fact:drawing-lots.threeWayFirst}}** first, **{{fact:drawing-lots.threeWayLast}}** last).
- **Reproducible & dated:** Calculated deterministically from a stored stage seed and timestamped directly on the public table as *"Drawn by lots on \<date\>"*.

## When seeding sits before lots

**{{fact:drawing-lots.seedSportCount}} of {{fact:drawing-lots.sportCount}} sports** check **seeding** right before drawing lots: **{{fact:drawing-lots.seedSports}}**.

| Seeding situation | What decides the tie | Example outcome |
| --- | --- | --- |
| **Both seeded** | Lower seed number wins | Higher seed leads without a draw |
| **Only Owls seeded** | Split on **{{fact:drawing-lots.onlyOwlsSeededSplitBy}}** | **{{fact:drawing-lots.onlyOwlsSeededFirst}}** wins (even if lots favoured {{fact:drawing-lots.lotsFirst}}) |
| **Nobody seeded** | Falls through to **{{fact:drawing-lots.noSeedsSplitBy}}** | **{{fact:drawing-lots.noSeedsFirst}}** leads by lot |

## Final tie-break steps by sport

- **Football:** {{fact:drawing-lots.footballLastSteps}}.
- **Cricket:** {{fact:drawing-lots.cricketLastSteps}}.
- **Chess:** {{fact:drawing-lots.boardgameLastSteps}}.
- **Carrom:** {{fact:drawing-lots.carromLastSteps}}.
- **Generic division:** {{fact:drawing-lots.genericLastSteps}}.
- **Volleyball:** {{fact:drawing-lots.volleyballLastSteps}}.
- **Badminton:** {{fact:drawing-lots.badmintonLastSteps}}.
- **Table tennis:** {{fact:drawing-lots.tabletennisLastSteps}}.
- **Tennis:** {{fact:drawing-lots.tennisLastSteps}}.
- **Ice hockey:** {{fact:drawing-lots.icehockeyLastSteps}}.
- **Hockey:** {{fact:drawing-lots.hockeyLastSteps}}.

## Where you set it

Open your division's **Fixtures** tab -> **Tie-breaks** on the stage card. **Drawing of lots** stays locked as **always last** (and football lets you insert **Seeding** via **+ Add step**). Public tables print *"Tied with ..., order set by drawing of lots"* (plus the draw date) or *"order set by seeding"*. While the stage is being played, the teams the draw had to separate share a place on the table: they all read **=1** (or **=2**, and so on) in the order the draw gave, and the next team reads its own place. Once the stage is complete the table shows the real places the draw gave, 1, 2, 3, so the final table matches the champion and who qualified, and the note still says what set the order. Seeding into a later stage uses that order.

![The public standings table with a note under the first team: tied with the second team, order set by drawing of lots, drawn by lots on a date](/help/blog/when-lots-decide-a-tie-1.webp "Beside a team the draw put first, the public table says who it was tied with, that the order was set by drawing of lots, and when the lots were drawn. This picture is a separate run of the same case, so its draw can differ from the table's above.")
