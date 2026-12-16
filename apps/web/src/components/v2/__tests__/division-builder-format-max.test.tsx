// W5 B4 (stress F8; owner 2026-11-21): choosing a format in the division builder shows the most entrants it can start - the
// max the server enforces at create and Start (FORMAT_TOO_MANY_ENTRANTS). The view carries it for the PICKED format at the knobs
// as they stand; the division page's Start (launch-actions-format-max.test.tsx) is where a real field past it is stopped.
//
// Expected max: `formatMaxEntrants`, itself pinned against the real generators Start runs, at max and max + 1, for every
// template (lib/__tests__/format-max-entrants.test.ts); this file proves the WIRING - the view and the picked card carry that
// number, and only the picked card - and pins that no planned field can pass it (so the builder owes no Next gate). Expected
// copy: the en dictionary's entry with the number put in.
// Sport: badminton opens the builder (the harness of division-builder-chess-formats.test.tsx); the max reads stage kinds only.
import { afterAll, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DivisionBuilder, type SportOption } from "@/components/v2/division-builder";
import { DictProvider } from "@/components/i18n/dict-provider";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { engineEntrantChoice } from "@/lib/__tests__/_engine-entrant-kinds";
import { capLine, capLineText, formatMaxGateText, formatPickerView, type CapLine } from "@/lib/division-builder/format-choice";
import { AMERICANO_MAX_PLAYERS } from "@seazn/engine/scheduling";
import { OPENING_PLAN, openingKnobs, type PlanInput } from "@/lib/division-builder/model";
import { formatMaxEntrants } from "@/lib/format-max-entrants";
import { buildTemplateStages, STAGE_TEMPLATES, templatesForSport, type TemplateKnobs } from "@/lib/format-templates";
import { FORMAT_BOUNDS } from "@/lib/format-bounds";
import { sql } from "@/lib/db";
import { planFiniteInt } from "@/lib/__tests__/_plan-catalogue";
import type { ViewerPlan } from "@/lib/viewer-plan";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/o/org/c/comp/d/new",
}));

const en = enUi as Record<string, string>;
const BADMINTON: SportOption = { key: "badminton", name: "Badminton", variants: [{ key: "bwf", name: "BWF", system: true }], entrants: engineEntrantChoice("badminton") };
const OFFER = templatesForSport("badminton", ["individual"]).map((t) => t.key);
const plan = (entrants: number): PlanInput => ({ entrants, venues: 2, hours: 4, matchMinutes: 20 });
const viewOf = (template: string, entrants: number) =>
  formatPickerView({
    offer: OFFER,
    plan: plan(entrants),
    template,
    stages: buildTemplateStages(template, openingKnobs(entrants)),
    showAll: false,
    templateLocks: {},
    carryAllowed: true,
    standingsCarry: "none",
  });

