import { v1, reply } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
import { regenerateTvLink } from "@/server/tv/links";
import { tvLinkOfCompetition } from "@/server/tv/screens";
import { tvLinkWire } from "@/server/tv/screens-wire";

type Ctx = { params: Promise<{ id: string; linkId: string }> };

const NO_STORE = { "Cache-Control": "private, no-store", Pragma: "no-cache" };

/** Retire a screen link and mint its replacement under a new code (same court or wall, same switch). The link must be THIS
 *  competition's; a revoked one is a 404 (the service's own refusal). */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id, linkId } = await params;
    const auth = await requireResourceAuth(req, "competition", id, "write");
    await tvLinkOfCompetition(auth, id, linkId);
    return reply(201, tvLinkWire(await regenerateTvLink(auth, linkId)), NO_STORE);
  });
}
