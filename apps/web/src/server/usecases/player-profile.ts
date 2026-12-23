import "server-only";
// The public profile a player turns on and shares, at /p/<slug> (spec docs/superpowers/specs/2026-12-22-player-home-and-public-
// profile-design.md, Part 2; its last two sections win). Free on every plan. The row is player_share_profiles (V597); the
// per-club choice is not stored here, it is the club's own "Show my name publicly" (`setMyConsent`, usecases/me.ts).
//
// Every function takes the signed-in account's id, never an id from a request. The routes refuse a staff view first.
import { randomInt } from "node:crypto";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { isPlayerRecord } from "@/components/me/me-tabs-model";
import { profileAddress, suggestedProfileName } from "@/lib/player-profile";
import { PROFILE_ERRORS } from "@/lib/player-profile-constants";
import { QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";
import { listMyPersons, type MyPerson } from "./me";

/** Why an account has no profile to share, or null where it may have one. The Share button and the public page both ask this. */
export type ProfileBlock = "under_16" | "no_player_record";

export interface MyPlayerProfile {
  blocked: ProfileBlock | null;
  /** The page opens now. */
  on: boolean;
  /** The address, `/p/<slug>`; null until the link is first turned on, then the same for good. */
  slug: string | null;
  /** The name on the page; null until the link is first turned on. */
  name: string | null;
  /** What to offer in the name field before that. Null where the account's name gives away its email: the player types one. */
  suggested_name: string | null;
}

/** Everything the account has claimed, but nothing of a quick match: those never count. */
async function claimedRecords(userId: string): Promise<MyPerson[]> {
  return (await listMyPersons(userId)).filter((p) => p.org_id !== QUICK_MATCH_SYSTEM_ORG_ID);
}

/** One record under 16 locks the whole account, as the same lock holds that club's switches (`consentLocked`). */
function blockOf(records: readonly MyPerson[]): ProfileBlock | null {
  if (records.some((p) => p.consent_locked)) return "under_16";
  // `hasPhotoFeature`: the record is on a roster.
  return records.some((p) => isPlayerRecord(p) && p.hasPhotoFeature) ? null : "no_player_record";
}

async function assertMayShare(userId: string): Promise<void> {
  const block = blockOf(await claimedRecords(userId));
  if (block === "under_16") {
    throw new HttpError(403, "A player under 16 cannot have a public profile.", PROFILE_ERRORS.UNDER_16);
  }
  if (block === "no_player_record") {
    throw new HttpError(403, "A public profile needs a player record on a team or in a draw.", PROFILE_ERRORS.NO_PLAYER_RECORD);
  }
}

export async function getMyPlayerProfile(userId: string): Promise<MyPlayerProfile> {
  const [records, [row]] = await Promise.all([
    claimedRecords(userId),
    sql<{ display_name: string; email: string; slug: string | null; name: string | null; is_on: boolean | null }[]>`
      select u.display_name, u.email, pr.slug, pr.name, pr.is_on
      from users u left join player_share_profiles pr on pr.user_id = u.id
      where u.id = ${userId} and u.deleted_at is null`,
  ]);
  if (!row) throw new HttpError(404, "account not found");
  const blocked = blockOf(records);
  return {
    blocked,
    on: blocked === null && row.is_on === true,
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

/** Turn the link on under `name`. The first time makes the address; later it is the one it had, whatever the name is now. */
export async function turnOnMyPlayerProfile(userId: string, name: string): Promise<MyPlayerProfile> {
  await assertMayShare(userId);
  const { base, needsEnding } = profileAddress(name);
  for (let tries = 0; tries < ADDRESS_TRIES; tries++) {
    const slug = tries === 0 && !needsEnding ? base : `${base}-${randomEnding()}`;
    try {
      // The unique constraints decide, not a read before: one on the account (a second press keeps the first one's address), one
      // on the address (somebody else has it, switched off or not).
      await sql`
        insert into player_share_profiles (user_id, slug, name, is_on)
        values (${userId}, ${slug}, ${name}, true)
        on conflict (user_id) do update set name = excluded.name, is_on = true, updated_at = now()`;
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
  await assertMayShare(userId);
  const renamed = await sql`
    update player_share_profiles set name = ${name}, updated_at = now() where user_id = ${userId} returning user_id`;
  if (renamed.length === 0) throw new HttpError(404, "Turn the link on first.", PROFILE_ERRORS.NOT_CREATED);
  return getMyPlayerProfile(userId);
}
