// C9 review 2, N1, with the owner's n3 "yes" (2026-11-03): the Format step reads the kinds the DIVISION will take - the
// one kind shown on Who plays, picked or left at the sport's default - not only the sport's. Americano and Mexicano
// rotate individual players into pairs (usecases/stages/generators.ts americanoGen plays one person per entrant), so a division narrowed to
// Pairs or Teams cannot play them: never the opening, never pickable, and Next refuses one picked anyway (a stale tap).
// W7a Task 11 (RB7-S5, R1; OWNER 330 pick 5 "A") CHANGED the old "no card": the two cards now STAY on show, disabled, each saying
// why with a help link (`data-pair-refused`, `division-builder-pair-reason-<key>`), so an organiser learns they exist and what unlocks them.
// The same pick covers a generic Win/Loss division (it records no points to rank by). Expected sets come from the engine's entrant models and the server's pair-minting stage kinds
// (PAIR_MINTING_STAGE_KINDS), restated here - never from the builder's own offer functions.
import { describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel, type EntrantKind } from "@seazn/engine/sport";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { DivisionBuilder, type SportOption } from "@/components/v2/division-builder";
import { STAGE_TEMPLATES } from "@/lib/format-templates";
import { PAIR_MINTING_STAGE_KINDS } from "@/lib/chess-individual-only-rule";
import { sportOptionsFrom } from "@/lib/sport-options";
import uiEn from "@/dictionaries/en/ui.json";
import {
  byTestId,
  currentStep,
  rulesDraft,
  goToStep,
  next,
  pickTemplate,
  pickedTemplate,
  setName,
  stepError,
  templateCards,
  templateKeys,
  visibleTemplateKeys,
  type BuilderIsland,
} from "./_division-builder-driver";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/o/org/c/comp/d/new",
}));
vi.mock("@/components/i18n/dict-provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/i18n/dict-provider")>()),
  useLocale: () => "en" as const,
}));

const UI = uiEn as Record<string, string>;
const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_m, k: string) => v[k]!);

const modelOf = (key: string) => {
  const m = builtinModules.find((x) => x.key === key);
  if (!m) throw new Error(`no engine module ${key}`);
  return effectiveEntrantModel(m.entrantModel ?? null, null);
};
/** Every builtin sport as the page hands it to the builder: the engine's variant presets and entrant model. */
const ALL: SportOption[] = sportOptionsFrom(
  builtinModules.map((m) => ({ key: m.key, name: m.key })),
  builtinModules.flatMap((m) => Object.entries(m.variants as Record<string, Record<string, unknown>>).map(([key, config]) => ({ sport_key: m.key, key, name: key, is_system: true, config }))),
  (key) => ({ kinds: modelOf(key).kinds, defaultKind: modelOf(key).defaultKind }),
);
const sportOf = (key: string): SportOption => ALL.find((s) => s.key === key)!;

/** The formats whose stages mint pairs from individual players (the server's list), by template key. */
const MINTS_PAIRS = STAGE_TEMPLATES.filter((t) => t.build({ qualified: 4, swissRounds: 3, poolCount: 2, legs: 1 }).some((s) => PAIR_MINTING_STAGE_KINDS.includes(s.kind))).map((t) => t.key);

function mount(sport: SportOption) {
  return renderIsland(DivisionBuilder, {
    orgTz: "UTC",
    competitionId: "c1",
    orgSlug: "org",
    compSlug: "comp",
    sports: [sport],
    constraintsAllowed: true,
    archivedSlotsExplainRefusal: false,
    viewerPlan: "pro",
  });
}
type H = ReturnType<typeof mount>;

