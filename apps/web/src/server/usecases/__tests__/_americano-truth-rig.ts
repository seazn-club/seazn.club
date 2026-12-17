// The rig the W7a truth run and its two kept pins share (modelled on withdrawal-americano.test.ts's own rig). It drives the
// real usecases only: createCompetition -> createDivision -> createEntrants -> createStages -> generateStageFixtures ->
// startDivision -> scoreEvent. Nothing here reads a gap's expected value; it only builds the states a test then asks about.
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { createStages, generateStageFixtures } from "../stages";
import { GENERIC_CONFIG, seedOrg } from "./_seed";

export interface TruthRig {
  auth: AuthCtx;
  competitionId: string;
  divisionId: string;
  stageId: string;
  /** The individual entrants, seed order. */
  ids: string[];
  /** Their persons, same order. */
  persons: string[];
}

export interface TruthRigOpts {
  mode?: "americano" | "mexicano";
  players?: number;
  rounds?: number;
  start?: boolean;
  sport?: string;
  variant?: string;
  /** The division's config; generic defaults to `GENERIC_CONFIG`, every other sport to `{}` (the variant's own). */
  config?: Record<string, unknown>;
  /** Entrant kind (default `individual`). */
  kind?: "individual" | "team";
  stageConfig?: Record<string, unknown>;
  /** Skip Generate (the stage is created and nothing more). */
  generate?: boolean;
}

export async function truthRig(opts: TruthRigOpts = {}): Promise<TruthRig> {
  const players = opts.players ?? 8;
  const sport = opts.sport ?? "generic";
  const { auth } = await seedOrg("pro");
  await setOrgPlan(auth.orgId, "pro");
  await invalidateOrgEntitlements(auth.orgId);
  return truthRigIn(auth, { ...opts, players, sport });
}

/** The same build inside an org the caller already holds (a denied-feature org, a community one). */
export async function truthRigIn(auth: AuthCtx, opts: TruthRigOpts & { players: number; sport: string }): Promise<TruthRig> {
  const comp = await createCompetition(auth, {
    ends_on: "2030-12-31",
    name: "Truth " + randomUUID().slice(0, 6),
    visibility: "private",
    branding: {},
  });
  const division = await createDivision(auth, comp.id, {
    name: "Padel",
    slug: "padel-" + randomUUID().slice(0, 6),
    sport_key: opts.sport,
    variant_key: opts.variant ?? (opts.sport === "generic" ? "score" : undefined),
    config: opts.config ?? (opts.sport === "generic" ? GENERIC_CONFIG : {}),
  } as never);
  const persons: string[] = [];
  for (let i = 0; i < opts.players; i++) {
    const [p] = await sql<{ id: string }[]>`
      insert into persons (org_id, full_name, consent) values (${auth.orgId}, ${"Pad " + (i + 1)}, ${sql.json({})}) returning id`;
    persons.push(p!.id);
  }
  const rows = opts.players === 0 ? [] : await createEntrants(
    auth,
    division.id,
    persons.map((person_id, i) => ({
      kind: (opts.kind ?? "individual") as "individual",
      display_name: `Player ${i + 1}`,
      seed: i + 1,
      members: [{ person_id, is_captain: false, roles: [] }],
    })),
  );
  const [stage] = await createStages(auth, division.id, {
    seq: 1,
    kind: "americano" as never,
    name: "Americano",
    config: { mode: opts.mode ?? "americano", courtCount: 2, rounds: opts.rounds ?? 5, ...(opts.stageConfig ?? {}) },
  });
  if (opts.generate ?? true) await generateStageFixtures(auth, stage!.id);
  if (opts.start ?? true) await startDivision(auth, division.id);
  return { auth, competitionId: comp.id, divisionId: division.id, stageId: stage!.id, ids: rows.map((r) => r.id), persons };
}

export interface TruthFx {
  id: string;
  round_no: number;
  seq_in_round: number;
  status: string;
  home: string;
  away: string;
  /** The persons on both pairs of this match. */
  people: string[];
}

export async function fixturesOf(stageId: string): Promise<TruthFx[]> {
  return sql<TruthFx[]>`
    select f.id, f.round_no, f.seq_in_round, f.status, f.home_entrant_id as home, f.away_entrant_id as away,
           array(select em.person_id from entrant_members em
                 where em.entrant_id in (f.home_entrant_id, f.away_entrant_id) order by em.person_id) as people
    from fixtures f where f.stage_id = ${stageId} order by f.round_no, f.seq_in_round`;
}

/** Start and decide one generic fixture `home`-`away` (`generic.result`, the score mode). */
export async function playGeneric(auth: AuthCtx, fixtureId: string, home: number, away: number): Promise<void> {
  await scoreEvent(auth, fixtureId, { expected_seq: 0, type: "core.start", payload: {} });
  await scoreEvent(auth, fixtureId, { expected_seq: 1, type: "generic.result", payload: { p1Score: home, p2Score: away } });
}

/** Every fixture of round `n` played 24-18 (the home pair wins). Returns how many were played. */
export async function playRoundGeneric(r: TruthRig, n: number): Promise<number> {
  const round = (await fixturesOf(r.stageId)).filter((f) => f.round_no === n);
  for (const f of round) await playGeneric(r.auth, f.id, 24, 18);
  return round.length;
}
