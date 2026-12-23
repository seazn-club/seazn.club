// The public profile's fixed values: what a name may be, and the refusals the share panel words for itself.
//
// Import-free on purpose: server/api-v1/schemas/player-profile.ts imports it by relative `.ts` path.

/** As long as an account's display name may be (`updateProfileSchema`), and what the column holds (V604). */
export const PROFILE_NAME_MAX = 80;

/** Something to read, and nothing that does not print: a control character (Postgres cannot store NUL), half a character, or a mark
 *  that hides or turns round the text beside it. The two joiners are letters' business in many scripts, so they stay. */
export function isProfileName(name: string): boolean {
  return /[\p{L}\p{N}]/u.test(name) && !/(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(name);
}

export const PROFILE_ERRORS = {
  /** The code of the same lock on the club switches (`setMyConsent`). */
  UNDER_16: "CONSENT_LOCKED",
  /** None of the player's records has a date of birth that can be right, and none was sent: an unknown age is never taken for an adult's. */
  DOB_NEEDED: "PROFILE_DOB_NEEDED",
  /** The date of birth sent is no player's (`isPlausibleDob`). */
  DOB_INVALID: "PROFILE_DOB_INVALID",
  /** A date was sent, but every record of the player's already holds one that cannot be right: a club has to correct its own. */
  DOB_AT_CLUB: "PROFILE_DOB_AT_CLUB",
  /** No player record on a roster, so nothing to share: the account has no Share button either. */
  NO_PLAYER_RECORD: "PROFILE_NO_PLAYER_RECORD",
  /** A staff member's view of the account (`getCurrentSession().impersonated`). */
  IMPERSONATED: "PROFILE_IMPERSONATED",
  /** A rename before the link was ever turned on. */
  NOT_CREATED: "PROFILE_NOT_CREATED",
} as const;
