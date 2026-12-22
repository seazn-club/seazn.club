import "server-only";
// The Directory's Clubs & Teams lists: one page of an organisation's clubs, or of its teams, searched in the database. Not `listClubs` and
// `listTeams`: those answer everything at once, for the public API and the pickers.
import { withTenant } from "@/lib/db";
import { likePattern } from "@/lib/like-pattern";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { ClubWithMeta } from "@/server/usecases/clubs";
import { teamListColumns, type TeamListRow } from "@/server/usecases/teams";

export interface ConsoleListQuery {
  /** Part of a name or a short name, any capitalisation, matched literally. Blank is no filter. */
  q: string;
  /** 1-based. A page past the end shows the last one. */
  page: number;
  per: number;
}

export interface ConsoleListPage<T> {
  items: T[];
  /** Everything that matches, on every page. */
  total: number;
  /** The page actually shown. */
  page: number;
  /** At least 1: nothing at all is one empty page. */
  pages: number;
}

/** Counted on its own, not `count(*) over ()`: a window count comes back on the rows, so a page past the end would have no total to clamp by. */
async function pageOf<T>(
  query: ConsoleListQuery,
  count: PromiseLike<{ total: number }[]>,
  read: (limit: number, offset: number) => PromiseLike<T[]>,
): Promise<ConsoleListPage<T>> {
  const total = (await count)[0]!.total;
  const pages = Math.max(1, Math.ceil(total / query.per));
  const page = Math.min(query.page, pages);
  return { items: await read(query.per, (page - 1) * query.per), total, page, pages };
}

export async function listClubsForConsole(auth: AuthCtx, query: ConsoleListQuery): Promise<ConsoleListPage<ClubWithMeta>> {
  const text = query.q.trim();
  return withTenant(auth.orgId, (tx) => {
    const matching = tx`
      c.org_id = ${auth.orgId}
      ${text ? tx`and (c.name ilike ${likePattern(text)} escape '\\' or c.short_name ilike ${likePattern(text)} escape '\\')` : tx``}`;
    return pageOf(
      query,
      tx<{ total: number }[]>`select count(*)::int as total from clubs c where ${matching}`,
      (limit, offset) => tx<ClubWithMeta[]>`
        select c.id, c.name, c.short_name, c.logo_path, c.colors, c.external_ref,
               c.slug, c.home_ground, c.website, c.notes, c.created_at,
               (select count(*)::int from teams t where t.club_id = c.id) as team_count,
               (select cc.full_name from club_contacts cc
                 where cc.club_id = c.id and cc.is_primary limit 1) as primary_contact
        from clubs c where ${matching}
        order by lower(c.name), c.id
        limit ${limit} offset ${offset}`,
    );
  });
}

/** `unattached`: only the teams that are in no club. */
export async function listTeamsForConsole(
  auth: AuthCtx,
  query: ConsoleListQuery & { unattached: boolean },
): Promise<ConsoleListPage<TeamListRow>> {
  const text = query.q.trim();
  return withTenant(auth.orgId, (tx) => {
    // `team_display_v` does not apply the row security of `teams`, so without this `org_id` it answers every organisation's teams.
    const matching = tx`
      v.org_id = ${auth.orgId}
      ${query.unattached ? tx`and v.club_id is null` : tx``}
      ${text ? tx`and (v.name ilike ${likePattern(text)} escape '\\' or v.short_name ilike ${likePattern(text)} escape '\\')` : tx``}`;
    return pageOf(
      query,
      tx<{ total: number }[]>`select count(*)::int as total from team_display_v v where ${matching}`,
      (limit, offset) => tx<TeamListRow[]>`
        select ${teamListColumns(tx)}
        from team_display_v v where ${matching}
        order by lower(v.name), v.team_id
        limit ${limit} offset ${offset}`,
    );
  });
}

/** Whether the organisation has any club or team at all. An empty list alone cannot tell: it is one of three. */
export async function hasClubsOrTeams(auth: AuthCtx): Promise<boolean> {
  const [row] = await withTenant(auth.orgId, (tx) => tx<{ any: boolean }[]>`
    select exists (select 1 from clubs) or exists (select 1 from teams) as any`);
  return row!.any;
}
