# Online Knockout Extra Games Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When an online knockout chess game is drawn, both players press "I'm ready" and Seazn creates the next short game in the same room, until somebody goes through.

**Architecture:** `fixture_external_play` stays one row per board and always holds the current game. A new table keeps the finished games. A drawn game is archived and the row is reset in one transaction; the second "I'm ready" goes through today's create path. The five-minute limit is settled by a POST from the waiting player's page, with the sweep as a backup.

**Tech Stack:** Next.js 16, TypeScript 7, Node 26, postgres.js, Flyway, vitest, Playwright, Lichess Board API, RealtimeKit, `@seazn-club/seazn-engine` 12.1 (no engine change).

**Spec:** `docs/superpowers/specs/2026-12-22-online-knockout-tiebreak-games-design.md` (approved 2026-12-22). Mockup: `/Users/ashokhein/seazn-artifacts/2026-12-22_knockout-tiebreak_ktb01/index.html`.

## Global Constraints

- The spec's rules are owner decisions. Extra games: "Two games: 5+3, then 3+2" (default), "One game: 3+2", "None: I decide". Five minutes from the draw. No credits. No Armageddon, no Swiss, no engine change.
- Over-the-board chess does not change: its rung list, its form and its pad stay as they are.
- Work only in `/Users/ashokhein/github/seazn.club-worktrees/knockout-tiebreak`. Prefix every command with `cd` to that path; the shell resets.
- Paths in the tasks are under `apps/web/src/` unless they start with `apps/`, `db/`, `tools/`, `content/`, `e2e/` or `.github/`. `EP` is `server/usecases/external-play`.
- Tests: scoped files only, `npx vitest run --maxWorkers=2 --reporter=json --outputFile=<file> <paths>` from `apps/web`, never `--` before the paths, never the full suite. Read the counts with `jq '{t:.numTotalTests,p:.numPassedTests,f:.numFailedTests,s:.numFailedTestSuites}' <file>`; a suite that failed to collect counts as a failure.
- Database tests need the `DATABASE_URL` and `DB_SCHEMA` that the main session hands over. Agents never run `seazn-env`, a build or a dev server. Browser checks need a server from the main session.
- Happy path per rule, plus the races and the sweep test named below (owner, 2026-12-14). No tests that something is absent.
- Every sweep over a list asserts how many items it checked. Expected values come from the spec or the engine, not from the code under test.
- New behaviour goes in new files. `arbiter.ts`, `create-game.ts` and `preflight.ts` are over 1,000 lines; read `apps/web/src/server/MODULARIZATION.md` before touching them.
- All new text is added by Task 4 in en, fr, es and nl. Other tasks only use the keys. Help pages are English only.
- Player and public screens are checked at 1280, 768 and 320 with no sideways scroll. One DOM, branched with `max-md:` and `order-*`, never a second phone tree.
- All agents are Opus `implementer` and `reviewer`. One PR for everything. Commits end with the attribution line of the session.
- Never send a Lichess id, a challenge id or `last_error` to a public reader.

## Review Focus

1. **A player closes the tab after the draw and comes back at minute 4.** The room must let them in and show the card with the time that is left. Test in Task 6.
2. **The organiser voids the draw while an extra game waits or is being played.** Nothing may be written as a tie-break win on a game that no longer owes one: the board waits for the organiser. Test in Task 5.
3. **The match is rescheduled, or its round is opened again, while an extra game waits.** Today that resets the row as stale. It must be left alone. Test in Task 2.
4. **A late message from game 1 reaches a page that already shows game 2.** It must not put game 1's moves on the new board, for players or for spectators. Tests in Tasks 10 and 11.
5. **The camera drops between the draw and "I'm ready".** The press must say why it was refused and work once the camera is back, inside the same five minutes. Test in Task 6.

## For the owner

Decisions. The plan builds what "What the plan builds" says until you answer.

| # | What the plan builds | The question | Recommendation |
|---|---|---|---|
| 1 | "None: I decide" stores an empty rung list `[]`, as the spec says. The engine then books a plain draw, our board closes, the camera rooms end, and the pick is made on the match page ("needs a decision"), not in Match Day | Should the pick stay in Match Day, as it does today for these boards? | Yes: store `["blitz"]` for None too, so the engine waits in its tie-break and Match Day keeps "Pick who goes through". One value in Task 3 |
| 2 | "Stop and pick" records your pick first and then ends the Lichess game, which is how today's end-game path works. The spec says the game is ended first | Is today's order fine? | Yes. If Lichess does not answer, your decision still stands |
| 3 | The organiser's own "Draw" on a game that was played on Lichess also starts the extra games, reading "drawn by any method" literally | Right reading? | Yes |
| 4 | The approved words "goes through" also show in a final, where nobody goes through | Use "wins the match" in those lines? | Yes, for every round. Task 4 only |
| 5 | The mockup's "You're in the final" needs the name of the next round, which the room does not have. The plan shows "You won the tie-break." | Enough? | Yes for this version |

Things to know.

- **Not quite one transaction.** The draw is written through the scoring door, which owns its own transaction. The archive and the reset are one transaction after it, guarded on the Lichess game id. If the server stops between the two, the next read of the board finishes the job (Task 5 tests it).
- **Stages that exist today** keep "I decide" until somebody changes the setting, and the setting locks at the stage's first result, like the other match rules.
- **With nobody's page open** the five minutes are settled by the sweep, up to 5 minutes late. The outcome is the same.
- **The camera must be back before the next game exists,** because "I'm ready" needs it. The spec's open question is about the game's arrival; Task 1 checks both moments.
- **There is no player's guide page** about online chess in the help pages. Task 12 adds a section for players to the chess page.
- **The camera check against the real RealtimeKit** needs staging and two Lichess test accounts. The main session runs it (Task 1, part B).

## How the row moves

### Every column of `fixture_external_play` at the reset

From V451, V453, V454, V465 and V543. V456 and V536 only widen the `needs_reason` list. "Copied" means into `fixture_external_games`.

| Column | At the reset |
|---|---|
| `fixture_id`, `org_id` | kept, and copied as the history key |
| `provider`, `scheduled_at_basis`, `round_open_id`, `created_at` | kept |
| `checkin_extra_ms`, `checkin_extensions` | kept (they belong to the check-in, which is over) |
| `video_override_at` | kept: "play without camera" covers the whole tie-break |
| `status` | set to `pending` |
| `challenge_id` | copied as `game_id`, then cleared |
| `white_side` | copied, then swapped |
| `white_lichess_id`, `black_lichess_id` | copied, then swapped with the colours (re-entry reads them) |
| `white_emailed_at`, `black_emailed_at` | swapped with the colours: the stamp belongs to the person |
| `moves_uci`, `move_count` | copied, then `[]` and 0 |
| `white_ms`, `black_ms`, `clock_increment_s` | copied, then cleared |
| `started_at` | copied, then cleared |
| `game_over_at` | copied as `ended_at`, then cleared |
| `finished_at`, `last_move_at`, `expires_at`, `last_polled_at` | cleared |
| `draw_offer_by`, `white_draw_offer_ply`, `black_draw_offer_ply` | cleared |
| `pending_move_ply`, `pending_move_uci`, `pending_move_at` | cleared |
| `mint_claimed_at`, `create_sent_at` | cleared |
| `needs_reason`, `last_error`, `revoked_seat` | cleared |
| `sweep_no_truth_reads` | 0 |
| `strays_closed_at`, `strays_closed_reason`, `strays_attempts` | cleared, cleared, 0 |
| `updated_at` | now |
| `game_no` (new) | plus 1 |
| `ready_by` (new) | database clock plus 5 minutes |
| `home_ready_at`, `away_ready_at` (new) | cleared |

`url_white` and `url_black` were dropped by V453. Task 5 has a test that reads the table's columns from the database and fails on one that this list does not name.

### Races: one outcome each

