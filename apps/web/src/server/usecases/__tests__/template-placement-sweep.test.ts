// W4 app-A T26c (owner 2026-11-09: "if gaps found, add the sweep test in this PR"; placeholder-placement-audit.md G1/G3):
// for every format the division builder offers, are the matches GENERATED and PLACED? Every in-scope STAGE_TEMPLATES
// entry, at fields 3, 5 and 8, with and without a third-place match where the template draws a knockout, is built through
// the builder's own door (`formatStagesFor` at `openingKnobs(n)`), created (`createStages`), generated stage by stage
// (`generateStageFixtures`, the Generate press), then auto-placed stage by stage (`autoSchedule` BUILD + `applySchedule`,
// the Schedule tab's Auto-schedule) over two courts. Then, read back from Postgres:
//
//   (a) GENERATED — each stage's rows are what the ENGINE declares for that field: a bracket's ext_keys equal the engine
//       generator's own fixture ids for that size (root: the field; fed: the take's size, `expandTake`), a league's count
//       is `roundRobinFixtureCount`, a Swiss draws every round at once (rounds x ceil(n/2), one bye shell a round on an
//       odd field - rulebook W3 §4).
//   (b) PLACED — a line nobody plays holds NO time and NO court; every other line holds BOTH (G3: time AND court, never
//       `holdsSlot`'s OR). "Nobody plays it" is judged from the ENGINE's bracket, never the product's `isByeLine`: a bye
//       line (`award`), and a line structurally fated to be one - a seat whose only feeder can never produce an entrant
//       (the loser of a bye line, of a fated bye, or the winner of a line with both seats dead). A Swiss bye shell is the
//       one bye the engine does not draw; it is read with the product's `isByeLine` and its COUNT held to the rulebook's.
//
// Scope (owner 2026-11-09, T26c brief's SCOPE RULING): every template of the catalogue is swept and NONE is excluded any more; the
// exclusion's size stays pinned, at 0, so a new template cannot slip into it. americano and mexicano came in at W7a app PR A T12
// (their own describes below, RB7-A9 and RB7-M9). double_elim was W6's and is IN SCOPE since W6 app PR A (T6-g): its line fates come
// from the engine's `generateDoubleElim`, and the lines it keeps off the timetable are cross-checked against the reference's dead-seat table.
// ladder came in at W7b PR 1 T9 (RB7-D29): Generate draws it NO rows, its matches are challenges. So the sweep counts zero rows after
// Generate, issues challenges through the real `issueChallenge`, and holds their rows to the verdict every other match gets.
// Combos the builder's size gate refuses (`stageGraphSizeGate`)
// are not placed - the server's own refusal is asserted to be the gate's named code instead: a root knockout a field of 3
// cannot fill (ko_plate, qualifying_main) and a page playoff fed by fewer entrants than its size (group_playoffs,
// swiss_playoff - T26c fix round 1, I1: its "Rank 4" seat could never be filled, yet it got a court and a time).
//
// A knockout drawn at 2 or 3 WITH a third-place match is no longer a placement question: engine 5.0.0 (X-TP-5) refuses it at
// Generate (CONFIG_INVALID `third_place_needs_two_semis`, named KO_THIRD_PLACE_TOO_FEW since B4 T9), so the third-place line that used to be placed although its seat was
// the bye semi's loser (G1, knockout half) does not exist. The sweep holds those combos as REFUSED, each asserted to be refused
// by that rule and judged against its arithmetic (fewer than four entrants). G1's double-elimination half is swept here since W6 (the double_elim template).
//
// A POOLED group stage whose first draw would leave an entrant in a pool of one (groups * 2 > its field) is refused the same
// way (C38, ST-G5): STAGE_NOT_READY with reason `group_too_few_entrants`, before any fixture is written. Before C38 the n=3
// two-pool combo drew and placed, then 409'd at completion. The sweep holds those combos as REFUSED BY NAME, derived from the
// rule (groups * 2 > field), exactly as it holds X-TP-5 above. A combo both rules would refuse is the group's: the group stage
// is generated first, so its refusal is the one the server raises.
//
// Two sports, one per entrant kind the registry DECLARES as a default (a team sport and an individual one - different
// scoring, different entrant model), each the registry's first that is offered every in-scope template. The placement
// reads no sport field (schedule/ never reads the module); two sports prove that rather than assume it.
//
// BUILD runs as the product runs it, solver or not. Locally, without PLACEMENT_SERVICE_HOST, it falls back to greedy
// (day-one-fixtures-survive-build.test.ts explains the logged solveBuild failure). On CI this file runs in
// smoke-db-usecases, which starts the real CP-SAT placement service (ci.yml "Start the placement service"), so there the
// solver places what it accepts; measured 2026-11-09 with the service up, it refuses a request holding a seatless shell
// (INVALID_REQUEST "neither entrant_indices nor person_indices") and BUILD falls back to greedy for that stage. The
// verdicts read what was placed, never which placer placed it, so they hold under both.
//
// The rest between a player's matches is the settings' own default (`perEntrantMinRest` 0, ScheduleConfig in api-v1/schemas/scheduling.ts) for the
// sweep below. A rest above 0 is its own describe, further down (engine 6.0.1: greedy honours rest before a fed bracket line).
//
// Real Postgres required; skipped without DATABASE_URL (the house convention of the sibling usecase suites).
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel, type AnySportModule } from "@seazn/engine/sport";
import { expandTake, type TakeRule } from "@seazn/engine/competition";
import {
  generateDoubleElim,
  generatePagePlayoff,
  generateSingleElim,
  generateStepladder,
  generateAmericano,
  drawMexicanoRound,
  roundRobinFixtureCount,
  type GeneratedBracket,
} from "@seazn/engine/scheduling";
import { sql } from "@/lib/db";
import { doubleElimDeadLines } from "../../../../../../packages/reference/src/index.ts";
import { isByeLine, type ByeLineRow } from "@/lib/bye-line";
import { STAGE_TEMPLATES, templatesForSport, type StageDraft } from "@/lib/format-templates";
import { CHESS_INDIVIDUAL_ONLY, CHESS_SPORT_KEY } from "@/lib/chess-individual-only";
import { PAIR_FORMAT_NEEDS_INDIVIDUALS } from "@/lib/pair-format-rule";
import { stageGraphSizeGate } from "@/lib/format-size-gates";
import { formatKnobsShown, formatStagesFor } from "@/lib/division-builder/format-choice";
import { openingKnobs } from "@/lib/division-builder/model";
import { engineEntrantKinds } from "@/lib/__tests__/_engine-entrant-kinds";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { CreateStages } from "@/server/api-v1/schemas";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { applySchedule, autoSchedule, putScheduleSettings } from "../schedule";
import { createStages, generateStageFixtures, issueChallenge } from "../stages";
import { createCourt, createVenue } from "../venues";
import { GENERIC_CONFIG, seedOrg } from "./_seed";
import { fixturesOf, playGeneric } from "./_americano-truth-rig";
import { ruleRefusalOf } from "./_pair-format-cells";
import { recordAmericanoNoShow } from "../americano-off-script";
import { startDivision } from "../schedule";
import { drawNextMexicanoRound } from "../stages";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

// ─── What is enumerated ────────────────────────────────────────────────────────────────────────────────────────────────

/** Out of this sweep by owner ruling (2026-11-09), each with the wave that owes its placement proof. Nothing is owed any more: W7b
 *  (T9) took the last key, ladder, out of it. */
const EXCLUDED: Readonly<Record<string, string>> = {};
/** How many keys the exclusion holds. A first key is a ruling, not an edit: this pin is what makes it one. W6 (T6-g) took
 *  double_elim out of it: a line fed by a bye line's loser is judged here from the engine's own bracket, like a knockout's. */
const EXCLUDED_COUNT = 0;

/** W7a app PR A (T12): the two formats that seat PAIRS of persons. They are IN SCOPE of this file, but swept by their own
 *  describes below (RB7-A9, RB7-M9) - they are offered only to a sport with individual players that can score, so they are not
 *  one of the table/bracket sweep's `SPORTS` rows (whose team pick is refused them, by name, in the pair sweep). */
const PAIR_FORMATS = ["americano", "mexicano"] as const;

const IN_SCOPE = STAGE_TEMPLATES.filter((t) => !(t.key in EXCLUDED) && !(PAIR_FORMATS as readonly string[]).includes(t.key)).map((t) => t.key);

/** The fields: a bye semi (3), byes in round 1 (5), no byes (8). */
const FIELDS = [3, 5, 8] as const;

/** The Top N the builder sends: its opening knob (4, `openingKnobs`) where the box is shown and the field fills it, else
 *  the whole field - an organiser with 3 entrants takes a Top 3, so the finals' bracket has a bye exactly as a root
 *  bracket of 3 does. A template that shows no box is sent the templates' own 4 by `formatStagesFor` whatever is passed. */
function topNFor(template: string, n: number): number {
  const opening = openingKnobs(n).qualified;
  return formatKnobsShown(template).secondStage ? Math.min(opening, n) : opening;
}

/** The stage drafts the builder posts for `template` at a field of `n`, optionally with a third-place match on every
 *  knockout stage (the knob exists on the knockout kind only). */
