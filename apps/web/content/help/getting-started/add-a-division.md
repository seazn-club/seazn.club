---
title: Add a division
description: A division is one draw inside your competition, with its own sport, entrants and format. Four steps build it.
order: 3
related: getting-started/add-entrants, entrants/kinds, divisions/settings, divisions/archive
---

A **division** is a single draw inside your competition: "Men's A", "U14 Mixed" or "Office Ping-Pong". Each one has one sport, one kind of entrant and one format. The sport is fixed once you create the division, but the format can change until scoring starts, so you can set one up and change your mind about how it is played.

## Open the builder

On the **Competition created** panel, press **Add division**. Later, open the competition and press **+ Add division**. The **New division** page names your competition and shows four steps: **Who plays**, **Format**, **Division rules** and **Review**. Press **Next** to move on and **Back** to return.

## Who plays

![The Who plays step with a Division name field, five sport tiles, the Entrants are choice and the Category buttons.](/help/getting-started/division-builder-who-plays.webp "The Who plays step on a new division")

1. Type the **Division name**. No two divisions of one competition can share a name; capitals and spaces at either end make no difference, and an archived division does not count. If the name is taken, **Create division** brings you back here with a line such as "This competition already has a division called “Men's A”." and **Open it**, which goes to that division.
2. Choose the **Sport**. The first five tiles are shown, and **Show 6 more sports** opens the rest. A new organisation starts with Football, Cricket, Badminton, Tennis and Table tennis, with Football chosen. After that, the sport you used last moves to the front and is already chosen. Chess has two tiles: **Over the board**, for players who meet at a venue, and **Online**, played on Seazn's board with a Lichess account. See [Online Chess](/help/sports/chess). "The sport can't change after you create the division." For chess, that includes online or over the board.
3. Choose who plays under **Entrants are**. The choices depend on the sport. See [teams, individuals and pairs](/help/entrants/kinds). You can change them later on the **Entrants** tab.
4. Pick a **Category**: **Open**, **Men's**, **Women's** or **Mixed**. The age line starts as **Open to all ages**.

## Format

The step starts with a plan for your numbers. It asks for **Entrants**, **Courts**, **Match length (minutes)** and **Hours**, and uses them for the estimates. The second box is named for the sport: **Courts**, **Pitches**, **Tables**, **Boards** or **Rinks**. The match length is saved with the schedule; entrants and hours are not saved. The number of courts is not saved either, and books nothing: you pick courts under **Schedule** on the **Division rules** step. The one exception is an **Americano** or a **Mexicano**, whose draw uses up to that many courts, as many as its players can fill. The **Entrants** box takes up to the lower of your plan's limit for this competition and the most the picked format can start. A number typed above that is cut to it, and a line under the box says which limit applied and what comes next: Pro, an [Event Pass](/help/billing/event-pass), or a message to us when neither is left.

Below it, **Suggested formats** lists formats with the matches and the time each one needs for your numbers. For 16 entrants in badminton it starts with **Knockout**, then **Qualifying + Main draw**, **Knockout + Plate**, **Swiss** and **Double elimination**, and a button shows 12 more. For a team sport, or once you choose **Teams** under **Entrants are**, **League** is always among the formats shown before that button. A format whose matches need more than your **Hours** says so on its card, for example "over your 4 hours". It is a warning, so you can still pick it. **How this works →** and **Show example fixtures** sit below the list. The [format guides](/help/formats) explain each format. A knockout also asks how **Third place** is decided: **Shared** or **Play-off match**. A double elimination asks about the **Grand final**: **Reset if needed** or **Single match**. It opens at **Reset if needed**, and you can change it on the stage card until the first grand final has a result. **Groups → Super groups → Knockout** needs at least 12 entrants: groups of about four, the top two of each into two super groups, then semi-finals and a final.

