// W7a app PR B Task 2 (engine 12.0.0, X-AM-11; RB7-T5): engine 12.0.0 admits `core.time_called` on a timed match of every sport with an
// americano points entry; the app does not offer timed rounds yet, so its own Time guard (engine-db/append-event.ts,
// `timeCallRefusalReason`) refuses a Time on EVERY fixture - before the fold, so nothing is written - until app PR B Task 9 opens it.
//
// The offered set is DERIVED from the engine's declarations (R26: `americano` declared), never typed. Per sport, a league fixture and an
// americano fixture, both in play (a real `core.start` through the scoring door), are sent a Time through the same door: each is refused
// 422 TIME_CALLED_NOT_OFFERED with the APP's reason (`not_americano`, `game_out`) - never the engine's `not_timed` (which is what answers
// if the app guard is gone: the stage cfg is not flagged timed) - and the ledger holds exactly the start.
//
// The translation (append-event's fold catch, `timeCalledRefusal`): a Time no door can write yet is rigged by SQL into a timed badminton
// ledger (the engine admits it there), and the next rally - which the engine refuses ALREADY_DECIDED `time_called_final` - answers the app's
// 422 TIME_CALLED_NOT_OFFERED `time_called`, never the engine's refusal.
import { afterAll, describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { randomUUID } from "node:crypto";
import { declaredVariant, seedBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { TIME_CALLED_EVENT, TIME_CALLED_NOT_OFFERED } from "@/lib/time-called-policy";
import { scoreEvent } from "../scoring";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

const OFFERED = builtinModules.filter((m) => m.americano !== undefined).map((m) => m.key);

/** The sport's variant a stage of `kind` can play: generic's americano needs its score mode (RB7-S5); every other sport its first. */
const variantOf = (sport: string): string =>
  declaredVariant(sport, sport === "generic" ? "score" : Object.keys(builtinModules.find((m) => m.key === sport)!.variants)[0]!);

async function rowsOf(fixtureId: string): Promise<string[]> {
  return (await sql<{ type: string }[]>`select type from score_events where fixture_id = ${fixtureId} order by seq`).map((r) => r.type);
}
async function statusOf(fixtureId: string): Promise<string> {
  const [f] = await sql<{ status: string }[]>`select status from fixtures where id = ${fixtureId}`;
  return f!.status;
}

describe.skipIf(!HAS_DB)("RB7-T5 the app's Time guard", () => {
  it("RB7-T5 core.time_called is refused TIME_CALLED_NOT_OFFERED on every offered sport's fixture until timed americano opens", async () => {
    expect(OFFERED.length, "anti-vacuity: the sports 12.0.0 lets hold a Time").toBe(5);
    let checked = 0;
    for (const sport of OFFERED) {
      for (const [stageKind, reason, more] of [
        ["league", "not_americano", { entrants: 4 }],
        ["americano", "game_out", { entrants: 8, stageConfig: { mode: "americano", courtCount: 2, rounds: 3 } }],
      ] as const) {
        const at = `${sport} ${stageKind}`;
        const s = await seedBracket({ sport, variant: variantOf(sport), stageKind, ...more });
        const fixtureId = s.fixtureIds[0]!;
        await scoreEvent(s.auth, fixtureId, { expected_seq: 0, type: "core.start", payload: {} });
        expect(await statusOf(fixtureId), `${at}: premise: in play`).toBe("in_play");
        let refused: unknown = null;
        try {
          await scoreEvent(s.auth, fixtureId, { expected_seq: 1, type: TIME_CALLED_EVENT, payload: {} });
        } catch (e) {
          refused = e;
        }
        expect(refused, `${at}: the Time was accepted`).toBeInstanceOf(HttpError);
        const err = refused as HttpError;
        expect([err.status, err.code, err.extra], at).toEqual([422, TIME_CALLED_NOT_OFFERED, { fixtureId, reason }]);
        expect(await rowsOf(fixtureId), `${at}: score_events unchanged`).toEqual(["core.start"]);
        expect(await statusOf(fixtureId), `${at}: still in play`).toBe("in_play");
        checked++;
      }
    }
    expect(checked, "a league and an americano fixture per offered sport").toBe(10);
  });
});

describe.skipIf(!HAS_DB)("RB7-T5 the app's Time translation", () => {
  it("RB7-T5 on a cfg the engine reads as timed, the app guard still refuses the Time, and a write after a stored Time answers TIME_CALLED_NOT_OFFERED time_called", async () => {
    const s = await seedBracket({ sport: "badminton", variant: variantOf("badminton"), stageKind: "league", entrants: 2, divisionConfig: { timed: true } });
    const fixtureId = s.fixtureIds[0]!;
    const [fx] = await sql<{ home: string; away: string }[]>`select home_entrant_id as home, away_entrant_id as away from fixtures where id = ${fixtureId}`;
    await scoreEvent(s.auth, fixtureId, { expected_seq: 0, type: "core.start", payload: {} });
    const [snap] = await sql<{ timed: unknown }[]>`select config_snapshot->'timed' as timed from fixtures where id = ${fixtureId}`;
    expect(snap!.timed, "premise: the frozen cfg is the timed one the engine admits a Time on").toBe(true);
    let seq = 1;
    for (const wonBy of [fx!.home, fx!.home, fx!.away]) await scoreEvent(s.auth, fixtureId, { expected_seq: seq++, type: "badminton.rally", payload: { wonBy } });
    const refusal = async (type: string, payload: unknown): Promise<HttpError> => {
      try {
        await scoreEvent(s.auth, fixtureId, { expected_seq: seq, type, payload });
      } catch (e) {
        if (e instanceof HttpError) return e;
        throw e;
      }
      throw new Error(`${type} was accepted`);
    };
    // The engine would admit this Time (timed cfg, in play, undecided): only the app's guard refuses it.
    const guard = await refusal(TIME_CALLED_EVENT, {});
    expect([guard.status, guard.code, guard.extra]).toEqual([422, TIME_CALLED_NOT_OFFERED, { fixtureId, reason: "not_americano" }]);
    // The Time rigged by SQL (as `insertLegacyEvents` rigs an older build's rows), then the next rally.
    await sql`insert into score_events (id, fixture_id, seq, type, payload, recorded_at)
              values (${randomUUID()}, ${fixtureId}, ${seq + 1}, ${TIME_CALLED_EVENT}, ${sql.json({})}, now())`;
    seq++;
    const after = await refusal("badminton.rally", { wonBy: fx!.home });
    expect([after.status, after.code, after.extra], "the engine's ALREADY_DECIDED time_called_final, translated").toEqual([422, TIME_CALLED_NOT_OFFERED, { fixtureId, reason: "time_called" }]);
    expect(await rowsOf(fixtureId), "nothing written after the Time").toEqual(["core.start", "badminton.rally", "badminton.rally", "badminton.rally", TIME_CALLED_EVENT]);
  });
});
