import "server-only";
// The one-time credits a bought Event Pass grants, both of them (plan-limits F5 fix round 1).
import { grantPassAiCredits } from "@/lib/pass-ai-credits";
import type { PassKey } from "@/lib/currency";
import { log } from "@/server/logger";
import { grantPassStreamCredits } from "@/server/usecases/stream-credits";

/** The AI credits and the Seazn (match) credits of one purchase. The two are independent: one refusing (an unreadable AI row, a
 *  negative streaming figure) must not withhold the other. Both run, and the FIRST failure is raised after, so the webhook still
 *  answers 5xx and Stripe retries; each grant is keyed on the purchase's anchor (its payment intent, else its competition), so the
 *  retry grants only what is still owed and never a credit twice. When BOTH refuse, the second is logged (the first is the one
 *  raised), so a second broken row is seen now and not after the first is fixed and the retry fails again. */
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
  let failed = false;
  let refused: unknown;
  for (const grant of grants) {
    try {
      await grant();
    } catch (err) {
      if (!failed) {
        failed = true;
        refused = err;
      } else {
        log.error(
          { err, orgId: args.orgId, competitionId: args.competitionId, passKey: args.passKey },
          "pass purchase credits: a second grant also failed; the first failure is the one raised",
        );
      }
    }
  }
  if (failed) throw refused;
}
