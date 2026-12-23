---
title: The schedule board
description: Place matches on courts and times by hand, run Auto-schedule and its two follow-up passes from Advanced, move a whole day, and see what the board refuses.
order: 1
related: scheduling/locks, scheduling/undo, scheduling/constraints, scheduling/ai-scheduling
---

The schedule board is where matches meet the clock. Open the division and choose its **Schedule** tab, which sits between **Fixtures** and **Standings**. It opens on **Board**. Each match is a card. **Grid** puts courts across the top and time down the side, **Agenda** lists the matches by time, and **By division** is a third view. On a screen 640 px wide or narrower the board opens as **Agenda**, unless you have picked a view before.

In **Grid**, **Rows** sets how long one row is: **5**, **10**, **15** or **30** minutes. The board starts at 15 and remembers your choice on this device. A card is drawn at the minute its match really starts and for as long as it really lasts, so a match at 09:07 sits a little below the 09:00 line, not in a row of its own, and every card says its own start time. Two matches that overlap on one court sit side by side, so neither hides the other. A match that runs past midnight is drawn up to midnight on its own day.

The board shows one day at a time, with a button for each day that has matches. It opens on today when today has matches, so on the day of the event you start on the matches being played. Otherwise it opens on the first day that has matches. A board with no matches yet opens on the day the division starts, then the day the competition starts, then today. **Previous day** and **Next day** step from there.

On a screen 768 px wide or wider, **Full screen** (the button at the end of the row with the views and the days) makes the board fill the window. The site header, the division header and its tabs are covered, so more rows and courts fit, and the buttons, the tray and **Advanced** stay. Press **Esc** or select **Exit full screen** to go back. If a panel such as **Move:** is open, **Esc** closes the panel first. The board always opens at its normal size. On a phone the button is not shown, because the board already has the whole width.

![The schedule board for a six-player league on a phone-width screen: the division header with its Schedule tab open, a summary with four figures, the Advanced and Publish buttons, the open Advanced panel with its three pass buttons and the Lock the whole schedule and Print scoring QR sheets buttons, and the Agenda view listing matches by time.](/help/scheduling/board-agenda.webp "The board on a phone after Auto-schedule with play hours of 09:00 to 12:00: the summary, the Advanced panel with the three passes, and the Agenda view.")

## Place a match by hand

1. Find the match in the tray. It is headed **Unscheduled (15)** when 15 matches are waiting.
2. Pick the match, then pick a slot. Every free row is a button, for example **Place picked match at 08:00 on Court 1**. You can also drag a card onto a row.

A match you place or drop on a row starts at that row's time, so the rows are the times you can reach this way: 5-minute rows reach 09:05, 09:10 and so on, 30-minute rows only the hour and the half hour. A row that a match already covers has no button to select. You can still drag a card onto it, and the board refuses the move if the two matches would then be on that court at the same time.

### Start a match at any minute

Pick a match and a bar headed **Move:** with its name opens above the board. Its time is a box that takes any minute. Type 09:07, or choose one of the suggestions, which follow the row size. Choose the court, then select **Move**. The match is stored at exactly that minute and drawn there, and it is **locked**: the bar says **Moving a match here locks it, so the automatic tools leave it alone.** Auto-schedule, **Re-plan unlocked matches** and **Improve times** keep a locked match at its minute until you unlock it (see [pinned slots and locking the schedule](/help/scheduling/locks)). Dragging a card, or placing a picked match on a row, does not lock it. **Move** waits until a day and a time are both filled in. On an iPhone or iPad the box takes any minute too, but it shows no suggestions.


## Let the scheduler place the day

The tools that move many matches at once sit behind **Advanced**, in the bar above the board. It is shut every time you open the board, so none of them can be pressed by accident. Select **Advanced** to open it. A note at the top reads **These tools move many matches at once. Times you set by hand can change unless the match is locked.**

Three buttons sit side by side inside. Their hint reads **Rebuild → fix clashes → tighten times. Locked cards stay put.** Each asks you to confirm first.

