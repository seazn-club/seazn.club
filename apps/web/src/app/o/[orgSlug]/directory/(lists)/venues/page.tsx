export const dynamic = "force-dynamic";
// The Directory's venues. Archived ones come too: the list hides them behind a switch of its own.
import { VenuesPanel } from "@/components/v2/venues-panel";
import { getDictionary, t } from "@/lib/i18n";
import { resolveLocale } from "@/lib/resolve-locale";
import { searchOf } from "@/lib/routes";
import { resolveVenueTz } from "@/lib/tz";
import { venueListRows } from "@/lib/venue-list";
import { zonedDateInput } from "@/lib/zoned-datetime";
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
  const { auth, org, canEdit } = await requireOrgPage(orgSlug, { tail: "/directory/venues", search: searchOf(sp) });
  const ui = await getDictionary(await resolveLocale(), "ui");
  const tz = resolveVenueTz(org.timezone);
  const venues = await listVenues(auth, { includeArchived: true });
  return (
    <div className="space-y-4">
      <p className="max-w-xl text-sm text-slate-500">{t(ui, "directory.venues.desc")}</p>
      <VenuesPanel
        venues={venueListRows(venues, zonedDateInput(new Date(), tz), tz)}
        orgId={auth.orgId}
        orgSlug={orgSlug}
        canEdit={canEdit}
      />
    </div>
  );
}
