import { v1, reply } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
// Regenerate mints a code: the same per-IP bound as a device link's mint (a route file may export only handlers, so it lives in lib).
import { DEVICE_LINK_MINT_LIMIT, rateLimit } from "@/lib/rate-limit";
import { clientIp, limiterSubject } from "@/lib/client-ip";
import { regenerateTvLink } from "@/server/tv/links";
import { tvLinkOfCompetition } from "@/server/tv/screens";
import { tvLinkWire } from "@/server/tv/screens-wire";

type Ctx = { params: Promise<{ id: string; linkId: string }> };

const NO_STORE = { "Cache-Control": "private, no-store", Pragma: "no-cache" };

/** Retire a screen link and mint its replacement under a new code (same court or wall, same switch). The link must be THIS
 *  competition's; a revoked one is a 404 (the service's own refusal). Per-IP rate limited (429), before anything is read. */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id, linkId } = await params;
    await rateLimit(`tvlink:${limiterSubject(clientIp(req.headers))}`, DEVICE_LINK_MINT_LIMIT);
    const auth = await requireResourceAuth(req, "competition", id, "write");
    await tvLinkOfCompetition(auth, id, linkId);
    return reply(201, tvLinkWire(await regenerateTvLink(auth, linkId)), NO_STORE);
  });
}
