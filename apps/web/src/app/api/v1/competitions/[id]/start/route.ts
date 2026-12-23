import { v1 } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
import { startCompetition } from "@/server/usecases/competition-start";

type Ctx = { params: Promise<{ id: string }> };

/** POST /competitions/{id}/start — Start competition (owner-approved 2026-12-22): start every division that its own
 *  /divisions/{id}/start would start now, one at a time, and report each division as started, blocked (with that
 *  refusal), already started or failed. BEST EFFORT: a blocked division is left exactly as it was and never withholds
 *  the others. Once one has started, a DRAFT competition is published and live (owner, 2026-12-22). A THIN ADAPTER: the selection, the rehearsal and the classification live in `startCompetition`.
 *
 *  Write permission on the competition, as every division start it makes needs on its division. No body: no warning
 *  is acknowledged for the organiser (a division whose schedule has warnings is blocked, and started from its own page). */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "competition", id, "write");
    return startCompetition(auth, id);
  });
}
