-- =============================================================================
-- Ask for the organisation's name after first login (design docs/superpowers/specs/2026-12-21-org-name-banner-design.md, approach A).
--
-- An organisation the app creates on its own carries a name the app made up: "My organization" (`ensureActiveOrg`, apps/web/src/lib/
-- auth.ts) or "{name} organisers" (the funnel claim, apps/web/src/lib/funnel.ts). Players see that name on the public pages and nothing
-- asked about it. This column is the stored mark the organisation home reads: true while the name is still the app's, and the banner
-- asks an owner or admin to save a real one or keep this one.
--
--   set   only where the app invents the name (createOrgForUser's `nameInvented`); a name the person typed is never marked.
--   clear by the organisation PATCH (apps/web/src/app/api/orgs/[id]/route.ts): any write of the name (a rename, or the same name saved
--         again) and the banner's Keep (`keep_name`).
--
-- EXPAND-ONLY. Existing organisations stay false: they were named before this mark existed and are never asked (no backfill). The
-- app before this deploy never names the column, so it keeps working against it (prod.yml's migrate -> build -> deploy window). The
-- number is re-checked at merge time; whichever branch merges second renumbers.
-- =============================================================================

-- A constant default is a catalogue-only change (no table rewrite), but the ACCESS EXCLUSIVE it takes on a table every request reads
-- must not queue behind a long transaction (V413's reasoning).
set local lock_timeout = '5s';

alter table organizations
  add column name_unconfirmed boolean not null default false;

comment on column organizations.name_unconfirmed is
  'True while the name is one the app invented (ensureActiveOrg, the funnel claim) and nobody has saved or kept it: the organisation home asks owners and admins for a name. Cleared by PATCH /api/orgs/{id} (any name write, or keep_name).';