function draftsFor(template: string, n: number, third: boolean): StageDraft[] {
  // The field goes with the knobs, as the builder sends it: Groups -> Super groups -> Knockout sizes its groups from it.
  const drafts = formatStagesFor(template, { ...openingKnobs(n), qualified: topNFor(template, n), standingsCarry: "none", thirdPlace: "shared", bracketReset: true }, n);
  return third ? drafts.map((d) => (d.kind === "knockout" ? { ...d, config: { ...d.config, thirdPlace: true } } : d)) : drafts;
}

/** Whether a template draws any knockout stage (so third place is a variant of it). */
const drawsKnockout = (template: string): boolean => draftsFor(template, 8, false).some((d) => d.kind === "knockout");

/** The in-scope templates that end in a page playoff, read from the drafts the builder posts. */
const PAGE_PLAYOFF_TEMPLATES = IN_SCOPE.filter((t) => draftsFor(t, 8, false).some((d) => d.kind === "page_playoff")).sort();

/** The page playoff's size as the ENGINE declares it: the one field `generatePagePlayoff` draws, seating every entrant.
 *  It exports no constant, so the generator is asked; "exactly one size" is a guard, not an assumption. */
function enginePagePlayoffSize(): number {
  const accepted: number[] = [];
  for (let k = 0; k <= 16; k++) {
    const entrants = Array.from({ length: k }, (_, i) => `e${i + 1}`);
    let bracket: GeneratedBracket;
    try {
      bracket = generatePagePlayoff({ entrants, seeds: new Map(entrants.map((e, i) => [e, i + 1])) });
    } catch {
      continue;
    }
    const seated = new Set(bracket.fixtures.flatMap((f) => [f.home, f.away]).filter((e) => e !== undefined));
    if (seated.size !== k) throw new Error(`generatePagePlayoff(${k}) seats ${seated.size} of ${k}`);
    accepted.push(k);
  }
  if (accepted.length !== 1) throw new Error(`generatePagePlayoff draws ${accepted.length} sizes in 0..16 (${accepted.join(", ")}), not one`);
  return accepted[0]!;
}

interface SportPick {
  key: string;
  variant: string;
  kind: "team" | "individual" | "pair";
}

/** One sport per entrant kind the registry declares as a DEFAULT, each the registry's first offered every in-scope template. */
function sportsByDefaultKind(): SportPick[] {
  const modelOf = (m: AnySportModule) => effectiveEntrantModel(m.entrantModel ?? null, null);
  const kinds = [...new Set(builtinModules.map((m) => modelOf(m as AnySportModule).defaultKind))];
  return kinds.map((kind) => {
    const m = builtinModules.find(
      (x) =>
        modelOf(x as AnySportModule).defaultKind === kind &&
        IN_SCOPE.every((t) => templatesForSport(x.key, engineEntrantKinds(x.key)).some((o) => o.key === t)),
    );
    if (m === undefined) throw new Error(`no sport defaulting to '${kind}' is offered every in-scope template`);
    const variant = Object.keys(m.variants)[0];
    if (variant === undefined) throw new Error(`sport ${m.key} declares no variant`);
    return { key: m.key, variant, kind };
  });
}
const SPORTS = sportsByDefaultKind();

// ─── The oracle: what the ENGINE says each line is ─────────────────────────────────────────────────────────────────────

/** `match` is played; `bye` is the engine's own bye line (`award`); `fated_bye` has exactly one seat no entrant can ever
 *  reach; `dead` has two. Only `match` is ever placed. */
type LineFate = "match" | "bye" | "fated_bye" | "dead";

/** Every line of `bracket` and its fate, from the engine's own fixtures and feed edges only. EMPTY CASE FIRST: an empty
 *  bracket has no lines. A seat is DEAD when it has no entrant and its feeder cannot produce one: the loser of anything but
 *  a played match (a bye, a fated bye and a dead line have no loser), or the winner of a dead line. */
function bracketFates(bracket: GeneratedBracket): Map<string, LineFate> {
  const fates = new Map<string, LineFate>();
  if (bracket.fixtures.length === 0) return fates;
  const byId = new Map(bracket.fixtures.map((f) => [f.id, f]));
  const fateOf = (id: string): LineFate => {
    const known = fates.get(id);
    if (known !== undefined) return known;
    const f = byId.get(id);
    if (f === undefined) throw new Error(`bracket feed names a line it does not draw: ${id}`);
    const seatDead = (entrant: string | undefined, from: { fixtureId: string; side: "winner" | "loser" } | undefined): boolean => {
      if (entrant !== undefined) return false;
      if (from === undefined) return true;
      const source = fateOf(from.fixtureId);
      return from.side === "winner" ? source === "dead" : source !== "match";
    };
    const dead = f.award !== undefined ? -1 : [seatDead(f.home, f.homeFrom), seatDead(f.away, f.awayFrom)].filter(Boolean).length;
    const fate: LineFate = dead === -1 ? "bye" : dead === 0 ? "match" : dead === 1 ? "fated_bye" : "dead";
    fates.set(id, fate);
    return fate;
  };
  for (const f of bracket.fixtures) fateOf(f.id);
  return fates;
}

/** One engine generator per bracket kind this sweep draws: the table IS the kind set (`BRACKET_KINDS`), so a kind cannot be
 *  drawn without its oracle nor named without a generator. `config` is read for the knobs the builder sets (third place;
 *  W6: the reset line, off in the template's own config). */
const ENGINE_BRACKETS: Readonly<Record<string, (entrants: string[], seeds: Map<string, number>, config: Record<string, unknown>) => GeneratedBracket>> = {
  knockout: (entrants, seeds, config) => generateSingleElim({ entrants, seeds, thirdPlace: config.thirdPlace === true }),
  stepladder: (entrants, seeds) => generateStepladder({ entrants, seeds }),
  page_playoff: (entrants, seeds) => generatePagePlayoff({ entrants, seeds }),
  double_elim: (entrants, seeds, config) => generateDoubleElim({ entrants, seeds, bracketReset: config.bracketReset === true }),
};

/** The engine's bracket for a stage of `kind` drawn over `k` seeded entrants. "Cannot happen" for a kind this sweep's scope
 *  does not draw - so it throws. */
function engineBracket(kind: string, k: number, config: Record<string, unknown>): GeneratedBracket {
  const entrants = Array.from({ length: k }, (_, i) => `e${i + 1}`);
  const seeds = new Map(entrants.map((e, i) => [e, i + 1]));
  const draw = ENGINE_BRACKETS[kind];
  if (draw === undefined) throw new Error(`engineBracket: '${kind}' is no bracket kind an in-scope template draws`);
  return draw(entrants, seeds, config);
}

const BRACKET_KINDS = new Set(Object.keys(ENGINE_BRACKETS));
const TABLE_KINDS = new Set(["league", "group", "swiss"]);

/** RB7-D29: the challenges the sweep issues on a ladder of `n`, as rungs from the top: 2 challenges 1, 4 challenges 3, ... Every one is
 *  legal by the rulebook: one rung up (D14's range is three), and no player sends or receives a second (D15). */
const ladderChallenges = (n: number): Array<{ challenger: number; defender: number }> =>
  Array.from({ length: Math.floor(n / 2) }, (_, i) => ({ challenger: 2 * i + 2, defender: 2 * i + 1 }));

/** The field a stage is drawn at: the division's for a root stage, else the size of its take (the engine's expansion of
 *  the rules over the source's shape - its pool keys, from the source's own config). */
function fieldOf(drafts: readonly StageDraft[], at: number, n: number): number {
  const stage = drafts[at]!;
  if (stage.progression === null) return n;
  const source = drafts[at - 1];
  if (source === undefined) throw new Error(`stage ${stage.name} draws from a previous stage that does not exist`);
  const pools = source.kind === "group" ? Number((source.config.pools as { count?: unknown } | undefined)?.count ?? 1) : 0;
  const shape = { poolKeys: Array.from({ length: pools }, (_, i) => String.fromCharCode(65 + i)) };
  return stage.progression.sources.reduce((sum, s) => sum + expandTake(s.take as TakeRule[], shape).flat().length, 0);
}

/** W4 T8: a stage that takes `firstLosses` (the plate) is drawn at a field nobody knows day one; it is drawn after round two. */
const takesFirstLosses = (d: StageDraft): boolean => d.progression?.sources.some((src) => src.take.some((t) => t.kind === "firstLosses")) === true;

/** Snake-distributed pool sizes for `n` over `count` pools (each pool takes one per wave): the arithmetic of the draw. */
const poolSizes = (n: number, count: number): number[] =>
  Array.from({ length: count }, (_, i) => Math.floor(n / count) + (i < n % count ? 1 : 0));

/** C38 (ST-G5): the first POOLED group stage of `drafts` whose field cannot give each pool two entrants (groups * 2 > field),
 *  with its pool count (the draft's own `pools.count`, as the product's `poolCount` reads it) and field (`fieldOf`); else null. */
function groupRefusal(drafts: readonly StageDraft[], n: number): { at: number; groups: number; k: number } | null {
  for (const [at, d] of drafts.entries()) {
    if (d.kind !== "group") continue;
    const groups = Number((d.config.pools as { count?: unknown } | undefined)?.count ?? 1);
    const k = fieldOf(drafts, at, n);
    if (groups > 1 && groups * 2 > k) return { at, groups, k };
  }
  return null;
}

// ─── The rig ───────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Row extends ByeLineRow {
  id: string;
  stage_id: string;
  round_no: number;
  scheduled_at: Date | null;
  court_id: string | null;
}

