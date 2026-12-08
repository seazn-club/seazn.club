import { v1, reply, parseBody } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
import { CreateTvLink } from "@/server/api-v1/schemas";
import { ensureTvLink } from "@/server/tv/links";
import { listTvScreens } from "@/server/tv/screens";
import { tvLinkWire, tvScreensWire } from "@/server/tv/screens-wire";

type Ctx = { params: Promise<{ id: string }> };

// A screen's code is its address: every answer is private, no-store (as the court stream's QR).
const NO_STORE = { "Cache-Control": "private, no-store", Pragma: "no-cache" };

/** The Screens panel's read model (hall TV court screens, Task 9): the competition's courts with their live screen links, its wall, its
 *  slideshow with its division ticks, and the divisions they choose from. Owner or admin session only; the switch is read back from each
 *  link. */
export async function GET(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "competition", id, "write");
    return reply(200, tvScreensWire(await listTvScreens(auth, id)), NO_STORE);
  });
}

/** Create a court's screen link, the competition's wall link or its slideshow link. Idempotent: a live link is re-shown unchanged (200), a
 *  new one is minted (201); the switch starts OFF. An archived court is a 404. */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "competition", id, "write");
    const body = await parseBody(req, CreateTvLink);
    const { link, minted } = await ensureTvLink(auth, { kind: body.kind, competitionId: id, ...(body.court_id === undefined ? {} : { courtId: body.court_id }) });
    return reply(minted ? 201 : 200, tvLinkWire(link), NO_STORE);
  });
}
