---
title: Score conflicts
description: Two people score the same match at once. Both entries are kept, and a console action that is out of date is refused.
order: 2
related: scoring/device-links, scoring/offline-scoring, scoring/corrections
---

Two people can score the same match at the same moment: a courtside scorer and an organiser at the desk, or two phones on the same [device link](/help/scoring/device-links). This page says what each of them sees.

## What happens to a tap on the pad

Usually both entries land and you see no message. If the pad was out of date when you tapped, it catches up with the latest score and sends your entry again on top of it. If the other person makes several entries in that moment, the pad says that your entry is waiting and tries again by itself, a second or two apart. You do not have to tap.

- Both entries land in the match record, one after the other. Nothing is overwritten.
- In football, field hockey and ice hockey, an entry whose match time is earlier than the other person's last one can be refused. The pad then says "That time is earlier than the last entry. Check the clock and try again." If you have made another entry since, or more than one was refused, it first says which were not recorded. If only a change to an entry was refused, such as the scorer's name, it says that instead. The entry itself stands, so do not enter it again.
- A detail that you add to an entry later goes behind the other person's newer entry. If that would change the score, the pad leaves the detail out and says that a change to an entry was refused. This can happen, for example, at the end of a game or set in tennis, badminton, table tennis and volleyball, on a carrom board, and at the end of a period. Both entries stand as they were.
- Nothing is merged either. If both people tap for the same point, the point is recorded twice.
- **If the other entry already decided the match, your tap is refused.** On the match console the pad shows "This match already has a result. To score it again, void the entry that decided it (“⟲ Void last entry” in the match console). A finalised result can't be changed." On a device link it shows "This match already has a result. If your last entry decided it, void it with “⟲ Void my last entry” to score again; if someone else's did, ask the organiser. A finalised result can't be changed." On a phone, the pads for cricket, badminton, football, tennis, field hockey, ice hockey, chess, carrom and **Any other game** name their own **Undo** button there, while it can be pressed. Nothing is recorded. A game ending is not enough: in a set sport a tap after a game has ended starts the next game. A match that is decided but not finalized can be reopened by [voiding](/help/scoring/corrections) the entry that decided it, from the console. A finalized match cannot be reopened. In practice the pad refreshes within a moment and stops offering the score tiles for a decided match, so only a tap made in that window is refused.
- **If your entry is still refused after the pad has caught up, and no new entry of the other person explains it, the pad gives up after a few tries.** The entry is not recorded and the pad says "Not recorded — this could not be saved after several tries. Check the match record, then try again." Read the match record, then tap again if the point is missing.

> **Example**
> Badminton, Mira against Jonas. A phone still shows 0-0 while the desk has already recorded a rally for Mira. The phone's scorer taps Jonas. The match record now holds both rallies, and the phone shows 1-1.

## What happens to an organiser action

Actions that you start from the console, such as **Abandon…** or **Forfeit…**, are checked against the score you were looking at. If someone scored in the meantime, the action is refused and the console says "Score moved on another device — the view has been refreshed, please re-check." The refresh shows the latest score. Look at it, and make the action again if it still applies.

## What to do

Read the score after a conflict, and after any message from the pad. If the pad shows a point twice, [void](/help/scoring/corrections) the extra one.

## Why it works this way

Every entry in a match record has a number, and each entry names the number it expects to follow. Two entries cannot take the same number, so the match record cannot split into two versions. Phones, the console and the API all score through the same rule.

**Seeing it often?** Two devices are probably scoring the same match. Keep to one device for each match.
