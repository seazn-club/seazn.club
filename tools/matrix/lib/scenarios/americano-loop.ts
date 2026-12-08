// W1-driving Task 8 (D9, owner ruling 52). Americano plans every round at
// Start's generate; a re-generate can plan again (false premise 3), so the
// loop never generates. Mexicano is open-ended (RB7-M5): Start or Generate
// draws round 1 and each later round is the door's (`nextRound`, Draw next
// round) once the highest round is terminal. The loop is bounded by the
// stage's own config.rounds; a mexicano whose door stays shut is a named
// stall, never ✅.
// Suspected product reds are RECORDED (→ W7), never fixed.
//
// Mexicano is `{ kind: "americano", config.mode: "mexicano" }`
// (format-templates.ts:261, usecases/stages/), never a kind of its own: every
// mexicano branch here keys on BOTH (review 3 I-1).
import { drawMexicanoRound, generateAmericano } from "@seazn/engine/scheduling";
import { DriverMisuse, RefusedCall, type FixtureRow, type StageRef } from "../driver/types.ts";
import { isTerminal, type GenerateObs } from "../observed.ts";
import { routeTo } from "../routing.ts";
import { decideRound, recordGenerate, seatedOpen, type DivisionSetup, type Recorder, type RoundHook } from "./common.ts";
import type { ScenarioContext } from "./types.ts";

type Hooks = { beforeRound?: RoundHook; afterRound?: RoundHook };
type Mode = "americano" | "mexicano";

/** The predicted product reds the loop names, each with the wave it routes
 *  to. The signature words are written verbatim: Task 15 Step 3's triage rule
 *  matches on them. */
export const STALL_ROUTE = routeTo("W7", "mexicano-stalled-on-non-decided: the mexicano door waits on a court that is not terminal (generate.ts drawNextMexicanoRound, RB7-M6), so a court the loop cannot settle stops every later round (D9)");
export const PAIR_PLAYERS_ROUTE = routeTo("W7", "mexicano-pair-entrants-counted-as-players: the active read has no kind filter (stages.ts:2290-2293), so round 1's pair entrants are players from round 2 (false premise 17)");
export const TEAM_MEMBER_ROUTE = routeTo("W7", "americano on team entrants plays one arbitrary roster member per team (stages.ts:744-747, false premise 10)");

/** n placeholder players — the engine's planners read only their count (engine 12.0.0 relabels by a seeded shuffle, so their order
 *  and the seed move WHO sits where, never how many matches a round seats). */
const placeholders = (n: number): string[] => Array.from({ length: n }, (_, i) => `player-${i + 1}`);
/** Engine 12.0.0 refuses a field under 4 (`americano_needs_four`, `mexicano_needs_four`; before, it returned rounds with no match), so
 *  a sizing caller answers 0 for it BEFORE asking the planner: the product refuses that Generate by name (STAGE_NOT_READY). */
const ENGINE_MIN_PLAYERS = 4;
/** Any integer: a seed moves who sits where, never a round's size. */
const SIZING_SEED = 0;

/** T7-R1 carry: the fixtures one americano/mexicano round seats over a field
 *  of n, as the ENGINE declares it — its own planner run over n placeholder
 *  players on the stage's courtCount (generateAmericano; mexicano's round
 *  planner, drawMexicanoRound, quartets the same way). null when the stage
 *  declares no courtCount: the product's default then hangs on the live
 *  player count (usecases/stages/), and F1 abstains by name. */
export function americanoRoundSize(config: Readonly<Record<string, unknown>>, n: number): number | null {
  const courtCount = config.courtCount;
  if (typeof courtCount !== "number") return null;
  if (n < ENGINE_MIN_PLAYERS) return 0;
  const players = placeholders(n);
  const zero = (playerId: string) => ({ playerId, pointsWon: 0, pointsConceded: 0, matchesWon: 0, gamesPlayed: 0, byes: 0, rotation: 0 });
  return config.mode === "mexicano"
    ? drawMexicanoRound({ roundNo: 1, courtCount, rows: players.map(zero), credit: "average", partnerHistory: [], drawSeed: SIZING_SEED }).matches.length
    : generateAmericano(players, { courtCount, rounds: 1, drawSeed: SIZING_SEED })[0].matches.length;
}

/** T8-R2: the rounds Start must plan for an americano over a field of n — the
 *  ENGINE's planner (generateAmericano, the source F1's round size reads) run
 *  over n placeholders on the stage's courts (declared, else the product's own
 *  default, usecases/stages/) for config.rounds, counting only the rounds that
 *  seat a match (the product writes nothing for an empty one). A field under
 *  4 never reaches the planner — Start refuses it STAGE_NOT_READY
 *  (usecases/stages/) — so under 4 this answers 0 for a Start the product
 *  would not accept. Never config.rounds alone. */
