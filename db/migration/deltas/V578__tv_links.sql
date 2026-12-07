-- V578 — Hall TV court screens: `tv_links`, the public `seazn.club/tv/{code}` link of one court, of a competition's wall, or of
-- a quick match's one implicit court. (Spec docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md §5.3,
-- §5.5; plan docs/superpowers/plans/2026-12-06-hall-tv-court-screens.md Task 1.)
-- Flyway runs with outOfOrder=false, so the version number must rise in MERGE order: it is assigned at merge (main's max + 1
-- if needed). A renumber moves this file's name and the `V578` on line 1 (migration-header-truth.test.ts fails a header that
-- disagrees with its file name). No code or test finds this file by its name.
--
-- ── The code is a lookup key, not a credential ──
-- `code` is 8 base32 characters (A-Z, 2-7: 40 bits) and is unique across EVERY row, revoked ones included, so a revoked or
-- regenerated code is never handed out again and can never come back pointing at another court. Opening a link needs no login
-- and scores nothing; the scoring QR on the screen is a separate, match-scoped credential (spec §5.4).
--
-- ── Three shapes, one table ──
--  * kind 'court' with a competition: (competition_id, court_id) both set, quick_match_id null.
--  * kind 'wall': competition_id set, court_id and quick_match_id null.
--  * kind 'court' with a quick match: quick_match_id set, competition_id and court_id null. A quick match has no courts (spec
--    §5.5), so its link is the one implicit court of the match; it is `on delete cascade` to `quick_matches`, so the link dies
--    with the quick match whatever deletes it (the sweep deletes the competition, which cascades to the quick match).
-- `tv_links_one_owner` is the brief's "exactly one of competition / quick match"; `tv_links_shape` pins which columns each
-- kind may carry. A court deleted or a competition deleted takes its links with it (cascade), so a code the screen still holds
-- resolves to nothing rather than to a stale row.
--
-- ── One LIVE link each ──
-- The unique indexes are partial on `revoked_at is null`: "one link per court, one for the competition wall, one per quick
-- match" means one live one. A plain unique on `quick_match_id` would forbid Regenerate (it revokes the old row and inserts a
-- new one for the same match), so the revoked rows stay as history and only the live row is unique.
--
-- ── Reading by code ──
-- The screen's reader has no org session. It reads through `tv_link_by_code(text)`, a security definer scoped to nothing but an
-- exact code: it returns the row whether or not it is revoked (the app's `resolveTvCode` filters `revoked_at is null`, and
-- answers null for an unknown code and a revoked one alike). Named columns only, never `*`: a column added later does not
-- silently join what a public reader sees.
--
-- RLS: the quick_matches_tenant pattern (V506): enable + force, a tenant policy, grants to app_user. A quick match's link is
-- written in the quick match system org (QUICK_MATCH_SYSTEM_ORG_ID), the org that owns every quick match row.

create table tv_links (
  id             uuid primary key default gen_random_uuid(),
  code           text not null unique constraint tv_links_code_shape check (code ~ '^[A-Z2-7]{8}$'),
  kind           text not null check (kind in ('court', 'wall')),
  org_id         uuid not null references organizations (id) on delete cascade,
  competition_id uuid null references competitions (id) on delete cascade,
  court_id       uuid null,
  quick_match_id uuid null references quick_matches (id) on delete cascade,
  scoring_qr     boolean not null default false,
  revoked_at     timestamptz null,
  created_at     timestamptz not null default now(),
  constraint tv_links_one_owner check ((competition_id is null) <> (quick_match_id is null)),
  constraint tv_links_shape check (
       (kind = 'court' and competition_id is not null and court_id is not null and quick_match_id is null)
    or (kind = 'court' and quick_match_id is not null and competition_id is null and court_id is null)
    or (kind = 'wall'  and competition_id is not null and court_id is null and quick_match_id is null)
  ),
  foreign key (court_id, org_id) references courts (id, org_id) on delete cascade
);

-- One live link per (competition, court), per competition wall, and per quick match.
create unique index tv_links_one_live_court on tv_links (competition_id, court_id)
  where court_id is not null and revoked_at is null;
create unique index tv_links_one_live_wall on tv_links (competition_id)
  where kind = 'wall' and revoked_at is null;
create unique index tv_links_one_live_quick_match on tv_links (quick_match_id)
  where quick_match_id is not null and revoked_at is null;

-- The cascades walk these (the partial indexes above skip revoked rows), and V410's per-table org index.
create index tv_links_competition_idx  on tv_links (competition_id) where competition_id is not null;
create index tv_links_court_idx        on tv_links (court_id)       where court_id is not null;
create index tv_links_quick_match_idx  on tv_links (quick_match_id) where quick_match_id is not null;
create index tv_links_org_created_idx  on tv_links (org_id, created_at);

alter table tv_links enable row level security;
alter table tv_links force  row level security;
create policy tv_links_tenant on tv_links for all to app_user
  using (org_id = current_org_id()) with check (org_id = current_org_id());
grant select, insert, update, delete on tv_links to app_user;

create function tv_link_by_code(p_code text)
returns table (
  id uuid,
  code text,
  kind text,
  org_id uuid,
  competition_id uuid,
  court_id uuid,
  quick_match_id uuid,
  scoring_qr boolean,
  revoked_at timestamptz
)
  language sql stable security definer
  rows 1
  set search_path = ${flyway:defaultSchema}, pg_temp as $$
  select l.id, l.code, l.kind, l.org_id, l.competition_id, l.court_id, l.quick_match_id, l.scoring_qr, l.revoked_at
    from tv_links l
   where l.code = p_code
$$;
-- Who may call it: `app_user` and the owner, nobody else. `revoke ... from public` is unconditional. On Supabase the API
-- roles can hold EXECUTE on a new function through default privileges, so EVERY other explicit grantee is revoked by a loop
-- over the function's own ACL (V570's shape), and `app_user` is granted right after it. The file names no role but
-- `app_user`: realtime-role-sweep.test.ts refuses any migration that names the two token roles outside a realtime policy, a
-- revoke included. A role added tomorrow is covered too. The public reader reaches the function through the app's pooled
-- role (the owner), never through a token role. These three statements (revoke, the one `do` block, grant) are the ACL
-- section that links.test.ts re-runs, in a rolled-back transaction with a stranger holding EXECUTE, to prove the loop
-- revokes it: keep them adjacent and keep this the only `do` block in the file.
revoke execute on function tv_link_by_code(text) from public;
do $$
declare
  other_grantee text;
begin
  for other_grantee in
    select pg_catalog.pg_get_userbyid(a.grantee)
      from pg_catalog.pg_proc p
     cross join lateral pg_catalog.aclexplode(p.proacl) a
     where p.oid = '${flyway:defaultSchema}.tv_link_by_code(text)'::pg_catalog.regprocedure
       and a.grantee <> 0
       and a.grantee <> p.proowner
  loop
    execute pg_catalog.format('revoke all on function ${flyway:defaultSchema}.tv_link_by_code(text) from %I', other_grantee);
  end loop;
end $$;
grant execute on function tv_link_by_code(text) to app_user;
