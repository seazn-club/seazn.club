// FMT5 (owner-approved mock, 2026-11-03): the format choice, one model for the two screens that make it — the new-division
// builder's Format step (Match Day C9) and the Format dialog on the Fixtures tab's Division rules card, which replaces
// Settings › Format. Both render `formatPickerFields` (components/v2/format-picker.tsx) over this file, so the cards, their
// order, the knobs each format shows, the stages it builds and the bounds a knob is judged by cannot drift apart.
//
// Pure: the picker's state lives in the screen (`useFormatKnobs`), the derivations here.
import { FORMAT_BOUNDS, type FormatBoundKey, SUPER_GROUPS_BOUNDS } from "@/lib/format-bounds";
import { AMERICANO_MAX_COURTS, americanoCourtsFor } from "@/lib/americano-setup-refusals";
import { stageGraphSizeGate, type SizeRefusal } from "@/lib/format-size-gates";
import { formatMaxEntrants, formatMaxGate, type FormatMaxGate } from "@/lib/format-max-entrants";
import { ONLINE_LARGEST_SIZE } from "@/lib/online-chess-package";
import type { ViewerPlan } from "@/lib/viewer-plan";
import { cutIssue, type CutReason } from "@/lib/field-cut-gate";
import { MIN_POOL_SIZE, poolSizeIssue } from "@/lib/pool-size-gate";
import {
  GROUPS_SUPER_KO_MIN_ENTRANTS,
  applyStandingsCarry,
  buildTemplateStages,
  clampKnob,
  detectTemplate,
  superGroupsPools,
  templateHasProgression,
  type StageDraft,
  type StandingsCarry,
  type SuperGroupsDraw,
} from "@/lib/format-templates";
import type { MessageKey } from "@/lib/messages";
import { bracketResetOf } from "@/lib/grand-final";
import { thirdPlaceFlagOf, thirdPlaceModeOf, thirdPlaceOffered, type ThirdPlaceMode } from "@/lib/third-place";
import { estimateMinutes, estimateStages, type FormatEstimate } from "./format-estimate";
import { collapsedPicks, pinInView, formatPickerOrder, keepSizeGatedInView, openingKnobs, rankTemplates, SUGGESTED_COUNT, type PlanInput, type RankedTemplate } from "./model";

/** The format knobs as the picker holds them: what the organiser typed, unclamped (a cleared box reads 0). */
export interface FormatKnobValues {
  qualified: number;
  swissRounds: number;
  poolCount: number;
  legs: number;
  standingsCarry: StandingsCarry;
  /** B4 T10 (X-TP-2): Third place, Shared or Play-off match - one choice for every knockout stage the format builds. */
  thirdPlace: ThirdPlaceMode;
  /** W6 app B T10 (X-DE-9): the Grand final, "Reset if needed" (true) or "Single match" (false) - one choice for every double-elimination stage the
   *  format builds. Sent explicitly, always: `replaceStages` keeps a STORED setting only when the key is absent, so a draft that carried the template's
   *  own `true` would overwrite an organiser's Single match on a re-Apply. */
  bracketReset: boolean;
  /** T15 F10 (review m-7): the americano or mexicano stage the division already has, as its settings card stores it. Re-applying the SAME mode
   *  sends its courts and rounds back; absent (the builder), or another mode picked, the plan and the template decide. */
  americano?: StoredAmericano | null;
  /** P1 G3 (#76): the Swiss rounds still follow the field - the stored stage is automatic and no number has been typed.
   *  Sent as `roundsAuto`; absent, `swissRounds` is the organiser's fixed count. */
  swissRoundsAuto?: boolean;
  /** P1 G3: Groups → Super groups → Knockout's group count, as typed in the Pools box or as the division has it (the Format
   *  dialog). Absent, the field sizes the groups (`poolsBox`). */
  superGroups?: number | null;
  /** P1 G3: the super groups' draw the division already has (the Format dialog), so a Save never moves its qualifiers. */
  storedDraw?: SuperGroupsDraw | null;
}
export interface StoredAmericano {
  mode: "americano" | "mexicano";
  courtCount: number | null;
  rounds: number | null;
}

/** Which knobs a format shows. The picker renders exactly these, and `formatBoundIssue` / `formatStagesFor` read the same
 *  answer, so a knob is judged — and sent — exactly when it is on screen. */
