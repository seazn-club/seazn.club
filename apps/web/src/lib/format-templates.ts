// One-click stage graphs (v8): shared by the division builder and the
// division Settings tab so "format" means the same thing in both places —
// League / Knockout / Groups + Knockout…, i.e. the stage structure.
// Match rules live in match-rules.tsx; this file is only the graph.
//
// F2 (unified progression field): `qualification` is gone — every template
// below emits `progression` (mirrors api-v1/schemas/stages.ts's ProgressionSchema
// field-for-field: sources[].take[]/placement/map?/timing). Collapse (owner
// ruling 4, F2 plan Decision 2): `topN: n` is now `rankRange{from:1,to:n}`;
// `losersOfRound` is now `roundLosers`.
//
// F3 (day-one fixtures, owner ruling R1 — supersedes F2 Decision 1 above):
// every progression-bearing writer here now sets `timing: "setup"`. The
// whole draw, final included, is generated with placeholder
// home/away_slot_label the moment the division is created
// (generateProgressionSetupFixtures, usecases/stages/setup-fixtures.ts) — the picker no longer
// waits for the source stage to complete before a later stage's fixtures
// exist. `stages-panel.tsx`'s ad-hoc AddStageForm saves "setup" after a
// group, league or Swiss stage and "on_complete" after a bracket
// (`addStageTiming`, P1 group 3); the seed scripts still write "on_complete"
// (R4 scoped that flip to this file plus config/format-gallery.tsx's
// cannedStages).
//
// `take`'s element type reuses the engine's own TakeRule (rather than a
// hand-rolled `unknown[]`/`{kind:string}[]` restated here) so this file and
// detectTemplate's own parameter type below can't drift apart. api-v1/
// schemas/stages.ts's zod TakeRuleSchema is tied to the same TakeRule at compile
// time (ruling 55); take-rule-schema.test.ts parses these templates' rules.
//
// F3 Task 6 (i18n): this array used to carry its own English `label`/`help`
// strings. Both render to organisers (division-builder.tsx's picker cards,
// division-settings.tsx's format <select>), so they now live in the
// dictionaries as `format.template.<key>.label` / `.help` (see
// dictionaries/en/ui.json), read via useMsg() at both call sites. The fields
// were REMOVED here rather than kept-and-ignored: a grep of every reader
// (division-builder.tsx, division-settings.tsx, format-templates.test.ts,
// format-catalogue.test.ts) turned up nothing else that touched `.label`/
// `.help` on these objects, so a dead English copy sitting unrendered next
// to the real dictionary source was pure drift risk with no offsetting
// benefit. format-templates.test.ts's dictionary-coverage test is the
// regression net that replaces the old "has a label/help" field check.
import type { TakeRule } from "@seazn/engine/competition";
// A relative `.ts` import, never `@/`: tools/matrix loads this file under plain node (catalogue.ts), and the rule file
// imports nothing, so node can follow it (tools/matrix/__tests__/boundary.test.ts pins both).
import { entrantKindsRefuseStageKind, sportRefusesStageKind } from "./chess-individual-only-rule.ts";
import { SUPER_GROUPS_BOUNDS } from "./format-bounds.ts";

export type StandingsCarry = "none" | "points" | "full";

export interface StageDraft {
  kind: string;
  name: string;
  config: Record<string, unknown>;
  progression: {
    sources: { stage: "previous"; take: TakeRule[] }[];
    placement: "rank_order" | "snake" | "seeded_map";
    map?: { slot: string; source: string }[];
    timing: "setup" | "on_complete";
    carry?: StandingsCarry;
  } | null;
}

export interface TemplateKnobs {
  /** How many advance to stage 2 (finals/knockout templates). */
  qualified: number;
  swissRounds: number;
  poolCount: number;
  legs: number;
  /** groups_super_ko only: the field its groups are sized from (`superGroupsPools`). Absent, the catalog template's own four. */
  entrants?: number;
  /** groups_super_ko only: the group count typed in the Pools box, or the one the division has, which stands over the field's. */
  superGroups?: number | null;
  /** groups_super_ko only: the draw the division already has (the Format dialog), which stands over the template's. */
  storedDraw?: SuperGroupsDraw | null;
}

/** A super groups stage's draw as a division stores it, and the first groups it was made over. */
export type SuperGroupsDraw = Pick<NonNullable<StageDraft["progression"]>, "placement" | "map"> & { groups: number };

/** Groups → Super groups → Knockout needs three groups of about four: the fewest entrants it is offered for. */
export const GROUPS_SUPER_KO_MIN_ENTRANTS = 12;

