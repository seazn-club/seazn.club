// The caller's own public profile (/p/<slug>): read it, turn it on, turn it off, change its name (spec docs/superpowers/specs/
// 2026-12-22-player-home-and-public-profile-design.md, Part 2). Session only: an API key belongs to a club, never to a player.
//
// Every write refuses a session staff impersonation started (`requireThemselves`): staff never publish, rename or close the page of
// the person they look through. The read stays open to them, as the rest of /me does.
import { requireUser } from "@/lib/auth";
import { parseBody, v1 } from "@/server/api-v1/http";
import { PlayerProfileName, TurnOnPlayerProfile } from "@/server/api-v1/schemas/player-profile";
import { requireThemselves } from "@/server/api-v1/themselves";
import {
  getMyPlayerProfile,
  renameMyPlayerProfile,
  turnOffMyPlayerProfile,
  turnOnMyPlayerProfile,
} from "@/server/usecases/player-profile";

export async function GET() {
  return v1(async () => getMyPlayerProfile((await requireUser()).id));
}

/** Turn it on under a name, with the player's date of birth where no record of theirs has one. The first time makes the address. */
export async function PUT(req: Request) {
  return v1(async () => {
    const userId = await requireThemselves();
    const { name, dob, replaces } = await parseBody(req, TurnOnPlayerProfile);
    return turnOnMyPlayerProfile(userId, name, dob, replaces);
  });
}

/** Change the name; the address stays. */
export async function PATCH(req: Request) {
  return v1(async () => {
    const userId = await requireThemselves();
    return renameMyPlayerProfile(userId, (await parseBody(req, PlayerProfileName)).name);
  });
}

/** Turn it off. The address is kept for the next time. */
export async function DELETE() {
  return v1(async () => turnOffMyPlayerProfile(await requireThemselves()));
}
