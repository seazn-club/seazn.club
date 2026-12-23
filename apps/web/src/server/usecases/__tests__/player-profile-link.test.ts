// The link a player turns on and off (spec 2026-12-22 player home and public profile, Part 2): who may have one, the address, the
// name, and what off means. What the page shows is player-profile-public.test.ts's. Real Postgres.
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
  async function player(over: { name?: string; email?: string; dob?: string | null; lane?: string } = {}): Promise<string> {
    const org = await makeOrg("Roster club");
    const userId = await makeUser(over.name ?? "Somebody", over.email);
    const mine = await makePerson(org, "Listed Name", { userId, dob: over.dob === undefined ? "1990-05-06" : over.dob, lane: over.lane });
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
      expect(await getMyPlayerProfile(userId)).toEqual({
        blocked: null, needs_dob: false, on: false, switched_on: false, slug: null, name: null, suggested_name: `Zoë ${first}`,
      });
    });

    it("cannot be renamed before it exists", async () => {
      await expect(renameMyPlayerProfile(userId, "Zoë")).rejects.toMatchObject({ status: 404, code: "PROFILE_NOT_CREATED" });
    });

    it("gets its address from the name chosen", async () => {
      expect(await turnOnMyPlayerProfile(userId, `Zoë ${first}`)).toEqual({
        blocked: null, needs_dob: false, on: true, switched_on: true, slug: `zoe-${first}`, name: `Zoë ${first}`, suggested_name: null,
      });
    });

    it("keeps the address through a rename, off, and on again under another name", async () => {
      expect(await renameMyPlayerProfile(userId, "Zed Newname")).toMatchObject({ on: true, slug: `zoe-${first}`, name: "Zed Newname" });
      expect(await turnOffMyPlayerProfile(userId)).toMatchObject({ on: false, slug: `zoe-${first}`, name: "Zed Newname" });
      expect(await turnOnMyPlayerProfile(userId, "Third Name", undefined, "Zed Newname")).toMatchObject({ on: true, slug: `zoe-${first}`, name: "Third Name" });
    });

    it("keeps the name chosen since the page that turns it on was loaded, on or off", async () => {
      // An older tab: it knows no name, or a former one, and offers the account's.
      expect(await turnOnMyPlayerProfile(userId, "Account Name")).toMatchObject({ on: true, name: "Third Name" });
      await turnOffMyPlayerProfile(userId);
      expect(await turnOnMyPlayerProfile(userId, "Account Name", undefined, "Zed Newname")).toMatchObject({ on: true, name: "Third Name" });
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

  describe("the date of birth", () => {
    const yearsAgo = (years: number) => new Date(Date.now() - years * 365.25 * 86_400_000).toISOString().slice(0, 10);
    /** What each record holds, by the name the club lists it under. */
    const kept = async (userId: string) =>
      Object.fromEntries((await sql<{ full_name: string; dob: string | null }[]>`select full_name, dob::text as dob from persons where user_id = ${userId}`)
        .map((p) => [p.full_name, p.dob]));

    it("is asked for while none of the player's records has one, and nothing is turned on without it", async () => {
      const userId = await player({ dob: null });
      expect(await getMyPlayerProfile(userId)).toMatchObject({ blocked: null, needs_dob: true, on: false });
      await expect(turnOnMyPlayerProfile(userId, "No Date")).rejects.toMatchObject({ status: 422, code: "PROFILE_DOB_NEEDED" });
      expect(await sql`select 1 from player_share_profiles where user_id = ${userId}`).toHaveLength(0);
    });

    it("fills the player's own records that have none, leaves every other alone, and is not in the answer", async () => {
      const userId = await player({ dob: null });
      const org = await makeOrg("Second club");
      await makePerson(org, "Also Empty", { userId });
      await makePerson(org, "Coach Record", { userId, lane: "coach" });
      const stranger = await makeUser("Stranger");
      await makePerson(org, "Somebody Else", { userId: stranger });

      const profile = await turnOnMyPlayerProfile(userId, "Dated Player", "1991-07-08");
      expect(profile).toMatchObject({ blocked: null, needs_dob: false, on: true });
      expect(JSON.stringify(profile)).not.toContain("1991");
      expect(await kept(userId)).toEqual({ "Listed Name": "1991-07-08", "Also Empty": "1991-07-08", "Coach Record": null });
      expect(await kept(stranger)).toEqual({ "Somebody Else": null });
    });

    it("never changes the one an organiser entered", async () => {
      const userId = await player({ dob: "1988-01-02" });
      await makePerson(await makeOrg("Second club"), "Also Empty", { userId });
      expect(await getMyPlayerProfile(userId), "one record with a date is enough").toMatchObject({ needs_dob: false });
      await turnOnMyPlayerProfile(userId, "Dated Player", "1991-07-08");
      expect(await kept(userId)).toEqual({ "Listed Name": "1988-01-02", "Also Empty": "1991-07-08" });
    });

    it("under 16 is kept, and locks the profile as any other under-16 record does", async () => {
      const userId = await player({ dob: null });
      const child = yearsAgo(12);
      await expect(turnOnMyPlayerProfile(userId, "Young Player", child)).rejects.toMatchObject({ status: 403, code: "CONSENT_LOCKED" });
      expect(await kept(userId)).toEqual({ "Listed Name": child });
      expect(await getMyPlayerProfile(userId)).toMatchObject({ blocked: "under_16", needs_dob: false, on: false, slug: null });
    });

    it("under 16 is refused where every record already says otherwise", async () => {
      const userId = await player({ dob: "1988-01-02" });
      await expect(turnOnMyPlayerProfile(userId, "Two Ages", yearsAgo(12))).rejects.toMatchObject({ status: 403, code: "CONSENT_LOCKED" });
      expect(await getMyPlayerProfile(userId)).toMatchObject({ on: false, slug: null });
    });

    it("under 16 closes a link that is already open, and changes no date an organiser entered", async () => {
      const userId = await player({ dob: "1988-01-02" });
      expect(await turnOnMyPlayerProfile(userId, "Two Ages")).toMatchObject({ on: true });
      await expect(turnOnMyPlayerProfile(userId, "Two Ages", yearsAgo(12))).rejects.toMatchObject({ status: 403, code: "CONSENT_LOCKED" });
      expect(await getMyPlayerProfile(userId)).toMatchObject({ blocked: null, on: false });
      expect(await kept(userId)).toEqual({ "Listed Name": "1988-01-02" });
    });

    it("counts as missing where an organiser entered an impossible year, on an open link too", async () => {
      // "15" typed for the year, and a 1900 stand-in: a child would read as a known adult.
      const slips = ["0015-05-04", "1900-01-01"];
      for (const slip of slips) {
        const userId = await player();
        await turnOnMyPlayerProfile(userId, "Mistyped Year");
        await sql`update persons set dob = ${slip} where user_id = ${userId}`;
        expect(await getMyPlayerProfile(userId), slip).toMatchObject({ blocked: null, needs_dob: true, on: false });
        await expect(turnOnMyPlayerProfile(userId, "Mistyped Year"), slip).rejects.toMatchObject({ status: 422, code: "PROFILE_DOB_NEEDED" });

        // The club's date is the club's to correct, so the player's own cannot stand in for it there...
        await expect(turnOnMyPlayerProfile(userId, "Mistyped Year", "1991-07-08"), slip).rejects.toMatchObject({ status: 422, code: "PROFILE_DOB_AT_CLUB" });
        expect(await getMyPlayerProfile(userId), slip).toMatchObject({ needs_dob: true, on: false });
        // ...but does on another record of theirs that has none.
        await makePerson(await makeOrg("Second club"), "Also Empty", { userId });
        expect(await turnOnMyPlayerProfile(userId, "Mistyped Year", "1991-07-08"), slip).toMatchObject({ needs_dob: false, on: true });
        expect(await kept(userId), slip).toEqual({ "Listed Name": slip, "Also Empty": "1991-07-08" });
      }
      expect(slips).toHaveLength(2);
    });

    it("is refused, and not kept, when it is no player's", async () => {
      const userId = await player({ dob: null });
      const dates = [yearsAgo(-1), yearsAgo(0), "1850-01-01"];
      for (const dob of dates) {
        await expect(turnOnMyPlayerProfile(userId, "Slip", dob), dob).rejects.toMatchObject({ status: 422, code: "PROFILE_DOB_INVALID" });
      }
      expect(dates).toHaveLength(3);
      expect(await kept(userId)).toEqual({ "Listed Name": null });
    });

    it("that closed an open link leaves the player's own switch: turned off then, it stays off when the club corrects the date", async () => {
      const closed: string[] = [];
      for (const dob of ["0015-05-04", yearsAgo(12)]) {
        const [turnsItOff, leavesIt] = [await player(), await player()];
        for (const userId of [turnsItOff, leavesIt]) {
          await turnOnMyPlayerProfile(userId, "Closed By A Club");
          await sql`update persons set dob = ${dob} where user_id = ${userId}`;
          expect(await getMyPlayerProfile(userId), dob).toMatchObject({ on: false, switched_on: true });
        }
        expect(await turnOffMyPlayerProfile(turnsItOff), dob).toMatchObject({ on: false, switched_on: false });
        await sql`update persons set dob = '1990-05-06' where user_id in ${sql([turnsItOff, leavesIt])}`;
        expect(await getMyPlayerProfile(turnsItOff), dob).toMatchObject({ blocked: null, needs_dob: false, on: false, switched_on: false });
        expect(await getMyPlayerProfile(leavesIt), dob).toMatchObject({ on: true, switched_on: true });
        closed.push(dob);
      }
      expect(closed).toHaveLength(2);
    });

    it("closes an open link when it is taken off the record later", async () => {
      const userId = await player();
      await turnOnMyPlayerProfile(userId, "Later Unknown");
      await sql`update persons set dob = null where user_id = ${userId}`;
      expect(await getMyPlayerProfile(userId)).toMatchObject({ needs_dob: true, on: false });
      await expect(renameMyPlayerProfile(userId, "Other")).rejects.toMatchObject({ status: 422, code: "PROFILE_DOB_NEEDED" });
    });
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