/** The groups of about four a field of `entrants` takes: never fewer than three, never past the pool ceiling. Unknown (no plan,
 *  or nobody signed up yet) is the catalog template's own four (16 entrants). */
export function superGroupsPools(entrants: number | undefined): number {
  if (entrants === undefined || entrants < 2) return 4;
  return Math.min(SUPER_GROUPS_BOUNDS.max, Math.max(SUPER_GROUPS_BOUNDS.min, Math.round(entrants / 4)));
}

/** Groups → Super groups' draw, as a `seeded_map` for the super groups' stage (the top 2 of `groups` first groups into two pools):
 *  group `g`'s winner takes super group `g mod 2` and its runner-up the other, so no super group holds two from one first group, at
 *  any group count. The seats are the ones the seeded snake (`snakeDistribute`) deals into two pools - 1, 4, 5, 8, ... into the
 *  first and 2, 3, 6, 7, ... into the second - and winners take the earlier ones. */
export function superGroupsDraw(groups: number): { slot: string; source: string }[] {
  const pools: [string[], string[]] = [[], []];
  for (const rank of [1, 2]) {
    for (let g = 0; g < groups; g++) pools[(g + rank - 1) % 2]!.push(`${String.fromCharCode(65 + g)}${rank}`);
  }
  const taken = [0, 0];
  return Array.from({ length: groups * 2 }, (_, seat) => {
    const pool = seat % 4 === 0 || seat % 4 === 3 ? 0 : 1;
    return { slot: String(seat + 1), source: pools[pool]![taken[pool]!++]! };
  });
}

/** The builder's split of a qualifier count over pools: `q = pools * n + r` - the top `n` of EVERY pool, then `r` more from the next
 *  place. ONE function for every door that turns a count into a per-group take: the division builder's Groups + Knockout (below) and the
 *  Add stage form after a group stage (components/v2/stages-panel.tsx), so the two say the same thing for the same count. */
export function splitQualifiers(q: number, poolCount: number): { n: number; r: number } {
  const n = Math.floor(q / poolCount);
  return { n, r: q - n * poolCount };
}

/** The take for `q` qualifiers out of `poolCount` pools (`splitQualifiers`): `topNPerGroup{n}`, then `bestNth{n+1, r}` for the
 *  remainder. See the groups_ko template below for why each piece is what it is. */
export function groupsKoTake(q: number, poolCount: number): TakeRule[] {
  // n === 0 (q < poolCount) collapses to a no-op topNPerGroup(0) — the
  // engine's expandOne loops `wave <= rule.n`, so n=0 contributes zero
  // pots — so it's omitted here, and the whole take becomes
  // bestNth(nth:1, count:q): the best q pool-winners by cross-pool
  // rank, i.e. "topNPerGroup 1" (every pool's winner) truncated to q.
  // Reachable from EITHER the Settings tab's free 2-32 qualified input
  // (division-settings.tsx) OR the builder's own dropdown (qualified 2,
  // pools >= 3, division-builder.tsx) — not the Settings tab alone.
  const { n, r } = splitQualifiers(q, poolCount);
  const take: TakeRule[] = [];
  if (n > 0) take.push({ kind: "topNPerGroup", n });
  // normaliseUnequalPools:true is accepted and ignored (ruling 286, engine 10;
  // W5 app PR B T4, K20). Pools are built by snakeDistribute
  // (usecases/stages/generators.ts), which leaves unequal sizes whenever the
  // entrants don't divide by poolCount - the common case. Since ruling 286
  // the engine ALWAYS compares a best-Nth across unequal pools on the
  // smallest SUPPLYING pool's matches (k = effective size - that minimum,
  // each larger pool's bottom k results left out; RB5-U1/U8), whatever the
  // flag says; it is still stamped so a stored config reads the same before
  // and after the bump. SEEDING_BESTNTH_UNEQUAL_POOLS is no longer thrown.
  //
  // A pool SHORTER than nth (= n+1) is no hazard either: it supplies no
  // candidate and is left out of the comparison (RB5-U7). Only a best-Nth
  // that NO pool supplies is refused, by name: SEEDING_BESTNTH_NO_SUPPLIER
  // (stored-progression.ts `bestNthRefusal`), and the builder's cut gate
  // (field-cut-gate.ts `potSupply`) refuses it before Start.
  if (r > 0) take.push({ kind: "bestNth", nth: n + 1, count: r, normaliseUnequalPools: true });
  return take;
}

