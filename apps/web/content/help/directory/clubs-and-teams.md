---
title: Clubs & Teams
description: Keep your clubs, teams and squads in one place, and enrol a team into a division without typing its players again.
order: 1
related: directory/venue-hours, getting-started/add-entrants, entrants/kinds, entrants/team-badges-and-bulk-enrolment, billing/plans
---

The **Directory** keeps the people and places you use again and again: **Players**, **Clubs & Teams**, **Officials** and **Venues**. **Clubs & Teams** is your register of clubs and teams. Everything in it belongs to your organisation, so a squad you build once is there for your later competitions too.

## Find your way around the Directory

Press **Directory** at the top of any page of your organisation. The menu leads to **Directory home** and to each section.

**Directory home** has one search over all of it: type part of a name and it lists the players, clubs, teams, officials and venues that match. A court's name finds its venue. Below the search are the sections with their counts. **Needs attention** is there too when something waits: possible duplicates, courts with no hours set, or officials who have not accepted their invite.

Players, clubs, teams and officials are listed 15 to a page, and you can choose 50 or 100. Press a name to open that player's, club's, team's, official's or venue's own page.

![Directory home on a phone: one search box, the sections with their counts, and Needs attention with what waits.](/help/directory/directory-home.webp "Directory home. One search looks through every section.")

**Bulk import participants** loads clubs, teams and players from one spreadsheet. A player it creates starts with their public name off, so public pages shorten it, for example to **Dev P.** To show it in full, press the player's name in the **Players** list, choose **Edit details** and tick **consents to public name**. Or the player turns it on after they [claim their profile](/help/players/invite-to-claim).

## Pick the lightest step

- **Entrant only.** Add an entrant straight into a division and keep nothing in the Directory. See [add entrants](/help/getting-started/add-entrants).
- **A standalone team.** Press **New team**, type a **Team name** and press **Create**. The team joins the list **Teams without a club**, marked **standalone**, with an **Add to club…** choice if you want to place it in a club later.
- **A club.** Press **New club**, type a **Club name** and press **Create**. Its page opens. A club groups teams under one crest, kit colours and contacts. Grouping teams under a club needs no paid plan.

A new organisation shows "No clubs or teams yet — create your first club to group teams across divisions, or add a standalone team." Once there is something to list, **Clubs**, **Teams** and **Teams without a club** switch between three lists, and the search looks in the one you see. **Import** brings clubs, teams and players in from one spreadsheet.

## The club page

A club's page has five tabs.

- **Overview** holds the **Club name**, **Short name**, **URL slug**, **Home ground**, **Website** and **Notes**. Under **Kit colours**, **Home** and **Away** each have a **Primary** and a **Secondary** colour. Press **Save changes** to keep them. **Upload crest** adds the **Club crest**. Every team without its own badge wears it. The **Danger zone** deletes the club and keeps its teams. Their badges fall back to no club badge.
- **Teams** lists the club's teams with the divisions each is entered in. Type a **Team name**, and a **Short** name if you want one, and press **Add team**. Press a team's name to open its page.
- **Members** lists everyone in the squads of the club's teams, once each, with their teams. Add someone to a squad and they appear here.
- **Entries** lists the club's teams that are entered in a division, with the divisions of each.
- **Contacts** takes a **Role** (**Secretary**, **Chair**, **Treasurer**, **Welfare officer**, **Manager** or **Other**), a **Full name**, an **Email** and a **Phone**. The first contact you add is marked **Primary**. **Make primary** beside another contact moves the **Primary** badge to it.

![The Teams tab of the club Lakeside FC on a phone. The five tabs run along the top. Below are the Team name and Short boxes with Add team, then the club's teams Lakeside First Four and Lakeside Juniors, both wearing the club crest.](/help/directory/club-teams-tab.webp "A club's Teams tab. A team's name opens its own page.")

## The team page

Every team has a page of its own, in a club or not.

- **Badge.** **Override club crest** gives the team its own badge, and **Use club crest** goes back. Where there is no crest to wear, the button reads **Upload badge**.
- **Club.** Under **Belongs to club**, choose a club and press **Change club**. Choosing **No club** asks you to confirm, and says the team keeps its players and just leaves the club.
- **Squad.** **Find player…** searches all your players. A name that finds nobody offers **+ Add ‘Priya Nair’ as a new player**, without leaving the page. Each player has a **No.** box for the squad number, a **captain** tick box and **remove**. **Save squad** keeps the list. If the squad is entered in a division with age or eligibility rules, the page then warns you about players who do not fit.

## Squads and entry rosters

A team's **squad** lives in the Directory. Each competition entry keeps its own roster. When you enrol a team into a division, the entry gets a copy of the squad at that moment. In the **Entrants** tab of a team division, choose **Existing team**, pick the team and read the note: "Team squad: 2 players will be copied to this entry." Then press **Enroll team**.

After that the two are separate. A player you add to the squad later is not on the entry. In the entrant's row, **Sync from team squad** asks "This replaces the whole entry roster with the team's current squad. Position or role settings the sport doesn't define are dropped; roster edits made only on this entry are lost." and **Sync roster** goes ahead.

> **Example**
> The squad of Riverside First XI holds Priya Nair and Tom Reyes, and you enrol the team. You then add Lena Fox to the squad. The entry still lists two players, with a **+ Lena Fox** suggestion. You press **Sync from team squad**, then **Sync roster**, and the entry now lists Lena Fox, Priya Nair and Tom Reyes.

## Limits

Your plan sets how many clubs and teams your directory can hold and how large one squad can be. A team here is a row in **Clubs & Teams**, not a competition entrant:

| Plan | Clubs | Teams | Squad size |
|---|---|---|---|
| Community | {{plan:clubs.max:community}} | {{plan:teams.max:community}} | {{plan:teams.squad_max:community}} |
| Pro | {{plan:clubs.max:pro}} | {{plan:teams.max:pro}} | {{plan:teams.squad_max:pro}} |

Clubs, teams and squads belong to the organisation, not to one competition, so an [Event Pass](/help/billing/event-pass) does not change them.

How many sides a division can hold is a separate limit, **teams or players per division**: {{plan:entrants.per_division.max:community}} on Community, {{plan:entrants.per_division.max:pro}} on Pro and {{plan:entrants.per_division.max:event_pass}} with an Event Pass on that competition. A place is one team, pair or player, so a squad's members do not count. It counts the places the division holds, the entrants in it and the sign-ups that hold a place, whether or not each came from a directory team. Enrolling a team adds an entrant to the division and no new team to the directory. A team you keep in the directory and never enrol still counts against the team limit.

At a limit the page says "You've reached your plan's club limit." or "You've reached your plan's team limit." with a link to plans. A squad over its size is refused with "This squad has reached your plan's size limit." See [plans at a glance](/help/billing/plans).