describe("the builder's view carries the picked format's max entrants (W5 B4, F8)", () => {
  it("every offered template: the picked max is its first stage's at the knobs as they stand", () => {
    let withMax = 0;
    let checked = 0;
    for (const key of OFFER) {
      for (const entrants of [2, 16, 64]) {
        const want = formatMaxEntrants(buildTemplateStages(key, openingKnobs(entrants))[0]!);
        expect(viewOf(key, entrants).pickedMax, `${key} at ${entrants}`).toBe(want);
        if (want !== null) withMax++;
        checked++;
      }
    }
    expect(checked, "anti-vacuity: template x field pairs read").toBe(OFFER.length * 3);
    expect(withMax, "most formats have a max").toBeGreaterThan(checked / 2);
  });

  it("no picked drafts (the empty case): no max", () => {
    expect(formatPickerView({ ...viewInput("league", 16), stages: [] }).pickedMax).toBeNull();
  });

  it("GUARD: every field the plan box takes that is past an offered format's max is one the builder gates (the card says so; Next and Create refuse)", () => {
    // The plan box's ceiling, read off the rendered input (the builder's own bound). D8b (#290): the box follows the viewer's limit and
    // the picked format's maximum instead of a typed 64, so a planned field CAN pass an UNPICKED card's max (a league's 100, or 71 at two
    // legs, when the pass holds 128). Every such field must be one the builder gates (`maxGate`: the card is disabled saying why, Next and
    // Create refuse on the same field), or this reds: the gate is what makes a bigger box safe.
    // App PR B Task 7 (RB7-A11, E14): Americano and Mexicano answer the engine's 32 players, under the box's ceiling, and are gated the same way
    // (RB7-E14 below).
    const box = /<input[^>]*max="(\d+)"[^>]*data-testid="division-builder-plan-entrants"/.exec(builderHtml());
    expect(box, "the plan box renders, with a max").not.toBeNull();
    const ceiling = Number(box![1]);
    expect(ceiling, "the plan box renders a max").toBeGreaterThan(2);
    // B4 review m-7: the opening knobs alone left this green with `FORMAT_BOUNDS.legs.max` raised to 3 (a 64-entrant league of
    // three legs is 6,048 lines, max 58). The builder's knobs reach every value inside FORMAT_BOUNDS, so the sweep takes every
    // CORNER of them too (each knob at its min and its max, read from the bounds, never a literal), beside the opening knobs.
    const corners: TemplateKnobs[] = [];
    for (const legs of [FORMAT_BOUNDS.legs.min, FORMAT_BOUNDS.legs.max])
      for (const swissRounds of [FORMAT_BOUNDS.swissRounds.min, FORMAT_BOUNDS.swissRounds.max])
        for (const poolCount of [FORMAT_BOUNDS.pools.min, FORMAT_BOUNDS.pools.max])
          for (const qualified of [FORMAT_BOUNDS.qualify.min, FORMAT_BOUNDS.qualify.max]) corners.push({ legs, swissRounds, poolCount, qualified });
    // The opening knobs a field in the box can open at: they differ by the Swiss rounds that follow the field (one set per distinct answer).
    const openers = new Map<string, TemplateKnobs>();
    for (let entrants = 2; entrants <= ceiling; entrants++) openers.set(JSON.stringify(openingKnobs(entrants)), openingKnobs(entrants));
    const knobSets = [...openers.values(), ...corners];
    // A format's max does not move with the field once its knobs are fixed, so it is read once per card x knob set, and the field
    // is judged at its edges: at the max (never gated), one past it (gated, if the box reaches it), and at the box's own ceiling.
    let checked = 0;
    let past = 0;
    let pastOther = 0;
    for (const key of OFFER) {
      for (const knobs of knobSets) {
        const stages = buildTemplateStages(key, knobs);
        const max = formatMaxEntrants(stages[0]!);
        const gateAt = (entrants: number) => formatPickerView({ ...viewInput(key, entrants), stages }).maxGate(key);
        if (max === null || max >= ceiling) {
          expect(gateAt(ceiling), `${key} at ${JSON.stringify(knobs)}: nothing in the box is past its max (${max})`).toBeNull();
        } else {
          if (max >= 2) expect(gateAt(max), `${key} at ${JSON.stringify(knobs)}: at its max is not gated`).toBeNull();
          expect(gateAt(max + 1), `${key} at ${JSON.stringify(knobs)}: one past its max ${max} is gated`).toEqual({ max, entrants: max + 1 });
          expect(gateAt(ceiling), `${key} at ${JSON.stringify(knobs)}: the box's ceiling is gated`).toEqual({ max, entrants: ceiling });
          past++;
          if (!PAIR_ROTATION.includes(key)) pastOther++;
        }
        checked++;
      }
    }
    expect(corners.length, "every corner of the four knobs").toBe(16);
    expect(checked, "anti-vacuity: card x knob set").toBe(OFFER.length * knobSets.length);
    // Exactly the two rotation cards are past their 32 at every knob set, and the other cards past their max are on top of that.
    expect(OFFER.filter((k) => PAIR_ROTATION.includes(k)), "premise: badminton offers both").toEqual(PAIR_ROTATION);
    expect(past - pastOther).toBe(PAIR_ROTATION.length * knobSets.length);
    expect(ceiling, "premise: the box reaches past the engine's 32").toBeGreaterThan(AMERICANO_MAX_PLAYERS);
    // The control, so the sweep proves more than the pair: a card other than the rotations is past its max inside the box, and gated there.
    expect(pastOther, "a card other than the rotations is past its max somewhere in the box").toBeGreaterThan(0);
  });

  // D8b fix 1 (M3): the guard above asks the PICKED card, whose stages are the ones the view was built from. Every OTHER card is read at its
  // opening knobs (`maxGate`'s unpicked branch), and a field past a league's maximum is exactly what the box now lets an organiser type
  // while a different card is picked. The expected maximum is the engine's own, read for the same card at the same opening knobs.
  it("GUARD (unpicked): with another card picked, every card the typed field is past is gated at its opening knobs, with its own maximum", () => {
    const ceiling = Number(/<input[^>]*max="(\d+)"[^>]*data-testid="division-builder-plan-entrants"/.exec(builderHtml())![1]);
    const picked = "league";
    const leagueMax = formatMaxEntrants(buildTemplateStages(picked, openingKnobs(16))[0]!)!;
    expect(leagueMax, "premise: the box reaches past a league's maximum").toBeLessThan(ceiling);
    let checked = 0;
    let gated = 0;
    let gatedNonRotation = 0;
    for (const entrants of [leagueMax + 1, Math.floor((leagueMax + ceiling) / 2), ceiling]) {
      const view = formatPickerView({ ...viewInput(picked, entrants), stages: buildTemplateStages(picked, openingKnobs(entrants)) });
      for (const key of OFFER.filter((k) => k !== picked)) {
        const max = formatMaxEntrants(buildTemplateStages(key, openingKnobs(entrants))[0]!);
        const want = max !== null && entrants > max ? { max, entrants } : null;
        expect(view.maxGate(key), `${key} unpicked at ${entrants} (picked ${picked}, its max ${max})`).toEqual(want);
        checked++;
        if (want !== null) {
          gated++;
          if (!PAIR_ROTATION.includes(key)) gatedNonRotation++;
        }
      }
    }
    expect(checked, "anti-vacuity: three fields x every other offered card").toBe(3 * (OFFER.length - 1));
    expect(gated, "some unpicked card is gated").toBeGreaterThan(0);
    expect(gatedNonRotation, "and one that is not Americano or Mexicano (the mutant that spares every card but the pair)").toBeGreaterThan(0);
  });
});