interface Checked {
  label: string;
  template: string;
  sport: string;
  rows: number;
  /** Lines that hold a time AND a court. */
  placed: number;
  /** Lines that hold neither (byes, fated byes, dead lines). */
  off: number;
  /** Of `off`, the engine's fated byes and dead lines (not its plain byes) - kept off the timetable. A fated line that IS
   *  placed is not counted here: it is a problem (today exactly the owed third-place lines, see the verdict). */
  fated: number;
  /** The ext_keys of those fated lines, so a verdict can name WHICH lines (a double elimination's are the reference's). */
  fatedKeys: string[];
}

/** A division of `n` seeded entrants of the sport's default kind, two courts and saved settings (the stages are the caller's). */
async function rig(sport: SportPick, n: number, perEntrantMinRest = 0, opts: { persons?: boolean; config?: Record<string, unknown> } = {}) {
  const { auth } = await seedOrg("pro");
  const comp = await createCompetition(auth, {
    ends_on: "2030-12-31",
    name: `Placement sweep ${randomUUID().slice(0, 6)}`,
    visibility: "private",
    branding: {},
  });
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + randomUUID().slice(0, 6),
    sport_key: sport.key,
    variant_key: sport.variant,
    config: opts.config ?? {},
  });
  // A pair format seats PERSONS: one person behind each individual entrant (a table or bracket sweep seats entrants, no members).
  const persons: string[] = [];
  if (opts.persons === true) {
    for (let i = 0; i < n; i++) {
      const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${auth.orgId}, ${"Pair " + (i + 1)}, ${sql.json({})}) returning id`;
      persons.push(p!.id);
    }
  }
  await createEntrants(
    auth,
    division.id,
    Array.from({ length: n }, (_, i) => ({
      kind: sport.kind,
      display_name: `E${i + 1}`,
      seed: i + 1,
      members: opts.persons === true ? [{ person_id: persons[i]!, is_captain: false, roles: [] }] : [],
    })),
  );
  const venue = await createVenue(auth, { name: "Main venue", sort: 0 });
  const courts = [
    await createCourt(auth, venue.id, { name: "Court 1", sort: 0, tags: [] }),
    await createCourt(auth, venue.id, { name: "Court 2", sort: 1, tags: [] }),
  ].map((c) => c.id);
  await putScheduleSettings(auth, division.id, {
    config: {
      startAt: "2030-08-01T09:00:00.000Z",
      matchMinutes: 30,
      gapMinutes: 0,
      courts,
      perEntrantMinRest,
      blackouts: [],
      sessionWindows: [],
    },
    tz: "UTC",
  });
  return { auth, divisionId: division.id };
}

async function place(auth: AuthCtx, stageId: string): Promise<void> {
  const build = await autoSchedule(auth, stageId, { only_unlocked: false, mode: "build" });
  await applySchedule(auth, stageId, {
    assignments: build.assignments.map((a) => ({ fixture_id: a.fixture_id, scheduled_at: a.scheduled_at, court_id: a.court_id })),
    source: "auto",
  });
}

const slotOf = (r: Row): string => `time=${r.scheduled_at !== null} court=${r.court_id !== null}`;

describe.skipIf(!HAS_DB)("every in-scope format template is generated as the engine draws it and placed: matches on the timetable, byes off it", () => {
  const checked: Checked[] = [];
  /** Every placement or generation fault, as one line each (`label / stage: what`). */
  const problems: string[] = [];
  /** Combos the builder's size gate refuses, with the code the server's own Generate refused with. */
  const gated: Array<{ label: string; gate: string; server: string | null }> = [];
  let enumerated = 0;
  /** Combos Generate refuses by X-TP-5 (a third place under four entrants), with the field the knockout stage was drawn at. */
  const refusedThird: Array<{ label: string; entrants: number }> = [];
  /** C38 (ST-G5): combos whose first pooled group draw strands an entrant (groups * 2 > field), refused by name. */
  const refusedGroups: Array<{ label: string; entrants: number; required: number }> = [];
  /** W4 T8: the first-loss plates the sweep met with no day-one lines (one per ko_plate combo that reached its stage loop). */
  let platesWithoutLines = 0;
  /** RB7-D29: the ladders the sweep generated, with the rows each held straight after Generate, before any challenge. */
  const laddersAtGenerate: Array<{ label: string; rows: number }> = [];

  async function runCombo(template: string, sport: SportPick, n: number, third: boolean): Promise<void> {
    const drafts = draftsFor(template, n, third);
    const label = `${template} ${sport.key} n=${n} q=${topNFor(template, n)} third=${third}`;
    enumerated++;
    const { auth, divisionId } = await rig(sport, n);
    const stages = await createStages(auth, divisionId, drafts.map((d, i) => ({ ...d, seq: i + 1 })) as CreateStages);
    const gate = stageGraphSizeGate(drafts, n);
    if (gate !== null) {
      // The builder shows this card disabled; the server's own Generate must refuse it by the same name.
      let server: string | null = null;
      try {
        await generateStageFixtures(auth, stages[0]!.id);
      } catch (e) {
        server = (e as { code?: string }).code ?? `(no code) ${(e as Error).message}`;
      }
      gated.push({ label, gate: gate.code, server });
      return;
    }
    // C38 (ST-G5): a pooled group stage whose field cannot give every pool two entrants is refused at Generate. Judged BEFORE
    // X-TP-5 because the server raises it first: stages generate in order and the group stage precedes the knockout it feeds
    // (a group_ko third=true n=3 combo is refused by the group draw, never reaching the knockout's third-place check).
    const groupRefusedAt = groupRefusal(drafts, n);
    if (groupRefusedAt !== null) {
      let refusal: unknown = null;
      for (const s of stages) {
        try {
          await generateStageFixtures(auth, s.id);
        } catch (e) {
          refusal = e;
          break;
        }
      }
      // The usecase throws the engine's own EngineError, whose payload is `data` (the HTTP layer maps it to `extra`).
      const named = refusal as { code?: unknown; data?: { reason?: unknown; entrants?: unknown } };
      expect(
        [named.code, named.data?.reason, named.data?.entrants],
        `${label}: Generate refuses ${groupRefusedAt.groups} groups at ${groupRefusedAt.k} entrants by name`,
      ).toEqual(["STAGE_NOT_READY", "group_too_few_entrants", groupRefusedAt.k]);
      refusedGroups.push({ label, entrants: groupRefusedAt.k, required: groupRefusedAt.groups * 2 });
      return;
    }
    // X-TP-5 (engine 5.0.0): a third-place match needs two real semi-finals. The field each knockout stage is drawn at is the
    // engine's own arithmetic (`fieldOf`); below four entrants Generate must refuse it, and a combo that does not is a defect.
    // A first-loss plate is exempt: its field is unknown day one, and a third-place match under two real semi-finals is DROPPED at
    // its proposal, never refused (RB4-E5/T4, RB4-P6) - witnessed in plate-first-loss.test.ts ("a plate configured with a third-place match", k=2, 3, 4).
    const thirdFields = drafts.flatMap((d, at) => (d.kind === "knockout" && d.config.thirdPlace === true && !takesFirstLosses(d) ? [{ at, k: fieldOf(drafts, at, n) }] : []));
    const refusedAt = thirdFields.find((t) => t.k < 4);
    if (refusedAt !== undefined) {
      let refusal: unknown = null;
      for (const s of stages) {
        try {
          await generateStageFixtures(auth, s.id);
        } catch (e) {
          refusal = e;
          break;
        }
      }
      const named = refusal as { code?: unknown; extra?: { entrants?: unknown } };
      // B4 T9 (D3): the engine's `third_place_needs_two_semis` is NAMED, never a bare CONFIG_INVALID; its count is the field's.
      expect([named.code, named.extra?.entrants], `${label}: Generate refuses a third place at ${refusedAt.k} entrants by name`).toEqual(["KO_THIRD_PLACE_TOO_FEW", refusedAt.k]);
      refusedThird.push({ label, entrants: refusedAt.k });
      return;
    }
    for (const s of stages) await generateStageFixtures(auth, s.id);
    // RB7-D29: a ladder's matches are its challenges, so they are issued here, between the Generate press and Auto-schedule.
    for (const s of stages.filter((x) => x.kind === "ladder")) {
      const [{ rows: drawn }] = await sql<{ rows: number }[]>`select count(*)::int as rows from fixtures where stage_id = ${s.id}`;
      laddersAtGenerate.push({ label, rows: drawn });
      const rungs = await sql<{ id: string }[]>`select id from entrants where division_id = ${divisionId} order by seed`; // RB7-D6
      for (const c of ladderChallenges(n)) await issueChallenge(auth, s.id, { challenger_id: rungs[c.challenger - 1]!.id, opponent_id: rungs[c.defender - 1]!.id });
    }
    for (const s of stages) await place(auth, s.id);

    const rows = await sql<Row[]>`
      select id, stage_id, round_no, ext_key, status, outcome, home_entrant_id, away_entrant_id, home_slot_label,
             away_slot_label, scheduled_at, court_id
        from fixtures where division_id = ${divisionId}`;
    const result: Checked = { label, template, sport: sport.key, rows: rows.length, placed: 0, off: 0, fated: 0, fatedKeys: [] };
    const judge = (stageName: string, r: Row, playable: boolean, fate: string) => {
      const both = r.scheduled_at !== null && r.court_id !== null;
      const neither = r.scheduled_at === null && r.court_id === null;
      if (playable && both) result.placed++;
      else if (!playable && neither) result.off++;
      else if (playable) problems.push(`${label} / ${stageName}: ${r.ext_key ?? r.id} (${fate}) is played but holds ${slotOf(r)}`);
      else problems.push(`${label} / ${stageName}: ${r.ext_key ?? r.id} (${fate}) is never played but holds ${slotOf(r)}`);
    };

    for (const [at, stage] of stages.entries()) {
      const draft = drafts[at]!;
      const mine = rows.filter((r) => r.stage_id === stage.id);
      const k = fieldOf(drafts, at, n);
      // W4 T8 (X-PL-5, owner ruling G2): a stage that takes `firstLosses` has NO day-one lines - its field is unknown until round
      // two - so Generate and Start write none and refuse nothing. What it draws then is the plate sweeps' (plate-first-loss*).
      if (takesFirstLosses(draft)) {
        if (mine.length !== 0) problems.push(`${label} / ${draft.name}: ${mine.length} lines day one; a first-loss plate has none until round two`);
        platesWithoutLines++;
        continue;
      }
      if (BRACKET_KINDS.has(draft.kind)) {
        const fates = bracketFates(engineBracket(draft.kind, k, draft.config));
        const drawn = mine.map((r) => r.ext_key ?? `(no ext_key) ${r.id}`).sort();
        if (JSON.stringify(drawn) !== JSON.stringify([...fates.keys()].sort())) {
          problems.push(`${label} / ${draft.name}: drew [${drawn.join(", ")}], the engine draws [${[...fates.keys()].sort().join(", ")}] at ${k}`);
          continue;
        }
        for (const r of mine) {
          const fate = fates.get(r.ext_key!)!;
          judge(draft.name, r, fate === "match", fate);
          if ((fate === "fated_bye" || fate === "dead") && r.scheduled_at === null && r.court_id === null) {
            result.fated++;
            result.fatedKeys.push(r.ext_key!);
          }
        }
      } else if (TABLE_KINDS.has(draft.kind)) {
        const legs = Number(draft.config.legs ?? 1);
        if (draft.kind === "swiss") {
          // Rulebook W3 §4: every round drawn at once, floor(n/2) boards and one bye shell a round on an odd field.
          const rounds = Number(draft.config.rounds);
          const byes = mine.filter((r) => isByeLine(r));
          if (mine.length !== rounds * Math.ceil(k / 2) || byes.length !== rounds * (k % 2)) {
            problems.push(`${label} / ${draft.name}: ${mine.length} rows (${byes.length} byes), the rule draws ${rounds * Math.ceil(k / 2)} (${rounds * (k % 2)} byes) for ${rounds} rounds of ${k}`);
          }
          for (const r of mine) judge(draft.name, r, !isByeLine(r), isByeLine(r) ? "swiss bye" : "swiss board");
        } else {
          // A round robin's odd-field bye is a sit-out, never a row: every row is a match.
          const sizes = draft.kind === "group" ? poolSizes(k, Number((draft.config.pools as { count: number }).count)) : [k];
          const expected = sizes.reduce((sum, size) => sum + (size < 2 ? 0 : roundRobinFixtureCount(size, legs)), 0);
          if (mine.length !== expected) problems.push(`${label} / ${draft.name}: ${mine.length} rows, the engine draws ${expected} (pools ${sizes.join("+")})`);
          for (const r of mine) judge(draft.name, r, true, draft.kind);
        }
      } else if (draft.kind === "ladder") {
        // RB7-D29: the rows are the challenges issued above and nothing else, and every one is a match.
        const expected = ladderChallenges(n).length;
        if (mine.length !== expected) problems.push(`${label} / ${draft.name}: ${mine.length} rows for ${expected} challenges`);
        for (const r of mine) judge(draft.name, r, true, "challenge");
      } else {
        throw new Error(`${label}: stage kind '${draft.kind}' is in no kind set this sweep reads - an in-scope template grew a kind`);
      }
    }
    checked.push(result);
  }

  for (const template of IN_SCOPE) {
    it(`${template}: every field (3, 5, 8), with and without third place where it draws a knockout, in every sport picked`, async () => {
      for (const sport of SPORTS) {
        for (const n of FIELDS) {
          for (const third of drawsKnockout(template) ? [false, true] : [false]) await runCombo(template, sport, n, third);
        }
      }
    }, 600_000);
  }

  // P1 G3: the builder's own drafts at its floor, through the real create door and Generate.
  it("Groups -> Super groups -> Knockout at twelve is stored as three stages, both fed ones timed for setup, and drawn day one", async () => {
    const { auth, divisionId } = await rig(SPORTS[0]!, 12);
    const drafts = draftsFor("groups_super_ko", 12, false);
    const stages = await createStages(auth, divisionId, drafts.map((d, i) => ({ ...d, seq: i + 1 })) as CreateStages);
    expect(
      stages.map((s) => [s.kind, (s.config as { pools?: { count?: number } }).pools?.count ?? null, (s.progression as { timing?: string } | null)?.timing ?? null]),
    ).toEqual([["group", 3, null], ["group", 2, "setup"], ["knockout", null, "setup"]]);
    for (const s of stages) {
      await generateStageFixtures(auth, s.id);
      const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from fixtures where stage_id = ${s.id}`;
      expect(n, `${s.kind} is drawn`).toBeGreaterThan(0);
    }
  }, 120_000);

  it("RB7-D29 a ladder: no row at Generate, and every challenge's row is placed with a time AND a court like any match", () => {
    const ladders = checked.filter((c) => c.template === "ladder");
    expect(laddersAtGenerate.length, "every (sport, field) of a ladder was generated and read back").toBe(SPORTS.length * FIELDS.length);
    expect(laddersAtGenerate.filter((l) => l.rows !== 0), "ladders that held a row before any challenge").toEqual([]);
    // Fields 3, 5 and 8 take one, two and four challenges (rung 2 at 1, 4 at 3, 6 at 5, 8 at 7): seven rows a sport, all of them placed.
    expect(ladders.map((c) => [c.rows, c.placed, c.off])).toEqual(SPORTS.flatMap(() => [[1, 1, 0], [2, 2, 0], [4, 4, 0]]));
    expect(ladders.length, "anti-vacuity: ladder combos checked").toBe(SPORTS.length * FIELDS.length);
  });

  it("the verdicts: every match placed with a time AND a court, every bye off the timetable, gates refused by name, owed lines exactly the named ones", () => {
    const by = (key: (c: Checked) => string) =>
      [...new Set(checked.map(key))].sort().map((k) => {
        const cs = checked.filter((c) => key(c) === k);
        const sum = (f: (c: Checked) => number) => cs.reduce((s, c) => s + f(c), 0);
        return `${k}: combos=${cs.length} rows=${sum((c) => c.rows)} placed=${sum((c) => c.placed)} off=${sum((c) => c.off)} fated=${sum((c) => c.fated)}`;
      });
    console.info(`placement sweep: ${checked.length} combos checked + ${gated.length} gated + ${refusedThird.length} refused (third place) + ${refusedGroups.length} refused (groups) = ${enumerated} enumerated\n  ${by((c) => c.template).join("\n  ")}`);
    if (problems.length > 0) console.info(`placement sweep problems (${problems.length}):\n  ${problems.join("\n  ")}`);

    // Anti-vacuity: every combo asked ends as a checked placement or a counted refusal, and there were some of each.
    expect(checked.length + gated.length + refusedThird.length + refusedGroups.length, "every enumerated combo was checked, refused by the size gate, refused by X-TP-5 or refused by the group draw (C38)").toBe(enumerated);
    const expectedCombos = IN_SCOPE.reduce((sum, t) => sum + SPORTS.length * FIELDS.length * (drawsKnockout(t) ? 2 : 1), 0);
    expect(enumerated, "the combos enumerated are every (template, sport, field, third place) the declarations name").toBe(expectedCombos);
    expect(checked.length, "combos checked").toBeGreaterThan(0);

    // W4 T8: every ko_plate combo that was generated met its plate with no lines, and none did anywhere else (counted: zero is a failure).
    expect(platesWithoutLines, "first-loss plates met with no day-one lines = the ko_plate combos checked").toBe(checked.filter((c) => c.template === "ko_plate").length);
    expect(platesWithoutLines, "anti-vacuity: the sweep met a plate").toBeGreaterThan(0);

    // Every in-scope template placed something - no format is skipped by having nothing to place.
    for (const t of IN_SCOPE) {
      const placed = checked.filter((c) => c.template === t).reduce((s, c) => s + c.placed, 0);
      expect(placed, `${t}: lines placed with a time and a court`).toBeGreaterThan(0);
    }
    // Byes were kept off (root byes, Swiss bye shells, fed byes).
    expect(checked.reduce((s, c) => s + c.off, 0), "lines kept off the timetable").toBeGreaterThan(0);
    // Fated lines kept OFF, per template: none, except a double elimination's. The only fated lines a knockout used to draw were
    // the third-place lines under two semis (G1), which the engine now refuses to draw at all (X-TP-5, asserted below). A double
    // elimination at a field that is not a power of two draws losers'-bracket lines no entrant can reach (W6, RB6-B1 to B3, E6);
    // which lines, and how many, are the REFERENCE's dead-seat table (written from the rulebook), never the sweep's own oracle.
    const fatedBy = (t: string) => checked.filter((c) => c.template === t).reduce((s, c) => s + c.fated, 0);
    const lbKey = (round: number, game: number) => `lb-r${round - 1}-i${game - 1}`;
    const refDead = (n: number) => doubleElimDeadLines(n).map((d) => lbKey(d.round, d.game)).sort();
    const doubleElimSwept = checked.filter((c) => c.template === "double_elim");
    expect(doubleElimSwept.length, "every (sport, field) of a double elimination was placed and read back").toBe(SPORTS.length * FIELDS.length);
    expect(doubleElimSwept.reduce((s, c) => s + c.placed, 0), "anti-vacuity: a double elimination put lines on the timetable").toBeGreaterThan(0);
    let fatedFields = 0;
    let powerOfTwoFields = 0;
    for (const c of doubleElimSwept) {
      const n = Number(/ n=(\d+) /.exec(c.label)![1]);
      expect(c.fatedKeys.sort(), `${c.label}: the lines kept off the timetable as fated are the reference's dead lines (RB6-B1 to B3, E6)`).toEqual(refDead(n));
      if (refDead(n).length > 0) fatedFields++;
      else powerOfTwoFields++; // the named empty case: a field of 8 has no dead line, so nothing is fated and every line is a match or a bye
    }
    expect(fatedFields, "anti-vacuity: fields 3 and 5 of every sport had dead lines to keep off").toBe(SPORTS.length * FIELDS.filter((n) => refDead(n).length > 0).length);
    expect(fatedFields, "anti-vacuity: some double elimination had fated lines").toBeGreaterThan(0);
    expect(powerOfTwoFields, "the power-of-two field is a named case, swept").toBe(SPORTS.length);
    expect(Object.fromEntries(IN_SCOPE.map((t) => [t, fatedBy(t)])), "fated lines kept off the timetable, per template").toEqual(
      Object.fromEntries(IN_SCOPE.map((t) => [t, t === "double_elim" ? SPORTS.length * FIELDS.reduce((s, n) => s + refDead(n).length, 0) : 0])),
    );

    // The size gate, each combo refused by the server's Generate under the gate's own code: the templates whose root
    // knockout a field of 3 cannot fill (X-PL-1, X-QM-5), and the templates ending in a page playoff at every field below
    // the page playoff's size as the engine draws it (T26c I1).
    const pageSize = enginePagePlayoffSize();
    const belowPage = FIELDS.filter((n) => n < pageSize);
    expect(PAGE_PLAYOFF_TEMPLATES, "the in-scope templates ending in a page playoff").toEqual(["group_playoffs", "swiss_playoff"]);
    expect(belowPage.length, "anti-vacuity: a swept field lies below the page playoff's size").toBeGreaterThan(0);
    expect(gated.map((g) => g.label).sort(), "the combos the builder's size gate refuses").toEqual(
      SPORTS.flatMap((s) => [
        ...["ko_plate", "qualifying_main"].flatMap((t) => [false, true].map((third) => `${t} ${s.key} n=3 q=4 third=${third}`)),
        ...PAGE_PLAYOFF_TEMPLATES.flatMap((t) => belowPage.map((n) => `${t} ${s.key} n=${n} q=${topNFor(t, n)} third=false`)),
      ]).sort(),
    );
    for (const g of gated) expect(g.server, `${g.label}: the server refuses as the builder's gate does`).toBe(g.gate);
    expect(new Set(gated.map((g) => g.gate)), "every named gate reached").toEqual(
      new Set(["KO_PLATE_TOO_FEW", "QUALIFYING_MAIN_TOO_FEW", "PAGE_PLAYOFF_TOO_FEW"]),
    );

    // X-TP-5 (engine 5.0.0): the third-place combos under four entrants are REFUSED, not placed. Derived from the rule, not from
    // the refusals met: every third-place combo of a template that draws a knockout, in every sport, at a field whose knockout
    // stage is under four, must be among them - none more, none fewer.
    const expectedRefused = SPORTS.flatMap((s) =>
      IN_SCOPE.flatMap((t) =>
        FIELDS.flatMap((n) => {
          const drafts = draftsFor(t, n, true);
          return drafts.some((d, at) => d.kind === "knockout" && !takesFirstLosses(d) && fieldOf(drafts, at, n) < 4) && stageGraphSizeGate(drafts, n) === null && groupRefusal(drafts, n) === null
            ? [`${t} ${s.key} n=${n} q=${topNFor(t, n)} third=true`]
            : [];
        }),
      ),
    ).sort();
    expect(expectedRefused.length, "anti-vacuity: the rule names refused combos").toBeGreaterThan(0);
    expect(refusedThird.map((r) => r.label).sort(), "the combos Generate refuses by X-TP-5").toEqual(expectedRefused);
    for (const r of refusedThird) expect(r.entrants, `${r.label}: refused under four entrants`).toBeLessThan(4);
    // C38 (ST-G5): the combos whose first pooled group draw strands an entrant are REFUSED by name. Derived from the rule
    // (groups * 2 > field) over every (template, sport, field, third place), minus the size gate's: none more, none fewer.
    const expectedGroupRefused = SPORTS.flatMap((s) =>
      IN_SCOPE.flatMap((t) =>
        FIELDS.flatMap((n) =>
          (drawsKnockout(t) ? [false, true] : [false]).flatMap((third) => {
            const drafts = draftsFor(t, n, third);
            return stageGraphSizeGate(drafts, n) === null && groupRefusal(drafts, n) !== null ? [`${t} ${s.key} n=${n} q=${topNFor(t, n)} third=${third}`] : [];
          }),
        ),
      ),
    ).sort();
    expect(expectedGroupRefused.length, "anti-vacuity: the rule names group-refused combos").toBeGreaterThan(0);
    expect(refusedGroups.map((r) => r.label).sort(), "the combos Generate refuses by the group draw (C38)").toEqual(expectedGroupRefused);
    for (const r of refusedGroups) expect(r.entrants, `${r.label}: refused with fewer entrants than 2 per group`).toBeLessThan(r.required);
    // Nothing else went wrong.
    expect(problems, "anything outside the refused combos is a placement or generation fault").toEqual([]);
  });
});

