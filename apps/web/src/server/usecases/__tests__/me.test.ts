// PROMPT-53 /me reads and writes: cross-org isolation (user A never sees
// user B's persons), RSVP upsert semantics, guardian-gated consent with tag
// revalidation, QR check-in defaulting. Real Postgres required.
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { MyFixture, MyPerson, MyTeam } from "@/server/api-v1/schemas";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { createStages, generateStageFixtures } from "../stages";
import { startDivision } from "../schedule";
import { createPerson } from "../persons";
import { getFixtureState } from "../fixtures";
import { finalizeFixture, scoreEvent } from "../scoring";
import { withdrawEntrantCascade } from "../withdrawal";
import { archiveDivision } from "../divisions";
import { commitImport, createImport } from "../imports";
import { declaredVariant, seedBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { truthRig } from "./_americano-truth-rig";
import {
  listMyCareerStats,
  listMyFixtures,
  setMyAvailability,
  checkInToFixture,
  stampFixtureCheckIn,
  listMyPersons,
  listMyPlayerStats,
  setMyConsent,
} from "../me";

// Every export an entrant write fires after commit is stubbed too
// (`refreshEntrantPublicPages`): the seed below creates entrants, and a stub
// missing one of them breaks that seed, not the test.
vi.mock("@/server/public-site/revalidate", () => ({
  fireDivisionRevalidate: vi.fn(),
  firePersonRevalidate: vi.fn(async () => {}),
  fireScoreRevalidate: vi.fn(async () => {}),
  dropNamedPublicDocuments: vi.fn(),
  expireCompetitionShell: vi.fn(async () => {}),
}));
import { firePersonRevalidate } from "@/server/public-site/revalidate";

import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
const HAS_DB = !!process.env.DATABASE_URL;

const DIVISION_CONFIG = {
  resultMode: "score",
  allowDraws: true,
  points: { w: 3, d: 1, l: 0 },
  progressScore: false,
};

async function makeUser(name: string): Promise<string> {
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`${name}-${randomUUID().slice(0, 8)}@test.local`}, ${name}, true)
    returning id`;
  return id;
}

async function seedOrg(tag: string): Promise<{ orgId: string; ownerId: string; owner: AuthCtx }> {
  const suffix = randomUUID().slice(0, 8);
  const ownerId = await makeUser("owner");
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by)
    values (${`Me ${tag} ${suffix}`}, ${`me-${tag}-${suffix}`}, ${ownerId}) returning id`;
  await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${ownerId}, 'owner')`;
  await setOrgPlan(orgId);
  await sql`
    insert into sports (key, name, module_version, position_catalog)
    values ('generic', 'Generic', '1.0.0', ${sql.json({ groups: [], lineup: { size: 1, benchMax: 0 } })})
    on conflict (key) do nothing`;
  await sql`
    insert into sport_variants (sport_key, key, name, config, is_system)
    values ('generic', 'score', 'Score', ${sql.json(DIVISION_CONFIG)}, true)
    on conflict do nothing`;
  const owner: AuthCtx = {
    orgId,
    via: "session",
    userId: ownerId,
    role: "owner",
    keyId: null,
  };
  return { orgId, ownerId, owner };
}

/** Division of 4 individual entrants (or `names`), each backed by a person; fixtures generated + started. */
async function rig(
  owner: AuthCtx,
  opts: { dob?: string | null; names?: readonly string[]; kind?: "league" | "knockout" } = {},
) {
  const competition = await createCompetition(owner, {
    ends_on: "2030-12-31",
    name: "Me Cup " + randomUUID().slice(0, 6),
    visibility: "public",
    branding: {},
  });
  const division = await createDivision(owner, competition.id, {
    name: "Open",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  const persons = [];
  for (const n of opts.names ?? ["Ada", "Ben", "Cal", "Dee"]) {
    persons.push(
      await createPerson(owner, {
        full_name: n,
        consent: {},
        dob: opts.dob ?? null,
      } as never),
    );
  }
  const entrants = await createEntrants(
    owner,
    division.id,
    persons.map((p, i) => ({
      kind: "individual" as const,
      display_name: p.full_name,
      seed: i + 1,
      members: [
        {
          person_id: p.id,
          squad_number: null,
          default_position_key: null,
          is_captain: false,
          roles: [],
        },
      ],
    })),
  );
  const [stage] = await createStages(owner, division.id, {
    seq: 1,
    kind: opts.kind ?? "league",
    name: "L",
    config: {},
  });
  const { fixtures } = await generateStageFixtures(owner, stage.id);
  await startDivision(owner, division.id);
  return { competition, division, persons, entrants, fixtures };
}

/** One event on a match's ledger, through the scoring door. */
async function post(auth: AuthCtx, fixtureId: string, type: string, payload: Record<string, unknown>): Promise<void> {
  const { last_seq } = await getFixtureState(auth, fixtureId);
  await scoreEvent(auth, fixtureId, { expected_seq: last_seq, type, payload } as never);
}
/** Start a match and give it its score, home first. */
async function decide(auth: AuthCtx, fixtureId: string, p1Score: number, p2Score: number): Promise<void> {
  await post(auth, fixtureId, "core.start", {});
  await post(auth, fixtureId, "generic.result", { p1Score, p2Score });
}
/** One roster line for a person. */
const member = (p: { id: string }) => ({ person_id: p.id, squad_number: null, default_position_key: null, is_captain: false, roles: [] });
/** A login for one of the rig's players. */
async function claim(personId: string): Promise<string> {
  const player = await makeUser("player");
  await sql`update persons set user_id = ${player} where id = ${personId}`;
  return player;
}

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("player home /me (PROMPT-53)", () => {
  it("cross-org isolation: my persons across orgs, nobody else's", async () => {
    const a = await seedOrg("a");
    const b = await seedOrg("b");
    const rigA = await rig(a.owner);
    const rigB = await rig(b.owner);
    const player = await makeUser("player");
    const stranger = await makeUser("stranger");
    // Claim Ada in org A and Ben in org B for the same login.
    await sql`update persons set user_id = ${player} where id = ${rigA.persons[0].id}`;
    await sql`update persons set user_id = ${player} where id = ${rigB.persons[1].id}`;

    const mine = await listMyFixtures(player);
    const orgs = new Set(mine.upcoming.map((f) => f.org_name));
    expect(orgs.size).toBe(2);
    // League of 4: each entrant plays 3.
    expect(mine.upcoming.filter((f) => f.person_id === rigA.persons[0].id)).toHaveLength(3);
    expect(mine.teams).toHaveLength(2);

    const theirs = await listMyFixtures(stranger);
    expect(theirs.upcoming).toHaveLength(0);
    expect(theirs.teams).toHaveLength(0);

    const personsList = await listMyPersons(player);
    expect(personsList.map((p) => p.full_name).sort()).toEqual(["Ada", "Ben"]);
    // dob never rides out on the /me payload.
    expect(Object.keys(personsList[0])).not.toContain("dob");
  });

  it("hasPhotoFeature is false for a person only linked as an official — officials have no photo upload", async () => {
    const { owner, orgId } = await seedOrg("official-photo");
    const { persons } = await rig(owner);
    const refPerson = await createPerson(owner, {
      full_name: "Ref Sam",
      consent: {},
      dob: null,
    } as never);
    const [official] = await sql<{ id: string }[]>`
      insert into officials (org_id, person_id, display_name, role_keys)
      values (${orgId}, ${refPerson.id}, ${refPerson.full_name}, ${sql.json(["referee"])})
      returning id`;
    expect(official).toBeDefined();
    // #402 / V348 — an official-ONLY person lives in the 'official' lane, which
    // is precisely what lets one login hold a player person AND an official one
    // in the same org under persons_org_user_lane_uq. `inviteOfficial` mints it
    // that way in production (officials.ts is the only official-lane insert);
    // this hand-rolled setup bypasses that rail, so it stamps the lane itself.
    // Setup only — the two hasPhotoFeature assertions below are untouched.
    await sql`update persons set lane = 'official' where id = ${refPerson.id}`;

    const player = await makeUser("player");
    await sql`update persons set user_id = ${player} where id = ${persons[0].id}`;
    await sql`update persons set user_id = ${player} where id = ${refPerson.id}`;

    const personsList = await listMyPersons(player);
    const rostered = personsList.find((p) => p.id === persons[0].id)!;
    const officialOnly = personsList.find((p) => p.id === refPerson.id)!;
    expect(rostered.hasPhotoFeature).toBe(true);
    expect(officialOnly.hasPhotoFeature).toBe(false);
  });

  it("tells a player's record from an official's in one club, and names the club by id", async () => {
    const { owner, orgId } = await seedOrg("two-records");
    const { persons } = await rig(owner);
    // The official-lane record `inviteOfficial` mints (V348), held by the same login as the player's.
    const refPerson = await createPerson(owner, { full_name: "Ada (referee)", consent: {}, dob: null, lane: "official" } as never);
    const player = await makeUser("player");
    await sql`update persons set user_id = ${player} where id in (${persons[0].id}, ${refPerson.id})`;

    const mine = await listMyPersons(player);
    expect(mine.map((p) => [p.id, p.lane, p.org_id]).sort()).toEqual(
      [
        [persons[0].id, "player", orgId],
        [refPerson.id, "official", orgId],
      ].sort(),
    );
    // The route answers these rows as they are, so the API's own description of one has to name every field of it.
    for (const row of mine) expect(() => MyPerson.strict().parse(row), row.lane).not.toThrow();
  });

  it("withdrawn entrants drop out of /me", async () => {
    const { owner } = await seedOrg("w");
    const { persons, entrants } = await rig(owner);
    const player = await makeUser("player");
    await sql`update persons set user_id = ${player} where id = ${persons[0].id}`;
    expect((await listMyFixtures(player)).upcoming.length).toBeGreaterThan(0);
    await sql`update entrants set status = 'withdrawn' where id = ${entrants[0].id}`;
    expect((await listMyFixtures(player)).upcoming).toHaveLength(0);
  });

  // Sport: generic. Which list a match is in is read off its status, which one fold rule writes for every sport.
  it("a match is a result from the moment it is decided: every way a match ends is listed, and none is still to come", async () => {
    const { owner } = await seedOrg("results");
    const { persons } = await rig(owner, { names: ["Ada", "Ben", "Cal", "Dee", "Eli", "Fay"] });
    const player = await claim(persons[0].id);
    const before = await listMyFixtures(player);
    expect(before.upcoming, "a league of six: five matches each").toHaveLength(5);
    expect(before.results).toEqual([]);

    const against = (name: string) => before.upcoming.find((f) => f.opponent_name === name)!.id;
    const [{ id: calEntrant }] = await sql<{ id: string }[]>`
      select em.entrant_id as id from entrant_members em where em.person_id = ${persons[2].id}`;
    for (const name of ["Ben", "Dee", "Eli"]) await post(owner, against(name), "core.start", {});
    await post(owner, against("Ben"), "generic.result", { p1Score: 2, p2Score: 1 });
    await post(owner, against("Dee"), "generic.result", { p1Score: 0, p2Score: 1 });
    await finalizeFixture(owner, against("Dee"), (await getFixtureState(owner, against("Dee"))).last_seq);
    await post(owner, against("Cal"), "core.forfeit", { by: calEntrant, reason: "walkover" });
    await post(owner, against("Eli"), "core.abandon", { reason: "rain" });

    const ended = ["Ben", "Cal", "Dee", "Eli"];
    const statuses = await sql<{ status: string }[]>`
      select status from fixtures where id in ${sql(ended.map(against))} order by status`;
    expect(statuses.map((r) => r.status), "premise: each ended its own way").toEqual([
      "abandoned", "decided", "finalized", "forfeited",
    ]);

    const after = await listMyFixtures(player);
    expect(after.results.map((r) => r.opponent_name).sort()).toEqual(ended);
    expect(after.upcoming.map((f) => f.opponent_name)).toEqual(["Fay"]);
    expect(after.results.find((r) => r.opponent_name === "Eli")!.abandon_reason, "what its line says instead of a result").toBe("rain");
  });

  it("a round sat out, and a match a withdrawal took away before it was played, are neither results nor to come", async () => {
    const { owner } = await seedOrg("no-match");
    // Three in a knockout: the first seed sits round one out.
    const cup = await rig(owner, { names: ["Ada", "Ben", "Cal"], kind: "knockout" });
    const [{ id: seedEntrant }] = await sql<{ id: string }[]>`
      select entrant_id as id from entrant_members where person_id = ${cup.persons[0].id}`;
    const [bye] = await sql<{ id: string; status: string }[]>`
      select id, status from fixtures
       where division_id = ${cup.division.id} and outcome ->> 'reason' = 'bye'
         and (home_entrant_id = ${seedEntrant} or away_entrant_id = ${seedEntrant})`;
    expect(bye?.status, "premise: the bye is stored as an ended match").toBe("forfeited");
    const seed = await listMyFixtures(await claim(cup.persons[0].id));
    expect(seed.results).toEqual([]);
    expect(seed.upcoming.map((f) => f.id), "the final she waits in, not the bye").not.toContain(bye!.id);
    expect(seed.upcoming).toHaveLength(1);

    const league = await rig(owner);
    const ben = await claim(league.persons[1].id);
    await withdrawEntrantCascade(owner, league.entrants[0].id);
    const gone = await sql<{ status: string }[]>`
      select status from fixtures
       where division_id = ${league.division.id} and ${league.entrants[0].id} in (home_entrant_id, away_entrant_id)`;
    expect(gone.map((r) => r.status), "premise: the withdrawn player's three matches are taken away").toEqual([
      "abandoned", "abandoned", "abandoned",
    ]);
    const left = await listMyFixtures(ben);
    expect(left.results).toEqual([]);
    expect(left.upcoming.map((f) => f.opponent_name).sort()).toEqual(["Cal", "Dee"]);
  });

  it("upcoming: by date, then the ones without; an answer outlives its match losing the date and is there when it has one again", async () => {
    const { owner } = await seedOrg("dates");
    const { persons } = await rig(owner);
    const player = await claim(persons[0].id);
    const [a, b, c] = (await listMyFixtures(player)).upcoming.map((f) => f.id);
    const setDate = (id: string, at: string | null) => sql`update fixtures set scheduled_at = ${at} where id = ${id}`;
    await setDate(a!, "2030-05-02T10:00:00Z");
    await setDate(c!, "2030-05-01T10:00:00Z");
    expect((await listMyFixtures(player)).upcoming.map((f) => f.id)).toEqual([c, a, b]);

    await setMyAvailability(player, c!, { status: "maybe", note: "late shift" });
    await setDate(c!, null);
    const undated = (await listMyFixtures(player)).upcoming;
    expect(undated[0]!.id, "the one still dated leads").toBe(a);
    await setDate(c!, "2030-06-01T10:00:00Z");
    const again = (await listMyFixtures(player)).upcoming.find((f) => f.id === c)!;
    expect(again.availability).toEqual({ status: "maybe", note: "late shift" });
  });

  it("results: the newest first, a match with no date by when it finished", async () => {
    const { owner } = await seedOrg("newest");
    const { persons } = await rig(owner, { names: ["Ada", "Ben", "Cal", "Dee", "Eli"] });
    const player = await claim(persons[0].id);
    const ids = (await listMyFixtures(player)).upcoming.map((f) => f.id).sort();
    for (const id of ids) await decide(owner, id, 2, 1);
    // In the order of their ids, which is what an undated list fell back to: the last finished first, and one dated between them.
    const days = ["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-04"];
    for (const [i, id] of ids.entries()) await sql`update fixtures set finished_at = ${`${days[i]}T12:00:00Z`} where id = ${id}`;
    await sql`update fixtures set scheduled_at = '2026-03-02T18:00:00Z', finished_at = '2026-06-01T12:00:00Z' where id = ${ids[1]!}`;
    expect((await listMyFixtures(player)).results.map((r) => r.id)).toEqual([ids[3], ids[2], ids[1], ids[0]]);
    // Decided before its day came (a walkover given in January for a match in March): it does not wait on top for that day.
    await sql`update fixtures set scheduled_at = '2031-03-01T12:00:00Z' where id = ${ids[0]!}`;
    expect((await listMyFixtures(player)).results.map((r) => r.id)).toEqual([ids[3], ids[2], ids[1], ids[0]]);
  });

  it("a division the organiser archived is in none of the three lists", async () => {
    const { owner } = await seedOrg("archived");
    const { persons, division } = await rig(owner);
    const player = await claim(persons[0].id);
    await decide(owner, (await listMyFixtures(player)).upcoming[0]!.id, 2, 1);
    const sizes = async () => {
      const l = await listMyFixtures(player);
      return [l.upcoming.length, l.results.length, l.teams.length];
    };
    expect(await sizes(), "premise: something in each").toEqual([2, 1, 1]);
    await archiveDivision(owner, division.id);
    expect(await sizes()).toEqual([0, 0, 0]);
  });

  it("an archived competition promises no match to come, and is no team of hers", async () => {
    const { owner } = await seedOrg("archived-comp");
    const { persons, competition } = await rig(owner);
    const player = await claim(persons[0].id);
    const sizes = async () => {
      const l = await listMyFixtures(player);
      return [l.upcoming.length, l.teams.length];
    };
    expect(await sizes(), "premise").toEqual([3, 1]);
    await sql`update competitions set status = 'archived' where id = ${competition.id}`;
    expect(await sizes()).toEqual([0, 0]);
  });

  it("a match being played stays whatever its date; one still to start stays through its day at the venue", async () => {
    const { owner, orgId } = await seedOrg("midnight");
    const { persons } = await rig(owner);
    const player = await claim(persons[0].id);
    // American Samoa keeps UTC-11 all year, so its day starts at 11:00 UTC: never the database's own midnight.
    await sql`update organizations set timezone = 'Pacific/Pago_Pago' where id = ${orgId}`;
    const HOUR = 3_600_000;
    const dayStart = Math.floor((Date.now() - 11 * HOUR) / (24 * HOUR)) * 24 * HOUR + 11 * HOUR;
    const [playing, today, yesterday] = (await listMyFixtures(player)).upcoming.map((f) => f.id);
    const at = (id: string, ms: number) => sql`update fixtures set scheduled_at = ${new Date(ms).toISOString()} where id = ${id}`;
    await post(owner, playing!, "core.start", {});
    await at(playing!, dayStart - 30 * 60_000);
    await at(today!, dayStart + 60_000);
    await at(yesterday!, dayStart - 60_000);
    expect((await listMyFixtures(player)).upcoming.map((f) => f.id)).toEqual([playing, today]);
  });

  it("a match being played with no date is due now; one nobody has scored for a day comes last, dated or not, and never goes", async () => {
    const { owner } = await seedOrg("forgotten");
    const { persons } = await rig(owner, { names: ["Ada", "Ben", "Cal", "Dee", "Eli", "Fay", "Gil"] });
    const player = await claim(persons[0].id);
    const mine = (await listMyFixtures(player)).upcoming.map((f) => f.id);
    expect(mine, "premise: a league of seven, six matches each").toHaveLength(6);
    const [idle, idleUndated, playing, playingUndated, next, waiting] = mine as [string, string, string, string, string, string];
    const HOUR = 3_600_000;
    // The club keeps UTC, whose day began before both dated ones: each was due earlier than today, so only being in play keeps it.
    const midnight = Math.floor(Date.now() / (24 * HOUR)) * 24 * HOUR;
    for (const [id, due, scored] of [
      [idle, midnight - 72 * HOUR, "3 days"],
      [idleUndated, null, "2 days"],
      [playing, midnight - HOUR, "2 hours"],
      [playingUndated, null, "2 hours"],
    ] as const) {
      await post(owner, id, "core.start", {});
      await sql`update fixtures set scheduled_at = ${due === null ? null : new Date(due).toISOString()} where id = ${id}`;
      await sql`update match_states set updated_at = now() - ${scored}::interval where fixture_id = ${id}`;
    }
    await sql`update fixtures set scheduled_at = ${new Date(midnight + 30 * 24 * HOUR).toISOString()} where id = ${next}`;
    const { upcoming } = await listMyFixtures(player);
    expect(upcoming.map((f) => f.id)).toEqual([playing, playingUndated, next, waiting, idle, idleUndated]);
    expect(upcoming.filter((f) => f.live_stale).map((f) => f.id)).toEqual([idle, idleUndated]);
  });

  it("teams: each entry once, with the club it is in, whether the player is in it alone, and the name the club has for them", async () => {
    const a = await seedOrg("teams-a");
    const b = await seedOrg("teams-b");
    // Two clubs of one name, as the default "My organization" makes them: only the id tells them apart.
    await sql`update organizations set name = 'Same Name' where id in (${a.orgId}, ${b.orgId})`;
    const singles = await rig(a.owner);
    const elsewhere = await rig(b.owner, { names: ["Ada W", "Ben W"] });
    const ada = singles.persons[0]!;
    const player = await claim(ada.id);
    await sql`update persons set user_id = ${player} where id = ${elsewhere.persons[0]!.id}`;
    // Somebody is in a division once, so the pair and the team are in two others of the same club.
    const doubles = await rig(a.owner, { names: ["Kim", "Lee"] });
    const squads = await rig(a.owner, { names: ["Mo", "Nia"] });
    const zed = await createPerson(a.owner, { full_name: "Zed", consent: {}, dob: null } as never);
    const [pair] = await createEntrants(a.owner, doubles.division.id, [
      { kind: "pair" as const, display_name: "Ada / Zed", seed: 3, members: [member(ada), member(zed)] },
    ]);
    // A team that carries the player's own name is still a team: what it was entered as decides, never the name.
    const [squad] = await createEntrants(a.owner, squads.division.id, [
      { kind: "team" as const, display_name: "Ada", seed: 3, members: [member(ada)] },
    ]);

    const { teams } = await listMyFixtures(player);
    const seen = Object.fromEntries(teams.map((t) => [t.entrant_id, [t.kind, t.org_id, t.person_name]]));
    expect(teams, "each entry once").toHaveLength(4);
    expect(seen).toEqual({
      [singles.entrants[0]!.id]: ["individual", a.orgId, "Ada"],
      [pair!.id]: ["pair", a.orgId, "Ada"],
      [squad!.id]: ["team", a.orgId, "Ada"],
      [elsewhere.entrants[0]!.id]: ["individual", b.orgId, "Ada W"],
    });
    // Two clubs sharing a name are not shuffled together: the page groups them in this order.
    expect(teams.filter((t, i) => t.org_id !== teams[i - 1]?.org_id), "one run of entries for each club").toHaveLength(2);
    for (const t of teams) expect(() => MyTeam.strict().parse(t), t.entrant_name).not.toThrow();
  });

  // Generic, the americano rig's own sport: the draw is the same usecase for every sport it is offered in.
  it("the pairs an americano draw makes are no teams of hers; the matches they play are still hers", async () => {
    const night = await truthRig({ players: 8, rounds: 3 });
    const player = await claim(night.persons[0]!);
    const { upcoming, teams } = await listMyFixtures(player);
    const [{ pairs }] = await sql<{ pairs: number }[]>`
      select count(distinct em.entrant_id)::int as pairs
      from entrant_members em join entrants e on e.id = em.entrant_id
      where em.person_id = ${night.persons[0]!} and e.kind = 'pair'`;
    expect(pairs, "premise: the draw put her in pairs").toBeGreaterThan(0);
    expect(teams.map((t) => [t.entrant_id, t.kind])).toEqual([[night.ids[0], "individual"]]);
    expect(upcoming, "a match a round, played as those pairs").toHaveLength(3);
  });

  it("a player the directory import entered in a singles sport plays alone there; in a team sport the entry is the team it says", async () => {
    const { owner } = await seedOrg("imported");
    const { competition } = await rig(owner);
    // Two sports that differ in the one thing asked, what may enter: badminton takes players and pairs, football teams.
    const division = (sport: string, variant: string, slug: string) =>
      createDivision(owner, competition.id, { name: slug, slug, sport_key: sport, variant_key: variant, config: {} } as never);
    await division("badminton", declaredVariant("badminton", "bwf"), "singles");
    await division("football", declaredVariant("football", "11-a-side"), "reds");
    const csv = ["Team,Player,Division", "Hana Solo,Hana Solo,singles", "Borough Reds,Bo Two,reds"].join("\r\n");
    const { importId } = await createImport(owner, { filename: "import.csv", contentType: "text/csv", buffer: Buffer.from(csv, "utf8") });
    await commitImport(owner, importId, null);
    const seen: Record<string, unknown> = {};
    for (const name of ["Hana Solo", "Bo Two"]) {
      const [person] = await sql<{ id: string }[]>`select id from persons where org_id = ${owner.orgId} and full_name = ${name}`;
      const { teams } = await listMyFixtures(await claim(person!.id));
      const stored = await sql<{ kind: string }[]>`select kind from entrants where id in ${sql(teams.map((t) => t.entrant_id))}`;
      expect(stored.map((e) => e.kind), "premise: the import stores both as teams").toEqual(["team"]);
      seen[name] = teams.map((t) => [t.entrant_name, t.kind]);
    }
    expect(seen).toEqual({ "Hana Solo": [["Hana Solo", "individual"]], "Bo Two": [["Borough Reds", "team"]] });
  });

  // Generic: which divisions a sport is made of, and how many matches each had, is counted off the fixtures for every sport.
  it("career: a sport names every division it counts, each with its own finished matches, and those add up to the sport's", async () => {
    const { owner } = await seedOrg("career-divisions");
    const cup = await rig(owner);
    const plate = await rig(owner, { names: ["Eve", "Fay"] });
    const ada = await claim(cup.persons[0].id);
    // She is in the plate's division too, on somebody's side.
    await sql`update entrant_members set person_id = ${cup.persons[0].id} where entrant_id = ${plate.entrants[0].id}`;
    const matches = (await listMyFixtures(ada)).upcoming;
    const inCup = matches.filter((f) => f.competition_slug === cup.competition.slug).map((f) => f.id);
    expect([inCup.length, matches.length], "premise").toEqual([3, 4]);
    await decide(owner, inCup[0]!, 2, 1);
    await decide(owner, inCup[1]!, 0, 1);
    await post(owner, inCup[2]!, "core.start", {});
    await decide(owner, matches.find((f) => !inCup.includes(f.id))!.id, 1, 0);

    const [sport, ...others] = await listMyCareerStats(ada);
    expect([others.length, sport!.sport_key, sport!.matches, sport!.divisions]).toEqual([0, "generic", 3, 2]);
    const { slug: org_slug, name: org_name } = (await sql<{ slug: string; name: string }[]>`select slug, name from organizations where id = ${owner.orgId}`)[0]!;
    const row = (r: typeof cup, n: number) => ({
      org_name, org_slug, competition_name: r.competition.name, competition_slug: r.competition.slug,
      division_name: r.division.name, division_slug: r.division.slug, matches: n,
    });
    const byName = (a: { competition_name: string }, b: { competition_name: string }) => a.competition_name.localeCompare(b.competition_name);
    expect([...sport!.by_division].sort(byName)).toEqual([row(cup, 2), row(plate, 1)].sort(byName));
  });

  it("someone who withdrew keeps the results she played, and is shown nothing the withdrawal took away unplayed", async () => {
    const { owner } = await seedOrg("withdrew");
    const played = await rig(owner);
    const ada = await claim(played.persons[0].id);
    const mine = (await listMyFixtures(ada)).upcoming.map((f) => f.id);
    await decide(owner, mine[0]!, 2, 1);
    await decide(owner, mine[1]!, 0, 1);
    await withdrawEntrantCascade(owner, played.entrants[0].id);
    const after = await listMyFixtures(ada);
    // Half her matches were played, so the third was given to the other side: hers too, as a loss.
    expect(after.results.map((r) => r.id).sort()).toEqual([...mine].sort());
    const given = after.results.find((r) => r.id === mine[2])!;
    expect(given.status).toBe("forfeited");
    expect((given.outcome as { loser?: string }).loser).toBe(played.entrants[0].id);
    expect([after.upcoming, after.teams], "she is in no team and owes no match").toEqual([[], []]);

    const unplayed = await rig(owner);
    const ben = await claim(unplayed.persons[1].id);
    await withdrawEntrantCascade(owner, unplayed.entrants[1].id);
    const taken = await sql<{ status: string }[]>`
      select status from fixtures where ${unplayed.entrants[1].id} in (home_entrant_id, away_entrant_id)`;
    expect(taken.map((r) => r.status), "premise: all three were taken away").toEqual(["abandoned", "abandoned", "abandoned"]);
    expect((await listMyFixtures(ben)).results).toEqual([]);
  });

  // Football only: a level result is HELD where the knockout has no decider to play, and the generic sport refuses one outright.
  it("a knockout match that ended level is a result, waiting for the organiser", async () => {
    const { auth, fixtureIds } = await seedBracket({
      sport: "football", variant: declaredVariant("football", "11-a-side"), stageKind: "knockout", entrants: 2, stageRules: {},
    });
    const id = fixtureIds[0]!;
    const ada = await createPerson(auth, { full_name: "Ada", consent: {}, dob: null } as never);
    await sql`
      insert into entrant_members (entrant_id, person_id, org_id)
      select home_entrant_id, ${ada.id}, ${auth.orgId} from fixtures where id = ${id}`;
    const player = await claim(ada.id);
    expect((await listMyFixtures(player)).upcoming.map((f) => f.id), "premise").toEqual([id]);
    await post(auth, id, "core.start", {});
    await post(auth, id, "football.period", { phase: "HT" });
    await post(auth, id, "football.period", { phase: "FT" });
    const after = await listMyFixtures(player);
    expect(after.results.map((r) => [r.id, r.status])).toEqual([[id, "needs_decision"]]);
    expect(after.upcoming).toEqual([]);
  });

  it("RSVP upserts (in → out keeps one row), 403 on a fixture that isn't mine", async () => {
    const { owner } = await seedOrg("r");
    const { persons, fixtures } = await rig(owner);
    const player = await makeUser("player");
    await sql`update persons set user_id = ${player} where id = ${persons[0].id}`;
    const myFixture = (await listMyFixtures(player)).upcoming[0];

    const first = await setMyAvailability(player, myFixture.id, {
      status: "in",
    });
    expect(first.status).toBe("in");
    const second = await setMyAvailability(player, myFixture.id, {
      status: "out",
      note: "away that weekend",
    });
    expect(second.status).toBe("out");
    expect(second.note).toBe("away that weekend");
    const rows = await sql`
      select 1 from fixture_availability
      where fixture_id = ${myFixture.id} and person_id = ${persons[0].id}`;
    expect(rows).toHaveLength(1);

    // A fixture between the OTHER entrants is not mine.
    const mineIds = (await listMyFixtures(player)).upcoming.map((f) => f.id);
    const other = fixtures.find((f) => !mineIds.includes(f.id))!;
    expect(other).toBeDefined();
    await expect(setMyAvailability(player, other.id, { status: "in" })).rejects.toMatchObject({
      status: 403,
      code: "NOT_YOUR_FIXTURE",
    });
  });

  it("check-in stamps presence, defaults RSVP to 'in', never clobbers an 'out'", async () => {
    const { owner } = await seedOrg("c");
    const { persons } = await rig(owner);
    const player = await makeUser("player");
    await sql`update persons set user_id = ${player} where id = ${persons[0].id}`;
    const [f1, f2] = (await listMyFixtures(player)).upcoming;

    // Fresh row: turning up answers the RSVP.
    const fresh = await checkInToFixture(player, f1.id);
    expect(fresh?.status).toBe("in");
    expect(fresh?.checked_in_at).not.toBeNull();

    // Existing 'out' answer survives a check-in.
    await setMyAvailability(player, f2.id, { status: "out" });
    const kept = await checkInToFixture(player, f2.id);
    expect(kept?.status).toBe("out");
    expect(kept?.checked_in_at).not.toBeNull();

    // No claimed person on the fixture → null (claim-first interstitial).
    const stranger = await makeUser("stranger");
    expect(await checkInToFixture(stranger, f1.id)).toBeNull();
  });

  it("stampFixtureCheckIn: inserts status 'in' + checked_in_at, re-stamps checked_in_at later on a second call, and (no identity guard at this layer) accepts a person/org unrelated to the fixture", async () => {
    const { owner, orgId } = await seedOrg("stamp");
    const { fixtures } = await rig(owner);
    const [f1] = fixtures;
    const solo = await createPerson(owner, { full_name: "Solo", consent: {}, dob: null } as never);

    // First call: fresh row, defaults to 'in'.
    const first = await stampFixtureCheckIn(solo.id, f1.id, orgId);
    expect(first.status).toBe("in");
    expect(first.checked_in_at).not.toBeNull();

    // Second call, 5ms later: the upsert's `set checked_in_at = now()` always
    // re-stamps (R6 — confirmed against the SQL, not the brief's premise).
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await stampFixtureCheckIn(solo.id, f1.id, orgId);
    expect(second.status).toBe("in");
    expect(new Date(second.checked_in_at!).getTime()).toBeGreaterThan(
      new Date(first.checked_in_at!).getTime(),
    );

    // A person from a different org, on a fixture they have no roster spot
    // on, still gets stamped: stampFixtureCheckIn trusts its caller-supplied
    // personId/fixtureId/orgId outright. The identity guard (is this person
    // actually rostered on this fixture, in this org) lives entirely in
    // myPersonOnFixture, which only checkInToFixture calls — Task 8's
    // signed-link caller must run the equivalent check itself before calling
    // stampFixtureCheckIn. No guard is added here.
    const other = await seedOrg("stamp-other");
    const otherRig = await rig(other.owner);
    const otherPerson = otherRig.persons[0];
    const unrelated = await stampFixtureCheckIn(otherPerson.id, f1.id, other.orgId);
    expect(unrelated.person_id).toBe(otherPerson.id);
    expect(unrelated.fixture_id).toBe(f1.id);
    expect(unrelated.status).toBe("in");
  });

  it("listMyPlayerStats: my snapshots labelled via the module model, isolated per user (G6)", async () => {
    const a = await seedOrg("stats");
    const rigA = await rig(a.owner);
    const player = await makeUser("statsplayer");
    const stranger = await makeUser("statsstranger");
    await sql`update persons set user_id = ${player} where id = ${rigA.persons[0].id}`;
    // Snapshot written by the stats folder in production — sport_key rides the
    // snapshot row; the module version comes from the division.
    await sql`
      insert into player_stat_snapshots (division_id, person_id, sport_key, stats, computed_through_seq)
      values (${rigA.division.id}, ${rigA.persons[0].id}, 'football', ${sql.json({ goals: 2, assists: 0 })}, 1)`;

    const mine = await listMyPlayerStats(player);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.division_slug).toBeTruthy();
    expect(mine[0]!.org_slug).toBeTruthy();
    const goals = mine[0]!.metrics.find((m) => m.key === "goals");
    expect(goals?.value).toBe(2);
    expect(mine[0]!.metrics.find((m) => m.key === "assists")).toBeUndefined();

    expect(await listMyPlayerStats(stranger)).toHaveLength(0);
  });

  // Round-3 review m7: /me linked to the player's PUBLIC card on consent and a
  // public competition alone, so on an org without player pages it opened the
  // card's refusal. The link now follows the rule every public link to the card
  // uses (`playerLinkId`): the view published the person's id (consent + the
  // org's player-page entitlement) and the division shows full names.
  it("listMyPlayerStats: the link to my public card follows the card's own terms — granted links; denied org, masked division or no consent does not", async () => {
    const a = await seedOrg("card");
    const rigA = await rig(a.owner);
    const player = await makeUser("cardplayer");
    const me = rigA.persons[0]!;
    await sql`update persons set user_id = ${player}, consent = ${sql.json({ public_name: true })} where id = ${me.id}`;
    await sql`
      insert into player_stat_snapshots (division_id, person_id, sport_key, stats, computed_through_seq)
      values (${rigA.division.id}, ${me.id}, 'football', ${sql.json({ goals: 2 })}, 1)`;
    const playerPages = async (value: boolean) => {
      await sql`
        insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason)
        values (${a.orgId}, 'dashboard.player_profiles', ${value}, 'test')
        on conflict (org_id, feature_key) do update set bool_value = excluded.bool_value`;
      await invalidateOrgEntitlements(a.orgId);
    };
    const card = async () => (await listMyPlayerStats(player)).map((s) => s.public_card);

    await playerPages(true);
    expect(await card(), "granted, consented, full names").toEqual([true]);

    await playerPages(false);
    expect(await card(), "player pages denied").toEqual([false]);

    await playerPages(true);
    await sql`update divisions set player_name_display = 'first_initial' where id = ${rigA.division.id}`;
    expect(await card(), "division masks names").toEqual([false]);

    await sql`update divisions set player_name_display = null where id = ${rigA.division.id}`;
    await sql`update persons set consent = ${sql.json({ public_name: false })} where id = ${me.id}`;
    expect(await card(), "consent withdrawn").toEqual([false]);
  });

  it("isPlayerOnly: claimed person + no org = true; members and strangers = false", async () => {
    const { owner, ownerId } = await seedOrg("po");
    const { persons } = await rig(owner);
    const player = await makeUser("player");
    await sql`update persons set user_id = ${player} where id = ${persons[0].id}`;

    const { isPlayerOnly } = await import("../me");
    expect(await isPlayerOnly(player)).toBe(true); // claimed, no memberships
    expect(await isPlayerOnly(ownerId)).toBe(false); // org member
    expect(await isPlayerOnly(await makeUser("stranger"))).toBe(false); // neither
  });

  it("consent flip persists, revalidates the person's public pages; guardian gate 403s", async () => {
    const { owner } = await seedOrg("g");
    const adult = await rig(owner);
    const player = await makeUser("player");
    await sql`update persons set user_id = ${player} where id = ${adult.persons[0].id}`;

    vi.mocked(firePersonRevalidate).mockClear();
    const updated = await setMyConsent(player, adult.persons[0].id, {
      public_name: true,
    });
    expect(updated.consent.public_name).toBe(true);
    expect(updated.consent_locked).toBe(false);
    expect(firePersonRevalidate).toHaveBeenCalledWith([adult.persons[0].id], { person: adult.persons[0].id });

    // Under-16: read shows locked, write 403s, organiser values hold.
    const minor = await rig(owner, { dob: "2013-01-01" });
    const kid = await makeUser("kid");
    await sql`update persons set user_id = ${kid} where id = ${minor.persons[0].id}`;
    const [kidPerson] = await listMyPersons(kid);
    expect(kidPerson.consent_locked).toBe(true);
    await expect(
      setMyConsent(kid, minor.persons[0].id, { public_name: true }),
    ).rejects.toMatchObject({
      status: 403,
      code: "CONSENT_LOCKED",
    });

    // Not my person → 404 (no oracle about other users' persons).
    await expect(
      setMyConsent(player, minor.persons[0].id, { public_name: true }),
    ).rejects.toMatchObject({
      status: 404,
    });
  });

  it("listMyFixtures rows parse against the published MyFixture contract (review finding #9) — court_id/venue_id and derived court_name/venue_name, not the retired venue/court_label", async () => {
    const { owner, orgId } = await seedOrg("contract");
    const { persons } = await rig(owner);
    const player = await makeUser("player");
    await sql`update persons set user_id = ${player} where id = ${persons[0].id}`;

    const before = await listMyFixtures(player);
    expect(before.upcoming.length).toBeGreaterThan(0);
    const targetId = before.upcoming[0]!.id;

    // A real venue/court by id (P9 cutover) attached to one of the player's
    // own fixtures — proves the derived court_name/venue_name resolve, not
    // just that the schema shape happens to line up.
    const [{ id: venueId }] = await sql<{ id: string }[]>`
      insert into venues (org_id, name) values (${orgId}, ${"Riverside"}) returning id`;
    const [{ id: courtId }] = await sql<{ id: string }[]>`
      insert into courts (venue_id, org_id, name, tags)
      values (${venueId}, ${orgId}, ${"Court 9"}, ${sql.array([])})
      returning id`;
    await sql`update fixtures set venue_id = ${venueId}, court_id = ${courtId} where id = ${targetId}`;

    const mine = await listMyFixtures(player);
    // Would throw pre-fix: the published schema still required `venue`/
    // `court_label` as present keys, which listMyFixtures stopped selecting —
    // parsing a REAL row (not a hand-built literal) is what catches that.
    for (const f of mine.upcoming) MyFixture.parse(f);

    const withCourt = mine.upcoming.find((f) => f.id === targetId)!;
    expect(withCourt.venue_name).toBe("Riverside");
    expect(withCourt.court_name).toBe("Court 9");

    // The OTHER half of contract drift, and the half a `.parse()` alone cannot
    // see: a field the usecase ships but the schema never declares is STRIPPED
    // by z.object rather than rejected, so the parse stays green while the
    // published contract quietly understates the payload. Reading the field
    // back off the PARSED value is what makes that visible — `venue_tz` has
    // been on the wire since V305 and undeclared here ever since, and the
    // times in this payload are unreadable without it.
    const parsed = MyFixture.parse(withCourt);
    expect(parsed.venue_tz).toBe(withCourt.venue_tz);
    expect(parsed.venue_tz).not.toBeUndefined();
  });

  // #14: listMyFixtures is a SUPERUSER, cross-org read (no withTenant/RLS) —
  // a court name is unique only WITHIN its venue, so it must venue-qualify
  // via the same rule the board/AI pack use, not show two indistinguishable
  // "Court 1" entries for two different physical courts.
  it("#14: disambiguates two same-named courts across two venues; never renders a bare uuid", async () => {
    const { owner, orgId } = await seedOrg("court-disambig");
    const { persons } = await rig(owner);
    const player = await makeUser("player");
    await sql`update persons set user_id = ${player} where id = ${persons[0].id}`;

    const before = await listMyFixtures(player);
    expect(before.upcoming.length).toBeGreaterThanOrEqual(2);
    const [f1, f2] = before.upcoming;

    const [{ id: venueA }] = await sql<{ id: string }[]>`
      insert into venues (org_id, name) values (${orgId}, ${"Riverside"}) returning id`;
    const [{ id: venueB }] = await sql<{ id: string }[]>`
      insert into venues (org_id, name) values (${orgId}, ${"Lakeside"}) returning id`;
    const [{ id: courtA }] = await sql<{ id: string }[]>`
      insert into courts (venue_id, org_id, name, tags)
      values (${venueA}, ${orgId}, ${"Court 1"}, ${sql.array([])}) returning id`;
    const [{ id: courtB }] = await sql<{ id: string }[]>`
      insert into courts (venue_id, org_id, name, tags)
      values (${venueB}, ${orgId}, ${"Court 1"}, ${sql.array([])}) returning id`;
    await sql`update fixtures set venue_id = ${venueA}, court_id = ${courtA} where id = ${f1!.id}`;
    await sql`update fixtures set venue_id = ${venueB}, court_id = ${courtB} where id = ${f2!.id}`;

    const mine = await listMyFixtures(player);
    for (const f of mine.upcoming) MyFixture.parse(f);
    const c1 = mine.upcoming.find((f) => f.id === f1!.id)!;
    const c2 = mine.upcoming.find((f) => f.id === f2!.id)!;
    expect(c1.court_name).toBe("Court 1 (Riverside)");
    expect(c2.court_name).toBe("Court 1 (Lakeside)");
    // Every fixture's own id/person_id/etc. are legitimately uuids — only the
    // NAME field is under test here.
    const uuidRe = /[0-9a-f]{8}-[0-9a-f]{4}-/i;
    for (const f of mine.upcoming) expect(f.court_name ?? "").not.toMatch(uuidRe);
  });
});
