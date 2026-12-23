import { v1, reply } from "@/server/api-v1/http";
import { requireOrgAuth, assertUuid } from "@/server/api-v1/auth";
import { directorySummary } from "@/server/usecases/directory-summary";

type Ctx = { params: Promise<{ id: string }> };

/** The numbers in the console's Directory menu, asked for when it opens. The organisation is the one in the address. */
export async function GET(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    assertUuid(id, "organization");
    const auth = await requireOrgAuth(req, id, "read");
    return reply(200, await directorySummary(auth));
  });
}