// ─── W7a app PR A (T12): the pair formats ────────────────────────────────────────────────────────────────────────────────
// americano and mexicano on the league's path: Generate, then Auto-schedule BUILD + apply over the rig's two courts. A pair
// format seats PERSONS, so each entrant here has one person behind it. Sports: EVERY sport the engine offers the format (derived
// from the pair-format rule), plus the refused picks (chess, a team-only sport), each refused by name at create.
// EXPECTED VALUES are the rulebook's (rulebook-W7 :36): c* = min(c, floor(n/4)) courts a round, one fixture per court per round,
// 4 * c* persons seated, the other n - 4 * c* sit out and hold no row; rows = c* x R. c and R are the template's own knobs.
interface PairSport extends SportPick {
  config?: Record<string, unknown>;
  /** The code a create of the pair format earns for this sport (Task 3), from the engine's own declarations; null = it is played. */
  refuses: string | null;
}
/** EVERY sport the engine offers americano / mexicano, derived from the rule the server's doors ask (`pairFormatRefusal` over the
 *  module's own entrant model and variant config, via `ruleRefusalOf`) - never a list of keys. A sport is offered through its first
 *  variant the rule does not refuse. A team-default sport that also takes individuals (badminton, tennis, ...) is narrowed to
 *  individual players, as the Task 10 door tests do; generic plays its `score` variant (generic's win/loss variants are refused). */
