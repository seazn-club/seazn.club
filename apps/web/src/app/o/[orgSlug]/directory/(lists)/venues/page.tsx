export const dynamic = "force-dynamic";
// The Directory's venues and their courts.
//
// D5/P8: fetched here with includeArchived: true so the panel's "Show
// archived" toggle is a client-side filter, not a refetch — `listVenues`
// threads the same flag into BOTH the venues and the nested courts query
// (A5; see venues-panel.tsx's file header).
import { VenuesPanel } from "@/components/v2/venues-panel";
import { getDictionary, t } from "@/lib/i18n";
import { resolveLocale } from "@/lib/resolve-locale";
import { searchOf } from "@/lib/routes";
import { requireOrgPage } from "@/server/page-auth";
import { listVenues } from "@/server/usecases/venues";

export default async function DirectoryVenuesPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug } = await params;
  const sp = await searchParams;
  const { auth, canEdit } = await requireOrgPage(orgSlug, { tail: "/directory/venues", search: searchOf(sp) });
  const ui = await getDictionary(await resolveLocale(), "ui");
  const venues = await listVenues(auth, { includeArchived: true });
  return (
    <div className="space-y-4">
      <p className="max-w-xl text-sm text-slate-500">{t(ui, "directory.venues.desc")}</p>
      <VenuesPanel
        venues={venues.map((v) => ({
          id: v.id,
          name: v.name,
          address: v.address,
          sort: v.sort,
          archived_at: v.archived_at,
          created_at: v.created_at,
          courts: v.courts.map((c) => ({
            id: c.id,
            venue_id: c.venue_id,
            name: c.name,
            sort: c.sort,
            tags: c.tags,
            archived_at: c.archived_at,
            created_at: c.created_at,
            hours: c.hours,
            exceptions: c.exceptions,
          })),
        }))}
        orgId={auth.orgId}
        canEdit={canEdit}
      />
    </div>
  );
}
