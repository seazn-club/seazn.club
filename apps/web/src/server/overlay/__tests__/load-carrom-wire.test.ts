// Per-sport overlay group 3 H3 (R18, R38, R52) — the carrom data on the wire, through the REAL loader (`loadOverlayLiveData`) on BOTH
// doors, against a real DB, at every step of a sequence, each read twice (a cache hit).
//
//   K1  a seeded carrom fixture carries `carrom` equal to the division's stored cfg (the engine's own parse of it), a board's
//       `person` is the QUEEN COVERER's consented name (never the breaker), `derived.carromBoard` is the engine's record, an
//       adjustment names its side, delta, reason, offender and person, and NO person id (breaker, queen coverer, penalised player)
//       is anywhere in the live data on either door — while the engine's own fold HOLDS those ids, so the absence is not vacuous;
//   K2  `derived.carromBoard` / `carromGame` survive the cache's JSON round trip (the tuples are arrays), through a game-closing
//       adjustment, a take back and an atomic Correct (the ROOT's seq, R56), on both doors;
//   K3  consent changes with no event to invalidate on: an opted-out queen coverer is masked on the next read, and a person the
//       line-up never named is absent (no name, no id);
//   K4  both doors agree, and the fold's keys are `overlay-fold-v8` / `overlay-fold-relay-v8` (H2's bump, which H3 joins);
//   K5  another sport (generic) carries no `carrom` on either door.
//
// THE CACHE IS EXERCISED, not bypassed: `unstable_cache` is a map memoised on its key array that serialises its value like the real
// one. Every write goes through `scoreEvent` (`_db-fixture.ts`), the console's own door.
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
import { CarromCfg, type CarromState } from "@seazn/engine/sports/carrom";
import { sql } from "@/lib/db";
import { loadFoldInputs } from "@/server/engine-db/fold";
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

/** The division's config as the DB stores it (what the loader's fold reads), never the object this test wrote. */
const storedCfg = async (r: Rig): Promise<Record<string, unknown>> =>
  (await sql<{ config: Record<string, unknown> }[]>`select config from divisions where id = ${r.divisionId}`)[0]!.config;

/** The engine's own state and summary for the ledger's tip: its OWN fold of what the DB holds. */
async function engineAtTip(r: Rig): Promise<{ state: CarromState; games: { score: { home: number; away: number }; winner: string | null; boards: { points: number; queenScored: boolean; winner: string }[] }[] }> {
  const inputs = await sql.begin((tx) => loadFoldInputs(tx, r.fixtureId));
  if (inputs === null) throw new Error("premise: the fixture folds");
  const state = foldMatch(inputs.module, inputs.cfg, inputs.lineups, inputs.envelopes) as unknown as CarromState;
  const summary = summaryOf(inputs.module, { state: state as never, settlement: null, levelWithdrawal: null, timeCall: null });
  return { state, games: (summary.detail as { games: never[] }).games };
}

const seed = (over: Parameters<typeof seedFixture>[1] = {}) =>
  seedFixture("carrom", { variant: "icf", homeNames: ["Hana Okafor"], awayNames: ["Abe Mensah"], ...over });

