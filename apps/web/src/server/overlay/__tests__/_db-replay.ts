// Per-sport overlay groups 1-2 G3u (DB half) — a LedgerRig's ledger replayed onto a seeded DB fixture through the console's own
// door (`scoreEvent`, `_db-fixture.ts`'s `write`), a non-test module (the `_ledgers.ts` convention).
//
// WHY A MIRROR. The R40 rows (`components/overlay/__tests__/undo-rows.ts`) build every payload through the engine's own schemas
// and the write path's strict gate, on an in-memory `LedgerRig` whose entrants are `H` / `A` and whose people are `H-p1..`.
// The DB-gated suites must write the SAME rows (one registry, never a second table of payloads, AGENTS.md class 1) onto a
// fixture whose ids are real uuids. `replay` writes the rig's new envelopes in order and maps every rig id (an entrant, a
// person, an earlier event's id in a `core.void`) to its database twin, so a row's payload is the one the rig's gate admitted.
import { randomUUID } from "node:crypto";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import type { FoldEnvelope } from "@/server/engine-db/fold";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { putLineup } from "@/server/usecases/fixtures";
import { startDivision } from "@/server/usecases/schedule";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import type { LedgerRig } from "./_ledgers";
import { readAt, seedFixture, write, type Door, type Rig, type Written } from "./_db-fixture";

/** Both page paths, `host=phone` FIRST (R53, the primary host): the phone reads the base tables through the relay door, the
 *  browser source reads the public view. */
export const HOST_DOORS = [
  { host: "phone", door: "relay" },
  { host: "browser", door: "public" },
] as const satisfies readonly { host: string; door: Door }[];
export type HostName = (typeof HOST_DOORS)[number]["host"];

/** People seeded on each side: the registry rows name up to `H-p14` / `A-p12` (a card per call, a shoot-out per attempt). */
const PEOPLE_PER_SIDE = 16;
const nameOf = (tag: string, i: number) => `${tag}${i + 1} Okafor`;

/** The variant a rig was built from, read off its module: the division needs a real `variant_key`, its config the rig's own. */
function variantOf(rig: LedgerRig): string {
  const m = builtinModules.find((x) => x.key === rig.key);
  if (!m) throw new Error(`premise: no builtin module ${rig.key}`);
  const raw = Object.entries(m.variants as Record<string, unknown>);
  // The variant whose parsed config equals the rig's (a row builds `newLedger(key, { variant })` or the module's default); a rig
  // built with a custom cfg (football's shoot-out) matches none and takes the first variant, the config being replaced below.
  const parsedCfg = JSON.stringify(rig.cfg);
  const hit = raw.find(([, v]) => JSON.stringify(m.configSchema.parse(v)) === parsedCfg);
  return (hit ?? raw[0]!)[0];
}

export interface Mirror {
  rig: LedgerRig;
  db: Rig;
  /** rig event id -> the database event id of its twin. */
  ids: Map<string, string>;
  /** rig seq (1-based) -> what the write returned. */
  written: Written[];
}

/** An empty DB fixture for `rig`'s sport, its division's config the rig's own, `PEOPLE_PER_SIDE` people a side. */
export async function seedMirror(rig: LedgerRig): Promise<Mirror> {
  const mod = builtinModules.find((x) => x.key === rig.key)!;
  // An individual-entrant sport (tennis, badminton, table tennis) holds one person an entrant (`assertRosterFits`).
  const perSide = effectiveEntrantModel(mod.entrantModel).defaultKind === "individual" ? 1 : PEOPLE_PER_SIDE;
  const db = await seedFixture(rig.key, {
    variant: variantOf(rig),
    config: rig.cfg as Record<string, unknown>,
    homeNames: Array.from({ length: perSide }, (_, i) => nameOf("Hana", i)),
    awayNames: Array.from({ length: perSide }, (_, i) => nameOf("Abe", i)),
  });
  return { rig, db, ids: new Map(), written: [] };
}