export interface FormatKnobsShown {
  /** The Top N box: templates whose second stage is sized by `qualified`. qualifying_main reads `qualified` too,
   *  at its own default of 4 (sent that, never the box); ko_plate sends none at all (X-PL-6: its plate takes every first loss); group_playoffs is a fixed four. */
  secondStage: boolean;
  pools: boolean;
  rounds: boolean;
  legs: boolean;
  /** The standings carry select: templates whose stages progress. */
  carry: boolean;
  /** B4 T10 (X-TP-2): the Third place control - every template with a knockout stage. Below four entrants it is on screen but
   *  its Play-off segment is disabled (owner pick 1A, superseding the plan's "hidden"): `thirdPlaceOffer` says which. */
  thirdPlace: boolean;
  /** W6 app B T10 (X-DE-9; R24 picks 1 and 2): the Grand final control - every template with a double-elimination stage. */
  grandFinal: boolean;
}

export function formatKnobsShown(template: string): FormatKnobsShown {
  return {
    secondStage: template === "league_ko" || template === "groups_ko" || template === "group_stepladder" || template === "swiss_knockout",
    pools: template === "groups_ko" || template === "group_only" || template === "groups_super_ko",
    rounds: template === "swiss" || template === "swiss_playoff" || template === "swiss_knockout",
    legs: template === "league" || template === "league_ko" || template === "groups_ko" || template === "group_only" || template === "groups_super_ko" || template === "group_stepladder",
    carry: templateHasProgression(template),
    thirdPlace: hasStageOfKind(template, "knockout"),
    grandFinal: hasStageOfKind(template, "double_elim"),
  };
}

/** Whether a template draws a stage of `kind` (the knockout a third-place match belongs to; the double elimination a grand-final reset belongs to),
 *  read off its own drafts. */
function hasStageOfKind(template: string, kind: StageDraft["kind"]): boolean {
  return buildTemplateStages(template, { qualified: 4, swissRounds: 3, poolCount: 2, legs: 1 }).some((d) => d.kind === kind);
}

/** The field one knockout draft is drawn over, or null when it is not known up front. A root stage plays the whole plan; a fed one
 *  plays what its rank cuts take (capped at the plan); a take that sizes itself later (a plate's first losses) is unknown. */
function draftField(drafts: readonly StageDraft[], at: number, entrants: number): number | null {
  const sources = drafts[at]!.progression?.sources;
  if (sources === undefined || sources.length === 0) return entrants;
  let total = 0;
  for (const source of sources) {
    for (const rule of source.take) {
      if (rule.kind !== "rankRange") return null;
      total += rule.to - rule.from + 1;
    }
  }
  return Math.min(total, entrants);
}

/** X-TP-1 for the picker: whether the Play-off match is offered for this format at this plan, and the smallest field that says no.
 *  EMPTY CASE FIRST: a format with no knockout stage offers nothing to refuse (offered, no field). Every knockout stage whose
 *  field is known up front must reach `thirdPlaceOffered` - the ONE predicate the server's PATCH reads. */
export function thirdPlaceOffer(template: string, knobs: Pick<FormatKnobValues, "qualified">, entrants: number): { offered: boolean; entrants: number | null } {
  const drafts = buildTemplateStages(template, { qualified: clampKnob(knobs.qualified, FORMAT_BOUNDS.qualify.min, FORMAT_BOUNDS.qualify.max), swissRounds: 3, poolCount: 2, legs: 1 });
  let smallest: number | null = null;
  drafts.forEach((d, at) => {
    if (d.kind !== "knockout") return;
    const field = draftField(drafts, at, entrants);
    if (field !== null && (smallest === null || field < smallest)) smallest = field;
  });
  return { offered: smallest === null || thirdPlaceOffered(smallest), entrants: smallest };
}

/** The Pools box of a format: the figure it shows and its bounds. Groups → Super groups → Knockout opens at one group per about
 *  four of the field and holds what is typed there; every other format shows the pool knob. */
export function poolsBox(template: string, knobs: Pick<FormatKnobValues, "poolCount" | "superGroups">, entrants?: number): { value: number; min: number; max: number } {
  return template === "groups_super_ko"
    ? { value: knobs.superGroups ?? superGroupsPools(entrants), ...SUPER_GROUPS_BOUNDS }
    : { value: knobs.poolCount, ...FORMAT_BOUNDS.pools };
}

/** What a format knob refused: the knob, the label the picker shows it under and its bounds, plus - for the pools knob that fits its
 *  bounds but not the field (W5 T12, X-BD-1) - the pool-size verdict. `poolSize` is absent on a plain out-of-bounds number. */
export interface FormatBoundIssue {
  field: FormatBoundKey;
  label: MessageKey;
  min: number;
  max: number;
  poolSize?: { entrants: number; pools: number; size: number; suggested: number | null };
  /** W5 T12b (X-BD-8): the Top N that fits its bounds but not the field - more than the field holds, or a best-Nth cut no pool can
   *  supply - with the largest cut the field and pools can. `pools` is the plan's pool count (1 for a format with no pool knob). */
  cut?: { entrants: number; pools: number; qualified: number; max: number; reason: CutReason };
}

