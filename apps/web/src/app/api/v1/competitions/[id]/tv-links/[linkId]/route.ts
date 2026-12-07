import { v1, reply, parseBody } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
import { SetTvScoringQr } from "@/server/api-v1/schemas";
import { revokeTvLink, setScoringQr } from "@/server/tv/links";
import { tvLinkOfCompetition } from "@/server/tv/screens";
import { tvLinkWire } from "@/server/tv/screens-wire";

type Ctx = { params: Promise<{ id: string; linkId: string }> };

const NO_STORE = { "Cache-Control": "private, no-store", Pragma: "no-cache" };

/** Turn a screen's scoring QR on or off. The link must be THIS competition's (`tvLinkOfCompetition`: the link service takes a link id
 *  alone, so the route's `[id]` is what binds it); a revoked link and a wall asked ON are the service's own refusals. */
export async function PATCH(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id, linkId } = await params;
    const auth = await requireResourceAuth(req, "competition", id, "write");
    const body = await parseBody(req, SetTvScoringQr);
    await tvLinkOfCompetition(auth, id, linkId);
    return reply(200, tvLinkWire(await setScoringQr(auth, linkId, body.scoring_qr)), NO_STORE);
  });
}

/** Revoke a screen link. Idempotent: a revoked link answers 204 again. */
export async function DELETE(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id, linkId } = await params;
    const auth = await requireResourceAuth(req, "competition", id, "write");
    await tvLinkOfCompetition(auth, id, linkId);
    await revokeTvLink(auth, linkId);
    return reply(204, null);
  });
}
