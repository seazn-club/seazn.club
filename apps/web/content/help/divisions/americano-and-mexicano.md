---
title: Americano and Mexicano
description: Run a rotating-partner evening for individual players. Set rounds, courts and round length, rank by personal points, and handle no-shows, late arrivals and leavers.
order: 8
related: divisions/lifecycle, divisions/add-a-match, scoring/basics
---

In an **Americano** or a **Mexicano** you enter alone, and the app deals you a new partner every round. Every point you win counts for you personally, whoever your partner was, and one leaderboard of individual players decides the evening. You choose the format when you build the division: the format picker lists it as **Americano & Mexicano**, with the templates **Americano** and **Mexicano**. Choose the sport and its variant first, because the sport decides how a court is scored. Each sport uses its own scorer: a court row opens the same scorer the sport has everywhere else.

- **Americano.** The whole rotation is fixed in advance, so you play with many different partners. **Generate fixtures** draws every round at once.
- **Mexicano.** The pairings re-rank each round from the live points, first and fourth against second and third, so games stay close. **Generate fixtures** draws round 1, and you draw each later round yourself.

## What you need

- **Individual players.** A division that takes teams or pairs is refused: "Americano and Mexicano rotate individual players into pairs; this division takes teams. Choose another format, or a division of individual players." A team of several people that has already been entered is refused when you generate ("An americano or mexicano is played by individual players. Withdraw the team entrants, or enter their players one by one."): withdraw it, or enter its players one by one. A team with exactly one member is one player, and is seated like any other.
- **A person behind every entry.** On the **Entrants** tab, **Add entrant** stays off until you pick someone under **Player** or create them with **+ New player**, and the form says: "Pick or create a player first: Americano and Mexicano seat people, not typed names." A CSV import is not held to this.
- **At least 4 players, and at most 32.** A larger field is refused with "Americano and Mexicano take at most 32 players; split the field into two sessions." Run two sessions instead.
- **At least 1 court.** With fewer players the app refuses with "An americano or mexicano needs at least 4 players, and only 3 can play. Add players, or complete a session that has started." (the sentence names how many can play) With no court it says "This session has no courts. Set at least 1 court for the stage, then generate."
- **A points-based scoring rule.** A division that records only a winner is refused: "Americano and Mexicano rank by points; this division records only a winner. Choose the Score rules."

Americano and Mexicano are offered in **Any other game**, badminton, carrom, table tennis and tennis. Each court is scored in that sport's own scorer, and a pair's points are the smallest unit the sport counts, summed across every game or set played: rally points in badminton and table tennis, **games** in tennis, carrom points, and the score in Any other game.

## Set up the session

The stage has a **Session settings** card. Set it before play starts. Once round 1 has started the card is locked ("These are locked because round 1 has started."), and a save is refused with "The session settings are locked because round 1 has started." The first thing recorded on any match counts as the start, a note included. Saving the same format again in the **Format** dialog keeps the courts and the rounds the card holds. Choosing Americano or Mexicano there for the first time sets the session to the division's own courts, up to 8, however many players have signed up so far.

