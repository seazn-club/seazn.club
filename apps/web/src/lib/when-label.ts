// `whenLabel` on its own, so a client component can print an instant without importing `division-status-line.ts` - which imports
// `@/lib/i18n` (`import "server-only"`) for `statusLine`. `stages-panel.tsx` ("use client") imported it from there in W6 PR B Task 10
// and `next build` failed ("'server-only' cannot be imported from a Client Component module"); vitest cannot see that, the repo's
// `client-graph-server-only.test.ts` can. `division-status-line.ts` re-exports it, so its other readers keep their import.

/**
 * "Sat 12 Sep 10:00" - the WHOLE instant (day AND clock face) formatted in ONE zone, the DISPLAY zone: what the person standing at the
 * venue reads. Node's ICU orders/punctuates `format()` by locale (US English gives "Sat, Sep 12, 10:00") - pull the named parts and
 * assemble the fixed product order/spacing ourselves so the string doesn't drift with the ICU version or the CLDR locale data.
 *
 * One zone for the whole label: a fixture's day is its VENUE's day, for day-bucketing (division-phase.ts's `localDateKey`) and for
 * printing alike. Taking the day from the org zone and the clock from the display zone names an instant that exists in neither (measured:
 * org Europe/London, division America/New_York, 2026-09-06T23:00Z read "Mon 7 Sept 19:00" where the venue truth is Sun 6 Sept 19:00).
 * The full history of that ruling is on this function's original home, `division-status-line.ts` (G2 fix, rounds D-F, H1).
 */
export function whenLabel(iso: string, locale: string, tz: string): string {
  const at = new Date(iso);
  const parts = new Intl.DateTimeFormat(locale, {
    timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(at);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("weekday")} ${get("day")} ${get("month")} ${get("hour")}:${get("minute")}`;
}