| Case | What decides | Outcome |
|---|---|---|
| Two "I'm ready" at once | The row lock. The second to lock sees both stamps; both may ask for the create, and the queue key plus `mint_claimed_at` let one through | One game |
| The answer to a press is lost, the page presses again | The stamp is written once (`coalesce`) and the press names its `game_no` | Same answer again; a press for an older `game_no` returns the current state and changes nothing |
| The time limit against a late press | The database clock under the row lock: a stamp only lands before `ready_by`, the settlement only runs at or after it | A press before the limit counts, one after it does not |
| Page and sweep settle together | The same scoring key `extplay:ready:<fixtureId>:<gameNo>` | One walkover |
| Two readers see the same draw (clock report and sweep) | The advance runs `where challenge_id = <drawn game>` | One reset; the second answers `gone` and touches nothing |
| The server stops between the draw and the advance | The next read replays the result by its key and calls the advance again | The card appears a little later, with its full 5 minutes |
| The organiser stops while a create is in flight | The bridge is closed, so the ready write matches no row | The pick stands; the new game is closed as a stray, as today |
| The create's answer is lost | `create_sent_at` and `findSentGame`, which now also refuses an id already in history | The sent game is adopted, never game 1 |

Both ready but no game 5 minutes after `ready_by` (Lichess down): the board is held for the organiser as `not_started`.

### Deploying while a game is being played

- Both deploy workflows run Flyway before the new machines start, so old code meets the new columns first. All four have defaults or are nullable, and old code names none of them. A game in play has `game_no = 1` and is read exactly as before.
- Only a stage with the new `extraGames` key can reach a second game, and only new code writes that key. An online stage without it keeps today's hold and "Pick who goes through".
- If an old machine still running during the deploy, or a rollback, meets a waiting extra game: the old no-show job holds it as `not_started`, and an old result writer leaves the tie-break to the organiser on the pad. No result is lost or invented.
- Forward only. Flyway's `outOfOrder` is off, so the file is written as V595 and **its number is claimed at merge**: take the next free number on `origin/main` in the last rebase. Its name must not contain stream, capture, youtube or seazn.

## Readers and writers

"No" means correct for `game_no` above 1 as it is, with the reason.

| File | Change? | Why | Task |
|---|---|---|---|
| `EP/guard.ts` (load, stale reset) | yes | New columns; `clock` is the current game's; a waiting extra game is never stale | 2 |
| `EP/result.ts` | yes | Writes `boardgame.tiebreak`; a draw advances instead of holding | 5 |
| `EP/reconcile.ts` | yes | `next_game` must not close; clock follows the guard; `gameNo` on the message | 5 |
| `EP/play.ts` | message only | Clock and ledger come from the row | 5 |
| `EP/create-game.ts` (create, claims, lost create, strays) | yes | Window, colours, clock and history check | 6 |
| `EP/preflight.ts` (seat, re-entry) | yes | Between games there is no challenge id, which re-entry asks for | 6 |
| `EP/room.ts` | yes | Snapshot blocks; result must know a tie-break win; no "online chess off" mid tie-break | 6 |
| `EP/seated.ts`, `EP/check-ins.ts`, `EP/premint.ts`, `EP/room-viewer.ts` | no | Read who was seated or minted; the camera rooms are the same | |
| `EP/sweep/no-show.ts` | yes | A waiting extra game is "pending, no game, window closed", which this job settles today | 7 |
| `EP/sweep/mint-retry.ts` | yes | Retry on both ready stamps, not on check-ins | 7 |
| `EP/sweep/teardown.ts`, `EP/sweep/pass.ts` `gameMayBeOnFile` | yes | Must not end the camera rooms between games | 7 |
| `server/external-play/video/realtimekit.ts` `gameEvidenceOn` and its twin `window.ts` `bridgeGameOnFile` | yes | Same question in SQL and in code; both add "or `game_no` > 1". Covers `open-round.ts`, `open-round-view.ts`, `checkin-extend.ts` | 7 |
| `EP/sweep/reconcile.ts` | yes | Expected end from the current clock | 7 |
| `EP/sweep/camera-evidence.ts` | yes | One window per game | 7 |
| `EP/sweep/close-strays.ts` | yes | Colour and clock of the current game | 7 |
| `EP/invite.ts`, `EP/seat-stamp.ts`, `EP/invite-outbox-hook.ts` | yes | `pending` with no game takes check-in invites today | 7 |
| `server/external-play/round-open.ts`, `server/usecases/match-day.ts` | yes, one term | "Has a game" must include `game_no` above 1 | 7 |
| SQL function `cron_gate()` (latest body V571) | no | Its arm is "any bridge not finished", which a waiting game is. Task 7 adds that case to `cron-gate-migration.test.ts` | |
| `EP/resolve.ts`, `EP/end-game.ts` | yes | A pick mid tie-break ends the running game and archives it | 8 |
| `EP/arbiter.ts`, `server/usecases/match-day-online.ts`, `lib/arbiter-view.ts`, `lib/match-day/{online,online-copy,types}.ts`, `lib/round-column.ts` | yes | A waiting extra game reads "checking in" today and would turn the whole round back to check-in | 8 |
| `EP/queue.ts`, `EP/queue-reads.ts` | yes | Any hold above game 1 takes a winner only | 8 |
| `EP/run-sheet.ts`, `EP/no-result.ts`, `EP/flags.ts` | no | Counts and flags per board | |
| `EP/bridge-close.ts`, `EP/room-end.ts` | no | Withdrawal and organiser closes shut any row that is not finished, which is right between games | |
| `EP/account-changed.ts` | no | Acts on a game on file; a changed account while waiting is caught at the press and the create | |
| `server/usecases/external-play-read.ts`, `server/external-play/public-view.ts` | yes | Public board, watch link, result | 11 |
| `server/client-reports/chess-room.ts`, `server/external-play/creation-queue.ts` | no | A report of the current game; a comment | |
| `server/usecases/fixture-started-sql.ts`, `server/usecases/competitions.ts` | no | "Has started" is already true through the drawn game's own score event | |
| `server/usecases/stages/{generate-tx,stage-graph}.ts` (bridge reads), `stages/swiss-boards.ts`, `server/usecases/swiss-late-entry.ts`, `lib/division-phase.ts` | no | Swiss only, or they read the fixture's status | |
| Migration V498; V582 `starts_pass_clock()` | no | A one-off check; the drawn main game has already started the clock | |

**Undo and re-open.** If the draw is voided, the engine leaves its tie-break: the press, the settlement and the result writer all check for that phase and hold the board for the organiser. If the tie-break win or the walkover is voided, the bridge is already finished, so the match is decided on the match page as today; games never restart.

## Text (Task 4 owns all of it)

`{name}` is a first name. Reuse `externalPlay.settle.goesThrough`, `method.*`, `externalPlay.room.backToFixture` and the "Creating" card as they are.

