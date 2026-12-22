export const dynamic = "force-dynamic";
// A venue's page, open on its courts.
import { CourtsTab } from "@/components/v2/venue-page/courts-tab";
import { VenueFrame } from "@/components/v2/venue-page/venue-frame";
import { searchOf } from "@/lib/routes";
import { rankTagsByCount } from "@/lib/venue-list";
import { requireOrgPage } from "@/server/page-auth";
import { listVenues } from "@/server/usecases/venues";
import { venueForPage } from "@/server/venue-page";

export default async function VenueCourtsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; venueId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug, venueId } = await params;
  const sp = await searchParams;
  const { auth, org, canEdit } = await requireOrgPage(orgSlug, { tail: `/directory/venues/${encodeURIComponent(venueId)}`, search: searchOf(sp) });
  const venue = await venueForPage(auth, venueId);
  const change = canEdit && venue.archived_at === null;
  return (
    <VenueFrame venue={venue} org={org} orgId={auth.orgId} canEdit={canEdit} tab="courts">
      <CourtsTab
        venueId={venue.id}
        courts={venue.courts}
        orgId={auth.orgId}
        orgSlug={org.slug}
        canEdit={change}
        tagSuggestions={change ? rankTagsByCount(await listVenues(auth, { includeArchived: true })) : []}
      />
    </VenueFrame>
  );
}
