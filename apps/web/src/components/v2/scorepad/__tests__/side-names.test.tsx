// G9 #110 (owner, 2026-12-21: "names everywhere on the pad, every sport and mode that today says Home/Away"): the pad and
// its log said "Home" and "Away" ("Points — Home", "Rally recorded — Home") while the card above named the two sides.
// Every side whose entrant has a non-blank name is now called by that name wherever the pad says a side word. A side
// whose name is blank keeps the word (Home/Away) — the only thing left to call it.
//
// History: sign-off 2026-11-12 named only a side with NO members (a quick match's name-only entrant), and the per-fixture
// ruling of 2026-11-13 named both sides when either was name-only. Both were controller rulings; the owner's answer
// supersedes them with one rule.
//
// Driven through the REAL producer and consumer (AGENTS.md class 1, the inert seam): `ScorePad` (registry.tsx) builds the
// words from the two `SideInfo`s, hands them to the skin factory AND to the real `PadHostV3`, and the server-rendered
// markup is what is read — the tile grid's sublabels and the scorebug's halves, in the words a person sees. Swept over
// every engine sport, each at the engine's default cfg after `core.start`, rostered and name-only.
//
// The set-score sheets' titles ("Points — Home") were their own keys and never went through the side word; they now say
// "{side}", and the sheet fills it from the same seam (guided-sheet.tsx `stepTitle`).
import { describe, expect, it } from "vitest";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ModuleEvent } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { makeEnvelope } from "@seazn/engine/testkit";
import { DictProvider } from "@/components/i18n/dict-provider";
import type { Dict } from "@/lib/i18n-constants";
import { t as tRuntime } from "@/lib/i18n-runtime";
import en from "@/dictionaries/en/ui.json";
import type { MemberIn, SideInfo } from "@/components/v2/fixture-console";
import { ScorePad } from "../registry";
import { GuidedSheet, stepTitle } from "../v3/guided-sheet";
import { resolvePad } from "../v3/registry";
import { sideWordsFrom, withSideWords } from "../v3/side-words";
import type { TFn } from "../v3/context-strip";
import { liveView } from "../v3/__tests__/_views";

type Side = "home" | "away";
const SIDES: readonly Side[] = ["home", "away"];
// Names no side-word key resolves to, so a fallback cannot pass for a name.
const NAMES: Record<Side, string> = { home: "Red Bibs", away: "Blue Bibs" };
const WORD: Record<Side, string> = { home: en["scorepad.attribution.home"], away: en["scorepad.attribution.away"] };
const SPORTS = builtinModules.map((m) => m.key);

const member = (id: string, name: string): MemberIn => ({
  person_id: id,
  full_name: name,
  squad_number: null,
  default_position_key: null,
  is_captain: false,
  roles: [],
});

function side(s: Side, rostered: boolean, name: string): SideInfo {
  return {
    id: `ent-${s}`,
    name,
    // A quick match's side: the name, nothing else. Rostered: one member, as an organiser's team entrant has (no `kind`,
    // so the entrant's display name is its own name, never the member's).
    members: rostered ? [member(`p-${s}`, s === "home" ? "Asha Rao" : "Bo Lindqvist")] : [],
    lineup: [],
  };
}

/** The engine's default cfg; a sport with no defaults (generic) at the first variant the engine declares for it. */
function cfgOf(mod: (typeof builtinModules)[number]): Record<string, unknown> {
  const defaults = mod.configSchema.safeParse({});
  if (defaults.success) return defaults.data as Record<string, unknown>;
  const first = Object.values(mod.variants ?? {})[0];
  if (first === undefined) throw new Error(`${mod.key} has no default cfg and declares no variant`);
  return mod.configSchema.parse(first) as Record<string, unknown>;
}

function render(sportKey: string, rostered: Record<Side, boolean>, names: Record<Side, string> = NAMES): string {
  const mod = builtinModules.find((m) => m.key === sportKey)!;
  const started = [makeEnvelope(1, { type: "core.start", payload: {} } as ModuleEvent)];
  return renderToStaticMarkup(
    createElement(
      DictProvider,
      { dict: en as unknown as Dict, locale: "en" } as ComponentProps<typeof DictProvider>,
      createElement(ScorePad, {
        fixtureId: `fx-${sportKey}`,
        sportKey,
        moduleVersion: mod.version,
        resolvedConfig: cfgOf(mod),
        home: side("home", rostered.home, names.home),
        away: side("away", rostered.away, names.away),
        initialEvents: started,
        auth: { kind: "device_link", token: "dl_test" },
        identity: { recordedBy: null, deviceLinkId: "dl-1" },
        entitlements: {},
        stageKind: "league",
        rulesVersion: 1,
        canOrganise: false,
      }),
    ),
  );
}

