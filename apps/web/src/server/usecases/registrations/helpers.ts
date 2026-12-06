import "server-only";
// Pure helpers: token prefix and hash, fee math, #402 link policy, form answers (see ./index.ts).
import { createHash } from "node:crypto";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { getLimit } from "@/lib/entitlements";
import { FEE_BPS_KEY, MAX_FEE_BPS } from "@/lib/fee-rate";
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

/** The ONE guard a card fee rate passes before anything charges or quotes it: a missing row (which the resolver reads as 0), NULL, 0
 *  or below, and anything above 10 000 throw `FeeRateUnreadError`, after logging what staff need to find the row. The percent
 *  reader this replaced fell such a row through to the admin platform default; nothing here ever charges or prints a number nobody
 *  set. `int_value` is an integer column, so three clauses are the whole space: NULL (an unlimited row), a missing row or a 0, and a
 *  rate above the whole fee; test 5 of registration-fee-bps.test.ts has a case for each. `bps == null` is also the narrowing the
 *  comparisons need: without it tsc refuses this line (TS18047), and at run time `null <= 0` would refuse it too. */
function readableFeeBps(bps: number | null | undefined, where: Record<string, unknown>): number {
  if (bps == null || bps <= 0 || bps > MAX_FEE_BPS) {
    log.error({ ...where, read: bps ?? null, featureKey: FEE_BPS_KEY }, "fee_rate_unread: the card fee rate cannot be read; paid checkout refused");
    throw new FeeRateUnreadError();
  }
  return bps;
}

/** The card fee rate for THIS org + competition, in basis points (250 = 2.5%): per-org override, else the plan's
 *  `registration.fee_bps` row, with an Event Pass's lower rate on a passed competition (`betterInt`, lib/pass-vs-plan.ts).
 *  No rate is written here; the catalogue is `plan_entitlements`.
 *
 *  FAILS CLOSED (plan 2026-12-06 FP16, I4c): see `readableFeeBps`. Every reader of the rate is this one, a charge and the pages
 *  that quote it alike. */
export async function feeBpsFor(orgId: string, competitionId?: string): Promise<number> {
  return readableFeeBps(await getLimit(orgId, FEE_BPS_KEY, competitionId), { orgId, competitionId: competitionId ?? null });
}

/** The rate a PLAN charges, in basis points, for copy that quotes it before an org is on that plan (the past-due remove dialog
 *  quotes Community's). The plan's own `registration.fee_bps` row, the one `feeBpsFor` walks for an org with no override: no
 *  pass and no override, because there is no org or competition to resolve them for. Unreadable refuses by name, like a charge. */
export async function planFeeBps(planKey: AnyPlanKey): Promise<number> {
  const [row] = await sql<{ int_value: number | null }[]>`
    select int_value from plan_entitlements
     where plan_key = ${planKey} and feature_key = ${FEE_BPS_KEY}`;
  return readableFeeBps(row?.int_value, { planKey });
}

/**
 * The rate a charge in THIS competition must use, in basis points (V312, V577 §3).
 *
 * Once a competition has taken a paid entry its rate is locked (`competitions.fee_bps`) and every later entry pays that same
 * rate, immune to any plan change, group detach or pass refund mid-competition. Until then the rate is live (`feeBpsFor`), so an
 * organiser can still fix their plan before sales open.
 *
 * A locked rate is a real charged rate, so `> 0` is the guard for "is it locked". A 0 is no lock: the old app's 0%-default
 * incident left such rows, and the lock write (`checkout-completion.ts`) replaces a 0 with the first real rate it sees. Reads
 * `fee_bps` only: V577's trigger carries any percent the old app locks into it.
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
