import { v1, reply, parseBody } from "@/server/api-v1/http";
import { assertUuid, requireOrgAuth, requireResourceAuth } from "@/server/api-v1/auth";
import { DEVICE_LINK_MINT_LIMIT, rateLimit } from "@/lib/rate-limit";
import { clientIp, limiterSubject } from "@/lib/client-ip";
import { ReissueDeviceLink } from "@/server/api-v1/schemas";
import { createDeviceLink, deviceLinkOrg } from "@/server/usecases/device-links";

type Ctx = { params: Promise<{ id: string }> };

/** Revoke & reissue (scorer sheets §4.2): every live link for the fixture dies
 *  — including a printed sheet's QR — and a fresh sealed link is minted. A
 *  link a mexicano redraw moved is followed, judged as Revoke judges it. */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    // Task 25d: the limiter keys the client's SUBJECT (lib/client-ip.ts `limiterSubject`): an IPv6 /64 is one client.
    const ip = limiterSubject(clientIp(req.headers));
    await rateLimit(`dlmint:${ip}`, DEVICE_LINK_MINT_LIMIT);
    const body = await parseBody(req, ReissueDeviceLink);
    assertUuid(id, "fixture");
    const auth = body.link_id
      ? await requireOrgAuth(req, await deviceLinkOrg(id, body.link_id), "write")
      : await requireResourceAuth(req, "fixture", id, "write");
    return reply(201, await createDeviceLink(auth, id, body.label ?? null, body.link_id));
  });
}
