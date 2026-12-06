-- V575 -- the contact page's saved requests, a per-message reply-to on the email outbox, staff-set extra-organisation places, and the
-- outbox's five new kinds (2026-12-06).
--
-- ONE MIGRATION FROM TWO. Billing-groups fixes carried two unmerged deltas, V544 (the contact page: contact_requests, email_outbox.reply_to,
-- three kinds) and V547 (staff-set extra-organisation places: three subscriptions columns, two kinds). They are folded here, V544's part
-- first, then V547's, so the branch ships one number and one restatement of the outbox's kind CHECK. Neither number was ever on
-- origin/main (the branch was held back from main), so this is the first and only migration that creates what they created.
-- Numbered V575: origin/main's top is V573 and feat/w7a-americano-app-a claims V574.
--
-- ===== Part 1: the contact page (formerly V544) =====
--
-- WHAT THIS ADDS. One public page, seazn.club/contact (owner 2026-11-22), replaces every
-- mailto:hello@ in the product. A visitor (signed in or not) picks a topic and writes a message; POST /api/contact
-- (server/usecases/contact.ts) stores it here FIRST, on its own, and only then queues the mails, so the row is the record even
-- when the mails cannot be queued.
--   contact_requests       one row per message. user_id / org_id come from the SESSION, never from the body (the request schema
--                          is .strict()); both null for a signed-out visitor, and both set null if the account or org goes.
--   email_outbox.reply_to  a per-message Reply-To. Only contact_request sets it (the sender's typed address), so support replies
--                          straight to the visitor; null keeps the global EMAIL_REPLY_TO, exactly as every row before this did.
--
-- The kinds (constants.ts OUTBOX_KIND_FACTS):
--   contact_request                  to the contact inbox (support@seazn.club, a literal address), always in English,
--                                    transactional (the support inbox is never on the suppression list's say-so)
--   contact_request_ack              to the sender's typed address, in the page's language, NOT transactional (a typed
--                                    address that bounced or complained is honoured, like the quick match mails)
--   staff_contact_request_unqueued   the staff alert when a request was saved but its two mails could not be queued
--                                    (log.error + queueStaffAlert, the visitor still gets 200)
--
-- Tables: users (V002) and organizations (V004), re-pinned 2026-11-23.
--
-- RLS: the superuser-only pattern (V410/V430/V525): enabled and FORCEd, NO policy, NO grant to app_user. The table is written and
-- read only on the privileged pool by the contact usecase (and later the staff inbox); a tenant session can never reach it.
-- scripts/rls-exempt.ts lists it with that reason.

create table contact_requests (
  id         uuid primary key default gen_random_uuid(),
  topic      text not null check (topic in ('more-orgs', 'billing', 'help', 'other')),
  name       text not null,
  email      text not null,
  org_name   text,
  message    text not null,
  user_id    uuid null references users(id) on delete set null,
  org_id     uuid null references organizations(id) on delete set null,
  created_at timestamptz not null default now()
);

create index contact_requests_email_created_idx on contact_requests (email, created_at);

alter table contact_requests enable row level security;
alter table contact_requests force  row level security;

alter table email_outbox add column reply_to text;

-- ===== Part 2: staff-set extra-organisation places (formerly V547) =====
--
-- WHAT THIS ADDS. Extra-organisation places (the rider item on a
-- group's Stripe subscription) are set by STAFF only, from /admin/orgs/[id] (server/usecases/extra-orgs.ts staffSetExtraOrgPlaces).
--   subscriptions.extra_org_places_paid   how many rider places the billing period below has already been CHARGED for. A staff
--                                         raise up to it is free (proration none); only places above it are billed, by the bill's
--                                         cadence. A lowering never moves it (no refund mid-period), so a lower-then-raise in one
--                                         period charges nothing. The renewal (invoice.payment_succeeded, billing_reason
--                                         subscription_cycle) records what its own invoice's rider lines billed for the new period.
--                                         0 for every existing row: nothing has been charged under this rule yet, and the first
--                                         staff raise above 0 is a real purchase.
--   subscriptions.extra_org_places_paid_period_start
--                                         the billing period that mark belongs to: the start of the plan item's current period
--                                         (Stripe's `current_period_start`) when a raise was charged, or of the period the renewal
--                                         invoice's rider lines billed. A mark stamped with any other period, or with none, counts
--                                         as 0: a renewal not yet recorded, a monthly <-> yearly switch
--                                         (it re-anchors the cycle) and a new checkout onto the same group all start a period the
--                                         old mark paid nothing towards. Null for every existing row.
--   subscriptions.extra_org_places_raise_intent
--                                         a staff raise whose outcome is unknown and which may still land at Stripe: {previous, from, to, prorationDate, periodStart}. The retry of the same
--                                         count in the same period sends the SAME request under the SAME idempotency key, so Stripe
--                                         answers from its store instead of billing it twice, or records it when it has landed.
--                                         Cleared by any committed staff change and by a refused raise. Null when none.
--
-- The kinds (constants.ts OUTBOX_KIND_FACTS):
--   extra_org_places_changed         to the group's PAYER (an account, resolved at send), in the payer's language, transactional
--                                    (about the payer's own money, like the billing lifecycle mails): what staff added or
--                                    removed, the price per place per period, and when it is charged. Queued in the transaction
--                                    that makes the change.
--   staff_billing_raise_unrecorded   the staff alert when Stripe applied (or may have applied) a raise that billed, for a change
--                                    that did not commit and could not be put back: an attach's plan item (billing-groups.ts)
--                                    or a staff change of extra-organisation places.

alter table subscriptions
  add column extra_org_places_paid int not null default 0 check (extra_org_places_paid >= 0),
  add column extra_org_places_paid_period_start timestamptz,
  add column extra_org_places_raise_intent jsonb
    check (extra_org_places_raise_intent is null or jsonb_typeof(extra_org_places_raise_intent) = 'object');

-- ===== The outbox's kind CHECK, restated ONCE =====
--
-- The CHECK restates every kind: V524's sixty-nine in V524's order (V524__email_outbox_billing_lifecycle.sql is the last migration on
-- origin/main that defines email_outbox_kind_valid; V525..V573 define none, re-checked 2026-12-06), less `staff_extra_org_allowance`,
-- then the five kinds above in the order they are listed: seventy-three, exactly constants.ts's OUTBOX_KINDS.
--
-- `staff_extra_org_allowance` RETIRES here. It was wave 5's staff alert for the customer's self-serve purchase of extra organisation
-- places; that purchase was removed and with it the alert's only producer, so no code can enqueue the kind any
-- more. A row of a kind the CHECK no longer names would fail the constraint's validation (and any later UPDATE of that row, such as a
-- provider webhook's delivered / bounced), so the rows go first: the unsent ones (queued, sending: nothing was ever mailed, and a
-- worker must not mail a retired alert after the deploy) and the finished ones alike (sent, delayed, delivered, bounced, complained,
-- failed, suppressed, expired, dead, replaced: the outbox keeps finished rows only 90 days, and they carry no body). Nothing refers to
-- an outbox row by foreign key.

delete from email_outbox where kind = 'staff_extra_org_allowance';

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
    'extra_org_places_changed', 'staff_billing_raise_unrecorded'));