const PAIR_ROTATION = ["americano", "mexicano"];

describe("RB7-A11 RB7-E14 the builder stops Americano and Mexicano at 32 players, with the guidance", () => {
  it("RB7-E14 the picked max shows 32; at 33 the card is gated and says the field cap, at 32 it is not", () => {
    let checked = 0;
    for (const key of PAIR_ROTATION) {
      expect(viewOf(key, 16).pickedMax, `${key}: the builder max`).toBe(AMERICANO_MAX_PLAYERS);
      expect(viewOf(key, AMERICANO_MAX_PLAYERS).maxGate(key), `${key} at the max`).toBeNull();
      const over = viewOf(key, AMERICANO_MAX_PLAYERS + 1).maxGate(key);
      expect(over, `${key} one past`).toEqual({ max: AMERICANO_MAX_PLAYERS, entrants: AMERICANO_MAX_PLAYERS + 1 });
      // And from another card's view (the unpicked card reads its opening knobs).
      expect(viewOf("league", AMERICANO_MAX_PLAYERS + 1).maxGate(key), `${key} unpicked`).toEqual(over);
      const msg = (k: string, vars?: Record<string, string | number>) => en[k]!.replace(/\{(\w+)\}/g, (_, v: string) => String(vars?.[v]));
      expect(formatMaxGateText("americano", over!, msg as never, "en"), "the field cap's guidance, from the en dictionary").toBe(
        en["americano.err.AMERICANO_FIELD_CAP"]!.replace("{max}", String(AMERICANO_MAX_PLAYERS)),
      );
      expect(en["americano.err.AMERICANO_FIELD_CAP"], "premise: the guidance says what to do").toMatch(/split/i);
      checked++;
    }
    expect(checked).toBe(2);
    // No other offered card is gated by its max at the plan box's ceiling (the guard above sweeps every field).
    expect(OFFER.filter((k) => viewOf(k, 64).maxGate(k) !== null).sort()).toEqual([...PAIR_ROTATION].sort());
  });
});

function viewInput(template: string, entrants: number) {
  return {
    offer: OFFER,
    plan: plan(entrants),
    template,
    stages: buildTemplateStages(template, openingKnobs(entrants)),
    showAll: false,
    templateLocks: {},
    carryAllowed: true,
    standingsCarry: "none" as const,
  };
}

