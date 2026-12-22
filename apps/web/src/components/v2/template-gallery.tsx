"use client";

// Create-competition wizard, step 0 (D1a design doc, P4): a gallery of
// curated format templates + "start blank". Picking a card opens a detail
// sheet (Modal — the same bottom-sheet-under-sm/centered-above pattern the
// rest of the console already uses for "sheet" surfaces) with the full
// division/stage breakdown and a short name+dates form; "Use this template"
// POSTs /api/v1/competitions/from-template and lands on the new competition
// page, exactly like the blank-form wizard already does off its own POST.
// "Start blank" falls through to the EXISTING, unmodified CompetitionWizard.
//
// `templates` arrives as a PROP from the Server Component page, not a direct
// `@/server/templates/catalog` import — that module resolves `StageKind`
// through api-v1/schemas/, which (for the OpenAPI generator's sake) pulls
// in `@seazn/engine/scheduling`'s HardConstraint, whose barrel then also
// reached the gRPC placement client (`@grpc/grpc-js`, Node-only: dns/fs/http2/
// net; the client now lives in `@seazn/scheduler`). A plain Server Component
// never shipped that chain to the browser; a "use
// client" file that VALUE-imported it did — caught by e2e, not tsc or
// vitest, which is exactly why the acceptance criteria requires a REAL e2e
// run. `CompetitionTemplate` below stays a TYPE-only import (erased at
// build, zero runtime weight) — only the catalog.ts VALUE import moved.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { Modal } from "@/components/modal";
import { CompetitionWizard } from "@/components/v2/competition-wizard";
import { UpgradeGate } from "@/components/upgrade-gate";
import type { LimitStep, ViewerPlan } from "@/lib/viewer-plan";
import {
  publicDashboardGain,
  PUBLIC_DASHBOARD_FEATURE,
  type PublicDashboardUpgrade,
} from "@/lib/public-dashboard-upgrade";
import { doubleElimFormatReason } from "@/lib/feature-copy";
import { DateTimeField } from "@/components/v2/shared/datetime-field";
import { DATE_TOO_FAR, dateTooFar, maxCompetitionDate, maxDateLabel } from "@/lib/competition-date-limit";
import { endsOnAfterStartChange } from "@/lib/new-competition-form";
import { routes } from "@/lib/routes";
import { useLocaleOrDefault, useT } from "@/components/i18n/dict-provider";
import { ordinalText, type OrdinalKeys } from "@/lib/bestnth-basis-note";
import { stageKindLabel } from "@/lib/stage-kind-label";
import type { CompetitionTemplate, TemplateStage } from "@/server/templates/schema";
import { templateEntrantTotal } from "@/server/templates/summary";
import { overLimitStepKey, templateOverLimit } from "@/lib/template-entrant-limit";
import { useLimitStep } from "@/components/competition-pass-provider";
import { isAnyDivision, resolveTemplate, stageShapes } from "@/server/templates/resolve";
import type { SportOption } from "@/components/v2/division-builder";
import { CATCH_ALL_SPORT } from "@/lib/division-builder/model";
import { sportLabel } from "@/lib/scoring-vocab";
import { isChessSport } from "@/lib/chess-individual-only-rule";
import { variantOptionLabel } from "@/lib/variant-label-keys";
import {
  choosableSports, initialChoice, pickCount, pickKind, pickSport, pickVariantKey, templateRequestBody, toChoice, type ChoiceState,
} from "@/lib/template-choice";

// useT() (not useMsg()) throughout this file, deliberately: every key here
// is resolved off DATA (template.i18n.nameKey, a stage's kind) rather than
// a literal written in the component, so it can never narrow to useMsg()'s
// strict MessageKey union. useT()'s TKey (i18n-runtime.ts: `DictionaryKey |
// (string & {})`) is the SAME "keys may be dynamic" escape hatch
// format-gallery.tsx's familyCopy()/`tf: (key: string) => string` already
// documents for this exact situation.
export type Msg = ReturnType<typeof useT>;

// Stage-kind labels: `stageKindLabel` (lib/stage-kind-label.ts), the one table of every stage kind (W6 T14d: this file's own six-row copy of
// it is gone, so a kind added there reads here too).

/** The Structure section's per-division stage chain (P7/D1b T6). A stage
 *  renders by its OWN name (`i18nNameKey`) when another stage in the SAME
 *  division shares its `kind` — t20-super8's two `group`-kind stages
 *  ("Group Stage" and "Super 8") are indistinguishable by kind label alone
 *  ("Group stage → Group stage → Knockout", the defect this fixes) — and
 *  falls back to the pre-existing generic kind label otherwise. No division
 *  in the pre-P7 catalog repeats a kind, so this renders BYTE-IDENTICAL to
 *  the old kind-label-only chain for all five of those templates (proven in
 *  template-gallery-progression.test.tsx against the real catalog, not just
 *  lookalike fixtures). */
