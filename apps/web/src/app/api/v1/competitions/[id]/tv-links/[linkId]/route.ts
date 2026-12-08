import { v1, reply, parseBody } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
import { PatchTvLink, type PatchedTvLink } from "@/server/api-v1/schemas";
import { revokeTvLink, setScoringQr, setSlideshowDivisions } from "@/server/tv/links";
import { tvLinkOfCompetition } from "@/server/tv/screens";
import { tvLinkWire, tvSlideshowWire } from "@/server/tv/screens-wire";

type Ctx = { params: Promise<{ id: string; linkId: string }> };

const NO_STORE = { "Cache-Control": "private, no-store", Pragma: "no-cache" };

/** Change one thing about a screen: its scoring QR (`{scoring_qr}`, answers the link) or a slideshow's divisions (`{division_ids}`,
 *  answers the slideshow with the ticks as stored). The link must be THIS competition's (`tvLinkOfCompetition`: the link service takes a
 *  link id alone, so the route's `[id]` is what binds it); a revoked link, a wall or slideshow asked ON, and a choice of divisions that
 *  cannot be stored are the service's own refusals. */
export async function PATCH(req: Request, { params }: Ctx) {
  return v1<PatchedTvLink>(async () => {
    const { id, linkId } = await params;
    const auth = await requireResourceAuth(req, "competition", id, "write");
    const body = await parseBody(req, PatchTvLink);
    await tvLinkOfCompetition(auth, id, linkId);
    if ("division_ids" in body) return reply(200, tvSlideshowWire(await setSlideshowDivisions(auth, linkId, body.division_ids)), NO_STORE);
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
