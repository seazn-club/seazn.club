// Per-sport overlay T5 — the cricket wire through the REAL loader (`loadOverlayLiveData`), DB-gated.
//
//   W1  a seeded cricket fixture carries the new fields and `scheduledAtMs`;
//   W2  another sport (football) carries no cricket field;
//   W3  a division in SETUP carries no `scheduledAtMs` on EITHER door (the view masks `scheduled_at` there, and the relay
//       door reads it only when the view would publish it); pair: started, both doors carry it;
//   W4  R40, the wire after an undo: a chase mid-over, the last ball a boundary, undone — every new field equals the
//       engine's fold of the ledger WITHOUT the ball, at least one differs from the fold WITH it (the witness), and the
//       ball re-recorded → the fold with it again. Then the same for a wicket. Counted: 2 events × fields;
//   W5  the innings break: `cricketInningsBreak.seq` is the sponsor plan's innings-break airing seq (one ledger seq for the
//       card and its sponsor), and its target is the one the engine states once the chase opens.
//
// THE CACHE IS EXERCISED, not bypassed (round 9): `unstable_cache` is stubbed as a map memoised on its key array and
// serialising its value like the real one, so a read after a write is a cache MISS only because the write moved
// `last_seq` — the key's job (`load.ts`'s `cachedFold`). Every write goes through `scoreEvent`, the console's own door;
// every expected value is the engine's fold of the ledger the DB holds (`loadFoldInputs`), never typed.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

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

import { foldMatch, resolveVoids } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { cricket, deriveCricketScorecard, type CricketScorecard, type CricketState } from "@seazn/engine/sports/cricket";
import { sql } from "@/lib/db";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { AuthCtx } from "@/server/api-v1/auth";
import { loadFoldInputs } from "@/server/engine-db/fold";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { putLineup } from "@/server/usecases/fixtures";
import { startDivision } from "@/server/usecases/schedule";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { scoreEvent } from "@/server/usecases/scoring";
import { deliveryFor, type BallOpts } from "@/lib/__tests__/_cricket-ledger";
import { loadOverlayLiveData } from "../load";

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

// ---------------------------------------------------------------------------------------------------------------------
// The rig: a public competition on a pro org, one fixture, `players` a side seated (cricket), started unless `setup`.
// ---------------------------------------------------------------------------------------------------------------------
interface Rig {
  auth: AuthCtx;
  fixtureId: string;
}

async function seed(sportKey: string, opts: { players?: number; start?: boolean } = {}): Promise<Rig> {
  const mod = builtinModules.find((m) => m.key === sportKey);
  if (!mod) throw new Error(`premise: no builtin module ${sportKey}`);
  const variantKey = Object.keys(mod.variants as object)[0]!;
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 6);
  const competition = await createCompetition(auth, { ends_on: "2030-12-31", name: `Wire Cup ${suffix}`, visibility: "public", branding: {} });
  const division = await createDivision(auth, competition.id, {
    name: "Open",
    sport_key: sportKey,
    variant_key: variantKey,
    config: sportKey === "cricket" ? {} : ((mod.variants as Record<string, unknown>)[variantKey] as Record<string, unknown>),
  } as never);
  const players = sportKey === "cricket" ? (opts.players ?? 4) : 0;
  const members = (label: string) =>
    Array.from({ length: players }, (_, i) => ({
      new_person: { full_name: `${label}${i + 1} ${suffix}`, dob: null, gender: null },
      squad_number: null, default_position_key: null, is_captain: false, roles: [] as string[],
    }));
  const kind = effectiveEntrantModel(mod.entrantModel).defaultKind;
  await createEntrants(auth, division.id, [
    { kind, display_name: "Harbour", seed: 1, members: members("H") },
    { kind, display_name: "Ridge", seed: 2, members: members("R") },
  ] as never);
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "League", config: {} } as never);
  const { fixtures } = await generateStageFixtures(auth, stage!.id);
  const fx = fixtures[0]! as { id: string; home_entrant_id: string; away_entrant_id: string };
  if (players > 0) {
    const roster = await sql<{ entrant_id: string; person_id: string }[]>`
      select entrant_id, person_id from entrant_members where entrant_id in ${sql([fx.home_entrant_id, fx.away_entrant_id])} order by person_id`;
    for (const entrantId of [fx.home_entrant_id, fx.away_entrant_id]) {
      const slots = roster.filter((r) => r.entrant_id === entrantId).map((r) => ({ person_id: r.person_id, slot: "starting" as const, roles: [] as string[] }));
      await putLineup(auth, fx.id, entrantId, { slots } as never);
    }
  }
  if (opts.start !== false) await startDivision(auth, division.id);
  return { auth, fixtureId: fx.id };
}

