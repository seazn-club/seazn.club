export const dynamic = "force-dynamic";
// The Directory's clubs and teams: parent clubs that group teams across divisions (Jul3/01).
import { ClubsTeamsList } from "@/components/v2/clubs-teams-list";
import { orgPlanKey } from "@/lib/entitlements";
import { getDictionary, t } from "@/lib/i18n";
import { resolveLocale } from "@/lib/resolve-locale";
import { searchOf } from "@/lib/routes";
import { viewerPlanFrom } from "@/lib/viewer-plan";
import { requireOrgPage } from "@/server/page-auth";
import { listClubsWithMeta } from "@/server/usecases/clubs";
import { listTeams } from "@/server/usecases/teams";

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
  const [clubs, teams] = await Promise.all([listClubsWithMeta(auth), listTeams(auth)]);
  const storageBase = `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""}/storage/v1/object/public/assets`;
  return (
    <div className="space-y-4">
      <p className="max-w-xl text-sm text-slate-500">{t(ui, "directory.clubs.desc")}</p>
      <ClubsTeamsList
        clubs={clubs.map((c) => ({
          id: c.id,
          name: c.name,
          short_name: c.short_name,
          logo_path: c.logo_path,
          slug: c.slug,
          team_count: c.team_count,
          primary_contact: c.primary_contact,
        }))}
        teams={teams.map((t) => ({
          id: t.id,
          name: t.name,
          club_id: t.club_id,
          logo_path: t.logo_path,
        }))}
        storageBase={storageBase}
        canEdit={canEdit}
        viewerPlan={viewerPlan}
      />
    </div>
  );
}
