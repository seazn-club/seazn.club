// P2 #314: the refusals a draw or a Start meets, and the Entrants tab's add of a kind the division does not take, said in every locale
// with the next step. The expected sentences are each dictionary's own entry; the kind word is the Entrants tab's own label.
import { describe, expect, it } from "vitest";
import { ApiV1Error } from "@/lib/client-v1";
import { DIVISION_NO_STAGES, TOO_FEW_ENTRANTS_REASON, stageReadyRefusalText } from "@/lib/stage-ready-refusal";
import { classifyActError } from "@/lib/classify-act-error";
import { entrantAddKindRefusalText } from "@/lib/entrant-kind-refusal";
import { ENTRANT_KIND_NOT_ALLOWED } from "@/lib/division-entrant-kinds";
import { msgFor } from "@/lib/messages-i18n";
import { LOCALES } from "@/lib/i18n-constants";
import type { MessageKey } from "@/lib/messages";

describe("P2 #314 stage-ready refusals, every locale", () => {
  it("no stage, too few entrants (also through the stage rail's classifier), and a kind the division does not take", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const m = (key: MessageKey, vars?: Record<string, string | number>) => msgFor(locale, key, vars);
      const noStage = new ApiV1Error("division has no stages to start", 422, DIVISION_NO_STAGES);
      const tooFew = new ApiV1Error("need at least 2 active entrants to generate", 422, "STAGE_NOT_READY", { reason: TOO_FEW_ENTRANTS_REASON, entrants: 1 });
      expect(stageReadyRefusalText(noStage, m), locale).toBe(m("schedule.error.noStagesToStart"));
      expect(stageReadyRefusalText(tooFew, m), locale).toBe(m("schedule.error.tooFewEntrants"));
      expect(classifyActError(tooFew, m, locale).text, `${locale}: the stage rail's Generate`).toBe(m("schedule.error.tooFewEntrants"));
      const kind = new ApiV1Error("this division doesn't take 'individual' entrants", 422, ENTRANT_KIND_NOT_ALLOWED, { kind: "individual" });
      const said = entrantAddKindRefusalText(kind, m);
      expect(said, locale).toBe(m("entrants.error.kindNotAllowed", { kind: m("divset.entrants.kind.individual").toLocaleLowerCase() }));
      expect(said, `${locale}: never the slug`).not.toContain("'individual'");
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
    // Any other refusal is not these: the caller keeps its own handling.
    expect(stageReadyRefusalText(new ApiV1Error("x", 422, "STAGE_NOT_READY", { reason: "other" }), (k) => k)).toBeNull();
    expect(entrantAddKindRefusalText(new ApiV1Error("x", 422, "SOMETHING_ELSE", { kind: "team" }), (k) => k)).toBeNull();
  });
});
