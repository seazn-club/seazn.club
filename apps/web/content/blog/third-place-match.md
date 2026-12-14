---
title: When is there a third-place match, and who shares third without one?
seoTitle: Third-place match: when is there one, and who shares third?
description: A knockout only separates its two beaten semi-finalists if they play each other. Without a third-place match, they share third.
date: 2026-11-23
updated: 2026-12-14
author: Seazn
topic: knockout
sports: all
help: formats/knockout
related: knockout-seeds-and-byes, what-is-a-plate, page-playoff-and-stepladder, withdrawal-in-a-knockout
examples: third-place-match
---

**Quick answer:** Because the two beaten semi-finalists never meet in a plain knockout, Seazn defaults to **Shared 3rd** (skipping 4th so the next player sits **{{fact:third-place-match.nextPlaceAfterShared}}**). Switching **Third place** to **Play-off match** adds one extra game whenever at least **{{fact:third-place-match.smallestPlayoffField}} players** enter.

{{example:third-place-match}}

## Shared 3rd vs Play-off match

| Setting | Bracket size | Who gets 3rd & 4th |
| --- | --- | --- |
| **Shared** (default) | {{fact:third-place-match.matchesShared}} matches | Both semi-final losers ({{fact:third-place-match.semiLoserA}} & {{fact:third-place-match.semiLoserB}}) share **{{fact:third-place-match.sharedPlace}}** (no 4th; next is **{{fact:third-place-match.nextPlaceAfterShared}}**) |
| **Play-off match** | {{fact:third-place-match.matchesPlayoff}} matches | Played result separates them (**{{fact:third-place-match.playoffWinner}}** finishes **{{fact:third-place-match.playoffWinnerPlace}}**, **{{fact:third-place-match.playoffLoser}}** finishes **{{fact:third-place-match.playoffLoserPlace}}**) |

*(Note: only players who lose a semi-final on court/pitch advance to the 3rd-place match; forfeit, withdrawal, or retirement eliminates immediately. Quarter-final losers stay separated by seed.)*

## Why a small bracket cannot have one

With 3 players, one gets a round-1 bye straight into the final, leaving only **one** beaten semi-finalist and nobody to play for 3rd. Below {{fact:third-place-match.smallestPlayoffField}} entrants, the option is disabled.

## Where you set it

Open **Match rules** on your knockout stage card and choose **Third place**: **Shared** or **Play-off match**. It is saved as soon as you pick. If withdrawals drop the draw below {{fact:third-place-match.smallestPlayoffField}} before starting, Seazn warns *"{{fact:third-place-match.tooFewMessage}}"* with a **Use Shared** shortcut before allowing start — identical across all **{{fact:third-place-match.sportCount}} sports**.
