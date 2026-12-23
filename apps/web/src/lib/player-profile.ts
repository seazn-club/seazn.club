// The name and the address of a player's public profile (spec docs/superpowers/specs/2026-12-22-player-home-and-public-profile-
// design.md, Part 2). Pure and client-safe: the share panel shows the address a name will give while it is typed, and the
// server (server/usecases/player-profile.ts) makes the address with the same function.
import { isReservedSlug } from "@/lib/public-site";
import { ageAt } from "@/lib/registration-rules";
import { RESERVED_ENTITY_SLUGS, slugify } from "@/server/usecases/slugs";

/** An address that begins with it reads as ours, whatever follows. */
const OUR_NAME = "seazn";

/** Words that would read as ours, or as a page of ours, beside the ones no club's address may take (`isReservedSlug`). */
const RESERVED_PROFILE_WORDS: ReadonlySet<string> = new Set([
  "official", "staff", "team", "security", "contact", "me", "p", "player", "players",
  "profile", "profiles", "club", "clubs", "edit", "null", "undefined", "anonymous",
]);

/** Letters that are not a plain letter with a mark on it, so taking the marks off (`slugify`) would drop them. */
const LETTERS: Readonly<Record<string, string>> = {
  ß: "ss", æ: "ae", œ: "oe", ø: "o", đ: "d", ð: "d", þ: "th", ł: "l", ı: "i", ħ: "h", ŧ: "t", ŋ: "n",
};

/** `slugify`'s answer for a name with nothing it can use. */
const NOTHING_LEFT = slugify("");

/** Room for the ending a taken address gets, inside the column's 80. */
const ADDRESS_MAX = 60;

function plain(text: string): string {
  return slugify(text.toLowerCase().replace(/[ßæœøđðþłıħŧŋ]/g, (letter) => LETTERS[letter]!));
}

/** The address a name asks for, and whether it may be had without a random ending. A name with no letter or digit an address can
 *  hold ("李娜") asks for `player`, and it, like a reserved word or a name that begins with ours, always gets the ending. */
export function profileAddress(name: string): { base: string; needsEnding: boolean } {
  const slug = plain(name);
  if (slug === NOTHING_LEFT) return { base: "player", needsEnding: true };
  const base = slug.slice(0, ADDRESS_MAX).replace(/-+$/, "");
  return { base, needsEnding: base.startsWith(OUR_NAME) || isReservedSlug(base) || RESERVED_ENTITY_SLUGS.has(base) || RESERVED_PROFILE_WORDS.has(base) };
}

/** The ages a date of birth may give, whoever entered it. A slip of the year picker ("born this year") must be refused, not taken for
 *  a child's: the under-16 lock it would set can only be lifted by an organiser. */
const PLAUSIBLE_AGE = { from: 4, to: 110 };

export function isPlausibleDob(dob: string, now: Date = new Date()): boolean {
  const age = ageAt(dob, now);
  return age >= PLAUSIBLE_AGE.from && age <= PLAUSIBLE_AGE.to;
}

/** Which date of birth is left when a duplicate record goes into the one that is kept: the kept record's own, unless it cannot be right
 *  and the duplicate has one that can, or it has none at all. `differ`: both could be right, and they are not the same. */
export function mergedDob(own: string | null, duplicates: string | null): { kept: string | null; differ: boolean } {
  const canBe = (dob: string | null) => dob !== null && isPlausibleDob(dob);
  return { kept: canBe(own) || (own !== null && !canBe(duplicates)) ? own : duplicates, differ: canBe(own) && canBe(duplicates) && own !== duplicates };
}

/** Whether a word from an address bar can be a profile's address: what the column accepts (V597). */
export function isProfileAddress(slug: string): boolean {
  return slug.length <= 80 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug);
}

/** The account's own name as a first suggestion, or null where it gives away the start of the account's email address: many names
 *  were made from it (`displayNameFromEmail` turns jane.doe@ into "Jane Doe"), so then the player types one. */
export function suggestedProfileName(account: { display_name: string; email: string }): string | null {
  const name = account.display_name.trim();
  const letters = (text: string) => plain(text).replace(/-/g, "");
  if (name === "" || plain(name) === NOTHING_LEFT) return name === "" ? null : name;
  return letters(account.email).startsWith(letters(name)) ? null : name;
}
