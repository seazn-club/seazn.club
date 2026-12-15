---
title: Add entrants
description: Type names, pick players or teams you already have, or load a spreadsheet. Entrants are who competes in a division.
order: 4
related: getting-started/generate-fixtures, entrants/kinds, entrants/withdrawals, registration/open-registration, entrants/team-badges-and-bulk-enrolment
---

Entrants are who competes: the players, pairs or teams in a division. Open the division and choose its **Entrants** tab. A new division says **No entrants registered yet.**

The tab opens on the list of who is in, headed by a count such as **5 entrants**. When the division has a limit on entrants, the count also says how many more fit, for example **5 entrants · room for 3 more**. Withdrawn and disqualified entrants are not counted, and a division with no limit, or one that has started, shows the count alone. The **Add entrant** card sits beside the list on a wide screen. On a phone or tablet it is below the list, and the **Add entrant** link above the list takes you straight to it.

![The Add entrant card on the Entrants tab: Name and Seed boxes, a Player search, the + New player button, the Add entrant button, Import CSV and Sample CSV.](/help/getting-started/entrants-tab.webp "The Add entrant card of a division for individuals")

## Type them in

The **Add entrant** form shows the entrant kind at the top, for example **Individual**. Type the **Name**, give a **Seed** if you want one, and press **Add entrant**, or press **Enter** in the **Name** or **Seed** box (an Americano or Mexicano also needs a player picked). **Enter** adds only when the button could be pressed. The entrant joins the list with the status **Registered**. Add the next one the same way.

