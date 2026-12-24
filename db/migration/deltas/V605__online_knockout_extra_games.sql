-- =============================================================================
-- Extra games after a draw in an online chess knockout (design docs/superpowers/specs/2026-12-22-online-knockout-tiebreak-games-design.md).
--
-- A drawn knockout game is followed by up to two more games on Lichess, in the same room, with the colours swapped. The match keeps
-- its ONE row in fixture_external_play: the row holds the current game, and a game that is over moves to fixture_external_games in
-- the same transaction that resets the row for the next one.
--
-- EXPAND-ONLY. Every column has a default or is nullable, so a game in play reads game_no 1 and behaves exactly as it did, and the
-- app before this deploy, which names none of them, keeps working against the new table. Forward only: flyway.toml sets no
-- outOfOrder, so the number is claimed at merge (the next free one on origin/main).
-- =============================================================================

-- No lock below may queue behind a long transaction (as in V594).
set local lock_timeout = '5s';

-- The finished games of a match that went to extra games, one row each, copied from the bridge row as it is reset.
--   game_id      Lichess's id, unique: the archive runs once per game, and a lost create can never adopt a game already played.
--   ended_by     Lichess's status word, or 'organiser'.
--   winner_side  null is a draw.
create table fixture_external_games (
  fixture_id uuid not null references fixtures(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  game_no int not null check (game_no >= 1),
  game_id text not null unique,
  clock_limit_s int not null,
  clock_increment_s int not null,
  white_side text not null check (white_side in ('home', 'away')),
  white_lichess_id text not null,
  black_lichess_id text not null,
  moves_uci jsonb not null default '[]'::jsonb,
  move_count int not null default 0,
  white_ms int,
  black_ms int,
  ended_by text not null,
  winner_side text check (winner_side in ('home', 'away')),
  started_at timestamptz,
  ended_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (fixture_id, game_no)
);

-- The key serves the fixture; this one serves the policy below and an organisation's delete (as fixture_external_play_org_idx does).
create index fixture_external_games_org_idx on fixture_external_games (org_id);

-- Row security exactly as V451 gives fixture_external_play.
alter table fixture_external_games enable row level security;
alter table fixture_external_games force row level security;
create policy fixture_external_games_tenant on fixture_external_games
  for all to app_user
  using (org_id = current_org_id())
  with check (org_id = current_org_id());
grant select, insert, update, delete on fixture_external_games to app_user;

-- LAST, on purpose: every open match room reads this table, so its ACCESS EXCLUSIVE lock is taken only when nothing but the commit is
-- left to do.
--
-- game_no                       the game of the match this row holds: 1 is the main game, 2 is the first extra game.
-- ready_by                      by when both players must press "I'm ready" for this extra game: the database clock at the draw plus five
--                               minutes. Game 1 has none (its window hangs off the round's open), every later game has one.
-- home_pressed_at,              when each side's press ARRIVED, before its camera and its Lichess account are checked. The check takes seconds, and
-- away_pressed_at               a player who pressed in time is never put out because it ended after the time limit (room-ready.ts).
-- home_ready_at, away_ready_at  the arrival of the press whose check passed: the side is ready. By side, not by colour: the colours swap
--                               between games.
alter table fixture_external_play
  add column game_no int not null default 1 check (game_no >= 1),
  add column ready_by timestamptz,
  add column home_pressed_at timestamptz,
  add column away_pressed_at timestamptz,
  add column home_ready_at timestamptz,
  add column away_ready_at timestamptz,
  add constraint fixture_external_play_extra_game check (
    (game_no = 1) = (ready_by is null)
    and (game_no > 1 or (home_pressed_at is null and away_pressed_at is null and home_ready_at is null and away_ready_at is null)));
