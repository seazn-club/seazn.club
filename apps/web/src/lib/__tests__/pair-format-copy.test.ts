// W7a Task 3 fix round 1 (review I1; RB7-R4): a pair-format refusal is said in the reader's language at EVERY surface that saves a
// division or its rules - the Who-plays save, the stage-rules editor, division settings, the builder, the rules strip - all of which
// read `settingsSaveErrorText` (or `rulesWriteErrorText` over it). Driven from the server's own refusal (`pairFormatErrorFor`, the
// producer) through the wire's envelope (`ApiV1Error`: the error body's `extra` keys beside code and message) into the reader, in a
// non-English locale, so a branch that falls back to the server's English sentence is red.
import { afterEach, describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import es from "@/dictionaries/es/ui.json";
import en from "@/dictionaries/en/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { ApiV1Error, apiV1 } from "@/lib/client-v1";
import { v1 } from "@/server/api-v1/http";
import { rulesWriteErrorText, settingsSaveErrorText } from "@/lib/config-issue-copy";
import type { MessageKey } from "@/lib/messages";
import { PAIR_FORMAT_NEEDS_INDIVIDUALS, PAIR_FORMAT_NEEDS_SCORE, PAIR_FORMAT_NO_POINTS_UNIT, pairFormatErrorFor, type PairFormatDivision } from "@/lib/pair-format-refusal";
import type { HttpError } from "@/lib/errors";

const esMsg = (key: MessageKey) => {
  const said = (es as Record<string, string>)[key];
  if (said === undefined) throw new Error(`no es key ${key}`);
  return said;
};
/** The client's view of a server refusal, through the REAL pair: the route envelope (`v1`, which serialises an HttpError into the
 *  response a route returns) and the client's own parse of it (`apiV1`: the error body's keys beside code and message become `extra`).
 *  Nothing here restates either half. */
async function onTheWire(e: HttpError): Promise<ApiV1Error> {
  const res = await v1(async () => {
    throw e;
  });
  vi.stubGlobal("fetch", async () => res);
  try {
    await apiV1("/api/v1/x");
  } catch (err) {
    if (err instanceof ApiV1Error) return err;
    throw err;
  }
  throw new Error("expected the envelope to carry a refusal");
}
afterEach(() => vi.unstubAllGlobals());

/** A division row as the doors read it, for a registry module and an entrants override. */
const divisionOf = (sport: string, config: Record<string, unknown>): PairFormatDivision => {
  const m = builtinModules.find((x) => x.key === sport)!;
  return { sport_key: sport, module_version: m.version, config };
};

describe("RB7-R4 pair-format refusals in the reader's language", () => {
  it("each refusal reaches every save surface's reader as its Spanish sentence, never the server's English; the individuals one names what the division takes", async () => {
    const team = builtinModules.find((m) => !m.entrantModel?.kinds.includes("individual") && m.entrantModel?.kinds.includes("team") && !m.entrantModel?.kinds.includes("pair"))!;
    const cases: { label: string; err: HttpError; key: string }[] = [
      { label: "team-only sport", err: pairFormatErrorFor(divisionOf(team.key, {}), PAIR_FORMAT_NEEDS_INDIVIDUALS), key: "divset.err.pairFormatNeedsIndividuals.teams" },
      { label: "a Pairs division", err: pairFormatErrorFor(divisionOf("badminton", { entrants: { kinds: ["pair"], defaultKind: "pair" } }), PAIR_FORMAT_NEEDS_INDIVIDUALS), key: "divset.err.pairFormatNeedsIndividuals.pairs" },
      { label: "winner-only results", err: pairFormatErrorFor(divisionOf("generic", { resultMode: "win_loss" }), PAIR_FORMAT_NEEDS_SCORE), key: "divset.err.pairFormatNeedsScore" },
      // App PR B Task 4 (RB7-S3): no entry in the engine's points table (reached by a test double in americano-points-sports.test.ts).
      { label: "no points unit", err: pairFormatErrorFor(divisionOf("badminton", {}), PAIR_FORMAT_NO_POINTS_UNIT), key: "divset.err.pairFormatNoPointsUnit" },
    ];
    let checked = 0;
    for (const c of cases) {
      const wire = await onTheWire(c.err);
      const want = (es as Record<string, string>)[c.key];
      expect(want, `premise: es ${c.key}`).toBeDefined();
      expect(want, "premise: the Spanish sentence is not the English one").not.toBe((en as Record<string, string>)[c.key]);
      for (const said of [settingsSaveErrorText(wire, esMsg, "fallback"), rulesWriteErrorText(wire, esMsg)]) {
        expect(said, c.label).toBe(want);
        expect(said, `${c.label}: not the server's English`).not.toBe(c.err.message);
        checked++;
      }
    }
    expect(checked).toBe(cases.length * 2);
    // The Score refusal names the variant by ITS OWN label in the reader's language (fix wave item 3: es said "Puntuación" where the
    // variant is "Marcador"), in every locale.
    for (const [locale, dict] of Object.entries({ es, en, fr, nl })) {
      const d = dict as Record<string, string>;
      expect(d["divset.err.pairFormatNeedsScore"], `${locale}: names the variant's own label`).toContain(d["variant.generic.score"]!);
    }
    // The Pairs division is never told it takes teams (controller ruling, fix round 1): server and reader agree.
    expect(cases[1]!.err.message).toMatch(/takes pairs/);
    expect(cases[1]!.err.message).not.toMatch(/takes teams/);
  });

  it("any other refusal keeps the reader's existing handling (the server's message for an unknown code)", () => {
    const other = new ApiV1Error("Something else", 422, "SOMETHING_ELSE", {});
    expect(settingsSaveErrorText(other, esMsg, "fallback")).toBe("Something else");
  });
});
