import "server-only";
import { sql } from "@/lib/db";
import { activeDiscounts } from "@/lib/discount-read";
import { proSaleTerms } from "@/lib/discount-eligibility";
import { passSalePercent } from "@/lib/pass-sale";
import { log } from "@/server/logger";

// The sale terms ONE organisation is quoted (billing redesign PR 6, Task 5): the Pro sale's percent and length, and the Event Pass sale's
// percent. Two readers, one function each, so the answer cannot differ between them:
//   - the competition layout (`app/o/[orgSlug]/c/[compSlug]/layout.tsx`) renders them as the provider's first paint, and
//   - `GET /api/billing/sale-percents` answers the same question on every navigation, because that layout is built once and kept while a
//     visitor moves between the pages below it, so what it rendered can be older than the visit (a sale switched off since, or a group
//     that has since subscribed).
//
// Nothing here is cached PER GROUP. `activeDiscounts` keeps the three switches in a 5-minute cache-aside entry (global, written through
// by the admin's own write), but the group row the Pro rule judges is read on every call, so one organisation's group can never lend its
// answer to another's.

/** The Pro sale's percent and its length in months, as one value, so a surface cannot quote the percent and forget the length. */
export interface ProSaleTerms {
  percent: number;
  months: number;
}

/**
 * The Pro sale for this organisation's billing group, for the paywalls' "Go Pro" line: the percent and the sale's length in months while
 * the `pro` switch is on AND the group has never had Pro, else null. Asked only of a MEMBER on an UNPAID plan (the one reader a Go Pro
 * button is drawn for), and the group row is read only while the switch is on, so a sale that is off costs one cached read. The predicate is
 * the checkout's own (`lib/discount-eligibility.ts`) over the same two columns, so the line quotes what the checkout will carry. A read that
 * fails is "no sale": the gate prints the list price rather than the page failing.
 */
export async function proSaleFor(orgId: string, opts: { member: boolean; paid: boolean }): Promise<ProSaleTerms | null> {
  if (!opts.member || opts.paid) return null;
  try {
    const pro = (await activeDiscounts()).pro;
    if (!pro) return null;
    const [group] = await sql<{ trial_used_at: string | null; stripe_subscription_id: string | null }[]>`
      select s.trial_used_at, s.stripe_subscription_id
      from organizations o join subscriptions s on s.id = o.subscription_id
      where o.id = ${orgId}`;
    return proSaleTerms(pro, group);
  } catch (err) {
    log.warn({ err, orgId }, "the Pro sale could not be read; the paywall quotes the list price");
    return null;
  }
}

/**
 * Both sales for one organisation and one viewer. `member` and `paid` are the CALLER's answers (the viewer is a member of this
 * organisation; its resolved plan is not Community), because the layout and the route each already hold them. The pass percent has no group
 * rule: the pass checkout applies its sale to every buyer, so it is the pass switch alone, null when it is off or cannot be read (logged by
 * `passSalePercent`).
 */
export async function saleTermsForOrg(
  orgId: string,
  opts: { member: boolean; paid: boolean },
): Promise<{ pro: ProSaleTerms | null; pass: number | null }> {
  const [pro, pass] = await Promise.all([proSaleFor(orgId, opts), passSalePercent()]);
  return { pro, pass };
}