/** The first VISIBLE number knob outside FORMAT_BOUNDS (pools, rounds, then Top N), with the label the picker shows it
 *  under, or null. The builder's Next and the dialog's Save both refuse on it before anything is sent.
 *
 *  W5 T12 (X-BD-1, PO-1): with `entrants` (the plan's field, or the division's own) a pools knob inside its bounds is also judged
 *  against the field by `poolSizeIssue` - the ONE rule C38's server refusal reads (generate-tx.ts) - so the builder refuses 7 into 4
 *  with the same numbers the server would, and offers the count that works. Without `entrants` (no field to judge) only the bounds apply.
 *
 *  W5 T12b (X-BD-8, RB5-E6): the Top N is judged against the field the same way, by `cutIssue` - the ONE rule the server's Start and
 *  resolve doors read (lib/field-cut-gate.ts) - so a top 8 of 6, or a best-Nth cut no pool can supply, is refused here with the
 *  largest cut that works. The pools knob is judged first, and only a pool count that fits the field is a shape to cut from. */
export function formatBoundIssue(
  template: string,
  knobs: Pick<FormatKnobValues, "qualified" | "swissRounds" | "poolCount" | "superGroups">,
  entrants?: number,
): FormatBoundIssue | null {
  const shown = formatKnobsShown(template);
  const box = poolsBox(template, knobs, entrants);
  const asked: [FormatBoundKey, number, MessageKey, { min: number; max: number }][] = [];
  if (shown.pools) asked.push(["pools", box.value, "wizard.pools", { min: box.min, max: box.max }]);
  if (shown.rounds) asked.push(["swissRounds", knobs.swissRounds, "wizard.rounds", FORMAT_BOUNDS.swissRounds]);
  if (shown.secondStage) asked.push(["qualify", knobs.qualified, "wizard.qualify", FORMAT_BOUNDS.qualify]);
  for (const [field, value, label, bounds] of asked) {
    if (!Number.isInteger(value) || value < bounds.min || value > bounds.max) return { field, label, ...bounds };
    if (field === "pools" && entrants !== undefined) {
      const issue = poolSizeIssue(entrants, value);
      if (issue !== null) return { field, label, ...bounds, poolSize: { entrants, pools: value, size: issue.size, suggested: issue.suggested } };
    }
    if (field === "qualify" && entrants !== undefined) {
      const pools = shown.pools ? knobs.poolCount : 1;
      const issue = cutIssue(entrants, pools, value, template);
      if (issue !== null) return { field, label, ...FORMAT_BOUNDS[field], cut: { entrants, pools, qualified: issue.qualified, max: issue.max, reason: issue.reason } };
    }
  }
  return null;
}

/** The sentence a refused format knob is shown as, in the reader's language: the bounds line, or (a pools knob the field cannot fill)
 *  the pool-size line naming the count that works. A suggestion under the pools bound (one pool is a League, not a pool knob) is no
 *  suggestion, so that line says to add entrants. A Top N the field cannot supply (W5 T12b) names the largest cut that works. The
 *  builder's Next and the dialog's Save both say it through here. */
export function formatBoundText(issue: FormatBoundIssue, msg: (key: MessageKey, vars?: Record<string, string | number>) => string): string {
  const field = msg(issue.label);
  const c = issue.cut;
  if (c !== undefined) {
    const vars = { field, qualified: c.qualified, entrants: c.entrants, pools: c.pools, max: c.max };
    return msg(c.reason === "cut_exceeds_field" ? "wizard.err.cutExceedsField" : "wizard.err.cutBestNth", vars);
  }
  const p = issue.poolSize;
  if (p === undefined) return msg("wizard.err.formatBound", { field, min: issue.min, max: issue.max });
  const vars = { field, entrants: p.entrants, pools: p.pools, required: p.pools * MIN_POOL_SIZE };
  // A count under this box's own minimum is no suggestion.
  return p.suggested !== null && p.suggested >= issue.min
    ? msg("wizard.err.poolSize", { ...vars, suggested: p.suggested })
    : msg("wizard.err.poolSizeNone", vars);
}

/** P1 G3: Groups → Super groups → Knockout needs three groups of about four, so below that its card cannot be picked. A floor of
 *  the builder's own, not a draw-size refusal: the server would accept the stages. */
