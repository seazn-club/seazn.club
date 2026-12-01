import { v1 } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
import { Uuid } from "@/server/api-v1/schemas";
import { HttpError } from "@/lib/errors";
import { resolveLocale } from "@/lib/resolve-locale";
import { matchDayCandidates } from "@/server/usecases/match-day";
import { candidatesForReader } from "@/lib/match-day/view";
import { isEditorRole } from "@/lib/types";

type Ctx = { params: Promise<{ id: string }> };

/** Match Day (spec 2026-10-31 §7, task A2, ruling R3): the matches that could start on `?court_id=` now, best first.
 *  Authenticates before it reads the query, so a 400 never reveals an auth pass. A reader without an editor's role gets each
 *  blocked match with an empty blocker list (`candidatesForReader`, as the Match Day route strips its courts' lists). */
export async function GET(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "competition", id, "read");
    const courtId = Uuid.safeParse(new URL(req.url).searchParams.get("court_id"));
    if (!courtId.success) throw new HttpError(400, "court_id must be a court's id");
    const list = await matchDayCandidates(auth, id, courtId.data, new Date(), { locale: await resolveLocale() });
    return candidatesForReader(list, isEditorRole(auth.role));
  });
}
