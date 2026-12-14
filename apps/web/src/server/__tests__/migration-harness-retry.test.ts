// The migration harness's retry (`_v577-harness.ts`, `retryOnConcurrentDrop`): a scratch schema is migrated by the real Flyway while other
// suites create and drop schemas in the same database, and a migration that looks a constraint up across every schema
// (`pg_get_constraintdef(oid)` over `pg_constraint`, V209 and others) can meet a relation another session has just dropped. Postgres
// answers XX000 "could not open relation with OID <n>", Flyway rolls the script back, and the next `migrate` continues from the last
// version that applied. So that one failure, and only that one, is run again, a bounded number of times and said aloud.
//
// What is held: the first success is returned untouched after ONE run (no retry on the happy path); the race is run again and then
// succeeds; every OTHER failure is thrown at once, never retried (a real migration error must not be hidden by a second run); a race that
// never clears is thrown after exactly the bound, with the last failure, not looped; each retry is logged with its attempt number; the
// delay between runs is asked for the attempt it follows. Every case reports how many runs it made, and zero runs fails.
// Another sport: N/A (database tooling, no sport rules).
import { describe, expect, it } from "vitest";
import { DROPPED_UNDER_US, retryOnConcurrentDrop } from "./_v577-harness";

/** A failure shaped as `execFile` rejects: the message, and Flyway's own output in `stdout` / `stderr`. */
function flywayFailure(output: string): Error & { stdout: string; stderr: string } {
  return Object.assign(new Error("Command failed: bash scripts/flyway.sh migrate -target=586"), { stdout: output, stderr: "" });
}
const RACE = "ERROR: Script V209__divisions.sql failed\nMessage    : ERROR: could not open relation with OID 49801\nSQL State  : XX000";
const NO_WAIT = { delayMs: () => 0 };

describe("retryOnConcurrentDrop", () => {
  it("returns the first success after one run, logging nothing", async () => {
    const log: string[] = [];
    let runs = 0;
    const out = await retryOnConcurrentDrop(async () => (runs++, "ok"), { ...NO_WAIT, log: (m) => log.push(m) });
    expect(out).toBe("ok");
    expect(runs, "runs made").toBe(1);
    expect(log).toEqual([]);
  });

  it("runs the race again, says so with the attempt, and returns the run that succeeds", async () => {
    const log: string[] = [];
    const asked: number[] = [];
    let runs = 0;
    const out = await retryOnConcurrentDrop(
      async () => {
        runs++;
        if (runs < 3) throw flywayFailure(RACE);
        return "applied";
      },
      { attempts: 5, delayMs: (after) => (asked.push(after), 0), log: (m) => log.push(m) },
    );
    expect(out).toBe("applied");
    expect(runs, "runs made").toBe(3);
    expect(asked, "the delay is asked for the attempt it follows").toEqual([1, 2]);
    expect(log, "one line per retry").toHaveLength(2);
    expect(log[0]).toMatch(/1\/5/);
    expect(log[1]).toMatch(/2\/5/);
  });

  it("reads the race from Flyway's output as well as the error's message", async () => {
    let runs = 0;
    const out = await retryOnConcurrentDrop(
      async () => {
        runs++;
        if (runs === 1) throw Object.assign(new Error("Command failed"), { stdout: "", stderr: RACE });
        return "ok";
      },
      { ...NO_WAIT, log: () => {} },
    );
    expect(out).toBe("ok");
    expect(runs, "runs made").toBe(2);
  });

  it("throws any other failure at once: one run, the original error", async () => {
    let runs = 0;
    const real = flywayFailure("ERROR: Script V300__x.sql failed\nMessage    : ERROR: syntax error at or near \"selec\"");
    await expect(
      retryOnConcurrentDrop(async () => (runs++, Promise.reject(real)), { ...NO_WAIT, log: () => {} }),
    ).rejects.toBe(real);
    expect(runs, "runs made").toBe(1);
  });

  it("gives up after exactly the bound when the race never clears, throwing the last failure", async () => {
    let runs = 0;
    const last = flywayFailure(RACE);
    await expect(
      retryOnConcurrentDrop(
        async () => {
          runs++;
          throw runs === 4 ? last : flywayFailure(RACE);
        },
        { attempts: 4, ...NO_WAIT, log: () => {} },
      ),
    ).rejects.toBe(last);
    expect(runs, "runs made").toBe(4);
  });

  it("the pattern is the race's own sentence and nothing wider", () => {
    const hits = [RACE, "could not open relation with OID 1"].filter((t) => DROPPED_UNDER_US.test(t));
    const misses = ["relation \"x\" does not exist", "could not open relation with name", "deadlock detected", ""].filter((t) => DROPPED_UNDER_US.test(t));
    expect(hits, "anti-vacuity: both race texts matched").toHaveLength(2);
    expect(misses).toEqual([]);
  });
});