| Key | English |
|---|---|
| `externalPlay.extra.title` | It's a draw. You both play an extra game. |
| `externalPlay.extra.titleAgain` | Another draw. You both play one more game. |
| `externalPlay.extra.lead` | A knockout needs a winner. Stay here, there is no new check-in. |
| `externalPlay.extra.clock` / `.white` / `.black` | Clock {clock} / You play White / You play Black |
| `externalPlay.extra.ready` | I'm ready |
| `externalPlay.extra.pressWithin` | Press it within {time}. If only one of you is ready by then, that player goes through. |
| `externalPlay.extra.waiting` | You're ready. Waiting for {name}. |
| `externalPlay.extra.waitingLead` | The game starts as soon as {name} is ready. If {name} isn't ready in {time}, you go through. |
| `externalPlay.extra.you` / `.isReady` / `.notReady` | {name} (you) / Ready / Not ready yet |
| `externalPlay.extra.timeUp` | Time is up. One moment. |
| `externalPlay.extra.playing` | Extra game {n} of {total} |
| `externalPlay.extra.playingLead` / `.playingLeadAgain` | Game 1 was a draw. Win this one and you go through. / The games so far were drawn. Win this one and you go through. |
| `externalPlay.extra.won` / `.lost` | You won the tie-break. / {name} won the tie-break. |
| `externalPlay.extra.wonReady` / `.lostReady` | {name} wasn't ready in time. You go through. / You weren't ready in time. {name} goes through. |
| `externalPlay.extra.allDrawn` / `.noneReady` | All the games were drawn. The organiser decides who goes through. / Nobody was ready in time. The organiser decides who goes through. |
| `externalPlay.extra.game1` / `.gameN` / `.youWon` / `.youLost` | Game 1 / Extra game {n} / You won / You lost |
| `matchDay.extra.word` | Tie-break |
| `matchDay.extra.notReady` | Not ready yet, {time} left |
| `matchDay.extra.white` / `.notStarted` | {name} White / Not started |
| `matchDay.extra.stop` / `.stopNote` | Stop and pick who goes through / Nothing to do unless you want to step in. |
| `matchDay.extra.stopPlaying` | The game being played will be ended. |
| `matchDay.extra.allDrawn` / `.noneReady` | All the games were drawn. Pick who goes through. / Nobody was ready in time. Pick who goes through. |
| `externalPlay.watch.extra.won` / `.wentThrough` | {name} won the tie-break / {name} went through: {other} wasn't ready in time |
| `externalPlay.watch.extra.waiting` | Tie-break: the next game starts when both players are ready. |
| `stages.extraGames.label` | Extra games after a draw |
| `stages.extraGames.two` / `.one` / `.none` | Two games: 5+3, then 3+2 / One game: 3+2 / None: I decide who goes through |
| `stages.extraGames.hint` | Seazn creates each game in the same room and swaps colours. If they are all drawn, you decide. |

## New files

| File (under `apps/web/src/`) | Holds |
|---|---|
| `db/migration/deltas/V595__online_knockout_extra_games.sql` (repo root) | Columns and the history table |
| `lib/extra-games.ts` | The setting, its clocks and the two time limits. Pure, safe in the browser |
| `EP/extra-games.ts` | Archive and advance |
| `EP/room-ready.ts` | Press, time-up and settlement |
| `EP/sweep/extra-game-time.ts` | The backup job |
| `EP/arbiter-extra.ts` | The tie-break block of a Match Day board |
| `app/api/v1/fixtures/[id]/external-play/room/ready/route.ts` | The press route |
| `components/public-site/match-room/extra-game-card.tsx` | The player's card and the list of games |
| `components/v2/match-day/board-tiebreak.tsx` | The organiser's card |
| `components/v2/stage-rules/extra-games-field.tsx` | The setting's radios |
| `components/public-site/match-centre/watch-games.tsx` | The public list of games |

## Order

```
1 ─────────────────────────┐ (its answer changes 6 and 10)
2 ─► 3 ─► 5 ─► 6 ─► 7, 8, 10, 11 (side by side) ─► 12
4 ─────────► 9 (after 3 and 4, beside 5 and 6)
```

Tasks 1, 2 and 4 can start together. Browser checks and the fixture servers use fixed ports, so only one task at a time uses a server. The machine is the limit: two implementers at once, not four.

---

### Task 1: Prove the camera comes back, and see what a rematch does

No product code. Two parts, and the answers are written into the table at the end of this task.

**Files:**
- Modify: `apps/web/e2e/lichess-fixture-server.ts` (add a `rematch` control)
- Create: `apps/web/e2e/probes/extra-game-camera.spec.ts`
- Test: `apps/web/src/components/public-site/match-room/__tests__/camera-session.test.ts`

**Interfaces:**
- Consumes: `seedOnlineRound`, `seedGameSql`, `bridgeRow`, `readRoomAs` from `e2e/match-room-kit.ts`; `_fake-realtimekit.ts`.
- Produces: `LichessFixtureServer.rematch(gameId: string): string` (new game in play, same players and clock, colours swapped; returns its id).

What each part can prove: the browser with the fixture servers proves that **our room tries** the camera again. The real SDK refuses the fixture's token in every existing browser test, so no session ever joins there. Whether the **vendor admits** the same token after a leave needs the real RealtimeKit.

- [ ] **Step 1: Prove a second session joins.** In `camera-session.test.ts`, with the file's injected join and the fake SDK: start a session, stop it (what `useOwnCamera` does when `ended` turns true), start a new one with the same token (what it does when `ended` turns false).

```ts
expect(joinedWith).toEqual([TOKEN, TOKEN]); // the injected join records its token
expect(lastView().status).toBe("live");
```

- [ ] **Step 2: Write the probe.** Knockout board, camera required, both players in the room. End game 1 as a draw at the fixture server, wait for `data-screen="over"`. Then, without a reload, set by SQL what this feature will write, in two moments, and record for each player `data-screen` and the number of camera attempts (`camera-report` requests):
  - moment A, waiting: row `pending`, no challenge id;
  - moment B, playing: row `ready` with the id of a second game.

  The assertion is the count of recorded readings (`expect(readings).toHaveLength(4)`), not the answer: this is a measurement. Reading the code says A stays on "over" with no camera, because `mergeSnapshot` keeps a game on file when a read has none.
- [ ] **Step 3: Rematch in the probe.** Call `rematch(game1)`. Record: does either room show the new game, does `reconcile` change the row, and does a create with a lost answer adopt it (`findSentGame` matches players, clock and creation time)?
- [ ] **Step 4: Main session runs the probe** against its server: `cd /Users/ashokhein/github/seazn.club-worktrees/knockout-tiebreak/apps/web && PLAYWRIGHT_BASE=<handed over> npx playwright test e2e/probes/extra-game-camera.spec.ts --project=setup --project=probes --workers=1` (the probes project has no sign-in of its own; the probe loads the state the setup project saves)
- [ ] **Step 5 (part B, main session, staging, two Lichess test accounts):** join a camera room, leave, join again with the same token after 1 and after 5 minutes; then press Rematch on lichess.org after a game between the two accounts and note the new game's colours, clock and whether it appears in our room.
- [ ] **Step 6: Fill in the table, commit** `test(chess): probe the camera and a rematch between two games in one room`

| Question | If yes | If no | Answer |
|---|---|---|---|
| Does the camera rejoin with the token in hand (real vendor)? | Task 10 as written | Token spent: Task 6 mints a new one in the press answer. Rejoin not possible at all: Task 10 keeps the camera on (`cameraEnds` false) from the draw until a result stands, the spec's fallback | |
| Is a rematch adopted as our extra game after a lost create? | Task 6 also sends `rules=noRematch` on extra games, and on main games when the clock is 5+3 or 3+2 | History check in Task 6 is enough | |
| Does our room show a rematch? | Stop and report: the spec says it must be ignored | Nothing to do | |

### Task 2: The data, and "the current game" in one place

**Files:**
- Create: `db/migration/deltas/V595__online_knockout_extra_games.sql`, `apps/web/src/lib/extra-games.ts`
- Modify: `EP/guard.ts` (`BridgeRow`, `RawBridge`, `reviveBridge`, `loadOnlinePlayFixture`, `isStale`, `resetStaleBridge`)
- Test: `apps/web/src/lib/__tests__/extra-games.test.ts` (new), `server/usecases/__tests__/external-play-schema.test.ts`, `external-play-guard.test.ts`

**Interfaces:**
- Produces, `lib/extra-games.ts`:

```ts
export const EXTRA_GAMES_SETTINGS = ["two", "one", "none"] as const;
export type ExtraGamesSetting = (typeof EXTRA_GAMES_SETTINGS)[number];
export type ExtraClock = { limit: number; increment: number }; // seconds
export const EXTRA_GAME_READY_MS = 5 * 60_000;
export const EXTRA_GAME_CREATE_GIVE_UP_MS = 5 * 60_000;
export function extraGamesOf(stageConfig: unknown): ExtraGamesSetting | null; // null: key absent
export function extraGameClocks(s: ExtraGamesSetting | null): readonly ExtraClock[];
export function extraGameClock(s: ExtraGamesSetting | null, gameNo: number): ExtraClock | null; // gameNo 2 is the first
```

