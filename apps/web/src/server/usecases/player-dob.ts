import "server-only";
import { HttpError } from "@/lib/errors";
import { isPlausibleDob } from "@/lib/registration-rules";

/** Refuses a date of birth a PLAYER gives - at a sign-up, a join or after a claim - that can be no player's (`isPlausibleDob`). One
 *  refusal for the three doors: a year typed as "15" would pass for an adult with no guardian asked, and today's date would lock an
 *  adult out of their own settings. No date is not this rule's business. Organiser-typed dates do not come through here. */
export function assertPlausibleDob(dob: string | null | undefined, now: Date = new Date()): void {
  if (dob && !isPlausibleDob(dob, now)) {
    throw new HttpError(422, "That is not a player's date of birth. Check the year.", "DOB_INVALID");
  }
}