describe.skipIf(!HAS_DB)("carrom through the real loader", () => {
  it("K1/K4: the cfg numbers, the queen coverer's name, the engine's board record and the adjustment are on both doors, no person id is, both doors agree, the keys are -v8", async () => {
    const r = await seed();
    const cfg = CarromCfg.parse(await storedCfg(r));
    const [home] = r.homePeople;
    const [away] = r.awayPeople;
    await write(r, "carrom.toss", { firstBreak: r.home });
    await write(r, "core.start", {});
    // One person a side (an individual entrant): the breaker and the queen coverer are the same home player and the penalised one is
    // the away player — so the breaker's id is also the queen coverer's. The projector must still name only the queen coverer, and
    // no id may leave the server.
    const board = await write(r, "carrom.board.summary", { winner: r.home, opponentCoinsLeft: 3, queenTo: r.home, breaker: home!.id, queenBy: home!.id });
    const foul = await write(r, "carrom.game.adjust", { entrantId: r.away, delta: 1, reason: "foul", person: away!.id, offendingEntrantId: r.home });

    // The engine's own fold HOLDS the ids the wire must not (so each absence below is not vacuous).
    const engine = await engineAtTip(r);
    const record = engine.games[0]!.boards[0]!;
    expect(JSON.stringify(engine.state), "premise: the engine's state holds the ids").toContain(home!.id);
    expect(JSON.stringify(engine.state.penalties), "premise: and the penalty's person").toContain(away!.id);
    expect(record.queenScored, "premise: the engine credited the queen").toBe(true);

    const wires = {} as Record<(typeof DOORS)[number], Awaited<ReturnType<typeof readAt>>>;
    for (const door of DOORS) {
      const before = cacheFolds(CACHE, r);
      const first = await readAt(r, door);
      const again = await readAt(r, door);
      expect(cacheFolds(CACHE, r), `${door}: one fold per door and ledger position, the second read a hit`).toBe(before + 1);
      expect(first.carrom, door).toEqual({ gameTo: cfg.gameTo, maxBoards: cfg.maxBoards, bestOf: cfg.bestOf });
      expect(again.carrom, `${door}: the second read`).toEqual(first.carrom);
      const text = JSON.stringify(first);
      for (const id of [home!.id, away!.id]) expect(text, `${door}: ${id} on the wire`).not.toContain(id);
      const detail = (first.summary?.detail ?? {}) as { games?: { boards?: Record<string, unknown>[] }[]; penalties?: Record<string, unknown>[]; firstBreak?: string };
      const wireBoard = detail.games?.[0]?.boards?.[0] ?? {};
      expect("breakerPerson" in wireBoard, `${door}: breakerPerson stripped`).toBe(false);
      expect("queenPerson" in wireBoard, `${door}: queenPerson stripped`).toBe(false);
      expect(wireBoard.points, `${door}: the board entry stays, with the engine's points`).toBe(record.points);
      expect(detail.penalties, `${door}: the penalty stays without its person`).toEqual([{ side: "away", delta: 1 }]);
      expect(detail.firstBreak, `${door}: the entrant ids the overlay reads stay`).toBe(r.home);

      const recent = first.recent ?? [];
      const boardEv = recent.find((e) => e.seq === board.seq)!;
      expect(boardEv.payload, `${door}: the board's side and its QUEEN COVERER's consented name`).toEqual({ side: 0, person: { name: home!.fullName, masked: false } });
      expect(boardEv.derived?.carromBoard, door).toEqual({ game: 1, board: 1, side: 0, points: record.points, queenScored: true });
      expect(boardEv.derived?.carromGame, `${door}: the game stays open`).toBeUndefined();
      const foulEv = recent.find((e) => e.seq === foul.seq)!;
      expect(foulEv.payload, `${door}: the adjustment`).toEqual({ side: 1, delta: 1, reason: "foul", offender: 0, person: { name: away!.fullName, masked: false } });
      expect(again.recent, `${door}: the second read (a cache hit)`).toEqual(first.recent);
      wires[door] = first;
    }
    expect(wires.relay.carrom, "both doors agree").toEqual(wires.public.carrom);
    expect(wires.relay.summary, "both doors agree on the summary").toEqual(wires.public.summary);
    expect(wires.relay.recent, "both doors agree on the window").toEqual(wires.public.recent);

    // The fold's keys: H2 moved both doors to -v8 for the cached value's new shape; H3's `derived` joins that value, no further bump.
    const keys = [...CACHE.keys()].filter((k) => k.includes(r.fixtureId)).map((k) => (JSON.parse(k) as string[])[0]);
    expect([...new Set(keys)].sort()).toEqual(["overlay-fold-relay-v8", "overlay-fold-v8"]);
  }, 180_000);

  it("K2: `derived` is the engine's through a closing adjustment, a take back and an atomic Correct, on both doors, and crosses the cache", async () => {
    const r = await seed();
    await write(r, "core.start", {});
    const first = await write(r, "carrom.board.summary", { winner: r.home, opponentCoinsLeft: 4, queenTo: null });
    let steps = 0;
    /** Reads both doors twice and checks the window's carrom events against the engine's fold at the tip. */
    const expectStep = async (why: string, shape: { boards: number; games: number }) => {
      const { state, games } = await engineAtTip(r);
      for (const door of DOORS) {
        for (const pass of ["fresh", "cached"]) {
          const wire = await readAt(r, door);
          const withBoard = (wire.recent ?? []).filter((e) => e.derived?.carromBoard !== undefined);
          const withGame = (wire.recent ?? []).filter((e) => e.derived?.carromGame !== undefined);
          expect(withBoard.length, `${why} (${door}, ${pass}): boards in the window`).toBe(shape.boards);
          expect(withGame.length, `${why} (${door}, ${pass}): closed games in the window`).toBe(shape.games);
          for (const e of withGame) {
            const closed = games.findIndex((g) => g.winner !== null);
            expect(e.derived!.carromGame, `${why} (${door}, ${pass})`).toMatchObject({
              game: closed + 1,
              score: [games[closed]!.score.home, games[closed]!.score.away],
              games: [state.gamesWon.home, state.gamesWon.away],
              matchOver: state.outcome !== null,
            });
            expect(Array.isArray(e.derived!.carromGame!.score), `${why} (${door}, ${pass}): a tuple crossed the cache as an array`).toBe(true);
          }
          steps++;
        }
      }
    };
    await expectStep("one board", { boards: 1, games: 0 });
    // An umpire adjustment of `gameTo` points closes game 1 for away: `carromGame` and no new board.
    const { gameTo } = CarromCfg.parse(await storedCfg(r));
    const closer = await write(r, "carrom.game.adjust", { entrantId: r.away, delta: gameTo, reason: "other" });
    await expectStep("an adjustment closed game 1", { boards: 1, games: 1 });
    await write(r, "core.void", { event_id: closer.event_id });
    await expectStep("the closing adjustment taken back", { boards: 1, games: 0 });
    // Correct the first board (atomic: void + linked replacement): the replacement keeps the ORIGINAL's root and place.
    const corrected = await write(r, "carrom.board.summary", { winner: r.away, opponentCoinsLeft: 2, queenTo: null }, first);
    await expectStep("the board corrected", { boards: 1, games: 0 });
    const wire = await readAt(r, "public");
    const ev = wire.recent!.find((e) => e.seq === corrected.seq)!;
    expect(ev.rootSeq, "an atomic Correct names its root").toBe(first.seq);
    const record = (await engineAtTip(r)).games[0]!.boards[0]!;
    expect(ev.derived?.carromBoard, "the corrected board is game 1, board 1, the engine's corrected record").toEqual({ game: 1, board: 1, side: 1, points: record.points, queenScored: false });
    expect(steps).toBe(4 * DOORS.length * 2);
  }, 360_000);

  it("K3: consent moves with no event: an opted-out queen coverer is masked on the next read; a person the line-up never named is absent", async () => {
    const r = await seed({ homeNames: ["Hana Okafor"], awayNames: ["Abe Mensah"] });
    const [home] = r.homePeople;
    await write(r, "core.start", {});
    const board = await write(r, "carrom.board.summary", { winner: r.home, opponentCoinsLeft: 3, queenTo: r.home, queenBy: home!.id });
    for (const door of DOORS) {
      const named = (await readAt(r, door)).recent!.find((e) => e.seq === board.seq)!;
      expect(named.payload.person, `${door}: consented`).toEqual({ name: home!.fullName, masked: false });
    }
    await sql`update persons set consent = ${sql.json({ public_name: false })} where id = ${home!.id}`;
    for (const door of DOORS) {
      const masked = await readAt(r, door);
      const person = masked.recent!.find((e) => e.seq === board.seq)!.payload.person!;
      expect(person, `${door}: opted out, the form is first name + initial`).toEqual({ name: "Hana O.", masked: true });
      expect(JSON.stringify(masked), `${door}: the full name is gone`).not.toContain(home!.fullName);
      expect(JSON.stringify(masked), `${door}: and the id`).not.toContain(home!.id);
    }
    // A queen coverer the line-up never named: the write path accepts the person id (a free string to the engine), and the wire names
    // nobody — no `person`, and the id is not on it (a stale ledger reference or a line-up gap reads as an unnamed board).
    const stranger = "00000000-0000-4000-8000-000000000001";
    const second = await write(r, "carrom.board.summary", { winner: r.home, opponentCoinsLeft: 1, queenTo: r.home, queenBy: stranger });
    for (const door of DOORS) {
      const wire = await readAt(r, door);
      const ev = wire.recent!.find((e) => e.seq === second.seq)!;
      expect(ev.payload, `${door}: the board names its side and nobody`).toEqual({ side: 0 });
      expect("person" in ev.payload, `${door}: a person the line-up never named is absent`).toBe(false);
      expect(JSON.stringify(wire), `${door}: and its id is not on the wire`).not.toContain(stranger);
    }
  }, 180_000);

  it("K5: another sport (generic) carries no `carrom` on either door", async () => {
    const r = await seedFixture("generic", { variant: "score", homeNames: ["Hana Okafor"], awayNames: ["Abe Mensah"] });
    await write(r, "core.start", {});
    let checked = 0;
    for (const door of DOORS) {
      const wire = await readAt(r, door);
      expect(wire.status, `premise (${door}): the read answered`).toEqual(expect.any(String));
      expect("carrom" in wire, `${door}: no carrom key`).toBe(false);
      checked++;
    }
    expect(checked).toBe(DOORS.length);
  }, 120_000);
});