- Produces, `guard.ts`: `BridgeRow` gains `game_no: number; ready_by: Date | null; home_ready_at: Date | null; away_ready_at: Date | null`. `OnlinePlayFixture` gains `extraGames: ExtraGamesSetting | null`, and its `clock` is the clock of the **current** game.

Schema:

```sql
alter table fixture_external_play
  add column game_no int not null default 1 check (game_no >= 1),
  add column ready_by timestamptz,
  add column home_ready_at timestamptz,
  add column away_ready_at timestamptz,
  add constraint fixture_external_play_extra_game check (
    (game_no = 1) = (ready_by is null)
    and (game_no > 1 or (home_ready_at is null and away_ready_at is null)));

create table fixture_external_games (
  fixture_id uuid not null references fixtures(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  game_no int not null check (game_no >= 1),
  game_id text not null unique,
  clock_limit_s int not null, clock_increment_s int not null,
  white_side text not null check (white_side in ('home', 'away')),
  white_lichess_id text not null, black_lichess_id text not null,
  moves_uci jsonb not null default '[]'::jsonb, move_count int not null default 0,
  white_ms int, black_ms int,
  ended_by text not null,                                    -- Lichess's status word, or 'organiser'
  winner_side text check (winner_side in ('home', 'away')),  -- null: a draw
  started_at timestamptz, ended_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (fixture_id, game_no)
);
```

Row security, forced, with the policy and grants V451 gives `fixture_external_play`. The number is claimed at merge (see Deploying).

- [ ] **Step 1: Failing tests**

```ts
// lib
expect(extraGameClocks("two")).toEqual([{ limit: 300, increment: 3 }, { limit: 180, increment: 2 }]);
expect(extraGameClocks("one")).toEqual([{ limit: 180, increment: 2 }]);
expect(extraGameClocks("none")).toEqual([]);
expect(extraGameClock("two", 1)).toBeNull();
expect(extraGameClock("two", 4)).toBeNull();
expect(extraGamesOf({})).toBeNull();
// every clock is one Lichess play already accepts
for (const c of extraGameClocks("two")) expect(findTimeControl({ base: c.limit, increment: c.increment })).toBeDefined();
// guard, stage config { extraGames: "two" }, division 10+5
expect((await loadOnlinePlayFixture(id))!.clock).toEqual({ limit: 600, increment: 5 }); // game_no 1
expect((await loadOnlinePlayFixture(id))!.clock).toEqual({ limit: 300, increment: 3 }); // game_no 2
// Review Focus 3: reschedule while game 2 waits
await resetStaleBridge(f);
expect(await bridgeOf(id)).toMatchObject({ game_no: 2, status: "pending", ready_by: readyBy });
```

  `findTimeControl` is in `server/external-play/time-controls.ts`. Schema test: a new row has `game_no` 1; `game_no` 2 without `ready_by` is refused; a second history row for one game id is refused; another club cannot read the history.
- [ ] **Step 2: Run, expect the new assertions red**

`cd /Users/ashokhein/github/seazn.club-worktrees/knockout-tiebreak/apps/web && npx vitest run --maxWorkers=2 --reporter=json --outputFile=/tmp/ktb-2.json src/lib/__tests__/extra-games.test.ts src/server/usecases/__tests__/external-play-schema.test.ts src/server/usecases/__tests__/external-play-guard.test.ts`

- [ ] **Step 3: Write the migration, the library and the guard change.** `loadOnlinePlayFixture` joins the stage for its config.
- [ ] **Step 4: Run again, expect green.** Add `src/server/usecases/__tests__/external-play-create-game.test.ts` to the paths: the main game must not change.
- [ ] **Step 5: Commit** `feat(chess): game number, ready stamps and a table of finished games`

### Task 3: The stage setting on the server

**Files:**
- Modify: `apps/web/src/server/api-v1/schemas/stages.ts` (`StageConfig`, `PutStageRules`, `StageRules`), `server/usecases/stage-defaults.ts`, `server/usecases/stage-rules.ts`, `server/usecases/stage-rules-merge.ts`, `server/usecases/stages/stage-graph.ts` (the carried keys), `lib/stage-decider-off.ts` (`stageScopedCfgOf`)
- Test: `server/usecases/__tests__/{stage-defaults,stage-rules,stage-rules-every-sport,stage-cfg-composition}.test.ts`, `components/v2/__tests__/division-format-patch.test.ts`

**Interfaces:**
- Consumes: `EXTRA_GAMES_SETTINGS`, `extraGamesOf` (Task 2).
- Produces: `stages.config.extraGames?: "two" | "one" | "none"` at the top level of the stage config, beside `bracketReset`; `PUT /api/v1/stages/{id}/rules` accepts `{ extraGames }` as a fifth arm; `GET` returns it.

Decisions:
- **Written at create, never assumed on read**, like `bracketReset`: `withExtraGamesDefault` in `validatedStageConfig` stores `"two"` for a new stage of an online division whose kind may not end level (`forbidsLevelResult`). No backfill.
- **The engine follows it.** `stageScopedCfgOf` overlays `tiebreakRungs`: `["blitz"]` for two and one, `[]` for none (owner question 1 changes this one value). It wins over a stored list and a preset. The mapping literal lives in that file, which may import only engine barrels (`tools/matrix/__tests__/boundary.test.ts`); correct the comment that says nothing at the top level is read.
- **Refusals.** `extraGames` on an over-the-board division, or on a kind that may end level, and `rules.tiebreakRungs` in a PUT on an online stage: `RULE_NOT_SETTABLE`, with `reason: "online_division"` for the last. Do not add `tiebreakRungs` to `divisionOnlyStageKeys`: that list is re-asked over stored rules and would refuse stages that already hold one.
- The lock is today's: 409 `STAGE_FORMAT_LOCKED` after the stage's first score, even if it is voided. So a clock cannot change during a tie-break.

- [ ] **Step 1: Failing tests**

```ts
// each online knockout kind opens at two games: knockout, double_elim, page_playoff, stepladder
expect(created.map((s) => s.config.extraGames)).toEqual(["two", "two", "two", "two"]);
expect(swiss.config.extraGames).toBeUndefined();
expect(otbKnockout.config.extraGames).toBeUndefined();
expect(liveStageCfg(division, { kind: "knockout", config: { extraGames: "one", rules: { tiebreakRungs: ["rapid"] } } }, chess))
  .toMatchObject({ tiebreakRungs: ["blitz"] });
expect(liveStageCfg(otbDivision, { kind: "knockout", config: { rules: { tiebreakRungs: ["rapid"] } } }, chess))
  .toMatchObject({ tiebreakRungs: ["rapid"] });       // over the board: untouched
expect(await putStageRules(auth, stageId, { extraGames: "none" })).toMatchObject({ extraGames: "none" });
await expect(putStageRules(auth, stageAfterADraw, { extraGames: "one" })).rejects.toMatchObject({ status: 409 });
```

  Also: `replaceStages` keeps a stored value.
- [ ] **Step 2: Run, expect red**

`cd /Users/ashokhein/github/seazn.club-worktrees/knockout-tiebreak/apps/web && npx vitest run --maxWorkers=2 --reporter=json --outputFile=/tmp/ktb-3.json src/server/usecases/__tests__/stage-defaults.test.ts src/server/usecases/__tests__/stage-rules.test.ts src/server/usecases/__tests__/stage-rules-every-sport.test.ts src/server/usecases/__tests__/stage-cfg-composition.test.ts src/components/v2/__tests__/division-format-patch.test.ts`

- [ ] **Step 3: Implement**, then `npm run openapi:gen` from the repo root and commit the generated file.
- [ ] **Step 4: Run again, expect green.** Then from the repo root: `npx vitest run --maxWorkers=2 --reporter=json --outputFile=/tmp/ktb-3b.json tools/matrix/__tests__/boundary.test.ts`
- [ ] **Step 5: Commit** `feat(stages): extra games after a draw, stored on an online knockout stage`

