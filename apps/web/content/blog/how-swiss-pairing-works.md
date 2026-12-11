---
title: How does a Swiss tournament decide who plays whom?
description: Each round pairs players on the same score, never twice against the same opponent, and moves as few players as it can to a neighbouring score.
date: 2026-11-23
updated: 2026-12-10
author: Seazn
topic: swiss
sports: all
help: formats/swiss
related: swiss-chess-bye, joining-or-leaving-a-swiss, knockout-seeds-and-byes
examples: swiss-pairing
---

**Quick answer:** Every Swiss round pairs players on the same score without repeating an earlier opponent. When a score group cannot pair cleanly inside itself, as few players as possible float to an adjacent score.

Nobody is eliminated, and after a few rounds the leaders naturally meet each other.

## Why pair by score

A round robin is the fairest format because everyone plays everyone, but it needs almost as many rounds as there are players. A Swiss reaches a clear ranking in far fewer rounds:

- Winners keep meeting winners, separating the leaders quickly.
- Players who lose early face opponents on similar scores for closer games.

Below is a small chess Swiss with {{fact:swiss-pairing.playerCount}} players over {{fact:swiss-pairing.roundCount}} rounds (seeds follow each name).

{{example:swiss-pairing}}

## Reading the example

Round 1 has no scores yet, so seeds decide the pairings. The top half plays the bottom half: seed 1 meets the highest player in the lower half on board 1, keeping top seeds apart early just like a knockout bracket.

After round 1:

- **Top board:** {{fact:swiss-pairing.r2TopPair}} both lead on {{fact:swiss-pairing.r2TopScore}}, so they meet in round 2.
- **Unavoidable floats:** {{fact:swiss-pairing.r1DrawPair}} are the only players on {{fact:swiss-pairing.r1DrawScore}}, and they already drew in round 1. Because they cannot meet twice, each floats to face a player from the score below.

The diagram under the table highlights those two floating boards in round 2.

## Top against bottom, or neighbours

Inside any score group, there are two ways to order pairings once players are lined up best first:

| Pairing style | How opponents meet | Where Seazn uses it |
| --- | --- | --- |
| **Top vs bottom** | Top half plays lower half (#1 vs first of lower half) | Plain Swiss round 1 (default) and plain Swiss round 2+ (by seed) |
| **Neighbours** | #1 plays #2, #3 plays #4 | Optional for plain Swiss round 1; default from round 2 in **Swiss Playoff** and **Swiss Knockout** (by tie-break order) |

In a plain Swiss, you can choose **Top vs bottom** or **Neighbours** only before round 1.

## The rules behind each pairing

- **No rematches:** You never meet the same opponent twice in the same stage.
- **Minimal floats, from top to bottom:** Score groups are paired highest score first, so the group above is settled first even if that leaves more floats lower down.
- **Two-round float history:** When choosing who floats down, Seazn avoids a player who moved down in the previous round, and avoids seating them against one who moved up in the previous round. It then runs the same two checks for the round before that. A bye counts as moving down, and so does a win without playing. Any move three or more rounds back counts for nothing.
- **Look-ahead for later rounds:** When a Swiss runs for more rounds than half the player count, Seazn prefers pairings that keep future rounds legally pairable.
- **All or nothing:** If no legal full-round pairing exists, the round is refused as a whole rather than half-seated.
- **Unseeded draw:** Round 1 places seeded players first and shuffles unseeded players with a stage-fixed draw (re-pairing gives the same matchups, and early sign-up gives no edge).

## Chess and the other sports

Swiss pairing runs the same way across all {{fact:swiss-pairing.sportCount}} sports.

Chess adds **colour balance** so nobody gets stuck playing Black or White repeatedly:

- Nobody plays more than two extra games with one colour over the whole stage, or the same colour three times in a row.
- **Final-round exception:** Leaders (over half the maximum score) can ignore the colour rule in the last round if needed so two title contenders are not kept apart.
- In round 1, a lot picks White or Black for board 1's higher seed, and colours alternate down the boards.