- **Auto-schedule** rebuilds the whole stage from scratch. With 15 matches waiting, the window reads **15 matches will be placed or moved.** Locked cards stay where they are, and the window says how many. Under that, a box headed **Auto-schedule will use** lists the division's start (in the event's time zone, with the zone named), its match length and its courts, so you see what the run will use before it runs. On a competition's board the box is for the division you are scheduling. Its two links, **Change in Times** and **Change courts**, open that division's Times and Courts tabs. With no start set it reads **Starts at the first free time from now**.
- **Re-plan unlocked matches** places the matches still in the tray around everything already on the board. Nothing already placed moves, so it cannot fix a clash between two placed matches.
- **Improve times** tightens the existing board. Pinned and locked matches keep their times. See [pinned slots and locking the schedule](/help/scheduling/locks).

The panel also holds **✦ AI Schedule**, which [plans with AI](/help/scheduling/ai-scheduling). On a division's own board, in the **Board** view with one day showing, it holds **Whole day** as well: **−15m** and **+15m** move every match of the day you are looking at 15 minutes earlier or later. It asks first and says how many matches will move. A locked match stays where it is, so a whole-day move never shifts it.

With no courts picked, Auto-schedule uses every court your organisation has. When there is one venue, the box says **All courts** and the run goes ahead. When your organisation has more than one venue, the window shows the court picker in place of that line and **Continue** stays off until you pick at least one court, so a division is never spread over venues you did not mean. If you can edit the organisation, **+ Add court** inside an opened venue adds a court that does not exist yet and picks it, with no trip to the Directory. **Continue** then saves your choice to the division's settings and runs Auto-schedule. If the save fails, nothing runs and the window says so. If the courts save and the run then fails, the courts stay saved, and a message says so above the board.

If a pass has nothing it can do, the reason appears beside the buttons, and the panel stays open so you see it. With no courts to use it reads **Auto-schedule has no courts to use. Add courts, or pick them on the Courts tab, then press Auto-schedule again.** and links to **Add courts** (your sport may call them pitches or tables). With no match waiting for a time it says so, and points to **Generate fixtures** (**Draw round 1** for a Swiss) on the **Fixtures** tab.

When a run finishes, a summary appears above the board and says which pass produced it. **Optimised. These are the numbers the solver settled on.** means the optimiser finished. **Scheduled quickly, without the optimiser. The board is valid.** means the quick pass produced it, and the line under the figures says what happened, for example **Time ran out — 2 of 7 targets improved before the solver stopped.** When the optimiser could not run, the summary says why: **Scheduled quickly — the optimiser was busy. Try again for a better board.**

