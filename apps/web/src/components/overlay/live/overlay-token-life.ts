// When the overlay channel's realtime token is due a re-mint (Task 4b). Pure. The life is read from the token itself
// (`exp - iat`, both set by `mintRealtimeToken`), never assumed, and measured from when THIS page received it, so a phone
// whose clock is off from the server's still re-mints in time.
import { decodeJwt } from "jose";

/** The share of the token's life after which it is re-minted: a fifth of its life is left for a re-mint and its retry. */
export const REMINT_AT_LIFE = 0.8;

/** The page-clock time at which `token` is due a re-mint; `Infinity` when the token carries no readable life. */
export function remintDueAt(token: string, receivedAtMs: number): number {
  let claims: { iat?: unknown; exp?: unknown };
  try {
    claims = decodeJwt(token);
  } catch {
    return Infinity;
  }
  const { iat, exp } = claims;
  if (typeof iat !== "number" || typeof exp !== "number" || !(exp > iat)) return Infinity;
  return receivedAtMs + (exp - iat) * 1000 * REMINT_AT_LIFE;
}