The **Seed** is a number, and it is optional. It is a place in the field, so the box goes from 1 to one more than the entrants already in (a row's own seed box, from 1 to the number of entrants). You can also fill in a row's seed box later. In a knockout or a double elimination, seeded players take their places first, and the rest are drawn. The stage card shows the draw's number as **Random draw**, and the same players with the same number always give the same draw. If players join or leave, building the bracket again draws the new field with the same number. Signing up early gives no better place.

There is no field for several names at once: add one name per press. If an entrant in the division already has the name, however it is capitalised or spaced, the form asks first: **Dev Patel is already in this division. Add anyway?** Choose **Add anyway** when they are two different entrants, or **Cancel**. An entrant who has been withdrawn or disqualified does not count. Once two entrants share a name, the list tells them apart by number, for example **Dev Patel (1 of 2)** and **Dev Patel (2 of 2)**, and the **Delete** and **Disqualify** confirmations name them the same way. The number is only shown, never saved into the name: open the row and its **Name** is still plain **Dev Patel**.

## Pick a player or a team you already have

- **Players.** Under **Player**, type in **Search players…** to find someone already in your organisation's players, pick them and press **Add entrant**. A player who is already in the division shows **Already entered**. To add someone new, press **+ New player**. A panel opens with the same fields as the **Players** page: **Full name**, date of birth, gender, photo, and the two consent boxes, which start unticked. Fill in at least the name and press **Create player**, or press **Cancel** to leave the form as it was. The page says "added to Players and selected", and they are now in your organisation's players for later competitions. If Players already holds that name, that player is selected instead and no second one is made. Press **Add entrant** to put them in the division. In an [Americano or Mexicano](/help/divisions/americano-and-mexicano), **Add entrant** stays off until a player is picked or created.
- **Pairs.** A pair division shows two seats, **Player 1** and **Player 2**, with a search box and a few players to tap. The players shown are the three most recently added to your organisation's players, newest first. Tap one to seat them in the next free seat, and the **×** beside a seated name takes them back out. The search box says how many players you have. To reach anyone else, type part of their name: it looks through all your players and shows up to five matches, and clearing the box brings the three back. A player who is already on another entrant of the division is greyed, marked with who holds them, and cannot be picked. To add someone new, press **+ New player**: the same panel as above opens, with what you typed in the search already in **Full name**, and the new player takes the next free seat. If Players already holds that name, that player is seated and no second one is made. Once both seats are full, the other players are greyed and **+ New player** is off until you take one out. The pair's **Name** fills in as "Alice & Bob", and you can still change it. If a seated player is taken by another entrant while the form is open, a note names them and **Add entrant** stays off, and it stays off while the two players have the same name.
- **New teams.** In a team division, **New entrant** starts a team of its own. Type its **Name**, then pick its players under **Players**. The search box says how many players you have, and the three most recently added are shown, newest first. Tap one to put them on the team, and the **×** beside a name takes them off; the line under the names says how many are picked, for example **3 selected**. To reach anyone else, type part of their name: it looks through all your players and shows up to five matches. A player who is already on another entrant of the division is greyed, marked with who holds them, and cannot be picked. To add someone new, press **+ New player**: the same panel as above opens, with what you typed in the search already in **Full name**, and the new player joins the team. A team has as many players as you pick, unless the division sets a maximum. At the maximum the other players are greyed and **+ New player** is off until you take one off. If a picked player is taken by another entrant while the form is open, a note names them and **Add entrant** stays off. The team's **Name** is yours to type.
- **Existing teams.** In a team division, the **Existing team** tab searches your clubs and teams. Pick one and press **Enroll team**. A note first says how many players the team's squad copies to the entry. The team then shows **Already entered**. A team with the same name as an entrant already in the division is asked about in the same way. See [clubs and teams](/help/directory/clubs-and-teams).

## Load a spreadsheet

Press **Import CSV** and choose a `.csv` file. The button stays off until your players have loaded. The entrants appear in the table straight away, and a green line says how many were added. There is no preview step first, so check the table afterwards.

Each name is matched to your organisation's players. A name your **Directory** already holds under **Players** (any capitalisation) is that player, and any other name creates the player, in the same step that adds the entrants. So a file that is refused creates no new players, and you can fix the problem and import the same file again.

A name that is already in the division, however it is capitalised or spaced, is left out, and so is a name the file lists more than once. A line then lists them, for example **Left out 3 names: Asha Rao, Ben Okafor, Chloe Martin. They are already in this division, or the file lists them twice.** If every name is left out, nothing is sent. An entrant who has been withdrawn or disqualified does not count, so that name can be imported again. In a file with a `team` column, a player listed under two teams joins the first and is named in that line. A file with a `team` column adds teams, and one without it adds individuals. If the division does not take that kind, for example a team file for an individual division, nothing is imported and the page says which kinds the division takes.

One name per line is enough: a file with no header row imports each line as a name. To fill more columns, start the file with a row that names them, such as `name,seed`. Only a first line that contains "name" counts as a header. A comma splits a line into columns, so a name written "Rao, Dev" is imported as "Rao". **Sample CSV** downloads a file that shows the columns the import reads: `name`, `dob`, `gender`, `seed`, `team` and `squad_number`. You can leave a cell empty.

## Let players register themselves

[Open registration](/help/registration/open-registration) lets players sign up from your public page, with optional fees, questions and a waiting list.

## Change your mind

- **Rename** an entrant by opening its row and editing **Name**. It saves when you leave the box. A name another entrant holds asks **Rename anyway** first.
- **Withdraw** takes an entrant out of the competition and repairs the fixtures. See [withdrawals](/help/entrants/withdrawals).
- **Delete** removes an entrant. It is offered while the division is a draft. Once you press **Start tournament**, the row offers **Withdraw** and **Disqualify** instead. In a league, a group or a Swiss, the opened row also offers **Remove (added by mistake)** for an entrant who has played nothing. See [withdrawals](/help/entrants/withdrawals).

> **Example**
> You import a file with Asha Rao, Ben Okafor and Chloe Martin. Then you type Dev Patel with seed 4 and press **Add entrant**. The table shows four rows, each **Registered**. A knockout needs at least four entrants, so you can now generate fixtures.

Next: [generate fixtures](/help/getting-started/generate-fixtures).