let html: string | null = null;
function builderHtml(): string {
  html ??= renderToStaticMarkup(
    <DictProvider dict={enUi as Dict} locale="en">
      <DivisionBuilder orgTz="UTC" competitionId="c1" orgSlug="org" compSlug="comp" sports={[BADMINTON]} recentSports={["badminton"]} viewerPlan="community" />
    </DictProvider>,
  );
  return html;
}

describe("the picked card says the max (W5 B4, F8)", () => {
  it("exactly one card - the picked one - shows 'Up to {max} entrants' with that format's max", () => {
    const page = builderHtml();
    const start = page.indexOf('data-testid="division-builder-templates"');
    const end = page.indexOf("</fieldset>", start);
    expect(start, "the card grid renders").toBeGreaterThan(-1);
    const grid = page.slice(start, end);
    // Each card is a <label data-template="key"> around its radio: the picked card is the one whose radio is checked.
    const cards = grid.split("<label").slice(1);
    const pickedCards = cards.filter((c) => /<input[^>]*name="template"[^>]*\schecked=""/.test(c));
    expect(pickedCards, "one card is picked").toHaveLength(1);
    const key = /data-template="([^"]+)"/.exec(pickedCards[0]!)![1]!;
    expect(STAGE_TEMPLATES.some((t) => t.key === key), `picked ${key} is a template`).toBe(true);
    expect(pickedCards[0], "the max line sits on the picked card").toContain('data-testid="division-builder-max-entrants"');
    // The builder opens on its opening plan, with the picked format's opening knobs for that field.
    const shown = [...grid.matchAll(/data-testid="division-builder-max-entrants"[^>]*>([^<]*)</g)].map((m) => m[1]!);
    expect(shown, "one max line, on the picked card").toHaveLength(1);
    const max = formatMaxEntrants(buildTemplateStages(key, openingKnobs(OPENING_PLAN.entrants))[0]!);
    expect(max, `${key} has a max`).not.toBeNull();
    // The number in the reader's own grouping (en: 4,096), as every other count the builder shows.
    expect(shown[0]).toBe(en["divBuilder.card.maxEntrants"]!.replace("{max}", new Intl.NumberFormat("en").format(max!)));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Plan limits PR 2, B3: the builder states the limit BEFORE the wall. The picked card says how many entrants the plan allows and how many
// the format can start, in one line (`capLine`).
//
// Where the expected values come from, never from the code under test:
//   * the plan's figure is Community's `plan_entitlements` row, read straight from the table (`planFiniteInt`);
//   * the format's maximum is `formatMaxEntrants` of the template's own first stage, itself pinned against the real generators;
//   * which wording applies is the rule in the brief, written out here: the Community-and-Pro line only where the format can start more
//     than the plan allows (no maximum counts as more), the format's maximum alone otherwise, nothing when there is neither;
//   * the sentence is the dictionary's own entry in each language with the numbers put in, grouped the way that language groups them.
const HAS_DB = !!process.env.DATABASE_URL;
const KEY = "entrants.per_division.max";
const LOCALES = [
  { locale: "en", ui: enUi },
  { locale: "es", ui: esUi },
  { locale: "fr", ui: frUi },
  { locale: "nl", ui: nlUi },
] as const;

afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

type CapInput = { entrantCap?: number | null; viewerPlan?: ViewerPlan };
const viewWith = (template: string, entrants: number, cap: CapInput) =>
  formatPickerView({
    ...viewInput(template, entrants),
    ...(cap.entrantCap !== undefined ? { entrantCap: { cap: cap.entrantCap, community: cap.viewerPlan === "community", proFigure: null } } : {}),
  });

/** The builder as the page renders it, for a plan cap and a language. */
function renderBuilder(cap: CapInput, locale: (typeof LOCALES)[number]): string {
  return renderToStaticMarkup(
    <DictProvider dict={locale.ui as unknown as Dict} locale={locale.locale}>
      <DivisionBuilder orgTz="UTC"
        competitionId="c1"
        orgSlug="org"
        compSlug="comp"
        sports={[BADMINTON]}
        recentSports={["badminton"]}
        viewerPlan={cap.viewerPlan ?? "community"}
        {...(cap.entrantCap !== undefined ? { entrantCap: { cap: cap.entrantCap, community: cap.viewerPlan === "community", proFigure: null } } : {})}
      />
    </DictProvider>,
  );
}

/** The picked card's cap line as rendered: its kind and its text (the empty string and null when the card shows none). */
function capLineOf(page: string): { kind: string | null; text: string | null; count: number } {
  const lines = [...page.matchAll(/<span[^>]*data-testid="division-builder-max-entrants"[^>]*>([^<]*)</g)];
  const attr = lines[0] ? /data-cap-line="([^"]*)"/.exec(lines[0][0]) : null;
  // The markup escapes what the text carries (an apostrophe is `&#x27;`): read the text as a person would.
  const text = lines[0]?.[1]?.replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&") ?? null;
  return { kind: attr?.[1] ?? null, text, count: lines.length };
}

