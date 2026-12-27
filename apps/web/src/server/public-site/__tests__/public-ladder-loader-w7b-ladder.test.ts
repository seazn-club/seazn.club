// W7b T7 (RB7-D27): the ladder the public page loads, against a real Postgres: it is cached, a real result drops it, and it shows no more than
// the rest of the division's public page does. Everything is written through the product's own doors.
//
// `next/cache` is a small in-memory stand-in that keeps what Next keeps: an answer by its key until one of its tags is EXPIRED (`{ expire: 0 }`;
// "max" goes on serving the old one, so it drops nothing here). Single sport (generic): the ladder lives in the stage.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

const cache = vi.hoisted(() => new Map<string, { tags: string[]; value: unknown }>());
vi.mock("next/cache", () => ({
  unstable_cache: (load: () => Promise<unknown>, key: string[], { tags = [] }: { tags?: string[] } = {}) => async () => {
    const id = JSON.stringify(key);
    if (!cache.has(id)) cache.set(id, { tags, value: await load() });
    return structuredClone(cache.get(id)!.value);
  },
  revalidateTag: (tag: string, profile: unknown) => {
    if ((profile as { expire?: number } | undefined)?.expire !== 0) return;
    for (const [id, entry] of cache) if (entry.tags.includes(tag)) cache.delete(id);
  },
  revalidatePath: vi.fn(),
  updateTag: vi.fn(),
}));

import { builtinModules } from "@seazn/engine/sports";
import type { AnySportModule } from "@seazn/engine/sport";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { embedDivisionData } from "@/server/embed-data";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { publicSchedule } from "@/server/usecases/public";
import { startDivision } from "@/server/usecases/schedule";
import { scoreEvent } from "@/server/usecases/scoring";
import { cancelLadderChallenge, createStages, issueChallenge, placeOnLadder } from "@/server/usecases/stages";
import { GENERIC_CONFIG, seedOrg } from "@/server/usecases/__tests__/_seed";
import { getPublicDivision } from "../data";
import { canEndLevel, getPublicLadder, readPublicLadder } from "../ladder";

const HAS_DB = !!process.env.DATABASE_URL;

beforeEach(() => cache.clear());
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

/** A running public ladder; the names are in no order of their own, so the order read can only be the seeds'. */
const NAMES = ["Zed", "Mia", "Tom", "Ana"];
async function ladder() {
  const { auth } = await seedOrg("pro");
  await setOrgPlan(auth.orgId, "pro");
  await invalidateOrgEntitlements(auth.orgId);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Public ladder " + randomUUID().slice(0, 6), visibility: "public", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG });
  const players = await createEntrants(auth, division.id, NAMES.map((display_name, i) => ({ kind: "individual" as const, display_name, seed: i + 1, members: [] })));
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "ladder" as never, name: "Club ladder", config: { challengeRange: 3 } });
  await startDivision(auth, division.id);
  const [slug] = await sql<{ org: string; comp: string; div: string }[]>`
    select o.slug as org, c.slug as comp, d.slug as div
      from divisions d join competitions c on c.id = d.competition_id join organizations o on o.id = d.org_id where d.id = ${division.id}`;
  const idOf = (name: string) => players[NAMES.indexOf(name)]!.id;
  return {
    auth,
    divisionId: division.id,
    stageId: stage!.id,
    division: { id: division.id, competition_id: comp.id },
    idOf,
    last: async (name: string) => (await readPublicLadder(stage!.id))!.rungs.find((x) => x.name === name)!.last,
    place: (name: string, rung: number) => placeOnLadder(auth, stage!.id, { entrant_id: idOf(name), rung }),
    schedule: async () => ((await publicSchedule(slug!.org, slug!.comp, slug!.div)) as { fixtures: { id: string }[] }).fixtures.map((f) => f.id),
    challenge: async (challenger: string, opponent: string) =>
      (await issueChallenge(auth, stage!.id, { challenger_id: idOf(challenger), opponent_id: idOf(opponent) })).fixture_id,
    page: async () => (await getPublicDivision(slug!.org, slug!.comp, slug!.div))!,
  };
}

