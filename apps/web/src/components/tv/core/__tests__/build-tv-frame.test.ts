// Hall TV Task 4 (and 6a): `buildTvFrame` is the core's ONE hand-off to a design: a view, the feed's health and the scoring link folded
// into the `TvFrame` a design draws from. PURE. The scoring link is the one input that is a credential, so it is held twice: to the view
// (the screen shows a QR only for the match the READ MODEL says can be scored, `view.scoringQr.fixtureId`, whatever a caller kept in
// state; Review Focus 4: a match ends while the QR is on, the QR disappears) and to ITSELF (6a: the link names the fixture it was minted
// for and is drawn only on the frame of that very match, so a link kept across a refetch can never sit beside the next match's names).
import { describe, expect, it } from "vitest";
import type { CourtView } from "@/server/tv/court-view";
import { TV_STATES } from "../../designs/types";
import { SCORING_URL, SIDES, STANDINGS, keyLabels, matchOf } from "../../designs/__tests__/_frame";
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
  nextAt: null,
  timeZone: null,
  standings: null,
  sponsor: null,
  ...over,
});
const extras = { labels: keyLabels, locale: "en" };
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
    expect(Object.keys(frame).sort()).toEqual(["courtName", "health", "labels", "match", "matchClock", "nextAt", "qr", "reducedMotion", "sportKey", "standings", "state"]);
  });

  it("the match's own clock is carried on a live screen with a match, and nowhere else (the pair)", () => {
    const matchClock = { reading: "63:10", period: "2ND HALF" };
    const of = (view: CourtView) => buildTvFrame(view, { health: "live" }, { scoringQr: null }, { ...extras, matchClock }).matchClock;
    expect(of(viewOf())).toBe(matchClock);
    expect(buildTvFrame(viewOf(), { health: "live" }, { scoringQr: null }, extras).matchClock, "none given").toBeNull();
    let checked = 0;
    for (const state of TV_STATES.filter((s) => s !== "live")) {
      expect(of(viewOf({ state })), state).toBeNull();
      checked++;
    }
    expect(of(viewOf({ match: null })), "live with no match").toBeNull();
    expect(checked).toBe(TV_STATES.length - 1);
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

  it("a screen that lost its feed (offline) draws no QR, one that is only reconnecting or live keeps it (the pair, over every health, and over both QR states)", () => {
    const seen: Record<string, string | null> = {};
    for (const health of ["live", "stale", "offline"] as const) {
      seen[health] = buildTvFrame(viewOf(), { health }, { scoringQr: link() }, extras).qr.scoring;
    }
    expect(seen).toEqual({ live: SCORING_URL, stale: SCORING_URL, offline: null });
    // The ruling is about the FEED, not about links in general: the same offline screen with no link, or one whose view offers no QR, is null for its own reason.
    expect(buildTvFrame(viewOf(), { health: "offline" }, { scoringQr: null }, extras).qr.scoring).toBeNull();
    expect(Object.keys(seen), "anti-vacuity: all three healths looked at").toHaveLength(3);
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

// ── Task 6b: the time up next, as the screen's own clock reads it ──────────────────────────────────────────────────────────────────
// The expected clock times come from the ZONES' own rules, never from the module: 10:20 UTC on 2026-11-07 is 11:20 in Amsterdam (CET,
// UTC+01:00 after the last Sunday of October), 15:50 in Kolkata (UTC+05:30 all year), 23:20 in Auckland (NZDT, UTC+13:00 in November);
// 10:20 UTC on 2026-07-07 is 12:20 in Amsterdam (CEST, UTC+02:00): the same zone, another offset, so a fixed offset cannot pass.
const NOV = "2026-11-07T10:20:00.000Z";
const JUL = "2026-07-07T10:20:00.000Z";
const upnextView = (nextAt: string | null, timeZone: string | null, over: Partial<CourtView> = {}): CourtView =>
  viewOf({ state: "upnext", match: matchOf({ status: "scheduled", elapsed: null }), nextAt, timeZone, ...over });
const frameAt = (view: CourtView, locale = "en") => buildTvFrame(view, { health: "live" }, { scoringQr: null }, { labels: keyLabels, locale });

describe("buildTvFrame: nextAt, the planned start as a clock time in the venue's zone", () => {
  it("is the instant read in the VIEW's zone: each zone its own offset, summer and winter alike (counted)", () => {
    const cases: [instant: string, zone: string, text: string][] = [
      [NOV, "Europe/Amsterdam", "11:20"],
      [JUL, "Europe/Amsterdam", "12:20"],
      [NOV, "Asia/Kolkata", "15:50"],
      [NOV, "Pacific/Auckland", "23:20"],
      [NOV, "UTC", "10:20"],
    ];
    for (const [instant, zone, text] of cases) expect(frameAt(upnextView(instant, zone)).nextAt, `${instant} in ${zone}`).toBe(text);
    expect(cases.length).toBe(5);
  });

  it("is 24-hour in every locale the product ships (en reads as the day-month English, never the US 12-hour clock)", () => {
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"]) {
      expect(frameAt(upnextView(NOV, "Europe/Amsterdam"), locale).nextAt, locale).toBe("11:20");
      checked++;
    }
    expect(checked).toBe(4);
    // The locale reaches the formatter: the one 12-hour tag the product does not ship reads differently from en, so a locale ignored
    // on the way would show (every shipped locale writes the same 24-hour digits, which alone could not tell).
    const twelve = frameAt(upnextView("2026-11-07T13:50:00.000Z", "Europe/Amsterdam"), "en-US").nextAt;
    expect(twelve, "premise: en-US prints something").not.toBeNull();
    expect(twelve).not.toBe(frameAt(upnextView("2026-11-07T13:50:00.000Z", "Europe/Amsterdam"), "en").nextAt);
    // An afternoon time reads 14:50 and never "2:50 pm".
    expect(frameAt(upnextView("2026-11-07T13:50:00.000Z", "Europe/Amsterdam")).nextAt).toBe("14:50");
  });

  it("is null when the read model has no time, no zone, or one that is not a zone (it prints nothing rather than a guessed clock)", () => {
    expect(frameAt(upnextView(null, null)).nextAt).toBeNull();
    expect(frameAt(upnextView(NOV, null)).nextAt, "no zone to read it in").toBeNull();
    expect(frameAt(upnextView(null, "Europe/Amsterdam")).nextAt).toBeNull();
    expect(frameAt(upnextView(NOV, "Mars/Olympus_Mons")).nextAt, "an unknown zone is not UTC").toBeNull();
    expect(frameAt(upnextView("not an instant", "Europe/Amsterdam")).nextAt).toBeNull();
    expect(frameAt(upnextView(NOV, "")).nextAt, "an empty zone").toBeNull();
  });

  it("is carried only on an up-next screen with a match: not live, not standings, not unavailable, not a free court (even if the view carries one)", () => {
    const carried: string[] = [];
    for (const state of TV_STATES) {
      const view = upnextView(NOV, "Europe/Amsterdam", { state, match: matchOf({ status: state === "live" ? "in_play" : "scheduled" }) });
      if (frameAt(view).nextAt !== null) carried.push(state);
    }
    expect(carried).toEqual(["upnext"]);
    expect(frameAt(upnextView(NOV, "Europe/Amsterdam", { match: null })).nextAt, "a free court has nothing at that time").toBeNull();
  });
});

describe("buildTvFrame: a view from a server that predates the fields", () => {
  it("reads the missing nextAt, timeZone and standings as absent: the frame carries null and nothing throws", () => {
    const old: Partial<CourtView> = { ...upnextView(NOV, "Europe/Amsterdam") };
    delete old.nextAt;
    delete old.timeZone;
    delete old.standings;
    expect(Object.keys(old), "premise: the three fields are gone").not.toContain("standings");
    const upnext = frameAt(old as unknown as CourtView);
    expect([upnext.nextAt, upnext.standings]).toEqual([null, null]);
    const day = frameAt({ ...old, state: "standings", match: null } as unknown as CourtView);
    expect(day.standings).toBeNull();
  });
});

describe("buildTvFrame: the standings table", () => {
  it("is the view's table on the day-over screen, and null on every other (counted over every state)", () => {
    const carried: string[] = [];
    for (const state of TV_STATES) {
      const view = viewOf({ state, match: state === "standings" || state === "unavailable" ? null : matchOf(), standings: STANDINGS });
      if (frameAt(view).standings !== null) carried.push(state);
    }
    expect(carried).toEqual(["standings"]);
    expect(frameAt(viewOf({ state: "standings", match: null, standings: STANDINGS })).standings).toBe(STANDINGS);
  });

  it("is null when the view has none (a knockout, an empty table): the screen keeps its message", () => {
    expect(frameAt(viewOf({ state: "standings", match: null, standings: null })).standings).toBeNull();
  });
});