// ---------------------------------------------------------------------------------------------------------------------
// Writes through the console's door; the engine's fold of what the DB holds.
// ---------------------------------------------------------------------------------------------------------------------
interface Written { seq: number; event_id: string }
const tipOf = async (r: Rig) =>
  (await sql<{ s: number }[]>`select coalesce(max(seq), 0)::int as s from score_events where fixture_id = ${r.fixtureId}`)[0]!.s;
const write = async (r: Rig, type: string, payload: unknown): Promise<Written> =>
  scoreEvent(r.auth, r.fixtureId, { expected_seq: await tipOf(r), type, payload } as never);
const undo = (r: Rig, target: Written) => write(r, "core.void", { event_id: target.event_id });

/** The DB ledger through `upTo` (default: all), folded by the engine with the PARSED config. */
async function engineAt(r: Rig, upTo = Number.MAX_SAFE_INTEGER): Promise<{ state: CricketState; sc: CricketScorecard; lineups: Parameters<typeof deliveryFor>[1] }> {
  const inputs = await sql.begin((tx) => loadFoldInputs(tx, r.fixtureId));
  if (inputs === null) throw new Error("premise: the fixture folds");
  const cfg = cricket.configSchema.parse(inputs.cfg);
  const envelopes = inputs.envelopes.filter((e) => e.seq <= upTo);
  return {
    state: foldMatch(cricket, cfg, inputs.lineups, envelopes) as CricketState,
    sc: deriveCricketScorecard({ events: resolveVoids(envelopes) as never, cfg: cfg as never, lineups: inputs.lineups }),
    lineups: inputs.lineups,
  };
}
/** One delivery, its people read off the engine's fold of the DB ledger. */
async function ball(r: Rig, opts: BallOpts = {}): Promise<Written> {
  const { state, lineups } = await engineAt(r);
  const d = deliveryFor(state, lineups, opts);
  return write(r, d.type, d.payload);
}
const read = (r: Rig) => loadOverlayLiveData(r.fixtureId);
/** Both doors, public then relay — each folds under its own cache key (`overlay-fold-v8` / `overlay-fold-relay-v8`). */
const DOORS = ["public", "relay"] as const;
const readAt = (r: Rig, door: (typeof DOORS)[number]) =>
  door === "relay" ? loadOverlayLiveData(r.fixtureId, { relay: true }) : loadOverlayLiveData(r.fixtureId);

/** The wire's new cricket fields against the ENGINE's scorecard: each field compared, as `[name, wire, engine]`. Batters
 *  are matched to their batting line by ORDER (the wire carries names, never person ids). */
