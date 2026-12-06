---
title: Americano and Mexicano
description: Run a rotating-partner evening for individual players. Draw rounds, rank by personal points, handle no-shows and sit-outs, and finish the session.
order: 8
related: divisions/lifecycle, divisions/add-a-match, scoring/basics
---

In an **Americano** or a **Mexicano** you enter alone, and the app deals you a new partner every round. Every point you win counts for you personally, whoever your partner was, and one leaderboard of individual players decides the evening. You choose the format when you build the division: the format picker lists it as **Americano & Mexicano**, with the templates **Americano** and **Mexicano**.

- **Americano.** The whole rotation is fixed in advance, so you play with many different partners. **Generate fixtures** draws every round at once.
- **Mexicano.** The pairings re-rank each round from the live points, first and fourth against second and third, so games stay close. **Generate fixtures** draws round 1, and you draw each later round yourself.

## What you need

- **Individual players.** A division that takes teams or pairs is refused: "Americano and Mexicano rotate individual players into pairs; this division takes teams. Choose another format, or a division of individual players." A team that has already been entered has to be withdrawn, or its players entered one by one.
- **At least 4 players and at least 1 court.** With fewer players the app refuses with "An americano or mexicano needs at least 4 players, and only 3 can play. Add players, or complete a session that has started." (the sentence names how many can play) With no court it says "This session has no courts. Set at least 1 court for the stage, then generate."
- **A points-based scoring rule.** A division that records only a winner is refused: "Americano and Mexicano rank by points; this division records only a winner. Choose the Score rules."

Score boxes on the division page work only in the sport **Any other game** for now. In other sports the boxes are refused, so use Any other game for an americano or mexicano evening.

## Draw the next round, and finish

On a Mexicano the stage card leads with **Draw next round**. Press it once every court of the round has finished: "The next round is drawn." While a court is still playing the button waits, and its reason names the round and the courts: "Round 2 is still being played on court 3. Draw the next round once that court has finished." While a withdrawal is being applied in the division it says "A withdrawal is being applied in this division. Draw the next round once it has finished." Before round 1 exists the reason is "No round of this mexicano is drawn yet. Use Generate fixtures to draw the first round; Draw next round draws the rounds after it."

**Finish** sits in the **More** menu on the stage card. While a match is still open it waits, with the reason beside it; once every match is finished it shows the note "Complete the session and lock the final table." **Finish is the only thing that ends a Mexicano.** Nothing ends it for you, not even when every drawn match has been played, so the leaderboard stays open for another round until you press Finish. Pressing it locks the final table. A court that was forfeited, abandoned, finalized or cancelled never stops you drawing the next round or finishing. A cancelled court counts as finished.

An Americano has no Draw next round, because every round was drawn when you generated it. When the division's auto-progress is on, it completes itself after its last round. Otherwise press **Complete stage**, like a league. A Mexicano never ends by itself: only **Finish** does, auto-progress or not.

## The ranking

The leaderboard ranks by total points, then point difference (**Diff**), then matches won (**Won**). The page says it itself: "Ranked by total points, then point difference, then matches won. Players level on all three share a place, shown as 2=, and are listed by name."

This is the one table of the session, kept up to date after every result, no-show, abandoned court and withdrawal. The public **Standings** tab, the Standings export and the standings in the API show the same players in the same places, one row per player. A rank cannot be pinned on it: "Ranks can only be pinned on a league, group or Swiss table."

On the public **Standings** tab the table is headed **Player**. It has a **Byes** column, a credited total shows its credit beside the name ("incl. 1.5 avg"), a shared place reads 2=, and the ranking sentence sits under the table. When two players share first place, the page names them **Joint winners**. When more than two share it, no champion is named.

## Sitting out, and the bye credit

When the players do not fill the courts, some sit out a round. The **Byes** column counts the rounds a player sat out.

On a Mexicano, whoever has sat out the fewest rounds sits out next. A round the player was credited for without playing counts as sitting out here: as a partner or opponent of a no-show, or on an abandoned court. So a player credited that way sits out later than the **Byes** column alone suggests. Among players with the same count, the lowest placed sits. Only the courts the field can fill are used. A player who joins late starts with no sit-outs, so when the field is bigger than the courts' seats they are first to sit, until they have caught up with the rest of the field.

So that sitting out does not cost anyone their place, the stage has a **Session settings** card with **Players sitting out a round**:

- **Score their own average.** Each sat-out round is credited with a credit equal to the player's own average, which is their points divided by the games they played. The table shows the credit to one decimal place, for example "incl. 1.5 avg", and the hover text says "Includes 1.5 credited for rounds sat out".
- **Score nothing.** The credit is 0: a sat-out round adds no points.

The card's other setting, **How a round is played**, offers **Play the game out**. **Timed rounds (not available yet)** is shown but cannot be chosen, and saving it is refused with "Timed rounds are not available yet. Choose to play each game out for the round format."

Choose both settings before play starts. After the first match of round 1 has started the card is locked, and says "These are locked because round 1 has started."

## A player who does not turn up

On the match, press **Record a no-show**. It asks "Who did not turn up?": tick each absent player and press **Record no-show**. The match is recorded as a **Walkover**, and the players who did turn up are credited. An absent player gets nothing for the match. Their partner and both opponents are credited, and nobody is given a win for it. Only a player seated in that match can be ticked, and a match that is already settled refuses with "This match is already settled, so a no-show can't be recorded on it."

## An abandoned court, and a cancelled one

If a court cannot finish, **Abandon** it as you would any match (see [scoring basics](/help/scoring/basics#if-a-match-is-abandoned)). An abandoned court credits each of its four players. For that reason **Share the points** is not available on an americano or mexicano, and the Match rules show it disabled with the reason: "An americano or mexicano abandon credits each of the four players, so it cannot be shared. Choose another abandon rule." An abandoned court cannot be settled either: "An abandoned americano or mexicano court counts for each of its four players, so it can't be settled." A **cancelled** court is different: it credits nobody, and it counts as finished for Draw next round and Finish.

## What the app refuses

- **Add match.** Rounds are drawn, not added, so [Add match](/help/divisions/add-a-match) is refused. On a Mexicano the message is "Mexicano rounds are drawn with Draw next round, once every court of the round has finished." On an Americano it is "Every round of an americano is drawn when you generate it, so a single match can't be added."
- **Draw next round on an americano.** It says "Drawing the next round is for a mexicano session only. Use Generate fixtures for this stage."
- **Merging two players who played in the same session.** Two records that played in the same round are two different people, so the app refuses the merge and tells you to keep both.
- **A withdrawal.** The player's matches that are not finished are voided, so the other players in them lose that game. The points the player earned stand.

## Common questions

**Can I add a player after round 1?** Yes. See [a division's life](/help/divisions/lifecycle). On a Mexicano, when the field is bigger than the courts' seats, they sit out until their sit-outs match the rest of the field.

**Why can't I change the bye credit?** It locks once round 1 has started. Change it before the first match.
