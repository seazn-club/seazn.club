// A sponsor's "Show until" date (#141, #238): it shows through the WHOLE of that date on the organisation's clock, and an
// empty date never ends. Pure (the console's "Ended" chip is a client component); the public readers apply the same rule in
// SQL (server/sponsors/show-until.ts).
import { dayKeyInZone } from "@/lib/matches-hub";

/** Is `showUntil` (YYYY-MM-DD) over, on the calendar of `timeZone`, at `now`? A zone the runtime does not know reads as UTC. */
export function showUntilPassed(showUntil: string | null, timeZone: string, now: Date): boolean {
  if (!showUntil) return false;
  return showUntil < dayKeyInZone(now.toISOString(), timeZone)!;
}