The picked format's card ends with a line about how many teams or players the division can hold, so you see the limit before you reach it. A place is one team, one pair or one player, whatever the size of its squad. On Community the line names both limits: "Community: up to {{plan:entrants.per_division.max:community}} teams or players · Pro: up to" and then the lower of Pro's {{plan:entrants.per_division.max:pro}} and the most entrants that format can start. A format that carries the **Pro** badge is not part of your plan, so its line names no plan. Americano, Mexicano and Ladder are those formats: an Americano or a Mexicano says "Up to 32 entrants", and a Ladder has no maximum, so its card shows no line at all. On Pro the line says "Up to" and the lower of {{plan:entrants.per_division.max:pro}} and the format's own maximum, and in a competition with an [Event Pass](/help/billing/event-pass) the lower of {{plan:entrants.per_division.max:event_pass}} and the format's maximum. A format with no maximum shows the plan's figure alone, and a division whose limit was set for your organisation shows that limit. On an Online Chess division the line never states more than {{online:largest}} entrants, the largest Online Chess size. The plan's limit is checked as entrants are added, and the format's maximum when you start the division.

Fixtures are drawn later, from the division itself, so nothing is generated yet.

## Division rules

The variant and the match rules decide how a match is scored. They start from the sport's defaults. A badminton division, for example, offers **BWF 3×21**, **BWF 3×15** and **Short (11 points)**. A **Schedule** section is optional: **Set now** takes a start, an end and the courts to use, or you can leave it for the schedule board. Under **Pick courts**, search for a venue or a court, open the venue and press each court you want. A court that does not exist yet is added with **+ Add court** inside the opened venue. [Scheduling constraints](/help/scheduling/constraints) describes the picker. If your organisation can use only one court at a time, the picker stops at one and says **Limit reached: this organisation can pick up to 1.**

## Review

**What this makes** shows an estimate, such as 15 matches in 4 rounds for 16 entrants on 2 courts. You add the real entrants after you create the division. When the time is more than your **Hours**, a line above the stages says "Over your 4 hours". Each choice has an **Edit** button and a note about where to change it later. Press **Create division**. The button reads **Creating division and format…**, then **Opening division…**. The division and its format are saved together: if either is refused, neither is made.

You land on the division's **Fixtures** tab. The stage is **Pending** with a **Generate fixtures** button (**Draw round 1** on a Swiss). A knockout adds "Needs at least 4 entrants". **Start tournament** appears once there are matches. Next: [add entrants](/help/getting-started/add-entrants).

## Limits

A division needs room on your plan:

| What | Community | Event Pass | Pro |
|---|---|---|---|
| Divisions in one competition | {{plan:divisions.per_competition.max:community}} | {{plan:divisions.per_competition.max:event_pass}} | {{plan:divisions.per_competition.max:pro}} |
| Teams or players per division | {{plan:entrants.per_division.max:community}} | {{plan:entrants.per_division.max:event_pass}} | {{plan:entrants.per_division.max:pro}} |

An [Event Pass](/help/billing/event-pass) lifts one competition.

On a plan with a division limit, the competition page's header shows how many you use, for example "2 of {{plan:divisions.per_competition.max:community}} divisions" on Community. When the competition is full, **+ Add division** is greyed out and a note under **Divisions** says "Division limit reached: your plan allows {{plan:divisions.per_competition.max:community}} per competition." If you open the builder anyway, you can reach **Review**. A panel there says "Adding another division needs a bigger plan." and **Create division** does not create it. On a competition that is **completed** or **archived**, a division is refused with "This competition is finished, so no new divisions can be added to it." Archiving a division gives its place back only if nothing was scored in it: see [archive and delete](/help/divisions/archive).

> **Example**
> On Community you add divisions to **Spring Open**, and each one is created until the competition is full. Once the competition is full, **+ Add division** is greyed out. If you open the builder from its address and press **Create division**, the **Review** step shows "Adding another division needs a bigger plan." and no further division appears.

## Change it later

The format can change until scoring starts, from **Format** on the **Division rules** card of the **Fixtures** tab. The Review step says the same: "Later: Fixtures › Division rules › Format, until scoring starts." After a match has started, that card is folded into a **Division rules** button in the tab's filter bar, and its **Format** button is locked: "Format is locked once scoring starts." See [a division's life](/help/divisions/lifecycle) for what locks and when, and [division settings](/help/divisions/settings) for the **Settings** tab.
