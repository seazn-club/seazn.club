export const dynamic = "force-dynamic";
// One official's own page in the Directory: what they still have to do in every competition, the days they cannot come, their login, and
// what an editor can do about each. It sits outside the `(lists)` group, so it has no section tabs, only the way back to the list.
import { BackLink } from "@/components/back-link";
import { MarksSummaryBlock } from "@/components/officials/marks-summary-block";
import { OfficialActions } from "@/components/v2/official-page/actions";
import { OfficialDays } from "@/components/v2/official-page/days";
import { OfficialClash, OfficialHeader } from "@/components/v2/official-page/header";
import { OfficialLogin } from "@/components/v2/official-page/login";
import { OfficialMatches } from "@/components/v2/official-page/matches";
import { OfficialPersonActions } from "@/components/v2/official-page/person-actions";
import { Section } from "@/components/v2/official-page/section";
import { personFacts } from "@/components/v2/player-page/header";
import { hasFeature, orgPlanKey } from "@/lib/entitlements";
import { getDictionary, t } from "@/lib/i18n";
import { officialsHref, officialsQueryOf } from "@/lib/officials-list";
import { resolveLocale } from "@/lib/resolve-locale";
import { searchOf } from "@/lib/routes";
import { resolveVenueTz } from "@/lib/tz";
import { viewerPlanFrom } from "@/lib/viewer-plan";
import { absentIsNotFound } from "@/server/absent-is-not-found";
import { requireOrgPage } from "@/server/page-auth";
import { officialPage } from "@/server/usecases/officials-console";

export default async function DirectoryOfficialPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; officialId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug, officialId } = await params;
  const sp = await searchParams;
  const { auth, canEdit, org } = await requireOrgPage(orgSlug, {
    tail: `/directory/officials/${encodeURIComponent(officialId)}`,
    search: searchOf(sp),
  });
  const locale = await resolveLocale();
  const [{ official, person, today, blackouts, assignments, invite }, ui, rolesMultiAllowed, planKey] = await Promise.all([
    officialPage(auth, officialId, locale).catch(absentIsNotFound),
    getDictionary(locale, "ui"),
    hasFeature(auth.orgId, "officials.roles_multi"),
    orgPlanKey(auth.orgId),
  ]);
  const viewerPlan = viewerPlanFrom(planKey);
  const query = officialsQueryOf(sp);
  const listHref = officialsHref(orgSlug, query);
  // Contact information: it does not leave the server for somebody who cannot use it.
  const email = canEdit ? official.email : null;
  const { id, display_name, role_keys, max_per_day } = official;
  const consent = (person?.consent ?? {}) as { public_name?: boolean; public_photo?: boolean };
  return (
    <main className="mx-auto max-w-4xl px-4 py-6">
      <BackLink href={listHref} label={t(ui, "directory.tab.officials")} className="min-h-11" />
      <OfficialHeader
        official={official}
        email={email}
        photo={person?.photo_path ? `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""}/storage/v1/object/public/assets/${person.photo_path}` : null}
        toCome={assignments.length}
        locale={locale}
        ui={ui}
      >
        {canEdit && (
          <OfficialActions
            official={{ id, display_name, role_keys, max_per_day }}
            canRename={person === null}
            rolesMultiAllowed={rolesMultiAllowed}
            viewerPlan={viewerPlan}
            listHref={listHref}
          />
        )}
      </OfficialHeader>
      <OfficialClash assignments={assignments} today={today} canEdit={canEdit} locale={locale} ui={ui} />
      <div className="mt-8 grid gap-8 md:grid-cols-[minmax(0,1fr)_18rem]">
        <OfficialMatches orgSlug={orgSlug} assignments={assignments} today={today} tz={resolveVenueTz(org.timezone)} />
        <div className="min-w-0 space-y-8">
          <OfficialDays
            officialId={id}
            // The day is for everybody who plans with them; what was written beside it is for whoever may change it.
            days={blackouts.map((b) => ({ date: b.date, note: canEdit ? b.note : null, matches: assignments.filter((a) => a.day === b.date).length }))}
            today={today}
            viewerPlan={viewerPlan}
            canEdit={canEdit}
          />
          <OfficialLogin
            official={{ id, display_name, email }}
            personId={person?.id ?? null}
            isPlayer={person?.lane === "player"}
            claimed={official.claimed}
            invite={invite}
            viewerPlan={viewerPlan}
            canEdit={canEdit}
          />
          {canEdit && (
            <Section id="marks" title={t(ui, "marks.summary.view")}>
              {/* Where the plan has no marks this is one small link to the plans: it is given the height of the others here. */}
              <div className="[&>a]:min-h-11">
                <MarksSummaryBlock officialId={id} viewerPlan={viewerPlan} />
              </div>
            </Section>
          )}
          {person && (
            <Section id="details" title={t(ui, "officials.page.details.title")}>
              <dl className="grid grid-cols-2 gap-4">
                {[["persons.dupes.field.name", person.full_name] as const, ...personFacts(person, locale, ui)].map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-xs text-slate-500">{t(ui, label)}</dt>
                    <dd className="mt-0.5 text-sm font-medium text-slate-800 [overflow-wrap:anywhere]">{value}</dd>
                  </div>
                ))}
              </dl>
              {canEdit && (
                <OfficialPersonActions
                  orgSlug={orgSlug}
                  official={{ id, display_name: official.display_name }}
                  person={{
                    id: person.id,
                    full_name: person.full_name,
                    dob: person.dob,
                    gender: person.gender,
                    consent: { public_name: consent.public_name === true, public_photo: consent.public_photo === true },
                  }}
                  behind={{ list: "officials", state: query }}
                />
              )}
            </Section>
          )}
        </div>
      </div>
    </main>
  );
}