### Task 4: The text, in four languages

**Files:**
- Modify: `apps/web/src/dictionaries/{en,fr,es,nl}/ui.json`, `apps/web/src/lib/i18n-keys.ts` (generated)

**Interfaces:** Produces every key in the Text table.

- [ ] **Step 1:** Add the English lines exactly as in the table, then French, Spanish and Dutch. Keep `{name}`, `{time}`, `{n}`, `{total}`, `{clock}`, `{other}`. Use the words those files already use for "draw", "tie-break" and "goes through". No soft-hyphen edits to other keys; insert as text, do not re-serialise the file.
- [ ] **Step 2:** From the repo root: `npm run i18n:gen-keys && npm run i18n:check`. Expected: exit 0, and the same number of new keys in each language.
- [ ] **Step 3: Commit** `feat(i18n): text for extra games in four languages`

### Task 5: After a draw: archive, reset, record

**Files:**
- Create: `EP/extra-games.ts`, `server/usecases/__tests__/external-play-extra-games.test.ts`, `server/usecases/__tests__/_extra-games-seed.ts`
- Modify: `EP/result.ts` (`attempt`, `afterDraw`, `replayed`, `ResultWrite`, `closesTheBridge`), `EP/reconcile.ts` (`settle`, `broadcast`), `EP/play.ts` (the message), `lib/realtime.ts` (`RoomBroadcast`), `server/external-play/public-view.ts` (`spectatorBoard`, `PublicBoardPush`)
- Test: also `external-play-result.test.ts`, `external-play-result-race.test.ts`, `external-play-reconcile.test.ts`

**Interfaces:**
- Consumes: Tasks 2 and 3.
- Produces:

```ts
// EP/extra-games.ts
export type EndedGame = { fixtureId: string; gameId: string; endedBy: string; endedAt: Date; winnerSide: Side | null };
export function archiveGame(tx: Tx, g: EndedGame): Promise<void>; // reads the row; on conflict do nothing
export type Advance = { to: "extra_game"; gameNo: number; readyBy: Date } | { to: "organiser" } | { to: "not_set" } | { to: "gone" };
export function advanceAfterDraw(g: Omit<EndedGame, "winnerSide">): Promise<Advance>;
// EP/result.ts: ResultWrite gains { wrote: "next_game" }, which does not close the bridge
// lib/realtime.ts and PublicBoardPush gain gameNo?: number (optional: an old server sends none)
// __tests__/_extra-games-seed.ts
export function seedKnockoutGame(o: { extraGames?: ExtraGamesSetting; moves?: number }): Promise<SeededGame>;
export function drawCurrentGame(g: SeededGame): Promise<ResultWrite>;
```

Decisions:
- `advanceAfterDraw` is one transaction: the fixture's advisory lock, then the row `for update` where `challenge_id = gameId`. No row: `gone`. No `extraGames` key: `not_set`, today's hold. A next clock exists: archive and reset as in the column table. None left: archive, then `needs_organiser` / `tiebreak_owed`.
- It is called from `afterDraw`, so a replayed result calls it too; that is what heals a stop between the draw and the reset. `gone` answers `next_game`, never "draw", so a second reader of game 1 cannot close or hold the waiting game.
- `scoreEvent` takes the same advisory lock in its own transaction. Never call it inside this one.
- Extra game won: `boardgame.tiebreak { rung: "blitz", winner }` with the existing `resultIdempotencyKey` (it contains the game id), then archive, then the normal close. Drawn: history only, then the next advance.
- Extra game while the engine is not in its tie-break (the draw was voided): write nothing to the engine, hold as `mismatch` (copy exists in `external-play-held-copy.ts`; add it to the reasons this writer may use).
- An extra game Lichess aborted is held as `aborted`, as today. An ordinary board that never goes to a tie-break writes no history.
- The message carries `gameNo`, not the Lichess id: spectators get a copy of it.

- [ ] **Step 1: Failing tests**

```ts
// rule 8 and 3: drawn main game -> game 2 waits, colours swapped
expect(await drawCurrentGame(g)).toEqual({ wrote: "next_game" });
expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "pending", game_no: 2, challenge_id: null, move_count: 0, white_side: "away" });
expect(await secondsUntil("ready_by", g)).toBeCloseTo(300, -1);
expect(await history(g)).toMatchObject([{ game_no: 1, game_id: g.gameId, winner_side: null, clock_limit_s: 600 }]);
// once only
expect(await writeResultFrom(drawnSnapshot, g.fixtureId)).toEqual({ wrote: "next_game" });
expect((await bridgeOf(g.fixtureId))!.game_no).toBe(2);
// healed: the draw is on the ledger, the advance never ran
// rule 7: won in extra game 1
expect((await fixtureOf(g.fixtureId)).outcome).toMatchObject({ kind: "win", winner: g.away.entrantId });
expect(await typesOf(g.fixtureId)).toEqual(expect.arrayContaining(["boardgame.result", "boardgame.tiebreak"]));
// drawn, then won in game 2 (history has 3 rows); drawn twice -> needs_organiser / tiebreak_owed (3 rows)
// setting "none" and a stage without the key: no reset, no history
// Review Focus 2: void the draw, then win game 2 -> needs_organiser / mismatch, no boardgame.tiebreak
// every column is accounted for
expect(columnsInDb.filter((c) => !(c in RESET_DISPOSITION))).toEqual([]);
expect(columnsInDb.length).toBeGreaterThanOrEqual(47);
```

  `RESET_DISPOSITION` is typed into the test from this plan's column table, and each "cleared" column is set to a value before the draw and read as empty after it.
- [ ] **Step 2: Run, expect red**

`cd /Users/ashokhein/github/seazn.club-worktrees/knockout-tiebreak/apps/web && npx vitest run --maxWorkers=2 --reporter=json --outputFile=/tmp/ktb-5.json src/server/usecases/__tests__/external-play-extra-games.test.ts src/server/usecases/__tests__/external-play-result.test.ts src/server/usecases/__tests__/external-play-result-race.test.ts src/server/usecases/__tests__/external-play-reconcile.test.ts`

- [ ] **Step 3: Implement. Step 4: Run again, expect green.** `external-play-result.test.ts` seeds a stage without the key, so its `tiebreak_owed` cases stay as they are.
- [ ] **Step 5: Commit** `feat(chess): a drawn knockout game becomes the next extra game`

### Task 6: "I'm ready", the create, and the way back in

**Files:**
- Create: `EP/room-ready.ts`, `app/api/v1/fixtures/[id]/external-play/room/ready/route.ts`, `server/usecases/__tests__/external-play-room-ready.test.ts`
- Modify: `EP/create-game.ts`, `EP/preflight.ts` (`isReentry`), `EP/room.ts` (`compose`, `recordedResult`, `claimRoomSeat`), `server/api-v1/schemas/fixtures.ts`, `server/api-v1/schemas/index.ts`, `server/api-v1/openapi.ts`, `components/public-site/match-room/{room-snapshot,room-api}.ts` (types and the call)
- Test: also `external-play-create-game.test.ts`, `external-play-preflight.test.ts`, `external-play-room.test.ts`

**Interfaces:**
- Consumes: `advanceAfterDraw`, the seed (Task 5).
- Produces:

```ts
// EP/room-ready.ts
export function pressReady(id: RoomIdentity, fixtureId: string, a: { gameNo: number; heldParticipantId?: string }, deps?: RoomDeps): Promise<RoomClaim>;
export function reportReadyTimeUp(id: RoomIdentity, fixtureId: string, a: { gameNo: number }, deps?: RoomDeps): Promise<RoomClaim>;
export type ReadySettle = "too_early" | "both_ready" | "walkover" | "organiser" | "gone";
export function settleReadyTime(fixtureId: string, gameNo: number, deps?: RoomDeps): Promise<ReadySettle>;
// POST /api/v1/fixtures/{id}/external-play/room/ready, body { game_no: number, kind: "ready" | "time_up" }, answer: the seat claim's envelope
// RoomSnapshot gains gameNo: number, and:
extra: null | {
  gameNo: number; of: number; clock: { limitSeconds: number; incrementSeconds: number };
  yourColour: Colour; readyBy: string; youReady: boolean; opponentReady: boolean;
  state: "waiting" | "creating" | "playing" | "organiser" | "decided";
  decidedBy: "game" | "ready" | "organiser" | null;
  games: { no: number; clock: string; outcome: "won" | "lost" | "draw" | "stopped" }[];
};
```

