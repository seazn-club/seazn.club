// Per-sport overlay T7 (R26, I5-6): the two pieces of `server/stream-club-score.ts` the Overlay preview card is drawn from that need NO
// database — `previewStatesOf` (the match panel's own door onto a sport's three states, and the club page's, through the club walk) and
// the club page's SAMPLE sponsors. The DB half (the club's own sports, the fallback sport) is `usecases/__tests__/stream-club-score.test.ts`.
//
// Real gallery snapshots (the engine folds); only the failure is injected, at the one external call (`captureError`).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { designFor } from "@/components/overlay/designs";
import { OVERLAY_SPORT_KEYS } from "@/components/overlay/overlay-tokens";
import { SPONSOR_TIERS } from "@/lib/sponsor-tiers";

/** Whether the engine's module for `sport` declares a clock (a `<sport>.clock` event): only such a sport's break is TIMED, an `intermission` to count. The break of a sport
 *  with no clock (a set sport's rally boundary, carrom's board / game end) has none whatever its design cards. The module's own declaration, never a list of sports. */
const breakIsTimed = (sport: string): boolean =>
  (builtinModules.find((m) => m.key === sport)?.eventSchemas as Record<string, unknown> | undefined)?.[`${sport}.clock`] !== undefined;

const reported = vi.hoisted(() => [] as unknown[][]);
vi.mock("@/lib/sentry", () => ({ captureError: (...a: unknown[]) => { reported.push(a); } }));

import { CLUB_PREVIEW_SPONSORS, forgetPreviewStatesMemo, previewStatesOf } from "../stream-club-score";

beforeEach(() => { reported.length = 0; forgetPreviewStatesMemo(); });

describe("previewStatesOf", () => {
  it("every overlay sport yields its five real states (the gallery's three, an abandoned one and the first carded break), and a sport the overlay cannot render yields the scheduled card in all five — reported, not thrown", () => {
    let checked = 0;
    const timed: string[] = [];
    const untimed: string[] = [];
    for (const sport of OVERLAY_SPORT_KEYS) {
      const states = previewStatesOf(sport, "org-1");
      expect(Object.keys(states).sort(), sport).toEqual(["abandoned", "break", "ended", "live", "warming"]);
      expect(states.live.status, sport).toBe("in_play");
      expect(states.warming.status, sport).toBe("scheduled");
      expect(states.ended.status, sport).toBe("decided");
      expect(states.abandoned.status, sport).toBe("abandoned");
      // The break state: in play, and for a sport whose design cards a break (G4b) the engine's break is open on the wire; for any other
      // sport it is the live state itself (nothing to card).
      expect(states.break.status, sport).toBe("in_play");
      if (designFor(sport).breakCards.length > 0) {
        // The break the card marks is open in the window's own fold (`breaksOpened`, what the card's producer reads), for every carded sport.
        const opened = (states.break.recent ?? []).flatMap((e) => e.derived?.breaksOpened ?? []).map((b) => b.kind);
        expect(opened.some((k) => designFor(sport).breakCards.includes(k)), `${sport}: the window opened a carded break (${opened.join(",")})`).toBe(true);
        // A timed interval (`intermission`) exists only where the engine declares a clock; a set sport's break is a rally boundary and carrom's a board / game end,
        // none with an interval to count. Both sides are counted below, so neither is a vacuous half.
        if (breakIsTimed(sport)) { expect(states.break.intermission, `${sport}: the carded break is open`).toBeTruthy(); timed.push(sport); }
        else { expect(states.break.intermission ?? null, `${sport}: no clock, no timed interval`).toBeNull(); untimed.push(sport); }
      } else expect(states.break, `${sport}: no carded break: the live state`).toEqual(states.live);
      checked++;
    }
    expect(reported, "no real sport is reported").toHaveLength(0);
    expect(checked, "anti-vacuity").toBe(OVERLAY_SPORT_KEYS.length);
    expect(checked).toBeGreaterThan(0);
    expect(timed.length, `carded sports with a timed break: ${timed.join(",")}`).toBeGreaterThan(0);
    expect(untimed, "carrom's card is a carded break with no timed interval (the sweep's regression pair)").toContain("carrom");
    const unknown = previewStatesOf("zz_not_an_overlay_sport", "org-9");
    expect(Object.values(unknown).map((s) => s.status)).toEqual(["scheduled", "scheduled", "scheduled", "scheduled", "scheduled"]);
    expect(unknown.live.summary).toBeNull();
    expect(reported).toHaveLength(1);
    expect(reported[0]![1]).toMatchObject({ orgId: "org-9", route: "streaming.club_score_preview", extra: { sport: "zz_not_an_overlay_sport" } });
  });

  // WBR m4: a fixture page render asked for the same sport's states again on every editor's visit (69-148 ms for cricket) though the
  // inputs are module constants (the gallery's samples, the fixed sides). One walk per sport per minute, never a stale instant.
  describe("memo (m4)", () => {
    const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
    const MINUTE_MS = 60_000;

    it("the second call for a sport returns the SAME object (the walk is not repeated), for every overlay sport", () => {
      let checked = 0;
      for (const sport of OVERLAY_SPORT_KEYS) {
        const first = previewStatesOf(sport, "org-1", NOW);
        expect(previewStatesOf(sport, "org-2", NOW + 1_000), `${sport}: another org, a second later: the cached object`).toBe(first);
        checked++;
      }
      expect(checked, "anti-vacuity").toBe(OVERLAY_SPORT_KEYS.length);
    });

    it("the cache is per sport: a different sport is its own entry, never the first sport's states", () => {
      const football = previewStatesOf("football", "org-1", NOW);
      const generic = previewStatesOf("generic", "org-1", NOW);
      expect(generic).not.toBe(football);
      expect(previewStatesOf("football", "org-1", NOW)).toBe(football);
    });

    it("a later minute walks again (the events are anchored at the call's own instant, so an old walk is not served for ever)", () => {
      const first = previewStatesOf("football", "org-1", NOW);
      const later = previewStatesOf("football", "org-1", NOW + MINUTE_MS);
      expect(later, "a new object in the next minute").not.toBe(first);
      expect(later, "the same states, anchored later").not.toEqual(first);
      expect(previewStatesOf("football", "org-1", NOW + MINUTE_MS + 5_000), "and that one is cached in turn").toBe(later);
    });

    it("a walk that fails is reported on EVERY call and never cached (the scheduled card is not remembered as the sport's states)", () => {
      const a = previewStatesOf("zz_not_an_overlay_sport", "org-1", NOW);
      const b = previewStatesOf("zz_not_an_overlay_sport", "org-1", NOW);
      expect(reported, "each failing call reports").toHaveLength(2);
      expect(a.live.status).toBe("scheduled");
      expect(b.live.status).toBe("scheduled");
    });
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
