// W7a app PR B Task 2 (engine 12.0.0; RB7-E1, E14, A8): Generate on the engine-12 americano draw, through the real door.
//  - E14: a field past the engine's cap (`AMERICANO_MAX_PLAYERS`) is refused AMERICANO_FIELD_CAP with the guidance's facts, and
//    nothing is written (no fixture, no pair entrant, no ledger row). App PR B Task 7: before Start the setup gate refuses a 33rd player
//    first (FORMAT_TOO_MANY_ENTRANTS, americano-generate-w7b.test.ts); app PR B Task 8: a started session's add refuses it too, so the
//    engine's cap is the backstop of a mexicano's next draw over a field grown by a non-door write.
//  - E1: no player at all answers PR A's STAGE_NOT_READY `americano_too_few_players` - never the engine's CONFIG_INVALID.
//  - A8: Generate records the stage's draw seed on its `fixtures_generated` row; the seed is minted from the stage id (`swissDrawSeed`,
//    as the knockout's stored seed is), the draw IS the engine's draw at that seed, and a second read answers the same seed.
// Expected values come from the engine's declarations (`AMERICANO_MAX_PLAYERS`, `generateAmericano` itself), never from the app's code.
import { afterAll, describe, expect, it } from "vitest";
import { AMERICANO_MAX_PLAYERS, generateAmericano } from "@seazn/engine/scheduling";
import { sql, withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { EngineError } from "@seazn/engine/core";
import { swissDrawSeed } from "@/lib/swiss-draw";
import { americanoDrawSeed, generateStageFixtures } from "../stages";
import { fixturesOf, playRoundGeneric, truthRig } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

async function refusal(p: Promise<unknown>): Promise<HttpError | EngineError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError || e instanceof EngineError) return e;
    throw e;
  }
  throw new Error("expected Generate to be refused, but it drew");
}
const codeOf = (e: HttpError | EngineError) => e.code;
const extraOf = (e: HttpError | EngineError) => (e instanceof HttpError ? e.extra : (e.data as Record<string, unknown>));

async function written(stageId: string, divisionId: string) {
  const [f] = await sql<{ n: number }[]>`select count(*)::int as n from fixtures where stage_id = ${stageId}`;
  const [p] = await sql<{ n: number }[]>`select count(*)::int as n from entrants where division_id = ${divisionId} and kind = 'pair'`;
  const [l] = await sql<{ n: number }[]>`
    select count(*)::int as n from division_events where division_id = ${divisionId} and type = 'fixtures_generated'`;
  return { fixtures: f!.n, pairs: p!.n, ledger: l!.n };
}

describe("W7a app PR B Task 2: Generate on the engine-12 americano draw", () => {
  it.skipIf(!HAS_DB)("RB7-E14 a started session's draw over 33 players is refused AMERICANO_FIELD_CAP with guidance, nothing written", async () => {
    const over = AMERICANO_MAX_PLAYERS + 1;
    expect(over, "premise: the engine's cap is 32").toBe(33);
    // App PR B Task 8: every door now refuses the 33rd itself (the add and the Reinstate: americano-redraw-db.test.ts E14), and a drawn
    // americano's Generate draws nothing (its rounds move only by the redraw). The engine's cap stays the backstop of a mexicano's next
    // draw over a field a non-door write grew: the 33rd is written by SQL here, round 1 played, and the next draw reaches the engine.
    const r = await truthRig({ mode: "mexicano", players: AMERICANO_MAX_PLAYERS, stageConfig: { courtCount: 8, rounds: 3 } });
    expect(await playRoundGeneric(r, 1), "premise: round 1 seats all 32 on eight courts").toBe(8);
    const [late] = await sql<{ id: string }[]>`
      insert into persons (org_id, full_name, consent) values (${r.auth.orgId}, 'Pad 33', ${sql.json({})}) returning id`;
    const [entrant] = await sql<{ id: string }[]>`
      insert into entrants (org_id, division_id, kind, display_name, status) values (${r.auth.orgId}, ${r.divisionId}, 'individual', 'Player 33', 'registered') returning id`;
    await sql`insert into entrant_members (entrant_id, person_id, org_id) values (${entrant!.id}, ${late!.id}, ${r.auth.orgId})`;
    const before = await written(r.stageId, r.divisionId);
    const err = await refusal(generateStageFixtures(r.auth, r.stageId));
    expect(err).toBeInstanceOf(HttpError);
    expect([(err as HttpError).status, codeOf(err), extraOf(err)]).toEqual([422, "AMERICANO_FIELD_CAP", { players: over, max: AMERICANO_MAX_PLAYERS, round: 2 }]);
    // T15 fix round 3 (N-7): round 1 is played, so the session cannot be split: the guidance is to withdraw.
    expect(err.message, "the guidance: withdraw a player").toMatch(/withdraw players until 32 are left/i);
    expect(await written(r.stageId, r.divisionId), "nothing written").toEqual(before);
    expect(before.fixtures, "premise: the started session's round 1 stands").toBe(8);
  });

  it.skipIf(!HAS_DB)("RB7-E1 Generate on 0 players answers STAGE_NOT_READY, never CONFIG_INVALID", async () => {
    const r = await truthRig({ players: 0, generate: false, start: false });
    const err = await refusal(generateStageFixtures(r.auth, r.stageId));
    expect(codeOf(err), "PR A's refusal by name").toBe("STAGE_NOT_READY");
    expect(codeOf(err)).not.toBe("CONFIG_INVALID");
    expect(extraOf(err)).toMatchObject({ reason: "americano_too_few_players", players: 0 });
    expect((await written(r.stageId, r.divisionId)).fixtures).toBe(0);
  });

  it.skipIf(!HAS_DB)("RB7-A8 Generate records the americano draw seed on fixtures_generated and a second read answers the same seed", async () => {
    const r = await truthRig({ players: 8, rounds: 3, start: false });
    const seeds = async () =>
      (await sql<{ seed: unknown }[]>`
        select payload->'draw_seed' as seed from division_events
         where division_id = ${r.divisionId} and type = 'fixtures_generated' and payload->>'stage_id' = ${r.stageId} order by seq`).map((x) => x.seed);
    const [recorded] = await seeds();
    expect(recorded, "the seed minted from the stage id, as a knockout's").toBe(swissDrawSeed(r.stageId));
    // The draw is the engine's own at that seed: the stored round-1 courts are the quartets `generateAmericano` seats.
    const want = generateAmericano(r.persons, { courtCount: 2, rounds: 3, drawSeed: recorded as number });
    const quartets = (ps: readonly (readonly string[])[]) => ps.map((p) => [...p].sort().join("+")).sort();
    const got = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 1).map((f) => f.people);
    expect(quartets(got), "round 1 is the engine's draw at the recorded seed").toEqual(quartets(want[0]!.matches.map((m) => [...m.team1, ...m.team2])));
    // A second read - and a second Generate, which draws nothing new - answer the same seed.
    expect(await withTenant(r.auth.orgId, (tx) => americanoDrawSeed(tx, r.stageId))).toBe(recorded);
    await generateStageFixtures(r.auth, r.stageId);
    const after = await seeds();
    expect(after.length, "anti-vacuity: a recorded row").toBeGreaterThan(0);
    expect(after.every((x) => x === recorded), "every recorded row holds the one seed").toBe(true);
    expect(await withTenant(r.auth.orgId, (tx) => americanoDrawSeed(tx, r.stageId)), "and the read after it answers it").toBe(recorded);
  });
});