export function americanoPlannedRounds(config: Readonly<Record<string, unknown>>, rounds: number, n: number): number {
  if (n < ENGINE_MIN_PLAYERS) return 0;
  const courtCount = typeof config.courtCount === "number" ? config.courtCount : Math.max(1, Math.floor(n / 4));
  return generateAmericano(placeholders(n), { courtCount, rounds, drawSeed: SIZING_SEED }).filter((r) => r.matches.length > 0).length;
}

/** The mode the stage is played in, read as the product reads it (usecases/stages/). */
export const modeOf = (stage: Pick<StageRef, "kind" | "config">): Mode | null =>
  (stage.kind !== "americano" ? null : stage.config.mode === "mexicano" ? "mexicano" : "americano");

/** The product's own read model disagrees with the loop the harness chose
 *  for a stage: the case would be driven as the wrong format. */
export class AmericanoModeMismatch extends Error {
  constructor(stageId: string, played: Mode, viewed: string) {
    super(`americano: stage ${stageId} is played as ${played} (its config.mode), but the product's americano view reads it as ${viewed} — the loop would drive the wrong format`);
    this.name = "AmericanoModeMismatch";
  }
}

/** config.rounds is the loop's bound; one the stage does not declare is
 *  refused by name, never guessed (the product's own default depends on the
 *  player count, usecases/stages/). */
function roundsOf(stage: StageRef): number {
  const rounds = stage.config.rounds;
  if (typeof rounds !== "number" || !Number.isInteger(rounds) || rounds < 1) {
    throw new Error(`americano: stage ${stage.id} declares no config.rounds (${JSON.stringify(rounds ?? null)}) — the loop has no bound`);
  }
  return rounds;
}

/** Before the loop: the product's americano view must read the stage in the
 *  mode the harness dispatched on (the seam is proven live, never inert). */
async function viewAgrees(ctx: ScenarioContext, stage: StageRef, mode: Mode): Promise<void> {
  const view = await ctx.driver.americanoView(stage.id);
  if (view.mode !== mode) throw new AmericanoModeMismatch(stage.id, mode, view.mode);
}

const openOf = async (ctx: ScenarioContext, setup: DivisionSetup, stage: StageRef): Promise<FixtureRow[]> =>
  (await ctx.driver.listFixtures(setup.division.id)).filter((f) => f.stage_id === stage.id && seatedOpen(f));

/** The lowest open round, decided whole. */
async function playLowest(ctx: ScenarioContext, rec: Recorder, setup: DivisionSetup, stage: StageRef, open: FixtureRow[], hooks: Hooks): Promise<void> {
  const round = Math.min(...open.map((f) => f.round_no ?? 0));
  await decideRound(ctx, rec, setup, stage, round, open.filter((f) => (f.round_no ?? 0) === round), hooks);
}

export async function playAmericano(ctx: ScenarioContext, rec: Recorder, setup: DivisionSetup, stage: StageRef, hooks: Hooks): Promise<void> {
  const track = rec.track(stage.id);
  const rounds = roundsOf(stage);
  await viewAgrees(ctx, stage, "americano");
  for (let r = 1; r <= rounds; r++) {
    const open = await openOf(ctx, setup, stage);
    if (open.length === 0) break;
    await playLowest(ctx, rec, setup, stage, open, hooks);
  }
  const rows = (await ctx.driver.listFixtures(setup.division.id)).filter((f) => f.stage_id === stage.id);
  const left = rows.filter(seatedOpen);
  // T8-R2: "nothing open" is drained only when Start planned every round the
  // engine lays out for the field Start saw (every division entrant).
  const planned = new Set(rows.map((f) => f.round_no ?? 0)).size;
  const expected = americanoPlannedRounds(stage.config, rounds, setup.entrants.length);
  if (left.length > 0) {
    track.exit = rec.exit = "cap";
    rec.facts.add("cut_short");
    rec.notes.push(`americano: ${left.length} fixture(s) open after config.rounds=${rounds}`);
  } else if (planned < expected) {
    track.exit = rec.exit = "short_plan";
    rec.notes.push(`americano: the product planned ${planned} of the ${expected} round(s) the engine lays out for ${setup.entrants.length} player(s) over config.rounds=${rounds} — played short, never drained`);
  } else {
    track.exit = rec.exit = "drained";
  }
  await recordPersons(ctx, rec, setup, stage);
}

