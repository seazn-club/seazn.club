export const dynamic = "force-dynamic";
// The Directory's officials: the org-wide pool that every division's schedule assigns from.
import { OfficialsDirectoryPanel } from "@/components/v2/officials-directory-panel";
import { hasFeature, orgPlanKey } from "@/lib/entitlements";
import { getDictionary, t } from "@/lib/i18n";
import { resolveLocale } from "@/lib/resolve-locale";
import { searchOf } from "@/lib/routes";
import { viewerPlanFrom } from "@/lib/viewer-plan";
import { requireOrgPage } from "@/server/page-auth";
import { listOfficialsForConsole } from "@/server/usecases/officials";

export default async function DirectoryOfficialsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug } = await params;
  const sp = await searchParams;
  const { auth, canEdit } = await requireOrgPage(orgSlug, { tail: "/directory/officials", search: searchOf(sp) });
  const ui = await getDictionary(await resolveLocale(), "ui");
  const viewerPlan = viewerPlanFrom(await orgPlanKey(auth.orgId));
  const [officials, rolesMultiAllowed] = await Promise.all([
    listOfficialsForConsole(auth),
    hasFeature(auth.orgId, "officials.roles_multi"),
  ]);
  return (
    <div className="space-y-4">
      <p className="max-w-xl text-sm text-slate-500">{t(ui, "directory.officials.desc")}</p>
      <OfficialsDirectoryPanel
        officials={officials.map((o) => ({
          id: o.id,
          display_name: o.display_name,
          role_keys: o.role_keys,
          entrant_id: o.entrant_id,
          email: o.email,
          max_per_day: o.max_per_day,
          claimed: o.claimed,
          invite_pending: o.invite_pending,
        }))}
        canEdit={canEdit}
        rolesMultiAllowed={rolesMultiAllowed}
        viewerPlan={viewerPlan}
      />
    </div>
  );
}
