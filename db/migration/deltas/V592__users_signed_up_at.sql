-- V592 — users.signed_up_at: an account's first real sign-in, the moment `user_signed_up` is sent.
--
-- `createSession` (apps/web/src/lib/auth.ts), the one place a session is signed, claims it with
-- `update ... where signed_up_at is null`, so the event is sent once per account. A staff impersonation never claims it.
--
-- Backfill: an account that already exists must not send the event at its next sign-in, so every existing row is stamped
-- with its own creation time. The exception is a row that never verified its address (`email_verified = false`), such as
-- an invited account nobody has signed in to: it stays null, so its real first sign-in counts.

set local lock_timeout = '5s';

alter table users add column signed_up_at timestamptz;

update users set signed_up_at = created_at where email_verified;
