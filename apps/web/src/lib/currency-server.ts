import "server-only";
import { cookies, headers } from "next/headers";
import { sql } from "@/lib/db";
import {
  CURRENCY_COOKIE,
  currencyFromAcceptLanguage,
  isSupportedCurrency,
  type Currency,
} from "@/lib/currency";

/**
 * The currency an organisation's subscription FIXES, or null when it has no subscription (or one in a currency the app does not quote).
 * It wins over the switcher cookie everywhere a price is charged, so a surface that offers the switcher beside it must know it is set (#21).
 */
export async function orgSubscriptionCurrency(orgId: string): Promise<Currency | null> {
  const [sub] = await sql<{ currency: string | null }[]>`
    select s.currency from subscriptions s
    join organizations o on o.subscription_id = s.id
    where o.id = ${orgId}`;
  return isSupportedCurrency(sub?.currency) ? sub.currency : null;
}

/**
 * The currency a checkout for this org should charge in (v3/07 §4):
 * an existing subscription's currency wins (renewals/upgrades never switch),
 * then the pricing-page switcher cookie, then an Accept-Language guess.
 */
export async function preferredCurrency(
  orgId: string | null,
  req?: Request,
): Promise<Currency> {
  if (orgId) {
    const fixed = await orgSubscriptionCurrency(orgId);
    if (fixed !== null) return fixed;
  }
  const jar = await cookies();
  const fromCookie = jar.get(CURRENCY_COOKIE)?.value;
  if (isSupportedCurrency(fromCookie)) return fromCookie;
  const acceptLanguage =
    req?.headers.get("accept-language") ?? (await headers()).get("accept-language");
  return currencyFromAcceptLanguage(acceptLanguage);
}
