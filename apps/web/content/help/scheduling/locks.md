---
title: Pinned slots and locking the schedule
description: Pin a match so the automatic passes leave it where it is, or lock the whole schedule to stop every edit.
order: 2
related: scheduling/board, scheduling/undo, scheduling/constraints
---

A pin keeps one match at its time and court while you rebuild the rest of the day. Locking the whole schedule goes further and stops every edit to it, yours included.

![The schedule board in agenda view with the Advanced panel open and one card locked. Amber vs Fenwick, round 1, at 09:00 on Court 2 shows a lock in its corner, and the other cards show an unlocked pin.](/help/scheduling/pinned-slot.webp "Pinned slot: the lock on a card means Auto-schedule, Re-plan unlocked matches and Improve times, all under Advanced, leave it where it is.")

## Pin a match

1. Open the division's **Schedule** tab. It opens on **Board**.
2. Select the pin on the match card. Its label reads **Pin/lock this slot**.
3. The card now reads **Locked — survives re-planning**. To release it, select the lock again. That control reads **Unlock (allow re-planning)**.

A match you set to an exact minute with the **Move** bar is locked the same way, so the minute you typed survives the tools below. See [the schedule board](/help/scheduling/board).

A pinned match stays put through the tools under **Advanced** (**Auto-schedule**, **Re-plan unlocked matches** and **Improve times**) and through **Clear schedule…**. Each confirm window tells you how many matches it leaves alone, and the summary above the board tells you again afterwards:

- Before: **1 locked match stays exactly where it is.**
- After: **1 locked fixture was kept where it is.**

A whole-day move (**Whole day**, **−15m** or **+15m**, also under **Advanced**) leaves locked matches where they are too. Only the unlocked matches of that day move, and the confirm window counts just those.

> **Example**
> A six-player league on two courts has 15 matches. You pin Amber vs Fenwick at 09:00 on Court 2, open **Advanced** and select **Auto-schedule**. The window says **14 matches will be placed or moved.** and **1 locked match stays exactly where it is.** After the run, Amber vs Fenwick is still at 09:00 on Court 2. Run **Re-plan unlocked matches** and then **Improve times** on top of that, and the match is still there.

AI Schedule leaves pinned matches alone too. Its planning checklist counts them under **Pinned**.

### When a pin stops everything fitting

If your locked matches are why a run could not place every match, the summary says **Fixtures you locked may be why this could not all fit.** and offers **Re-run and allow locked fixtures to move**. Nothing moves until you confirm **Allow locked fixtures to move?**.

A match that already has a result or scoring cannot be pinned. The board says **This match has a result or scoring recorded, so it can't be moved or locked.**

## Lock the whole schedule

Lock it from either place:

- The **Lock** button on the board, a padlock beside **Publish** and **QR sheets**. Hold the pointer over it to see its full name, **Lock the whole schedule**. On a phone it sits inside **Advanced**, under its full name.
- The **Lock the whole schedule** box on the **History** tab, which sits under **More**.

The board button then turns amber and reads **Locked**, on a phone too. Select it to open the schedule again. The board confirms each change with **Schedule locked — all edits are blocked until you unlock it.** or **Schedule unlocked — edits are open again.**

While the schedule is locked:

- The slot buttons on the board are switched off, so you cannot place a match.
- **Undo**, **Redo** and **Clear schedule…** are switched off. The panel says **The schedule is locked. Unlock it above to undo or redo an edit.**
- Restoring or deleting a save point is switched off. The panel says **The schedule is locked. Unlock it above to restore or delete a save point.**
- **Auto-schedule**, under **Advanced**, still opens its confirm window, but it changes nothing. A message tells you the schedule is locked.
- AI Schedule says **This schedule is locked. Unlock it to plan with AI.**

Anyone who can edit the division can lock and unlock it. Locking the schedule does not add a row to **Recent edits** on the History tab.

Lock the whole schedule once the timetable is printed and taped to the wall. Use a pin when only one match must not move.