export const STAGE_TEMPLATES: {
  key: string;
  build: (knobs: TemplateKnobs) => StageDraft[];
}[] = [
  {
    key: "league",
    build: () => [{ kind: "league", name: "League", config: { legs: 1 }, progression: null }],
  },
  {
    key: "league_ko",
    build: ({ qualified: q }) => [
      { kind: "league", name: "League", config: { legs: 1 }, progression: null },
      { kind: "knockout", name: "Finals", config: {}, progression: {
        sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: q }] }],
        placement: "rank_order",
        timing: "setup",
      } },
    ],
  },
  {
    key: "groups_ko",
    build: ({ qualified: q, poolCount }) => {
      // Cross-pool draw (owner ruling R5): take the top `n` finisher from
      // EVERY pool, plus a `bestNth` remainder for the qualifier count that
      // doesn't divide evenly across pools. topNPerGroup already expands
      // wave-major (every pool's winner, then every pool's runner-up, …).
      //
      // Placement is `rank_order`, NOT `snake` (owner ruling 13, found by
      // review before it shipped — F3 programme index). `snake` is chosen
      // by the TARGET stage's kind, not the source's: it is only ever right
      // for a GROUP target, where reversing alternate wave-major pots
      // distributes strength across pools. This template's target is a
      // KNOCKOUT, which must not reverse — generateSingleElim's
      // seedPositions fold (scheduling/bracket.ts:52-63, used at :156-163)
      // pairs seed i against seed N+1-i, so snake's reversal would put seed
      // N/2+1 (a pool's OWN runner-up) opposite seed N/2 (that same pool's
      // winner) in round 1: every pool replaying its own final. Plain
      // rank_order over the same wave-major pots pairs each pool's winner
      // against a DIFFERENT pool's runner-up instead — see
      // format-templates.test.ts's "round 1 never pairs a group against
      // itself" for the worked example. Replaces the old hand-rolled
      // `picks` interleave, which hardcoded pools "A"/"B" and silently
      // produced zero qualifiers from any pool beyond the second.
      //
      const take = groupsKoTake(q, poolCount);
      return [
        {
          kind: "group",
          name: "Group stage",
          config: { legs: 1, pools: { count: poolCount } },
          progression: null,
        },
        {
          kind: "knockout",
          name: "Knockout",
          config: {},
          progression: {
            sources: [{ stage: "previous", take }],
            placement: "rank_order",
            timing: "setup",
          },
        },
      ];
    },
  },
  {
    // W5 T14 (X-BD-2, RB5-S1; NEW-W1d-5): pools, each a round robin, and the pool tables are the result - groups_ko's first stage
    // alone. No progression, so no second stage, no Top N and no carry: the knobs are Pools and Legs (buildTemplateStages stamps both
    // on every group stage). The stage is groups_ko's own, so the two formats draw a pool identically.
    key: "group_only",
    build: ({ poolCount }) => [
      { kind: "group", name: "Group stage", config: { legs: 1, pools: { count: poolCount } }, progression: null },
    ],
  },
  {
    // P1 G3: groups of about four, the top 2 of each into two super groups, the top 2 of each super group into semi-finals and a
    // final - server/templates/catalog/super-groups.json's shape, for any sport (t20-super8 is the same shape with four groups). The
    // group count follows the field until the organiser types one (`superGroups`); `poolCount` is the other formats' knob.
    key: "groups_super_ko",
    build: ({ entrants, superGroups, storedDraw }) => {
      const groups = superGroups ?? superGroupsPools(entrants);
      // A division's own draw stands, so a Format Save never moves its qualifiers. A map names the groups it was made for: it is
      // kept at that count only, and drawn again at any other.
      const kept = storedDraw && (storedDraw.placement !== "seeded_map" || storedDraw.groups === groups) ? storedDraw : null;
      const draw = kept
        ? { placement: kept.placement, ...(kept.map ? { map: kept.map } : {}) }
        : { placement: "seeded_map" as const, map: superGroupsDraw(groups) };
      return [
        { kind: "group", name: "Group stage", config: { legs: 1, pools: { count: groups } }, progression: null },
        { kind: "group", name: "Super groups", config: { legs: 1, pools: { count: 2 } }, progression: {
          sources: [{ stage: "previous", take: [{ kind: "topNPerGroup", n: 2 }] }],
          ...draw,
          timing: "setup",
        } },
        { kind: "knockout", name: "Knockout", config: {}, progression: {
          sources: [{ stage: "previous", take: [{ kind: "topNPerGroup", n: 2 }] }],
          placement: "rank_order",
          timing: "setup",
        } },
      ];
    },
  },
  {
    key: "group_stepladder",
    build: ({ qualified: q }) => [
      { kind: "league", name: "League", config: { legs: 1 }, progression: null },
      { kind: "stepladder", name: "Stepladder finals", config: {}, progression: {
        sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: q }] }],
        placement: "rank_order",
        timing: "setup",
      } },
    ],
  },
  {
    key: "group_playoffs",
    build: () => [
      { kind: "league", name: "League", config: { legs: 1 }, progression: null },
      { kind: "page_playoff", name: "Playoffs", config: {}, progression: {
        sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 4 }] }],
        placement: "rank_order",
        timing: "setup",
      } },
    ],
  },
  {
    key: "swiss",
    build: () => [
      { kind: "swiss", name: "Swiss", config: { rounds: 5 }, progression: null },
    ],
  },
  {
    // Swiss Playoff. Composes two EXISTING stage kinds — no engine change.
    //
    // The swiss stage asks for `pairing: "rank_adjacent"` (the engine's
    // Hammes preset, scheduling/swiss.ts): after each round the standings are
    // re-ranked by the division's OWN tiebreaker cascade and neighbours meet,
    // rather than the top half folding onto the bottom half.
    //
    // The organiser sets `rounds` via the same knob as plain swiss
    // (buildTemplateStages stamps knobs.swissRounds on every swiss draft).
    //
    // The finals half is byte-for-byte group_playoffs' — the fixed four-team
    // Page playoff, rankRange(1,4)/rank_order/setup — so the two formats
    // cannot drift onto different playoff draws.
    key: "swiss_playoff",
    build: () => [
      { kind: "swiss", name: "Swiss", config: { pairing: "rank_adjacent" }, progression: null },
      { kind: "page_playoff", name: "Playoffs", config: {}, progression: {
        sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 4 }] }],
        placement: "rank_order",
        timing: "setup",
      } },
    ],
  },
  {
    // Swiss Knockout — the second composite off the same swiss qualifying.
    // Stage 1 is byte-for-byte swiss_playoff's; the finals half is the PLAIN
    // knockout kind instead of the fixed four-team Page playoff, so the
    // bracket size is the organiser's own Top N rather than a constant.
    //
    // That is the only real difference, and it is why this one is NOT Pro:
    // `swiss` and `knockout` are both free kinds (usecases/format-gates.ts
    // gates `double_elim`/`page_playoff` only), exactly like league_ko.
    //
    // The bracket handles any N >= 2 — scheduling/bracket.ts pads to
    // nextPowerOfTwo(N) and awards the spare lines to the top seeds — so an
    // odd Top N is a supported shape, not an error. N=3 is one bye (seed 1)
    // plus a seed2-v-seed3 semifinal; N=4 is TWO rounds (semis + final), not
    // three — there is no quarterfinal below a field of five.
    key: "swiss_knockout",
    build: ({ qualified: q }) => [
      { kind: "swiss", name: "Swiss", config: { pairing: "rank_adjacent" }, progression: null },
      { kind: "knockout", name: "Knockout", config: {}, progression: {
        sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: q }] }],
        placement: "rank_order",
        timing: "setup",
      } },
    ],
  },
  {
    key: "knockout",
    build: () => [{ kind: "knockout", name: "Knockout", config: {}, progression: null }],
  },
  {
    key: "double_elim",
    build: () => [
      // W6 app PR B Task 9 (X-DE-9, ruling 293): a new double elimination opens at "Reset if needed" - the grand-final reset is on by default.
      // Written here (and by the server's create door for a body that omits it), never inferred when a stage is read: a stage stored without the
      // key stays a single match.
      { kind: "double_elim", name: "Double elimination", config: { bracketReset: true }, progression: null },
    ],
  },
  {
    key: "americano",
    build: () => [
      { kind: "americano", name: "Americano", config: { mode: "americano", courtCount: 2, rounds: 7 }, progression: null },
    ],
  },
  {
    key: "mexicano",
    build: () => [
      { kind: "americano", name: "Mexicano", config: { mode: "mexicano", courtCount: 2, rounds: 7 }, progression: null },
    ],
  },
  {
    key: "ladder",
    build: () => [
      // No limit is named: a ladder that sets none plays by lib/ladder/settings.ts, and the Format dialog sends this draft over a ladder
      // whose organiser may have set their own.
      { kind: "ladder", name: "Ladder", config: {}, progression: null },
    ],
  },
  {
    key: "ko_plate",
    // X-PL-6: the plate takes EVERY first-match loss — no count, `qualified` is ignored (PL-1: a hidden Top 4 dropped
    // first losses above 12 entrants).
    build: () => [
      { kind: "knockout", name: "Main draw", config: {}, progression: null },
      {
        kind: "knockout",
        name: "Plate",
        config: {},
        progression: {
          sources: [{ stage: "previous", take: [{ kind: "firstLosses" }] }],
          placement: "rank_order",
          timing: "setup",
        },
      },
    ],
  },
  {
    key: "qualifying_main",
    build: ({ qualified: q }) => [
      { kind: "knockout", name: "Qualifying", config: {}, progression: null },
      { kind: "knockout", name: "Main draw", config: {}, progression: {
        sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: q }] }],
        placement: "rank_order",
        timing: "setup",
      } },
    ],
  },
];

