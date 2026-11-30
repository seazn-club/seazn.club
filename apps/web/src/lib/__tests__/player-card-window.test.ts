// Pins the player card's ISR window module: the shipped default, the override
// parse, and the resolver. Mirrors the SITEMAP_REVALIDATE_SECONDS tests in
// apps/web/src/app/__tests__/sitemap.test.ts exactly.
//
// The window exists for e2e and local servers that need to prove the
// stale-while-revalidate cycle without waiting 5 minutes.
import { describe, expect, it } from "vitest";
import {
  PLAYER_CARD_REVALIDATE_SECONDS,
  playerCardWindowOverride,
  playerCardRevalidateSeconds,
} from "../player-card-window";

describe("player-card-window", () => {
  it("ships a default of 300 seconds (5 minutes)", () => {
    // Pinned on the constant — the env override is for test servers only and
    // must never move this default value.
    expect(PLAYER_CARD_REVALIDATE_SECONDS).toBe(300);
  });

  it.each([
    ["5", 5],
    ["10", 10],
    ["60", 60],
    [undefined, 300],
    ["", 300],
    ["0", 300],
    ["-5", 300],
    ["1.5", 300],
    ["soon", 300],
  ] as const)(
    "PLAYER_CARD_REVALIDATE_SECONDS=%j resolves to %i seconds (only a positive integer overrides)",
    (raw, want) => {
      expect(playerCardRevalidateSeconds(raw)).toBe(want === 300 ? PLAYER_CARD_REVALIDATE_SECONDS : want);
      // The e2e spec reads the SAME parse: an override exactly when the
      // resolved window is not the shipped default.
      expect(playerCardWindowOverride(raw)).toBe(want === 300 ? undefined : want);
    },
  );
});
