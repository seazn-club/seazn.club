# Rulebook W7 — americano, mexicano, ladder (× 11 sports)

> **2026-12-03, APPROVED — ruling 321** (owner "approve and record all rules"). Every row is signed. Each row's status still says where it came from:
> - **OWNER 307–320** restates a ruling the owner gave in the 2026-12-03 brainstorm. Rulings 319 and 320 came from the builder check. Each question was answered with the recommended option. The batch sign-off of every row will be **ruling 321**, at design approval.
> - **OWNER C9** restates the 2026-11-03 team-sport ruling (option 2).
> - **REC (applied)** marks a recommendation the owner told the designer to apply ("apply rec", 2026-12-03). It is shown to the owner but is not an owner ruling.
> - **designer's call** is the design's own call (design §10). It waits for the batch sign-off.

- **Date:** 2026-12-03 · **Wave:** W7 · **Rows:** `americano`, `mexicano`, `ladder` × 11 sports, in registry order: football, cricket, boardgame, carrom, generic, volleyball, badminton, tabletennis, tennis, icehockey, hockey. That makes **33 cells**.
- **Inputs read:**
  - brief `W7-americano-mexicano-ladder.md`
  - `_RULES.md`
  - design `../2026-12-03-format-matrix-w7-americano-mexicano-ladder-design.md`
  - the recon of origin/main `91b69f6960` (engine ^11.2.0, tag v11.2.0)
  - the club-practice research of 2026-12-03 (sources cited per row)
- **How the code facts were established:** by reading, except for the engine rotation and bye simulation. Every "today" is a hypothesis for the truth run (R5).
- **Rule ids:** `RB7-<area><n>`. The areas are:

  | Area | Covers |
  |---|---|
  | E | empty and degenerate cases |
  | S | scoring |
  | A | americano rotation |
  | B | byes |
  | T | timed |
  | L | leaderboard and order |
  | M | mexicano |
  | O | off-script |
  | D | ladder |
  | R | refusals and entitlement |

  Engine rule rows get their own ids (`X-AM-n`, `X-MX-n`) when they land.
- **Words used here:**
  - *n* is the number of active players in the session.
  - *c* is the number of courts the organiser gave.
  - *c\** = min(c, ⌊n/4⌋) is the number of courts actually used in a round.
  - *R* is the number of rounds.
  - A **bye** is a seat the draw withheld from a present player.
  - A **missed round** is a round a player was absent for (not yet joined, or left).
  - **Terminal** means decided, finalized, forfeited, abandoned or expunged.

## 1. Authority and citations

- **No federation governs** americano, mexicano or ladders. FIP, LTA, BWF, ITTF and USAP write no rules for them. Every row is therefore a **product rule**, set by the owner from club practice (design §1 owner frame: club and county, not national).
- Club-practice sources, cited per row:
  - Rnkd guides: https://rnkd.pages.dev/guides/padel-americano-format-explained
  - Fenix: https://fenixplay.app/en/blog/mexicano-padel-tournament/
  - americano-padel.com
  - Skedge
  - Lacey Green ladder: https://clubspark.lta.org.uk/LaceyGreenTennis/Play/Ladders
  - GT Tennis Club: https://thetennisclub.github.io/gtc/tennis.ladderrules.html
  - Playmore: https://join.playmore.pl/en/challenger/
- **The match layer** (how a single match is scored) stays each sport's own rules (ruling 11). W7 adds only the short default variant and the "time called" ending.

## 2. Empty and degenerate cases first (R13)