const OFFERED_PAIR_SPORTS: PairSport[] = (builtinModules as readonly AnySportModule[]).flatMap((m): PairSport[] => {
  const variant = Object.keys(m.variants).find((v) => ruleRefusalOf(m, v, "americano") === null);
  if (variant === undefined) return [];
  return [{ key: m.key, variant, kind: "individual", config: m.key === "generic" ? GENERIC_CONFIG : { entrants: { kinds: ["individual"], defaultKind: "individual" } }, refuses: null }];
});
const PAIR_SPORTS: PairSport[] = [
  ...OFFERED_PAIR_SPORTS,
  // The sweep's own picks (one per declared default kind): the individual one is chess, the team one a team-only sport - both refused by name.
  ...SPORTS.map((s): PairSport => ({
    ...s,
    refuses: s.key === CHESS_SPORT_KEY ? CHESS_INDIVIDUAL_ONLY : !engineEntrantKinds(s.key).includes("individual") ? PAIR_FORMAT_NEEDS_INDIVIDUALS : null,
  })).filter((s) => s.refuses !== null),
];
const pairKnobs = (mode: (typeof PAIR_FORMATS)[number]) => {
  const stage = draftsFor(mode, 8, false)[0]!;
  return { stage, courts: Number(stage.config.courtCount), rounds: Number(stage.config.rounds) };
};
const courtsUsed = (courts: number, n: number): number => Math.min(courts, Math.floor(n / 4));
/** App PR B Task 11: the rows the ENGINE draws, never a typed table - `generateAmericano`'s own matches for `n` players at `courts`
 *  courts over `rounds` rounds (ids are placeholders; a draw's size reads the counts only). Ruling 334's c* is cross-checked against it. */
