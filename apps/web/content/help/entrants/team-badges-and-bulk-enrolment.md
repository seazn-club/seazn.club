---
title: Team badges and bulk enrolment
description: Upload a badge for an entrant, and enrol a whole squad, including new players, in one step.
order: 4
related: entrants/kinds, entrants/duplicate-players, directory/clubs-and-teams
---

This page shows you where to upload a badge, and how to enrol a team with its whole squad without creating each player first.

## Badges

On the **Entrants** tab, open an entrant's row by choosing its name. The row has a **Badge** line with an **Upload** button. Until you upload one, the entrant shows a monogram tile with its first letter.

![An expanded entrant row with the Name field, the Badge line and Upload button, and the roster with a player search](/help/entrants/badge-and-roster.webp "An open entrant row: rename the entrant, upload a badge, and edit the roster")

The same open row lets you rename the entrant and edit its roster: find a player, add the chip, then choose **Save roster**.

## Enrol a squad in one step

You do not have to create every player first. Through the API, a team can be created together with its roster in one request. Each roster member is either an existing person or a **new person** that you give just a name.

- One request can hold up to 500 entrants.
- One entrant can carry up to 40 roster members.

Your plan's limit on teams or players per division applies to a bulk request: {{plan:entrants.per_division.max:community}} on Community, {{plan:entrants.per_division.max:pro}} on Pro and {{plan:entrants.per_division.max:event_pass}} with an Event Pass. A request that would go over it is refused as a whole, and none of its entrants are created. Before the division starts, the plan's limit is checked as entrants are added, and the format's maximum is checked when you start the division, not when you add entrants: a bulk request is not refused for going past the format's maximum, and starting a division that has more entrants than its format takes is refused. Once a league or group stage is running, a bulk request that would take it past the format's maximum is refused as a whole. The plan's figure counts the places a division holds, the entrants you add and the sign-ups that hold a place together, and it applies until the division starts: once it is running, a late entry goes ahead past the plan's figure.

New people created this way are never matched against your directory. If a player already exists, send them as an existing person, or you will have two records and need to [merge them](/help/entrants/duplicate-players).

The same request can carry a badge address for each entrant.

> **Example**
> A club sends a 26-player squad. One request creates the team "Stonebridge Stags" with 26 new people. All 26 appear on its roster. Two weeks later the club's secretary finds that one player was already in your directory as "Rohan Mehta". The same name puts the pair under **Possible duplicates** in **Directory**, **Players**, and you merge the two records there.

The **Add entrant** form on the Entrants tab also has **Import CSV** and **Sample CSV** buttons for loading entrants from a spreadsheet.
