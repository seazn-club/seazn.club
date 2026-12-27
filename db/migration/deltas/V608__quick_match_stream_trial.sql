-- V608 — Quick match streaming: at most three free trial streams run at once on the whole site.
-- (Spec docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md §6-7, owner-approved 2026-12-27.)
--
-- Every quick match lives in the one system organisation (V506), so its "courts streaming at once" limit IS the whole site's limit
-- for guest streams. Its plan (community) grants 1; this override makes it 3. Staff can change the number without a release.
-- `expires_at` (V266) stays null: the override never expires. The insert is idempotent, and keeps a number staff already set.
insert into org_entitlement_overrides (org_id, feature_key, bool_value, int_value, reason)
values ('00000000-0000-4000-8000-00000000a001', 'streaming.courts_at_once.max', null, 3,
        'quick match free trial: guest streams live at once on the whole site')
on conflict (org_id, feature_key) do nothing;
