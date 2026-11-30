-- V564 — one replay per match: the join's own state on the lead part's row (Stage A, Task 8, fix round 1)
--
-- A match recorded in several parts is joined into one replay; its earliest part (the LEAD) runs the join
-- (usecases/seazn-replays.ts, video/domain/replay-join.ts). The join needs state the row's existing columns cannot carry
-- without overloading them (review C2: overwriting cf_duration_seconds/cf_height broke every retry's check):
--   * join_key        — the job the lead runs now (or ran last): the session, the join attempt and the parts. Moves only when a
--                       join FAILED (review I1), never on a transient throw.
--   * join_uids       — the recordings that job joins, in start order. A part is joined (and its recording ever deleted as part
--                       of the lead's copy) only when its uid is in this set (review C1); a part outside it moves on its own.
--   * join_video_id   — the replay-host video the job uploads into, made by the move (so it is removed by its id when the job is
--                       replaced or given up — only videos the move made).
--   * join_started_at — when that job started: past the join deadline it counts as a failed attempt (review I2).
--   * join_attempts   — join attempts that failed (a failed answer, the deadline, a joined copy lost or failing its check). At
--                       SEAZN_JOIN_MAX_ATTEMPTS the match's parts move on their own, one replay per part (review I5).
-- All nullable or defaulted: every existing row (a part never joined) reads as before. Only the lead's row ever sets them.
alter table fixture_video_replays
  add column join_key        text        null,
  add column join_uids       text[]      null,
  add column join_video_id   text        null,
  add column join_started_at timestamptz null,
  add column join_attempts   int         not null default 0 check (join_attempts >= 0);
