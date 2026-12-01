// Per-sport overlay T5b (R18, group 2 data, wire only): `serve` through the REAL loader (`loadOverlayLiveData`), DB-gated.
//
//   S1  a seeded badminton fixture carries `serve` equal to the engine's reader on the DB ledger, on BOTH doors (public and
//       relay), at every step of a sequence: nothing declared, the declared server, the receiver's rally (the flip), its
//       undo, the redo, an atomic Correct of the redo to the other winner, and a second read at each step (a cache hit);
//   S2  another sport (football) carries no `serve` on either door;
//   S3  table tennis doubles with a declared pair order: `serve.name` is the consent-resolved name of the person the
//       engine names, through the loader's ONE name read; the person opting out masks it on the next read with no ledger
//       write (names are resolved outside the fold cache).
//
// THE CACHE IS EXERCISED, not bypassed: `unstable_cache` is a map memoised on its key array that serialises its value like
// the real one, so the serve crosses the cache as the real one does. Every write goes through `scoreEvent`, the console's
// own door. Every expected value is the ENGINE's reader (`setBasedServeContext`) on its fold of the ledger the DB holds,
// plus the side the module's own declaration predicts (badminton: `rally-winner`, the last rally's winner serves).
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

import { foldMatch } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { setBasedServeContext, type SetBasedServeContext, type SetBasedServeSource, type SetBasedState } from "@seazn/engine/sports/setbased";
import { sql } from "@/lib/db";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { AuthCtx } from "@/server/api-v1/auth";
import { loadFoldInputs } from "@/server/engine-db/fold";
import { resolvePersonDisplayName } from "@/lib/name-display";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { putLineup } from "@/server/usecases/fixtures";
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

interface Rig {
  auth: AuthCtx;
  fixtureId: string;
  home: string;
  away: string;
}

