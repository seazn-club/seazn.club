// T15 F10 (review m-12): the americano panel's view is ONE moment. It reads the courts, the seats, the table and the lock in separate
// statements; under READ COMMITTED a result committed between two of them showed a court still to play beside a table that counted it.
//
// The interleaving is made, not hoped for: `withTenant` is the real one, and the transaction it hands the view runs a hook after the
// statement that reads the courts - the hook scores a whole match on another connection and waits for its commit.
//
// Real Postgres; skipped without DATABASE_URL.
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

const hook = vi.hoisted(() => ({ after: null as null | (() => Promise<void>), ran: 0 }));
vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    withTenant: ((orgId: string, fn: (tx: unknown) => Promise<unknown>, opts?: unknown) =>
      (actual.withTenant as (...a: unknown[]) => Promise<unknown>)(
        orgId,
        (tx: unknown) => {
          const run = hook.after;
          if (run === null) return fn(tx);
          hook.after = null; // the hook's own writes use the plain withTenant
          const spied = new Proxy(tx as (...a: unknown[]) => unknown, {
            apply(target, self, args) {
              const out = Reflect.apply(target, self, args);
              const text = Array.isArray(args[0]) ? (args[0] as string[]).join("?") : "";
              if (!text.includes("eh.display_name as home_label")) return out;
              return (async () => {
                const rows = await (out as Promise<unknown>);
                hook.ran++;
                await run();
                return rows;
              })();
            },
          });
          return fn(spied);
        },
        opts,
      )) as typeof actual.withTenant,
  };
});

import { sql } from "@/lib/db";
import { americanoView } from "../americano";
import { scoreEvent } from "../scoring";
import { fixturesOf, truthRig } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;
afterEach(() => {
  hook.after = null;
});
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe("T15 F10 m-12 the view is one snapshot", () => {
  it.skipIf(!HAS_DB)("a result committed while the view is being read is in the whole view or in none of it", async () => {
    // differential: today the court reads `scheduled` while its four players' points are on the table and the settings read locked.
    const r = await truthRig({ players: 8, rounds: 2 });
    const first = (await fixturesOf(r.stageId)).find((f) => f.round_no === 1)!;
    const read = async () => {
      const v = await americanoView(r.auth, r.stageId);
      const m = v.rounds.flatMap((x) => x.matches).find((x) => x.fixture_id === first.id)!;
      return { status: m.status, score: [m.team1.score, m.team2.score], games: v.leaderboard.reduce((n, l) => n + l.games, 0), locked: v.settings_locked };
    };
    hook.ran = 0;
    hook.after = async () => {
      await scoreEvent(r.auth, first.id, { expected_seq: 0, type: "core.start", payload: {} });
      await scoreEvent(r.auth, first.id, { expected_seq: 1, type: "generic.result", payload: { p1Score: 11, p2Score: 7 } } as never);
    };
    const during = await read();
    expect(hook.ran, "premise: the result was committed inside the read").toBe(1);
    const [{ status }] = await sql<{ status: string }[]>`select status from fixtures where id = ${first.id}`;
    expect(status, "premise: it is decided").toBe("decided");
    expect(during, "the moment the read began: none of it").toEqual({ status: "scheduled", score: [null, null], games: 0, locked: false });
    expect(await read(), "the next read: all of it").toEqual({ status: "decided", score: [11, 7], games: 4, locked: true });
  });
});
