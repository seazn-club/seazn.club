export const dynamic = "force-dynamic";
// A venue's closures and special openings. `?court=`: ready to close one of its courts.
import { ClosuresTab } from "@/components/v2/venue-page/closures-tab";
import { VenueFrame } from "@/components/v2/venue-page/venue-frame";
import { searchOf } from "@/lib/routes";
import { resolveVenueTz } from "@/lib/tz";
import { zonedDateInput } from "@/lib/zoned-datetime";
import { requireOrgPage } from "@/server/page-auth";
import { venueForPage } from "@/server/venue-page";

export default async function VenueClosuresPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; venueId: string }>;
  searchParams: Promise<{ court?: string }>;
}) {
  const { orgSlug, venueId } = await params;
  const sp = await searchParams;
  const { auth, org, canEdit } = await requireOrgPage(orgSlug, {
    tail: `/directory/venues/${encodeURIComponent(venueId)}/closures`,
    search: searchOf(sp),
  });
  const venue = await venueForPage(auth, venueId);
  return (
    <VenueFrame venue={venue} org={org} orgId={auth.orgId} canEdit={canEdit} tab="closures">
      <ClosuresTab
        key={sp.court}
        venueId={venue.id}
        courts={venue.courts}
        orgId={auth.orgId}
        canEdit={canEdit && venue.archived_at === null}
        today={zonedDateInput(new Date(), resolveVenueTz(org.timezone))}
        opened={sp.court}
      />
    </VenueFrame>
  );
}
