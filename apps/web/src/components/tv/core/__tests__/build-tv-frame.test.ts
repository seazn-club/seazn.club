// Hall TV Task 4: `buildTvFrame` is the core's ONE hand-off to a design: a view, the feed's health and the scoring URL folded into the
// `TvFrame` a design draws from. PURE. The scoring URL is the one input that is a credential, so it is held to the view: the
// screen shows a QR only for the match the READ MODEL says can be scored (`view.scoringQr.fixtureId`), whatever a caller kept in state
// (Review Focus 4: a match ends while the QR is on, the QR disappears).
import { describe, expect, it } from "vitest";
import type { CourtView } from "@/server/tv/court-view";
import { TV_STATES } from "../../designs/types";
import { SCORING_URL, SIDES, keyLabels, matchOf } from "../../designs/__tests__/_frame";
import { buildTvFrame } from "../build-tv-frame";

const viewOf = (over: Partial<CourtView> = {}): CourtView => ({
  state: "live",
  sportKey: "badminton",
  courtName: "Court 3",
  match: matchOf(),
  realtime: true,
  palette: { sportKey: "badminton" },
  scoringQr: { enabled: true, fixtureId: "fx-1" },
  divisionIds: ["dv-1"],
  ...over,
});
const extras = { labels: keyLabels };

describe("buildTvFrame", () => {
  it("carries the view's own fields and the feed's health, and nothing else of the view (no realtime flag, no division ids)", () => {
    const view = viewOf();
    const frame = buildTvFrame(view, { health: "stale" }, { scoringQr: null }, extras);
    expect(frame.sportKey).toBe("badminton");
    expect(frame.state).toBe("live");
    expect(frame.courtName).toBe("Court 3");
    expect(frame.match).toBe(view.match);
    expect(frame.health).toBe("stale");
    expect(frame.labels).toBe(keyLabels);
    expect(Object.keys(frame).sort()).toEqual(["courtName", "health", "labels", "match", "qr", "reducedMotion", "sportKey", "state"]);
  });

  it("reduced motion defaults off and a sponsor is carried only when given", () => {
    expect(buildTvFrame(viewOf(), { health: "live" }, { scoringQr: null }, extras).reducedMotion).toBe(false);
    expect(buildTvFrame(viewOf(), { health: "live" }, { scoringQr: null }, { ...extras, reducedMotion: true }).reducedMotion).toBe(true);
    const sponsor = { name: "Northfield Sports", logoUrl: null, colour: null };
    expect(buildTvFrame(viewOf(), { health: "live" }, { scoringQr: null }, { ...extras, sponsor }).sponsor).toBe(sponsor);
    expect("sponsor" in buildTvFrame(viewOf(), { health: "live" }, { scoringQr: null }, extras)).toBe(false);
  });

  it("the scoring URL passes only for the match the view offers a QR for (positive pair)", () => {
    const frame = buildTvFrame(viewOf(), { health: "live" }, { scoringQr: SCORING_URL }, extras);
    expect(frame.qr.scoring).toBe(SCORING_URL);
    // The same view and URL, but the view no longer offers any match for a QR (the match ended, the switch went off):
    expect(buildTvFrame(viewOf({ scoringQr: { enabled: true, fixtureId: null } }), { health: "live" }, { scoringQr: SCORING_URL }, extras).qr.scoring).toBeNull();
    expect(buildTvFrame(viewOf({ scoringQr: { enabled: false, fixtureId: null } }), { health: "live" }, { scoringQr: SCORING_URL }, extras).qr.scoring).toBeNull();
  });

  it("the QR must be for the match on the screen: an offer for another fixture is not drawn", () => {
    const frame = buildTvFrame(viewOf({ scoringQr: { enabled: true, fixtureId: "fx-NEXT" } }), { health: "live" }, { scoringQr: SCORING_URL }, extras);
    expect(frame.qr.scoring).toBeNull();
  });

  it("a view without a match never carries a QR, whatever state it is in (counted over every state)", () => {
    let checked = 0;
    for (const state of TV_STATES) {
      const view = viewOf({ state, match: null, scoringQr: { enabled: true, fixtureId: "fx-1" } });
      expect(buildTvFrame(view, { health: "live" }, { scoringQr: SCORING_URL }, extras).qr.scoring, state).toBeNull();
      checked++;
    }
    expect(checked).toBe(TV_STATES.length);
  });

  it("only a screen that can be scored (live, or up next) carries one", () => {
    const drawn: string[] = [];
    for (const state of TV_STATES) {
      const view = viewOf({ state, match: matchOf({ status: state === "live" ? "in_play" : "scheduled" }) });
      if (buildTvFrame(view, { health: "live" }, { scoringQr: SCORING_URL }, extras).qr.scoring !== null) drawn.push(state);
    }
    expect(drawn.sort()).toEqual(["live", "upnext"]);
  });

  it("an unavailable view yields a neutral frame: no match, no QR, no sponsor, whatever the caller hands in", () => {
    const view = viewOf({ state: "unavailable", match: null, sportKey: "generic", courtName: "", scoringQr: { enabled: false, fixtureId: null } });
    const sponsor = { name: "Northfield Sports", logoUrl: null, colour: null };
    const frame = buildTvFrame(view, { health: "live" }, { scoringQr: SCORING_URL }, { ...extras, sponsor });
    expect(frame.match).toBeNull();
    expect(frame.qr.scoring).toBeNull();
    expect(frame.sponsor, "an unavailable screen holds none of the org's data").toBeUndefined();
    expect(JSON.stringify(frame)).not.toContain(SIDES[0].name);
  });

  it("an empty, blank or non-string scoring URL is no URL: the frame carries null, never the junk (positive pair: a real URL is carried)", () => {
    const junk: unknown[] = ["", "   ", undefined, 42];
    for (const url of junk) {
      const frame = buildTvFrame(viewOf(), { health: "live" }, { scoringQr: url as string }, extras);
      expect(frame.qr.scoring, JSON.stringify(url) ?? "undefined").toBeNull();
    }
    expect(junk.length).toBe(4);
    expect(buildTvFrame(viewOf(), { health: "live" }, { scoringQr: SCORING_URL }, extras).qr.scoring).toBe(SCORING_URL);
  });
});