export function belowFormatMinimum(template: string, entrants: number): boolean {
  return template === "groups_super_ko" && entrants < GROUPS_SUPER_KO_MIN_ENTRANTS;
}

/** The stage drafts a format sends. A cleared knob reads as Number("") === 0, so every number knob goes through the one
 *  clampKnob over FORMAT_BOUNDS; the Top N is read only where it is on screen, and a template that does not show it gets
 *  the templates' default 4.
 *  `field` says what `entrants` is to an americano's courts: the builder's plan ("planned", the number the organiser typed), or the sign-ups
 *  so far ("so_far", the Format dialog on a live division), which never hold the courts down - Generate fits them to who is there. */
export function formatStagesFor(template: string, knobs: FormatKnobValues, entrants?: number, courts?: number, field: "planned" | "so_far" = "planned"): StageDraft[] {
  const shown = formatKnobsShown(template);
  const drafts = applyStandingsCarry(
    buildTemplateStages(template, {
      qualified: shown.secondStage ? clampKnob(knobs.qualified, FORMAT_BOUNDS.qualify.min, FORMAT_BOUNDS.qualify.max) : 4,
      swissRounds: knobs.swissRounds,
      poolCount: clampKnob(knobs.poolCount, FORMAT_BOUNDS.pools.min, FORMAT_BOUNDS.pools.max),
      legs: knobs.legs,
      entrants,
      superGroups: knobs.superGroups == null ? undefined : clampKnob(knobs.superGroups, SUPER_GROUPS_BOUNDS.min, SUPER_GROUPS_BOUNDS.max),
      storedDraw: knobs.storedDraw,
    }),
    knobs.standingsCarry,
  );
  // B4 T10 (X-TP-2): the choice rides on EVERY knockout stage, written explicitly (Shared is `false`, never an absent key). A
  // play-off the plan cannot play (`thirdPlaceOffer`: X-TP-1) is sent as Shared, never as a stage the server would refuse.
  const mode = entrants !== undefined && !thirdPlaceOffer(template, knobs, entrants).offered ? "shared" : knobs.thirdPlace;
  // W6 app B T10 (X-DE-9): the same for the Grand final, on every double-elimination stage - the organiser's CURRENT choice, written explicitly, never
  // the template's own default (Task 9's carry: a draft with the template's `true` over a stored Single match would re-seed the reset).
  return drafts.map((d) => {
    if (d.kind === "knockout") return { ...d, config: { ...d.config, thirdPlace: thirdPlaceFlagOf(mode) } };
    if (d.kind === "double_elim") return { ...d, config: { ...d.config, bracketReset: knobs.bracketReset } };
    // `replaceStages` does not carry the flag across: a draft without it turns the stored placeholder into a fixed count.
    if (d.kind === "swiss" && knobs.swissRoundsAuto) return { ...d, config: { ...d.config, roundsAuto: true } };
    // App PR B Task 10 fix round 1 (I-3; T7's C1): an americano or mexicano is drawn on the courts the plan picked (as many as its players
    // fill), never the template's fixed 2 - so 32 players on 8 picked courts draw 8 courts a round. With no plan (no courts or fewer than
    // four players counted) the template's own count stands; the settings card's Courts stepper changes it until the draw.
    // T15 F10 (m-7): what the card stores for this same mode stands over both.
    if (d.kind === "americano") {
      const kept = knobs.americano?.mode === d.config?.mode ? knobs.americano : null;
      // T15 fix round 2: the Format dialog stores the division's own courts, at most the eight a session takes.
      const all = field === "so_far" && courts !== undefined ? Math.max(1, Math.min(Math.floor(courts), AMERICANO_MAX_COURTS)) : null;
      const planned = all ?? (courts !== undefined && entrants !== undefined && entrants >= 4 ? americanoCourtsFor(entrants, courts) : null);
      const courtCount = kept?.courtCount ?? planned;
      return { ...d, config: { ...d.config, ...(courtCount != null ? { courtCount } : {}), ...(kept?.rounds != null ? { rounds: kept.rounds } : {}) } };
    }
    return d;
  });
}

/** The plan's entrant limit as the builder is told it: `cap` is `getLimit("entrants.per_division.max")` for this competition (null: no
 *  plan limit - Pro, or an Event Pass on this competition), `community` whether the viewer's plan is Community (only then may a line
 *  name the plan). Read by the page; the numbers are never typed here. */
export interface EntrantCap {
  cap: number | null;
  community: boolean;
  /** Pro's own `entrants.per_division.max` (the catalogue's; null: none stated or unread): what Pro raises Community's limit to, held
   *  below the format's own maximum (D8: Pro holds 64, not "whatever the format allows"). Read only on the Community line. */
  proFigure: number | null;
}

