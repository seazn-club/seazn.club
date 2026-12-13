// The live scene: the sport's own court board under the channel's frame. Swept over the engine's sport registry, with each board
// first shown able to draw the two things the channel must not have (a scoring QR, a sponsor strip), so their absence means
// something. The time rule is the product's (`lib/sport-clock.ts`): what the server hands a screen, and nothing the scene adds.
import { forEachSport } from "@seazn/engine/testkit";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CHESS_SPORT_KEY } from "@/lib/chess-individual-only-rule";
import { CLOCK_SPORT_KEYS, countsTimeSinceStart } from "@/lib/sport-clock";
import { designFor } from "../../designs";
import { formatClock } from "../../designs/shared/figures";
import { BADMINTON_SUMMARY, SCORING_URL, countOf, frameOf, keyLabels, levelsOf, matchOf, partOf, textOf } from "../../designs/__tests__/_frame";
import { LiveScene } from "../live-scene";
import type { ChannelLive, TvMatchClock } from "../types";
import { onCourt } from "./_data";

const ELAPSED = 872;
const READING: TvMatchClock = { reading: "31:07", period: "2nd half" };

/** What the court read hands a screen for a sport: time since the start only where the sport counts it. */
const liveOf = (sportKey: string, elapsed: number | null): ChannelLive => ({
  ...onCourt("fx-1", "dv-1"),
  sportKey,
  courtName: "Court 3",
  match: matchOf({ elapsed }),
});

function draw(live: ChannelLive, over: { matchClock?: TvMatchClock | null; health?: "live" | "stale" | "offline"; reducedMotion?: boolean } = {}) {
  return renderToStaticMarkup(
    createElement(LiveScene, {
      live,
      tvLabels: keyLabels,
      locale: "en",
      matchClock: over.matchClock ?? null,
      health: over.health ?? "live",
      reducedMotion: over.reducedMotion ?? false,
      Board: designFor(live.sportKey).Board,
    }),
  );
}
const clockOf = (markup: string) => (partOf(markup, "tv-clock") === null ? null : textOf(partOf(markup, "tv-clock")!));

describe("the live scene", () => {
  it("every sport draws its own board from a live match, with no scoring QR and no sponsor strip", () => {
    let checked = 0;
    forEachSport(({ key }) => {
      // Premise: this board draws both when a court screen hands them over.
      const full = renderToStaticMarkup(
        createElement(designFor(key).Board, { frame: frameOf({ sportKey: key, qr: { scoring: SCORING_URL }, sponsor: { name: "Acme", logoUrl: null, colour: null } }) }),
      );
      expect([countOf(full, "tv-qr"), countOf(full, "tv-strip")], `${key}: premise`).toEqual([1, 1]);

      const markup = draw(liveOf(key, countsTimeSinceStart(key) ? ELAPSED : null));
      expect(markup, key).toContain(`data-sport="${key}"`);
      expect(markup, `${key}: the match is on it`).toContain("R. Kumar");
      expect(countOf(markup, "tv-qr"), `${key}: no QR`).toBe(0);
      expect(countOf(markup, "tv-strip"), `${key}: no sponsor strip`).toBe(0);
      expect(markup, `${key}: in its 16:9 box`).toMatch(/<div class="tvc-live"[^>]*><div class="tvc-live-box">/);
      checked++;
    });
    console.log(`live scene: ${checked} sports checked`);
    expect(checked, "anti-vacuity: the registry has sports").toBeGreaterThan(0);
  });

  it("shows the time the screen is handed: the sport's own clock, else the time since the start; chess shows none", () => {
    const seen = { own: 0, since: 0, none: 0 };
    forEachSport(({ key }) => {
      const own = CLOCK_SPORT_KEYS.has(key) ? READING : null;
      const markup = draw(liveOf(key, countsTimeSinceStart(key) ? ELAPSED : null), { matchClock: own });
      if (own !== null) {
        expect(clockOf(markup), key).toBe(READING.reading);
        expect(markup, key).toContain(READING.period!);
        seen.own++;
      } else if (countsTimeSinceStart(key)) {
        expect(clockOf(markup), key).toBe(formatClock(ELAPSED));
        seen.since++;
      } else {
        expect(clockOf(markup), key).toBeNull();
        seen.none++;
      }
    });
    expect(CLOCK_SPORT_KEYS.has("football"), "premise").toBe(true);
    expect(clockOf(draw(liveOf("football", null), { matchClock: READING }))).toBe(READING.reading);
    expect(countsTimeSinceStart(CHESS_SPORT_KEY), "premise: chess counts no time").toBe(false);
    expect(seen.own, "anti-vacuity").toBeGreaterThan(0);
    expect(seen.since, "anti-vacuity").toBeGreaterThan(0);
    expect(seen.none, "anti-vacuity: chess").toBeGreaterThan(0);
  });

  // The public Present Live (O1): the caller hands no clock and no elapsed time, and the scene makes none of its own, even though
  // the wire still carries the clock's facts.
  it("handed no clock and no elapsed time, no sport shows a time", () => {
    let checked = 0;
    forEachSport(({ key }) => {
      const live = liveOf(key, null);
      const withFacts: ChannelLive = { ...live, match: { ...live.match, clock: { clock: null, intermission: { kind: "half_time", closedPhase: "1H" }, shootout: null, periodPlan: null } as never } };
      const markup = draw(withFacts, { matchClock: null });
      expect(countOf(markup, "tv-clock"), key).toBe(0);
      expect(countOf(markup, "tv-period"), key).toBe(0);
      checked++;
    });
    expect(checked).toBeGreaterThan(0);
  });

  it("carries the feed's state and the viewer's motion setting to the board", () => {
    const live = { ...liveOf("badminton", null), match: matchOf({ levels: levelsOf(BADMINTON_SUMMARY), elapsed: null }) };
    // A stale or lost feed never claims "Live" (the board's own rule).
    expect([countOf(draw(live), "tv-live"), countOf(draw(live, { health: "stale" }), "tv-live"), countOf(draw(live, { health: "offline" }), "tv-live")]).toEqual([1, 0, 0]);
    expect(draw(live)).toContain('data-motion="on"');
    expect(draw(live, { reducedMotion: true })).toContain('data-motion="reduced"');
  });
});
