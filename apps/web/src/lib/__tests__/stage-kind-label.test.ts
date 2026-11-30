// W6 double elimination, app PR A, Task 14d fix 3 (sign-off 8a, 10): one table turns a stage kind into words. Two screens used to say the raw token:
// the stage pill (`double elim`, "Double Elim" in Spanish) and the division ledger's format line (`double_elim + League`). The expected names come from
// independent dictionary families the template gallery and the format picker already read (`format.template.<kind>.label`), never from the helper under
// test; the enum of kinds is the wire's own (`StageKind`). Every sweep reports its count and zero is a failure.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import { STAGE_KIND_LABEL_KEY, stageKindLabel, stageKindsLabel } from "@/lib/stage-kind-label";
import { formatLabel } from "@/server/usecases/card-stats";
import { StageKind } from "@/server/api-v1/schemas/common";

const LOCALES = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as unknown as Record<"en" | "es" | "fr" | "nl", Record<string, string>>;
const msgIn = (loc: keyof typeof LOCALES) => (key: Parameters<typeof stageKindLabel>[0] extends (k: infer K) => string ? K : never) => t(LOCALES[loc] as unknown as Dict, key);

describe("W6 stageKindLabel: every stage kind has a dictionary name in every locale", () => {
  it("W6 the table has exactly one row per kind of the wire's enum (anti-vacuity: a kind added to the enum without a name fails here)", () => {
    expect(StageKind.options.length, "premise: the enum lists kinds").toBeGreaterThan(0);
    expect(Object.keys(STAGE_KIND_LABEL_KEY).sort()).toEqual([...StageKind.options].sort());
  });

  it("W6 sweep: 9 kinds x 4 locales - a real name, not the token, distinct within a locale", () => {
    let checked = 0;
    for (const loc of Object.keys(LOCALES) as (keyof typeof LOCALES)[]) {
      const seen = new Set<string>();
      for (const kind of StageKind.options) {
        const key = STAGE_KIND_LABEL_KEY[kind];
        expect(LOCALES[loc]![key], `${loc}: ${key} exists in the dictionary`).toBeTruthy();
        const label = stageKindLabel(msgIn(loc), kind);
        expect(label, `${loc}/${kind}`).toBe(LOCALES[loc]![key]);
        expect(label, `${loc}/${kind}: not the token`).not.toBe(kind);
        expect(label, `${loc}/${kind}: no underscore`).not.toContain("_");
        expect(seen.has(label), `${loc}/${kind}: two kinds read "${label}"`).toBe(false);
        seen.add(label);
        checked++;
      }
    }
    expect(checked).toBe(StageKind.options.length * 4);
  });

  it("W6 double elimination is named as the format's own dictionary name says, in each locale (an independent family)", () => {
    let checked = 0;
    for (const loc of Object.keys(LOCALES) as (keyof typeof LOCALES)[]) {
      expect(stageKindLabel(msgIn(loc), "double_elim"), loc).toBe(LOCALES[loc]!["format.template.double_elim.label"]);
      expect(stageKindLabel(msgIn(loc), "double_elim"), `${loc}: and its title`).toBe(LOCALES[loc]!["format.double_elim.title"]);
      checked++;
    }
    expect(checked).toBe(4);
    expect(stageKindLabel(msgIn("es"), "double_elim"), "premise: Spanish is not the English name").not.toBe(stageKindLabel(msgIn("en"), "double_elim"));
  });

  it("W6 a kind outside the table still reads without its underscores (never a snake_case token on a screen)", () => {
    expect(stageKindLabel(msgIn("en"), "future_kind")).toBe("future kind");
  });
});

describe("W6 the division ledger's format line (card-stats formatLabel) reads the same table", () => {
  it("W6 a fed double elimination + league card reads both names in each locale, never double_elim", () => {
    let checked = 0;
    for (const loc of Object.keys(LOCALES) as (keyof typeof LOCALES)[]) {
      const line = formatLabel(["double_elim", "league"], msgIn(loc));
      expect(line, loc).toBe(`${LOCALES[loc]!["format.template.double_elim.label"]} + ${LOCALES[loc]!["templates.stageKind.league"]}`);
      expect(line, loc).not.toContain("double_elim");
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("W6 the empty case: a division with no stages has no format line, and stageKindsLabel agrees", () => {
    expect(formatLabel([], msgIn("en"))).toBeNull();
    expect(stageKindsLabel(msgIn("en"), [])).toBeNull();
  });

  it("W6 every kind survives the ledger line in every locale (sweep)", () => {
    let checked = 0;
    for (const loc of Object.keys(LOCALES) as (keyof typeof LOCALES)[]) {
      for (const kind of StageKind.options) {
        expect(formatLabel([kind], msgIn(loc)), `${loc}/${kind}`).toBe(LOCALES[loc]![STAGE_KIND_LABEL_KEY[kind]]);
        checked++;
      }
    }
    expect(checked).toBe(StageKind.options.length * 4);
  });
});

describe("W6 no screen spells a stage kind from its token", () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const f = join(dir, n);
      if (statSync(f).isDirectory()) return n === "__tests__" || n === "node_modules" ? [] : walk(f);
      return /\.tsx?$/.test(n) ? [f] : [];
    });
  it("W6 sweep by behaviour: no component or page renders `kind.replace(/_/g, ...)` (the stage pill's old spelling) and no ledger table keeps English kind names", () => {
    const files = [...walk(join(process.cwd(), "src/components")), ...walk(join(process.cwd(), "src/app")), join(process.cwd(), "src/server/usecases/card-stats.ts")];
    expect(files.length, "premise: the scan reads files").toBeGreaterThan(100);
    const offenders = files.filter((f) => {
      const src = readFileSync(f, "utf8");
      return /\bkind\.replace\(\/_\/g/.test(src) && !f.includes("/admin/");
    });
    expect(offenders, "a stage kind spelled from its token").toEqual([]);
    expect(readFileSync(join(process.cwd(), "src/server/usecases/card-stats.ts"), "utf8"), "card-stats' English kind table is gone").not.toMatch(/americano: "Americano"/);
  });
});
