---
title: Setting your lineup
description: Pick starters, bench, positions and roles. A saved lineup locks when the match starts; a side with none can still save once play is under way.
order: 10
related: scoring/attribution, scoring/basics, divisions/discipline
---

A team or a pair has a **Lineup** panel on the fixture. A match between two single players has none, and neither do sports with nothing to nominate: a doubles pair in tennis has a panel, a carrom pair does not. Where there is one, open it from the **Lineup** button in the fixture header, set the team sheet, and press **Save lineup** under each side before you press **Start match**.

![The Lineup panel for the home side of a football match, with the banner Starting line-up still needs Goalkeeper times 1 and the first five starters, each with a position list](/help/scoring/lineup-panel.webp "The Lineup panel: Home and Away tabs, and a position list on each starter")

## Starters and bench

If nobody has saved a lineup, the panel fills one in from the roster: the first names as starters (a football match: 11) and the rest on the bench. The panel header reads, for example, "Hawks lineup", with a count such as 11/11 starting beside it. That list is a draft until you press **Save lineup**: while it is not saved, the words **Not saved yet** sit under the count, and the scoring pad cannot see it. You then only have to press **Save lineup**.

Each row has a **⋯** menu with **Move to starting** or bench, **Make captain**, **Move up**, **Move down** and **Remove from lineup**.

## Positions

A sport with positions gives each starter a **position…** list. Football offers Goalkeeper, Defender, Midfielder, Forward and the finer positions such as Centre back and Striker. If the sport needs a goalkeeper and there is none, the panel says "Starting line-up still needs: Goalkeeper × 1" until you pick one. You can still save without one.

## Roles: a coach is not a player

Everyone starts as **Player**. In the **⋯** menu, set **Role** to **Coach** or **Staff**. They move under **Coaches & staff**, stay on the team sheet, and are not offered when you [credit a player](/help/scoring/attribution).

## Serve order for pairs

A pair entrant, such as a doubles pair, can choose who **serves 1st** and who **serves 2nd**, so the pad knows whose turn it is. Singles and teams do not see this choice.

## When the lineup locks

A lineup that is saved locks when the match starts. After that its panel is read-only: there is no **Save lineup** button and the **⋯** menus are gone. A change sent through the API for that side is refused, and the API says the lineup is locked. A substitution during the match is recorded on the pad as its own entry.

## Started without saving

If you start the match before saving a side's lineup, that side is not locked out. The pad says "No roster available yet." wherever it needs a player's name. In the match console an **Open lineup** button sits beside it and opens the **Lineup** panel; a scoring link has no **Lineup** panel, so there the message stands alone. On a phone, football, field hockey and ice hockey say **No lineup submitted.** under the team instead and ask for no names. Tennis, table tennis and volleyball on a phone show no message: they ask for no names and record the entry for the side. To add the lineup there, press the arrow at the top left of the pad twice to come back to the match page, then open **Lineup**. Each side with nothing saved shows **Not saved yet** and a note that it cannot be changed once saved. Save it, and the pad offers that side's players at once. Another screen already open on the match, such as a scoring link, loads them by itself where it updates live; if it does not, reload it.

This works once for each side, and only while nothing but the start (and the toss, in a sport that has one) is on the match's record. A side that already has a saved lineup stays locked. Once the first ball, goal or point is recorded, a missing lineup can no longer be added: the panel is read-only and the API refuses the save. A finished or abandoned match is locked too.

> **Example**
> A football match between Hawks and Rockets. You open **Lineup**, see 11 starters and two on the bench for Hawks, pick Goalkeeper for the first starter, move one bench player to **Coach**, and press **Save lineup**. Once the match is started, the panel is read-only for a side whose lineup was saved, and nothing more can be saved there.

## Common questions

**I pressed Start match and the pad says "No roster available yet." What now?** Press **Open lineup** beside the message, check each side, and press **Save lineup** under it. Do this before the first ball or goal is recorded; after that a missing lineup can no longer be added.

**Can I score without a lineup?** Football, field hockey and ice hockey: yes. Goals, cards and penalties are recorded for the team, with no name. A substitution or a line change needs a lineup. To credit a scorer, the match needs the players, see [crediting players](/help/scoring/attribution).

**Can an official enter the lineup?** Yes, on a match they have accepted. See [officials](/help/scoring/scorer-role).
