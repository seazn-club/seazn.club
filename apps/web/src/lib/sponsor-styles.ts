// The looks a sponsor card airs in (per-sport overlay T4, spec 2026-11-29 R10 / §6.5): THE list. A card's look comes
// from its tier alone (`SPONSOR_STYLE_BY_TIER`, lib/sponsor-plan.ts): title and gold → banner, silver → lower third,
// partner → chip.
// Dependency-free on purpose - `server/api-v1/schemas/streaming.ts` builds the relay heartbeat's airing `style` enum from
// it and runs under the standalone contract and OpenAPI generators (bare `node --experimental-strip-types`, no `@/`
// alias), so nothing here may import anything. V567's `sponsor_assignments_style_check` and `sponsor_airings_style_check`
// must name the same three: server/sponsors/__tests__/migration.test.ts reads them back and compares.
export const SPONSOR_STYLES = ["lower_third", "banner", "chip"] as const;
export type SponsorStyle = (typeof SPONSOR_STYLES)[number];
