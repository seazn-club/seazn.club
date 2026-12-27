// W2c Task 17 (review I9) - the decisions the stage format row makes, as pure functions with unit killers
// (`__tests__/stage-row-model.test.ts`). The row itself (`stages-panel.tsx`) renders what these answer; a test that
// needed a browser to reach one of these would be a Playwright-only witness, and `scripts/mutate.ts` has no Playwright
// mode.
//
// Client-safe like `lib/match-rules/**`: no "use client", no JSX, no `@/server` import except the one pure reader
// `server/public-site/describe-rules.ts` exports for exactly this (`deciderIsOn`: the public line and this editor read
// whether a decider is on through ONE table, so they cannot disagree).
import type { StageKind } from "@seazn/engine/core";
import {
  SHARE_NEEDS_DRAWN_GAME,
  SHARE_NEEDS_DRAWS,
  bracketMayEndLevel,
  deciderKeysFor,
  type AnySportModule,
} from "@seazn/engine/sport";
import { extraGamesOf, type ExtraGamesSetting } from "@/lib/extra-games";
import { alignBestOfOnePoints, buildRuleOverride, showsOnePointsField, type RuleField } from "@/lib/match-rules";
import { BEST_OF_ONE_PAIR } from "@/lib/match-rules/best-of-one";
import { needsAWinner } from "@/lib/level-result-rule";
import type { MessageKey } from "@/lib/messages";
import { chessPlaysOnline } from "@/lib/online-time-control";
import { moduleFor, stageFieldsFor } from "@/lib/rule-scope";
import { liveStageCfg, offByFalse, stagePresetFor } from "@/lib/stage-decider-off";
import { deciderIsOn, describeAbandon, describeDeciders, describeMatchRules, detailHostIsOn } from "@/server/public-site/describe-rules";
import type { RulesClause } from "@/lib/rules-line";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const topOf = (path: string): string => path.split(".")[0]!;

// ---------------------------------------------------------------------------
// Which fields the row shows, and in which section.
// ---------------------------------------------------------------------------

/** The stage row's fields for this sport, stage kind and variant (wraps Task 5's `stageFieldsFor`): every curated field
 *  whose every key the engine declares as a stage or match key. Every sport has a row since Task 17. */
export function stageFieldsShown(module: AnySportModule, kind: StageKind, variant: string | null): readonly RuleField[] {
  return stageFieldsFor({ module, stageKind: kind, variant });
}

export type StageSectionId = "format" | "deciders" | "abandon";
export interface StageSection {
  readonly id: StageSectionId;
  readonly fields: readonly RuleField[];
}

/**
 * The shown fields in the row's sections, in the order they appear: Match format, Deciders, If abandoned (Points is the
 * stage points screen's, Task 18). A field is the abandon section's when it edits `abandonPolicy`, a DECIDER's when
 * every key it edits is a decider the engine declares for this stage or a detail of one (`detailOf`: the kicks
 * of a shoot-out, the minutes of an overtime; not a detail of a switch that is no decider), else the format's. Read from the engine's `ruleKeys`, never a list of
 * field names. A section no field falls in is absent, not empty.
 */
export function stageSections(module: AnySportModule, kind: StageKind, variant: string | null): StageSection[] {
  const deciders = new Set(deciderKeysFor(module, kind, variant).map(topOf));
  // A DETAIL OF A DECIDER sits with the deciders; a detail of a switch that is no decider (cricket's result floor under DLS)
  // stays with the match format, beside the switch that holds it: nothing there is being decided.
  const facts = module.ruleKeys ?? {};
  const bounded = new Set(
    Object.entries(facts)
      .filter(([, fact]) => fact.detailOf !== undefined && facts[fact.detailOf]?.decider === true)
      .map(([key]) => topOf(key)),
  );
  const sectionOf = (f: RuleField): StageSectionId => {
    const tops = f.edits.map(topOf);
    if (tops.every((t) => t === "abandonPolicy")) return "abandon";
    if (tops.every((t) => deciders.has(t) || bounded.has(t))) return "deciders";
    return "format";
  };
  const shown = stageFieldsShown(module, kind, variant);
  return (["format", "deciders", "abandon"] as const)
    .map((id) => ({ id, fields: shown.filter((f) => sectionOf(f) === id) }))
    .filter((s) => s.fields.length > 0);
}

