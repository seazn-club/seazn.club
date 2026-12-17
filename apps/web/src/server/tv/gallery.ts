import "server-only";
// The staff TV design gallery's choices and sample data (hall TV court screens, Task 11; `/admin/tv-gallery`). The sports are the
// ONE design table's (`DESIGN_BY_SPORT`), so a design added there appears on the page with no page edit. Only the sport asked for is
// drawn, so only its match is folded. A live sample is a real engine match (the overlay gallery's walk, `gallerySnapshots`), read as
// the court view reads one (`levelsOf`, the summary's per-side lines, the engine's server), and every frame is built by the screen's
// own `buildTvFrame`, so the gallery shows what a screen would be handed, never a hand-built frame.
import { DESIGN_BY_SPORT } from "@/components/tv/designs";
import { TV_STATES, type TvFrame, type TvLabels, type TvStandings, type TvState } from "@/components/tv/designs/types";
import { buildTvFrame } from "@/components/tv/core/build-tv-frame";
import { servingSide } from "@/lib/public-site";
import { countsTimeSinceStart } from "@/lib/sport-clock";
import { siteOrigin } from "@/lib/site-origin";
import { GALLERY_SIDES, gallerySnapshots } from "@/server/overlay/gallery-snapshots";
import { levelsOf, unavailableCourtView, type CourtMatch, type CourtView } from "./court-view";

/** Every sport with a row in the design table, in its order. */
export const tvGallerySports = (): string[] => Object.keys(DESIGN_BY_SPORT);

/** The page's two query values, each held to its list: anything else (junk, a repeat's second value, nothing) is the default. */
export function parseTvGallery(query: { sport?: string | undefined; state?: string | undefined }): { sport: string; state: TvState } {
  const sport = query.sport !== undefined && tvGallerySports().includes(query.sport) ? query.sport : "generic";
  const state = TV_STATES.find((s) => s === query.state) ?? "live";
  return { sport, state };
}

const MATCH_ID = "tv-gallery";

/** A scoring URL of a real one's length (so the symbol is as dense), which opens nothing. */
const sampleScoringUrl = (): string => `${siteOrigin()}/score/dl_${"sample".repeat(8).slice(0, 43)}`;

const SAMPLE_STANDINGS: TvStandings = {
  divisionName: "Division 1",
  pool: null,
  total: 4,
  rows: [
    { rank: "1", name: GALLERY_SIDES[0].name, played: "3", points: "9" },
    { rank: "2", name: GALLERY_SIDES[1].name, played: "3", points: "6" },
    { rank: "3", name: "Eastfield", played: "3", points: "3" },
    { rank: "4", name: "Mill Lane", played: "3", points: "0" },
  ],
};

const sides = (): CourtMatch["sides"] => [
  { name: GALLERY_SIDES[0].name, colour: null },
  { name: GALLERY_SIDES[1].name, colour: null },
];

function liveMatch(sportKey: string, now: number): CourtMatch {
  const data = gallerySnapshots(now, [sportKey])[sportKey]!.live;
  const line = (entrantId: string) => data.summary?.perSide?.find((p) => p.entrantId === entrantId)?.line ?? null;
  const [home, away] = [line("home"), line("away")];
  const serving = servingSide(data.summary) ?? data.serve?.side ?? null;
  return {
    fixtureId: MATCH_ID,
    divisionId: MATCH_ID,
    sides: sides(),
    serving: serving === "home" ? 0 : serving === "away" ? 1 : null,
    levels: levelsOf(data.summary),
    lines: home !== null && away !== null ? [home, away] : null,
    status: "in_play",
    elapsed: countsTimeSinceStart(sportKey) ? 872 : null,
    clock: null,
  };
}

const nextMatch = (): CourtMatch => ({
  fixtureId: MATCH_ID,
  divisionId: MATCH_ID,
  sides: sides(),
  serving: null,
  levels: null,
  lines: null,
  status: "scheduled",
  elapsed: null,
  clock: null,
});

/** The court view of one sample screen: the neutral view, filled in as the state needs. */
function sampleView(sportKey: string, state: TvState, now: number): CourtView {
  if (state === "unavailable") return unavailableCourtView();
  const view: CourtView = { ...unavailableCourtView(), state, sportKey, palette: { sportKey }, courtName: "Court 1" };
  if (state === "standings") return { ...view, standings: SAMPLE_STANDINGS };
  if (state === "upnext") return { ...view, match: nextMatch(), nextAt: "2026-01-01T14:50:00.000Z", timeZone: "UTC" };
  return { ...view, match: liveMatch(sportKey, now), scoringQr: { enabled: true, fixtureId: MATCH_ID } };
}

/** The frame the selected sample screen is drawn from. The live board carries a scoring QR (which takes room from the court); the
 *  others carry none. */
export function tvGalleryFrame(input: { sport: string; state: TvState; labels: TvLabels; locale: string; now?: number }): TvFrame {
  const view = sampleView(input.sport, input.state, input.now ?? Date.now());
  return buildTvFrame(
    view,
    { health: "live" },
    { scoringQr: { fixtureId: MATCH_ID, url: sampleScoringUrl() } },
    { labels: input.labels, locale: input.locale, sponsor: { name: "Sample Sponsor", logoUrl: null, colour: null } },
  );
}