function pickKind(h: H, kind: EntrantKind) {
  const chip = h.tree().find((e) => e.type === "label" && propsOf(e)["data-entrant-kind"] === kind);
  if (!chip) throw new Error(`no ${kind} chip`);
  (propsOf(walk(chip).find((e) => e.type === "input")!).onChange as () => void)();
}
/** Who plays filled (and the kind, unless it is the default), then Next onto Format. */
function toFormat(sportKey: string, kind?: EntrantKind): H {
  const h = mount(sportOf(sportKey));
  if (kind !== undefined && kind !== modelOf(sportKey).defaultKind) pickKind(h, kind);
  setName(h, "Open");
  next(h);
  if (currentStep(h) !== "format") throw new Error(`${sportKey}: Next did not reach Format (${stepError(h) ?? "no reason"})`);
  return h;
}
/** A card's radio handler, captured now: a later call is a stale tap on a card the screen may no longer render. */
function radioHandler(h: H, key: string): () => void {
  const card = templateCards(h).find((e) => propsOf(e)["data-template"] === key);
  if (!card) throw new Error(`no ${key} card`);
  return propsOf(walk(card).find((e) => e.type === "input" && propsOf(e).type === "radio")!).onChange as () => void;
}

/** The takes word the refusal names for a division of this kind (`pairFormatTakes`'s answer, stated here from the sport's declared kinds). */
function pairTakes(kinds: readonly string[], kind: string): string {
  void kinds;
  return kind === "team" ? "teams" : kind === "pair" ? "pairs" : "none";
}

const cardOf = (h: BuilderIsland, key: string) => templateCards(h).find((e) => propsOf(e)["data-template"] === key);
const refusedOf = (h: BuilderIsland, key: string) => propsOf(cardOf(h, key)!)["data-pair-refused"] as string | undefined;
const radioOf = (h: BuilderIsland, key: string) => propsOf(walk(cardOf(h, key)!).find((e) => e.type === "input" && propsOf(e).type === "radio")!);
const textIn = (el: ReturnType<typeof cardOf>) => textOf(el!);

