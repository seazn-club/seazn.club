// The refusal a card fee rate that cannot be read raises, and the one way a page that only QUOTES a rate survives it. Its own small
// module (no database, no entitlements) so a page can import `feeBpsOrNull` without pulling the heavy registrations barrel.
import "server-only";
import { HttpError } from "@/lib/errors";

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

/** A page's read of a card rate it only QUOTES: the rate, or null when it cannot be read, so the page hides the fee line and
 *  renders everything else. A page must never 500 over a sentence about a fee (the billing page hosts payment recovery); a
 *  charge still refuses by name, because it goes through `feeBpsFor` / `planFeeBps` directly. `readableFeeBps` has already
 *  logged what staff need before this swallows the refusal, and only that refusal is swallowed: any other failure (a lost
 *  database, a bug) still throws. */
export async function feeBpsOrNull(read: () => Promise<number>): Promise<number | null> {
  try {
    return await read();
  } catch (err) {
    if (err instanceof FeeRateUnreadError) return null;
    throw err;
  }
}
