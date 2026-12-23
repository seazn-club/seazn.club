// A player with a login, and the clubs they play at, for the public profile's tests. Real rows through the product's own writers:
// each club has one published competition with one league in it, played through the scoring door.
import { randomUUID } from "node:crypto";
import { sql, withTenant } from "@/lib/db";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { commitImport, createImport } from "../imports";
import { createPerson } from "../persons";
import { recomputePlayerStats } from "../player-stats";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { createStages, generateStageFixtures } from "../stages";

export const tag = () => randomUUID().slice(0, 8);

export async function makeUser(display_name: string, email = `p-${randomUUID()}@test.local`): Promise<string> {
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified) values (${email}, ${display_name}, true) returning id`;
  return id;
}

export async function makeOrg(name: string): Promise<AuthCtx> {
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${name}, ${`pp-${randomUUID().slice(0, 12)}`}) returning id`;
  await setOrgPlan(orgId);
  return { orgId, via: "session", userId: null, role: "owner", keyId: null };
}

/** Somebody in a club's directory, their name public unless said otherwise; `userId` claims the record for that login. */
export async function makePerson(
  auth: AuthCtx,
  full_name: string,
  over: { consent?: { public_name?: boolean; public_photo?: boolean }; dob?: string | null; userId?: string; lane?: string; photo?: string } = {},
): Promise<string> {
  const { id } = await createPerson(auth, { full_name, consent: over.consent ?? { public_name: true }, dob: over.dob ?? null });
  await sql`
    update persons set user_id = ${over.userId ?? null}, lane = ${over.lane ?? "player"}, photo_path = ${over.photo ?? null}
    where id = ${id}`;
  return id;
}

export interface Side {
  /** What the club lists the entrant as. */
  name: string;
  persons: string[];
  kind?: "individual" | "pair" | "team";
}

/** Who wins: whether they are the home side, and their entrant. */
type Winner = { home: boolean; by: string };

const SPORTS = {
  badminton: {
    variant: "bwf",
    /** Two games to nil. Entered by who won them: the engine credits no player with a game entered as home and away. */
    win: ({ by }: Winner) =>
      [1, 2].map(() => ({ type: "badminton.game.summary", payload: { by, forBy: 21, forOpp: 10 } })),
  },
  generic: {
    variant: "score",
    win: ({ home }: Winner) => [{ type: "generic.result", payload: home ? { p1Score: 3, p2Score: 1 } : { p1Score: 1, p2Score: 3 } }],
  },
} as const;

export interface PlayedLeague {
  auth: AuthCtx;
  competitionId: string;
  divisionId: string;
  /** In the order given. */
  entrants: string[];
  /** The fixture between two sides, by their place in the list. */
  fixture: (a: number, b: number) => string;
}

async function publishedDivision(auth: AuthCtx, sport: keyof typeof SPORTS, competition: string, config: object) {
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: competition, visibility: "public", branding: {} });
  await sql`update competitions set status = 'published' where id = ${comp.id}`;
  return createDivision(auth, comp.id, {
    name: "Open", slug: `open-${tag()}`, sport_key: sport, variant_key: SPORTS[sport].variant, config: config as never,
  });
}

/** A published league between these sides, started and not yet scored. */
export async function makeLeague(auth: AuthCtx, sport: keyof typeof SPORTS, competition: string, sides: Side[]): Promise<PlayedLeague> {
  // Any kind of side, so one scene can hold a team, a pair and a player.
  const division = await publishedDivision(auth, sport, competition, { entrants: { kinds: ["individual", "pair", "team"], defaultKind: "individual" } });
  const entrants = await createEntrants(auth, division.id, sides.map((side, i) => ({
    kind: side.kind ?? "individual", display_name: side.name, seed: i + 1,
    members: side.persons.map((person_id) => ({ person_id, squad_number: null, is_captain: false, roles: [], default_position_key: null })),
  })));
  return startLeague(auth, division, entrants.map((e) => e.id));
}

/** The same, its sides read from a spreadsheet by the directory import, in a division that takes what the sport declares. A name in two
 *  sides is one person. Everybody's name is public, as if the club had said so. */
export async function importLeague(auth: AuthCtx, sport: keyof typeof SPORTS, competition: string, sides: { name: string; players: string[] }[]) {
  const division = await publishedDivision(auth, sport, competition, {});
  const rows = sides.flatMap((side) => side.players.map((player) => `${side.name},${player},${division.slug}`));
  const { importId, plan } = await createImport(auth, {
    filename: "draw.csv", contentType: "text/csv", buffer: Buffer.from(["Team,Player,Division", ...rows].join("\r\n"), "utf8"),
  });
  if (plan.issues.length > 0) throw new Error(`the import found fault: ${JSON.stringify(plan.issues)}`);
  await commitImport(auth, importId, tag());
  const entrants = await sql<{ id: string; display_name: string }[]>`select id, display_name from entrants where division_id = ${division.id}`;
  const people = await sql<{ id: string; full_name: string }[]>`
    update persons set consent = '{"public_name": true}' where org_id = ${auth.orgId} and full_name in ${sql(sides.flatMap((s) => s.players))} returning id, full_name`;
  const league = await startLeague(auth, division, sides.map((s) => entrants.find((e) => e.display_name === s.name)!.id));
  return { league, people: new Map(people.map((p) => [p.full_name, p.id])) };
}

async function startLeague(auth: AuthCtx, division: { id: string; competition_id: string }, ids: string[]): Promise<PlayedLeague> {
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "League", config: {} });
  const { fixtures } = await generateStageFixtures(auth, stage!.id);
  await startDivision(auth, division.id);
  return {
    auth, competitionId: division.competition_id, divisionId: division.id, entrants: ids,
    fixture: (a, b) => {
      const pair = [ids[a], ids[b]];
      const found = fixtures.find((f) => pair.includes(f.home_entrant_id ?? "") && pair.includes(f.away_entrant_id ?? ""));
      if (!found) throw new Error(`no fixture between sides ${a} and ${b}`);
      return found.id;
    },
  };
}

export async function post(auth: AuthCtx, fixtureId: string, type: string, payload: unknown): Promise<void> {
  const [{ seq }] = await sql<{ seq: number }[]>`select coalesce(max(seq), 0)::int as seq from score_events where fixture_id = ${fixtureId}`;
  await scoreEvent(auth, fixtureId, { expected_seq: seq, type, payload } as never);
}

/** Play it: side `winner` beats side `loser`. The figures are brought up to date, as the write's own refresh does. */
export async function play(league: PlayedLeague, sport: keyof typeof SPORTS, winner: number, loser: number): Promise<string> {
  const id = league.fixture(winner, loser);
  const [{ home }] = await sql<{ home: boolean }[]>`select home_entrant_id = ${league.entrants[winner]!} as home from fixtures where id = ${id}`;
  await post(league.auth, id, "core.start", {});
  for (const event of SPORTS[sport].win({ home, by: league.entrants[winner]! })) await post(league.auth, id, event.type, event.payload);
  await refresh(league);
  return id;
}

export async function refresh(league: PlayedLeague): Promise<void> {
  await withTenant(league.auth.orgId, (tx) => recomputePlayerStats(tx, league.divisionId));
}

/** End the pooled client so the worker exits. */
export async function endSql(): Promise<void> {
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
}