/**
 * The decider a field is a DETAIL of (the kicks of a shoot-out, the minutes of an overtime), as the engine declares it
 * (`RuleKeyFact.detailOf`): every key the field edits must name the SAME decider. Null for any other field, including one
 * that edits a decider's own key (a switch is not a detail) and one the engine declares nothing for.
 */
export function deciderOfDetail(module: AnySportModule, field: RuleField): string | null {
  const facts = module.ruleKeys ?? {};
  let owner: string | null = null;
  for (const key of field.edits) {
    const of = Object.hasOwn(facts, key) ? facts[key]!.detailOf : undefined;
    if (of === undefined || (owner !== null && owner !== of)) return null;
    owner = of;
  }
  return owner;
}

/**
 * Review M-4: a detail whose decider is OFF in the resolved cfg means nothing there, and for the period sports a save
 * drops it silently (switching the shoot-out off writes `shootout: null`, taking its kicks with it). The row holds such a
 * field instead. Read through `detailHostIsOn` (a decider through `deciderIsOn`, the public line's own table, so the editor
 * and the line agree on "off"; a switch such as cricket's DLS, which holds the result floor, through its own table); a cfg
 * the schema refuses (null) holds nothing, and a host no table knows is never read as off.
 */
export function detailIsInert(module: AnySportModule, field: RuleField, resolved: Record<string, unknown> | null): boolean {
  const host = deciderOfDetail(module, field);
  return host !== null && resolved !== null && !detailHostIsOn(module, host, resolved);
}

// ---------------------------------------------------------------------------
// Extra games after a draw (owner, 2026-12-22): an online chess knockout.
// ---------------------------------------------------------------------------

/**
 * The setting an online chess knockout's card shows, or null for a stage that has none: any other sport, an over-the-board division, and a kind
 * that may end level (a league, a Swiss: a draw there is a result, so no extra game could ever follow it). `config` is the stage's config or
 * the form's values; both name it `extraGames`. A stage from before the setting has no such key and plays no extra game: "none", the organiser
 * decides. The same stages as the server's `takesExtraGames` (stage-rules-merge.ts, server-only), which refuses the setting anywhere else.
 */
export function stageExtraGames(sportKey: string, kind: StageKind, divisionConfig: unknown, config: unknown): ExtraGamesSetting | null {
  return chessPlaysOnline(sportKey, divisionConfig) && needsAWinner(kind) ? (extraGamesOf(config) ?? "none") : null;
}

/** Each setting's words. */
export const EXTRA_GAMES_KEYS = {
  two: "stages.extraGames.two",
  one: "stages.extraGames.one",
  none: "stages.extraGames.none",
} as const satisfies Record<ExtraGamesSetting, MessageKey>;

/** The setting in the card's one-line summary: "Extra games after a draw (One game: 3+2)". Its words are the console's, not the public line's. */
export function extraGamesText(setting: ExtraGamesSetting, msg: (key: MessageKey) => string): string {
  return `${msg("stages.extraGames.label")} (${msg(EXTRA_GAMES_KEYS[setting])})`;
}

// ---------------------------------------------------------------------------
// The collapsed row's chips (review I-1).
// ---------------------------------------------------------------------------

/**
 * A stage's format as clauses: what it plays, and how a tied match ends for its kind. `extraGames` is the stage's setting (`stageExtraGames`):
 * with one, the tie-break games are left out, because the online stage plays its extra games and no rung list - the caller says the setting
 * itself (`extraGamesText`).
 */
