export const dynamic = "force-dynamic";
// A venue's weekly hours. `?court=`: open on one of its courts.
import { HoursTab } from "@/components/v2/venue-page/hours-tab";
import { VenueFrame } from "@/components/v2/venue-page/venue-frame";
import { searchOf } from "@/lib/routes";
import { requireOrgPage } from "@/server/page-auth";
import { venueForPage } from "@/server/venue-page";

export default async function VenueHoursPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; venueId: string }>;
  searchParams: Promise<{ court?: string }>;
}) {
  const { orgSlug, venueId } = await params;
  const sp = await searchParams;
  const { auth, org, canEdit } = await requireOrgPage(orgSlug, {
    tail: `/directory/venues/${encodeURIComponent(venueId)}/hours`,
    search: searchOf(sp),
  });
  const venue = await venueForPage(auth, venueId);
  return (
    <VenueFrame venue={venue} org={org} orgId={auth.orgId} canEdit={canEdit} tab="hours">
      <HoursTab
        key={sp.court}
        venueId={venue.id}
        courts={venue.courts}
        orgId={auth.orgId}
        canEdit={canEdit && venue.archived_at === null}
        opened={sp.court}
      />
    </VenueFrame>
  );
}