Decisions:
- **The press** does what a seat claim does (identity, Lichess link, camera check by `seatPlayer`), then stamps under the row lock: `coalesce(<side>_ready_at, clock_timestamp())` where `game_no` matches, the row is `pending` with no game and the database clock is before `ready_by`. Both stamped: `createGameIfReady`. Then the lobby message. It never writes a check-in.
- **`settleReadyTime`**: under the lock, at or after `ready_by`, engine still in its tie-break. Both ready: nothing. Nobody: `needs_organiser` / `tiebreak_owed`. One: after the transaction, `core.forfeit { by: <absent entrant>, reason: "walkover" }` through the same call the no-show job uses, with key `extplay:ready:<fixtureId>:<gameNo>`, then close the bridge and `endRoomAtResult`.
- **The create** for `game_no` above 1: instead of window and check-ins, "both stamped, and before `ready_by` + `EXTRA_GAME_CREATE_GIVE_UP_MS`", asked again at the dequeue; White from `white_side`; `expires_at` is that same limit. It skips the club's online-chess switch (a started tie-break is finished) and the camera recheck (rule 6 is about the press; camera evidence covers the rest). It still rechecks both Lichess grants. A refused grant holds as `token_revoked` with the seat, not as `lichess_unlinked` or `lichess_reconnect`: opening a round deletes rows held for those two.
- **Lost create:** `findSentGame` and the "recorded elsewhere" and stray checks also look in `fixture_external_games.game_id`.
- **Re-entry:** `isReentry` also accepts `game_no` above 1, `pending`, no game, and the viewer's linked account is one of the two ids on the row.
- **`recordedResult`** also reads `boardgame.tiebreak`; otherwise the winner's room says "Draw".
- The room `GET` stays read-only.

- [ ] **Step 1: Failing tests**

```ts
// rule 4 + the race: two presses at once, one game
await Promise.all([press(home), press(away)]);
expect(lichess.calls.filter(isCreate)).toHaveLength(1);
expect(await bridgeOf(id)).toMatchObject({ status: "ready", game_no: 2, white_side: "away" });
expect(createBody).toMatchObject({ "clock.limit": "300", "clock.increment": "3" });
// lost answer
expect((await press(home)).snapshot.extra).toMatchObject({ youReady: true, opponentReady: false });
expect((await bridgeOf(id))!.home_ready_at).toEqual(firstStamp);
// rule 5
expect(await settleReadyTime(id, 2)).toBe("too_early");
expect(await settleReadyTime(id, 2)).toBe("walkover");            // home ready; ready_by moved into the past
expect((await fixtureOf(id)).outcome).toMatchObject({ winner: home.entrantId });
expect(await settleReadyTime(id, 2)).toBe("gone");                 // the sweep, after the page
expect(await settleReadyTime(other, 2)).toBe("organiser");         // nobody ready
expect((await press(away)).snapshot.extra!.youReady).toBe(false);  // press after the limit
// Review Focus 5 / rule 6: camera required and off -> refused with reason camera_required, no stamp; on -> stamped
// Review Focus 1: seat claim at minute 4 with check-in long closed -> seated, readyBy unchanged
// lost create: the only listed game is game 1's id -> not adopted
```

- [ ] **Step 2: Run, expect red**

`cd /Users/ashokhein/github/seazn.club-worktrees/knockout-tiebreak/apps/web && npx vitest run --maxWorkers=2 --reporter=json --outputFile=/tmp/ktb-6.json src/server/usecases/__tests__/external-play-room-ready.test.ts src/server/usecases/__tests__/external-play-create-game.test.ts src/server/usecases/__tests__/external-play-preflight.test.ts src/server/usecases/__tests__/external-play-room.test.ts src/server/external-play/__tests__/seat-line-one-reader.test.ts`

- [ ] **Step 3: Implement**, with a route summary in `openapi.ts`; `npm run openapi:gen` from the root.
- [ ] **Step 4: Run again, expect green. Step 5: Commit** `feat(chess): both players press ready and the extra game is created`

### Task 7: The sweep and everything that asks "is there a game?"

**Files:**
- Create: `EP/sweep/extra-game-time.ts`
- Modify: `EP/sweep/{run,pass,no-show,mint-retry,teardown,reconcile,camera-evidence,close-strays}.ts`, `server/external-play/video/realtimekit.ts` (`gameEvidenceOn`), `server/external-play/window.ts` (`bridgeGameOnFile`), `server/external-play/round-open.ts`, `server/usecases/match-day.ts`, `EP/{invite,seat-stamp,invite-outbox-hook}.ts`
- Test: `external-play-sweep.test.ts`, `external-play-close-strays.test.ts`, `EP/__tests__/open-round.test.ts`, `server/__tests__/cron-gate-migration.test.ts`

**Interfaces:**
- Consumes: `settleReadyTime`, `createGameIfReady` (Task 6).
- Produces: sweep job `"extra_game_time"` in `SWEEP_JOBS`, right after `no_show` and outside `NETWORK_JOBS`; counter `extraGameSettled` in `SweepReport`.

Decisions:
- `no_show` takes `game_no = 1` only. `extra_game_time` takes `game_no > 1`, `pending`, no game, `ready_by` passed, and calls `settleReadyTime`. Both ready and past the create limit: hold `not_started`.
- `mint_retry` for `game_no` above 1: both stamps and before the create limit, with the job's existing throttle.
- `bridgeTakesInvites` and the two SQL copies of it are false for `game_no` above 1.
- `camera_evidence`: judge each history row and the current game on its own `started_at` to `ended_at`; the history row wins when both hold the same game; one flag per game, in the note format that exists (`parseCameraLostNote` reads it).

- [ ] **Step 1: Failing tests**

```ts
// the sweep leaves a waiting extra game alone: check-in closed hours ago, camera rooms open
const before = [await bridgeOf(id), await meetingsOf(id)];
await runSweep(at(readyBy, -60_000));
expect([await bridgeOf(id), await meetingsOf(id)]).toEqual(before);
expect(SWEEP_JOBS.length).toBe(10); // every job ran over it
// one ready at five minutes, no page open
await runSweep(at(readyBy, +1_000));
expect((await fixtureOf(id)).outcome).toMatchObject({ winner: home.entrantId });
// both ready, first create failed -> the retry makes game 2
// camera off for a minute in game 1 only -> one flag, for game 1's window; none for the gap between games
// open the round again while game 2 waits -> row untouched, no invite mail queued
// cron_gate(): only board is a waiting extra game -> external play is due
```

- [ ] **Step 2: Run, expect red**

`cd /Users/ashokhein/github/seazn.club-worktrees/knockout-tiebreak/apps/web && npx vitest run --maxWorkers=2 --reporter=json --outputFile=/tmp/ktb-7.json src/server/usecases/__tests__/external-play-sweep.test.ts src/server/usecases/__tests__/external-play-close-strays.test.ts src/server/usecases/external-play/__tests__/open-round.test.ts src/server/__tests__/cron-gate-migration.test.ts src/server/external-play/__tests__/video-per-player-source-guard.test.ts src/server/external-play/__tests__/window.test.ts`

- [ ] **Step 3: Implement. Step 4: Run again, expect green.** Then put `no-show.ts`'s new condition back by hand once and see the first test fail.
- [ ] **Step 5: Commit** `feat(chess): the sweep settles the ready limit and leaves a tie-break alone`

### Task 8: The organiser: Match Day, and stopping a tie-break

