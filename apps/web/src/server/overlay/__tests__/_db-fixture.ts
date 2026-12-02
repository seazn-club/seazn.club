// Per-sport overlay groups 1-2 G2 — the DB seeding the DB-gated overlay tests share (a non-test module, so importing it
// registers no suite). A PUBLIC competition on a pro org, one division, two entrants with NAMED people, a lineup for each,
// a started division, ONE fixture, and `write` — the console's own door (`scoreEvent`), so every ledger row is the one a
// scorer's tap would write, an atomic Correct included (R55: `replaces_event_id`).
//
// The division's naming policy (`youth`, `player_name_display`) is set by the same columns `maskPublicEntrantNames` and
// `readPublicLineups` read, so a test exercises the real masking decision, not a stub of it.
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { putLineup } from "@/server/usecases/fixtures";
import { startDivision } from "@/server/usecases/schedule";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { scoreEvent } from "@/server/usecases/scoring";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { loadOverlayLiveData } from "../load";

export interface Person {
  id: string;
  fullName: string;
}

export interface Rig {
  auth: AuthCtx;
  divisionId: string;
  fixtureId: string;
  home: string;
  away: string;
  homePeople: Person[];
  awayPeople: Person[];
  suffix: string;
}

export interface SeedOpts {
  variant?: string;
  /** Replaces the division's config (the variant's, by default). */
  config?: Record<string, unknown>;
  kind?: string;
  /** Full names, in roster order; each side's length is its member count. Default: three people a side. */
  homeNames?: string[];
  awayNames?: string[];
  /** The division's policy columns, as `maskPublicEntrantNames` / `readPublicLineups` read them. */
  youth?: boolean;
  playerNameDisplay?: string | null;
  /** Put every member in the starting lineup (default true). */
  lineup?: boolean;
  /** Display names of the two entrants (default Harbour / Ridge). */
  entrantNames?: [string, string];
}

/** A started, public, one-fixture division of `sportKey`, its people named and lined up. */
export async function seedFixture(sportKey: string, opts: SeedOpts = {}): Promise<Rig> {
  const mod = builtinModules.find((m) => m.key === sportKey);
  if (!mod) throw new Error(`premise: no builtin module ${sportKey}`);
  const variantKey = opts.variant ?? Object.keys(mod.variants as object)[0]!;
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 6);
  const competition = await createCompetition(auth, { ends_on: "2030-12-31", name: `G2 Cup ${suffix}`, visibility: "public", branding: {} });
  const division = await createDivision(auth, competition.id, {
    name: "Open",
    sport_key: sportKey,
    variant_key: variantKey,
    config: opts.config ?? ((mod.variants as Record<string, unknown>)[variantKey] as Record<string, unknown>),
  } as never);
  if (opts.youth !== undefined || opts.playerNameDisplay !== undefined) {
    await sql`update divisions set youth = ${opts.youth ?? false}, player_name_display = ${opts.playerNameDisplay ?? null} where id = ${division.id}`;
  }
  const members = (names: string[]) =>
    names.map((full_name) => ({
      new_person: { full_name, dob: null, gender: null },
      squad_number: null, default_position_key: null, is_captain: false, roles: [] as string[],
    }));
  // Persons are scoped to the org `seedOrg` just made, so the names need no suffix to stay apart — and a two-word name is
  // what the "first name + initial" mask form is declared over.
  const homeNames = opts.homeNames ?? ["Hana Okafor", "Ines Berg", "Mikko Lehto"];
  const awayNames = opts.awayNames ?? ["Abe Mensah", "Freya Lind", "Oskar Nowak"];
  const kind = opts.kind ?? effectiveEntrantModel(mod.entrantModel).defaultKind;
  const [homeName, awayName] = opts.entrantNames ?? ["Harbour", "Ridge"];
  await createEntrants(auth, division.id, [
    { kind, display_name: homeName, seed: 1, members: members(homeNames) },
    { kind, display_name: awayName, seed: 2, members: members(awayNames) },
  ] as never);
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "League", config: {} } as never);
  const { fixtures } = await generateStageFixtures(auth, stage!.id);
  const fx = fixtures[0]! as { id: string; home_entrant_id: string; away_entrant_id: string };
  const roster = await sql<{ entrant_id: string; person_id: string; full_name: string }[]>`
    select em.entrant_id, em.person_id, p.full_name from entrant_members em join persons p on p.id = em.person_id
     where em.entrant_id in ${sql([fx.home_entrant_id, fx.away_entrant_id])} order by p.full_name`;
  const side = (entrantId: string, names: string[]): Person[] =>
    names.map((n) => {
      const r = roster.find((x) => x.entrant_id === entrantId && x.full_name === n);
      if (!r) throw new Error(`premise: ${n} is on the roster`);
      return { id: r.person_id, fullName: n };
    });
  const homePeople = side(fx.home_entrant_id, homeNames);
  const awayPeople = side(fx.away_entrant_id, awayNames);
  if (opts.lineup !== false) {
    for (const [entrantId, people] of [[fx.home_entrant_id, homePeople], [fx.away_entrant_id, awayPeople]] as const) {
      await putLineup(auth, fx.id, entrantId, {
        slots: people.map((p, i) => ({ person_id: p.id, slot: "starting" as const, roles: [] as string[], order_no: i + 1 })),
      } as never);
    }
  }
  await startDivision(auth, division.id);
  return { auth, divisionId: division.id, fixtureId: fx.id, home: fx.home_entrant_id, away: fx.away_entrant_id, homePeople, awayPeople, suffix };
}

export interface Written {
  seq: number;
  event_id: string;
}

export const tipOf = async (r: Rig): Promise<number> =>
  (await sql<{ s: number }[]>`select coalesce(max(seq), 0)::int as s from score_events where fixture_id = ${r.fixtureId}`)[0]!.s;

/** One write through the console's door: the ledger's tip as `expected_seq`, an atomic Correct when `replaces` names the
 *  event it replaces (the void and the linked replacement, one transaction — `scoring.ts`, R55). */
export async function write(r: Rig, type: string, payload: unknown, replaces?: Written): Promise<Written> {
  return scoreEvent(r.auth, r.fixtureId, {
    expected_seq: await tipOf(r),
    type,
    payload,
    ...(replaces === undefined ? {} : { replaces_event_id: replaces.event_id }),
  } as never) as Promise<Written>;
}

export const DOORS = ["public", "relay"] as const;
export type Door = (typeof DOORS)[number];

export const readAt = (r: Rig, door: Door): Promise<OverlayLiveData> =>
  door === "relay" ? loadOverlayLiveData(r.fixtureId, { relay: true }) : loadOverlayLiveData(r.fixtureId);

/** The serialising `unstable_cache` stand-in every DB-gated overlay test installs with `vi.mock("next/cache", ...)`: a map
 *  memoised on its key array that round-trips its value through JSON, so a field crosses the cache as the real one does. */
export const cacheFolds = (cache: Map<string, unknown>, r: Rig): number =>
  [...cache.keys()].filter((k) => k.includes("overlay-fold") && k.includes(r.fixtureId)).length;