/** The text of every element in the markup: a tile sublabel, a scorebug half's who line. */
const wholeTexts = (html: string): string[] =>
  [...html.matchAll(/>([^<>]+)</g)].map((m) => m[1]!.replace(/&amp;/g, "&").trim()).filter((s) => s.length > 0);

/** Whether any element says the side word: as its whole text, or as a word in it (chess's "Home · White"). Case-sensitive,
 *  so a sentence's lower-case "home" is not the word. */
const saysWord = (texts: readonly string[], word: string): boolean => {
  const re = new RegExp(`(^|[^\\p{L}])${word}([^\\p{L}]|$)`, "u");
  return texts.some((x) => re.test(x));
};

const BLANK: Record<Side, string> = { home: "", away: "" };
const BOTH = { home: true, away: true };
const NEITHER = { home: false, away: false };

/** The sports whose pad says NO side word even when both names are blank: there is no word for a name to stand in.
 *  Read off the render, never typed; the test below says which they are today. */
const WORDLESS = SPORTS.filter((k) => {
  const texts = wholeTexts(render(k, BOTH, BLANK));
  return !SIDES.some((s) => saysWord(texts, WORD[s]));
});

describe("every side with a name is called by it on the pad, in every sport (G9 #110)", () => {
  it("the sports whose pad says no side word at all: cricket (its scorebug names the batting side by name)", () => {
    expect(WORDLESS).toEqual(["cricket"]);
  });

  it("rostered or name-only, each way round: no element reads Home or Away, and each side's name is on the pad", () => {
    expect(SPORTS.length, "anti-vacuity: the engine registers sports").toBeGreaterThan(0);
    const shapes = [BOTH, NEITHER, { home: true, away: false }, { home: false, away: true }];
    let checked = 0;
    const faults: string[] = [];
    for (const sportKey of SPORTS) {
      if (WORDLESS.includes(sportKey)) continue; // says no side word (pinned above)
      for (const rostered of shapes) {
        const texts = wholeTexts(render(sportKey, rostered));
        const which = `${sportKey} (home ${rostered.home ? "rostered" : "name-only"}, away ${rostered.away ? "rostered" : "name-only"})`;
        for (const s of SIDES) {
          if (saysWord(texts, WORD[s])) faults.push(`${which}: an element reads "${WORD[s]}"`);
          if (!texts.some((x) => x.includes(NAMES[s]))) faults.push(`${which}: "${NAMES[s]}" is nowhere`);
          checked++;
        }
      }
    }
    expect(faults.join("\n")).toBe("");
    expect(checked).toBe((SPORTS.length - WORDLESS.length) * shapes.length * 2);
  });

  it("a side whose name is blank keeps its side word, beside a named side", () => {
    let checked = 0;
    const faults: string[] = [];
    for (const sportKey of SPORTS) {
      if (WORDLESS.includes(sportKey)) continue;
      const texts = wholeTexts(render(sportKey, BOTH, { home: "", away: NAMES.away }));
      if (!saysWord(texts, WORD.home)) faults.push(`${sportKey}: no element reads "${WORD.home}"`);
      if (saysWord(texts, WORD.away)) faults.push(`${sportKey}: an element reads "${WORD.away}" though away has a name`);
      if (!texts.some((x) => x.includes(NAMES.away))) faults.push(`${sportKey}: "${NAMES.away}" is nowhere`);
      checked++;
    }
    expect(faults.join("\n")).toBe("");
    expect(checked).toBe(SPORTS.length - WORDLESS.length);
  });

  it("cricket's scorebug names the batting side through the real ScorePad, rostered or not", () => {
    // After `core.start` with no toss the engine sends the home side in (`battingFirst`); the label is the dictionary's own.
    const label = en["scorepad.skin.cricket.scorebug.battingSide"].replace("{side}", NAMES.home);
    expect(label, "premise: the label is not the bare name").not.toBe(NAMES.home);
    for (const rostered of [NEITHER, BOTH]) expect(wholeTexts(render("cricket", rostered)), `rostered ${rostered.home}`).toContain(label);
  });
});

