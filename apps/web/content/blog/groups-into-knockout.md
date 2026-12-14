---
title: How do teams go from the groups into the knockout?
description: The top teams of each group are seated in group order, winners first, then runners-up. Seazn keeps teams from one group apart in round one.
date: 2026-11-23
updated: 2026-12-14
author: Seazn
topic: groups
sports: all
help: divisions/groups-to-knockout
related: best-third-placed-teams, round-robin-schedule, knockout-seeds-and-byes, clinched-or-eliminated
examples: groups-into-knockout
---

**Quick answer:** Qualifying teams are seeded **group winners first, then runners-up** in group order (A, B, C...). In round one, the top seed faces the bottom seed while Seazn automatically shifts runners-up if needed so no two teams from the same group play each other right away.

## Dealing the groups

To balance strength across pools, seeded entrants snake down the groups and back again.

Here are **{{fact:groups-into-knockout.teams}} football teams** ({{fact:groups-into-knockout.signUpOrder}}) split into **{{fact:groups-into-knockout.groupCount}} groups of {{fact:groups-into-knockout.groupSize}}**, each playing a [round robin](/blog/round-robin-schedule).

{{example:groups-into-knockout}}

## Who advances, and in what order

The top **{{fact:groups-into-knockout.advance}}** from each group qualify (**{{fact:groups-into-knockout.qualifiers}} teams total**). Seeding follows group finish first, then group letter — never cross-group points or goal difference:

1. **Group winners:** {{fact:groups-into-knockout.winnersByGroup}}
2. **Runners-up:** {{fact:groups-into-knockout.runnersByGroup}}

Why ignore cross-group records? Teams in different pools never met, so comparing points across groups would penalise tougher groups. (In the example, cross-group records would rank winners {{fact:groups-into-knockout.winnersByRecord}} and runners-up {{fact:groups-into-knockout.runnersByRecord}} — ignored here, so **{{fact:groups-into-knockout.bestWinner}}** keeps **seat {{fact:groups-into-knockout.bestWinnerSeat}}**.) The only tie-break across neighbouring groups is a draw number if two same-place teams share an identical record.

## Filling the knockout bracket

A bracket holds a power of two slots (**{{fact:groups-into-knockout.bracketSize}}** here). Because **{{fact:groups-into-knockout.qualifiers}}** qualify, **{{fact:groups-into-knockout.byes}} byes** go to the top seeds: **{{fact:groups-into-knockout.straightThrough}}**.

Standard bracket pairing matches highest vs lowest (1 vs bottom, 2 vs second-bottom): **{{fact:groups-into-knockout.winnerMatch}}** pairs a winner with a runner-up, while byes give **{{fact:groups-into-knockout.runnerMatch}}**.

## Avoiding same-group rematches

Raw group order would pair **{{fact:groups-into-knockout.tableOrderMatch}}**, both from **{{fact:groups-into-knockout.tableOrderClashGroup}}** — an instant rematch.

How Seazn prevents it:

- **Winners hold their seats.**
- **Runners-up shift cleanly:** Seazn tries swaps in seat order until no group faces itself. Here **{{fact:groups-into-knockout.movedUp}}** steps up a seat and **{{fact:groups-into-knockout.movedDown}}** drops one, producing **{{fact:groups-into-knockout.drawnMatches}}**.
- **Clean 4-group draws need no move:** With four groups of two qualifiers each, standard order gives **{{fact:groups-into-knockout.fourGroupsRoundOne}}** (A1 = Group A winner, B2 = Group B runner-up) with zero clashes.
- **Unavoidable clashes refuse safely:** If no legal pairing avoids a rematch, Seazn alerts you rather than seeding a same-group clash.

### Reviewing before locking

When every group match has a result, press **Start the knockout** on the group stage card. It completes the groups and drafts the draw.

- A dot marks the Fixtures tab (**"{{fact:groups-into-knockout.proposalBadge}}"**), and the knockout shows **"{{fact:groups-into-knockout.proposalHeading}}"** with the bracket note *"{{fact:groups-into-knockout.drawNote}}"*.
- Nothing locks until you press **"{{fact:groups-into-knockout.confirmButton}}"** ({{fact:groups-into-knockout.confirmFinal}}).

## In every sport

Groups into knockout works identically across all **{{fact:groups-into-knockout.sportCount}} sports** — each sport ranks teams inside a group by its own rules, and feeding into the bracket stays identical.
