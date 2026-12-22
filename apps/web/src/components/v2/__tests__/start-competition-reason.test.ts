// Start competition: a division blocked for no stage, or for too few entrants to draw, reads P2 #314's sentence with the next
// step (lib/stage-ready-refusal.ts), in every locale - not the generic "not ready" line. The expected sentence is the lib's own
// answer for the same refusal; a STAGE_NOT_READY with no reason this reader knows keeps the generic line.
import { describe, expect, it } from "vitest";
import { ApiV1Error } from "@/lib/client-v1";
import { DIVISION_NO_STAGES, TOO_FEW_ENTRANTS_REASON, stageReadyRefusalText } from "@/lib/stage-ready-refusal";
import { msgFor } from "@/lib/messages-i18n";
import { LOCALES } from "@/lib/i18n-constants";
import type { MessageKey } from "@/lib/messages";
import { startCompetitionReasonText, type StartReason } from "@/components/v2/start-competition-reason";

const noPlural = () => {
  throw new Error("premise: none of these refusals reads a plural");
};

describe("Start competition: a blocked division's reason", () => {
  it("no stage and too few entrants read the stage-ready sentence in every locale; an unknown reason keeps the generic line", () => {
    const refusals: StartReason[] = [
      { status: 422, code: DIVISION_NO_STAGES, message: "division has no stages to start" },
      { status: 422, code: "STAGE_NOT_READY", message: "need at least 2 active entrants", extra: { reason: TOO_FEW_ENTRANTS_REASON, entrants: 1 } },
    ];
    let checked = 0;
    for (const locale of LOCALES) {
      const m = (key: MessageKey, vars?: Record<string, string | number>) => msgFor(locale, key, vars);
      for (const r of refusals) {
        const expected = stageReadyRefusalText(new ApiV1Error(r.message, r.status, r.code, r.extra), m);
        expect(expected, `${locale} ${r.code}: premise, the lib names this refusal`).not.toBeNull();
        expect(expected, `${locale} ${r.code}: premise, it differs from the generic line`).not.toBe(m("startAll.reason.notReady"));
        expect(startCompetitionReasonText(r, m, noPlural, locale), `${locale} ${r.code}`).toBe(expected);
        checked++;
      }
      const unknown: StartReason = { status: 422, code: "STAGE_NOT_READY", message: "not ready", extra: { reason: "something_else" } };
      expect(startCompetitionReasonText(unknown, m, noPlural, locale), `${locale}: unknown reason`).toBe(m("startAll.reason.notReady"));
    }
    expect(checked).toBe(LOCALES.length * refusals.length);
  });
});
