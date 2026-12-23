import "server-only";
// The public profile a player turns on and shares, at /p/<slug> (spec docs/superpowers/specs/2026-12-22-player-home-and-public-
// profile-design.md, Part 2; its last two sections win). Free on every plan. The row is player_share_profiles (V604); the
// per-club choice is not stored here, it is the club's own "Show my name publicly" (`setMyConsent`, usecases/me.ts).
//
// Every function takes the signed-in account's id, never an id from a request. The routes refuse a staff view first.
import { randomInt } from "node:crypto";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { consentLocked } from "@/lib/guardian";
import { isPlayerRecord } from "@/components/me/me-tabs-model";
import type { Locale } from "@/lib/i18n-constants";
import { isProfileAddress, profileAddress, suggestedProfileName } from "@/lib/player-profile";
import { PROFILE_ERRORS } from "@/lib/player-profile-constants";
import { QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";
import { isPlausibleDob } from "@/lib/registration-rules";
import { retireOrgPlayerMatches } from "@/server/public-site/player-matches-cache-keys";
import { firePersonRevalidate } from "@/server/public-site/revalidate";
import { listMyPersons, type MyPerson } from "./me";
import { readProfileCareer, type ProfileCareer } from "./player-profile-career";

/** Why an account has no profile to share, or null where it may have one. The Share button and the public page both ask this. */
export type ProfileBlock = "under_16" | "no_player_record";

export interface MyPlayerProfile {
  blocked: ProfileBlock | null;
  /** None of the player's records has a date of birth that can be right: turning the page on must bring one. Never true beside `blocked`. */
  needs_dob: boolean;
  /** The page opens now. */
  on: boolean;
  /** The player's own switch. On without `on` where a date of birth keeps the page closed: it opens again with the date, unless they
   *  turn it off first. */
  switched_on: boolean;
  /** The address, `/p/<slug>`; null until the link is first turned on, then the same for good. */
  slug: string | null;
  /** The name on the page; null until the link is first turned on. */
  name: string | null;
  /** What to offer in the name field before that. Null where the account's name gives away its email: the player types one. */
  suggested_name: string | null;
}

/** Whether an account may have a profile. Its settings, its writes and the public page all ask this, so they cannot disagree. */
interface Standing {
  /** Everything the account has claimed, but nothing of a quick match: those never count. */
  records: MyPerson[];
  blocked: ProfileBlock | null;
  needsDob: boolean;
}

async function standingOf(userId: string): Promise<Standing> {
  const records = (await listMyPersons(userId)).filter((p) => p.org_id !== QUICK_MATCH_SYSTEM_ORG_ID);
  // One record under 16 locks the whole account, as the same lock holds that club's switches (`consentLocked`).
  if (records.some((p) => p.consent_locked)) return { records, blocked: "under_16", needsDob: false };
  const players = records.filter(isPlayerRecord);
  // `hasPhotoFeature`: the record is on a roster.
  if (!players.some((p) => p.hasPhotoFeature)) return { records, blocked: "no_player_record", needsDob: false };
  // That lock takes an unknown age for an adult's; a public page may not (owner, 2026-12-23). A year a club mistyped ("0015") is no
  // known age either, so a stored date is held to the rule a sent one is.
  const dates = await sql<{ dob: string }[]>`
    select dob::text as dob from persons where id in ${sql(players.map((p) => p.id))} and dob is not null`;
  return { records, blocked: null, needsDob: !dates.some(({ dob }) => isPlausibleDob(dob)) };
}

const underSixteen = () => new HttpError(403, "A player under 16 cannot have a public profile.", PROFILE_ERRORS.UNDER_16);
const dobNeeded = () => new HttpError(422, "A public profile needs the player's date of birth.", PROFILE_ERRORS.DOB_NEEDED);

function assertNotBlocked({ blocked }: Standing): void {
  if (blocked === "under_16") throw underSixteen();
  if (blocked === "no_player_record") {
    throw new HttpError(403, "A public profile needs a player record on a team or in a draw.", PROFILE_ERRORS.NO_PLAYER_RECORD);
  }
}

/** Keep the date of birth a player gives on their own player records that have none. One an organiser entered is never changed. A date
 *  under 16 is kept like any other: the lock it sets, and the organiser's hold on that club's switches, come from the record. */
async function giveDateOfBirth(userId: string, records: readonly MyPerson[], dob: string): Promise<void> {
  if (!isPlausibleDob(dob)) throw new HttpError(422, "That date can't be right. Check the year.", PROFILE_ERRORS.DOB_INVALID);
  const filled = await sql<{ id: string; org_id: string }[]>`
    update persons set dob = ${dob}
    where id in ${sql(records.filter(isPlayerRecord).map((p) => p.id))}
      and user_id = ${userId} and merged_into is null and dob is null
    returning id, org_id`;
  // The clubs' own pages of the player go by it too: refreshed as an organiser's edit of it refreshes them (`patchPerson`).
  for (const p of filled) {
    await firePersonRevalidate([p.id], { person: p.id });
    await retireOrgPlayerMatches(p.org_id, { person: p.id });
  }
}

export async function getMyPlayerProfile(userId: string): Promise<MyPlayerProfile> {
  const [{ blocked, needsDob }, [row]] = await Promise.all([
    standingOf(userId),
    sql<{ display_name: string; email: string; slug: string | null; name: string | null; is_on: boolean | null }[]>`
      select u.display_name, u.email, pr.slug, pr.name, pr.is_on
      from users u left join player_share_profiles pr on pr.user_id = u.id
      where u.id = ${userId} and u.deleted_at is null`,
  ]);
  if (!row) throw new HttpError(404, "account not found");
  return {
    blocked,
    needs_dob: needsDob,
    on: blocked === null && !needsDob && row.is_on === true,
    switched_on: row.is_on === true,
    slug: row.slug,
    name: row.name,
    suggested_name: row.slug === null ? suggestedProfileName(row) : null,
  };
}

/** No vowel, so it spells nothing, and no letter or digit that reads as another. */
const ENDING_LETTERS = "23456789bcdfghjkmnpqrstvwxz";
const ENDING_LENGTH = 4;
/** Each try is one chance in half a million of a clash on a name already taken. */
const ADDRESS_TRIES = 8;

function randomEnding(): string {
  return Array.from({ length: ENDING_LENGTH }, () => ENDING_LETTERS[randomInt(ENDING_LETTERS.length)]).join("");
}

function isTakenAddress(err: unknown): boolean {
  const e = err as { code?: string; constraint_name?: string };
  return e?.code === "23505" && e.constraint_name === "player_share_profiles_slug_key";
}

/** Turn the link on under `name`. The first time makes the address; later it is the one it had, whatever the name is now. `dob` is
 *  needed while no player record has one, and fills those that have none. One under 16 closes the link, whatever the records say.
 *  `replaces` is the stored name the player was shown: any other one was chosen since, and is kept. */
export async function turnOnMyPlayerProfile(userId: string, name: string, dob?: string, replaces: string | null = null): Promise<MyPlayerProfile> {
  const standing = await standingOf(userId);
  assertNotBlocked(standing);
  if (dob !== undefined) {
    await giveDateOfBirth(userId, standing.records, dob);
    if (consentLocked(dob)) {
      await turnOffMyPlayerProfile(userId);
      throw underSixteen();
    }
    // It filled nothing where every record holds a date already, and none that can be right: those are the clubs' to correct.
    if (standing.needsDob && (await standingOf(userId)).needsDob) {
      throw new HttpError(422, "A club has a date of birth for this player that cannot be right. The club has to correct it.", PROFILE_ERRORS.DOB_AT_CLUB);
    }
  } else if (standing.needsDob) {
    throw dobNeeded();
  }
  const { base, needsEnding } = profileAddress(name);
  for (let tries = 0; tries < ADDRESS_TRIES; tries++) {
    const slug = tries === 0 && !needsEnding ? base : `${base}-${randomEnding()}`;
    try {
      // The unique constraints decide, not a read before: one on the account (a second press keeps the first one's address), one
      // on the address (somebody else has it, switched off or not).
      await sql`
        insert into player_share_profiles (user_id, slug, name, is_on)
        values (${userId}, ${slug}, ${name}, true)
        on conflict (user_id) do update set is_on = true, updated_at = now(),
          name = case when player_share_profiles.name = ${replaces} then excluded.name else player_share_profiles.name end`;
      return await getMyPlayerProfile(userId);
    } catch (err) {
      if (!isTakenAddress(err)) throw err;
    }
  }
  throw new Error(`no free profile address for "${base}" after ${ADDRESS_TRIES} tries`);
}

/** Close the page. Always allowed, under 16 included, and nothing to do where it was never on. */
export async function turnOffMyPlayerProfile(userId: string): Promise<MyPlayerProfile> {
  await sql`update player_share_profiles set is_on = false, updated_at = now() where user_id = ${userId}`;
  return getMyPlayerProfile(userId);
}

/** Change the name on the page. The address stays. */
export async function renameMyPlayerProfile(userId: string, name: string): Promise<MyPlayerProfile> {
  const standing = await standingOf(userId);
  assertNotBlocked(standing);
  if (standing.needsDob) throw dobNeeded();
  const renamed = await sql`
    update player_share_profiles set name = ${name}, updated_at = now() where user_id = ${userId} returning user_id`;
  if (renamed.length === 0) throw new HttpError(404, "Turn the link on first.", PROFILE_ERRORS.NOT_CREATED);
  return getMyPlayerProfile(userId);
}

export interface PublicPlayerProfile extends ProfileCareer {
  name: string;
}

/**
 * What a visitor sees at /p/<slug>, in their language, or null: there is one answer for an address nobody has, a link that is off,
 * a deleted account, a locked one and one whose age is not known, so a visitor can never tell which it was.
 *
 * NEVER CACHE IT, here or in the page that draws it: turning the link off, a club's switch, or a birthday that locks the account
 * must show on the next load (Part 2 rule 2).
 *
 * `asked` is the address as it was typed: capitals open the same page, whoever has it and whether or not it is on.
 */
export async function readPublicPlayerProfile(asked: string, locale: Locale): Promise<PublicPlayerProfile | null> {
  const slug = asked.toLowerCase();
  if (!isProfileAddress(slug)) return null;
  const [row] = await sql<{ user_id: string; name: string }[]>`
    select pr.user_id, pr.name
    from player_share_profiles pr join users u on u.id = pr.user_id and u.deleted_at is null
    where pr.slug = ${slug} and pr.is_on`;
  if (!row) return null;
  const { records, blocked, needsDob } = await standingOf(row.user_id);
  if (blocked !== null || needsDob) return null;
  return { name: row.name, ...(await readProfileCareer(records, locale)) };
}
