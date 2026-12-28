// LADDER_* error-code -> organiser copy. The ladder console rendered
// `err.message` — the server's own English prose — for every challenge
// refusal, in all four locales. These are the wire codes `issueChallenge`
// (server/usecases/stages/) throws; this module is the ONE place a code
// becomes display text. Mirrors seeding-error.test.ts, deliberately.
import { describe, expect, it } from "vitest";
import { ladderErrorMessage, LADDER_ERROR_CODES, type LadderErrorCode } from "@/lib/ladder-error";
import { LOCALES } from "@/lib/i18n-constants";
import type { FinalScoreRefusal } from "@/lib/ladder/final-score";
import { SELF_SERVE_REFUSALS } from "@/lib/ladder/self-serve";

describe("ladderErrorMessage — mechanics", () => {
  it("an unknown/non-LADDER code falls back to the caller-supplied fallback verbatim", () => {
    expect(ladderErrorMessage("en", "SOME_OTHER_CODE", undefined, "raw server message")).toBe(
      "raw server message",
    );
  });

  it("PAYMENT_REQUIRED and SCHEDULE_LOCKED are not this resolver's business", () => {
    expect(ladderErrorMessage("en", "PAYMENT_REQUIRED", undefined, "pay up")).toBe("pay up");
    expect(ladderErrorMessage("en", "SCHEDULE_LOCKED", undefined, "frozen")).toBe("frozen");
  });

  it("LADDER_ERROR_CODES lists exactly the refusals the ladder doors can raise", () => {
    const expected: LadderErrorCode[] = [
      "LADDER_ENTRANT_FOREIGN",
      "LADDER_ENTRANT_WITHDRAWN",
      "LADDER_CHALLENGE_NOT_UPWARD",
      "LADDER_CHALLENGE_OUT_OF_RANGE",
      // W7b T5: the limits (RB7-D15, D18) and their lock (RB7-D21).
      "LADDER_CHALLENGE_ALREADY_OPEN",
      "LADDER_CHALLENGE_SENT_LIMIT",
      "LADDER_CHALLENGE_RECEIVED_LIMIT",
      "LADDER_REMATCH_COOLDOWN",
      "LADDER_SETTINGS_LOCKED",
      "STAGE_NOT_LADDER",
      "LADDER_FINISHED",
      // W7b T6: Away (RB7-D19), a cancel (RB7-D12), and putting a player on a rung (RB7-D23, D25).
      "LADDER_CHALLENGER_AWAY",
      "LADDER_OPPONENT_AWAY",
      "LADDER_CHALLENGE_DECIDED",
      "LADDER_PLAYER_NOT_ON_LADDER",
      "LADDER_PLACE_PLAYED",
      "LADDER_PLACE_OPEN_CHALLENGE",
      "LADDER_RUNG_OUT_OF_RANGE",
    ];
    expect([...LADDER_ERROR_CODES].sort()).toEqual([...expected].sort());
  });

  it("the range refusal names the number the server sent, in every locale", () => {
    for (const locale of LOCALES) {
      const out = ladderErrorMessage(locale, "LADDER_CHALLENGE_OUT_OF_RANGE", { range: 4 }, "fallback");
      expect(out, `${locale} dropped the range`).toContain("4");
      expect(out).not.toBe("fallback");
      // A different number must produce different copy, or the test could not
      // witness a resolver that ignores `extra` and hard-codes a value.
      const other = ladderErrorMessage(
        locale,
        "LADDER_CHALLENGE_OUT_OF_RANGE",
        { range: 7 },
        "fallback",
      );
      expect(other).not.toBe(out);
      expect(other).toContain("7");
    }
  });

  it("a range refusal with nothing to name degrades to the server's English, never a sentence with a hole in it", () => {
    for (const extra of [undefined, {}, { range: "4" }, { range: Number.NaN }]) {
      const out = ladderErrorMessage(
        "nl",
        "LADDER_CHALLENGE_OUT_OF_RANGE",
        extra as { range?: unknown },
        "server english",
      );
      expect(out, `extra ${JSON.stringify(extra)} rendered a hole`).toBe("server english");
    }
  });
});

