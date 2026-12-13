-- =============================================================================
-- V585 — P1 public pages (#240): a match idle for 24 hours is not counted live.
--
-- `public_fixtures_v.live_stale` = the fixture is `in_play` AND its `match_states` row was last written more than
-- 24 hours ago. A missing `match_states` row is NOT stale. Display only: nothing writes to fixtures, match_states or
-- the score ledger; the next score event moves `match_states.updated_at` and the match is live again.
--
-- `public_fixtures_v` is redefined IN FULL with `live_stale` appended LAST (`create or replace view` may only APPEND
-- columns): the body is V499's verbatim plus the one trailing column.
--
-- `public_discovery_v`: the one change is `in_play_count`, which now counts off `public_fixtures_v` so the rule has one
-- definition (discovery lists public competitions only, a subset of that view's public and unlisted ones). The rest of
-- the body is V580's column for column, and the grant is restated as V580 does.
--
-- NO DATA CHANGE.
-- =============================================================================

create or replace view public_fixtures_v as
  select f.id, f.division_id, f.stage_id, f.pool_id, f.round_no, f.seq_in_round,
         f.home_entrant_id, f.away_entrant_id,
         case when d.status = 'setup' then null else f.scheduled_at end as scheduled_at,
         case when d.status = 'setup' then null else f.venue end        as venue,
         case when d.status = 'setup' then null else f.court_label end as court_label,
         f.status, f.outcome, f.created_at,
         m.summary, m.last_seq,
         case when d.officials_hide_names or d.status = 'setup'
              then '[]'::jsonb else f.officials end as officials,
         f.home_slot_label, f.away_slot_label,
         f.lane, f.is_final, f.third_place, f.conditional,
         case when d.status = 'setup' then null else f.stream_url end as stream_url,
         f.joint_winners_at,
         f.status = 'in_play' and coalesce(m.updated_at < now() - interval '24 hours', false) as live_stale
  from fixtures f
  left join match_states m on m.fixture_id = f.id
  join divisions d    on d.id = f.division_id
  join competitions c on c.id = d.competition_id
  where c.visibility in ('public','unlisted');

create or replace view public_discovery_v as
select c.id,
       c.name,
       c.slug,
       c.starts_on,
       c.ends_on,
       c.status,
       c.created_at,
       c.discovery->>'city'    as city,
       c.discovery->>'country' as country,
       -- Presentation depth is the paid layer (doc 15 §5).
       case when org_has_feature(c.org_id, 'discovery.branding', c.id)
            then c.discovery->>'tagline' end as tagline,
       case when org_has_feature(c.org_id, 'discovery.branding', c.id)
            then c.discovery->>'hero_image_path' end as hero_image_path,
       -- Staff-curated featured flag, honoured only while the org holds the
       -- Pro perk (doc 15 §3 — eligible, not guaranteed).
       (c.discovery_featured
         and org_has_feature(c.org_id, 'discovery.featured', c.id)) as featured,
       o.name as org_name,
       o.slug as org_slug,
       (select array_agg(distinct d.sport_key)
          from divisions d where d.competition_id = c.id)     as sports,
       (select count(*)::int from entrants e
          join divisions d on d.id = e.division_id
         where d.competition_id = c.id
           and not e.session_pair
           and e.status in ('registered','confirmed'))        as entrant_count,
       (select count(*)::int from public_fixtures_v f
         where f.division_id in (select id from divisions d where d.competition_id = c.id)
           and f.status = 'in_play'
           and not f.live_stale)                              as in_play_count,
       (select min(f.scheduled_at) from fixtures f
          join divisions d on d.id = f.division_id
         where d.competition_id = c.id
           and d.status <> 'setup'                            -- publish-gated (doc 12 §1)
           and f.status = 'scheduled'
           and f.scheduled_at >= now())                       as next_fixture_at
from competitions c
join organizations o on o.id = c.org_id
where c.discoverable
  and c.visibility = 'public'
  -- V419: a draft is unlisted until published (owner decision 2026-09-27).
  and c.status <> 'draft'
  and not c.discovery_blocked
  and o.status = 'active'
  -- Quality floor (doc 15 §3): email-verified owner…
  and exists (select 1 from org_members m join users u on u.id = m.user_id
               where m.org_id = o.id and m.role = 'owner' and u.email_verified)
  -- …and ≥1 decided fixture or a published schedule (division past setup).
  and (exists (select 1 from fixtures f join divisions d on d.id = f.division_id
                where d.competition_id = c.id
                  and f.status in ('decided','finalized'))
    or exists (select 1 from divisions d
                where d.competition_id = c.id
                  and d.status in ('scheduled','active','completed')));

grant select on public_discovery_v to app_user;