/** A public competition on a pro org, one fixture, started. `members` people per entrant (a pair: 2), named `<label><n>`. */
async function seed(sportKey: string, opts: { kind?: string; members?: number } = {}): Promise<Rig> {
  const mod = builtinModules.find((m) => m.key === sportKey);
  if (!mod) throw new Error(`premise: no builtin module ${sportKey}`);
  const variantKey = Object.keys(mod.variants as object)[0]!;
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 6);
  const competition = await createCompetition(auth, { ends_on: "2030-12-31", name: `Serve Cup ${suffix}`, visibility: "public", branding: {} });
  const division = await createDivision(auth, competition.id, {
    name: "Open",
    sport_key: sportKey,
    variant_key: variantKey,
    config: (mod.variants as Record<string, unknown>)[variantKey] as Record<string, unknown>,
  } as never);
  const count = opts.members ?? 0;
  const members = (label: string) =>
    Array.from({ length: count }, (_, i) => ({
      new_person: { full_name: `${label}${i + 1} Serve${suffix}`, dob: null, gender: null },
      squad_number: null, default_position_key: null, is_captain: false, roles: [] as string[],
    }));
  const kind = opts.kind ?? effectiveEntrantModel(mod.entrantModel).defaultKind;
  await createEntrants(auth, division.id, [
    { kind, display_name: "Harbour", seed: 1, members: members("Hana") },
    { kind, display_name: "Ridge", seed: 2, members: members("Abe") },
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
const write = async (r: Rig, type: string, payload: unknown, replaces?: Written): Promise<Written> =>
  scoreEvent(r.auth, r.fixtureId, {
    expected_seq: await tipOf(r),
    type,
    payload,
    ...(replaces === undefined ? {} : { replaces_event_id: replaces.event_id }),
  } as never);

/** The ENGINE's reader on its fold of the ledger the DB holds (voids included; the reader resolves them itself). */
async function engineServe(r: Rig): Promise<SetBasedServeContext> {
  const inputs = await sql.begin((tx) => loadFoldInputs(tx, r.fixtureId));
  if (inputs === null) throw new Error("premise: the fixture folds");
  const state = foldMatch(inputs.module, inputs.cfg, inputs.lineups, inputs.envelopes) as SetBasedState;
  return setBasedServeContext(inputs.module as typeof inputs.module & SetBasedServeSource, state, inputs.envelopes);
}

const DOORS = ["public", "relay"] as const;
const readAt = (r: Rig, door: (typeof DOORS)[number]): Promise<OverlayLiveData> =>
  door === "relay" ? loadOverlayLiveData(r.fixtureId, { relay: true }) : loadOverlayLiveData(r.fixtureId);
const sideOf = (r: Rig, entrantId: string): "home" | "away" => (entrantId === r.home ? "home" : "away");

describe.skipIf(!HAS_DB)("`serve` through the real loader", () => {
  it("S1: a seeded badminton fixture carries `serve` equal to the reader on both doors — declared, flipped, undone, redone, corrected, read twice", async () => {
    const r = await seed("badminton", { members: 1 });
    const badminton = builtinModules.find((m) => m.key === "badminton") as unknown as SetBasedServeSource;
    expect(badminton.serveRotation.within, "premise: badminton plays side-out (BWF Law 10.3)").toBe("rally-winner");
    let rows = 0;
    /** Both doors, each read TWICE at this ledger position (the second a cache hit): `serve` equals the engine's reader,
     *  and, where `predicted` names a side, the declaration's side. */
    const expectStep = async (why: string, predicted: "home" | "away" | null) => {
      const ctx = await engineServe(r);
      expect(ctx.side, `${why}: premise, the declaration's side`).toBe(predicted);
      for (const door of DOORS) {
        const folds = () => [...CACHE.keys()].filter((k) => k.includes("overlay-fold") && k.includes(r.fixtureId)).length;
        const before = folds();
        const first = await readAt(r, door);
        const again = await readAt(r, door);
        expect(folds(), `${why} (${door}): one fold per door and ledger position, the second read a hit`).toBe(before + 1);
        expect(again.serve, `${why} (${door}): the second read`).toEqual(first.serve);
        if (ctx.side === null) expect("serve" in first, `${why} (${door}): no serve key`).toBe(false);
        else expect(first.serve, `${why} (${door})`).toEqual({ side: ctx.side });
        rows++;
      }
    };

    await write(r, "core.start", {});
    expect((await engineServe(r)).unknownBecause, "premise: nothing declared").toBe("undeclared");
    await expectStep("started, nothing declared", null);
    await write(r, "badminton.rally", { wonBy: r.home, serving: r.home });
    await expectStep("the declared server wins", "home");
    const flip = await write(r, "badminton.rally", { wonBy: r.away });
    await expectStep("the receiver wins: side-out", "away");
    await write(r, "core.void", { event_id: flip.event_id });
    await expectStep("the flip undone", "home");
    const redo = await write(r, "badminton.rally", { wonBy: r.away });
    await expectStep("redone", "away");
    await write(r, "badminton.rally", { wonBy: r.home }, redo);
    await expectStep("the redo corrected to the server", "home");
    expect(rows, "steps × doors").toBe(6 * DOORS.length);
  }, 180_000);

  it("S2: another sport (football) carries no `serve` on either door", async () => {
    const r = await seed("football");
    await write(r, "core.start", {});
    await write(r, "football.goal", { by: r.home });
    let checked = 0;
    for (const door of DOORS) {
      const d = await readAt(r, door);
      expect(d.status, `premise (${door}): the read answered`).toEqual(expect.any(String));
      expect("serve" in d, `${door}: no serve key`).toBe(false);
      checked++;
    }
    expect(checked).toBe(DOORS.length);
  }, 120_000);

  it("S3: table tennis doubles — `serve.name` is the consent-resolved name of the person the engine names; an opt-out masks it on the next read", async () => {
    const r = await seed("tabletennis", { kind: "pair", members: 2 });
    const roster = await sql<{ entrant_id: string; person_id: string; full_name: string }[]>`
      select em.entrant_id, em.person_id, p.full_name from entrant_members em join persons p on p.id = em.person_id
       where em.entrant_id in ${sql([r.home, r.away])} order by p.full_name`;
    for (const entrantId of [r.home, r.away]) {
      const pair = roster.filter((m) => m.entrant_id === entrantId);
      expect(pair.length, "premise: a pair").toBe(2);
      // `order_no` runs the OTHER way from `pair_order`, so a reader sorting by `order_no` would name the wrong partner.
      await putLineup(r.auth, r.fixtureId, entrantId, {
        slots: pair.map((m, i) => ({ person_id: m.person_id, slot: "starting" as const, roles: [] as string[], order_no: 2 - i, pair_order: i + 1 })),
      } as never);
    }
    await write(r, "core.start", {});
    await write(r, "tabletennis.rally", { wonBy: r.home, serving: r.home });
    const ctx = await engineServe(r);
    expect(ctx.serverPersonId, "premise: the engine names the server").toEqual(expect.any(String));
    const person = roster.find((m) => m.person_id === ctx.serverPersonId)!;
    const [division] = await sql<{ youth: boolean | null; player_name_display: string | null }[]>`
      select d.youth, d.player_name_display from divisions d join fixtures f on f.division_id = d.id where f.id = ${r.fixtureId}`;
    const nameWith = (consent: { public_name?: boolean } | null) =>
      resolvePersonDisplayName(person.full_name, consent, division!.player_name_display, division!.youth ?? false);
    let checked = 0;
    for (const door of DOORS) {
      expect((await readAt(r, door)).serve, `${door}: named`).toEqual({ side: sideOf(r, ctx.servingSide!), name: nameWith(null) });
      checked++;
    }
    // Consent changes with no event to invalidate on: the next read names the person masked (or not at all).
    await sql`update persons set consent = ${sql.json({ public_name: false })} where id = ${person.person_id}`;
    expect(nameWith({ public_name: false }), "premise: opting out changes the name").not.toBe(nameWith(null));
    for (const door of DOORS) {
      expect((await readAt(r, door)).serve, `${door}: masked`).toEqual({ side: sideOf(r, ctx.servingSide!), name: nameWith({ public_name: false }) });
      checked++;
    }
    expect(checked).toBe(2 * DOORS.length);
  }, 180_000);
});
