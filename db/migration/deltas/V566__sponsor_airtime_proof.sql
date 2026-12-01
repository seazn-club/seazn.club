-- V566 — Sponsor airtime and its proof (spec seazn.club.capture docs/superpowers/specs/2026-11-30-sponsor-airtime-proof-design.md
-- §14, §6.2.3, §6.5; web plan docs/superpowers/plans/2026-11-30-sponsor-airtime-web.md Task 3): the phone becomes a
-- second writer of proof of display. Its overlay page reports each sponsor card as an airing, and the phone posts a
-- proof per card (a still, or no still when its capture failed, plus how long the card was on air and in the video).
--
-- What this file adds:
--   * sponsor_airings.writer ('compositor' | 'phone') and hold_ms (the slot's hold the writer stamped, null on every row
--     written before this file). Existing rows read writer 'compositor' (the column's default) and hold_ms null.
--   * sponsor_airing_frames.kind ('compositor' | 'phone') and the phone proof's four facts (captured_at,
--     in_video_at_capture, on_air_ms, in_video_ms), held by one per-kind check. `path` becomes nullable for PHONE rows
--     only (P2): a phone proof whose capture failed is stored with its times and no object, and the phone write claims
--     its row first with path null, then puts the object, then sets the path (D6).
--   * The tombstone trigger function (V492) skips a null old path, which covers both of its triggers: the delete of a
--     null-path row, and the null → path move of D6, tombstone nothing.
--   * sponsor_live_window(session): the session's live window, for the caller's own org only.
--   * sponsor_airings_credited: the ONE credited figure. Every report reader reads credited_ms, verdict and
--     counts_as_shown from it; no TypeScript copies the verdict or the trim.
--
-- Aired is not credited. "Aired" means any airing row, open or closed, credited or not (C1): assignmentsFor's `aired` and
-- deleteUndoneUnaired read sponsor_airings, never this view, and keep doing so.
--
-- The credit rule (§6.5), per row:
--   * an open row ends at least(now(), start + hold_ms); an open row with NO hold_ms ends at its start and credits 0 (P5:
--     Postgres LEAST ignores NULL, so the spec's coalesce(ended_at, least(now(), started_at + hold_ms)) would otherwise
--     credit elapsed time to now, unbounded);
--   * a compositor row credits its whole span, never below 0 — its frame is its proof, as before;
--   * a phone row credits only the part of its span inside its session's live window, and with a proof no more than the
--     proof's in-video time; a proof with in_video_ms 0 credits 0 (verdict not_in_video). Verdicts: proven (a phone
--     proof with a stored still and in-video time), unproven (no proof, or a proof with no still), not_in_video, and
--     compositor for every compositor row;
--   * counts_as_shown: every compositor row, and a phone row only when it credits more than 0.
--
-- The clock (D13): now() is the reading transaction's, one instant per transaction. A reader's own `now` argument places
-- its period windows only.
--
-- The seal: the session table holds no grant and no policy (V410), and this file gives it none. The live window is read
-- across it by sponsor_live_window alone, a security definer scoped by current_org_id() (P6: never the raw setting, whose
-- '' cast to uuid throws 22P02). A read with no tenant gets null from it, so every phone row then credits 0: the view fails
-- closed. That function is the seal's ONE sanctioned reader, pinned by suffix and by content in
-- server/relay/__tests__/rls-static.test.ts (SEALED_READERS). So the sealed table's name appears in this file in that
-- function's body and nowhere else, comments aside: not in a comment string, a view or a grant.
--
-- File name: deliberately none of the relay fold's four words (server/relay/__tests__/_stream-migration.ts). The fold
-- requires no grant to app_user, and this file grants app_user the function and the view.
--
-- Tests find this file by its SUFFIX (`__sponsor_airtime_proof.sql`), never its number: a renumber before merge is a pure
-- `git mv` plus this file's line 1.

alter table sponsor_airings
  add column writer  text not null default 'compositor',
  add column hold_ms integer null,
  add constraint sponsor_airings_writer_check check (writer in ('compositor', 'phone')),
  add constraint sponsor_airings_hold_ms_check check (hold_ms > 0);

alter table sponsor_airing_frames
  add column kind                text not null default 'compositor',
  add column captured_at         timestamptz null,
  add column in_video_at_capture boolean null,
  add column on_air_ms           integer null,
  add column in_video_ms         integer null,
  alter column path drop not null,
  add constraint sponsor_airing_frames_kind_check check (kind in ('compositor', 'phone')),
  -- A compositor still always has its object and none of the phone's facts. A phone proof always has its facts, in the
  -- contract's bounds (capture-sponsor-proof.v1: on_air_ms 0..60 000, in_video_ms 0..on_air_ms), and may have no object.
  add constraint sponsor_airing_frames_kind_facts_check check (
    (kind = 'compositor' and path is not null and captured_at is null and in_video_at_capture is null
       and on_air_ms is null and in_video_ms is null)
    or (kind = 'phone' and captured_at is not null and in_video_at_capture is not null
       and on_air_ms between 0 and 60000 and in_video_ms between 0 and on_air_ms));

