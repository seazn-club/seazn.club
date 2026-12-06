import "server-only";
// Pure helpers: token prefix and hash, fee math, #402 link policy, form answers (see ./index.ts).
import { createHash } from "node:crypto";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { getLimit } from "@/lib/entitlements";
import { FEE_BPS_KEY, MAX_FEE_BPS } from "@/lib/fee-rate";
import { platformFeeDefault } from "@/lib/platform-settings";
import { log } from "@/server/logger";
import type { AnyPlanKey } from "@/lib/currency";
import type { RegistrationFormField } from "@/server/api-v1/schemas";
import { ageAt, isMinor, requiresDob } from "../registration-eligibility";

// ---------------------------------------------------------------------------
// Pure helpers — fee math, form validation, #402 submit-linking policy
// (unit-tested directly). Eligibility itself (age/gender rules, first-class
// category/age columns, roster composition) lives in
// `./registration-eligibility` — re-exported below, verbatim, for every
// existing importer.
// ---------------------------------------------------------------------------

export const REGISTRATION_TOKEN_PREFIX = "rg_";

/** The platform cut for THIS org + competition (v3/07 §2 fee row), resolved in
 *  order: per-org override → the plan's `registration.fee_percent` entitlement
 *  → the admin-set platform default (spec §1).
 *
 *  DISPLAY ONLY since V577 §3: no charge reads it. A card charge reads `feeBpsFor` / `effectiveFeeBpsFor` below, in basis
 *  points, and refuses an unreadable rate instead of falling back. The remaining display readers move to bps in Task A2b.
 *
 *  No rate is written here on purpose. The ladder lives in `plan_entitlements`
 *  and this function reads it, so a number in this comment is a copy that can
 *  only drift — and had: it read "pro 2, event-pass 5" from V310 until V398
 *  re-cut the ladder underneath it. To learn the live rates, query that table
 *  or read the newest migration that writes `registration.fee_percent`.
 *
 *  `<= 0` falls through to the default alongside `null` on purpose: a plan row
 *  of 0 means "this plan sets no rate", never "this plan is free" — the same
 *  reading `effectiveFeeBpsFor` below takes for its lock check (`> 0`). */
export async function feePercentFor(orgId: string, competitionId?: string): Promise<number> {
  const pct = await getLimit(orgId, "registration.fee_percent", competitionId);
  return pct == null || pct <= 0 ? platformFeeDefault() : pct;
}

/** The rate a PLAN charges, for copy that quotes it before an org is on that
 *  plan (the past-due remove dialog quotes Community's).
 *  The ladder `feePercentFor` walks for an org with no per-org override — the
 *  plan's row, else the platform default — so the number quoted is the number
 *  an org on that plan is charged. No pass and no override: there is no org or
 *  competition to resolve them for. */
export async function planFeePercent(planKey: AnyPlanKey): Promise<number> {
  const [row] = await sql<{ int_value: number | null }[]>`
    select int_value from plan_entitlements
     where plan_key = ${planKey} and feature_key = 'registration.fee_percent'`;
  const pct = row?.int_value;
  return pct == null || pct <= 0 ? platformFeeDefault() : pct;
}

/** A paid checkout whose card fee rate cannot be read: no `registration.fee_bps` row for the org's plan, a NULL, a rate of 0 or
 *  below, or one above the whole fee. Refused by name BEFORE any Stripe session exists (plan 2026-12-06 I4c). It is a 500 because
 *  the cause is the catalogue or a staff override, never the payer.
 *
 *  Its message reaches the PUBLIC caller (the v1 envelope and `handler()` both forward an HttpError's message), so it names no
 *  org, competition or rate (fix round 1, M3). `feeBpsFor` logs those at error level before throwing, which is how staff hear. */
export class FeeRateUnreadError extends HttpError {
  constructor() {
    super(500, "Card payments are unavailable for this competition right now.", "fee_rate_unread");
  }
}

/** The card fee rate for THIS org + competition, in basis points (250 = 2.5%): per-org override, else the plan's
 *  `registration.fee_bps` row, with an Event Pass's lower rate on a passed competition (`betterInt`, lib/pass-vs-plan.ts).
 *  No rate is written here; the catalogue is `plan_entitlements`.
 *
 *  FAILS CLOSED (plan 2026-12-06 FP16, I4c). A missing row (which the resolver reads as 0), NULL, 0 or below, and anything above
 *  10 000 throw `FeeRateUnreadError`. The percent reader above falls such a row through to the admin platform default; this one
 *  never charges a number nobody set. */
export async function feeBpsFor(orgId: string, competitionId?: string): Promise<number> {
  // `int_value` is an integer column, so three clauses are the whole space: NULL (an unlimited row), a missing row or a 0 (read
  // as 0), and a rate above the whole fee; test 5 of registration-fee-bps.test.ts has a case for each. `bps == null` is also the
  // narrowing the comparisons need: without it tsc refuses this line (TS18047), and at run time `null <= 0` would refuse it too.
  const bps = await getLimit(orgId, FEE_BPS_KEY, competitionId);
  if (bps == null || bps <= 0 || bps > MAX_FEE_BPS) {
    log.error(
      { orgId, competitionId: competitionId ?? null, read: bps, featureKey: FEE_BPS_KEY },
      "fee_rate_unread: the card fee rate cannot be read; paid checkout refused",
    );
    throw new FeeRateUnreadError();
  }
  return bps;
}