**Files:**
- Create: `EP/arbiter-extra.ts`, `components/v2/match-day/board-tiebreak.tsx`, `components/v2/match-day/__tests__/board-tiebreak.test.tsx`
- Modify: `EP/{resolve,end-game,arbiter,queue,queue-reads}.ts`, `server/usecases/match-day-online.ts`, `lib/arbiter-view.ts`, `lib/round-column.ts`, `lib/match-day/{online,online-copy,types}.ts`, `components/v2/match-day/{board-row,board-focus,board-decision}.tsx`, `components/v2/arbiter-flag-cards.tsx` (`settleChoices`), `components/v2/external-play-needs-result-queue.tsx`
- Test: `external-play-resolve.test.ts`, `external-play-settle-ends-game.test.ts`, `external-play-arbiter.test.ts`, `match-day-online.test.ts`, `components/v2/match-day/__tests__/{board-focus,online-list}.test.tsx`

**Interfaces:**
- Consumes: `archiveGame`, `advanceAfterDraw` (Task 5), the row (Task 2).
- Produces: `ArbiterBoardState` gains `{ kind: "tie_break" }` (waiting or being created); a board gains

```ts
extra: null | {
  gameNo: number; of: number; readyBy: string | null; homeReady: boolean; awayReady: boolean;
  owed: "all_drawn" | "none_ready" | null;
  games: { no: number; clock: string; whiteSide: Side; score: string | null }[]; // null: not started or being played
};
```

Decisions:
- Resolve keeps its route and its winner-only rule (`TIEBREAK_NEEDS_WINNER`). In a tie-break it writes `core.settle` as today, closes the board, and now also ends the Lichess game if one is running (`endTheGame`, the loser is the other side) and archives it as `organiser`. A waiting game has nothing to end.
- The organiser's own "Draw" on a board with a Lichess game calls `advanceAfterDraw` with `endedBy: "organiser"` instead of the hold. A board with no Lichess game keeps today's hold.
- `tie_break` is neither "checking in" nor "live": it does not bring the round's check-in header back and is not counted as needing the organiser. `on_hold` still is.
- In every hold above game 1 the choices are the two names only.

- [ ] **Step 1: Failing tests**

```ts
// rule 9, waiting: the pick stands, nothing is sent to Lichess
expect((await fixtureOf(id)).outcome).toMatchObject({ winner: away.entrantId });
expect(lichess.calls.filter(isEnd)).toHaveLength(0);
// rule 9, playing: the running game is ended and archived
expect(lichess.calls.filter(isEnd)).toHaveLength(1);
expect((await history(id)).at(-1)).toMatchObject({ game_no: 2, ended_by: "organiser" });
// Match Day
expect(board.state).toEqual({ kind: "tie_break" });
expect(round.phase).toBe("playing");      // the other boards are live
expect(day.needsYou).toBe(0);
expect(board.extra).toMatchObject({ gameNo: 2, of: 2, homeReady: true, awayReady: false, games: [{ no: 1, score: "½–½" }, { no: 2, score: null }] });
// drawn twice: needsYou 1, two choices, copy matchDay.extra.allDrawn; nobody ready: copy .noneReady
```

- [ ] **Step 2: Run, expect red**

`cd /Users/ashokhein/github/seazn.club-worktrees/knockout-tiebreak/apps/web && npx vitest run --maxWorkers=2 --reporter=json --outputFile=/tmp/ktb-8.json src/server/usecases/__tests__/external-play-resolve.test.ts src/server/usecases/__tests__/external-play-settle-ends-game.test.ts src/server/usecases/__tests__/external-play-arbiter.test.ts src/server/usecases/__tests__/match-day-online.test.ts src/components/v2/match-day/__tests__/board-tiebreak.test.tsx src/components/v2/match-day/__tests__/board-focus.test.tsx src/components/v2/match-day/__tests__/online-list.test.tsx`

- [ ] **Step 3: Implement**, layout as in the mockup's Match Day screens, with `matchDay.extra.stopPlaying` in the confirm when a game is running.
- [ ] **Step 4: Run again, expect green;** screenshots at 1280, 768 and 320: waiting, playing, all drawn.
- [ ] **Step 5: Commit** `feat(match-day): a tie-break on a board, and stop and pick`

### Task 9: The setting in the stage form

**Files:**
- Create: `components/v2/stage-rules/extra-games-field.tsx`
- Modify: `components/v2/rules/match-format-editor.tsx`, `components/v2/stage-rules/stage-row-model.ts`, `components/v2/stages-panel.tsx`
- Test: `components/v2/__tests__/stages-panel-stage-format.test.tsx`, `components/v2/stage-rules/__tests__/{stage-row-model.test.ts,stage-rule-fields.test.tsx}`

**Interfaces:** Consumes the `extraGames` arm of the rules PUT and GET (Task 3), `EXTRA_GAMES_SETTINGS` (Task 2), `stages.extraGames.*` (Task 4).

- [ ] **Step 1: Failing tests.** The existing case "a knockout keeps its rungs on Lichess" changes: an online knockout offers `extraGames` where the rung list was; an over-the-board one still offers `tiebreakRungs`.

```ts
expect(blocks("knockout", "classical", lichess)).toEqual(["extraGames"]);
expect(blocks("knockout", "classical", overTheBoard)).toEqual(["tiebreakRungs"]);
expect(radio("two").checked).toBe(true);    // a new stage opens on two games
expect(radio("none").checked).toBe(true);   // an older online stage with no key
expect(lastPut).toEqual({ extraGames: "one" });
```

- [ ] **Step 2: Run, expect red**

`cd /Users/ashokhein/github/seazn.club-worktrees/knockout-tiebreak/apps/web && npx vitest run --maxWorkers=2 --reporter=json --outputFile=/tmp/ktb-9.json src/components/v2/__tests__/stages-panel-stage-format.test.tsx src/components/v2/stage-rules/__tests__/stage-row-model.test.ts src/components/v2/stage-rules/__tests__/stage-rule-fields.test.tsx`

- [ ] **Step 3: Implement:** three radios in a fieldset, the hint under them, read-only with the usual lock line once the stage has a result. The division's own rules form also hides the rung list when the division plays online.
- [ ] **Step 4: Run again, expect green;** screenshots at 1280, 768 and 320. **Step 5: Commit** `feat(stages): choose the extra games in the stage's match rules`

### Task 10: The player's room

**Files:**
- Create: `components/public-site/match-room/extra-game-card.tsx`, `components/public-site/match-room/__tests__/extra-game-card.test.tsx`
- Modify: `components/public-site/match-room/{room-state,room-screen,room-shell,game-over,use-room,use-own-camera}.ts(x)`
- Test: `components/public-site/match-room/__tests__/{room-state,room-screen,room-shell-flow,camera-session}.test.ts(x)`

**Interfaces:** Consumes `RoomSnapshot.gameNo`, `.extra`, the ready call (Task 6), `gameNo` on the message (Task 5), Task 1's answers.

Decisions:
- **A higher `gameNo` wins outright** in `mergeSnapshot`, even when the new snapshot has no game; a lower one is stale. A message whose `gameNo` is not the board's is ignored; one without it is applied as today.
- New screen `extraGame`, chosen before `over` when `extra.state` is `waiting` or `creating`. `cameraEnds` is false on it, so the camera comes back there, before the press.
- **Phone:** the card is `order-2`, above the board (`order-3`), which shows the drawn game's last position. From `md` it takes the side column. The button is full width and at least 44px high.
- The button is never disabled for the camera: the server answers why, and the existing camera notice shows it. While both are ready and no game exists, the page repeats its press every 15 seconds. At zero it sends `time_up` once, and again every 10 seconds until the state changes.
- Playing: a line above the board, "Extra game 1 of 2". Result: headline by `extra.decidedBy`, and the list of games.

- [ ] **Step 1: Failing tests**

