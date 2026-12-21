import { handler } from "@/lib/http";
import { forgetFunnelNames, funnelOfferedNames } from "@/lib/funnel";
import { requireResourceAuth } from "@/server/api-v1/auth";

const divisionOf = (req: Request): string => new URL(req.url).searchParams.get("division") ?? "";

/** GET /api/funnel/names?division=<id> — the free-tool names on offer for this division (those the /start draft that
 *  built its event carried). Editors only: they are the ones who can add them. */
export async function GET(req: Request) {
  return handler(async () => {
    const divisionId = divisionOf(req);
    await requireResourceAuth(req, "division", divisionId, "write");
    return { names: await funnelOfferedNames(divisionId) };
  });
}

/** DELETE /api/funnel/names?division=<id> — added or dismissed: forget them. */
export async function DELETE(req: Request) {
  return handler(async () => {
    const divisionId = divisionOf(req);
    await requireResourceAuth(req, "division", divisionId, "write");
    await forgetFunnelNames(divisionId);
    return { ok: true };
  });
}
