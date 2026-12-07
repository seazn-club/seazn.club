-- V579 — Hall TV scoring QR: the match-scoped scoring link a court screen shows (spec
-- docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md §5.4, §6c ruling 2; plan
-- docs/superpowers/plans/2026-12-06-hall-tv-court-screens.md Task 3). Renumbers with the file at merge, like V578: the version
-- on line 1 must match the file name (migration-header-truth.test.ts).
--
-- ── device_links.tv_link_id: the "source: tv" marker ──
-- A scoring link minted for a TV screen's scoring QR names the screen link that minted it. Non-null = a TV link; null = every
-- other scoring link (a console hand-over, a printed sheet, a capture phone, a Match Day code, a quick match guest's). The
-- free-text `label` is NOT the marker: an organiser types it (`ensureDeviceLink(auth, fixtureId, body.label)`), so a label of
-- "tv" proves nothing, and it could not say WHICH screen a link belongs to, which Revoke and Regenerate of that one screen need.
-- `on delete cascade`: a screen link is deleted only with its court, competition or quick match, and its scoring links go with
-- it (a `set null` would turn a screen's link into an ordinary one that no switch governs).
-- A TV link carries no expiry (`expires_at` null): it dies when its match is no longer one the screen offers, which the token
-- resolver reads live from the fixture and the screen link every time (`device-links.ts` `tvScoringLinkState`), so no hook that
-- could be missed has to stamp it. Turning the switch off, Revoke and Regenerate also stamp `revoked_at` in their own
-- transaction (`server/tv/links.ts`).
alter table device_links add column tv_link_id uuid null references tv_links (id) on delete cascade;
create index device_links_tv_link_idx on device_links (tv_link_id) where tv_link_id is not null;

-- ── tv_links.scoring_qr_by: who vouches for the screen's scoring links ──
-- A scoring link's `issued_by` is the person who vouches for whoever scores with it (doc 13 §7: recorded_by = issued_by, the
-- issuer vouches for the device), and it is the name the event log and the exports print. A screen has no session when it asks
-- for its link, so the vouching is done when the switch is turned on: the organiser whose session turned it on (a quick match's
-- guest acts as the quick match system user). It is the LAST person to turn it on, or to regenerate the screen while it is on:
-- switching off leaves it (the switch alone says off). Null for a screen never switched on, and null after that user is deleted, which turns the screen's scoring OFF in
-- effect: nothing is minted until somebody turns the switch on again (and the user's own links were deleted with them,
-- `device_links.issued_by` cascades).
alter table tv_links add column scoring_qr_by uuid null references users (id) on delete set null;
create index tv_links_scoring_qr_by_idx on tv_links (scoring_qr_by) where scoring_qr_by is not null;
