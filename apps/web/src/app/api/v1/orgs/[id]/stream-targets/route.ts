import { v1, reply, parseBody } from "@/server/api-v1/http";
import { requireOrgAuth, assertUuid } from "@/server/api-v1/auth";
import { CreateStreamTarget } from "@/server/api-v1/schemas";
import { createStreamTarget, listStreamTargets } from "@/server/usecases/stream-targets";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";

type Ctx = { params: Promise<{ id: string }> };

/** Streaming destinations (R1, design §6.1). Same gate as venues: org write
 *  for POST, org read for GET; never key-reachable (key-scopes.ts). */
export async function GET(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    assertUuid(id, "organization");
    const auth = await requireOrgAuth(req, id, "read");
    // PR 4 D3: a picker on a match or a court names its competition (`?fixture=` or `?competition=`) so the list is drawn in the order
    // the default is resolved in (own channel first on a live Event Pass). An id that is not this organisation's reads as missing.
    const q = new URL(req.url).searchParams;
    const fixtureId = q.get("fixture");
    const competition = q.get("competition");
    let competitionId: string | null = null;
    if (fixtureId !== null) {
      assertUuid(fixtureId, "fixture");
      const [row] = await sql<{ competition_id: string }[]>`
        select d.competition_id from fixtures f join divisions d on d.id = f.division_id where f.id = ${fixtureId} and d.org_id = ${id}`;
      if (!row) throw new HttpError(404, "fixture not found");
      competitionId = row.competition_id;
    } else if (competition !== null) {
      assertUuid(competition, "competition");
      const [row] = await sql<{ id: string }[]>`select id from competitions where id = ${competition} and org_id = ${id}`;
      if (!row) throw new HttpError(404, "competition not found");
      competitionId = row.id;
    }
    return listStreamTargets(auth, id, { competitionId });
  });
}

export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    assertUuid(id, "organization");
    const body = await parseBody(req, CreateStreamTarget);
    const auth = await requireOrgAuth(req, id, "write");
    return reply(201, await createStreamTarget(auth, id, body));
  });
}
