// The Directory's landing page: how many of each thing the organisation has, what needs a look, and one search over all of them. Sport: not
// applicable, none of these belongs to a sport.
//
// Every count is checked against what the test seeded AND against the list it stands for, because the page links the one to the other. The
// mail provider is a fake: nothing is ever sent.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const transport = vi.hoisted(() => ({ deliver: vi.fn() }));
vi.mock("@/server/email-outbox/transport", () => ({ deliver: transport.deliver }));

import { sql } from "@/lib/db";
import { LIST_PER_PAGE } from "@/lib/paged-list";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createClub } from "../clubs";
import { listClubsForConsole, listTeamsForConsole } from "../clubs-teams-list";
import { directoryAttention, directoryCounts, directorySummary, searchDirectory } from "../directory-summary";
import { createOfficial, inviteOfficial } from "../officials";
import { listOfficialsPage } from "../officials-console";
import { createPerson, listPersonsForConsole } from "../persons";
import { createTeam } from "../teams";
import { archiveCourt, archiveVenue, createCourt, createVenue, listVenues, putCourtCalendar } from "../venues";
import { stubOutboxEnv } from "./_invite-mail";
import { makeUser, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
const PAGE = { q: "", page: 1, per: LIST_PER_PAGE[2] };

const person = async (auth: AuthCtx, full_name: string, dob = "2001-02-03") => (await createPerson(auth, { full_name, consent: {}, dob })).id;
const official = async (auth: AuthCtx, display_name: string) =>
  (await createOfficial(auth, { display_name, role_keys: ["referee"], max_per_day: null, email: null })).id;
const venue = async (auth: AuthCtx, name: string) => (await createVenue(auth, { name, address: null, sort: 0 })).id;
const court = async (auth: AuthCtx, venueId: string, name: string, open = true) => {
  const { id } = await createCourt(auth, venueId, { name, sort: 0, tags: [] });
  if (open) await putCourtCalendar(auth, id, { hours: [{ weekday: 1, open_min: 540, close_min: 1320 }], exceptions: [] });
  return id;
};

const players = (auth: AuthCtx, q = "") => listPersonsForConsole(auth, { ...PAGE, q, clubId: null, addedRecently: false });
const officials = (auth: AuthCtx, q = "", invited: "open" | null = null) => listOfficialsPage(auth, { ...PAGE, q, role: null, invited, freeOn: null });

/** What each of the five lists has. */
async function listTotals(auth: AuthCtx) {
  return {
    players: (await players(auth)).total,
    clubs: (await listClubsForConsole(auth, PAGE)).total,
    teams: (await listTeamsForConsole(auth, { ...PAGE, unattached: false })).total,
    officials: (await officials(auth)).total,
    venues: (await listVenues(auth)).length,
  };
}

describe.skipIf(!HAS_DB)("directorySummary", () => {
  beforeEach(() => {
    stubOutboxEnv();
    transport.deliver.mockImplementation(async () => ({ ok: true, providerId: `re_test_${randomUUID()}` }));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("counts what each list has, and the pairs, the courts and the invites that wait, of its own organisation only", async () => {
    const [mine, theirs] = [await seedOrg(), await seedOrg()];
    const { auth } = mine;
    // Two records of one name and date of birth are one pair; the other three people are nobody's.
    for (const name of ["Ann Lee", "Ann Lee", "Ben Ode", "Cat Roy", "Dee Fox"]) await person(auth, name);
    const club = await createClub(auth, { name: "Riverside" });
    await createClub(auth, { name: "Northgate" });
    for (const name of ["Riverside A", "Riverside B", "Riverside C"]) await createTeam(auth, { name, club_id: club.id });
    for (const name of ["Eve", "Flo", "Gus", "Hal"]) await official(auth, name);
    // One court open on Mondays and two with no hours; the archived court and the archived venue have none either.
    const hall = await venue(auth, "Main Hall");
    await court(auth, hall, "Court 1");
    for (const name of ["Court 2", "Court 3"]) await court(auth, hall, name, false);
    await archiveCourt(auth, await court(auth, hall, "Old court", false));
    const closed = await venue(auth, "Old Hall");
    await court(auth, closed, "Court 1", false);
    await archiveVenue(auth, closed);
    // Another organisation has one more of each.
    for (const name of ["Ann Lee", "Ann Lee"]) await person(theirs.auth, name);
    await createClub(theirs.auth, { name: "Elsewhere" });
    await createTeam(theirs.auth, { name: "Elsewhere A" });
    await official(theirs.auth, "Ivy");
    await court(theirs.auth, await venue(theirs.auth, "Elsewhere Hall"), "Court 1", false);

    const counts = { players: 5, clubs: 2, teams: 3, officials: 4, venues: 1 };
    const attention = { duplicates: 1, courtsWithoutHours: 2, invitesPending: 0 };
    expect([await directoryCounts(auth), await directoryAttention(auth)]).toEqual([counts, attention]);
    expect(await listTotals(auth)).toEqual(counts);
    expect(await directorySummary(auth)).toEqual({ ...counts, attention });
    expect(await directorySummary({ ...auth, role: "viewer" }), "a viewer's menu has no use for what waits").toEqual({ ...counts, attention: null });
  });

  it("the invites that wait are the officials on the list it leads to: not once it is accepted, taken back or has run out", async () => {
    const { auth } = await seedOrg();
    const invite = async (name: string) =>
      (await inviteOfficial(auth, await official(auth, name), `${name}-${randomUUID().slice(0, 8)}@x.test`, "https://console.test")).claim.id;
    await official(auth, "never");
    await invite("open");
    await invite("another");
    await sql`update person_claims set expires_at = now() - interval '1 day' where id = ${await invite("ran")}`;
    await sql`update person_claims set revoked_at = now() where id = ${await invite("back")}`;
    const user = await makeUser("linked");
    const accepted = await invite("accepted");
    await sql`update persons set user_id = ${user.id} where id = (select person_id from person_claims where id = ${accepted})`;
    // Left open on purpose: having a login is what counts.
    expect((await directoryAttention(auth)).invitesPending).toBe(2);
    const open = await officials(auth, "", "open");
    expect([open.total, open.items.map((o) => o.display_name)]).toEqual([2, ["another", "open"]]);
    const counts = await directoryCounts(auth);
    expect([counts.officials, (await officials(auth)).total]).toEqual([6, 6]);
    expect(counts.players).toBe((await players(auth)).total);
  });

  it("an organisation with nothing yet is noughts", async () => {
    const { auth } = await seedOrg();
    expect(await directorySummary(auth)).toEqual({
      players: 0, clubs: 0, teams: 0, officials: 0, venues: 0, attention: { duplicates: 0, courtsWithoutHours: 0, invitesPending: 0 },
    });
  });
});

describe.skipIf(!HAS_DB)("searchDirectory", () => {
  it("finds a player, a club, a team, an official and a venue that share a word, in its own organisation only", async () => {
    const [mine, theirs] = [await seedOrg(), await seedOrg()];
    const ids: Record<string, string> = {};
    for (const [auth, keep] of [[mine.auth, true], [theirs.auth, false]] as const) {
      const made = {
        players: await person(auth, "Harbour Jones"),
        clubs: (await createClub(auth, { name: "Harbour Club" })).id,
        teams: (await createTeam(auth, { name: "Harbour Juniors" })).id,
        officials: await official(auth, "Una Harbour"),
        venues: await venue(auth, "Harbour Hall"),
      };
      if (keep) Object.assign(ids, made);
    }
    await person(mine.auth, "Someone Else");
    await archiveVenue(mine.auth, await venue(mine.auth, "Old Harbour Hall"));
    expect(await searchDirectory(mine.auth, "  HARBOUR ")).toEqual([
      { section: "players", items: [{ id: ids.players, name: "Harbour Jones" }], total: 1 },
      { section: "clubs", items: [{ id: ids.clubs, name: "Harbour Club" }], total: 1 },
      { section: "teams", items: [{ id: ids.teams, name: "Harbour Juniors" }], total: 1 },
      { section: "officials", items: [{ id: ids.officials, name: "Una Harbour" }], total: 1 },
      { section: "venues", items: [{ id: ids.venues, name: "Harbour Hall" }], total: 1 },
    ]);
  });

  it("gives five of each and says how many there are, as the list of the same words does", async () => {
    const { auth } = await seedOrg();
    for (let n = 1; n <= 7; n++) {
      await person(auth, `Harbour ${n}`, `200${n}-01-01`);
      await official(auth, `Harbour ${n}`);
      // Found by a court's name, as on the Venues list; an archived court finds nothing.
      await court(auth, await venue(auth, `Hall ${n}`), `Harbour ${n}`);
    }
    await archiveCourt(auth, await court(auth, await venue(auth, "Hall 8"), "Harbour 8"));
    const found = await searchDirectory(auth, "harbour");
    const five = (word: string) => [1, 2, 3, 4, 5].map((n) => `${word} ${n}`);
    expect(found.map((g) => [g.section, g.total, g.items.map((i) => i.name)])).toEqual([
      ["players", 7, five("Harbour")], ["clubs", 0, []], ["teams", 0, []], ["officials", 7, five("Harbour")], ["venues", 7, five("Hall")],
    ]);
    expect([(await players(auth, "harbour")).total, (await officials(auth, "harbour")).total]).toEqual([7, 7]);
  });

  it("reads %, _ and \\ as themselves, and nothing typed finds nothing", async () => {
    const { auth } = await seedOrg();
    for (const name of ["100% Fair", "snake_case", "back\\slash", "Plain"]) {
      await createClub(auth, { name });
      await venue(auth, name);
    }
    const table: [q: string, found: string][] = [["%", "100% Fair"], ["_", "snake_case"], ["\\", "back\\slash"]];
    for (const [q, name] of table) {
      const found = await searchDirectory(auth, q);
      expect(found.filter((g) => g.total > 0).map((g) => [g.section, g.items.map((i) => i.name)]), q).toEqual([["clubs", [name]], ["venues", [name]]]);
    }
    expect(table).toHaveLength(3);
    expect(await searchDirectory(auth, "   ")).toEqual([]);
  });
});