| id | rule | source | status |
|---|---|---|---|
| RB7-E1 | americano/mexicano with **0 players**: Generate is refused with a named reason. No empty round is ever produced, and an empty draw is a failure | R13 | OWNER 321 (designer's call) |
| RB7-E2 | **1–3 players** (n < 4): refused at Generate. "Americano needs at least 4 players" | R13 | OWNER 321 (designer's call) |
| RB7-E3 | **c = 0** courts: refused at Generate | R13 | OWNER 321 (designer's call) |
| RB7-E4 | **c < ⌊n/4⌋**: allowed. c\* = c, and the surplus players are byes under RB7-B1 (n − 4c\* byes per round). The exact schedule (RB7-A2) does not apply, and fewest-repeats (RB7-A5) does | OWNER 309, 310 | OWNER 321 (designer's call) |
| RB7-E5 | **Mexicano, all players withdrawn or left** mid-session: Draw next round is refused ("no players left"). The table freezes, and Finish stays offered | R13, OWNER 314 | OWNER 321 (designer's call) |
| RB7-E6 | **Mexicano, fewer than 4 active players remain** after leavers: Draw next round is refused with the reason. Finish is offered | OWNER 314 | OWNER 321 (designer's call) |
| RB7-E13 | **Americano drops below 4 present players** (leavers, withdrawals): the remaining unplayed rounds are cancelled and the stage can be completed. Nothing is refused retroactively, and played results stand | OWNER 314 | OWNER 321 (designer's call) |
| RB7-E15 | A mexicano court **cancelled** by the organiser counts as finished: nobody is credited, it is not a sit-out, and the next round draws | A1 | OWNER 327 |
| RB7-E14 | **More than 32 players** in an americano/mexicano session: refused at setup with guidance | supported field | OWNER 321 (designer's call) |
| RB7-E7 | **A mexicano round where every match was forfeited or abandoned**: every present player gets the bye credit and every absent player 0 (RB7-O1–O3). The next round draws normally | OWNER 314 | OWNER 314 |
| RB7-E8 | **Americano, R = 0** rounds requested: refused at setup. Mexicano has no round count (it is open-ended, RB7-M5), so the row does not apply to it | R13 | OWNER 321 (designer's call) |
| RB7-E9 | **Ladder of 0 or 1 entrant**: the ladder can start, but no challenge is possible. The challenge screen says "nobody in range", never an empty list without a reason | R13 | OWNER 321 (designer's call) |
| RB7-E10 | **Challenge with nobody in range** (top rung, everyone above is Away or withdrawn, or every rival is in cooldown): the Challenge action is absent with the reason shown | OWNER 317 | OWNER 321 (designer's call) |
| RB7-E11 | **A leaderboard with no decided match**: every player is shown at 0, all tied, shared place 1. Never an empty table | R13 | OWNER 321 (designer's call) |
| RB7-E12 | **Every sweep and invariant** asserts that it checked at least one item and records the count (R25) | R25 | OWNER (programme) |

## 3. Scoring a match (OWNER 307)

| id | rule | source | status |
|---|---|---|---|
| RB7-S1 | An americano/mexicano match is scored on the sport's normal scorer: pad or console, remote scoring, stream | Q1 | OWNER 307 |
| RB7-S2 | Personal points = the smallest unit the pair won. Badminton: rally points. Table tennis: points. Tennis: **games**. Carrom: points. Generic `score`: the score. Both players of a pair bank the pair's points | Q1 | OWNER 307 |
| RB7-S3 | Points come from an engine **per-sport points table**, keyed by sport, one entry per offered sport. A sport with no entry is refused for americano/mexicano at the builder and the server | R28 | OWNER 321 (designer's call) |
| RB7-S4 | **No default or new variant** (OWNER 329, amends 307, withdraws 324): the division's sport and variant are chosen before the format and stand. Match length for an americano/mexicano stage is set in the stage's rules (match-scope keys: badminton/table tennis `bestOf`, `setTo`; tennis `bestOf`, `set`; carrom `bestOf`, `gameTo`). Personal points sum across every game or set played | owner, 2026-12-03 | OWNER 329 |
| RB7-S5 | Generic `win_loss` has no points unit, so americano/mexicano is refused on it, with "choose Score" | trap 2 | OWNER 321 (designer's call) |
| RB7-S6 | The panel never posts `generic.result` for a non-generic sport, and never prints a raw server error to the organiser | D1 | OWNER 307 |
| RB7-S7 | Every offered sport is proved by scoring a row **through the panel** and seeing the table move, not only through the reducer | blog P2 carry | OWNER (carry) |
| RB7-S8 | A match scored through the normal fixture console (not the panel) awards the same points as through the panel. One path, not two | R15 | OWNER 321 (designer's call) |

## 4. Americano rotation (OWNER 310)

| id | rule | source | status |
|---|---|---|---|
| RB7-A1 | Each round seats c\* courts of 4. Each court is 2 pairs; the other n − 4c\* players are byes | format | OWNER 310 |
| RB7-A2 | **Exact case.** If n ≡ 0 or 1 (mod 4) and c ≥ ⌊n/4⌋, the full schedule is a **whist** schedule: every unordered pair of players partners **exactly once**. Each pair of players also opposes exactly twice (the whist property) | Finney whist, via Rnkd | OWNER 310 |
| RB7-A3 | Full length, exact case. n ≡ 0 (mod 4): **R = n − 1**, no byes. n ≡ 1 (mod 4): **R = n**, one bye per round, each player sits exactly once. Distinct partner pairs at full length = **n(n−1)/2**. Derivation: per round, 2c\* = n/2 pairs (≡0) or (n−1)/2 pairs (≡1), times R | derived | OWNER 310 |
| RB7-A4 | Worked counts (exact case, full length): n=4: 3 rounds, 6 pairs. n=5: 5 rounds, 10. n=8: 7 rounds, **28**. n=9: 9 rounds, 36. n=12: 11 rounds, 66. n=13: 13 rounds, 78. n=16: 15 rounds, 120. n=17: 17 rounds, 136. Today: 8 → 21/28, 12 → 33/66, 16 → 45/120 | derived; today's sim | OWNER 310 |
| RB7-A5 | **Other cases** (any n outside RB7-A10's table, or c < ⌊n/4⌋): a **deterministic heuristic**. Fewest repeat partners, then most distinct opponents, bye gap ≤ 1, and the same draw for the same seed. Bound: repeats after R rounds ≤ max(0, 2c\*·R − n(n−1)/2) whenever that bound is achievable. The **reference agent derives** the maximum no-repeat round count per (n, c) and asserts: **zero** repeat partners whenever R ≤ it; otherwise legality plus the bound. It is **not** checked against an exact optimum | derived bound; R8 | OWNER 321, **amended by OWNER 325** |
| RB7-A5a | **The bar (ruling 325, amends A5):** for n with no exact whist schedule, zero repeat partners for every R ≤ min(⌊n(n−1)/(4c)⌋, n−1), then fewest repeats. The reference checks this bar, not the theoretical optimum | engine plan T5; E3 | OWNER 325 |
| RB7-A10 | Exact whist **lookup tables** for n ∈ {4, 5, 8, 9, 12, 13, 16, 17, 20, 21, 24} (with c ≥ ⌊n/4⌋) | Finney whist | OWNER 321 (designer's call) |
| RB7-A11 | Supported field: **up to 32 players** (RB7-E14 refuses more) | — | OWNER 321 (designer's call) |
| RB7-A12 | Redraws (late join, early leave) run the RB7-A5 heuristic from the played history. The reference asserts legality plus the bound, not an optimum | OWNER 314 | OWNER 321 (designer's call) |
| RB7-A6 | The organiser chooses R. Any R ≤ the full length of an exact schedule has **zero** repeat partners, because every prefix of a whist schedule is repeat-free | Q4 | OWNER 310 |
| RB7-A7 | Tests count the pairs the rulebook expects (RB7-A3–A5), never only the pairs produced (trap 1) | R9, R25 | OWNER (programme) |
| RB7-A8 | The draw is deterministic given the players, c, R and the stage's stored draw seed. Generating twice gives the same schedule | R27 second call | OWNER 321 (designer's call) |
| RB7-A9 | Every round of an americano is seated at Generate. A sit-out is no row. Every played row holds a time AND a court after Auto-schedule (W4 carry) | W4 carry | OWNER 2026-11-09 |

## 5. Byes (OWNER 309)

| id | rule | source | status |
|---|---|---|---|
| RB7-B1 | **Even rotation**, both formats. After every round, max − min of the per-player bye count over present players is **≤ 1**. Nobody sits twice before everyone has sat once | Rnkd; Fenix | OWNER 309 |
| RB7-B2 | Expected byes per player after R rounds, all present throughout: ⌊R(n−4c\*)/n⌋ or ⌈R(n−4c\*)/n⌉ | derived | OWNER 309 |
| RB7-B3 | Today: the pivot (player 0) never sits. 5 players → 4,3,3,3,3 games; 6 → 5,3,3,3,3,3. Each violates B1 | sim | — (today) |
| RB7-B4 | The bye credit setting is chosen before round 1 and **locked** once round 1 starts. **Own average** (default) or **nothing** | Q3 | OWNER 309 |
| RB7-B5 | Own average = the player's points ÷ games played, at read time. Credit = byes × that average. It is derived on read and never stored. With 0 games played the average is 0 | Q3 | OWNER 321 (designer's call) |
| RB7-B6 | Mexicano sitters follow RB7-B1: those with the **fewest sit-outs so far sit** first (nobody sits twice before everyone has sat once). Among players tied on sit-outs, the **lowest placed** (RB7-L1 order) sits. Rank alone never picks sitters | Q3; E4 | OWNER 309, 326 (corrects the drafted "fewest byes play") |
| RB7-B7 | A missed round (absent before joining, RB7-O5) is not a bye. It earns 0 and is not credited | Q8 | OWNER 321 (designer's call) |
| RB7-B9 | A late joiner's bye count starts at the **present field's minimum bye count** at the moment of joining, so B1 holds among present players every round | B1 with O5 | OWNER 321 (designer's call) |
| RB7-B10 | A no-show credit or a game-out abandoned credit (RB7-O1, O3) **counts as a sit-out** for rotation, **is not a game** in the own-average denominator, and awards **no match won** to anyone | Q8 | OWNER 321 (designer's call) |
| RB7-B8 | The leaderboard shows Byes and marks credited points ("incl. 21 avg") | Q3 | OWNER 309 |

## 6. Timed rounds (OWNER 312)

| id | rule | source | status |
|---|---|---|---|
| RB7-T1 | Match length is a session setting, locked at round 1: **Play the game out** or **Timed rounds** (minutes) | Q6 | OWNER 312 |
| RB7-T2 | In timed mode the scorer taps **Time**, and the score as recorded stands | Q6; tennisconnected timed plan | OWNER 312 |
| RB7-T7 | In timed mode a game ends at **the match's target under the stage's rules or when Time is called, whichever comes first**. There is no open-ended, no-target mode | Q13 | OWNER 319 |
| RB7-T8 | "Time called" is a ledger event (`core.time_called`) for generic, carrom, badminton, table tennis and tennis. It raises their fold epoch: a capture client below the new epoch is refused scoring writes in those sports until it updates | E1 | OWNER 323 |
| RB7-T3 | A level score at Time is valid. It is neither a win nor a loss for "matches won" (RB7-L1) | Q6 | OWNER 312 |
| RB7-T4 | Time at 0–0 is valid: both pairs score 0 points and the diff is 0 | R13 | OWNER 321 (designer's call) |
| RB7-T5 | In game-out mode, Time is not offered | Q6 | OWNER 312 |
| RB7-T6 | No product clock or horn in W7: the round length is shown, and the scorer calls time | — | OWNER 321 (designer's call) |

## 7. Leaderboard and the one order (OWNER 311)

| id | rule | source | status |
|---|---|---|---|
| RB7-L1 | The order is: points (including bye credit), then point difference, then matches won, then **shared place** | Q5; Rnkd tiebreak chain | OWNER 311 |
| RB7-L2 | Point difference = points won − points conceded, over counted matches. A bye adds 0 to the difference | Q5 | OWNER 311 |
| RB7-L3 | Counted matches = decided + finalized, plus the off-script credits (RB7-O1–O3). The same predicate is used for the table and the draw | today's mismatch `generators.ts:155` vs `americano.ts:59` | OWNER 321 (designer's call) |
| RB7-L4 | Shared places get the same rank number (2=, 2=, 4). Within a shared place the display order is by name. Display order is not rank | Q5 | OWNER 311 |
| RB7-L4a | An own-average bye credit is shown and ranked to **one decimal** (10.5); totals show a decimal only when a credit is in them | A2 | OWNER 328 |
| RB7-L5 | Head-to-head is not in the chain | Q5 | OWNER 311 |
| RB7-L6 | The mexicano draw uses the same order. A place still shared when seating a court is split by the stage's stored draw seed and labelled "split by draw seed" | Q5 | OWNER 311 |
| RB7-L7 | The tie line is printed under the table | Q5; organisers publish tiebreaks before play | OWNER 311 |
| RB7-L8 | A case per tiebreak rung where the right order differs from by-name order and from by-id order (class 19) | R16 | OWNER (programme) |

## 8. Mexicano (OWNER 313; door REC applied)

| id | rule | source | status |
|---|---|---|---|
| RB7-M1 | Round 1 is by seed when seeds are set, otherwise random from the stage's stored draw seed | Q7; Fenix | OWNER 313 |
| RB7-M2 | After each round: re-rank by RB7-L1 and choose sitters by RB7-B6. Places 1–4 of those playing go to court 1, 5–8 to court 2, and so on | Q7 | OWNER 313 |
| RB7-M3 | On a court of places p1<p2<p3<p4: **p1+p4 v p2+p3** | Q7; Fenix, Rnkd | OWNER 313 |
| RB7-M4 | If M3 repeats a partnership from any earlier round, use p1+p3 v p2+p4, then p1+p2 v p3+p4. If all three repeat, use the fewest repeats, then the earliest shape in this order | Q7; Skedge fallback | OWNER 313 |
| RB7-M5 | Mexicano is open-ended. After every fixture of the current round is terminal, the stage offers **Draw next round** and **Finish** | REC | OWNER 321 (REC applied) |
| RB7-M6 | While any match of the round is live, Draw next round is disabled with the reason ("court 2 still playing") | — | OWNER 321 (designer's call) |
| RB7-M7 | Drawing twice for the same round is refused. A second call never produces a duplicate round | R27 | OWNER 321 (designer's call) |
| RB7-M8 | Add-match's refusal names the door that exists | D2 | OWNER 321 (designer's call) |
| RB7-M9 | Each press places its own round. No later round exists to place (W4 carry) | W4 carry | OWNER 2026-11-09 |

## 9. Off-script (OWNER 314)

| id | rule | source | status |
|---|---|---|---|
| RB7-O1 | **No-show** (forfeit): the present players get the bye credit and the absent player 0 for that round. An absent player's partner is present. If a whole pair is absent, both its players get 0 and the present pair gets the credit. Counting per RB7-B10 | Q8 | OWNER 314 (counting: OWNER 321 (designer's call)) |
| RB7-O13 | A per-player **"absent" mark** on a fixture is new schema. The builder decides its shape | Q8 | OWNER 321 (designer's call) |
| RB7-O2 | **Abandoned, timed mode:** the score as recorded stands | Q8 | OWNER 314 |
| RB7-O3 | **Abandoned, game-out mode:** all four players get the bye credit | Q8 | OWNER 314 |
| RB7-O4 | No terminal status blocks the next mexicano draw (today: `generators.ts:144`) | FX-G11 | OWNER 314 |
| RB7-O5 | **Late arrival:** joins from the next round with no started match. Missed rounds earn 0 (RB7-B7) | Q8 | OWNER 314 |
| RB7-O6 | Americano late arrival: the remaining unplayed rounds are redrawn with fewest repeats given the history (RB7-A5). Played and started rounds are untouched | Q8 | OWNER 314 |
| RB7-O7 | Mexicano late arrival: included at the next draw, placed in the order by points (0 at join) | Q8 | OWNER 314 |
| RB7-O8 | **Early leaver:** points already played stand. The row stays, marked "left after round N", ranked by its points. Unplayed rounds are redrawn (americano) or drawn without them (mexicano) | Q8 | OWNER 314 (row: OWNER 321 (designer's call)) |
| RB7-O9 | A redraw never leaves a stale seat: no unplayed row names a player who has left, and no player is seated twice in a round | FX-G12 | OWNER 321 (designer's call) |
| RB7-O10 | A withdrawn americano player is never re-seated (#1264 fixed; kept as a regression row) | NEW-W1d-2 | OWNER (kept) |
| RB7-O11 | Mexicano never counts its own minted pairs as players (#1264 fixed; regression row) | NEW-W1d-1 | OWNER (kept) |
| RB7-O12 | The four R27 questions for every O-row: a second call, an empty input, after a withdrawal or void, another sport | R27 | OWNER (programme) |

## 10. Ladder (OWNER 315–318; visibility REC applied)

| id | rule | source | status |
|---|---|---|---|
| RB7-D1 | **Leapfrog.** A challenger who wins takes the defender's rung, and the defender plus everyone between drops one. A 1-rung gap is a swap | Q9; GT, Lacey Green | OWNER 315 |
| RB7-D2 | A defender's win moves nobody | Q9 | OWNER 315 |
| RB7-D31 | A **level result**, in a sport that allows one (chess, football, hockey, icehockey, cricket, generic), is recorded as a draw. The defender holds and nobody moves, the same as RB7-D2 | Q14 | OWNER 320 |
| RB7-D3 | The order is derived: the starting order plus a replay of confirmed events in confirmation order. The events are results, walkovers, placements, joins and leaves | — | OWNER 321 (designer's call) |
| RB7-D4 | A corrected result re-derives every later rung by replay. Correcting the same result twice is idempotent | R27 | OWNER 321 (designer's call) |
| RB7-D5 | Range is checked at issue. If the challenger is above the defender when the result is confirmed, nobody moves | Rnkd "publish which" | OWNER 321 (designer's call) |
| RB7-D6 | Starting order: seed (nulls last), then created_at (today's rule, kept) | today | OWNER 321 (designer's call) |
| RB7-D7 | A player challenges anyone within range from their own page | Q10 | OWNER 316 |
| RB7-D8 | The challenged player accepts. There is no Decline | Q10; "cannot be declined", GT | OWNER 321 (designer's call) |
| RB7-D9 | Either player reports the score with the sport's final-score entry | Q10 | OWNER 316 |
| RB7-D10 | The other player confirms or disputes. With no response in **48h** the result auto-confirms | Q10; Playmore | OWNER 316 |
| RB7-D11 | A dispute goes to the organiser, who enters or corrects the result | Q10 | OWNER 316 |
| RB7-D12 | The organiser can perform every step for any player | Q10 | OWNER 316 |
| RB7-D13 | For a pair entrant either player acts. For a team entrant, a team role acts if one exists, else the organiser | — | OWNER 321 (designer's call) |
| RB7-D14 | Range default **3** rungs up, counting live rungs only | Q11; Lacey Green 1–3 | OWNER 317 |
| RB7-D15 | At most **1 open challenge sent and 1 received** per player. A third is refused with the reason | Q11; GT | OWNER 317 |
| RB7-D16 | **Reply deadline 3 days.** With no accept, the challenger wins by walkover and D1 applies | Q11; GT, Lacey Green | OWNER 317 |
| RB7-D17 | **Play deadline 14 days** after accept. The organiser is flagged and awards a walkover (either side) or cancels | Q11 | OWNER 317 |
| RB7-D18 | **Rematch cooldown 7 days** for the same pair, from confirmation | Q11; Playmore | OWNER 317 |
| RB7-D19 | **Away** (organiser-set): the player cannot challenge or be challenged. Setting Away cancels the player's open challenges without a result | Q11 | OWNER 317 (cancel: OWNER 321 (designer's call)) |
| RB7-D20 | Inactivity drop: off, and no "on" mode is built in W7 | Q11 | OWNER 317 |
| RB7-D21 | Every limit (D14–D18) is an organiser setting, changeable before the first challenge and locked after it | Q11 | OWNER 317 (lock: OWNER 321 (designer's call)) |
| RB7-D22 | **Newcomer:** bottom rung (#1264, both as challenger and challenged) | Q12 | OWNER 318 |
| RB7-D23 | The organiser may place a newcomer at any rung **before their first match**. Everyone from that rung down shifts one | Q12 | OWNER 318 |
| RB7-D24 | **Leaver:** removed, and everyone below moves up one. Their open challenges are cancelled; their played results stand | Q12 | OWNER 318 |
| RB7-D25 | **Returning player:** re-joins at the bottom, and the organiser can place them (D23) | Q12 | OWNER 318 |
| RB7-D26 | A challenge involving a player who leaves or goes Away is cancelled. No walkover is awarded | — | OWNER 321 (designer's call) |
| RB7-D27 | The public page shows the live ladder (ST-G19) | REC | OWNER 321 (REC applied) |
| RB7-D28 | Standings recompute after every confirmed ladder result (ST-G30) | REC | OWNER 321 (REC applied) |
| RB7-D29 | No rows at Generate. A challenge's row is placeable like any match (W4 carry) | W4 carry | OWNER 2026-11-09 |
| RB7-D30 | The ladder is always a permutation of the live entrants: no gap, no duplicate rung, after any event sequence (an invariant swept by the reference) | R28 | OWNER 321 (designer's call) |

## 11. Refusals and entitlement

| id | rule | source | status |
|---|---|---|---|
| RB7-R1 | americano/mexicano × football, cricket, volleyball, icehockey, hockey: refused at the builder and Settings (shipped) **and the server**, on the API and the template path | C9 option 2 | OWNER C9 |
| RB7-R2 | americano/mexicano × boardgame: refused (`CHESS_INDIVIDUAL_ONLY`), including on the template path | shipped + latent gap | OWNER (shipped); template path OWNER 321 (designer's call) |
| RB7-R3 | Generic `win_loss` refused (RB7-S5) | trap 2 | OWNER 321 (designer's call) |
| RB7-R4 | Every refusal names its reason and what to do instead. Never a raw error code | anti-goal | OWNER 321 (designer's call) |
| RB7-R5 | `formats.advanced` gates americano (mexicano included) and ladder (V471 left them paid) | V471:12-15 | OWNER 321 (REC applied) |
| RB7-R6 | Denied-state case: an org without `formats.advanced` is refused with guidance at the builder and the server, one case for americano and one for ladder, observed as ⛔ | brief "Done when" | OWNER 321 (REC applied) |
| RB7-R7 | A ladder in an org that lost the entitlement **carries on**: `issueChallenge` is not gated, nor is any other action on a ladder that exists. Only creating a ladder is (RB7-R5, R6). *Corrected 2026-12-25. As signed on 2026-12-03 the row said the org "keeps today's gated `issueChallenge`"* | "nothing stops mid-event when a pass ends" | OWNER 2026-12-08 (replaces the designer's call signed under 321; closes the open item) |
| RB7-R8 | The CI evidence for the refused cells is re-recorded (expect-77, w2a-local-selection, judge ids) | brief trap 3 | OWNER C9 |

## 12. Edge-case table

| Scenario | Expected |
|---|---|
| 8 players, 2 courts, 7 rounds | 28/28 pairs, each exactly once. 0 byes |
| 8 players, 2 courts, 5 rounds | 20 distinct pairs, 0 repeats |
| 9 players, 2 courts, 9 rounds | 36/36 pairs. Each player sits exactly once |
| 6 players, 1 court, 6 rounds | 2 byes/round, 12 byes over 6 players: 2 each (B2). Repeats ≥ max(0, 12 − 15) = 0 by the bound; reference derives the achieved minimum |
| 10 players, 2 courts, 9 rounds | 18 byes over 10 players: 1 or 2 each, gap ≤ 1. Reference derives the minimum repeats (bound: max(0, 36 − 45) = 0) |
| 12 players, 2 courts | c < ⌊n/4⌋ = 3, so 4 byes/round. Fewest-repeats path (E4) |
| 5 players, own-average credit, a player with 0 games sits round 1 | Credit 0 after round 1, recomputed once they play (B5) |
| Timed, Time at 15–15 | 15 points each, diff 0, neither wins (T3) |
| Mexicano, court 1 forfeited in round 3 | Present players credited, absent player 0. Round 4 draws (O1, O4) |
| Mexicano, every match of round 2 abandoned in game-out mode | All present players credited. Round 3 draws (E7) |
| Americano, late arrival before round 4 of 7 | Rounds 4–7 redrawn, fewest repeats given rounds 1–3. Rounds 1–3 untouched (O6) |
| Early leaver after round 5, americano | Row "left after round 5". Rounds 6+ redrawn without them (O8) |
| Mexicano tie on points, diff and wins at a court boundary | Shared place on the table. Seating split by draw seed, labelled (L6) |
| Ladder: rung 5 beats rung 2 | 5 → 2. Old 2, 3, 4 → 3, 4, 5 (D1) |
| Ladder: rung 3 beats rung 2 | Swap (D1) |
| Ladder: rung 2 (defender) beats rung 5 | No change (D2) |
| Ladder: challenger climbed above the defender before confirmation | No change (D5) |
| Ladder: no reply in 3 days | Walkover to the challenger. Leapfrog applies (D16) |
| Ladder: accepted, not played in 14 days | Organiser flagged. Walkover either way or cancel (D17) |
| Ladder: reported, no response in 48h | Auto-confirmed (D10) |
| Ladder: an old result corrected after later results | Order re-derived by replay (D3, D4) |
| Ladder: a third open challenge | Refused with the reason (D15) |
| Ladder: rematch within 7 days | Refused with the date it opens (D18) |
| Ladder: newcomer placed at rung 4 before playing | Rungs 4..n shift down one (D23) |
| Ladder: rung 3 leaves | Rungs 4..n move up one. Open challenges cancelled (D24, D26) |
| Ladder: top rung player | No Challenge action, "nobody above you" (E10) |
| Org without `formats.advanced` builds americano or ladder | ⛔ with guidance (R6) |
| Football division chooses americano via the API or a template | Server refusal with guidance (R1) |
| Badminton americano scored through the panel | Table moves by rally points (S2, S7) |

## 13. Items put to the owner — 2026-12-03

| Q | Question | Answer | Ruling |
|---|---|---|---|
| Q1 | Score path for the offered racket and carrom sports | The sport's own scorer; points = smallest unit | 307 |
| Q2 | `americano-night` template | Tennis, short set | 308 |
| Q3 | Byes | Even rotation plus the credit setting (own average / nothing) | 309 |
| Q4 | Partner rotation | Whist plus fewest repeats | 310 |
| Q5 | Order and ties | Points, diff, won, shared | 311 |
| Q6 | Timed rounds | The organiser picks per session | 312 |
| Q7 | Mexicano pairing | 1+4 v 2+3 with the repeat-avoid fallback | 313 |
| Q8 | Off-script | Treat it like a bye | 314 |
| Q9 | Ladder win | Leapfrog | 315 |
| Q10 | Who drives the ladder | Players self-serve | 316 |
| Q11 | Ladder limits | Club defaults with auto-forfeit | 317 |
| Q12 | Ladder joins and leaves | Bottom, and the organiser can place | 318 |
| Q13 | Timed rounds: is there a target? | The target or Time, whichever first | 319 |
| Q14 | A level ladder result | A draw; the defender holds | 320 |
| — | Open-ended mexicano door; live public ladder; gate stays paid; per-cell "build" lines; blog hand-off; non-goals | "apply rec" | OWNER 321 (REC applied), not a ruling |

**Signed:** **ruling 321** (2026-12-03), the batch sign-off of every row. **Still owed:** nothing. The open item in RB7-R7 was closed by the owner's ruling of 2026-12-08 (see the row).

## 14. W7b PR 1, the ladder's rules and screens — 2026-12-24

**OWNER PICK, 2026-12-24 ("apply rec").** The owner was shown screens (R24) and took the recommended option on each. The mockups set the layout; the build uses the house theme. They are in `~/seazn-artifacts/2026-12-24_ladder-screens_w7b01/`.

| Screen | Pick |
|---|---|
| The organiser's ladder panel | Option **B**: the open challenges and New challenge beside a plain ladder. On a phone, two tabs, Challenges first |
| The public ladder page | Option **A**, the climb: one ladder with a line for each open challenge, and each row's last result and movement |

**Designer's calls, 2026-12-24.** Told to the owner, who made no objection. They are the designer's calls, not owner rulings.

| Row | Call |
|---|---|
| RB7-D12, D17 | The organiser can cancel an open challenge: no result, no rematch wait, and it counts against neither player's limit |
| RB7-D21 | A first challenge that is then cancelled still locks the settings |
| RB7-D25 with D23 | A returning player can be placed until their next match after returning |
| RB7-D14 | An Away player keeps their rung and still counts as one of the rungs in reach. Only players who have left are skipped |

**Done in PR 2:** an hourly job acts on the reply date (RB7-D16): a challenge not accepted by then is a walkover to the challenger, if the player challenged was told of it a day or more before. Otherwise it waits in the organiser's queue. A match not played by its date goes to that queue too (RB7-D17), and nothing is written for it. Players' own actions (RB7-D7 to D11) are in PR 2, and a reported result nobody answers counts after 48 hours (RB7-D10) if somebody on the other side was asked. The organiser can still do every step (RB7-D12).