/** The limit the builder is told, and whether the line may name Community. "Community" names Community's OWN figure, and only to a viewer on
 *  Community: a size pack or a retired pass makes the limit in force some other figure, and a Pro viewer whose limit happens to equal it is
 *  not on Community. A limit staff set for this organisation (`staffLimit`) is not Community's even when its number is: the override
 *  outranks the plan, and the number alone cannot say whose it is. `communityFigure` is Community's `entrants.per_division.max` row from the
 *  catalogue (null: unread, so no limit is ever named after a plan that cannot be confirmed). */
export function entrantCapFor(
  cap: number | null,
  viewerPlan: ViewerPlan,
  communityFigure: number | null,
  staffLimit = false,
  proFigure: number | null = null,
): EntrantCap {
  return { cap, community: !staffLimit && viewerPlan === "community" && cap !== null && communityFigure !== null && cap === communityFigure, proFigure };
}

/** The line on the picked card about how many entrants the division can hold (plan limits PR 2, B3), stated before the wall:
 *  - `none`: no plan limit and the format has no maximum (a ladder) - nothing to say;
 *  - `format`: the most the division can have, no plan named - the format's maximum where the plan's limit is not lower;
 *  - `plan`: Community's limit beside what Pro allows for this format (`max`: the lower of Pro's own figure and the format's maximum;
 *    null: neither states one). */
export type CapLine = { kind: "none" } | { kind: "format"; max: number } | { kind: "plan"; cap: number; max: number | null };

/** The format's side of every entrant line the builder draws (the picked card's, and the planner's bound, D8b): the picked format's maximum
 *  (`formatMaxEntrants`; null: it has none). An online chess division is held to the online maximum on every plan
 *  (the largest package size on sale, `ONLINE_LARGEST_SIZE`; 256 came off sale in plan limits PR 4; no plan lifts it), so its side is the
 *  smaller of the two - whatever the format could start. */
export function formatSideMax(pickedMax: number | null, online: boolean): number | null {
  return online ? Math.min(pickedMax ?? ONLINE_LARGEST_SIZE, ONLINE_LARGEST_SIZE) : pickedMax;
}

/** The one rule of the line. `planCap` is the plan's limit (null: none), `pickedMax` the picked format's maximum
 *  (`formatMaxEntrants`; null: it has none). The Community-and-Pro line applies only where the format can start MORE than the plan
 *  allows (`max === null || max > planCap`): below that, Pro adds nothing for this format and the line is the format's maximum alone.
 *  A viewer who has a finite limit but is not Community (a staff cap, a size pack) is never shown the Community line: the lower
 *  of the two is what binds. `notIncluded`: the picked format needs a feature the plan lacks (the card's Pro badge), so no plan is named. */
export function capLine(
  planCap: number | null,
  pickedMax: number | null,
  community: boolean,
  online: boolean,
  notIncluded = false,
  proFigure: number | null = null,
): CapLine {
  const max = formatSideMax(pickedMax, online);
  // A format the organiser's plan does not include (the card carries the Pro badge): the plan's figure is no statement about it, so no plan
  // is named - the format's own maximum, or nothing for a format with none.
  if (notIncluded) return max === null ? { kind: "none" } : { kind: "format", max };
  if (planCap === null) return max === null ? { kind: "none" } : { kind: "format", max };
  if (!community) return { kind: "format", max: max === null ? planCap : Math.min(planCap, max) };
  // What Pro reaches for THIS format: its own figure, held to the format's maximum (the lower binds, as it does at every door).
  const proMax = proFigure === null ? max : Math.min(proFigure, max ?? Number.POSITIVE_INFINITY);
  if (proMax === null || proMax > planCap) return { kind: "plan", cap: planCap, max: proMax };
  // Pro adds nothing for this format: the lower of Community's limit and the format's maximum is what binds.
  return { kind: "format", max: max === null ? planCap : Math.min(planCap, max) };
}

/** The sentence a cap line is shown as, in the reader's language, with its figures grouped as that language groups them; null for
 *  `none`. */
export function capLineText(
  line: CapLine,
  msg: (key: MessageKey, vars?: Record<string, string | number>) => string,
  locale: string,
): string | null {
  const n = (v: number) => new Intl.NumberFormat(locale).format(v);
  switch (line.kind) {
    case "none":
      return null;
    case "format":
      return msg("divBuilder.card.maxEntrants", { max: n(line.max) });
    case "plan":
      return line.max === null
        ? msg("divBuilder.card.capCommunityNoMax", { cap: n(line.cap) })
        : msg("divBuilder.card.capCommunity", { cap: n(line.cap), max: n(line.max) });
  }
}

