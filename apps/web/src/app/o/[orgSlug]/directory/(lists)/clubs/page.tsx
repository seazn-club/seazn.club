export const dynamic = "force-dynamic";
// The Directory's clubs and teams, a page at a time: clubs, every team, or the teams in no club, as the address says (lib/clubs-list.ts).
import { ClubsTeamsList } from "@/components/v2/clubs-teams-list";
import { clubsQueryOf } from "@/lib/clubs-list";
import { orgPlanKey } from "@/lib/entitlements";
import { searchOf } from "@/lib/routes";
import { viewerPlanFrom } from "@/lib/viewer-plan";
import { requireOrgPage } from "@/server/page-auth";
import { listClubs } from "@/server/usecases/clubs";
import { clubsAndTeamsTotals, listClubsForConsole, listTeamsForConsole } from "@/server/usecases/clubs-teams-list";

const NONE = { items: [] };

export default async function DirectoryClubsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug } = await params;
  const sp = await searchParams;
  const { auth, canEdit } = await requireOrgPage(orgSlug, { tail: "/directory/clubs", search: searchOf(sp) });
  const { show, ...asked } = clubsQueryOf(sp);
  const ofClubs = show === "clubs";
  const [totals, planKey, clubs, teams] = await Promise.all([
    clubsAndTeamsTotals(auth),
    orgPlanKey(auth.orgId),
    ofClubs ? listClubsForConsole(auth, asked) : null,
    ofClubs ? null : listTeamsForConsole(auth, { ...asked, unattached: show === "unattached" }),
  ]);
  const joinable = canEdit && teams?.items.some((team) => team.club_id === null) ? await listClubs(auth) : [];
  const { total, page, pages } = (clubs ?? teams)!;
  return (
    <ClubsTeamsList
      clubs={(clubs ?? NONE).items.map((c) => ({
        id: c.id,
        name: c.name,
        short_name: c.short_name,
        logo_path: c.logo_path,
        team_count: c.team_count,
        member_count: c.member_count,
        contact: c.contact,
      }))}
      teams={(teams ?? NONE).items.map((team) => ({
        id: team.id,
        name: team.name,
        short_name: team.short_name,
        club: team.club_id === null ? null : { id: team.club_id, name: team.club_name! },
        logo_path: team.logo_path,
        squad_count: team.squad_count,
      }))}
      joinable={joinable.map((c) => ({ id: c.id, name: c.name }))}
      storageBase={`${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""}/storage/v1/object/public/assets`}
      canEdit={canEdit}
      viewerPlan={viewerPlanFrom(planKey)}
      list={{ orgSlug, query: { ...asked, show, page }, total, pages, totals }}
    />
  );
}