function fieldsOf(d: OverlayLiveData, sc: CricketScorecard): [string, unknown, unknown][] {
  const live = d.cricketLive;
  const engine = sc.live;
  if (!live || !engine) throw new Error("premise: both sides are live");
  const index = sc.innings.findIndex((i) => !i.closed);
  const rows: [string, unknown, unknown][] = [["inningsIndex", live.inningsIndex, index]];
  for (const f of ["partnership", "crr", "rrr", "needRuns", "ballsLeft", "target"] as const) rows.push([f, live[f], engine[f]]);
  const lines = sc.innings[index]!.batting;
  const atCrease = [engine.striker, engine.nonStriker].filter((p): p is string => p !== null);
  const engineOrders = atCrease.map((p) => lines.find((x) => x.person === p)!.order).sort((a, b) => a - b);
  rows.push(["orders", live.batters.map((b) => b.order).sort((a, b) => a - b), engineOrders]);
  for (const b of live.batters) {
    const line = lines.find((x) => x.order === b.order)!;
    for (const f of ["runs", "balls", "fours", "sixes", "strikeRate"] as const) rows.push([`order ${b.order}.${f}`, b[f], line?.[f]]);
  }
  return rows;
}
function expectFields(d: OverlayLiveData, sc: CricketScorecard, why: string): number {
  const rows = fieldsOf(d, sc);
  for (const [name, wire, engine] of rows) expect(wire, `${why}: ${name}`).toEqual(engine);
  return rows.length;
}
/** How many of the wire's fields differ from the engine's at another ledger position (the witness). */
const differing = (d: OverlayLiveData, sc: CricketScorecard) =>
  fieldsOf(d, sc).filter(([, wire, engine]) => JSON.stringify(wire) !== JSON.stringify(engine)).map(([name]) => name);