export function templateStructureChain(msg: Msg, division: CompetitionTemplate["divisions"][number]): string {
  return division.stages
    .map((stage) => {
      const kindIsAmbiguous = division.stages.filter((s) => s.kind === stage.kind).length > 1;
      return kindIsAmbiguous ? msg(stage.i18nNameKey) : stageKindLabel(msg, stage.kind);
    })
    .join(" → ");
}

// --- Progression map (P7 D1b T4) -------------------------------------------
//
// A stage carrying `.progression` qualifies from an earlier stage in the
// same division (F2 unified this from the old `.seeding` — schema.ts's
// TemplateStage.progression doc comment). This renders that as one line per
// fed stage: what feeds it (every source's `take` rules, ALL of them —
// euro24's knockout stage carries two, top-2-per-group AND the 4 best
// third-placed teams, and rendering only the first would silently
// under-describe exactly the template this feature exists for) and where it
// lands (the stage's own name). A catalog entry's `progression.sources`
// always narrows to exactly one "previous" source (TemplateStageProgression,
// schema.ts) — the flatMap below stays correct if that ever widens. Pure
// functions, exported for direct unit testing — component-ui-i18n memory: no
// jsdom in this workspace, so derivation logic is tested as plain functions
// rather than through a rendered tree wherever it can be pulled out that far.

type TakeRule = NonNullable<TemplateStage["progression"]>["sources"][number]["take"][number];

/** The four ordinal patterns the "best Nth-placed" phrase reads its place from (`ordinalText` picks by the locale's ordinal rule). */
const TAKE_ORDINAL_KEYS: OrdinalKeys = {
  one: "templates.detail.take.ordinal.one",
  two: "templates.detail.take.ordinal.two",
  few: "templates.detail.take.ordinal.few",
  other: "templates.detail.take.ordinal.other",
};

/** One take rule -> its own translated phrase. Each rule kind is ONE
 *  dictionary key with parameters, never fragments concatenated at the call
 *  site — see ProgressionSchema/TakeRuleSchema (api-v1/schemas/stages.ts) for the
 *  field shapes this switches on. EXHAUSTIVE over the engine's TakeRule (D2, the take-reader sweep): a kind added there
 *  fails tsc at the `never` below until it has a phrase. Only 3 kinds are reachable from catalog data today (no catalog
 *  entry emits picks/roundLosers/firstLosses; those are picker-only, format-templates.ts) but the rest render a translated
 *  phrase, never the raw kind and never a throw. */
export function takeRuleText(msg: Msg, rule: TakeRule, locale: string): string {
  switch (rule.kind) {
    case "topNPerGroup":
      return msg("templates.detail.take.topNPerGroup", { n: rule.n });
    case "bestNth":
      // The place is an ordinal in the reader's language ("3rd-placed"), by the locale's own rule - the public tables' (`ordinalText`).
      return msg("templates.detail.take.bestNth", { count: rule.count, nth: ordinalText(rule.nth, locale, (key, vars) => msg(key as never, vars), TAKE_ORDINAL_KEYS) });
    case "rankRange":
      return msg("templates.detail.take.rankRange", { from: rule.from, to: rule.to });
    case "roundLosers":
      return msg("templates.detail.take.roundLosers", { count: rule.count, round: rule.round });
    case "picks":
      return msg("templates.detail.take.picks", { count: rule.picks.length });
    case "firstLosses":
      return msg("templates.detail.take.firstLosses");
    default:
      return rule satisfies never;
  }
}

/** Joins 2+ already-translated take-rule phrases into one source
 *  description — its own parameterised key (`{a} and {b}`), not a hardcoded
 *  join word, and folded pairwise so a stage with 3+ take rules (the schema
 *  allows up to 8) still renders all of them, not just the first two. */
function joinTakeTexts(msg: Msg, texts: string[]): string {
  const [first, ...rest] = texts;
  return rest.reduce((acc, text) => msg("templates.detail.take.and", { a: acc, b: text }), first);
}

export type ProgressionLine = { key: string; text: string };

/** Every seeded stage across every division, as a fully-formatted
 *  "{source}: {take} -> {target}" line (P7/D1b T6 adds the leading
 *  "{source}: " — the SOURCE stage's own name — because two seeded stages
 *  that share a take rule and a target kind, like t20-super8's Super 8 and
 *  Knockout both reading "Top 2 per group -> ...", were otherwise
 *  indistinguishable). The empty array (no stage carries `.seeding`) is the
 *  pre-P7 catalog shape, and the caller renders nothing for it. */
