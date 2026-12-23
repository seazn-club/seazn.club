import { v1, parseBody } from "@/server/api-v1/http";
import { requireOrgAuth, assertUuid } from "@/server/api-v1/auth";
import { ClearVenueDates, PutVenueDates } from "@/server/api-v1/schemas";
import { clearVenueDates, putVenueDates } from "@/server/usecases/venue-calendar";

type Ctx = { params: Promise<{ id: string; venueId: string }> };

export async function PUT(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id, venueId } = await params;
    assertUuid(id, "organization");
    assertUuid(venueId, "venue");
    const body = await parseBody(req, PutVenueDates);
    const auth = await requireOrgAuth(req, id, "write");
    return putVenueDates(auth, venueId, body);
  });
}

export async function DELETE(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id, venueId } = await params;
    assertUuid(id, "organization");
    assertUuid(venueId, "venue");
    const body = await parseBody(req, ClearVenueDates);
    const auth = await requireOrgAuth(req, id, "write");
    return clearVenueDates(auth, venueId, body);
  });
}
