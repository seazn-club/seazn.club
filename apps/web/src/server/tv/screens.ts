import "server-only";
// Hall TV court screens, plan Task 9: what the organiser's Screens panel reads, and the one scoping check its link routes make
// (spec docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md §5.3, §5.4).
//
//  - `listTvScreens` answers "which courts could this competition put a screen on, and which already have one?". A court is listed
//    when it holds one of the competition's matches (the same set the wall draws, `getWallView`: a match that is not cancelled, not a
//    bracket's bye or a double elimination's draw-dead line, of a division that is not archived) or when it already has a LIVE screen
//    link, so a screen is never stranded without a row to revoke it from. Not a day view: it lists a court whatever day its matches
//    are on, and it does not wait for a division to be published (the organiser sets screens up before the day; the screen itself
//    acts idle until then, `court-view.ts`'s publish gate). Each court's link is read back from the table, so the panel shows the
//    true switch state after a reload. It also answers the competition's one SLIDESHOW screen with its division ticks (null: all), and
//    the divisions those ticks choose from: every one that is not archived, oldest first (created, then id).
//  - `tvLinkOfCompetition` is the IDOR check the link routes run before they act on `[linkId]`: the link must be THIS competition's.
//    The link service takes a link id alone (RLS keeps it to the organisation), and the route's `[id]` is what the caller was
//    authorised against, so without this a manager could drive another competition's link through a competition they never opened.
// Both are managing doors: an owner or admin SESSION (`requireManager`, the link service's own rule), in that organisation's tenant.
import { withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { assertUuid, type AuthCtx } from "@/server/api-v1/auth";
import { byeLineSql, storedVoidLineSql } from "@/server/engine-db/system-bye-sql";
import { liveTvLinksOfCompetition, requireManager, slideshowDivisionIds, tvLinkInCompetition, type TvLink } from "./links";

export type TvScreenCourt = { courtId: string; courtName: string; venueName: string; link: TvLink | null };
export type TvScreens = {
  courts: TvScreenCourt[];
  wall: TvLink | null;
  slideshow: { link: TvLink; divisionIds: string[] | null } | null;
  divisions: { id: string; name: string }[]; // not archived, created_at then id
};

export async function listTvScreens(auth: AuthCtx, competitionId: string): Promise<TvScreens> {
  requireManager(auth);
  assertUuid(competitionId, "competition");
  return withTenant(auth.orgId, async (tx) => {
    const [competition] = await tx<{ id: string }[]>`select id from competitions where id = ${competitionId}`;
    if (!competition) throw new HttpError(404, "competition not found");
    const links = await liveTvLinksOfCompetition(tx, competitionId);
    const courts = await tx<{ id: string; name: string; venue_name: string }[]>`
      select ct.id, ct.name, v.name as venue_name
        from courts ct
        join venues v on v.id = ct.venue_id
       where ct.archived_at is null
         and (exists (select 1
                        from fixtures f
                        join divisions d on d.id = f.division_id and d.competition_id = ${competitionId} and d.archived_at is null
                       where f.court_id = ct.id
                         and f.status <> 'cancelled' and not ${byeLineSql(tx, "f")} and not ${storedVoidLineSql(tx, "f")})
              or exists (select 1
                           from tv_links l
                          where l.court_id = ct.id and l.competition_id = ${competitionId} and l.revoked_at is null))
       order by v.sort, v.name, ct.sort, ct.name, ct.id`;
    const linkOf = new Map<string, TvLink>();
    for (const l of links) if (l.kind === "court" && l.courtId !== null) linkOf.set(l.courtId, l);
    const show = links.find((l) => l.kind === "slideshow");
    const divisions = await tx<{ id: string; name: string }[]>`
      select id, name from divisions where competition_id = ${competitionId} and archived_at is null order by created_at, id`;
    return {
      courts: courts.map((c) => ({ courtId: c.id, courtName: c.name, venueName: c.venue_name, link: linkOf.get(c.id) ?? null })),
      wall: links.find((l) => l.kind === "wall") ?? null,
      slideshow: show === undefined ? null : { link: show, divisionIds: await slideshowDivisionIds(tx, show.id) },
      divisions: divisions.map((d) => ({ id: d.id, name: d.name })),
    };
  });
}

/** The link `linkId` of competition `competitionId`, live or already revoked (Revoke of a revoked link is a no-op, not a 404). 404,
 *  saying nothing more, for a link that is another competition's, another organisation's, a quick match's, malformed or unknown. */
export async function tvLinkOfCompetition(auth: AuthCtx, competitionId: string, linkId: string): Promise<TvLink> {
  requireManager(auth);
  assertUuid(competitionId, "competition");
  assertUuid(linkId, "tv link");
  const link = await withTenant(auth.orgId, (tx) => tvLinkInCompetition(tx, competitionId, linkId));
  if (link === null) throw new HttpError(404, "tv link not found");
  return link;
}
