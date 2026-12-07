import "server-only";
// The one-time AI credits an Event Pass grants when it is bought, and the ONE place that figure is read (plan-limits F5).
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { passGrantRecorded, recordPassGrant, walletIdFor } from "@/lib/credits";
import type { PassKey } from "@/lib/currency";
import { PASS_CREDIT_GRANT } from "@/lib/pricing-cards";
import { log } from "@/server/logger";

/** The catalogue row whose `event_pass` cell is the grant. The key says "monthly" because it was written for subscriptions; for a pass
 *  the same cell is paid out ONCE, at purchase (a pass is not a subscription, and `grantMonthly` only ever walks subscription plans). */
export const PASS_AI_CREDITS_FEATURE = "ai.credits.monthly";

/** A pass was bought and its AI-credit row cannot be read: no row, a NULL (unlimited), or a figure that is not a positive whole number.
 *  Thrown by NAME so a paid pass is never fulfilled with zero credits and nobody told: on the checkout webhook it is a 5xx, so Stripe
 *  retries and the same payment heals once the row is fixed; the pass row is already written by then, so the buyer's entitlement is
 *  not withheld. A 500 because the cause is the catalogue or a staff override, never the buyer. Its message reaches no public caller
 *  and names no org, competition or payment (those go to the server log, which is how staff hear). */
export class PassAiCreditsUnreadError extends HttpError {
  constructor(passKey: string) {
    super(500, `The AI credits for the ${passKey} pass cannot be read from ${PASS_AI_CREDITS_FEATURE}.`, "pass_ai_credits_unread");
  }
}

/** The AI credits a pass of this rung grants, read from the catalogue at the moment of purchase. The retired L rung (off sale since
 *  2026-09-05) has no row and keeps its constant; every other rung is the `plan_entitlements` cell for its own plan key, which must be
 *  a positive whole number or this refuses by name (`PassAiCreditsUnreadError`, after logging what staff need to find the row). */
export async function passAiCreditsFor(passKey: PassKey, where: Record<string, unknown> = {}): Promise<number> {
  const fixed = (PASS_CREDIT_GRANT as Partial<Record<PassKey, number>>)[passKey];
  if (fixed !== undefined) return fixed;
  const [row] = await sql<{ int_value: number | null }[]>`
    select int_value from plan_entitlements where plan_key = ${passKey} and feature_key = ${PASS_AI_CREDITS_FEATURE}`;
  const read = row?.int_value ?? null;
  if (read === null || read <= 0) {
    log.error(
      { ...where, passKey, featureKey: PASS_AI_CREDITS_FEATURE, read },
      "pass_ai_credits_unread: the pass's AI-credit row cannot be read; the purchase was recorded and the credits were NOT granted",
    );
    throw new PassAiCreditsUnreadError(passKey);
  }
  return read;
}

/** The grant on a purchase: the rung's catalogue figure, written once to the buyer's wallet (`recordPassGrant`: never-expiring pack
 *  bucket, keyed on `paymentIntent ?? competitionId`). A grant already on the ledger answers 0 BEFORE the catalogue is read, so a replay
 *  of a purchase that was already credited never depends on what the row says today, and never throws over a row that has since broken.
 *  Returns the credits written by THIS call. */
export async function grantPassAiCredits(args: {
  orgId: string;
  competitionId: string;
  passKey: PassKey;
  paymentIntent?: string | null;
}): Promise<number> {
  const anchor = args.paymentIntent ?? args.competitionId;
  if (await passGrantRecorded(anchor)) return 0;
  const credits = await passAiCreditsFor(args.passKey, {
    orgId: args.orgId,
    competitionId: args.competitionId,
    paymentIntent: args.paymentIntent ?? null,
  });
  return recordPassGrant(await walletIdFor(args.orgId), credits, args.competitionId, args.paymentIntent);
}
