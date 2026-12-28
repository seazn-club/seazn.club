-- V609, W7b PR 2 Task 4 (RB7-D8 to D11, D16, D17; plan 2026-12-27-w7b-ladder-pr2-selfserve.md): the four mails a ladder challenge owes, born on the
-- email outbox. Each is queued in the transaction of what it tells (usecases/ladder/notices.ts), to an account, in its reader's language:
--
--   ladder_challenged        to whoever acts for the player challenged: who challenged them, and the last day to accept.
--   ladder_result_reported   to whoever acts for the side that did not report it: the score, and when it counts if they do not answer.
--   ladder_result_disputed   to the club's owners and admins: a result the two sides do not agree on, theirs to decide.
--   ladder_deadline_near     the one reminder before a reply is due (to the player challenged) or before a match must be played (to both sides),
--                            from the hourly pass (usecases/ladder-selfserve/deadline-sweep.ts).
--
-- `ladder_challenges.told_at`: when the player challenged was first told of the challenge, by either of the two mails above that say what a late reply
-- costs (`ladder_challenged`, or `ladder_deadline_near` before the reply is due). Null: nobody has been told, because no account was linked to them.
-- A walkover needs it a day before the reply was due. Null on every row there is, and that is right: no mail was sent for those challenges.
--
-- The CHECK restates every kind: V575's seventy-three in V575's order (the last definer of email_outbox_kind_valid; V576..V608 define none,
-- re-checked 2026-12-27), `staff_pass_credit_reversal_incomplete` still among them, then these four: seventy-seven. A wider list refuses no
-- stored row, so there is no data to change.

set local lock_timeout = '5s';

alter table email_outbox drop constraint email_outbox_kind_valid,
  add constraint email_outbox_kind_valid check (kind in ('magic_link', 'chess_invite', 'registration_confirmation',
    'payment_reminder', 'registration_promoted', 'refund_issued', 'solo_signup_assigned',
    'registration_dispute_alert', 'registration_dispute_lost', 'sponsor_invoice', 'sponsor_receipt', 'sponsor_refund',
    'sponsor_dispute_alert', 'sponsor_dispute_won', 'sponsor_dispute_lost', 'pass_revoked', 'trial_ending',
    'email_verification', 'funnel_claim', 'email_change_confirmation', 'email_change_notice', 'account_deletion',
    'org_invite', 'claim_invite', 'official_invite',
    'official_assigned', 'official_assignment_changed', 'suspension_confirmed', 'suspension_served', 'match_report_submitted',
    'group_transfer_offer', 'group_transfer_complete', 'group_org_removed', 'group_org_left',
    'funnel_reminder', 'staff_registration_refund_failed', 'staff_credit_pack_grant_failed', 'staff_size_pack_grant_failed',
    'staff_stream_credit_grant_failed', 'staff_pass_credit_reversal_incomplete', 'staff_pass_rung_mismatch',
    'staff_pass_unknown_competition', 'staff_stream_credit_clawback', 'staff_extra_org_reprice_failed', 'staff_dispute_alert',
    'staff_connect_bank_changed', 'staff_stuck_events', 'staff_stream_pack_price_drift', 'staff_ai_run_cost',
    'staff_earn_grant_volume',
    'sponsor_deal_paid',
    'registration_paid', 'registration_approved', 'registration_expired', 'registration_withdrawn', 'registration_joined', 'registration_rejected', 'registration_promotion_lapsed',
    'quick_match_link', 'quick_match_reminder',
    'registration_promotion_skipped',
    'trial_expired', 'plan_activated', 'renewal_failed', 'renewal_upcoming', 'renewal_paid', 'subscription_changed',
    'renewal_action_required',
    'contact_request', 'contact_request_ack', 'staff_contact_request_unqueued',
    'extra_org_places_changed', 'staff_billing_raise_unrecorded',
    'ladder_challenged', 'ladder_result_reported', 'ladder_result_disputed', 'ladder_deadline_near'));

alter table ladder_challenges add column told_at timestamptz null;
