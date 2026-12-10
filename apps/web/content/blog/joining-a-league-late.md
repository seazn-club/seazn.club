---
title: Can a team join a league after it has started?
description: A team added to a running league plays one catch-up match against every team, in a rest round where one is still to come, or in a new round after the last.
date: 2026-11-23
updated: 2026-12-10
author: Seazn
topic: round-robin
sports: all
help: divisions/lifecycle
related: round-robin-schedule, withdrawal-in-a-league, joining-or-leaving-a-swiss, clinched-or-eliminated
examples: joining-a-league-late
---

**Quick answer:** Yes — any time before the league is marked complete. Rather than redrawing played rounds, Seazn leaves existing results untouched and assigns the newcomer **one catch-up match against every existing team**:

- **Unstarted rest rounds first** (for teams that have a rest round still ahead)
- **New rounds appended at the end** (for teams whose rest round has already started)

## The example

Starting with **{{fact:joining-a-league-late.teams}} football teams** ({{fact:joining-a-league-late.signUpOrder}}) over **{{fact:joining-a-league-late.lastRound}} rounds**, **{{fact:joining-a-league-late.playedRounds}} rounds** have finished when **{{fact:joining-a-league-late.newcomer}}** join. Here are the **{{fact:joining-a-league-late.owed}} matches** added for them:

{{example:joining-a-league-late}}

## How Seazn schedules the catch-up games

Because every team must meet all {{fact:joining-a-league-late.teams}} rivals once to stay comparable in standings:

1. **Unused rest weeks first:** Any round where an opponent was scheduled to sit out — and **no match in that round has started yet** — gets filled cleanly (**{{fact:joining-a-league-late.restOpponents}}** in rounds **{{fact:joining-a-league-late.restRounds}}**). Nobody plays twice in a round.
2. **New rounds at the end:** Opponents whose rest round has already begun play **{{fact:joining-a-league-late.newcomer}}** in appended rounds (**{{fact:joining-a-league-late.newRounds}}**, extending the league to **round {{fact:joining-a-league-late.lastRoundAfter}}** because {{fact:joining-a-league-late.appended}} of {{fact:joining-a-league-late.owed}} matches needed fresh weeks).

No existing round changes, and the newcomer ends with balanced **{{fact:joining-a-league-late.homeGames}} home** and **{{fact:joining-a-league-late.awayGames}} away** fixtures.

## What Seazn tells you & pending arrivals

- **Organiser summary:** Reports *"{{fact:joining-a-league-late.noticeCatchUp}}"*, *"{{fact:joining-a-league-late.noticeUnscheduled}}"*, and *"{{fact:joining-a-league-late.noticeOpponents}}"*.
- **Waitlist / registration / CSV additions:** Wait in *"{{fact:joining-a-league-late.waitingTitle}}"* until you click **"{{fact:joining-a-league-late.addToTable}}"** — or **"{{fact:joining-a-league-late.rebuildButton}}"** (*"{{fact:joining-a-league-late.rebuildOffered}}"*) if zero matches have started yet.
- **Completed leagues:** Adding is locked (*"{{fact:joining-a-league-late.lockedNote}}"*; forced additions return *"{{fact:joining-a-league-late.finishedRefusal}}"*). Until completed, even a league whose last match just finished can still add a team.

*(If a team withdraws instead, see [what happens after a league withdrawal](/blog/withdrawal-in-a-league).)*

## In every sport

Late catch-up scheduling works identically across all **{{fact:joining-a-league-late.sportCount}} sports**.
