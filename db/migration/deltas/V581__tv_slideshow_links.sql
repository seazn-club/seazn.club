-- V581 — Hall TV slideshow: a third kind of screen link, `slideshow`, and the divisions it shows. (Spec
-- docs/superpowers/specs/2026-12-08-hall-tv-slideshow-design.md; plan docs/superpowers/plans/2026-12-08-hall-tv-slideshow.md
-- Task 1.) Renumbers with the file at merge, like V578: the version on line 1 must match the file name
-- (migration-header-truth.test.ts).
--
-- ── A fourth shape ──
-- A slideshow is shaped like a wall: competition_id set, no court, no quick match. One LIVE slideshow a competition (revoked
-- rows stay as history, as for the other kinds). It never carries a scoring QR, and the table says so: unlike a wall's, the
-- refusal is not left to the service alone.
--
-- ── division_ids: the ticks ──
-- Which divisions the slideshow shows. NULL is all of them, including one added later; a list is exactly that list. An empty
-- list is no choice and is refused. Only a slideshow carries it. The ids are not foreign keys (an array cannot be one): the
-- service writes only ids of the link's own competition, and a division archived or deleted later is simply not drawn.
--
-- `tv_link_by_code` is deliberately NOT touched: it returns named columns (V578), so the public by-code reader never sees
-- `division_ids`, and the app's column list for that read must not name it. What reads the ticks reads the table in the link's
-- own organisation (`slideshowDivisionIds`, server/tv/links.ts).

alter table tv_links drop constraint tv_links_kind_check;
alter table tv_links add constraint tv_links_kind_check check (kind in ('court', 'wall', 'slideshow'));

alter table tv_links drop constraint tv_links_shape;
alter table tv_links add constraint tv_links_shape check (
     (kind = 'court' and competition_id is not null and court_id is not null and quick_match_id is null)
  or (kind = 'court' and quick_match_id is not null and competition_id is null and court_id is null)
  or (kind in ('wall', 'slideshow') and competition_id is not null and court_id is null and quick_match_id is null)
);

alter table tv_links add column division_ids uuid[] null;
alter table tv_links add constraint tv_links_division_ids
  check (division_ids is null or (kind = 'slideshow' and cardinality(division_ids) > 0));
alter table tv_links add constraint tv_links_slideshow_no_scoring check (kind <> 'slideshow' or scoring_qr = false);

create unique index tv_links_one_live_slideshow on tv_links (competition_id)
  where kind = 'slideshow' and revoked_at is null;