describe("RB7-D27: the ladder a public page loads", () => {
  it.skipIf(!HAS_DB)("is kept between reads, and a real result shows on the next one", async () => {
    const r = await ladder();
    const shown = async () => {
      const l = (await getPublicLadder(r.division, r.stageId))!;
      return { order: l.rungs.map((x) => x.name).join(" "), open: l.challenges.map((c) => `${c.challenger.name} > ${c.opponent.name}`), draws: l.draws };
    };
    const match = await r.challenge("Ana", "Mia");
    expect(await shown()).toEqual({ order: "Zed Mia Tom Ana", open: ["Ana > Mia"], draws: true });
    await sql`update entrants set display_name = 'Renamed' where division_id = ${r.divisionId} and seed = 1`;
    expect((await shown()).order, "a second read is the kept one: nothing told it about the rename").toBe("Zed Mia Tom Ana");

    await scoreEvent(r.auth, match, { expected_seq: 0, type: "core.start", payload: {} } as never);
    await scoreEvent(r.auth, match, { expected_seq: 1, type: "generic.result", payload: { p1Score: 21, p2Score: 11 } } as never);
    await expect.poll(shown).toEqual({ order: "Renamed Ana Mia Tom", open: [], draws: true });
    const [, ana, mia] = (await getPublicLadder(r.division, r.stageId))!.rungs;
    expect([ana!.last, mia!.last]).toMatchObject([{ result: "won", moved: 2 }, { result: "lost", moved: -1 }]);
  });

  // Expected: the level results the engine says a table of that format can hold. A shoot-out it books as one still has a winner, who climbs.
  it("RB7-D31: the rules line speaks of a draw in every sport and format that can end level, a cricket tie among them", () => {
    const said: string[] = [];
    let checked = 0;
    for (const m of builtinModules as readonly AnySportModule[]) {
      for (const [variant, config] of Object.entries(m.variants)) {
        const cfg = m.configSchema.parse(config) as never;
        const level = ["draw", "tie"].some((kind) => m.reachableResultKinds(cfg, "league").has(kind as "draw")) && !m.reachableDecidedIn(cfg, "league").has("so");
        const draws = canEndLevel({ kind: "ladder", rules: null, config, sport_key: m.key, module_version: m.version });
        expect(draws, `${m.key} ${variant}`).toBe(level);
        if (draws) said.push(`${m.key} ${variant}`);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(builtinModules.length);
    expect(said).toEqual(expect.arrayContaining(["cricket t20", "cricket odi", "cricket hundred", "football 11-a-side"]));
    expect(said.length, "and some formats always find a winner").toBeLessThan(checked);
  });

  it.skipIf(!HAS_DB)("a walkover is a result with no score: the scoreboard's codes stay off it", async () => {
    const r = await ladder();
    const match = await r.challenge("Ana", "Mia");
    await scoreEvent(r.auth, match, { expected_seq: 0, type: "core.forfeit", payload: { by: r.idOf("Mia"), reason: "walkover" } } as never);
    expect((await r.page()).fixtures.map((f) => f.summary?.headline), "premise: the match itself does carry them").toEqual(["W/O — L"]);
    expect([await r.last("Ana"), await r.last("Mia")]).toMatchObject([
      { result: "won", walkover: true, score: null, moved: 2 },
      { result: "lost", walkover: true, score: null, moved: -1 },
    ]);
  });

  it.skipIf(!HAS_DB)("a match left open for a day is not being played now", async () => {
    const r = await ladder();
    const match = await r.challenge("Ana", "Mia");
    await scoreEvent(r.auth, match, { expected_seq: 0, type: "core.start", payload: {} } as never);
    const playing = async () => (await readPublicLadder(r.stageId))!.challenges.map((c) => c.in_play);
    expect(await playing()).toEqual([true]);
    await sql`update match_states set updated_at = now() - interval '30 hours' where fixture_id = ${match}`;
    expect(await playing()).toEqual([false]);
  });

  it.skipIf(!HAS_DB)("is the starting order until somebody is placed by hand or challenged, cancelled or not", async () => {
    const starting = async (r: Awaited<ReturnType<typeof ladder>>) => (await readPublicLadder(r.stageId))!.starting;
    const [placed, challenged] = [await ladder(), await ladder()];
    expect([await starting(placed), await starting(challenged)]).toEqual([true, true]);
    await placed.place("Ana", 1);
    await cancelLadderChallenge(challenged.auth, challenged.stageId, await challenged.challenge("Mia", "Zed"));
    expect([await starting(placed), await starting(challenged)]).toEqual([false, false]);
  });

  it.skipIf(!HAS_DB)("is not shown for an archived division, nor for a private competition", async () => {
    const r = await ladder();
    expect(await readPublicLadder(r.stageId), "premise: it is public").not.toBeNull();
    await sql`update divisions set archived_at = now() where id = ${r.divisionId}`;
    expect(await readPublicLadder(r.stageId)).toBeNull();
    await sql`update divisions set archived_at = null where id = ${r.divisionId}`;
    await sql`update competitions set visibility = 'private' where id = ${r.division.competition_id}`;
    expect(await readPublicLadder(r.stageId)).toBeNull();
  });

  it.skipIf(!HAS_DB)("keeps private seeds private: no order is shown before the first challenge", async () => {
    const r = await ladder();
    await sql`update divisions set show_seeds = false where id = ${r.divisionId}`;
    expect((await readPublicLadder(r.stageId))!.rungs).toEqual([]);
    await r.place("Ana", 1);
    expect((await readPublicLadder(r.stageId))!.rungs, "one player placed by hand would publish everybody else's seed").toEqual([]);
    await r.challenge("Mia", "Zed");
    expect((await readPublicLadder(r.stageId))!.rungs).toHaveLength(4);
  });

  it.skipIf(!HAS_DB)("a cancelled challenge is on no public list of matches", async () => {
    const r = await ladder();
    const gone = await r.challenge("Ana", "Mia");
    const kept = await r.challenge("Tom", "Zed");
    await cancelLadderChallenge(r.auth, r.stageId, gone);
    expect(await sql`select status from public_fixtures_v where id = ${gone}`, "premise: the match is still there, cancelled").toEqual([{ status: "cancelled" }]);
    const embed = await embedDivisionData(r.divisionId);
    expect(embed.ok && embed.data.fixtures.map((f) => f.id)).toEqual([kept]);
    expect((await r.page()).fixtures.map((f) => f.id)).toEqual([kept]);
    expect(await r.schedule(), "the public API's schedule").toEqual([kept]);
    expect((await readPublicLadder(r.stageId))!.challenges.map((c) => c.fixture_id)).toEqual([kept]);
  });
});
