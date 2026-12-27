---
title: A division's life
description: The three stages a division goes through, what Start locks, and who can still join afterwards.
order: 1
related: divisions/settings, entrants/withdrawals, divisions/archive, divisions/ladder
---

A division is **Draft**, then **Live**, then **Completed**. The badge next to the division name shows which one it is in. This page shows you what each stage lets you do.

## Draft

You are setting up. Add entrants and seeds, pick a format, generate fixtures, clear them and try another format. Nothing is scored yet. **Start division** appears once the division has matches (a ladder, which has no fixture list, shows it straight away). When the fixtures look right, choose it.

While the division is a draft, changing the format with fixtures already generated asks first. The **Format** button lists what it will clear: the stages, the unplayed fixtures. It says entrants, seeds and division rules stay, and that you generate the new fixtures afterwards. Choose **Clear and change format** to go ahead, or the keep button to stay on the current format.

## Live

**Start division** locks the entrant list for most formats. The Start dialog says which case you are in. A format that closes the list says "Entrant list closes. Withdrawals still work; no one new can be added.", and the Entrants tab then says the list is locked and that withdrawals still work. A format that takes late players says so instead, and the table below lists them.

Once a stage is running, the **Format** button on **Division rules** shows a lock, and the stage card says "Locked: the stage has started". After the first match has started, the **Division rules** card folds into a **Division rules** button in the **Fixtures** tab's filter bar; press it to open the card.

Who can still join a live division depends on the format and on how far play has gone:

| Format | Late entrant after Start |
|---|---|
| League or group stage that is the division's first stage | Accepted while the stage is running: the new player gets catch-up matches. Refused with "This table has finished. Late players can't join it." once the stage is complete |
| Double elimination that draws from the whole entrant list, with a free place in round 1 of the winners' bracket (a bye, or a withdrawn player's place) | Accepted and seated straight away |
| The same double elimination, with no free place and no match played yet | Added, but waits outside the bracket |
| The same double elimination, with no free place and a match already played | Refused with "Round 1 complete; no slot left." The player is not added |
| Double elimination that takes its places from an earlier stage | Refused: "This division has started — the entrant list is locked." |
| A stage that takes its places from an earlier stage, such as a knockout after a league | Takes no one itself. The add goes to the division's first stage, so the row for that format applies |
| Ladder | Accepted. The new entrant joins the bottom of the ladder, below everyone, and nobody else moves. They can challenge upward straight away, and until their first result you can [move them to a better rung](/help/divisions/ladder#place-a-newcomer) |
| Americano | Accepted, as exactly one person (pick one person from Players); when you add or import them, or approve or promote their registration, anything else is refused by name. On an Americano the rounds after the last started one are redrawn to seat them, and the form says so: "Rounds 5–9 will be redrawn to seat Ana. Rounds 1–4 stay as they are." (**Add and redraw**). On a Mexicano the late player is included at the next draw, and starts level with whoever in the field has sat out the fewest rounds (among ties the lowest placed sits, so a new player with no points can sit next). An add, an import, or your approval or promotion of a registration that would make a 33rd player is refused |
| Swiss that draws from the whole entrant list (no earlier stage feeds it) | Accepted while a round is left to join. Refused with "This Swiss is over." once it has finished, and with "The last round has started, so there is no round left to join." in its last round. Until a round seats them they are listed on 0 points with **Joins round N** |
| Knockout that draws from the whole entrant list, with a free place | Accepted and seated straight away |
| The same knockout, with no free place and no match played yet | Added, but waits outside the bracket |
| The same knockout, with no free place and a match already played | Refused with "Round 1 complete; no slot left." The player is not added |

A league or group stage that is the division's first stage takes late players for as long as it is running, whether or not a match has been played. The Entrants tab says so: "This league has started. An entrant you add here plays catch-up matches against everyone in it." For a group stage it says "This group stage has started. An entrant you add here joins a group and plays catch-up matches." and the form has a **Group** picker that starts on the smallest group. When you add a player, the notice says how many catch-up matches they have and in which rounds, for example "Ana has 4 catch-up matches, in rounds 4, 5, 6, and 7." It also says the new matches have no time or court yet, that their opponents are not notified, and that adding a late player can't be undone: withdraw the player instead. On the Fixtures tab the new matches carry **Catch-up**. A league that is followed by a knockout works the same way until the league is complete. After that the add is refused with "This table has finished. Late players can't join it."

A player who arrives without you adding them, such as someone who [signs up online](/help/registration/open-registration#sign-ups-after-the-division-starts) or a reinstated player who never had a match, waits instead. The Fixtures tab shows **Waiting to join the table** with an **Add to the table** button, which writes their catch-up matches. While no match in the stage has started, the strip also says "Rebuild fixtures would draw it again with the player in it, instead of the catch-up matches" and offers **Rebuild fixtures**. That button asks first ("Rebuild this stage's fixtures?" and how many fixtures it deletes) and then draws the whole stage again with the player in it. Once a match has started, only **Add to the table** is offered.

![The Fixtures tab after a late entrant was added to a full bracket: the Waiting to join the bracket card for Zara Quinn with an Add to bracket button, and below it a Fixtures don't match the roster notice with a Rebuild fixtures button](/help/divisions/late-entrant-card.webp "A late entrant to a full bracket waits on the stage card until you choose Add to bracket. The roster notice below it comes from an earlier version of this screen; the card now stands alone.")

A knockout has a free place when its bracket has an open bye whose holder has not started round two. A seat left by a withdrawn player also counts, if nothing was played on it and the player who got the walkover has not started round two: the walkover the withdrawal gave is reversed. A knockout that takes its places from an earlier stage never takes late entrants. A stepladder or page playoff that is the division's first stage is treated like a knockout here, except that its byes are rungs, so a late player never takes a bye in one: only the seat of a withdrawn player can be taken. A new one cannot be created without a table to draw from. A player who arrives through registration, or who is reinstated, waits outside the bracket until you choose **Add to bracket**.

When there is no free place and nothing in the stage has started, the late entrant shows on the stage card as **Waiting to join the bracket** with the note "Joined after the draw. Not in the bracket yet." and an **Add to bracket** button. That card is the only place that names them: it does not also say "Fixtures don't match the roster". Press **Add to bracket** and, if no place is free, the card says "No slot is left, but nothing has started: use Rebuild fixtures to add Zara." and offers **Rebuild fixtures** under it. **Rebuild fixtures** is offered only while nothing in the stage has started and the schedule is not frozen. If the schedule is frozen, unfreeze it first.

> **Example**
> A knockout of five players has three byes in round one. Zara arrives after Start. You add her on the Entrants tab and she takes a bye seat in round one. In a knockout of eight, with no open place and nothing played, the same action leaves Zara waiting on the stage card. Once a first-round match has been played, adding her is refused.

Someone who drops out goes through [withdrawal](/help/entrants/withdrawals), which repairs the fixtures instead of pretending they never entered.

## Completed

When the last stage completes, the division shows **Completed**. The public page shows a champion banner.

## Common questions

**Can I take back Start?** No. Nothing on the division gives you an undo for Start. In the **Danger zone** on the Settings tab, **Delete division** is refused once a division has started, even if nothing has been scored. Your options are to archive the division and start a fresh one, or to carry on. See [archive and delete](/help/divisions/archive).
