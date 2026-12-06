// W7a app PR B Task 9 (RB7-T1; R24 pick 3: the round-minutes chips 10 · 12 · 15 · 20 · Other, Other asking 5-120): a timed americano or
// mexicano round's length, whole minutes in this range (inclusive). Import-free on purpose: the API schemas (`server/api-v1/schemas`) are
// read by `scripts/openapi-gen.ts` under plain node, where `@/` does not resolve, and they bound `roundMinutes` by the same two numbers the
// doors refuse by (`lib/americano-settings.ts` `refuseTimedWithoutMinutes`).
export const ROUND_MINUTES = { min: 5, max: 120 } as const;
