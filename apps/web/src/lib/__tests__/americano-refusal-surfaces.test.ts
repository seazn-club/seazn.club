// W7a app PR B Task 2 (engine 12.0.0; RB7-R4): each refusal the bump adds reads translated on the surface that shows it.
//  - `scoringErrorText` (the console's and the Generate/score surfaces' reader) for the draw's three AMERICANO_* codes and every
//    TIME_CALLED_NOT_OFFERED reason;
//  - `refusalText` (the pad's) for ALREADY_DECIDED `time_called_final` - the pad's own fold refuses an event after a Time before any
//    request, with the engine's reason.
// The key each must say is typed here by hand (the copy the reader must see); each locale's sentence is read from its own `ui.json`.
import { describe, expect, it } from "vitest";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { LOCALES, type Dict, type Locale } from "@/lib/i18n-constants";
import { lookup, t } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";
import { scoringErrorText } from "@/lib/scoring-vocab";
import { refusalText } from "@/components/v2/scorepad/refusal-copy";
import { TIME_CALLED_NOT_OFFERED, TIME_CALLED_NOT_OFFERED_REASONS } from "@/lib/time-called-policy";
import { AMERICANO_MAX_PLAYERS } from "@seazn/engine/scheduling";

const DICTS: Record<Locale, Dict> = { en, es, fr, nl } as Record<Locale, Dict>;
const SERVER = "SERVER ENGLISH SENTENCE that must never reach the reader";
const msgIn = (locale: Locale) => (key: MessageKey, vars?: Record<string, string | number>) => t(DICTS[locale], key, vars);

interface Case {
  readonly name: string;
  readonly key: string;
  readonly vars?: Record<string, string | number>;
  readonly say: (m: ReturnType<typeof msgIn>, l: Locale) => string | null;
}

const scoring = (code: string, extra: Record<string, unknown>) => (m: ReturnType<typeof msgIn>, l: Locale) =>
  scoringErrorText(code, SERVER, m, "scorepad.rejection.fallback", extra, l);

const CASES: readonly Case[] = [
  { name: "field cap", key: "americano.err.AMERICANO_FIELD_CAP", vars: { max: AMERICANO_MAX_PLAYERS }, say: scoring("AMERICANO_FIELD_CAP", { players: AMERICANO_MAX_PLAYERS + 1, max: AMERICANO_MAX_PLAYERS }) },
  { name: "no court", key: "americano.err.AMERICANO_NEEDS_COURT", say: scoring("AMERICANO_NEEDS_COURT", {}) },
  { name: "no round", key: "americano.err.AMERICANO_ROUNDS_INVALID", vars: { min: 1, max: 60 }, say: scoring("AMERICANO_ROUNDS_INVALID", { min: 1, max: 60 }) },
  ...TIME_CALLED_NOT_OFFERED_REASONS.map((reason): Case => ({
    name: `Time not offered: ${reason}`,
    key: `americano.err.TIME_CALLED_NOT_OFFERED.${reason}`,
    say: scoring(TIME_CALLED_NOT_OFFERED, { fixtureId: "fx", reason }),
  })),
  {
    name: "the pad: an event after a Time",
    key: "engineErrorReason.ALREADY_DECIDED.time_called_final",
    say: (m) => refusalText({ code: "ALREADY_DECIDED", message: SERVER, reason: "time_called_final" }, m, "device"),
  },
];

describe("RB7-R4 each new refusal reads translated on the surface that shows it", () => {
  it("RB7-R4 each new refusal reads translated on the surface that shows it", () => {
    expect(TIME_CALLED_NOT_OFFERED_REASONS.length, "premise: the six reasons the brief names").toBe(6);
    let checked = 0;
    for (const c of CASES) {
      const english = c.say(msgIn("en"), "en");
      for (const locale of LOCALES) {
        const at = `${c.name} in ${locale}`;
        expect(typeof lookup(DICTS[locale], c.key), `${at}: ${c.key} is missing from ${locale}/ui.json`).toBe("string");
        const out = c.say(msgIn(locale), locale);
        expect(out, at).toBe(t(DICTS[locale], c.key, c.vars));
        expect(out, `${at}: echoed the server`).not.toContain(SERVER);
        expect(out, `${at}: a placeholder left unfilled`).not.toMatch(/\{\w+\}/);
        if (locale !== "en") expect(out, `${at}: untranslated (the English sentence)`).not.toBe(english);
        checked++;
      }
    }
    expect(checked, "10 refusals x 4 locales").toBe(40);
  });

  it("RB7-R4 the Time's ALREADY_DECIDED is its own sentence, not the surface's \"void the last entry\" one", () => {
    const m = msgIn("en");
    const time = refusalText({ code: "ALREADY_DECIDED", message: SERVER, reason: "time_called_final" }, m, "console");
    const plain = refusalText({ code: "ALREADY_DECIDED", message: SERVER }, m, "console");
    expect(time).not.toBe(plain);
  });
});
