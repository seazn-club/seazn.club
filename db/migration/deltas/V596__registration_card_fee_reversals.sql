-- =============================================================================
-- The organiser pays Stripe's card fee on an entry paid by card, exactly as Stripe charged it (owner, 2026-12-22).
--
-- The registration checkout is a Connect destination charge (apps/web/src/server/usecases/registrations/checkout.ts): Stripe debits
-- its processing fee from the PLATFORM balance, and the whole charge is transferred to the organiser's connected account, less our
-- application fee. After each paid checkout the webhook reads the exact fee off the charge's balance transaction and takes it back
-- from the organiser with a partial reversal of the charge's transfer (registrations/card-fee.ts). This table is that step's
-- ledger: one row per charge, written once the charge has been read, so a replayed webhook finds the row and does nothing.
--
--   status   succeeded  the reversal exists at Stripe (reversal_id)
--            failed     Stripe refused or could not be reached; the webhook event stays unprocessed and the stuck-event sweep
--                       (billing-events/ledger.ts sweepStuckEvents) replays it, up to its cap, then alerts staff
--            refused    a named refusal that no retry can change (the fee is not in the transfer's currency): logged at error
--            skipped    nothing to take (a zero fee, or the transfer was already reversed by a refund that came first)
--   fee      Stripe's fee as its balance transaction states it (every fee line but an application fee), in `currency`
--   amount   what was (or is to be) reversed: the fee, or less when a refund already reversed the rest of the transfer
--
-- Greenfield: a new table, nothing to backfill. Reached only by the webhook on the privileged client, so RLS is forced with no
-- policy and no app_user grant (scripts/rls-exempt.ts SUPERUSER_ONLY, like reversed_payments). The number is re-checked at merge
-- time; whichever branch merges second renumbers.
-- =============================================================================

create table registration_card_fee_reversals (
  charge_id         text primary key,
  payment_intent_id text not null unique,
  transfer_id       text,
  reversal_id       text unique,
  fee               integer not null,
  amount            integer not null,
  currency          text not null,
  status            text not null,
  error             text,
  attempts          integer not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint registration_card_fee_reversals_status_check
    check (status in ('pending', 'succeeded', 'failed', 'refused', 'skipped')),
  constraint registration_card_fee_reversals_amounts_check
    check (fee >= 0 and amount >= 0 and amount <= fee),
  -- A succeeded row names its reversal, and only a succeeded row does.
  constraint registration_card_fee_reversals_reversal_check
    check ((status = 'succeeded') = (reversal_id is not null))
);

comment on table registration_card_fee_reversals is
  'One row per registration charge: the partial transfer reversal that takes Stripe''s exact card fee from the organiser after payment (registrations/card-fee.ts).';

alter table registration_card_fee_reversals enable row level security;
alter table registration_card_fee_reversals force  row level security;
