// The caller's own public profile (/p/<slug>): read it, turn it on, turn it off, change its name (spec docs/superpowers/specs/
// 2026-12-22-player-home-and-public-profile-design.md, Part 2). Session only: an API key belongs to a club, never to a player.
//
// Every write refuses a session staff impersonation started (`getCurrentSession().impersonated`): staff never publish, rename or
// close the page of the person they look through. The read stays open to them, as the rest of /me does.
import { getCurrentSession } from "@/lib/auth";
import { HttpError } from "@/lib/errors";
import { PROFILE_ERRORS } from "@/lib/player-profile-constants";
import { parseBody, v1 } from "@/server/api-v1/http";
import { PlayerProfileName, TurnOnPlayerProfile } from "@/server/api-v1/schemas/player-profile";
import {
  getMyPlayerProfile,
  renameMyPlayerProfile,
  turnOffMyPlayerProfile,
  turnOnMyPlayerProfile,
} from "@/server/usecases/player-profile";

async function signedIn(): Promise<{ userId: string; impersonated: boolean }> {
  const session = await getCurrentSession();
  if (!session) throw new HttpError(401, "Not authenticated");
  return { userId: session.user.id, impersonated: session.impersonated };
}

async function themselves(): Promise<string> {
  const { userId, impersonated } = await signedIn();
  if (impersonated) throw new HttpError(403, "A staff view cannot change this person's public profile.", PROFILE_ERRORS.IMPERSONATED);
  return userId;
}

export async function GET() {
  return v1(async () => getMyPlayerProfile((await signedIn()).userId));
}

/** Turn it on under a name, with the player's date of birth where no record of theirs has one. The first time makes the address. */
export async function PUT(req: Request) {
  return v1(async () => {
    const userId = await themselves();
    const { name, dob } = await parseBody(req, TurnOnPlayerProfile);
    return turnOnMyPlayerProfile(userId, name, dob);
  });
}

/** Change the name; the address stays. */
export async function PATCH(req: Request) {
  return v1(async () => {
    const userId = await themselves();
    return renameMyPlayerProfile(userId, (await parseBody(req, PlayerProfileName)).name);
  });
}

/** Turn it off. The address is kept for the next time. */
export async function DELETE() {
  return v1(async () => turnOffMyPlayerProfile(await themselves()));
}