export function templateProgressionLines(msg: Msg, template: CompetitionTemplate, locale: string): ProgressionLine[] {
  const lines: ProgressionLine[] = [];
  for (const division of template.divisions) {
    for (let i = 0; i < division.stages.length; i++) {
      const stage = division.stages[i];
      if (!stage.progression) continue;
      // Every source's `stage` is schema-narrowed to "previous" only
      // (schema.ts's TemplateStageProgression) — always the stage
      // immediately before this one in THIS division's own array, never a
      // different division or a live stage id (a catalog entry has none
      // yet). Guard defensively anyway: nothing stops a future catalog
      // entry from setting `.progression` on a division's first stage even
      // though schema.ts's own comment says that never happens — skip such
      // a line rather than crash the whole sheet on `undefined.i18nNameKey`.
      const sourceStage: TemplateStage | undefined = division.stages[i - 1];
      if (!sourceStage) continue;
      const take = joinTakeTexts(
        msg,
        stage.progression.sources.flatMap((s) => s.take).map((rule) => takeRuleText(msg, rule, locale)),
      );
      const target = msg(stage.i18nNameKey);
      lines.push({
        key: `${division.i18nNameKey}:${stage.i18nNameKey}`,
        text: msg("templates.detail.progression.line", {
          source: msg(sourceStage.i18nNameKey),
          take,
          target,
        }),
      });
    }
  }
  return lines;
}

/**
 * Turns a `/api/v1/competitions/from-template` failure into paywall state —
 * pure, so the decision can be tested directly (no jsdom in this workspace;
 * TemplateDetailSheet's real submit() is an async click handler this file
 * can't drive without one, same reasoning as templateProgressionLines
 * above). Returns `null` for anything that isn't a 402, exactly like the
 * inline check this replaces.
 *
 * Bug fix 2026-08-18: `formats.double_elim` gates both a real
 * double-elimination bracket AND a Page playoff (format-gates.ts's
 * stageNeedsDoubleElimGate — untouched by this fix, the shared entitlement
 * is correct on purpose). The server's 402 only carries the feature KEY, not
 * which of the two kinds actually triggered it, so the generic
 * featureReason("formats.double_elim") text always named
 * double-elimination — wrong for "League + Playoffs" (catalog key
 * league-playoff), whose only gated stage is page_playoff. This component
 * already has the full template, including every stage's kind, so it
 * re-derives the answer locally rather than widening the 402 wire shape
 * (PaymentRequiredError/requireFeature) that ~20 other call sites share for
 * one display string. Every OTHER feature key's `reason` stays undefined,
 * unchanged from before — <UpgradeGate> falls back to its own
 * featureReason(feature) exactly as it always has.
 */
export function paywallFromError(
  err: unknown,
  template: CompetitionTemplate,
): { feature: string; reason?: string } | null {
  if (!(err instanceof ApiV1Error) || err.code !== "PAYMENT_REQUIRED") return null;
  return paywallForFeature(String(err.extra.feature_key ?? ""), template);
}

/** The paywall a refused `feature` shows for `template`: the 402's own answer (`paywallFromError`), and the page's lock BEFORE the form (#319,
 *  `templateLocks`), so the sheet says the same thing whether it learned it from the page or from the write. */
export function paywallForFeature(feature: string, template: CompetitionTemplate): { feature: string; reason?: string } {
  if (feature !== "formats.double_elim") return { feature };
  const gatedStage = template.divisions
    .flatMap((division) => division.stages)
    .find((stage) => stage.kind === "double_elim" || stage.kind === "page_playoff");
  return { feature, reason: doubleElimFormatReason(gatedStage?.kind ?? "double_elim") };
}

/** What a stage is for the chosen field: "3 pools of 4", or "4 entrants" for a bracket; empty when the declaration does not
 *  give it by plain arithmetic (`stageShapes`). */
export function stageShapeText(msg: Msg, shape: ReturnType<typeof stageShapes>[number]): string {
  if (shape.pools !== undefined && shape.perPool !== undefined) {
    return msg("templates.detail.shape.pools", { count: shape.pools, size: shape.perPool });
  }
  if (shape.entrants !== undefined) return msg("templates.gallery.entrantCount", { count: shape.entrants });
  return "";
}

/** An any-sport template's stages, one line each, with what each is for the chosen field ("Group Stage · 3 pools of 4"). */
function StageShapeList({ msg, division }: { msg: Msg; division: CompetitionTemplate["divisions"][number] }) {
  const shapes = stageShapes(division);
  return (
    <ul className="mt-1 space-y-0.5" data-testid="template-detail-stages">
      {division.stages.map((stage, si) => {
        const text = stageShapeText(msg, shapes[si]!);
        return (
          <li key={si} className="min-w-0 break-words">
            <span className="font-medium text-slate-700">{msg(stage.i18nNameKey)}</span>
            {text ? ` · ${text}` : ""}
          </li>
        );
      })}
    </ul>
  );
}

/** The sport, variant, entrant kind and field size an any-sport template asks for (X-BD-3). Native selects, as the sheet's
 *  other inputs are plain fields; the sport and variant words are the ones the division builder prints. */
