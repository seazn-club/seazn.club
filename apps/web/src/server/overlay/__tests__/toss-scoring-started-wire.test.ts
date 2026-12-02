// Groups 1-2, G1 (review-3 I2) — the wire's `scoringStarted` for a NON-cricket toss sport, through the REAL loader
// (`loadOverlayLiveData`), on BOTH doors (public and relay), DB-gated.
//
// A toss card airs only before play begins. `scoringStarted` rode the cricket bundle alone, whose value for any other
// sport is EMPTY_CRICKET's `false` whatever was played — so a widened toss card would air on any mount, mid-match
// included. The loader now answers `wireScoringStarted(sportKey, …)`: tennis reads its own ledger. The rows are RED while
// `load.ts` passes `cricket.scoringStarted`: the tennis fixture reads `false` after a point.
//
// Every write goes through `scoreEvent`, the console's own door; the expected side comes from the DB's own entrant id.
// THE CACHE IS EXERCISED (`unstable_cache` mocked as a serialising map, as in `load-serve-wire.test.ts`), and every read
// is taken twice per door (the second a cache hit): `scoringStarted` is computed per read from the cached fold's `active`.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

vi.mock("next/cache", () => {
  const cache = new Map<string, string>();
  return {
    unstable_cache:
      (fn: (...args: unknown[]) => Promise<unknown>, keyParts: readonly string[]) =>
      async (...args: unknown[]) => {
        const key = JSON.stringify(keyParts);
        if (!cache.has(key)) cache.set(key, JSON.stringify(await fn(...args)));
        return JSON.parse(cache.get(key)!) as unknown;
      },
    revalidateTag: vi.fn(),
    revalidatePath: vi.fn(),
  };
});

import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { sql } from "@/lib/db";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { AuthCtx } from "@/server/api-v1/auth";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { startDivision } from "@/server/usecases/schedule";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { scoreEvent } from "@/server/usecases/scoring";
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

interface Rig { auth: AuthCtx; fixtureId: string; home: string; away: string }

async function seed(sportKey: string): Promise<Rig> {
  const mod = builtinModules.find((m) => m.key === sportKey);
  if (!mod) throw new Error(`premise: no builtin module ${sportKey}`);
  const variantKey = Object.keys(mod.variants as object)[0]!;
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 6);
  const competition = await createCompetition(auth, { ends_on: "2030-12-31", name: `Toss Cup ${suffix}`, visibility: "public", branding: {} });
  const division = await createDivision(auth, competition.id, {
    name: "Open",
    sport_key: sportKey,
    variant_key: variantKey,
    config: (mod.variants as Record<string, unknown>)[variantKey] as Record<string, unknown>,
  } as never);
  // The module's own default entrant kind (a team for football, an individual for tennis).
  const kind = effectiveEntrantModel(mod.entrantModel).defaultKind;
  await createEntrants(auth, division.id, [
    { kind, display_name: "Harbour", seed: 1, members: [] },
    { kind, display_name: "Ridge", seed: 2, members: [] },
  ] as never);
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "League", config: {} } as never);
  const { fixtures } = await generateStageFixtures(auth, stage!.id);
  const fx = fixtures[0]! as { id: string; home_entrant_id: string; away_entrant_id: string };
  await startDivision(auth, division.id);
  return { auth, fixtureId: fx.id, home: fx.home_entrant_id, away: fx.away_entrant_id };
}

interface Written { seq: number; event_id: string }
const tipOf = async (r: Rig) =>
  (await sql<{ s: number }[]>`select coalesce(max(seq), 0)::int as s from score_events where fixture_id = ${r.fixtureId}`)[0]!.s;
const write = async (r: Rig, type: string, payload: unknown): Promise<Written> =>
  scoreEvent(r.auth, r.fixtureId, { expected_seq: await tipOf(r), type, payload } as never);

const DOORS = ["public", "relay"] as const;
const readAt = (r: Rig, door: (typeof DOORS)[number]): Promise<OverlayLiveData> =>
  door === "relay" ? loadOverlayLiveData(r.fixtureId, { relay: true }) : loadOverlayLiveData(r.fixtureId);

describe.skipIf(!HAS_DB)("`scoringStarted` for a non-cricket toss sport, through the real loader", () => {
  it("W1: a tennis fixture with a toss and no point reads false; after the first point true; the point voided, false again — both doors, each read twice", async () => {
    const r = await seed("tennis");
    let rows = 0;
    const expectStep = async (why: string, started: boolean) => {
      for (const door of DOORS) {
        const first = await readAt(r, door);
        const again = await readAt(r, door);
        expect(first.scoringStarted, `${why} (${door})`).toBe(started);
        expect(again.scoringStarted, `${why} (${door}): the second read, a cache hit`).toBe(started);
        rows++;
      }
    };

    // Empty case first: nothing recorded — not started (the pre-match page).
    await expectStep("no event yet", false);
    await write(r, "tennis.toss", { serving: r.away });
    for (const door of DOORS) {
      const d = await readAt(r, door);
      // The side the toss names is the DB's own away entrant: serves first = side 1.
      expect(d.tennisToss, `premise (${door}): the toss is on the wire, naming the away side`).toEqual({ servesFirstSide: 1 });
    }
    await expectStep("toss only", false);
    await write(r, "core.start", {});
    await expectStep("started, no point (core.start is not play)", false);
    const point = await write(r, "tennis.point", { by: r.home });
    await expectStep("the first point", true);
    await write(r, "core.void", { event_id: point.event_id });
    await expectStep("the point voided", false);
    await write(r, "tennis.point", { by: r.away });
    await expectStep("a point again", true);
    expect(rows, "steps × doors").toBe(6 * DOORS.length);
  }, 180_000);

  it("W2: another sport (football) reads started once a `football.*` event is on the ledger, never before — the rule is per sport, not tennis-only", async () => {
    const r = await seed("football");
    let rows = 0;
    for (const door of DOORS) {
      expect((await readAt(r, door)).scoringStarted, `no event (${door})`).toBe(false);
      rows++;
    }
    await write(r, "core.start", {});
    for (const door of DOORS) {
      expect((await readAt(r, door)).scoringStarted, `core.start only (${door})`).toBe(false);
      rows++;
    }
    await write(r, "football.goal", { by: r.home });
    for (const door of DOORS) {
      expect((await readAt(r, door)).scoringStarted, `after a goal (${door})`).toBe(true);
      rows++;
    }
    expect(rows).toBe(3 * DOORS.length);
  }, 180_000);
});
