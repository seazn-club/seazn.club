import "server-only";
// The Directory's landing page and its menu: how many of each thing the organisation has, what is waiting for someone, and one search over
// all of it. Every figure stands beside a link to a list, so each is read from the list's own usecase and cannot disagree with it.
//
// Nothing here opens a transaction round these reads: each usecase opens its own, and one inside another could wait for a connection that
// the outer one holds.
import { withTenant } from "@/lib/db";
import { listSearchOf } from "@/lib/paged-list";
import type { DirectorySection } from "@/lib/routes";
import { visibleVenues } from "@/lib/venue-list";
import type { AuthCtx } from "@/server/api-v1/auth";
import { clubsAndTeamsTotals, listClubsForConsole, listTeamsForConsole } from "./clubs-teams-list";
import { listOfficialsPage } from "./officials-console";
import { waitingDuplicates } from "./person-duplicates";
import { listPersonsForConsole } from "./persons";
import { listVenues } from "./venues";

export interface DirectorySummary {
  players: number;
  clubs: number;
  teams: number;
  officials: number;
  /** Archived venues are not counted, and neither are archived courts below. */
  venues: number;
  attention: {
    /** Pairs of records that may be one person. */
    duplicates: number;
    /** Courts whose week is empty, which the scheduler has open all day. */
    courtsWithoutHours: number;
    /** Officials whose invite is open: sent, and neither accepted, taken back nor run out. */
    invitesPending: number;
  };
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

const ANYONE = { clubId: null, addedRecently: false } as const;
const ANY_OFFICIAL = { role: null, notInvited: false, freeOn: null } as const;

export async function directorySummary(auth: AuthCtx): Promise<DirectorySummary> {
  // One row is the least a list reads; only its total is wanted.
  const count = { q: "", page: 1, per: 1 };
  const [players, { clubs, teams }, officials, venues, { pairs }, invitesPending] = await Promise.all([
    listPersonsForConsole(auth, { ...count, ...ANYONE }),
    clubsAndTeamsTotals(auth),
    listOfficialsPage(auth, { ...count, ...ANY_OFFICIAL }),
    listVenues(auth),
    waitingDuplicates(auth),
    openInvites(auth),
  ]);
  return {
    players: players.total,
    clubs,
    teams,
    officials: officials.total,
    venues: venues.length,
    attention: {
      duplicates: pairs,
      courtsWithoutHours: venues.flatMap((venue) => venue.courts).filter((court) => court.hours.length === 0).length,
      invitesPending,
    },
  };
}

/** The officials the Officials list calls Invited: no login, and an open invite. The list has no filter for them, so they are counted here;
 *  the test holds this to the list's own rows. */
async function openInvites(auth: AuthCtx): Promise<number> {
  const [row] = await withTenant(auth.orgId, (tx) => tx<{ open: number }[]>`
    select count(*)::int as open
      from officials o join persons p on p.id = o.person_id
     where o.org_id = ${auth.orgId} and p.user_id is null
       and exists (select 1 from person_claims pc
                    where pc.person_id = p.id and pc.claimed_at is null and pc.revoked_at is null and pc.expires_at > now())`);
  return row!.open;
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
    listPersonsForConsole(auth, { ...first, ...ANYONE }),
    listClubsForConsole(auth, first),
    listTeamsForConsole(auth, { ...first, unattached: false }),
    listOfficialsPage(auth, { ...first, ...ANY_OFFICIAL }),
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
