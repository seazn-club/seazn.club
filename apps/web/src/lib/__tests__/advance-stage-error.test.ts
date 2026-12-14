// P1 group 3 review fix round 1 (I2, m3): a seeding refusal the one-press button meets is filled with the numbers its envelope
// carries - an organiser never reads "{entrants}" - and the classifier it reads lives in lib/, not in the panel that imports it
// back. Each expected sentence is that locale's own errors.json template with the facts typed here put in by hand.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import enErrors from "@/dictionaries/en/errors.json";
import esErrors from "@/dictionaries/es/errors.json";
import frErrors from "@/dictionaries/fr/errors.json";
import nlErrors from "@/dictionaries/nl/errors.json";
import enUi from "@/dictionaries/en/ui.json";
import { advanceErrorText } from "@/lib/advance-stage-error";
import { classifyActError } from "@/lib/classify-act-error";
import { ApiV1Error } from "@/lib/client-v1";
import { LOCALES, type Dict, type Locale } from "@/lib/i18n-constants";
import { plural, t } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";

const ERRORS = { en: enErrors, es: esErrors, fr: frErrors, nl: nlErrors } as unknown as Record<Locale, Record<string, string>>;
const msg = (key: MessageKey, vars?: Record<string, string | number>) => t(enUi as unknown as Dict, key, vars);
const msgPlural = (key: string, count: number, vars?: Record<string, string | number>) => plural(enUi as unknown as Dict, key, count, "en", vars);

/** Each sentence that carries a number or a reason, with the facts its server door sends. */
const CODES: readonly { code: string; extra: Record<string, string | number> }[] = [
  { code: "SEEDING_PAGE_PLAYOFF_NEEDS_FOUR", extra: { entrants: 3 } },
  { code: "SEEDING_BESTNTH_NO_SUPPLIER", extra: { rank: 5, available: 2 } },
  { code: "SEEDING_CROSS_POOL_DRAW_INVALID", extra: { reason: "tier_invalid" } },
];

function expected(locale: Locale, code: string, extra: Record<string, string | number>): string {
  const template = ERRORS[locale][`seeding.${code}`];
  expect(template, `premise: ${locale} holds ${code}`).toBeTruthy();
  expect(template, `premise: ${locale} ${code} has a placeholder to fill`).toMatch(/\{\w+\}/);
  return template!.replace(/\{(\w+)\}/g, (_, k: string) => String(extra[k] ?? `{${k}}`));
}

describe("a seeding refusal is said with its numbers", () => {
  it("fills every placeholder, in every locale, through the button and through the panel's classifier", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      for (const { code, extra } of CODES) {
        const err = new ApiV1Error("SERVER ENGLISH", 422, code, extra);
        const want = expected(locale, code, extra);
        expect(want, `premise: ${locale} ${code} is fully filled`).not.toMatch(/\{\w+\}/);
        expect(advanceErrorText(err, msg, msgPlural, locale, false), `${locale} ${code} through the button`).toBe(want);
        expect(classifyActError(err, msg, locale).text, `${locale} ${code} through the classifier`).toBe(want);
        checked += 1;
      }
    }
    expect(checked, "anti-vacuity: every locale times every code").toBe(LOCALES.length * CODES.length);
  });
});

describe("the classifier's home", () => {
  it("lives in lib/, so no lib module on the button's path imports a component that imports it back", () => {
    const files = ["../advance-stage-error.ts", "../classify-act-error.ts"];
    let checked = 0;
    for (const file of files) {
      const source = readFileSync(resolve(__dirname, file), "utf8");
      const specifiers = [...source.matchAll(/^(?:import|export)\b[^;]*?\bfrom "([^"]+)";/gms)].map((m) => m[1]!);
      expect(specifiers.length, `anti-vacuity: ${file} has imports to read`).toBeGreaterThan(0);
      expect(specifiers.filter((s) => s.startsWith("@/components/")), `${file} imports no component`).toEqual([]);
      checked += 1;
    }
    expect(checked).toBe(files.length);
  });
});
