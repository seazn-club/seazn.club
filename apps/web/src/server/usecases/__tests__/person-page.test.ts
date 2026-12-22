// What the organiser's page for one player reads: their teams, the divisions they are entered in, the matches they played, and the next
// one. Real Postgres required (row security, the appearance rule's SQL).
//
// Sport: football only. It has teams, a bench and named events, and WHICH match is a match played, in every sport, is asked of
// `playedFixtures`, which player-stats-career-team-players-r122.test.ts and player-matches-played-x-ps-1.test.ts sweep.
//
// Expected values come from what each test set up, never from the usecase.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { football } from "@seazn/engine/sports/football";
import { BYE_SLOT_LABEL } from "@/lib/bye-line";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createClub } from "../clubs";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants, patchEntrant } from "../entrants";
import { putLineup } from "../fixtures";
import { personPage } from "../person-page";
import { careerMatchesByDivision } from "../player-stats";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { createStages, generateStageFixtures } from "../stages";
import { createTeam, setTeamSquad } from "../teams";
import { seedFootballCatalog, seedOrg } from "./_seed";
import { WIN_SCRIPTS } from "./helpers/double-elim-sweep";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** An instant `ms` from now, to the second, as the database gives it back. */
const fromNow = (ms: number) => new Date(Math.floor((Date.now() + ms) / 1000) * 1000).toISOString();

async function person(orgId: string, name: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`insert into persons (org_id, full_name) values (${orgId}, ${name}) returning id`;
  return row!.id;
}

const member = (person_id: string) => ({ person_id, squad_number: null, default_position_key: null, is_captain: false, roles: [] });

/** A started football league of these teams, everyone meeting once. */
async function league(auth: AuthCtx, name: string, teams: Record<string, string[]>) {
  await seedFootballCatalog();
  const competition = await createCompetition(auth, { ends_on: "2030-12-31", name: `${name} ${randomUUID().slice(0, 8)}`, visibility: "private", branding: {} });
  const division = await createDivision(auth, competition.id, { name: `${name} Open`, sport_key: "football", variant_key: "default", config: {} });
  const entrants = await createEntrants(
    auth,
    division.id,
    Object.entries(teams).map(([display_name, people], i) => ({ kind: "team" as const, display_name, seed: i + 1, members: people.map(member) })),
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "L", config: {} });
  const { fixtures } = await generateStageFixtures(auth, stage!.id);
  await startDivision(auth, division.id);
  const idOf = new Map(entrants.map((e) => [e.display_name, e.id]));
  /** The one match between these two. */
  const between = (a: string, b: string) => {
    const pair = [idOf.get(a)!, idOf.get(b)!];
    return fixtures.find((f) => pair.includes(f.home_entrant_id!) && pair.includes(f.away_entrant_id!))!;
  };
  return { competition, division, stageId: stage!.id, idOf, between };
}
type League = Awaited<ReturnType<typeof league>>;

const at = (fixtureId: string, iso: string) => sql`update fixtures set scheduled_at = ${iso} where id = ${fixtureId}`;

/** Played through the scorer's own door: a goal for `winner`, then full time. */
async function play(auth: AuthCtx, l: League, a: string, b: string, winner: string): Promise<string> {
  const f = l.between(a, b);
  const winnerId = l.idOf.get(winner)!;
  const events = [
    { type: "core.start", payload: {} },
    ...WIN_SCRIPTS.football!({
      cfg: football.configSchema.parse({}) as Record<string, unknown>,
      home: f.home_entrant_id!,
      away: f.away_entrant_id!,
      winner: winnerId === f.home_entrant_id ? "home" : "away",
      winnerId,
    }),
  ];
  for (const [expected_seq, e] of events.entries()) await scoreEvent(auth, f.id, { expected_seq, ...e } as never);
  return f.id;
}

const careerTotal = async (personId: string, divisionIds: string[]) =>
  [...(await careerMatchesByDivision(sql, { by: "person", personId }, divisionIds)).values()].reduce((n, d) => n + d.matches, 0);

