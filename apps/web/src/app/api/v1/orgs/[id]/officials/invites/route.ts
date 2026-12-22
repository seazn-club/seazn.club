import { v1, reply, parseBody } from "@/server/api-v1/http";
import { requireOrgAuth, assertUuid } from "@/server/api-v1/auth";
import { InviteOfficials, type OfficialsInvited } from "@/server/api-v1/schemas";
import { inviteOfficials } from "@/server/usecases/officials-console";
import { baseUrl } from "@/lib/oauth";

type Ctx = { params: Promise<{ id: string }> };

/** The Officials list's "Invite", for every ticked official at once. The answer has no claim link in it: a link is a login, and the single
 *  invite (POST /officials/:id/invite) gives one when its email does not go out. */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    assertUuid(id, "organization");
    const auth = await requireOrgAuth(req, id, "write");
    const { official_ids } = await parseBody(req, InviteOfficials);
    const invited: OfficialsInvited = await inviteOfficials(auth, official_ids, baseUrl(req));
    return reply(200, invited);
  });
}