/** The knobs a template is built at when only its stage KINDS are read: the kinds do not depend on the knobs. */
const KIND_PROBE_KNOBS: TemplateKnobs = { qualified: 4, swissRounds: 5, poolCount: 2, legs: 1 };

/** The templates the division builder and the Settings format select OFFER for a sport, in STAGE_TEMPLATES order: a
 *  template any of whose stages is a kind the sport refuses - by KEY (chess is individual-only, owner ruling 2026-10-26,
 *  follow-up to #1027: americano and mexicano mint pair entrants, so chess is offered neither) or by its ENGINE entrant
 *  model (Match Day C9 fix round 1, review I5; round 3: a pair-minting stage needs individual players,
 *  PAIR_MINTING_NEEDS_KINDS, so `entrantKinds` lacking them - the team sports, volleyball, a Pairs or Teams division -
 *  is offered neither format either).
 *  `entrantKinds` is the sport's own declaration (`effectiveEntrantModel(module.entrantModel, null).kinds`), required so
 *  no caller can forget it. The refusal is read off each template's OWN stage graph, never a list of keys, so a later
 *  template carrying such a stage is left out too. `current` (Settings: the structure the division already plays) is
 *  kept either way, so a division stored before a ruling still shows what it is. Re-applying a kind refused by KEY is
 *  refused by the server (pair-format-refusal.ts `refusePairFormatOf`, asked at every stage writer). */
