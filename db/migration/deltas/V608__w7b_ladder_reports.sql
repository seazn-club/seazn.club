-- V608, W7b PR 2 Task 2 (RB7-D9, D10, D11; plan 2026-12-27-w7b-ladder-pr2-selfserve.md): a player's reported result, on its challenge.
--
-- A report is a PROPOSAL. It scores nothing: the match stays unplayed and the ladder does not move until the other side confirms it, or the
-- organiser does, or nobody has answered for 48 hours. Confirming writes `reported_result.events` to the match's ledger as any score is.
--
--   reported_result          {"score": what the player typed, "events": [{"type", "payload"}, ...] the server built from it,
--                             "headline": the score as the sport prints it, "winner": entrant or null for a level match}.
--   reported_by_entrant_id   the side that sent it: one of the challenge's two (`ladder_challenges_reported_by_a_side`), which carry the foreign
--                            keys. The other side answers it.
--   reported_by_user_id      the account that sent it.
--   reported_at              when; the 48 hours run from it.
--   reported_seq             the last event of the match's ledger at that moment, 0 for none. Anything written to the match since - the
--                            organiser's own score, one that was then undone, the confirmation itself - makes it differ, and a report whose
--                            number no longer stands is dead for good. So an old report never comes back to life under an undo.
--   reported_rules_version   the match's `fixtures.rules_version` at that moment. The events were built and checked under those rules; a change of
--                            the match's format (its own, its stage's or its division's) moves the version, and the report is dead like one the
--                            ledger overtook: the players report again under the rules that stand.
--   report_asked             somebody on the other side was asked about it when it was sent: a mail to an account that could answer it. False: it
--                            never counts by itself, whoever is linked to that side later, for it would rest on one side's word.
--   report_changes           how often a reported score was changed on this challenge, over all its reports; a first report is no change. The most is
--                            REPORT_CHANGES_MAX (lib/ladder/self-serve.ts; owner, 2026-12-28). It never goes down: not when a report is overtaken
--                            and the match is reported again, nor by whoever reports it.
--   disputed_*               the other side says it is wrong: the organiser decides. `dispute_note` is what they wrote, if anything.
--
-- Columns only, null on every row there is and the count 0, which is right for them: no backfill. The row's policies and grants (V607) cover them.
-- No index: a ladder's few open challenges are found by the indexes V607 made.

set local lock_timeout = '5s';

alter table ladder_challenges
  add column reported_result        jsonb       null check (jsonb_typeof(reported_result) = 'object'),
  add column reported_by_entrant_id uuid        null,
  add column reported_by_user_id    uuid        null references users(id) on delete set null,
  add column reported_at            timestamptz null,
  add column reported_seq           int         null check (reported_seq >= 0),
  add column reported_rules_version int         null check (reported_rules_version >= 0),
  add column report_asked           boolean     null,
  add column report_changes         int         not null default 0 check (report_changes >= 0),
  add column disputed_by_user_id    uuid        null references users(id) on delete set null,
  add column disputed_at            timestamptz null,
  add column dispute_note           text        null check (char_length(dispute_note) between 1 and 500),
  -- The account may go (its owner deletes it) and the report still stands; the other six come and go together.
  add constraint ladder_challenges_report_whole
    check (num_nulls(reported_result, reported_by_entrant_id, reported_at, reported_seq, reported_rules_version, report_asked) in (0, 6)),
  add constraint ladder_challenges_reported_by_a_side
    check (reported_by_entrant_id is null or reported_by_entrant_id in (challenger_entrant_id, defender_entrant_id)),
  add constraint ladder_challenges_reported_after_accept check (reported_at is null or accepted_at is not null),
  add constraint ladder_challenges_disputed_a_report check (disputed_at is null or reported_at is not null),
  add constraint ladder_challenges_note_on_a_dispute check (dispute_note is null or disputed_at is not null);
