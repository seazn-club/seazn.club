// Pure timezone helpers (spec 2026-07-14 user-timezone-design §5.3). No
// server-only / next imports — safe in client components (the account picker
// reads listTimezones) and shared zod schemas (updateProfileSchema validates
// with isValidIana). The request-scoped resolver lives in lib/tz-server.ts.

export const TZ_COOKIE = "seazn_tz";
export const DEFAULT_TZ = "UTC";

/**
 * True when `tz` is a zone the runtime's Intl accepts. Uses DateTimeFormat
 * construction (throws RangeError on an unknown zone) rather than
 * `supportedValuesOf`, so accepted aliases (e.g. "Asia/Calcutta") validate too.
 * Blank / null → false.
 */
export function isValidIana(tz: string | null | undefined): tz is string {
  if (!tz || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Pure precedence: first valid of user pref, then cookie, then UTC. */
export function pickTimezone(
  userTz: string | null | undefined,
  cookieTz: string | null | undefined,
): string {
  if (isValidIana(userTz)) return userTz;
  if (isValidIana(cookieTz)) return cookieTz;
  return DEFAULT_TZ;
}

/**
 * VENUE-lane precedence: the ORGANISATION's `organizations.timezone`, else UTC.
 *
 * A division has no zone of its own (owner, 2026-12-15): it reads the
 * organisation's. `schedule_settings.tz` is still a column on old rows, but
 * nothing reads it any more and nothing writes it.
 *
 * Deliberately separate from `pickTimezone` (the PERSONAL lane): a
 * London-based organiser can run an event in Malaga, so the venue zone must
 * never fall back to `users.timezone` or the browser cookie.
 */
export function resolveVenueTz(orgTz: string | null | undefined): string {
  return isValidIana(orgTz) ? orgTz : DEFAULT_TZ;
}

/** The same venue-lane rule as `resolveVenueTz`, but null instead of UTC when the organisation has no valid zone: a caller that
 *  would rather print nothing than a guessed clock (a broadcast description's time line) asks this. */
export function venueTzOrNull(orgTz: string | null | undefined): string | null {
  return isValidIana(orgTz) ? orgTz : null;
}

// Queries that must bucket/format in-database mirror this precedence inline as
// `coalesce(o.timezone, 'UTC')` (a raw string helper cannot be spliced
// into postgres.js tagged templates — it would be sent as a bind parameter).

// The zone LIST used to live here as `listTimezones()`, reading
// Intl.supportedValuesOf with a 19-zone static fallback and canonicalizing six
// legacy spellings by hand. It now lives in lib/tz-options.ts over the
// generated lib/tz-data.ts table, which is complete (all 418 zones, all 19
// aliases — the old six-entry rename table let Córdoba, Mendoza, Jujuy and ten
// others appear twice in the picker) and carries the country and region every
// row needs. This module stays dependency-free so the shared zod schemas and
// the client islands that only need `isValidIana` do not pull that table in.
