-- V586 — P1 public pages (#141, #238): a sponsor's "Show until" date.
--
-- A sponsor shows through the whole of this date in the organisation's timezone (`coalesce(organizations.timezone,'UTC')`)
-- and is hidden from every public reader and the stream after it. Empty (NULL) means no end.
--
-- NO DATA CHANGE: no backfill, existing sponsors stay empty, so nothing disappears on release.
alter table sponsors add column if not exists show_until date null;
