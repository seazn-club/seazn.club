// The billing page's five usage rows, as a pure builder (plan-billing-redesign PR 6, Task 8; addendum 2026-12-14 section 2.3).
//
// Each row is one meter and one cap: `current` is the count the write path ENFORCES with (competitions, dashboards, clubs and teams read
// `server/usecases/entitlement-freeze.ts`'s counters; members is the org_members head count) and `limit` is `getLimit` for the same plan
// row, `null` meaning no limit. A meter that counted differently from its cap would be a second copy of the fact, which is the defect the
// shared counters exist to prevent. `components/billing-usage-bars.tsx` draws these and nothing else.
//
// No DB, Stripe or React imports: the rows are plain arithmetic, unit-tested in lib/__tests__/billing-usage.test.ts.

/** The five meters, in the order the page draws them. */
export const USAGE_KEYS = ["competitions", "dashboards", "members", "teams", "clubs"] as const;
export type UsageKey = (typeof USAGE_KEYS)[number];

/** From this share of the cap a row reads as "near": the bar turns amber. */
export const NEAR_PCT = 90;

export interface UsageRow {
  key: UsageKey;
  current: number;
  /** `null` is no limit: the row has no fill and reads "no limit". */
  limit: number | null;
  /** How full the bar is, 0 to 100 (an org over its cap still reads 100). `null` when there is no limit. */
  pct: number | null;
  tone: "ok" | "near";
}

export interface UsageMeter {
  current: number;
  limit: number | null;
}

export function usageRows(args: Record<UsageKey, UsageMeter>): UsageRow[] {
  return USAGE_KEYS.map((key) => {
    const { current, limit } = args[key];
    // A cap of zero admits nothing: the row is full at any count, so it never divides by zero.
    const pct = limit === null ? null : limit > 0 ? Math.min((current / limit) * 100, 100) : 100;
    return { key, current, limit, pct, tone: pct !== null && pct >= NEAR_PCT ? "near" : "ok" };
  });
}