The summary shows **Total length**, **Longest gap** (a team's longest wait between matches), **Court spread** (busiest court against the quietest) and **Scheduled**.

> **Example**
> A six-player league has 15 matches on two courts, with 30-minute matches and no play hours. **Auto-schedule** placed all 15, and the summary read **Total length** 4h 0m, **Longest gap** 1h 0m and **Court spread** 30m. With play hours of 09:00 to 12:00 the league runs over two days. The summary in the picture above read **Total length** 25h 55m and **Longest gap** 22h 35m.

Set your play hours first: [scheduling constraints](/help/scheduling/constraints).

## The tabs of the schedule page

The division's own tabs run along the top of the page: **Entrants**, **Fixtures**, **Schedule**, **Standings** and **Stats**, and **Settings** for people who can edit. **Schedule** is the one this page is about, and the header above the tabs, with **Start division**, **Open** and **Registration**, stays the same on every tab.

Under them, a switch picks the schedule's own view. **Board** is the board. **Times** holds the schedule's start and end dates, play hours, match length (with a different length for a stage, if you need one) and rest between matches. **Courts** picks the courts the division may use. **More** holds the four you open now and then: **Health**, **Constraints**, **Officials** and **History**. While one of those is open, the **More** button shows its name, for example **Health**. An old link to any of them still opens the same view, and the schedule keeps its address.

On **Board**, the board's bar shares the switch's line: **Advanced** and the buttons after it sit at the right end. On a phone, and on a tablet when they do not fit beside the switch, they move to the line under it.

## Several divisions at once

On the competition's own board (**Competition**, then **Schedule**), **Filter by division** shows a chip for each division. Pick one to see just that division.

Whenever more than one unfinished stage is on the board, a **Stage** chooser appears: two divisions with one stage each, or one division with a league and its finals. The three passes under **Advanced** run on the stage you pick. On the competition board its menu is named **Choose which stage to schedule**.

## The three buttons

At the right of the bar above the board sit three buttons, each with a small icon and one short word: **Lock** (a padlock), **Publish** (a paper plane) and **QR sheets** (a QR code). Hold the pointer over one to see its full name: **Lock the whole schedule**, **Publish schedule to players** and **Print scoring QR sheets**. **QR sheets** opens a window where you pick the day and the court and press **Download**: see [printing scorer sheets](/help/scoring/scorer-sheets). The competition's own **Schedule** page has **QR sheets** in the same bar, and its window adds a **Division** list once there are two or more divisions.

The question mark after the three explains each button in a line, and how to pin a single match (see [pinned slots and locking the schedule](/help/scheduling/locks)). It lists only the buttons you have: someone who can only print is told about printing. Press **Escape**, or press anywhere else, to close it.

On a phone, **Publish** stays in the bar. **Lock the whole schedule** and **Print scoring QR sheets** sit inside **Advanced**, with their full names, in a box of their own under the note, because neither moves a match. While the schedule is locked, the lock button stays in the bar: it turns amber, reads **Locked**, and unlocks the schedule when you select it.

## Publish the schedule to players

Until you publish, players and visitors see **Time TBD** on the public page, even though you see every time on the board. **Publish** sits at the right of the bar above the board, between **Lock** and **QR sheets**. Once the division has matches, **Start division** is in its header, on every tab, until you start it. Select **Publish** and a window asks **Publish schedule to players?** It says **Players and visitors see these times on the public page, and calendar feeds update. No email or message is sent.** Select **Publish schedule to players** again to go ahead.

If the board has warnings, a second window asks **Publish this schedule anyway?** A clash that cannot be played is refused: the window says **This schedule cannot go live yet** and lists what to fix first.

A private competition has no public page. There the first window says **This competition is private, so only members of your organisation can see it. Players and visitors see these times only if you make it public. No email or message is sent.**

On a competition's board, a banner counts the divisions that are not published yet and offers **Publish all to players**, which asks the same question for all of them. Once a division has started, its button is gone: starting a division publishes its schedule too.

## What the board refuses

A few moves are refused outright. The board will not save a move that

- puts a match on a court slot that is already taken;
- puts one person in two matches at once;
- starts a match before the match that feeds it has finished, plus the rest its players are owed;
- places a match outside the days from the **Start date & time** to the **End date** on the Times tab.

> **Example**
> In a four-player knockout with both semi-finals at 08:00, you place the final at 08:00. The board answers **Can't schedule here. This match feeds a later one, so it can't start until the earlier match has finished and its players have had their rest**, and names both semi-finals in one line. Nothing is saved.

When two matches in a league share a player, the board answers **Can't schedule here. Someone would be playing in two matches at once**, names the other match, and adds **A clash you introduce is refused; one already on the board stays a badge you can edit around.**

When a move breaks several rules at once, the board lists each reason on its own line, up to three, and says how many more there are.

Everything else is a badge you can act on or ignore, such as short rest or a blackout. The card gets a tag like **rest**, and the header shows a **⚠ conflicts** button that opens the full list.

> **Example**
> With a **Minimum rest per entrant** of 60 minutes, you place Amber vs Fenwick at 08:00 and Amber vs Dunmore at 08:30. Both are saved, both cards carry a **rest** tag, and the header shows **⚠ 2 conflicts**. With a rest of 0, no badge appears.

The refusal is about the change you just made. A clash already on the board stays a badge, and fixing it clears the badge.

## Editing together

If another organiser changes the schedule first, your change is not saved and the board says **Schedule changed by someone else — board refreshed.**
