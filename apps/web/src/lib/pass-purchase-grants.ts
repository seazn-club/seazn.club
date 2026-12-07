import "server-only";
// The one-time credits a bought Event Pass grants, both of them (plan-limits F5 fix round 1).
import { grantPassAiCredits } from "@/lib/pass-ai-credits";
import type { PassKey } from "@/lib/currency";
import { grantPassStreamCredits } from "@/server/usecases/stream-credits";

/** The AI credits and the Seazn (match) credits of one purchase. The two are independent: one refusing (an unreadable AI row, a
 *  negative streaming figure) must not withhold the other. Both run, and the FIRST failure is raised after, so the webhook still
 *  answers 5xx and Stripe retries; each grant is keyed on the purchase's anchor (its payment intent, else its competition), so the
 *  retry grants only what is still owed and never a credit twice. */
export async function grantPassPurchaseCredits(args: {
  orgId: string;
  competitionId: string;
  passKey: PassKey;
  paymentIntent?: string | null;
}): Promise<void> {
  const grants = [
    () => grantPassAiCredits(args),
    () => grantPassStreamCredits({ orgId: args.orgId, passKey: args.passKey, anchor: args.paymentIntent ?? args.competitionId }),
  ];
  let refused: unknown;
  for (const grant of grants) {
    try {
      await grant();
    } catch (err) {
      refused ??= err;
    }
  }
  if (refused) throw refused;
}
