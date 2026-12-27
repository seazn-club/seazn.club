# W7 — americano, mexicano, ladder: design

- **Date:** 2026-12-03 · **Programme:** format matrix (`2026-09-27-format-matrix-prompts/_INDEX.md`), wave W7
- **Rows:** `americano`, `mexicano`, `ladder` × 11 sports = **33 cells** (22 americano/mexicano, 11 ladder). Mexicano is the americano stage kind with mexicano pairing, so it shares americano's gate and panel.
- **Inputs:**
  - wave brief `W7-americano-mexicano-ladder.md`, with its W4 carry and blog P2 carry
  - rulebook `rulebook-W7-americano-mexicano-ladder.md`, drafted beside this doc
  - `_RULES.md`
  - `_INDEX.md` rulings 6, 11, 19 and C9 (2026-11-03, option 2)
  - the W5 and W6 designs, for form only
  - `docs/superpowers/RULES.md`, `docs/superpowers/TEST-STRATEGY.md`, `apps/web/src/server/MODULARIZATION.md`
- **Code read for this doc:** app `origin/main` **91b69f6960** (2026-12-03). It pins `@seazn/engine` `^11.2.0` (`apps/web/package.json:25`). Engine read at tag v11.2.0.
  - The recon was read, not driven, except for one thing: an engine simulation of the americano rotation and byes on 10.0.4, whose behaviour matched 11.2.0 by log.
  - Every "product today" line below is a hypothesis for W7's truth run (R5, R20).
