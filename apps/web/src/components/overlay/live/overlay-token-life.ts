// When the overlay channel's realtime token is due a re-mint, and when it expires (Task 4b). Pure. The life is read from
// the token itself (`exp - iat`, both set by `mintRealtimeToken`), never assumed, and measured from when THIS page
// received it, so a phone whose clock is off from the server's still re-mints in time.
import { decodeJwt } from "jose";

/** The share of the token's life after which it is re-minted: a fifth of its life is left for a re-mint and its retry. */
export const REMINT_AT_LIFE = 0.8;

/** Page-clock times for a token received at `receivedAtMs`. */
export type TokenClock = { remintAt: number; expiresAt: number };

/** `Infinity` for both when the token carries no readable life: renewing it would poll the route, and the page cannot
 *  know it has expired (the server then closes the channel, and the page goes stale). */
export function tokenClock(token: string, receivedAtMs: number): TokenClock {
  const never = { remintAt: Infinity, expiresAt: Infinity };
  let claims: { iat?: unknown; exp?: unknown };
  try {
    claims = decodeJwt(token);
  } catch {
    return never;
  }
  const { iat, exp } = claims;
  if (typeof iat !== "number" || typeof exp !== "number" || !(exp > iat)) return never;
  const lifeMs = (exp - iat) * 1000;
  return { remintAt: receivedAtMs + lifeMs * REMINT_AT_LIFE, expiresAt: receivedAtMs + lifeMs };
}