describe.skipIf(!HAS_DB)("the cricket wire through the real loader", () => {
  it("W1: a seeded cricket fixture carries the new fields and scheduledAtMs", async () => {
    const r = await seed("cricket");
    const at = new Date("2030-06-01T14:30:00Z");
    await sql`update fixtures set scheduled_at = ${at} where id = ${r.fixtureId}`;
    await write(r, "core.start", {});
    await ball(r, { bat: 4, boundary: 4 });
    await ball(r, { out: true });
    const d = await read(r);
    const { sc } = await engineAt(r);
    expect(expectFields(d, sc, "W1")).toBeGreaterThan(8);
    const [row] = await sql<{ at: Date }[]>`select scheduled_at as at from public_fixtures_v where id = ${r.fixtureId}`;
    expect(d.scheduledAtMs, "the view's own value, as epoch ms").toBe(row!.at.getTime());
  }, 120_000);

  it("W2: another sport (football) carries no cricket field", async () => {
    const r = await seed("football");
    await write(r, "core.start", {});
    const d = await read(r);
    expect(d.status, "premise: the read answered").toEqual(expect.any(String));
    const cricketKeys = Object.keys(d).filter((k) => /^cricket|^lastClosedOver$|^highlights$/.test(k));
    expect(cricketKeys).toEqual([]);
  }, 120_000);

  it("W3: a division in setup carries no scheduledAtMs on either door; pair: started, both doors carry it", async () => {
    const at = new Date("2030-06-02T09:00:00Z");
    let checked = 0;
    for (const start of [false, true]) {
      const r = await seed("cricket", { start });
      await sql`update fixtures set scheduled_at = ${at} where id = ${r.fixtureId}`;
      const [division] = await sql<{ status: string }[]>`
        select d.status from divisions d join fixtures f on f.division_id = d.id where f.id = ${r.fixtureId}`;
      expect(division!.status === "setup", `premise: the division is ${start ? "started" : "in setup"}`).toBe(!start);
      for (const relay of [false, true]) {
        const d = await loadOverlayLiveData(r.fixtureId, relay ? { relay: true } : {});
        expect(d.scheduledAtMs, `${start ? "started" : "setup"}, ${relay ? "relay" : "public"} door`).toBe(start ? at.getTime() : undefined);
        checked++;
      }
    }
    expect(checked).toBe(4);
  }, 180_000);

  it("W4: R40 — after an undo every new field is the engine's fold without the ball (a boundary, then a wicket), the witness differs, the redo restores", async () => {
    const r = await seed("cricket");
    await write(r, "core.start", {});
    // Innings 1: two SIXes (a target the chase below stays short of), then three wickets — all out on a four-player side.
    await ball(r, { bat: 6, boundary: 6 });
    await ball(r, { bat: 6, boundary: 6 });
    for (let w = 0; w < 3; w++) await ball(r, { out: true });
    expect((await engineAt(r)).sc.innings[0]?.closed, "premise: innings 1 closed").toBe(true);
    // The chase, mid-over.
    await ball(r, { bat: 1 });
    await ball(r);
    let compared = 0;
    for (const [label, opts] of [
      ["a boundary", { bat: 4, boundary: 4 }],
      ["a wicket", { out: true }],
    ] as const) {
      const done = await ball(r, opts);
      const withIt = (await engineAt(r)).sc;
      expect(withIt.live?.target, `premise (${label}): a chase states its target`).toEqual(expect.any(Number));
      // Pair: the pre-undo read IS the fold with the ball. Each door is read at every step, so each door's cache key is
      // exercised: a key that ignored `last_seq` would serve the pre-undo fold after the undo.
      for (const door of DOORS) compared += expectFields(await readAt(r, door), withIt, `${label} (${door}): before the undo`);
      await undo(r, done);
      const without = (await engineAt(r)).sc;
      for (const door of DOORS) {
        const after = await readAt(r, door);
        compared += expectFields(after, without, `${label} (${door}): after the undo`);
        expect(differing(after, withIt).length, `${label} (${door}): the witness — the undo moved something on the wire`).toBeGreaterThan(0);
      }
      await ball(r, opts);
      const redone = (await engineAt(r)).sc;
      for (const door of DOORS) {
        const again = await readAt(r, door);
        compared += expectFields(again, redone, `${label} (${door}): re-recorded`);
        expect(differing(again, without).length, `${label} (${door}): the redo moved it back`).toBeGreaterThan(0);
      }
    }
    expect(compared, "2 events × 3 reads × 2 doors × the fields").toBeGreaterThan(2 * 3 * 2 * 10);
  }, 300_000);

  it("W5: the innings break shares the sponsor's ledger seq, and its target is the engine's", async () => {
    const r = await seed("cricket");
    await sql`insert into sponsors (org_id, name, url, tier, on_stream) values (${r.auth.orgId}, ${"Quay"}, ${"https://example.com/q"}, 'partner', true)`;
    await sql`insert into sponsor_stream_settings (org_id, enabled, frequency) values (${r.auth.orgId}, true, 'busy')`;
    await write(r, "core.start", {});
    await ball(r, { bat: 2 });
    let closing: Written | null = null;
    for (let w = 0; w < 3; w++) closing = await ball(r, { out: true });
    const d = await read(r);
    const brk = d.cricketInningsBreak;
    expect(brk?.seq, "the break at the closing ball").toBe(closing!.seq);
    const majors = cricket.naturalBreaks!.kinds.filter((k) => k.size === "major").map((k) => k.kind);
    const sponsorSeqs = (d.sponsorPlan?.airings ?? []).filter((a) => majors.includes(a.breakKind)).map((a) => a.seq);
    expect(sponsorSeqs, "the sponsor's break is the same ledger seq").toEqual([brk!.seq]);
    // The engine's target once the chase opens: a dot in memory on the DB ledger.
    const { state, lineups } = await engineAt(r);
    const next = deliveryFor(state, lineups);
    const inputs = await sql.begin((tx) => loadFoldInputs(tx, r.fixtureId));
    const cfg = cricket.configSchema.parse(inputs!.cfg);
    const envelopes = [...inputs!.envelopes, { ...inputs!.envelopes.at(-1)!, id: randomUUID(), seq: closing!.seq + 1, type: next.type, payload: next.payload }];
    const opened = deriveCricketScorecard({ events: resolveVoids(envelopes) as never, cfg: cfg as never, lineups });
    expect(opened.live?.target, "premise: the chase states a target").toEqual(expect.any(Number));
    expect(brk?.target).toBe(opened.live?.target);
    expect(brk?.inningsIndex).toBe(0);
  }, 180_000);
});
