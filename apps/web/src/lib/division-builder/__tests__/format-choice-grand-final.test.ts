// W6 app PR B, Task 10 (X-DE-9; R24 picks 1 and 2; carry from Task 9's review): the builder and the Format dialog SEND the grand-final choice
// on every double-elimination stage of the format, and what they send is the organiser's CURRENT choice - never the template's own `true`.
//
// The carry that binds this file: `replaceStages` keeps a stored `bracketReset` only when the incoming stage's key is ABSENT. The builder's draft
// for the double_elim template carries an explicit `true`, so a re-Apply that sent the template's draft would overwrite an organiser's "Single
// match". EXPECTED VALUES come from the template builder's own drafts and from the stored stages the dialog opens on, never a table typed here.
import { describe, expect, it } from "vitest";
import { CreateStages } from "@/server/api-v1/schemas";
import { STAGE_TEMPLATES, buildTemplateStages } from "@/lib/format-templates";
import { bracketResetOf } from "@/lib/grand-final";
import { formatChoiceFromStages, formatKnobsShown, formatStagesFor, type FormatKnobValues } from "../format-choice";

const BASE = { qualified: 4, swissRounds: 3, poolCount: 2, legs: 1, standingsCarry: "none" as const, thirdPlace: "shared" as const };
const knobs = (bracketReset: boolean): FormatKnobValues => ({ ...BASE, bracketReset });
const draftsOf = (template: string) => buildTemplateStages(template, { qualified: 4, swissRounds: 3, poolCount: 2, legs: 1 });
const DOUBLE_ELIM_FORMATS = STAGE_TEMPLATES.map((t) => t.key).filter((key) => draftsOf(key).some((d) => d.kind === "double_elim"));
const OTHER_FORMATS = STAGE_TEMPLATES.map((t) => t.key).filter((key) => !DOUBLE_ELIM_FORMATS.includes(key));

describe("X-DE-9 the control is on screen exactly for a format that draws a double elimination", () => {
  it("every template is sorted by what its own drafts build, and both sides are non-empty", () => {
    expect(DOUBLE_ELIM_FORMATS.length, "formats with a double elimination").toBeGreaterThan(0);
    expect(OTHER_FORMATS.length, "formats without one").toBeGreaterThan(0);
    for (const t of DOUBLE_ELIM_FORMATS) expect(formatKnobsShown(t).grandFinal, t).toBe(true);
    for (const t of OTHER_FORMATS) expect(formatKnobsShown(t).grandFinal, t).toBe(false);
  });
});

describe("X-DE-9 the builder sends the organiser's choice on every double-elimination stage", () => {
  it("Reset if needed sends true and Single match sends false, an explicit boolean either way", () => {
    let stages = 0;
    for (const template of DOUBLE_ELIM_FORMATS) {
      for (const want of [true, false]) {
        for (const d of formatStagesFor(template, knobs(want), 16).filter((x) => x.kind === "double_elim")) {
          expect(d.config?.bracketReset, `${template} -> ${want}`).toBe(want);
          stages++;
        }
      }
    }
    const perFormat = DOUBLE_ELIM_FORMATS.reduce((n, t) => n + draftsOf(t).filter((d) => d.kind === "double_elim").length, 0);
    expect(stages, "double-elimination stages checked: every one of them, in both settings").toBe(perFormat * 2);
  });

  it("no other kind of stage gains the key", () => {
    let checked = 0;
    for (const template of STAGE_TEMPLATES.map((t) => t.key)) {
      for (const d of formatStagesFor(template, knobs(false), 16)) {
        if (d.kind === "double_elim") continue;
        expect(Object.hasOwn(d.config ?? {}, "bracketReset"), `${template} ${d.kind}`).toBe(false);
        checked++;
      }
    }
    expect(checked, "stages of another kind checked").toBeGreaterThan(0);
  });

  it("the chosen value survives the real create schema: false stays false on the wire (the seam, not the fixture)", () => {
    const wire = (value: boolean) =>
      (CreateStages.parse(formatStagesFor("double_elim", knobs(value), 16).map((d, i) => ({ ...d, seq: i + 1 }))) as { config?: { bracketReset?: boolean } }[])[0]!.config?.bracketReset;
    expect(wire(false)).toBe(false);
    expect(wire(true)).toBe(true);
  });
});

describe("X-DE-9 a re-Apply carries the LIVE value (Task 9's carry): the Format dialog opens on what is stored and sends it back", () => {
  const stored = (config: Record<string, unknown> | null) => [{ kind: "double_elim", config, progression: null }];
  /** What a re-Apply of the unchanged picker sends: the dialog's own opening knobs, through `formatStagesFor`. */
  const reapplied = (config: Record<string, unknown> | null) => {
    const opened = formatChoiceFromStages(stored(config));
    const sent = formatStagesFor("double_elim", { ...BASE, bracketReset: opened.bracketReset }, 16)[0]!;
    return { opened, sent };
  };

  it("a stored Single match (an explicit false) is sent back as false - not the template's true", () => {
    const template = draftsOf("double_elim")[0]!;
    expect(bracketResetOf(template.config), "premise: the template's own draft is Reset if needed").toBe(true);
    const { opened, sent } = reapplied({ bracketReset: false });
    expect(opened.bracketReset).toBe(false);
    expect(sent.config?.bracketReset).toBe(false);
  });

  it("a stage stored before the default (no key) is a Single match and is sent as one: the default is never applied on read", () => {
    for (const config of [{}, null]) {
      const { opened, sent } = reapplied(config);
      expect(opened.bracketReset, JSON.stringify(config)).toBe(false);
      expect(sent.config?.bracketReset, JSON.stringify(config)).toBe(false);
    }
  });

  it("a stored Reset if needed stays on, and a format with no double elimination opens at the default for a new one", () => {
    expect(reapplied({ bracketReset: true }).sent.config?.bracketReset).toBe(true);
    expect(formatChoiceFromStages([]).bracketReset, "no stages yet: a new stage's default").toBe(true);
    expect(formatChoiceFromStages([{ kind: "league", config: { legs: 1 }, progression: null }]).bracketReset, "a league division switching to a double elimination").toBe(true);
  });
});