describe("N1 / RB7-R1: the Format step keeps the partner-rotation cards, usable only where the DIVISION's kind can play them", () => {
  it("premise: the formats that mint pairs are the owner's two, Americano and Mexicano", () => {
    expect([...MINTS_PAIRS].sort()).toEqual(["americano", "mexicano"]);
  });

  it("RB7-R1 the builder offers no usable americano for a team-only division: every sport x every kind it allows (counts)", () => {
    let checked = 0;
    const gated: string[] = [];
    const usable: string[] = [];
    for (const m of builtinModules) {
      const model = modelOf(m.key);
      // The sport's own offer of a partner-rotation format (fix round 1, I5): its engine model holds individuals AND
      // pairs, and it is not chess (individual-only by ruling).
      const sportOffersThem = model.kinds.includes("individual") && model.kinds.includes("pair") && m.key !== "boardgame";
      for (const kind of model.kinds) {
        const h = toFormat(m.key, kind);
        const want = sportOffersThem && kind === "individual";
        const where = `${m.key} ${kind}`;
        const pairCards = templateKeys(h).filter((k) => MINTS_PAIRS.includes(k));
        // Pick 5 "A": a sport that offers the formats shows both cards for every kind; one that never offers them shows neither.
        expect(pairCards.sort(), where).toEqual(sportOffersThem ? [...MINTS_PAIRS].sort() : []);
        for (const k of pairCards) {
          const refused = refusedOf(h, k);
          const isUsable = want && (m.key !== "generic" || refused === undefined);
          if (!want) {
            expect(refused, `${where}: ${k} says why`).toBe("PAIR_FORMAT_NEEDS_INDIVIDUALS");
            expect(propsOf(cardOf(h, k)!)["aria-disabled"], `${where}: ${k} is disabled`).toBe("true");
            expect(radioOf(h, k).disabled, `${where}: ${k}'s radio`).toBe(true);
            expect(textIn(cardOf(h, k))).toContain(UI[`divset.err.pairFormatNeedsIndividuals.${pairTakes(model.kinds, kind)}`]!);
            expect(visibleTemplateKeys(h), `${where}: ${k} is on show, not folded away`).toContain(k);
          }
          (isUsable ? usable : gated).push(`${where} ${k}`);
        }
        if (!want) expect(MINTS_PAIRS, `${where}: the opening`).not.toContain(pickedTemplate(h));
        expect(pickedTemplate(h), `${where}: one card is picked`).toBeDefined();
        checked++;
      }
    }
    expect(checked).toBe(builtinModules.reduce((n, m) => n + modelOf(m.key).kinds.length, 0));
    // The review's list: badminton, tennis, table tennis and carrom with Pairs; generic with Teams (and Pairs).
    const kindGated = [...new Set(gated.map((g) => g.split(" ").slice(0, 2).join(" ")))].sort();
    // Plus a generic division of Individuals: its opening variant is Win/Loss, which records no points (RB7-S5 below says it).
    expect(kindGated).toEqual(["badminton pair", "carrom pair", "generic individual", "generic pair", "generic team", "tabletennis pair", "tennis pair"]);
    expect(refusedOf(toFormat("generic"), "americano"), "premise: generic opens on Win/Loss").toBe("PAIR_FORMAT_NEEDS_SCORE");
    // The positive pair (n3 narrows an untouched badminton to individuals, which still plays Americano).
    expect([...new Set(usable.map((g) => g.split(" ").slice(0, 2).join(" ")))].sort()).toEqual(["badminton individual", "carrom individual", "tabletennis individual", "tennis individual"]);
  });

  it("only the usability moves: badminton at Pairs shows exactly badminton at Individuals' cards, the two partner-rotation ones disabled", () => {
    const individuals = templateKeys(toFormat("badminton")).sort();
    const pairs = toFormat("badminton", "pair");
    expect(templateKeys(pairs).sort()).toEqual(individuals);
    const disabled = templateCards(pairs).filter((e) => propsOf(e)["aria-disabled"] === "true").map((e) => propsOf(e)["data-template"] as string);
    expect(disabled.sort()).toEqual([...MINTS_PAIRS].sort());
  });

  it("a picked Americano, then Who plays → Pairs: the pick is dropped to where a Pairs division opens; Individuals again makes the card usable, not the pick", () => {
    const pairsOpening = pickedTemplate(toFormat("badminton", "pair"));
    expect(MINTS_PAIRS).not.toContain(pairsOpening);
    const h = toFormat("badminton");
    pickTemplate(h, "americano");
    expect(pickedTemplate(h)).toBe("americano");
    goToStep(h, "who");
    pickKind(h, "pair");
    next(h);
    expect(currentStep(h)).toBe("format");
    expect(pickedTemplate(h), "the dropped pick lands on the Pairs division's opening").toBe(pairsOpening);
    expect(refusedOf(h, "americano"), "the card stays, disabled").toBe("PAIR_FORMAT_NEEDS_INDIVIDUALS");
    // Back to Individuals: the card is usable again; the pick was dropped, so the opening (not a remembered Americano) decides.
    goToStep(h, "who");
    pickKind(h, "individual");
    next(h);
    expect(refusedOf(h, "americano")).toBeUndefined();
    expect(pickedTemplate(h)).toBe(pickedTemplate(toFormat("badminton")));
  });

  it("a pick the kind CAN play survives the kind change: League picked, then Pairs, stays League", () => {
    const h = toFormat("badminton");
    pickTemplate(h, "league");
    goToStep(h, "who");
    pickKind(h, "pair");
    next(h);
    expect(pickedTemplate(h)).toBe("league");
  });

  it("Next refuses a partner-rotation format the division cannot play (a stale tap after the kind changed), naming it; a playable pick clears it", () => {
    const h = toFormat("badminton");
    const staleAmericano = radioHandler(h, "americano");
    goToStep(h, "who");
    pickKind(h, "pair");
    next(h);
    expect(refusedOf(h, "americano"), "premise: the card is disabled").toBe("PAIR_FORMAT_NEEDS_INDIVIDUALS");
    staleAmericano();
    next(h);
    expect(currentStep(h), "Next stays on Format").toBe("format");
    expect(stepError(h)).toBe(fill(UI["divBuilder.err.formatKind"]!, { format: UI["format.template.americano.label"]! }));
    // The cleared pair: a format the Pairs division plays clears the refusal, and Next leaves Format.
    pickTemplate(h, "league");
    expect(stepError(h)).toBeNull();
    next(h);
    expect(currentStep(h)).toBe("rules");
  });

  it("Review jumps refuse it too: the step nav cannot carry the stale pick past Format", () => {
    const h = toFormat("badminton");
    const staleMexicano = radioHandler(h, "mexicano");
    goToStep(h, "who");
    pickKind(h, "pair");
    next(h);
    staleMexicano();
    goToStep(h, "review");
    expect(currentStep(h)).toBe("format");
    expect(stepError(h)).toBe(fill(UI["divBuilder.err.formatKind"]!, { format: UI["format.template.mexicano.label"]! }));
    expect(byTestId(h, "division-builder-create")).toBeUndefined();
  });
});

