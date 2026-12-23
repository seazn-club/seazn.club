export const dynamic = "force-dynamic";
// A team's page, in a club or in none: its badge, the club it belongs to and its squad. It sits outside the `(lists)` group, so it has no
// section tabs, only the way back to the clubs list, open on the teams.
import { notFound } from "next/navigation";
import { BackLink } from "@/components/back-link";
import Link from "@/components/ui/console-link";
import { effectiveBadge } from "@/components/v2/club-hub/effective-badge";
import { HubHeader } from "@/components/v2/club-hub/hub-header";
import { TeamSquadPanel } from "@/components/v2/club-hub/team-squad-editor";
import { TeamSettings } from "@/components/v2/team-page/team-settings";
import { clubsHref } from "@/lib/clubs-list";
import { orgPlanKey } from "@/lib/entitlements";
import { getDictionary, plural, t } from "@/lib/i18n";
import { resolveLocale } from "@/lib/resolve-locale";
import { routes, searchOf } from "@/lib/routes";
import { viewerPlanFrom } from "@/lib/viewer-plan";
import { absentIsNotFound } from "@/server/absent-is-not-found";
import { isUuid } from "@/server/api-v1/auth";
import { requireOrgPage } from "@/server/page-auth";
import { listClubs } from "@/server/usecases/clubs";
import { getTeamForPage } from "@/server/usecases/teams";

export default async function DirectoryTeamPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; teamId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug, teamId } = await params;
  const sp = await searchParams;
  const { auth, canEdit, org } = await requireOrgPage(orgSlug, { tail: `/directory/teams/${encodeURIComponent(teamId)}`, search: searchOf(sp) });
  if (!isUuid(teamId)) notFound();
  const { members, ...team } = await getTeamForPage(auth, teamId).catch(absentIsNotFound);
  const clubs = canEdit ? await listClubs(auth) : [];
  const viewerPlan = viewerPlanFrom(await orgPlanKey(auth.orgId));
  const locale = await resolveLocale();
  const ui = await getDictionary(locale, "ui");
  const badge = effectiveBadge(team.logo_path, team.club?.logo_path ?? null).path;

  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <BackLink href={clubsHref(org.slug, { show: "teams" })} label={t(ui, "directory.tab.clubs")} className="min-h-11" />
      <HubHeader
        eyebrow={t(ui, "clubs.list.col.team")}
        name={team.name}
        short={team.short_name}
        crest={badge ? `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""}/storage/v1/object/public/assets/${badge}` : null}
      >
        {team.club ? (
          <Link
            href={routes.directoryClub(org.slug, team.club.id, "teams")}
            className="inline-flex min-h-11 min-w-11 items-center font-medium text-purple-700 underline [overflow-wrap:anywhere]"
          >
            {team.club.name}
          </Link>
        ) : (
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{t(ui, "clubs.list.standalone")}</span>
        )}
        <span>{plural(ui, "persons.count", members.length, locale)}</span>
      </HubHeader>
      {canEdit && <TeamSettings team={team} clubs={clubs.map((club) => ({ id: club.id, name: club.name }))} viewerPlan={viewerPlan} />}
      <TeamSquadPanel key={team.id} teamId={team.id} orgId={auth.orgId} orgSlug={org.slug} squad={members} canEdit={canEdit} viewerPlan={viewerPlan} />
    </main>
  );
}
