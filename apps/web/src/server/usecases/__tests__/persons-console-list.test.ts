// The Directory's Players tab reads one PAGE of an org's people, searched and filtered in the database. Before this it loaded the
// oldest 200 (`listPersons`, the public API's own read, still unchanged) and searched those in the browser, so player 201 could not be
// reached at all. Every org here holds more than 200 people for that reason. Sport: not applicable, a person belongs to no sport.
//
// Expected values come from what the test seeded, never from the usecase.
import { describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { createClub } from "../clubs";
import { createTeam, setTeamSquad } from "../teams";
import { listPersons, listPersonsForConsole, officialsBehind, type ConsolePersonsQuery } from "../persons";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
const SEEDED = 230;
const ALL: ConsolePersonsQuery = { q: "", clubId: null, addedRecently: false, page: 1, per: 100 };

/** "Player 001" is the NEWEST and "Player 230" the oldest, so an order by age is the exact reverse of the order by name. */
const nameAt = (n: number) => `Player ${String(n).padStart(3, "0")}`;
const SEEDED_NAMES = Array.from({ length: SEEDED }, (_, i) => nameAt(i + 1));

async function seedPlayers(orgId: string): Promise<void> {
  await sql`
    insert into persons (org_id, full_name, external_ref, created_at)
    select ${orgId}, 'Player ' || lpad(n::text, 3, '0'), 'REF-' || lpad(n::text, 4, '0'), now() - interval '90 days' - n * interval '1 minute'
      from generate_series(1, ${SEEDED}) n`;
}

async function addPerson(orgId: string, name: string, extra: { ref?: string; lane?: string } = {}): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into persons (org_id, full_name, external_ref, lane)
    values (${orgId}, ${name}, ${extra.ref ?? null}, ${extra.lane ?? "player"}) returning id`;
  return row!.id;
}

const names = (page: { items: { full_name: string }[] }) => page.items.map((p) => p.full_name);

describe.skipIf(!HAS_DB)("listPersonsForConsole: one page of the Directory's Players tab", () => {
  it("reaches every one of 230 players by paging, in name order, and counts them all", async () => {
    const { auth } = await seedOrg();
    await seedPlayers(auth.orgId);

    const seen: string[] = [];
    for (const page of [1, 2, 3]) {
      const res = await listPersonsForConsole(auth, { ...ALL, page });
      expect([res.total, res.page, res.pages], `page ${page}`).toEqual([SEEDED, page, 3]);
      seen.push(...names(res));
    }
    expect(seen).toHaveLength(SEEDED);
    expect(seen).toEqual(SEEDED_NAMES);

    // The pair: the read this replaced on the tab stops at the 200 oldest, so the 30 newest were not on it.
    const old = new Set(names(await listPersons(auth, { cursor: null, limit: 200 })));
    expect(SEEDED_NAMES.filter((n) => !old.has(n))).toHaveLength(SEEDED - 200);
  });

  it("finds a player outside the oldest 200 by name and by player ID, in any capitalisation", async () => {
    const { auth } = await seedOrg();
    await seedPlayers(auth.orgId);
    let checked = 0;
    for (const q of ["Player 001", "player 001", "  layer 001 ", "REF-0001", "ref-0001"]) {
      const res = await listPersonsForConsole(auth, { ...ALL, q });
      expect([res.total, names(res)], `"${q}"`).toEqual([1, ["Player 001"]]);
      checked++;
    }
    expect(checked).toBe(5);
    expect((await listPersonsForConsole(auth, { ...ALL, q: "   " })).total, "blank is no filter").toBe(SEEDED);
    const none = await listPersonsForConsole(auth, { ...ALL, q: "nobody at all" });
    expect([none.total, none.page, none.pages, none.items]).toEqual([0, 1, 1, []]);
  });

  it("reads %, _ and \\ in a search as themselves", async () => {
    const { auth } = await seedOrg();
    await seedPlayers(auth.orgId);
    const odd = ["100% Effort", "snake_case", "back\\slash"];
    for (const name of odd) await addPerson(auth.orgId, name);
    let checked = 0;
    for (const [q, name] of [["%", odd[0]], ["_", odd[1]], ["\\", odd[2]]] as const) {
      expect(names(await listPersonsForConsole(auth, { ...ALL, q })), q).toEqual([name]);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("orders by name whatever the capitals, and by id between two of the same name", async () => {
    const { auth } = await seedOrg();
    const twins = [await addPerson(auth.orgId, "Bea Ng"), await addPerson(auth.orgId, "Bea Ng")].sort();
    for (const name of ["carl", "Dan", "adam"]) await addPerson(auth.orgId, name);
    const res = await listPersonsForConsole(auth, ALL);
    expect(names(res)).toEqual(["adam", "Bea Ng", "Bea Ng", "carl", "Dan"]);
    expect(res.items.slice(1, 3).map((p) => p.id)).toEqual(twins);
  });

  it("shows the last page for a page past the end", async () => {
    const { auth } = await seedOrg();
    await seedPlayers(auth.orgId);
    const res = await listPersonsForConsole(auth, { ...ALL, per: 25, page: 9_999 });
    expect([res.page, res.pages, res.total]).toEqual([10, 10, SEEDED]);
    expect(names(res)).toEqual(SEEDED_NAMES.slice(225));
  });

  it("lists everyone who has no page among the officials, a coach included, but not a merged-away record", async () => {
    const { auth } = await seedOrg();
    const player = await addPerson(auth.orgId, "A Player");
    await addPerson(auth.orgId, "B Coach", { lane: "coach" });
    // Their official was deleted, and the record was left behind: here is the only place that still has them.
    await addPerson(auth.orgId, "C Official", { lane: "official" });
    const gone = await addPerson(auth.orgId, "D Merged");
    const kept = await addPerson(auth.orgId, "E Kept");
    await sql`update persons set merged_into = ${kept} where id = ${gone}`;
    const official = await addPerson(auth.orgId, "F Official", { lane: "official" });
    // A player who is an official as well is still a player.
    for (const [name, person] of [["F Official", official], ["A Player", player]])
      await sql`insert into officials (org_id, display_name, person_id) values (${auth.orgId}, ${name!}, ${person!})`;
    const read = async () => {
      const res = await listPersonsForConsole(auth, ALL);
      return [res.total, names(res)];
    };
    const listed = ["A Player", "B Coach", "C Official", "E Kept"];
    expect(await read()).toEqual([4, listed]);
    await sql`delete from officials where person_id = ${official}`;
    expect(await read(), "deleted from the officials").toEqual([5, [...listed, "F Official"]]);
  });

  it("an official is offered every other official to be merged with, whichever list they are on", async () => {
    const { auth } = await seedOrg();
    const ids: string[] = [];
    for (const name of ["Ana", "Ana R", "Ana Ruiz"]) ids.push(await addPerson(auth.orgId, name, { lane: "official" }));
    await addPerson(auth.orgId, "Ana Player");
    for (const id of ids.slice(0, 2)) await sql`insert into officials (org_id, display_name, person_id) values (${auth.orgId}, 'Ana', ${id})`;
    const res = await listPersonsForConsole(auth, { ...ALL, mergesWith: { id: ids[0]!, lane: "official" } });
    expect([res.total, names(res)]).toEqual([2, ["Ana R", "Ana Ruiz"]]);
  });

  it("the page of each official is found by their record, and nobody else has one", async () => {
    const [{ auth }, { auth: other }] = [await seedOrg(), await seedOrg()];
    const [ana, left] = [await addPerson(auth.orgId, "Ana", { lane: "official" }), await addPerson(auth.orgId, "Left", { lane: "official" })];
    const player = await addPerson(auth.orgId, "Player");
    const theirs = await addPerson(other.orgId, "Ana", { lane: "official" });
    const add = async (org: string, person: string, name: string) =>
      (await sql<{ id: string }[]>`insert into officials (org_id, display_name, person_id) values (${org}, ${name}, ${person}) returning id`)[0]!.id;
    const page = await add(auth.orgId, ana, "Ana the referee");
    // On the list twice under one record: the entry made first. A player who officiates stays a player.
    for (const [org, person] of [[auth.orgId, ana], [auth.orgId, player], [other.orgId, theirs]] as const) await add(org, person, "Another");
    expect([...(await officialsBehind(auth, [ana, left, player, theirs]))]).toEqual([[ana, { id: page, display_name: "Ana the referee" }]]);
    expect((await officialsBehind(auth, [])).size).toBe(0);
  });

  it("filters by club through the club's teams, and by the last 30 days, together with a search", async () => {
    const { auth } = await seedOrg();
    await seedPlayers(auth.orgId); // all added 90 days ago, in no club
    const club = await createClub(auth, { name: "Northgate" });
    const other = await createClub(auth, { name: "Eastfield" });
    const first = await createTeam(auth, { name: "Northgate 1", club_id: club.id });
    const second = await createTeam(auth, { name: "Northgate 2", club_id: club.id });
    const elsewhere = await createTeam(auth, { name: "Eastfield 1", club_id: other.id });
    const amy = await addPerson(auth.orgId, "Amy New");
    const bob = await addPerson(auth.orgId, "Bob New");
    const [old] = await sql<{ id: string }[]>`select id from persons where org_id = ${auth.orgId} and full_name = 'Player 007'`;
    const squad = (ids: string[]) => ids.map((person_id) => ({ person_id, is_captain: false, roles: [] }));
    // Amy is in two of the club's teams, and is still one player.
    await setTeamSquad(auth, first.id, squad([amy, old!.id]));
    await setTeamSquad(auth, second.id, squad([amy]));
    await setTeamSquad(auth, elsewhere.id, squad([bob]));

    const read = async (over: Partial<ConsolePersonsQuery>) => {
      const res = await listPersonsForConsole(auth, { ...ALL, ...over });
      return [res.total, names(res)];
    };
    expect(await read({ clubId: club.id })).toEqual([2, ["Amy New", "Player 007"]]);
    expect(await read({ addedRecently: true })).toEqual([2, ["Amy New", "Bob New"]]);
    expect(await read({ clubId: club.id, addedRecently: true })).toEqual([1, ["Amy New"]]);
    expect(await read({ clubId: club.id, q: "player" })).toEqual([1, ["Player 007"]]);
  });

  it("a late page of a club and a search has the players that belong there, in order, each with their own clubs, teams and invite", async () => {
    const { auth } = await seedOrg();
    const [north, east] = [await createClub(auth, { name: "Northgate" }), await createClub(auth, { name: "Eastfield" })];
    const [first, second, away] = [
      await createTeam(auth, { name: "Northgate 1", club_id: north.id }),
      await createTeam(auth, { name: "Northgate 2", club_id: north.id }),
      await createTeam(auth, { name: "Eastfield 1", club_id: east.id }),
    ];
    // 40 of one name, told apart by their player ID, so that only the id orders them.
    const twins = await sql<{ id: string; external_ref: string }[]>`
      insert into persons (org_id, full_name, external_ref)
      select ${auth.orgId}, 'Sam Reed', 'REF-' || n from generate_series(1, 40) n returning id, external_ref`;
    // In the club but not in the search, and in the search but not in the club.
    const [other, outside] = [await addPerson(auth.orgId, "Ada Moss"), await addPerson(auth.orgId, "Sam Reed", { ref: "OUTSIDE" })];
    const squad = (ids: string[]) => ids.map((person_id) => ({ person_id, is_captain: false, roles: [] }));
    // Written down directly: the plan of a new organisation has room for fewer in one squad.
    await sql`insert into team_members (team_id, person_id, org_id) select ${first.id}, unnest(${[...twins.map((p) => p.id), other]}::uuid[]), ${auth.orgId}`;
    const order = [...twins].sort((a, b) => (a.id < b.id ? -1 : 1));
    const [plain, both] = [order[36]!, order[37]!];
    await setTeamSquad(auth, second.id, squad([both.id]));
    await setTeamSquad(auth, away.id, squad([both.id, outside]));
    await sql`insert into person_claims (org_id, person_id, email, token_hash, expires_at)
      values (${auth.orgId}, ${both.id}, 'sam@x.test', ${`late-${both.id}`}, now() + interval '7 days')`;

    const read = (page: number) => listPersonsForConsole(auth, { ...ALL, q: "reed", clubId: north.id, page, per: 15 });
    const last = await read(3);
    expect([last.total, last.page, last.pages]).toEqual([40, 3, 3]);
    expect(last.items.map((p) => p.id)).toEqual(order.slice(30).map((p) => p.id));
    const shown = (id: string) => last.items.filter((p) => p.id === id).map((p) => [p.external_ref, p.clubs, p.teams, p.claim_pending]);
    expect(shown(plain.id)).toEqual([[plain.external_ref, ["Northgate"], ["Northgate 1"], false]]);
    expect(shown(both.id)).toEqual([[both.external_ref, ["Eastfield", "Northgate"], ["Eastfield 1", "Northgate 1", "Northgate 2"], true]]);
    const pages = [await read(1), await read(2), last].flatMap((page) => page.items.map((p) => p.id));
    expect(pages, "every one once").toEqual(order.map((p) => p.id));
  });

  it("names each player's clubs once and every one of their teams, in order, and says when there are none", async () => {
    const { auth } = await seedOrg();
    const north = await createClub(auth, { name: "Northgate" });
    const east = await createClub(auth, { name: "Eastfield" });
    const teams = [
      await createTeam(auth, { name: "Northgate 1", club_id: north.id }),
      await createTeam(auth, { name: "Northgate 2", club_id: north.id }),
      await createTeam(auth, { name: "Eastfield 1", club_id: east.id }),
      await createTeam(auth, { name: "No club" }),
    ];
    const amy = await addPerson(auth.orgId, "Amy");
    const bob = await addPerson(auth.orgId, "Bob");
    await addPerson(auth.orgId, "Cat");
    for (const [i, team] of teams.entries()) {
      await setTeamSquad(auth, team.id, (i === 3 ? [amy, bob] : [amy]).map((person_id) => ({ person_id, is_captain: false, roles: [] })));
    }
    // Another organisation with a player and a team of the same names.
    const { auth: theirs } = await seedOrg();
    const twin = await addPerson(theirs.orgId, "Amy");
    await setTeamSquad(theirs, (await createTeam(theirs, { name: "Eastfield 1" })).id, [{ person_id: twin, is_captain: false, roles: [] }]);

    const res = await listPersonsForConsole(auth, ALL);
    expect(res.items.map((p) => [p.full_name, p.clubs, p.teams])).toEqual([
      ["Amy", ["Eastfield", "Northgate"], ["Eastfield 1", "No club", "Northgate 1", "Northgate 2"]],
      ["Bob", [], ["No club"]],
      ["Cat", [], []],
    ]);
    expect(res.total, "in four teams, and still one player").toBe(3);
  });

  it("offers only the people a player can be merged with: never themselves, never an official", async () => {
    const { auth } = await seedOrg();
    const me = await addPerson(auth.orgId, "Bea Ng");
    await addPerson(auth.orgId, "Bea Ng", { ref: "TWIN" });
    await addPerson(auth.orgId, "Bea Ngo");
    const official = await addPerson(auth.orgId, "Bea Ng", { lane: "official" });
    await addPerson(auth.orgId, "Bea Referee", { lane: "official" });
    const found = async (id: string, lane: string) => {
      const res = await listPersonsForConsole(auth, { ...ALL, q: "bea", mergesWith: { id, lane } });
      return [res.total, res.items.map((p) => p.external_ref ?? p.full_name)];
    };
    expect(await found(me, "player")).toEqual([2, ["TWIN", "Bea Ngo"]]);
    expect(await found(official, "official")).toEqual([1, ["Bea Referee"]]);
  });

  it("never shows another org's players, whatever is asked", async () => {
    const { auth: mine } = await seedOrg();
    const { auth: theirs } = await seedOrg();
    await seedPlayers(theirs.orgId);
    await addPerson(mine.orgId, "Player Mine", { ref: "REF-MINE" });
    let checked = 0;
    for (const q of ["", "Player", "REF-"]) {
      expect(names(await listPersonsForConsole(mine, { ...ALL, q })), `"${q}"`).toEqual(["Player Mine"]);
      expect((await listPersonsForConsole(theirs, { ...ALL, q })).total, `theirs, "${q}"`).toBe(SEEDED);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("says when a claim invite is open", async () => {
    const { auth } = await seedOrg();
    const invited = await addPerson(auth.orgId, "Invited");
    await addPerson(auth.orgId, "Not invited");
    await sql`
      insert into person_claims (org_id, person_id, email, token_hash, expires_at)
      values (${auth.orgId}, ${invited}, 'delivered+console-list@resend.dev', ${`console-list-${invited}`}, now() + interval '7 days')`;
    const res = await listPersonsForConsole(auth, ALL);
    expect(res.items.map((p) => [p.full_name, p.claim_pending])).toEqual([["Invited", true], ["Not invited", false]]);
  });
});