function TemplateChoiceFields({
  msg,
  division,
  template,
  sports,
  choice,
  onChange,
}: {
  msg: Msg;
  division: CompetitionTemplate["divisions"][number];
  template: CompetitionTemplate;
  sports: SportOption[];
  choice: ChoiceState;
  onChange: (next: ChoiceState) => void;
}) {
  const offered = choosableSports(sports);
  const sport = offered.find((s) => s.key === choice.sportKey);
  const kinds = sport?.entrants?.kinds ?? [];
  const counts = division.entrantCountOptions ?? [division.entrantCount];
  /** "12 entrants · 3 pools of 4": the option says what the size makes, from the one resolver. */
  const countLabel = (n: number): string => {
    const r = resolveTemplate(template, { ...toChoice(choice), entrantCount: n });
    const first = r.ok ? stageShapes(r.template.divisions[0]!)[0] : undefined;
    const shape = first ? stageShapeText(msg, first) : "";
    return `${msg("templates.gallery.entrantCount", { count: n })}${shape ? ` · ${shape}` : ""}`;
  };
  return (
    <div className="grid min-w-0 gap-4 sm:grid-cols-2" data-testid="template-choice">
      <label className="block min-w-0">
        <span className="label">{msg("wizard.sport")}</span>
        <select
          value={choice.sportKey}
          onChange={(e) => onChange(pickSport(choice, e.target.value, sports))}
          data-testid="template-choice-sport"
          className="input min-h-11"
        >
          {offered.map((s) => (
            <option key={s.key} value={s.key}>
              {s.key === CATCH_ALL_SPORT ? msg("divBuilder.sport.generic") : sportLabel(s.key, msg)}
            </option>
          ))}
        </select>
      </label>
      <label className="block min-w-0">
        <span className="label">{msg(isChessSport(choice.sportKey) ? "divset.chessType.label" : "divset.variant")}</span>
        <select
          value={choice.variantKey}
          onChange={(e) => onChange(pickVariantKey(choice, e.target.value))}
          data-testid="template-choice-variant"
          className="input min-h-11"
        >
          {(sport?.variants ?? []).map((v) => (
            <option key={v.key} value={v.key}>
              {variantOptionLabel(choice.sportKey, v, msg)}
            </option>
          ))}
        </select>
      </label>
      <label className="block min-w-0">
        <span className="label">{msg("divBuilder.entrants.label")}</span>
        <select
          value={choice.kind}
          onChange={(e) => onChange(pickKind(choice, e.target.value as ChoiceState["kind"]))}
          disabled={kinds.length < 2}
          data-testid="template-choice-kind"
          className="input min-h-11"
        >
          {kinds.map((k) => (
            <option key={k} value={k}>
              {msg(`divBuilder.entrants.kind.${k}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="block min-w-0">
        <span className="label">{msg("templates.detail.count.label")}</span>
        <select
          value={choice.count}
          onChange={(e) => onChange(pickCount(choice, Number(e.target.value)))}
          data-testid="template-choice-count"
          className="input min-h-11"
        >
          {counts.map((n) => (
            <option key={n} value={n}>
              {countLabel(n)}
            </option>
          ))}
        </select>
        <span className="mt-1 block text-xs text-slate-500">{msg("templates.detail.count.hint")}</span>
      </label>
    </div>
  );
}

/** The sports a template is played in, for its card and sheet: each named once. A division with no sport of its own
 *  (the sheet asks for it) reads "Any sport". */
export function templateSportLine(template: CompetitionTemplate, msg: Msg): string {
  const names = template.divisions.map((division) =>
    isAnyDivision(division) ? msg("templates.gallery.anySport") : sportLabel(division.sportKey, msg),
  );
  return [...new Set(names)].join(", ");
}

export function TemplateCard({
  template,
  msg,
  onSelect,
  entrantCap = null,
  limitNextStep = "upgrade",
  lock = null,
  blockedBy,
}: {
  template: CompetitionTemplate;
  msg: Msg;
  onSelect: () => void;
  /** The feature the create of this template needs and the plan lacks (`catalogLocksForOrg`; null: none). Said on the card; the sheet opens on its paywall. */
  lock?: string | null;
  /** The id of the notice that says why NO create is possible now (the active-competition limit is reached): the card is off, and points at it. */
  blockedBy?: string;
  /** The plan's places per division for this organisation (`getLimit`; null: no limit, or not read). A draw above it is said on the card. */
  entrantCap?: number | null;
  /** Where a limit the draw passes points the organiser (`useLimitStep`): the gallery reads it once for every card. */
  limitNextStep?: LimitStep;
}) {
  // Reuses templateStructureChain — the SAME per-division composition
  // helper TemplateDetailSheet's Structure line uses below — one call per
  // division, joined, rather than a second kind-vs-own-name disambiguation
  // implementation. Every catalog template today has exactly one division,
  // so this is byte-identical to calling it once; a future multi-division
  // template gets the same disambiguation automatically instead of drifting.
  const structure = template.divisions.map((division) => templateStructureChain(msg, division)).join(" → ");
  // A field the template fixes (an any-sport template's is chosen in its sheet) that the plan cannot hold: said BEFORE the card is picked.
  const over = templateOverLimit(template.divisions.filter((division) => !isAnyDivision(division)), entrantCap);
  const blocked = blockedBy !== undefined;
  return (
    <button
      type="button"
      onClick={onSelect}
      data-testid={`template-card-${template.key}`}
      disabled={blocked}
      aria-describedby={blockedBy}
      data-blocked={blocked ? "" : undefined}
      className={`card flex flex-col items-start gap-2 p-5 text-left transition ${
        blocked ? "cursor-not-allowed border-dashed bg-slate-50 opacity-70" : "hover:border-purple-300 hover:shadow-md"
      }`}
    >
      <span className="text-base font-semibold text-purple-900">{msg(template.i18n.nameKey)}</span>
      {/* `normal-case`: the house chip capitalises every word, which would title-case "Tous les sports". */}
      <span data-testid="template-card-sport" className="chip normal-case">
        {templateSportLine(template, msg)}
      </span>
      <span className="text-sm text-slate-500">{msg(template.i18n.descriptionKey)}</span>
      <span className="mt-1 text-xs font-medium text-purple-600">
        {/* A template that names no field of its own (X-BD-3) has no entrant total to state: the sheet asks for it. */}
        {template.divisions.some(isAnyDivision)
          ? structure
          : `${structure} · ${msg("templates.gallery.entrantCount", { count: templateEntrantTotal(template) })}`}
      </span>
      {over && (
        <span data-testid="template-card-over-limit" className="min-w-0 text-xs font-medium text-amber-800 [overflow-wrap:anywhere]">
          {msg("templates.gallery.overLimit", { cap: over.cap, draw: over.draw })} {msg(overLimitStepKey(limitNextStep))}
        </span>
      )}
      {lock !== null && (
        <span data-testid="template-card-locked" data-feature={lock} className="min-w-0 text-xs font-medium text-amber-800 [overflow-wrap:anywhere]">
          {msg("templates.gallery.locked")}
        </span>
      )}
      {!blocked && (
        <span className="text-xs font-medium text-purple-500 underline underline-offset-2">
          {msg("templates.gallery.cta")}
        </span>
      )}
    </button>
  );
}

export function TemplateDetailSheet({
  orgSlug,
  template,
  onClose,
  publicDashboardUpgrade,
  viewerPlan,
  sports,
  entrantCap = null,
  lock = null,
}: {
  orgSlug: string;
  template: CompetitionTemplate;
  /** The feature the create needs and the plan lacks (`catalogLocksForOrg`; null: none): the sheet opens on that paywall and keeps the
   *  create off, rather than leave the refusal to the 402 after the form. The write still answers for itself. */
  lock?: string | null;
  /** The plan's places per division (`getLimit`; null: none, or not read): said under the Structure when the draw is above it. */
  entrantCap?: number | null;
  /** The sports an any-sport template (X-BD-3) can be built on, with their variants and entrant models: the page reads them
   *  as the new-division page does. Unused by a template with a sport of its own. */
  sports: SportOption[];
  onClose: () => void;
  /** What the next plan up hosts for `dashboard.public.max` — see the blank
   *  wizard's own prop for why this is required and handed down rather than
   *  read here. */
  publicDashboardUpgrade: PublicDashboardUpgrade | null;
  viewerPlan: ViewerPlan;
}) {
  const msg = useT();
  const locale = useLocaleOrDefault();
  const router = useRouter();
  const [name, setName] = useState(msg(template.i18n.nameKey));
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [paywall, setPaywall] = useState<{ feature: string; reason?: string } | null>(() => (lock !== null ? paywallForFeature(lock, template) : null));
  // Set when the public-dashboard cap turned this create private (T20). NOT an
  // error — the competition exists — so it replaces the form with a note and a
  // way onward, exactly as the blank wizard does, instead of redirecting into a
  // competition whose public link 404s.
  const [degraded, setDegraded] = useState<
    { name: string; slug: string; limit: number | null } | null
  >(null);
  const [busy, setBusy] = useState(false);
  // X-BD-3: a template that names no sport of its own asks for one here. `choice` is null for every other template, so
  // their sheet and their POST are exactly what they were.
  const anyDivision = template.divisions.find(isAnyDivision);
  const [choice, setChoice] = useState<ChoiceState | null>(() => (anyDivision ? initialChoice(anyDivision, sports) : null));
  // What the sheet describes is what the create builds: the same resolveTemplate the server runs.
  const resolved = choice ? resolveTemplate(template, toChoice(choice)) : null;
  const shown = resolved?.ok ? resolved.template : template;
  const progressionLines = templateProgressionLines(msg, shown, locale);
  const over = templateOverLimit(shown.divisions.filter((division) => !isAnyDivision(division)), entrantCap);
  const limitNextStep = useLimitStep(viewerPlan);
  // The last day either date may be. A date past it keeps the button off and says why, as the blank form does.
  const maxDate = maxCompetitionDate(new Date());
  const dateTooFarText = (max: string) => msg("comp.validation.dateTooFar", { date: maxDateLabel(locale, max) });
  const tooFar = dateTooFar({ starts_on: startsOn, ends_on: endsOn }, maxDate) !== null;

  /** Ends follows Starts, as in the blank form (see `endsOnAfterStartChange`). */
  function pickStart(next: string) {
    setEndsOn(endsOnAfterStartChange({ prevStart: startsOn, nextStart: next, endsOn }));
    setStartsOn(next);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (lock !== null) return; // The paywall above says why; the button is off, and an Enter in a field stops here.
    setError(null);
    setPaywall(null);
    // Same client-side guard as the blank wizard, and the same reason: the
    // end date is mandatory server-side, so skipping this would surface a
    // bare 400 "Invalid input" instead of a localized message.
    if (!endsOn) {
      setError(msg("comp.wizard.endsOn.required"));
      return;
    }
    if (tooFar) return; // Said beside the dates; the button is off, and an Enter in a field stops here.
    if (startsOn && endsOn < startsOn) {
      setError(msg("comp.validation.endsBeforeStarts"));
      return;
    }
    setBusy(true);
    try {
      // The response shape is spelled out inline rather than imported from
      // `@/server/api-v1/schemas`: this is a "use client" file, and a VALUE
      // import of that module once dragged the gRPC placement client into the
      // browser bundle (see the module header) and still ships the whole API schema. Only the two fields this component
      // acts on are named.
      const created = await apiV1<{
        slug: string;
        visibility: string;
        public_quota_degraded?: { feature_key: string; limit: number | null };
      }>("/api/v1/competitions/from-template", {
        method: "POST",
        json: templateRequestBody({ template, name, startsOn, endsOn, choice }),
      });
      // ONE signal, the explicit one. Diffing `visibility` against the request
      // would be a second guard covering for the first, and two guards covering
      // for each other are each untested.
      if (created.public_quota_degraded) {
        setDegraded({
          name: name.trim(),
          slug: created.slug,
          limit: created.public_quota_degraded.limit,
        });
        return;
      }
      router.push(routes.competition(orgSlug, created.slug));
      router.refresh();
    } catch (err) {
      const nextPaywall = paywallFromError(err, template);
      if (nextPaywall) {
        setPaywall(nextPaywall);
      } else if (err instanceof ApiV1Error && err.code === DATE_TOO_FAR) {
        setError(dateTooFarText(String(err.extra.max)));
      } else {
        // Never the server's own words, which are English. A version retired by a deploy is mended by a reload.
        setError(msg(err instanceof ApiV1Error && err.code === "TEMPLATE_VERSION_RETIRED" ? "templates.detail.retired" : "templates.detail.failed"));
      }
    } finally {
      setBusy(false);
    }
  }

  // The create SUCCEEDED — so the "Use this template" button goes with the
  // form, for the same reason the blank wizard drops its own: leaving an armed
  // create button under a competition that already exists is how the same event
  // gets created twice.
  if (degraded) {
    // What the next plan up hosts, or null when there is nothing honest to say
    // (lib/public-dashboard-upgrade.ts).
    const capsGain = publicDashboardGain(degraded.limit, publicDashboardUpgrade);
    return (
      <Modal
        title={msg("comp.wizard.publicDegraded.title")}
        onClose={onClose}
        size="lg"
        footer={
          <button
            type="button"
            data-testid="template-degraded-continue"
            onClick={() => {
              router.push(routes.competition(orgSlug, degraded.slug));
              router.refresh();
            }}
            className="btn btn-primary min-h-11"
          >
            {msg("comp.wizard.publicDegraded.continue")}
          </button>
        }
      >
        {/* Same testid and the same three `comp.wizard.publicDegraded.*` keys
            (title/body/continue) the blank wizard renders — one message,
            already translated into all four locales, not a second copy of it
            written for the majority path. */}
        <div className="space-y-4" data-testid="public-quota-degraded">
          <p className="text-sm leading-relaxed text-slate-600">
            {msg("comp.wizard.publicDegraded.body", { name: degraded.name })}
          </p>
          {/* Same two `…publicDegraded.caps*` keys the blank wizard renders,
              for the same reason: the organiser is one tap from a paywall and
              nothing here was telling them how big the gap is. */}
          {degraded.limit !== null && (
            <p className="text-sm font-medium text-slate-700" data-testid="public-quota-caps">
              {capsGain !== null && publicDashboardUpgrade
                ? msg("comp.wizard.publicDegraded.caps", {
                    limit: degraded.limit,
                    plan: publicDashboardUpgrade.plan,
                    upgrade: capsGain,
                  })
                : msg("comp.wizard.publicDegraded.capsOwn", { limit: degraded.limit })}
            </p>
          )}
          <UpgradeGate feature={PUBLIC_DASHBOARD_FEATURE} viewerPlan={viewerPlan} />
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title={msg(template.i18n.nameKey)}
      onClose={onClose}
      size="lg"
      footer={
        <>
          {/* `min-h-11` = 44px, the phone touch-target floor this repo asserts
              on (components/v2/confirm-dialog.tsx carries the same note). The
              bare `.btn` is `py-2 text-sm`, which measures 38px — under the
              floor at every width, not just phones. Caught by mobile.spec.ts's
              "portfolio panels" test, which measures these two buttons. */}
          <button type="button" onClick={onClose} className="btn btn-ghost min-h-11">
            {msg("comp.wizard.cancel")}
          </button>
          <button
            type="submit"
            form="template-detail-form"
            disabled={busy || lock !== null || !name.trim() || tooFar || (anyDivision !== undefined && choice === null)}
            data-testid="template-detail-submit"
            className="btn btn-primary min-h-11"
          >
            {busy ? msg("comp.wizard.creating") : msg("templates.detail.useTemplate")}
          </button>
        </>
      }
    >
      <form id="template-detail-form" onSubmit={submit} className="space-y-4">
        {/* Form fields lead, prose follows (owner ruling, 320px scroll-fold
            fix): at 320x568 the required Ends-on field sat below the modal's
            internal scroll fold on EVERY template, pre-P7 (reproduced on
            box-league) and worsened by PROGRESSION below. A mobile organiser
            now sees what they must fill in without scrolling, and scrolls
            only for the explanatory copy underneath. Pure reorder — every
            block below is unchanged, only their sequence moved. */}
        <label className="block">
          <span className="label">{msg("comp.wizard.name.label")}</span>
          <input
            autoFocus
            required
            maxLength={200}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="input"
          />
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <DateTimeField
            kind="date"
            label={msg("comp.wizard.startsOn")}
            max={maxDate}
            value={startsOn}
            onChange={pickStart}
          />
          <DateTimeField
            kind="date"
            label={`${msg("comp.wizard.endsOn")} *`}
            required
            min={startsOn || undefined}
            max={maxDate}
            value={endsOn}
            onChange={setEndsOn}
          />
        </div>
        {tooFar && (
          <p role="alert" data-testid="template-date-too-far" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">
            {dateTooFarText(maxDate)}
          </p>
        )}

        {anyDivision && choice && (
          <TemplateChoiceFields msg={msg} division={anyDivision} template={template} sports={sports} choice={choice} onChange={setChoice} />
        )}
        {anyDivision && choice === null && (
          // The page could not read any sport to build on (a failed read is soft): say so, rather than show an empty
          // Structure list and a Submit that stays disabled with no word why.
          <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800" role="status" data-testid="template-choice-empty">
            {msg("templates.detail.noSports")}
          </p>
        )}

        <div>
          <span data-testid="template-detail-sport" className="chip normal-case">
            {templateSportLine(template, msg)}
          </span>
        </div>

        <p>{msg(template.i18n.descriptionKey)}</p>

        {!(anyDivision && choice === null) && (
        <div>
          <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
            {msg("templates.detail.structureTitle")}
          </h4>
          <ul className="space-y-1 text-sm text-slate-600" data-testid="template-detail-structure">
            {shown.divisions.map((division) =>
              isAnyDivision(division) ? null : anyDivision ? (
                <li key={division.i18nNameKey} className="min-w-0">
                  <span className="font-medium text-slate-700">{msg(division.i18nNameKey)}</span>
                  {" — "}
                  {msg("templates.gallery.entrantCount", { count: division.entrantCount })}
                  <StageShapeList msg={msg} division={division} />
                </li>
              ) : (
                <li key={division.i18nNameKey}>
                  <span className="font-medium text-slate-700">{msg(division.i18nNameKey)}</span>
                  {" — "}
                  {templateStructureChain(msg, division)}
                  {" · "}
                  {msg("templates.gallery.entrantCount", { count: division.entrantCount })}
                </li>
              ),
            )}
          </ul>
        </div>
        )}

        {over && !(anyDivision && choice === null) && (
          <p
            role="status"
            data-testid="template-detail-over-limit"
            className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 [overflow-wrap:anywhere]"
          >
            {msg("templates.gallery.overLimit", { cap: over.cap, draw: over.draw })} {msg(overLimitStepKey(limitNextStep))}
          </p>
        )}

        {progressionLines.length > 0 && !(anyDivision && choice === null) && (
          <div>
            <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
              {msg("templates.detail.progressionTitle")}
            </h4>
            {/* `overflow-x-auto` is the sheet's own scroll boundary if a
                long/untranslatable line ever can't wrap — never the page
                (standing UI rule). Lines wrap normally by default (same as
                the Structure list above it), so this is a safety net rather
                than the common case. */}
            <ul
              className="space-y-1 overflow-x-auto text-sm text-slate-600"
              data-testid="template-detail-progression"
            >
              {progressionLines.map((line) => (
                <li key={line.key}>{line.text}</li>
              ))}
            </ul>
          </div>
        )}

        {paywall && (
          <UpgradeGate feature={paywall.feature} reason={paywall.reason} viewerPlan={viewerPlan} />
        )}
        {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
      </form>
    </Modal>
  );
}

export function TemplateGallery({
  orgSlug,
  orgId,
  templates,
  publicDashboardUpgrade,
  publicSlots,
  viewerPlan,
  sports,
  entrantCap = null,
  createLimit = null,
  templateLocks = {},
}: {
  orgSlug: string;
  /** The plan's places per division for this organisation, from `getLimit` (null: no limit, or not read). Each card and the sheet say
   *  when a template's draw is above it. */
  entrantCap?: number | null;
  /** Set when the organisation's active-competition limit is already reached (`activeQuotaState`): every create, template or blank, would
   *  be refused with a 402, so the gallery says so up front and takes the cards off (#319). null: room left, no limit, or not read. */
  createLimit?: { used: number; max: number } | null;
  /** Template key -> the feature its create needs and the plan lacks (`catalogLocksForOrg`). Said on the card; the sheet opens on the paywall. */
  templateLocks?: Readonly<Record<string, string>>;
  /** The org the blank form's description editor uploads images to. */
  orgId: string;
  /** The sport catalogue for an any-sport template's sheet (X-BD-3), as the new-division page reads it. */
  sports: SportOption[];
  /** The catalog, passed down from the Server Component page — see the
   *  module header for why this can't be a direct catalog.ts import here. */
  templates: CompetitionTemplate[];
  /** `dashboard.public.max` on the next plan up, read from `plan_entitlements`
   *  by the page. Handed to BOTH create paths — the template sheet and the
   *  blank wizard degrade identically, and a figure that reached only one of
   *  them would be worse than none at all. */
  publicDashboardUpgrade: PublicDashboardUpgrade | null;
  /** The org's remaining public slots, for the blank form's cap-aware "Who will find it" (Match Day PB3). Only the blank form reads
   *  it: a template card has no such checklist. See `CompetitionWizard`'s prop of the same name. */
  publicSlots: { limit: number; left: number } | null;
  viewerPlan: ViewerPlan;
}) {
  const msg = useT();
  const [mode, setMode] = useState<"gallery" | "blank">("gallery");
  const [detailKey, setDetailKey] = useState<string | null>(null);
  // One read for every card: where a draw the plan cannot hold sends the organiser (the same rule every refusal at this limit reads).
  const limitNextStep = useLimitStep(viewerPlan);

  if (mode === "blank")
    return (
      <CompetitionWizard
        orgSlug={orgSlug}
        orgId={orgId}
        publicDashboardUpgrade={publicDashboardUpgrade}
        publicSlots={publicSlots}
        viewerPlan={viewerPlan}
      />
    );

  const selected = detailKey ? templates.find((t) => t.key === detailKey) ?? null : null;
  // The reason no card can be picked while the active-competition limit is reached, and what the card points at (`aria-describedby`).
  const blockedBy = createLimit !== null ? "template-create-blocked" : undefined;

  return (
    <div className="space-y-5" data-testid="template-gallery">
      <p className="text-sm text-slate-500">{msg("templates.gallery.subtitle")}</p>
      {createLimit !== null && (
        <div id={blockedBy} role="status" data-testid="template-create-blocked" className="min-w-0 space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-medium [overflow-wrap:anywhere]">{msg("templates.gallery.blocked", { used: createLimit.used, max: createLimit.max })}</p>
          <UpgradeGate feature="competitions.max_active" viewerPlan={viewerPlan} />
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {/* FIRST in the grid, ahead of the catalog: "build your own" is the
            path an organiser whose event is not one of the nine named formats
            needs, and it was previously last — below nine cards, reachable
            only after reading all of them. It carries the brand lime rather
            than the slate dashed outline so it reads as the deliberate
            alternative rather than the leftover.

            `--mk-lime`, NOT Tailwind's `lime-400`: globals.css's own note
            (:52-59) records that the two are different colours since v4
            (#a3e635 vs #9ae600), and this is the token the header rule and the
            nav CTA already use. */}
        <button
          type="button"
          onClick={() => setMode("blank")}
          disabled={blockedBy !== undefined}
          aria-describedby={blockedBy}
          data-testid="template-start-blank"
          className={`card card-blank-start flex flex-col items-start gap-2 p-5 text-left transition ${blockedBy !== undefined ? "cursor-not-allowed opacity-70" : ""}`}
        >
          <span className="text-base font-semibold text-slate-700">
            {msg("templates.gallery.startBlank.title")}
          </span>
          <span className="text-sm text-slate-500">{msg("templates.gallery.startBlank.desc")}</span>
        </button>
        {templates.map((template) => (
          <TemplateCard
            key={template.key}
            template={template}
            msg={msg}
            onSelect={() => setDetailKey(template.key)}
            entrantCap={entrantCap}
            limitNextStep={limitNextStep}
            lock={templateLocks[template.key] ?? null}
            blockedBy={blockedBy}
          />
        ))}
      </div>
      {selected && (
        <TemplateDetailSheet
          orgSlug={orgSlug}
          template={selected}
          sports={sports}
          onClose={() => setDetailKey(null)}
          publicDashboardUpgrade={publicDashboardUpgrade}
          viewerPlan={viewerPlan}
          entrantCap={entrantCap}
          lock={templateLocks[selected.key] ?? null}
        />
      )}
    </div>
  );
}
