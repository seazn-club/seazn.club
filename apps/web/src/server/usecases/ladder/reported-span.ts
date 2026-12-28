import "server-only";
// Which matches have their score from a player's report (V608, W7b PR 2): what `lib/ladder/reported-score.ts` is asked about. Imported by its path: the
// public and the overlay loaders, a match's state and the player statistics read it, and the barrel reaches the use-cases that import them.
import type postgres from "postgres";

/**
 * The span of the reported events on the ledger of the match `on` (the fixtures row in the enclosing query, or a view's), as a `ReportedMatch`; null
 * for every other match. The challenge keeps its report for good, so what is asked is the ledger: the confirmed events follow `reported_seq` as they
 * were reported. One the organiser took back since, or entered after them, changes nothing (owner, 2026-12-28). A score the organiser entered instead
 * is told from a confirmed one by its events: a pad and the console send a key with each, a confirmation sends none.
 */
export const reportedSpanSql = (q: postgres.Sql | postgres.TransactionSql, on: string) => q`
  (select json_build_object('from', c.reported_seq + 1, 'to', r.last, 'stands', exists (
            select 1 from score_events e
             where e.fixture_id = c.fixture_id and e.seq > c.reported_seq and e.seq <= r.last and not starts_with(e.type, 'core.')
               and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)))
     from ladder_challenges c
     cross join lateral (select c.reported_seq + jsonb_array_length(c.reported_result -> 'events') as last) r
    where c.fixture_id = ${q(on)}.id and c.reported_at is not null
      and not exists (
        select 1 from jsonb_array_elements(c.reported_result -> 'events') with ordinality as said(event, n)
          left join score_events e on e.fixture_id = c.fixture_id and e.seq = c.reported_seq + said.n
         where e.id is null or e.type <> said.event ->> 'type' or e.payload <> said.event -> 'payload'
            or e.idempotency_key is not null or e.device_link_id is not null))`;
