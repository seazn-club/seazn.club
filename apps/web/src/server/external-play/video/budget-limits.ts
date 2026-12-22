// The RealtimeKit call budget's NUMBERS, with no imports: budget.ts (the two buckets, `server-only`) spends by them, and the load harness
// (e2e/load/load-stats.ts LOAD_LIMITS, a Playwright runner that cannot import a `server-only` module) judges a run by the same ones -
// read, never copied. Why these numbers: budget.ts's header. The vendor counts reads and writes APART (measured 2026-12-22).

/** The vendor's limit on READS per five minutes: every GET answers with the policy `realtimekit_prod_ratelimit`, q=3500 w=300 (the
 *  figure on the RealtimeKit "Limits" page, budget.ts). */
export const RTK_VENDOR_LIMIT_PER_WINDOW = 3_500;
export const RTK_BUDGET_WINDOW_MS = 5 * 60_000;
/** What this process lets through in ANY five-minute window, reads and writes together: 75% of the vendor's read limit (2,625). */
export const RTK_CALLS_PER_WINDOW = (RTK_VENDOR_LIMIT_PER_WINDOW * 3) / 4;
/** The all-calls bucket's capacity. B + r*W = RTK_CALLS_PER_WINDOW, so the burst is spent out of the same ceiling. */
export const RTK_BUDGET_BURST = 525;
/** Tokens per second: what is left of the ceiling after the burst, over the window. */
export const RTK_BUDGET_REFILL_PER_S = (RTK_CALLS_PER_WINDOW - RTK_BUDGET_BURST) / (RTK_BUDGET_WINDOW_MS / 1_000);

/** The vendor's limit on WRITES (every request that is not a GET) per five minutes: they answer with the policy `default`, q=1200
 *  w=300, which behaves as a bucket of 1,200 refilled at 4 a second (measured: budget.ts). */
export const RTK_VENDOR_WRITE_LIMIT_PER_WINDOW = 1_200;
/** The write bucket's capacity, 75% of the vendor's: 900. */
export const RTK_WRITE_BUDGET_BURST = (RTK_VENDOR_WRITE_LIMIT_PER_WINDOW * 3) / 4;
/** The write bucket's tokens per second, 75% of the vendor's 4: 3. Smaller than the vendor's on BOTH terms, so in no window, of any
 *  length, does ours let through more than theirs holds. */
export const RTK_WRITE_BUDGET_REFILL_PER_S = RTK_WRITE_BUDGET_BURST / (RTK_BUDGET_WINDOW_MS / 1_000);