```ts
expect(merge(overGame1, snap({ gameNo: 2, game: null, extra: waiting })).snap.game).toBeNull();
expect(roomScreen(s).kind).toBe("extraGame");
expect(cameraEnds(s)).toBe(false);
expect(broadcast(onGame2, { gameNo: 1, fen: game1Fen })).toBe(onGame2);        // Review Focus 4
expect(html).toContain("Press it within 4:32.");
expect(cardClasses).toContain("order-2");
expect(readyCalls).toEqual([{ game_no: 2, kind: "ready" }]);
expect(headline({ decidedBy: "ready", won: true })).toBe("Ravi wasn't ready in time. You go through.");
```

- [ ] **Step 2: Run, expect red**

`cd /Users/ashokhein/github/seazn.club-worktrees/knockout-tiebreak/apps/web && npx vitest run --maxWorkers=2 --reporter=json --outputFile=/tmp/ktb-10.json src/components/public-site/match-room/__tests__/extra-game-card.test.tsx src/components/public-site/match-room/__tests__/room-state.test.ts src/components/public-site/match-room/__tests__/room-screen.test.ts src/components/public-site/match-room/__tests__/room-shell-flow.test.tsx src/components/public-site/match-room/__tests__/camera-session.test.ts`

- [ ] **Step 3: Implement. Step 4: Run again, expect green;** screenshots at 1280, 768 and 320: waiting, pressed, playing, won, lost by time, organiser decides. On 320 the button is on screen without scrolling.
- [ ] **Step 5: Commit** `feat(chess-room): the extra game card, above the board on a phone`

### Task 11: The public page

**Files:**
- Create: `components/public-site/match-centre/watch-games.tsx`
- Modify: `server/usecases/external-play-read.ts`, `server/external-play/public-view.ts` (types), `components/public-site/match-centre/{watch-state.ts,watch-panel.tsx,watch-parts.tsx}`
- Test: `external-play-public-play.test.ts`, `external-play-public-watch.test.ts`, `components/public-site/match-centre/__tests__/{watch-state,watch-panel}.test.ts(x)`

**Interfaces:**
- Consumes: history rows (Task 5), `gameNo` on the push (Task 5).
- Produces: `PublicExternalPlay.gameNo: number` and `tiebreak: null | { state: "waiting" | "playing" | "organiser" | "decided"; winner: string | null; by: "game" | "ready" | "organiser" | null; games: { no: number; clock: string; score: string | null; method: string | null }[] }`.

- [ ] **Step 1: Failing tests**

```ts
expect(play.tiebreak).toMatchObject({ state: "decided", by: "game", games: [{ no: 1, clock: "10+5", score: "½–½" }, { no: 2, clock: "5+3" }] });
expect(JSON.stringify(play)).not.toContain(g.gameId);
expect(await watchLinks(division)).toMatchObject({ [id]: { kind: "live" } }); // waiting for game 2 is still "live", not blank
expect(nextWatch(game1Over, poll({ gameNo: 2, watch: null })).play!.watch).toBeNull();
expect(nextWatch(onGame2, push({ gameNo: 1 }))).toBe(onGame2);                // Review Focus 4
expect(html).toContain("Meena Rao won the tie-break");
```

- [ ] **Step 2: Run, expect red**

`cd /Users/ashokhein/github/seazn.club-worktrees/knockout-tiebreak/apps/web && npx vitest run --maxWorkers=2 --reporter=json --outputFile=/tmp/ktb-11.json src/server/usecases/__tests__/external-play-public-play.test.ts src/server/usecases/__tests__/external-play-public-watch.test.ts src/components/public-site/match-centre/__tests__/watch-state.test.ts src/components/public-site/match-centre/__tests__/watch-panel.test.tsx`

- [ ] **Step 3: Implement.** The score stays "½–½" with the tie-break line under it, then the games. While waiting: the drawn board and the waiting line; the page keeps polling.
- [ ] **Step 4: Run again, expect green;** screenshots at 1280, 768 and 320: waiting and decided. **Step 5: Commit** `feat(public): show the tie-break and its games`

### Task 12: Walkthrough, help pages, API text

**Files:**
- Create: `apps/web/e2e/walkthrough/online-knockout-extra-games.spec.ts`
- Modify: `apps/web/content/help/scoring/knockout-deciders.md`, `content/help/sports/chess.md`, `content/help/scheduling/match-day.md`; as needed `content/blog/**`, `src/dictionaries/*/marketing.json`, `.github/workflows/e2e.yml` (the job that starts the fixture servers), `docs/runbooks/e2e-local.md`

**Interfaces:** Consumes everything. Load `.claude/skills/docs-follow-product/SKILL.md` first.

- [ ] **Step 1: The walkthrough,** one serial story on the pattern of `chess-external-play.spec.ts`: a four-player online knockout, camera off, made through the product's own form so the default is real. The first semi-final is drawn by agreement; both players see the card (one at phone width, card above the board) and press; the 5+3 game appears with colours swapped; one player resigns; the public page says who won the tie-break; the winner is in the final.

```ts
await expect(home.getByRole("button", { name: "I'm ready" })).toBeVisible();
expect((await bridgeRow(semi)).game_no).toBe(2);
expect(lichess.games().at(-1)).toMatchObject({ limitSeconds: 300, incrementSeconds: 3 });
expect(finalEntrants).toContain(winner);
```

- [ ] **Step 2: The main session runs it** on its server: `cd /Users/ashokhein/github/seazn.club-worktrees/knockout-tiebreak/apps/web && PLAYWRIGHT_BASE=<handed over> npx playwright test e2e/walkthrough/online-knockout-extra-games.spec.ts --project=setup --project=walkthrough --workers=1`. If a workflow file changed, also run `npx vitest run --maxWorkers=2 --reporter=json --outputFile=/tmp/ktb-12.json src/lib/__tests__/e2e-ci-wiring.test.ts`.
- [ ] **Step 3: Help.** Knockout deciders: the chess row differs online and over the board. Chess: the setting, what a player does after a draw, the five minutes, the camera, "Rematch on Lichess does not count" (this is the players' section). Match Day: the "Tie-break" board and "Stop and pick who goes through". Check `knockout-match-ends-level` in the blog and `sport.chess.online.*` in marketing; change only what is no longer true.
- [ ] **Step 4: API text.** The summaries for the ready route, resolve and stage rules say what they now do; `npm run openapi:gen` leaves no diff.
- [ ] **Step 5: Run the help and copy tests that cover the changed pages:** `cd /Users/ashokhein/github/seazn.club-worktrees/knockout-tiebreak/apps/web && npx vitest run --maxWorkers=2 --testTimeout=120000 --reporter=json --outputFile=/tmp/ktb-12b.json src/lib/__tests__/help-copy-truth.test.ts`
- [ ] **Step 6: Commit** `docs(help): extra games in an online knockout` and `test(e2e): a drawn semi-final goes to an extra game`

**Before the PR** (main session): rebase on `origin/main`, claim the migration number, `openapi:gen` and `i18n:check` clean, one full CI e2e run on the branch, one Opus whole-branch review. The PR body carries a `Matrix rows:` line (it touches `usecases/stages/**`), the answers from Task 1 and "Found, not fixed". Owner sign-off is per screen: setting, waiting, pressed, playing, won, Match Day, public.

## Spec coverage

| Spec | Task |
|---|---|
| Rules 1, 2 | 3, 5, 9 |
| Rule 3 | 5, 6 |
| Rules 4, 6 | 6, 10 |
| Rule 5 | 6 (page), 7 (sweep) |
| Rules 7, 8 | 5 |
| Rule 9 | 8 |
| Rule 10 | 6 |
| Rule 11 | no code: credits are charged when a round opens, and no round opens here |
| Data; drawn game to next game | 2, 5 |
| "Must not undo this" (sweep, reconcile, reload, evidence) | 7, 5, 6, 7 |
| What people see | 8, 10, 11; text 4 |
| Unproven | 1 |
| Tests | won in game 1, drawn then won, drawn twice, None: 5. One ready, neither ready, two presses: 6. Organiser stops: 8. Sweep: 7. Walkthrough: 12 |