/** The mexicano door as an observation (the same record `recordGenerate` keeps, so every invariant that reads the run's draws reads these):
 *  `POST /stages/{id}/next-round` - Generate with one refusal, MEXICANO_ROUND_OPEN while a court of the highest round is not terminal. */
async function recordNextRound(ctx: ScenarioContext, rec: Recorder, stageId: string): Promise<{ fixtures: FixtureRow[] | null; refusal: RefusedCall | null }> {
  const push = (g: GenerateObs) => { rec.generates.push(g); rec.track(stageId).generates.push(g); };
  if (ctx.driver.nextRound === undefined) throw new DriverMisuse("playMexicano: this driver has no nextRound, so a mexicano's later rounds cannot be drawn (Draw next round is the only way)");
  try {
    const g = await ctx.driver.nextRound(stageId);
    push({ status: 200, code: null, total: g.fixtures.length, created: g.created });
    return { fixtures: g.fixtures, refusal: null };
  } catch (e) {
    if (!(e instanceof RefusedCall)) throw e;
    push({ status: e.status, code: e.code, total: 0, created: 0, message: e.message });
    return { fixtures: null, refusal: e };
  }
}

/** Mexicano (RB7-M5, M6): open-ended. Generate (or Start) draws round 1; every later round is the door's - Draw next round - once the
 *  highest round is terminal, never Generate's `created: 0` and never a round cap. The loop plays `config.rounds` rounds (its own bound),
 *  then stops; the lifecycle's completion is the organiser's Finish (the stage's `/complete`). */
export async function playMexicano(ctx: ScenarioContext, rec: Recorder, setup: DivisionSetup, stage: StageRef, hooks: Hooks): Promise<void> {
  const track = rec.track(stage.id);
  const rounds = roundsOf(stage);
  await viewAgrees(ctx, stage, "mexicano");
  const refused = async (): Promise<void> => {
    // A refused draw is NEVER signed from its body (controller ruling 2026-11-22). A pair entrant's person paired with their own entry raises
    // the entrant_members key (V213:9), a database error, and the v1 catch-all answers a database error with a scrub that carries none of its
    // text (W5 F1, b94e171a1a), so no live 5xx body can name the self-pair. The refusal is still recorded (status, code, message): I4 and I8
    // red an unnamed 500.
    track.exit = rec.exit = "refused_generate";
    await recordPersons(ctx, rec, setup, stage);
  };
  // Round 1: Start drew it (a repeat Generate answers nothing created); a session Start left undrawn is Generate's.
  if ((await ctx.driver.listFixtures(setup.division.id)).every((f) => f.stage_id !== stage.id)) {
    if ((await recordGenerate(ctx, rec, stage.id)) === null) return refused();
  }
  let played = 0;
  for (let r = 1; r <= rounds; r++) {
    const open = await openOf(ctx, setup, stage);
    if (open.length > 0) {
      await playLowest(ctx, rec, setup, stage, open, hooks);
      played++;
    }
    if (r === rounds) break;
    const { fixtures, refusal } = await recordNextRound(ctx, rec, stage.id);
    if (fixtures === null) {
      // The product kept the door shut though the loop settled every court it can: a court the loop could not settle (a withdrawal's, a
      // dispute) holds the round. A named stall, never a cap.
      if (refusal?.code === "MEXICANO_ROUND_OPEN") {
        track.exit = rec.exit = "stalled_rounds";
        const blocking = (await ctx.driver.listFixtures(setup.division.id)).filter((f) => f.stage_id === stage.id && !isTerminal(f.status));
        rec.notes.push(blocking.length > 0
          ? `mexicano-stalled-on-non-decided: stalled after round ${played} of ${rounds}; ${blocking.length} fixture(s) not terminal (${[...new Set(blocking.map((f) => f.status))].join(", ")}) — predicted product red → ${STALL_ROUTE.wave}`
          : `mexicano: stalled after round ${played} of ${rounds} (the door answered MEXICANO_ROUND_OPEN, every fixture terminal) — suspected product red → ${STALL_ROUTE.wave}`);
        await recordPersons(ctx, rec, setup, stage);
        return;
      }
      return refused();
    }
  }
  track.exit = rec.exit = "drained";
  await recordPersons(ctx, rec, setup, stage);
}

/** Every entrant seated in this stage → its persons (GET /entrants/{id}), so
 *  I10 (Task 9) and the R4 signature read the product's own members. */