const engineAmericanoRows = (n: number, courts: number, rounds: number): number =>
  generateAmericano(Array.from({ length: n }, (_, i) => `p${i + 1}`), { courtCount: courts, rounds, drawSeed: 1 }).reduce((s, r) => s + r.matches.length, 0);
/** The courts the engine's `drawMexicanoRound` seats in round `roundNo` over `n` players with no results yet (the counts only). */
const engineMexicanoCourts = (n: number, courts: number, roundNo: number): number =>
  drawMexicanoRound({
    roundNo,
    courtCount: courts,
    rows: Array.from({ length: n }, (_, i) => ({ playerId: `p${i + 1}`, pointsWon: 0, pointsConceded: 0, matchesWon: 0, gamesPlayed: 0, byes: 0, rotation: 0 })),
    credit: "average",
    partnerHistory: [],
    drawSeed: 1,
  }).matches.length;
const refusalOf = async (p: Promise<unknown>): Promise<{ code?: string; reason?: unknown; players?: unknown } | null> => {
  try {
    await p;
    return null;
  } catch (e) {
    const x = e as { code?: string; data?: Record<string, unknown>; extra?: Record<string, unknown> };
    const d = x.data ?? x.extra ?? {};
    return { code: x.code, reason: d.reason, players: d.players };
  }
};
const isRefused = (sport: PairSport): boolean => sport.refuses !== null;