- **Players sitting out a round.** See [Sitting out, and the bye credit](#sitting-out-and-the-bye-credit).
- **How a round is played.** **Play the game out** ends each court when the game ends, as in any match. **Timed rounds** ends each court when the scorer calls Time (see [Timed rounds](#timed-rounds-and-call-time)). A timed session asks for **Minutes per round**: choose 10, 12, 15 or 20, or **Other** for any whole number from 5 to 120. It opens on 12. The length is shown to the scorers; nothing counts down.
- **Courts.** A stepper from 1 up to the number of courts the field can fill, four players a court, and never more than 8. The hint reads "Four players a court: 12 players fill up to 3." The panel uses your sport's own word, so in table tennis it says table and in carrom it says board. Only as many courts as the field can fill are used. A higher number you chose earlier is kept, so if more players join before the draw, those courts are used again.
- **Rounds** (Americano only). A stepper from 1 to 60, with a hint in plain words, for example "11 rounds: everyone partners everyone once." With enough courts, everyone partners everyone once at the full-rotation round count, and the hint says at which round that is. Otherwise nobody repeats a partner for the first N rounds ("3 rounds: no pair repeats, but some pairs never meet"), and beyond that some pairs play together more than once ("some pairs play together more than once"). A Mexicano has no number of rounds: you draw one round at a time.

The rounds and the courts are fixed once the rounds are drawn ("The rounds are drawn, so their number is set. Undo the draw to change it."). Undo the draw first to change them.

**To play a shorter match**, set it in the stage's rules, not here: open the stage's **Match rules** and choose, for example, **Best of 1**, or in tennis a shorter **Set type**, such as **Short sets (to 4, TB at 4–4)**. Any other game has no match length to set. The pair's points are summed across the games or sets that were played, so a shorter match means fewer points on the table.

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

On a Mexicano, whoever has sat out the fewest rounds sits out next, so the sit-outs stay even. A round the player was credited for without playing counts as sitting out here: as a partner or opponent of a no-show, or on an abandoned court. So a player credited that way sits out later than the **Byes** column alone suggests. Among players with the same count, the lowest placed sits. Only the courts the field can fill are used. A player who joins late starts level with whoever in the field has sat out the fewest rounds, so they tie with the players who have sat out the fewest. Among ties the lowest placed sits, so a new player with no points can be the one to sit next.

So that sitting out does not cost anyone their place, **Players sitting out a round** on the **Session settings** card chooses what a sat-out round is worth:

- **Score their own average.** Each sat-out round is credited with a credit equal to the player's own average, which is their points divided by the games they played. The table shows the credit to one decimal place, for example "incl. 1.5 avg", and the hover text says "Includes 1.5 credited for rounds sat out".
- **Score nothing.** The credit is 0: a sat-out round adds no points.

Choose it before play starts; it locks with the rest of the card.

## Timed rounds, and Call time

In a timed session each court is played for the round length, and the scorer ends it. On the organiser's page, open the match's **Match actions** panel and press **Call time**; a scorer on a device link sees the same button under the pad. On a phone in badminton, tennis, carrom and **Any other game**, that scorer presses the **i** at the top right of the pad and finds it in **Match details**. It asks "Call time at 15–12?" and says who wins ("Ana and Dev win. This ends the match." or "A draw. This ends the match."). Press **Call time** again to confirm, or **Keep playing**.

- **The score at Time stands as the result.** Both pairs bank the points as recorded, summed across games or sets as above, and the higher side wins. A level score is a draw, with no winner. A court called at 0–0 stands at 0–0.
- **After Time, only undo.** The scorer cannot add a point or a result: "Time has been called on this match; undo it to keep scoring." Undoing the Time reopens the court. A second Time is refused: "Time has already been called on this match; undo it to keep scoring."
- **Only on a court in play.** Time is offered once the match has started and before it is decided. A match that is already decided refuses with "This match is already decided, so Time can't be called on it."
- **A session that plays the game out has no Call time.** The button is not shown, and the refusal says "This session plays each game out, so Time can't be called. Play the match to its end."

## A player who does not turn up

On the match, press **Record a no-show**. It asks "Who did not turn up?": tick each absent player and press **Record no-show**. The match is recorded as a **Walkover**, which its court keeps showing, and the players who did turn up are credited. An absent player gets nothing for the match. Their partner and both opponents are credited, and nobody is given a win for it. Only a player seated in that match can be ticked, and a match that is already settled refuses with "This match is already settled, so a no-show can't be recorded on it."

## An abandoned court, and a cancelled one

If a court cannot finish, **Abandon** it as you would any match (see [scoring basics](/help/scoring/basics#if-a-match-is-abandoned)). What it is worth depends on the session:

- **In a session that plays the game out,** an abandoned court credits each of its four players, as a sat-out round.
- **In a timed session, after Start,** the court keeps its recorded score: it is counted as it stands (0–0 included), the side ahead wins, and a level score is no win. Nobody is given a bye credit for it.
- **In a timed session, before Start,** the court has no score to keep. It counts as unplayed, and credits each of its four players as in a session that plays the game out.

Because an abandoned court is never shared, **Share the points** is not available on an americano or mexicano, and the Match rules show it disabled with the reason: "An americano or mexicano abandon cannot be shared: the court credits its four players, or in a timed session after Start keeps its score. Choose another abandon rule." An abandoned court cannot be settled either: "An abandoned americano or mexicano court can't be settled: it credits its four players, or in a timed session after Start keeps its score." A **cancelled** court is different: it credits nobody, and it counts as finished for Draw next round and Finish.

## Late arrivals and leavers

**A late arrival.** After Start, a late arrival is added as exactly one person: pick one person from **Players** for them. When you add someone yourself, import them, or approve, confirm, mark paid or promote their registration, anything else is refused by name, "The session has started, so a late arrival joins it as one player. Pick one person from Players for them, then add them." (a name with no person, a pair or a team of several). An import's preview lists each row the session cannot take, before anything is added. On an Americano, the Entrants tab says what will change before you add them: "Rounds 5–9 will be redrawn to seat Ana. Rounds 1–4 stay as they are." The button is **Add and redraw**. Rounds up to the last one that has a started match stay as they are, and the rounds after it are drawn again with the new player. When every round has started there is nothing to redraw: the notice says "Every round has started, so there are no rounds left to redraw. Ana is added but plays no round." On a Mexicano the new player is included at the next draw. If you add a player after you generate round 1 and before you start, round 1 is drawn again with that player, and the Entrants tab says so before you add them. When a registration is withdrawn while its player is still in the session, a player who moves up from the [waiting list](/help/registration/waitlist) and is confirmed at once takes the freed place: a round that has not started, and that the leaver was already part of (playing or sitting out), is drawn again with the promoted player in it, unless someone else has waited longer for a place. A round drawn before the leaver joined stays as it is, and the promoted player joins from the next one. When the promoted player must first pay or be approved, a round the leaver was part of is drawn again without them, and the promoted player joins as any other late arrival once their entry is confirmed. When you add or import someone who would make a 33rd player, or approve, confirm, mark paid or promote their registration, it is refused by name ("Americano and Mexicano take at most 32 players; split the field into two sessions."); a player whose registration is confirmed without you, by a card payment or because a withdrawal moved them up from the waiting list, stays on the Entrants tab but is not seated past the cap. They wait for a place: when a player leaves, the one who has waited longest is seated in their place, in the rounds that are drawn again. On a Mexicano, **Draw next round** is then refused until you withdraw enough players to leave 32, and the next draw includes everyone who is left. The table marks them "joined round N" when that round is part of the night; a player added after every round has started has no such mark.

**A leaver.** A player who leaves keeps the points they played and the byes they earned, and the table shows "left after round N" beside the name. Their matches are dealt with by state. A round that has not started is drawn again without them. Each court keeps its time, its officials and its scoring link, so a sheet you have already printed still opens the match on that court, and a phone already open on it [loads the new names](/help/scoring/device-links#if-the-players-change-while-the-link-is-open). In the rounds they stayed for, a court that has not started is recorded as a no-show for them, with the other three credited, a court in play is abandoned (see above), and a court that is finished stands. A person who is withdrawn before they ever entered the field, such as a late joiner withdrawn before the first round they would have played, is not on the table at all.

**Changing who an entry is.** Before you start, you can give an entry another player by editing its roster, syncing it from the squad, or importing onto it: the old player leaves and the rounds are drawn again with the new one. An entry that becomes two people is not seated until it is one person again. After Start an entry keeps its player, because the points already played are theirs, and the change is refused by name: "The session has started, so this entry keeps its player. Withdraw them, then add the other player as a new entry." A player who claims their own place by the join link keeps their seat and points.

The Entrants tab lists your players, not the pairs each draw makes from them. To change who plays, change or withdraw the player's own entry.

**A leaver who comes back.** Choose **Reinstate** on their row and they are back in the field from the next round that can still be drawn. The rounds they were away for are missed: neither a bye nor a credit. The byes they sat before leaving stand. If they leave again, the byes of every stretch they played still stand and every gap stays missed. If they leave again before a round of their return has started, it is as if they never came back. Merging two records of the same player keeps every round either record was in the field for. An entry that is not one person (a name with no person, a pair or a team of several) comes back to the list after Start but plays no round, and the Entrants tab says so: withdraw it and add the player by picking one person from **Players**.

## What the app refuses

- **Add match.** Rounds are drawn, not added, so [Add match](/help/divisions/add-a-match) is refused. On a Mexicano the message is "Mexicano rounds are drawn with Draw next round, once every court of the round has finished." On an Americano it is "Every round of an americano is drawn when you generate it, so a single match can't be added."
- **Draw next round on an americano.** It says "Drawing the next round is for a mexicano session only. Use Generate fixtures for this stage."
- **Merging two players who played in the same session.** Two records that played in the same round are two different people, so the app refuses the merge and tells you to keep both.
- **A 33rd player added by you, or a registration you approve or promote for them.** "Americano and Mexicano take at most 32 players; split the field into two sessions."
- **Draw next round with more than 32 players.** "This session has 33 players and takes at most 32. Withdraw players until 32 are left, then draw the next round."
- **A withdrawal.** The points the player earned stand. See [Late arrivals and leavers](#late-arrivals-and-leavers) for what happens to their other matches.

## Common questions

**Can I add a player after round 1?** Yes, as one person. See [Late arrivals and leavers](#late-arrivals-and-leavers) and [a division's life](/help/divisions/lifecycle). They start level with whoever in the field has sat out the fewest rounds.

**Why can't I change the bye credit, the round length, the courts or the rounds?** The settings lock once round 1 has started, and the rounds and the courts are fixed once the rounds are drawn. Change them before the first match, or undo the draw.
