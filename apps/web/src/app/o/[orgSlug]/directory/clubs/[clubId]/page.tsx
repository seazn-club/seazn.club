export const dynamic = "force-dynamic";
// A club's page: its details, its teams, their players, what they are entered in and who to reach. It sits outside the `(lists)` group, so
// it has no section tabs, only the way back to the clubs list.
import { notFound } from "next/navigation";
import { BackLink } from "@/components/back-link";
import Link from "@/components/ui/console-link";
import { ScrollActiveTabIntoView } from "@/components/ui/scroll-active-tab-into-view";
import { ScrollHintX } from "@/components/ui/scroll-hint-x";
import { ClubFacts } from "@/components/v2/club-hub/club-facts";
import { ContactsTab } from "@/components/v2/club-hub/contacts-tab";
import { EntriesTab } from "@/components/v2/club-hub/entries-tab";
import { HubHeader } from "@/components/v2/club-hub/hub-header";
import { kitStripeStyle } from "@/components/v2/club-hub/kit-style";
import { MembersTab } from "@/components/v2/club-hub/members-tab";
import { OverviewTab } from "@/components/v2/club-hub/overview-tab";
import { TeamsTab } from "@/components/v2/club-hub/teams-tab";
import { CLUB_TABS, clubTabOf, clubTabParam, type ClubTab } from "@/lib/club-tabs";
import { orgPlanKey } from "@/lib/entitlements";
import { getDictionary, t } from "@/lib/i18n";
import { resolveLocale } from "@/lib/resolve-locale";
import { routes, searchOf } from "@/lib/routes";
import { viewerPlanFrom } from "@/lib/viewer-plan";
import { absentIsNotFound } from "@/server/absent-is-not-found";
import { isUuid } from "@/server/api-v1/auth";
import { requireOrgPage } from "@/server/page-auth";
import { countClubMembers, getClub, listClubMembers } from "@/server/usecases/clubs";

export default async function DirectoryClubPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug, clubId } = await params;
  const sp = await searchParams;
  const { auth, canEdit, org } = await requireOrgPage(orgSlug, { tail: `/directory/clubs/${encodeURIComponent(clubId)}`, search: searchOf(sp) });
  if (!isUuid(clubId)) notFound();
  const tab = clubTabOf(sp);
  // Every tab says how many members there are; only their own tab needs who they are.
  const [club, members, memberCount] = await Promise.all([
    getClub(auth, clubId),
    tab === "members" ? listClubMembers(auth, clubId) : null,
    tab === "members" ? null : countClubMembers(auth, clubId),
  ]).catch(absentIsNotFound);
  const viewerPlan = viewerPlanFrom(await orgPlanKey(auth.orgId));
  const ui = await getDictionary(await resolveLocale(), "ui");
  const storageBase = `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""}/storage/v1/object/public/assets`;
  const colors = (club.colors ?? null) as Record<string, string> | null;
  const teams = (club.teams as { id: string; name: string; logo_path: string | null; entries: { division_id: string; division_name: string }[] }[]).map(
    ({ id, name, logo_path, entries }) => ({ id, name, logo_path, entries }),
  );
  const counts: Partial<Record<ClubTab, number>> = {
    teams: teams.length,
    members: members?.length ?? memberCount ?? 0,
    entries: teams.reduce((n, team) => n + team.entries.length, 0),
    contacts: club.contacts.length,
  };

  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <BackLink href={routes.orgDirectory(org.slug, "clubs")} label={t(ui, "directory.tab.clubs")} className="min-h-11" />
      <HubHeader eyebrow={t(ui, "clubs.hub.eyebrow")} name={club.name} crest={club.logo_path ? `${storageBase}/${club.logo_path}` : null} />
      {/* The one bold element; everything else stays quiet. */}
      <div className="mb-6 h-[3px] rounded-full" style={kitStripeStyle(colors)} aria-hidden />

      <ScrollActiveTabIntoView>
        <nav className="mb-6 border-b border-slate-200" aria-label={t(ui, "clubs.hub.sections")}>
          <ScrollHintX label={t(ui, "clubs.hub.sections")} className="scroll-x whitespace-nowrap">
            <div className="flex w-max gap-1">
              {CLUB_TABS.map((id) => (
                <Link
                  key={id}
                  href={routes.directoryClub(org.slug, club.id, clubTabParam(id))}
                  aria-current={id === tab ? "page" : undefined}
                  className={`flex min-h-11 items-center gap-1.5 border-b-2 px-4 py-2 text-sm font-medium transition max-sm:px-3 ${
                    id === tab ? "border-purple-600 text-purple-700" : "border-transparent text-slate-500 hover:text-slate-800"
                  }`}
                >
                  {t(ui, `clubs.hub.tab.${id}`)}
                  {!!counts[id] && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs tabular-nums text-slate-600">{counts[id]}</span>}
                </Link>
              ))}
            </div>
          </ScrollHintX>
        </nav>
      </ScrollActiveTabIntoView>

      {tab === "overview" &&
        (canEdit ? (
          <OverviewTab
            club={{
              id: club.id,
              name: club.name,
              short_name: club.short_name,
              slug: club.slug,
              logo_path: club.logo_path,
              colors,
              external_ref: club.external_ref,
              home_ground: club.home_ground,
              website: club.website,
              notes: club.notes,
            }}
            storageBase={storageBase}
            viewerPlan={viewerPlan}
          />
        ) : (
          <ClubFacts club={{ short_name: club.short_name, slug: club.slug, home_ground: club.home_ground, website: club.website, notes: club.notes, colors }} />
        ))}
      {tab === "teams" && (
        <TeamsTab
          club={{ id: club.id, logo_path: club.logo_path, teams }}
          orgSlug={org.slug}
          canEdit={canEdit}
          storageBase={storageBase}
          viewerPlan={viewerPlan}
        />
      )}
      {members && <MembersTab orgSlug={org.slug} members={members} />}
      {tab === "entries" && <EntriesTab club={{ teams }} />}
      {tab === "contacts" && (
        <ContactsTab
          club={{
            id: club.id,
            contacts: club.contacts.map(({ id, role_key, full_name, email, phone, is_primary }) => ({ id, role_key, full_name, email, phone, is_primary })),
          }}
          canEdit={canEdit}
          viewerPlan={viewerPlan}
        />
      )}
    </main>
  );
}
