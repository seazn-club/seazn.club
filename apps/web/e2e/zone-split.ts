/**
 * A calendar day on a zone's clock, for the specs that compare what a page prints with what Intl says.
 *
 * Not a spec - Playwright's default `testMatch` only collects `**\/*.@(spec|test).?(c|m)[jt]s?(x)`, so this is an ordinary module a
 * spec may import. It used to hold the finders for a fixture instant that two zones (the organisation's and a division's own) read
 * as different days; a division has no zone of its own now (the organisation's is the only one), so there is no such instant to
 * find and the finders are gone.
 */

/** Intl formatters are expensive to construct and immutable once built, so they are cached per zone. */
const FORMATTERS = new Map<string, Intl.DateTimeFormat>();

/** YYYY-MM-DD in a zone — matches division-phase.ts's own `localDateKey`. */
export function zoneDateKey(date: Date, tz: string): string {
  let fmt = FORMATTERS.get(tz);
  if (fmt === undefined) {
    fmt = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    FORMATTERS.set(tz, fmt);
  }
  return fmt.format(date);
}
