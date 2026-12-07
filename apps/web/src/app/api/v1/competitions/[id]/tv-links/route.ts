import { v1, reply, parseBody } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
import { CreateTvLink } from "@/server/api-v1/schemas";
import { createTvLink } from "@/server/tv/links";
import { listTvScreens } from "@/server/tv/screens";
import { tvLinkWire, tvScreensWire } from "@/server/tv/screens-wire";

type Ctx = { params: Promise<{ id: string }> };

// A screen's code is its address: every answer is private, no-store (as the court stream's QR).
const NO_STORE = { "Cache-Control": "private, no-store", Pragma: "no-cache" };

/** The Screens panel's read model (hall TV court screens, Task 9): the competition's courts with their live screen links, and its wall.
 *  Owner or admin session only; the switch is read back from each link. */
export async function GET(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "competition", id, "write");
    return reply(200, tvScreensWire(await listTvScreens(auth, id)), NO_STORE);
  });
}

/** Create a court's screen link or the competition's wall link. Idempotent (a live link is answered unchanged); the switch starts OFF. */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "competition", id, "write");
    const body = await parseBody(req, CreateTvLink);
    const link = await createTvLink(auth, { kind: body.kind, competitionId: id, ...(body.court_id === undefined ? {} : { courtId: body.court_id }) });
    return reply(201, tvLinkWire(link), NO_STORE);
  });
}