describe("RB7-D15, RB7-D18: a refusal by a limit names it", () => {
  it("the two caps name the number the server sent, in every locale, and fall back without one", () => {
    let checked = 0;
    for (const code of ["LADDER_CHALLENGE_SENT_LIMIT", "LADDER_CHALLENGE_RECEIVED_LIMIT"]) {
      for (const locale of LOCALES) {
        expect(ladderErrorMessage(locale, code, { max: 2 }, "fallback"), `${locale} ${code}`).toContain("(2)");
        expect(ladderErrorMessage(locale, code, {}, "server english")).toBe("server english");
        checked++;
      }
    }
    expect(checked).toBe(2 * LOCALES.length);
  });

  it("the cooldown says the day and the time it ends in the reader's words, day before month in English", () => {
    const until = "2026-12-31T12:00:00.000Z";
    const months = { en: "31 December 2026", es: "31 de diciembre de 2026", fr: "31 décembre 2026", nl: "31 december 2026" };
    for (const locale of LOCALES) {
      const out = ladderErrorMessage(locale, "LADDER_REMATCH_COOLDOWN", { until }, "fallback");
      expect(out, locale).toContain(months[locale]);
      expect(out, `${locale} says no time`).toMatch(/\d{1,2}:00/);
    }
    for (const bad of [undefined, 7, "soon"]) expect(ladderErrorMessage("fr", "LADDER_REMATCH_COOLDOWN", { until: bad }, "server english")).toBe("server english");
  });
});

/** Everything a sentence can name, so no code falls back for want of it. */
const EXTRA = { range: 3, max: 1, until: "2026-12-31T12:00:00.000Z" };

describe("ladderErrorMessage — real dictionaries, all 4 locales, every code", () => {
  for (const locale of LOCALES) {
    for (const code of LADDER_ERROR_CODES) {
      it(`${locale}: ${code} resolves to real copy — never the raw code, never the PREFIXED key, never empty, no leftover {placeholder}`, () => {
        const out = ladderErrorMessage(locale, code, EXTRA, "SHOULD_NOT_SEE_FALLBACK");
        expect(out).not.toBe("SHOULD_NOT_SEE_FALLBACK");
        expect(out).not.toBe(code);
        // t()'s missing-key fallback (i18n-runtime.ts) returns the full
        // PREFIXED key, so `not.toBe(code)` alone would miss a real gap.
        expect(out.startsWith("ladder.")).toBe(false);
        expect(out.length).toBeGreaterThan(0);
        expect(out).not.toMatch(/\{[a-zA-Z]+\}/);
      });
    }
  }

  it("locales actually differ from English (proves real translation, not a copy-paste)", () => {
    for (const code of LADDER_ERROR_CODES) {
      const all = LOCALES.map((l) => ladderErrorMessage(l, code, EXTRA, "x"));
      expect(new Set(all).size, `${code} is not translated in all four locales`).toBe(LOCALES.length);
    }
  });
});

describe("W7b PR 2: a player's own steps - every refusal in words, all 4 locales", () => {
  // Written out, so a reason the form can give and nobody has worded is a type error here.
  const REASONS: Record<FinalScoreRefusal, true> = {
    not_offered: true,
    wrong_shape: true,
    unfinished: true,
    too_many: true,
    impossible_score: true,
    level_not_allowed: true,
    tiebreak_needed: true,
    shootout_needed: true,
    toss_differs: true,
  };
  const inWords = (code: string, extra?: { reason: string; at: number | null }) => LOCALES.map((l) => ladderErrorMessage(l, code, extra, "SERVER ENGLISH"));

  it("each code has its own sentence in each language", () => {
    let checked = 0;
    for (const code of Object.keys(SELF_SERVE_REFUSALS)) {
      const said = inWords(code);
      expect(new Set(said).size, code).toBe(LOCALES.length);
      for (const words of said) {
        expect(words, code).not.toBe("SERVER ENGLISH");
        expect(words.startsWith("ladder."), `${code} has no words`).toBe(false);
        expect(words, `${code} has a hole`).not.toMatch(/\{\w+\}/);
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(14 * LOCALES.length);
  });

  it("a refused score says why; a reason it has no words for says the score is not a finished one", () => {
    const plain = inWords("LADDER_SCORE_INVALID");
    const said = Object.keys(REASONS).map((reason) => inWords("LADDER_SCORE_INVALID", { reason, at: 2 }));
    for (const [i, words] of said.entries()) {
      expect(new Set(words).size, Object.keys(REASONS)[i]).toBe(LOCALES.length);
      for (const w of words) expect(w.startsWith("ladder.")).toBe(false);
    }
    // An answer of the wrong shape is no player's to mend: it reads as the general sentence. Every other reason has its own.
    expect(new Set(said.map(([en]) => en)).size).toBe(Object.keys(REASONS).length);
    expect(inWords("LADDER_SCORE_INVALID", { reason: "wrong_shape", at: null })).toEqual(plain);
    expect(inWords("LADDER_SCORE_INVALID", { reason: "LINEUP_MISSING", at: null })).toEqual(plain);
    expect(inWords("LADDER_TOSS_DIFFERS", { reason: "toss_differs", at: null })).toEqual(inWords("LADDER_SCORE_INVALID", { reason: "toss_differs", at: null }));
  });
});
