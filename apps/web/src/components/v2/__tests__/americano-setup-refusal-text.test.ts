// W7a app PR B Task 7 (RB7-E3, E8): the stage list's Add stage says an americano's setup refusal (no court, no round) in the reader's
// language off the CODE - never the server's English. Expected copy: each locale's dictionary entry for the code.
// Single-sport by nature: the refusal reads the stage config only.
import { describe, expect, it } from "vitest";
import { ApiV1Error } from "@/lib/client-v1";
import { AMERICANO_NEEDS_COURT, AMERICANO_NEEDS_COURT_EN, AMERICANO_ROUNDS_INVALID, AMERICANO_ROUNDS_INVALID_EN } from "@/lib/americano-setup-refusals";
import { t as tRuntime } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import { addStageErrorText } from "@/components/v2/stages-panel";

const DICTS = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as unknown as Record<"en" | "es" | "fr" | "nl", Dict & Record<string, string>>;

describe("RB7-E3 RB7-E8 Add stage says the americano's setup refusal in the reader's language", () => {
  it("each code, each locale: the dictionary's sentence; never the server's English outside en", () => {
    let checked = 0;
    for (const [locale, D] of Object.entries(DICTS) as ["en" | "es" | "fr" | "nl", Dict & Record<string, string>][]) {
      const msg = (key: string, vars?: Record<string, string | number>) => tRuntime(D, key, vars);
      for (const [code, english] of [
        [AMERICANO_NEEDS_COURT, AMERICANO_NEEDS_COURT_EN],
        [AMERICANO_ROUNDS_INVALID, AMERICANO_ROUNDS_INVALID_EN],
      ] as const) {
        expect(D[`americano.err.${code}`], `${locale} has the key`).toBeTruthy();
        // T15 F9: the rounds sentence names its range (1 to 60, ruling F9).
        const want = tRuntime(D, `americano.err.${code}`, { min: 1, max: 60 });
        const line = addStageErrorText(new ApiV1Error(english, 422, code, { field: "config.x" }), msg as never, locale);
        expect(line, `${locale} ${code}`).toBe(want);
        if (locale !== "en") expect(line).not.toBe(english);
        checked++;
      }
    }
    expect(checked).toBe(8);
  });
});