export function templatesForSport(
  sportKey: string | null | undefined,
  entrantKinds: readonly string[],
  current: string | null = null,
): typeof STAGE_TEMPLATES {
  return STAGE_TEMPLATES.filter(
    (t) =>
      t.key === current ||
      !t.build(KIND_PROBE_KNOBS).some((s) => sportRefusesStageKind(sportKey, s.kind) || entrantKindsRefuseStageKind(entrantKinds, s.kind)),
  );
}

/** Clamps a knob (poolCount, qualified) into [min,max] — called at both UI
 *  call sites (division-builder.tsx, division-settings.tsx) right before
 *  buildTemplateStages, not on every keystroke. A `<input type="number"
 *  min={2}>`'s HTML `min` does NOT stop a CLEARED field from reading as
 *  `Number("") === 0`: with poolCount:0, groups_ko's `Math.floor(q/poolCount)`
 *  mints `n:Infinity` (serialises over the wire as `n:null` — Infinity has no
 *  JSON form) and `r` becomes `q - Infinity*0 = q - NaN = NaN`, so the
 *  organiser gets a raw schema 422 instead of a knob validation message
 *  (round-4 review, B). `buildTemplateStages` itself stays trusting — its
 *  `TemplateKnobs` type already promises real numbers — this is the guard at
 *  the boundary where untrusted `Number(e.target.value)` input actually
 *  enters. Non-finite (0 from a cleared field, NaN from a bad read) clamps to
 *  `min`, same as any other out-of-range value. */
