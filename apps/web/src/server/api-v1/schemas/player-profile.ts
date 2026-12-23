// /api/v1 contracts - the public profile a player turns on and shares (usecases/player-profile.ts).
// One module of the schemas/ folder; ./index.ts is the map and the public surface. Pure zod (loads bare under
// `node --experimental-strip-types`): relative imports carry an explicit `.ts`.
import { z } from "zod";
import { isProfileName, PROFILE_NAME_MAX } from "../../../lib/player-profile-constants.ts";

/** The name shown on the page. */
export const PlayerProfileName = z
  .object({
    name: z.string().trim().min(1).max(PROFILE_NAME_MAX).refine(isProfileName, "a name needs a letter, and no hidden characters"),
  })
  .strict();
export type PlayerProfileName = z.infer<typeof PlayerProfileName>;

/** Turning the page on. `dob` is needed while `needs_dob` says so; it is kept on the player's own records, and never shown. `replaces` is
 *  the `name` last read: a stored name that is another one, chosen somewhere else since, is kept. */
export const TurnOnPlayerProfile = PlayerProfileName.extend({
  dob: z.iso.date().optional(),
  replaces: z.string().max(PROFILE_NAME_MAX).nullable().optional(),
}).strict();
export type TurnOnPlayerProfile = z.infer<typeof TurnOnPlayerProfile>;

export const MyPlayerProfile = z.object({
  /** Why there is no profile to share, or null where there may be one. */
  blocked: z.enum(["under_16", "no_player_record"]).nullable(),
  /** None of the player's records has a date of birth: turning the page on must send one. */
  needs_dob: z.boolean(),
  /** The page opens now. */
  on: z.boolean(),
  /** The player's own switch: on without `on` where a date of birth keeps the page closed. */
  switched_on: z.boolean(),
  /** The address, /p/{slug}; null until the link is first turned on, then the same for good. */
  slug: z.string().nullable(),
  name: z.string().nullable(),
  /** What to offer in the name field first; null where the account's name gives away its email. */
  suggested_name: z.string().nullable(),
});
export type MyPlayerProfile = z.infer<typeof MyPlayerProfile>;