-- V492's one trigger function, which both tombstone triggers call (the delete, and the move `when old.path is distinct
-- from new.path`), re-created with a guard: a row with no object has nothing to tombstone. So a null-path phone row's
-- delete and the null → path move (D6) write nothing, while every pathed departure still does.
create or replace function sponsor_airing_frames_tombstone() returns trigger
  language plpgsql security definer
  set search_path = ${flyway:defaultSchema}, pg_temp as $$
begin
  if old.path is not null then
    insert into sponsor_frame_tombstones (path) values (old.path)
      on conflict (path) do update set deleted_at = excluded.deleted_at;
  end if;
  return null;
end $$;

-- The session's live window: [live_at, ended_at), or [live_at, ∞) while it runs; empty when it ended before it went live.
-- Null for a session of another org, with no tenant, never live, or no such session. Reads one row of the sealed table,
-- by primary key, and nothing else.
create function sponsor_live_window(p_session_id uuid) returns tstzrange
  language plpgsql stable security definer
  set search_path = ${flyway:defaultSchema}, pg_temp as $$
#variable_conflict use_column
declare w tstzrange;
begin
  select case when s.ended_at is not null and s.ended_at < s.live_at then 'empty'::tstzrange
              else tstzrange(s.live_at, s.ended_at, '[)') end
    into w
    from fixture_stream_sessions s
   where s.id = p_session_id and s.org_id = current_org_id() and s.live_at is not null;
  return w;
end $$;
revoke execute on function sponsor_live_window(uuid) from public;
grant execute on function sponsor_live_window(uuid) to app_user;

-- The credited figure. security_invoker: the reader's own RLS applies to the airing and its frame, exactly as when it
-- read sponsor_airings directly. Named columns only, never `*` (I6): a column added to sponsor_airings later does not
-- silently join the view. The frame is joined on its key (session, moment) and its org, as the report always did.
create view sponsor_airings_credited with (security_invoker = true) as
select a.id, a.org_id, a.sponsor_id, a.sponsor_name, a.fixture_id, a.competition_id, a.session_id, a.moment_id, a.source,
       a.break_kind, a.style, a.started_at, a.ended_at, a.writer, a.hold_ms,
       fr.kind as frame_kind, fr.path as frame_path,
       v.verdict, c.credited_ms, (a.writer = 'compositor' or c.credited_ms > 0) as counts_as_shown
  from sponsor_airings a
  left join sponsor_airing_frames fr
         on fr.session_id = a.session_id and fr.moment_id = a.moment_id and fr.org_id = a.org_id
  -- The row's end: its own, else (open) the earlier of now() and its hold; an open row with no hold ends at its start (P5).
  cross join lateral (select case when a.ended_at is not null then a.ended_at
                                  when a.hold_ms is null then a.started_at
                                  else least(now(), a.started_at + a.hold_ms * interval '1 millisecond')
                             end as end_at) e
  -- The live window, read for phone rows only: a compositor row is never trimmed. `offset 0` fences the subquery: without
  -- it the planner pulls it up and re-evaluates the call at every reference to `w.win` and to what is built from it (the
  -- span, the credit, counts_as_shown), about six definer calls a phone row (T3 review I1). With it, one call a row.
  cross join lateral (select case when a.writer = 'phone' then sponsor_live_window(a.session_id) end as win offset 0) w
  -- The span: a compositor row's whole (never below 0); a phone row's part inside its window (0 with no window).
  cross join lateral (select case when a.writer = 'compositor' then greatest(e.end_at - a.started_at, interval '0')
                                  when w.win is null then interval '0'
                                  else coalesce(upper(x.r) - lower(x.r), interval '0') end as span
                        from (select tstzrange(a.started_at, greatest(e.end_at, a.started_at), '[)') * w.win as r) x) s
  cross join lateral (select case when a.writer = 'compositor' then 'compositor'
                                  when fr.kind = 'phone' and fr.in_video_ms = 0 then 'not_in_video'
                                  when fr.kind = 'phone' and fr.path is not null and fr.in_video_ms > 0 then 'proven'
                                  else 'unproven' end as verdict) v
  -- In milliseconds. A phone proof caps the span at its in-video time; not_in_video credits 0.
  cross join lateral (select (extract(epoch from case
                                  when v.verdict = 'not_in_video' then interval '0'
                                  when a.writer = 'phone' and fr.kind = 'phone'
                                    then least(s.span, fr.in_video_ms * interval '1 millisecond')
                                  else s.span end) * 1000)::float8 as credited_ms) c;
grant select on sponsor_airings_credited to app_user;
