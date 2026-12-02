// W6 app PR B, Task 16 fix wave A1 (triage L149 A/B, Task 10 minors): `listResetLockedStageIds` (the organiser's fixtures tab reads it for the Grand
// final control) answers a stage it CANNOT READ by leaving it unlocked and logging, so a corrupt stage is no 500 - but only a stage's OWN fault is
// swallowed. What is not:
//   - an error the database driver or the socket raised (`isDriverError`: a Postgres refusal, `CONNECTION_CLOSED`, `ECONNREFUSED`): the transaction is
//     lost, so it is rethrown. The old test keyed `err.name === "PostgresError"` alone, which let a closed connection through as "unreadable stage";
//   - the stage's own fault (an EngineError, or the engine's plain Error for an outcome kind it does not know) is still left unlocked with one warning:
//     what the sibling test in double-elim-reset-setting.test.ts pins from the data side, pinned here from the error's side.
// Expected values are the call's contract (what is thrown, what level is logged); the corrupt row is the one the sibling test writes.
import { afterAll, describe, expect, it, vi } from "vitest";
import { EngineError } from "@seazn/engine/core";

// The real reader, with one seam: a test may make it throw whatever it names for ONE call.
const seam = vi.hoisted(() => ({ throws: null as null | (() => never) }));
vi.mock("@/server/engine-db/competition/reset-row", async (orig) => {
  const real = await orig<typeof import("@/server/engine-db/competition/reset-row")>();
  return {
    ...real,
    grandFinalHasResult: ((...args: Parameters<typeof real.grandFinalHasResult>) => {
      const t = seam.throws;
      if (t !== null) return Promise.resolve().then(() => t());
      return real.grandFinalHasResult(...args);
    }) as typeof real.grandFinalHasResult,
  };
});
vi.mock("next/cache", () => ({ unstable_cache: (fn: (...args: unknown[]) => unknown) => fn, revalidateTag: vi.fn() }));

import { log } from "@/server/logger";
import { seedBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { listResetLockedStageIds } from "../knockout-desk";

const HAS_DB = !!process.env.DATABASE_URL;
const dbIt = HAS_DB ? it : it.skip;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const rig = () => seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });

describe("W6 A1: the reset-lock read tells a stage's own fault from a lost database", () => {
  const driverFaults: [string, () => never][] = [
    ["a driver failure (CONNECTION_CLOSED: an Error with a string code, no PostgresError name)", () => { throw Object.assign(new Error("write CONNECTION_CLOSED"), { code: "CONNECTION_CLOSED" }); }],
    ["a socket failure (ECONNREFUSED)", () => { throw Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), { code: "ECONNREFUSED" }); }],
  ];

  for (const [name, fault] of driverFaults) {
    dbIt(`${name} is rethrown, never read as "this stage's rows are unreadable"`, async () => {
      const s = await rig();
      const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
      const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
      seam.throws = fault;
      try {
        await expect(listResetLockedStageIds(s.auth, s.divisionId)).rejects.toThrow(/CONNECTION_CLOSED|ECONNREFUSED/);
        expect([warn.mock.calls.length, error.mock.calls.length], "nothing was swallowed into a log line").toEqual([0, 0]);
      } finally {
        seam.throws = null;
        warn.mockRestore();
        error.mockRestore();
      }
      // the positive pair: with the seam off the same call answers (the rejection was the seam's, not the rig's)
      expect(await listResetLockedStageIds(s.auth, s.divisionId)).toEqual([]);
    });
  }

  // the stage's own fault: unlocked, ONE warning, no error. The EngineError also carries a string `code`, so it is the case that tells the guard to read
  // `instanceof EngineError` before `isDriverError`; the plain Error is what the engine throws today for an outcome kind it does not know.
  const ownFaults: [string, () => never][] = [
    ["an EngineError (CONFIG_INVALID: a string code, but the stage's own data)", () => { throw new EngineError("CONFIG_INVALID", "a stored shape the engine refuses"); }],
    ["a plain Error with no code (an outcome kind the engine does not know)", () => { throw new Error('bracketWinnerLoser: outcome kind "not_an_outcome_kind" is not an engine OUTCOME_KINDS member'); }],
  ];
  for (const [name, fault] of ownFaults) {
    dbIt(`${name} stays a WARNING and the stage is left unlocked`, async () => {
      const s = await rig();
      const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
      const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
      seam.throws = fault;
      try {
        expect(await listResetLockedStageIds(s.auth, s.divisionId)).toEqual([]);
        expect([warn.mock.calls.length, error.mock.calls.length], "one warning, no error").toEqual([1, 0]);
        expect(JSON.stringify(warn.mock.calls[0])).toContain(s.stageId);
      } finally {
        seam.throws = null;
        warn.mockRestore();
        error.mockRestore();
      }
    });
  }
});
