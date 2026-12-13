import "server-only";
// The hall TV channel's one read: what a venue screen shows, whichever address it is on.
//
// THREE ADDRESSES, ONE SHAPE. They differ only in who may see what:
//   * `signedInChannel`, the organiser's own screen: the caller's organisation (another's is 404), every division that is not
//     archived (a division's own address shows it even when archived, as the signed-in board does), English and round codes;
//   * `publicChannel`, Present on the public site: whatever the public reads answer (visibility, consent and redaction are
//     theirs), and no sponsor strip;
//   * `tvChannel`, a slideshow link (`/tv/{code}`): the code is resolved on EVERY read; only ticked divisions that are not
//     archived (a link may show a private competition); Up next holds today's matches in the venue's zone; the language asked for.
// A division still in setup goes on none of them (`./on-air.ts`: one rule, applied where each address lists its divisions). An
// address that is left with no division, or a division's own address while it is in setup, is still on air and holds.
// Names are masked by each division's own policy at all three. Nothing here carries a QR code or a scoring link.
//
// COST. A warm read is a fixed handful of queries (the link and its ticks, the competition, the divisions, their days, the frame
// and its sponsors) plus the matches in play. A deck build costs its own reads, per division. A read asks for all its divisions at
// once; every organiser build, a cold one or the rebuild behind a stale answer, waits in ONE queue for the whole process, two at
// a time, and is shared between screens (`./deck-queue.ts`). So a cold channel also waits behind whatever is already queued.
//
// ONE DIVISION'S FAULT IS ITS OWN. A deck that cannot be built is left off that read, logged, and not stored; the rest air, and
// its matches in play are still listed.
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
import { log } from "@/server/logger";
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
import { deckTicket, queuedBuild } from "./deck-queue";
import { isOnAir } from "./on-air";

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

/** The division is read when its build runs, not taken from the asker: a build can wait its turn, and the screen that shares it
 *  may have listed a newer row. One since deleted is no deck. */
async function buildDeck(orgId: string, divisionId: string, opts: ReturnType<typeof deckOptions>): Promise<DivisionDeck> {
  const [division] = await withTenant(
    orgId,
    (tx) => tx<DivisionRef[]>`select id, name, sport_key, status from divisions where id = ${divisionId}`,
  );
  if (!division) throw new HttpError(404, "division not found");
  return organiserDeck({ orgId }, division, opts);
}

const leftOff = (err: unknown, divisionId: string): void =>
  log.warn({ err, divisionId }, "tv channel: a division's deck could not be built; it is left off this read");

async function organiserDecks(
  org: { id: string; slug: string },
  divisions: readonly DivisionRef[],
  today: TvToday,
  source: DeckSource,
  locale: Locale,
): Promise<DivisionDeck[]> {
  // All asked for at once: the queue sets how many are built at a time.
  const decks = await Promise.all(
    divisions.map(async ({ id }) => {
      const opts = deckOptions(source, locale, today, id);
      const dayKey = today.dayKey(id);
      // Taken here, as late as it can be: a build already running by now may predate a write this read must see.
      const askedAt = deckTicket();
      const cached = unstable_cache(
        () => queuedBuild(`${id}|${source}|${locale}|${dayKey}`, askedAt, () => buildDeck(org.id, id, opts)),
        ["tv-channel-deck-v1", id, source, locale, dayKey],
        { tags: [divisionTag(id), orgTag(org.slug)], revalidate: DECK_SECONDS },
      );
      try {
        return await cached();
      } catch (err) {
        leftOff(err, id);
        return null;
      }
    }),
  );
  return decks.filter((deck): deck is DivisionDeck => deck !== null);
}