describe.skipIf(!HAS_DB)("personPage: what the organiser reads about one player", () => {
  it("lists both of a player's teams in one club, a team without a club, and the divisions they are entered in", async () => {
    const { auth } = await seedOrg();
    const pat = await person(auth.orgId, "Pat Player");
    const club = await createClub(auth, { name: "Riverside" });
    const second = await createTeam(auth, { name: "Riverside 2", club_id: club.id });
    const first = await createTeam(auth, { name: "Riverside 1", club_id: club.id });
    const alone = await createTeam(auth, { name: "Office Five" });
    await setTeamSquad(auth, first.id, [{ person_id: pat, squad_number: 9, is_captain: true, roles: [] }]);
    await setTeamSquad(auth, second.id, [{ person_id: pat, is_captain: false, roles: [] }]);
    await setTeamSquad(auth, alone.id, [{ person_id: pat, is_captain: false, roles: [] }]);
    const cup = await league(auth, "Cup", { Reds: [pat], Blues: [] });
    const left = await league(auth, "Left", { Reds: [pat], Blues: [] });
    await patchEntrant(auth, left.idOf.get("Reds")!, { status: "withdrawn" });

    const page = await personPage(auth, pat);
    const riverside = { id: club.id, name: "Riverside" };
    expect(page.teams).toEqual([
      { id: first.id, name: "Riverside 1", club: riverside, squad_number: 9, is_captain: true },
      { id: second.id, name: "Riverside 2", club: riverside, squad_number: null, is_captain: false },
      { id: alone.id, name: "Office Five", club: null, squad_number: null, is_captain: false },
    ]);
    // The division they withdrew from is no entry of theirs any more.
    expect(page.entries).toEqual([
      {
        competition: { slug: cup.competition.slug, name: cup.competition.name },
        division: { slug: cup.division.slug, name: "Cup Open" },
        entrant: { id: cup.idOf.get("Reds"), name: "Reds" },
      },
    ]);
  }, 120_000);

  it("counts and lists the matches played on court, in a draft competition too, but no walkover and no unused substitute", async () => {
    const { auth } = await seedOrg();
    const pat = await person(auth.orgId, "Pat Player");
    const sam = await person(auth.orgId, "Sam Mate");
    const others = Object.fromEntries(await Promise.all(["Blues", "Greens", "Golds", "Greys", "Whites"].map(async (t) => [t, [await person(auth.orgId, `${t} Player`)]])));
    const l = await league(auth, "Cup", { Reds: [pat, sam], ...others });
    const other = await league(auth, "Friendly", { Yellows: [pat], Blacks: [others.Blues![0]!] });
    const [{ status }] = await sql<{ status: string }[]>`select status from competitions where id = ${l.competition.id}`;
    expect(status, "premise: the competition is a draft").toBe("draft");

    const won = await play(auth, l, "Reds", "Blues", "Reds");
    const lost = await play(auth, l, "Reds", "Greens", "Greens");
    const walkover = l.between("Reds", "Golds");
    await scoreEvent(auth, walkover.id, { expected_seq: 0, type: "core.forfeit", payload: { by: l.idOf.get("Golds")!, reason: "walkover" } });
    const unused = l.between("Reds", "Greys");
    await putLineup(auth, unused.id, l.idOf.get("Reds")!, {
      slots: [
        { person_id: sam, slot: "starting", position_key: null, order_no: 1, roles: [] },
        { person_id: pat, slot: "bench", position_key: null, order_no: 2, roles: [] },
      ],
    } as never);
    await play(auth, l, "Reds", "Greys", "Reds");
    const friendly = await play(auth, other, "Yellows", "Blacks", "Yellows");
    // Called off after a goal, nobody winning: a match played, with no winner to name.
    const calledOff = l.between("Reds", "Whites");
    await scoreEvent(auth, calledOff.id, { expected_seq: 0, type: "core.start", payload: {} });
    await scoreEvent(auth, calledOff.id, { expected_seq: 1, type: "football.goal", payload: { by: l.idOf.get("Reds")!, minute: 10 } });
    await scoreEvent(auth, calledOff.id, { expected_seq: 2, type: "core.abandon", payload: { reason: "weather" } });
    const [wonAt, lostAt, unusedAt, friendlyAt, calledOffAt] = [-4 * DAY, -2 * DAY, -1 * DAY, -3 * DAY, -5 * DAY].map(fromNow);
    await at(won, wonAt!);
    await at(lost, lostAt!);
    await at(unused.id, unusedAt!);
    await at(friendly, friendlyAt!);
    await at(calledOff.id, calledOffAt!);

    const page = await personPage(auth, pat);
    const cup = { competitionSlug: l.competition.slug, divisionSlug: l.division.slug, divisionName: "Cup Open" };
    expect(page.recent, "newest first, each from Pat's side, the result in the run sheet's words").toEqual([
      { ...cup, fixtureId: lost, scheduledAt: lostAt, opponent: "Greens", result: "Greens won" },
      {
        fixtureId: friendly,
        competitionSlug: other.competition.slug,
        divisionSlug: other.division.slug,
        divisionName: "Friendly Open",
        scheduledAt: friendlyAt,
        opponent: "Blacks",
        result: "Yellows won",
      },
      { ...cup, fixtureId: won, scheduledAt: wonAt, opponent: "Blues", result: "Reds won" },
      { ...cup, fixtureId: calledOff.id, scheduledAt: calledOffAt, opponent: "Whites", result: "Aband." },
    ]);
    expect(page.matchCount).toBe(4);
    expect(page.matchCount, "the career's own count").toBe(await careerTotal(pat, [l.division.id, other.division.id]));

    // The pair: Sam started the match Pat sat out, so it is there for him, and the walkover still is not.
    const mate = await personPage(auth, sam);
    expect(mate.recent.map((m) => m.fixtureId)).toEqual([unused.id, lost, won, calledOff.id]);
    expect(mate.matchCount).toBe(4);

    // An archived division leaves the page, as it leaves the career.
    await sql`update divisions set archived_at = now() where id = ${other.division.id}`;
    const after = await personPage(auth, pat);
    expect([after.matchCount, after.recent.map((m) => m.fixtureId), after.entries.map((e) => e.division.name)]).toEqual([3, [lost, won, calledOff.id], ["Cup Open"]]);
  }, 240_000);

  it("shows the latest ten and counts them all", async () => {
    const { auth } = await seedOrg();
    const pat = await person(auth.orgId, "Pat Player");
    const l = await league(auth, "Cup", { Reds: [pat], Blues: [] });
    // Twelve more meetings, settled in the table: how a match is settled is not what this asks. The first is the oldest.
    const ids: string[] = [];
    for (let n = 0; n < 12; n++) {
      const [f] = await sql<{ id: string }[]>`
        insert into fixtures (stage_id, division_id, round_no, seq_in_round, home_entrant_id, away_entrant_id, status, scheduled_at)
        values (${l.stageId}, ${l.division.id}, ${n + 10}, 1, ${l.idOf.get("Blues")!}, ${l.idOf.get("Reds")!}, 'finalized', ${fromNow((n - 20) * DAY)})
        returning id`;
      await sql`insert into score_events (id, fixture_id, seq, type, payload, recorded_at) values (gen_random_uuid(), ${f!.id}, 1, 'core.start', '{}', now())`;
      ids.push(f!.id);
    }
    const page = await personPage(auth, pat);
    expect(page.matchCount).toBe(12);
    expect(page.recent.map((m) => m.fixtureId)).toEqual(ids.slice(2).reverse());
  }, 120_000);

  it("the next match is the soonest one from now on that is not decided", async () => {
    const { auth } = await seedOrg();
    const pat = await person(auth.orgId, "Pat Player");
    const l = await league(auth, "Cup", { Reds: [pat], Blues: [], Greens: [], Golds: [], Greys: [], Whites: [] });
    const soonest = fromNow(2 * DAY);
    await at(l.between("Reds", "Blues").id, fromNow(5 * DAY));
    await at(l.between("Reds", "Greens").id, soonest);
    await at(l.between("Reds", "Golds").id, fromNow(-DAY)); // its time has passed and nobody has scored it
    await at(await play(auth, l, "Reds", "Greys", "Reds"), fromNow(DAY)); // played ahead of its time
    await at(l.between("Blues", "Whites").id, fromNow(HOUR)); // somebody else's; Reds v Whites has no time at all
    await sql`
      insert into fixtures (stage_id, division_id, round_no, seq_in_round, home_entrant_id, away_slot_label, scheduled_at)
      values (${l.stageId}, ${l.division.id}, 99, 1, ${l.idOf.get("Reds")!}, ${sql.json(BYE_SLOT_LABEL)}, ${fromNow(HOUR)})`; // a bye

    expect((await personPage(auth, pat)).next).toEqual({
      fixtureId: l.between("Reds", "Greens").id,
      competitionSlug: l.competition.slug,
      divisionSlug: l.division.slug,
      divisionName: "Cup Open",
      scheduledAt: soonest,
      opponent: "Greens",
      result: null,
    });
  }, 120_000);

  it("a player who has done nothing yet has an empty page", async () => {
    const { auth } = await seedOrg();
    const pat = await person(auth.orgId, "Pat Player");
    expect(await personPage(auth, pat)).toEqual({ teams: [], entries: [], matchCount: 0, recent: [], next: null });
  });

  it("another organisation's player, and a record merged into another, are not found", async () => {
    const [mine, theirs] = [await seedOrg(), await seedOrg()];
    const stranger = await person(theirs.auth.orgId, "Theirs");
    const kept = await person(mine.auth.orgId, "Kept");
    const gone = await person(mine.auth.orgId, "Gone");
    await sql`update persons set merged_into = ${kept} where id = ${gone}`;
    await expect(personPage(mine.auth, stranger)).rejects.toMatchObject({ status: 404 });
    await expect(personPage(mine.auth, gone)).rejects.toMatchObject({ status: 404 });
    // The pair: each is found where it belongs.
    expect((await personPage(theirs.auth, stranger)).matchCount).toBe(0);
    expect((await personPage(mine.auth, kept)).matchCount).toBe(0);
  });
});