// W7a Task 11 (RB7-S5; OWNER 330 pick 5 "A"): a generic Win/Loss division records only a winner, so Americano and Mexicano - which rank by
// points - stay on show, disabled, saying why with a help link; Score rules (the generic `score` variant) makes them usable.
describe("RB7-S5 the builder shows the americano guidance for a generic Win/Loss division", () => {
  it("Win/Loss: both cards disabled with the needs-score reason and a help link; not the opening; Score rules brings them back", () => {
    const h = toFormat("generic");
    rulesDraft(h).onVariantChange("win_loss");
    goToStep(h, "format");
    expect(MINTS_PAIRS.length, "anti-vacuity: two cards checked").toBe(2);
    for (const k of MINTS_PAIRS) {
      expect(refusedOf(h, k), k).toBe("PAIR_FORMAT_NEEDS_SCORE");
      expect(propsOf(cardOf(h, k)!)["aria-disabled"], `${k} is disabled`).toBe("true");
      expect(radioOf(h, k).disabled).toBe(true);
      expect(textIn(cardOf(h, k))).toContain(UI["divset.err.pairFormatNeedsScore"]!);
      const help = walk(cardOf(h, k)!).find((e) => propsOf(e)["data-testid"] === `division-builder-pair-help-${k}`);
      expect(help, `${k} links its guide`).toBeDefined();
      expect(propsOf(help!).href).toBe("/help/formats/americano");
      expect(visibleTemplateKeys(h), `${k} is on show`).toContain(k);
    }
    expect(MINTS_PAIRS).not.toContain(pickedTemplate(h));
    // Score rules: usable again.
    rulesDraft(h).onVariantChange("score");
    goToStep(h, "format");
    for (const k of MINTS_PAIRS) expect(refusedOf(h, k), `${k} with Score rules`).toBeUndefined();
  });

  it("a stale pick of Americano that outlived the switch to Win/Loss is refused by Next, naming the rule", () => {
    const h = toFormat("generic");
    rulesDraft(h).onVariantChange("score");
    goToStep(h, "format");
    pickTemplate(h, "americano");
    expect(pickedTemplate(h)).toBe("americano");
    rulesDraft(h).onVariantChange("win_loss");
    goToStep(h, "format");
    next(h);
    expect(currentStep(h), "Next stays on Format").toBe("format");
    expect(stepError(h)).toBe(UI["divset.err.pairFormatNeedsScore"]);
  });

  it("hides 'You can change this later on the Entrants tab.' on single-kind sports (e.g. football) and keeps it on multi-kind sports", () => {
    const football = mount(sportOf("football"));
    expect(football.text()).not.toContain(UI["divBuilder.entrants.later"]!);
    const badminton = mount(sportOf("badminton"));
    expect(badminton.text()).toContain(UI["divBuilder.entrants.later"]!);
  });
});
