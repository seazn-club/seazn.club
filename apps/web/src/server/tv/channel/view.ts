import "server-only";
// The hall TV channel's one read: what a venue screen shows, whichever address it is on.
//
// THREE ADDRESSES, ONE SHAPE. They differ only in who may see what:
//   * `signedInChannel`, the organiser's own screen: the caller's organisation (another's is 404), every division that is not
//     archived (a division's own address shows it even when archived, as the signed-in board does), English and round codes;
//   * `publicChannel`, Present on the public site: whatever the public reads answer (visibility, consent and redaction are
//     theirs), and no sponsor strip;
//   * `tvChannel`, a slideshow link (`/tv/{code}`): the code is resolved on EVERY read; only ticked divisions that are neither
//     in setup nor archived (a link may show a private competition); Up next holds today's matches in the venue's zone; the
//     language asked for.
// Names are masked by each division's own policy at all three. Nothing here carries a QR code or a scoring link.
//
// COST. A warm read is a fixed handful of queries (the link and its ticks, the competition, the divisions, their days, the frame
// and its sponsors) plus the matches in play; a cold deck costs its own reads, per division, one division at a time.
//
// WHAT IS CACHED. Only the decks of the signed-in and TV addresses: 30 s per division, source, language and venue day, so a
// stored Up next never survives the venue's midnight. Writes of a division expire its tag (a result, an undo, a name-policy or
// consent change), and the organisation's tag catches a division's rename, which fires that one alone. The link, the ticks, the
// matches in play, the frame and the sponsors are read every time. Public decks are built from the public read, which is cached
// already.
//
// `getStandings` writes a missing table snapshot; through a TV code that is the same lazy write the board makes today, and only
// for a ticked, published division.
import { unstable_cache } from "next/cache";
import type { CSSProperties } from "react";
import { sql, withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { DEFAULT_LOCALE, toLocale, type Locale } from "@/lib/i18n-constants";
import { publicThemeStyleChain } from "@/lib/public-theme";
import type { AuthCtx } from "@/server/api-v1/auth";
import { divisionTag, orgTag } from "@/server/public-site/cache-tags";
import { getPublicCompetition, getPublicDivision } from "@/server/public-site/data";
import { readEveryPublicDivision } from "@/server/public-site/read-every-division";
import { orgBoardChrome, type DivisionSlideOptions } from "@/server/slideshow-data";
import { getCompetition } from "@/server/usecases/competitions";
import { listDivisions } from "@/server/usecases/divisions";
import { resolveSponsors, type ResolvedSponsor } from "@/server/usecases/sponsors";
import { liveCourtMatches, tvTodayOf, type ChannelLive, type TvToday } from "../court-view";
import { resolveTvCode, slideshowDivisionIds, type TvLink } from "../links";
import { finishTimesOf, organiserDeck, publicDeck, type DivisionDeck, type PublicDivisionData } from "./deck";

export interface ChannelData {
  /** `unavailable`: a TV link that opens nothing. It carries none of the organisation's data. */
  state: "on_air" | "unavailable";
  locale: Locale;
  competitionId: string;
  competitionName: string;
  crestUrl: string | null;
  themeStyle: Record<string, string> | null;
  sponsors: ResolvedSponsor[];
  /** In the competition's own order (`created_at, id`). */
  divisions: DivisionDeck[];
  /** Every match in play of those divisions, in start order. A deck's own `live` slides are as old as the deck. */
  live: ChannelLive[];
  generatedAt: string;
  /** When this answer next changes by the clock alone (the venue's midnight); null where nothing is day-gated. */
  nextRefreshAt: string | null;
}

const DECK_SECONDS = 30;

type Frame = Pick<ChannelData, "crestUrl" | "themeStyle" | "sponsors">;
type DivisionRef = Parameters<typeof organiserDeck>[1];
type DeckSource = "signed-in" | "tv";

const styleOf = (style: CSSProperties | undefined): Record<string, string> | null =>
  style === undefined ? null : (style as Record<string, string>);

/** The crest, colour and sponsor strip of an organiser's screen, under the plan rules the signed-in board has. */
async function organiserFrame(orgId: string, competitionId: string, competitionBranding: unknown): Promise<Frame> {
  const [chrome, sponsors] = await Promise.all([orgBoardChrome({ orgId }), resolveSponsors(orgId, competitionId)]);
  return {
    crestUrl: chrome.logo,
    themeStyle: styleOf(publicThemeStyleChain(chrome.themed ? competitionBranding : null, chrome.branding)),
    sponsors,
  };
}

/** What a TV link's deck says differently: the language asked for, round names, and only today's matches up next. */
function deckOptions(source: DeckSource, locale: Locale, today: TvToday, divisionId: string): DivisionSlideOptions & { timeZone: string } {
  const timeZone = today.timeZone(divisionId);
  if (source === "signed-in") return { timeZone };
  return {
    timeZone,
    locale,
    roundNames: true,
    upNextOnly: (f) => f.scheduled_at !== null && today.isToday(divisionId, new Date(f.scheduled_at)),
  };
}

async function organiserDecks(
  org: { id: string; slug: string },
  divisions: readonly DivisionRef[],
  today: TvToday,
  source: DeckSource,
  locale: Locale,
): Promise<DivisionDeck[]> {
  const decks: DivisionDeck[] = [];
  // One division at a time: a cold twelve-division channel must not take twelve pooled connections at once.
  for (const division of divisions) {
    const opts = deckOptions(source, locale, today, division.id);
    const cached = unstable_cache(
      () => organiserDeck({ orgId: org.id }, division, opts),
      ["tv-channel-deck-v1", division.id, source, locale, today.dayKey(division.id)],
      { tags: [divisionTag(division.id), orgTag(org.slug)], revalidate: DECK_SECONDS },
    );
    decks.push(await cached());
  }
  return decks;
}

export async function signedInChannel(
  auth: AuthCtx,
  target: { competitionId: string; divisionId?: string },
  now: Date = new Date(),
): Promise<ChannelData> {
  const competition = await getCompetition(auth, target.competitionId);
  const listed = await listDivisions(auth, competition.id, { includeArchived: target.divisionId !== undefined });
  const shown = target.divisionId === undefined ? listed : listed.filter((d) => d.id === target.divisionId);
  if (target.divisionId !== undefined && shown.length === 0) throw new HttpError(404, "division not found");

  const [org] = await sql<{ slug: string; timezone: string | null }[]>`
    select slug, timezone from organizations where id = ${auth.orgId}`;
  const today = await tvTodayOf(competition.id, org!.timezone, now);
  return {
    state: "on_air",
    locale: DEFAULT_LOCALE,
    competitionId: competition.id,
    competitionName: competition.name,
    ...(await organiserFrame(auth.orgId, competition.id, competition.branding)),
    divisions: await organiserDecks({ id: auth.orgId, slug: org!.slug }, shown, today, "signed-in", DEFAULT_LOCALE),
    live: await liveCourtMatches({ orgId: auth.orgId, competitionId: competition.id, divisionIds: shown.map((d) => d.id) }, now),
    generatedAt: now.toISOString(),
    nextRefreshAt: null,
  };
}

/** Null for anything the public site does not show: a private or unknown competition, or an unknown division of it. */
export async function publicChannel(
  target: { orgSlug: string; competitionSlug: string; divisionSlug?: string },
  now: Date = new Date(),
): Promise<ChannelData | null> {
  const { orgSlug, competitionSlug, divisionSlug } = target;
  const shell = await getPublicCompetition(orgSlug, competitionSlug);
  if (shell === null) return null;
  const read =
    divisionSlug === undefined
      ? await readEveryPublicDivision(orgSlug, competitionSlug, shell.divisions)
      : [await getPublicDivision(orgSlug, competitionSlug, divisionSlug)];
  const pages = read.filter((page): page is PublicDivisionData => page !== null);
  if (divisionSlug !== undefined && pages.length === 0) return null;

  const locale = toLocale(shell.org.default_locale);
  // What the public read returned is what may be shown: the live list is narrowed to these.
  const fixtureIds = pages.flatMap((page) => page.fixtures.map((f) => f.id));
  const finishedAt = await finishTimesOf(fixtureIds);
  const divisions: DivisionDeck[] = [];
  for (const page of pages) divisions.push(await publicDeck(page, { locale, finishedAt }));
  return {
    state: "on_air",
    locale,
    competitionId: shell.competition.id,
    competitionName: shell.competition.name,
    crestUrl: shell.org.logo,
    themeStyle: styleOf(publicThemeStyleChain(shell.competition.branding, shell.org.branding)),
    sponsors: [],
    divisions,
    live: await liveCourtMatches(
      {
        orgId: shell.org.id,
        competitionId: shell.competition.id,
        divisionIds: pages.map((page) => page.division.id),
        fixtureIds: new Set(fixtureIds),
      },
      now,
    ),
    generatedAt: now.toISOString(),
    nextRefreshAt: null,
  };
}

export async function tvChannel(link: TvLink, opts: { locale: Locale }, now: Date = new Date()): Promise<ChannelData> {
  const { locale } = opts;
  // A fresh object each time, as the court's door answers: nothing of the organisation, whatever was wrong.
  const unavailable = (): ChannelData => ({
    state: "unavailable",
    locale,
    competitionId: "",
    competitionName: "",
    crestUrl: null,
    themeStyle: null,
    sponsors: [],
    divisions: [],
    live: [],
    generatedAt: now.toISOString(),
    nextRefreshAt: null,
  });
  // The code is the credential, so it is asked again on every read, and only the row it opens is used. (`slideshowDivisionIds`
  // answers a revoked row too.)
  const current = await resolveTvCode(link.code);
  if (current === null || current.kind !== "slideshow" || current.competitionId === null) return unavailable();
  // The organisation pin: nothing in the schema holds a link's competition to the link's own organisation.
  const [competition] = await sql<{ id: string; name: string; branding: unknown; org_slug: string; timezone: string | null }[]>`
    select c.id, c.name, c.branding, o.slug as org_slug, o.timezone
      from competitions c join organizations o on o.id = c.org_id
     where c.id = ${current.competitionId} and c.org_id = ${current.orgId} and c.status <> 'archived'`;
  if (!competition) return unavailable();

  const { ticks, published } = await withTenant(current.orgId, async (tx) => ({
    ticks: await slideshowDivisionIds(tx, current.id),
    published: await tx<DivisionRef[]>`
      select id, name, sport_key, status from divisions
       where competition_id = ${competition.id} and archived_at is null and status <> 'setup'
       order by created_at, id`,
  }));
  // Null is every division. A stored choice may name one since archived or deleted: what is left of it is the answer, and
  // nothing left is no division, never all of them.
  const shown = ticks === null ? published : published.filter((d) => ticks.includes(d.id));
  const divisionIds = shown.map((d) => d.id);

  const today = await tvTodayOf(competition.id, competition.timezone, now);
  return {
    state: "on_air",
    locale,
    competitionId: competition.id,
    competitionName: competition.name,
    ...(await organiserFrame(current.orgId, competition.id, competition.branding)),
    divisions: await organiserDecks({ id: current.orgId, slug: competition.org_slug }, shown, today, "tv", locale),
    live: await liveCourtMatches({ orgId: current.orgId, competitionId: competition.id, divisionIds }, now),
    generatedAt: now.toISOString(),
    nextRefreshAt: today.rollsAt(divisionIds),
  };
}
