---
title: What is net run rate, and what happens to it after a forfeit?
description: Net run rate is runs per over scored minus runs per over conceded. A side bowled out counts its full overs, and a forfeit charges the defaulter alone.
date: 2026-11-23
updated: 2026-12-10
author: Seazn
topic: tie-breaks
sports: cricket
help: sports/cricket
related: level-on-points-who-finishes-higher, cricket-points-ties-no-results, forfeits-and-walkovers-by-sport
examples: net-run-rate
---

**Quick answer:** **Net run rate (NRR)** equals **runs scored per over batted minus runs conceded per over bowled** across the tournament. A team bowled out early counts as facing its **full innings overs**, and a walkover charges **only the defaulting team**.

*(NRR is cricket-only — no other sport in Seazn uses it.)*

Below is a three-team T20 league: Tigers chase down Lions cleanly, Bears beat Tigers, and then Bears forfeit against Lions. All three finish on one win, so NRR decides every spot.

{{example:net-run-rate}}

## How the rate is calculated

Seazn totals all runs and overs across matches first, then divides once (`total runs for ÷ total overs faced − total runs against ÷ total overs bowled`). For instance, Tigers faced **{{fact:net-run-rate.tigersOversFaced}} overs** overall for an NRR of **{{fact:net-run-rate.tigersNetRunRate}}**.

Scores print as `runs`, then wickets lost (if not all out), then overs in brackets:

- **Match 1 ({{fact:net-run-rate.tigersBeatLions}}):** Lions bowled out for **{{fact:net-run-rate.lionsRunsInTheirMatch}}** in **{{fact:net-run-rate.lionsOversLasted}} overs**; Tigers chased it in **{{fact:net-run-rate.tigersChaseOvers}} overs**.
- **Match 2 ({{fact:net-run-rate.bearsBeatTigers}}):** Bears batted their full overs, then bowled Tigers out early.

## Why "all out" counts full overs

Per ICC T20 playing conditions (used across all Seazn limited-overs cricket):

| How innings ended | Overs counted for NRR | Why |
| --- | --- | --- |
| **Bowled out early** (e.g. Lions in {{fact:net-run-rate.lionsOversLasted}}) | Full **{{fact:net-run-rate.inningsOvers}}** overs ({{fact:net-run-rate.lionsOversInTheirMatch}} for both batting and bowling) | Stops a quick collapse from inflating run rate and credits the bowling side |
| **Won a chase with overs left** (Tigers) | Actual **{{fact:net-run-rate.tigersChaseOvers}}** overs batted | Rewards chasing faster |

## What a forfeit does to NRR

Because no balls were bowled, Seazn protects the innocent side and penalises only the team that failed to turn up:

- **Defaulting team (Bears):** Charged a full **{{fact:net-run-rate.walkoverOversCharged}} overs** for **{{fact:net-run-rate.walkoverRunsCharged}} runs** on offense (`{{fact:net-run-rate.bearsOversInTheirMatch}}` played + `{{fact:net-run-rate.walkoverOversCharged}}` forfeit = **{{fact:net-run-rate.bearsOversFaced}} overs faced** -> **{{fact:net-run-rate.bearsNetRunRate}} NRR**). Their bowling figures are untouched.
- **Side awarded the walkover (Lions):** Gains **{{fact:net-run-rate.walkoverOversToLions}} overs** and zero runs on NRR (rate stays **{{fact:net-run-rate.lionsNetRunRate}}**, overs stay **{{fact:net-run-rate.lionsOversFaced}}**), while taking the **{{fact:net-run-rate.lionsPoints}} points** for **{{fact:net-run-rate.levelWins}}** win.

*(Test cricket has no fixed overs limit, so forfeits in Tests count points/results only and stay out of NRR.)*

## Where NRR sits in cricket standings

Cricket ranks by points first, then **{{fact:net-run-rate.cricketOrder}}** — putting NRR at **step {{fact:net-run-rate.netRunRateStep}}**. With all three teams on **{{fact:net-run-rate.levelPoints}} points** and **{{fact:net-run-rate.levelWins}} win**, NRR alone ranks them: **{{fact:net-run-rate.tigersPlace}}** Tigers ({{fact:net-run-rate.tigersNetRunRate}}), **{{fact:net-run-rate.bearsPlace}}** Bears ({{fact:net-run-rate.bearsNetRunRate}}), and **{{fact:net-run-rate.lionsPlace}}** Lions ({{fact:net-run-rate.lionsNetRunRate}}).

## Where you see and set it

NRR calculates automatically in every cricket league — shown in the public table's **NRR** column (with forfeited fixtures marked `"w/o"`). Check or edit the tie-break order on your stage's **Tie-breaks** button on the **Fixtures** tab until the stage begins.

![A started cricket stage's Tie-breaks list: points, wins, net run rate, head-to-head, seeding and drawing of lots, under the note that the stage has started](/help/blog/net-run-rate-explained-1.webp "A cricket stage lists net run rate after points and wins; once the stage has started its card reads Locked: the stage has started.")
