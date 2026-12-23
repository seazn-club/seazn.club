export const dynamic = "force-dynamic";
// The Directory's officials, a page at a time, as the address says (lib/officials-list.ts): the pool every division's schedule assigns from.
import { OfficialsDirectoryPanel } from "@/components/v2/officials-directory-panel";
import { hasFeature, orgPlanKey } from "@/lib/entitlements";
import { officialsQueryOf } from "@/lib/officials-list";
import { searchOf } from "@/lib/routes";
import { resolveVenueTz } from "@/lib/tz";
import { viewerPlanFrom } from "@/lib/viewer-plan";
import { zonedDateInput } from "@/lib/zoned-datetime";
import { requireOrgPage } from "@/server/page-auth";
import { listOfficialRolesInUse, listOfficialsPage, officialsUpNext } from "@/server/usecases/officials-console";

export default async function DirectoryOfficialsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug } = await params;
  const sp = await searchParams;
  const { auth, canEdit, org } = await requireOrgPage(orgSlug, { tail: "/directory/officials", search: searchOf(sp) });
  const viewerPlan = viewerPlanFrom(await orgPlanKey(auth.orgId));
  const query = officialsQueryOf(sp);
  const { q, role, invited, free, page: asked, per } = query;
  const [{ items, total, page, pages }, uninvited, rolesInUse, rolesMultiAllowed] = await Promise.all([
    listOfficialsPage(auth, { q, page: asked, per, role: role || null, invited: invited || null, freeOn: free || null }),
    listOfficialsPage(auth, { q: "", page: 1, per: 1, role: null, invited: "no", freeOn: null }),
    listOfficialRolesInUse(auth),
    hasFeature(auth.orgId, "officials.roles_multi"),
  ]);
  const upNext = await officialsUpNext(auth, items.map((o) => o.id));
  const nothingYet = total === 0 && q === "" && role === "" && invited === "" && free === "";
  return (
    <OfficialsDirectoryPanel
      officials={items.map((o) => {
        const { blockedOn = null, invitedOn = null, next = null } = upNext.get(o.id) ?? {};
        return {
          id: o.id,
          display_name: o.display_name,
          role_keys: o.role_keys,
          entrant_id: o.entrant_id,
          // Contact information: it does not leave the server for somebody who cannot use it.
          email: canEdit ? o.email : null,
          max_per_day: o.max_per_day,
          claimed: o.claimed,
          blockedOn,
          invitedOn,
          next,
        };
      })}
      canEdit={canEdit}
      rolesMultiAllowed={rolesMultiAllowed}
      rolesInUse={rolesInUse}
      viewerPlan={viewerPlan}
      today={zonedDateInput(new Date(), resolveVenueTz(org.timezone))}
      list={{ orgSlug, orgId: auth.orgId, query: { ...query, page }, total, pages, notInvited: uninvited.total, nothingYet }}
    />
  );
}