/**
 * The rate a charge in THIS competition must use, in basis points (V312, V577 §3).
 *
 * Once a competition has taken a paid entry its rate is locked (`competitions.fee_bps`) and every later entry pays that same
 * rate, immune to any plan change, group detach or pass refund mid-competition. Until then the rate is live (`feeBpsFor`), so an
 * organiser can still fix their plan before sales open.
 *
 * A locked rate is always a real charged rate, so `> 0` is the guard for "is it locked" (a 0 lock could only come from a 0 rate,
 * which `feeBpsFor` refuses). Reads `fee_bps` only: V577's trigger carries any percent the old app locks into it.
 */
export async function effectiveFeeBpsFor(competitionId: string, orgId: string): Promise<number> {
  const [c] = await sql<{ fee_bps: number | null }[]>`
    select fee_bps from competitions where id = ${competitionId}`;
  if (c?.fee_bps != null && c.fee_bps > 0) return c.fee_bps;
  return feeBpsFor(orgId, competitionId);
}

/** application_fee_amount for a destination charge at an integer PERCENT. Never exceeds the fee. Card entry fees use
 *  `applicationFeeMinor` (lib/fee-rate.ts, basis points); this remains for the sponsor-deal fee, a percent constant. */
export function applicationFeeCents(feeCents: number, percent: number): number {
  return Math.min(feeCents, Math.round((feeCents * percent) / 100));
}

export function hashRegistrationToken(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

/**
 * #402 — the session captured onto `registrations.user_id`, or null.
 *
 * The session is captured ONLY under an explicit affirmation, from a registrant
 * whose own dob proves them an ADULT, with no guardian field filled in. Each
 * clause is load-bearing:
 *
 *  - Affirmation, because a guardian, a spouse and a team captain are all
 *    signed in too; being signed in is never enough on its own.
 *  - A PRESENT dob, because `dob` is nullish: a parent entering two children
 *    with no dob triggers no guardian requirement anywhere, so an affirmation
 *    alone would link both siblings to one account and fuse them into one
 *    persons row — the exact harm `contact_email` was rejected for.
 *  - ADULT, because a minor's date of birth is guardian territory whether or
 *    not the guardian fields were filled in. `submitRegistration` also refuses
 *    that submission with a 422, but the invariant must not depend on that
 *    refusal staying where it is.
 *
 * The veto lives server-side so a forged request cannot reach the person
 * resolver; the schema's matching rule is only the useful error message.
 *
 * Orphaned by the RS001 registration demolition — its only caller,
 * `submitRegistration`, is deleted (the public submit route is gone until
 * RS003). Kept, with its schema coupling removed, because the #402 rule
 * itself is unchanged and RS002/RS003 need it verbatim for the new
 * group-shaped submit flow.
 */
export function deriveLinkUserId(
  sessionUserId: string | null,
  input: {
    registering_self?: boolean;
    guardian_name?: string | null;
    guardian_consent?: boolean;
    dob?: string | null;
  },
  now: Date,
): string | null {
  if (!sessionUserId) return null;
  if (!input.registering_self) return null;
  if (!input.dob || isMinor(input.dob, now)) return null;
  if (input.guardian_name || input.guardian_consent) return null;
  return sessionUserId;
}

// `ageAt`, `isMinor`, `requiresDob` moved to `./registration-eligibility`
// (RS002 wave 2) — imported above for local use (`isMinor` by
// `deriveLinkUserId`, `requiresDob` by `publicRegistrationInfo` below) and
// re-exported here verbatim so every existing importer of this file keeps
// compiling unchanged. The legacy `eligibilityIssues` string[] wrapper that
// used to be part of this trio was deleted at its source (RS002 W5
// whole-branch review — zero production callers repo-wide); nothing here
// re-exports it any more.
export { ageAt, isMinor, requiresDob };

/** Validate answers against the bounded form definition; returns the kept
 *  subset (unknown keys dropped — the form is the contract). */
export function validateAnswers(
  fields: RegistrationFormField[],
  answers: Record<string, unknown>,
): Record<string, unknown> {
  const kept: Record<string, unknown> = {};
  for (const f of fields) {
    const v = answers[f.key];
    const empty = v === undefined || v === null || v === "";
    if (f.required && (empty || v === false)) {
      throw new HttpError(422, `"${f.label}" is required`);
    }
    if (empty) continue;
    if (f.kind === "checkbox") {
      if (typeof v !== "boolean") throw new HttpError(422, `"${f.label}" must be true/false`);
      kept[f.key] = v;
    } else if (f.kind === "select") {
      if (typeof v !== "string" || !(f.options ?? []).includes(v)) {
        throw new HttpError(422, `"${f.label}" must be one of the offered options`);
      }
      kept[f.key] = v;
    } else {
      if (typeof v !== "string" || v.length > 1000) {
        throw new HttpError(422, `"${f.label}" must be text (max 1000 chars)`);
      }
      kept[f.key] = v;
    }
  }
  return kept;
}
