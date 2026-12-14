// Who an affiliate may be writing to on the kit (/<lang>/affiliates/kit). Its own tiny module so the client islands can import the list
// without pulling in the price readers (lib/affiliate-kit.ts imports the Stripe price seed); lib/affiliate-kit.ts re-exports it.

/** Who an affiliate may be writing to, in the order the chips show them. */
export const AUDIENCES = ["club", "league", "tournament", "chess"] as const;
export type Audience = (typeof AUDIENCES)[number];
export const DEFAULT_AUDIENCE: Audience = "club";

export function isAudience(value: unknown): value is Audience {
  return typeof value === "string" && (AUDIENCES as readonly string[]).includes(value);
}
