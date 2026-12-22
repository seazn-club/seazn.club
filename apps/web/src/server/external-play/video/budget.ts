import "server-only";
// The platform-wide RealtimeKit call budget (T17B fix 2, D21; review I2).
//
// THE VENDOR HAS TWO LIMITS, and tells us which one a request met in its `ratelimit-policy` header. MEASURED 2026-12-22 on the
// real API with the staging token:
//   READS   every GET answers `realtimekit_prod_ratelimit`, q=3500 w=300: 3,500 per five minutes, the figure Cloudflare documents
//           for RealtimeKit (its "Limits" page, developers.cloudflare.com/realtime/realtimekit/platform/limits/).
//   WRITES  every other request we make (POST /meetings, participants, a participant's token and active-session/kick-all, DELETE
//           participant, PATCH meeting) answers `default`, q=1200 w=300: 1,200 per five minutes. (active-session/kick was not
//           measured; it is a POST and is treated as a write.) At 15 writes a second the first 429 came after about 1,640 writes
//           in 110 s, which is a bucket of 1,200 refilled at 4 a second. It said `retry-after: 300`; reads kept working while
//           writes were refused, and another token on the same account had a `default` counter of its own.
// Reads were measured before, 2026-11-21 (list-meetings only): 1,300 in 97 s, then 3,700 in 270 s, zero 429s. Nobody has tripped
// the read limit on purpose, so what a blocked read looks like is not known.
// Other Cloudflare API callers - relay/ingest-cf.ts, the Stream live inputs - use a token of their own and are not metered here.
//
// Past the write limit EVERY RealtimeKit write is refused for five minutes - a seat, the sweep's teardown, an arbiter's join, for
// every club at once. So the vendor's budget is a platform resource, and every call (realtimekit.ts `cfEnvelope`, the one
// place that makes one) spends from a token bucket first. Over budget the call is NOT made: it is deferred
// (`RealtimeKitDeferred`), and each caller decides what a deferral means - never "no camera", never an outage.
//
// TWO BUCKETS. The ALL-CALLS bucket (`takeRealtimeKitCall`) is spent by every request, read or write; the check-in line
// (seat-line.ts) prices a stay against it. The WRITE bucket (`takeRealtimeKitWrite`) is spent by a write as well, so a
// write-heavy stretch that fits the first cannot pass the vendor's smaller limit. A write needs a token from both.
//
// WHY A BUCKET. A bucket of capacity B refilled at r per second can pass at most B + r*W calls in ANY window W (the burst
// plus the window's refill) - a sliding-window bound, which a per-minute counter does not give (it passes twice the limit
// across a minute boundary).
//
// The all-calls ceiling is 2,625, 75% of the 3,500, though a write does not spend the vendor's read limit: counting both is the
// cautious side. The 875 left over is for two things. First, RealtimeKit calls these buckets never see: they are rows in THIS
// environment's database, so they meter every machine of one deployment and nothing else - another environment on the same
// Cloudflare account (staging, if it shares prod's: unsettled, costing paper 2026-11-21 §5.1; whether two tokens share the read
// limit was not measured), a developer's server with real credentials, or a hand measurement like the ones above. Second, the
// vendor's own window not being ours. It is split as a burst of 525 (a round of boards opening at once must not queue behind a
// trickle) plus 7 per second. The burst is deliberately the smaller share, a fifth of the ceiling (the old 900 was 300 + 2 a
// second, a third): the cost of being wrong the cautious way is small - a 64-board burst queues a few seconds behind the
// refill. The refill is a whole number of tokens a second so the bucket's exact B + r*W = ceiling holds in floating point, and
// the line's hand-counted waits (seat-line.ts) divide by a whole rate.
//
// The write bucket is 900 refilled at 3 a second: 75% of the vendor's 1,200 and of its 4. Smaller on both terms, it holds less
// than the vendor's bucket at every moment, however long the stretch, so ours refuses first - for the writes that spend here. A
// second deployment given the SAME token spends the vendor's one counter from a bucket of its own.
//
// WHY POSTGRES. Fly runs more than one web machine and they share one token's limits, so the buckets must be shared; and
// the repo's other limiter (lib/rate-limit.ts) is Redis-only and INERT wherever Redis is not configured — local dev,
// the e2e suite and the D22 load test — which would leave this guard unmeasured exactly where it is tested. One
// UPDATE takes a token (refill by elapsed time, then spend one only if there is one), so concurrent machines can
// never spend the same token; the row lock serialises them. The clock is the DATABASE's, so machine clock skew
// cannot mint tokens.
//
// What is stored is a bucket's STATE only. Its size and rate are the constants (budget-limits.ts), applied on every use, so
// retuning is a code change and needs no migration.
import type postgres from "postgres";
import { sql } from "@/lib/db";
// The numbers live in a client-safe leaf (no imports) so the load harness reads the SAME constants this bucket spends by.
import { RTK_BUDGET_BURST, RTK_BUDGET_REFILL_PER_S, RTK_WRITE_BUDGET_BURST, RTK_WRITE_BUDGET_REFILL_PER_S } from "./budget-limits";

