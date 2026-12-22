import { v1, reply, parseBody } from "@/server/api-v1/http";
import { requireOrgAuth, assertUuid } from "@/server/api-v1/auth";
import { SetOfficialsRoles } from "@/server/api-v1/schemas";
import { setOfficialsRoles } from "@/server/usecases/officials-console";

type Ctx = { params: Promise<{ id: string }> };

/** The Officials list's "Set roles", for every ticked official at once. The organisation is the one in the address, never the last one
 *  opened. */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    assertUuid(id, "organization");
    const auth = await requireOrgAuth(req, id, "write");
    const { official_ids, role_keys, mode } = await parseBody(req, SetOfficialsRoles);
    return reply(200, { updated: await setOfficialsRoles(auth, official_ids, role_keys, mode) });
  });
}