async function recordPersons(ctx: ScenarioContext, rec: Recorder, setup: DivisionSetup, stage: StageRef): Promise<void> {
  const rows = (await ctx.driver.listFixtures(setup.division.id)).filter((f) => f.stage_id === stage.id);
  const sides = new Set(rows.flatMap((f) => [f.home_entrant_id, f.away_entrant_id]).filter((e): e is string => e !== null));
  const out: Record<string, readonly string[]> = {};
  for (const e of sides) out[e] = (await ctx.driver.entrantMembers(e)).map((m) => m.person_id);
  rec.stagePersons.set(stage.id, out);
  if (modeOf(stage) === "mexicano") notePairEntrantDuplicates(rec, setup, rows, out);
  if (setup.kind === "team") noteTeamMembers(rec, setup, out);
}

/** From round 2 on (round 1 seats only the division's own players), each
 *  OBSERVED REPEAT in one round's seating gets the predicted signature, once
 *  per PERSON per stage, in the first round that repeats them: a person in two
 *  seats of the round, or in one seat with themselves (T8-R3, m-1). The repeat
 *  itself is the evidence, read from the product's own members; that the
 *  person sat in an earlier pair is NOT — on an 8-player field every person
 *  does. A round with no repeat gets nothing. T15: live, one round repeated
 *  two persons and I10 named both while the note named only the first, so the
 *  coverage table (every repeated person named) could not cover the case.
 *  T15-R8 G-4 (task-15-brief.md:39): the repeat is signed only when the person
 *  is a member of an EARLIER pair entrant — a side not of the division,
 *  seated in a lower round — which the note names: that is the mechanism
 *  (false premise 17). A repeat with no such pair is some other defect, left
 *  to normal triage. */
export function notePairEntrantDuplicates(rec: Recorder, setup: Pick<DivisionSetup, "persons" | "entrantIds">, rows: readonly FixtureRow[], persons: Readonly<Record<string, readonly string[]>>): void {
  const of = (side: string): readonly string[] => persons[side] ?? setup.persons.get(side) ?? [];
  const rounds = [...new Set(rows.map((f) => f.round_no ?? 0))].filter((r) => r >= 2).sort((a, b) => a - b);
  const named = new Set<string>();
  /** The first pair entrant seated before round `r` (round, then seat order) that holds `p`. */
  const earlierPair = (r: number, p: string): string | undefined => [...rows].filter((x) => (x.round_no ?? 0) < r)
    .sort((a, b) => (a.round_no ?? 0) - (b.round_no ?? 0))
    .flatMap((f) => [f.home_entrant_id, f.away_entrant_id])
    .find((side): side is string => side !== null && !setup.entrantIds.has(side) && of(side).includes(p));
  for (const r of rounds) {
    const seats = rows.filter((x) => (x.round_no ?? 0) === r).flatMap((f) => [f.home_entrant_id, f.away_entrant_id]).filter((e): e is string => e !== null);
    const people = [...new Set(seats.flatMap(of))];
    for (const p of people) {
      if (named.has(p)) continue;
      const holding = seats.filter((side) => of(side).includes(p));
      const self = holding.find((side) => of(side).filter((x) => x === p).length > 1);
      if (holding.length < 2 && self === undefined) continue;
      const pair = earlierPair(r, p);
      if (pair === undefined) continue;
      const where = self !== undefined ? `in ${self} with themselves` : `in ${holding.join(" and ")}`;
      rec.notes.push(`mexicano-pair-entrants-counted-as-players: round ${r} seats ${p} twice, ${where}; ${p} is a member of earlier pair entrant ${pair} → ${PAIR_PLAYERS_ROUTE.wave}`);
      named.add(p);
    }
  }
}

/** False premise 10: on team entrants the product seats ONE arbitrary roster
 *  member per team — the finding is this note, since every check may pass.
 *  Names, per team, the person(s) its pair entrants seated. Once per case. */
function noteTeamMembers(rec: Recorder, setup: DivisionSetup, persons: Readonly<Record<string, readonly string[]>>): void {
  const prefix = "americano generated on team entrants with one arbitrary roster member each";
  if (rec.notes.some((n) => n.startsWith(prefix))) return;
  const seated = new Set(Object.entries(persons).filter(([e]) => !setup.entrantIds.has(e)).flatMap(([, ps]) => ps));
  const named = setup.entrants.map((e) => {
    const mine = (setup.persons.get(e.id) ?? []).filter((p) => seated.has(p));
    return `${e.id}→${mine.length === 0 ? "none" : mine.join("+")}`;
  });
  rec.notes.push(`${prefix} — ${TEAM_MEMBER_ROUTE.wave} finding (false premise 10): ${named.join(", ")}`);
}
