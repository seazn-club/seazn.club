// POST /q/<token>/stream/<fixtureId>/code: the text the phone that films scans (quick match streaming, Task 2). `{ text }`, the match's
// stream code, made now if it has none; a second tap answers the same one. Rate limited per quick match, inside the usecase.
import { showGuestStreamCode } from "@/server/usecases/quick-match-stream";
import { tvDoor } from "../../../tv-door";

export async function POST(req: Request, { params }: { params: Promise<{ token: string; fixtureId: string }> }) {
  return tvDoor(req, params, async (qm, p) => ({ status: 200, body: await showGuestStreamCode(qm, p.fixtureId) }));
}
