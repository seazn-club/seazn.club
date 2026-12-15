/**
 * A date on the billing page, in the reader's language and always in UTC, like Stripe's own period boundaries: a browser or server in
 * another zone must not move the day a charge or a renewal is dated. The summary card, the discount line and the plan-change preview all
 * read the same instant, so they all print the same day.
 */
export function billingDate(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
