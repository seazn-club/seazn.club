import "server-only";
import { notFound } from "next/navigation";
import { HttpError } from "@/lib/errors";
import { isUuid, type AuthCtx } from "@/server/api-v1/auth";
import { getVenue, type VenueWithCourts } from "@/server/usecases/venues";

/** The venue whose page this is, with its archived courts; an archived venue has a page too. An address that names none of the
 *  organisation's venues, whatever it looks like, is not found. */
export async function venueForPage(auth: AuthCtx, venueId: string): Promise<VenueWithCourts> {
  if (!isUuid(venueId)) notFound();
  try {
    return await getVenue(auth, venueId);
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) notFound();
    throw err;
  }
}