/** The key of the picked card: the one whose radio is checked (the same read the card's own test makes). */
function pickedTemplateOf(page: string): string {
  const start = page.indexOf('data-testid="division-builder-templates"');
  const grid = page.slice(start, page.indexOf("</fieldset>", start));
  const picked = grid.split("<label").slice(1).filter((c) => /<input[^>]*name="template"[^>]*\schecked=""/.test(c));
  expect(picked, "one card is picked").toHaveLength(1);
  return /data-template="([^"]+)"/.exec(picked[0]!)![1]!;
}

const grouped = (locale: string, n: number) => new Intl.NumberFormat(locale).format(n);
const sentence = (ui: Record<string, string>, key: string, vars: Record<string, string>) =>
  Object.entries(vars).reduce((text, [k, v]) => text.replaceAll(`{${k}}`, v), ui[key]!);

describe.skipIf(!HAS_DB)("the builder states the plan and format entrant limits before the wall (plan limits PR 2, B3)", () => {
  it("every offered template at 2, 16 and 64 entrants: the line is the rule's, for a Community viewer, a viewer with no plan cap, and a capped viewer who is not Community", async () => {
    const cap = await planFiniteInt(sql, "community", KEY);
    expect(cap, "premise: Community's figure is finite and a plan box can reach past it").toBeGreaterThan(1);
    const seen = { plan: 0, planNoMax: 0, format: 0, none: 0, noMaxTemplates: 0 };
    let checked = 0;
    for (const key of OFFER) {
      for (const entrants of [2, 16, 64]) {
        const max = formatMaxEntrants(buildTemplateStages(key, openingKnobs(entrants))[0]!);
        if (max === null) seen.noMaxTemplates++;
        // Community: the plan's figure binds, the format's maximum is what Pro adds - shown only when it is more than the plan's.
        const community = viewWith(key, entrants, { entrantCap: cap, viewerPlan: "community" }).capLine;
        const wantCommunity: CapLine = max === null || max > cap ? { kind: "plan", cap, max } : { kind: "format", max };
        expect(community, `${key} at ${entrants}, Community`).toEqual(wantCommunity);
        if (wantCommunity.kind === "plan") {
          if (max === null) seen.planNoMax++;
          else seen.plan++;
        } else seen.format++;
        // No plan cap (Pro, or an Event Pass on this competition): the format's maximum, no plan named; none when it has none.
        const open = viewWith(key, entrants, { entrantCap: null, viewerPlan: "pro" }).capLine;
        const wantOpen: CapLine = max === null ? { kind: "none" } : { kind: "format", max };
        expect(open, `${key} at ${entrants}, no plan cap`).toEqual(wantOpen);
        if (wantOpen.kind === "none") seen.none++;
        else seen.format++;
        // A finite cap on a viewer who is NOT Community (a staff cap, a size pack): never "Community"; what binds is the lower of the two.
        const capped = viewWith(key, entrants, { entrantCap: cap, viewerPlan: "pro" }).capLine;
        expect(capped, `${key} at ${entrants}, capped, not Community`).toEqual({ kind: "format", max: max === null ? cap : Math.min(cap, max) });
        expect(capped.kind, "a viewer who is not Community is never shown the Community line").not.toBe("plan");
        // The dialog's call (no plan cap given at all) is today's line: the format's maximum.
        expect(viewWith(key, entrants, {}).capLine, `${key} at ${entrants}, the Format dialog`).toEqual(wantOpen);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: template x field pairs read").toBe(OFFER.length * 3);
    expect(seen.plan, "Community: formats with a maximum above the plan's figure are in the sweep").toBeGreaterThan(0);
    expect(seen.planNoMax, "Community: formats with no maximum (a ladder) are in the sweep").toBeGreaterThan(0);
    expect(seen.none, "no plan cap: formats with no maximum show no line").toBeGreaterThan(0);
    expect(seen.noMaxTemplates, "the no-maximum templates are the ones the engine declares so").toBeGreaterThan(0);
  });

  it("a Pro viewer never sees 'Community': no plan cap shows the format's maximum alone, on the page and in the view", async () => {
    let checked = 0;
    for (const loc of LOCALES) {
      const ui = loc.ui as unknown as Record<string, string>;
      const page = renderBuilder({ entrantCap: null, viewerPlan: "pro" }, loc);
      const line = capLineOf(page);
      expect(line.count, `${loc.locale}: one line, on the picked card`).toBe(1);
      expect(line.kind).toBe("format");
      const max = formatMaxEntrants(buildTemplateStages(pickedTemplateOf(page), openingKnobs(OPENING_PLAN.entrants))[0]!);
      expect(max, "premise: the opening format has a maximum").not.toBeNull();
      expect(line.text).toBe(sentence(ui, "divBuilder.card.maxEntrants", { max: grouped(loc.locale, max!) }));
      expect(line.text, `${loc.locale}: no plan named`).not.toContain("Community");
      checked++;
    }
    expect(checked, "anti-vacuity: four languages").toBe(LOCALES.length);
  });

  it("a viewer with a finite limit who is not Community (a staff cap, a size pack) is shown the lower figure and never 'Community', through the page", async () => {
    const cap = await planFiniteInt(sql, "community", KEY);
    let checked = 0;
    for (const loc of LOCALES) {
      const ui = loc.ui as unknown as Record<string, string>;
      const page = renderBuilder({ entrantCap: cap, viewerPlan: "pro" }, loc);
      const line = capLineOf(page);
      const max = formatMaxEntrants(buildTemplateStages(pickedTemplateOf(page), openingKnobs(OPENING_PLAN.entrants))[0]!);
      expect(max, "premise: the opening format has a maximum above the limit, so the limit is the lower figure").toBeGreaterThan(cap);
      expect(line.kind, `${loc.locale}: the format line, not the plan's`).toBe("format");
      expect(line.text).toBe(sentence(ui, "divBuilder.card.maxEntrants", { max: grouped(loc.locale, cap) }));
      checked++;
    }
    expect(checked, "anti-vacuity: four languages").toBe(LOCALES.length);
  });

  it("the Community line on the page: the picked format's maximum next to the plan's figure, in each language's own words and grouping", async () => {
    const cap = await planFiniteInt(sql, "community", KEY);
    let checked = 0;
    for (const loc of LOCALES) {
      const ui = loc.ui as unknown as Record<string, string>;
      const page = renderBuilder({ entrantCap: cap, viewerPlan: "community" }, loc);
      const line = capLineOf(page);
      expect(line.count, `${loc.locale}: one line, on the picked card`).toBe(1);
      expect(line.kind, `${loc.locale}: the plan variant`).toBe("plan");
      const max = formatMaxEntrants(buildTemplateStages(pickedTemplateOf(page), openingKnobs(OPENING_PLAN.entrants))[0]!);
      expect(max, "premise: the opening format has a maximum above the plan's figure").toBeGreaterThan(cap);
      expect(line.text).toBe(sentence(ui, "divBuilder.card.capCommunity", { cap: grouped(loc.locale, cap), max: grouped(loc.locale, max!) }));
      checked++;
    }
    expect(checked, "anti-vacuity: four languages").toBe(LOCALES.length);
  });

  it("a format with no maximum shows the plan's figure and 'the format's maximum' (the no-maximum sentence), and a Pro viewer shows no line at all", async () => {
    const cap = await planFiniteInt(sql, "community", KEY);
    const noMax = OFFER.filter((k) => formatMaxEntrants(buildTemplateStages(k, openingKnobs(OPENING_PLAN.entrants))[0]!) === null);
    expect(noMax.length, "premise: the offer has formats with no maximum").toBeGreaterThan(0);
    for (const key of noMax) {
      expect(viewWith(key, OPENING_PLAN.entrants, { entrantCap: cap, viewerPlan: "community" }).capLine, `${key}, Community`).toEqual({ kind: "plan", cap, max: null });
      expect(viewWith(key, OPENING_PLAN.entrants, { entrantCap: null, viewerPlan: "pro" }).capLine, `${key}, Pro`).toEqual({ kind: "none" });
    }
  });

  it("each kind of line prints its own dictionary sentence in every language, with the figures grouped as that language groups them", async () => {
    const cap = await planFiniteInt(sql, "community", KEY);
    // A figure large enough to carry a thousands separator in every language, so a number printed without the locale's grouping differs.
    const big = 4096;
    let checked = 0;
    for (const loc of LOCALES) {
      const ui = loc.ui as unknown as Record<string, string>;
      const msg = (key: string, vars?: Record<string, string | number>) => sentence(ui, key, Object.fromEntries(Object.entries(vars ?? {}).map(([k, v]) => [k, String(v)])));
      const cases: [CapLine, string][] = [
        [{ kind: "format", max: big }, sentence(ui, "divBuilder.card.maxEntrants", { max: grouped(loc.locale, big) })],
        [{ kind: "plan", cap, max: big }, sentence(ui, "divBuilder.card.capCommunity", { cap: grouped(loc.locale, cap), max: grouped(loc.locale, big) })],
        [{ kind: "plan", cap, max: null }, sentence(ui, "divBuilder.card.capCommunityNoMax", { cap: grouped(loc.locale, cap) })],
      ];
      for (const [line, want] of cases) {
        expect(capLineText(line, msg as never, loc.locale), `${loc.locale}: ${line.kind}${line.kind === "plan" && line.max === null ? " (no maximum)" : ""}`).toBe(want);
        expect(want, `${loc.locale}: no placeholder is left unfilled`).not.toMatch(/[{}]/);
        checked++;
      }
      expect(ui["divBuilder.card.capCommunity"], `${loc.locale}: the two Community sentences differ`).not.toBe(ui["divBuilder.card.capCommunityNoMax"]);
    }
    expect(checked, "anti-vacuity: three kinds in four languages").toBe(LOCALES.length * 3);
  });

  it("the empty cases: nothing picked, nothing to say; and the differential at the plan's figure", async () => {
    const cap = await planFiniteInt(sql, "community", KEY);
    expect(capLine(null, null, true, false), "no plan cap and no maximum").toEqual({ kind: "none" });
    expect(capLineText({ kind: "none" }, (() => "should not be asked") as never, "en"), "nothing to say is no text, so the card prints no line").toBeNull();
    expect(formatPickerView({ ...viewInput("league", 16), stages: [], entrantCap: { cap, community: true, proFigure: null } }).capLine, "no drafts picked").toEqual({ kind: "none" });
    expect(formatPickerView({ ...viewInput("league", 16), stages: [] }).capLine, "no drafts picked, no cap").toEqual({ kind: "none" });
    // Below, at and above the plan's figure: the plan variant only where the format can start MORE than the plan allows.
    expect(capLine(cap, cap - 1, true, false), "a format that starts fewer than the plan allows").toEqual({ kind: "format", max: cap - 1 });
    expect(capLine(cap, cap, true, false), "a format that starts exactly what the plan allows: nothing for Pro to add").toEqual({ kind: "format", max: cap });
    expect(capLine(cap, cap + 1, true, false), "a format that starts one more").toEqual({ kind: "plan", cap, max: cap + 1 });
    expect(capLine(cap, null, true, false), "a format with no maximum").toEqual({ kind: "plan", cap, max: null });
    expect(capLine(null, cap, true, false), "no plan cap").toEqual({ kind: "format", max: cap });
    expect(capLine(cap, cap + 1, false, false), "a capped viewer who is not Community").toEqual({ kind: "format", max: cap });
    expect(capLine(cap, cap - 1, false, false)).toEqual({ kind: "format", max: cap - 1 });
    expect(capLine(cap, null, false, false)).toEqual({ kind: "format", max: cap });
  });
});
