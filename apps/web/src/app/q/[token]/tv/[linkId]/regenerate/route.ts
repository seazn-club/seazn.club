// POST /q/<token>/tv/<linkId>/regenerate: a new code for the guest's screen, the old one retired at once (a TV still showing it says
// the link was replaced); the scoring QR switch is kept as the guest left it. Hall TV court screens, plan Task 10. `<linkId>` must be
// THIS quick match's own live link (the usecase's 404 otherwise). Per-quick-match rate limited (`qm-tv:<id>`, inside the usecase): a
// regenerate mints a code. The home token rides the path only; the order of the checks is `tvDoor`'s.
import { tvLinkWire } from "@/server/tv/screens-wire";
import { regenerateQuickMatchTv } from "@/server/usecases/quick-match-tv";
import { tvDoor } from "../../../tv-door";

export async function POST(req: Request, { params }: { params: Promise<{ token: string; linkId: string }> }) {
  return tvDoor(req, params, async (qm, p) => ({ status: 201, body: tvLinkWire(await regenerateQuickMatchTv(qm, p.linkId)) }));
}
