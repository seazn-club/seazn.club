// P1 group 3 review, fix round 3. "Delete the stage and use Add stage" is a way out only where Add stage can put the stage back: it
// offers knockout, stepladder and double elimination. Deleting a group (Super groups) or a page playoff loses it for good, so those
// are never told to delete. Swept over every stage kind the API declares, in all four languages.
// No sport: the remedy depends on stage kinds and the reader's language only.
import { describe, expect, it } from "vitest";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import { addStageCanRestore } from "@/lib/add-stage-kinds";
import { advanceErrorText } from "@/lib/advance-stage-error";
import { ApiV1Error } from "@/lib/client-v1";
import { completedSeedingFailedText } from "@/lib/completed-seeding-failed";
import { LOCALES, type Dict, type Locale } from "@/lib/i18n-constants";
import { plural, t } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";
import { seedingErrorMessage } from "@/lib/seeding-error";
import { StageKind } from "@/server/api-v1/schemas/common";

const UI = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as unknown as Record<Locale, Dict>;
/** The verb a delete remedy cannot be written without. Proven to match by the restorable rows below. */
const DELETE: Record<Locale, RegExp> = { en: /delet/i, es: /elimina/i, fr: /supprim/i, nl: /verwijder/i };
const SUPPORT: Record<Locale, RegExp> = { en: /contact support/i, es: /soporte/i, fr: /assistance/i, nl: /support/i };
/** What Add stage offers (the walkthrough ruling names group and page playoff as the two it cannot recreate). */
const OFFERED = ["knockout", "stepladder", "double_elim"];
const SETUP_FAULTS = ["STAGE_NOT_READY", "CONFIG_INVALID", "QUALIFICATION_INVALID"];

const msgFor = (locale: Locale) => (key: MessageKey, vars?: Record<string, string | number>) => t(UI[locale], key, vars);
const pluralFor = (locale: Locale) => (base: string, count: number, vars?: Record<string, string | number>) => plural(UI[locale], base, count, locale, vars);
const refused = (code: string, extra: Record<string, unknown> = {}) => new ApiV1Error("SERVER ENGLISH", 409, code, extra);
const mismatch = (locale: Locale, restorable?: boolean) =>
  seedingErrorMessage(locale, "SEEDING_SLOTS_MISMATCH", "FALLBACK", (restorable === undefined ? {} : { restorable }) as never);

describe("addStageCanRestore", () => {
  it("an empty list is not restorable, and one kind Add stage lacks spoils the list", () => {
    expect(addStageCanRestore([])).toBe(false);
    expect(addStageCanRestore(["knockout", "double_elim"])).toBe(true);
    expect(addStageCanRestore(["knockout", "group"])).toBe(false);
    expect(addStageCanRestore(["page_playoff", "knockout"])).toBe(false);
  });
});

describe("the delete remedy is said only for stages Add stage can put back", () => {
  it("every stage kind, every language", () => {
    const seen = { kinds: 0, offered: 0, sentences: 0 };
    for (const kind of StageKind.options) {
      const restorable = addStageCanRestore([kind]);
      expect(restorable, kind).toBe(OFFERED.includes(kind));
      seen.kinds++;
      if (restorable) seen.offered++;
      for (const locale of LOCALES) {
        const msg = msgFor(locale);
        const slots = mismatch(locale, restorable);
        const completion = completedSeedingFailedText(refused("STAGE_COMPLETED_SEEDING_FAILED", { cause: "CONFIG_INVALID", restorable }), msg, locale)!;
        const press = advanceErrorText(refused("CONFIG_INVALID"), msg, pluralFor(locale), locale, restorable);
        for (const [name, said] of Object.entries({ slots, completion, press })) {
          const at = `${kind} ${locale} ${name}: ${said}`;
          expect(DELETE[locale].test(said), at).toBe(restorable);
          seen.sentences++;
          if (restorable) continue;
          expect(SUPPORT[locale].test(said), at).toBe(true);
        }
        if (restorable) continue;
        // The way out that exists for a mismatch, named with the words on the screen: the division's Schedule tab, its More menu
        // and History inside it, and that panel's Undo.
        for (const label of [UI[locale]["div.detail.tab.schedule"], UI[locale]["schedule.tab.more"], UI[locale]["schedule.tab.history"], UI[locale]["history.undo"]]) {
          expect(slots, `${kind} ${locale}`).toContain(label as string);
        }
        // Nothing gets past a format that cannot be filled, so no Undo is promised there.
        for (const said of [completion, press]) expect(said, `${kind} ${locale}`).not.toContain(UI[locale]["history.undo"] as string);
      }
    }
    console.log(`[restore-remedy] stage kinds: ${seen.kinds}, Add stage offers: ${seen.offered}, sentences checked: ${seen.sentences} in ${LOCALES.length} languages`);
    expect(seen).toEqual({ kinds: StageKind.options.length, offered: OFFERED.length, sentences: StageKind.options.length * LOCALES.length * 3 });
    expect(seen.kinds).toBeGreaterThan(OFFERED.length);
  });

  it("a refusal that does not say reads as not restorable", () => {
    for (const locale of LOCALES) {
      expect(DELETE[locale].test(mismatch(locale)), locale).toBe(false);
      expect(DELETE[locale].test(completedSeedingFailedText(refused("STAGE_COMPLETED_SEEDING_FAILED", { cause: "STAGE_NOT_READY" }), msgFor(locale), locale)!), locale).toBe(false);
    }
  });
});

describe("a permanent setup fault on a press over a finished source (fix round 3)", () => {
  it("never says reload and press again", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const msg = msgFor(locale);
      for (const code of SETUP_FAULTS) {
        for (const restorable of [true, false]) {
          const said = advanceErrorText(refused(code), msg, pluralFor(locale), locale, restorable);
          expect(said, `${locale} ${code}`).not.toBe(msg("schedule.error.advanceFailed"));
          expect(said, `${locale} ${code}`).toContain(
            msg(restorable ? "schedule.error.completedSeedingSetupFault" : "schedule.error.completedSeedingSetupFaultSupport"),
          );
          expect(said, `${locale} ${code}`).not.toContain("SERVER ENGLISH");
          checked++;
        }
      }
    }
    console.log(`[restore-remedy] setup faults said on a press: ${checked}`);
    expect(checked).toBe(LOCALES.length * SETUP_FAULTS.length * 2);
  });

  it("a STAGE_NOT_READY that carries its own reason keeps its own sentence, and an unrelated failure still says reload", () => {
    const msg = msgFor("en");
    const waiting = advanceErrorText(refused("STAGE_NOT_READY", { reason: "previous_stage_incomplete" }), msg, pluralFor("en"), "en", false);
    expect(waiting).toBe(msg("schedule.error.previousStageIncompleteUnnamed"));
    expect(advanceErrorText(refused("SOMETHING_ELSE"), msg, pluralFor("en"), "en", false)).toBe(msg("schedule.error.advanceFailed"));
  });
});
