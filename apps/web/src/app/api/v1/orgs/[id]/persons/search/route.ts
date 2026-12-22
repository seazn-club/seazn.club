import { v1, reply } from "@/server/api-v1/http";
import { requireOrgAuth, assertUuid } from "@/server/api-v1/auth";
import { searchPersons } from "@/server/usecases/persons";

type Ctx = { params: Promise<{ id: string }> };

/** The squad editor's search. The organisation is the one in the address, never the last one opened. */
export async function GET(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    assertUuid(id, "organization");
    const auth = await requireOrgAuth(req, id, "read");
    return reply(200, await searchPersons(auth, new URL(req.url).searchParams.get("q") ?? ""));
  });
}
