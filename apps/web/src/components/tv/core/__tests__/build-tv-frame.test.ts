// Hall TV Task 4 (and 6a): `buildTvFrame` is the core's ONE hand-off to a design: a view, the feed's health and the scoring link folded
// into the `TvFrame` a design draws from. PURE. The scoring link is the one input that is a credential, so it is held twice: to the view
// (the screen shows a QR only for the match the READ MODEL says can be scored, `view.scoringQr.fixtureId`, whatever a caller kept in
// state; Review Focus 4: a match ends while the QR is on, the QR disappears) and to ITSELF (6a: the link names the fixture it was minted
// for and is drawn only on the frame of that very match, so a link kept across a refetch can never sit beside the next match's names).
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
  competitionId: "cp-1",
  divisionIds: ["dv-1"],
  nextRefreshAt: null,
  ...over,
});
const extras = { labels: keyLabels };
/** The fixture `viewOf()`'s match is (`matchOf()`'s own id, read from the helper, not retyped). */
const FX = matchOf().fixtureId;
/** A scoring link as the view endpoint hands it: for ONE fixture. */
const link = (fixtureId: string = FX, url: string = SCORING_URL) => ({ fixtureId, url });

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
    const frame = buildTvFrame(viewOf(), { health: "live" }, { scoringQr: link() }, extras);
    expect(frame.qr.scoring).toBe(SCORING_URL);
    // The same view and URL, but the view no longer offers any match for a QR (the match ended, the switch went off):
    expect(buildTvFrame(viewOf({ scoringQr: { enabled: true, fixtureId: null } }), { health: "live" }, { scoringQr: link() }, extras).qr.scoring).toBeNull();
    expect(buildTvFrame(viewOf({ scoringQr: { enabled: false, fixtureId: null } }), { health: "live" }, { scoringQr: link() }, extras).qr.scoring).toBeNull();
  });

  it("the QR must be for the match on the screen: an offer for another fixture is not drawn", () => {
    const frame = buildTvFrame(viewOf({ scoringQr: { enabled: true, fixtureId: "fx-NEXT" } }), { health: "live" }, { scoringQr: link() }, extras);
    expect(frame.qr.scoring).toBeNull();
  });

  it("a view without a match never carries a QR, whatever state it is in (counted over every state)", () => {
    let checked = 0;
    for (const state of TV_STATES) {
      const view = viewOf({ state, match: null, scoringQr: { enabled: true, fixtureId: "fx-1" } });
      expect(buildTvFrame(view, { health: "live" }, { scoringQr: link() }, extras).qr.scoring, state).toBeNull();
      checked++;
    }
    expect(checked).toBe(TV_STATES.length);
  });

  it("only a screen that can be scored (live, or up next) carries one", () => {
    const drawn: string[] = [];
    for (const state of TV_STATES) {
      const view = viewOf({ state, match: matchOf({ status: state === "live" ? "in_play" : "scheduled" }) });
      if (buildTvFrame(view, { health: "live" }, { scoringQr: link() }, extras).qr.scoring !== null) drawn.push(state);
    }
    expect(drawn.sort()).toEqual(["live", "upnext"]);
  });

  it("an unavailable view yields a neutral frame: no match, no QR, no sponsor, whatever the caller hands in", () => {
    const view = viewOf({ state: "unavailable", match: null, sportKey: "generic", courtName: "", scoringQr: { enabled: false, fixtureId: null } });
    const sponsor = { name: "Northfield Sports", logoUrl: null, colour: null };
    const frame = buildTvFrame(view, { health: "live" }, { scoringQr: link() }, { ...extras, sponsor });
    expect(frame.match).toBeNull();
    expect(frame.qr.scoring).toBeNull();
    expect(frame.sponsor, "an unavailable screen holds none of the org's data").toBeUndefined();
    expect(JSON.stringify(frame)).not.toContain(SIDES[0].name);
  });

  it("an empty, blank or non-string scoring URL is no URL: the frame carries null, never the junk (positive pair: a real URL is carried)", () => {
    const junk: unknown[] = ["", "   ", undefined, 42];
    for (const url of junk) {
      const frame = buildTvFrame(viewOf(), { health: "live" }, { scoringQr: { fixtureId: FX, url: url as string } }, extras);
      expect(frame.qr.scoring, JSON.stringify(url) ?? "undefined").toBeNull();
    }
    expect(junk.length).toBe(4);
    expect(buildTvFrame(viewOf(), { health: "live" }, { scoringQr: link() }, extras).qr.scoring).toBe(SCORING_URL);
  });

  // ── 6a: the link is for ONE match (the stale-URL guard) ────────────────────────────────────────────────────────────────────
  it("a link minted for ANOTHER match is never drawn, even while the view offers a QR for the match on the screen (the refetch window: new view, old link)", () => {
    const next = matchOf({ fixtureId: "fx-NEXT" });
    // The court moved on: the view now shows fx-NEXT and offers its QR, but the caller still holds the link it had for fx-1.
    const view = viewOf({ match: next, scoringQr: { enabled: true, fixtureId: "fx-NEXT" } });
    expect(buildTvFrame(view, { health: "live" }, { scoringQr: link(FX) }, extras).qr.scoring, "the previous match's link").toBeNull();
    // Positive pair: the SAME frame, handed the link for its own match, draws it.
    expect(buildTvFrame(view, { health: "live" }, { scoringQr: link("fx-NEXT") }, extras).qr.scoring).toBe(SCORING_URL);
  });

  it("the same court through a sequence: match 1 with its link, the swap to match 2 with match 1's link still held (no QR), then match 2's own link (QR), then none", () => {
    const view1 = viewOf();
    const view2 = viewOf({ match: matchOf({ fixtureId: "fx-2" }), scoringQr: { enabled: true, fixtureId: "fx-2" } });
    const url2 = `${SCORING_URL}2`;
    const drawn = (v: CourtView, scoring: { fixtureId: string; url: string } | null) => buildTvFrame(v, { health: "live" }, { scoringQr: scoring }, extras).qr.scoring;
    expect([drawn(view1, link(FX)), drawn(view2, link(FX)), drawn(view2, link("fx-2", url2)), drawn(view2, null), drawn(view1, null)]).toEqual([
      SCORING_URL,
      null,
      url2,
      null,
      null,
    ]);
  });

  it("each hold is its own guard: a link for the shown match under a view that offers nothing draws nothing, and a view that offers it under a link for another match draws nothing", () => {
    const view = viewOf();
    expect(buildTvFrame(viewOf({ scoringQr: { enabled: true, fixtureId: null } }), { health: "live" }, { scoringQr: link(FX) }, extras).qr.scoring, "the view's hold").toBeNull();
    expect(buildTvFrame(view, { health: "live" }, { scoringQr: link("fx-OTHER") }, extras).qr.scoring, "the link's own hold").toBeNull();
    expect(buildTvFrame(view, { health: "live" }, { scoringQr: link(FX) }, extras).qr.scoring, "positive pair").toBe(SCORING_URL);
  });
});
