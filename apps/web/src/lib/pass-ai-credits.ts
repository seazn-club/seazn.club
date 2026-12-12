import "server-only";
// The one-time AI credits an Event Pass grants when it is bought (plan-limits F5). The figure is read by `passCreditsFor`.
import { passGrantRecorded, recordPassGrant, walletIdFor } from "@/lib/credits";
import type { PassKey } from "@/lib/currency";
import { passCreditsFor } from "@/server/usecases/event-pass/credits";

/** The grant on a purchase: the rung's catalogue figure, written once to the buyer's wallet (`recordPassGrant`: the pass's own bucket, lost when
 *  the pass ends; keyed on `paymentIntent ?? competitionId`). A grant already on the ledger answers 0 BEFORE the catalogue is read, so a replay
 *  of a purchase that was already credited never depends on what the row says today, and never throws over a row that has since broken.
 *  Returns the credits written by THIS call. */
export async function grantPassAiCredits(args: {
  orgId: string;
  competitionId: string;
  passKey: PassKey;
  paymentIntent?: string | null;
}): Promise<number> {
  const { orgId, competitionId, passKey, paymentIntent = null } = args;
  if (await passGrantRecorded(paymentIntent ?? competitionId)) return 0;
  const credits = await passCreditsFor("ai", passKey, { orgId, competitionId, paymentIntent });
  return recordPassGrant(await walletIdFor(orgId), credits, competitionId, paymentIntent);
}
