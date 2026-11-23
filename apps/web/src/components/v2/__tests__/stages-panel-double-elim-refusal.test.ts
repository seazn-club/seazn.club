// W6 double elimination, app PR A, Task 11 (RB6-E1, RB6-E2): the stage card says the double elimination's refusal in the reader's language.
// A wire code of the new family used to fall through `classifyActError` to `seedingErrorMessage` (the server's English sentence in red); the
// Generate door (`classifyActError`), the Rebuild door (`rebuildErrorText`) and the Add stage door (`addStageErrorText`) now ask the family's own
// table. Start's two doors (`launch-actions.tsx`, `board/use-board-actions.ts`) are handlers and are covered by the walkthrough, not here.
import { describe, expect, it } from "vitest";
import { addStageErrorText, classifyActError, rebuildErrorText } from "@/components/v2/stages-panel";
import { ApiV1Error } from "@/lib/client-v1";
import { msg } from "@/lib/messages";
import { msgFor } from "@/lib/messages-i18n";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";

const CODE = "DE_TOO_FEW_ENTRANTS";
const KEY = "doubleElim.refusal.DE_TOO_FEW_ENTRANTS";
const SERVER = "server English: A double elimination needs at least 2 entrants.";
const GENERIC = "This stage isn't ready yet.";
const DICTS = { en, es, fr, nl } as unknown as Record<string, Record<string, string>>;
const refusal = () => new ApiV1Error(SERVER, 422, CODE, { entrants: 1, stage_id: "s1" });

describe("W6 the stage card says a double elimination needs 2 entrants", () => {
  it("W6 Generate: amber, the dictionary's sentence in the reader's language, never the server's English and never the generic one", () => {
    let checked = 0;
    for (const [locale, dict] of Object.entries(DICTS)) {
      const bound: typeof msg = (key, vars) => msgFor(locale as never, key, vars);
      const out = classifyActError(refusal(), bound, locale as never);
      expect(out, locale).toEqual({ tone: "warning", text: dict[KEY], refresh: false });
      expect(out.text).not.toBe(SERVER);
      expect(out.text).not.toBe(dict["engineError.STAGE_NOT_READY"]);
      checked++;
    }
    expect(checked, "locales checked").toBe(4);
    expect(DICTS.en![KEY]).not.toBe(GENERIC);
  });

  it("W6 Rebuild and Add stage say it the same way, in each locale", () => {
    let checked = 0;
    for (const [locale, dict] of Object.entries(DICTS)) {
      const bound: typeof msg = (key, vars) => msgFor(locale as never, key, vars);
      // The family names no count: a plural lookup here would be a wrong branch, so it throws.
      const noPlural = (() => { throw new Error("a plural lookup is not this refusal's"); }) as never;
      expect(rebuildErrorText(refusal(), bound, noPlural, locale as never), `${locale} rebuild`).toBe(dict[KEY]);
      expect(addStageErrorText(refusal(), bound, locale as never), `${locale} add stage`).toBe(dict[KEY]);
      checked++;
    }
    expect(checked, "locales checked").toBe(4);
  });

  it("W6 the generic STAGE_NOT_READY still falls through to its own copy (the negative pair)", () => {
    const out = classifyActError(new ApiV1Error("need at least 2 active entrants to generate", 409, "STAGE_NOT_READY"), msg, "en");
    expect(out.text).not.toBe(DICTS.en![KEY]);
  });
});
