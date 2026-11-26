// The player card's ISR cache window, and its test-only override — ONE parse,
// shared.
//
// Read by the server (server/public-site/data.ts, the unstable_cache revalidate
// for the player card fetch), and by the e2e spec that proves the ISR window
// (e2e/player-stats-stale-version.spec.ts). The two must agree on what counts
// as an override, or a runner could wait out a window the server is not using.
// Pure and import-free so a smoke script could load it under
// `node --experimental-strip-types`.
//
// Mirrors the SITEMAP_REVALIDATE_SECONDS / sitemap-window.ts pattern exactly.

/** Shipped ISR window for player card fetches: 5 minutes. */
export const PLAYER_CARD_REVALIDATE_SECONDS = 300;

/**
 * `PLAYER_CARD_REVALIDATE_SECONDS` from the environment, when it is a positive
 * integer; `undefined` for anything else (unset, empty, zero, negative,
 * fractional, junk). Production sets nothing. An e2e runner sets a few seconds
 * so the stale-while-revalidate cycle can be proven without waiting 5 minutes.
 */
export function playerCardWindowOverride(raw: string | undefined): number | undefined {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/** The window in force: the override when usable, the shipped 5 min otherwise. */
export function playerCardRevalidateSeconds(
  raw: string | undefined = process.env.PLAYER_CARD_REVALIDATE_SECONDS,
): number {
  return playerCardWindowOverride(raw) ?? PLAYER_CARD_REVALIDATE_SECONDS;
}
