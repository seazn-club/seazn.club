export const dynamic = "force-dynamic";
// The Directory's officials, a page at a time, as the address says (lib/officials-list.ts): the pool every division's schedule assigns from.
import { OfficialsDirectoryPanel } from "@/components/v2/officials-directory-panel";
import { hasFeature, orgPlanKey } from "@/lib/entitlements";
import { getDictionary, t } from "@/lib/i18n";
import { officialsQueryOf } from "@/lib/officials-list";
import { resolveLocale } from "@/lib/resolve-locale";
import { searchOf } from "@/lib/routes";
import { viewerPlanFrom } from "@/lib/viewer-plan";
import { requireOrgPage } from "@/server/page-auth";
import { listOfficialRolesInUse, listOfficialsPage } from "@/server/usecases/officials-console";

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
  const query = officialsQueryOf(sp);
  const { q, role, notInvited, free, page: asked, per } = query;
  const [{ items, total, page, pages }, rolesInUse, rolesMultiAllowed] = await Promise.all([
    listOfficialsPage(auth, { q, page: asked, per, role: role || null, notInvited, freeOn: free || null }),
    listOfficialRolesInUse(auth),
    hasFeature(auth.orgId, "officials.roles_multi"),
  ]);
  const nothingYet = total === 0 && q === "" && role === "" && !notInvited && free === "";
  return (
    <div className="space-y-4">
      <p className="max-w-xl text-sm text-slate-500">{t(ui, "directory.officials.desc")}</p>
      <OfficialsDirectoryPanel
        officials={items.map((o) => ({
          id: o.id,
          display_name: o.display_name,
          role_keys: o.role_keys,
          entrant_id: o.entrant_id,
          // Contact information: it does not leave the server for somebody who cannot use it.
          email: canEdit ? o.email : null,
          max_per_day: o.max_per_day,
          claimed: o.claimed,
          invite_pending: o.invite_pending,
        }))}
        canEdit={canEdit}
        rolesMultiAllowed={rolesMultiAllowed}
        rolesInUse={rolesInUse}
        viewerPlan={viewerPlan}
        list={{ orgSlug, orgId: auth.orgId, query: { ...query, page }, total, pages, nothingYet }}
      />
    </div>
  );
}