export function stageFormatClauses(
  sportKey: string,
  module: AnySportModule,
  kind: StageKind,
  resolved: Record<string, unknown> | null,
  extraGames: ExtraGamesSetting | null,
): RulesClause[] {
  return [...(describeMatchRules(sportKey, module, resolved) ?? []), ...(extraGames === null ? describeDeciders(module, kind, resolved) : [])];
}

/**
 * The EFFECTIVE format of a stage as clauses, for the collapsed row's chips: what the stage plays under its division and
 * its own rules (`resolvedStageCfg`), worded by the public line's own describers - the format (`describeMatchRules`),
 * how a tied match ends (`describeDeciders`, for this `kind`) and the abandon policy (`describeAbandon`) - so the row and
 * the public pages can never word one format two ways. The abandon clause is always said here (the public line says it only
 * where the stage changed it), because the row is where the organiser reads what happens. Nothing for a cfg the schema
 * refuses, and nothing a describer has no words for: no table of clauses is kept here.
 */
export function stageSummaryClauses(
  sportKey: string,
  module: AnySportModule,
  kind: StageKind,
  resolved: Record<string, unknown> | null,
  extraGames: ExtraGamesSetting | null = null,
): RulesClause[] {
  // A cfg the schema refuses (null) says nothing: every describer parses what it is given and answers empty for a refusal,
  // so no guard of its own is kept here (pinned: "a refused cfg says nothing").
  return [...stageFormatClauses(sportKey, module, kind, resolved, extraGames), ...describeAbandon(module, resolved)];
}

/**
 * Match Day C2: the DIVISION's format as clauses, for the Division rules strip's read-only Match format (a viewer, or a
 * division whose every rule a started stage locks). The same describers as a stage's chips, less the deciders: how a tied
 * match ends is a stage's question (it depends on the stage kind), so the division says only its format and its abandon
 * policy. Nothing for a cfg the schema refuses.
 */
export function divisionSummaryClauses(sportKey: string, module: AnySportModule, divisionConfig: Record<string, unknown>): RulesClause[] {
  const parsed = module.configSchema.safeParse(divisionConfig);
  const resolved = parsed.success ? (parsed.data as Record<string, unknown>) : null;
  return [...(describeMatchRules(sportKey, module, resolved) ?? []), ...describeAbandon(module, resolved)];
}

/**
 * Match Day E1 item 4 (owner 2026-11-01): what a VARIANT plays, as clauses, for the one line under the Division rules strip's
 * Variant select. The variant's declared preset (`SportModule.variants`, synced to `sport_variants.config`, or an org preset's
 * own config) through the public line's own format describer, so the picker and the public pages word one format one way and
 * no table of variant meanings is kept here. Nothing for a variant with no stored preset and nothing for a preset the describer
 * has no words for (generic's "winner entered at the end" is the describer's, not this function's).
 */
export function variantMeaningClauses(sportKey: string, module: AnySportModule, preset: Record<string, unknown> | undefined): RulesClause[] {
  if (preset === undefined) return [];
  return describeMatchRules(sportKey, module, preset) ?? [];
}

// ---------------------------------------------------------------------------
// The deciders notice (X-SR-6, review M-3).
// ---------------------------------------------------------------------------

/**
 * The cfg a stage of this kind would PLAY under these stored `rules`: its division, the rules laid over it, then the
 * sport's bracket overlay (`liveStageCfg`, the resolver's own composition), parsed so the schema's defaults are in.
 * Null when the schema refuses it (a half-typed edit), so no notice is shown over a cfg the engine would not take.
 *
 * Carry G1 (Task 4 re-review): the notice reads THIS, never `stage.rules` alone. Chess's `bracketDeciders` forces its
 * tie-break on, so a read of the raw rules would call a stage with an empty list and tie-breaks "off" while the engine
 * plays them - and a division whose tie-break is off while the bracket plays the default list.
 *
 * `stageConfig` is the rest of the stage's own config. One key of it reaches the cfg beside `rules`: an online knockout's `extraGames`, which
 * decides the tie-break games the engine plays (`stageScopedCfgOf`).
 */
