// The Directory's Clubs & Teams lists read one PAGE of an org's clubs or teams, searched in the database. Before this the page loaded every
// club and every team and searched them in the browser. Sport: not applicable, a club or a team belongs to no sport.
//
// Expected values come from what the test seeded, never from the usecase.
import { describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { LIST_PER_PAGE } from "@/lib/paged-list";
import type { AuthCtx } from "@/server/api-v1/auth";
import { hasClubsOrTeams, listClubsForConsole, listTeamsForConsole, type ConsoleListQuery } from "../clubs-teams-list";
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

  it("a club carries its team count and its main contact, a team its club, its squad and the badge it wears", async () => {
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
    expect(clubs.items.map((c) => [c.name, c.short_name, c.team_count, c.primary_contact])).toEqual([
      ["Eastfield", null, 0, null],
      ["Northgate", "NBC", 2, "Joanne Pryce"],
    ]);
    const teams = await listTeamsForConsole(auth, TEAMS);
    expect(teams.items.map((t) => [t.name, t.club_id, t.club_name, t.squad_count, t.logo_path])).toEqual([
      ["Northgate 1", club.id, "Northgate", 1, "orgs/x/crest.png"],
      ["Northgate 2", club.id, "Northgate", 0, "orgs/x/crest.png"],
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

  it("knows an organisation with nothing yet from one with a club or a team, and does not count another's", async () => {
    const { auth: none } = await seedOrg();
    const { auth: club } = await seedOrg();
    const { auth: team } = await seedOrg();
    await createClub(club, { name: "Northgate" });
    await createTeam(team, { name: "Sunday Casuals" });
    expect([await hasClubsOrTeams(none), await hasClubsOrTeams(club), await hasClubsOrTeams(team)]).toEqual([false, true, true]);
    const empty = await listTeamsForConsole(none, TEAMS);
    expect([empty.total, empty.page, empty.pages, empty.items], "nobody at all is one empty page").toEqual([0, 1, 1, []]);
  });
});
