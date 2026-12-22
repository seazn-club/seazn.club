import { ZodError } from "zod";
import { v1, parseBody } from "@/server/api-v1/http";
import { NOT_A_MEMBER, requireResourceAuth, type AuthCtx } from "@/server/api-v1/auth";
import { AuthError, HttpError } from "@/lib/errors";
import { ReverseMerge } from "@/server/api-v1/schemas";
import { reverseMerge } from "@/server/usecases/person-merge";

type Ctx = { params: Promise<{ id: string }> };

/** See the merge route: an unaffirmed undo is a refused action (422), not a
 *  malformed body (400). */
function confirmationOr422(err: unknown): never {
  if (err instanceof ZodError && err.issues.some((i) => i.path[0] === "confirmed")) {
    throw new HttpError(
      422,
      "a reversal must be explicitly confirmed by the organiser",
      "MERGE_NOT_CONFIRMED",
    );
  }
  throw err;
}

/** Signed in to the merge's own organisation, whichever one the browser is on. Somebody outside it gets the answer for a merge that does
 *  not exist, so an id says nothing about whose it is. */
async function authForMerge(req: Request, id: string): Promise<AuthCtx> {
  try {
    return await requireResourceAuth(req, "person_merge", id, "write");
  } catch (err) {
    const absent = err instanceof HttpError && err.status === 404;
    const outside = err instanceof AuthError && err.message === NOT_A_MEMBER;
    if (absent || outside) throw new HttpError(404, "merge not found", "MERGE_NOT_FOUND");
    throw err;
  }
}

/** Undo a merge (#404 §8). */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    // Authenticate BEFORE reading the body: an unauthenticated caller gets 401,
    // never a verdict on whether their payload was well formed.
    const auth = await authForMerge(req, id);
    await parseBody(req, ReverseMerge).catch(confirmationOr422);
    if (!auth.userId) {
      throw new HttpError(
        403,
        "a reversal must be confirmed by a signed-in organiser",
        "MERGE_REQUIRES_USER",
      );
    }
    await reverseMerge(auth, id, { confirmedBy: auth.userId });
    return { reversed: true };
  });
}