/** What the picker shows for a plan: the cards in order, which are folded, each card's counts, and the picked format's. */
export interface FormatPickerView {
  /** Every offered card, ranked for the plan at the opening knobs (so the suggested five do not reshuffle while a knob
   *  moves). */
  ranked: RankedTemplate[];
  /** The cards in the picker's order: the ranking, Americano and Mexicano after every other (C9 R2). */
  pickerOrder: string[];
  /** The first SUGGESTED_COUNT of that order. */
  suggested: string[];
  /** Is this card folded away until Show more? The picked card never is. */
  folded: (key: string) => boolean;
  foldedCount: number;
  /** The picked format's counts at the knobs as they stand. */
  estimate: FormatEstimate;
  estimateMins: number | null;
  /** The plan feature the picked format needs and the organisation lacks. */
  templateLock: string | undefined;
  /** A carry is picked that the plan does not include. */
  carryLocked: boolean;
  /** W4 T15 (X-PL-1, X-QM-5; owner pick 5A): why the plan's field cannot play this offered card, or null. The card is shown
   *  disabled with the reason, and the server refuses the same graph at the same field. */
  sizeGate: (key: string) => SizeRefusal | null;
  /** The field those reasons count (the plan's entrants). */
  planEntrants: number;
  /** W5 B4 (stress F8; owner 2026-11-21): the most entrants the PICKED format can start, at the knobs as they stand (its first
   *  stage's draw against the measured Start line budget, `lib/format-max-entrants.ts`); null when its start no field bounds. The
   *  picked card shows it; the server refuses a field past it at create and Start, and the division page disables Start. No
   *  plan field the builder takes (2..64) is past any format's max - pinned by division-builder-format-max.test.tsx, which reds
   *  (and asks for a Next gate here) the day the plan box or the budget moves so one is. */
  pickedMax: number | null;
  /** B3: what the picked card says about the entrants the division can hold, from the plan's limit and `pickedMax` (`capLine`). `none`
   *  when no format is picked. */
  capLine: CapLine;
  /** App PR B Task 7 (RB7-A11, E14): the plan's field past a card's format max (`formatMaxGate` over its first stage), or null. Only
   *  Americano and Mexicano can be today (32 players, the engine's `AMERICANO_MAX_PLAYERS`, under the plan box's 64; every other format's
   *  max is past it - division-builder-format-max.test.tsx). The card is shown disabled saying so (`formatMaxGateText`), and Next and
   *  Create refuse on it, as the server's create and Start doors refuse the same field (FORMAT_TOO_MANY_ENTRANTS). */
  maxGate: (key: string) => FormatMaxGate | null;
  /** P1 G3: the least entrants a card needs when the plan's field is under it (`belowFormatMinimum`), else null. */
  belowMinimum: (key: string) => number | null;
}

type Msg = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** App PR B Task 7 (RB7-E14): what a card past its format's max says, in the reader's language - for an americano or mexicano the field
 *  cap's guidance (split the field into two sessions, `americano.err.AMERICANO_FIELD_CAP`), for any other format the server's own
 *  FORMAT_TOO_MANY_ENTRANTS sentence, its numbers grouped the reader's way. */
export function formatMaxGateText(firstKind: string | undefined, gate: FormatMaxGate, msg: Msg, locale: string): string {
  const n = new Intl.NumberFormat(locale);
  return firstKind === "americano"
    ? msg("americano.err.AMERICANO_FIELD_CAP", { max: gate.max })
    : msg("roundrobin.refusal.FORMAT_TOO_MANY_ENTRANTS", { max: n.format(gate.max), entrants: n.format(gate.entrants) });
}