export async function signedInChannel(
  auth: AuthCtx,
  target: { competitionId: string; divisionId?: string },
  now: Date = new Date(),
): Promise<ChannelData> {
  const competition = await getCompetition(auth, target.competitionId);
  const listed = await listDivisions(auth, competition.id, { includeArchived: target.divisionId !== undefined });
  const asked = target.divisionId === undefined ? listed : listed.filter((d) => d.id === target.divisionId);
  if (target.divisionId !== undefined && asked.length === 0) throw new HttpError(404, "division not found");
  // After the 404 above, which is about whether the division exists: one in setup exists, and its address holds.
  const shown = asked.filter(isOnAir);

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
  const found = read.filter((page): page is PublicDivisionData => page !== null);
  if (divisionSlug !== undefined && found.length === 0) return null;
  // After the null above, which is about whether the division exists: one in setup exists, and its address holds.
  const pages = found.filter((page) => isOnAir(page.division));

  const locale = toLocale(shell.org.default_locale);
  // What the public read returned is what may be shown: the live list is narrowed to these.
  const fixtureIds = pages.flatMap((page) => page.fixtures.map((f) => f.id));
  const finishedAt = await finishTimesOf(fixtureIds);
  const divisions: DivisionDeck[] = [];
  for (const page of pages) {
    try {
      divisions.push(await publicDeck(page, { locale, finishedAt }));
    } catch (err) {
      leftOff(err, page.division.id);
    }
  }
  return {
    state: "on_air",
    locale,
    competitionId: shell.competition.id,
    competitionName: shell.competition.name,
    crestUrl: shell.org.logo,
    themeStyle: styleOf(publicThemeStyleChain(shell.competition.branding, shell.org.branding)),
    sponsors: [],
    divisions,
    live: (
      await liveCourtMatches(
        {
          orgId: shell.org.id,
          competitionId: shell.competition.id,
          divisionIds: pages.map((page) => page.division.id),
          fixtureIds: new Set(fixtureIds),
        },
        now,
      )
    ).map(withoutTime),
    generatedAt: now.toISOString(),
    nextRefreshAt: null,
  };
}

/** The public screen draws no running time of any kind (`matchTime` false), so none rides its payload either: the read describes a
 *  match as a court screen does, and a page that is cached and read by anyone has no use for the match's clock. */
const withoutTime = (live: ChannelLive): ChannelLive => ({ ...live, match: { ...live.match, elapsed: null, clock: null } });

/** The channel of a link that opens nothing: none of the organisation's data. A FRESH object each time, as the court's and the wall's
 *  neutral views are (`court-view.ts`), so a caller that adds a field never changes the next caller's answer. `generatedAt` is the
 *  caller's: the TV link's own read dates it, the poll's neutral JSON (`view-endpoint.ts`) holds no time at all. */
export const unavailableChannel = (locale: Locale, generatedAt: string): ChannelData => ({
  state: "unavailable",
  locale,
  competitionId: "",
  competitionName: "",
  crestUrl: null,
  themeStyle: null,
  sponsors: [],
  divisions: [],
  live: [],
  generatedAt,
  nextRefreshAt: null,
});

export async function tvChannel(link: TvLink, opts: { locale: Locale }, now: Date = new Date()): Promise<ChannelData> {
  const { locale } = opts;
  const unavailable = (): ChannelData => unavailableChannel(locale, now.toISOString());
  // The code is the credential, so it is asked again on every read, and only the row it opens is used. (`slideshowDivisionIds`
  // answers a revoked row too.)
  const current = await resolveTvCode(link.code);
  if (current === null || current.kind !== "slideshow" || current.competitionId === null) return unavailable();
  // The link is re-checked on every read: the competition must belong to the link's own organisation, and an archived one opens nothing.
  const [competition] = await sql<{ id: string; name: string; branding: unknown; org_slug: string; timezone: string | null }[]>`
    select c.id, c.name, c.branding, o.slug as org_slug, o.timezone
      from competitions c join organizations o on o.id = c.org_id
     where c.id = ${current.competitionId} and c.org_id = ${current.orgId} and c.status <> 'archived'`;
  if (!competition) return unavailable();

  const { ticks, listed } = await withTenant(current.orgId, async (tx) => ({
    ticks: await slideshowDivisionIds(tx, current.id),
    listed: await tx<DivisionRef[]>`
      select id, name, sport_key, status from divisions
       where competition_id = ${competition.id} and archived_at is null
       order by created_at, id`,
  }));
  const published = listed.filter(isOnAir);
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
