// DELETE /api/admin/quick-matches/<id>: staff take down a quick match, its running stream with it (quick match streaming, Task 4), from
// /admin/quick-matches. 200 `{ streamLeftRunning }`, true when the match is deleted and its stream may still be running; 401 for anyone but staff, whatever the id; 404 for an id that is no quick match, one already deleted
// included. A thin wrapper: the staff check, the stop, the delete and the audit record are the usecase's, in that order.
//
// Cross-site requests: proxy.ts refuses a mutating `/api` request whose Origin names another host, and the session cookie is
// SameSite=Lax.
import { handler } from "@/lib/http";
import { baseUrl } from "@/lib/oauth";
import { adminDeleteQuickMatch } from "@/server/usecases/quick-match-admin";
import { defaultDeps } from "@/server/usecases/stream-sessions";

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const { id } = await params;
    return adminDeleteQuickMatch(id, () => defaultDeps(baseUrl(req)));
  });
}
