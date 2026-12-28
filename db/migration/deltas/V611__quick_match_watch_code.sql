-- V611 — Quick match streaming: the code of the watch-only video link, `/watch/<code>`.
-- (Spec docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md §12; owner 2026-12-28.)
-- Flyway runs with outOfOrder=false, so the version number must rise in MERGE order.
--
-- One code per quick match, for all its streams. Whoever holds it may watch and nothing else: scoring is the home token's
-- (`token_hash`, `token_enc`, V506), and no code of one kind is ever accepted for the other. It is kept as it is, like a TV screen's
-- code (`tv_links.code`, V578), so the camera card can show the same link again. It goes with the row, whatever deletes it.
--
-- The database makes it, with every row: 122 random bits (a version 4 uuid) as 22 url-safe characters. So the rows already here get
-- theirs now, one written by a server that does not know the column yet has one too, and no page ever has to write to show the link.

-- A random default writes every row again, under an ACCESS EXCLUSIVE lock. The table is small, so that is quick; the wait for the lock is
-- not bounded by itself, and every scoring page and hall screen reads this table: they must not queue behind a long transaction (V594).
set local lock_timeout = '5s';

alter table quick_matches
  add column watch_code text not null
    default translate(rtrim(encode(uuid_send(gen_random_uuid()), 'base64'), '='), '+/', '-_')
    constraint quick_matches_watch_code_shape check (watch_code ~ '^[A-Za-z0-9_-]{22}$')
    constraint quick_matches_watch_code_key unique;
