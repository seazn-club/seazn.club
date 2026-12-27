---
title: Withdrawals
description: What happens to the table, the bracket and the next stage when an entrant drops out, and how to bring them back.
order: 2
related: entrants/kinds, divisions/lifecycle, divisions/qualify-from-any-stage, divisions/ladder
---

When someone drops out, **Withdraw** removes them without breaking the draw. What the app does with their fixtures depends on the format and on how much they have already played.

![The Entrants tab after the tournament started, with one team withdrawn and a Reinstate button on its row](/help/entrants/withdraw-and-reinstate.webp "After the tournament starts, every active row has Withdraw and Disqualify. A withdrawn row has Reinstate")

On the **Entrants** tab, each active row has **Withdraw** and **Disqualify**. Before the division starts, rows have **Withdraw** and **Delete** instead. A started division whose format closes the list shows a banner saying the entrant list is locked and that withdrawals still work. A format that keeps taking late players shows no such banner. [A division's life](/help/divisions/lifecycle) lists who can still join each format.

## What the dialog tells you first

**Withdraw** asks you to confirm, and before you do it says in one sentence what will happen to this entrant's matches. For example: "Asha Rao has played 2 of 4. Their results stand, and the 2 matches still to play become walkovers for their opponents." Under half played in a league or group, it says all their matches are voided instead. On a ladder it says they leave the ladder and everyone below moves up one rung. The sentence comes from the same rule the withdrawal then applies, so it is what you get. While the app works it out the dialog says so, and **Withdraw entrant** stays pressable. If the app cannot work it out, in an Americano or Mexicano, or where a lucky loser may take the place, the dialog gives the general rule for the format instead. For someone the app can remove cleanly, because nobody has played their matches, it also points to **Remove (added by mistake)**.

## What happens to their fixtures

- **League and group tables.** The app counts how many of their fixtures were already played.
  - If they played **less than half**, all their results are voided, including the ones already played. Their results no longer count for anyone.
  - If they played **half or more**, their played results stand and each fixture still to play is awarded to the opponent as a walkover.
- **Swiss.** Played results always stand. The board they are already on is awarded to the opponent. The next round is paired without them.
- **Knockout brackets.** Earlier rounds stand. Their next match is awarded to the opponent, who moves on.
- **Ladder.** They leave the ladder, and everyone below them moves up one rung. Open challenges that involve them, sent or received, are cancelled, and nobody gets a walkover. The results they have played stand. See [run a ladder](/help/divisions/ladder#take-someone-off-and-put-them-back).

Every award is recorded with the reason "withdrew". On the **Standings** tab the entrant stays in the table (a ladder takes them off its rungs instead), greyed and marked **Withdrawn**, below everyone still playing. In a league or group the order is the table's own; in a Swiss the row moves to the bottom and every player who was below it moves up a place. Its row shows the results that still count. When their results were voided, every figure in the row is zero.

> **Example**
> Five teams play a league, so each team has four fixtures. Harbour Hawks withdraw after playing one of their four. One is less than half, so all four of their fixtures are voided. The table still lists Harbour Hawks, marked **Withdrawn**, with every figure at zero, and no result against them counts for anyone. Had they played two, which is exactly half, their two results would stand and the other two fixtures would be awarded to the opponents.

## Disqualify

**Disqualify** works like **Withdraw**. It runs the same steps on their fixtures, as listed above, and then marks the entrant **Disqualified** instead of **Withdrawn**. Awards it gives are still recorded with the reason "withdrew". A disqualified row also has **Reinstate**.

## Added by mistake

**Withdraw** and **Disqualify** keep the entrant in the division. If you added someone by mistake, **Remove (added by mistake)** takes them out altogether. Open the entrant's row on the **Entrants** tab and the button is in the opened card. It only appears when the app can remove them cleanly.

- **Which formats.** A league, a group or a Swiss, while the division is running: **Remove** is not offered before Start (there the plain **Delete** applies) or once the division has finished. A ladder, an americano or mexicano, a knockout, and any division with a stage that is fed by another, offer only **Withdraw** and **Disqualify**.
- **Which entrants.** Only one who has played nothing: no match of theirs has a score, a walkover or any other recorded data, and no withdrawal is on their record. A match that was called to a court on Match Day, or opened for online play, counts as started too. An entrant you withdrew and then reinstated counts as having played, and so do the opponents on the fixtures that withdrawal voided. In a Swiss, nobody in a round can be removed once any board of that round has been played, called to a court or opened for online play, because removing them would clear that round's pairings. Use **Withdraw** for them. Someone already withdrawn or disqualified stays on the list.
- **What happens.** The entrant leaves the list, the standings and the public pages, together with the fixtures drawn for them. Every other fixture stays as it was. In a Swiss, the round they sat in goes back to unpaired, and you pair it again with **Pair next round**.
- **No undo.** A removed entrant cannot be reinstated. If they simply left, use **Withdraw**.

If the entrant turns out to have played, the app refuses and says to withdraw them instead.

## When a qualifier withdraws

- **Before the next stage takes its places from a table.** The next-ranked entrant takes the place. When you ask for a seed proposal after the withdrawal, it lists the next-ranked entrant in the gap.
- **Qualifying bracket into a main draw.** If a player who came through the qualifying bracket withdraws before their first main-draw match has started, a **lucky loser** replaces them. The app picks the entrant who lost in the latest qualifying round, then the best seed, then draws lots. Someone who lost by walkover, withdrawal or disqualification is never picked. If nobody is left, the opponent gets a walkover.

## Bring someone back

A withdrawal is not final. Choose **Reinstate** on the withdrawn row. The app says what reinstating does and asks you to confirm. A paid or approved entry comes back **Confirmed**, unless the player withdrew it themselves. Any other entry comes back **Registered**.

What happens to their matches depends on the format. A finished stage does not change.

- **League or group, still running.** The walkovers their withdrawal gave are taken back, so those matches can be played, and any results the withdrawal removed are put back.
- **Swiss.** They rejoin from the next round. Rounds they missed score nothing.
- **Ladder, still running.** They join again on the bottom rung, or at the place their seed gives if the ladder has had no challenge yet. Their cancelled challenges stay cancelled. Until their next result you can [move them to a better rung](/help/divisions/ladder#place-a-newcomer).
- **Knockout.** Walkovers already awarded because of the withdrawal stay as they are, with one exception. When the entrant's own first-round match was not played and its winner has not started round two, you can choose **Add to bracket** on the waiting entrant. That reverses the walkover and the match is played again.

## Entry fees

Entry fees and refunds belong to registration. See [refunds and disputes](/help/registration/refunds-and-disputes).
