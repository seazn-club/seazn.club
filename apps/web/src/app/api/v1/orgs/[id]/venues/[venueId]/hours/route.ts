import { v1, parseBody } from "@/server/api-v1/http";
import { requireOrgAuth, assertUuid } from "@/server/api-v1/auth";
import { PutVenueHours } from "@/server/api-v1/schemas";
import { putVenueHours } from "@/server/usecases/venue-calendar";

type Ctx = { params: Promise<{ id: string; venueId: string }> };

export async function PUT(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id, venueId } = await params;
    assertUuid(id, "organization");
    assertUuid(venueId, "venue");
    const body = await parseBody(req, PutVenueHours);
    const auth = await requireOrgAuth(req, id, "write");
    return putVenueHours(auth, venueId, body);
  });
}