export function formatPickerView(input: {
  offer: readonly string[];
  plan: PlanInput;
  template: string;
  stages: StageDraft[];
  showAll: boolean;
  templateLocks: Readonly<Record<string, string>>;
  carryAllowed: boolean;
  standingsCarry: StandingsCarry;
  /** W7a Task 11 (owner pick 5 "A"): the offered cards the division cannot play (`pairRotationGate`); never folded away behind Show more (its order is unchanged: Americano and Mexicano stay after every other card). */
  pairGated?: ReadonlySet<string>;
  /** B3: the plan's entrant limit for this competition, where the screen knows it (the new-division builder). Absent (the Format
   *  dialog of an existing division): no plan limit is stated, the card says the format's maximum alone, as it always did. */
  entrantCap?: EntrantCap;
  /** B3 fix round: the division plays online chess, so the card's maximum is held to the online maximum. Absent: it does not. */
  onlineChess?: boolean;
  /** P1 g2 #172: the sport opens on teams, or the division takes teams - League is then always among the first five. */
  teamSport?: boolean;
}): FormatPickerView {
  const ranked = rankTemplates(input.offer, input.plan, openingKnobs(input.plan.entrants));
  const sizeGates = new Map(input.offer.map((key) => [key, stageGraphSizeGate(buildTemplateStages(key, openingKnobs(input.plan.entrants)), input.plan.entrants)]));
  const gated = new Set(input.offer.filter((key) => sizeGates.get(key) !== null));
  const sized = keepSizeGatedInView(formatPickerOrder(ranked.map((r) => r.key)), gated);
  const pickerOrder = input.teamSport === true ? pinInView(sized, "league", gated) : sized;
  // A team sport's League is kept too: a pick from Show more takes another card's slot.
  const shownKeys = collapsedPicks(pickerOrder, input.template, input.teamSport === true ? new Set([...gated, "league"]) : gated);
  // Owner pick 5 "A": a card the division cannot play (`pairGated`) is never folded away - it stays on show, last (C9 R2: Americano and Mexicano
  // after every other card), so the organiser reads why it is disabled without opening Show more.
  const folded = (key: string) => !input.showAll && !shownKeys.includes(key) && input.pairGated?.has(key) !== true;
  const estimate = estimateStages(input.stages, input.plan.entrants);
  const pickedMax = input.stages[0] === undefined ? null : formatMaxEntrants(input.stages[0]);
  return {
    ranked,
    pickerOrder,
    suggested: pickerOrder.slice(0, SUGGESTED_COUNT),
    folded,
    foldedCount: pickerOrder.filter(folded).length,
    estimate,
    estimateMins: estimateMinutes(estimate, input.plan.venues, input.plan.matchMinutes),
    templateLock: input.templateLocks[input.template],
    carryLocked: !input.carryAllowed && input.standingsCarry !== "none",
    sizeGate: (key) => sizeGates.get(key) ?? null,
    planEntrants: input.plan.entrants,
    pickedMax,
    capLine:
      input.stages[0] === undefined
        ? { kind: "none" }
        : capLine(
            input.entrantCap?.cap ?? null,
            pickedMax,
            input.entrantCap?.community ?? false,
            input.onlineChess ?? false,
            // The very test that draws the card's Pro badge (`templateLocks[key] !== undefined`), asked of the picked card.
            input.templateLocks[input.template] !== undefined,
            input.entrantCap?.proFigure ?? null,
          ),
    // The picked card at its knobs as they stand, every other at its opening knobs (as `sizeGate` reads them).
    maxGate: (key) =>
      formatMaxGate(key === input.template ? input.stages : buildTemplateStages(key, openingKnobs(input.plan.entrants)), input.plan.entrants),
    belowMinimum: (key) => (belowFormatMinimum(key, input.plan.entrants) ? GROUPS_SUPER_KO_MIN_ENTRANTS : null),
  };
}

/** A saved stage, as the dialog reads the division's current format from it. */
export interface SavedStage {
  kind: string;
  config?: Record<string, unknown> | null;
  progression: StageDraft["progression"];
}

/** Reverse-derives the "how many qualify" knob from a division's stored stages (moved from Settings › Format, FMT5).
 *
 *  F2 (unified progression field): reads the FIRST stage's `.progression`, matching whichever TakeRule kind
 *  format-templates.ts's real specs emit — rankRange -> to-from+1 (league_ko/group_stepladder/group_playoffs/
 *  qualifying_main), roundLosers -> count (a stored pre-X-PL-6 plate), firstLosses -> no count, so it falls to 4 (ko_plate: nothing to knob), picks -> picks.length (a hand-built custom graph only).
 *
 *  A3 (round-4 review): groups_ko emits topNPerGroup (+ a bestNth remainder), never picks. topNPerGroup -> n × the group
 *  stage's pool count (config.pools.count on the group stage the progression sources: the nearest earlier one — F3
 *  ultrareview finding 8, every template declares `stage: "previous"`); bestNth -> its count. Summed, because groups_ko
 *  carries BOTH in one take array. Falls back to 4. */