export {
  RTK_BUDGET_BURST,
  RTK_BUDGET_REFILL_PER_S,
  RTK_BUDGET_WINDOW_MS,
  RTK_CALLS_PER_WINDOW,
  RTK_VENDOR_LIMIT_PER_WINDOW,
  RTK_VENDOR_WRITE_LIMIT_PER_WINDOW,
  RTK_WRITE_BUDGET_BURST,
  RTK_WRITE_BUDGET_REFILL_PER_S,
} from "./budget-limits";

/** A spender: true = the call may be made. realtimekit.ts takes one per request. */
export type CallBudget = (key: string) => Promise<boolean>;

/** The all-calls bucket a request spends from: the vendor HOST and the ACCOUNT. A test's fixture vendor (another host:port) is
 *  another bucket and cannot starve the shared one, and nor can another account. */
export function budgetKey(baseUrl: string, accountId: string): string {
  return `${baseUrl.replace(/\/+$/, "")}|${accountId}`;
}

/** The write bucket that stands beside the all-calls bucket `key`. A PREFIX, so a reader that finds a vendor's all-calls bucket by
 *  its base (`key like 'http://…|%'`, the load harness) still finds one row. */
export function writeBudgetKey(key: string): string {
  return `writes|${key}`;
}

type TakeOpts = { at?: Date; clockSql?: postgres.PendingQuery<postgres.Row[]> };
/** A bucket's size and rate (budget-limits.ts). */
type Bucket = { burst: number; refillPerS: number };
const ALL_CALLS: Bucket = { burst: RTK_BUDGET_BURST, refillPerS: RTK_BUDGET_REFILL_PER_S };
const WRITES: Bucket = { burst: RTK_WRITE_BUDGET_BURST, refillPerS: RTK_WRITE_BUDGET_REFILL_PER_S };

/** The bucket's level as of `asOf`, refilled by the time since it was last stamped, capped at the burst, elapsed floored at
 *  zero. THE one formula: the spender (`takeToken`) and the reader (`peekTokens`) both build on it, so the
 *  level the line sees is the level a take would find. The row is the alias `b`. */
function refilledTokens(bucket: Bucket, asOf: postgres.PendingQuery<postgres.Row[]>) {
  return sql`least(${bucket.burst}::float8,
    b.tokens + ${bucket.refillPerS}::float8 * greatest(0, extract(epoch from (${asOf} - b.refilled_at))::float8))`;
}

/**
 * Take one token from the row `key` of a bucket of this size. True: spent. False: none left.
 *
 * `opts.at` is a test seam - the clock of the statement; production passes nothing and the database's own clock
 * decides. `opts.clockSql` is a second one, for the property `at` cannot show: it is a SQL expression standing in for
 * the clock, so a test can hand in a VOLATILE one and count how often the statement evaluates it (budget.test.ts).
 * A bucket nobody has asked about yet has no row; the first call creates it FULL (a vendor never asked about has spent
 * nothing).
 */
