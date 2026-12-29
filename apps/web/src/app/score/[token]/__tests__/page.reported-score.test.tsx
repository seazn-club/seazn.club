// W7b PR 2 on a scoring link: a match whose score a player reported is drawn from events that were made up to carry the score, and the pad leaves those out
// only when the page tells it which they are (`reported_span` of the match's state). The page's own output: the real page over a match read that is made
// here, then the pad's component mounted with exactly the props the page gave it. No database, so it runs everywhere.
//
// The three sports whose whole report is made up (`isMadeUp`, lib/ladder/reported-score.ts), and with them a match nobody reported.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { DeviceScorePad } from "@/components/v2/device-score-pad";
import { ScorePad } from "@/components/v2/scorepad/registry";
import { finalScoreEvents } from "@/lib/ladder/final-score";
import { knownEvents, type ReportedMatch } from "@/lib/ladder/reported-score";
import type { EventOut, FixtureStateOut } from "@/server/usecases/fixtures";
import ScorePadPage from "../page";

const match = vi.hoisted(() => ({ sport: "", cfg: null as unknown, version: "", state: null as unknown, events: [] as unknown[], readAs: [] as unknown[] }));
vi.mock("@/components/v2/scorepad/v3/phone/use-phone-pad", () => ({ usePhonePad: () => "phone" }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" as const }));
vi.mock("@/lib/db", async (orig) => ({ ...(await orig<typeof import("@/lib/db")>()), withTenant: async (_org: string, read: (tx: unknown) => unknown) => read(null) }));
vi.mock("@/lib/entitlements", async (orig) => ({ ...(await orig<typeof import("@/lib/entitlements")>()), hasFeature: async () => false }));
vi.mock("@/lib/client-v1", async (orig) => ({ ...(await orig<typeof import("@/lib/client-v1")>()), apiV1: vi.fn(() => new Promise(() => {})) }));
vi.mock("@/server/slideshow-data", () => ({ orgBoardChrome: async () => ({ themed: false, logo: null, branding: {} }) }));
vi.mock("@/server/usecases/device-links", async (orig) => ({
  ...(await orig<typeof import("@/server/usecases/device-links")>()),
  resolveDeviceLinkToken: async () => ({ id: "link-1", org_id: "org-1", fixture_id: "f1", issued_by: "user-1", tv_link_id: null }),
}));
vi.mock("@/server/usecases/scan-fixture", () => ({
  readScanFixture: async () => ({
    id: "f1", round_no: 1, venue_name: null, court_name: null, scheduled_at: null, home_entrant_id: "H", away_entrant_id: "A", status: "decided",
    home_name: "Westbrook", away_name: "Eastfield", home_kind: "team", away_kind: "team", home_members: [], away_members: [], home_lineup: [], away_lineup: [],
    division_id: "d1", sport_key: match.sport, module_version: match.version, config: match.cfg, competition_id: "c1", competition_name: "Cup", division_name: "Open",
    division_status: "active", competition_visibility: "private", org_slug: null, competition_slug: "cup", division_slug: "open", competition_branding: {}, org_tz: "UTC",
  }),
}));
vi.mock("@/server/usecases/carried-forward", () => ({ resultCarriedForward: async () => false }));
vi.mock("@/server/usecases/scan-match-names", () => ({ scanMatchNames: async () => ({ ref: "R1·1", home: "Westbrook", away: "Eastfield", roundLabel: "Challenge" }) }));
vi.mock("@/server/usecases/match-place", () => ({ matchPlaceOf: async () => ["Cup", "Open"] }));
vi.mock("@/server/usecases/entrants", () => ({ getEntrant: async (_auth: unknown, id: string) => ({ id, display_name: id === "H" ? "Westbrook" : "Eastfield", kind: "team", members: [] }) }));
vi.mock("@/server/usecases/fixtures", async (orig) => ({
  ...(await orig<typeof import("@/server/usecases/fixtures")>()),
  loadFixturePadCfg: async () => ({ cfg: match.cfg, stageKind: "ladder", rulesVersion: 0, americanoTiming: null }),
  getFixtureState: async (auth: unknown) => (match.readAs.push(["state", auth]), match.state),
  listEvents: async (auth: unknown) => (match.readAs.push(["entries", auth]), match.events),
  fixtureFormatLines: async () => new Map(),
  getLineup: async () => ({ slots: [] }),
}));

afterEach(() => vi.unstubAllGlobals());

function find(node: ReactNode, type: unknown): ReactElement | null {
  if (Array.isArray(node)) return node.map((one) => find(one, type)).find((one) => one !== null) ?? null;
  if (!isValidElement<{ children?: ReactNode }>(node)) return null;
  return node.type === type ? node : find(node.props.children, type);
}

/** The match as the server reads it: 3-1, and which of its events a player's report wrote. */
function reported(sport: string, span: "a report" | "nobody's report") {
  const found = builtinModules.find(({ key }) => key === sport)!;
  const cfg = found.configSchema.parse(Object.values(found.variants)[0]);
  const score = finalScoreEvents(sport, cfg, { kind: "totals", home: 3, away: 1 }, { home: "H", away: "A" });
  if (!score.ok) throw new Error(score.reason);
  const events = score.events.map(({ type, payload }, i): EventOut => ({
    id: `e${i + 1}`, seq: i + 1, type, payload, recorded_at: "2026-12-29T10:00:00.000Z", recorded_by: "user-1", voids_event_id: null, device_link_id: null, replaces_event_id: null,
  }));
  const state: FixtureStateOut = {
    fixture_id: "f1", status: "decided", last_seq: events.length, summary: { headline: "3 — 1" }, state: { phase: "post" }, outcome: { kind: "win", winner: "H" },
    home_entrant_id: "H", away_entrant_id: "A", ...(span === "a report" && { reported_span: { from: 1, to: events.length, stands: true } }),
  };
  Object.assign(match, { sport, cfg, version: found.version, state, events, readAs: [] });
  return { state, events };
}

/** What the page puts on the screen: the props of the pad's component, and of the scoring pad inside it. */
async function opened() {
  const page = find(await ScorePadPage({ params: Promise.resolve({ token: "dl_test" }) }), DeviceScorePad);
  expect(page, "premise: the page has the pad").not.toBeNull();
  const props = page!.props as Parameters<typeof DeviceScorePad>[0];
  const pad = renderIsland(DeviceScorePad, props).tree().find((el) => el.type === ScorePad);
  expect(pad, "premise: the scoring pad is on it").toBeDefined();
  return { props, reportedSpan: propsOf(pad!).reportedSpan as ReportedMatch | undefined };
}

it.each(["football", "hockey", "icehockey"])("%s: the pad is told which events the report made up, and of the list the start alone is left", async (sport) => {
  const { state, events } = reported(sport, "a report");
  const { props, reportedSpan } = await opened();
  expect(reportedSpan).toEqual({ from: 1, to: events.length, stands: true });
  expect(events.length, "premise: four goals and the whistles besides the start").toBeGreaterThan(5);
  expect(knownEvents(sport, reportedSpan!, props.initialEvents).map(({ type }) => type)).toEqual(["core.start"]);
  expect(props.initialState, "all the state that was read, as this link's own later reads have it").toEqual(state);
});

it("the state and the entries are read as the link, as the link's own later reads are, and not as the organiser who made it", async () => {
  reported("hockey", "a report");
  await opened();
  const asTheLink = { orgId: "org-1", via: "device_link", role: null, keyId: null, deviceLinkId: "link-1", deviceLinkFromScreen: false, userId: "user-1" };
  expect(match.readAs).toEqual([["state", asTheLink], ["entries", asTheLink]]);
});

it("a match nobody reported: every event is somebody's", async () => {
  const { state } = reported("hockey", "nobody's report");
  const { props, reportedSpan } = await opened();
  expect(reportedSpan).toBeUndefined();
  expect(props.initialState).toEqual(state);
});
