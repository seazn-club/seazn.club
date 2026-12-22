export const dynamic = "force-dynamic";
// The Directory's clubs and teams, a page at a time: clubs, every team, or the teams in no club, as the address says (lib/clubs-list.ts).
import { ClubsTeamsList } from "@/components/v2/clubs-teams-list";
import { clubsQueryOf } from "@/lib/clubs-list";
import { orgPlanKey } from "@/lib/entitlements";
import { getDictionary, t } from "@/lib/i18n";
import { resolveLocale } from "@/lib/resolve-locale";
import { searchOf } from "@/lib/routes";
import { viewerPlanFrom } from "@/lib/viewer-plan";
import { requireOrgPage } from "@/server/page-auth";
import { listClubs } from "@/server/usecases/clubs";
import { hasClubsOrTeams, listClubsForConsole, listTeamsForConsole } from "@/server/usecases/clubs-teams-list";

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
  const ui = await getDictionary(await resolveLocale(), "ui");
  const viewerPlan = viewerPlanFrom(await orgPlanKey(auth.orgId));
  const { show, ...asked } = clubsQueryOf(sp);
  const ofClubs = show === "clubs";
  const clubs = ofClubs ? await listClubsForConsole(auth, asked) : null;
  const teams = ofClubs ? null : await listTeamsForConsole(auth, { ...asked, unattached: show === "unattached" });
  const joinable = canEdit && teams?.items.some((team) => team.club_id === null) ? await listClubs(auth) : [];
  const { total, page, pages } = (clubs ?? teams)!;
  const nothingYet = total === 0 && asked.q === "" && !(await hasClubsOrTeams(auth));
  return (
    <div className="space-y-4">
      <p className="max-w-xl text-sm text-slate-500">{t(ui, "directory.clubs.desc")}</p>
      <ClubsTeamsList
        clubs={(clubs ?? NONE).items.map((c) => ({
          id: c.id,
          name: c.name,
          short_name: c.short_name,
          logo_path: c.logo_path,
          team_count: c.team_count,
          primary_contact: c.primary_contact,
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
        viewerPlan={viewerPlan}
        list={{ orgSlug, query: { ...asked, show, page }, total, pages, nothingYet }}
      />
    </div>
  );
}