async function takeToken(bucket: Bucket, key: string, opts: TakeOpts): Promise<boolean> {
  const clock = opts.clockSql ?? (opts.at ? sql`${opts.at}::timestamptz` : sql`clock_timestamp()`);
  // ONE statement: a bucket nobody has asked about yet is made FULL less this call's token (the insert), and an existing
  // one is refilled by the time since it last was and charged one token only if that leaves it with one to give (the
  // conflict arm's WHERE - a failed WHERE returns no row, which is the refusal). ON CONFLICT takes the row lock, so
  // concurrent callers - machines, and two first-ever callers racing to make the row - queue behind it one at a time.
  //
  // The clock is evaluated ONCE, in the VALUES row, and every other use reads it back as `excluded.refilled_at`. It
  // used to be written out in the WHERE, the SET and the stamp, three evaluations of clock_timestamp(): a backward step
  // (an NTP correction) between the WHERE and the SET refilled less in the SET than the WHERE had judged, left the
  // bucket a hair below zero, and the CHECK (tokens >= 0) then refused the UPDATE - an exception out of every
  // RealtimeKit call until the clock caught up (D21 review m4).
  //
  // The VALUES row is evaluated BEFORE ON CONFLICT takes the row lock, so two callers racing for one bucket can lock in
  // the opposite order to their clocks: the later reading first, the earlier one after. The earlier one refills nothing
  // (elapsed is floored at zero), and the STAMP only ever moves forward (`greatest`): were it set to the earlier reading
  // the stamp would go back, and the next caller would be credited that interval a second time (D21-fix N1). The cost
  // of the monotone stamp is the safe direction: a clock that stepped back refills nothing until it has caught up with
  // the stamp, never a credit for time the vendor has already counted.
  const refilled = refilledTokens(bucket, sql`excluded.refilled_at`);
  const spent = await sql`
    insert into realtimekit_call_budget as b (key, tokens, refilled_at)
    values (${key}, ${bucket.burst}::float8 - 1, ${clock})
    on conflict (key) do update
       set tokens = ${refilled} - 1, refilled_at = greatest(b.refilled_at, excluded.refilled_at)
     where ${refilled} >= 1
    returning b.key`;
  return spent.length > 0;
}

/** Take one call's token from `key`'s all-calls bucket. True: spent, make the call (a write, once `takeRealtimeKitWrite` agrees).
 *  False: none left, do not. The options are `takeToken`'s test seams. */
export async function takeRealtimeKitCall(key: string, opts: TakeOpts = {}): Promise<boolean> {
  return takeToken(ALL_CALLS, key, opts);
}

/** Take one WRITE's token from the write bucket beside `key` (the all-calls bucket's key: the caller names one vendor, not two
 *  rows). Asked in addition to `takeRealtimeKitCall`, never instead of it. */
export async function takeRealtimeKitWrite(key: string, opts: TakeOpts = {}): Promise<boolean> {
  return takeToken(WRITES, writeBudgetKey(key), opts);
}

type PeekOpts = { at?: Date; db?: postgres.Sql | postgres.TransactionSql };

/**
 * A bucket's level, as a take at the same instant would find it, WITHOUT spending. Writes nothing: no token is spent, the stamp
 * does not move, and a vendor nobody has asked about (no row) reads FULL, as the first take will find it. `opts.at` is the same
 * test seam as the spender's.
 */
async function peekTokens(bucket: Bucket, key: string, opts: PeekOpts): Promise<number> {
  const clock = opts.at ? sql`${opts.at}::timestamptz` : sql`clock_timestamp()`;
  // `opts.db`: the caller's own connection. The check-in line reads the level INSIDE its gate transaction, which holds one
  // pooled connection for the length of the advisory lock; a peek on a SECOND connection would let every waiter for the lock
  // hold the pool while the holder waited for a connection of its own.
  const [row] = await (opts.db ?? sql)<{ tokens: number }[]>`
    select ${refilledTokens(bucket, clock)} as tokens from realtimekit_call_budget b where b.key = ${key}`;
  return row ? Number(row.tokens) : bucket.burst;
}

/** The all-calls bucket's level (the check-in line's reader, spec §5.7.3: it admits a stay only while the pool - this level less
 *  the reservations - holds the stay's reservation). */
export async function peekRealtimeKitCall(key: string, opts: PeekOpts = {}): Promise<number> {
  return peekTokens(ALL_CALLS, key, opts);
}

/** The level of the write bucket beside `key` (the all-calls bucket's key, as `takeRealtimeKitWrite` takes it): the line admits a
 *  stay only while this covers the writes it will make as well. */
export async function peekRealtimeKitWrites(key: string, opts: PeekOpts = {}): Promise<number> {
  return peekTokens(WRITES, writeBudgetKey(key), opts);
}
