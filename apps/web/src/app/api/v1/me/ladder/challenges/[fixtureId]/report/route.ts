import { LADDER_REPORT_LIMIT, rateLimit } from "@/lib/rate-limit";
import { assertUuid } from "@/server/api-v1/auth";
import { parseBody, v1 } from "@/server/api-v1/http";
import { LadderReport } from "@/server/api-v1/schemas";
import { requireThemselves } from "@/server/api-v1/themselves";
import { reportResult } from "@/server/usecases/ladder-selfserve";

type Ctx = { params: Promise<{ fixtureId: string }> };

/** Either side reports the final score (RB7-D9), or changes the one it reported. It scores nothing until the other side confirms it. */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const userId = await requireThemselves();
    const { fixtureId } = await params;
    assertUuid(fixtureId, "challenge");
    await rateLimit(`ladder-report:${userId}`, LADDER_REPORT_LIMIT);
    const { score, replaces } = await parseBody(req, LadderReport);
    return reportResult(userId, fixtureId, score, replaces);
  });
}
