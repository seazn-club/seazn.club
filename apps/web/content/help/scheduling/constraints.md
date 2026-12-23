---
title: Scheduling constraints
description: The rules Auto-schedule plays by and AI plans are checked against — hours, courts, rest, a daily cap, blackouts — and the tools that check a day.
order: 4
related: scheduling/board, scheduling/locks, directory/venue-hours, scheduling/ai-scheduling, scheduling/undo
---

Constraints are the rules the scheduler plays by. You set them once per division. Auto-schedule obeys them. An AI plan is checked against them, and any break is flagged for you to review before you apply. Matches you place by hand are checked against them too. Every plan has them.

![The Constraints tab of a division's schedule. It shows the two rule boxes, Minimum rest, Max matches per day, Field fairness and Blackout windows.](/help/scheduling/constraints-panel.webp "The Constraints tab: the rule boxes and fields sit at the top, with Blackout windows, Bulk time shift and the Wait-time report below.")

The rules live on three views of the division's **Schedule** tab: **Times**, **Courts** and **Constraints**. **Constraints** sits under **More**.

## Hours, courts and match length

On the **Times** tab you set:

- **Start date & time** and **End date**. The scheduler begins on the start date, and the end date bounds the days it may use.
- **Play from** and **Play until**. Matches only land between these times each day. Leave them blank and any time of day is allowed.
- **Match length (minutes)** and **Gap between matches (minutes)**. The gap is turnaround time on the same court, such as warm-up and teardown.
- **Minimum rest per entrant (minutes)**.

A division with two or more stages, or one stage that still has a length saved, shows **Different length for a stage** under **Match length (minutes)**. Open it to give a stage a match length of its own, for example 20 minutes in the final when the group matches take 10. Each stage has a box, and an empty box uses the division's match length. Clear a box to go back to it. Use a whole number of minutes from 1 to 1440. Seazn Sports then draws that stage's matches at that length on the board, and Auto-schedule, the clash check and the other checks that need to know when a match ends use it too. When you change the length of a stage that is already scheduled, run **Auto-schedule** on it again to space its matches out.

Set **Play from** and **Play until** before you run **Auto-schedule**. With no play hours, the optimiser can start the day at midnight rather than at your start time. In a six-player league with play hours of 09:00 to 12:00, the first match landed at 09:00.

On the **Courts** tab you pick the courts this schedule can use. Your sport may call them pitches, tables, boards or rinks.

![The Courts tab. Courts in use (4) lists four numbered courts, each with its venue under its name: Court 1 and Court 2 at Main venue, Pitch 1 and Pitch 2 at Southend Sports Ground. Below it, Pick courts has a search box and three venue rows. Main venue is open and shows its nine courts, two of them picked, and an Add court button.](/help/scheduling/courts-tab.webp "The Courts tab: the courts in use on top, then a search box and a row for each venue.")

**Courts in use** lists every picked court once, numbered, with its venue under its name. Auto-schedule fills the courts in that order. Press **✕** on a court to take it out. **Change order** swaps the **✕** on each court for two arrows that move it earlier or later; press **Done** when the order is right.

Under **Pick courts**, type in the search box to find a venue or a court by name. A venue's name brings in all its courts. A court's name brings in just the matching courts. Each venue is a row that says how many of its courts are picked, for example **2 of 9 picked**. Press the row to open its courts. A lone venue opens by itself, and a search opens the venues it matches. Press a court to pick it and press it again to take it out. **Pick all 9** picks the whole venue, and then reads **Remove all**. When the search narrows the list, they act on the courts that are shown.

If two venues each have a court with the same name, the venue under the name tells them apart. A court that has been archived but is still picked stays in **Courts in use**, so you can take it out. Press **Save settings** to keep your picks.

### Add a court without leaving

A venue with no courts yet is in the list too, and says **No courts yet**. If you can edit the organisation, **+ Add court** sits after the courts of every opened venue. Press it, type a name and press **Add court**. The court is made in the Directory, appears in the venue and is picked at once, after the courts you had picked. Courts you picked and have not saved yet stay picked. Your sport may call it a pitch, a table, a board or a rink.

A refused add says why, in the words the Directory uses, and the box stays open. A venue cannot have two active courts with the same name: **Another active court in this venue already has that name.** If your organisation can use only one court at a time and one is already picked, the new court is added but not picked, and the page says so. Press **Cancel** to close the box. Tags, opening hours, closed days and the order of courts within a venue are set on the venue's page in the Directory. See [venue hours and closed courts](/help/directory/venue-hours).

## Rest between matches

Rest is the one rule with more than one home. The scheduler takes the **largest** of these:

- **Minimum rest per entrant** on the Times tab.
- **Minimum rest** on the Constraints tab.
- **At least one break between a team's matches**, the box on the Constraints tab. It is not a number. A whole match has to fit in the gap, so it works out as the match length plus the gap between matches. Where stages have different match lengths, it is the longer of the two matches. Auto-schedule spaces each stage by its own length, so a short match can land near a longer one from another stage; the board then warns you.

Raising any of them raises the floor, and leaving one at 0 lets the others decide.

When another setting outranks the field you are looking at, a line under it names the winner and the rest entrants get.

> **Example**
> Match length is 30 minutes and the gap between matches is 5. You tick **At least one break between a team's matches** and set **Minimum rest** to 20. The line under the field reads **Entrants will rest at least 35 min — set by “at least one break between a team’s matches”.** Set **Minimum rest** to 50 and the line disappears, because the field itself now wins.

## Max matches per day

**Max matches per day** caps how many of this division's matches land on one calendar day. The rest spill to the next available day. Leave it blank for no limit.

> **Example**
> A six-player league has 15 matches, two courts and a Max matches per day of 4. Auto-schedule puts 4, 4, 4 and 3 matches on four days in a row.

## The two rule boxes

- **A player is never in two matches at once**. The hint reads **A double-booking is always refused. This only decides whether the AI planner tries to avoid one.**
- **At least one break between a team's matches**. The hint reads **No entrant plays two rounds running.**

Both boxes start unticked.

## Field fairness

**Field fairness** is a tie-break between courts that are free at the same moment. It never delays a match.

- **Off** takes whichever court comes first.
- **Balance courts** gives the entrant the court they have used least.
- **Rotate every game** avoids the court they played on last.

On a tight timetable it can change nothing. In a six-player league on two courts, all three choices gave the same board.

## Blackout windows

A blackout is a time when nothing can be scheduled, such as a lunch break or one court out of action. Select **Add blackout**, choose **Applies to** (**Whole division** or one court), set **From** and **To**, then select **Save blackout windows**. The times are shown in the zone named above the list. See [timezones](/help/scheduling/timezones).

> **Example**
> A six-player league has 15 matches on two courts, with play hours of 08:00 to 18:00. With no blackout, every match is on 5 December between 08:00 and 11:30. You add a blackout for the whole division from 09:00 to 10:00 on 5 December. With later days still open, Auto-schedule moves all 15 matches to 6 December, 08:00 to 11:30. With only 5 December open, they run from 10:00 to 13:30. A blackout for Court 1 only, on that one open day, leaves Court 1 empty from 09:00 to 10:00 while Court 2 still plays at 09:30.

## Bulk time shift

Type a number of minutes and select **Shift everything**. A window asks **Shift every fixture by 45 minutes?** and tells you that locked and decided matches stay put. Afterwards the screen says **Moved 15 matches.** Take it back with **Undo** on the History tab, under **More**. See [undo and save points](/help/scheduling/undo).

## Wait-time report

Select **Check waits** for a table of the five entrants with the longest waits, worst first. The columns are **Entrant**, **Games**, **Longest wait** and **First to last**.

> **Example**
> In the six-player league, Dunmore played 5 games with a longest wait of 1h, from a first start to a last start 3h 30m apart. The report listed five of the six players.
