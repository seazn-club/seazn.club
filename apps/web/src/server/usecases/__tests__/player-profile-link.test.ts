// The link a player turns on and off (spec 2026-12-22 player home and public profile, Part 2): who may have one, the address, the
// name, and what off means. What the page shows is public-player-profile.test.ts's. Real Postgres.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { getMyPlayerProfile, renameMyPlayerProfile, turnOffMyPlayerProfile, turnOnMyPlayerProfile } from "../player-profile";
import { endSql, makeLeague, makeOrg, makePerson, makeUser, tag } from "./_player-profile-scene";

const HAS_DB = !!process.env.DATABASE_URL;

/** Letters only, so a name made from it has no digit to confuse with a random ending. */
const word = () => [...tag()].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");

describe.skipIf(!HAS_DB)("a player's own public link", () => {
  afterAll(endSql);

  /** Puts a new login on a roster at a club. */
  async function player(over: { name?: string; email?: string; dob?: string; lane?: string } = {}): Promise<string> {
    const org = await makeOrg("Roster club");
    const userId = await makeUser(over.name ?? "Somebody", over.email);
    const mine = await makePerson(org, "Listed Name", { userId, dob: over.dob, lane: over.lane });
    const other = await makePerson(org, "Opponent");
    await makeLeague(org, "generic", `Cup ${tag()}`, [{ name: "Listed Name", persons: [mine] }, { name: "Opponent", persons: [other] }]);
    return userId;
  }

  describe("one player, in order", () => {
    let userId: string;
    const first = word();
    beforeAll(async () => {
      userId = await player({ name: `Zoë ${first}`, email: `k.${tag()}@test.local` });
    });

    it("is off, with no address and the account's name offered, until they turn it on", async () => {
      expect(await getMyPlayerProfile(userId)).toEqual({ blocked: null, on: false, slug: null, name: null, suggested_name: `Zoë ${first}` });
    });

    it("cannot be renamed before it exists", async () => {
      await expect(renameMyPlayerProfile(userId, "Zoë")).rejects.toMatchObject({ status: 404, code: "PROFILE_NOT_CREATED" });
    });

    it("gets its address from the name chosen", async () => {
      expect(await turnOnMyPlayerProfile(userId, `Zoë ${first}`)).toEqual({
        blocked: null, on: true, slug: `zoe-${first}`, name: `Zoë ${first}`, suggested_name: null,
      });
    });

    it("keeps the address through a rename, off, and on again under another name", async () => {
      expect(await renameMyPlayerProfile(userId, "Zed Newname")).toMatchObject({ on: true, slug: `zoe-${first}`, name: "Zed Newname" });
      expect(await turnOffMyPlayerProfile(userId)).toMatchObject({ on: false, slug: `zoe-${first}`, name: "Zed Newname" });
      expect(await turnOnMyPlayerProfile(userId, "Third Name")).toMatchObject({ on: true, slug: `zoe-${first}`, name: "Third Name" });
    });
  });

  it("offers no name that gives away the account's email", async () => {
    const local = word();
    const userId = await player({ name: local, email: `${local}@test.local` });
    expect((await getMyPlayerProfile(userId)).suggested_name).toBeNull();
  });

  it("gives two people of one name two addresses, pressed at the same moment", async () => {
    const name = `Sam ${word()}`;
    const base = name.toLowerCase().replace(" ", "-");
    const [a, b] = await Promise.all([player(), player()]);
    const slugs = (await Promise.all([turnOnMyPlayerProfile(a, name), turnOnMyPlayerProfile(b, name)])).map((p) => p.slug!);
    expect(slugs.filter((s) => s === base)).toHaveLength(1);
    expect(slugs.filter((s) => new RegExp(`^${base}-[2-9a-z]{4}$`).test(s))).toHaveLength(1);
  });

  it("does not hand on the address of a link that is off", async () => {
    const name = `Kim ${word()}`;
    const [a, b] = [await player(), await player()];
    const { slug } = await turnOnMyPlayerProfile(a, name);
    await turnOffMyPlayerProfile(a);
    expect((await turnOnMyPlayerProfile(b, name)).slug).not.toBe(slug);
  });

  it("keeps one address when the same player presses twice at once", async () => {
    const userId = await player();
    const [a, b] = await Promise.all([1, 2].map(() => turnOnMyPlayerProfile(userId, `Pat ${tag()}`)));
    expect(a!.slug).toBe(b!.slug);
    expect(await sql`select 1 from player_share_profiles where user_id = ${userId}`).toHaveLength(1);
  });

  it("never gives a reserved word as it stands", async () => {
    expect((await turnOnMyPlayerProfile(await player(), "Admin")).slug).toMatch(/^admin-[2-9a-z]{4}$/);
  });

  it("is locked under 16: no turning on and no rename, an open link reads as off, and off still works", async () => {
    const child = await player({ dob: new Date(Date.now() - 15 * 365 * 86_400_000).toISOString().slice(0, 10) });
    await expect(turnOnMyPlayerProfile(child, "Young Player")).rejects.toMatchObject({ status: 403, code: "CONSENT_LOCKED" });
    expect(await getMyPlayerProfile(child)).toMatchObject({ blocked: "under_16", on: false, slug: null });

    // A club adds the date of birth after the link was turned on.
    const later = await player();
    await turnOnMyPlayerProfile(later, "Later Locked");
    await sql`update persons set dob = current_date - interval '15 years' where user_id = ${later}`;
    expect(await getMyPlayerProfile(later)).toMatchObject({ blocked: "under_16", on: false });
    await expect(renameMyPlayerProfile(later, "Other")).rejects.toMatchObject({ status: 403, code: "CONSENT_LOCKED" });
    await turnOffMyPlayerProfile(later);
    const [row] = await sql<{ is_on: boolean }[]>`select is_on from player_share_profiles where user_id = ${later}`;
    expect(row!.is_on).toBe(false);
  });

  it("needs a player record on a roster", async () => {
    const org = await makeOrg("Club without a draw");
    const inDirectoryOnly = await makeUser("Directory Only");
    await makePerson(org, "Directory Only", { userId: inDirectoryOnly });
    const nobody = await makeUser("Organiser");
    for (const userId of [inDirectoryOnly, nobody, await player({ lane: "coach" })]) {
      expect(await getMyPlayerProfile(userId)).toMatchObject({ blocked: "no_player_record", on: false });
      await expect(turnOnMyPlayerProfile(userId, "Somebody")).rejects.toMatchObject({ status: 403, code: "PROFILE_NO_PLAYER_RECORD" });
    }
  });

  it("is out of reach of a club's own database role", async () => {
    const [table] = await sql<{ forced: boolean; policies: number; reachable: boolean }[]>`
      select c.relrowsecurity and c.relforcerowsecurity as forced,
             (select count(*)::int from pg_policies p where p.tablename = c.relname) as policies,
             has_table_privilege('app_user', c.oid, 'select, insert, update, delete') as reachable
      from pg_class c where c.oid = 'player_share_profiles'::regclass`;
    expect(table).toEqual({ forced: true, policies: 0, reachable: false });
  });
});
