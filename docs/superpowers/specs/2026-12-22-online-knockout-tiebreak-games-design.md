# Online knockout: extra games after a draw

Status: APPROVED by the owner, 2026-12-22 (5 minutes to be ready; not ready in time goes out; two extra games by default). Mockup: `~/seazn-artifacts/2026-12-22_knockout-tiebreak_ktb01/index.html`.

## Why

In a knockout somebody must go through. Today an online knockout game that ends in a draw is recorded as a draw and
held (`needs_organiser` / `tiebreak_owed`): the organiser picks the winner, and any decider is played somewhere else.
The players are already in the room with their cameras on, so Seazn should create the next game there.

## Goals

- After a draw in an online knockout, both players play a short extra game in the same room, without a new check-in.
- The organiser does nothing unless the extra games are drawn too or a player leaves.
- Spectators see that the match went to a tie-break and who won it.

## Not in this version

- Swiss: a draw is half a point each and level players are separated by their results (owner, 2026-12-22).
- A play-off for players tied for first in a Swiss. A knockout stage after the Swiss covers it.
- Armageddon online. Our create call gives both players one clock, and whether Lichess offers another way is unchecked.
- Over-the-board chess. It keeps "Tie-break games, in order", recorded on the pad.

## The rules

1. **When.** The stage is a knockout of any kind, the division plays online, and the game was drawn by any method, including
   the organiser entering "Draw" for a game played on Lichess.
2. **Which games.** One setting per online knockout stage, "Extra games after a draw":
   - Two games: 5+3, then 3+2 (default)
   - One game: 3+2
   - None: I decide
   It replaces "Tie-break games, in order" on an online stage, where that list only has an effect when it is empty.
3. **Colours** swap for each extra game. The first extra game's White was Black in the drawn game.
4. **Ready.** Both players get an "I'm ready" button. The game is created as soon as both have pressed it.
5. **Time limit.** They have 5 minutes from the draw. If only one is ready by then, that player goes through. If neither
   is, the board waits for the organiser. Five minutes gives a dropped connection time to come back.
6. **Camera.** With the camera required, "I'm ready" needs the camera on, by the same check as taking a seat.
7. **Won** (including on time or by resignation): the winner goes through.
8. **Drawn again:** the next game in the setting, with a new 5 minutes. After the last one the organiser decides.
9. **The organiser** can press "Stop and pick who goes through" at any point before the tie-break is decided. A game being
   played is ended by the existing organiser end-game path: the pick is recorded first, then Lichess is told.
10. **Lichess refuses** a game (link revoked, player busy, outcome unknown): the board is held with today's reasons.
11. **Price.** Extra games are included. No credits are charged (owner ruling in the credits design, 2026-11-23).

12. **Words.** New text says "wins the match", never "goes through", because a final has no next round. A player who wins
   the extra games reads "You won the tie-break." (owner, 2026-12-22).

## Approaches

| | How | Trade-off |
|---|---|---|
| **A. Keep one current game, archive the finished one (chosen)** | `fixture_external_play` stays one row per board and always holds the current game. When a game is drawn, it is copied to a history table and the row is reset for the next game | The room, reconcile, sweep and public view keep reading one row. The reset must be done carefully |
| B. One row per game | Change the key to (fixture, game number) | Cleaner data, but every reader and writer of the row changes at once |
| C. A new match per extra game | Add matches to the bracket | Breaks the bracket shape, the schedule and the match count |

## How it works

**Data**
- `fixture_external_play` gains `game_no` (1 for the main game), `ready_by` (the 5-minute limit), `home_ready_at` and
  `away_ready_at`.
- New table `fixture_external_games`: one row per finished game of a board, (fixture, game_no) unique, with the Lichess
  game id, clock, White's side, moves, clocks, how it ended, and its start and end.
- The setting is stored on the stage on our side, not in the engine config. An online stage's rung list follows it:
  `["blitz"]` for every setting, because both clocks are blitz. "None" stores it too, so that the engine waits in its
  tie-break and the organiser picks on Match Day (owner, 2026-12-22).

**Drawn game to next game**, in one transaction, guarded on the Lichess game id so that it happens once:
1. The draw is written to the engine as today. The engine moves to its tie-break phase.
2. The game is copied to `fixture_external_games`.
3. The row is reset: next `game_no`, colours swapped, `ready_by` set, ready stamps, game id, moves and every game time
   cleared, including `started_at`, `game_over_at` and `finished_at`.

**Creating it.** The second "I'm ready" calls the existing create path, which for `game_no` above 1 takes the clock from
the setting, the colours from the row and the time window from `ready_by`. Today it takes them from the division, the
engine and the check-in window. Adopting a lost create must also check that the game id is not one already in history:
a two-game match can repeat players and clock.

**Recording it.** A decisive extra game writes `boardgame.tiebreak {rung: "blitz", winner}`, which already exists. A drawn
one is kept in history only: the engine has no "this tie-break was drawn" event and does not need one here. No engine
change.

**The 5 minutes** are settled by the waiting player's own room refresh, with the sweep as a backup. The walkover is
written through the engine, which allows one during a tie-break.

**What must change so it does not undo this**
- The sweep must not treat a waiting extra game (`pending`, no game id, check-in long closed) as "never started", nor
  close its camera rooms.
- Reconcile must not close the board while an extra game is owed or being played.
- A page reload between games must let a seated player back in.
- Camera evidence is judged per game, against that game's own start and end.

## What people see

- **Player:** "It's a draw. You both play an extra game", the clock and their colour, "I'm ready", the time left, and
  whether the opponent is ready. On a phone this card sits above the board. Then the board, from their side. Then who went through.
- **Organiser, Match Day:** the board reads "Tie-break", with who is ready and the time left, the games so far, and "Stop
  and pick who goes through". It counts as a board that needs them only when they must decide.
- **Public:** "½–½ · Meena Rao won the tie-break", and each game with its clock and result.

New text is in four languages. Help pages: knockout deciders, chess, Match Day, and the player's guide.

## Tests

One happy path per rule: won in extra game 1; drawn, then won in game 2; drawn twice, organiser decides; one ready at 5
minutes; neither ready; the organiser stops it; setting "None". Two concurrent "ready" presses create one game. The sweep
leaves a waiting extra game alone. One browser walkthrough: a four-player knockout, a drawn semi-final, an extra game,
the winner in the final.

## Unproven, to settle first

- Reading the code, a camera starts again when a second game arrives, but nobody has run it. The first task proves it in a
  browser. If it does not, the camera stays connected between games instead.
- Lichess players can press Rematch on Lichess's own site. That game is not ours and must be ignored; the first task
  checks what we see when it happens.
