// Per-sport overlay T7 (R26, I5-6): the two pieces of `server/stream-club-score.ts` the Overlay preview card is drawn from that need NO
// database — `previewStatesOf` (the match panel's own door onto a sport's three states, and the club page's, through the club walk) and
// the club page's SAMPLE sponsors. The DB half (the club's own sports, the fallback sport) is `usecases/__tests__/stream-club-score.test.ts`.
//
// Real gallery snapshots (the engine folds); only the failure is injected, at the one external call (`captureError`).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OVERLAY_SPORT_KEYS } from "@/components/overlay/overlay-tokens";
import { SPONSOR_TIERS } from "@/lib/sponsor-tiers";

const reported = vi.hoisted(() => [] as unknown[][]);
vi.mock("@/lib/sentry", () => ({ captureError: (...a: unknown[]) => { reported.push(a); } }));

import { CLUB_PREVIEW_SPONSORS, previewStatesOf } from "../stream-club-score";

beforeEach(() => { reported.length = 0; });

describe("previewStatesOf", () => {
  it("every overlay sport yields its three real states, and a sport the overlay cannot render yields the scheduled card in all three — reported, not thrown", () => {
    let checked = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      const states = previewStatesOf(sport, "org-1");
      expect(Object.keys(states).sort(), sport).toEqual(["ended", "live", "warming"]);
      expect(states.live.status, sport).toBe("in_play");
      expect(states.warming.status, sport).toBe("scheduled");
      expect(states.ended.status, sport).toBe("decided");
      checked++;
    }
    expect(reported, "no real sport is reported").toHaveLength(0);
    expect(checked, "anti-vacuity").toBe(OVERLAY_SPORT_KEYS.length);
    expect(checked).toBeGreaterThan(0);
    const unknown = previewStatesOf("zz_not_an_overlay_sport", "org-9");
    expect(Object.values(unknown).map((s) => s.status)).toEqual(["scheduled", "scheduled", "scheduled"]);
    expect(unknown.live.summary).toBeNull();
    expect(reported).toHaveLength(1);
    expect(reported[0]![1]).toMatchObject({ orgId: "org-9", route: "streaming.club_score_preview", extra: { sport: "zz_not_an_overlay_sport" } });
  });
});

describe("CLUB_PREVIEW_SPONSORS", () => {
  it("one per tier, all on stream, made up — no short code (it could resolve to a real sponsor's link), no logo, unique ids and names", () => {
    expect(CLUB_PREVIEW_SPONSORS.map((c) => c.tier).sort(), "one per tier, from the tier list").toEqual([...SPONSOR_TIERS].sort());
    expect(CLUB_PREVIEW_SPONSORS.every((c) => c.onStream)).toBe(true);
    expect(CLUB_PREVIEW_SPONSORS.every((c) => c.shortCode === undefined), "no shortCode").toBe(true);
    expect(CLUB_PREVIEW_SPONSORS.every((c) => c.logoUrl === null), "no logo").toBe(true);
    expect(new Set(CLUB_PREVIEW_SPONSORS.map((c) => c.id)).size).toBe(CLUB_PREVIEW_SPONSORS.length);
    expect(new Set(CLUB_PREVIEW_SPONSORS.map((c) => c.name)).size).toBe(CLUB_PREVIEW_SPONSORS.length);
    expect(CLUB_PREVIEW_SPONSORS.length, "anti-vacuity").toBeGreaterThan(0);
  });
});