export function resolvedStageCfg(
  module: AnySportModule,
  divisionConfig: Record<string, unknown>,
  kind: StageKind,
  rules: Record<string, unknown> | null,
  stageConfig: Record<string, unknown> = {},
): Record<string, unknown> | null {
  // `rules` stands for the config's own: it is the draft while the editor is open.
  const config: Record<string, unknown> = { ...stageConfig };
  if (rules === null || Object.keys(rules).length === 0) delete config.rules;
  else config.rules = rules;
  const parsed = module.configSchema.safeParse(liveStageCfg(divisionConfig, { kind, config }, module));
  return parsed.success ? (parsed.data as Record<string, unknown>) : null;
}

/** The decider keys a stage of this kind carries in `c`: the ones the engine declares for the kind, and any the sport's
 *  bracket overlay forces (`describeDeciders` reads the same set). */
function decidersOf(module: AnySportModule, kind: StageKind, c: Record<string, unknown>): { keys: string[]; cfg: Record<string, unknown> } {
  const forced = typeof module.bracketDeciders === "function" ? (module.bracketDeciders(c as never) as Record<string, unknown>) : {};
  const applicable = new Set(deciderKeysFor(module, kind, null));
  const keys = deciderKeysFor(module, null, null).filter((k) => applicable.has(k) || Object.hasOwn(forced, k));
  return { keys, cfg: { ...c, ...forced } };
}

/**
 * True when the stage is a bracket kind that needs a winner (a ladder is not: RB7-D31, a level match stands there) and every decider its cfg carries is switched OFF in `values` (the RESOLVED cfg,
 * `resolvedStageCfg`): a level match there is held for the organiser. Off is read through `deciderIsOn`, the public
 * line's own table, so chess's rung LIST is off only when it is EMPTY - an absent list plays every rung (BG-KO-1) and a
 * list of one is a decider - never by truthiness. A table kind, a sport with no decider and a bracket where a decider is
 * forced on (carrom's extra board) are never "off".
 */
export function decidersAllOff(module: AnySportModule, kind: StageKind, values: Record<string, unknown>): boolean {
  const isBracket = needsAWinner(kind);
  const { keys: deciders, cfg } = decidersOf(module, kind, values);
  return isBracket && deciders.length > 0 && deciders.every((key) => !deciderIsOn(module, key, cfg));
}

/**
 * Review M-3: a decider is on and a match can STILL end level behind it - extra time alone, an overtime with no
 * shoot-out, a super over that ties again. The engine says so (`SportModule.canEndLevel`, through `bracketMayEndLevel`),
 * so there is no table of which deciders settle in the web; this is the notice's second mode, beside "every decider
 * off", and the two never both hold. Never on a ladder: a match still level after its decider is a draw (RB7-D31).
 */
export function decidersMayEndLevel(module: AnySportModule, kind: StageKind, values: Record<string, unknown>): boolean {
  return needsAWinner(kind) && !decidersAllOff(module, kind, values) && bracketMayEndLevel(module, kind, values);
}

/** Which notice the row shows for a resolved cfg: every decider off, a level match that can remain, or none. */
export function deciderNotice(module: AnySportModule, kind: StageKind, values: Record<string, unknown>): "off" | "level" | null {
  if (decidersAllOff(module, kind, values)) return "off";
  return decidersMayEndLevel(module, kind, values) ? "level" : null;
}

/**
 * The config an ordered-list decider's BLANK value inherits (chess's tie-break games): the division's. On a ladder a level game
 * stands (RB7-D31), so there a blank is NO game, whatever list the division holds for its knockouts - unless the division itself
 * plays its tie-breaks everywhere (chess's `tiebreak`), which a ladder follows like a league.
 */
export function sequenceInheritsFrom(module: AnySportModule, kind: StageKind, field: RuleField, divisionConfig: Record<string, unknown>): Record<string, unknown> {
  const key = field.edits[0]!;
  return needsAWinner(kind) || deciderIsOn(module, key, divisionConfig) ? divisionConfig : { ...divisionConfig, [key]: [] };
}

