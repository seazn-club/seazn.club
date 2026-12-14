-- V589 — P1 group 3 (walkthrough #1, #2; design 2026-12-13-p1-g3-fixtures-tab-design.md, owner answer 1, 13 Dec 2026): an
-- "Add stage" knockout waits for the organiser's Confirm, as a template's does. New ones are saved `progression.timing` =
-- 'setup' by the app; this moves the UNSTARTED ones saved before it. Its test reads this file by glob
-- (apps/web/src/server/usecases/__tests__/setup-timing-delta-db.test.ts).
--
-- DATA CHANGE (LOUD). `timing` goes from 'on_complete' to 'setup' on a stage that meets ALL of:
--   - kind knockout, stepladder, double_elim or page_playoff;
--   - never seeded (`config.qualified` absent);
--   - holds no fixture;
--   - exactly one source, "previous";
--   - that previous stage (the greatest lower `seq` in the division) is a group, league or Swiss that is not complete;
--   - its division does not advance by itself (`divisions.auto_progress`, set over the API only): there, the last result of
--     the table stage must go on drawing the knockout with nobody there to confirm it.
-- Such a stage was waiting to be seeded and drawn by its source's completion. It now gets a draft at that completion (the
-- completion writes its waiting matches), and the organiser confirms who goes in. Everything else is left alone: a drawn or
-- seeded stage, one after a bracket, one naming its source, and every stage already 'setup'. No schema change.
--
-- The count moved and the count still 'on_complete' are printed by the notice below. Idempotent: a second run moves nothing.
-- Runs as the migrating role, which bypasses RLS (as V493 does).
do $$
declare
  converted int;
  left_on int;
begin
  update stages s
     set progression = jsonb_set(s.progression, '{timing}', '"setup"')
   where s.progression ->> 'timing' = 'on_complete'
     and s.kind in ('knockout', 'stepladder', 'double_elim', 'page_playoff')
     and not (s.config ? 'qualified')
     and not exists (select 1 from fixtures f where f.stage_id = s.id)
     and not exists (select 1 from divisions d where d.id = s.division_id and d.auto_progress)
     -- `case`, not two `and`s: only it fixes the order, and `jsonb_array_length` raises on a value that is not a list.
     and case when jsonb_typeof(s.progression -> 'sources') = 'array'
              then jsonb_array_length(s.progression -> 'sources') = 1
              else false end
     and s.progression -> 'sources' -> 0 ->> 'stage' = 'previous'
     and (select p.kind in ('group', 'league', 'swiss') and p.status <> 'complete'
            from stages p
           where p.division_id = s.division_id and p.seq < s.seq
           order by p.seq desc
           limit 1);
  get diagnostics converted = row_count;
  select count(*) into left_on from stages where progression ->> 'timing' = 'on_complete';
  raise notice 'setup timing: converted % stages, left % on_complete', converted, left_on;
end $$;
