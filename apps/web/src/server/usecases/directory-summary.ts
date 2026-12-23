import "server-only";
// The Directory's landing page and its menu: how many of each thing the organisation has, what is waiting for someone, and one search over
// all of it. Every figure stands beside a link to a list, so each is read from the list's own usecase and cannot disagree with it.
//
// Nothing here opens a transaction round these reads: each usecase opens its own, and one inside another could wait for a connection that
// the outer one holds.
import { listSearchOf } from "@/lib/paged-list";
import type { DirectorySection } from "@/lib/routes";
import { isEditorRole } from "@/lib/types";
import { courtsWithoutHours } from "@/lib/venue-hours";
import { visibleVenues } from "@/lib/venue-list";
import type { AuthCtx } from "@/server/api-v1/auth";
import { clubsAndTeamsTotals, listClubsForConsole, listTeamsForConsole } from "./clubs-teams-list";
import { listOfficialsPage, officialsTotal } from "./officials-console";
import { waitingDuplicates } from "./person-duplicates";
import { listPersonsForConsole, personsTotal } from "./persons";
import { listVenues, venuesTotal } from "./venues";

export interface DirectoryCounts {
  players: number;
  clubs: number;
  teams: number;
  officials: number;
  /** Archived venues are not counted, and neither are archived courts below. */
  venues: number;
}

export interface DirectoryAttention {
  /** Pairs of records that may be one person. */
  duplicates: number;
  /** Courts whose week is empty, which the scheduler has open all day. */
  courtsWithoutHours: number;
  /** Officials with no login whose invite is open: sent, and neither accepted, taken back nor run out. */
  invitesPending: number;
}

export interface DirectorySummary extends DirectoryCounts {
  /** Null for a viewer, whose menu has no use for it. */
  attention: DirectoryAttention | null;
}

export interface DirectoryHit {
  id: string;
  name: string;
}

export interface DirectoryMatches {
  section: DirectorySection | "teams";
  /** The first few, in the list's own order. */
  items: DirectoryHit[];
  /** How many the list of the same words has. */
  total: number;
}

/** How many of each a search shows before it sends the reader to the list. */
const HITS = 5;

const ANYONE = { q: "", clubId: null, addedRecently: false } as const;
const ANY_OFFICIAL = { q: "", role: null, invited: null, freeOn: null } as const;

export async function directoryCounts(auth: AuthCtx): Promise<DirectoryCounts> {
  const [players, { clubs, teams }, officials, venues] = await Promise.all([
    personsTotal(auth, ANYONE),
    clubsAndTeamsTotals(auth),
    officialsTotal(auth, ANY_OFFICIAL),
    venuesTotal(auth),
  ]);
  return { players, clubs, teams, officials, venues };
}

export async function directoryAttention(auth: AuthCtx): Promise<DirectoryAttention> {
  const [{ pairs }, venues, invitesPending] = await Promise.all([
    waitingDuplicates(auth),
    listVenues(auth),
    officialsTotal(auth, { ...ANY_OFFICIAL, invited: "open" }),
  ]);
  return { duplicates: pairs, courtsWithoutHours: courtsWithoutHours(venues.flatMap((venue) => venue.courts)).length, invitesPending };
}

/** Both, for the menu. One after the other: each is several reads at once, and together they would want more connections than a server has. */
export async function directorySummary(auth: AuthCtx): Promise<DirectorySummary> {
  const counts = await directoryCounts(auth);
  return { ...counts, attention: isEditorRole(auth.role) ? await directoryAttention(auth) : null };
}

/**
 * The first five of each section whose name holds `q`, and how many more its list has. A section with none is there with a total of 0.
 * Nothing typed finds nothing at all.
 */
export async function searchDirectory(auth: AuthCtx, q: string): Promise<DirectoryMatches[]> {
  const words = listSearchOf({ q }).q;
  if (words === "") return [];
  const first = { q: words, page: 1, per: HITS };
  const [players, clubs, teams, officials, venues] = await Promise.all([
    listPersonsForConsole(auth, { ...ANYONE, ...first }),
    listClubsForConsole(auth, first),
    listTeamsForConsole(auth, { ...first, unattached: false }),
    listOfficialsPage(auth, { ...ANY_OFFICIAL, ...first }),
    listVenues(auth),
  ]);
  // The Venues list searches in the browser, by this same rule.
  const halls = visibleVenues(
    venues.map((v) => ({ id: v.id, name: v.name, archived: false, courts: v.courts.map((c) => ({ name: c.name, archived: false })) })),
    words,
    false,
  );
  const named = ({ id, name }: DirectoryHit): DirectoryHit => ({ id, name });
  return [
    { section: "players", items: players.items.map((p) => ({ id: p.id, name: p.full_name })), total: players.total },
    { section: "clubs", items: clubs.items.map(named), total: clubs.total },
    { section: "teams", items: teams.items.map(named), total: teams.total },
    { section: "officials", items: officials.items.map((o) => ({ id: o.id, name: o.display_name })), total: officials.total },
    { section: "venues", items: halls.slice(0, HITS).map(named), total: halls.length },
  ];
}
