import "server-only";
import { pickActiveOrg } from "@/lib/active-org";
import { getActiveOrgId, getUserOrgs } from "@/lib/auth";
import type { Currency } from "@/lib/currency";
import { preferredCurrency } from "@/lib/currency-server";

/**
 * The currency a MARKETING page quotes a price in (#21).
 *
 * The app quotes an organisation's subscription currency, and `preferredCurrency(null)` knows nothing of organisations: it is the visitor's own
 * guess (the switcher cookie, then Accept-Language). So a reader who pays in euros was shown the pass in dollars on the page that sells it, and
 * in euros the moment they signed in. A signed-in visitor is quoted in the currency of their ACTIVE organisation, the way the pricing page
 * already picks it for the pass column (`pickActiveOrg`: a marketing page has no path segment, so the cookie is all there is); an anonymous
 * visitor, one with no organisation yet, and one whose organisation cannot be read are quoted the guess, which is what every marketing page did.
 *
 * It reads the session and the cookie, so a page that calls it is rendered per request: both pages that do already are (they read the session for
 * their own call to action).
 */
export async function viewerCurrency(user: { id: string } | null): Promise<Currency> {
  if (user) {
    try {
      const active = pickActiveOrg(await getUserOrgs(user.id), { cookieOrgId: await getActiveOrgId() });
      if (active) return await preferredCurrency(active.id);
    } catch {
      // Fail soft to the guess: a marketing page renders even when the organisation list is unavailable.
    }
  }
  return preferredCurrency(null);
}