// A plain describe: each `it` below carries its own `skipIf(!HAS_DB)` (#1349).
describe("the pair formats on the timetable (W7a T12)", () => {
  const TOO_FEW = "STAGE_NOT_READY/americano_too_few_players";
  const bump = (m: Map<string, number>, key: string) => m.set(key, (m.get(key) ?? 0) + 1);

  /** Builds the division (one person behind each individual entrant), the stage at the template's own knobs. */
  async function build(mode: (typeof PAIR_FORMATS)[number], sport: PairSport, n: number) {
    const { auth, divisionId } = await rig(sport, n, 0, { persons: sport.kind === "individual", config: sport.config });
    const { stage } = pairKnobs(mode);
    return { auth, divisionId, create: () => createStages(auth, divisionId, [{ ...stage, seq: 1 }] as CreateStages) };
  }
  const placedRows = (stageId: string) =>
    sql<{ id: string; round_no: number; scheduled_at: Date | null; court_id: string | null }[]>`
      select id, round_no, scheduled_at, court_id from fixtures where stage_id = ${stageId} order by round_no, seq_in_round`;

  it.skipIf(!HAS_DB)("RB7-A9 every americano row Generate seats on the whist or 325-bar draw holds a time and a court after Auto-schedule; a sit-out is no row", async () => {
    // differential: PR A's pivot generator (the app picked the courts and sitters; engine 12.0.0's generateAmericano is the oracle now).
    const { courts, rounds } = pairKnobs("americano");
    const tally = { combos: 0, rows: 0, sitOutsSeen: 0, reruns: 0, refused: new Map<string, number>() };
    const noteRefusal = (code: string) => bump(tally.refused, code);
    expect([courts, rounds], "the template's own knobs (two courts, seven rounds)").toEqual([2, 7]);
    for (const sport of PAIR_SPORTS) {
      for (const n of FIELDS) {
        tally.combos++;
        const { auth, create } = await build("americano", sport, n);
        if (isRefused(sport)) {
          // A sport with no individual players (team-only) or chess: refused by name at create (Task 3), at every field.
          expect((await refusalOf(create()))?.code, `${sport.key} n=${n}`).toBe(sport.refuses);
          noteRefusal(sport.refuses!);
          continue;
        }
        const [stage] = await create();
        if (n < 4) {
          // Rulebook E2: under four players the draw is refused by name, and writes nothing (the empty case).
          expect(await refusalOf(generateStageFixtures(auth, stage!.id)), `${sport.key} n=${n}`).toEqual({ code: "STAGE_NOT_READY", reason: "americano_too_few_players", players: n });
          expect(await placedRows(stage!.id), "nothing written").toEqual([]);
          noteRefusal(TOO_FEW);
          continue;
        }
        await generateStageFixtures(auth, stage!.id);
        await place(auth, stage!.id);
        const cStar = courtsUsed(courts, n);
        const rows = await placedRows(stage!.id);
        expect(rows.length, `${sport.key} n=${n}: rows = the engine's own draw (generateAmericano)`).toBe(engineAmericanoRows(n, courts, rounds));
        expect(engineAmericanoRows(n, courts, rounds), `${sport.key} n=${n}: ruling 334, rows = c* x R (c*=${cStar}, R=${rounds})`).toBe(cStar * rounds);
        for (const r of rows) expect([r.scheduled_at !== null, r.court_id !== null], `${sport.key} n=${n} ${r.id}: a time AND a court`).toEqual([true, true]);
        const fx = await fixturesOf(stage!.id);
        for (let round = 1; round <= rounds; round++) {
          const inRound = fx.filter((f) => f.round_no === round);
          expect(inRound.length, `${sport.key} n=${n} round ${round}: one fixture per court used`).toBe(cStar);
          const seated = new Set(inRound.flatMap((f) => f.people));
          expect(seated.size, `${sport.key} n=${n} round ${round}: 4 x c* distinct persons seated`).toBe(4 * cStar);
          tally.sitOutsSeen += n - seated.size; // each of these players holds no row this round
        }
        tally.rows += rows.length;
        // A second Auto-schedule (BUILD over every row, only_unlocked false) RE-SOLVES the timetable, so a row may take another slot
        // (observed: greedy re-orders a field of 5); what must hold is that it is the same rows - none lost, none duplicated - each
        // still holding a time AND a court.
        await place(auth, stage!.id);
        const again = await placedRows(stage!.id);
        expect(again.map((r) => r.id).sort(), `${sport.key} n=${n}: a second Auto-schedule keeps the same rows, none duplicated`).toEqual(rows.map((r) => r.id).sort());
        for (const r of again) expect([r.scheduled_at !== null, r.court_id !== null], `${sport.key} n=${n} ${r.id}: still a time AND a court after the re-place`).toEqual([true, true]);
        tally.reruns++;
      }
    }
    // Anti-vacuity: counted, and equal to the product the declarations name.
    expect(tally.combos, "combos asked = sports x fields").toBe(PAIR_SPORTS.length * FIELDS.length);
    expect(tally.rows, "rows checked").toBeGreaterThan(0);
    expect(tally.sitOutsSeen, "anti-vacuity: some round had a sit-out (field 5 seats 4 of 5)").toBeGreaterThan(0);
    const indiv = PAIR_SPORTS.filter((s) => !isRefused(s)).length;
    const team = PAIR_SPORTS.length - indiv;
    expect(OFFERED_PAIR_SPORTS.length, "the derived offered set is non-empty").toBeGreaterThan(0);
    // Independent of the rule that derived the set (fix wave): the sports whose engine entrant model declares individual players, minus chess
    // (the owner's individual-only ruling). A sport the rule wrongly refuses (or offers) moves this and goes red, instead of dropping out of the sweep.
    const individualSports = (builtinModules as readonly AnySportModule[])
      .filter((m) => m.key !== CHESS_SPORT_KEY && effectiveEntrantModel(m.entrantModel ?? null, null).kinds.includes("individual"))
      .map((m) => m.key)
      .sort();
    expect(individualSports.length, "premise: the engine declares individual-player sports").toBeGreaterThan(0);
    expect(OFFERED_PAIR_SPORTS.map((x) => x.key).sort(), "every individual-player sport but chess is offered, and no other").toEqual(individualSports);
    expect(OFFERED_PAIR_SPORTS.map((x) => x.key), "the offered set includes generic").toContain("generic");
    expect(OFFERED_PAIR_SPORTS.map((x) => x.key), "no refused sport is offered").not.toContain(CHESS_SPORT_KEY);
    expect(tally.reruns, "re-places checked = offered sports x fields that draw").toBe(indiv * FIELDS.filter((n) => n >= 4).length);
    expect(indiv, "an individual sport swept").toBeGreaterThan(0);
    expect(team, "a team-only sport refused").toBeGreaterThan(0);
    for (const code of new Set(PAIR_SPORTS.flatMap((x) => (x.refuses === null ? [] : [x.refuses])))) {
      expect(tally.refused.get(code), `${code} refusals`).toBe(PAIR_SPORTS.filter((x) => x.refuses === code).length * FIELDS.length);
    }
    expect(new Set(PAIR_SPORTS.map((x) => x.refuses)), "played, team-only and chess all swept").toEqual(new Set([null, PAIR_FORMAT_NEEDS_INDIVIDUALS, CHESS_INDIVIDUAL_ONLY]));
    expect(tally.refused.get(TOO_FEW), "field 3 refusals").toBe(indiv * FIELDS.filter((n) => n < 4).length);
    expect(tally.rows, "rows = sum over individual sports and fields of c* x R").toBe(indiv * FIELDS.reduce((s, n) => s + (n < 4 ? 0 : courtsUsed(courts, n) * rounds), 0));
    console.info(`pair sweep americano: sports ${OFFERED_PAIR_SPORTS.map((x) => x.key).join(",")}; ${tally.combos} combos, ${tally.rows} rows, ${tally.reruns} re-places, sit-out seats ${tally.sitOutsSeen}, refusals ${JSON.stringify([...tally.refused])}`);
  }, 600_000);

  // App PR B Task 11 (ruling 334): c* = min(c, floor(n/4)). Where the session's court count is BELOW what the field fills (c < floor(n/4)),
  // c* is c, not floor(n/4): rows = c x R, the engine's own draw, and a time AND a court on every one.
  it.skipIf(!HAS_DB)("RB7-A9 americano: at fewer courts than the field fills, rows = c x R, each with a time and a court", async () => {
    // differential: PR A's pivot generator (before engine 12.0.0 the app picked the courts itself; the engine's draw is the oracle now).
    const { rounds } = pairKnobs("americano");
    const tally = { combos: 0, rows: 0 };
    const CASES = [
      { n: 8, c: 1 },
      { n: 12, c: 2 },
    ] as const;
    const indiv = OFFERED_PAIR_SPORTS.length;
    for (const sport of PAIR_SPORTS.filter((s) => !isRefused(s))) {
      for (const { n, c } of CASES) {
        tally.combos++;
        const { auth, divisionId } = await rig(sport, n, 0, { persons: true, config: sport.config });
        const { stage } = pairKnobs("americano");
        const [created] = await createStages(auth, divisionId, [{ ...stage, config: { ...stage.config, courtCount: c }, seq: 1 }] as CreateStages);
        expect(c, `premise: ${n} players, ${c} court(s): c < floor(n/4), so c* is not floor(n/4)`).toBeLessThan(Math.floor(n / 4));
        await generateStageFixtures(auth, created!.id);
        await place(auth, created!.id);
        const rows = await placedRows(created!.id);
        expect(rows.length, `${sport.key} n=${n} c=${c}: rows = the engine's own draw`).toBe(engineAmericanoRows(n, c, rounds));
        expect(rows.length, `${sport.key} n=${n} c=${c}: ruling 334, c* x R with c*=c`).toBe(c * rounds);
        for (const r of rows) expect([r.scheduled_at !== null, r.court_id !== null], `${sport.key} n=${n} c=${c} ${r.id}: a time AND a court`).toEqual([true, true]);
        tally.rows += rows.length;
      }
    }
    expect(tally.combos, "combos = offered sports x cases").toBe(indiv * CASES.length);
    expect(tally.rows, "rows checked").toBe(indiv * CASES.reduce((s, x) => s + x.c * rounds, 0));
  }, 600_000);

  // App PR B Task 8 (O6, O8, O9): a late arrival redraws the rounds with no started court IN PLACE. With 7 players and two courts the draw
  // seats ONE court a round (c* = 1); the eighth fills the second, so the redraw UPDATES each round's first court (id and slot kept) and
  // INSERTS its second, unslotted - the one row a second Auto-schedule must place.
  it.skipIf(!HAS_DB)("RB7-A9 americano: after a late-join redraw updated rows keep their slots; inserted rows are placed by a second Auto-schedule", async () => {
    // differential: PR A's pivot generator (it drew no redraw: a late arrival was seated in no round).
    const { courts, rounds } = pairKnobs("americano");
    const before = engineAmericanoRows(7, courts, rounds);
    const after = engineAmericanoRows(8, courts, rounds);
    expect([before, after], "the engine's draws: one court a round at 7, two at 8").toEqual([rounds, 2 * rounds]);
    const tally = { sports: 0, updated: 0, inserted: 0 };
    for (const sport of PAIR_SPORTS.filter((s) => !isRefused(s))) {
      const { auth, divisionId, create } = await build("americano", sport, 7);
      void divisionId;
      const [stage] = await create();
      await generateStageFixtures(auth, stage!.id);
      await place(auth, stage!.id);
      const placed = await placedRows(stage!.id);
      expect(placed.length, `${sport.key}: seven players, ${before} rows, all placed`).toBe(before);
      for (const r of placed) expect([r.scheduled_at !== null, r.court_id !== null], `${sport.key} ${r.id}: a time AND a court`).toEqual([true, true]);

      const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${auth.orgId}, ${"Late " + sport.key}, ${sql.json({})}) returning id`;
      await createEntrants(auth, divisionId, [{ kind: "individual", display_name: "Late eighth", members: [{ person_id: p!.id, is_captain: false, roles: [] }] }] as never);

      const redrawn = await placedRows(stage!.id);
      expect(redrawn.length, `${sport.key}: the redraw holds the engine's rows for eight`).toBe(after);
      const was = new Map(placed.map((r) => [r.id, `${r.scheduled_at?.toISOString()}|${r.court_id}`]));
      const kept = redrawn.filter((r) => was.has(r.id));
      const fresh = redrawn.filter((r) => !was.has(r.id));
      expect(kept.length, `${sport.key}: updated rows = the rows of the 7-draw`).toBe(before);
      expect(fresh.length, `${sport.key}: inserted rows = the engine's difference`).toBe(after - before);
      for (const r of kept) expect(`${r.scheduled_at?.toISOString()}|${r.court_id}`, `${sport.key} ${r.id}: an updated row keeps its slot`).toBe(was.get(r.id));
      for (const r of fresh) expect([r.scheduled_at, r.court_id], `${sport.key} ${r.id}: an inserted row is unslotted`).toEqual([null, null]);

      await place(auth, stage!.id); // the second Auto-schedule
      const final = await placedRows(stage!.id);
      expect(final.map((r) => r.id).sort(), `${sport.key}: the second Auto-schedule keeps the same rows`).toEqual(redrawn.map((r) => r.id).sort());
      for (const r of final) expect([r.scheduled_at !== null, r.court_id !== null], `${sport.key} ${r.id}: a time AND a court after the second Auto-schedule`).toEqual([true, true]);
      tally.sports++;
      tally.updated += kept.length;
      tally.inserted += fresh.length;
    }
    const indiv = PAIR_SPORTS.filter((s) => !isRefused(s)).length;
    expect(OFFERED_PAIR_SPORTS.length, "the offered set is non-empty").toBeGreaterThan(0);
    expect(tally, "anti-vacuity: every offered sport redrawn, rows counted").toEqual({ sports: indiv, updated: indiv * before, inserted: indiv * (after - before) });
    expect(tally.inserted, "some row was inserted").toBeGreaterThan(0);
  }, 600_000);

  it.skipIf(!HAS_DB)("RB7-M9 each press places its own round; no later round exists to place", async () => {
    const { courts } = pairKnobs("mexicano");
    const t = { combos: 0, presses: 0, pairs: 0, refused: new Map<string, number>() };
    for (const sport of PAIR_SPORTS) {
      for (const n of FIELDS) {
        t.combos++;
        const { auth, divisionId, create } = await build("mexicano", sport, n);
        if (isRefused(sport)) {
          expect((await refusalOf(create()))?.code, `${sport.key} n=${n}`).toBe(sport.refuses);
          bump(t.refused, sport.refuses!);
          continue;
        }
        const [stage] = await create();
        if (n < 4) {
          expect(await refusalOf(generateStageFixtures(auth, stage!.id)), `${sport.key} n=${n}`).toEqual({ code: "STAGE_NOT_READY", reason: "americano_too_few_players", players: n });
          bump(t.refused, TOO_FEW);
          continue;
        }
        const cStar = engineMexicanoCourts(n, courts, 1);
        expect(cStar, `${sport.key} n=${n}: drawMexicanoRound seats c* = min(c, floor(n/4)) courts`).toBe(courtsUsed(courts, n));
        expect(engineMexicanoCourts(n, courts, 2), `${sport.key} n=${n}: the engine's round 2 seats the same courts`).toBe(cStar);
        // Press 1: Generate draws round 1 only; BUILD + apply places it.
        await generateStageFixtures(auth, stage!.id);
        t.presses++;
        await place(auth, stage!.id);
        const one = await placedRows(stage!.id);
        expect(one.map((r) => r.round_no), `${sport.key} n=${n}: round 1 only, c* rows, no round-2 row`).toEqual(Array(cStar).fill(1));
        for (const r of one) expect([r.scheduled_at !== null, r.court_id !== null], `${sport.key} n=${n}: round 1 holds a time AND a court`).toEqual([true, true]);
        // A second press before round 1 is decided is refused by name and writes nothing (R27: a second call).
        expect((await refusalOf(drawNextMexicanoRound(auth, stage!.id)))?.code, "round 1 still open").toBe("MEXICANO_ROUND_OPEN");
        expect((await placedRows(stage!.id)).length, "the refused press wrote nothing").toBe(cStar);
        // Decide round 1: generic scores; any other sport cannot take a generic score, so each court is a walkover (terminal, Task 9).
        await startDivision(auth, divisionId);
        const afterStart = await placedRows(stage!.id);
        for (const f of (await fixturesOf(stage!.id)).filter((x) => x.round_no === 1)) {
          if (sport.key === "generic") await playGeneric(auth, f.id, 21, 15);
          else {
            const [p] = await sql<{ person_id: string }[]>`select person_id from entrant_members where entrant_id = ${f.home} limit 1`;
            await recordAmericanoNoShow(auth, f.id, [p!.person_id]);
          }
        }
        // Press 2: draw round 2, BUILD + apply places it; round 1 is untouched.
        expect((await drawNextMexicanoRound(auth, stage!.id)).created, `${sport.key} n=${n}: round 2 drawn`).toBe(cStar);
        t.presses++;
        await place(auth, stage!.id);
        const two = await placedRows(stage!.id);
        expect(two.map((r) => r.round_no).sort(), `${sport.key} n=${n}: c* rows in round 1, c* in round 2, no round 3`).toEqual([...Array(cStar).fill(1), ...Array(cStar).fill(2)]);
        for (const r of two.filter((x) => x.round_no === 2)) {
          expect([r.scheduled_at !== null, r.court_id !== null], `${sport.key} n=${n}: round 2 holds a time AND a court`).toEqual([true, true]);
          t.pairs++;
        }
        const before = new Map(afterStart.map((r) => [r.id, `${r.scheduled_at?.toISOString()}|${r.court_id}`]));
        for (const r of two.filter((x) => x.round_no === 1)) expect(`${r.scheduled_at?.toISOString()}|${r.court_id}`, `${sport.key} n=${n}: round 1 untouched by round 2's placement`).toBe(before.get(r.id));
      }
    }
    const indiv = PAIR_SPORTS.filter((s) => !isRefused(s)).length;
    expect(OFFERED_PAIR_SPORTS.map((x) => x.key), "the offered set includes generic").toContain("generic");
    const live = FIELDS.filter((n) => n >= 4).length;
    expect(t.combos, "combos asked").toBe(PAIR_SPORTS.length * FIELDS.length);
    expect(t.presses, "2 presses per (sport, field) that is drawn").toBe(2 * indiv * live);
    expect(t.pairs, "round-2 rows checked = sum of c* over drawn (sport, field)").toBe(indiv * FIELDS.reduce((s, n) => s + (n < 4 ? 0 : courtsUsed(courts, n)), 0));
    expect(t.pairs, "pairs checked").toBeGreaterThan(0);
    expect(t.refused.get(TOO_FEW), "field 3 refusals").toBe(indiv * (FIELDS.length - live));
    console.info(`pair sweep mexicano: sports ${OFFERED_PAIR_SPORTS.map((x) => x.key).join(",")}; ${t.combos} combos, ${t.presses} presses, ${t.pairs} round-2 rows, refusals ${JSON.stringify([...t.refused])}`);
  }, 600_000);
});

