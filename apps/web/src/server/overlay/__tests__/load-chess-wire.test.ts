// Per-sport overlay group 3 H2 (R18, R38, R47): the chess data on the wire, through the REAL loader (`loadOverlayLiveData`) on
// BOTH doors, against a real DB, at every step of a sequence, each read twice (a cache hit).
//
//   C1  a seeded chess fixture carries `chess` equal to the division's stored cfg and the catalogue's own answer for it
//       (the key is `findTimeControl`'s, computed on the server), and its served `summary.detail` holds neither `players`
//       nor `winnerPerson` — no person id anywhere in the live data, both doors (R38). The engine's own fold of the ledger
//       HOLDS those ids, so the absence is not vacuous;
//   C2  `derived.resultHeadline` is the engine's headline after THAT event, through a take back and an atomic Correct (the
//       ROOT's seq, R56), on both doors, and survives the cache's JSON round trip;
//   C3  both doors agree, and the fold's keys are `overlay-fold-v8` / `overlay-fold-relay-v8` (the value's shape changed);
//   C4  another sport (generic) carries no `chess` on either door.
//
// THE CACHE IS EXERCISED, not bypassed: `unstable_cache` is a map memoised on its key array that serialises its value like
// the real one. Every write goes through `scoreEvent` (`_db-fixture.ts`), the console's own door.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const CACHE = vi.hoisted(() => new Map<string, unknown>());
vi.mock("next/cache", () => ({
  unstable_cache:
    (fn: (...args: unknown[]) => Promise<unknown>, keyParts: readonly string[]) =>
    async (...args: unknown[]) => {
      const key = JSON.stringify(keyParts);
      if (!CACHE.has(key)) CACHE.set(key, JSON.stringify(await fn(...args)));
      return JSON.parse(CACHE.get(key) as string) as unknown;
    },
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

import { foldMatch, summaryOf } from "@seazn/engine/core";
import { sql } from "@/lib/db";
import { loadFoldInputs } from "@/server/engine-db/fold";
import { findTimeControl } from "@/server/external-play/time-controls";
import { DOORS, cacheFolds, readAt, seedFixture, write, type Rig } from "./_db-fixture";

const HAS_DB = !!process.env.DATABASE_URL;

beforeAll(() => {
  vi.stubEnv("REALTIME_PUBLISH", "off");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

const CLOCK = { base: 600, increment: 5 } as const;
/** The division's config as the DB stores it (what the loader's fold reads), never the object this test wrote. */
const storedCfg = async (r: Rig): Promise<{ variant: string; clock?: { base: number; increment?: number; delay?: number } }> =>
  (await sql<{ config: { variant: string; clock?: { base: number; increment?: number; delay?: number } } }[]>`
    select config from divisions where id = ${r.divisionId}`)[0]!.config;

/** The engine's headline after the ledger's tip: its OWN fold of what the DB holds, summarised by `summaryOf`. */
async function engineHeadline(r: Rig): Promise<string> {
  const inputs = await sql.begin((tx) => loadFoldInputs(tx, r.fixtureId));
  if (inputs === null) throw new Error("premise: the fixture folds");
  const state = foldMatch(inputs.module, inputs.cfg, inputs.lineups, inputs.envelopes);
  return summaryOf(inputs.module, { state: state as never, settlement: null, levelWithdrawal: null, timeCall: null }).headline;
}

describe.skipIf(!HAS_DB)("`chess` through the real loader", () => {
  it("C1/C3: the control is the division's own cfg and the catalogue's key, no chess person id is on either door, both doors agree, the keys are -v8", async () => {
    const r = await seedFixture("boardgame", {
      variant: "rapid",
      config: { variant: "rapid", clock: CLOCK },
      homeNames: ["Hana Okafor"],
      awayNames: ["Abe Mensah"],
    });
    const cfg = await storedCfg(r);
    const catalogueKey = findTimeControl(cfg.clock)?.key ?? null;
    expect(catalogueKey, "premise: the stored clock is a catalogue control").toBe("10+5");

    await write(r, "core.start", {});
    await write(r, "boardgame.pairing", { white: r.home, homePerson: r.homePeople[0]!.id, awayPerson: r.awayPeople[0]!.id, board: 2 });
    const result = await write(r, "boardgame.result", { winner: r.home, method: "checkmate", winnerPerson: r.homePeople[0]!.id });

    // The engine's own fold HOLDS the ids the wire must not (so each absence below is not vacuous).
    const inputs = await sql.begin((tx) => loadFoldInputs(tx, r.fixtureId));
    const state = foldMatch(inputs!.module, inputs!.cfg, inputs!.lineups, inputs!.envelopes) as unknown as { winnerPerson?: string; players?: { home?: string; away?: string } };
    expect(state.winnerPerson, "premise: the engine holds the winner's person").toBe(r.homePeople[0]!.id);
    expect(state.players?.away, "premise: and the pairing card's players").toBe(r.awayPeople[0]!.id);

    const wires = {} as Record<(typeof DOORS)[number], Awaited<ReturnType<typeof readAt>>>;
    for (const door of DOORS) {
      const before = cacheFolds(CACHE, r);
      const first = await readAt(r, door);
      const again = await readAt(r, door);
      expect(cacheFolds(CACHE, r), `${door}: one fold per door and ledger position, the second read a hit`).toBe(before + 1);
      expect(again.chess, `${door}: the second read`).toEqual(first.chess);
      expect(first.chess, door).toEqual({ variant: cfg.variant, control: cfg.clock, controlKey: catalogueKey });
      const text = JSON.stringify(first);
      for (const id of [r.homePeople[0]!.id, r.awayPeople[0]!.id]) expect(text, `${door}: ${id} on the wire`).not.toContain(id);
      const detail = (first.summary?.detail ?? {}) as Record<string, unknown>;
      expect("players" in detail, `${door}: players stripped`).toBe(false);
      expect("winnerPerson" in detail, `${door}: winnerPerson stripped`).toBe(false);
      expect(detail.board, `${door}: the board number stays`).toBe(2);
      expect(detail.colorOfHome, `${door}: White was the home side`).toBe("W");
      expect(detail.method, `${door}: the method stays`).toBe("checkmate");
      wires[door] = first;
    }
    expect(wires.relay.chess, "both doors agree").toEqual(wires.public.chess);
    expect(wires.relay.summary, "both doors agree on the summary").toEqual(wires.public.summary);
    expect(wires.public.recent?.find((e) => e.seq === result.seq)?.derived?.resultHeadline).toBe(await engineHeadline(r));

    // The fold's keys: this task changed the cached value's shape (`derived.resultHeadline`), so both doors moved to -v8.
    const keys = [...CACHE.keys()].filter((k) => k.includes(r.fixtureId)).map((k) => (JSON.parse(k) as string[])[0]);
    expect([...new Set(keys)].sort()).toEqual(["overlay-fold-relay-v8", "overlay-fold-v8"]);
  }, 180_000);

  it("C2: `resultHeadline` is the event's own through a take back and an atomic Correct, on both doors", async () => {
    const r = await seedFixture("boardgame", { variant: "classical", homeNames: ["Hana Okafor"], awayNames: ["Abe Mensah"] });
    await write(r, "core.start", {});
    const win = await write(r, "boardgame.result", { winner: r.home, method: "resign" });
    let steps = 0;
    const expectStep = async (why: string, present: boolean) => {
      const expected = await engineHeadline(r);
      for (const door of DOORS) {
        const wire = await readAt(r, door);
        const events = (wire.recent ?? []).filter((e) => e.type === "boardgame.result");
        expect(events.length, `${why} (${door}): the result is ${present ? "in" : "out of"} the window`).toBe(present ? 1 : 0);
        if (present) {
          expect(events[0]!.derived?.resultHeadline, `${why} (${door})`).toBe(expected);
          // The second read comes off the cache: the string crossed it.
          expect((await readAt(r, door)).recent?.find((e) => e.type === "boardgame.result")?.derived?.resultHeadline, `${why} (${door}), cached`).toBe(expected);
        }
        steps++;
      }
    };
    await expectStep("a win", true);
    const winHeadline = await engineHeadline(r);
    await write(r, "core.void", { event_id: win.event_id });
    await expectStep("taken back", false);
    const draw = await write(r, "boardgame.result", { winner: null, method: "agreement" });
    await expectStep("redone as a draw", true);
    expect(await engineHeadline(r), "premise: the draw reads differently from the win").not.toBe(winHeadline);
    await write(r, "boardgame.result", { winner: r.away, method: "time" }, draw);
    await expectStep("the draw corrected to an away win", true);
    // The corrected event keeps the ORIGINAL's root (R56), and its headline is the engine's for the corrected result.
    const wire = await readAt(r, "public");
    const corrected = wire.recent!.find((e) => e.type === "boardgame.result")!;
    expect(corrected.rootSeq, "an atomic Correct names its root").toBe(draw.seq);
    expect(steps).toBe(4 * DOORS.length);
  }, 240_000);

  it("C4: another sport (generic) carries no `chess` on either door", async () => {
    const r = await seedFixture("generic", { variant: "score", homeNames: ["Hana Okafor"], awayNames: ["Abe Mensah"] });
    await write(r, "core.start", {});
    let checked = 0;
    for (const door of DOORS) {
      const wire = await readAt(r, door);
      expect(wire.status, `premise (${door}): the read answered`).toEqual(expect.any(String));
      expect("chess" in wire, `${door}: no chess key`).toBe(false);
      checked++;
    }
    expect(checked).toBe(DOORS.length);
  }, 120_000);
});