/** A rig id mapped to its database id: entrants, people (`H-p3` is the third home person) and earlier events. */
export function mapId(m: Mirror, v: string): string {
  if (v === m.rig.home) return m.db.home;
  if (v === m.rig.away) return m.db.away;
  const p = /^([HA])-p(\d+)$/.exec(v);
  if (p !== null) {
    const people = p[1] === "H" ? m.db.homePeople : m.db.awayPeople;
    const person = people[Number(p[2]) - 1];
    if (person === undefined) throw new Error(`premise: the fixture seats no ${v} (${PEOPLE_PER_SIDE} a side)`);
    return person.id;
  }
  return m.ids.get(v) ?? v;
}
export function mapPayload(m: Mirror, v: unknown): unknown {
  if (typeof v === "string") return mapId(m, v);
  if (Array.isArray(v)) return v.map((x) => mapPayload(m, x));
  if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, mapPayload(m, x)]));
  return v;
}

/** Writes every envelope the rig holds past what was already written, in order, through `scoreEvent`. Returns the new writes. */
export async function replay(m: Mirror): Promise<Written[]> {
  const fresh: Written[] = [];
  for (const env of m.rig.events.slice(m.written.length) as readonly FoldEnvelope[]) {
    const w = await write(m.db, env.type, mapPayload(m, env.payload));
    m.ids.set(env.id, w.event_id);
    m.written.push(w);
    fresh.push(w);
  }
  return fresh;
}

/** A started fixture of ANOTHER division in the SAME org (a wrong-fixture target must be refused for the fixture clause, never
 *  just because RLS hides another org's rows): a one-fixture generic... football league, `core.start` written. */
export async function sameOrgOtherFixture(r: Rig): Promise<Rig> {
  const sportKey = "football";
  const mod = builtinModules.find((x) => x.key === sportKey)!;
  const [div] = await sql<{ competition_id: string }[]>`select competition_id from divisions where id = ${r.divisionId}`;
  const competitionId = div!.competition_id;
  const division = await createDivision(r.auth, competitionId, {
    name: "Other",
    sport_key: sportKey,
    variant_key: Object.keys(mod.variants as object)[0]!,
    config: Object.values(mod.variants as Record<string, unknown>)[0] as Record<string, unknown>,
  } as never);
  const kind = effectiveEntrantModel(mod.entrantModel).defaultKind;
  const suffix = randomUUID().slice(0, 6);
  const members = (tag: string) => [0, 1, 2].map((i) => ({ new_person: { full_name: `${tag}${i + 1} Other ${suffix}`, dob: null, gender: null }, squad_number: null, default_position_key: null, is_captain: false, roles: [] as string[] }));
  await createEntrants(r.auth, division.id, [
    { kind, display_name: "Other Harbour", seed: 1, members: members("O") },
    { kind, display_name: "Other Ridge", seed: 2, members: members("P") },
  ] as never);
  const [stage] = await createStages(r.auth, division.id, { seq: 1, kind: "league", name: "League", config: {} } as never);
  const { fixtures } = await generateStageFixtures(r.auth, stage!.id);
  const fx = fixtures[0]! as { id: string; home_entrant_id: string; away_entrant_id: string };
  const roster = await sql<{ entrant_id: string; person_id: string }[]>`select entrant_id, person_id from entrant_members where entrant_id in ${sql([fx.home_entrant_id, fx.away_entrant_id])}`;
  for (const entrantId of [fx.home_entrant_id, fx.away_entrant_id]) {
    await putLineup(r.auth, fx.id, entrantId, {
      slots: roster.filter((x) => x.entrant_id === entrantId).map((x, i) => ({ person_id: x.person_id, slot: "starting" as const, roles: [] as string[], order_no: i + 1 })),
    } as never);
  }
  await startDivision(r.auth, division.id);
  const other: Rig = { ...r, divisionId: division.id, fixtureId: fx.id, home: fx.home_entrant_id, away: fx.away_entrant_id, homePeople: [], awayPeople: [] };
  await write(other, "core.start", {});
  return other;
}

/** The overlay answer's state, both doors, for one fixture: phone first. */
export async function readBothHosts(r: Rig): Promise<Record<HostName, Awaited<ReturnType<typeof readAt>>>> {
  const out = {} as Record<HostName, Awaited<ReturnType<typeof readAt>>>;
  for (const { host, door } of HOST_DOORS) out[host] = await readAt(r, door);
  return out;
}