// Engine 6.0.1 (greedy honours rest before a fed bracket line): the cases the header above deferred. With a rest above 0
// and no placement service (greedy), BUILD used to start a fed line at its feeder's final whistle, so the verifier flagged it
// (`order_inside_feeder_rest`) and the seed dropped it: a knockout of 4 placed 2 of its 3 lines, a bracket of 8 placed 4 of 7.
// The expected count is the ENGINE's own bracket (`bracketFates`: lines it plays), never a typed 3 or 7.
describe.skipIf(!HAS_DB)("a knockout at a rest above 0 (engine 6.0.1): every line the engine plays is placed, fed lines included", () => {
  const REST = 30;
  for (const n of [4, 8]) {
    it(`n=${n} at rest ${REST}: every line placed with a time and a court, a fed line no earlier than its feeder's end plus the rest`, async () => {
      let swept = 0;
      for (const sport of SPORTS) {
        const { auth, divisionId } = await rig(sport, n, REST);
        const drafts = draftsFor("knockout", n, false);
        const stages = await createStages(auth, divisionId, drafts.map((d, i) => ({ ...d, seq: i + 1 })) as CreateStages);
        expect(stages.length, "one knockout stage").toBe(1);
        await generateStageFixtures(auth, stages[0]!.id);
        await place(auth, stages[0]!.id);
        const rows = await sql<(Row & { winner_to_fixture: string | null })[]>`
          select id, stage_id, round_no, ext_key, status, outcome, home_entrant_id, away_entrant_id, home_slot_label,
                 away_slot_label, scheduled_at, court_id, winner_to_fixture
            from fixtures where division_id = ${divisionId}`;
        const fates = bracketFates(engineBracket("knockout", n, {}));
        const played = [...fates.values()].filter((f) => f === "match").length;
        expect(played, `${sport.key}: the engine plays n-1 lines in a bracket of ${n}`).toBe(n - 1);
        const placed = rows.filter((r) => r.scheduled_at !== null && r.court_id !== null);
        expect(placed.length, `${sport.key} n=${n}: lines placed (of ${played} the engine plays)`).toBe(played);
        // The feeder floor, read off the saved rows: a fed line starts at or after its feeder's end + rest (match 30 + gap 0).
        const byId = new Map(rows.map((r) => [r.id, r]));
        let fed = 0;
        for (const f of rows) {
          if (f.winner_to_fixture === null) continue;
          const next = byId.get(f.winner_to_fixture)!;
          fed++;
          expect(next.scheduled_at!.getTime(), `${sport.key} n=${n}: ${next.ext_key} starts after ${f.ext_key} ends + rest`).toBeGreaterThanOrEqual(
            f.scheduled_at!.getTime() + (30 + REST) * 60_000,
          );
        }
        expect(fed, "anti-vacuity: feed edges checked").toBeGreaterThan(0);
        swept++;
      }
      expect(swept, "every picked sport swept").toBe(SPORTS.length);
    }, 300_000);
  }
});

// The oracle, without a database: the engine's brackets at the fields the rule names, against the rule's own arithmetic.
describe("the sweep's line-fate oracle (no database)", () => {
  const fatesAt = (k: number, thirdPlace = false) => bracketFates(engineBracket("knockout", k, { thirdPlace }));
  const count = (m: Map<string, LineFate>, fate: LineFate) => [...m.values()].filter((f) => f === fate).length;

  it("byes: a knockout of k pads to the next power of two P, and P - k lines are byes", () => {
    let asked = 0;
    for (let k = 2; k <= 33; k++) {
      expect(count(fatesAt(k), "bye"), `k=${k}`).toBe(2 ** Math.ceil(Math.log2(k)) - k);
      asked++;
    }
    expect(asked, "anti-vacuity").toBe(32);
  });

  it("a third-place match needs two real semi-finals (X-TP-5): 2 and 3 entrants are refused by the engine, 4 and 5 draw it as a match", () => {
    for (const k of [2, 3]) expect(() => fatesAt(k, true), `${k} entrants`).toThrow(/a third-place match needs two real semi-finals/);
    expect(fatesAt(4, true).get("se-3p")).toBe("match");
    expect(fatesAt(5, true).get("se-3p")).toBe("match"); // both semis are played (byes are round 1's)
    expect(count(fatesAt(4, true), "fated_bye") + count(fatesAt(5, true), "fated_bye"), "no fated third-place line is drawn any more").toBe(0);
    expect(count(fatesAt(8, true), "fated_bye") + count(fatesAt(8, true), "bye") + count(fatesAt(8, true), "dead")).toBe(0);
  });

  it("the empty bracket has no lines; a line fed by a dead line's winner is dead, by its loser dead too", () => {
    expect(bracketFates({ fixtures: [], rounds: 0 }).size).toBe(0);
    const fates = bracketFates({
      rounds: 2,
      fixtures: [
        { id: "a", round: 0, home: "x", award: "x" },
        { id: "b", round: 0, home: "y", award: "y" },
        { id: "c", round: 1, homeFrom: { fixtureId: "a", side: "loser" }, awayFrom: { fixtureId: "b", side: "loser" } },
        { id: "d", round: 2, homeFrom: { fixtureId: "c", side: "winner" }, awayFrom: { fixtureId: "a", side: "winner" } },
        { id: "e", round: 2, homeFrom: { fixtureId: "c", side: "loser" }, awayFrom: { fixtureId: "b", side: "winner" } },
      ],
    });
    expect(Object.fromEntries(fates)).toEqual({ a: "bye", b: "bye", c: "dead", d: "fated_bye", e: "fated_bye" });
  });

  it("the scope: every excluded key is a live template, the exclusion holds exactly its pinned count, the catalogue its pinned size", () => {
    for (const key of Object.keys(EXCLUDED)) {
      const t = STAGE_TEMPLATES.find((x) => x.key === key);
      expect(t, `${key} is a STAGE_TEMPLATES entry`).toBeDefined();
    }
    expect(Object.keys(EXCLUDED), "the excluded keys").toHaveLength(EXCLUDED_COUNT);
    expect(Object.keys(EXCLUDED), "no template is left out").toEqual([]);
    for (const key of PAIR_FORMATS) expect(STAGE_TEMPLATES.some((t) => t.key === key), `${key} is a live template, swept by the pair describes`).toBe(true);
    // The catalogue's size, as a literal (17; P1 G3 added groups_super_ko, swept): a template added or removed is a scope decision this
    // sweep must take, not one it absorbs into IN_SCOPE unseen. W5 T14 added group_only (a group stage drawn and placed like
    // groups_ko's first stage): IN SCOPE, so the sweep generates and places it at every field, sport and kind.
    expect(STAGE_TEMPLATES.map((t) => t.key), "the STAGE_TEMPLATES catalogue").toHaveLength(17);
    expect(IN_SCOPE, "group_only is swept").toContain("group_only");
    expect(IN_SCOPE, "groups_super_ko is swept").toContain("groups_super_ko");
    expect(IN_SCOPE, "ladder is swept (W7b T9)").toContain("ladder");
    // The whole catalogue but the two pair formats, which their own describes sweep: 17 - 2 (14 while the ladder was left out).
    expect(IN_SCOPE, "templates in scope").toHaveLength(15);
    expect(SPORTS.length, "two or more sports (one per declared default entrant kind)").toBeGreaterThanOrEqual(2);
    expect(new Set(SPORTS.map((s) => s.kind)).size, "the sports differ in entrant model").toBe(SPORTS.length);
  });
});
