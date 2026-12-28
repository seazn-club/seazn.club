import "server-only";
// The signed-in account, for what only that person may do. A staff member's view of an account (`getCurrentSession().impersonated`)
// reads what the person reads, but never decides what is public about them and never gives their word (a ladder challenge, a result).
import { getCurrentSession } from "@/lib/auth";
import { AuthError, HttpError } from "@/lib/errors";
import { PROFILE_ERRORS } from "@/lib/player-profile-constants";

export async function requireThemselves(): Promise<string> {
  const session = await getCurrentSession();
  if (!session) throw new AuthError("Not authenticated");
  if (session.impersonated) throw new HttpError(403, "A staff view of an account cannot act for this person.", PROFILE_ERRORS.IMPERSONATED);
  return session.user.id;
}