export function clampKnob(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** True when a one-click template includes at least one progression-bearing stage. */
export function templateHasProgression(templateKey: string): boolean {
  const t = STAGE_TEMPLATES.find((s) => s.key === templateKey);
  if (!t) return false;
  return t.build({ qualified: 4, swissRounds: 5, poolCount: 2, legs: 1 }).some((s) => s.progression !== null);
}

/** Bake the organiser's carry choice onto every progression-bearing stage draft. */
export function applyStandingsCarry(stages: StageDraft[], carry: StandingsCarry): StageDraft[] {
  if (carry === "none") return stages;
  return stages.map((s) =>
    s.progression ? { ...s, progression: { ...s.progression, carry } } : s,
  );
}

/** Template + knob values → the stage specs the API accepts. */
export function buildTemplateStages(templateKey: string, knobs: TemplateKnobs): StageDraft[] {
  const t = STAGE_TEMPLATES.find((s) => s.key === templateKey) ?? STAGE_TEMPLATES[0]!;
  return t.build(knobs).map((d) => {
    const config = { ...d.config };
    // Every swiss stage — plain, Playoff, Knockout — carries the organiser's
    // chosen round budget. startDivision refuses a swiss stage without one.
    if (d.kind === "swiss") config.rounds = knobs.swissRounds;
    if (d.kind === "league" || d.kind === "group") config.legs = knobs.legs;
    return { ...d, config };
  });
}

/** Groups → Super groups → Knockout, as the builder and the catalog's super-groups and t20-super8 build it: three or more groups
 *  feed two super groups, the top 2 of each group; the top 2 of each super group feed the knockout. Any other cut is custom. */
function isSuperGroupsShape(stages: { config?: Record<string, unknown> | null; progression?: StageDraft["progression"] }[]): boolean {
  const poolsOf = (at: number) => (stages[at]?.config as { pools?: { count?: unknown } } | null | undefined)?.pools?.count;
  const takesTopTwo = (at: number) => {
    const sources = stages[at]?.progression?.sources;
    const take = sources?.[0]?.take;
    return sources?.length === 1 && take?.length === 1 && take[0]!.kind === "topNPerGroup" && take[0]!.n === 2;
  };
  const groups = poolsOf(0);
  return stages[0]?.progression == null && typeof groups === "number" && groups >= 3 && poolsOf(1) === 2 && takesTopTwo(1) && takesTopTwo(2);
}

/** Best-effort reverse map: existing stages → template key (null = custom). */
export function detectTemplate(
  stages: {
    kind: string;
    config?: Record<string, unknown> | null;
    // Reuses StageDraft's own progression shape rather than a second
    // hand-rolled partial (was `{ sources: { take: { kind: string }[] }[] }`)
    // — that partial drifting one level behind StageDraft's real shape (no
    // `stage`, then no `placement`/`timing`) is what made every
    // buildTemplateStages() round-trip below fail to typecheck.
    progression?: StageDraft["progression"];
  }[],
): string | null {
  const kinds = stages.map((s) => s.kind).join("+");
  // Any leg count (the stage schema takes 1-8, RB5-G1) is a league: there is no template of its own for three legs
  // (owner ruling 287). The count is the stage's own knob and reads back from `config.legs`.
  if (kinds === "league") return "league";
  if (kinds === "league+knockout") return "league_ko";
  if (kinds === "group+knockout") return "groups_ko";
  // A lone group stage is group_only - unless it carries a progression: it has nothing to progress from, so that is a custom graph
  // (re-applying group_only would drop it). Pools and legs are the stage's own knobs, whatever their value.
  if (kinds === "group") return stages[0]?.progression == null ? "group_only" : null;
  if (kinds === "group+group+knockout") return isSuperGroupsShape(stages) ? "groups_super_ko" : null;
  if (kinds === "league+stepladder") return "group_stepladder";
  if (kinds === "league+page_playoff") return "group_playoffs";
  if (kinds === "swiss") return "swiss";
  if (kinds === "swiss+page_playoff") return "swiss_playoff";
  if (kinds === "swiss+knockout") return "swiss_knockout";
  if (kinds === "knockout") return "knockout";
  if (kinds === "double_elim") return "double_elim";
  if (kinds === "knockout+knockout") {
    // Same kind sequence, disambiguated by the second stage's progression
    // take-rule kind — roundLosers (KO+Plate) vs rankRange (Qualifying+Main
    // draw). F2: was losersOfRound/topN key-presence on `.qualification`.
    const take = stages[1]?.progression?.sources[0]?.take ?? [];
    // `roundLosers` is the legacy shape a stored (seated/played) plate keeps; `firstLosses` is what the template writes.
    if (take.some((t) => t.kind === "firstLosses" || t.kind === "roundLosers")) return "ko_plate";
    if (take.some((t) => t.kind === "rankRange")) return "qualifying_main";
    return null;
  }
  if (kinds === "americano") {
    const mode = (stages[0]?.config as { mode?: string } | undefined)?.mode;
    return mode === "mexicano" ? "mexicano" : "americano";
  }
  if (kinds === "ladder") return "ladder";
  return null;
}