describe("a sheet step that asks about one side names it (G9 #110: \"Points — Home\")", () => {
  const enT: TFn = (key, vars) => tRuntime(en as unknown as Dict, key as never, vars);
  const named = withSideWords(enT, sideWordsFrom(NAMES));

  it("every sport's sheets, at its default and every declared variant: each {side} title is reached and names its side", () => {
    // What must be reached: every sheet title the dictionary words with {side} — read off the copy, never typed here.
    const owed = Object.entries(en as Record<string, string>)
      .filter(([key, value]) => key.includes(".sheet.") && key.endsWith(".title") && value.includes("{side}"))
      .map(([key]) => key);
    expect(owed.length, "anti-vacuity: the dictionary has {side} sheet titles").toBeGreaterThan(0);
    const reached = new Set<string>();
    let checked = 0;
    const faults: string[] = [];
    for (const mod of builtinModules) {
      const cfgs = [cfgOf(mod), ...Object.values(mod.variants ?? {}).map((v) => mod.configSchema.parse(v) as Record<string, unknown>)];
      for (const cfg of cfgs) {
        const sheets = resolvePad(mod.key, named).sheets?.(liveView(mod.key, { cfg })) ?? {};
        for (const [sheetId, spec] of Object.entries(sheets)) {
          for (const step of spec.steps) {
            const raw = (en as Record<string, string>)[step.title] ?? "";
            const stepSide = "side" in step ? step.side : undefined;
            if (!raw.includes("{side}")) continue;
            const where = `${mod.key} ${sheetId}/${step.id}`;
            if (stepSide === undefined) {
              faults.push(`${where}: the title says {side} but the step names no side`);
              continue;
            }
            const text = stepTitle(step, named);
            if (!text.includes(NAMES[stepSide])) faults.push(`${where}: "${text}" does not name ${NAMES[stepSide]}`);
            if (text.includes("{side}") || text.includes(WORD[stepSide])) faults.push(`${where}: "${text}"`);
            reached.add(step.title);
            checked++;
          }
        }
      }
    }
    expect(faults.join("\n")).toBe("");
    expect(owed.filter((key) => !reached.has(key)), "a {side} title no sheet reached").toEqual([]);
    expect(checked).toBeGreaterThanOrEqual(owed.length);
  });

  it("the badminton set-score sheet, rendered: the field and its title read the home side's name", () => {
    const view = liveView("badminton");
    const spec = resolvePad("badminton", named).sheets!(view)["setScore"]!;
    const views = { home: { squad: view.squads.home }, away: { squad: view.squads.away } };
    const html = renderToStaticMarkup(createElement(GuidedSheet, { spec, views, personNames: {}, t: named, onComplete: () => {} }));
    const title = en["pad.badminton.sheet.setScore.home.title"].replace("{side}", NAMES.home);
    expect(html).toContain(`aria-label="${title}"`);
    expect(html).toContain(title);
    // A blank name: the side word stands in.
    const blank = withSideWords(enT, sideWordsFrom({ home: " ", away: NAMES.away }));
    const htmlBlank = renderToStaticMarkup(createElement(GuidedSheet, { spec, views, personNames: {}, t: blank, onComplete: () => {} }));
    expect(htmlBlank).toContain(`aria-label="${en["pad.badminton.sheet.setScore.home.title"].replace("{side}", WORD.home)}"`);
  });
});

describe("sideWordsFrom / withSideWords — the empty cases", () => {
  const echo = (key: string, vars?: Record<string, string | number>) => (vars ? `${key}${JSON.stringify(vars)}` : key);

  it("every non-blank name is a word, trimmed; a blank or missing name gives none (the side keeps Home/Away)", () => {
    expect(sideWordsFrom({ home: "Ada", away: " Blue Bibs " })).toEqual({ home: "Ada", away: "Blue Bibs" });
    expect(sideWordsFrom({ home: "  ", away: "Blue Bibs" })).toEqual({ away: "Blue Bibs" });
    expect(sideWordsFrom({ home: "   ", away: "" })).toEqual({});
    expect(sideWordsFrom({})).toEqual({});
  });

  it("no words hands back the same translator; with words, only the two side-word keys change", () => {
    expect(withSideWords(echo, {})).toBe(echo);
    const t = withSideWords(echo, { home: "Red Bibs" });
    expect(t("scorepad.attribution.home")).toBe("Red Bibs");
    expect(t("scorepad.attribution.away"), "a side without a word keeps its key").toBe("scorepad.attribution.away");
    expect(t("pad.sanction.endsMatch", { side: "x" })).toBe('pad.sanction.endsMatch{"side":"x"}');
  });
});
