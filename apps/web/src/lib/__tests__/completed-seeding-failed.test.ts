// The "Stage completed, but ..." sentence never carries the server's English (P1 group 3, walkthrough #2). The completion wraps
// every coded refusal by name (`cause`, completion.ts); what a reader sees is that code's own sentence in her language, or one
// generic sentence. Expected values are read from the dictionary files here, never from the function under test.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ApiV1Error } from "@/lib/client-v1";
import { completedSeedingFailedText, STAGE_COMPLETED_SEEDING_FAILED } from "@/lib/completed-seeding-failed";
import { LOCALES, type Dict, type Locale } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";

const read = (locale: Locale, ns: "ui" | "errors") =>
  JSON.parse(readFileSync(resolve(__dirname, `../../dictionaries/${locale}/${ns}.json`), "utf8")) as Dict;

const RAW = "this stage has no generated TBD fixtures yet — generate its fixtures first (raw server english)";

/** Each cause, and the sentence the reader must get for it. */
const CASES: { label: string; cause: string | undefined; extra?: Record<string, string | number | boolean>; sentence: (ui: Dict, errors: Dict) => string }[] = [
  { label: "a seeding code", cause: "SEEDING_SLOTS_MISMATCH", extra: { restorable: true }, sentence: (_ui, errors) => errors["seeding.SEEDING_SLOTS_MISMATCH"] as string },
  { label: "a frozen timetable", cause: "SCHEDULE_LOCKED", sentence: (ui) => ui["stage.error.scheduleFrozen"] as string },
  { label: "a code nobody wrote a sentence for", cause: "SOMETHING_NEW", sentence: (ui) => ui["schedule.error.completedSeedingUnknown"] as string },
  { label: "no cause at all", cause: undefined, sentence: (ui) => ui["schedule.error.completedSeedingUnknown"] as string },
  // Review m1: the match writer's own refusals are permanent setup faults - "reload and press again" never cures one.
  {
    label: "too few seeded qualifiers, one table",
    cause: "STAGE_NOT_READY",
    extra: { reason: "seeded_pool_too_few_qualifiers", groups: 1, qualifiers: 1, required: 2, stranded: 1 },
    sentence: (ui) => t(ui, "schedule.error.tooFewQualifiers", { qualifiers: 1, stranded: 1 }),
  },
  {
    label: "too few seeded qualifiers, groups",
    cause: "STAGE_NOT_READY",
    extra: { reason: "seeded_pool_too_few_qualifiers", groups: 2, qualifiers: 3, required: 4, stranded: 1 },
    sentence: (ui) => t(ui, "schedule.error.tooFewSeededQualifiers", { required: 4, have: 3, groups: 2, stranded: 1 }),
  },
  { label: "a not-ready with no reason", cause: "STAGE_NOT_READY", extra: { restorable: true }, sentence: (ui) => ui["schedule.error.completedSeedingSetupFault"] as string },
  { label: "rules that cannot be read", cause: "CONFIG_INVALID", extra: { restorable: true }, sentence: (ui) => ui["schedule.error.completedSeedingSetupFault"] as string },
  { label: "a qualification fault", cause: "QUALIFICATION_INVALID", extra: { restorable: true }, sentence: (ui) => ui["schedule.error.completedSeedingSetupFault"] as string },
];

describe("completedSeedingFailedText — never the server's own words", () => {
  it("says the named sentence in every locale and never the server's message", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const ui = read(locale, "ui");
      const errors = read(locale, "errors");
      const msg = (key: MessageKey, vars?: Record<string, string | number>) => t(ui, key, vars);
      for (const c of CASES) {
        const err = new ApiV1Error(RAW, 409, STAGE_COMPLETED_SEEDING_FAILED, { ...c.extra, ...(c.cause ? { cause: c.cause } : {}), stageId: "s1", nextStageId: "s2" });
        const out = completedSeedingFailedText(err, msg, locale);
        const wanted = c.sentence(ui, errors);
        expect(wanted, `${locale}/${c.label}: premise - the dictionary has the sentence`).toEqual(expect.any(String));
        expect(out, `${locale}/${c.label}`).toBe(t(ui, "schedule.error.completedSeedingFailed", { reason: wanted }));
        expect(out, `${locale}/${c.label}: never the raw message`).not.toContain("raw server english");
        checked++;
      }
    }
    expect(checked).toBe(LOCALES.length * CASES.length);
  });

  it("any other error is not this sentence's business", () => {
    const msg = (key: MessageKey) => key as string;
    expect(completedSeedingFailedText(new ApiV1Error(RAW, 422, "SEEDING_SLOTS_MISMATCH"), msg, "en")).toBeNull();
    expect(completedSeedingFailedText(new Error(RAW), msg, "en")).toBeNull();
  });
});
