---
title: Can a player join or leave a Swiss tournament after round one?
description: Yes. A late player scores nothing for the rounds they missed, and a player who leaves keeps their results while later rounds are paired without them.
date: 2026-11-23
updated: 2026-12-10
author: Seazn
topic: swiss
sports: all
help: divisions/lifecycle
related: how-swiss-pairing-works, swiss-chess-bye, knockout-seeds-and-byes
examples: swiss-late-and-withdraw
---

**Quick answer:** Yes — because a Swiss pairs **one round at a time**, players can join late or leave early without breaking the draw:

- **Late entry:** Scores **0** for missed rounds and joins pairing from their first available round.
- **Withdrawal:** Keeps played results; any already-paired opponent wins without playing, and future rounds leave the withdrawn player out.

Below is a **{{fact:swiss-late-and-withdraw.roundCount}}-round chess Swiss** starting with **{{fact:swiss-late-and-withdraw.playerCount}} players**, where **{{fact:swiss-late-and-withdraw.leaverName}}** leaves after round **{{fact:swiss-late-and-withdraw.leaverRound}}** is paired and **{{fact:swiss-late-and-withdraw.lateName}}** joins from round **{{fact:swiss-late-and-withdraw.lateFirstRound}}**.

{{example:swiss-late-and-withdraw}}

## Joining late

**{{fact:swiss-late-and-withdraw.lateName}}** missed **{{fact:swiss-late-and-withdraw.lateMissedRounds}} rounds**, so they start on **{{fact:swiss-late-and-withdraw.lateScoreBeforeFirst}} points** (following FIDE rules so missed rounds never give free points over players who competed). Missed rounds count as unplayed in Buchholz/Sonneborn-Berger tie-breaks.

### Which round a latecomer enters

| Current round state | Organiser adds player manually | Auto entry (paid signup, waitlist, CSV) |
| --- | --- | --- |
| **No game started yet** | Re-pairs the current round cleanly with the newcomer | Joins next round |
| **Started, with a bye** | Seats newcomer vs the player holding the bye | Joins next round |
| **Started, no bye left** | Joins next round | Joins next round |

*(Once the last round starts with no bye open, Seazn displays *"The last round has started, so there is no round left to join."* and offers **"Add a round"** -> *"Add the player again to seat them in it"*. Finished Swiss stages lock **Entrants** with *"no one new can be added"*.)*

## Leaving early

- **Played results stand:** **{{fact:swiss-late-and-withdraw.leaverName}}** keeps round 1 (**{{fact:swiss-late-and-withdraw.leaverTotal}} points**) and remains on Standings tagged as withdrawn — preserving opponents' scores and tie-breaks.
- **Published pairing:** **{{fact:swiss-late-and-withdraw.walkoverWinner}}** keeps the matchup and wins without playing (nothing is re-paired).
- **Next rounds:** Paired cleanly with the **{{fact:swiss-late-and-withdraw.regularsAfterLeaving}} remaining players** + **{{fact:swiss-late-and-withdraw.lateName}}** (**{{fact:swiss-late-and-withdraw.fieldAfterLeaving}} players** total).

## In every sport

These join/leave rules work identically across all **{{fact:swiss-late-and-withdraw.sportCount}} sports** (with forfeit wins paying each sport's win value).
