// A club's Members tab, and the team a team page shows. A person belongs to a club through its teams' squads and nothing else.
// Sport: not applicable, a club or a team belongs to no sport.
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { AuthCtx } from "@/server/api-v1/auth";
import { sql } from "@/lib/db";
import { countClubMembers, createClub, listClubMembers } from "../clubs";
import { createPerson } from "../persons";
import { createTeam, getTeamForPage, setTeamClub, setTeamSquad } from "../teams";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

const person = async (auth: AuthCtx, full_name: string) => (await createPerson(auth, { full_name, consent: {} })).id;
const squad = (auth: AuthCtx, teamId: string, ids: string[]) =>
  setTeamSquad(auth, teamId, ids.map((person_id, i) => ({ person_id, squad_number: i + 1, default_position_key: null, is_captain: i === 0, roles: [] })) as never);

describe.skipIf(!HAS_DB)("listClubMembers", () => {
  it("a person in two of the club's teams is one member with two teams, and another club's players are not on it", async () => {
    const { auth } = await seedOrg();
    const [club, other] = [await createClub(auth, { name: "Riverside" }), await createClub(auth, { name: "Northgate" })];
    const men = await createTeam(auth, { name: "Riverside Men", club_id: club.id });
    const mixed = await createTeam(auth, { name: "Riverside Mixed", club_id: club.id });
    const theirs = await createTeam(auth, { name: "Northgate 1", club_id: other.id });
    const loose = await createTeam(auth, { name: "Casuals" });
    // Added out of name order, and in two capitalisations.
    const [zoe, adam, beth, cara] = [await person(auth, "Zoe Hall"), await person(auth, "adam Young"), await person(auth, "Beth Shaw"), await person(auth, "Cara Lund")];
    await squad(auth, mixed.id, [zoe, adam]);
    await squad(auth, men.id, [adam]);
    await squad(auth, theirs.id, [beth, adam]);
    await squad(auth, loose.id, [cara]);

    expect(await listClubMembers(auth, club.id)).toEqual([
      { person_id: adam, full_name: "adam Young", teams: [{ id: men.id, name: "Riverside Men" }, { id: mixed.id, name: "Riverside Mixed" }] },
      { person_id: zoe, full_name: "Zoe Hall", teams: [{ id: mixed.id, name: "Riverside Mixed" }] },
    ]);
    expect(await countClubMembers(auth, club.id), "each once").toBe(2);
    // A team that leaves the club takes its players with it.
    await setTeamClub(auth, mixed.id, null);
    expect((await listClubMembers(auth, club.id)).map((m) => [m.full_name, m.teams.length])).toEqual([["adam Young", 1]]);
  });

  it("a club with no team, and one whose teams have no players, have no members", async () => {
    const { auth } = await seedOrg();
    const club = await createClub(auth, { name: "Riverside" });
    expect(await listClubMembers(auth, club.id)).toEqual([]);
    await createTeam(auth, { name: "Riverside Men", club_id: club.id });
    expect(await listClubMembers(auth, club.id)).toEqual([]);
    expect(await countClubMembers(auth, club.id)).toBe(0);
  });

  it("the record of a player who was merged into another is no member", async () => {
    const { auth } = await seedOrg();
    const club = await createClub(auth, { name: "Riverside" });
    const team = await createTeam(auth, { name: "Riverside Men", club_id: club.id });
    const [kept, gone] = [await person(auth, "Zoe Hall"), await person(auth, "Zoe Hal")];
    await squad(auth, team.id, [kept, gone]);
    expect((await listClubMembers(auth, club.id)).map((m) => m.person_id).sort()).toEqual([kept, gone].sort());
    // A merge moves the squad place as well. This is a place that was left behind.
    await sql`update persons set merged_into = ${kept} where id = ${gone}`;
    expect((await listClubMembers(auth, club.id)).map((m) => m.person_id)).toEqual([kept]);
    expect(await countClubMembers(auth, club.id)).toBe(1);
  });

  it("another organisation's club is not found", async () => {
    const [mine, theirs] = [await seedOrg(), await seedOrg()];
    const club = await createClub(theirs.auth, { name: "Riverside" });
    for (const id of [club.id, randomUUID()]) {
      await expect(listClubMembers(mine.auth, id)).rejects.toMatchObject({ status: 404 });
      await expect(countClubMembers(mine.auth, id)).rejects.toMatchObject({ status: 404 });
    }
  });
});

describe.skipIf(!HAS_DB)("getTeamForPage", () => {
  it("is the team with its own badge, its club and its squad", async () => {
    const { auth } = await seedOrg();
    const club = await createClub(auth, { name: "Riverside" });
    await sql`update clubs set logo_path = 'org-logos/club.png' where id = ${club.id}`;
    const team = await createTeam(auth, { name: "Riverside Men", short_name: "RM", club_id: club.id });
    const zoe = await person(auth, "Zoe Hall");
    await squad(auth, team.id, [zoe]);

    const page = await getTeamForPage(auth, team.id);
    expect(page).toEqual({
      id: team.id,
      name: "Riverside Men",
      short_name: "RM",
      // Its own, not the club's that it wears instead.
      logo_path: null,
      club: { id: club.id, name: "Riverside", logo_path: "org-logos/club.png" },
      members: [{ person_id: zoe, full_name: "Zoe Hall", squad_number: 1, default_position_key: null, is_captain: true, roles: [] }],
    });
    await setTeamClub(auth, team.id, null);
    await sql`update teams set logo_path = 'org-logos/own.png' where id = ${team.id}`;
    expect(await getTeamForPage(auth, team.id)).toMatchObject({ logo_path: "org-logos/own.png", club: null });
  });

  it("another organisation's team is not found", async () => {
    const [mine, theirs] = [await seedOrg(), await seedOrg()];
    const team = await createTeam(theirs.auth, { name: "Riverside Men" });
    for (const id of [team.id, randomUUID()]) await expect(getTeamForPage(mine.auth, id)).rejects.toMatchObject({ status: 404 });
  });
});
