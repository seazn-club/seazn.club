---
title: How is a round-robin schedule made, and what happens with an odd number of teams?
seoTitle: Round-robin schedules: what happens with an odd number of teams?
description: Every team meets every other once. With an odd number of teams one team rests each round, so the league needs one more round than each team has opponents.
date: 2026-11-23
updated: 2026-12-10
author: Seazn
topic: round-robin
sports: all
help: formats/league
related: groups-into-knockout, withdrawal-in-a-league, joining-a-league-late, how-standings-points-work
examples: round-robin-schedule
---

**Quick answer:** In a round robin, everyone plays everyone else once:

- **Even team count ({{fact:round-robin-schedule.evenFieldSize}} teams):** Plays in **{{fact:round-robin-schedule.evenRounds}} rounds** with {{fact:round-robin-schedule.evenMatchesPerRound}} matches per round and **no rest weeks** (**{{fact:round-robin-schedule.evenMatches}} matches** total).
- **Odd team count ({{fact:round-robin-schedule.fieldSize}} teams):** Needs **{{fact:round-robin-schedule.rounds}} rounds** — one more than each team's {{fact:round-robin-schedule.opponentsEach}} opponents — so every team rests once.

## How the circle method builds pairings

One seat stays fixed while every other team rotates one spot around the ring after each round. Because each rotation lines up fresh pairs, nobody ever meets twice until everyone has played everyone.

Below is a seeded **{{fact:round-robin-schedule.fieldSize}}-team** league with Round 1 drawn out:

{{example:round-robin-schedule}}

*(Seeds determine which round two teams meet in — never whether they meet.)*

## Odd vs even fields

The circle method needs an even number of slots, so an odd field places an **empty rest seat** at the fixed spot (`{{fact:round-robin-schedule.firstLegRoundOne}}` in Round 1, leaving one side resting each week over {{fact:round-robin-schedule.rounds}} rounds). Adding a {{fact:round-robin-schedule.evenFieldSize}}th team replaces that rest seat with an extra game each round and adds **no extra round**.

## Match counts & home/away balance

- **Match count:** In the **{{fact:round-robin-schedule.fieldSize}}-team** league, each team plays {{fact:round-robin-schedule.opponentsEach}} others (`{{fact:round-robin-schedule.matches}}` matches total, `{{fact:round-robin-schedule.matchesPerRound}}` per round).
- **Home vs away:** With {{fact:round-robin-schedule.fieldSize}} teams, everyone plays **{{fact:round-robin-schedule.homeEach}} home** and **{{fact:round-robin-schedule.awayEach}} away** cleanly. With {{fact:round-robin-schedule.evenFieldSize}} teams ({{fact:round-robin-schedule.evenOpponentsEach}} games), every side splits {{fact:round-robin-schedule.evenHomeFewest}} or {{fact:round-robin-schedule.evenHomeMost}} at home.
- **Double round robin:** Enabling a second leg flips home and away (`{{fact:round-robin-schedule.secondLegRoundOne}}`), giving **{{fact:round-robin-schedule.twoLegRounds}} rounds** and **{{fact:round-robin-schedule.twoLegMatches}} matches**.

## In every sport

Fixture generation works the same across all **{{fact:round-robin-schedule.sportCount}} sports** — only match points vary ([how standings points work](/blog/how-standings-points-work)).
