-- =============================================================================
-- V604 - the public profile a player can turn on and share
-- (design docs/superpowers/specs/2026-12-22-player-home-and-public-profile-design.md, Part 2 and "Simplified").
--
-- One row per account that has turned its link on at least once. The page is /p/<slug>.
--
--   slug   the address. Made from the name at the first turn-on and never written again (rule 3): a rename, and turning the
--          link off and on, keep it. The unique constraint settles two people of one name.
--   name   what the page calls the player. They choose it; it is not a copy of users.display_name, which is often made
--          from the account's email address.
--   is_on  the link opens only while true. Off by default; off keeps the row, so on again restores the same address.
--
-- What the page shows is not stored: it is worked out on every read from "Show my name publicly" at each club and from
-- each competition's own visibility (server/usecases/player-profile.ts).
--
-- NOT player_profiles, which is taken: a club's per-sport attributes of a person (V205).
--
-- Deleting an account only marks the users row, so the account deletion removes this row itself
-- (app/api/users/me/route.ts); the cascade covers the later purge.
--
-- RLS: V451's pattern for account-level tables. Enabled and FORCEd, NO policy, NO grant to app_user: a club's session can
-- never reach it, and every read and write is on the privileged `sql`. There is no org_id, so scripts/check-rls.ts does
-- not select it.
--
-- EXPAND-ONLY: a new table nothing before this deploy names. V595 and V596 are claimed by other open branches; the number
-- is re-checked at merge time, and whichever branch merges later renumbers.
-- =============================================================================

-- The foreign key takes a lock on users, which every request reads: do not queue behind a long transaction (V594).
set local lock_timeout = '5s';

create table player_share_profiles (
  user_id    uuid primary key references users(id) on delete cascade,
  slug       text not null,
  name       text not null,
  is_on      boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint player_share_profiles_slug_key unique (slug),
  constraint player_share_profiles_slug_check
    check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 80),
  constraint player_share_profiles_name_check
    check (btrim(name) <> '' and char_length(name) <= 80)
);

alter table player_share_profiles enable row level security;
alter table player_share_profiles force  row level security;

comment on table player_share_profiles is
  'The public profile an account can share at /p/<slug>. One row per account that ever turned its link on; is_on = false closes the page and keeps the address.';
