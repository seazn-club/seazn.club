-- V593 — entrants.status_before_departure: the status an entrant left the field from, so a Reinstate puts it back (P2 #259).
--
-- A paid or approved entry's entrant is 'confirmed' (registrations/materialise.ts). Withdrawing it wrote 'withdrawn' over that
-- and kept nothing, and the organiser's Reinstate sends 'registered', so a paid team came back looking unpaid.
--
-- Recorded by a trigger rather than by each door, because several doors take an entrant out of the field: the organiser's PATCH
-- and withdrawal cascade (`writeEntrantPatch`), a registrant's own withdrawal (a raw update in registrations/withdraw.ts) and a
-- disqualification. A move between two departed statuses (withdrawn, then disqualified) keeps what was recorded. Read back by
-- `writeEntrantPatch` on a Reinstate.
--
-- Existing rows: an entrant already out of the field whose registration is still 'confirmed' left from 'confirmed' (the status
-- that registration gave it), so it is recorded. Every other departed entrant keeps null, which a Reinstate reads as before: it
-- writes the status it is sent.

set local lock_timeout = '5s';

alter table entrants add column status_before_departure text
  check (status_before_departure in ('registered', 'confirmed'));

create function entrants_record_departure() returns trigger language plpgsql as $$
begin
  if new.status in ('withdrawn', 'disqualified') and old.status in ('registered', 'confirmed') then
    new.status_before_departure := old.status;
  end if;
  return new;
end $$;
create trigger entrants_record_departure
  before update of status on entrants
  for each row execute function entrants_record_departure();

update entrants e set status_before_departure = 'confirmed'
 where e.status in ('withdrawn', 'disqualified')
   and exists (select 1 from registrations r where r.entrant_id = e.id and r.status = 'confirmed');