- **Status:** **APPROVED 2026-12-03, ruling 321** (owner "approve and record all rules"); agent models ruling 322. Every REC (applied) and designer's-call line below is signed "build as written" by 321. The labels still show where each decision came from: Three labels mark where each decision comes from:
  - **OWNER 307–320** restates a ruling given in the 2026-12-03 brainstorm. Rulings 319 and 320 came from the builder check. The owner answered each question with the recommended option.
  - The batch sign-off of this doc and the rulebook is **ruling 321** (2026-12-03).
  - **REC (applied)** marks a recommendation the owner told the designer to apply ("apply rec", 2026-12-03). It is shown to the owner but is **not an owner ruling** (the W6 #1332 convention).
  - **(designer's call)** is this doc's own decision, listed in §10 for checking.
- **Owner frame (2026-12-03):** "same as W5/W6, cover all edge cases". Seazn is a new platform aimed at club and county competitions, not national ones: "if this helpful for them then we will build the same". Club practice is therefore the bar. A feature only a federation or national event needs is out unless a club would use it.
- **Prod census:** not re-run for W7. The W5 owner statement (one finished tournament, swiss + knockout) and the W6 census (23 stages, none of W7's kinds) both say no americano, mexicano or ladder stage is live. The census is re-run at the first re-pin (§3).

---

## 1. Intent

When W7 is done, an organiser at a club or county who chooses americano, mexicano or a ladder gets a format that behaves the way club nights and club ladders actually run. If their sport cannot run the format, they are told so plainly before they build it.

- **Americano:**
  - every pair partners once where a perfect schedule exists, and as few repeats as possible where it does not;
  - sit-outs rotate evenly;
  - every match is scored on the sport's own scorer;
  - the table and the draw agree.
- **Mexicano:**
  - keeps producing rounds through a no-show, an injury or a late arrival;
  - has a visible "Draw next round" door.
- **Ladder:**
  - runs for weeks without the organiser in the loop: players challenge, accept, report and confirm, and deadlines resolve themselves;
  - the public page shows it live.

This wave is **trust before anyone runs it**, the same as W5 and W6. Nobody runs these formats in prod today, and the cost of a wrong rule is a club's first night.

## 2. Goals, non-goals, anti-goals

### Goals

1. Each sport's own scorer for americano/mexicano matches (**OWNER 307**). Every offered sport can record a result, and personal points = the smallest unit the pair won.
2. Whist schedules where a perfect one exists, and fewest repeat partners otherwise (**OWNER 310**). Even sit-out rotation in both formats, with the bye credit set by the organiser (**OWNER 309**).
3. One leaderboard order, shared by the table and the mexicano draw (**OWNER 311**).
4. Timed rounds as a per-session choice (**OWNER 312**).
5. Mexicano pairing that avoids repeat partners (**OWNER 313**). A mexicano never stops: off-script events are treated as byes (**OWNER 314**). A visible Draw-next-round door.
6. Ladder: leapfrog (**OWNER 315**), player self-serve (**OWNER 316**), club limits and deadlines (**OWNER 317**), joins and leaves (**OWNER 318**), and a live public ladder.
7. Refusals the server enforces as well as the builder: team sports (C9) and boardgame, on the API and the template path. The plan-gated state (`formats.advanced`) is observed as ⛔ with guidance.
8. The shipped `americano-night` template records a result (**OWNER 308**).

### Non-goals (REC applied, 2026-12-03)

- **Mixed americano**, where every pair is one man and one woman. It is a later variant if clubs ask.
- **Squash box leagues.** Boxes of 4–7 with promotion and relegation are a sibling format (https://blog.squashlevels.com/what-is-a-box-league/), not a ladder rule.
- **Ladder inactivity decay** or drops. Inactivity is "off" by default under OWNER 317, and no "on" mode is built.
- **Player ratings** and rating-based placement.
- **Padel and pickleball as sports.** They are research sources for conventions only; neither is a Seazn sport.
- **Federation formalities** (formal disputes panels, qualifiers). The owner frame puts these out.
- **The squash/tennis "joining challenge".** OWNER 318 chose organiser placement instead.

### Anti-goals (a failure even if it "works")

- **A silent bye imbalance.** One player plays 5 while the others play 3 (today's pivot).
- **A mexicano that stops.** A forfeit, an abandoned match or a late arrival leaves the organiser with no next round.
- **A ladder that needs the organiser for every result.**
- **A table that disagrees with the draw.** The leaderboard says one order and the courts are seated by another.
- **A score box that prints a server error** (`INVALID_EVENT …`) to an organiser.
- **A sweep or invariant that checked zero items and passed** (R13, R25).

## 3. Constraints

- **Sequencing (R1).** W6 has merged (#1332, #1346, follow-ups to #1352). W7 shares `packages/engine` scheduling and `apps/web/src/server/usecases/stages*`, so it runs alone in the sequence.
- **Engine.** The engine is a separately published package. App work that needs a new engine API waits for the release and bump (W5 #1237 and W6 #1337 shape).
- **Re-pin before each PR starts, not only at design time** (retro: W5 sat 10 days and needed 3 fix rounds). This doc's line numbers are 91b69f6960's. Each plan's Task 0 re-pins on its own base and records false premises in `_INDEX` straight away.
- **Repo rules:** four test types, mutate every guard, no full local gate (`AGENTS.md`, `TEST-STRATEGY.md`). Every new user string goes into all 4 locales (R23). UI options are shown to the owner before building (R24: ≥2 options; verdicts at 1280, 768 and 320; no page scroll).
- **Help and blog follow the product** in the same PR (`docs-follow-product` skill).
- **The repo is public** (R14a). The harness and tests use synthetic people only.

## 4. Approaches (OWNER, 2026-12-03: **B**)

The work splits three ways:

- **Engine:** rotation, byes, mexicano pairing, the shared order, per-sport points, and "time called".
- **App, americano/mexicano:** the score path, the door, off-script handling, refusals, the template, placement.
- **App, ladder:** rules, the public page, player self-serve, timers and notifications. Almost no engine work.

| | Shape | For | Against |
|---|---|---|---|
| A | One W7: engine release → app PR A → app PR B | Familiar; one design, one ledger | Ladder self-serve lands inside PR B. The retro's worst cost was 50–170-commit PRs, about half of them fix commits (#1262 171, #1346 103) |
| **B** | **One design, two shipments.** W7a (americano/mexicano): engine release → app PR A (no engine) → app PR B (after the bump). W7b (ladder, app-only): PR 1 rules + public page → PR 2 player self-serve | Each PR stays reviewable. W7a first releases the held blog posts. Each plan re-pins just before it starts | Two ledgers; the ladder waits for W7a |
| C | Three waves: americano, mexicano, ladder | Smallest PRs | Americano and mexicano share the panel, leaderboard, byes and score path. Splitting them duplicates work and conflicts in `stages*`/generators |

**B chosen** by the owner. The ladder shares no engine change with W7a, so W7b's plan may start as soon as W7a's app PR B merges. W7b never starts before W7a merges, because both touch `stages*` and the matrix catalogue (R1).

## 5. The rules (owner rulings, 2026-12-03)

Each rule is stated once. The rulebook carries the rows (`RB7-…`) and the derivations.

### 5.1 Scoring each match: the sport's own scorer (OWNER 307; RB7-S1–S8)

- **Today:**
  - The americano panel always posts `generic.result` (`components/v2/americano-panel.tsx:163-179`) and shows the server's English error (`:21-22`, `:89`).
  - Only `generic` declares `generic.result` at engine 11.2.0. Generic's `win_loss` variant refuses the payload: "win_loss mode requires winnerId or isDraw" (`generic.ts:179`).
  - Personal points read `state.score` (`usecases/americano.ts:52-53`, `stages/generators.ts:150-151`), which only generic exposes.
- **Rule:**
  - An americano or mexicano match is scored on the **sport's normal scorer**: the pad or console, remote scoring and stream, exactly as any fixture of that sport.
  - Personal points = **the smallest scoring unit the pair won**, read from the sport's own match state:

    | Sport | Points unit |
    |---|---|
    | badminton | rally points |
    | table tennis | points |
    | tennis | games (6–4 → 6 and 4) |
    | carrom | points |
    | generic `score` | the score |

  - Each player of the pair banks the pair's points.
- **Per-sport points table.** The table is a **strategy table keyed by sport** in the engine, beside each sport module, never an if/else chain in the app. That is the AGENTS.md pattern rule: a real, present need across four sports plus generic. A sport without an entry is **refused** for americano/mexicano at the builder and the server (R28: the assumption becomes a guard).
- **Match length (OWNER 329, amends 307; withdraws 324).** No default variant and no new variant: the sport and variant are chosen on the division before any format, and the organiser's variant stands. A shorter match is set in the americano/mexicano **stage's rules**, through the existing stage-rules editor: the engine already declares match length as `match`-scope rule keys any stage may set (`bestOf`/`setTo` for badminton and table tennis, `bestOf`/`set` for tennis, `bestOf`/`gameTo` for carrom). Personal points are summed across every game or set played.
  - **Verify at re-pin and drive in the truth run:** the stage-rules editor opens on an americano and a mexicano stage for each offered sport, and a stage `bestOf: 1` reaches the scorer (by read nothing excludes these kinds; a read is not a run).
- **Generic `win_loss` has no points unit.** americano/mexicano on a generic division whose variant is `win_loss` is refused with guidance ("choose Score"). This is a designer's call: the alternative of counting matches won breaks OWNER 311's point difference.
- **The panel** stops posting `generic.result`. A court's row opens the sport's own scorer. The panel's dead `PAYMENT_REQUIRED` branch (`americano-panel.tsx:72-73`; the GET has no gate) is removed.

### 5.2 Rotation: whist where exact, fewest repeats otherwise (OWNER 310; RB7-A1–A9)

- **Today:**
  - The engine uses contiguous windows of a pivot rotation. Simulated, 8 players reach **21/28** partner pairs, 12 reach 33/66, and 16 reach 45/120.
  - The engine test compares only the pairs that occurred (`formats-ext.test.ts:44-66`; FX-G8).
- **Rule:**
  - **Exact case.** For n ≡ 0 (mod 4) and n ≡ 1 (mod 4) players, with enough courts (⌊n/4⌋), the draw uses a **whist schedule**. Every pair of players partners exactly once and opposes exactly twice.
    - That takes n−1 rounds when n ≡ 0 (mod 4) and n rounds when n ≡ 1 (mod 4).
    - In the n ≡ 1 case each player sits out exactly once.
    - **Exact whist lookup tables** are used for n ∈ {4, 5, 8, 9, 12, 13, 16, 17, 20, 21, 24} (designer's call).
  - **Other cases** use a **deterministic heuristic** (designer's call). The other cases are any other n, or fewer courts than ⌊n/4⌋. The heuristic:
    - fewest repeat partners, then most distinct opponents;
    - bye gap ≤ 1;
    - the same draw for the same seed.
    - It is **not** claimed optimal.
  - **Supported field: up to 32 players.** More than 32 is refused at setup with guidance (designer's call).
  - **Round count.** The organiser picks the number of rounds. A short night stops early. Every prefix of an exact schedule has zero repeat partners, so a short night repeats nobody.
  - **Redraws** (late join, early leave) run the same heuristic from the played history.
- **Tests count the pairs the rulebook expects, not the pairs produced** (trap 1, R9, R25). The rulebook derives the expected counts (RB7-A3, A4).
  - The reference agent asserts zero repeat partners whenever R ≤ the maximum no-repeat round count it derives. Otherwise it asserts repeats ≤ the rulebook bound (RB7-A5).
  - It asserts legality plus the bound, **not** an exact optimum. The same applies to redraws.

### 5.3 Byes: even rotation and an organiser-set credit (OWNER 309; RB7-B1–B8)

- **Today:**
  - The byes are the tail of the rotated order, and the pivot never sits out. Simulated: 5 players play 4,3,3,3,3 and 6 players play 5,3,3,3,3,3 (FX-G9).
  - Mexicano sits the lowest-ranked, inferred by reading.
- **Rule, both formats:**
  - **Even rotation.** Nobody sits a second time before everyone has sat once, so per-player bye counts differ by at most 1 at every round.
    - **Mexicano.** Sitting is decided by bye count first (fewest byes play), then by the shared order. Rank never decides who sits.
  - **The bye credit.** The organiser picks what a bye earns before round 1, and the choice locks once round 1 starts:
    - **the player's own average** (default): points ÷ games played, so a bye never costs rank;
    - **nothing.**
  - **How it is applied.** The credit is **derived on read**, never stored (designer's call): byes × current average. A player who has played no game yet has an average of 0, so their bye credit is 0 until their first game, and it is then recomputed.
  - **A late joiner's bye count** starts at the present field's minimum bye count at the moment they join (designer's call). B1 therefore holds among present players every round. Missed rounds still earn 0 and are not credited (§5.7).
  - **What shows.** The leaderboard shows a Byes column. Credited points are marked, e.g. "incl. 21 avg".
  - Source: club practice, gap ≤ 1, credit agreed beforehand. https://rnkd.pages.dev/guides/padel-americano-format-explained, https://fenixplay.app/en/blog/mexicano-padel-tournament/

### 5.4 Timed rounds (OWNER 312; RB7-T1–T6)

- **Rule.** A per-session setting, locked at round 1:
  - **Play the game out:** the sport's short game, played to its end.
  - **Timed rounds:** a round length in minutes. The game ends at **the match's target under the stage's rules, or when Time is called, whichever comes first** (**OWNER 319**). There is no open-ended, no-target mode.
    - At Time the score stands, a level score included. Points count as recorded.
    - A level score is neither a win nor a loss, for matches won (§5.5).
- **Left to the builder / verify at re-pin:** whether each offered sport's module can express a "time called" ending today. If not, the engine release adds it per sport: badminton, table tennis, tennis, carrom and generic `score`.
- **Clock: designer's call.** The product shows the round length and does not run a horn or clock in W7. The scorer taps Time. A shared on-screen clock is a later option.

### 5.5 One order: the table and the draw (OWNER 311; RB7-L1–L8)

- **Today:** the leaderboard sums points over decided+finalized games, with ties by name (`usecases/americano.ts:59-61`). The mexicano draw breaks ties by `playerId` (engine `scheduling/americano.ts:94`), and its points query reads decided only (`generators.ts:155`).
- **Rule.** The order is:
  1. points, including the bye credit;
  2. point difference (won − conceded; a bye adds 0);
  3. matches won;
  4. a **shared place** (the same rank number).
- **The tie line is printed under the table.**
- **Mexicano's next draw uses the same order.** A place still shared when a court must be filled is split by the stage's stored draw seed. The table shows it as "split by draw seed".
- **Head-to-head is skipped.** Tied americano players were often partners, so it rarely separates them.
- **Which results count** is one predicate: decided + finalized, plus off-script credits (§5.7), for both the table and the draw.
- The stale engine comment "(i, i+1) vs (i+2, i+3)" (`scheduling/americano.ts:32-33`) is corrected.

### 5.6 Mexicano pairing and the door (OWNER 313; RB7-M1–M9; door REC applied)

- **Court seating.** After each round the field is re-ranked by §5.5, then:
  - places 1–4 go to court 1, places 5–8 to court 2, and so on;
  - sitters are chosen first (§5.3).
- **The four on a court** play **1+4 v 2+3** by default.
  - If that repeats a partnership from any earlier round, use 1+3 v 2+4, then 1+2 v 3+4.
  - If all three repeat, use the shape with the fewest repeats, then the earliest in that list.
- **Round 1** is by seed when seeds are set; otherwise it is random from the stage's stored draw seed.
- **The door (REC applied).** Mexicano is open-ended.
  - After every match of the current round is terminal (§5.7), the stage offers **Draw next round** and **Finish**. While a match is live, Draw next round is disabled with the reason ("court 2 still playing").
  - Add-match's refusal text ("generate another round instead", `ad-hoc.ts:265-266`) names the door that now exists.
  - The look is shown to the owner as ≥2 options first (R24). **OWNER 330:** "Draw next round" leads the stage rail and "Finish" sits in the stage menu; while a court plays, the lead is disabled with the reason.
  - Today the round is drawn only inside Generate (`generators.ts:136-164`), with no Generate after Start (`lib/stage-card/summaries.ts:294,301`) and `pairNext` Swiss-only (`desk/stage-rail.tsx:238`). This is **D2**.

### 5.7 Off-script: treated like a bye (OWNER 314; RB7-O1–O12)

- **Today.** Any `finalized`, `forfeited` or ordinary `abandoned` fixture blocks every later mexicano round (`generators.ts:144`; FX-G11 PARTIAL, since #1264 exempts expunged ones).
- **The rule.** One rule, reusing §5.3:
  - **No-show** (forfeit): the present players get the bye credit; the absent player gets 0 for that round. The partner of an absent player is present.
  - **Abandoned** (injury or mid-match):
    - timed mode: the score as recorded stands;
    - game-out mode: all four players get the bye credit.
  - **Late arrival:** joins from the next round with no started match.
    - Americano **redraws the remaining unplayed rounds**, fewest repeats given the history.
    - Mexicano includes them at the next draw.
    - Rounds missed before joining earn **0** and are not byes. A bye is a seat the draw withheld, and a missed round is absence (designer's call). The joiner's bye count starts at the present field's minimum (§5.3).
  - **Early leaver:** points already played stand. The row stays and is marked "left after round N", ranked by its points. The remaining rounds are redrawn (americano) or drawn without them (mexicano).
- **How a credit counts (designer's call).** A no-show credit, or a game-out abandoned credit:
  - counts as a **sit-out** for the bye rotation (§5.3);
  - is **not** a game in the own-average denominator;
  - awards no match won to anyone.
  - If a whole pair is absent, both its players get 0 and the present pair gets the credit.
  - **Schema, shape left to the builder:** a per-player "absent" mark on a fixture is new.
- **Americano falls below 4 present players (designer's call).** The remaining unplayed rounds are cancelled and the stage can be completed. Nothing is refused retroactively.
- **Terminal statuses.** A mexicano round is terminal when every fixture is decided, finalized, forfeited, abandoned or expunged. **No terminal status blocks a draw.**
- **Redraw keys (left to the builder).** Today's keys are positional (`am-r{r}-c{c}`) and existing keys are skipped at generate (`generate-tx.ts:635`; FX-G12). A redraw must replace unplayed rows without leaving a stale seat. The plan pins the mechanism (update in place versus retire and mint) after the re-pin.

### 5.8 Refusals and the gate (C9 2026-11-03; RB7-R1–R8)

- **Team-only / team+pair sports** (football, cricket, volleyball, ice hockey, hockey) × americano and mexicano = 10 cells, refused under C9 option 2.
  - **Already shipped:** the builder and Settings refusal (`lib/format-templates.ts:337-345`, `entrantKindsRefuseStageKind`; Settings `d/[divSlug]/page.tsx:820`).
  - **Owed by W7:** the **server** refusal on the API and the template path.
    - `stage-graph.ts:241` refuses chess only, and `americanoGen` deliberately keeps team americano (`generators.ts:112-114`).
    - `templates.ts` has no stage-kind refusal at all.
  - **Evidence to re-record:** expect-77, w2a-local-selection, judge ids.
- **Boardgame** × americano/mexicano is refused by the builder and the server (`CHESS_INDIVIDUAL_ONLY`, `stage-graph.ts:241`; `generators.ts:106`). The **template path** gains the same refusal (designer's call: latent today, because no catalogue template reaches it).
- **`formats.advanced`** still gates americano (mexicano included) and ladder. V471 freed only `stages.per_division.max` and `standings.carry_over` (`V471__all_stages_free.sql:12-15`).
  - The gate reads the kind (`format-gates.ts:56`) and is enforced at `stage-graph.ts:281`, `templates.ts:168` and `ad-hoc.ts:45`.
  - **Denied-state case:** an org without the entitlement is refused at the builder and the server, with guidance, for each of americano and ladder. It is observed as ⛔ (brief "Done when").
- **Ladder actions and the gate (corrected 2026-12-25).** Only *creating* a ladder is gated. A ladder that already exists carries on in an org that loses the entitlement: `issueChallenge` and every other action on it are ungated (**OWNER 2026-12-08**, "nothing stops mid-event when a pass ends"). This replaces the call written here on 2026-12-03 (REC applied), which kept `issueChallenge` gated and left an open item in §11. That item is closed.

### 5.9 Ladder (OWNER 315–318; RB7-D1–D30)

#### What a result does (OWNER 315)

- **Leapfrog.** The challenger who wins takes the defender's rung, and the defender plus everyone between them drops one.
  - A 1-rung gap is therefore a swap.
  - A defender's win moves nobody.
  - **A level result** is recorded as a draw. It applies to the sports that allow one: chess, football, hockey, ice hockey, cricket, generic. The defender holds and nobody moves, the same as a defender win (**OWNER 320**).
- **Today:** a swap, with nobody else moving (`scoring.ts:1279`).
- **Order is derived, not stored (designer's call).** The ladder order is the starting order plus a replay of confirmed events, applied in confirmation order. The events are confirmed results, walkovers, organiser placements, joins and leaves.
  - A corrected or disputed result is therefore safe: the replay re-derives every later rung.
  - The plan decides whether to keep a cached order beside the event log.
- **Range when the result lands (designer's call).** Range is checked when the challenge is issued. If the challenger has since climbed above the defender, the result moves nobody.

#### Who drives it (OWNER 316)

- **Challenge.** A player challenges anyone within range from their own page.
- **Accept.** The challenged player accepts. There is **no Decline (designer's call)**: clubs treat a refusal as a forfeit, and "Away" covers a real absence (https://clubspark.lta.org.uk/LaceyGreenTennis/Play/Ladders).
- **Report and confirm.** Either player reports the score. The other confirms; if neither confirms nor disputes, the result auto-confirms after **48h**.
- **Dispute** sends the result to the organiser, who enters or corrects it.
- **The organiser can do every step** for any player.
- **Team and pair entrants:**
  - For a pair entrant, either player of the pair acts.
  - For a team entrant, the team's manager or captain role acts if one exists. Otherwise the team ladder stays organiser-driven.
  - **Verify at re-pin:** which team roles exist.
- **What a player reports (left to the builder / verify at re-pin):** the sport's **final-score entry**, not rally by rally. Whether a per-sport quick final-score entry exists today for all 11 sports is unknown; where one is missing, W7b PR 2 adds it.

#### Limits and deadlines (OWNER 317)

These are defaults the organiser can change before the ladder starts, and they lock once the first challenge is issued:

| Setting | Default |
|---|---|
| Challenge range | up to **3** rungs up |
| Open challenges per player | **1 sent and 1 received** |
| Reply deadline | **3 days**, then a walkover to the challenger (leapfrog applies) |
| Play deadline | **14 days** after accept, then the organiser is flagged to award a walkover (either way) or cancel |
| Rematch cooldown | **7 days** for the same pair, counted from confirmation |
| Inactivity drop | off |

- **Away** is set by the organiser and pauses the player: they cannot challenge or be challenged. Setting Away cancels the player's open challenges without a result (designer's call).
- Live rungs only count towards range (today's `ad-hoc.ts:183` behaviour, kept).
- Today there is no limit on open or repeated challenges (`ad-hoc.ts:36-215`).
- Source for the defaults: Lacey Green, GT Tennis Club and Playmore rule pages (https://clubspark.lta.org.uk/LaceyGreenTennis/Play/Ladders, https://thetennisclub.github.io/gtc/tennis.ladderrules.html, https://join.playmore.pl/en/challenger/).

#### Joins and leaves (OWNER 318)

- **Newcomer:** goes to the bottom. FX-G6 was fixed by #1264: `ladder-late-entry.ts:39-80`, tested as both challenger and challenged.
  - The organiser may place a newcomer at any rung **before their first match**. Everyone from that rung down shifts down one.
- **Leaver:** removed. Everyone below moves up one, the leaver's open challenges are cancelled, and their played results stand.
- **Returning player:** re-joins at the bottom, and the organiser can place them.

#### Visible (REC applied)

- The public page shows the live ladder (ST-G19: `page.tsx:286` renders brackets only, so a ladder has no public view until it completes).
- Standings recompute after every ladder result (ST-G30: `scoring.ts:126,1294` recompute league/group/swiss only).

### 5.10 The `americano-night` template (OWNER 308)

- The template stays tennis on its variant (`doubles-noad-mtb10`) and carries **stage rules for one short set** (first to 4 games, tie-break at 4–4: `bestOf: 1` plus the `set` keys) (OWNER 329, amends 308). Points are games won (OWNER 307).
- 12 players, 3 courts, 7 rounds, match slot 20 → 25 minutes (about 3½ hours with changeovers) (designer's call, 2026-12-03).
- 12 ≡ 0 (mod 4), so with 3 courts a full whist is 11 rounds. 7 rounds is a short night with zero repeat partners (§5.2).

## 5A. House rules and agent roles (owner addition, 2026-12-03)

### House rules binding W7, by reference

Read these in the source; one line each here.

- **`AGENTS.md`:**
  - **Failure classes most relevant to W7:**
    - **1:** a seam is proven only through its real producer and consumer (the panel → the sport scorer → the table).
    - **3:** mutate every guard.
    - **5:** the brief is a hypothesis; a grep is not a read and a read is not a run.
    - **7:** one sample is not a sweep (field sizes, sports).
    - **13:** an idempotency guard must not swallow a late arrival (O5–O7).
    - **16:** sweep by behaviour, not filename.
    - **19:** pin what a control *opens at* (the bye-credit and match-length defaults, ladder settings).
    - **21:** no `-g` slices; a serial red count is a floor.
  - **Environment and commands:**
    - set up environments via the `seazn-local-env` skill;
    - never a bare build;
    - never the full suite locally;
    - one worktree per branch.
  - **Product surface:**
    - strings go into all 4 locales, then `pnpm i18n:gen-keys`;
    - UI is checked at 1280, 768 and 320 with no horizontal page scroll;
    - help and blog follow the product, via the `docs-follow-product` skill;
    - read `apps/web/src/server/MODULARIZATION.md` before touching `apps/web/src/server`.
- **`docs/superpowers/RULES.md`:**
  - all four test types per task: unit, E2E, smoke, regression. A backend task still traces to an E2E;
  - mobile + desktop bar;
  - greenfield schema stance: a correct schema over a compatible one;
  - OpenAPI drift check before commit;
  - fix inline unless the blast radius is too large; never file and walk away.
- **`docs/superpowers/TEST-STRATEGY.md`:**
  - anti-vacuity: zero checked fails;
  - expected values never come from the code under test;
  - assumptions are guards;
  - mutate once;
  - test the sequence: a second call, an empty input, after a withdrawal or void, another sport;
  - sweep the sport registry with `forEachSport`;
  - decide rules before building.
- **`_RULES.md` R1–R29**, especially:
  - **R8:** the reference model comes from the signed rulebook, written by a different agent than the engine fixer.
  - **R9:** expected values come from the rulebook or declared config.
  - **R13:** empty case first.
  - **R15:** a seam goes through the real producer and consumer.
  - **R17:** mutate every guard, one at a time.
  - **R20:** drive before claiming; write what you saw.
  - **R22:** persist to `_INDEX` as it happens.
  - **R24:** ≥2 UI options; 1280/768/320.
  - **R25:** anti-vacuity counts.
  - **R26:** sweep sports.
  - **R27:** PRs declare their rows; the reviewer answers four questions.

### Agent roles per phase

| Role | Agent definition | Owns | Must not touch |
|---|---|---|---|
| Orchestrator | main session | Decisions, owner questions, `_INDEX` (R22), gates at wave boundaries, dispatch briefs; delegates reads | Bulk file reading; implementing; labelling its own recommendation as an owner ruling (class 17) |
| Scout | `.claude/agents/scout.md` | Read-only locate: file:line tables, "what calls X" | Any edit; verdicts on behaviour (a read is not a run) |
| Premise re-pin agent | `scout.md` | Task 0 of every PR: re-pins this doc's and the plan's lines on the PR's base, lists false premises | Edits; the plan itself (it reports, the orchestrator amends) |
| Reference-model agent | `implementer.md` | `packages/reference` models (§6.6), from the signed rulebook only | `packages/engine` and `apps/web`. It is **never** the engine implementer (R8); never reads the product's output for expected values (R9) |
| Engine implementer | `implementer.md` | The W7a engine release tasks | `apps/web`; `packages/reference`; the rulebook |
| App implementer | `implementer.md` | W7a PR A/B and W7b PR 1/2 tasks | `packages/engine` (that goes through a release); `packages/reference`; other lanes' files |
| Reviewer | `.claude/agents/reviewer.md` | A review per task, per batch and per whole PR. Writes the four R27 answers; mutates guards; produces the gap list | Fixing code itself (it returns gaps) |
| Plan reviewer | `reviewer.md` | One review per plan before execution | The design's rulings |
| Builder-check reader | fresh read-only agent (brainstorming `builder-check-prompt.md`) | Questions a builder would need answered to plan from this doc | Edits; answering its own questions |
| Truth-run driver | `implementer.md` (drives, does not fix) | Task 1 of each app PR and the pre-merge `matrix:model`: drives the product and records what it saw (R20) | Fixing what it finds in the same dispatch |

**Models (OWNER 322, 2026-12-03: "rules, engine, critical work, whole branch review for opus otherwise by default sonnet").**
This supersedes the open 11-24 "Sonnet always" note for W7 and extends the `*-sonnet.md` exception in `RULES.md` to W7. Pick the agent *definition* that carries the right model (`implementer.md`/`reviewer.md` = Opus, `implementer-sonnet.md`/`reviewer-sonnet.md` = Sonnet). Do not override `model:` per dispatch, except for the scout as noted below.

| Work | Model | Definition |
|---|---|---|
| Rules: rulebook rows, the reference model (`packages/reference`), design amendments | Opus | `implementer.md` |
| Engine: every W7a engine-release task, and its per-task review | Opus | `implementer.md` / `reviewer.md` |
| Critical app tasks (defined below), and their per-task review | Opus | `implementer.md` / `reviewer.md` |
| Whole-branch / whole-PR review, every PR | Opus | `reviewer.md` |
| Plan review (designer's call: it found W6's 3 Criticals, so it counts as critical) | Opus | `reviewer.md` |
| Everything else: other app tasks and their reviews, batch reviews, premise re-pin, scout, truth-run driving, builder check | Sonnet | `implementer-sonnet.md` / `reviewer-sonnet.md`; the scout has no Sonnet definition, so it is dispatched with `model: "sonnet"` (or a `scout-sonnet.md` is added; builder's choice) |

**Critical app work** (designer's call; the plan tags each task `[critical]` or not, and the reviewer may escalate a task to critical):
- schema migrations;
- points, leaderboard order, bye credit and standings computation;
- draw, pairing, bye-rotation and redraw logic on the app side;
- ladder order replay and leapfrog;
- timers that decide results automatically (walkover, 48h auto-confirm);
- who may act: player self-serve permissions and the `formats.advanced` gate;
- concurrency and lost-update guards.

Not critical, so Sonnet: screens and setup panels, copy and the 4 locales, help and blog, templates, matrix and catalogue plumbing, e2e specs.

**The loop** (`RULES.md`): Implementer → Reviewer → gap list → Implementer → Reviewer → … until the review is clean and the tests are green. Tasks touching the same files are batched into one implementer pass.

**Every dispatch carries five things:**
1. exact paths;
2. acceptance criteria, all four test types included;
3. what not to touch;
4. the verify command;
5. an output cap.

**Planning order.** Plans start only after ruling 321, the batch sign-off. The reference-model agent then runs alongside the engine implementer (R8).

**Parallel work only on provably disjoint file sets.** W7a then W7b, sequentially (R1). W7b PR 1 then PR 2, sequentially. The reference-model agent may run beside the engine implementer, because `packages/reference` is disjoint from `packages/engine`.

## 6. Where everything lands

Each PR's plan re-pins first (§3). These are the pieces and what each owns; the file:line wiring belongs to the plans.

### 6.1 W7a engine release (seazn.club.engine)

- **Engine shipped: 12.0.0** (major, 2026-12-04, https://github.com/seazn-club/seazn.club.engine/releases/tag/v12.0.0; engine PR #70, release PR #71). No variant was added (329), and Time is a ledger event (323). The hand-over is in `_INDEX.md` "W7a engine 12.0.0 — released (2026-12-04)".
- **Whist schedules** for n ≡ 0 and 1 (mod 4) given enough courts, and fewest repeat partners otherwise. Takes a played history, so the same call serves the late-arrival and early-leaver redraw.
- **Even bye rotation** for americano and mexicano.
- **Mexicano pairing**: 1+4 v 2+3 with the repeat-avoid fallback, and seating by bye count, then the shared order, then the draw seed.
- **The shared order comparator** (§5.5), exported so the app's table uses the same function (one authority).
- **The per-sport points table** (strategy, §5.1).
- **Short variants and "time called"** where a sport lacks them (verify at re-pin).
- **Version:** whether this is a major is the plan's call. Rows-only first if the W5 deadlock shape applies (retro).

### 6.2 W7a app PR A (no engine change, on ^11.2.0)

- **D2:** the Draw-next-round and Finish door (R24 options first), and the Add-match refusal text.
- **Off-script:**
  - mexicano never blocks on a terminal status (§5.7);
  - points query and leaderboard share one predicate (decided + finalized);
  - no-show and abandoned credits (app-side).
- **Leaderboard:** the order points → diff → won → shared, with Diff, Won, Games and Byes columns and the printed tie line. App-side until PR B swaps in the engine comparator behind a parity test.
- **Session settings:** bye credit (own average / nothing) and match length (game out / timed), locked at round 1.
  - The timed path stays disabled until PR B, because the scorers need "time called".
  - The panels are shown as ≥2 options (R24). **OWNER 330:** settings are a card above the round grid, read-only once round 1 starts; the leaderboard is two-line rows at every width; a no-show is marked from the court's row menu as a checklist of its four players; Win/Loss and team-sport americano/mexicano cards stay visible, disabled, with the reason and a help link.
- **Refusals:** the server refusal of the 10 C9 cells on the API and the template path; the chess refusal on the template path; generic `win_loss` refused; re-recorded CI evidence.
- **Cleanup:** the dead `PAYMENT_REQUIRED` branch is removed.
- **Denied state:** the `formats.advanced` case for americano.
- **Placement proof:** americano and mexicano are removed from the placement sweep's `EXCLUDED`, and `EXCLUDED_COUNT` goes 3 → 1 in the same commit (W4 carry).
  - **Americano:** every row both timed and on a court, and a sit-out is no row.
  - **Mexicano:** proven per press. Each press's round is placed, and no later round exists to place.
- **Blog:** the D2 tripwire (`blog-held-posts.test.ts:61,69`) flips in this PR. Tell the blog session (`home`) that post #23 (`how-mexicano-works`) can be re-proved.

### 6.3 W7a app PR B (after the engine bump)

- **D1:** the panel opens the sport's own scorer for every offered sport, and personal points come from the engine's per-sport table. Every offered sport is scored **through the panel**, not just the reducer (blog P2 carry).
- **Timed rounds:** enabled.
- **Rotation, byes and redraw:** whist and fewest-repeats draws, even byes, and the late-arrival and early-leaver redraw through the engine.
- **Mexicano:** repeat-avoid pairing. The draw uses the engine comparator, and the app table swaps to it behind a parity test.
- **Template:** `americano-night` carries one-short-set stage rules (OWNER 329) and is driven to a recorded result.
- **Placement:** americano's placement re-proved on the new generator.
- **Blog:** the D1 tripwire (`blog-held-posts.test.ts:47`) flips. Tell the blog session that post #22 (`how-americano-works`) can be re-proved.

### 6.4 W7b PR 1 — ladder rules and the public page (app-only)

- Leapfrog with the replayed, derived order, safe under corrections.
- Organiser placement of newcomers, the leaver close-up, the returning player, and Away.
- Range, open-challenge caps, rematch cooldown, and settings locked at the first challenge. The 3-day and 14-day timers land in PR 2; PR 1 stores the deadlines.
- The live public ladder (ST-G19) and standings recompute (ST-G30).
- The `formats.advanced` denied-state case for ladder.
- Ladder's placement proof. `EXCLUDED_COUNT` goes 1 → **0**, so ladder is no longer excluded. Prove zero rows at Generate, and that a challenge's row is placeable like any match.

### 6.5 W7b PR 2 — ladder player self-serve (app-only)

- **Player screens:** challenge, accept, report and confirm, dispute, and the organiser's dispute queue.
- **Timers:** 48h auto-confirm, the 3-day reply walkover, and the 14-day organiser flag.
- **Notifications** for a challenge, a report and a deadline.
- **Per-sport final-score entry** where one is missing.
- **R24 options** for the player screens.
- **Left to the builder / verify at re-pin:** the timer infrastructure (cron or the email-outbox worker), the notification channel (email outbox versus realtime push nudges, 2026-11-24 design), and whether player pages (`/api/v1/me/fixtures`) can host the actions.

### 6.6 Reference family (`packages/reference`; a different agent than the engine fixer, R8)

Five models, each from the signed rulebook:

1. **Rotation coverage:** expected partner pairs, minimum repeats per (n, courts, rounds), and zero missing pairs on exact schedules.
2. **Bye fairness:** gap ≤ 1 at every prefix.
3. **Personal points and the order:** the comparator and the bye credit.
4. **Mexicano seating and pairing.**
5. **Ladder order:** the leapfrog replay over an event log.

Every model asserts it saw at least one item (R25).

### 6.7 Matrix and test debt

- Truth run first in each app PR (Task 1), driven through the product (retro: W6 Task 1 found 5 defects that `matrix:l3` could not see).
- `matrix:model` runs on the three rows before W7a PR B and W7b PR 2 merge, not after (retro).
- Rule ids go in test titles from the first commit, with `it.skipIf(!HAS_DB)` and never `dbIt` (#1349). The proofs checker (`proofProblems`) is in every task's scoped gate.
- Each sweep enumerates sports with `forEachSport` (R26). Field sizes n = 0…17 across court counts. Late, early, no-show and abandoned are each tested on the second call, the empty input, after a withdrawal and on another sport (R27).

## 7. Live divisions

- None of W7's kinds is known to be live (header).
- If the re-pin census finds a live americano, mexicano or ladder stage, the plan states what each rule change does to it before any migration. Candidates: ladder order replay, bye credit on a started session, settings locks.

## 8. Owner sign-off

- **Signed 2026-12-03:** rulings **307–318** (§5) and approach B (§4). Each was answered with the recommended option.
- **From the builder check, 2026-12-03:**
  - **319:** timed rounds end at the target or Time, whichever first.
  - **320:** a level ladder result is a draw, and the defender holds.
- **At design approval (2026-12-03):** ruling **321** is the batch sign-off of the whole rulebook.
- **Applied recommendations (not owner rulings), 2026-12-03 "apply rec":**
  - mexicano open-ended with a Draw-next-round and Finish door;
  - a live public ladder and standings recompute;
  - `formats.advanced` stays paid, with one denied-state case each for americano and ladder;
  - one "build" line per offered racket and carrom cell;
  - the blog hand-off;
  - the non-goals in §2.
- **Owed:** the batch sign-off of this doc and the rulebook's REC rows, and the per-cell verdicts in §9.1 (ruling 6: one line each). The R24 rounds come at plan time.

## 9. Gap status on 2026-12-03 (origin/main 91b69f6960)

| Gap | Verdict | Evidence | Owner piece |
|---|---|---|---|
| D1 panel posts `generic.result` | HOLDS | `americano-panel.tsx:163-179` | W7a PR B (engine table first) |
| Trap 2: generic `win_loss` refuses payload | HOLDS | `generic.ts:179` | W7a PR A (refuse `win_loss`) |
| FX-G10 points read `state.score` | HOLDS | `americano.ts:52-53`, `generators.ts:150-151` | W7a engine + PR B |
| D2 no door for round 2 | HOLDS | `generators.ts:136-164`, `summaries.ts:294,301`, `stage-rail.tsx:238`, `ad-hoc.ts:265-266` | W7a PR A |
| Tie order: table by name, draw by id | HOLDS | `americano.ts:61`; engine `americano.ts:94` | W7a PR A (table), engine + PR B (draw) |
| Stale engine comment | HOLDS | engine `americano.ts:32-33` vs `:58` | W7a engine |
| FX-G6 ladder late joiner | FIXED #1264 | `ladder-late-entry.ts:39-80`; test `:126-136` | Organiser placement (318) added by W7b PR 1 (2026-12-25) |
| FX-G8 rotation misses pairs | HOLDS | sim 21/28, 33/66, 45/120 | W7a engine + PR B |
| FX-G9 pivot never sits | HOLDS | sim 5 → 4,3,3,3,3 | W7a engine + PR B |
| FX-G11 mexicano blocks on non-decided | PARTIAL (#1264 exempts expunged) | `generators.ts:144,155`; `americano.ts:59` | W7a PR A |
| FX-G12 positional keys, late adds | HOLDS (read) | `generate-tx.ts:635`, `entrants.ts:455` | W7a PR B (redraw) |
| ST-G19 no public ladder | FIXED, W7b PR 1 (2026-12-25); held on 2026-12-03 | was `page.tsx:286`; now `components/public-site/ladder-view.tsx`, `server/public-site/ladder.ts` | W7b PR 1 |
| ST-G30 no recompute for ladder | FIXED, W7b PR 1 (2026-12-25); held on 2026-12-03 | was `scoring.ts:126,1294`; now `refoldLadderTable` (`engine-db/competition/standings.ts`), called after every ladder result | W7b PR 1 |
| C9 ladder challenge facts | Accurate; refusal order 404 → 422 → LOCKED → FOREIGN → WITHDRAWN → NOT_UPWARD → OUT_OF_RANGE | `ad-hoc.ts:109-183` | W7b PR 1/2 (caps, cooldown, Away, self-serve) |
| Unlimited open/repeat challenges | FIXED, W7b PR 1 (2026-12-25); held on 2026-12-03 | was `ad-hoc.ts:36-215`; now `usecases/ladder/book.ts` | W7b PR 1 (317) |
| `americano-night` cannot score | HOLDS | `americano-night.json:11` | W7a PR B (308) |
| C9 10 L1 cells, server refusal | Builder ✅; server MISSING | `stage-graph.ts:241`, `generators.ts:112-114`, `templates.ts` | W7a PR A |
| Template path lacks the chess refusal | NEW, latent | `templates.ts` | W7a PR A |
| `formats.advanced` denied state | Still paid. Both denied states are now tested: `americano-denied-state.test.ts`; `ladder-denied-state-w7b-ladder.test.ts` (2026-12-25) | `V471…sql:12-15`, `format-gates.ts:56` | W7a PR A (americano), W7b PR 1 (ladder) |
| Dead `PAYMENT_REQUIRED` branch | NEW | `americano-panel.tsx:72-73` | W7a PR A |
| Mexicano points query ≠ leaderboard | NEW | `generators.ts:155` vs `americano.ts:59` | W7a PR A |
| Placement sweep excludes 3 | FIXED, W7b PR 1 (2026-12-25): `EXCLUDED_COUNT` is 0; partial on 2026-12-03 (count 3, not 4) | `template-placement-sweep.test.ts` | W7a PR A (→1), W7b PR 1 (→0) |
| NEW-W1d-1 mexicano counts minted pairs | FIXED #1264 | `generators.ts:118` | — (backlog line stale; record in `_INDEX`) |
| NEW-W1d-2 withdrawn americano re-seated | FIXED #1264 | `withdrawal.ts americanoPairsHolding` | — (same) |
| Blog tripwire D1/D2 | HOLDS | `blog-held-posts.test.ts:47,61,69` | W7a PR A (D2), PR B (D1) |
| W7 truth run | none yet; W6 run 46908597459 left "mexicano M1 / F1" red | `_INDEX` ~:5929-5931 | Task 1 of each app PR |

### 9.1 Per-cell verdicts (ruling 6: one line each)

Sports are in registry order. "Build" means the cell is made to work under this wave's rules.

| # | Cell | Verdict | Basis |
|---|---|---|---|
| 1 | americano × football | ⛔ refused, with guidance | C9 option 2; server refusal W7a PR A |
| 2 | americano × cricket | ⛔ refused, with guidance | C9 option 2; server refusal W7a PR A |
| 3 | americano × boardgame | ⛔ refused (`CHESS_INDIVIDUAL_ONLY`) | shipped; template path W7a PR A |
| 4 | americano × carrom | build | OWNER 307; points = carrom points |
| 5 | americano × generic | ✅ `score` variant; ⛔ `win_loss` with guidance | works today on `score`; designer's call §5.1 |
| 6 | americano × volleyball | ⛔ refused, with guidance | C9 option 2 |
| 7 | americano × badminton | build | OWNER 307; rally points, game to 21 |
| 8 | americano × tabletennis | build | OWNER 307; points, game to 11 |
| 9 | americano × tennis | build | OWNER 307, 308, 329; games won |
| 10 | americano × icehockey | ⛔ refused, with guidance | C9 option 2 |
| 11 | americano × hockey | ⛔ refused, with guidance | C9 option 2 |
| 12 | mexicano × football | ⛔ refused, with guidance | C9 option 2 |
| 13 | mexicano × cricket | ⛔ refused, with guidance | C9 option 2 |
| 14 | mexicano × boardgame | ⛔ refused (`CHESS_INDIVIDUAL_ONLY`) | shipped; template path W7a PR A |
| 15 | mexicano × carrom | build | OWNER 307 |
| 16 | mexicano × generic | ✅ `score`; ⛔ `win_loss` with guidance | designer's call §5.1 |
| 17 | mexicano × volleyball | ⛔ refused, with guidance | C9 option 2 |
| 18 | mexicano × badminton | build | OWNER 307 |
| 19 | mexicano × tabletennis | build | OWNER 307 |
| 20 | mexicano × tennis | build | OWNER 307 |
| 21 | mexicano × icehockey | ⛔ refused, with guidance | C9 option 2 |
| 22 | mexicano × hockey | ⛔ refused, with guidance | C9 option 2 |
| 23 | ladder × football | build (team entrant; organiser-driven unless a team role exists) | OWNER 315–318 |
| 24 | ladder × cricket | build (team entrant; as 23) | OWNER 315–318 |
| 25 | ladder × boardgame | build (chess club ladders are common) | OWNER 315–318 |
| 26 | ladder × carrom | build | OWNER 315–318 |
| 27 | ladder × generic | build | OWNER 315–318 |
| 28 | ladder × volleyball | build (team or pair entrant) | OWNER 315–318 |
| 29 | ladder × badminton | build | OWNER 315–318 |
| 30 | ladder × tabletennis | build | OWNER 315–318 |
| 31 | ladder × tennis | build | OWNER 315–318 |
| 32 | ladder × icehockey | build (team entrant; as 23) | OWNER 315–318 |
| 33 | ladder × hockey | build (team entrant; as 23) | OWNER 315–318 |

The brief counts "20 unfit americano/mexicano cells": every sport but generic, × 2. The table above gives each its own line:

- 10 cells are refused by C9;
- 2 are refused as boardgame;
- 8 are built under OWNER 307.

## 10. Calls made by the designer (check these)

1. The bye credit is derived on read, never stored. A player with no game played has an average of 0 (§5.3).
2. A round missed before joining earns 0 and is not a bye. The bye count starts at the field's minimum (call 21; §5.7).
3. An early leaver's row stays, marked "left after round N", and ranked by its points (§5.7).
4. Generic `win_loss` is refused for americano/mexicano with guidance, not ranked by matches won (§5.1).
5. A sport with no points-table entry is refused at the builder and the server (R28, §5.1).
6. Timed rounds have no product clock or horn in W7; the scorer taps Time (§5.4).
7. A shared place still tied when seating a court is split by the stored draw seed and labelled so (§5.5).
8. Mexicano seating takes bye count first, then order. Rank never picks sitters (§5.3, §5.6).
9. Draw next round is disabled while any match is live, with the reason shown (§5.6).
10. The ladder order is derived by replaying confirmed events, so corrections are safe (§5.9).
11. Range is checked at issue. A result where the challenger is already above moves nobody (§5.9).
12. There is no Decline. Away is the legitimate absence, and setting Away cancels open challenges (§5.9).
13. Ladder settings lock at the first challenge (§5.9).
14. For a pair entrant either player acts; for a team entrant, a team role acts if one exists, else the organiser (§5.9).
15. The template path refuses boardgame americano too, latent today (§5.8).
16. ~~A ladder in an org that loses `formats.advanced` keeps today's gated behaviour (§5.8; open item §11).~~ Replaced by the owner's ruling of 2026-12-08: it carries on (§5.8).
17. W7b may start once W7a PR B merges, and never before (§4).
18. **Rotation exactness.** Exact whist tables for n ∈ {4, 5, 8, 9, 12, 13, 16, 17, 20, 21, 24}; a deterministic heuristic for the rest. The reference asserts legality and the bound, not the optimum, for redraws too (§5.2).
19. **Field cap.** The field is capped at 32 players; more is refused at setup with guidance (§5.2).
20. **Off-script credit.** It is a sit-out for rotation, not a game in the average, and no match won. A whole absent pair gets 0. The "absent" mark is new schema (§5.7).
21. **Late joiner byes.** The joiner's bye count starts at the present field's minimum (§5.3).
22. **Whist property.** Every pair partners exactly once and opposes exactly twice (§5.2).
23. **Americano below 4 present players.** The unplayed rounds are cancelled and Complete is allowed (§5.7).
24. **When planning starts.** Plans start only after ruling 321. The reference agent then runs beside the engine implementer (R8; §5A).

Calls made after approval, during the W7a plan reviews (2026-12-03). They are not covered by 321(d) and are open to owner correction:

25. **Time only on timed matches** (engine plan review I7). `core.time_called` is admitted only on a match whose config is flagged `timed` (the app sets it for an americano/mexicano timed session). It is refused on any other match (knockout, non-timed) and on generic `win_loss`.
26. **Time is final** (engine plan review I5). After `core.time_called`, only its own undo, `core.finalize` and `core.note` are admitted. Everything else is refused as `time_called_final`.
27. **Cancelled courts and repeat history.** A cancelled mexicano court's partnerships do not enter the repeat history: the match was never played (consistent with OWNER 327).
28. **Auto-progress and mexicano** (app A plan review I5). `auto_progress` never completes an open-ended mexicano stage; only Finish does.
29. **A leaver's unstarted court** is recorded as a no-show, so the other three get the bye credit (OWNER 314).
30. **`americano-night`** keeps 7 rounds with a 25-minute slot (about 3½ hours) on its one-short-set stage rules (OWNER 329).
31. **A tennis match tie-break counts as one game to its winner** (engine T7 review). 6–4, 4–6, MTB 10–8 gives personal games 11–10, the same reading the engine's standings table already uses (TN-TB-2), so the americano number and the table agree. A set tie-break already ends its set at 7–6 (or 5–4 on a short set).

## 11. Left to the builder (verify at each re-pin)

- **Sport modules:**
  - that the stage-rules editor and a stage `bestOf: 1` reach the scorer for every offered sport on an americano/mexicano stage (OWNER 329);
  - whether each can express "time called", and what the engine adds if not.
- **Tennis:** the exact `set` keys that give a short set (first to 4, tie-break at 4–4) for `americano-night` (§5.10).
- **Redraw:** how a redraw replaces unplayed positional-key rows (update in place versus retire and mint) without a stale seat (FX-G12).
- **Ladder storage:** whether the ladder keeps a cached order beside the event log.
- **Ladder self-serve infrastructure:**
  - per-sport quick final-score entry for self-reporting, across all 11 sports;
  - timers: cron or the email-outbox worker, for 48h, 3 days and 14 days;
  - the notification channel: email outbox and/or realtime push nudges;
  - team ladder roles: is there a manager or captain role that can act for a team entrant?
- **Entitlement:** what a player sees on a ladder whose org lost `formats.advanced`. *Closed 2026-12-08 by the owner's ruling: nothing changes for them (§5.8).*
- **Engine release:** major or minor, and whether a rows-only release goes first (W5 deadlock shape).
- **Census:** the prod census of americano, mexicano and ladder stages at the first re-pin.
- **Absent mark:** the schema shape of the per-player "absent" mark on a fixture (§5.7).
- **Sequencing:** no plan starts before ruling 321.

## 12. Every rule gets a rule row

Every `RB7-` row in the rulebook becomes either an engine rule row (`X-AM-n`, `X-MX-n`) or an app proof. It is recorded "awaiting proof (PR x)" and closed by a test whose title carries the id. Rows are added to `_INDEX` straight away, with no side file (retro: ruling 292 lived in `_INDEX-w5-additions.md`).

### Process adopted from the W5/W6 retrospective

- **Re-pin at Task 0 of every PR**, recording false premises in `_INDEX` as they are found.
- **Truth run first:** Task 1 of each app PR is driven through the product.
- **One design review and one plan review per plan** (W6's three design rounds still left 39 plan-time premises).
- **Rule ids in test titles**, `it.skipIf` and never `dbIt`, with `proofProblems` in each task's scoped gate.
- **One CI fix round is budgeted per PR.** Run the CI-only guards (route inventory, vitest collection counts, scrub-query, i18n/openapi gen) in the final task.
- **Scope fence:** stress, perf or anything added mid-PR goes to its own PR (W5's #1294 reached +8.4k lines).
- **Rulings straight into `_INDEX`** (307–318 and the applied recommendations), and the W7 status row updated at every merge.
- **R24 ≥2 options** before building:
  - the Draw-next-round door;
  - the americano/mexicano session settings (bye credit, match length);
  - the ladder settings;
  - the ladder player screens (challenge, accept, report/confirm, dispute queue).
- **Owner standing rules restated in each plan's Global Constraints:** design-pattern skills on every dispatch, the agent models from `RULES.md`, brainstorm before e2e/smoke, and no bare local build.
