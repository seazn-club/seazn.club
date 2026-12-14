// The cache entry the sale switches are read from (lib/discount-read.ts), as a zero-import module so a Playwright helper can name the SAME key the
// product reads and drops, with no `server-only`, database or Redis client following it into the runner (the precedent is lib/platform-fee.ts, whose
// decoder e2e/helpers.ts shares for the same reason). One authority for the key: the e2e SQL seed helpers that write a sale row behind the app's back
// delete this entry so the server's next read sees the row, and a second copy of the string would drift from the one `setDiscount` drops.

/** The key's fixed part. A change here retires every cached copy at once, which is what a bump of the entry's shape wants. */
const DISCOUNTS_CACHE_KEY_PREFIX = "platform:discounts:v1";

/**
 * The key for a schema, namespaced by `DB_SCHEMA` read at call time by the caller (two schemas sharing one Redis must never share an entry, #336).
 * An unset schema is the production schema, exactly as the server resolves it.
 */
export function discountsCacheKey(schema: string | undefined): string {
  return `${DISCOUNTS_CACHE_KEY_PREFIX}:${schema ?? "seazn_club"}`;
}
