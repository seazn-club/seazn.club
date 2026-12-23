import { v1, reply, parseBody } from "@/server/api-v1/http";
import { requireOrgAuth, assertUuid } from "@/server/api-v1/auth";
import { DistinctPersons } from "@/server/api-v1/schemas";
import { markDistinct, restorePair } from "@/server/usecases/person-distinct";

type Ctx = { params: Promise<{ id: string }> };

/** The duplicates page's "Not the same person". The organisation is the one in the address, never the last one opened. */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    assertUuid(id, "organization");
    const auth = await requireOrgAuth(req, id, "write");
    const { person_a, person_b } = await parseBody(req, DistinctPersons);
    await markDistinct(auth, person_a, person_b);
    return reply(204, null);
  });
}

/** Restore: the pair is suggested again. */
export async function DELETE(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    assertUuid(id, "organization");
    const auth = await requireOrgAuth(req, id, "write");
    const { person_a, person_b } = await parseBody(req, DistinctPersons);
    await restorePair(auth, person_a, person_b);
    return reply(204, null);
  });
}