// ---------------------------------------------------------------------------
// If abandoned (owner P-5).
// ---------------------------------------------------------------------------

/** The engine's refusal sentences for sharing the points on an abandon, and the copy that says each. Keyed by the
 *  engine's own constants, so a reworded refusal moves with the engine. */
const SHARE_REASONS: ReadonlyMap<string, MessageKey> = new Map<string, MessageKey>([
  [SHARE_NEEDS_DRAWS, "stageRules.abandon.shareNeedsDraws"],
  [SHARE_NEEDS_DRAWN_GAME, "rules.err.shareNeedsDrawnGame"],
]);

export interface AbandonOptionState {
  readonly value: string;
  readonly disabled: boolean;
  readonly reasonKey: MessageKey | null;
}

/**
 * Owner P-5: each abandon option the sport offers, with whether it can be chosen. Asked of the engine, not of a rule
 * written here: an option is unavailable when the module's own schema refuses the cfg with it, on `abandonPolicy`, with
 * one of the share refusals (generic needs draws allowed; carrom needs the tie board to be 'Drawn game'). `values` is the
 * effective cfg; a partial one is filled from the module's first variant so the schema has a whole cfg to judge.
 */
export function abandonOptionStates(module: AnySportModule, values: Record<string, unknown>, kind?: string): readonly AbandonOptionState[] {
  const base = Object.values(module.variants)[0] ?? {};
  return (module.abandonOptions ?? []).map((value) => {
    // W7a Task 11 (RB7-G2; Task 9's carry): an americano or mexicano abandon cannot be shared (the court credits its four players, or in a timed session after
    // Start keeps its score), so the server refuses `share` on the stage's own rules (CONFIG_INVALID, `PAIR_ROUND_SHARE_REFUSED`) - never offered here, with the reason beside it.
    if (kind === "americano" && value === "share") return { value, disabled: true, reasonKey: "rules.err.pairRoundShare" as MessageKey };
    const parsed = module.configSchema.safeParse({ ...base, ...values, abandonPolicy: value });
    // The two share refusals are raised only on `abandonPolicy` (generic.ts, carrom.ts), and the lookup is keyed on their
    // exact sentences, so any other issue the schema reports finds no reason and the option stays offered.
    const reasonKey = parsed.success ? null : (parsed.error.issues.map((i) => SHARE_REASONS.get(i.message)).find((k) => k !== undefined) ?? null);
    return { value, disabled: reasonKey !== null, reasonKey };
  });
}

// ---------------------------------------------------------------------------
// The preset label.
// ---------------------------------------------------------------------------

function sameJson(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b))
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameJson(x, b[i]));
  if (isObj(a) && isObj(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].every((k) => sameJson(a[k], b[k]));
  }
  return a === b;
}

/** Whether the stage's stored rules are exactly the preset a new stage of this kind starts with (the knockout defaults:
 *  extra time and a shoot-out, an overtime, a super over). A sport that declares none, a ladder (`stagePresetFor`), and a
 *  stage with no rules, have no preset to name. */
export function isStagePreset(module: AnySportModule, kind: StageKind, variant: string | null, rules: Record<string, unknown>): boolean {
  const preset = stagePresetFor(module, kind, variant);
  return Object.keys(preset).length > 0 && sameJson(preset, rules);
}

// ---------------------------------------------------------------------------
// The fragment a Save sends.
// ---------------------------------------------------------------------------