export function currentQualifiedFromStages(
  stages: readonly { kind?: string; config?: SavedStage["config"]; progression: SavedStage["progression"] }[],
): number {
  const stageIdx = stages.findIndex((st) => st.progression);
  const stage = stageIdx === -1 ? undefined : stages[stageIdx];
  const sources = (stage?.progression as { sources?: { take?: unknown[] }[] } | undefined)?.sources;
  const take = sources?.flatMap((s) => s.take ?? []) ?? [];
  const poolCount =
    (stages
      .slice(0, stageIdx === -1 ? 0 : stageIdx)
      .reverse()
      .find((st) => st.kind === "group")?.config as { pools?: { count?: number } } | undefined)?.pools?.count ?? 1;
  let total = 0;
  let matched = false;
  for (const t of take) {
    const rule = t as { kind?: string; from?: number; to?: number; count?: number; picks?: unknown[]; n?: number };
    if (rule.kind === "rankRange" && typeof rule.from === "number" && typeof rule.to === "number") {
      total += rule.to - rule.from + 1;
      matched = true;
    } else if (rule.kind === "picks" && Array.isArray(rule.picks)) {
      total += rule.picks.length;
      matched = true;
    } else if (rule.kind === "roundLosers" && typeof rule.count === "number") {
      total += rule.count;
      matched = true;
    } else if (rule.kind === "topNPerGroup" && typeof rule.n === "number") {
      total += rule.n * poolCount;
      matched = true;
    } else if (rule.kind === "bestNth" && typeof rule.count === "number") {
      total += rule.count;
      matched = true;
    }
  }
  return matched ? total : 4;
}

/** Reverse-derives the carry knob from stored progression stages. */
export function currentStandingsCarryFromStages(stages: { progression: StageDraft["progression"] }[]): StandingsCarry {
  for (const st of stages) {
    if (!st.progression) continue;
    const carry = st.progression.carry;
    if (carry === "points" || carry === "full") return carry;
  }
  return "none";
}

/** The picker's opening state for a division that already has stages: the format they are (`detectTemplate`; null for a
 *  custom graph or none) and its knobs as stored. `swissRounds` is null where no Swiss stage stores rounds, and where its
 *  count is automatic (`swissRoundsAuto`; the stored number is then a placeholder), so the box follows the field's default
 *  until typed in. */
export function formatChoiceFromStages(stages: SavedStage[]): {
  template: string | null;
  qualified: number;
  poolCount: number;
  swissRounds: number | null;
  swissRoundsAuto: boolean;
  legs: number;
  standingsCarry: StandingsCarry;
  thirdPlace: ThirdPlaceMode;
  bracketReset: boolean;
  americano: StoredAmericano | null;
  superGroupsDraw: SuperGroupsDraw | null;
} {
  const configOf = (kinds: readonly string[]) => stages.find((st) => kinds.includes(st.kind))?.config ?? null;
  const swiss = configOf(["swiss"]) as { rounds?: unknown; roundsAuto?: unknown } | null;
  const rounds = swiss?.rounds;
  const swissRoundsAuto = swiss?.roundsAuto === true;
  const legs = (configOf(["league", "group"]) as { legs?: unknown } | null)?.legs;
  const pools = (configOf(["group"]) as { pools?: { count?: unknown } } | null)?.pools?.count;
  const doubleElim = stages.find((st) => st.kind === "double_elim");
  const session = configOf(["americano"]) as { mode?: unknown; courtCount?: unknown; rounds?: unknown } | null;
  const template = stages.length === 0 ? null : detectTemplate(stages.map((st) => ({ ...st, config: st.config ?? null })));
  const poolCount = typeof pools === "number" ? pools : 2;
  // The shape check behind `groups_super_ko` has read the second stage's progression.
  const fed = template === "groups_super_ko" ? stages[1]!.progression! : null;
  return {
    template,
    qualified: currentQualifiedFromStages(stages),
    poolCount,
    superGroupsDraw: fed === null ? null : { groups: poolCount, placement: fed.placement, map: fed.map },
    swissRounds: typeof rounds === "number" && !swissRoundsAuto ? rounds : null,
    swissRoundsAuto,
    legs: typeof legs === "number" ? legs : 1,
    standingsCarry: currentStandingsCarryFromStages(stages),
    // One choice for the format: Play-off when any knockout stage stores it.
    thirdPlace: stages.some((st) => st.kind === "knockout" && thirdPlaceModeOf(st.config) === "playoff") ? "playoff" : "shared",
    // X-DE-9: the stored setting as it is (a double elimination stored with no key is a Single match - never defaulted on read). A division with no
    // double elimination yet opens at the default a NEW one is created with, so switching its format to one starts at "Reset if needed".
    bracketReset: doubleElim === undefined ? true : bracketResetOf(doubleElim.config),
    americano:
      session === null
        ? null
        : {
            mode: session.mode === "mexicano" ? "mexicano" : "americano",
            courtCount: typeof session.courtCount === "number" ? session.courtCount : null,
            rounds: typeof session.rounds === "number" ? session.rounds : null,
          },
  };
}
