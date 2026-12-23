// The Directory's Clubs & Teams lists read one PAGE of an org's clubs or teams, searched in the database. Before this the page loaded every
// club and every team and searched them in the browser. Sport: not applicable, a club or a team belongs to no sport.
//
// Expected values come from what the test seeded, never from the usecase.
import { describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { LIST_PER_PAGE } from "@/lib/paged-list";
import type { AuthCtx } from "@/server/api-v1/auth";
import { clubsAndTeamsTotals, listClubsForConsole, listTeamsForConsole, type ConsoleListQuery } from "../clubs-teams-list";
import { createClub, createClubContact } from "../clubs";
import { createTeam, setTeamSquad } from "../teams";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
const PER = LIST_PER_PAGE[0];
const ALL: ConsoleListQuery = { q: "", page: 1, per: PER };
const TEAMS = { ...ALL, unattached: false };

const names = (page: { items: { name: string }[] }) => page.items.map((row) => row.name);
const nameAt = (n: number) => `Team ${String(n).padStart(2, "0")}`;

async function seedTeams(auth: AuthCtx, count: number): Promise<void> {
  await sql`insert into teams (org_id, name) select ${auth.orgId}, 'Team ' || lpad(n::text, 2, '0') from generate_series(1, ${count}) n`;
}

describe.skipIf(!HAS_DB)("listClubsForConsole and listTeamsForConsole", () => {
  it("teams come a page at a time in name order, every one once, and a page past the end is the last one", async () => {
    const { auth } = await seedOrg();
    const count = 2 * PER + 4;
    await seedTeams(auth, count);
    const seen: string[][] = [];
    for (const page of [1, 2, 3]) {
      const res = await listTeamsForConsole(auth, { ...TEAMS, page });
      expect([res.total, res.page, res.pages], `page ${page}`).toEqual([count, page, 3]);
      seen.push(names(res));
    }
    expect(seen.map((page) => page.length)).toEqual([PER, PER, 4]);
    expect(seen.flat()).toEqual(Array.from({ length: count }, (_, i) => nameAt(i + 1)));
    const past = await listTeamsForConsole(auth, { ...TEAMS, page: 99 });
    expect([past.page, names(past)]).toEqual([3, seen[2]]);
  });

  it("clubs page the same way", async () => {
    const { auth } = await seedOrg();
    await sql`insert into clubs (org_id, name, slug) select ${auth.orgId}, 'Club ' || lpad(n::text, 2, '0'), 'club-' || n from generate_series(1, ${PER + 5}) n`;
    const second = await listClubsForConsole(auth, { ...ALL, page: 2 });
    expect([second.total, second.page, second.pages]).toEqual([PER + 5, 2, 2]);
    expect(names(second)).toEqual([1, 2, 3, 4, 5].map((n) => `Club ${PER + n}`));
    // What is worked out for a club is worked out for the ones on the page, a late one too.
    const club = second.items[1]!;
    await createTeam(auth, { name: "First", club_id: club.id });
    await createClubContact(auth, club.id, { role_key: "secretary", full_name: "Sam Lee" });
    const again = await listClubsForConsole(auth, { ...ALL, q: "club", page: 2 });
    expect(again.items.map((c) => [c.name, c.team_count, c.contact])).toEqual(
      [1, 2, 3, 4, 5].map((n) => [`Club ${PER + n}`, n === 2 ? 1 : 0, n === 2 ? "Sam Lee" : null]),
    );
  });

  it("finds by name and by short name in any capitalisation, and reads %, _ and \\ as themselves", async () => {
    const { auth } = await seedOrg();
    const rows: [name: string, short: string | null][] = [
      ["Riverside Shuttlers", "RSH"], ["Northgate", "NBC"], ["100% Effort", null], ["snake_case", null], ["back\\slash", null],
    ];
    for (const [name, short] of rows) {
      await createClub(auth, { name, ...(short ? { short_name: short } : {}) });
      await createTeam(auth, { name, short_name: short });
    }
    const table: [q: string, found: string[]][] = [
      ["riverside", ["Riverside Shuttlers"]],
      ["  SHUTTLERS ", ["Riverside Shuttlers"]],
      ["nbc", ["Northgate"]],
      ["%", ["100% Effort"]],
      ["_", ["snake_case"]],
      ["\\", ["back\\slash"]],
      ["nobody", []],
    ];
    for (const [q, found] of table) {
      const clubs = await listClubsForConsole(auth, { ...ALL, q });
      const teams = await listTeamsForConsole(auth, { ...TEAMS, q });
      expect([clubs.total, names(clubs)], `clubs, "${q}"`).toEqual([found.length, found]);
      expect([teams.total, names(teams)], `teams, "${q}"`).toEqual([found.length, found]);
    }
    expect(table).toHaveLength(7);
  });

  it("orders by name whatever the capitals", async () => {
    const { auth } = await seedOrg();
    for (const name of ["carl", "Dan", "adam", "Bea"]) await createTeam(auth, { name });
    expect(names(await listTeamsForConsole(auth, TEAMS))).toEqual(["adam", "Bea", "carl", "Dan"]);
  });

  it("without a club: only those, with a search too", async () => {
    const { auth } = await seedOrg();
    const club = await createClub(auth, { name: "Northgate" });
    await createTeam(auth, { name: "Northgate 1", club_id: club.id });
    await createTeam(auth, { name: "Northgate Friends" });
    await createTeam(auth, { name: "Sunday Casuals" });
    expect(names(await listTeamsForConsole(auth, TEAMS))).toEqual(["Northgate 1", "Northgate Friends", "Sunday Casuals"]);
    const alone = await listTeamsForConsole(auth, { ...TEAMS, unattached: true });
    expect([alone.total, names(alone)]).toEqual([2, ["Northgate Friends", "Sunday Casuals"]]);
    expect(names(await listTeamsForConsole(auth, { ...TEAMS, unattached: true, q: "northgate" }))).toEqual(["Northgate Friends"]);
  });

  it("a club carries its teams, its members and its first contact, a team its club, its squad and the badge it wears", async () => {
    const { auth } = await seedOrg();
    const club = await createClub(auth, { name: "Northgate", short_name: "NBC" });
    await createClub(auth, { name: "Eastfield" });
    await sql`update clubs set logo_path = 'orgs/x/crest.png' where id = ${club.id}`;
    await createClubContact(auth, club.id, { role_key: "chairman", full_name: "Second Contact" });
    await createClubContact(auth, club.id, { role_key: "secretary", full_name: "Joanne Pryce", is_primary: true });
    const first = await createTeam(auth, { name: "Northgate 1", club_id: club.id });
    await createTeam(auth, { name: "Northgate 2", club_id: club.id });
    const [person] = await sql<{ id: string }[]>`insert into persons (org_id, full_name) values (${auth.orgId}, 'Amy') returning id`;
    await setTeamSquad(auth, first.id, [{ person_id: person!.id, is_captain: false, roles: [] }]);

    const clubs = await listClubsForConsole(auth, ALL);
    expect(clubs.items.map((c) => [c.name, c.short_name, c.team_count, c.member_count, c.contact])).toEqual([
      ["Eastfield", null, 0, 0, null],
      ["Northgate", "NBC", 2, 1, "Joanne Pryce"],
    ]);
    const teams = await listTeamsForConsole(auth, TEAMS);
    expect(teams.items.map((t) => [t.name, t.club_id, t.club_name, t.squad_count, t.logo_path])).toEqual([
      ["Northgate 1", club.id, "Northgate", 1, "orgs/x/crest.png"],
      ["Northgate 2", club.id, "Northgate", 0, "orgs/x/crest.png"],
    ]);
  });

  it("a member is counted once however many of the club's teams they are in, a merged-away record not at all, and each club has a row", async () => {
    const { auth } = await seedOrg();
    const { auth: theirs } = await seedOrg();
    const squad = (ids: string[]) => ids.map((person_id) => ({ person_id, is_captain: false, roles: [] }));
    /** A club of three teams with Amy in all of them, Bob in one, and a record that was merged into Bob in another. */
    const seedClub = async (org: AuthCtx) => {
      const people = await sql<{ id: string }[]>`
        insert into persons (org_id, full_name) select ${org.orgId}, name from unnest(array['Amy', 'Bob', 'Bob B']) as name returning id`;
      const [amy, bob, gone] = people.map((p) => p.id) as [string, string, string];
      const club = await createClub(org, { name: "Northgate" });
      for (const [i, ids] of [[amy], [amy, bob], [amy, gone]].entries()) {
        await setTeamSquad(org, (await createTeam(org, { name: `Northgate ${i + 1}`, club_id: club.id })).id, squad(ids));
      }
      await sql`update persons set merged_into = ${bob} where id = ${gone}`;
      return club;
    };
    await seedClub(theirs);
    const club = await seedClub(auth);
    await createClub(auth, { name: "Eastfield" });
    // Nobody is marked as the main contact: the first one the club's own page lists.
    await createClubContact(auth, club.id, { role_key: "treasurer", full_name: "Tia Marsh" });
    await createClubContact(auth, club.id, { role_key: "secretary", full_name: "Sam Lee" });
    const page = await listClubsForConsole(auth, ALL);
    expect([page.total, page.items.map((c) => [c.name, c.team_count, c.member_count, c.contact])]).toEqual([
      2, [["Eastfield", 0, 0, null], ["Northgate", 3, 2, "Sam Lee"]],
    ]);
  });

  it("never shows another organisation's clubs or teams, whatever is asked", async () => {
    const { auth: mine } = await seedOrg();
    const { auth: theirs } = await seedOrg();
    await seedTeams(theirs, 60);
    await createClub(theirs, { name: "Team Club Theirs", short_name: "TCT" });
    await createClub(mine, { name: "Team Club Mine", short_name: "TCM" });
    await createTeam(mine, { name: "Team Mine" });
    let checked = 0;
    for (const q of ["", "Team"]) {
      for (const unattached of [false, true]) {
        const own = await listTeamsForConsole(mine, { ...TEAMS, q, unattached });
        expect([own.total, names(own)], `mine, "${q}", unattached ${unattached}`).toEqual([1, ["Team Mine"]]);
        expect((await listTeamsForConsole(theirs, { ...TEAMS, q, unattached })).total, "the pair: theirs do match").toBe(60);
        checked++;
      }
      expect(names(await listClubsForConsole(mine, { ...ALL, q })), `clubs, "${q}"`).toEqual(["Team Club Mine"]);
      expect(names(await listClubsForConsole(theirs, { ...ALL, q }))).toEqual(["Team Club Theirs"]);
      checked++;
    }
    expect(checked).toBe(6);
  });

  it("the totals are of everything the organisation has: its clubs, its teams, and those in no club", async () => {
    const { auth } = await seedOrg();
    const { auth: theirs } = await seedOrg();
    const { auth: none } = await seedOrg();
    await seedTeams(theirs, 7);
    await createClub(theirs, { name: "Northgate" });
    const club = await createClub(auth, { name: "Northgate" });
    await createClub(auth, { name: "Eastfield" });
    for (const name of ["Northgate 1", "Northgate 2", "Northgate 3"]) await createTeam(auth, { name, club_id: club.id });
    await createTeam(auth, { name: "Sunday Casuals" });
    const totals = await clubsAndTeamsTotals(auth);
    expect(totals).toEqual({ clubs: 2, teams: 4, unattached: 1 });
    // The same as the three lists say of themselves.
    const lists = [await listClubsForConsole(auth, ALL), await listTeamsForConsole(auth, TEAMS), await listTeamsForConsole(auth, { ...TEAMS, unattached: true })];
    expect(lists.map((list) => list.total)).toEqual([totals.clubs, totals.teams, totals.unattached]);
    expect(await clubsAndTeamsTotals(none)).toEqual({ clubs: 0, teams: 0, unattached: 0 });
    const empty = await listTeamsForConsole(none, TEAMS);
    expect([empty.total, empty.page, empty.pages, empty.items], "nobody at all is one empty page").toEqual([0, 1, 1, []]);
  });
});