/**
 * The fragment a Save PUTs to `/api/v1/stages/{id}/rules`. That endpoint MERGES it into the stored rules (Task 11): a key
 * the body omits is KEPT, a key it names is replaced, a null value REMOVES the key (the stage inherits the division
 * again), and `{}` or `rules: null` clears everything. So a fragment is exactly what the organiser CHANGED:
 *  - a key the fields now build to something different from what they built when the editor opened is sent as built;
 *  - a key the fields built when the editor opened and build no more (the organiser blanked the field) is sent as
 *    `null`, or the cleared field would silently survive;
 *  - a key whose build did not change is OMITTED, so a stored value no field can hydrate (a hand-edited extra time) is
 *    never rewritten by an edit to a sibling field;
 *  - a null a field BUILDS is "off" in the period sports (`{shootout: null}`), which a stage cannot say with null
 *    (that means inherit): it is sent as `false`, the stage spelling `offByFalse` reads back as the engine's null;
 *  - an `undefined` (`buildOnBlank`'s delete marker) is sent as `null`.
 * Nothing touched re-sends the stored fragment verbatim (a genuine no-op, aligned on a best of 1), and so does an edit
 * whose net change is empty: an empty fragment would CLEAR the stage's rules, which only "Use division rules" may do.
 */
export function stageFormatSaveFragment(
  sportKey: string,
  stored: Record<string, unknown>,
  opened: Record<string, string>,
  values: Record<string, string>,
  inherited: Record<string, unknown> = {},
): Record<string, unknown> {
  // Nothing touched needs no branch of its own: `now` and `before` build the same, so `out` is empty and the last line
  // re-sends the stored fragment verbatim.
  const sportModule = moduleFor(sportKey);
  const now = buildRuleOverride(sportKey, values, inherited);
  const before = buildRuleOverride(sportKey, opened, inherited);
  const sendable = (key: string, v: unknown): unknown => {
    if (v === undefined) return null;
    if (v === null) return sportModule !== null && offByFalse(sportModule, inherited, key) ? false : null;
    return v;
  };
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(now)) if (!sameJson(before[key], v)) out[key] = sendable(key, v);
  for (const key of Object.keys(before)) if (!Object.hasOwn(now, key)) out[key] = null;
  // On a best of 1 the one points field writes both keys, so a change to either moves the pair together.
  if (showsOnePointsField(sportKey, values, inherited) && (BEST_OF_ONE_PAIR.shown in out || BEST_OF_ONE_PAIR.shadow in out))
    for (const k of [BEST_OF_ONE_PAIR.shown, BEST_OF_ONE_PAIR.shadow]) if (Object.hasOwn(now, k)) out[k] = sendable(k, now[k]);
  return Object.keys(out).length === 0 ? alignBestOfOnePoints(sportKey, stored, inherited) : out;
}

/** The body of the rules PUT: the sport's rules, an online knockout's extra games, or both. */
export type StageRulesBody = { rules?: Record<string, unknown>; extraGames?: ExtraGamesSetting };

/**
 * What the stage card's Save sends, or null when there is nothing to send. A stage with no "Extra games after a draw" sends its rules, as it
 * always did (`stageFormatSaveFragment`). An online knockout (its form's values carry `extraGames`) sends only what the organiser changed: the
 * setting alone when only that moved, never the stored rules beside it. An untouched fragment is the stored one, and on a stage from before the
 * setting it may hold a rung list, which an online stage no longer takes.
 *
 * `unsure`: an earlier save failed, and may have landed with its answer lost, so what the form opened with is no longer known to be what the
 * stage stores. The setting is then sent whatever it was opened with.
 */
export function stageRulesSaveBody(
  sportKey: string,
  stored: Record<string, unknown>,
  opened: Record<string, string>,
  values: Record<string, string>,
  inherited: Record<string, unknown> = {},
  unsure = false,
): StageRulesBody | null {
  const fragment = () => stageFormatSaveFragment(sportKey, stored, opened, values, inherited);
  const extraGames = extraGamesOf(values);
  if (extraGames === null) return { rules: fragment() };
  const edited = [...new Set([...Object.keys(opened), ...Object.keys(values)])].some((k) => k !== "extraGames" && (opened[k] ?? "") !== (values[k] ?? ""));
  const body: StageRulesBody = {
    ...(edited ? { rules: fragment() } : {}),
    ...(unsure || extraGames !== extraGamesOf(opened) ? { extraGames } : {}),
  };
  return Object.keys(body).length === 0 ? null : body;
}
