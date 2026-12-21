---
title: Generate fixtures
description: Turn your format and entrants into a list of matches. If the roster changes, a league rebuilds, a knockout updates its draw and a Swiss pairs the next round.
order: 5
related: getting-started/start-scoring, scheduling/board, divisions/lifecycle, scheduling/timezones
---

Fixtures are the matches your format calls for. You make them from the division's **Fixtures** tab, once your entrants are in.

## Generate

1. Open the division and choose **Fixtures**.
2. On the stage card, press **Generate fixtures**. A Swiss stage reads **Draw round 1** instead: one press makes its matches and pairs the first round. On a phone this first button is on the card itself; the stage's other controls are under **Stage tools**. Before you press it, the card reads **Pending** and "No fixtures yet — generate them when entrants are registered." A knockout also says "Needs at least 4 entrants".

![The Fixtures tab of a league division just after Generate fixtures: the notice that 6 fixtures were generated, the stage card marked Active, and Round 1 to Round 3 with two matches each, every one showing No time yet and a Set time button.](/help/getting-started/league-fixtures-generated.webp "A four-entrant league just after Generate fixtures")

The stage turns **Active**. A notice says how many matches are ready, and the matches are listed round by round. A division with more than one round also has a **Round** box beside the filters (**Today**, **Needs result**, **Unscheduled** and **All**). Each choice is one stage's round. When more than one stage has rounds, the box lists them under the stage's name, and a knockout's rounds are named as its own headings name them, such as **Semi-finals** and **Final**. Pick **Round 2** of a group stage and the tab shows that round of that stage alone, open; **All rounds** brings the rest back. Typing in the search box clears the round, because the search reads the whole division, and picking a round clears the search. The matches show **No time yet** with a **Set time** button, and the tab counts them as **to schedule**. On a chess division each match also shows its board number, such as **Board 1**. **Start tournament** appears at the top of the division once there are matches.

> **Example**
> For a league of four players the notice reads **6 matches are ready.** It is three rounds of two matches, so every pair plays once. A knockout of four makes two semi-finals and a final.

On a league the button then goes away, so you do not press it a second time. A Swiss works round by round: **Draw round 1** pairs the first round and leaves the later rounds with empty places (**TBD** against **TBD**, marked **Awaiting draw**), and **Pair next round** seats the players of the next round once every match of the current one has a result.

## When the roster changes before you start

Add someone after you generated, and the stage card tells you, with the control your format needs. The League and Knockout rows were seen on a division of four to six players before **Start tournament**. The Double elimination row follows the product's own tests, which add and withdraw players on a drawn double elimination of four, five and six and then press **Start tournament** and **Update draw**.

| Format | The card says | You press |
|---|---|---|
| League | **Fixtures don't match the roster**, then "Active, but not on a fixture yet:" and the name | **Rebuild fixtures** |
| Knockout | The same notice, and **Update draw** appears beside **Complete stage** | **Update draw** |
| Double elimination | The same notice, with **Update draw** | **Update draw** |
| Swiss | **Waiting for the next round**, then "Not paired this round:" and the names of the players not yet seated | **Pair next round**, or **Unpair last round** then **Draw round 1** to put them in round 1 |

**League.** **Rebuild fixtures** asks "Rebuild this stage's fixtures?" and says how many fixtures it deletes. It also says "Times and courts stay with each match's place in the draw." and "This can't be undone." If the fixtures carry officials, team sheets or linked scoring devices, the box lists them and says you will set them up again. Press **Rebuild** to go ahead, or **Cancel**.

> **Example**
> You generated a league of four, which made 6 fixtures. You add two more players. **Rebuild fixtures** warns that it deletes 6 fixtures. After **Rebuild**, the page says **Rebuilt — 6 fixture(s) replaced. 15 fixture(s) drawn in their place.** Six players make 15 matches in five rounds of three.

**Knockout.** **Update draw** puts a newcomer into a free bye if the bracket has one, and says "1 new entrant placed in a bye." If the bracket has no free place, it draws the bracket again and says "The bracket was drawn again to match the current entrants. Printed scorer sheets for this stage will stop working." A bracket that already has match setup on its lines, such as officials or team sheets, is not redrawn this way. **Rebuild fixtures**, beside it, lists what it clears first. If **Start tournament** is refused with "The draw needs updating — press Update draw first.", the same **Update draw** button appears beside that sentence.

> **Example**
> You generated a knockout of five players, which left 4 matches to schedule. You add a sixth. **Update draw** says "1 new entrant placed in a bye." and the knockout now has 5 matches to schedule, two of them quarter-finals.

**Double elimination.** The bracket has the same frame as a knockout, so the rule is the same. A player who fits the frame, such as a sixth entrant on a drawn five, shows under "Active, but not on a fixture yet:". **Update draw** seats them in a free bye and says "1 new entrant placed in a bye." Even without pressing it, **Start tournament** seats them in that bye. A player who crosses the frame, such as a fifth entrant on a drawn four, needs a new draw, and so does a player who withdraws before **Start tournament**, even one who leaves a field of six for five. **Start tournament** then refuses and says "The draw needs updating — press Update draw first." The refusal carries its own **Update draw** button beside the sentence, on the division page and on the schedule board, and it does the same as the one on the stage card. It says what the redraw did, for example "The bracket was drawn again to match the current entrants." and "Printed scorer sheets for this stage will stop working.", and adds "You can start the tournament now." Press **Start tournament** again and it goes through. After **Start tournament** the same player is a late player: the **Entrants** tab says a player you add takes "a free place in round 1 of the winners' bracket: a bye, or a withdrawn player's place." A double elimination fed from an earlier stage is closed to new players once it has started, and says "This tournament has started — the entrant list is locked."

> **Example**
> You generated a double elimination of five, which has three byes in round 1 of the winners' bracket and a losers' bracket match that nobody can play. You add a sixth player. **Update draw** says "1 new entrant placed in a bye." and the sixth plays seed 3, whose bye they took.

**Swiss.** **Draw round 1** pairs the first round at once, so a player you add after it is not in round 1. The card names them after "Not paired this round:". With more than ten names it shows the count instead ("Not paired this round: 200") and keeps the names folded: press the line to open the list. The league's "Active, but not on a fixture yet:" list folds the same way. While no match in round 1 has a result it says "Swiss pairs one round at a time. To put them in round 1, use Unpair last round, then Draw round 1." Otherwise **Pair next round** seats them in the next round: it stays greyed, saying how many games are still to finish, while the current round has matches without a result.

Once a match in the stage has a result, **Rebuild fixtures** refuses and says "Can't rebuild — this stage already has recorded results. Complete it as it stands, or use Generate to add missing entrants instead." On a league that has started, a player you add gets catch-up matches at once, with no **Rebuild fixtures** button to press. A player who arrives on their own waits on the Fixtures tab, and while no match in the stage has started you can choose **Rebuild fixtures** there instead of catch-up matches. [A division's life](/help/divisions/lifecycle) shows who can still join each format.

## Times and courts

Generated matches have an order but no clock. Each one has a **Set time** button, and the division has a **Schedule** tab with the [schedule board](/help/scheduling/board). Times use your organisation's timezone. Until you set one, the tab says **Times shown in UTC**. See [timezones](/help/scheduling/timezones).

Next: [start and score](/help/getting-started/start-scoring).
